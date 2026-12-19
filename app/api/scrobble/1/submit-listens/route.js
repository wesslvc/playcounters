import { NextResponse } from 'next/server';
import { CORS_HEADERS, extractBearerToken, userByScrobbleToken, ingestScrobbleListens } from '@/lib/scrobble';

export const dynamic = 'force-dynamic';

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

/**
 * ListenBrainz-compatible submit-listens endpoint:
 *   POST /api/scrobble/1/submit-listens
 *   Authorization: Token <scrobble_token>
 *   Body: { listen_type: 'playing_now' | 'single' | 'import', payload: [...] }
 */
export async function POST(req) {
  const token = extractBearerToken(req);
  const user = await userByScrobbleToken(token);
  if (!user) {
    return NextResponse.json(
      { code: 401, error: 'You need to provide an Authorization header.' },
      { status: 401, headers: CORS_HEADERS },
    );
  }

  const body = await req.json().catch(() => null);
  if (!body || !Array.isArray(body.payload)) {
    return NextResponse.json(
      { code: 400, error: 'Invalid listen payload.' },
      { status: 400, headers: CORS_HEADERS },
    );
  }

  // Acknowledge playing_now without storing (only record completed scrobbles)
  if (body.listen_type === 'playing_now') {
    return NextResponse.json({ status: 'ok' }, { status: 200, headers: CORS_HEADERS });
  }

  try {
    const { added } = await ingestScrobbleListens(user, body.payload);
    return NextResponse.json({ status: 'ok', added }, { status: 200, headers: CORS_HEADERS });
  } catch (e) {
    console.error('scrobble ingest failed', e);
    return NextResponse.json(
      { code: 500, error: e.message || 'ingest failed' },
      { status: 500, headers: CORS_HEADERS },
    );
  }
}
