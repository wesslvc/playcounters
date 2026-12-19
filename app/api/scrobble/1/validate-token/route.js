import { NextResponse } from 'next/server';
import { CORS_HEADERS, extractBearerToken, userByScrobbleToken } from '@/lib/scrobble';

export const dynamic = 'force-dynamic';

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

/**
 * ListenBrainz-compatible token validation:
 *   GET /api/scrobble/1/validate-token
 *   Authorization: Token <scrobble_token>
 * Also accepts ?token=<scrobble_token> (used by some scrobblers).
 */
export async function GET(req) {
  const token = extractBearerToken(req) || new URL(req.url).searchParams.get('token');
  const user = await userByScrobbleToken(token);
  if (!user) {
    return NextResponse.json(
      { code: 200, message: 'Token invalid.', valid: false },
      { status: 200, headers: CORS_HEADERS },
    );
  }
  const name = user.display_name || user.spotify_id || 'playcounters';
  return NextResponse.json(
    { code: 200, message: 'Token valid.', valid: true, user_name: name },
    { status: 200, headers: CORS_HEADERS },
  );
}
