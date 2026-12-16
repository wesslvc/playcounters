import { NextResponse } from 'next/server';
import { authUrl, lastfmReady } from '@/lib/lastfm';

export const dynamic = 'force-dynamic';

/** Off to Last.fm to sign in; it comes back to the callback with a token. */
export function GET(req) {
  if (!lastfmReady()) return NextResponse.redirect(new URL('/?error=lastfm-off', req.url));
  return NextResponse.redirect(authUrl(new URL('/api/auth/lastfm/callback', req.url).toString()));
}
