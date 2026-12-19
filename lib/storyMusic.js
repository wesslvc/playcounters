// Genre-family atmosphere neighbors so consecutive Story songs blend smoothly
// without jarring vibe whiplash (e.g. metal -> acoustic ballad).
const MOOD_NEIGHBORS = {
  kpop:       new Set(['pop', 'jpop', 'electronic', 'rnb', 'asian']),
  pop:        new Set(['kpop', 'jpop', 'rnb', 'indie', 'electronic', 'folk', 'latin']),
  jpop:       new Set(['kpop', 'pop', 'rock', 'indie', 'electronic', 'asian']),
  rnb:        new Set(['pop', 'kpop', 'hiphop', 'indie', 'jazz', 'folk']),
  hiphop:     new Set(['rnb', 'electronic', 'pop', 'kpop', 'latin']),
  indie:      new Set(['pop', 'folk', 'rnb', 'rock', 'jpop', 'jazz', 'classical']),
  rock:       new Set(['indie', 'metal', 'jpop', 'pop', 'folk']),
  metal:      new Set(['rock', 'electronic']),
  electronic: new Set(['pop', 'kpop', 'jpop', 'hiphop', 'indie', 'latin']),
  folk:       new Set(['indie', 'pop', 'rnb', 'jazz', 'classical', 'rock']),
  jazz:       new Set(['rnb', 'folk', 'indie', 'classical', 'pop']),
  classical:  new Set(['jazz', 'folk', 'indie']),
  latin:      new Set(['pop', 'hiphop', 'electronic', 'rnb']),
  asian:      new Set(['kpop', 'jpop', 'pop', 'indie']),
};

/** How naturally two genre families flow into each other (3 = same, 2 = smooth, 1 = neutral, 0 = clash). */
export function moodScore(a, b) {
  if (!a || !b || a === 'other' || b === 'other') return 1;
  if (a === b) return 3;
  if (MOOD_NEIGHBORS[a]?.has(b) || MOOD_NEIGHBORS[b]?.has(a)) return 2;
  return 0;
}

/**
 * Pick an unused track from `candidates` that stays strongly relevant (near the
 * top of `candidates`) while preferring a smooth mood transition from `prevMood`.
 */
export function pickMoodMatch(candidates, { used, idOf, moodOf, prevMood, window = 6, fallback = null }) {
  const flat = candidates.flat().filter((x) => x?.track);
  const fresh = flat.filter((x) => !used.has(idOf(x)));
  const pool = fresh.length ? fresh : flat;
  if (!pool.length) return fallback;
  let chosen = pool[0];
  if (prevMood && pool.length > 1) {
    const slice = pool.slice(0, Math.min(window, pool.length));
    let bestScore = -1;
    for (let i = 0; i < slice.length; i += 1) {
      const m = moodOf?.(slice[i]) ?? null;
      // Reward mood harmony while keeping earlier (more relevant) candidates ahead on ties
      const score = moodScore(prevMood, m) * 10 - i * 1.5;
      if (score > bestScore) { bestScore = score; chosen = slice[i]; }
    }
  }
  used.add(idOf(chosen));
  return chosen;
}

// Picks the songs a story plays: no song twice, no artist more than `cap`
// times, so the story drifts through the year instead of circling the top song.
// `moodOf(track)` tags each with a mood (its artist's genre family) for blending.
export function songPicker(tracks, { cap = 2, from = 3, to = 80, seed = 1, moodOf } = {}) {
  const used = new Set();
  const perArtist = new Map();
  const tk = (t) => `${t.artist_key ?? t.artist}\u0000${t.track_key ?? t.track}`;
  const ak = (t) => t.artist_key ?? t.artist;
  const ok = (t) => t?.track && !used.has(tk(t)) && (perArtist.get(ak(t)) ?? 0) < cap;
  const take = (t) => {
    used.add(tk(t));
    perArtist.set(ak(t), (perArtist.get(ak(t)) ?? 0) + 1);
    return { artist: t.artist, track: t.track, mood: moodOf?.(t) ?? null };
  };
  // the fallback pool: a little shuffled, still leaning on songs played more
  let s = seed >>> 0 || 1;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
  const pool = tracks.slice(from, to).map((t, i) => [i + rnd() * 20, t]).sort((a, b) => a[0] - b[0]).map(([, t]) => t);
  const pick = (...cands) => {
    const t = cands.flat().find(ok);
    return t ? take(t) : undefined;
  };
  // the song a card is about, or, when that's taken, the next from the pool
  const pickOr = (...cands) => pick(...cands) ?? pick(pool);
  // a card that is about one song: that song, however often its artist came up
  const pickExact = (...cands) => {
    const t = cands.flat().find((c) => c?.track && !used.has(tk(c)));
    return t ? take(t) : undefined;
  };
  return { pick, pickOr, pickExact };
}
