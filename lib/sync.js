import { db } from './db';
import { refreshAccessToken, recentlyPlayed } from './spotify';
import { coverKey } from './keys';
import { scrobbles } from './lastfm';
import { listensBefore, PAGE } from './listenbrainz';
import { recentTracks, newPlays, AppleAuthError, altNames, replaySongs, catalogSongs } from './apple';
import { missingPlays } from './appleReplay';
import { recentYtmTracks, newYtmPlays, YtmAuthError } from './ytmusic';

/** Everything syncUser needs off the users row. */
export const USER_COLUMNS = 'id, spotify_id, lastfm_user, listenbrainz_user, listenbrainz_cursor, refresh_token, last_played_at, last_synced_at, apple_token, apple_state, apple_error, ytm_cookie, ytm_state, ytm_error';

/**
 * Store artwork that recently-played already handed us, so these albums never
 * need a search later. Best-effort: artwork is decoration, and losing it must
 * not fail a sync that already stored the plays.
 */
async function cacheCovers(plays) {
  const now = new Date().toISOString();
  const rows = [...new Map(
    plays
      .filter((p) => p.image_url && p.album)
      .map((p) => {
        const target = { kind: 'album', artist: p.artist, name: p.album };
        return [coverKey(target), { ...target, image_url: p.image_url, fetched_at: now }];
      })
  ).values()];
  if (!rows.length) return;

  const { error } = await db
    .from('covers')
    .upsert(rows, { onConflict: 'kind,artist,name' });
  if (error) console.error('cover cache failed', error.message);
}

/**
 * Pull one user's new plays from Spotify and store them.
 *
 * Shared by the cron route (/api/sync, every user, bearer CRON_SECRET) and
 * the dashboard's refresh button (/api/sync/me, just the signed-in user).
 */
export async function syncUser(user) {
  if (user.lastfm_user) return syncLastfm(user);
  const lbOnly = user.spotify_id?.startsWith('listenbrainz:');
  if (lbOnly) {
    const done = await syncListenbrainz(user, false);
    if (user.apple_token && !user.apple_error) {
      try { done.added += (await syncApple(user)).added; } catch (e) { console.error('apple sync failed for', user.spotify_id, e.message); }
    }
    if (user.ytm_cookie && !user.ytm_error) {
      try { done.added += (await syncYtm(user)).added; } catch (e) { console.error('ytm sync failed for', user.spotify_id, e.message); }
    }
    return done;
  }
  const appleOnly = user.spotify_id?.startsWith('apple:');
  const googleOnly = user.spotify_id?.startsWith('google:');
  if (appleOnly || googleOnly) {
    let added = 0;
    const syncedAt = new Date().toISOString();
    if (user.listenbrainz_user) {
      try { added += (await syncListenbrainz(user, false)).added; } catch (e) { console.error('listenbrainz failed for', user.spotify_id, e.message); }
    }
    if (user.apple_token && !user.apple_error) {
      try { added += (await syncApple(user)).added; } catch (e) { console.error('apple sync failed for', user.spotify_id, e.message); }
    }
    if (user.ytm_cookie && !user.ytm_error) {
      try { added += (await syncYtm(user)).added; } catch (e) { console.error('ytm sync failed for', user.spotify_id, e.message); }
    }
    return { added, syncedAt };
  }
  const done = await syncSpotify(user);
  if (user.listenbrainz_user) {
    // Apple Music and the like ride alongside, after Spotify so its plays are
    // in to compare against; a failure here never fails the Spotify sync
    try {
      const lb = await syncListenbrainz(user, true);
      done.added += lb.added;
    } catch (e) {
      console.error('listenbrainz failed for', user.spotify_id, e.message);
    }
  }
  if (user.apple_token && !user.apple_error) {
    try {
      const ap = await syncApple(user);
      done.added += ap.added;
    } catch (e) {
      console.error('apple sync failed for', user.spotify_id, e.message);
    }
  }
  if (user.ytm_cookie && !user.ytm_error) {
    try {
      const yt = await syncYtm(user);
      done.added += yt.added;
    } catch (e) {
      console.error('ytm sync failed for', user.spotify_id, e.message);
    }
  }
  return done;
}

