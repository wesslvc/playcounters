#!/usr/bin/env node
/**
 * Smoke-tests the D1 query builder and all core RPCs against the real
 * local Cloudflare D1 database (.wrangler/state/v3/d1) via wrangler's
 * getPlatformProxy().
 */

import { getPlatformProxy } from 'wrangler';
import { D1QueryBuilder } from '../lib/d1Query.js';
import { D1RpcCall } from '../lib/d1Rpc.js';

const { env, dispose } = await getPlatformProxy();
const d1 = env.DB;

const db = {
  from: (t) => new D1QueryBuilder(d1, t),
  rpc: (name, params) => new D1RpcCall(d1, name, params),
};

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

try {
  // 1. Users table & JSON column decoding
  const { data: users, error: uErr } = await db.from('users').select('*');
  assert(!uErr, `users query error: ${uErr?.message}`);
  assert(users.length === 2, `expected 2 users, got ${users.length}`);
  const mainUser = users.find((u) => u.id === 'ee241a00-16b8-4612-9f62-d978c7c54249') || users[0];
  console.log('✓ users:', users.map((u) => `${u.display_name} (${u.id})`).join(', '));

  const uid = mainUser.id;
  const from = '1970-01-01T00:00:00Z';
  const to = '2027-01-01T00:00:00Z';

  // 2. Test all read RPCs with timing
  const checks = [
    ['has_youtube_estimate', { p_user: uid }, (d) => assert(d === true, `expected true, got ${d}`)],
    ['first_play_at', { p_user: uid }, (d) => assert(typeof d === 'string' && d.endsWith('Z'), `bad first_play_at: ${d}`)],
    ['item_count (tracks)', { rpc: 'item_count', params: { p_user: uid, p_from: from, p_to: to, p_mode: 'tracks', p_source: 'all' } }, (d) => assert(d > 5000, `expected >5000 tracks, got ${d}`)],
    ['play_calendar', { p_user: uid, p_tz: 'Asia/Seoul', p_source: 'all' }, (d) => assert(d.length > 500 && d[0].day > d[d.length - 1].day, `bad calendar len=${d?.length}`)],
    ['daily_totals', { p_user: uid, p_from: from, p_to: to, p_tz: 'Asia/Seoul', p_source: 'all', p_estimate: true }, (d) => assert(d.length > 500 && typeof d[0].yt === 'boolean', `bad daily_totals`)],
    ['top_items (tracks+days)', { rpc: 'top_items', params: { p_user: uid, p_from: from, p_to: to, p_mode: 'tracks', p_tz: 'Asia/Seoul', p_limit: 50, p_source: 'all', p_days: true, p_estimate: true } }, (d) => assert(d.length === 50 && Array.isArray(d[0].day_nums) && d[0].plays > 0, `bad top_items`)],
    ['top_items (artists)', { rpc: 'top_items', params: { p_user: uid, p_from: from, p_to: to, p_mode: 'artists', p_tz: 'Asia/Seoul', p_limit: 20, p_source: 'all', p_days: false, p_estimate: true } }, (d) => assert(d.length === 20 && d[0].track === null, `bad top_items artists`)],
    ['prev_ranks', { p_user: uid, p_from: '2025-12-31T15:00:00Z', p_to: '2026-06-30T15:00:00Z', p_mode: 'tracks', p_tz: 'Asia/Seoul', p_source: 'all', p_estimate: true, p_artists: ['don toliver', 'akmu'] }, (d) => assert(Array.isArray(d), `bad prev_ranks`)],
    ['prior_items', { p_user: uid, p_before: '2026-01-01T00:00:00Z', p_mode: 'tracks', p_source: 'all' }, (d) => assert(d.length > 100, `bad prior_items`)],
    ['season_races', { p_user: uid, p_from: '2025-12-31T15:00:00Z', p_to: '2026-12-31T15:00:00Z', p_mode: 'tracks', p_tz: 'Asia/Seoul', p_source: 'all', p_estimate: true }, (d) => assert(d.length > 50 && d[0].place === 1, `bad season_races`)],
    ['month_leaders', { p_user: uid, p_from: '2026-10-31T15:00:00Z', p_to: '2026-11-30T15:00:00Z', p_mode: 'tracks', p_tz: 'Asia/Seoul', p_source: 'all', p_estimate: true }, (d) => assert(d.length > 0 && d[0].artist_key, `bad month_leaders`)],
    ['item_daily', { p_user: uid, p_artist: 'Don Toliver', p_track: 'Lose My Mind', p_tz: 'Asia/Seoul', p_source: 'all', p_estimate: true }, (d) => assert(d.length > 10, `bad item_daily len=${d?.length}`)],
    ['item_ranks', { p_user: uid, p_artist_key: 'don toliver', p_track_key: 'lose my mind', p_tz: 'Asia/Seoul', p_source: 'all', p_estimate: true }, (d) => assert(d.some((x) => x.kind === 'all') && d.some((x) => x.kind === 'month') && d.some((x) => x.kind === 'year'), `bad item_ranks`)],
    ['club_songs', { p_user: uid, p_artist_key: 'don toliver', p_source: 'all', p_estimate: true }, (d) => assert(d.length > 0 && d[0].pct > 0, `bad club_songs`)],
    ['play_records', { p_user: uid, p_tz: 'Asia/Seoul', p_source: 'all', p_estimate: true }, (d) => assert(d.me?.plays > 40000 && d.fastest_100?.length > 0 && d.club100?.length > 0 && d.artist_fastest_1000?.length > 0, `bad play_records: me=${JSON.stringify(d?.me)}`)],
    ['window_debuts', { p_user: uid, p_from: '2025-12-31T15:00:00Z', p_to: '2026-12-31T15:00:00Z', p_mode: 'tracks', p_source: 'all', p_limit: 5 }, (d) => assert(d.length === 5 && d[0].total > 5, `bad window_debuts`)],
    ['playlist_plays_v2', { p_user: uid, p_items: [{ artist: 'Don Toliver', track: 'Lose My Mind', added: '2025-06-01T00:00:00Z' }], p_source: 'all', p_estimate: true }, (d) => assert(d.length === 1 && d[0].plays > 100, `bad playlist_plays_v2`)],
    ['search_played', { p_user: uid, p_q: 'lose', p_limit: 8 }, (d) => assert(d.length > 0, `bad search_played`)],
    ['search_played_artists', { p_user: uid, p_q: 'don', p_limit: 8 }, (d) => assert(d.length > 0, `bad search_played_artists`)],
    ['plays_by_day', { p_user: uid, p_from: '2025-12-31T15:00:00Z', p_to: '2026-12-31T15:00:00Z', p_tz: 'Asia/Seoul', p_source: 'all', p_estimate: true, p_mode: 'tracks' }, (d) => assert(d.keys?.length > 0 && d.rows?.length > 0, `bad plays_by_day`)],
    ['play_clock', { p_user: uid, p_from: from, p_to: to, p_tz: 'Asia/Seoul', p_source: 'all', p_estimate: true }, (d) => assert(d.grid.length > 100 && d.tops.length === 24, `bad play_clock grid=${d.grid?.length} tops=${d.tops?.length}`)],
    ['item_sources', { p_user: uid, p_from: from, p_to: to, p_mode: 'tracks', p_artists: ['don toliver', 'akmu'] }, (d) => assert(d.length > 0, `bad item_sources`)],
    ['source_totals', { p_user: uid, p_from: from, p_to: to }, (d) => assert(d.length >= 2, `bad source_totals`)],
    ['source_daily', { p_user: uid, p_from: '2025-12-31T15:00:00Z', p_to: '2026-12-31T15:00:00Z', p_tz: 'Asia/Seoul' }, (d) => assert(d.length > 100, `bad source_daily`)],
    ['top_track_for', { p_user: uid, p_artist_key: 'don toliver' }, (d) => assert(d.length === 1 && d[0].plays > 0, `bad top_track_for`)],
    ['tracks_missing_credits', { p_limit: 5 }, (d) => assert(Array.isArray(d), `bad tracks_missing_credits`)],
  ];

  for (const [label, spec, check] of checks) {
    const rpcName = spec.rpc || label;
    const params = spec.params || spec;
    const t0 = Date.now();
    const { data, error } = await db.rpc(rpcName, params);
    const ms = Date.now() - t0;
    assert(!error, `${label} returned error: ${error?.message}`);
    check(data);
    console.log(`✓ ${label.padEnd(26)} ${String(ms).padStart(4)}ms`);
  }

  // 3. Test complex query builder patterns (.or, count+head, JSON tables)
  const { data: edgeRow, error: eErr } = await db.from('plays')
    .select('played_at, artist, track, artist_key, track_key')
    .eq('user_id', uid).gte('played_at', '2026-01-01T00:00:00Z').lt('played_at', '2027-01-01T00:00:00Z')
    .or('ms_played.gte.30000,source.eq.youtube')
    .order('played_at', { ascending: true }).limit(1);
  assert(!eErr && edgeRow.length === 1, `edge query failed: ${eErr?.message}`);
  console.log('✓ plays .or() + order + limit:', edgeRow[0].artist, '-', edgeRow[0].track);

  const { count: appleCnt, error: acErr } = await db.from('plays')
    .select('played_at', { count: 'exact', head: true }).eq('user_id', uid).eq('source', 'apple');
  assert(!acErr && typeof appleCnt === 'number', `count/head failed: ${acErr?.message}`);
  console.log('✓ plays count/head (apple):', appleCnt);

  const { data: credits, error: cErr } = await db.from('track_credits')
    .select('artist_key, track_key, artists, artist_keys').in('track_key', ['lose my mind', 'anyway']);
  assert(!cErr && credits.length > 0 && Array.isArray(credits[0].artists), `track_credits decode failed`);
  console.log('✓ track_credits array decode:', credits[0].track_key, '->', credits[0].artists);

  console.log('\nALL D1 CHECKS PASSED!');
} finally {
  await dispose();
}
