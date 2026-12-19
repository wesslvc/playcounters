import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { syncApple, syncYtm } from '@/lib/sync';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;
export const revalidate = 0;
export const fetchCache = 'force-no-store';

/**
 * Every minute (Cloudflare Workers cron): poll Apple Music and YouTube Music
 * recently-played histories for all connected listeners.
 */
export async function GET(req) {
  const auth = req.headers.get('authorization');
  const allowed = [process.env.CRON_SECRET, process.env.SUPABASE_CRON_SECRET]
    .filter(Boolean).map((s) => `Bearer ${s}`);
  if (!allowed.includes(auth)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const [{ data: appleUsers, error: aErr }, { data: ytmUsers, error: yErr }] = await Promise.all([
    db.from('users').select('id, spotify_id, apple_token, apple_state')
      .not('apple_token', 'is', null).is('apple_error', null),
    db.from('users').select('id, spotify_id, ytm_cookie, ytm_state')
      .not('ytm_cookie', 'is', null).is('ytm_error', null),
  ]);
  if (aErr) return NextResponse.json({ error: aErr.message }, { status: 500 });
  if (yErr) return NextResponse.json({ error: yErr.message }, { status: 500 });

  const report = [];
  for (const user of appleUsers ?? []) {
    try {
      const r = await syncApple(user);
      report.push({ svc: 'apple', user: user.spotify_id, ...r });
    } catch (e) {
      console.error('apple poll failed for', user.spotify_id, e.message);
      report.push({ svc: 'apple', user: user.spotify_id, error: e.message });
    }
  }
  for (const user of ytmUsers ?? []) {
    try {
      const r = await syncYtm(user);
      report.push({ svc: 'ytm', user: user.spotify_id, ...r });
    } catch (e) {
      console.error('ytm poll failed for', user.spotify_id, e.message);
      report.push({ svc: 'ytm', user: user.spotify_id, error: e.message });
    }
  }
  return NextResponse.json({ ok: true, at: new Date().toISOString(), report }, { headers: { 'Cache-Control': 'no-store' } });
}
