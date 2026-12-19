import { NextResponse } from 'next/server';
import { db, currentUserId } from '@/lib/db';
import { normalizeYtmCookie, recentYtmTracks, YtmAuthError } from '@/lib/ytmusic';
import { syncYtm } from '@/lib/sync';

export const dynamic = 'force-dynamic';

/** Current YouTube Music direct-polling status for the signed-in user. */
export async function GET() {
  const me = currentUserId();
  if (!me) return NextResponse.json({ error: 'not signed in' }, { status: 401 });
  const { data } = await db
    .from('users')
    .select('ytm_cookie, ytm_state, ytm_error')
    .eq('id', me)
    .single();
  return NextResponse.json({
    connected: Boolean(data?.ytm_cookie),
    error: data?.ytm_error ?? null,
    lastPoll: data?.ytm_state?.at ?? null,
    recent: data?.ytm_state?.sample ?? [],
  });
}

/**
 * Validate and store a listener's `music.youtube.com` cookie so the 1-minute
 * cron poller captures plays from iPhone, Android, and Web automatically.
 */
export async function POST(req) {
  const me = currentUserId();
  if (!me) return NextResponse.json({ error: '먼저 로그인해 주세요.' }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const cookie = normalizeYtmCookie(body.cookie);
  if (!cookie) return NextResponse.json({ error: 'YouTube Music 쿠키 값을 붙여넣어 주세요.' }, { status: 400 });

  let recent;
  try {
    recent = await recentYtmTracks(cookie);
  } catch (e) {
    const msg = e instanceof YtmAuthError
      ? e.message
      : `YouTube Music 연결에 실패했어요 (${e.message}).`;
    return NextResponse.json({ error: msg }, { status: e instanceof YtmAuthError ? 400 : 502 });
  }

  if (!recent.length) {
    return NextResponse.json(
      { error: '최근 재생 기록을 찾지 못했어요. music.youtube.com에 로그인된 쿠키인지 확인해 주세요.' },
      { status: 400 },
    );
  }

  const now = new Date().toISOString();
  const state = {
    at: now,
    ids: recent.map((t) => t.id),
    sample: recent.slice(0, 5).map(({ track, artist }) => ({ track, artist })),
  };
  const { error } = await db
    .from('users')
    .update({ ytm_cookie: cookie, ytm_state: state, ytm_error: null })
    .eq('id', me);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ ok: true, count: recent.length, sample: state.sample });
}

/** Manual immediate poll / verification for YouTube Music. */
export async function PUT() {
  const me = currentUserId();
  if (!me) return NextResponse.json({ error: 'not signed in' }, { status: 401 });
  const { data: user } = await db
    .from('users')
    .select('id, spotify_id, ytm_cookie, ytm_state')
    .eq('id', me)
    .single();
  if (!user?.ytm_cookie) return NextResponse.json({ error: '연결된 YouTube Music 쿠키가 없어요.' }, { status: 400 });
  try {
    const r = await syncYtm(user);
    return NextResponse.json({ ok: true, ...r });
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: e instanceof YtmAuthError ? 401 : 502 });
  }
}

/** Disconnect YouTube Music polling; stored plays stay intact. */
export async function DELETE() {
  const me = currentUserId();
  if (!me) return NextResponse.json({ error: 'not signed in' }, { status: 401 });
  await db.from('users').update({ ytm_cookie: null, ytm_state: null, ytm_error: null }).eq('id', me);
  return NextResponse.json({ ok: true });
}
