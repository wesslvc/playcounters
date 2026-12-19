import { googleReady } from '@/lib/google';

/** Clean, editorial signed-out front page with Google-only sign-in. */
export default function Landing({ failed }) {
  const hasGoogle = googleReady();

  return (
    <div className="landing">
      <div className="landing-in">
        <header className="landing-top">
          <span className="logo">
            <svg viewBox="0 0 19 18" aria-hidden="true">
              <rect x="0" y="9" width="3.2" height="9" rx="1.6" fill="currentColor" opacity="0.35" />
              <rect x="5" y="4" width="3.2" height="14" rx="1.6" fill="currentColor" opacity="0.65" />
              <rect x="10" y="0" width="3.2" height="18" rx="1.6" fill="currentColor" />
              <rect x="15" y="12" width="3.2" height="6" rx="1.6" fill="currentColor" opacity="0.35" />
            </svg>
            playcounters
          </span>
          <div className="landing-top-links">
            <a href="/connect">연동 안내</a>
            <a href="/exif">필름곳간</a>
          </div>
        </header>

        <h1>들은 만큼,<br />기록됩니다.</h1>
        <p className="landing-lede">
          Spotify, Apple Music, YouTube Music 재생 기록을 한곳에 모아
          기간별 차트, 월간 그랑프리, 리플레이, Awards로 정리합니다.
        </p>

        {failed && (
          <p className="err" style={{ marginBottom: 16 }}>
            {failed === 'denied'
              ? '로그인이 취소됐습니다.'
              : failed === 'google-only'
                ? 'Google 계정으로만 로그인할 수 있습니다.'
                : failed === 'google-off'
                  ? 'Google 로그인이 아직 설정되지 않았습니다.'
                  : '로그인에 실패했습니다. 다시 시도해 주세요.'}
          </p>
        )}

        <div className="landing-auth">
          {hasGoogle ? (
            <a className="btn google-btn" href="/api/auth/google/login">
              <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.5 5.5 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.8z" />
                <path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.2 0-5.8-2.1-6.8-5H1.2v3.1A12 12 0 0 0 12 24z" />
                <path fill="#FBBC05" d="M5.2 14.3a7.2 7.2 0 0 1 0-4.6V6.6H1.2a12 12 0 0 0 0 10.8l4-3.1z" />
                <path fill="#EA4335" d="M12 4.8c1.8 0 3.4.6 4.6 1.8l3.5-3.5C18 1.1 15.2 0 12 0A12 12 0 0 0 1.2 6.6l4 3.1c1-2.9 3.6-4.9 6.8-4.9z" />
              </svg>
              Google로 계속하기
            </a>
          ) : (
            <span className="note">Google 로그인 설정이 필요합니다.</span>
          )}
        </div>

        <p className="landing-alt-links">
          <span>로그인 후 Spotify · YouTube Music · Apple Music 연동</span>
          <span>·</span>
          <a href="/connect">연동 방법 미리보기</a>
        </p>

        <dl className="landing-list">
          <div><dt>차트</dt><dd>전체부터 하루까지 원하는 기간의 순위와 추이</dd></div>
          <div><dt>챔피언십</dt><dd>매달 TOP 10에 F1 포인트를 매기는 시즌 스탠딩</dd></div>
          <div><dt>리플레이</dt><dd>분기·연말결산과 음악이 이어지는 스토리 카드</dd></div>
          <div><dt>Awards</dt><dd>1000 Club, 최단기간 100회, 연속 1위 같은 부문별 기록</dd></div>
        </dl>

        <p className="landing-foot">
          30초 이상 재생된 곡만 집계하며, Spotify · Apple Music · YouTube Music 과거 기록을 합칠 수 있습니다.
        </p>
      </div>
    </div>
  );
}
