import crypto from 'crypto';

/**
 * YouTube Music direct history poller (works across iOS, Android, and Web).
 *
 * Uses the listener's own `music.youtube.com` Cookie header (containing
 * SAPISID / __Secure-3PAPISID) to call the same internal browse endpoint
 * (`FEmusic_history`) that the YouTube Music web player uses.
 *
 * Because YouTube Music records every play onto the user's Google account
 * regardless of device (including the iOS YouTube Music app), polling
 * `FEmusic_history` every minute captures plays from iPhone, Android, and PC
 * with zero third-party scrobbler app required.
 */

const ORIGIN = 'https://music.youtube.com';
const BROWSE_URL = `${ORIGIN}/youtubei/v1/browse?prettyPrint=false`;
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export class YtmAuthError extends Error {}

/**
 * Normalize raw text pasted from browser DevTools (either a raw `Cookie:` value,
 * a `cookie: ...` header line, or a full `Copy as cURL` snippet).
 */
export function normalizeYtmCookie(input) {
  let raw = String(input ?? '').trim();
  if (!raw) return '';
  // If user pasted a `curl ...` block, pull out `-H 'cookie: ...'` or `-b '...'`
  const curlCookie = raw.match(/(?:-H\s+['"]cookie:\s*|-b\s+['"])([^'"]+)['"]/i);
  if (curlCookie) raw = curlCookie[1];
  raw = raw.replace(/^cookie:\s*/i, '').replace(/[\r\n]+/g, ' ').trim();
  return raw;
}

function parseCookieMap(cookieStr) {
  const map = new Map();
  for (const part of cookieStr.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k && v) map.set(k, v);
  }
  return map;
}

function sapisidAuth(cookieStr) {
  const map = parseCookieMap(cookieStr);
  const sapisid = map.get('__Secure-3PAPISID') || map.get('SAPISID') || map.get('__Secure-1PAPISID');
  if (!sapisid) {
    throw new YtmAuthError('쿠키에 SAPISID 값이 없어요. music.youtube.com에 로그인된 상태의 Cookie 값을 복사해 주세요.');
  }
  const ts = Math.floor(Date.now() / 1000);
  const digest = crypto.createHash('sha1').update(`${ts} ${sapisid} ${ORIGIN}`).digest('hex');
  return `SAPISIDHASH ${ts}_${digest}`;
}

function parseDurationMs(str) {
  const m = String(str ?? '').trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1] || 0);
  const min = Number(m[2]);
  const sec = Number(m[3]);
  return (h * 3600 + min * 60 + sec) * 1000;
}

function textRuns(col) {
  return col?.musicResponsiveListItemFlexColumnRenderer?.text?.runs ?? [];
}

function videoIdOf(item) {
  if (item?.playlistItemData?.videoId) return item.playlistItemData.videoId;
  const playBtn = item?.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer;
  if (playBtn?.playNavigationEndpoint?.watchEndpoint?.videoId) {
    return playBtn.playNavigationEndpoint.watchEndpoint.videoId;
  }
  for (const run of textRuns(item?.flexColumns?.[0])) {
    const vid = run?.navigationEndpoint?.watchEndpoint?.videoId;
    if (vid) return vid;
  }
  return null;
}

