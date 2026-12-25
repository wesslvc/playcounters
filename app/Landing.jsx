import { googleReady } from '@/lib/google';
import LandingStage from './LandingStage';

const WHY = {
  denied: '로그인이 취소됐습니다.',
  'google-only': 'Google 계정으로만 로그인할 수 있습니다.',
  'google-off': 'Google 로그인이 아직 설정되지 않았습니다.',
};

/** 로그인하기 전 첫 화면 */
export default function Landing({ failed }) {
  return <LandingStage hasGoogle={googleReady()} error={failed ? WHY[failed] ?? '로그인에 실패했습니다. 다시 시도해 주세요.' : null} />;
}
