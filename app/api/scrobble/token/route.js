import { NextResponse } from 'next/server';
import { currentUserId } from '@/lib/db';
import { ensureScrobbleToken, rotateScrobbleToken } from '@/lib/scrobble';

export const dynamic = 'force-dynamic';

/** Return (and auto-generate on first visit) the signed-in user's direct scrobble token. */
export async function GET(req) {
  const me = currentUserId();
  if (!me) return NextResponse.json({ error: 'not signed in' }, { status: 401 });
  try {
    const token = await ensureScrobbleToken(me);
    const origin = new URL(req.url).origin;
    return NextResponse.json({ token, endpoint: `${origin}/api/scrobble` });
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

/** Rotate the direct scrobble token (invalidates the previous one). */
export async function POST(req) {
  const me = currentUserId();
  if (!me) return NextResponse.json({ error: 'not signed in' }, { status: 401 });
  try {
    const token = await rotateScrobbleToken(me);
    const origin = new URL(req.url).origin;
    return NextResponse.json({ token, endpoint: `${origin}/api/scrobble` });
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
