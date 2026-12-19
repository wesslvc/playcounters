'use client';

import { useState } from 'react';

const ago = (ms) => {
  if (!ms) return '—';
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 90) return '방금';
  if (s < 3600) return `${Math.round(s / 60)}분 전`;
  if (s < 86400) return `${Math.round(s / 3600)}시간 전`;
  return `${Math.round(s / 86400)}일 전`;
};

const TABS = [
  { id: 'apple', label: 'Apple Music', badge: '1분 실시간' },
  { id: 'spotify', label: 'Spotify', badge: '공식 연동' },
  { id: 'listenbrainz', label: 'ListenBrainz', badge: '범용 스크로블' },
  { id: 'lastfm', label: 'Last.fm', badge: '스크로블' },
  { id: 'import', label: '과거 기록', badge: 'YT · Spotify' },
];

export default function ConnectHub({ signedIn, lastfmEnabled, user, initialTab = 'apple' }) {
  const [tab, setTab] = useState(initialTab);
  const [browser, setBrowser] = useState('chrome');

  // Apple Music state
  const [appleToken, setAppleToken] = useState('');
  const [appleName, setAppleName] = useState('');
  const [appleStatus, setAppleStatus] = useState(user?.apple ?? null);
  const [appleRecent, setAppleRecent] = useState(null);
  const [appleBusy, setAppleBusy] = useState(false);
  const [appleMsg, setAppleMsg] = useState('');

  // ListenBrainz state
  const [lbToken, setLbToken] = useState('');
  const [lbName, setLbName] = useState(user?.listenbrainz ?? null);
  const [lbBusy, setLbBusy] = useState(false);
  const [lbMsg, setLbMsg] = useState('');

  const appleLive = Boolean(appleStatus && !appleStatus.error);

  async function connectApple(e) {
    e.preventDefault();
    setAppleBusy(true);
    setAppleMsg('');
    try {
      const res = await fetch('/api/apple/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: appleToken, name: appleName }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setAppleToken('');
      setAppleRecent(json.recent ?? null);
      if (!json.linked) {
        location.href = '/';
        return;
      }
      setAppleStatus({ checked: Date.now(), error: null, plays: appleStatus?.plays ?? 0 });
      setAppleMsg('연결 완료! 지금 목록을 기준으로 잡고, 이제부터 30초 이상 들은 곡이 1분마다 자동 수집됩니다.');
    } catch (err) {
      setAppleMsg(String(err.message || err));
    } finally {
      setAppleBusy(false);
    }
  }

  async function testAppleNow() {
    setAppleBusy(true);
    setAppleMsg('');
    try {
      const res = await fetch('/api/apple/connect', { method: 'PUT' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setAppleRecent(json.recent ?? null);
      setAppleStatus((s) => ({
        checked: json.checked ?? Date.now(),
        error: null,
        plays: (s?.plays ?? 0) + (json.added ?? 0),
      }));
      setAppleMsg(json.added
        ? `정상 동작 중! 새 재생 ${json.added}곡을 방금 수집했습니다.`
        : '정상 연결됨! 최근 재생 목록을 확인했고, 새로 완료된 곡은 없습니다.');
    } catch (err) {
      setAppleMsg(`테스트 실패: ${err.message || err}`);
    } finally {
      setAppleBusy(false);
    }
  }

  async function disconnectApple() {
    setAppleBusy(true);
    await fetch('/api/apple/connect', { method: 'DELETE' });
    setAppleBusy(false);
    setAppleStatus(null);
    setAppleRecent(null);
    setAppleMsg('연결을 해제했습니다. 이미 수집된 기록은 그대로 보관됩니다.');
  }

  async function connectLb(e) {
    e.preventDefault();
    setLbBusy(true);
    setLbMsg('');
    try {
      const res = await fetch('/api/auth/listenbrainz', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: lbToken }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setLbToken('');
      if (!json.linked) {
        location.href = '/';
        return;
      }
      setLbName(json.name);
      setLbMsg('ListenBrainz 연결 완료! 다음 20분 동기화 또는 새로고침부터 기록이 합쳐집니다.');
    } catch (err) {
      setLbMsg(String(err.message || err));
    } finally {
      setLbBusy(false);
    }
  }

  async function disconnectLb() {
    setLbBusy(true);
    const res = await fetch('/api/auth/listenbrainz', { method: 'DELETE' });
    const json = await res.json().catch(() => ({}));
    setLbBusy(false);
    if (!res.ok) { setLbMsg(json.error || '연결을 해제하지 못했어요.'); return; }
    setLbName(null);
    setLbMsg('ListenBrainz 연결을 해제했습니다.');
  }

  return (
    <div className="wrap wide">
      <div className="nav">
        <a className="pill" href="/">← {signedIn ? '대시보드로' : '홈으로'}</a>
        {signedIn && <a className="pill" href="/import">과거 기록 가져오기</a>}
      </div>

      <header className="connect-head">
        <p className="eyebrow">연동 센터</p>
        <h1>듣는 곳을 연결하면<br /><em>자동으로 쌓입니다</em></h1>
        <p className="connect-sub">
          Spotify, Apple Music, ListenBrainz, Last.fm을 하나의 계정으로 합칠 수 있어요.
          {signedIn && user?.displayName && <> 현재 <b>{user.displayName}</b> 계정으로 로그인돼 있습니다.</>}
        </p>
      </header>

      {signedIn && (
        <div className="conn-summary">
          <div className={`conn-pill${user?.hasSpotify ? ' on' : ''}`}>
            <span className="dot" />
            <b>Spotify</b>
            <em>{user?.hasSpotify ? '20분 자동 수집' : '미연결'}</em>
          </div>
          <div className={`conn-pill${appleLive ? ' on' : appleStatus?.error ? ' warn' : ''}`}>
            <span className="dot" />
            <b>Apple Music</b>
            <em>{appleLive ? `1분 실시간 · ${appleStatus.plays.toLocaleString()}곡` : appleStatus?.error ? '토큰 만료' : '미연결'}</em>
          </div>
          <div className={`conn-pill${lbName ? ' on' : ''}`}>
            <span className="dot" />
            <b>ListenBrainz</b>
            <em>{lbName ? lbName : '미연결'}</em>
          </div>
          <div className={`conn-pill${user?.lastfm ? ' on' : ''}`}>
            <span className="dot" />
            <b>Last.fm</b>
            <em>{user?.lastfm ? user.lastfm : '미연결'}</em>
          </div>
        </div>
      )}

      <nav className="conn-tabs" role="tablist" aria-label="서비스 선택">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            className="conn-tab"
            onClick={() => setTab(t.id)}
          >
            <b>{t.label}</b>
            <span>{t.badge}</span>
          </button>
        ))}
      </nav>

      {tab === 'apple' && (
        <div className="conn-grid">
          <div className="conn-main">
            {appleStatus && (
              <div className={`panel conn-status-card${appleLive ? ' live' : ' expired'}`}>
                <div className="conn-status-top">
                  <span className="status-badge">{appleLive ? '실시간 수집 중' : '토큰 재연결 필요'}</span>
                  <span className="status-meta">마지막 확인: {ago(appleStatus.checked)} · 누적 {appleStatus.plays.toLocaleString()}곡</span>
                </div>
                <p>
                  {appleLive
                    ? 'Cloudflare Cron이 1분마다 Apple Music 최근 재생 목록을 확인해 30초 이상 재생된 곡을 자동 기록합니다.'
                    : 'Apple 웹 플레이어 토큰이 만료됐어요. 아래 안내대로 music.apple.com에서 새 토큰을 복사해 다시 넣어 주세요.'}
                </p>
                {appleRecent?.length > 0 && (
                  <div className="recent-box">
                    <p className="recent-label">방금 Apple Music에서 확인된 최근 곡</p>
                    <ol className="recent-list">
                      {appleRecent.map((r, i) => (
                        <li key={i}><b>{r.track}</b><span>{r.artist}</span></li>
                      ))}
                    </ol>
                  </div>
                )}
                <div className="btn-row">
                  {appleLive && (
                    <button className="btn" onClick={testAppleNow} disabled={appleBusy}>
                      {appleBusy ? '확인 중…' : '지금 즉시 수집 테스트'}
                    </button>
                  )}
                  {!user?.appleOnly && (
                    <button className="btn ghost" onClick={disconnectApple} disabled={appleBusy}>연결 해제</button>
                  )}
                </div>
              </div>
            )}

            {(!appleLive || !signedIn) && (
              <form className="panel" onSubmit={connectApple}>
                <h2>{signedIn ? 'Apple Music 토큰 연결' : 'Apple Music으로 바로 시작하기'}</h2>
                <p>
                  {signedIn
                    ? '현재 계정에 Apple Music 1분 실시간 수집을 추가합니다. Spotify와 같은 곡은 한글/영문 제목을 자동 매칭해 하나로 합쳐줍니다.'
                    : 'Spotify 계정이 없어도 Apple Music만으로 playcounters를 시작할 수 있어요.'}
                </p>
                {!signedIn && (
                  <label className="field">
                    <span>표시할 이름 (선택)</span>
                    <input
                      className="lb-token"
                      type="text"
                      placeholder="예: 은성"
                      value={appleName}
                      onChange={(e) => setAppleName(e.target.value)}
                      disabled={appleBusy}
                    />
                  </label>
                )}
                <label className="field">
                  <span>media-user-token</span>
                  <input
                    className="lb-token"
                    type="password"
                    autoComplete="off"
                    placeholder="music.apple.com 쿠키에서 복사한 media-user-token 붙여넣기"
                    value={appleToken}
                    onChange={(e) => setAppleToken(e.target.value)}
                    disabled={appleBusy}
                  />
                </label>
                <div className="btn-row">
                  <button className="btn" type="submit" disabled={appleBusy || !appleToken.trim()}>
                    {appleBusy ? 'Apple 확인 중…' : (signedIn ? '토큰 검증 및 연결' : 'Apple Music으로 시작')}
                  </button>
                  <a className="btn ghost" href="https://music.apple.com" target="_blank" rel="noreferrer">
                    music.apple.com 열기 ↗
                  </a>
                </div>
              </form>
            )}

            {appleMsg && <div className="panel msg-panel"><p>{appleMsg}</p></div>}

            <div className="panel">
              <h2>정확한 수집을 위한 필수 설정 체크리스트</h2>
              <ol className="step-list">
                <li>
                  <span className="step-num">1</span>
                  <div>
                    <b>아이폰/아이패드 &ldquo;청취 기록 사용&rdquo; 켜기 (필수!)</b>
                    <p>설정 → 앱 → 음악(Apple Music) → <b>청취 기록 사용</b>을 켜야 아이폰에서 들은 곡이 Apple 최근 재생 목록에 실시간으로 올라옵니다.</p>
                  </div>
                </li>
                <li>
                  <span className="step-num">2</span>
                  <div>
                    <b>Mac / Windows Apple Music도 동일하게 켜기</b>
                    <p>Mac 음악 앱 → 설정 → 일반 → <b>청취 기록 사용</b> 체크. 모든 기기 재생이 하나로 합산됩니다.</p>
                  </div>
                </li>
                <li>
                  <span className="step-num">3</span>
                  <div>
                    <b>30초 이상 재생 &amp; 한영 제목 자동 통합</b>
                    <p>Spotify와 동일하게 30초 이상 들은 곡만 기록되며, 한국어 카탈로그 표기(&ldquo;리센느&rdquo;)와 Spotify 영문 표기(&ldquo;RESCENE&rdquo;)를 자동으로 하나의 곡으로 묶어줍니다.</p>
                  </div>
                </li>
              </ol>
            </div>
          </div>

          <aside className="conn-side">
            <div className="panel guide-card">
              <h2>media-user-token 찾는 법</h2>
              <div className="mini-seg">
                <button type="button" aria-pressed={browser === 'chrome'} onClick={() => setBrowser('chrome')}>Chrome · Edge · Arc</button>
                <button type="button" aria-pressed={browser === 'safari'} onClick={() => setBrowser('safari')}>Safari (Mac)</button>
              </div>

              {browser === 'chrome' ? (
                <ol className="guide-steps">
                  <li><b>1.</b> PC 브라우저에서 <a href="https://music.apple.com" target="_blank" rel="noreferrer" className="linkish">music.apple.com</a>에 로그인합니다.</li>
                  <li><b>2.</b> 개발자 도구를 엽니다. (Mac: <kbd>⌥⌘I</kbd> / Windows: <kbd>F12</kbd>)</li>
                  <li><b>3.</b> 상단 탭에서 <b>Application(애플리케이션)</b>을 누릅니다.</li>
                  <li><b>4.</b> 왼쪽 메뉴에서 <b>Storage → Cookies → https://music.apple.com</b> 선택.</li>
                  <li><b>5.</b> 목록에서 <b><code>media-user-token</code></b>을 찾고 <b>Value</b> 전체를 복사해 왼쪽 칸에 붙여넣습니다.</li>
                </ol>
              ) : (
                <ol className="guide-steps">
                  <li><b>1.</b> Safari → 설정 → 고급 → <b>&lsquo;웹 개발자용 기능 보기&rsquo;</b>를 켭니다.</li>
                  <li><b>2.</b> <a href="https://music.apple.com" target="_blank" rel="noreferrer" className="linkish">music.apple.com</a>에 로그인합니다.</li>
                  <li><b>3.</b> <kbd>⌥⌘I</kbd>로 웹 속성을 열고 상단 <b>저장 공간</b> 탭을 누릅니다.</li>
                  <li><b>4.</b> 왼쪽 <b>쿠키 → music.apple.com</b>에서 <b><code>media-user-token</code></b> 값을 복사해 붙여넣습니다.</li>
                </ol>
              )}

              <p className="note">
                보안 안내: 토큰은 암호화된 DB에 저장되며 오직 본인 계정의 Apple Music 최근 재생 조회에만 사용됩니다. 연결 해제 시 즉시 삭제되며, Apple 정책상 몇 달에 한 번 갱신이 필요할 수 있습니다.
              </p>
            </div>
          </aside>
        </div>
      )}

      {tab === 'spotify' && (
        <div className="panel">
          <h2>Spotify 공식 OAuth 연동</h2>
          <p>
            Spotify 계정을 연결하면 20분마다 최근 50곡을 자동 수집하고, 실제 재생 시간·피처링 크레딧·플레이리스트 분석 및 AI 재정렬 기능까지 모두 사용할 수 있습니다.
          </p>
          <div className="btn-row">
            <a className="btn spotify-btn" href="/api/auth/login">
              {user?.hasSpotify ? 'Spotify 다시 연결하기' : 'Spotify로 연결 / 로그인'}
            </a>
          </div>
          <p className="note" style={{ marginTop: 14 }}>
            Spotify 개발자 앱이 개발 모드인 경우 사전에 허용된 계정(최대 25명)만 로그인할 수 있습니다.
          </p>
        </div>
      )}

      {tab === 'listenbrainz' && (
        <div className="conn-grid">
          <div className="conn-main">
            {lbName ? (
              <div className="panel conn-status-card live">
                <div className="conn-status-top">
                  <span className="status-badge">연결됨</span>
                  <span className="status-meta">계정: {lbName}</span>
                </div>
                <p>
                  ListenBrainz에 쌓인 재생 기록을 20분마다 자동으로 가져옵니다.
                  {!user?.lbOnly && ' Spotify와 중복되는 시간대의 기록은 자동으로 제외합니다.'}
                </p>
                {!user?.lbOnly && (
                  <button className="btn ghost" onClick={disconnectLb} disabled={lbBusy}>연결 해제</button>
                )}
              </div>
            ) : (
              <form className="panel" onSubmit={connectLb}>
                <h2>ListenBrainz 토큰 연결</h2>
                <p>
                  <a href="https://listenbrainz.org/settings/" target="_blank" rel="noreferrer" className="linkish">listenbrainz.org/settings</a>에서
                  <b> User token</b>을 복사해 붙여넣으세요.
                  {signedIn ? ' 현재 계정에 기록이 합산됩니다.' : ' 별도 Spotify 계정 없이 바로 시작할 수 있습니다.'}
                </p>
                <input
                  className="lb-token"
                  type="password"
                  autoComplete="off"
                  placeholder="ListenBrainz User token"
                  value={lbToken}
                  onChange={(e) => setLbToken(e.target.value)}
                  disabled={lbBusy}
                />
                <div className="btn-row">
                  <button className="btn" type="submit" disabled={lbBusy || !lbToken.trim()}>
                    {lbBusy ? '확인 중…' : '연결하기'}
                  </button>
                  <a className="btn ghost" href="https://listenbrainz.org/settings/" target="_blank" rel="noreferrer">
                    토큰 발급 ↗
                  </a>
                </div>
              </form>
            )}
            {lbMsg && <div className="panel msg-panel"><p>{lbMsg}</p></div>}
          </div>
          <aside className="conn-side">
            <div className="panel guide-card">
              <h2>Apple Music 1분 실시간 vs ListenBrainz</h2>
              <p>
                <b>Apple Music 1분 실시간</b>은 별도 앱 설치나 보관함 추가 없이 바로 모든 재생을 잡아서 가장 정확합니다.<br /><br />
                <b>ListenBrainz</b>는 브라우저 토큰을 추출하기 어렵거나, 안드로이드/맥/다양한 플레이어를 함께 쓸 때 유용합니다.
              </p>
            </div>
          </aside>
        </div>
      )}

      {tab === 'lastfm' && (
        <div className="panel">
          <h2>Last.fm 계정으로 로그인</h2>
          <p>
            기존 Last.fm 스크로블러를 이미 쓰고 계신다면 Last.fm 계정으로 바로 로그인해 기록을 불러올 수 있습니다.
          </p>
          {lastfmEnabled ? (
            <a className="btn" href="/api/auth/lastfm/login">Last.fm으로 로그인</a>
          ) : (
            <p className="note">
              현재 서버에 <code>LASTFM_API_KEY</code> / <code>LASTFM_SHARED_SECRET</code>가 설정되지 않아 비활성화돼 있습니다. Cloudflare Workers 시크릿에 등록하면 즉시 활성화됩니다.
            </p>
          )}
        </div>
      )}

      {tab === 'import' && (
        <div className="panel">
          <h2>과거 기록 가져오기 (Spotify · YouTube Music)</h2>
          <p>
            예전에 들었던 전체 기록도 원래 날짜 그대로 합칠 수 있습니다.
            Spotify 확장 스트리밍 기록(<code>Streaming_History_Audio_*.json</code>)과 Google Takeout YouTube Music 시청 기록(<code>watch-history.html</code>)을 지원합니다.
          </p>
          <div className="btn-row">
            {signedIn ? (
              <a className="btn" href="/import">기록 가져오기 열기 →</a>
            ) : (
              <p className="note">먼저 Spotify, Apple Music, 또는 ListenBrainz 중 하나로 로그인한 뒤 과거 기록을 가져올 수 있습니다.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
