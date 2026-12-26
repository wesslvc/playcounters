/**
 * One name per song. The same song reaches here as "Little Star" from
 * Spotify and "작은별" from Apple Music in Korea; counted together, it would
 * still be called one thing in one list and the other in the next, by
 * whichever was heard more that week. song_names keeps the name used most
 * over all time (written by merge_same_songs), and every list uses that.
 */

const KEEP_MS = 5 * 60000;
let cache = null;

const id = (a, t) => `${a}\u0000${t ?? ''}`;

export async function loadSongNames(d1) {
  if (cache && cache.d1 === d1 && Date.now() - cache.at < KEEP_MS) return cache.map;
  let map = new Map();
  try {
    const { results } = await d1.prepare('SELECT artist_key, track_key, artist, track, album FROM song_names').all();
    map = new Map((results ?? []).map((r) => [id(r.artist_key, r.track_key), r]));
  } catch (e) {
    console.error('song names', e.message);
  }
  cache = { d1, at: Date.now(), map };
  return map;
}

export const forgetSongNames = () => { cache = null; };

/** Renames rows in place, however deep they sit in a result. */
export function applySongNames(map, data, depth = 0) {
  if (!map.size || !data || typeof data !== 'object' || depth > 4) return data;
  if (Array.isArray(data)) { for (const x of data) applySongNames(map, x, depth + 1); return data; }
  if (data.artist_key && data.artist) {
    const n = map.get(id(data.artist_key, data.track ? data.track_key : ''));
    if (n && data.track && data.track_key) {
      data.track = n.track;
      data.artist = n.artist;
      if ('album' in data && n.album) data.album = n.album;
    } else if (n && !data.track) data.artist = n.artist;
  }
  for (const v of Object.values(data)) if (v && typeof v === 'object') applySongNames(map, v, depth + 1);
  return data;
}
