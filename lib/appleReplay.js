/**
 * Plays Apple Music counted that the recently played list could not show.
 *
 * That list keeps a song once, so the same song on repeat never changes it
 * and only its first play is seen. Apple's own Replay summary has the real
 * number: for each often-played song of the year, how many times and when it
 * was first and last played, a day or two behind. Between two readings of it
 * the song was played `count2 - count1` times, after `last1` and up to
 * `last2`; whatever is missing here is put back inside that window.
 */

const MIN = 60000;
/** A play is dated to within a poll or two of its real start. */
const EDGE = 110000;
/** Plays from before Apple Music was connected are only filled in this far back. */
const BEFORE = 14 * 86400000;

/**
 * Times for `want` missing plays of a song `len` ms long inside (from, to].
 * `mine` are the starts already known for the song, `all` every play of the
 * listener around the window ({ at, ms }), oldest first. A repeat follows its
 * song, so the free time right after a known play is used first; `sure` are
 * starts Apple gave outright.
 */
export function placeMissing(o) {
  const out = place(o);
  if (out.length >= o.want) return out;
  // our starts are off by up to a minute, so a full hour of repeats can come out a little tight
  const tight = place({ ...o, len: Math.round(o.len * 0.92), slack: 5000 + Math.round(o.len * 0.08) });
  return tight.length > out.length ? tight : out;
}

function place({ want, len, from, to, mine, all, sure = [], slack = 5000 }) {
  const busy = all.map((p) => [p.at, p.at + Math.max(30000, p.ms)]).sort((a, b) => a[0] - b[0]);
  const out = [];
  const free = (at) => !busy.some(([s, e]) => at < e - slack && at + len - 20000 > s);
  const take = (at) => { out.push(at); busy.push([at, at + len]); busy.sort((a, b) => a[0] - b[0]); };

  for (const at of sure) {
    if (out.length >= want) return out;
    if (at < from || at > to || mine.some((m) => Math.abs(m - at) < EDGE + 60000)) continue;
    take(at);
  }
  // on repeat: one after another from each known play, until something else came on
  const known = [...mine, ...out].sort((a, b) => b - a);
  for (const m of known) {
    for (let at = m + len; out.length < want && at <= to + EDGE && free(at); at += len) take(at);
    if (out.length >= want) return out;
  }
  // else wherever the window has room, latest first
  for (let at = to - len; out.length < want && at > from; at -= 5 * MIN) if (free(at)) take(at);
  return out;
}

/**
 * What to add after reading a new summary. `before` is what the last reading
 * left ({ year, songs: { id: [count, last] } }) or null, `songs` the new one
 * ([{ id, count, first, last }], times in ms), `playsOf(id)` the song's known
 * plays and length, `all` the listener's plays, `since` when Apple Music was
 * connected here. Returns { add: [{ id, at }], songs } — `songs` to remember.
 */
export function missingPlays({ before, year, songs, playsOf, all, since, max = 60 }) {
  const old = before?.year === year ? before.songs ?? {} : {};
  const remember = {};
  const add = [];
  const taken = [...all];
  for (const s of songs) {
    remember[s.id] = [s.count, s.last];
    const seen = old[s.id];
    if (seen && s.count <= seen[0]) continue;
    // years of listening from before this page knew the listener stay out of it
    if (!seen && s.first < since - BEFORE) continue;
    const { len, plays } = playsOf(s.id) ?? {};
    if (!plays) { delete remember[s.id]; if (seen) remember[s.id] = seen; continue; }
    const from = seen ? seen[1] + EDGE : s.first - EDGE;
    const to = s.last;
    const inside = (lo) => plays.filter((at) => at > lo && at <= to + EDGE);
    const mine = inside(from);
    const gap = (seen ? s.count - seen[0] : s.count) - mine.length;
    // and never beyond Apple's own total for the whole span
    const total = s.first >= since - BEFORE ? s.count - inside(s.first - EDGE).length : gap;
    const want = Math.min(gap, total, max - add.length);
    if (want <= 0) continue;
    const at = placeMissing({
      want, len, from, to, mine, all: taken, sure: seen ? [s.last] : [s.first, s.last],
    });
    for (const x of at) { add.push({ id: s.id, at: x }); taken.push({ at: x, ms: len }); }
    if (add.length >= max) break;
  }
  // songs not looked at this time (the cap was reached) are read again next time
  for (const [id, v] of Object.entries(old)) if (!remember[id]) remember[id] = v;
  return { add, songs: remember };
}
