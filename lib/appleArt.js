import { devToken } from './apple';
import { fold, namesMatch } from './match';

/**
 * Cover art from Apple Music's catalog, for what Deezer doesn't carry — much
 * of Korean and Japanese music, above all.
 *
 * Every candidate's title has to match one of the row's own titles, and its
 * artist the row's artist. The Korean and Japanese storefronts write names in
 * their own script (아이유, 한로로), so when only the artist disagrees the same
 * record is looked up in the US storefront, which spells it the way the row does.
 */
const WEB = 'https://music.apple.com';
const API = 'https://amp-api.music.apple.com/v1/catalog';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';

async function get(path) {
  let dev = await devToken();
  for (let attempt = 0; ; attempt += 1) {
    const r = await fetch(API + path, { headers: { Authorization: `Bearer ${dev}`, Origin: WEB, 'User-Agent': UA }, cache: 'no-store' });
    if (r.ok) return r.json();
    if (r.status === 401 && attempt === 0) { dev = await devToken(true); continue; }
    const e = new Error(`Apple search ${r.status}`);
    if (r.status === 429) { e.rateLimited = true; e.retryAfter = 20; }
    throw e;
  }
}

const art = (x) => {
  const url = x?.attributes?.artwork?.url;
  return url ? url.replace('{w}', '300').replace('{h}', '300') : null;
};

const lead = (s) => String(s ?? '').split(/,\s|\s&\s|\sx\s|\s+feat\.?\s/i)[0].trim();

/** "KOR (ENG)" and "Title - From X" name one record twice; either half will do. */
export function titleVariants(name) {
  const s = String(name ?? '').replace(/\.\.\.\)?$/, '');
  const feat = /^(feat|ft|with|prod|starring)\b/i;
  const inner = [...s.matchAll(/[([]([^()[\]]*)[)\]]?/g)].map((m) => m[1].trim()).filter((t) => t && !feat.test(t));
  const outer = s.replace(/\s*[([].*$/, '').replace(/\s+-\s.*$/, '').trim();
  return [...new Set([outer, ...inner].map((t) => t.trim()).filter((t) => fold(t).length > 0))];
}

const VERSION = /remix|live|acoustic|inst|sped|slowed|karaoke|cover|tribute|made famous/i;

/** @returns an image address or null; throws when Apple itself refused. */
export async function appleArtwork(kind, artist, name) {
  if (kind === 'artist') {
    for (const store of ['us', 'kr', 'jp']) {
      const json = await get(`/${store}/search?term=${encodeURIComponent(artist)}&types=artists&limit=5`);
      const hit = (json?.results?.artists?.data ?? []).find((a) => fold(a.attributes?.name) === fold(artist) && art(a));
      if (hit) return art(hit);
    }
    return null;
  }

  const type = kind === 'album' ? 'albums' : 'songs';
  const names = [String(name), ...titleVariants(name)];
  const sameTitle = (t) => {
    if (VERSION.test(t) && !VERSION.test(name)) return false;
    const theirs = [t, ...titleVariants(t)];
    return names.some((n) => theirs.some((x) => (fold(n) === fold(x)) || namesMatch(n, x)));
  };
  // "Feel Kim" and "Kim Feel" are one person, family name first or last
  const words = (n) => lead(n).split(/\s+/).map(fold).sort().join(' ');
  const sameArtist = (n) => namesMatch(artist, n) || words(n) === words(artist);

  for (const store of ['kr', 'us', 'jp']) {
    const maybe = [];
    for (const title of titleVariants(name).slice(0, 2)) {
      const term = encodeURIComponent(`${lead(artist)} ${title}`.slice(0, 120));
      const json = await get(`/${store}/search?term=${term}&types=${type}&limit=15`);
      const list = (json?.results?.[type]?.data ?? []).filter((x) => art(x) && sameTitle(x.attributes.name));
      const hit = list.find((x) => sameArtist(x.attributes.artistName));
      if (hit) return art(hit);
      maybe.push(...list);
    }
    if (store === 'us' || !maybe.length) continue;
    const ids = [...new Set(maybe.map((x) => x.id))].slice(0, 15);
    const us = (await get(`/us/${type}?ids=${ids.join(',')}`))?.data ?? [];
    const hit = us.find((x) => sameArtist(x.attributes?.artistName) && art(x));
    if (hit) return art(hit);
  }
  return null;
}
