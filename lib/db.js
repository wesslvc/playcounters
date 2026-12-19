import crypto from 'crypto';
import { cookies } from 'next/headers';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { D1QueryBuilder } from './d1Query.js';
import { D1RpcCall } from './d1Rpc.js';

let _overrideD1 = null;
export function __setD1ForTesting(d1) {
  _overrideD1 = d1;
}

export function getD1() {
  if (_overrideD1) return _overrideD1;
  const { env } = getCloudflareContext();
  if (!env?.DB) {
    throw new Error('Cloudflare D1 binding "DB" is not configured');
  }
  return env.DB;
}

/**
 * Cloudflare Workers waitUntil helper (replaces @vercel/functions waitUntil).
 */
export function cfWaitUntil(promise) {
  try {
    const { ctx } = getCloudflareContext();
    if (ctx && typeof ctx.waitUntil === 'function') {
      ctx.waitUntil(promise);
      return;
    }
  } catch {
    // Fallback outside Workers request context
  }
  promise.catch((e) => console.error('background task error:', e));
}

export function createD1Client(d1) {
  return {
    from(table) {
      return new D1QueryBuilder(d1, table);
    },
    rpc(name, params) {
      return new D1RpcCall(d1, name, params);
    },
  };
}

export const db = {
  from(table) {
    return new D1QueryBuilder(getD1(), table);
  },
  rpc(name, params) {
    return new D1RpcCall(getD1(), name, params);
  },
};

const COOKIE = 'sid';

/* ---------------- session cookie ----------------
   value = <userId>.<hmac>. No library, no server state.       */

function sign(value) {
  return crypto
    .createHmac('sha256', process.env.SESSION_SECRET)
    .update(value)
    .digest('base64url');
}

export function sessionCookie(userId) {
  return {
    name: COOKIE,
    value: `${userId}.${sign(userId)}`,
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 365,
  };
}

/** Returns the signed-in user's id, or null. */
export function currentUserId() {
  const raw = cookies().get(COOKIE)?.value;
  if (!raw) return null;
  const i = raw.lastIndexOf('.');
  if (i < 0) return null;
  const id = raw.slice(0, i);
  const mac = raw.slice(i + 1);
  const good = sign(id);
  // constant-time compare; timingSafeEqual throws on length mismatch
  if (mac.length !== good.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(good))) return null;
  return id;
}

export const clearedCookie = {
  name: COOKIE, value: '', httpOnly: true, secure: true,
  sameSite: 'lax', path: '/', maxAge: 0,
};
