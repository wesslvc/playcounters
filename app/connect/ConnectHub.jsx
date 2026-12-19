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

export default function ConnectHub({ signedIn, googleEnabled, lastfmEnabled, user, initialOpen = null, notice = null }) {
  const [open, setOpen] = useState(initialOpen || (!user?.apple ? 'apple' : null));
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
  const toggle = (k) => setOpen((cur) => (cur === k ? null : k));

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
      if (!json.linked) { location.href = '/'; return; }
      setAppleStatus({ checked: Date.now(), error: null, plays: appleStatus?.plays ?? 0 });
      setAppleMsg('연결됐습니다. 이제부터 30초 이상 들은 곡이 1분마다 기록됩니다.');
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
      setAppleMsg(json.added ? `새 재생 ${json.added}곡을 수집했습니다.` : '정상 연결 중입니다. 새로 완료된 곡은 없습니다.');
    } catch (err) {
      setAppleMsg(`확인 실패 · ${err.message || err}`);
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
    setAppleMsg('연결을 해제했습니다. 기존 기록은 유지됩니다.');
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
      if (!json.linked) { location.href = '/'; return; }
      setLbName(json.name);
      setLbMsg('연결됐습니다. 다음 동기화부터 기록이 합쳐집니다.');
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
    if (!res.ok) { setLbMsg(json.error || '해제하지 못했습니다.'); return; }
    setLbName(null);
    setLbMsg('연결을 해제했습니다.');
  }

  return (
    <div className="wrap">
      <div className="nav">
        <a className="pill" href="/">← {signedIn ? '돌아가기' : '홈'}</a>
      </div>

      <header>
        <p className="eyebrow">연동</p>
        <h1>계정 및 음악 서비스</h1>
        {signedIn && user?.displayName && (
          <p className="note" style={{ marginTop: 6 }}>{user.displayName} 계정에 연결된 항목들입니다.</p>
        )}
      </header>

      {notice === 'google-in-use' && <p className="err" style={{ marginBottom: 14 }}>이미 다른 계정에 연결된 Google 계정입니다.</p>}
      {notice === 'google' && <p className="note" style={{ marginBottom: 14 }}>Google 계정이 연결됐습니다.</p>}
      {notice === 'spotify' && <p className="note" style={{ marginBottom: 14 }}>Spotify가 연결됐습니다.</p>}

      <div className="conn-list">
        {/* Google */}
        <section className="conn-row">
          <div className="conn-row-head">
            <div>
              <h2>Google</h2>
              <p>{user?.googleEmail ? user.googleEmail : 'Google 계정으로 간편하게 로그인하고 기기 간 기록을 이어봅니다.'}</p>
            </div>
            <div className="conn-row-act">
              {user?.googleEmail ? (
                <span className="conn-state on">연결됨</span>
              ) : googleEnabled ? (
                <a className="pill" href="/api/auth/google/login">{signedIn ? '연결' : '로그인'}</a>
              ) : (
                <span className="conn-state">설정 필요</span>
              )}
            </div>
          </div>
        </section>

        {/* Spotify */}
        <section className="conn-row">
          <div className="conn-row-head">
            <div>
              <h2>Spotify</h2>
              <p>20분마다 최근 재생 기록과 플레이리스트를 자동으로 불러옵니다.</p>
            </div>
            <div className="conn-row-act">
              {user?.hasSpotify ? (
                <>
                  <span className="conn-state on">연결됨</span>
                  <a className="pill" href="/api/auth/login">재연결</a>
                </>
              ) : (
                <a className="pill" href="/api/auth/login">{signedIn ? '연결' : '로그인'}</a>
              )}
            </div>
          </div>
        </section>

        {/* Apple Music */}
        <section className="conn-row">
          <div className="conn-row-head">
            <div>
              <h2>Apple Music</h2>
              <p>
                {appleLive
                  ? `1분마다 확인 중 · 마지막 확인 ${ago(appleStatus.checked)} · ${appleStatus.plays.toLocaleString()}곡`
                  : appleStatus?.error
                    ? '토큰이 만료됐습니다. 다시 입력해 주세요.'
                    : '별도 앱 없이 최근 재생 목록을 1분마다 직접 수집합니다.'}
              </p>
            </div>
            <div className="conn-row-act">
              {appleLive && <span className="conn-state on">수집 중</span>}
              {appleStatus?.error && <span className="conn-state warn">만료</span>}
              <button className="pill" onClick={() => toggle('apple')}>
                {open === 'apple' ? '접기' : (appleLive ? '관리' : '설정')}
              </button>
            </div>
          </div>

          {open === 'apple' && (
            <div className="conn-drawer">
              {appleLive ? (
                <div className="conn-block">
                  <div className="btn-row">
                    <button className="btn" onClick={testAppleNow} disabled={appleBusy}>
                      {appleBusy ? '확인 중…' : '지금 수집 확인'}
                    </button>
                    {!user?.appleOnly && (
                      <button className="btn ghost" onClick={disconnectApple} disabled={appleBusy}>연결 해제</button>
                    )}
                  </div>
                  {appleRecent?.length > 0 && (
                    <ol className="recent-list" style={{ marginTop: 14 }}>
                      {appleRecent.map((r, i) => (
                        <li key={i}><b>{r.track}</b><span>{r.artist}</span></li>
                      ))}
                    </ol>
                  )}
                </div>
              ) : (
                <form className="conn-block" onSubmit={connectApple}>
                  {!signedIn && (
                    <input
                      className="lb-token"
                      type="text"
                      placeholder="표시할 이름 (선택)"
                      value={appleName}
                      onChange={(e) => setAppleName(e.target.value)}
                      disabled={appleBusy}
                    />
                  )}
                  <input
                    className="lb-token"
                    type="password"
                    autoComplete="off"
                    placeholder="media-user-token 붙여넣기"
                    value={appleToken}
                    onChange={(e) => setAppleToken(e.target.value)}
                    disabled={appleBusy}
                  />
                  <div className="btn-row">
                    <button className="btn" type="submit" disabled={appleBusy || !appleToken.trim()}>
                      {appleBusy ? '확인 중…' : '연결'}
                    </button>
                    <a className="btn ghost" href="https://music.apple.com" target="_blank" rel="noreferrer">music.apple.com ↗</a>
                  </div>
                </form>
              )}

              {appleMsg && <p className="note" style={{ marginTop: 10 }}>{appleMsg}</p>}

              <div className="conn-guide">
                <div className="conn-guide-top">
                  <h3>토큰 가져오는 법</h3>
                  <div className="mini-seg">
                    <button type="button" aria-pressed={browser === 'chrome'} onClick={() => setBrowser('chrome')}>Chrome · Edge</button>
                    <button type="button" aria-pressed={browser === 'safari'} onClick={() => setBrowser('safari')}>Safari</button>
                  </div>
                </div>
                {browser === 'chrome' ? (
                  <p>
                    1. PC 브라우저에서 music.apple.com 로그인 → 개발자 도구(<kbd>F12</kbd> 또는 <kbd>⌥⌘I</kbd>)<br />
                    2. <b>Application</b> → <b>Cookies</b> → <code>https://music.apple.com</code><br />
                    3. <code>media-user-token</code>의 Value를 복사해 위에 붙여넣기
                  </p>
                ) : (
                  <p>
                    1. Safari 설정 → 고급 → &lsquo;웹 개발자용 기능 보기&rsquo; 켜기<br />
                    2. music.apple.com 로그인 → <kbd>⌥⌘I</kbd> → <b>저장 공간</b> → <b>쿠키</b><br />
                    3. <code>media-user-token</code> 값을 복사해 위에 붙여넣기
                  </p>
                )}
                <p className="note" style={{ marginTop: 10 }}>
                  아이폰 <b>설정 → 앱 → 음악 → 청취 기록 사용</b>이 켜져 있어야 모바일 재생도 함께 수집됩니다.
                  30초 이상 들은 곡만 기록되며, 한글/영문 표기가 달라도 같은 곡으로 자동 통합됩니다.
                </p>
              </div>
            </div>
          )}
        </section>

        {/* ListenBrainz */}
        <section className="conn-row">
          <div className="conn-row-head">
            <div>
              <h2>ListenBrainz</h2>
              <p>{lbName ? `${lbName} · 20분마다 수집` : '외부 스크로블러 앱으로 듣는 기록을 가져옵니다.'}</p>
            </div>
            <div className="conn-row-act">
              {lbName && <span className="conn-state on">연결됨</span>}
              <button className="pill" onClick={() => toggle('listenbrainz')}>
                {open === 'listenbrainz' ? '접기' : (lbName ? '관리' : '설정')}
              </button>
            </div>
          </div>

          {open === 'listenbrainz' && (
            <div className="conn-drawer">
              {lbName ? (
                <div className="conn-block">
                  {!user?.lbOnly && (
                    <button className="btn ghost" onClick={disconnectLb} disabled={lbBusy}>연결 해제</button>
                  )}
                </div>
              ) : (
                <form className="conn-block" onSubmit={connectLb}>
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
                      {lbBusy ? '확인 중…' : '연결'}
                    </button>
                    <a className="btn ghost" href="https://listenbrainz.org/settings/" target="_blank" rel="noreferrer">토큰 확인 ↗</a>
                  </div>
                </form>
              )}
              {lbMsg && <p className="note" style={{ marginTop: 10 }}>{lbMsg}</p>}
            </div>
          )}
        </section>

        {/* Last.fm */}
        {lastfmEnabled && (
          <section className="conn-row">
            <div className="conn-row-head">
              <div>
                <h2>Last.fm</h2>
                <p>{user?.lastfm ? `${user.lastfm} 연결됨` : 'Last.fm 스크로블 기록을 불러옵니다.'}</p>
              </div>
              <div className="conn-row-act">
                {user?.lastfm
                  ? <span className="conn-state on">연결됨</span>
                  : <a className="pill" href="/api/auth/lastfm/login">로그인</a>}
              </div>
            </div>
          </section>
        )}

        {/* Import */}
        <section className="conn-row">
          <div className="conn-row-head">
            <div>
              <h2>과거 기록 가져오기</h2>
              <p>Spotify 확장 스트리밍 기록 JSON, YouTube Music Takeout HTML</p>
            </div>
            <div className="conn-row-act">
              {signedIn
                ? <a className="pill" href="/import">열기</a>
                : <span className="conn-state">로그인 필요</span>}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
