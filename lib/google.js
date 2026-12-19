import crypto from 'crypto';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const USERINFO_URL = 'https://www.googleapis.com/oauth2/v2/userinfo';

export function googleReady() {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

export function googleRedirectUri(reqUrl) {
  if (process.env.GOOGLE_REDIRECT_URI) return process.env.GOOGLE_REDIRECT_URI;
  const base = reqUrl ? new URL(reqUrl).origin : 'https://playcounters.seorisae.com';
  return `${base}/api/auth/google/callback`;
}

export function makeState() {
  const nonce = crypto.randomBytes(12).toString('base64url');
  const mac = crypto
    .createHmac('sha256', process.env.SESSION_SECRET || 'state')
    .update(nonce)
    .digest('base64url');
  return `${nonce}.${mac}`;
}

export function verifyState(raw) {
  if (!raw || typeof raw !== 'string') return false;
  const i = raw.lastIndexOf('.');
  if (i < 1) return false;
  const nonce = raw.slice(0, i);
  const mac = raw.slice(i + 1);
  const good = crypto
    .createHmac('sha256', process.env.SESSION_SECRET || 'state')
    .update(nonce)
    .digest('base64url');
  if (mac.length !== good.length) return false;
  return crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(good));
}

export function googleAuthUrl(reqUrl) {
  const url = new URL(AUTH_URL);
  url.searchParams.set('client_id', process.env.GOOGLE_CLIENT_ID);
  url.searchParams.set('redirect_uri', googleRedirectUri(reqUrl));
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('state', makeState());
  url.searchParams.set('prompt', 'select_account');
  return url.toString();
}

export async function exchangeGoogleCode(code, reqUrl) {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID,
      client_secret: process.env.GOOGLE_CLIENT_SECRET,
      redirect_uri: googleRedirectUri(reqUrl),
      grant_type: 'authorization_code',
    }),
  });
  const json = await res.json();
  if (!res.ok || !json.access_token) {
    throw new Error(json.error_description || json.error || `Google token ${res.status}`);
  }
  return json;
}

export async function getGoogleProfile(accessToken) {
  const res = await fetch(USERINFO_URL, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const json = await res.json();
  if (!res.ok || !json.id) {
    throw new Error(json.error?.message || `Google profile ${res.status}`);
  }
  return json;
}
