import { NextResponse } from 'next/server';
import { db, sessionCookie } from '@/lib/db';
import { sessionName, userInfo } from '@/lib/lastfm';

export const dynamic = 'force-dynamic';

/**
 * Back from Last.fm. A Last.fm listener is a user of their own, with no
 * Spotify behind them: spotify_id holds "lastfm:<name>" to stay unique, and
 * there is no refresh token. Their plays come from the scrobbles (lib/sync.js).
 */
export async function GET(req) {
  const token = req.nextUrl.searchParams.get('token');
  if (!token) return NextResponse.redirect(new URL('/?error=denied', req.url));
  try {
    const name = await sessionName(token);
    if (!name) throw new Error('no session');
    const info = await userInfo(name).catch(() => ({ name, avatar: null }));
    const { data, error } = await db.from('users').upsert({
      spotify_id: `lastfm:${name.toLowerCase()}`,
      lastfm_user: name,
      display_name: info.realname || info.name || name,
      avatar_url: info.avatar,
      refresh_token: '',
    }, { onConflict: 'spotify_id' }).select('id').single();
    if (error) throw error;
    const res = NextResponse.redirect(new URL('/', req.url));
    res.cookies.set(sessionCookie(data.id));
    return res;
  } catch (e) {
    console.error('last.fm callback failed', e);
    return NextResponse.redirect(new URL('/?error=auth', req.url));
  }
}
