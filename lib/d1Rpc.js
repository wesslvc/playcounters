/**
 * Cloudflare D1 (SQLite) implementation of all Postgres RPC functions from
 * supabase/schema.sql.
 *
 * Every function returns the exact same shape and field types that the
 * Next.js API routes expect from Supabase PostgREST `.rpc()`.
 */

import { normArtist, normTrack, normIso } from './norm.js';
import { loadAliasMaps } from './d1Query.js';
import { needsName, parseTitle, sameSongs } from './sameSong.js';
import { applySongNames, forgetSongNames, loadSongNames } from './songNames.js';

const DAY_MS = 86400e3;

function tzOffsetMs(tz) {
  if (!tz || tz === 'Asia/Seoul' || tz === 'KST') return 9 * 3600e3;
  if (tz === 'UTC' || tz === 'Etc/UTC') return 0;
  return 9 * 3600e3;
}

function tzModifier(tz) {
  const hrs = Math.round(tzOffsetMs(tz) / 3600e3);
  return `${hrs >= 0 ? '+' : ''}${hrs} hours`;
}

function sourceSql(src) {
  if (src === 'youtube') return "p.source = 'youtube'";
  if (src === 'spotify') return "p.source IN ('live', 'import')";
  if (src === 'apple') return "p.source IN ('apple', 'listenbrainz', 'lastfm')";
  return '1=1';
}

function dayToNum(dayStr) {
  return Math.round(Date.parse(`${dayStr}T00:00:00Z`) / DAY_MS);
}

function numToDay(n) {
  return new Date(n * DAY_MS).toISOString().slice(0, 10);
}

