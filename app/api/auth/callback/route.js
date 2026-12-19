import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/** Spotify OAuth callback is retired; sign-in is Google-only. */
export function GET(req) {
  return NextResponse.redirect(new URL('/?error=google-only', req.url));
}
