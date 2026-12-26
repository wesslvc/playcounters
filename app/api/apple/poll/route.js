import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { reconcileApple, syncApple, syncYtm } from '@/lib/sync';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;
export const revalidate = 0;
export const fetchCache = 'force-no-store';

const MAX_POLL_USERS = 20;

const stateAt = (st) => {
  if (!st?.at) return 0;
  return typeof st.at === 'number' ? st.at : (Date.parse(st.at) || 0);
};

/**
 * Every 2 minutes (Cloudflare Workers cron): round-robin poll Apple Music and
 * YouTube Music recently-played histories for connected listeners (capped at
 * 20 jobs per invocation to stay safely under Workers' 50-subrequest limit).
 */
export async function GET(req) {
  const auth = req.headers.get('authorization');
  const allowed = [process.env.CRON_SECRET, process.env.SUPABASE_CRON_SECRET]
    .filter(Boolean).map((s) => `Bearer ${s}`);
  if (!allowed.includes(auth)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const [{ data: appleUsers, error: aErr }, { data: ytmUsers, error: yErr }] = await Promise.all([
    db.from('users').select('id, spotify_id, apple_token, apple_state, apple_replay')
      .not('apple_token', 'is', null).is('apple_error', null),
    db.from('users').select('id, spotify_id, ytm_cookie, ytm_state')
      .not('ytm_cookie', 'is', null).is('ytm_error', null),
  ]);
  if (aErr) return NextResponse.json({ error: aErr.message }, { status: 500 });
  if (yErr) return NextResponse.json({ error: yErr.message }, { status: 500 });

  // Merge and sort by oldest checked timestamp so every user gets fair turns
  const queue = [
    ...(appleUsers ?? []).map((u) => ({ svc: 'apple', user: u, at: stateAt(u.apple_state) })),
    ...(ytmUsers ?? []).map((u) => ({ svc: 'ytm', user: u, at: stateAt(u.ytm_state) })),
  ].sort((a, b) => a.at - b.at).slice(0, MAX_POLL_USERS);

  const report = [];
  let replays = 0;
  for (const job of queue) {
    try {
      const r = job.svc === 'apple' ? await syncApple(job.user) : await syncYtm(job.user);
      report.push({ svc: job.svc, user: job.user.spotify_id, ...r });
      // songs on repeat, from Apple's own counts: one listener a run
      if (job.svc === 'apple' && !replays) {
        try {
          const back = await reconcileApple(job.user);
          if (!back.waiting) { replays += 1; report.push({ svc: 'replay', user: job.user.spotify_id, ...back }); }
        } catch (e) {
          console.error('replay failed for', job.user.spotify_id, e.message);
        }
      }
    } catch (e) {
      console.error(`${job.svc} poll failed for`, job.user.spotify_id, e.message);
      report.push({ svc: job.svc, user: job.user.spotify_id, error: e.message });
    }
  }
  return NextResponse.json(
    { ok: true, at: new Date().toISOString(), total: (appleUsers?.length ?? 0) + (ytmUsers?.length ?? 0), ran: queue.length, report },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
