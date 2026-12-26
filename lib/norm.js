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

const GUESTS = /^(feat\.?|ft\.?|featuring|with|from)\s/;
const NOTES = /(official|music video|lyrics?|visualizer|remaster|deluxe|explicit|clean|bonus|anniversary|edition)/;

/**
 * Bracketed notes that are not part of the title: guests, the film a song is
 * from, "official video". Brackets inside brackets belong to the outer one:
 * `(from "내 연애의 모든 것 (original soundtrack) pt. 3")` goes as a whole.
 */
function dropParts(t) {
  let out = '';
  for (let i = 0; i < t.length; i += 1) {
    if (t[i] !== '(') { out += t[i]; continue; }
    let depth = 0; let j = i;
    for (; j < t.length; j += 1) {
      if (t[j] === '(') depth += 1;
      else if (t[j] === ')') { depth -= 1; if (!depth) break; }
    }
    // never closed: leave it as it was written
    if (j >= t.length) return out + t.slice(i);
    const inside = t.slice(i + 1, j);
    if (GUESTS.test(inside) || (NOTES.test(inside) && !inside.includes('('))) out = out.replace(/\s+$/, '');
    else out += `(${dropParts(inside)})`;
    i = j;
  }
  return out;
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

  t = dropParts(t);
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
