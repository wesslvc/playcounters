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
