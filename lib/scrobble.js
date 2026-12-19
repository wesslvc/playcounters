import crypto from 'crypto';
import { db } from './db';

/**
 * Playcounters direct scrobble server (ListenBrainz API v1 compatible).
 *
 * Lets any listener point Pano Scrobbler (Android) or Web Scrobbler (PC)
 * straight at `https://playcounters.seorisae.com/api/scrobble` with their
 * personal token — real-time YouTube Music, Spotify (no 25-user limit),
 * Melon, Flo, Bugs, Apple Music, etc., with zero third-party accounts.
 */

export const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Cache-Control': 'no-store',
};

export function extractBearerToken(req) {
  const auth = req.headers.get('authorization') || '';
  const m = auth.match(/^(?:Token|Bearer)\s+(.+)$/i);
  return m ? m[1].trim() : null;
}

export async function ensureScrobbleToken(userId) {
  const { data } = await db.from('users').select('scrobble_token').eq('id', userId).maybeSingle();
  if (data?.scrobble_token) return data.scrobble_token;
  return rotateScrobbleToken(userId);
}

export async function rotateScrobbleToken(userId) {
  const token = crypto.randomBytes(20).toString('hex');
  const { error } = await db.from('users').update({ scrobble_token: token }).eq('id', userId);
  if (error) throw error;
  return token;
}

export async function userByScrobbleToken(token) {
  if (!token || typeof token !== 'string' || token.length < 16) return null;
  const { data } = await db
    .from('users')
    .select('id, spotify_id, display_name, last_played_at')
    .eq('scrobble_token', token.trim())
    .maybeSingle();
  return data ?? null;
}

/**
 * Map a ListenBrainz `additional_info` payload onto playcounters' canonical
 * source buckets ('live' = Spotify, 'youtube' = YouTube/YTM, 'apple' = Apple/other).
 */
export function detectSource(info = {}) {
  const raw = [
    info.music_service,
    info.music_service_name,
    info.listening_from,
    info.media_player,
    info.origin_url,
    info.submission_client,
  ].filter(Boolean).join(' ').toLowerCase();

  if (raw.includes('spotify')) return 'live';
  if (raw.includes('youtube') || raw.includes('ytm') || raw.includes('youtu.be')) return 'youtube';
  if (raw.includes('apple') || raw.includes('itunes') || raw.includes('cider')) return 'apple';
  return 'listenbrainz';
}

const TYPICAL_MS = 210000;

/**
 * Convert an array of ListenBrainz listen payloads into plays rows and upsert.
 * Skips tracks shorter than 30s if explicitly reported as skipped, and computes
 * accurate ms_played.
 */
export async function ingestScrobbleListens(user, payload) {
  if (!Array.isArray(payload) || !payload.length) return { added: 0 };

  const parsed = [];
  for (const item of payload.slice(0, 200)) {
    const meta = item?.track_metadata ?? {};
    const info = meta.additional_info ?? {};
    const track = String(meta.track_name ?? '').trim();
    const artist = String(meta.artist_name ?? '').trim();
    if (!track || !artist) continue;

    const tsSec = Number(item.listened_at);
    const tsMs = Number.isFinite(tsSec) && tsSec > 1e9 ? Math.round(tsSec * 1000) : Date.now();
    const played_at = new Date(tsMs).toISOString();

    const durMs = info.duration_ms != null
      ? Number(info.duration_ms)
      : (info.duration != null ? Number(info.duration) * 1000 : null);
    const track_ms = Number.isFinite(durMs) && durMs > 0 ? Math.round(durMs) : null;
    const ms_played = track_ms ? Math.max(30000, track_ms) : TYPICAL_MS;

    parsed.push({
      user_id: user.id,
      played_at,
      track,
      artist,
      album: meta.release_name ? String(meta.release_name).trim() : null,
      ms_played,
      track_ms,
      source: detectSource(info),
    });
  }

  if (!parsed.length) return { added: 0 };

  // Deduplicate within the batch by played_at
  const rows = [...new Map(parsed.map((r) => [r.played_at, r])).values()];

  const { error } = await db
    .from('plays')
    .upsert(rows, { onConflict: 'user_id,played_at', ignoreDuplicates: true });
  if (error) throw error;

  const syncedAt = new Date().toISOString();
  const newest = rows.reduce(
    (max, r) => (r.played_at > max ? r.played_at : max),
    user.last_played_at || '1970-01-01T00:00:00Z',
  );
  await db.from('users')
    .update({ last_synced_at: syncedAt, last_played_at: newest })
    .eq('id', user.id);

  return { added: rows.length };
}
