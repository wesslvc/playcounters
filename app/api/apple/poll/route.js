import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { syncApple } from '@/lib/sync';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;
export const revalidate = 0;
export const fetchCache = 'force-no-store';

/**
 * Every minute (Supabase pg_cron): read each connected listener's Apple
 * Music recently played list and store what's new. Same bearer secrets as
 * /api/sync.
 */
export async function GET(req) {
  const auth = req.headers.get('authorization');
  const allowed = [process.env.CRON_SECRET, process.env.SUPABASE_CRON_SECRET]
    .filter(Boolean).map((s) => `Bearer ${s}`);
  if (!allowed.includes(auth)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const { data: users, error } = await db.from('users')
    .select('id, spotify_id, apple_token, apple_state')
    .not('apple_token', 'is', null).is('apple_error', null);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const report = [];
  for (const user of users) {
    try {
      const r = await syncApple(user);
      report.push({ user: user.spotify_id, ...r });
    } catch (e) {
      console.error('apple poll failed for', user.spotify_id, e.message);
      report.push({ user: user.spotify_id, error: e.message });
    }
  }
  return NextResponse.json({ ok: true, at: new Date().toISOString(), report }, { headers: { 'Cache-Control': 'no-store' } });
}