function parseItem(item) {
  const id = videoIdOf(item);
  const titleRuns = textRuns(item?.flexColumns?.[0]);
  const track = titleRuns.map((r) => r.text).join('').trim();
  if (!id || !track) return null;

  const metaRuns = textRuns(item?.flexColumns?.[1]);
  const artists = [];
  let album = null;
  let track_ms = null;

  // Check fixed columns for duration first (YTM often places length in fixedColumns[0])
  for (const fc of item?.fixedColumns ?? []) {
    const runs = fc?.musicResponsiveListItemFixedColumnRenderer?.text?.runs ?? [];
    for (const r of runs) {
      const ms = parseDurationMs(r.text);
      if (ms) { track_ms = ms; break; }
    }
  }

  for (const r of metaRuns) {
    const txt = String(r.text ?? '').trim();
    if (!txt || txt === '•' || txt === '&' || txt === ',') continue;
    const ms = parseDurationMs(txt);
    if (ms) { if (!track_ms) track_ms = ms; continue; }

    const pageType = r?.navigationEndpoint?.browseEndpoint?.browseEndpointContextSupportedConfigs
      ?.browseEndpointContextMusicConfig?.pageType;
    if (pageType === 'MUSIC_PAGE_TYPE_ALBUM') {
      album = txt;
    } else if (pageType === 'MUSIC_PAGE_TYPE_ARTIST' || pageType === 'MUSIC_PAGE_TYPE_USER_CHANNEL') {
      artists.push(txt);
    } else if (!artists.length && !/조회수|views|재생/i.test(txt)) {
      artists.push(txt);
    }
  }

  // Fallback album in flexColumns[2] (desktop YTM layout)
  if (!album && item?.flexColumns?.[2]) {
    const al = textRuns(item.flexColumns[2]).map((r) => r.text).join('').trim();
    if (al && !parseDurationMs(al)) album = al;
  }

  const artist = artists.join(', ').replace(/\s*-\s*Topic$/i, '').trim();
  if (!artist) return null;

  const thumbs = item?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails ?? [];
  const image_url = thumbs.length ? thumbs[thumbs.length - 1].url : null;

  return { id, track, artist, album, track_ms, image_url };
}

function collectRenderers(node, out = []) {
  if (!node || typeof node !== 'object' || out.length >= 35) return out;
  if (node.musicResponsiveListItemRenderer) {
    out.push(node.musicResponsiveListItemRenderer);
    return out;
  }
  if (Array.isArray(node)) {
    for (const child of node) collectRenderers(child, out);
  } else {
    for (const val of Object.values(node)) {
      if (val && typeof val === 'object') collectRenderers(val, out);
    }
  }
  return out;
}

/** Fetch the listener's most recent YouTube Music plays (up to 30, newest first). */
export async function recentYtmTracks(cookieRaw) {
  const cookie = normalizeYtmCookie(cookieRaw);
  const auth = sapisidAuth(cookie);

  const res = await fetch(BROWSE_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: auth,
      Cookie: cookie,
      Origin: ORIGIN,
      Referer: `${ORIGIN}/history`,
      'X-Origin': ORIGIN,
      'X-Goog-AuthUser': '0',
      'User-Agent': UA,
    },
    body: JSON.stringify({
      context: {
        client: {
          clientName: 'WEB_REMIX',
          clientVersion: '1.20250101.01.00',
          hl: 'ko',
          gl: 'KR',
        },
      },
      browseId: 'FEmusic_history',
    }),
    cache: 'no-store',
  });

  if (res.status === 401 || res.status === 403) {
    throw new YtmAuthError(`YouTube Music 인증 만료 (${res.status})`);
  }
  if (!res.ok) throw new Error(`YouTube Music ${res.status}`);

  const json = await res.json().catch(() => null);
  if (!json) throw new Error('YouTube Music 응답 파싱 실패');

  // Logged-out responses contain a sign-in button or empty contents with no shelves
  const loggedOut = json?.responseContext?.mainAppWebResponseContext?.loggedOut;
  if (loggedOut === true) {
    throw new YtmAuthError('YouTube Music 로그인이 풀렸어요. 쿠키를 다시 복사해 주세요.');
  }

  const rawItems = collectRenderers(json.contents, []);
  return rawItems.map(parseItem).filter(Boolean).slice(0, 30);
}

/**
 * Diff the newest history snapshot against the previous poll's videoId list.
 * Same robust shortest-head alignment used for Apple Music polling.
 */
export function newYtmPlays(before, now) {
  const ids = now.map((t) => t.id);
  const lines = (tail, rest) => {
    const n = Math.min(tail.length, rest.length);
    for (let i = 0; i < n; i += 1) if (tail[i] !== rest[i]) return false;
    return true;
  };
  for (let k = 0; k <= ids.length; k += 1) {
    const tail = ids.slice(k);
    if (lines(tail, before)) return now.slice(0, k);
    const head = new Set(ids.slice(0, k));
    if (lines(tail, before.filter((id) => !head.has(id)))) return now.slice(0, k);
  }
  return now;
}
