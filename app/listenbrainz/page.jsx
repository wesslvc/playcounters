import { loadConnectState } from '@/app/connect/page';
import ConnectHub from '@/app/connect/ConnectHub';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'ListenBrainz 연결 · playcounters' };

export default async function ListenBrainzPage() {
  const state = await loadConnectState();
  return <ConnectHub {...state} initialOpen="listenbrainz" />;
}
