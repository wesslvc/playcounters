import { db, currentUserId } from '@/lib/db';
import { lastfmReady } from '@/lib/lastfm';
import { googleReady } from '@/lib/google';
import { ensureScrobbleToken } from '@/lib/scrobble';
import ConnectHub from './ConnectHub';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: '연동 설정 · playcounters',
  description: 'Google, Spotify, YouTube Music, Apple Music, 실시간 직통 스크로블을 연결합니다.',
};

export async function loadConnectState() {
  const id = currentUserId();
  let user = null;
  let applePlays = 0;
  let ytmPlays = 0;
  let scrobbleToken = null;
  if (id) {
    const [{ data }, { count: aCnt }, { count: yCnt }, sTok] = await Promise.all([
      db.from('users')
        .select('display_name, spotify_id, google_id, google_email, apple_token, apple_state, apple_error, ytm_cookie, ytm_state, ytm_error, listenbrainz_user, lastfm_user')
        .eq('id', id)
        .single(),
      db.from('plays')
        .select('played_at', { count: 'exact', head: true })
        .eq('user_id', id)
        .eq('source', 'apple'),
      db.from('plays')
        .select('played_at', { count: 'exact', head: true })
        .eq('user_id', id)
        .eq('source', 'youtube'),
      ensureScrobbleToken(id).catch(() => null),
    ]);
    user = data ?? null;
    applePlays = aCnt ?? 0;
    ytmPlays = yCnt ?? 0;
    scrobbleToken = sTok;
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
      scrobbleToken,
      apple: user.apple_token ? {
        checked: user.apple_state?.at ?? null,
        error: user.apple_error,
        plays: applePlays,
      } : null,
      ytm: user.ytm_cookie ? {
        checked: typeof user.ytm_state?.at === 'number'
          ? user.ytm_state.at
          : (user.ytm_state?.at ? new Date(user.ytm_state.at).getTime() : null),
        error: user.ytm_error,
        plays: ytmPlays,
        sample: user.ytm_state?.sample ?? [],
      } : null,
      listenbrainz: user.listenbrainz_user ?? null,
      lastfm: user.lastfm_user ?? null,
    } : null,
  };
}

export default async function ConnectPage({ searchParams }) {
  const state = await loadConnectState();
  const initialTab = ['scrobble', 'ytm', 'apple', 'spotify', 'listenbrainz', 'google'].includes(searchParams?.tab)
    ? searchParams.tab
    : null;
  return <ConnectHub {...state} initialOpen={initialTab} notice={searchParams?.error || searchParams?.linked || null} />;
}