function isoWeekMonday(dayStr) {
  const d = new Date(`${dayStr}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // Mon=0..Sun=6
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}

function monthEnd(ym01) {
  const [y, m] = ym01.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

function kstDayOf(iso, tz) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms + tzOffsetMs(tz)).toISOString().slice(0, 10);
}

function kstMinuteOf(iso, tz) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms + tzOffsetMs(tz)).toISOString().slice(0, 16);
}

function round1(x) {
  return Math.round(x * 10) / 10;
}

function round2(x) {
  return Math.round(x * 100) / 100;
}

async function execBatch(d1, stmts, size = 40) {
  for (let i = 0; i < stmts.length; i += size) {
    await d1.batch(stmts.slice(i, i + size));
  }
}

// ---------- helper: merge_artist / merge_track ----------

async function mergeArtist(d1, fromKey, intoKey) {
  if (!fromKey || !intoKey || fromKey === intoKey) return 0;
  await d1.batch([
    d1.prepare('INSERT INTO artist_aliases (alias_key, canonical_key) VALUES (?, ?) ON CONFLICT (alias_key) DO UPDATE SET canonical_key = excluded.canonical_key').bind(fromKey, intoKey),
    d1.prepare('UPDATE artist_aliases SET canonical_key = ? WHERE canonical_key = ?').bind(intoKey, fromKey),
    d1.prepare('INSERT OR IGNORE INTO track_aliases (artist_key, alias_key, canonical_key) SELECT ?, alias_key, canonical_key FROM track_aliases WHERE artist_key = ?').bind(intoKey, fromKey),
    d1.prepare('DELETE FROM track_aliases WHERE artist_key = ?').bind(fromKey),
  ]);
  // Re-resolve plays with artist_key = fromKey (including any track alias on intoKey)
  const aliases = await loadAliasMaps(d1);
  const rows = (await d1.prepare('SELECT user_id, played_at, artist, track FROM plays WHERE artist_key = ?').bind(fromKey).all()).results ?? [];
  const stmts = rows.map((r) =>
    d1.prepare('UPDATE plays SET artist_key = ?, track_key = ? WHERE user_id = ? AND played_at = ?')
      .bind(aliases.resolveArtist(r.artist), aliases.resolveTrack(r.track, r.artist), r.user_id, r.played_at),
  );
  await execBatch(d1, stmts);
  await d1.prepare('DELETE FROM track_credits WHERE artist_key = ?').bind(fromKey).run();
  return rows.length;
}

async function mergeTrack(d1, artistKey, fromKey, intoKey) {
  if (!artistKey || !fromKey || !intoKey || fromKey === intoKey) return 0;
  await d1.batch([
    d1.prepare('INSERT INTO track_aliases (artist_key, alias_key, canonical_key) VALUES (?, ?, ?) ON CONFLICT (artist_key, alias_key) DO UPDATE SET canonical_key = excluded.canonical_key').bind(artistKey, fromKey, intoKey),
    d1.prepare('UPDATE track_aliases SET canonical_key = ? WHERE artist_key = ? AND canonical_key = ?').bind(intoKey, artistKey, fromKey),
  ]);
  const res = await d1.prepare('UPDATE plays SET track_key = ? WHERE artist_key = ? AND track_key = ?').bind(intoKey, artistKey, fromKey).run();
  await d1.prepare('DELETE FROM track_credits WHERE artist_key = ? AND track_key = ?').bind(artistKey, fromKey).run();
  return Number(res.meta?.changes ?? 0);
}

// ---------- RPC implementations ----------

const RPCS = {
  async has_youtube_estimate(d1, { p_user }) {
    const row = await d1.prepare('SELECT 1 AS ok FROM yt_estimate WHERE user_id = ? LIMIT 1').bind(p_user).first();
    return Boolean(row);
  },

  async first_play_at(d1, { p_user }) {
    const row = await d1.prepare('SELECT MIN(played_at) AS t FROM plays WHERE user_id = ?').bind(p_user).first();
    return row?.t ?? null;
  },

  async item_count(d1, { p_user, p_from, p_to, p_mode = 'tracks', p_source = 'all' }) {
    const fromIso = normIso(p_from);
    const toIso = normIso(p_to);
    const expr = p_mode === 'artists'
      ? 'COUNT(DISTINCT p.artist_key)'
      : "COUNT(DISTINCT p.artist_key || char(31) || COALESCE(p.track_key, ''))";
    const sql = `
      SELECT ${expr} AS n
      FROM plays p
      WHERE p.user_id = ? AND p.played_at >= ? AND p.played_at < ?
        AND (p.ms_played >= 30000 OR p.source = 'youtube')
        AND ${sourceSql(p_source)}
    `;
    const row = await d1.prepare(sql).bind(p_user, fromIso, toIso).first();
    return Number(row?.n ?? 0);
  },

  async play_calendar(d1, { p_user, p_tz = 'Asia/Seoul', p_source = 'all' }) {
    const tz = tzModifier(p_tz);
    const sql = `
      SELECT strftime('%Y-%m-%d', p.played_at, ?) AS day, COUNT(*) AS plays
      FROM plays p
      WHERE p.user_id = ?
        AND (p.ms_played >= 30000 OR p.source = 'youtube')
        AND ${sourceSql(p_source)}
      GROUP BY 1
      ORDER BY 1 DESC
    `;
    const { results } = await d1.prepare(sql).bind(tz, p_user).all();
    return (results ?? []).map((r) => ({ day: r.day, plays: Number(r.plays) }));
  },

  async daily_totals(d1, { p_user, p_from, p_to, p_tz = 'Asia/Seoul', p_source = 'all', p_estimate = false }) {
    const tz = tzModifier(p_tz);
    const fromIso = normIso(p_from);
    const toIso = normIso(p_to);
    const playsExpr = p_estimate ? 'SUM(p.est_plays)' : 'CAST(COUNT(*) AS REAL)';
    const msExpr = p_estimate
      ? "SUM(CASE WHEN p.source = 'youtube' AND p.est_ms > 0 THEN p.est_ms ELSE COALESCE(p.ms_played, 0) END) / 60000.0"
      : 'SUM(COALESCE(p.ms_played, 0)) / 60000.0';
    const sql = `
      SELECT strftime('%Y-%m-%d', p.played_at, ?) AS day,
             ${playsExpr} AS plays,
             ${msExpr} AS minutes,
             MAX(CASE WHEN p.source = 'youtube' THEN 1 ELSE 0 END) AS yt
      FROM plays p
      WHERE p.user_id = ? AND p.played_at >= ? AND p.played_at < ?
        AND (p.ms_played >= 30000 OR p.source = 'youtube')
        AND ${sourceSql(p_source)}
      GROUP BY 1
      ORDER BY 1 ASC
    `;
    const { results } = await d1.prepare(sql).bind(tz, p_user, fromIso, toIso).all();
    return (results ?? []).map((r) => ({
      day: r.day,
      plays: Number(r.plays),
      minutes: Number(r.minutes),
      yt: Boolean(r.yt),
    }));
  },

  async item_daily(d1, { p_user, p_artist, p_track = null, p_tz = 'Asia/Seoul', p_source = 'all', p_estimate = false, p_artist_key = null, p_track_key = null }) {
    const tz = tzModifier(p_tz);
    let ak = p_artist_key;
    let tk = p_track_key;
    if (!ak || (p_track != null && !tk)) {
      const aliases = await loadAliasMaps(d1);
      if (!ak) ak = aliases.resolveArtist(p_artist);
      if (p_track != null && !tk) tk = aliases.resolveTrack(p_track, p_artist);
    }
    const playsExpr = p_estimate ? 'SUM(p.est_plays)' : 'CAST(COUNT(*) AS REAL)';
    const msExpr = p_estimate
      ? "SUM(CASE WHEN p.source = 'youtube' AND p.est_ms > 0 THEN p.est_ms ELSE COALESCE(p.ms_played, 0) END) / 60000.0"
      : 'SUM(COALESCE(p.ms_played, 0)) / 60000.0';
    const trackFilter = p_track == null ? '' : ' AND p.track_key = ?';
    const params = p_track == null ? [tz, p_user, ak] : [tz, p_user, ak, tk];
    const sql = `
      SELECT strftime('%Y-%m-%d', p.played_at, ?) AS day,
             ${playsExpr} AS plays,
             ${msExpr} AS minutes,
             MAX(CASE WHEN p.source = 'youtube' THEN 1 ELSE 0 END) AS yt
      FROM plays p
      WHERE p.user_id = ? AND p.artist_key = ?${trackFilter}
        AND (p.ms_played >= 30000 OR p.source = 'youtube')
        AND ${sourceSql(p_source)}
      GROUP BY 1
      ORDER BY 1 ASC
    `;
    const { results } = await d1.prepare(sql).bind(...params).all();
    return (results ?? []).map((r) => ({
      day: r.day,
      plays: Number(r.plays),
      minutes: Number(r.minutes),
      yt: Boolean(r.yt),
    }));
  },

  async source_totals(d1, { p_user, p_from, p_to }) {
    const fromIso = normIso(p_from);
    const toIso = normIso(p_to);
    const sql = `
      SELECT CASE WHEN p.source IN ('live', 'import') THEN 'spotify'
                  WHEN p.source = 'youtube' THEN 'youtube'
                  ELSE 'apple' END AS service,
             CAST(ROUND(SUM(CASE WHEN p.source = 'youtube' THEN p.est_plays ELSE 1 END)) AS INTEGER) AS plays,
             CAST(ROUND(SUM(CASE WHEN p.source = 'youtube' AND p.est_ms > 0 THEN p.est_ms
                                 ELSE COALESCE(p.ms_played, 0) END) / 60000.0) AS INTEGER) AS minutes
      FROM plays p
      WHERE p.user_id = ? AND p.played_at >= ? AND p.played_at < ?
        AND (p.ms_played >= 30000 OR p.source = 'youtube')
      GROUP BY 1
    `;
    const { results } = await d1.prepare(sql).bind(p_user, fromIso, toIso).all();
    return (results ?? []).map((r) => ({ service: r.service, plays: Number(r.plays), minutes: Number(r.minutes) }));
  },

  async source_daily(d1, { p_user, p_from, p_to, p_tz = 'Asia/Seoul' }) {
    const tz = tzModifier(p_tz);
    const fromIso = normIso(p_from);
    const toIso = normIso(p_to);
    const sql = `
      SELECT strftime('%Y-%m-%d', p.played_at, ?) AS day,
             CASE WHEN p.source IN ('live', 'import') THEN 'spotify'
                  WHEN p.source = 'youtube' THEN 'youtube'
                  ELSE 'apple' END AS service,
             CAST(ROUND(SUM(CASE WHEN p.source = 'youtube' THEN p.est_plays ELSE 1 END)) AS INTEGER) AS plays
      FROM plays p
      WHERE p.user_id = ? AND p.played_at >= ? AND p.played_at < ?
        AND (p.ms_played >= 30000 OR p.source = 'youtube')
      GROUP BY 1, 2
      ORDER BY 1 ASC, 2 ASC
    `;
    const { results } = await d1.prepare(sql).bind(tz, p_user, fromIso, toIso).all();
    return (results ?? []).map((r) => ({ day: r.day, service: r.service, plays: Number(r.plays) }));
  },

  async item_sources(d1, { p_user, p_from, p_to, p_mode = 'tracks', p_artists = [] }) {
    if (!p_artists || !p_artists.length) return [];
    const fromIso = normIso(p_from);
    const toIso = normIso(p_to);
    const uniq = [...new Set(p_artists)];
    const tkExpr = p_mode === 'artists' ? 'NULL' : 'p.track_key';
    const out = [];
    for (let i = 0; i < uniq.length; i += 70) {
      const slice = uniq.slice(i, i + 70);
      const ph = slice.map(() => '?').join(', ');
      const sql = `
        SELECT p.artist_key,
               ${tkExpr} AS track_key,
               SUM(CASE WHEN p.source IN ('live', 'import') THEN 1 ELSE 0 END) AS spotify,
               SUM(CASE WHEN p.source IN ('listenbrainz', 'lastfm', 'apple') THEN 1 ELSE 0 END) AS apple,
               CAST(ROUND(SUM(CASE WHEN p.source = 'youtube' THEN p.est_plays ELSE 0 END)) AS INTEGER) AS youtube
        FROM plays p
        WHERE p.user_id = ? AND p.played_at >= ? AND p.played_at < ?
          AND (p.ms_played >= 30000 OR p.source = 'youtube')
          AND p.artist_key IN (${ph})
        GROUP BY 1, 2
      `;
      const { results } = await d1.prepare(sql).bind(p_user, fromIso, toIso, ...slice).all();
      for (const r of results ?? []) {
        out.push({
          artist_key: r.artist_key,
          track_key: r.track_key ?? null,
          spotify: Number(r.spotify),
          apple: Number(r.apple),
          youtube: Number(r.youtube),
        });
      }
    }
    return out;
  },

  async top_items(d1, { p_user, p_from, p_to, p_mode = 'tracks', p_tz = 'Asia/Seoul', p_limit = 250, p_source = 'all', p_days = false, p_estimate = false }) {
    const tz = tzModifier(p_tz);
    const fromIso = normIso(p_from);
    const toIso = normIso(p_to);
    const isArtists = p_mode === 'artists';
    const tkExpr = isArtists ? "''" : "COALESCE(p.track_key, '')";
    const playsExpr = p_estimate ? 'CAST(ROUND(SUM(p.est_plays)) AS INTEGER)' : 'COUNT(*)';
    const msExpr = p_estimate
      ? "CAST(SUM(CASE WHEN p.source = 'youtube' AND p.est_ms > 0 THEN p.est_ms ELSE COALESCE(p.ms_played, 0) END) / 60000 AS INTEGER)"
      : 'CAST(SUM(COALESCE(p.ms_played, 0)) / 60000 AS INTEGER)';
    const dayNumsExpr = p_days
      ? "GROUP_CONCAT(DISTINCT CAST(julianday(kst_day) - 2440587.5 AS INTEGER))"
      : 'NULL';

    const sql = `
      WITH base AS MATERIALIZED (
        SELECT p.artist, p.track, p.album, p.played_at, p.source,
               p.ms_played, p.est_plays, p.est_ms,
               p.artist_key AS ak,
               ${tkExpr} AS tk,
               strftime('%Y-%m-%d', p.played_at, ?) AS kst_day
        FROM plays p
        WHERE p.user_id = ? AND p.played_at >= ? AND p.played_at < ?
          AND (p.ms_played >= 30000 OR p.source = 'youtube')
          AND ${sourceSql(p_source)}
      ),
      agg AS (
        SELECT ak, tk,
               ${playsExpr} AS plays,
               COUNT(DISTINCT kst_day) AS days,
               COUNT(DISTINCT date(kst_day, '-' || ((CAST(strftime('%w', kst_day) AS INTEGER) + 6) % 7) || ' days')) AS weeks,
               ${msExpr} AS minutes,
               MIN(played_at) AS first_at,
               MAX(played_at) AS last_at,
               ${dayNumsExpr} AS day_nums_str,
               MAX(CASE WHEN source = 'youtube' THEN 1 ELSE 0 END) AS yt
        FROM base p
        GROUP BY ak, tk
        ORDER BY plays DESC, ak ASC, tk ASC
        LIMIT ?
      ),
      a_mode AS (
        SELECT ak, tk, artist FROM (
          SELECT b.ak, b.tk, b.artist,
                 ROW_NUMBER() OVER (PARTITION BY b.ak, b.tk ORDER BY COUNT(*) DESC, b.artist ASC) AS rn
          FROM base b
          JOIN agg g ON g.ak = b.ak AND g.tk = b.tk
          GROUP BY b.ak, b.tk, b.artist
        ) WHERE rn = 1
      )${isArtists ? '' : `,
      t_mode AS (
        SELECT ak, tk, track FROM (
          SELECT b.ak, b.tk, b.track,
                 ROW_NUMBER() OVER (PARTITION BY b.ak, b.tk ORDER BY COUNT(*) DESC, b.track ASC) AS rn
          FROM base b
          JOIN agg g ON g.ak = b.ak AND g.tk = b.tk
          GROUP BY b.ak, b.tk, b.track
        ) WHERE rn = 1
      ),
      al_last AS (
        SELECT ak, tk, album FROM (
          SELECT b.ak, b.tk, b.album,
                 ROW_NUMBER() OVER (PARTITION BY b.ak, b.tk ORDER BY b.played_at DESC) AS rn
          FROM base b
          JOIN agg g ON g.ak = b.ak AND g.tk = b.tk
          WHERE b.album IS NOT NULL AND b.album <> ''
        ) WHERE rn = 1
      )`}
      SELECT am.artist AS artist,
             ${isArtists ? 'NULL' : 'tm.track'} AS track,
             ${isArtists ? 'NULL' : 'al.album'} AS album,
             g.plays, g.days, g.weeks, g.minutes, g.first_at, g.last_at,
             g.day_nums_str, g.yt,
             g.ak AS artist_key,
             ${isArtists ? 'NULL' : "NULLIF(g.tk, '')"} AS track_key
      FROM agg g
      JOIN a_mode am ON am.ak = g.ak AND am.tk = g.tk
      ${isArtists ? '' : 'LEFT JOIN t_mode tm ON tm.ak = g.ak AND tm.tk = g.tk LEFT JOIN al_last al ON al.ak = g.ak AND al.tk = g.tk'}
      ORDER BY g.plays DESC, g.ak ASC, g.tk ASC
    `;

    const { results } = await d1.prepare(sql).bind(tz, p_user, fromIso, toIso, Number(p_limit)).all();
    return (results ?? []).map((r) => ({
      artist: r.artist,
      track: r.track ?? null,
      album: r.album ?? null,
      plays: Number(r.plays),
      days: Number(r.days),
      weeks: Number(r.weeks),
      minutes: Number(r.minutes),
      first_at: r.first_at,
      last_at: r.last_at,
      day_nums: p_days && r.day_nums_str
        ? r.day_nums_str.split(',').map(Number).sort((a, b) => a - b)
        : null,
      yt: Boolean(r.yt),
      artist_key: r.artist_key,
      track_key: r.track_key ?? null,
    }));
  },

  async prev_ranks(d1, { p_user, p_from, p_to, p_mode = 'tracks', p_tz = 'Asia/Seoul', p_source = 'all', p_estimate = false, p_artists = [] }) {
    if (!p_artists || !p_artists.length) return [];
    const tz = tzModifier(p_tz);
    const fromIso = normIso(p_from);
    const toIso = normIso(p_to);
    const isArtists = p_mode === 'artists';
    const tkExpr = isArtists ? "''" : "COALESCE(p.track_key, '')";
    const playsExpr = p_estimate ? 'CAST(ROUND(SUM(p.est_plays)) AS INTEGER)' : 'COUNT(*)';
    const msExpr = p_estimate
      ? "CAST(SUM(CASE WHEN p.source = 'youtube' AND p.est_ms > 0 THEN p.est_ms ELSE COALESCE(p.ms_played, 0) END) / 60000 AS INTEGER)"
      : 'CAST(SUM(COALESCE(p.ms_played, 0)) / 60000 AS INTEGER)';

    const sql = `
      WITH base AS (
        SELECT p.played_at, p.source, p.ms_played, p.est_plays, p.est_ms,
               p.artist_key AS ak,
               ${tkExpr} AS tk,
               strftime('%Y-%m-%d', p.played_at, ?) AS kst_day
        FROM plays p
        WHERE p.user_id = ? AND p.played_at >= ? AND p.played_at < ?
          AND (p.ms_played >= 30000 OR p.source = 'youtube')
          AND ${sourceSql(p_source)}
      ),
      agg AS (
        SELECT ak, tk,
               ${playsExpr} AS plays,
               COUNT(DISTINCT kst_day) AS days,
               COUNT(DISTINCT date(kst_day, '-' || ((CAST(strftime('%w', kst_day) AS INTEGER) + 6) % 7) || ' days')) AS weeks,
               ${msExpr} AS minutes,
               MAX(played_at) AS last_at
        FROM base p
        GROUP BY ak, tk
      )
      SELECT ak AS artist_key,
             ${isArtists ? 'NULL' : "NULLIF(tk, '')"} AS track_key,
             RANK() OVER (ORDER BY plays DESC, last_at DESC) AS r_plays,
             RANK() OVER (ORDER BY days DESC) AS r_days,
             RANK() OVER (ORDER BY weeks DESC) AS r_weeks,
             RANK() OVER (ORDER BY minutes DESC) AS r_minutes
      FROM agg
    `;
    const { results } = await d1.prepare(sql).bind(tz, p_user, fromIso, toIso).all();
    const want = new Set(p_artists);
    return (results ?? [])
      .filter((r) => want.has(r.artist_key))
      .map((r) => ({
        artist_key: r.artist_key,
        track_key: r.track_key ?? null,
        r_plays: Number(r.r_plays),
        r_days: Number(r.r_days),
        r_weeks: Number(r.r_weeks),
        r_minutes: Number(r.r_minutes),
      }));
  },

  async prior_items(d1, { p_user, p_before, p_mode = 'tracks', p_source = 'all' }) {
    const beforeIso = normIso(p_before);
    const isArtists = p_mode === 'artists';
    const tkExpr = isArtists ? "''" : "COALESCE(p.track_key, '')";
    const sql = `
      WITH base AS MATERIALIZED (
        SELECT p.artist, p.track, p.artist_key AS ak, ${tkExpr} AS tk
        FROM plays p
        WHERE p.user_id = ? AND p.played_at < ?
          AND (p.ms_played >= 30000 OR p.source = 'youtube')
          AND ${sourceSql(p_source)}
      ),
      a_mode AS (
        SELECT ak, tk, artist FROM (
          SELECT ak, tk, artist,
                 ROW_NUMBER() OVER (PARTITION BY ak, tk ORDER BY COUNT(*) DESC, artist ASC) AS rn
          FROM base GROUP BY ak, tk, artist
        ) WHERE rn = 1
      )${isArtists ? '' : `,
      t_mode AS (
        SELECT ak, tk, track FROM (
          SELECT ak, tk, track,
                 ROW_NUMBER() OVER (PARTITION BY ak, tk ORDER BY COUNT(*) DESC, track ASC) AS rn
          FROM base GROUP BY ak, tk, track
        ) WHERE rn = 1
      )`}
      SELECT am.artist, ${isArtists ? 'NULL' : 'tm.track'} AS track
      FROM a_mode am
      ${isArtists ? '' : 'LEFT JOIN t_mode tm ON tm.ak = am.ak AND tm.tk = am.tk'}
      ORDER BY am.ak ASC, am.tk ASC
    `;
    const { results } = await d1.prepare(sql).bind(p_user, beforeIso).all();
    return (results ?? []).map((r) => ({ artist: r.artist, track: r.track ?? null }));
  },

  async item_ranks(d1, { p_user, p_artist_key, p_track_key = null, p_tz = 'Asia/Seoul', p_source = 'all', p_estimate = false }) {
    const tz = tzModifier(p_tz);
    const isArtist = p_track_key == null;
    const tkExpr = isArtist ? "''" : "COALESCE(p.track_key, '')";
    const wExpr = p_estimate ? 'SUM(p.est_plays)' : 'CAST(COUNT(*) AS REAL)';
    const sql = `
      SELECT p.artist_key AS ak, ${tkExpr} AS tk,
             strftime('%Y-%m-01', p.played_at, ?) AS m,
             ${wExpr} AS n,
             MAX(p.played_at) AS last_at
      FROM plays p
      WHERE p.user_id = ?
        AND (p.ms_played >= 30000 OR p.source = 'youtube')
        AND ${sourceSql(p_source)}
      GROUP BY 1, 2, 3
    `;
    const { results } = await d1.prepare(sql).bind(tz, p_user).all();
    const targetTk = isArtist ? '' : p_track_key;
    const targetKey = `${p_artist_key}\u0000${targetTk}`;

    const byMonth = new Map(); // m -> array of { key, n, last_at }
    const byYear = new Map();  // y -> Map(key -> { n, last_at })
    const itemMonths = new Map(); // key -> Map(m -> { n, last_at })
    const allMonthsSet = new Set();

    for (const r of results ?? []) {
      const key = `${r.ak}\u0000${r.tk}`;
      const n = Number(r.n);
      const last = r.last_at;
      allMonthsSet.add(r.m);

      if (!byMonth.has(r.m)) byMonth.set(r.m, []);
      byMonth.get(r.m).push({ key, n, last_at: last });

      const y = `${r.m.slice(0, 4)}-01-01`;
      if (!byYear.has(y)) byYear.set(y, new Map());
      const ym = byYear.get(y);
      const prevY = ym.get(key);
      if (prevY) {
        prevY.n += n;
        if (last > prevY.last_at) prevY.last_at = last;
      } else {
        ym.set(key, { key, n, last_at: last });
      }

      if (!itemMonths.has(key)) itemMonths.set(key, new Map());
      itemMonths.get(key).set(r.m, { n, last_at: last });
    }

    const out = [];
    const rankInList = (list) => {
      const me = list.find((x) => x.key === targetKey);
      if (!me) return null;
      const myPlays = Math.round(me.n);
      let ahead = 0;
      for (const x of list) {
        const xp = Math.round(x.n);
        if (xp > myPlays || (xp === myPlays && x.last_at > me.last_at)) ahead += 1;
      }
      return { rank: ahead + 1, plays: myPlays, items: list.length };
    };

    // all-time at end of each month since target's first month
    const targetMap = itemMonths.get(targetKey);
    if (targetMap && targetMap.size > 0) {
      const allMonths = [...allMonthsSet].sort();
      const targetFirst = [...targetMap.keys()].sort()[0];
      const cum = new Map(); // key -> { n, last_at }
      for (const m of allMonths) {
        for (const r of byMonth.get(m) ?? []) {
          const prev = cum.get(r.key);
          if (prev) {
            prev.n += r.n;
            if (r.last_at > prev.last_at) prev.last_at = r.last_at;
          } else {
            cum.set(r.key, { key: r.key, n: r.n, last_at: r.last_at });
          }
        }
        if (m >= targetFirst) {
          const res = rankInList([...cum.values()]);
          if (res) out.push({ kind: 'all', period: m, ...res });
        }
      }
    }

    for (const m of [...byMonth.keys()].sort()) {
      const res = rankInList(byMonth.get(m));
      if (res) out.push({ kind: 'month', period: m, ...res });
    }
    for (const y of [...byYear.keys()].sort()) {
      const res = rankInList([...byYear.get(y).values()]);
      if (res) out.push({ kind: 'year', period: y, ...res });
    }

    out.sort((a, b) => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : a.period < b.period ? -1 : a.period > b.period ? 1 : 0));
    return out;
  },

  async club_songs(d1, { p_user, p_artist_key, p_source = 'all', p_estimate = false }) {
    const wExpr = p_estimate ? 'SUM(p.est_plays)' : 'CAST(COUNT(*) AS REAL)';
    const sql = `
      WITH base AS MATERIALIZED (
        SELECT p.track, COALESCE(p.track_key, '') AS tk, p.est_plays
        FROM plays p
        WHERE p.user_id = ? AND p.artist_key = ?
          AND (p.ms_played >= 30000 OR p.source = 'youtube')
          AND ${sourceSql(p_source)}
      ),
      agg AS (
        SELECT tk, ${wExpr} AS w FROM base p GROUP BY tk
      ),
      t_mode AS (
        SELECT tk, track FROM (
          SELECT tk, track, ROW_NUMBER() OVER (PARTITION BY tk ORDER BY COUNT(*) DESC, track ASC) AS rn
          FROM base GROUP BY tk, track
        ) WHERE rn = 1
      )
      SELECT tm.track, a.w
      FROM agg a JOIN t_mode tm ON tm.tk = a.tk
      ORDER BY a.w DESC
    `;
    const { results } = await d1.prepare(sql).bind(p_user, p_artist_key).all();
    const total = (results ?? []).reduce((s, r) => s + Number(r.w), 0) || 1;
    return (results ?? []).map((r) => ({
      track: r.track,
      plays: Math.round(Number(r.w)),
      pct: round1((100 * Number(r.w)) / total),
    }));
  },

  async season_races(d1, { p_user, p_from, p_to, p_mode = 'tracks', p_tz = 'Asia/Seoul', p_source = 'all', p_estimate = false }) {
    const tz = tzModifier(p_tz);
    const fromIso = normIso(p_from);
    const toIso = normIso(p_to);
    const isArtists = p_mode === 'artists';
    const tkExpr = isArtists ? "''" : "COALESCE(p.track_key, '')";
    const playsExpr = p_estimate ? 'CAST(ROUND(SUM(p.est_plays)) AS INTEGER)' : 'COUNT(*)';

    const sql = `
      WITH base AS MATERIALIZED (
        SELECT p.artist, p.track, p.played_at, p.source, p.est_plays,
               p.artist_key AS ak, ${tkExpr} AS tk,
               CAST(strftime('%Y', p.played_at, ?) AS INTEGER) AS yr,
               CAST(strftime('%m', p.played_at, ?) AS INTEGER) AS mo
        FROM plays p
        WHERE p.user_id = ? AND p.played_at >= ? AND p.played_at < ?
          AND (p.ms_played >= 30000 OR p.source = 'youtube')
          AND ${sourceSql(p_source)}
      ),
      g AS (
        SELECT yr, mo, ak, tk,
               ${playsExpr} AS plays,
               MAX(played_at) AS last_at,
               MAX(CASE WHEN source = 'youtube' THEN 1 ELSE 0 END) AS yt
        FROM base p
        GROUP BY yr, mo, ak, tk
      ),
      ranked AS (
        SELECT g.*,
               RANK() OVER (PARTITION BY g.yr, g.mo ORDER BY g.plays DESC, g.last_at DESC) AS place,
               COUNT(*) OVER (PARTITION BY g.ak, g.tk) AS entries
        FROM g
      ),
      a AS (
        SELECT ak, COUNT(*) AS artist_entries FROM g GROUP BY ak
      ),
      top10 AS (
        SELECT r.*, a.artist_entries
        FROM ranked r JOIN a ON a.ak = r.ak
        WHERE r.place <= 10
      ),
      a_mode AS (
        SELECT yr, mo, ak, tk, artist FROM (
          SELECT b.yr, b.mo, b.ak, b.tk, b.artist,
                 ROW_NUMBER() OVER (PARTITION BY b.yr, b.mo, b.ak, b.tk ORDER BY COUNT(*) DESC, b.artist ASC) AS rn
          FROM base b JOIN top10 t ON t.yr = b.yr AND t.mo = b.mo AND t.ak = b.ak AND t.tk = b.tk
          GROUP BY b.yr, b.mo, b.ak, b.tk, b.artist
        ) WHERE rn = 1
      )${isArtists ? '' : `,
      t_mode AS (
        SELECT yr, mo, ak, tk, track FROM (
          SELECT b.yr, b.mo, b.ak, b.tk, b.track,
                 ROW_NUMBER() OVER (PARTITION BY b.yr, b.mo, b.ak, b.tk ORDER BY COUNT(*) DESC, b.track ASC) AS rn
          FROM base b JOIN top10 t ON t.yr = b.yr AND t.mo = b.mo AND t.ak = b.ak AND t.tk = b.tk
          GROUP BY b.yr, b.mo, b.ak, b.tk, b.track
        ) WHERE rn = 1
      )`}
      SELECT t.yr, t.mo, t.place,
             am.artist,
             ${isArtists ? 'NULL' : 'tm.track'} AS track,
             t.plays, t.last_at, t.yt,
             t.ak AS artist_key,
             ${isArtists ? 'NULL' : "NULLIF(t.tk, '')"} AS track_key,
             t.entries, t.artist_entries
      FROM top10 t
      JOIN a_mode am ON am.yr = t.yr AND am.mo = t.mo AND am.ak = t.ak AND am.tk = t.tk
      ${isArtists ? '' : 'LEFT JOIN t_mode tm ON tm.yr = t.yr AND tm.mo = t.mo AND tm.ak = t.ak AND tm.tk = t.tk'}
      ORDER BY t.yr ASC, t.mo ASC, t.place ASC, t.ak ASC, t.tk ASC
    `;
    const { results } = await d1.prepare(sql).bind(tz, tz, p_user, fromIso, toIso).all();
    return (results ?? []).map((r) => ({
      yr: Number(r.yr),
      mo: Number(r.mo),
      place: Number(r.place),
      artist: r.artist,
      track: r.track ?? null,
      plays: Number(r.plays),
      last_at: r.last_at,
      yt: Boolean(r.yt),
      artist_key: r.artist_key,
      track_key: r.track_key ?? null,
      entries: Number(r.entries),
      artist_entries: Number(r.artist_entries),
    }));
  },

  async month_leaders(d1, { p_user, p_from, p_to, p_mode = 'tracks', p_tz = 'Asia/Seoul', p_source = 'all', p_estimate = false }) {
    const tz = tzModifier(p_tz);
    const fromIso = normIso(p_from);
    const toIso = normIso(p_to);
    const isArtists = p_mode === 'artists';
    const tkExpr = isArtists ? "''" : "COALESCE(p.track_key, '')";
    const playsExpr = p_estimate ? 'SUM(p.est_plays)' : 'CAST(COUNT(*) AS REAL)';
    const sql = `
      SELECT strftime('%Y-%m-%d', p.played_at, ?) AS day,
             p.artist_key AS ak, ${tkExpr} AS tk,
             ${playsExpr} AS plays,
             MAX(p.played_at) AS last_at
      FROM plays p
      WHERE p.user_id = ? AND p.played_at >= ? AND p.played_at < ?
        AND (p.ms_played >= 30000 OR p.source = 'youtube')
        AND ${sourceSql(p_source)}
      GROUP BY 1, 2, 3
      ORDER BY 1 ASC
    `;
    const { results } = await d1.prepare(sql).bind(tz, p_user, fromIso, toIso).all();
    const byDay = new Map();
    for (const r of results ?? []) {
      if (!byDay.has(r.day)) byDay.set(r.day, []);
      byDay.get(r.day).push(r);
    }
    const cum = new Map(); // key -> { ak, tk, cum, last_at }
    const out = [];
    for (const day of [...byDay.keys()].sort()) {
      for (const r of byDay.get(day)) {
        const key = `${r.ak}\u0000${r.tk}`;
        const prev = cum.get(key);
        if (prev) {
          prev.cum += Number(r.plays);
          if (r.last_at > prev.last_at) prev.last_at = r.last_at;
        } else {
          cum.set(key, { ak: r.ak, tk: r.tk, cum: Number(r.plays), last_at: r.last_at });
        }
      }
      const arr = [...cum.values()].sort((a, b) => {
        if (b.cum !== a.cum) return b.cum - a.cum;
        if (b.last_at !== a.last_at) return b.last_at > a.last_at ? 1 : -1;
        if (a.ak !== b.ak) return a.ak < b.ak ? -1 : 1;
        return a.tk < b.tk ? -1 : a.tk > b.tk ? 1 : 0;
      });
      if (arr.length) {
        out.push({
          day,
          artist_key: arr[0].ak,
          track_key: isArtists ? null : (arr[0].tk || null),
          plays: arr[0].cum,
          runner_up: arr[1] ? arr[1].cum : null,
        });
      }
    }
    return out;
  },

  async window_debuts(d1, { p_user, p_from, p_to, p_mode = 'tracks', p_source = 'all', p_limit = 10 }) {
    const fromIso = normIso(p_from);
    const toIso = normIso(p_to);
    const isArtists = p_mode === 'artists';
    const tkExpr = isArtists ? "''" : "COALESCE(p.track_key, '')";
    const sql = `
      WITH base AS MATERIALIZED (
        SELECT p.artist, p.track, p.played_at, p.artist_key AS ak, ${tkExpr} AS tk
        FROM plays p
        WHERE p.user_id = ? AND p.played_at < ?
          AND (p.ms_played >= 30000 OR p.source = 'youtube')
          AND ${sourceSql(p_source)}
      ),
      g AS (
        SELECT ak, tk,
               MIN(played_at) AS first_at,
               SUM(CASE WHEN played_at >= ? AND played_at < ? THEN 1 ELSE 0 END) AS plays
        FROM base
        GROUP BY ak, tk
        HAVING MIN(played_at) >= ?
      ),
      counted AS (
        SELECT g.*, COUNT(*) OVER () AS total
        FROM g
        ORDER BY plays DESC, first_at ASC, ak ASC, tk ASC
        LIMIT ?
      ),
      a_mode AS (
        SELECT ak, tk, artist FROM (
          SELECT b.ak, b.tk, b.artist,
                 ROW_NUMBER() OVER (PARTITION BY b.ak, b.tk ORDER BY COUNT(*) DESC, b.artist ASC) AS rn
          FROM base b JOIN counted c ON c.ak = b.ak AND c.tk = b.tk
          GROUP BY b.ak, b.tk, b.artist
        ) WHERE rn = 1
      )${isArtists ? '' : `,
      t_mode AS (
        SELECT ak, tk, track FROM (
          SELECT b.ak, b.tk, b.track,
                 ROW_NUMBER() OVER (PARTITION BY b.ak, b.tk ORDER BY COUNT(*) DESC, b.track ASC) AS rn
          FROM base b JOIN counted c ON c.ak = b.ak AND c.tk = b.tk
          GROUP BY b.ak, b.tk, b.track
        ) WHERE rn = 1
      )`}
      SELECT am.artist,
             ${isArtists ? 'NULL' : 'tm.track'} AS track,
             c.ak AS artist_key,
             ${isArtists ? 'NULL' : "NULLIF(c.tk, '')"} AS track_key,
             c.plays, c.first_at, c.total
      FROM counted c
      JOIN a_mode am ON am.ak = c.ak AND am.tk = c.tk
      ${isArtists ? '' : 'LEFT JOIN t_mode tm ON tm.ak = c.ak AND tm.tk = c.tk'}
      ORDER BY c.plays DESC, c.first_at ASC, c.ak ASC, c.tk ASC
    `;
    const { results } = await d1.prepare(sql).bind(p_user, toIso, fromIso, toIso, fromIso, Number(p_limit)).all();
    return (results ?? []).map((r) => ({
      artist: r.artist,
      track: r.track ?? null,
      artist_key: r.artist_key,
      track_key: r.track_key ?? null,
      plays: Number(r.plays),
      first_at: r.first_at,
      total: Number(r.total),
    }));
  },

  async playlist_plays_v2(d1, { p_user, p_items = [], p_source = 'all', p_estimate = false }) {
    if (!p_items || !p_items.length) return [];
    const aliases = await loadAliasMaps(d1);
    const items = p_items.map((v, i) => ({
      i,
      ak: aliases.resolveArtist(v.artist),
      tk: aliases.resolveTrack(v.track, v.artist) ?? '',
      added: v.added ? normIso(v.added) : null,
    }));

    const uniqArtists = [...new Set(items.map((x) => x.ak))];
    const now = Date.now();
    const d30 = new Date(now - 30 * DAY_MS).toISOString();
    const d7 = new Date(now - 7 * DAY_MS).toISOString();
    const d3 = new Date(now - 3 * DAY_MS).toISOString();

    const byKey = new Map(); // ak\0tk -> array of { played_at, w }
    for (let i = 0; i < uniqArtists.length; i += 70) {
      const slice = uniqArtists.slice(i, i + 70);
      const ph = slice.map(() => '?').join(', ');
      const sql = `
        SELECT p.artist_key AS ak, COALESCE(p.track_key, '') AS tk,
               p.played_at, ${p_estimate ? 'p.est_plays' : '1'} AS w
        FROM plays p
        WHERE p.user_id = ?
          AND (p.ms_played >= 30000 OR p.source = 'youtube')
          AND ${sourceSql(p_source)}
          AND p.artist_key IN (${ph})
      `;
      const { results } = await d1.prepare(sql).bind(p_user, ...slice).all();
      for (const r of results ?? []) {
        const k = `${r.ak}\u0000${r.tk}`;
        if (!byKey.has(k)) byKey.set(k, []);
        byKey.get(k).push({ played_at: r.played_at, w: Number(r.w) });
      }
    }

    return items.map((it) => {
      const rows = byKey.get(`${it.ak}\u0000${it.tk}`) ?? [];
      let plays = 0, plays30 = 0, plays7 = 0, plays3 = 0, since_added = 0;
      let first_at = null, last_at = null;
      for (const r of rows) {
        plays += r.w;
        if (r.played_at >= d30) plays30 += r.w;
        if (r.played_at >= d7) plays7 += r.w;
        if (r.played_at >= d3) plays3 += r.w;
        if (it.added && r.played_at >= it.added) since_added += r.w;
        if (!first_at || r.played_at < first_at) first_at = r.played_at;
        if (!last_at || r.played_at > last_at) last_at = r.played_at;
      }
      return {
        i: it.i,
        artist_key: it.ak,
        track_key: it.tk || null,
        plays,
        plays30,
        plays7,
        plays3,
        since_added,
        first_at,
        last_at,
      };
    });
  },

  async search_played(d1, { p_user, p_q = '', p_limit = 8 }) {
    const q = String(p_q ?? '').toLowerCase();
    const likeAll = `%${q}%`;
    const likePrefix = `${q}%`;
    const sql = `
      WITH base AS MATERIALIZED (
        SELECT p.artist, p.track, p.artist_key AS ak, COALESCE(p.track_key, '') AS tk, p.played_at
        FROM plays p
        WHERE p.user_id = ?
          AND (p.ms_played >= 30000 OR p.source = 'youtube')
          AND (LOWER(p.track) LIKE ? OR LOWER(p.artist) LIKE ?)
      ),
      agg AS (
        SELECT ak, tk, COUNT(*) AS plays, MAX(played_at) AS last_at,
               MAX(CASE WHEN LOWER(track) LIKE ? THEN 1 ELSE 0 END) AS pref
        FROM base GROUP BY ak, tk
        ORDER BY pref DESC, plays DESC
        LIMIT ?
      ),
      a_mode AS (
        SELECT ak, tk, artist FROM (
          SELECT b.ak, b.tk, b.artist, ROW_NUMBER() OVER (PARTITION BY b.ak, b.tk ORDER BY COUNT(*) DESC, b.artist ASC) AS rn
          FROM base b JOIN agg g ON g.ak = b.ak AND g.tk = b.tk GROUP BY b.ak, b.tk, b.artist
        ) WHERE rn = 1
      ),
      t_mode AS (
        SELECT ak, tk, track FROM (
          SELECT b.ak, b.tk, b.track, ROW_NUMBER() OVER (PARTITION BY b.ak, b.tk ORDER BY COUNT(*) DESC, b.track ASC) AS rn
          FROM base b JOIN agg g ON g.ak = b.ak AND g.tk = b.tk GROUP BY b.ak, b.tk, b.track
        ) WHERE rn = 1
      )
      SELECT am.artist, tm.track, g.ak AS artist_key, NULLIF(g.tk, '') AS track_key, g.plays, g.last_at
      FROM agg g
      JOIN a_mode am ON am.ak = g.ak AND am.tk = g.tk
      JOIN t_mode tm ON tm.ak = g.ak AND tm.tk = g.tk
      ORDER BY g.pref DESC, g.plays DESC
    `;
    const { results } = await d1.prepare(sql).bind(p_user, likeAll, likeAll, likePrefix, Number(p_limit)).all();
    return (results ?? []).map((r) => ({
      artist: r.artist,
      track: r.track,
      artist_key: r.artist_key,
      track_key: r.track_key ?? null,
      plays: Number(r.plays),
      last_at: r.last_at,
    }));
  },

  async search_played_artists(d1, { p_user, p_q = '', p_limit = 8 }) {
    const q = String(p_q ?? '').toLowerCase();
    const likeAll = `%${q}%`;
    const likePrefix = `${q}%`;
    const filter = q === '' ? '1=1' : 'LOWER(p.artist) LIKE ?';
    const bindArgs = q === '' ? [p_user, likePrefix, Number(p_limit)] : [p_user, likeAll, likePrefix, Number(p_limit)];
    const sql = `
      WITH base AS MATERIALIZED (
        SELECT p.artist, p.artist_key AS ak, p.played_at
        FROM plays p
        WHERE p.user_id = ?
          AND (p.ms_played >= 30000 OR p.source = 'youtube')
          AND ${filter}
      ),
      agg AS (
        SELECT ak, COUNT(*) AS plays, MAX(played_at) AS last_at,
               MAX(CASE WHEN LOWER(artist) LIKE ? THEN 1 ELSE 0 END) AS pref
        FROM base GROUP BY ak
        ORDER BY pref DESC, plays DESC
        LIMIT ?
      ),
      a_mode AS (
        SELECT ak, artist FROM (
          SELECT b.ak, b.artist, ROW_NUMBER() OVER (PARTITION BY b.ak ORDER BY COUNT(*) DESC, b.artist ASC) AS rn
          FROM base b JOIN agg g ON g.ak = b.ak GROUP BY b.ak, b.artist
        ) WHERE rn = 1
      )
      SELECT am.artist, g.ak AS artist_key, g.plays, g.last_at
      FROM agg g JOIN a_mode am ON am.ak = g.ak
      ORDER BY g.pref DESC, g.plays DESC
    `;
    const { results } = await d1.prepare(sql).bind(...bindArgs).all();
    return (results ?? []).map((r) => ({
      artist: r.artist,
      artist_key: r.artist_key,
      plays: Number(r.plays),
      last_at: r.last_at,
    }));
  },

  async plays_by_day(d1, { p_user, p_from, p_to, p_tz = 'Asia/Seoul', p_source = 'all', p_estimate = false, p_mode = 'tracks' }) {
    const tz = tzModifier(p_tz);
    const fromIso = normIso(p_from);
    const toIso = normIso(p_to);
    const keyExpr = p_mode === 'artists'
      ? 'p.artist_key'
      : "p.artist_key || char(31) || COALESCE(p.track_key, '')";
    const wExpr = p_estimate ? 'ROUND(SUM(p.est_plays), 2)' : 'COUNT(*)';
    const sql = `
      SELECT ${keyExpr} AS k,
             CAST(julianday(strftime('%Y-%m-%d', p.played_at, ?)) - 2440587.5 AS INTEGER) AS d,
             ${wExpr} AS w
      FROM plays p
      WHERE p.user_id = ? AND p.played_at >= ? AND p.played_at < ?
        AND (p.ms_played >= 30000 OR p.source = 'youtube')
        AND ${sourceSql(p_source)}
      GROUP BY 1, 2
      ORDER BY 2 ASC, 1 ASC
    `;
    const { results } = await d1.prepare(sql).bind(tz, p_user, fromIso, toIso).all();
    if (!results?.length) return { keys: null, rows: null };
    const keySet = new Set(results.map((r) => r.k));
    const keys = [...keySet].sort();
    const keyIdx = new Map(keys.map((k, i) => [k, i]));
    const rows = results.map((r) => [keyIdx.get(r.k), Number(r.d), Number(r.w)]);
    return { keys, rows };
  },

  async play_clock(d1, { p_user, p_from, p_to, p_tz = 'Asia/Seoul', p_source = 'all', p_estimate = false }) {
    const tz = tzModifier(p_tz);
    const fromIso = normIso(p_from);
    const toIso = normIso(p_to);
    const wExpr = p_estimate ? 'SUM(p.est_plays)' : 'CAST(COUNT(*) AS REAL)';

    const gridSql = `
      SELECT CASE CAST(strftime('%w', p.played_at, ?) AS INTEGER)
               WHEN 0 THEN 7 ELSE CAST(strftime('%w', p.played_at, ?) AS INTEGER) END AS dow,
             CAST(strftime('%H', p.played_at, ?) AS INTEGER) AS hr,
             CAST(ROUND(${wExpr}) AS INTEGER) AS plays
      FROM plays p
      WHERE p.user_id = ? AND p.played_at >= ? AND p.played_at < ?
        AND (p.ms_played >= 30000 OR p.source = 'youtube')
        AND ${sourceSql(p_source)}
      GROUP BY 1, 2
    `;
    const topsSql = `
      WITH base AS MATERIALIZED (
        SELECT CAST(strftime('%H', p.played_at, ?) AS INTEGER) AS hr,
               p.artist, p.track, p.artist_key AS ak, COALESCE(p.track_key, '') AS tk,
               p.est_plays
        FROM plays p
        WHERE p.user_id = ? AND p.played_at >= ? AND p.played_at < ?
          AND (p.ms_played >= 30000 OR p.source = 'youtube')
          AND ${sourceSql(p_source)}
      ),
      agg AS (
        SELECT hr, ak, tk, ${wExpr} AS w,
               ROW_NUMBER() OVER (PARTITION BY hr ORDER BY ${wExpr} DESC, ak ASC, tk ASC) AS rn
        FROM base p
        GROUP BY hr, ak, tk
      ),
      top1 AS (SELECT hr, ak, tk, CAST(ROUND(w) AS INTEGER) AS plays FROM agg WHERE rn = 1),
      a_mode AS (
        SELECT hr, ak, tk, artist FROM (
          SELECT b.hr, b.ak, b.tk, b.artist,
                 ROW_NUMBER() OVER (PARTITION BY b.hr, b.ak, b.tk ORDER BY COUNT(*) DESC, b.artist ASC) AS rn
          FROM base b JOIN top1 t ON t.hr = b.hr AND t.ak = b.ak AND t.tk = b.tk
          GROUP BY b.hr, b.ak, b.tk, b.artist
        ) WHERE rn = 1
      ),
      t_mode AS (
        SELECT hr, ak, tk, track FROM (
          SELECT b.hr, b.ak, b.tk, b.track,
                 ROW_NUMBER() OVER (PARTITION BY b.hr, b.ak, b.tk ORDER BY COUNT(*) DESC, b.track ASC) AS rn
          FROM base b JOIN top1 t ON t.hr = b.hr AND t.ak = b.ak AND t.tk = b.tk
          GROUP BY b.hr, b.ak, b.tk, b.track
        ) WHERE rn = 1
      )
      SELECT t.hr AS hour, am.artist, tm.track, t.ak AS artist_key, NULLIF(t.tk, '') AS track_key, t.plays
      FROM top1 t
      JOIN a_mode am ON am.hr = t.hr AND am.ak = t.ak AND am.tk = t.tk
      JOIN t_mode tm ON tm.hr = t.hr AND tm.ak = t.ak AND tm.tk = t.tk
      ORDER BY t.hr ASC
    `;

    const [gridRes, topsRes] = await Promise.all([
      d1.prepare(gridSql).bind(tz, tz, tz, p_user, fromIso, toIso).all(),
      d1.prepare(topsSql).bind(tz, p_user, fromIso, toIso).all(),
    ]);
    return {
      grid: (gridRes.results ?? []).map((r) => [Number(r.dow), Number(r.hr), Number(r.plays)]),
      tops: (topsRes.results ?? []).map((r) => ({
        hour: Number(r.hour),
        artist: r.artist,
        track: r.track,
        artist_key: r.artist_key,
        track_key: r.track_key ?? null,
        plays: Number(r.plays),
      })),
    };
  },

  async top_track_for(d1, { p_user, p_artist_key, p_album = null }) {
    const albumFilter = p_album == null ? '' : ' AND p.album = ?';
    const params = p_album == null ? [p_user, p_artist_key] : [p_user, p_artist_key, p_album];
    const sql = `
      SELECT MIN(p.artist) AS artist, MIN(p.track) AS track, COUNT(*) AS plays
      FROM plays p
      WHERE p.user_id = ? AND p.artist_key = ?${albumFilter}
        AND (p.ms_played >= 30000 OR p.source = 'youtube')
      GROUP BY p.track_key
      ORDER BY plays DESC
      LIMIT 1
    `;
    const { results } = await d1.prepare(sql).bind(...params).all();
    return (results ?? []).map((r) => ({ artist: r.artist, track: r.track, plays: Number(r.plays) }));
  },

  async play_records(d1, { p_user, p_tz = 'Asia/Seoul', p_source = 'all', p_estimate = false }) {
    const tz = tzModifier(p_tz);
    const wExpr = p_estimate ? 'SUM(p.est_plays)' : 'CAST(COUNT(*) AS REAL)';

    // Q1: daily track counts (compact, covers almost all record categories)
    const dailySql = `
      SELECT p.artist_key AS ak, COALESCE(p.track_key, '') AS tk,
             strftime('%Y-%m-%d', p.played_at, ?) AS day,
             ${wExpr} AS n
      FROM plays p
      WHERE p.user_id = ?
        AND (p.ms_played >= 30000 OR p.source = 'youtube')
        AND ${sourceSql(p_source)}
      GROUP BY 1, 2, 3
      ORDER BY 1 ASC, 2 ASC, 3 ASC
    `;

    // Q2: mode display names per track & per artist
    const trackLabSql = `
      WITH base AS MATERIALIZED (
        SELECT p.artist_key AS ak, COALESCE(p.track_key, '') AS tk, p.artist, p.track
        FROM plays p
        WHERE p.user_id = ?
          AND (p.ms_played >= 30000 OR p.source = 'youtube')
          AND ${sourceSql(p_source)}
      ),
      am AS (
        SELECT ak, tk, artist FROM (
          SELECT ak, tk, artist, ROW_NUMBER() OVER (PARTITION BY ak, tk ORDER BY COUNT(*) DESC, artist ASC) AS rn
          FROM base GROUP BY ak, tk, artist
        ) WHERE rn = 1
      ),
      tm AS (
        SELECT ak, tk, track FROM (
          SELECT ak, tk, track, ROW_NUMBER() OVER (PARTITION BY ak, tk ORDER BY COUNT(*) DESC, track ASC) AS rn
          FROM base GROUP BY ak, tk, track
        ) WHERE rn = 1
      )
      SELECT am.ak, am.tk, am.artist, tm.track
      FROM am JOIN tm ON tm.ak = am.ak AND tm.tk = am.tk
    `;
    const artistLabSql = `
      WITH base AS (
        SELECT p.artist_key AS ak, p.artist
        FROM plays p
        WHERE p.user_id = ?
          AND (p.ms_played >= 30000 OR p.source = 'youtube')
          AND ${sourceSql(p_source)}
      )
      SELECT ak, artist FROM (
        SELECT ak, artist, ROW_NUMBER() OVER (PARTITION BY ak ORDER BY COUNT(*) DESC, artist ASC) AS rn
        FROM base GROUP BY ak, artist
      ) WHERE rn = 1
    `;

    const [dailyRes, trackLabRes, artistLabRes] = await Promise.all([
      d1.prepare(dailySql).bind(tz, p_user).all(),
      d1.prepare(trackLabSql).bind(p_user).all(),
      d1.prepare(artistLabSql).bind(p_user).all(),
    ]);

    const dailyRows = dailyRes.results ?? [];
    if (!dailyRows.length) {
      return { me: { busiest_day: null, listening_streak: null, tracks: 0, artists: 0, plays: 0, first_day: null } };
    }

    const trackNames = new Map((trackLabRes.results ?? []).map((r) => [`${r.ak}\u0000${r.tk}`, { artist: r.artist, track: r.track }]));
    const artistNames = new Map((artistLabRes.results ?? []).map((r) => [r.ak, r.artist]));

    // Group daily data per track, per artist, per day, per week, per month
    const byTrack = new Map();  // key -> { ak, tk, days: [{ day, dn, n }], plays, firstDay, lastDay }
    const byArtist = new Map(); // ak -> { ak, dayMap: Map(day -> n), tracks: Set, plays, firstDay, lastDay }
    const dayTrackMap = new Map(); // day -> [{ ak, tk, n }]
    const weekTrackMap = new Map(); // wk -> Map(key -> { ak, tk, n })
    const monthTrackMap = new Map(); // m -> { total, items: Map(key -> { ak, tk, n }) }
    const allDaysMap = new Map(); // day -> total n

    for (const r of dailyRows) {
      const n = Number(r.n);
      const dn = dayToNum(r.day);
      const key = `${r.ak}\u0000${r.tk}`;

      let tr = byTrack.get(key);
      if (!tr) {
        tr = { ak: r.ak, tk: r.tk, days: [], plays: 0, firstDay: r.day, lastDay: r.day };
        byTrack.set(key, tr);
      }
      tr.days.push({ day: r.day, dn, n });
      tr.plays += n;
      if (r.day < tr.firstDay) tr.firstDay = r.day;
      if (r.day > tr.lastDay) tr.lastDay = r.day;

      let ar = byArtist.get(r.ak);
      if (!ar) {
        ar = { ak: r.ak, dayMap: new Map(), tracks: new Set(), plays: 0, firstDay: r.day, lastDay: r.day };
        byArtist.set(r.ak, ar);
      }
      ar.dayMap.set(r.day, (ar.dayMap.get(r.day) ?? 0) + n);
      ar.tracks.add(r.tk);
      ar.plays += n;
      if (r.day < ar.firstDay) ar.firstDay = r.day;
      if (r.day > ar.lastDay) ar.lastDay = r.day;

      if (!dayTrackMap.has(r.day)) dayTrackMap.set(r.day, []);
      dayTrackMap.get(r.day).push({ ak: r.ak, tk: r.tk, n });

      const wk = isoWeekMonday(r.day);
      if (!weekTrackMap.has(wk)) weekTrackMap.set(wk, new Map());
      const wm = weekTrackMap.get(wk);
      const wPrev = wm.get(key);
      if (wPrev) wPrev.n += n;
      else wm.set(key, { ak: r.ak, tk: r.tk, n });

      const m = `${r.day.slice(0, 7)}-01`;
      if (!monthTrackMap.has(m)) monthTrackMap.set(m, { total: 0, items: new Map() });
      const mm = monthTrackMap.get(m);
      mm.total += n;
      const mPrev = mm.items.get(key);
      if (mPrev) mPrev.n += n;
      else mm.items.set(key, { ak: r.ak, tk: r.tk, n });

      allDaysMap.set(r.day, (allDaysMap.get(r.day) ?? 0) + n);
    }

    // Q3: fetch exact timestamps ONLY for tracks with plays >= 50 or artists with plays >= 100
    const milestoneTracks = new Set();
    const milestoneArtists = new Set();
    for (const [k, tr] of byTrack) {
      if (tr.plays >= 50) milestoneTracks.add(k);
    }
    for (const [ak, ar] of byArtist) {
      if (ar.plays >= 100) milestoneArtists.add(ak);
    }
    const fetchArtists = [...new Set([
      ...milestoneArtists,
      ...[...milestoneTracks].map((k) => k.split('\u0000')[0]),
    ])];

    const trackEvents = new Map(); // key -> [{ at, day, w }]
    const artistEvents = new Map(); // ak -> [{ at, tk, day, w }]
    for (let i = 0; i < fetchArtists.length; i += 70) {
      const slice = fetchArtists.slice(i, i + 70);
      const ph = slice.map(() => '?').join(', ');
      const sql = `
        SELECT p.artist_key AS ak, COALESCE(p.track_key, '') AS tk,
               p.played_at AS at,
               strftime('%Y-%m-%d', p.played_at, ?) AS day,
               ${p_estimate ? 'p.est_plays' : '1'} AS w
        FROM plays p
        WHERE p.user_id = ?
          AND (p.ms_played >= 30000 OR p.source = 'youtube')
          AND ${sourceSql(p_source)}
          AND p.artist_key IN (${ph})
        ORDER BY p.played_at ASC
      `;
      const { results } = await d1.prepare(sql).bind(tz, p_user, ...slice).all();
      for (const r of results ?? []) {
        const w = Number(r.w);
        const k = `${r.ak}\u0000${r.tk}`;
        if (milestoneTracks.has(k)) {
          if (!trackEvents.has(k)) trackEvents.set(k, []);
          trackEvents.get(k).push({ at: r.at, day: r.day, w });
        }
        if (milestoneArtists.has(r.ak)) {
          if (!artistEvents.has(r.ak)) artistEvents.set(r.ak, []);
          artistEvents.get(r.ak).push({ at: r.at, tk: r.tk, day: r.day, w });
        }
      }
    }

    // Collect candidates
    const cand = []; // { cat, ak, tk, v, dFrom, dTo, hi }
    const acand = []; // { cat, ak, v, dFrom, dTo, hi }
    const club1000ReachedAt = new Map(); // ak -> 'YYYY-MM-DDTHH:MM'

    // Track milestones (50, 100)
    for (const [k, evs] of trackEvents) {
      const [ak, tk] = k.split('\u0000');
      const tr = byTrack.get(k);
      const firstAt = Date.parse(evs[0].at);
      const firstDay = kstDayOf(evs[0].at, p_tz);
      let c = 0;
      const daysSeen = new Set();
      for (const e of evs) {
        const before = c;
        c += e.w;
        daysSeen.add(e.day);
        if (before < 50 && c >= 50) {
          const hrs = round2((Date.parse(e.at) - firstAt) / 3600e3);
          cand.push({ cat: 'fastest_50', ak, tk, v: hrs, dFrom: firstDay, dTo: e.day, hi: false });
        }
        if (before < 100 && c >= 100) {
          const hrs = round2((Date.parse(e.at) - firstAt) / 3600e3);
          cand.push({ cat: 'fastest_100', ak, tk, v: hrs, dFrom: firstDay, dTo: e.day, hi: false });
          cand.push({ cat: 'club100', ak, tk, v: hrs, dFrom: firstDay, dTo: e.day, hi: false });
          cand.push({ cat: 'club100_days', ak, tk, v: daysSeen.size, dFrom: firstDay, dTo: e.day, hi: false });
          cand.push({ cat: 'club100_since', ak, tk, v: Math.round(tr.plays - c), dFrom: e.day, dTo: tr.lastDay, hi: true });
        }
      }
    }

    // Track daily records
    for (const [, tr] of byTrack) {
      const { ak, tk, days, plays, firstDay, lastDay } = tr;
      // most_in_day
      let bestDay = days[0];
      for (const d of days) {
        if (d.n > bestDay.n || (d.n === bestDay.n && d.day < bestDay.day)) bestDay = d;
      }
      cand.push({ cat: 'most_in_day', ak, tk, v: Math.round(bestDay.n), dFrom: bestDay.day, dTo: bestDay.day, hi: true });

      // longest_streak
      let bestRun = { len: 1, from: days[0].day, to: days[0].day };
      let curRun = { len: 1, from: days[0].day, to: days[0].day, lastDn: days[0].dn };
      for (let i = 1; i < days.length; i++) {
        if (days[i].dn === curRun.lastDn + 1) {
          curRun.len += 1;
          curRun.to = days[i].day;
          curRun.lastDn = days[i].dn;
        } else {
          curRun = { len: 1, from: days[i].day, to: days[i].day, lastDn: days[i].dn };
        }
        if (curRun.len > bestRun.len || (curRun.len === bestRun.len && curRun.to > bestRun.to)) {
          bestRun = { len: curRun.len, from: curRun.from, to: curRun.to };
        }
      }
      cand.push({ cat: 'longest_streak', ak, tk, v: bestRun.len, dFrom: bestRun.from, dTo: bestRun.to, hi: true });

      // most_days
      cand.push({ cat: 'most_days', ak, tk, v: days.length, dFrom: firstDay, dTo: lastDay, hi: true });

      // longevity
      if (plays >= 20) {
        cand.push({ cat: 'longevity', ak, tk, v: dayToNum(lastDay) - dayToNum(firstDay) + 1, dFrom: firstDay, dTo: lastDay, hi: true });
      }

      // comeback (requires remaining plays >= 5)
      let before = 0;
      let bestGap = null;
      for (let i = 0; i < days.length; i++) {
        if (i > 0 && plays - before >= 5) {
          const gap = days[i].dn - days[i - 1].dn - 1;
          if (!bestGap || gap > bestGap.gap) {
            bestGap = { gap, from: days[i - 1].day, to: days[i].day };
          }
        }
        before += days[i].n;
      }
      if (bestGap) {
        cand.push({ cat: 'comeback', ak, tk, v: bestGap.gap, dFrom: bestGap.from, dTo: bestGap.to, hi: true });
      }

      // debut_day
      cand.push({ cat: 'debut_day', ak, tk, v: Math.round(days[0].n), dFrom: days[0].day, dTo: days[0].day, hi: true });
    }

    // daily_no1
    const dailyWins = new Map(); // key -> { ak, tk, count, min, max }
    for (const [day, list] of dayTrackMap) {
      let maxN = -1;
      for (const x of list) if (x.n > maxN) maxN = x.n;
      for (const x of list) {
        if (x.n === maxN) {
          const k = `${x.ak}\u0000${x.tk}`;
          const prev = dailyWins.get(k);
          if (prev) {
            prev.count += 1;
            if (day < prev.min) prev.min = day;
            if (day > prev.max) prev.max = day;
          } else {
            dailyWins.set(k, { ak: x.ak, tk: x.tk, count: 1, min: day, max: day });
          }
        }
      }
    }
    for (const w of dailyWins.values()) {
      cand.push({ cat: 'daily_no1', ak: w.ak, tk: w.tk, v: w.count, dFrom: w.min, dTo: w.max, hi: true });
    }

    // weekly_no1 & weekly_no1_run
    const weeklyWins = new Map(); // key -> { ak, tk, wks: [] }
    for (const [wk, wm] of weekTrackMap) {
      let maxN = -1;
      for (const x of wm.values()) if (x.n > maxN) maxN = x.n;
      for (const [k, x] of wm) {
        if (x.n === maxN) {
          if (!weeklyWins.has(k)) weeklyWins.set(k, { ak: x.ak, tk: x.tk, wks: [] });
          weeklyWins.get(k).wks.push(wk);
        }
      }
    }
    for (const w of weeklyWins.values()) {
      w.wks.sort();
      cand.push({
        cat: 'weekly_no1', ak: w.ak, tk: w.tk, v: w.wks.length,
        dFrom: w.wks[0], dTo: numToDay(dayToNum(w.wks[w.wks.length - 1]) + 6), hi: true,
      });
      let best = { len: 1, from: w.wks[0], to: numToDay(dayToNum(w.wks[0]) + 6) };
      let cur = { len: 1, from: w.wks[0], lastDn: dayToNum(w.wks[0]) };
      for (let i = 1; i < w.wks.length; i++) {
        const dn = dayToNum(w.wks[i]);
        if (dn === cur.lastDn + 7) {
          cur.len += 1;
          cur.lastDn = dn;
        } else {
          cur = { len: 1, from: w.wks[i], lastDn: dn };
        }
        const to = numToDay(cur.lastDn + 6);
        if (cur.len > best.len || (cur.len === best.len && to > best.to)) {
          best = { len: cur.len, from: cur.from, to };
        }
      }
      cand.push({ cat: 'weekly_no1_run', ak: w.ak, tk: w.tk, v: best.len, dFrom: best.from, dTo: best.to, hi: true });
    }

    // month_share
    const bestMshare = new Map();
    for (const [m, mm] of monthTrackMap) {
      if (mm.total < 100) continue;
      for (const [k, x] of mm.items) {
        const pct = round1((100 * x.n) / mm.total);
        const prev = bestMshare.get(k);
        if (!prev || pct > prev.pct) bestMshare.set(k, { ak: x.ak, tk: x.tk, pct, m });
      }
    }
    for (const s of bestMshare.values()) {
      cand.push({ cat: 'month_share', ak: s.ak, tk: s.tk, v: s.pct, dFrom: s.m, dTo: monthEnd(s.m), hi: true });
    }

    // Artist milestones (100, 500, 1000, 100->1000, 500->1000, club_*)
    for (const [ak, evs] of artistEvents) {
      const ar = byArtist.get(ak);
      const firstAt = Date.parse(evs[0].at);
      const firstDay = kstDayOf(evs[0].at, p_tz);
      let c = 0;
      let at100 = null, at500 = null;
      const daysSeen = new Set();
      const tracksSeen = new Set();
      for (const e of evs) {
        const before = c;
        c += e.w;
        daysSeen.add(e.day);
        tracksSeen.add(e.tk);
        if (before < 100 && c >= 100) {
          at100 = e;
          acand.push({ cat: 'artist_fastest_100', ak, v: round2((Date.parse(e.at) - firstAt) / 3600e3), dFrom: firstDay, dTo: e.day, hi: false });
        }
        if (before < 500 && c >= 500) {
          at500 = e;
          acand.push({ cat: 'artist_fastest_500', ak, v: round2((Date.parse(e.at) - firstAt) / 3600e3), dFrom: firstDay, dTo: e.day, hi: false });
        }
        if (before < 1000 && c >= 1000) {
          club1000ReachedAt.set(ak, kstMinuteOf(e.at, p_tz));
          acand.push({ cat: 'artist_fastest_1000', ak, v: round2((Date.parse(e.at) - firstAt) / 3600e3), dFrom: firstDay, dTo: e.day, hi: false });
          if (at100) {
            acand.push({ cat: 'artist_100_1000', ak, v: round2((Date.parse(e.at) - Date.parse(at100.at)) / 3600e3), dFrom: at100.day, dTo: e.day, hi: false });
          }
          if (at500) {
            acand.push({ cat: 'artist_500_1000', ak, v: round2((Date.parse(e.at) - Date.parse(at500.at)) / 3600e3), dFrom: at500.day, dTo: e.day, hi: false });
          }
          acand.push({ cat: 'club_days', ak, v: daysSeen.size, dFrom: firstDay, dTo: e.day, hi: false });
          acand.push({ cat: 'club_tracks', ak, v: tracksSeen.size, dFrom: firstDay, dTo: e.day, hi: true });
          acand.push({ cat: 'club_since', ak, v: Math.round(ar.plays - c), dFrom: e.day, dTo: ar.lastDay, hi: true });

          // club_top_share: top song's share of all plays by this artist
          let maxSong = 0;
          for (const tr of byTrack.values()) {
            if (tr.ak === ak && tr.plays > maxSong) maxSong = tr.plays;
          }
          acand.push({ cat: 'club_top_share', ak, v: round1((100 * maxSong) / ar.plays), dFrom: ar.firstDay, dTo: ar.lastDay, hi: true });
        }
      }
    }

    // Artist daily records
    for (const [ak, ar] of byArtist) {
      const days = [...ar.dayMap.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
      let bestDay = days[0];
      for (const d of days) {
        if (d[1] > bestDay[1] || (d[1] === bestDay[1] && d[0] < bestDay[0])) bestDay = d;
      }
      acand.push({ cat: 'artist_most_in_day', ak, v: Math.round(bestDay[1]), dFrom: bestDay[0], dTo: bestDay[0], hi: true });

      let bestRun = { len: 1, from: days[0][0], to: days[0][0] };
      let cur = { len: 1, from: days[0][0], to: days[0][0], lastDn: dayToNum(days[0][0]) };
      for (let i = 1; i < days.length; i++) {
        const dn = dayToNum(days[i][0]);
        if (dn === cur.lastDn + 1) {
          cur.len += 1;
          cur.to = days[i][0];
          cur.lastDn = dn;
        } else {
          cur = { len: 1, from: days[i][0], to: days[i][0], lastDn: dn };
        }
        if (cur.len > bestRun.len || (cur.len === bestRun.len && cur.to > bestRun.to)) {
          bestRun = { len: cur.len, from: cur.from, to: cur.to };
        }
      }
      acand.push({ cat: 'artist_streak', ak, v: bestRun.len, dFrom: bestRun.from, dTo: bestRun.to, hi: true });
      acand.push({ cat: 'artist_tracks', ak, v: ar.tracks.size, dFrom: ar.firstDay, dTo: null, hi: true });
    }

    // Group & keep top 3 (or all members for Club 100 / Club 1000 categories)
    const out = {};
    const CLUB100_CATS = new Set(['club100', 'fastest_100', 'club100_days', 'club100_since']);
    const CLUB1000_CATS = new Set(['artist_fastest_1000', 'artist_100_1000', 'artist_500_1000']);

    const byCat = new Map();
    for (const c of cand) {
      if (!byCat.has(c.cat)) byCat.set(c.cat, []);
      byCat.get(c.cat).push(c);
    }
    for (const [cat, list] of byCat) {
      list.sort((a, b) => {
        const va = a.hi ? -a.v : a.v;
        const vb = b.hi ? -b.v : b.v;
        if (va !== vb) return va - vb;
        if ((a.dTo ?? '') !== (b.dTo ?? '')) return (a.dTo ?? '') < (b.dTo ?? '') ? -1 : 1;
        if (a.ak !== b.ak) return a.ak < b.ak ? -1 : 1;
        return a.tk < b.tk ? -1 : a.tk > b.tk ? 1 : 0;
      });
      const keep = CLUB100_CATS.has(cat) ? list : list.slice(0, 3);
      out[cat] = keep.map((t) => {
        const k = `${t.ak}\u0000${t.tk}`;
        const lab = trackNames.get(k) ?? { artist: t.ak, track: t.tk };
        const tr = byTrack.get(k);
        return {
          artist: lab.artist,
          track: lab.track,
          artist_key: t.ak,
          track_key: t.tk || null,
          value: t.v,
          from: t.dFrom,
          to: t.dTo,
          plays: cat === 'club100' ? Math.round(tr?.plays ?? 0) : null,
        };
      });
    }

    const byACat = new Map();
    for (const c of acand) {
      if (!byACat.has(c.cat)) byACat.set(c.cat, []);
      byACat.get(c.cat).push(c);
    }
    for (const [cat, list] of byACat) {
      list.sort((a, b) => {
        const va = a.hi ? -a.v : a.v;
        const vb = b.hi ? -b.v : b.v;
        if (va !== vb) return va - vb;
        if ((a.dTo ?? '') !== (b.dTo ?? '')) return (a.dTo ?? '') < (b.dTo ?? '') ? -1 : 1;
        return a.ak < b.ak ? -1 : a.ak > b.ak ? 1 : 0;
      });
      const isClub1000 = CLUB1000_CATS.has(cat) || cat.startsWith('club_');
      const keep = isClub1000 ? list : list.slice(0, 3);
      out[cat] = keep.map((t) => {
        const ar = byArtist.get(t.ak);
        return {
          artist: artistNames.get(t.ak) ?? t.ak,
          track: null,
          artist_key: t.ak,
          track_key: null,
          value: t.v,
          from: t.dFrom,
          to: t.dTo,
          plays: Math.round(ar?.plays ?? 0),
          reached_at: isClub1000 ? (club1000ReachedAt.get(t.ak) ?? null) : null,
        };
      });
    }

    // Listener's own records (`me`)
    const allDays = [...allDaysMap.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
    let busiest = allDays[0];
    for (const d of allDays) {
      if (d[1] > busiest[1] || (d[1] === busiest[1] && d[0] < busiest[0])) busiest = d;
    }
    let bestStreak = { value: 1, from: allDays[0][0], to: allDays[0][0] };
    let curStreak = { value: 1, from: allDays[0][0], to: allDays[0][0], lastDn: dayToNum(allDays[0][0]) };
    for (let i = 1; i < allDays.length; i++) {
      const dn = dayToNum(allDays[i][0]);
      if (dn === curStreak.lastDn + 1) {
        curStreak.value += 1;
        curStreak.to = allDays[i][0];
        curStreak.lastDn = dn;
      } else {
        curStreak = { value: 1, from: allDays[i][0], to: allDays[i][0], lastDn: dn };
      }
      if (curStreak.value > bestStreak.value || (curStreak.value === bestStreak.value && curStreak.to > bestStreak.to)) {
        bestStreak = { value: curStreak.value, from: curStreak.from, to: curStreak.to };
      }
    }
    let totalPlays = 0;
    for (const tr of byTrack.values()) totalPlays += tr.plays;

    out.me = {
      busiest_day: { value: Math.round(busiest[1]), from: busiest[0], to: busiest[0] },
      listening_streak: bestStreak,
      tracks: byTrack.size,
      artists: byArtist.size,
      plays: Math.round(totalPlays),
      first_day: allDays[0][0],
    };

    return out;
  },

  async recompute_youtube_ms(d1, { p_user }) {
    const { results } = await d1.prepare(
      "SELECT played_at, ms_played FROM plays WHERE user_id = ? AND source = 'youtube' ORDER BY played_at ASC",
    ).bind(p_user).all();
    const rows = results ?? [];
    const stmts = [];
    for (let i = 0; i < rows.length; i++) {
      const cur = Date.parse(rows[i].played_at);
      const next = i + 1 < rows.length ? Date.parse(rows[i + 1].played_at) : null;
      const gap = next != null ? next - cur : null;
      const ms = gap == null || gap > 600_000 ? 150_000 : Math.max(0, Math.min(600_000, Math.round(gap)));
      if (ms !== rows[i].ms_played) {
        stmts.push(
          d1.prepare("UPDATE plays SET ms_played = ? WHERE user_id = ? AND played_at = ? AND source = 'youtube'")
            .bind(ms, p_user, rows[i].played_at),
        );
      }
    }
    await execBatch(d1, stmts);
    return rows.length;
  },

  async recompute_live_ms(d1, { p_user, p_since = '-infinity' }) {
    const sinceIso = normIso(p_since);
    const lookbackIso = p_since === '-infinity'
      ? '0000-01-01T00:00:00.000Z'
      : new Date(Date.parse(sinceIso) - DAY_MS).toISOString();
    const { results } = await d1.prepare(
      "SELECT played_at, ms_played, track_ms FROM plays WHERE user_id = ? AND source = 'live' AND played_at >= ? ORDER BY played_at ASC",
    ).bind(p_user, lookbackIso).all();
    const rows = results ?? [];
    const stmts = [];
    let touched = 0;
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].played_at < sinceIso || rows[i].track_ms == null) continue;
      const gap = i > 0 ? Date.parse(rows[i].played_at) - Date.parse(rows[i - 1].played_at) : rows[i].track_ms;
      const ms = Math.min(rows[i].track_ms, Math.round(gap));
      touched += 1;
      if (ms !== rows[i].ms_played) {
        stmts.push(
          d1.prepare("UPDATE plays SET ms_played = ? WHERE user_id = ? AND played_at = ? AND source = 'live'")
            .bind(ms, p_user, rows[i].played_at),
        );
      }
    }
    await execBatch(d1, stmts);
    return touched;
  },

  async tracks_missing_credits(d1, { p_limit = 20 } = {}) {
    const sql = `
      WITH missing AS (
        SELECT p.artist_key AS ak, COALESCE(p.track_key, '') AS tk, COUNT(*) AS c
        FROM plays p
        LEFT JOIN track_credits tc ON tc.artist_key = p.artist_key AND tc.track_key = p.track_key
        WHERE tc.artist_key IS NULL AND p.track_key IS NOT NULL
        GROUP BY p.artist_key, p.track_key
        ORDER BY c DESC
        LIMIT ?
      ),
      am AS (
        SELECT ak, tk, artist FROM (
          SELECT p.artist_key AS ak, p.track_key AS tk, p.artist,
                 ROW_NUMBER() OVER (PARTITION BY p.artist_key, p.track_key ORDER BY COUNT(*) DESC, p.artist ASC) AS rn
          FROM plays p JOIN missing m ON m.ak = p.artist_key AND m.tk = p.track_key
          GROUP BY p.artist_key, p.track_key, p.artist
        ) WHERE rn = 1
      ),
      tm AS (
        SELECT ak, tk, track FROM (
          SELECT p.artist_key AS ak, p.track_key AS tk, p.track,
                 ROW_NUMBER() OVER (PARTITION BY p.artist_key, p.track_key ORDER BY COUNT(*) DESC, p.track ASC) AS rn
          FROM plays p JOIN missing m ON m.ak = p.artist_key AND m.tk = p.track_key
          GROUP BY p.artist_key, p.track_key, p.track
        ) WHERE rn = 1
      )
      SELECT am.artist, tm.track
      FROM missing m
      JOIN am ON am.ak = m.ak AND am.tk = m.tk
      JOIN tm ON tm.ak = m.ak AND tm.tk = m.tk
      ORDER BY m.c DESC
    `;
    const { results } = await d1.prepare(sql).bind(Number(p_limit)).all();
    return results ?? [];
  },

  async save_track_credits(d1, { p_items = [], p_source = 'deezer' }) {
    if (!p_items || !p_items.length) return null;
    const [aliases, exclRes] = await Promise.all([
      loadAliasMaps(d1),
      d1.prepare('SELECT artist_key, pattern FROM credit_exclusions').all(),
    ]);
    const exclusions = new Map();
    for (const e of exclRes.results ?? []) {
      if (!exclusions.has(e.artist_key)) exclusions.set(e.artist_key, []);
      try {
        exclusions.get(e.artist_key).push(new RegExp(e.pattern, 'i'));
      } catch {
        // ignore invalid regex
      }
    }

    const seen = new Set();
    const stmts = [];
    const now = new Date().toISOString();
    for (const item of p_items) {
      if (!item?.artist || !item?.track) continue;
      const ak = aliases.resolveArtist(item.artist);
      const tk = aliases.resolveTrack(item.track, item.artist);
      if (!ak || !tk) continue;
      const key = `${ak}\u0000${tk}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const ex = exclusions.get(ak) ?? [];
      const kept = (item.artists ?? []).filter((n) => !ex.some((re) => re.test(String(n).toLowerCase())));
      const keptKeys = kept.map((n) => aliases.resolveArtist(n));

      stmts.push(
        d1.prepare(`
          INSERT INTO track_credits (artist_key, track_key, artists, artist_keys, source, updated_at)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT (artist_key, track_key) DO UPDATE SET
            artists = excluded.artists,
            artist_keys = excluded.artist_keys,
            source = excluded.source,
            updated_at = excluded.updated_at
          WHERE track_credits.source <> 'manual'
            AND (track_credits.source <> 'spotify' OR excluded.source = 'spotify')
        `).bind(ak, tk, JSON.stringify(kept), JSON.stringify(keptKeys), p_source, now),
      );
    }
    await execBatch(d1, stmts);
    return null;
  },

  async split_combined_artists(d1) {
    const sepRe = /\s*(?:,|&|\s(?:x|feat\.?|ft\.?|with)\s)\s*/i;
    const { results } = await d1.prepare('SELECT DISTINCT artist_key FROM plays').all();
    const allKeys = new Set((results ?? []).map((r) => r.artist_key));
    const out = [];
    for (const combo of allKeys) {
      if (!sepRe.test(combo)) continue;
      const first = combo.split(sepRe)[0].trim();
      if (!first || first === combo || !allKeys.has(first)) continue;

      const { results: sampleRows } = await d1.prepare(
        'SELECT artist, track, track_key FROM plays WHERE artist_key = ? GROUP BY track_key',
      ).bind(combo).all();
      const items = (sampleRows ?? []).map((x) => ({
        artist: x.artist,
        track: x.track,
        artists: x.artist.split(sepRe).map((n) => n.trim()).filter(Boolean),
      }));
      const moved = await mergeArtist(d1, combo, first);
      if (items.length) await RPCS.save_track_credits(d1, { p_items: items, p_source: 'split' });
      out.push({ from_key: combo, into_key: first, moved });
    }
    return out;
  },

  async merge_obvious_duplicates(d1) {
    const verRe = /(remix|ver\.?|version|inst|instrumental|live|acoustic|stripped|sped|slowed|reverb|8d|edit|mix|demo|preview|karaoke|cover|remaster|어쿠스틱|라이브|리믹스|버전|반주)/i;
    const koLatRe = /^[^a-z0-9(]*[가-힣][^a-z0-9(]*\s+([a-z0-9].*)$/;
    const out = [];

    const { results: aRows } = await d1.prepare('SELECT DISTINCT artist_key FROM plays').all();
    const allArtists = new Set((aRows ?? []).map((r) => r.artist_key));
    for (const combo of allArtists) {
      const m = combo.match(koLatRe);
      if (!m) continue;
      const latin = m[1].trim();
      if (!latin || latin === combo || !allArtists.has(latin)) continue;
      const moved = await mergeArtist(d1, combo, latin);
      out.push({ kind: 'artist', artist_key: latin, from_key: combo, into_key: latin, moved });
    }

    const { results: tRows } = await d1.prepare('SELECT DISTINCT artist_key, track_key FROM plays WHERE track_key IS NOT NULL').all();
    const byArtist = new Map();
    for (const r of tRows ?? []) {
      if (!byArtist.has(r.artist_key)) byArtist.set(r.artist_key, []);
      byArtist.get(r.artist_key).push(r.track_key);
    }

    for (const [ak, tracks] of byArtist) {
      tracks.sort((a, b) => a.length - b.length);
      const live = new Set(tracks);
      for (const short of tracks) {
        if (short.length < 2 || !live.has(short)) continue;
        const prefix = `${short} `;
        for (const long of tracks) {
          if (!live.has(long) || !long.startsWith(prefix)) continue;
          const tail = long.slice(short.length);
          if (verRe.test(tail)) continue;
          const matches =
            /^ \(.*[가-힣ぁ-んァ-ン一-龥]/.test(tail) ||
            tail.startsWith(` (${short}`) ||
            /^ \(?(feat\.?|ft\.?|featuring|starring|with)\s/.test(tail) ||
            tail.includes(ak);
          if (!matches) continue;
          const moved = await mergeTrack(d1, ak, long, short);
          live.delete(long);
          out.push({ kind: 'track', artist_key: ak, from_key: long, into_key: short, moved });
        }
      }
    }
    return out;
  },

  /** The keys these names are filed under: [{ artist, track }] → [{artist_key}\0{track_key}]. */
  async song_keys(d1, { p_items = [] }) {
    const aliases = await loadAliasMaps(d1);
    return p_items.map((x) => `${aliases.resolveArtist(x.artist)}\u0000${aliases.resolveTrack(x.track, x.artist)}`);
  },

  /**
   * Files together the same song written differently (see sameSong.js) and
   * settles on one name for each. Looks at the artists heard since `p_since`,
   * or at everyone when it is not given.
   */
  async merge_same_songs(d1, { p_since = null } = {}) {
    let artists = null;
    if (p_since) {
      const { results } = await d1.prepare(
        'SELECT DISTINCT artist_key FROM plays WHERE user_id IN (SELECT id FROM users) AND played_at >= ?',
      ).bind(normIso(p_since)).all();
      artists = (results ?? []).map((r) => r.artist_key);
      if (!artists.length) return [];
    }
    const cols = 'SELECT artist_key, track_key, artist, track, MAX(album) AS album, COUNT(*) AS c FROM plays WHERE track_key IS NOT NULL';
    const rows = [];
    if (artists) {
      for (let i = 0; i < artists.length; i += 90) {
        const part = artists.slice(i, i + 90);
        const { results } = await d1.prepare(`${cols} AND artist_key IN (${part.map(() => '?').join(',')}) GROUP BY 1, 2, 3, 4`).bind(...part).all();
        rows.push(...(results ?? []));
      }
    } else {
      rows.push(...((await d1.prepare(`${cols} GROUP BY 1, 2, 3, 4`).all()).results ?? []));
      // the way a title is read may have been corrected since it was stored
      const aliases = await loadAliasMaps(d1);
      const stmts = [];
      for (const r of rows) {
        const key = aliases.resolveTrack(r.track, r.artist);
        if (!key || key === r.track_key || aliases.resolveArtist(r.artist) !== r.artist_key) continue;
        // an alias on the stored key, made when it was read differently, still holds
        if (aliases.trackMap.has(`${r.artist_key}\u0000${key}`) && aliases.trackMap.get(`${r.artist_key}\u0000${key}`) === r.track_key) continue;
        stmts.push(d1.prepare('UPDATE plays SET track_key = ? WHERE artist_key = ? AND track_key = ? AND artist = ? AND track = ?')
          .bind(key, r.artist_key, r.track_key, r.artist, r.track));
        r.track_key = key;
      }
      await execBatch(d1, stmts);
    }

    const byArtist = new Map();
    for (const r of rows) {
      if (!byArtist.has(r.artist_key)) byArtist.set(r.artist_key, []);
      byArtist.get(r.artist_key).push(r);
    }
    const out = [];
    const names = [];
    const covers = [];
    const plain = (s) => !/,|&|\s(x|feat\.?|with)\s/i.test(s);
    for (const [ak, list] of byArtist) {
      const plays = new Map();
      for (const r of list) plays.set(r.track_key, (plays.get(r.track_key) ?? 0) + Number(r.c));
      const into = new Map();
      for (const m of sameSongs([...plays].map(([key, n]) => ({ key, plays: n })), ak)) {
        await mergeTrack(d1, ak, m.from, m.into);
        into.set(m.from, m.into);
        out.push({ kind: 'track', artist_key: ak, from_key: m.from, into_key: m.into, moved: m.plays });
      }
      const most = (xs, of) => {
        const n = new Map();
        for (const x of xs) n.set(of(x), (n.get(of(x)) ?? 0) + Number(x.c));
        return [...n].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0][0];
      };
      const alone = list.filter((r) => plain(r.artist));
      const who = most(alone.length ? alone : list, (r) => r.artist);
      if (new Set(alone.map((r) => r.artist)).size > 1) {
        names.push([ak, '', who, '', null]);
        for (const other of new Set(alone.map((r) => r.artist))) if (other !== who) covers.push([who, other]);
      }
      const songs = new Map();
      for (const r of list) {
        const k = into.get(r.track_key) ?? r.track_key;
        if (!songs.has(k)) songs.set(k, []);
        songs.get(k).push(r);
      }
      for (const [tk, all] of songs) {
        const at = most(all, (r) => `${r.artist}\u0000${r.track}`).split('\u0000');
        const artist = plain(at[0]) ? who : at[0];
        if (all.every((r) => r.artist === artist && r.track === at[1])) continue;
        const album = all.filter((r) => r.track === at[1] && r.album).sort((a, b) => b.c - a.c)[0]?.album ?? null;
        names.push([ak, tk, artist, at[1], album]);
      }
    }
    await execBatch(d1, [
      ...out.map((m) => d1.prepare('DELETE FROM song_names WHERE artist_key = ? AND track_key = ?').bind(m.artist_key, m.from_key)),
      ...names.map((n) => d1.prepare(`
        INSERT INTO song_names (artist_key, track_key, artist, track, album) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (artist_key, track_key) DO UPDATE SET artist = excluded.artist, track = excluded.track, album = excluded.album
        WHERE song_names.artist <> excluded.artist OR song_names.track <> excluded.track OR song_names.album IS NOT excluded.album
      `).bind(...n)),
      // covers are kept by name: what was found under the other name serves this one
      ...covers.map(([who, other]) => d1.prepare(`
        INSERT INTO covers (kind, artist, name, image_url, fetched_at)
        SELECT kind, ?, name, image_url, fetched_at FROM covers WHERE artist = ? AND image_url IS NOT NULL AND kind <> 'artist'
        ON CONFLICT (kind, artist, name) DO UPDATE SET image_url = excluded.image_url, fetched_at = excluded.fetched_at
        WHERE covers.image_url IS NULL
      `).bind(who, other)),
    ]);
    forgetSongNames();
    return out;
  },

  /**
   * Songs known only by a Korean title, by an artist whose other songs are
   * here in English: the ones another service may have under an English name.
   */
  async titles_to_look_up(d1, { p_limit = 5 } = {}) {
    // finding them reads every play, so once none are left it is done once a day
    const done = await d1.prepare("SELECT english AS at FROM title_lookups WHERE artist_key = '' AND track_key = ''").first();
    if (done && Date.now() - Date.parse(done.at) < DAY_MS) return [];
    const { results } = await d1.prepare(`
      SELECT p.artist_key, p.track_key, MIN(p.artist) AS artist, MIN(p.track) AS track, COUNT(*) AS c
      FROM plays p
      LEFT JOIN title_lookups l ON l.artist_key = p.artist_key AND l.track_key = p.track_key
      WHERE l.artist_key IS NULL AND p.track_key GLOB '*[가-힣]*' AND NOT p.track_key GLOB '*[a-z]*'
        AND p.artist_key IN (SELECT artist_key FROM plays WHERE track_key GLOB '*[a-z]*')
      GROUP BY 1, 2 ORDER BY c DESC LIMIT ?
    `).bind(Number(p_limit)).all();
    if ((results ?? []).length < Number(p_limit)) {
      await d1.prepare("INSERT INTO title_lookups (artist_key, track_key, english) VALUES ('', '', ?) ON CONFLICT (artist_key, track_key) DO UPDATE SET english = excluded.english")
        .bind(new Date().toISOString()).run();
    }
    return (results ?? []).filter((r) => needsName(r.track_key));
  },

  /** Remembers a looked-up name, and files the two together when the English one is here. */
  async save_title_lookup(d1, { p_artist_key, p_track_key, p_english = null }) {
    await d1.prepare('INSERT INTO title_lookups (artist_key, track_key, english) VALUES (?, ?, ?) ON CONFLICT (artist_key, track_key) DO UPDATE SET english = excluded.english')
      .bind(p_artist_key, p_track_key, p_english).run();
    if (!p_english) return 0;
    const want = parseTitle(normTrack(p_english), p_artist_key);
    if (!want.b) return 0;
    const { results } = await d1.prepare('SELECT track_key, COUNT(*) AS c FROM plays WHERE artist_key = ? AND track_key IS NOT NULL GROUP BY 1 ORDER BY c DESC').bind(p_artist_key).all();
    const hit = (results ?? []).find((r) => {
      if (r.track_key === p_track_key) return false;
      const t = parseTitle(r.track_key, p_artist_key);
      return t.b === want.b && t.ver === want.ver && !t.a;
    });
    return hit ? mergeTrack(d1, p_artist_key, p_track_key, hit.track_key) : 0;
  },

  async align_apple(d1, { p_user, p_artist, p_artist_cands = [], p_track, p_track_cands = [] }) {
    const aliases = await loadAliasMaps(d1);
    let target = null;
    for (const c of p_artist_cands ?? []) {
      const k = aliases.resolveArtist(c);
      if (!k) continue;
      const hit = await d1.prepare(
        "SELECT 1 FROM plays WHERE user_id = ? AND artist_key = ? AND source NOT IN ('apple', 'listenbrainz') LIMIT 1",
      ).bind(p_user, k).first();
      if (hit) {
        target = k;
        break;
      }
    }
    if (!target) {
      target = aliases.resolveArtist((p_artist_cands && p_artist_cands[0]) || p_artist);
    }
    if (target && aliases.resolveArtist(p_artist) !== target) {
      await mergeArtist(d1, normArtist(p_artist), target);
    }

    const aliases2 = await loadAliasMaps(d1);
    const tk = aliases2.resolveTrack(p_track, p_artist);
    const fromT = normTrack(p_track, p_artist);
    const hasTrack = tk
      ? await d1.prepare(
        "SELECT 1 FROM plays WHERE user_id = ? AND artist_key = ? AND track_key = ? AND source NOT IN ('apple', 'listenbrainz') LIMIT 1",
      ).bind(p_user, target, tk).first()
      : null;

    if (!hasTrack && fromT) {
      for (const c of p_track_cands ?? []) {
        const k = aliases2.resolveTrack(c, p_artist);
        if (!k || k === tk) continue;
        const hit = await d1.prepare(
          "SELECT 1 FROM plays WHERE user_id = ? AND artist_key = ? AND track_key = ? AND source NOT IN ('apple', 'listenbrainz') LIMIT 1",
        ).bind(p_user, target, k).first();
        if (hit) {
          await mergeTrack(d1, target, fromT, k);
          break;
        }
      }
    }
    return target;
  },
};

/** The lists people read: these come back with each song under its one name. */
const NAMED = new Set([
  'top_items', 'club_songs', 'season_races', 'month_leaders', 'window_debuts', 'search_played',
  'search_played_artists', 'plays_by_day', 'play_clock', 'top_track_for', 'play_records', 'item_ranks',
]);

export class D1RpcCall {
  constructor(d1, name, params) {
    this._d1 = d1;
    this._name = name;
    this._params = params || {};
    this._range = null;
  }

  range(from, to) {
    this._range = [Number(from), Number(to)];
    return this;
  }

  then(resolve, reject) {
    return this._execute().then(resolve, reject);
  }

  async _execute() {
    try {
      const fn = RPCS[this._name];
      if (!fn) {
        return { data: null, error: { message: `Unknown RPC: ${this._name}`, code: 'PGRST202' } };
      }
      let data = await fn(this._d1, this._params);
      if (NAMED.has(this._name)) applySongNames(await loadSongNames(this._d1), data);
      if (this._range && Array.isArray(data)) {
        data = data.slice(this._range[0], this._range[1] + 1);
      }
      return { data, error: null };
    } catch (e) {
      return { data: null, error: { message: String(e?.message || e) } };
    }
  }
}
