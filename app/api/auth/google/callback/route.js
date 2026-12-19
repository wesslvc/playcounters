import { NextResponse } from 'next/server';
import { db, currentUserId, sessionCookie } from '@/lib/db';
import { exchangeGoogleCode, getGoogleProfile, verifyState } from '@/lib/google';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  const code = req.nextUrl.searchParams.get('code');
  const state = req.nextUrl.searchParams.get('state');
  const denied = req.nextUrl.searchParams.get('error');
  if (denied || !code || !verifyState(state)) {
    return NextResponse.redirect(new URL('/?error=denied', req.url));
  }

  try {
    const token = await exchangeGoogleCode(code, req.url);
    const profile = await getGoogleProfile(token.access_token);
    const me = currentUserId();

    // Check if a user already has this Google ID
    const { data: existing } = await db
      .from('users')
      .select('id')
      .eq('google_id', profile.id)
      .maybeSingle();

    if (me) {
      if (existing && existing.id !== me) {
        return NextResponse.redirect(new URL('/connect?error=google-in-use', req.url));
      }
      await db.from('users').update({
        google_id: profile.id,
        google_email: profile.email ?? null,
      }).eq('id', me);
      return NextResponse.redirect(new URL('/connect?linked=google', req.url));
    }

    if (existing) {
      await db.from('users').update({
        google_email: profile.email ?? null,
      }).eq('id', existing.id);
      const res = NextResponse.redirect(new URL('/', req.url));
      res.cookies.set(sessionCookie(existing.id));
      return res;
    }

    const { data: created, error } = await db
      .from('users')
      .insert({
        spotify_id: `google:${profile.id}`,
        google_id: profile.id,
        google_email: profile.email ?? null,
        display_name: profile.name || profile.email?.split('@')[0] || 'Google 사용자',
        avatar_url: profile.picture ?? null,
        refresh_token: '',
      })
      .select('id')
      .single();
    if (error) throw error;

    const res = NextResponse.redirect(new URL('/connect', req.url));
    res.cookies.set(sessionCookie(created.id));
    return res;
  } catch (e) {
    console.error('google callback failed', e);
    return NextResponse.redirect(new URL('/?error=auth', req.url));
  }
}
