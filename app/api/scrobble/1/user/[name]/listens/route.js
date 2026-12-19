import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { CORS_HEADERS, extractBearerToken, userByScrobbleToken } from '@/lib/scrobble';

export const dynamic = 'force-dynamic';

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

/**
 * ListenBrainz-compatible recent listens endpoint (used by Pano Scrobbler
 * and other clients to confirm connectivity and view recent scrobbles).
 */
export async function GET(req, { params }) {
  const token = extractBearerToken(req);
  const user = await userByScrobbleToken(token);
  if (!user) {
    return NextResponse.json(
      { code: 401, error: 'Authorization required.' },
      { status: 401, headers: CORS_HEADERS },
    );
  }
  const url = new URL(req.url);
  const count = Math.min(100, Math.max(1, Number(url.searchParams.get('count') || 25)));
  const { data } = await db
    .from('plays')
    .select('played_at, track, artist, album, ms_played')
    .eq('user_id', user.id)
    .order('played_at', { ascending: false })
    .limit(count);

  const listens = (data ?? []).map((p) => ({
    listened_at: Math.floor(new Date(p.played_at).getTime() / 1000),
    user_name: params?.name || user.display_name || 'playcounters',
    track_metadata: {
      artist_name: p.artist,
      track_name: p.track,
      release_name: p.album || undefined,
      additional_info: p.ms_played ? { duration_ms: p.ms_played } : {},
    },
  }));

  return NextResponse.json(
    {
      payload: {
        count: listens.length,
        latest_listen_ts: listens[0]?.listened_at ?? 0,
        oldest_listen_ts: listens[listens.length - 1]?.listened_at ?? 0,
        user_id: params?.name || user.display_name || 'playcounters',
        listens,
      },
    },
    { status: 200, headers: CORS_HEADERS },
  );
}
