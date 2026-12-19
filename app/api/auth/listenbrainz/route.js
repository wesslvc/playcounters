import { NextResponse } from 'next/server';
import { db, currentUserId, sessionCookie } from '@/lib/db';
import { resolveListenbrainzUser } from '@/lib/listenbrainz';

export const dynamic = 'force-dynamic';

/**
 * Connect a ListenBrainz account by either username or user token.
 * Signed in already: the account's listens join this user's plays.
 * Not signed in: a ListenBrainz-only user, spotify_id "listenbrainz:<name>".
 */
export async function POST(req) {
  const { token } = await req.json().catch(() => ({}));
  if (!token || typeof token !== 'string') return NextResponse.json({ error: 'ListenBrainz 아이디 또는 토큰을 입력해 주세요.' }, { status: 400 });
  let name;
  try {
    name = await resolveListenbrainzUser(token.trim());
  } catch {
    return NextResponse.json({ error: 'ListenBrainz에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.' }, { status: 502 });
  }
  if (!name) return NextResponse.json({ error: 'ListenBrainz 아이디 또는 토큰을 찾을 수 없어요. 다시 확인해 주세요.' }, { status: 400 });

  const me = currentUserId();
  if (me) {
    const { data: other } = await db.from('users').select('id').eq('listenbrainz_user', name).maybeSingle();
    if (other && other.id !== me) return NextResponse.json({ error: '이 ListenBrainz 계정은 이미 다른 사용자에 연결돼 있어요.' }, { status: 409 });
    const { error } = await db.from('users').update({ listenbrainz_user: name }).eq('id', me);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true, name, linked: true });
  }

  const { data, error } = await db.from('users').upsert({
    spotify_id: `listenbrainz:${name.toLowerCase()}`,
    listenbrainz_user: name,
    display_name: name,
    refresh_token: '',
  }, { onConflict: 'spotify_id' }).select('id').single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const res = NextResponse.json({ ok: true, name, linked: false });
  res.cookies.set(sessionCookie(data.id));
  return res;
}

/** Disconnect: plays already stored stay. */
export async function DELETE() {
  const me = currentUserId();
  if (!me) return NextResponse.json({ error: 'not signed in' }, { status: 401 });
  const { data: u } = await db.from('users').select('spotify_id').eq('id', me).single();
  if (u?.spotify_id?.startsWith('listenbrainz:')) return NextResponse.json({ error: 'ListenBrainz로만 쓰는 계정은 끊을 수 없어요.' }, { status: 400 });
  await db.from('users').update({ listenbrainz_user: null, listenbrainz_cursor: null }).eq('id', me);
  return NextResponse.json({ ok: true });
}
