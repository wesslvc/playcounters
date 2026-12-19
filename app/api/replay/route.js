import { NextResponse } from 'next/server';
import { currentUserId, getD1 } from '@/lib/db';
import { genresFor } from '@/lib/families';
import { aggregateReplay, fetchPrevQuarterRanks, fetchReplayBase } from '@/lib/replayCompute';

export const dynamic = 'force-dynamic';

const KST = 9 * 3600e3;
const DAY = 864e5;
const monthStart = (y, m) => Date.UTC(y, m - 1, 1) - KST;
const iso = (ms) => new Date(ms).toISOString();

/**
 * One quarter's Replay — computed from 3 lightweight indexed D1 queries
 * instead of 11 concurrent multi-CTE queries.
 */
export async function GET(req) {
  const userId = currentUserId();
  if (!userId) return NextResponse.json({ error: 'not signed in' }, { status: 401 });

  const sp = req.nextUrl.searchParams;
  const year = Number(sp.get('year'));
  const q = Number(sp.get('q'));
  if (!Number.isInteger(year) || ![1, 2, 3, 4].includes(q)) {
    return NextResponse.json({ error: 'year and q required' }, { status: 400 });
  }
  const src = ['spotify', 'apple', 'youtube'].includes(sp.get('source')) ? sp.get('source') : 'all';
  const estimate = sp.get('estimate') === '1';

  const m0 = (q - 1) * 3 + 1;
  const from = monthStart(year, m0);
  const to = monthStart(year, m0 + 3);
  const prevFrom = monthStart(year, m0 - 3);
  const live = Date.now() < to;

  let base;
  let prevRank;
  try {
    const d1 = getD1();
    [base, prevRank] = await Promise.all([
      fetchReplayBase(d1, { userId, fromIso: iso(from), toIso: iso(to), src }),
      fetchPrevQuarterRanks(d1, { userId, fromIso: iso(prevFrom), toIso: iso(from), src, estimate }),
    ]);
  } catch (e) {
    return NextResponse.json({ error: String(e?.message || e) }, { status: 500 });
  }

  const agg = aggregateReplay(base.rows, {
    src,
    estimate,
    priorTracks: base.priorTracks,
    priorArtists: base.priorArtists,
    trackLimit: 100,
    artistLimit: 25,
    debutTrackLimit: 5,
    debutArtistLimit: 3,
    wantClock: false,
    wantArtistRaces: false,
    wantEdges: false,
  });

  const days = agg.daily;
  const trackRows = agg.tracks;

  const albums = new Map();
  for (const t of trackRows) {
    if (!t.album) continue;
    const k = `${t.artist_key}\u0000${t.album.toLowerCase()}`;
    const a = albums.get(k) ?? { album: t.album, artist: t.artist, artist_key: t.artist_key, plays: 0, tracks: 0, cover: t };
    a.plays += Number(t.plays);
    a.tracks += 1;
    albums.set(k, a);
  }

  const busiest = days.reduce((a, b) => (!a || Number(b.plays) > Number(a.plays) ? b : a), null);
  const fromIdx = Math.round((from + KST) / DAY);
  const span = live
    ? Math.floor((Date.now() + KST) / DAY) - fromIdx + 1
    : Math.round((to - from) / DAY);

  const genres = await genresFor([
    ...trackRows.slice(0, 25).map((r) => r.artist),
    ...agg.artists.map((r) => r.artist),
  ]);

  return NextResponse.json({
    year, q, live, from: iso(from), to: iso(to), estimate,
    genres,
    tracks: trackRows,
    artists: agg.artists,
    albums: [...albums.values()].sort((a, b) => b.plays - a.plays).slice(0, 5)
      .map(({ cover, ...a }) => ({ ...a, track: cover.track })),
    prevRank,
    rounds: {
      tracks: agg.trackRaces.map(({ yr, mo, place, artist, track, artist_key, track_key, plays }) => ({ yr, mo, place, artist, track, artist_key, track_key, plays })),
    },
    sources: agg.sources,
    sourceDays: agg.sourceDays,
    months: [0, 1, 2].map((i) => ({
      month: m0 + i,
      top: agg.trackRaces.find((r) => r.yr === year && r.mo === m0 + i && r.place === 1) ?? null,
    })),
    debuts: {
      total: agg.debutTracksTotal,
      top: agg.debutTracks,
      artists: agg.debutArtistsTotal,
      topArtists: agg.debutArtists,
    },
    summary: {
      plays: Math.round(days.reduce((s, d) => s + Number(d.plays), 0)),
      minutes: Math.round(days.reduce((s, d) => s + Number(d.minutes), 0)),
      days: days.length,
      span: Math.max(1, span),
      tracks: agg.trackCount,
      artists: agg.artistCount,
      busiest: busiest ? { day: busiest.day, plays: Math.round(Number(busiest.plays)) } : null,
    },
  });
}