async function syncSpotify(user) {
  const token = await refreshAccessToken(user.refresh_token);

  // Spotify rotates refresh tokens occasionally. Missing this silently
  // breaks sync for that user a few weeks later.
  if (token.refresh_token && token.refresh_token !== user.refresh_token) {
    await db.from('users')
      .update({ refresh_token: token.refresh_token })
      .eq('id', user.id);
  }

  const afterMs = user.last_played_at
    ? new Date(user.last_played_at).getTime()
    : undefined;

  const plays = await recentlyPlayed(token.access_token, afterMs);

  if (plays.length) {
    // image_url rides along on the API response but isn't a plays column.
    // image_url and artists ride along on the API response but aren't plays columns.
    const rows = plays.map(({ image_url, artists, ...p }) => ({ ...p, user_id: user.id }));
    // Primary key (user_id, played_at) makes re-running this harmless.
    let { error } = await db
      .from('plays')
      .upsert(rows, { onConflict: 'user_id,played_at', ignoreDuplicates: true });
    // Until the track_ms column exists, store plays without it rather than
    // fail: a stalled sync loses anything past Spotify's last 50 plays.
    let measured = true;
    if (error?.code === 'PGRST204') {
      measured = false;
      ({ error } = await db
        .from('plays')
        .upsert(rows.map(({ track_ms, ...r }) => r),
          { onConflict: 'user_id,played_at', ignoreDuplicates: true }));
    }
    if (error) throw error;

    // Spotify's own credits for these tracks — exact, so they win over any
    // name lookup. A failure here only costs the display, never the plays.
    const credits = plays.filter((p) => p.artists?.length)
      .map(({ artist, track, artists }) => ({ artist, track, artists }));
    if (credits.length) {
      const { error: crErr } = await db.rpc('save_track_credits', { p_items: credits, p_source: 'spotify' });
      if (crErr) console.error('save_track_credits failed for', user.spotify_id, crErr.message);
    }

    if (measured) {
      const since = plays.reduce((min, p) => (p.played_at < min ? p.played_at : min), plays[0].played_at);
      const { error: msErr } = await db.rpc('recompute_live_ms', { p_user: user.id, p_since: since });
      if (msErr) console.error('recompute_live_ms failed for', user.spotify_id, msErr.message);
    }

    await cacheCovers(plays);
  }

  const newest = plays.reduce(
    (max, p) => (p.played_at > max ? p.played_at : max),
    user.last_played_at || '1970-01-01T00:00:00Z'
  );
  const syncedAt = new Date().toISOString();

  await db.from('users')
    .update({ last_synced_at: syncedAt, last_played_at: newest })
    .eq('id', user.id);

  return { added: plays.length, syncedAt };
}

/*
 * Last.fm listeners: their scrobbles, oldest first, a few pages a run so a
 * long history comes in over the first runs without timing out. Last.fm
 * records when a play started and nothing about its length, so as with
 * Takeout the next scrobble's start bounds it: the gap, held between 30
 * seconds (a scrobble is already a real play) and ten minutes, and a typical
 * track length after the last one or across a break.
 */
const PAGES_PER_RUN = 5;
const TYPICAL_MS = 210000;
const msFor = (gapMs) => (gapMs == null || gapMs > 600000 ? TYPICAL_MS : Math.max(30000, gapMs));

