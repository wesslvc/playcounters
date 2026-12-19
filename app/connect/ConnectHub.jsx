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

const SCROBBLE_ENDPOINT = 'https://playcounters.seorisae.com/api/scrobble';

export default function ConnectHub({ signedIn, googleEnabled, lastfmEnabled, user, initialOpen = null, notice = null }) {
  const [open, setOpen] = useState(initialOpen || null);
  const [browser, setBrowser] = useState('chrome');
  const [scrobbleApp, setScrobbleApp] = useState('android');
  const [copied, setCopied] = useState('');

  // Direct Scrobble token state
  const [scrobbleToken, setScrobbleToken] = useState(user?.scrobbleToken ?? '');
  const [scrobbleBusy, setScrobbleBusy] = useState(false);

  // YouTube Music state
  const [ytmCookie, setYtmCookie] = useState('');
  const [ytmStatus, setYtmStatus] = useState(user?.ytm ?? null);
  const [ytmRecent, setYtmRecent] = useState(user?.ytm?.sample ?? null);
  const [ytmBusy, setYtmBusy] = useState(false);
  const [ytmMsg, setYtmMsg] = useState('');

  // Apple Music state
  const [appleToken, setAppleToken] = useState('');
  const [appleName, setAppleName] = useState('');
  const [appleStatus, setAppleStatus] = useState(user?.apple ?? null);
  const [appleRecent, setAppleRecent] = useState(null);
  const [appleBusy, setAppleBusy] = useState(false);
  const [appleMsg, setAppleMsg] = useState('');

  // ListenBrainz (also used for unlimited free iOS Spotify sync)
  const [lbToken, setLbToken] = useState('');
  const [lbName, setLbName] = useState(user?.listenbrainz ?? null);
  const [lbBusy, setLbBusy] = useState(false);
  const [lbMsg, setLbMsg] = useState('');

  const appleLive = Boolean(appleStatus && !appleStatus.error);
  const ytmLive = Boolean(ytmStatus && !ytmStatus.error);
  const toggle = (k) => setOpen((cur) => (cur === k ? null : k));

  async function copyText(key, value) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
      setTimeout(() => setCopied((c) => (c === key ? '' : c)), 1800);
    } catch {}
  }

  async function rotateScrobble() {
    setScrobbleBusy(true);
    try {
      const res = await fetch('/api/scrobble/token', { method: 'POST' });
      const json = await res.json();
      if (res.ok && json.token) setScrobbleToken(json.token);
    } finally {
      setScrobbleBusy(false);
    }
  }

  async function connectYtm(e) {
    e.preventDefault();
    setYtmBusy(true);
    setYtmMsg('');
    try {
      const res = await fetch('/api/ytmusic/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cookie: ytmCookie }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setYtmCookie('');
      setYtmRecent(json.sample ?? null);
      setYtmStatus({ checked: Date.now(), error: null, plays: ytmStatus?.plays ?? 0 });
      setYtmMsg('연결됐습니다. 이제부터 아이폰·안드로이드·PC에서 들은 YouTube Music 곡이 1분마다 수집됩니다.');
    } catch (err) {
      setYtmMsg(String(err.message || err));
    } finally {
      setYtmBusy(false);
    }
  }

  async function testYtmNow() {
    setYtmBusy(true);
    setYtmMsg('');
    try {
      const res = await fetch('/api/ytmusic/connect', { method: 'PUT' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setYtmRecent(json.sample ?? null);
      setYtmStatus((s) => ({
        checked: json.checked ?? Date.now(),
        error: null,
        plays: (s?.plays ?? 0) + (json.added ?? 0),
      }));
      setYtmMsg(json.added ? `새 재생 ${json.added}곡을 수집했습니다.` : '정상 연결 중입니다. 새로 완료된 곡은 없습니다.');
    } catch (err) {
      setYtmMsg(`확인 실패 · ${err.message || err}`);
    } finally {
      setYtmBusy(false);
    }
  }

  async function disconnectYtm() {
    setYtmBusy(true);
    await fetch('/api/ytmusic/connect', { method: 'DELETE' });
    setYtmBusy(false);
    setYtmStatus(null);
    setYtmRecent(null);
    setYtmMsg('연결을 해제했습니다. 기존 기록은 유지됩니다.');
  }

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

        {/* Direct Scrobble (Android & PC — All apps incl. YouTube Music, Spotify, Melon) */}
        <section className="conn-row">
          <div className="conn-row-head">
            <div>
              <h2>실시간 직통 수집 (Android · PC)</h2>
              <p>YouTube Music · Spotify · 멜론 등 모든 음악 앱 재생을 외부 가입 없이 바로 전송합니다.</p>
            </div>
            <div className="conn-row-act">
              {signedIn ? (
                <button className="pill" onClick={() => toggle('scrobble')}>
                  {open === 'scrobble' ? '접기' : '토큰 보기'}
                </button>
              ) : (
                <span className="conn-state">로그인 필요</span>
              )}
            </div>
          </div>

          {open === 'scrobble' && signedIn && (
            <div className="conn-drawer">
              <div className="copy-grid">
                <div className="copy-row">
                  <span>서버 주소 (Custom ListenBrainz URL)</span>
                  <div className="copy-box">
                    <code>{SCROBBLE_ENDPOINT}</code>
                    <button type="button" className="pill" onClick={() => copyText('url', SCROBBLE_ENDPOINT)}>
                      {copied === 'url' ? '복사됨' : '복사'}
                    </button>
                  </div>
                </div>
                <div className="copy-row">
                  <span>내 전용 토큰</span>
                  <div className="copy-box">
                    <code>{scrobbleToken || '—'}</code>
                    <button type="button" className="pill" onClick={() => copyText('tok', scrobbleToken)} disabled={!scrobbleToken}>
                      {copied === 'tok' ? '복사됨' : '복사'}
                    </button>
                  </div>
                </div>
              </div>
              <div className="btn-row" style={{ marginTop: 10 }}>
                <button type="button" className="btn ghost" onClick={rotateScrobble} disabled={scrobbleBusy}>
                  {scrobbleBusy ? '재발급 중…' : '토큰 재발급'}
                </button>
              </div>

              <div className="conn-guide">
                <div className="conn-guide-top">
                  <h3>연결 방법 (1회 설정)</h3>
                  <div className="mini-seg">
                    <button type="button" aria-pressed={scrobbleApp === 'android'} onClick={() => setScrobbleApp('android')}>Android</button>
                    <button type="button" aria-pressed={scrobbleApp === 'pc'} onClick={() => setScrobbleApp('pc')}>PC 브라우저</button>
                  </div>
                </div>
                {scrobbleApp === 'android' ? (
                  <p>
                    1. Play 스토어에서 무료 앱 <b>Pano Scrobbler</b> 설치<br />
                    2. 앱 설정 → 계정 추가 → <b>Custom ListenBrainz</b> 선택<br />
                    3. 위 <b>서버 주소</b>와 <b>내 전용 토큰</b>을 붙여넣고 저장하면 YouTube Music·Spotify·멜론 등 모든 앱이 실시간 기록됩니다.
                  </p>
                ) : (
                  <p>
                    1. Chrome/Edge/Safari에 무료 확장 <b>Web Scrobbler</b> 설치<br />
                    2. 확장 설정 → 계정 → <b>ListenBrainz (Custom API)</b> 선택<br />
                    3. 위 <b>서버 주소</b>와 <b>내 전용 토큰</b>을 입력하면 YouTube·YouTube Music·Spotify 웹 재생이 즉시 기록됩니다.
                  </p>
                )}
              </div>
            </div>
          )}
        </section>

        {/* YouTube Music Direct Polling (Works on iOS App + All Devices) */}
        <section className="conn-row">
          <div className="conn-row-head">
            <div>
              <h2>YouTube Music 직접 연동 (iOS 포함)</h2>
              <p>
                {ytmLive
                  ? `1분마다 확인 중 · 마지막 확인 ${ago(ytmStatus.checked)} · ${ytmStatus.plays.toLocaleString()}곡`
                  : ytmStatus?.error
                    ? '쿠키가 만료됐습니다. 다시 입력해 주세요.'
                    : '아이폰 YouTube Music 앱 재생까지 기기 상관없이 1분마다 직접 수집합니다.'}
              </p>
            </div>
            <div className="conn-row-act">
              {ytmLive && <span className="conn-state on">수집 중</span>}
              {ytmStatus?.error && <span className="conn-state warn">만료</span>}
              {signedIn ? (
                <button className="pill" onClick={() => toggle('ytm')}>
                  {open === 'ytm' ? '접기' : (ytmLive ? '관리' : '설정')}
                </button>
              ) : (
                <span className="conn-state">로그인 필요</span>
              )}
            </div>
          </div>

          {open === 'ytm' && signedIn && (
            <div className="conn-drawer">
              {ytmLive ? (
                <div className="conn-block">
                  <div className="btn-row">
                    <button className="btn" onClick={testYtmNow} disabled={ytmBusy}>
                      {ytmBusy ? '확인 중…' : '지금 수집 확인'}
                    </button>
                    <button className="btn ghost" onClick={disconnectYtm} disabled={ytmBusy}>연결 해제</button>
                  </div>
                  {ytmRecent?.length > 0 && (
                    <ol className="recent-list" style={{ marginTop: 14 }}>
                      {ytmRecent.map((r, i) => (
                        <li key={i}><b>{r.track}</b><span>{r.artist}</span></li>
                      ))}
                    </ol>
                  )}
                </div>
              ) : (
                <form className="conn-block" onSubmit={connectYtm}>
                  <input
                    className="lb-token"
                    type="password"
                    autoComplete="off"
                    placeholder="music.youtube.com Cookie 헤더 붙여넣기 (cURL 전체도 가능)"
                    value={ytmCookie}
                    onChange={(e) => setYtmCookie(e.target.value)}
                    disabled={ytmBusy}
                  />
                  <div className="btn-row">
                    <button className="btn" type="submit" disabled={ytmBusy || !ytmCookie.trim()}>
                      {ytmBusy ? '확인 중…' : '연결'}
                    </button>
                    <a className="btn ghost" href="https://music.youtube.com/history" target="_blank" rel="noreferrer">music.youtube.com ↗</a>
                  </div>
                </form>
              )}

              {ytmMsg && <p className="note" style={{ marginTop: 10 }}>{ytmMsg}</p>}

              <div className="conn-guide">
                <div className="conn-guide-top">
                  <h3>쿠키 가져오는 법</h3>
                  <div className="mini-seg">
                    <button type="button" aria-pressed={browser === 'chrome'} onClick={() => setBrowser('chrome')}>Chrome · Edge</button>
                    <button type="button" aria-pressed={browser === 'safari'} onClick={() => setBrowser('safari')}>Safari</button>
                  </div>
                </div>
                {browser === 'chrome' ? (
                  <p>
                    1. PC 브라우저에서 music.youtube.com/history 로그인 → 개발자 도구(<kbd>F12</kbd> 또는 <kbd>⌥⌘I</kbd>)<br />
                    2. <b>Network</b> 탭 → 페이지 새로고침 → <code>browse</code> 요청 클릭<br />
                    3. Request Headers의 <code>cookie:</code> 값 전체(또는 요청 우클릭 → <b>Copy as cURL</b>)를 그대로 붙여넣기
                  </p>
                ) : (
                  <p>
                    1. Safari에서 music.youtube.com/history 로그인 → <kbd>⌥⌘I</kbd> → <b>네트워크</b> 탭<br />
                    2. 새로고침 후 <code>browse</code> 요청 클릭 → 요청 헤더의 <code>Cookie</code> 값을 복사해 위에 붙여넣기
                  </p>
                )}
              </div>
            </div>
          )}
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
                </p>
              </div>
            </div>
          )}
        </section>

        {/* Spotify (Direct OAuth + Unlimited Free iOS Spotify via ListenBrainz) */}
        <section className="conn-row">
          <div className="conn-row-head">
            <div>
              <h2>Spotify</h2>
              <p>
                {user?.hasSpotify
                  ? '직접 연결됨 · 20분마다 최근 재생과 플레이리스트를 수집합니다.'
                  : lbName
                    ? `ListenBrainz(${lbName}) 경유 수집 중 · 인원 제한 없이 iOS 포함 전 기기 지원`
                    : '직접 로그인하거나, 인원 제한 없는 무료 ListenBrainz 경유로 iOS 포함 실시간 수집합니다.'}
              </p>
            </div>
            <div className="conn-row-act">
              {(user?.hasSpotify || lbName) && <span className="conn-state on">연결됨</span>}
              {!user?.hasSpotify && (
                <a className="pill" href="/api/auth/login">{signedIn ? '직접 연결' : '로그인'}</a>
              )}
              <button className="pill" onClick={() => toggle('listenbrainz')}>
                {open === 'listenbrainz' ? '접기' : (lbName ? '관리' : 'iOS·무제한 연동')}
              </button>
            </div>
          </div>

          {open === 'listenbrainz' && (
            <div className="conn-drawer">
              {lbName ? (
                <div className="conn-block">
                  <p className="note" style={{ marginBottom: 10 }}>ListenBrainz 계정 <b>{lbName}</b>에서 20분마다 재생 기록을 불러옵니다.</p>
                  {!user?.lbOnly && (
                    <button className="btn ghost" onClick={disconnectLb} disabled={lbBusy}>연결 해제</button>
                  )}
                </div>
              ) : (
                <form className="conn-block" onSubmit={connectLb}>
                  <input
                    className="lb-token"
                    type="text"
                    autoComplete="off"
                    placeholder="ListenBrainz 아이디 (또는 User token)"
                    value={lbToken}
                    onChange={(e) => setLbToken(e.target.value)}
                    disabled={lbBusy}
                  />
                  <div className="btn-row">
                    <button className="btn" type="submit" disabled={lbBusy || !lbToken.trim()}>
                      {lbBusy ? '확인 중…' : '연결'}
                    </button>
                    <a className="btn ghost" href="https://listenbrainz.org/settings/music-services/details/" target="_blank" rel="noreferrer">Spotify 연결하기 (무료) ↗</a>
                  </div>
                </form>
              )}
              {lbMsg && <p className="note" style={{ marginTop: 10 }}>{lbMsg}</p>}
              <div className="conn-guide">
                <div className="conn-guide-top">
                  <h3>iOS Spotify 유저 · 인원 제한 없는 무료 연동법</h3>
                </div>
                <p>
                  1. 무료 오픈소스 사이트 <b>listenbrainz.org</b> 가입 후 위 <b>Spotify 연결하기</b> 버튼으로 Spotify 연결 (인원 제한 없음)<br />
                  2. 생성된 <b>ListenBrainz 아이디</b>만 위 칸에 입력하면 끝 — 아이폰 Spotify 앱에서 들은 곡도 자동 수집됩니다.
                </p>
              </div>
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
