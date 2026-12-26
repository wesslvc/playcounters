/**
 * Single-pass Replay computation over Cloudflare D1.
 *
 * Replaces 11 concurrent RPCs (/api/replay) and 40 concurrent RPCs
 * (/api/replay/year) with 1 indexed scan of the window's plays + 1 small
 * prior-keys scan + 1 tiny previous-period query — cutting D1 resource usage
 * by ~15–20x and eliminating D1 overload errors.
 */
import { applySongNames, loadSongNames } from './songNames.js';

const KST = 9 * 3600e3;
const DAY = 864e5;

function sourceSql(src) {
  if (src === 'youtube') return "source = 'youtube'";
  if (src === 'spotify') return "source IN ('live', 'import')";
  if (src === 'apple') return "source IN ('apple', 'listenbrainz', 'lastfm')";
  return '1=1';
}

function matchesSource(source, filter) {
  if (filter === 'youtube') return source === 'youtube';
  if (filter === 'spotify') return source === 'live' || source === 'import';
  if (filter === 'apple') return source === 'apple' || source === 'listenbrainz' || source === 'lastfm';
  return true;
}

function serviceOf(source) {
  if (source === 'live' || source === 'import') return 'spotify';
  if (source === 'youtube') return 'youtube';
  return 'apple';
}

function kstParts(iso) {
  const ms = Date.parse(iso) + KST;
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + 1;
  const dayNum = Math.floor(ms / DAY);
  const day = d.toISOString().slice(0, 10);
  const hr = d.getUTCHours();
  const dow0 = d.getUTCDay(); // 0=Sun..6=Sat
  const dow = dow0 === 0 ? 7 : dow0; // ISO 1=Mon..7=Sun
  const wkNum = Math.floor((dayNum - ((dow - 1))) / 7);
  return { y, m, day, dayNum, wkNum, hr, dow };
}

function pickMode(freqMap) {
  let best = null;
  let bestC = -1;
  for (const [k, c] of freqMap) {
    if (c > bestC || (c === bestC && k < best)) {
      best = k;
      bestC = c;
    }
  }
  return best;
}

function inc(map, k, by = 1) {
  map.set(k, (map.get(k) ?? 0) + by);
}

/**
 * Fetch the window's counted plays in ONE indexed scan (`plays_user_time`)
 * plus distinct prior `(artist_key, track_key)` before `fromIso`.
 */
export async function fetchReplayBase(d1, { userId, fromIso, toIso, src }) {
  const windowSql = `
    SELECT played_at, artist, track, album, ms_played, source,
           artist_key, track_key, est_plays, est_ms
    FROM plays
    WHERE user_id = ? AND played_at >= ? AND played_at < ?
      AND (ms_played >= 30000 OR source = 'youtube')
    ORDER BY played_at ASC
  `;
  const priorSql = `
    SELECT DISTINCT artist_key, track_key
    FROM plays
    WHERE user_id = ? AND played_at < ?
      AND (ms_played >= 30000 OR source = 'youtube')
      AND ${sourceSql(src)}
  `;
  const [winRes, priorRes, names] = await Promise.all([
    d1.prepare(windowSql).bind(userId, fromIso, toIso).all(),
    d1.prepare(priorSql).bind(userId, fromIso).all(),
    loadSongNames(d1),
  ]);

  const priorTracks = new Set();
  const priorArtists = new Set();
  for (const r of priorRes.results ?? []) {
    priorArtists.add(r.artist_key);
    priorTracks.add(`${r.artist_key}\u0000${r.track_key ?? ''}`);
  }
  return { rows: applySongNames(names, winRes.results ?? []), priorTracks, priorArtists };
}

/**
 * Fetch previous year's total plays & minutes in ONE 1-row aggregate query.
 */
