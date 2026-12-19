/**
 * Exact JS port of Postgres norm_artist() and norm_track() from supabase/schema.sql.
 *
 * Also normalises timestamps to canonical 24-char UTC ISO-8601 (YYYY-MM-DDTHH:mm:ss.sssZ)
 * so SQLite string comparisons are 100% identical to timestamptz comparisons.
 */

export function normArtist(p) {
  return String(p ?? '')
    .toLowerCase()
    .replace(/\s*-\s*topic$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normTrack(track, artist = '') {
  let t = String(track ?? '')
    .toLowerCase()
    .replace(/\[/g, '(')
    .replace(/\]/g, ')')
    .replace(/[®™©]/g, '');

  const a = normArtist(artist);
  if (a && t.startsWith(`${a} - `)) {
    t = t.slice(a.length + 3);
  } else if (a && t.endsWith(` - ${a}`)) {
    t = t.slice(0, t.length - a.length - 3);
  }

  t = t.replace(/\s*\((feat\.?|ft\.?|featuring|with)\s[^)]*\)/g, '');
  t = t.replace(/\s*\(from\s[^)]*\)/g, '');
  t = t.replace(
    /\s*\([^)]*(official|music video|lyrics?|visualizer|remaster|deluxe|explicit|clean|bonus|anniversary|edition)[^)]*\)/g,
    '',
  );
  t = t.replace(/\s+/g, ' ').replace(/[-–—\s]+$/, '').trim();
  return t === '' ? null : t;
}

/**
 * Normalise any ISO timestamp (including Postgres "+00:00" or microsecond formats)
 * into canonical UTC millisecond ISO-8601: YYYY-MM-DDTHH:mm:ss.sssZ.
 */
export function normIso(ts) {
  if (ts == null || ts === '') return null;
  if (ts === '-infinity') return '0000-01-01T00:00:00.000Z';
  const d = ts instanceof Date ? ts : new Date(ts);
  if (Number.isNaN(d.getTime())) return String(ts);
  return d.toISOString();
}
