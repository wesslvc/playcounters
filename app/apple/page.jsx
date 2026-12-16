import { db, currentUserId } from '@/lib/db';
import Connect from './Connect';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'Apple Music 실시간 · playcounters' };

export default async function ApplePage() {
  const id = currentUserId();
  let status = null;
  if (id) {
    const { data } = await db.from('users').select('apple_token, apple_state, apple_error').eq('id', id).single();
    if (data?.apple_token) {
      const { count } = await db.from('plays').select('played_at', { count: 'exact', head: true }).eq('user_id', id).eq('source', 'apple');
      status = { checked: data.apple_state?.at ?? null, error: data.apple_error, plays: count ?? 0 };
    }
  }
  return <Connect signedIn={Boolean(id)} status={status} />;
}
