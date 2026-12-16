import { NextResponse } from 'next/server';
import { db, currentUserId } from '@/lib/db';
import { recentTracks, AppleAuthError } from '@/lib/apple';

export const dynamic = 'force-dynamic';

/**
 * Keep the listener's media-user-token so the minute poll can read their
 * recently played list. Checked against Apple first; the list as it stands
 * becomes the baseline, so nothing already on it is counted.
 */
export async function POST(req) {
  const me = currentUserId();
  if (!me) return NextResponse.json({ error: '먼저 로그인해 주세요.' }, { status: 401 });
  const { token } = await req.json().catch(() => ({}));
  const t = typeof token === 'string' ? token.trim().replace(/^"|"$/g, '') : '';
  if (!t) return NextResponse.json({ error: '토큰을 넣어 주세요.' }, { status: 400 });
  let tracks;
  try {
    tracks = await recentTracks(t);
  } catch (e) {
    if (e instanceof AppleAuthError) return NextResponse.json({ error: '토큰이 맞지 않거나 만료됐어요. music.apple.com에 다시 로그인해서 새로 복사해 주세요.' }, { status: 400 });
    return NextResponse.json({ error: `Apple에 연결하지 못했어요 (${e.message}).` }, { status: 502 });
  }
  const { error } = await db.from('users').update({
    apple_token: t,
    apple_error: null,
    apple_state: { ids: tracks.map((x) => x.id), at: Date.now() },
  }).eq('id', me);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true, recent: tracks.slice(0, 5).map((x) => ({ track: x.track, artist: x.artist })) });
}

/** Stop polling. Plays already stored stay. */
export async function DELETE() {
  const me = currentUserId();
  if (!me) return NextResponse.json({ error: 'not signed in' }, { status: 401 });
  await db.from('users').update({ apple_token: null, apple_state: null, apple_error: null }).eq('id', me);
  return NextResponse.json({ ok: true });
}
