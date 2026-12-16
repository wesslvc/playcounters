import crypto from 'crypto';

/**
 * Last.fm, for listening that never touches Spotify (Apple Music, say): the
 * player scrobbles to Last.fm, and playcounters reads the scrobbles back.
 * Sign-in is Last.fm's web auth (no password ever reaches us); reading a
 * user's scrobbles needs only the API key and their user name.
 */

const API = 'https://ws.audioscrobbler.com/2.0/';
const key = () => process.env.LASTFM_API_KEY;
const secret = () => process.env.LASTFM_SHARED_SECRET;

export const lastfmReady = () => Boolean(key() && secret());

/** Last.fm's signature: the params sorted, name+value joined, the secret on the end, md5. */
function sign(params) {
  const s = Object.keys(params).sort().map((k) => `${k}${params[k]}`).join('');
  return crypto.createHash('md5').update(s + secret(), 'utf8').digest('hex');
}

async function call(params, signed = false) {
  const p = { ...params, api_key: key() };
  if (signed) p.api_sig = sign(p);
  const url = new URL(API);
  for (const [k, v] of Object.entries({ ...p, format: 'json' })) url.searchParams.set(k, String(v));
  const res = await fetch(url, { cache: 'no-store' });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error) throw new Error(`last.fm ${json.error ?? res.status}: ${json.message ?? ''}`.trim());
  return json;
}

/** Where to send someone to sign in; Last.fm comes back to `cb` with ?token=. */
export function authUrl(cb) {
  const u = new URL('https://www.last.fm/api/auth/');
  u.searchParams.set('api_key', key());
  u.searchParams.set('cb', cb);
  return u.toString();
}

/** The signed-in user's name, from the token Last.fm handed back. */
export async function sessionName(token) {
  const j = await call({ method: 'auth.getSession', token }, true);
  return j.session?.name ?? null;
}

const NO_ART = '2a96cbd8b46e442fc41c2b86b821562f'; // Last.fm's grey star placeholder
const image = (list) => {
  const url = [...(list ?? [])].reverse().find((i) => i['#text'])?.['#text'] ?? null;
  return url && !url.includes(NO_ART) ? url : null;
};

export async function userInfo(name) {
  const j = await call({ method: 'user.getInfo', user: name });
  return { name: j.user?.name ?? name, realname: j.user?.realname || null, avatar: image(j.user?.image) };
}

/**
 * One page of a user's scrobbles after `fromUnix` (seconds), oldest page
 * last as Last.fm numbers them. The track playing right now (no date yet)
 * is left out: it is scrobbled once it has played long enough.
 */
export async function scrobbles(name, fromUnix, page = 1) {
  const p = { method: 'user.getRecentTracks', user: name, limit: 200, page };
  if (fromUnix) p.from = fromUnix;
  const j = await call(p);
  const r = j.recenttracks ?? {};
  const list = [].concat(r.track ?? []);
  return {
    pages: Number(r['@attr']?.totalPages ?? 0),
    plays: list.filter((t) => t.date?.uts).map((t) => ({
      played_at: new Date(Number(t.date.uts) * 1000).toISOString(),
      track: t.name ?? '',
      artist: t.artist?.['#text'] ?? t.artist?.name ?? '',
      album: t.album?.['#text'] || null,
      image_url: image(t.image),
    })).filter((p) => p.track && p.artist),
  };
}