async function syncLastfm(user) {
  let cursor = user.last_played_at;
  let added = 0;
  for (let run = 0; run < PAGES_PER_RUN; run += 1) {
    const from = cursor ? Math.floor(new Date(cursor).getTime() / 1000) + 1 : undefined;
    // page 1 is the newest; the last page is the oldest, which is where we carry on from
    const head = await scrobbles(user.lastfm_user, from, 1);
    if (!head.plays.length) break;
    const page = head.pages > 1 ? await scrobbles(user.lastfm_user, from, head.pages) : head;
    const plays = [...page.plays].sort((a, b) => a.played_at.localeCompare(b.played_at));
    if (!plays.length) break;

    const t = (p) => new Date(p.played_at).getTime();
    const rows = plays.map((p, i) => ({
      user_id: user.id,
      played_at: p.played_at,
      track: p.track,
      artist: p.artist,
      album: p.album,
      ms_played: msFor(i + 1 < plays.length ? t(plays[i + 1]) - t(p) : null),
      source: 'lastfm',
    }));
    const { error } = await db.from('plays').upsert(rows, { onConflict: 'user_id,played_at', ignoreDuplicates: true });
    if (error) throw error;
    // the play before these got a typical length for want of a next one; now it has one
    if (cursor) {
      await db.from('plays').update({ ms_played: msFor(t(plays[0]) - new Date(cursor).getTime()) })
        .eq('user_id', user.id).eq('played_at', new Date(cursor).toISOString()).eq('source', 'lastfm');
    }
    await cacheCovers(plays);
    added += rows.length;
    cursor = plays[plays.length - 1].played_at;
    await db.from('users').update({ last_played_at: cursor }).eq('id', user.id);
    if (head.pages <= 1) break;
  }
  const syncedAt = new Date().toISOString();
  await db.from('users').update({ last_synced_at: syncedAt }).eq('id', user.id);
  return { added, syncedAt };
}

/*
 * ListenBrainz: walk back from now, a thousand at a time, to the last listen
 * already stored (the API pages by max_ts, newest first). A first run takes at
 * most LB_PAGES pages. For a user who also has Spotify, listens that came from
 * Spotify are skipped: those plays are already here, exactly.
 */
const LB_PAGES = 10;

/*
 * A listen that overlaps a play already stored from Spotify (or anywhere
 * else) is that same play coming round again — ListenBrainz's Last.fm
 * importer, say, mirrors Spotify scrobbles with no sign of where they came
 * from, and under Korean titles where Spotify used English ones, so names
 * can't be matched. Nobody plays two services at once, so time decides: any
 * other play ending between five minutes before this listen started and
 * five minutes after it would have ended.
 */
const SLACK = 5 * 60;
async function withoutOverlap(userId, plays) {
  const lo = new Date((plays[0].ts - SLACK - 3600) * 1000).toISOString();
  const hi = new Date((plays[plays.length - 1].ts + SLACK + 3600) * 1000).toISOString();
  const other = [];
  for (let at = 0; ; at += 1000) {
    const { data, error } = await db.from('plays').select('played_at')
      .eq('user_id', userId).neq('source', 'listenbrainz')
      .gte('played_at', lo).lte('played_at', hi)
      .order('played_at').range(at, at + 999);
    if (error) throw error;
    other.push(...data.map((r) => new Date(r.played_at).getTime() / 1000));
    if (data.length < 1000) break;
  }
  const hit = (a, b) => {
    let l = 0; let r = other.length;
    while (l < r) { const m = (l + r) >> 1; if (other[m] < a) l = m + 1; else r = m; }
    return l < other.length && other[l] <= b;
  };
  return plays.filter((p) => !hit(p.ts - SLACK, p.ts + (p.track_ms ?? 240000) / 1000 + SLACK));
}