export async function fetchPrevPeriodSummary(d1, { userId, fromIso, toIso, src, estimate }) {
  const playsExpr = estimate ? 'SUM(est_plays)' : 'CAST(COUNT(*) AS REAL)';
  const msExpr = estimate
    ? "SUM(CASE WHEN source = 'youtube' AND est_ms > 0 THEN est_ms ELSE COALESCE(ms_played, 0) END) / 60000.0"
    : 'SUM(COALESCE(ms_played, 0)) / 60000.0';
  const sql = `
    SELECT COUNT(*) AS cnt, ${playsExpr} AS plays, ${msExpr} AS minutes
    FROM plays
    WHERE user_id = ? AND played_at >= ? AND played_at < ?
      AND (ms_played >= 30000 OR source = 'youtube')
      AND ${sourceSql(src)}
  `;
  const row = await d1.prepare(sql).bind(userId, fromIso, toIso).first();
  if (!row || Number(row.cnt) === 0) return null;
  return {
    plays: Math.round(Number(row.plays ?? 0)),
    minutes: Math.round(Number(row.minutes ?? 0)),
  };
}

/**
 * Fetch previous quarter's top 200 track keys in ONE simple GROUP BY query.
 */
export async function fetchPrevQuarterRanks(d1, { userId, fromIso, toIso, src, estimate }) {
  const playsExpr = estimate ? 'CAST(ROUND(SUM(est_plays)) AS INTEGER)' : 'COUNT(*)';
  const sql = `
    SELECT artist_key, track_key, ${playsExpr} AS plays
    FROM plays
    WHERE user_id = ? AND played_at >= ? AND played_at < ?
      AND (ms_played >= 30000 OR source = 'youtube')
      AND ${sourceSql(src)}
    GROUP BY artist_key, track_key
    ORDER BY plays DESC, artist_key ASC, COALESCE(track_key, '') ASC
    LIMIT 200
  `;
  const { results } = await d1.prepare(sql).bind(userId, fromIso, toIso).all();
  const prevRank = {};
  (results ?? []).forEach((r, i) => {
    prevRank[`${r.artist_key}\u0000${r.track_key}`] = i + 1;
  });
  return prevRank;
}

/**
 * Compute all Replay aggregates in a single pass over `rows` (already ordered
 * by `played_at ASC`).
 */
