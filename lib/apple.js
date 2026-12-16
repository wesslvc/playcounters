import { db } from './db';

/**
 * Apple Music's "recently played" list, read the way music.apple.com reads it.
 *
 * Two tokens: the web player's own developer token, taken from the page's
 * script (not an official route: it can break when Apple ships a new web
 * player), cached in app_tokens until it expires; and the listener's
 * media-user-token from their music.apple.com cookies.
 *
 * The list has no times and keeps a song once however often it was played,
 * so plays are read off how the list changes between polls (every minute).
 */

const WEB = 'https://music.apple.com';
const API = 'https://amp-api.music.apple.com';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';

function jwtExp(token) {
  try {
    const body = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
    return { exp: body.exp ? new Date(body.exp * 1000) : null, iss: body.iss, kid: null };
  } catch {
    return { exp: null };
  }
}

async function scrapeDevToken() {
  const page = await fetch(`${WEB}/us/browse`, { headers: { 'User-Agent': UA } });
  if (!page.ok) throw new Error(`web player page ${page.status}`);
  const html = await page.text();
  const scripts = [...new Set(html.match(/\/assets\/index[^"'\s]*\.js/g) ?? [])];
  for (const path of scripts) {
    const js = await (await fetch(WEB + path, { headers: { 'User-Agent': UA } })).text();
    const tokens = js.match(/eyJ[\w-]{20,}\.[\w-]{20,}\.[\w-]{20,}/g) ?? [];
    // the web player's own token says so in its header (kid WebPlayKid)
    const web = tokens.find((t) => {
      try { return JSON.parse(Buffer.from(t.split('.')[0], 'base64url').toString()).kid === 'WebPlayKid'; } catch { return false; }
    });
    if (web) return web;
    if (tokens[0]) return tokens[0];
  }
  throw new Error('developer token not found');
}

/** The web player's developer token, from cache while it lasts. */
export async function devToken(fresh = false) {
  if (!fresh) {
    const { data } = await db.from('app_tokens').select('value, expires_at').eq('key', 'apple_web').maybeSingle();
    if (data && (!data.expires_at || new Date(data.expires_at) > new Date(Date.now() + 86400000))) return data.value;
  }
  const token = await scrapeDevToken();
  const { exp } = jwtExp(token);
  await db.from('app_tokens').upsert({ key: 'apple_web', value: token, expires_at: exp?.toISOString() ?? null, updated_at: new Date().toISOString() });
  return token;
}

export class AppleAuthError extends Error {}

/** The newest recently played songs, most recent first (up to 30). */
export async function recentTracks(userToken) {
  let dev = await devToken();
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const res = await fetch(`${API}/v1/me/recent/played/tracks?types=songs,library-songs&limit=30`, {
      headers: {
        Authorization: `Bearer ${dev}`,
        'Media-User-Token': userToken,
        Origin: WEB,
        'User-Agent': UA,
      },
      cache: 'no-store',
    });
    if (res.ok) {
      const json = await res.json();
      return (json.data ?? []).map(toTrack).filter(Boolean);
    }
    // a stale developer token reads as 401 too: try a fresh one once
    if (res.status === 401 && attempt === 0) { dev = await devToken(true); continue; }
    if (res.status === 401 || res.status === 403) throw new AppleAuthError(`Apple ${res.status}`);
    throw new Error(`Apple ${res.status}`);
  }
  throw new AppleAuthError('Apple 401');
}

function toTrack(d) {
  const a = d?.attributes;
  if (!a?.name) return null;
  return {
    id: a.playParams?.catalogId ?? a.playParams?.id ?? d.id,
    track: a.name,
    artist: a.artistName ?? '',
    album: a.albumName ?? null,
    track_ms: a.durationInMillis ?? null,
    image_url: a.artwork?.url ? a.artwork.url.replace('{w}', '300').replace('{h}', '300') : null,
  };
}

/**
 * Which songs at the head of `now` are new plays since `before`. Apple keeps
 * each play as its own entry (a song heard twice is listed twice), so the new
 * plays are the shortest head after which `now` carries on exactly as
 * `before` did. In case a replay ever moves the old entry up instead, a head
 * also fits when the rest lines up with `before` minus the head's songs.
 */
export function newPlays(before, now) {
  const ids = now.map((t) => t.id);
  const lines = (tail, rest) => {
    const n = Math.min(tail.length, rest.length);
    for (let i = 0; i < n; i += 1) if (tail[i] !== rest[i]) return false;
    return true;
  };
  for (let k = 0; k <= ids.length; k += 1) {
    const tail = ids.slice(k);
    if (lines(tail, before)) return now.slice(0, k);
    const head = new Set(ids.slice(0, k));
    if (lines(tail, before.filter((id) => !head.has(id)))) return now.slice(0, k);
  }
  return now;
}

const norm = (x) => String(x ?? '').toLowerCase().normalize('NFKC')
  .replace(/\(.*?\)|\[.*?\]|- .*$/g, ' ').replace(/feat\..*$/, ' ').replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * A 30-second preview of a song from Apple's catalog: the search result
 * whose title and artist match best, else the first one.
 */
export async function previewFor(artist, track) {
  const dev = await devToken();
  const term = encodeURIComponent(`${artist} ${track}`.slice(0, 120));
  const res = await fetch(`${API}/v1/catalog/kr/search?term=${term}&types=songs&limit=10`, {
    headers: { Authorization: `Bearer ${dev}`, Origin: WEB, 'User-Agent': UA },
  });
  if (!res.ok) throw new Error(`Apple search ${res.status}`);
  const songs = (await res.json())?.results?.songs?.data ?? [];
  const withUrl = songs.filter((x) => x.attributes?.previews?.[0]?.url);
  if (!withUrl.length) return null;
  const t = norm(track); const a = norm(artist);
  const score = (x) => {
    const at = x.attributes;
    const nt = norm(at.name); const na = norm(at.artistName);
    return (nt === t ? 4 : nt.includes(t) || t.includes(nt) ? 2 : 0)
      + (na === a ? 3 : na.includes(a) || a.includes(na) ? 1 : 0);
  };
  const best = withUrl.reduce((b, x) => (score(x) > score(b) ? x : b), withUrl[0]);
  return { url: best.attributes.previews[0].url, artist: best.attributes.artistName, track: best.attributes.name };
}

const firstArtist = (s) => String(s ?? '').split(/,\s|\s&\s|\sx\s|\s+feat\.?\s/i)[0].trim();

/**
 * Other names for these catalog songs, to line them up with Spotify's:
 * the US storefront's spelling (RESCENE where Korea says 리센느), the song's
 * credited artists one by one, and the first-billed artist alone (Spotify
 * files a collab under its lead). id → { artists: [...], tracks: [...] }.
 */
export async function altNames(ids) {
  const out = new Map();
  const list = [...new Set(ids.filter((x) => /^\d+$/.test(String(x))))].slice(0, 25);
  if (!list.length) return out;
  const dev = await devToken();
  const get = async (url) => {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${dev}`, Origin: WEB, 'User-Agent': UA } });
    return r.ok ? (await r.json()).data ?? [] : [];
  };
  const [kr, us] = await Promise.all([
    get(`${API}/v1/catalog/kr/songs?ids=${list.join(',')}&include=artists`),
    get(`${API}/v1/catalog/us/songs?ids=${list.join(',')}`),
  ]);
  const artistIds = [...new Set(kr.flatMap((s) => (s.relationships?.artists?.data ?? []).map((a) => a.id)))].slice(0, 25);
  const usArtists = new Map((artistIds.length ? await get(`${API}/v1/catalog/us/artists?ids=${artistIds.join(',')}`) : [])
    .map((a) => [a.id, a.attributes?.name]));
  const usSongs = new Map(us.map((s) => [s.id, s.attributes]));
  for (const s of kr) {
    const a = s.attributes ?? {};
    const u = usSongs.get(s.id) ?? {};
    const credited = (s.relationships?.artists?.data ?? []).map((x) => usArtists.get(x.id) ?? x.attributes?.name).filter(Boolean);
    const names = [credited[0], firstArtist(u.artistName), u.artistName, firstArtist(a.artistName), a.artistName, ...credited.slice(1)];
    out.set(s.id, {
      artists: [...new Set(names.filter(Boolean))],
      tracks: [...new Set([u.name, a.name].filter(Boolean))],
    });
  }
  return out;
}