async function syncListenbrainz(user, hasSpotify) {
  const after = user.listenbrainz_cursor ? Math.floor(new Date(user.listenbrainz_cursor).getTime() / 1000) : 0;
  const got = [];
  const settled = Math.floor(Date.now() / 1000) - 1800;
  let maxTs;
  for (let i = 0; i < LB_PAGES; i += 1) {
    const page = await listensBefore(user.listenbrainz_user, maxTs);
    // with Spotify alongside, the last half hour waits a run: Spotify may not
    // have reported those plays yet, and they're needed to spot the doubles
    const fresh = page.filter((p) => p.ts > after && (!hasSpotify || p.ts < settled));
    got.push(...fresh);
    if (page.length < PAGE || page.some((p) => p.ts <= after)) break;
    maxTs = page[page.length - 1].ts;
  }
  let plays = [...new Map(got.filter((p) => !(hasSpotify && p.spotify)).map((p) => [p.played_at, p])).values()]
    .sort((a, b) => a.ts - b.ts);
  if (hasSpotify && plays.length) plays = await withoutOverlap(user.id, plays);

  if (plays.length) {
    // A listen records when it started; the next one bounds how long it ran.
    const rows = plays.map((p, i) => {
      const gap = i + 1 < plays.length ? (plays[i + 1].ts - p.ts) * 1000 : null;
      const ms = p.track_ms
        ? (gap != null && gap < p.track_ms ? Math.max(30000, gap) : p.track_ms)
        : msFor(gap);
      return {
        user_id: user.id, played_at: p.played_at, track: p.track, artist: p.artist,
        album: p.album, ms_played: ms, track_ms: p.track_ms,
        source: p.spotify ? 'live' : (p.youtube ? 'youtube' : 'listenbrainz'),
      };
    });
    const { error } = await db.from('plays').upsert(rows, { onConflict: 'user_id,played_at', ignoreDuplicates: true });
    if (error) throw error;
  }

  const newest = got.reduce((m, p) => Math.max(m, p.ts), after);
  const update = { listenbrainz_cursor: newest ? new Date(newest * 1000).toISOString() : null };
  const syncedAt = new Date().toISOString();
  if (!hasSpotify) Object.assign(update, { last_synced_at: syncedAt, last_played_at: update.listenbrainz_cursor });
  await db.from('users').update(update).eq('id', user.id);
  return { added: plays.length, syncedAt };
}

/**
 * One poll of Apple Music's recently played list (every minute, from
 * /api/apple/poll). The first poll only takes a baseline. After that, songs
 * that came to the head of the list since the last poll are plays: the newest
 * is dated half a poll back, older ones step back by their lengths. How long
 * each ran is bounded by when the next one turned up, so a song skipped
 * within 30 seconds stays below the counting line.
 */
/**
 * Give Apple's names for these songs the names they already have here
 * (Spotify's), so both count as one song. Best effort: a failure only
 * leaves the names as Apple wrote them.
 */
