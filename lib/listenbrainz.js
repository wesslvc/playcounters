/**
 * ListenBrainz, for listening that never touches Spotify (Apple Music, say):
 * a scrobbler app on the phone sends plays there, and playcounters reads them
 * back. Reading listens is public; the user token is used once, to learn whose
 * account it is, and never stored.
 */

const API = 'https://api.listenbrainz.org/1';
const HEADERS = { 'User-Agent': 'playcounters (listening dashboard)' };
export const PAGE = 1000;

/** The account a user token belongs to, or null if the token is no good. */
export async function tokenUser(token) {
  const res = await fetch(`${API}/validate-token`, {
    headers: { ...HEADERS, Authorization: `Token ${token}` },
    cache: 'no-store',
  });
  const json = await res.json().catch(() => ({}));
  return json.valid ? json.user_name : null;
}

/** Verify a public ListenBrainz username exists (no token required to read listens). */
export async function verifyUsername(username) {
  const clean = String(username ?? '').trim();
  if (!clean || /\s/.test(clean)) return null;
  const res = await fetch(`${API}/user/${encodeURIComponent(clean)}/listen-count`, {
    headers: HEADERS,
    cache: 'no-store',
  });
  return res.ok ? clean : null;
}

/** Accept either a ListenBrainz User Token (UUID) or a plain ListenBrainz username. */
export async function resolveListenbrainzUser(input) {
  const raw = String(input ?? '').trim();
  if (!raw) return null;
  // UUID-like user token: validate via token endpoint first
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw)) {
    return tokenUser(raw);
  }
  const byName = await verifyUsername(raw);
  if (byName) return byName;
  return tokenUser(raw);
}

/** Up to PAGE listens strictly before maxTs (unix seconds), newest first. */
export async function listensBefore(name, maxTs) {
  const url = new URL(`${API}/user/${encodeURIComponent(name)}/listens`);
  url.searchParams.set('count', String(PAGE));
  if (maxTs) url.searchParams.set('max_ts', String(maxTs));
  const res = await fetch(url, { headers: HEADERS, cache: 'no-store' });
  if (!res.ok) throw new Error(`listenbrainz ${res.status}`);
  const json = await res.json();
  return (json.payload?.listens ?? []).map(toPlay).filter(Boolean);
}

function toPlay(l) {
  const m = l.track_metadata || {};
  const info = m.additional_info || {};
  if (!l.listened_at || !m.track_name || !m.artist_name) return null;
  const ms = info.duration_ms ?? (info.duration != null ? info.duration * 1000 : null);
  const service = `${info.music_service || ''} ${info.music_service_name || ''} ${info.listening_from || ''} ${info.origin_url || ''}`.toLowerCase();
  return {
    ts: l.listened_at,
    played_at: new Date(l.listened_at * 1000).toISOString(),
    track: m.track_name,
    artist: m.artist_name,
    album: m.release_name || null,
    track_ms: Number.isFinite(ms) && ms > 0 ? Math.round(ms) : null,
    spotify: service.includes('spotify'),
    youtube: service.includes('youtube') || service.includes('youtu.be'),
  };
}
