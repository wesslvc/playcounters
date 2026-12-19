import { lastfmReady } from '@/lib/lastfm';

/** The signed-out front page — modern 2-column desktop hero + multi-provider login. */
export default function Landing({ failed }) {
  const hasLastfm = lastfmReady();
  return (
    <div className="landing">
      <div className="landing-shell">
        <header className="landing-nav">
          <span className="logo">
            <svg viewBox="0 0 19 18" aria-hidden="true">
              <rect x="0" y="9" width="3.2" height="9" rx="1.6" fill="currentColor" opacity="0.35" />
              <rect x="5" y="4" width="3.2" height="14" rx="1.6" fill="currentColor" opacity="0.65" />
              <rect x="10" y="0" width="3.2" height="18" rx="1.6" fill="currentColor" />
              <rect x="15" y="12" width="3.2" height="6" rx="1.6" fill="currentColor" opacity="0.35" />
            </svg>
            playcounters
          </span>
          <div className="landing-nav-links">
            <a className="pill" href="/connect">연동 안내</a>
            <a className="pill" href="/exif">필름곳간</a>
          </div>
        </header>

        <div className="landing-hero">
          <div className="landing-copy">
            <span className="landing-badge">Spotify · Apple Music · YouTube 통합 기록</span>
            <h1>들은 만큼,<br />선명하게 남습니다.</h1>
            <p className="landing-lede">
              내가 들은 모든 노래를 자동으로 모아 기간별 차트, 월간 F1 그랑프리,
              음악과 함께 보는 리플레이, 그리고 명예의 전당 Awards로 정리해 줍니다.
            </p>

            {failed && (
              <p className="err" style={{ marginBottom: 16 }}>
                {failed === 'denied'
                  ? '로그인이 취소됐습니다.'
                  : failed === 'lastfm-off'
                    ? 'Last.fm 연결이 아직 준비되지 않았어요.'
                    : '로그인에 실패했습니다. 다시 시도해 주세요.'}
              </p>
            )}

            <div className="landing-actions">
              <a className="btn spotify-btn" href="/api/auth/login">
                <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm4.6 14.4a.75.75 0 0 1-1.03.25c-2.82-1.72-6.37-2.11-10.55-1.16a.75.75 0 1 1-.33-1.46c4.58-1.05 8.5-.6 11.66 1.34a.75.75 0 0 1 .25 1.03zm1.23-2.73a.94.94 0 0 1-1.29.31c-3.23-1.98-8.15-2.56-11.97-1.4a.94.94 0 1 1-.55-1.8c4.37-1.33 9.79-.68 13.5 1.6a.94.94 0 0 1 .31 1.29zm.11-2.84c-3.87-2.3-10.26-2.51-13.96-1.39a1.12 1.12 0 1 1-.65-2.15c4.25-1.29 11.3-1.04 15.76 1.61a1.12 1.12 0 0 1-1.15 1.93z" /></svg>
                Spotify로 시작하기
              </a>
              <a className="btn apple-btn" href="/connect?tab=apple">
                <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path fill="currentColor" d="M19.5 3.2v12.1a3.4 3.4 0 1 1-1.8-3V7.9l-8.4 2.1v7.5a3.4 3.4 0 1 1-1.8-3V6.8c0-.8.5-1.4 1.3-1.6l9.1-2.3c.9-.2 1.6.4 1.6 1.3z" /></svg>
                Apple Music 실시간 시작
              </a>
            </div>

            <div className="landing-alt-row">
              <span>다른 방법으로 시작:</span>
              <a href="/connect?tab=listenbrainz">ListenBrainz</a>
              {hasLastfm && <a href="/api/auth/lastfm/login">Last.fm</a>}
              <a href="/connect?tab=import">YouTube · 과거 기록 안내</a>
            </div>
          </div>

          <div className="landing-visual" aria-hidden="true">
            <div className="mock-card mock-hero">
              <span className="mock-k">2026 REPLAY · TOP TRACK</span>
              <div className="mock-row">
                <div className="mock-art" />
                <div>
                  <strong>#1 올해의 노래</strong>
                  <p>실시간 차트 · 크로스페이드 리플레이</p>
                </div>
              </div>
              <div className="mock-bars">
                <i style={{ width: '100%' }} />
                <i style={{ width: '74%' }} />
                <i style={{ width: '58%' }} />
                <i style={{ width: '41%' }} />
              </div>
            </div>
            <div className="mock-mini-row">
              <div className="mock-card mock-mini">
                <span className="mock-k">GRAND PRIX</span>
                <b>월간 F1 스탠딩</b>
                <p>매달 TOP 10 포인트 누적</p>
              </div>
              <div className="mock-card mock-mini gold">
                <span className="mock-k">AWARDS</span>
                <b>1000 Club</b>
                <p>최단 100회 · 연속 1위 기록</p>
              </div>
            </div>
          </div>
        </div>

        <section className="landing-features">
          <article>
            <span className="lf-num">01</span>
            <h3>실시간 통합 차트</h3>
            <p>Spotify 20분 자동 수집, Apple Music 1분 실시간 수집, YouTube 과거 기록까지 한눈에 비교합니다.</p>
          </article>
          <article>
            <span className="lf-num">02</span>
            <h3>월간 그랑프리</h3>
            <p>매달 가장 많이 들은 TOP 10 곡과 가수에 F1 포인트를 매겨 시즌·통산 챔피언을 가립니다.</p>
          </article>
          <article>
            <span className="lf-num">03</span>
            <h3>시네마틱 리플레이</h3>
            <p>분기별·연말결산을 끊김 없는 크로스페이드 음악과 풀스크린 스토리 카드로 감상하세요.</p>
          </article>
          <article>
            <span className="lf-num">04</span>
            <h3>Awards 명예의 전당</h3>
            <p>최단 기간 100회 달성, 최장 연속 1위, 1000 Club 등 깨지지 않는 나만의 기록을 보관합니다.</p>
          </article>
        </section>

        <footer className="landing-foot">
          30초 이상 재생된 곡만 집계하며, Spotify 확장 스트리밍 기록 JSON과 YouTube Music Takeout을 원래 날짜 그대로 합칠 수 있습니다.
        </footer>
      </div>
    </div>
  );
}
