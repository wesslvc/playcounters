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

/** One read of the listener's own Apple Music, as the web player asks for it. */
async function mine(userToken, path) {
  let dev = await devToken();
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const res = await fetch(API + path, {
      headers: {
        Authorization: `Bearer ${dev}`,
        'Media-User-Token': userToken,
        Origin: WEB,
        'User-Agent': UA,
      },
      cache: 'no-store',
    });
    if (res.ok) return res.json();
    if (res.status === 404) return {};
    // a stale developer token reads as 401 too: try a fresh one once
    if (res.status === 401 && attempt === 0) { dev = await devToken(true); continue; }
    if (res.status === 401 || res.status === 403) throw new AppleAuthError(`Apple ${res.status}`);
    throw new Error(`Apple ${res.status}`);
  }
  throw new AppleAuthError('Apple 401');
}

/** The newest recently played songs, most recent first (up to 30). */
export async function recentTracks(userToken) {
  const json = await mine(userToken, '/v1/me/recent/played/tracks?types=songs,library-songs&limit=30');
  return (json.data ?? []).map(toTrack).filter(Boolean);
}

/**
 * This year's Replay so far: the songs played most, with Apple's own count of
 * each and when it was first and last played. { year, songs } or null before
 * there is enough to sum up. Apple brings it up to date about once a day.
 */
export async function replaySongs(userToken) {
  const json = await mine(userToken, '/v1/me/music-summaries?filter[year]=latest&views=top-songs');
  const sum = json.data?.[0];
  const list = sum?.views?.['top-songs']?.data ?? [];
  const songs = list.map((d) => {
    const song = d.relationships?.song?.data?.[0];
    const a = d.attributes ?? {};
    return {
      id: String(song?.id ?? ''),
      store: song?.href?.match(/catalog\/([a-z]{2})\//)?.[1] ?? 'us',
      count: Number(a.playCount), first: Date.parse(a.firstPlayed), last: Date.parse(a.lastPlayed),
    };
  }).filter((s) => /^\d+$/.test(s.id) && s.count > 0 && Number.isFinite(s.first) && Number.isFinite(s.last));
  return songs.length ? { year: Number(sum.attributes?.year), songs } : null;
}

/** Catalog songs by id, named as that country's store names them: id → track. */
export async function catalogSongs(store, ids) {
  const out = new Map();
  const dev = await devToken();
  for (let i = 0; i < ids.length; i += 100) {
    const r = await fetch(`${API}/v1/catalog/${store}/songs?ids=${ids.slice(i, i + 100).join(',')}`, {
      headers: { Authorization: `Bearer ${dev}`, Origin: WEB, 'User-Agent': UA },
    });
    if (!r.ok) throw new Error(`Apple catalog ${r.status}`);
    for (const d of (await r.json()).data ?? []) { const t = toTrack(d); if (t) out.set(String(d.id), t); }
  }
  return out;
}

/**
 * What a Korean title is called in the US store, by the same artist, or null.
 * `sameArtist(name)` says whether a US artist name is the one meant.
 */
export async function englishTitle(artist, track, sameArtist) {
  const dev = await devToken();
  const headers = { Authorization: `Bearer ${dev}`, Origin: WEB, 'User-Agent': UA };
  const bare = (x) => String(x ?? '').toLowerCase().normalize('NFKC').replace(/\((feat|with|prod)[^)]*\)|\[(feat|with|prod)[^\]]*\]/g, '').replace(/[^\p{L}\p{N}]+/gu, '');
  const term = encodeURIComponent(`${artist} ${track}`.slice(0, 120));
  const r = await fetch(`${API}/v1/catalog/kr/search?term=${term}&types=songs&limit=15`, { headers });
  if (!r.ok) throw new Error(`Apple search ${r.status}`);
  const hits = ((await r.json())?.results?.songs?.data ?? []).filter((x) => bare(x.attributes?.name) === bare(track)).slice(0, 8);
  if (!hits.length) return null;
  const u = await fetch(`${API}/v1/catalog/us/songs?ids=${hits.map((x) => x.id).join(',')}`, { headers });
  if (!u.ok) throw new Error(`Apple catalog ${u.status}`);
  const us = ((await u.json()).data ?? []).find((x) => /[a-z]/i.test(x.attributes?.name ?? '')
    && !/[가-힣]/.test(x.attributes.name) && [x.attributes.artistName, firstArtist(x.attributes.artistName)].some(sameArtist));
  return us?.attributes?.name ?? null;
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
 * A 30-second preview of exactly this song from Apple's catalog, or null.
 * The title has to match, and so does the artist — under the Korean
 * storefront's name (아이유) or the US one (IU). Never a near miss: a story
 * plays only songs that were really listened to.
 */
export async function previewFor(artist, track) {
  const dev = await devToken();
  const headers = { Authorization: `Bearer ${dev}`, Origin: WEB, 'User-Agent': UA };
  const t = norm(track); const a = norm(artist);
  if (!t) return null;
  const sameTitle = (name) => { const n = norm(name); return n === t || (Math.min(n.length, t.length) >= 4 && (n.startsWith(t) || t.startsWith(n)) && Math.abs(n.length - t.length) <= 3); };
  const sameArtist = (name) => { const n = norm(name); return Boolean(n && a) && (n === a || n.includes(a) || a.includes(n)); };
  // another version of the song (a remix, live, acoustic...) is not the song
  const VERSION = /remix|mix\b|live|acoustic|inst|sped|slowed|ver\.|version|edit|demo|karaoke|mr\b|remaster|clean|explicit|english|japanese|korean|chinese/i;
  const otherVersion = (name) => [...String(name).matchAll(/\(([^)]*)\)|\[([^\]]*)\]|- (.*)$/g)]
    .some((m) => { const tag = (m[1] ?? m[2] ?? m[3] ?? '').toLowerCase(); return VERSION.test(tag) && !String(track).toLowerCase().includes(tag); });
  const pickFrom = (list) => list.filter((x) => x.attributes?.previews?.[0]?.url && sameTitle(x.attributes.name) && !otherVersion(x.attributes.name));
  const out = (x, name) => ({ url: x.attributes.previews[0].url, artist: name ?? x.attributes.artistName, track: x.attributes.name, genres: x.attributes.genreNames ?? [] });
  const search = async (store) => {
    const term = encodeURIComponent(`${artist} ${track}`.slice(0, 120));
    const res = await fetch(`${API}/v1/catalog/${store}/search?term=${term}&types=songs&limit=15`, { headers });
    if (!res.ok) throw new Error(`Apple search ${res.status}`);
    return pickFrom((await res.json())?.results?.songs?.data ?? []);
  };
  const kr = await search('kr');
  const hit = kr.find((x) => sameArtist(x.attributes.artistName));
  if (hit) return out(hit);
  // the Korean storefront names the artist in Korean: ask the US one who it is
  if (kr.length) {
    const r = await fetch(`${API}/v1/catalog/us/songs?ids=${kr.slice(0, 10).map((x) => x.id).join(',')}`, { headers });
    const us = r.ok ? (await r.json()).data ?? [] : [];
    const m = us.find((x) => sameArtist(x.attributes?.artistName));
    if (m) return out(kr.find((x) => x.id === m.id), artist);
  }
  const us = await search('us');
  const u = us.find((x) => sameArtist(x.attributes.artistName));
  return u ? out(u) : null;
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