export function aggregateReplay(rows, {
  src,
  estimate,
  priorTracks,
  priorArtists,
  trackLimit = 100,
  artistLimit = 50,
  debutTrackLimit = 5,
  debutArtistLimit = 5,
  wantClock = false,
  wantArtistRaces = false,
  wantEdges = false,
}) {
  // All-service totals & daily (independent of `src` filter, YouTube calibrated)
  const srcTotalsMap = new Map(); // service -> { plays, ms }
  const srcDaysMap = new Map();   // day\0service -> { day, service, plays }

  // Source-filtered aggregates
  const trackMap = new Map();     // ak\0tk -> stats
  const artistMap = new Map();    // ak -> stats
  const dailyMap = new Map();     // day -> { day, plays, ms, yt }
  const monthTracks = new Map();  // ym -> Map(ak\0tk -> stats)
  const monthArtists = new Map(); // ym -> Map(ak -> stats)
  const clockGrid = new Map();    // dow|hr -> plays
  const clockHour = Array.from({ length: 24 }, () => new Map()); // hr -> Map(ak\0tk -> stats)

  let firstPlay = null;
  let lastPlay = null;
  const monthEdges = Array.from({ length: 12 }, () => [null, null]);

  for (const r of rows) {
    const p = kstParts(r.played_at);
    const isYt = r.source === 'youtube';
    const estPlays = Number(r.est_plays ?? 1);
    const estMs = Number(r.est_ms ?? 0);
    const msPlayed = Number(r.ms_played ?? 0);

    // 1. Platform totals/daily (always across all services, YouTube calibrated)
    const svc = serviceOf(r.source);
    const svcPlays = isYt ? estPlays : 1;
    const svcMs = isYt && estMs > 0 ? estMs : msPlayed;
    let st = srcTotalsMap.get(svc);
    if (!st) { st = { service: svc, plays: 0, ms: 0 }; srcTotalsMap.set(svc, st); }
    st.plays += svcPlays;
    st.ms += svcMs;

    const sdKey = `${p.day}\u0000${svc}`;
    let sd = srcDaysMap.get(sdKey);
    if (!sd) { sd = { day: p.day, service: svc, plays: 0 }; srcDaysMap.set(sdKey, sd); }
    sd.plays += svcPlays;

    // 2. Source-filtered metrics
    if (!matchesSource(r.source, src)) continue;

    const w = estimate ? estPlays : 1;
    const dur = estimate && isYt && estMs > 0 ? estMs : msPlayed;
    const ak = r.artist_key;
    const tk = r.track_key ?? '';
    const tKey = `${ak}\u0000${tk}`;

    if (wantEdges) {
      const edgeObj = {
        played_at: r.played_at,
        artist: r.artist,
        track: r.track,
        artist_key: ak,
        track_key: r.track_key ?? null,
      };
      if (!firstPlay) firstPlay = edgeObj;
      lastPlay = edgeObj;
      const mi = p.m - 1;
      if (!monthEdges[mi][0]) monthEdges[mi][0] = edgeObj;
      monthEdges[mi][1] = edgeObj;
    }

    // Daily totals
    let dd = dailyMap.get(p.day);
    if (!dd) { dd = { day: p.day, plays: 0, ms: 0, yt: false }; dailyMap.set(p.day, dd); }
    dd.plays += w;
    dd.ms += dur;
    if (isYt) dd.yt = true;

    // Track aggregate
    let tr = trackMap.get(tKey);
    if (!tr) {
      tr = {
        ak, tk,
        artistFreq: new Map(), trackFreq: new Map(),
        album: null, rawPlays: 0, wPlays: 0, ms: 0,
        days: new Set(), weeks: new Set(),
        first_at: r.played_at, last_at: r.played_at, yt: false,
      };
      trackMap.set(tKey, tr);
    }
    inc(tr.artistFreq, r.artist);
    inc(tr.trackFreq, r.track);
    if (r.album) tr.album = r.album; // rows are ASC, so last non-empty is newest
    tr.rawPlays += 1;
    tr.wPlays += w;
    tr.ms += dur;
    tr.days.add(p.dayNum);
    tr.weeks.add(p.wkNum);
    tr.last_at = r.played_at;
    if (isYt) tr.yt = true;

    // Artist aggregate
    let ar = artistMap.get(ak);
    if (!ar) {
      ar = {
        ak,
        artistFreq: new Map(),
        rawPlays: 0, wPlays: 0, ms: 0,
        days: new Set(), weeks: new Set(),
        first_at: r.played_at, last_at: r.played_at, yt: false,
      };
      artistMap.set(ak, ar);
    }
    inc(ar.artistFreq, r.artist);
    ar.rawPlays += 1;
    ar.wPlays += w;
    ar.ms += dur;
    ar.days.add(p.dayNum);
    ar.weeks.add(p.wkNum);
    ar.last_at = r.played_at;
    if (isYt) ar.yt = true;

    // Monthly races (tracks)
    const ym = p.y * 100 + p.m;
    let mtm = monthTracks.get(ym);
    if (!mtm) { mtm = new Map(); monthTracks.set(ym, mtm); }
    let mt = mtm.get(tKey);
    if (!mt) {
      mt = { yr: p.y, mo: p.m, ak, tk, artistFreq: new Map(), trackFreq: new Map(), wPlays: 0, last_at: r.played_at, yt: false };
      mtm.set(tKey, mt);
    }
    inc(mt.artistFreq, r.artist);
    inc(mt.trackFreq, r.track);
    mt.wPlays += w;
    mt.last_at = r.played_at;
    if (isYt) mt.yt = true;

    // Monthly races (artists)
    if (wantArtistRaces) {
      let mam = monthArtists.get(ym);
      if (!mam) { mam = new Map(); monthArtists.set(ym, mam); }
      let ma = mam.get(ak);
      if (!ma) {
        ma = { yr: p.y, mo: p.m, ak, artistFreq: new Map(), wPlays: 0, last_at: r.played_at, yt: false };
        mam.set(ak, ma);
      }
      inc(ma.artistFreq, r.artist);
      ma.wPlays += w;
      ma.last_at = r.played_at;
      if (isYt) ma.yt = true;
    }

    // Clock (weekday x hour + top song per hour)
    if (wantClock) {
      const ck = `${p.dow}:${p.hr}`;
      clockGrid.set(ck, (clockGrid.get(ck) ?? 0) + w);
      const hm = clockHour[p.hr];
      let hs = hm.get(tKey);
      if (!hs) {
        hs = { ak, tk, artistFreq: new Map(), trackFreq: new Map(), wPlays: 0 };
        hm.set(tKey, hs);
      }
      inc(hs.artistFreq, r.artist);
      inc(hs.trackFreq, r.track);
      hs.wPlays += w;
    }
  }

  // Build top tracks
  const tracks = [...trackMap.values()]
    .map((t) => ({
      artist: pickMode(t.artistFreq),
      track: pickMode(t.trackFreq),
      album: t.album,
      plays: estimate ? Math.round(t.wPlays) : t.rawPlays,
      days: t.days.size,
      weeks: t.weeks.size,
      minutes: Math.trunc(t.ms / 60000),
      first_at: t.first_at,
      last_at: t.last_at,
      day_nums: null,
      yt: t.yt,
      artist_key: t.ak,
      track_key: t.tk || null,
    }))
    .sort((a, b) => (b.plays - a.plays)
      || (a.artist_key < b.artist_key ? -1 : a.artist_key > b.artist_key ? 1 : 0)
      || ((a.track_key ?? '') < (b.track_key ?? '') ? -1 : (a.track_key ?? '') > (b.track_key ?? '') ? 1 : 0))
    .slice(0, trackLimit);

  // Build top artists
  const artists = [...artistMap.values()]
    .map((a) => ({
      artist: pickMode(a.artistFreq),
      track: null,
      album: null,
      plays: estimate ? Math.round(a.wPlays) : a.rawPlays,
      days: a.days.size,
      weeks: a.weeks.size,
      minutes: Math.trunc(a.ms / 60000),
      first_at: a.first_at,
      last_at: a.last_at,
      day_nums: null,
      yt: a.yt,
      artist_key: a.ak,
      track_key: null,
    }))
    .sort((a, b) => (b.plays - a.plays)
      || (a.artist_key < b.artist_key ? -1 : a.artist_key > b.artist_key ? 1 : 0))
    .slice(0, artistLimit);

  // Build daily totals (unrounded floats matching daily_totals RPC)
  const daily = [...dailyMap.values()]
    .sort((a, b) => (a.day < b.day ? -1 : 1))
    .map((d) => ({ day: d.day, plays: d.plays, minutes: d.ms / 60000, yt: d.yt }));

  // Build monthly races helper
  const buildRaces = (monthMap, isArtists) => {
    const entriesMap = new Map();
    const artistEntriesMap = new Map();
    for (const m of monthMap.values()) {
      for (const [k, item] of m) {
        inc(entriesMap, k);
        inc(artistEntriesMap, item.ak);
      }
    }
    const out = [];
    for (const ym of [...monthMap.keys()].sort((a, b) => a - b)) {
      const list = [...monthMap.get(ym).values()].map((item) => ({
        ...item,
        plays: estimate ? Math.round(item.wPlays) : Math.round(item.wPlays),
      }));
      list.sort((a, b) => (b.plays - a.plays)
        || (b.last_at > a.last_at ? 1 : b.last_at < a.last_at ? -1 : 0)
        || (a.ak < b.ak ? -1 : a.ak > b.ak ? 1 : 0)
        || ((a.tk ?? '') < (b.tk ?? '') ? -1 : (a.tk ?? '') > (b.tk ?? '') ? 1 : 0));
      let place = 0;
      for (let i = 0; i < list.length; i++) {
        if (i === 0 || list[i].plays !== list[i - 1].plays || list[i].last_at !== list[i - 1].last_at) {
          place = i + 1;
        }
        if (place > 10) break;
        const it = list[i];
        const k = isArtists ? it.ak : `${it.ak}\u0000${it.tk}`;
        out.push({
          yr: it.yr,
          mo: it.mo,
          place,
          artist: pickMode(it.artistFreq),
          track: isArtists ? null : pickMode(it.trackFreq),
          plays: it.plays,
          last_at: it.last_at,
          yt: it.yt,
          artist_key: it.ak,
          track_key: isArtists ? null : (it.tk || null),
          entries: entriesMap.get(k) ?? 1,
          artist_entries: artistEntriesMap.get(it.ak) ?? 1,
        });
      }
    }
    return out;
  };

  const trackRaces = buildRaces(monthTracks, false);
  const artistRaces = wantArtistRaces ? buildRaces(monthArtists, true) : [];

  // Build debuts (matching window_debuts RPC: raw count, first_at >= from)
  const debutTrackList = [];
  for (const [k, t] of trackMap) {
    if (priorTracks.has(k)) continue;
    debutTrackList.push({
      artist: pickMode(t.artistFreq),
      track: pickMode(t.trackFreq),
      artist_key: t.ak,
      track_key: t.tk || null,
      plays: t.rawPlays,
      first_at: t.first_at,
    });
  }
  debutTrackList.sort((a, b) => (b.plays - a.plays)
    || (a.first_at < b.first_at ? -1 : a.first_at > b.first_at ? 1 : 0)
    || (a.artist_key < b.artist_key ? -1 : a.artist_key > b.artist_key ? 1 : 0));
  const debutTracksTotal = debutTrackList.length;
  const debutTracks = debutTrackList.slice(0, debutTrackLimit).map((x) => ({ ...x, total: debutTracksTotal }));

  const debutArtistList = [];
  for (const [ak, a] of artistMap) {
    if (priorArtists.has(ak)) continue;
    debutArtistList.push({
      artist: pickMode(a.artistFreq),
      track: null,
      artist_key: ak,
      track_key: null,
      plays: a.rawPlays,
      first_at: a.first_at,
    });
  }
  debutArtistList.sort((a, b) => (b.plays - a.plays)
    || (a.first_at < b.first_at ? -1 : a.first_at > b.first_at ? 1 : 0)
    || (a.artist_key < b.artist_key ? -1 : a.artist_key > b.artist_key ? 1 : 0));
  const debutArtistsTotal = debutArtistList.length;
  const debutArtists = debutArtistList.slice(0, debutArtistLimit).map((x) => ({ ...x, total: debutArtistsTotal }));

  // Build clock
  let clock = { grid: [], tops: [] };
  if (wantClock) {
    const grid = [...clockGrid.entries()].map(([k, w]) => {
      const [dow, hr] = k.split(':').map(Number);
      return [dow, hr, Math.round(w)];
    });
    const tops = [];
    for (let hr = 0; hr < 24; hr++) {
      const list = [...clockHour[hr].values()];
      if (!list.length) continue;
      list.sort((a, b) => (b.wPlays - a.wPlays)
        || (a.ak < b.ak ? -1 : a.ak > b.ak ? 1 : 0)
        || (a.tk < b.tk ? -1 : a.tk > b.tk ? 1 : 0));
      const top = list[0];
      tops.push({
        hour: hr,
        artist: pickMode(top.artistFreq),
        track: pickMode(top.trackFreq),
        artist_key: top.ak,
        track_key: top.tk || null,
        plays: Math.round(top.wPlays),
      });
    }
    clock = { grid, tops };
  }

  // Platform totals & daily
  const sources = [...srcTotalsMap.values()].map((s) => ({
    service: s.service,
    plays: Math.round(s.plays),
    minutes: Math.round(s.ms / 60000),
  }));
  const sourceDays = [...srcDaysMap.values()]
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.service < b.service ? -1 : 1))
    .map((d) => ({ day: d.day, service: d.service, plays: Math.round(d.plays) }));

  return {
    tracks,
    artists,
    daily,
    trackRaces,
    artistRaces,
    trackCount: trackMap.size,
    artistCount: artistMap.size,
    debutTracksTotal,
    debutTracks,
    debutArtistsTotal,
    debutArtists,
    clock,
    first: firstPlay,
    last: lastPlay,
    monthEdges,
    sources,
    sourceDays,
  };
}