async function alignNames(userId, plays) {
  try {
    const alt = await altNames(plays.map((p) => p.id));
    const seen = new Set();
    for (const p of plays) {
      const k = `${p.artist}\u0000${p.track}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const a = alt.get(String(p.id)) ?? { artists: [], tracks: [] };
      await db.rpc('align_apple', {
        p_user: userId, p_artist: p.artist, p_artist_cands: a.artists.length ? a.artists : [p.artist],
        p_track: p.track, p_track_cands: a.tracks,
      });
    }
  } catch (e) {
    console.error('apple names', e.message);
  }
}

/** Scrobble rule: aligned with Spotify/stats.fm — 30 seconds or more counts. */
const heard = (ms) => ms >= 30000;

export async function syncApple(user) {
  const state = user.apple_state;
  let tracks;
  try {
    tracks = await recentTracks(user.apple_token);
  } catch (e) {
    if (e instanceof AppleAuthError) {
      await db.from('users').update({ apple_error: 'expired' }).eq('id', user.id);
    }
    throw e;
  }
  const now = Date.now();
  const ids = tracks.map((t) => t.id);
  const recent = tracks.slice(0, 5).map((x) => ({ track: x.track, artist: x.artist, album: x.album }));
  if (!state?.ids) {
    await db.from('users').update({
      apple_state: { ids, at: now },
      apple_error: null,
      last_synced_at: new Date(now).toISOString(),
    }).eq('id', user.id);
    return { added: 0, baseline: true, recent, checked: now };
  }

  const prevAt = state.at ?? now - 120000;
  const sameHead = state.ids.length === ids.length && state.ids.every((v, idx) => v === ids[idx]);
  // Idle optimization: if nothing changed and last DB write was < 10 min ago,
  // skip the users UPDATE entirely (cuts D1 writes by ~90% with zero accuracy loss).
  if (sameHead && now - prevAt < 10 * 60_000) {
    return { added: 0, idle: true, recent, checked: now };
  }

  let fresh = newPlays(state.ids, tracks);
  // the whole list changed at once: more likely a reset than 30 plays in a
  // poll, so take it as a new baseline rather than invent plays
  if (fresh.length >= Math.max(10, tracks.length - 2) && fresh.length > 3) fresh = [];
  const starts = [];
  let t = Math.max(prevAt + 1000, now - Math.min(30000, (now - prevAt) / 2));
  for (let i = 0; i < fresh.length; i += 1) {
    if (i > 0) t -= fresh[i].track_ms ?? 200000;
    starts.push(t);
  }
  // past the last poll? spread those evenly between it and the next
  for (let i = 1; i < starts.length; i += 1) {
    if (starts[i] <= prevAt) {
      const room = starts[i - 1] - prevAt;
      const left = starts.length - i;
      for (let j = i; j < starts.length; j += 1) starts[j] = starts[i - 1] - (room * (j - i + 1)) / (left + 1);
      break;
    }
  }

  // oldest first
  const plays = fresh.map((p, i) => ({ ...p, at: Math.round(starts[i]) })).reverse();
  let rows = plays.map((p, i) => {
    const next = plays[i + 1]?.at;
    const full = p.track_ms ?? 200000;
    return {
      user_id: user.id,
      played_at: new Date(p.at).toISOString(),
      track: p.track, artist: p.artist, album: p.album,
      ms_played: next ? Math.min(full, Math.max(1000, next - p.at)) : full,
      track_ms: p.track_ms, source: 'apple', image_url: p.image_url,
    };
  });

  const newest = rows[rows.length - 1];
  // all but the newest know how long they ran: drop the ones skipped under 30s
  rows = rows.filter((r, i) => i === rows.length - 1 || heard(r.ms_played));

  if (rows.length) {
    // the play before these ran until the first of them at most; skipped under 30s, it goes
    const last = state.last;
    if (last?.at && plays[0].at - last.at < last.ms) {
      const ran = Math.max(0, plays[0].at - last.at);
      const at = new Date(last.at).toISOString();
      if (heard(ran)) {
        await db.from('plays').update({ ms_played: ran }).eq('user_id', user.id).eq('source', 'apple').eq('played_at', at);
      } else {
        await db.from('plays').delete().eq('user_id', user.id).eq('source', 'apple').eq('played_at', at);
      }
    }
    await alignNames(user.id, plays.filter((p) => rows.some((r) => r.track === p.track && r.artist === p.artist)));
    await cacheCovers(rows);
    const { error } = await db.from('plays')
      .upsert(rows.map(({ image_url, ...r }) => r), { onConflict: 'user_id,played_at', ignoreDuplicates: true });
    if (error) throw error;
  }

  const updatePatch = {
    apple_state: {
      ids, at: now,
      last: newest ? { at: new Date(newest.played_at).getTime(), ms: newest.ms_played, full: newest.track_ms } : state.last ?? null,
    },
    apple_error: null,
  };
  if (rows.length || user.spotify_id?.startsWith('apple:')) {
    updatePatch.last_synced_at = new Date(now).toISOString();
  }
  await db.from('users').update(updatePatch).eq('id', user.id);
  return { added: rows.length, recent, checked: now };
}

const REPLAY_EVERY = 3 * 3600000;

/**
 * Songs on repeat: put back the plays Apple counted and the recently played
 * list never showed (see appleReplay.js). Reads Apple's summary every few
 * hours, and does nothing more unless a count went up.
 */
export async function reconcileApple(user, { force = false } = {}) {
  const before = user.apple_replay ?? null;
  const now = Date.now();
  if (!force && before?.at && now - before.at < REPLAY_EVERY) return { added: 0, waiting: true };
  const keep = (next) => db.from('users').update({ apple_replay: { ...next, at: now } }).eq('id', user.id);

  let sum;
  try {
    sum = await replaySongs(user.apple_token);
  } catch (e) {
    // not every two minutes while Apple is having trouble
    await db.from('users').update({ apple_replay: { ...before, at: now - REPLAY_EVERY + 1200000 } }).eq('id', user.id);
    throw e;
  }
  if (!sum) { await keep(before ?? {}); return { added: 0 }; }
  const old = before?.year === sum.year ? before.songs ?? {} : {};
  const changed = sum.songs.filter((s) => !old[s.id] || s.count > old[s.id][0]);
  if (!changed.length) { await keep(before); return { added: 0 }; }

  const { data: firstRow } = await db.from('plays').select('played_at').eq('user_id', user.id).eq('source', 'apple')
    .order('played_at').limit(1).maybeSingle();
  const since = before?.since ?? (firstRow ? Date.parse(firstRow.played_at) : now);

  const info = new Map();
  for (const store of new Set(changed.map((s) => s.store))) {
    for (const [id, t] of await catalogSongs(store, changed.filter((s) => s.store === store).map((s) => s.id))) info.set(id, t);
  }
  const lo = Math.min(...changed.map((s) => Math.max(s.first, since - 14 * 86400000))) - 600000;
  const rows = [];
  for (let at = 0; ; at += 1000) {
    const { data, error } = await db.from('plays').select('played_at, ms_played, artist_key, track_key')
      .eq('user_id', user.id).gte('played_at', new Date(lo).toISOString()).order('played_at').range(at, at + 999);
    if (error) throw error;
    rows.push(...data);
    if (data.length < 1000) break;
  }
  const all = rows.map((r) => ({ at: Date.parse(r.played_at), ms: r.ms_played ?? 0, k: `${r.artist_key}\u0000${r.track_key}` }));

  // where this page files each of them
  const keyOf = new Map();
  const file = async (ids) => {
    const { data, error } = await db.rpc('song_keys', { p_items: ids.map((id) => ({ artist: info.get(id).artist, track: info.get(id).track })) });
    if (error) throw error;
    ids.forEach((id, i) => keyOf.set(id, data[i]));
  };
  await file([...info.keys()]);
  // never seen in the list at all: give it the name it has here from Spotify first
  const unseen = [...info.keys()].filter((id) => !all.some((p) => p.k === keyOf.get(id)));
  if (unseen.length) {
    await alignNames(user.id, unseen.map((id) => info.get(id)));
    await file(unseen);
  }

  const { add, songs } = missingPlays({
    before, year: sum.year, songs: sum.songs, all, since,
    playsOf: (id) => {
      const t = info.get(id);
      if (!t) return null;
      return { len: t.track_ms ?? 200000, plays: all.filter((p) => p.k === keyOf.get(id) && p.ms >= 30000).map((p) => p.at) };
    },
  });
  if (add.length) {
    const taken = new Set(rows.map((r) => r.played_at));
    const put = add.map(({ id, at }) => {
      const t = info.get(id);
      let ms = Math.round(at);
      while (taken.has(new Date(ms).toISOString())) ms += 1;
      const played_at = new Date(ms).toISOString();
      taken.add(played_at);
      return {
        user_id: user.id, played_at, track: t.track, artist: t.artist, album: t.album,
        ms_played: t.track_ms ?? 200000, track_ms: t.track_ms, source: 'apple',
      };
    });
    const { error } = await db.from('plays').upsert(put, { onConflict: 'user_id,played_at', ignoreDuplicates: true });
    if (error) throw error;
    await cacheCovers(add.map(({ id }) => info.get(id)));
  }
  await keep({ year: sum.year, since, songs });
  return { added: add.length, songs: [...new Set(add.map((x) => info.get(x.id).track))] };
}

/**
 * One poll of YouTube Music's `FEmusic_history` (every minute, from
 * /api/apple/poll). Same 30s-rule & baseline diffing as Apple Music, storing
 * plays under `source: 'youtube'`.
 */
export async function syncYtm(user) {
  const state = user.ytm_state;
  let tracks;
  try {
    tracks = await recentYtmTracks(user.ytm_cookie);
  } catch (e) {
    if (e instanceof YtmAuthError) {
      await db.from('users').update({ ytm_error: 'expired' }).eq('id', user.id);
    }
    throw e;
  }
  const now = Date.now();
  const ids = tracks.map((t) => t.id);
  const sample = tracks.slice(0, 5).map(({ track, artist }) => ({ track, artist }));
  if (!state?.ids) {
    await db.from('users').update({
      ytm_state: { ids, at: now, sample },
      ytm_error: null,
      last_synced_at: new Date(now).toISOString(),
    }).eq('id', user.id);
    return { added: 0, baseline: true, sample, checked: now };
  }

  const prevAt = typeof state.at === 'number' ? state.at : (state.at ? new Date(state.at).getTime() : now - 120000);
  const sameHead = state.ids.length === ids.length && state.ids.every((v, idx) => v === ids[idx]);
  if (sameHead && now - prevAt < 10 * 60_000) {
    return { added: 0, idle: true, sample, checked: now };
  }

  let fresh = newYtmPlays(state.ids, tracks);
  if (fresh.length >= Math.max(10, tracks.length - 2) && fresh.length > 3) fresh = [];
  const starts = [];
  let t = Math.max(prevAt + 1000, now - Math.min(30000, (now - prevAt) / 2));
  for (let i = 0; i < fresh.length; i += 1) {
    if (i > 0) t -= fresh[i].track_ms ?? 200000;
    starts.push(t);
  }
  for (let i = 1; i < starts.length; i += 1) {
    if (starts[i] <= prevAt) {
      const room = starts[i - 1] - prevAt;
      const left = starts.length - i;
      for (let j = i; j < starts.length; j += 1) starts[j] = starts[i - 1] - (room * (j - i + 1)) / (left + 1);
      break;
    }
  }

  const plays = fresh.map((p, i) => ({ ...p, at: Math.round(starts[i]) })).reverse();
  let rows = plays.map((p, i) => {
    const next = plays[i + 1]?.at;
    const full = p.track_ms ?? 200000;
    return {
      user_id: user.id,
      played_at: new Date(p.at).toISOString(),
      track: p.track, artist: p.artist, album: p.album,
      ms_played: next ? Math.min(full, Math.max(1000, next - p.at)) : full,
      track_ms: p.track_ms, source: 'youtube', image_url: p.image_url,
    };
  });

  const newest = rows[rows.length - 1];
  rows = rows.filter((r, i) => i === rows.length - 1 || heard(r.ms_played));

  if (rows.length) {
    const last = state.last;
    if (last?.at && plays[0].at - last.at < last.ms) {
      const ran = Math.max(0, plays[0].at - last.at);
      const at = new Date(last.at).toISOString();
      if (heard(ran)) {
        await db.from('plays').update({ ms_played: ran }).eq('user_id', user.id).eq('source', 'youtube').eq('played_at', at);
      } else {
        await db.from('plays').delete().eq('user_id', user.id).eq('source', 'youtube').eq('played_at', at);
      }
    }
    await cacheCovers(rows);
    const { error } = await db.from('plays')
      .upsert(rows.map(({ image_url, ...r }) => r), { onConflict: 'user_id,played_at', ignoreDuplicates: true });
    if (error) throw error;
  }

  const updatePatch = {
    ytm_state: {
      ids, at: now, sample,
      last: newest ? { at: new Date(newest.played_at).getTime(), ms: newest.ms_played, full: newest.track_ms } : state.last ?? null,
    },
    ytm_error: null,
  };
  if (rows.length) {
    updatePatch.last_synced_at = new Date(now).toISOString();
    updatePatch.last_played_at = newest.played_at;
  }
  await db.from('users').update(updatePatch).eq('id', user.id);
  return { added: rows.length, sample, checked: now };
}
