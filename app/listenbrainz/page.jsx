import { db, currentUserId } from '@/lib/db';
import Connect from './Connect';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'Apple Music 연결 · playcounters' };

export default async function ListenBrainzPage() {
  const id = currentUserId();
  let linked = null;
  let only = false;
  if (id) {
    const { data } = await db.from('users').select('spotify_id, listenbrainz_user').eq('id', id).single();
    linked = data?.listenbrainz_user ?? null;
    only = Boolean(data?.spotify_id?.startsWith('listenbrainz:'));
  }
  return <Connect signedIn={Boolean(id)} linked={linked} only={only} />;
}
