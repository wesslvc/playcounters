import { NextResponse } from 'next/server';
import { db, currentUserId } from '@/lib/db';
import { rpcAll } from '@/lib/rpcPage';
import { genresFor } from '@/lib/families';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const TZ = 'Asia/Seoul';
const KST = 9 * 3600e3;
const DAY = 864e5;
const yearStart = (y) => Date.UTC(y, 0, 1) - KST;
const iso = (ms) => new Date(ms).toISOString();

/**
 * A whole year's Replay — the year-end wrap: the tops, the year month by
 * month, every day of it, the hours of the day, the artists' runs through
 * the monthly races, what was new, and the records the year set.
 */
export async function GET(req) {
  const userId = currentUserId();
  if (!userId) return NextResponse.json({ error: 'not signed in' }, { status: 401 });
  const sp = req.nextUrl.searchParams;
  const year = Number(sp.get('year'));
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    return NextResponse.json({ error: 'year required' }, { status: 400 });
  }
  const src = ['spotify', 'youtube'].includes(sp.get('source')) ? sp.get('source') : 'all';
  const estimate = sp.get('estimate') === '1';

  const from = yearStart(year);
  const to = yearStart(year + 1);
  const live = Date.now() < to;
  const base = { p_user: userId, p_tz: TZ, p_source: src };
  const win = { p_from: iso(from), p_to: iso(to) };
  const top = (mode, limit) => db.rpc('top_items', {
    ...base, ...win, p_mode: mode, p_limit: limit, p_days: false, p_estimate: estimate,
  });
  const edge = (asc, a = from, b = to) => {
    let q = db.from('plays').select('played_at, artist, track, artist_key, track_key')
      .eq('user_id', userId).gte('played_at', iso(a)).lt('played_at', iso(b))
      .or('ms_played.gte.30000,source.eq.youtube');
    if (src === 'youtube') q = q.eq('source', 'youtube');
    if (src === 'spotify') q = q.neq('source', 'youtube');
    return q.order('played_at', { ascending: asc }).limit(1);
  };

  const [tracks, artists, daily, prevDaily, trackRaces, artistRaces, debuts, debutArtists,
    artistCount, trackCount, clock, first, last, srcTotals, srcDays] = await Promise.all([
    top('tracks', 100),
    top('artists', 50),
    rpcAll('daily_totals', { ...base, ...win, p_estimate: estimate }, 400),
    rpcAll('daily_totals', { ...base, p_from: iso(yearStart(year - 1)), p_to: iso(from), p_estimate: estimate }, 400),
    rpcAll('season_races', { ...base, ...win, p_mode: 'tracks', p_estimate: estimate }, 400),
    rpcAll('season_races', { ...base, ...win, p_mode: 'artists', p_estimate: estimate }, 400),
    db.rpc('window_debuts', { ...base, ...win, p_mode: 'tracks', p_limit: 5 }),
    db.rpc('window_debuts', { ...base, ...win, p_mode: 'artists', p_limit: 5 }),
    db.rpc('item_count', { ...base, ...win, p_mode: 'artists' }),
    db.rpc('item_count', { ...base, ...win, p_mode: 'tracks' }),
    db.rpc('play_clock', { ...base, ...win, p_estimate: estimate }),
    edge(true),
    edge(false),
    db.rpc('source_totals', { p_user: userId, ...win }),
    rpcAll('source_daily', { p_user: userId, ...win, p_tz: TZ }, 1500),
  ]);
  // each month's first and last song (Korean time), the year at a glance
  const monthStart = (m) => Date.UTC(year, m, 1) - KST;
  const reach = Math.min(to, Date.now());
  const edges = await Promise.all(Array.from({ length: 12 }, (_, m) => (monthStart(m) >= reach
    ? Promise.resolve([null, null])
    : Promise.all([edge(true, monthStart(m), monthStart(m + 1)), edge(false, monthStart(m), monthStart(m + 1))])
      .then(([f, l]) => [f.data?.[0] ?? null, l.data?.[0] ?? null]))));
  const failed = [tracks, artists, daily].find((r) => r.error);
  if (failed) return NextResponse.json({ error: failed.error.message }, { status: 500 });

  const trackRows = tracks.data ?? [];
  const artistRows = artists.data ?? [];
  const days = (daily.data ?? []).map((d) => ({ day: String(d.day).slice(0, 10), plays: Math.round(Number(d.plays)), minutes: Number(d.minutes) }));

  // the year, month by month
  const months = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, plays: 0, minutes: 0, days: 0 }));
  for (const d of days) {
    const m = months[Number(d.day.slice(5, 7)) - 1];
    m.plays += d.plays; m.minutes += d.minutes; m.days += 1;
  }
  for (const m of months) {
    m.minutes = Math.round(m.minutes);
    m.top = (trackRaces.data ?? []).find((r) => r.mo === m.month && r.place === 1) ?? null;
    m.artist = (artistRaces.data ?? []).find((r) => r.mo === m.month && r.place === 1) ?? null;
    [m.first, m.last] = edges[m.month - 1];
  }

  // the five biggest artists' places in each month's race (null: outside the ten)
  const runs = artistRows.slice(0, 5).map((a) => ({
    artist: a.artist, artist_key: a.artist_key,
    places: months.map((m) => (artistRaces.data ?? []).find((r) => r.mo === m.month && r.artist_key === a.artist_key) ?? null)
      .map((r) => (r ? { place: r.place, plays: Number(r.plays) } : null)),
  }));

  // longest run of days in a row with something played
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

  const total = (rows) => rows.reduce((s, d) => s + Number(d.plays), 0);
  const plays = total(days);
  const minutes = Math.round(days.reduce((s, d) => s + d.minutes, 0));
  const prevRows = prevDaily.data ?? [];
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
    // every monthly race's top ten, songs and artists, for the standings tower
    rounds: {
      tracks: (trackRaces.data ?? []).map(({ mo, place, artist, track, artist_key, track_key, plays }) => ({ mo, place, artist, track, artist_key, track_key, plays })),
      artists: (artistRaces.data ?? []).map(({ mo, place, artist, artist_key, plays }) => ({ mo, place, artist, artist_key, plays })),
    },
    sources: srcTotals.data ?? [],
    sourceDays: srcDays.data ?? [],
    clock: clock.data ?? { grid: [], tops: [] },
    debuts: {
      total: Number(debuts.data?.[0]?.total ?? 0),
      top: debuts.data ?? [],
      artists: Number(debutArtists.data?.[0]?.total ?? 0),
      topArtists: debutArtists.data ?? [],
    },
    first: first.data?.[0] ?? null,
    last: live ? null : last.data?.[0] ?? null,
    summary: {
      plays, minutes,
      days: days.length,
      span: Math.max(1, span),
      tracks: trackCount.error ? trackRows.length : Number(trackCount.data),
      artists: artistCount.error ? artistRows.length : Number(artistCount.data),
      busiest,
      streak,
      top10Share: plays ? top10 / plays : 0,
      prev: prevRows.length ? {
        plays: Math.round(total(prevRows)),
        minutes: Math.round(prevRows.reduce((s, d) => s + Number(d.minutes), 0)),
      } : null,
    },
  });
}
