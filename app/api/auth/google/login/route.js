import { NextResponse } from 'next/server';
import { googleAuthUrl, googleReady } from '@/lib/google';

export const dynamic = 'force-dynamic';

export function GET(req) {
  if (!googleReady()) {
    return NextResponse.redirect(new URL('/?error=google-off', req.url));
  }
  return NextResponse.redirect(googleAuthUrl(req.url));
}
