import { loadConnectState } from '@/app/connect/page';
import ConnectHub from '@/app/connect/ConnectHub';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'Apple Music 실시간 연동 · playcounters' };

export default async function ApplePage() {
  const state = await loadConnectState();
  return <ConnectHub {...state} initialOpen="apple" />;
}
