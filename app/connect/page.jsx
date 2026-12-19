import { db, currentUserId } from '@/lib/db';
import { lastfmReady } from '@/lib/lastfm';
import { googleReady } from '@/lib/google';
import ConnectHub from './ConnectHub';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: '연동 설정 · playcounters',
  description: 'Google, Spotify, Apple Music, ListenBrainz, YouTube 기록을 연결합니다.',
};

export async function loadConnectState() {
  const id = currentUserId();
  let user = null;
  let applePlays = 0;
  if (id) {
    const [{ data }, { count }] = await Promise.all([
      db.from('users')
        .select('display_name, spotify_id, google_id, google_email, apple_token, apple_state, apple_error, listenbrainz_user, lastfm_user')
        .eq('id', id)
        .single(),
      db.from('plays')
        .select('played_at', { count: 'exact', head: true })
        .eq('user_id', id)
        .eq('source', 'apple'),
    ]);
    user = data ?? null;
    applePlays = count ?? 0;
  }
  return {
    signedIn: Boolean(id),
    googleEnabled: googleReady(),
    lastfmEnabled: lastfmReady(),
    user: user ? {
      displayName: user.display_name,
      hasSpotify: Boolean(user.spotify_id && !user.spotify_id.includes(':')),
      googleEmail: user.google_email ?? (user.google_id ? '연결됨' : null),
      appleOnly: Boolean(user.spotify_id?.startsWith('apple:')),
      lbOnly: Boolean(user.spotify_id?.startsWith('listenbrainz:')),
      apple: user.apple_token ? {
        checked: user.apple_state?.at ?? null,
        error: user.apple_error,
        plays: applePlays,
      } : null,
      listenbrainz: user.listenbrainz_user ?? null,
      lastfm: user.lastfm_user ?? null,
    } : null,
  };
}

export default async function ConnectPage({ searchParams }) {
  const state = await loadConnectState();
  const initialTab = ['apple', 'spotify', 'listenbrainz', 'google'].includes(searchParams?.tab)
    ? searchParams.tab
    : null;
  return <ConnectHub {...state} initialOpen={initialTab} notice={searchParams?.error || searchParams?.linked || null} />;
}
