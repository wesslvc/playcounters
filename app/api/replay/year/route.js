import { NextResponse } from 'next/server';
import { currentUserId, getD1 } from '@/lib/db';
import { genresFor } from '@/lib/families';
import { aggregateReplay, fetchPrevPeriodSummary, fetchReplayBase } from '@/lib/replayCompute';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const KST = 9 * 3600e3;
const DAY = 864e5;
const yearStart = (y) => Date.UTC(y, 0, 1) - KST;
const iso = (ms) => new Date(ms).toISOString();

/**
 * A whole year's Replay — computed from 3 lightweight indexed D1 queries
 * (1 window scan + 1 prior-keys scan + 1 previous-year 1-row aggregate)
 * instead of 40 concurrent multi-CTE queries.
 */
export async function GET(req) {
  const userId = currentUserId();
  if (!userId) return NextResponse.json({ error: 'not signed in' }, { status: 401 });
  const sp = req.nextUrl.searchParams;
  const year = Number(sp.get('year'));
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    return NextResponse.json({ error: 'year required' }, { status: 400 });
  }
  const src = ['spotify', 'apple', 'youtube'].includes(sp.get('source')) ? sp.get('source') : 'all';
  const estimate = sp.get('estimate') === '1';

  const from = yearStart(year);
  const to = yearStart(year + 1);
  const live = Date.now() < to;

  let base;
  let prev;
  try {
    const d1 = getD1();
    [base, prev] = await Promise.all([
      fetchReplayBase(d1, { userId, fromIso: iso(from), toIso: iso(to), src }),
      fetchPrevPeriodSummary(d1, {
        userId, fromIso: iso(yearStart(year - 1)), toIso: iso(from), src, estimate,
      }),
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
    artistLimit: 50,
    debutTrackLimit: 5,
    debutArtistLimit: 5,
    wantClock: true,
    wantArtistRaces: true,
    wantEdges: true,
  });

  const trackRows = agg.tracks;
  const artistRows = agg.artists;
  const days = agg.daily.map((d) => ({
    day: d.day,
    plays: Math.round(d.plays),
    minutes: d.minutes,
  }));

  const monthStart = (m) => Date.UTC(year, m, 1) - KST;
  const reach = Math.min(to, Date.now());
  const months = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, plays: 0, minutes: 0, days: 0 }));
  for (const d of days) {
    const m = months[Number(d.day.slice(5, 7)) - 1];
    m.plays += d.plays;
    m.minutes += d.minutes;
    m.days += 1;
  }
  for (const m of months) {
    m.minutes = Math.round(m.minutes);
    m.top = agg.trackRaces.find((r) => r.mo === m.month && r.place === 1) ?? null;
    m.artist = agg.artistRaces.find((r) => r.mo === m.month && r.place === 1) ?? null;
    if (monthStart(m.month - 1) >= reach) {
      m.first = null;
      m.last = null;
    } else {
      [m.first, m.last] = agg.monthEdges[m.month - 1];
    }
  }

  const runs = artistRows.slice(0, 5).map((a) => ({
    artist: a.artist,
    artist_key: a.artist_key,
    places: months
      .map((m) => agg.artistRaces.find((r) => r.mo === m.month && r.artist_key === a.artist_key) ?? null)
      .map((r) => (r ? { place: r.place, plays: Number(r.plays) } : null)),
  }));

  let streak = { days: 0, from: null, to: null };
  let cur = null;
  const dayIdx = (s) => Math.round(Date.parse(`${s}T00:00:00Z`) / DAY);
  for (const d of days) {
    if (cur && dayIdx(d.day) === dayIdx(cur.to) + 1) { cur.to = d.day; cur.days += 1; }
    else cur = { days: 1, from: d.day, to: d.day };
    if (cur.days > streak.days) streak = { ...cur };
  }

  const albums = new Map();
  for (const t of trackRows) {
    if (!t.album) continue;
    const k = `${t.artist_key}\u0000${t.album.toLowerCase()}`;
    const a = albums.get(k) ?? { album: t.album, artist: t.artist, artist_key: t.artist_key, plays: 0, tracks: 0, track: t.track, track_key: t.track_key };
    a.plays += Number(t.plays);
    a.tracks += 1;
    albums.set(k, a);
  }

  const plays = days.reduce((s, d) => s + d.plays, 0);
  const minutes = Math.round(days.reduce((s, d) => s + d.minutes, 0));
  const busiest = days.reduce((a, b) => (!a || b.plays > a.plays ? b : a), null);
  const span = live ? Math.floor((Date.now() + KST) / DAY) - Math.round((from + KST) / DAY) + 1 : Math.round((to - from) / DAY);
  const top10 = artistRows.slice(0, 10).reduce((s, a) => s + Number(a.plays), 0);

  const genres = await genresFor([...artistRows.map((r) => r.artist), ...trackRows.slice(0, 25).map((r) => r.artist)]);

  return NextResponse.json({
    year, live, from: iso(from), to: iso(to), estimate, genres,
    tracks: trackRows,
    artists: artistRows,
    albums: [...albums.values()].sort((a, b) => b.plays - a.plays).slice(0, 10),
    months, runs, days,
    rounds: {
      tracks: agg.trackRaces.map(({ mo, place, artist, track, artist_key, track_key, plays: p }) => ({ mo, place, artist, track, artist_key, track_key, plays: p })),
      artists: agg.artistRaces.map(({ mo, place, artist, artist_key, plays: p }) => ({ mo, place, artist, artist_key, plays: p })),
    },
    sources: agg.sources,
    sourceDays: agg.sourceDays,
    clock: agg.clock,
    debuts: {
      total: agg.debutTracksTotal,
      top: agg.debutTracks,
      artists: agg.debutArtistsTotal,
      topArtists: agg.debutArtists,
    },
    first: agg.first,
    last: live ? null : agg.last,
    summary: {
      plays, minutes,
      days: days.length,
      span: Math.max(1, span),
      tracks: agg.trackCount,
      artists: agg.artistCount,
      busiest,
      streak,
      top10Share: plays ? top10 / plays : 0,
      prev,
    },
  });
}
