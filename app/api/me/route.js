import { NextResponse } from 'next/server';
import { db, currentUserId } from '@/lib/db';

export const dynamic = 'force-dynamic';

/** Who is signed in, connection statuses, and when plays were last pulled. */
export async function GET() {
  const userId = currentUserId();
  if (!userId) return NextResponse.json({ error: 'not signed in' }, { status: 401 });
  const [user, calibrated] = await Promise.all([
    db.from('users')
      .select('display_name, avatar_url, last_synced_at, spotify_id, apple_token, apple_error, ytm_cookie, ytm_error, scrobble_token, listenbrainz_user, lastfm_user')
      .eq('id', userId).single(),
    db.rpc('has_youtube_estimate', { p_user: userId }),
  ]);
  const u = user.data;
  return NextResponse.json({
    user: u ? {
      display_name: u.display_name,
      avatar_url: u.avatar_url,
      last_synced_at: u.last_synced_at,
    } : null,
    connections: u ? {
      spotify: Boolean(u.spotify_id && !u.spotify_id.includes(':')),
      apple: Boolean(u.apple_token && !u.apple_error),
      appleExpired: Boolean(u.apple_token && u.apple_error),
      ytm: Boolean(u.ytm_cookie && !u.ytm_error),
      ytmExpired: Boolean(u.ytm_cookie && u.ytm_error),
      scrobble: Boolean(u.scrobble_token),
      listenbrainz: u.listenbrainz_user ?? null,
      lastfm: u.lastfm_user ?? null,
    } : null,
    calibrated: calibrated.error ? false : Boolean(calibrated.data),
  });
}
