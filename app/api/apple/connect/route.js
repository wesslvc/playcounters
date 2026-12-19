import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { db, currentUserId, sessionCookie } from '@/lib/db';
import { recentTracks, AppleAuthError } from '@/lib/apple';
import { syncApple } from '@/lib/sync';

export const dynamic = 'force-dynamic';

/**
 * Connect Apple Music real-time 1-minute polling.
 * - Signed in: links Apple Music to the current account.
 * - Signed out: creates (or signs back into) a standalone Apple Music account
 *   and sets the session cookie so Apple-only users can start immediately.
 */
export async function POST(req) {
  const me = currentUserId();
  const { token, name } = await req.json().catch(() => ({}));
  const t = typeof token === 'string' ? token.trim().replace(/^["']|["']$/g, '') : '';
  if (!t) return NextResponse.json({ error: '토큰을 넣어 주세요.' }, { status: 400 });

  let tracks;
  try {
    tracks = await recentTracks(t);
  } catch (e) {
    if (e instanceof AppleAuthError) {
      return NextResponse.json({
        error: '토큰이 맞지 않거나 만료됐어요. music.apple.com에 다시 로그인해서 media-user-token을 새로 복사해 주세요.',
      }, { status: 400 });
    }
    return NextResponse.json({ error: `Apple에 연결하지 못했어요 (${e.message}).` }, { status: 502 });
  }

  const state = { ids: tracks.map((x) => x.id), at: Date.now() };
  const recent = tracks.slice(0, 5).map((x) => ({ track: x.track, artist: x.artist, album: x.album }));

  if (me) {
    const { error } = await db.from('users').update({
      apple_token: t,
      apple_error: null,
      apple_state: state,
    }).eq('id', me);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true, linked: true, recent });
  }

  // Standalone Apple Music sign-in
  const hash = crypto.createHash('sha256').update(t).digest('hex').slice(0, 20);
  const cleanName = typeof name === 'string' && name.trim() ? name.trim().slice(0, 32) : 'Apple Music 리스너';
  const { data: user, error } = await db.from('users').upsert({
    spotify_id: `apple:${hash}`,
    display_name: cleanName,
    refresh_token: '',
    apple_token: t,
    apple_error: null,
    apple_state: state,
    last_synced_at: new Date().toISOString(),
  }, { onConflict: 'spotify_id' }).select('id').single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const res = NextResponse.json({ ok: true, linked: false, recent });
  res.cookies.set(sessionCookie(user.id));
  return res;
}

/** Run an immediate Apple Music poll check for the signed-in user. */
export async function PUT() {
  const me = currentUserId();
  if (!me) return NextResponse.json({ error: '먼저 로그인해 주세요.' }, { status: 401 });
  const { data: user, error } = await db.from('users')
    .select('id, spotify_id, apple_token, apple_state, apple_error')
    .eq('id', me).single();
  if (error || !user?.apple_token) {
    return NextResponse.json({ error: 'Apple Music이 연결돼 있지 않아요.' }, { status: 400 });
  }
  try {
    const r = await syncApple(user);
    return NextResponse.json({ ok: true, ...r });
  } catch (e) {
    return NextResponse.json({ error: String(e?.message || e) }, { status: 502 });
  }
}

/** Stop polling. Plays already stored stay. */
export async function DELETE() {
  const me = currentUserId();
  if (!me) return NextResponse.json({ error: 'not signed in' }, { status: 401 });
  await db.from('users').update({ apple_token: null, apple_state: null, apple_error: null }).eq('id', me);
  return NextResponse.json({ ok: true });
}
