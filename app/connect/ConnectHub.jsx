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

const DEVICES = [
  { id: 'ios', label: '아이폰 (iOS)' },
  { id: 'android', label: '갤럭시 (Android)' },
  { id: 'pc', label: 'PC 브라우저' },
];

const APPS = [
  { id: 'spotify', label: 'Spotify' },
  { id: 'ytm', label: 'YouTube Music' },
  { id: 'apple', label: 'Apple Music' },
  { id: 'other', label: '멜론 · 기타' },
];

export default function ConnectHub({ signedIn, googleEnabled, lastfmEnabled, user, initialOpen = null, notice = null }) {
  const [device, setDevice] = useState('ios');
  const [app, setApp] = useState(
    initialOpen === 'ytm' ? 'ytm'
      : initialOpen === 'apple' ? 'apple'
        : initialOpen === 'scrobble' ? 'other'
          : 'spotify',
  );
  const [browser, setBrowser] = useState('chrome');
  const [copied, setCopied] = useState('');
  const [showAll, setShowAll] = useState(Boolean(initialOpen));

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

  // ListenBrainz (unlimited free iOS Spotify sync)
  const [lbToken, setLbToken] = useState('');
  const [lbName, setLbName] = useState(user?.listenbrainz ?? null);
  const [lbBusy, setLbBusy] = useState(false);
  const [lbMsg, setLbMsg] = useState('');

  const appleLive = Boolean(appleStatus && !appleStatus.error);
  const ytmLive = Boolean(ytmStatus && !ytmStatus.error);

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
      setYtmMsg('연결됐습니다. 아이폰·안드로이드·PC에서 들은 YouTube Music 곡이 2분마다 자동 기록됩니다.');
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
      setAppleMsg('연결됐습니다. 30초 이상 들은 곡이 2분마다 자동 기록됩니다.');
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
      setLbMsg('연결됐습니다. 이제부터 20분마다 자동으로 수집됩니다.');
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

  // Decide the single clearest recommended method for (device, app)
  const method = (() => {
    if (device === 'android') return 'scrobble-android';
    if (device === 'pc') return 'scrobble-pc';
    if (app === 'spotify') return 'ios-spotify';
    if (app === 'ytm') return 'ios-ytm';
    if (app === 'apple') return 'ios-apple';
    return 'ios-other';
  })();

  const ScrobbleBox = ({ isAndroid }) => (
    <div className="guide-card">
      <p className="guide-k">가장 간편한 방법 · 무료 · 외부 가입 불필요</p>
      <h2>{isAndroid ? 'Pano Scrobbler로 실시간 직통 연결' : 'Web Scrobbler로 실시간 직통 연결'}</h2>
      <p className="guide-lead">
        {isAndroid
          ? 'YouTube Music · Spotify · Apple Music · 멜론 등 갤럭시에서 듣는 모든 음악 앱을 한 번에 수집합니다.'
          : 'YouTube · YouTube Music · Spotify 웹 플레이어에서 듣는 음악을 즉시 기록합니다.'}
      </p>

      {!signedIn ? (
        <div className="guide-login-bar">
          <p>먼저 로그인하면 나만의 수집 주소와 토큰이 바로 발급됩니다.</p>
          {googleEnabled && <a className="btn" href="/api/auth/google/login">Google로 로그인</a>}
        </div>
      ) : (
        <>
          <ol className="guide-ol">
            {isAndroid ? (
              <>
                <li>Play 스토어에서 무료 앱 <b>Pano Scrobbler</b>를 설치하세요.</li>
                <li>앱 설정 → 계정 추가 → <b>Custom ListenBrainz</b>를 선택하세요.</li>
                <li>아래 <b>서버 주소</b>와 <b>전용 토큰</b>을 복사해 붙여넣으면 끝입니다.</li>
              </>
            ) : (
              <>
                <li>브라우저에 무료 확장 <b>Web Scrobbler</b>를 설치하세요.</li>
                <li>확장 설정 → 계정 → <b>ListenBrainz (Custom API)</b>를 선택하세요.</li>
                <li>아래 <b>서버 주소</b>와 <b>전용 토큰</b>을 붙여넣으면 즉시 수집됩니다.</li>
              </>
            )}
          </ol>

          <div className="copy-grid" style={{ marginTop: 14 }}>
            <div className="copy-row">
              <span>서버 주소</span>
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

          <div className="btn-row" style={{ marginTop: 12 }}>
            <button type="button" className="btn ghost" onClick={rotateScrobble} disabled={scrobbleBusy}>
              {scrobbleBusy ? '재발급 중…' : '토큰 재발급'}
            </button>
            <a className="btn ghost" href="/import">예전 기록도 불러오기</a>
          </div>
        </>
      )}
    </div>
  );

  const IosSpotifyBox = () => (
    <div className="guide-card">
      <p className="guide-k">아이폰 Spotify · 인원 제한 없는 무료 실시간 연동</p>
      <h2>ListenBrainz 경유로 Spotify 연결</h2>
      <p className="guide-lead">
        무료 오픈소스 서비스 ListenBrainz를 거치면 Spotify 25명 제한 없이 아이폰 앱에서 듣는 곡까지 자동으로 들어옵니다.
      </p>

      {!signedIn ? (
        <div className="guide-login-bar">
          <p>먼저 Google로 로그인한 뒤 ListenBrainz 아이디를 연결해 주세요.</p>
          {googleEnabled && <a className="btn" href="/api/auth/google/login">Google로 로그인</a>}
        </div>
      ) : lbName ? (
        <div className="guide-done">
          <p><b>{lbName}</b> 계정이 연결되어 20분마다 자동 수집 중입니다.</p>
          <div className="btn-row">
            {!user?.lbOnly && <button className="btn ghost" onClick={disconnectLb} disabled={lbBusy}>연결 해제</button>}
            <a className="btn ghost" href="/import">예전 Spotify JSON 불러오기</a>
          </div>
        </div>
      ) : (
        <>
          <ol className="guide-ol">
            <li>아래 버튼으로 <b>listenbrainz.org</b>에 무료 가입한 뒤 <b>Spotify 연결</b>을 켜세요.</li>
            <li>생성된 <b>ListenBrainz 아이디</b>만 아래 칸에 입력하면 끝입니다.</li>
          </ol>
          <form onSubmit={connectLb} style={{ marginTop: 14 }}>
            <input
              className="lb-token"
              type="text"
              autoComplete="off"
              placeholder="ListenBrainz 아이디 입력 (예: myname)"
              value={lbToken}
              onChange={(e) => setLbToken(e.target.value)}
              disabled={lbBusy}
            />
            <div className="btn-row">
              <button className="btn" type="submit" disabled={lbBusy || !lbToken.trim()}>
                {lbBusy ? '확인 중…' : '아이디 연결'}
              </button>
              <a className="btn ghost" href="https://listenbrainz.org/settings/music-services/details/" target="_blank" rel="noreferrer">
                1단계: ListenBrainz에서 Spotify 연결 ↗
              </a>
            </div>
          </form>
        </>
      )}
      {lbMsg && <p className="note" style={{ marginTop: 10 }}>{lbMsg}</p>}
    </div>
  );

  const IosYtmBox = () => (
    <div className="guide-card">
      <p className="guide-k">아이폰 · 안드로이드 · PC 전 기기 지원 · 2분 자동 수집</p>
      <h2>YouTube Music 직접 연결</h2>
      <p className="guide-lead">
        YouTube 계정의 최근 재생 목록을 직접 읽어오기 때문에, PC에서 쿠키를 한 번만 등록하면 아이폰 앱에서 듣는 곡도 전부 실시간 수집됩니다.
      </p>

      {!signedIn ? (
        <div className="guide-login-bar">
          <p>먼저 로그인한 뒤 YouTube Music 쿠키를 연결해 주세요.</p>
          {googleEnabled && <a className="btn" href="/api/auth/google/login">Google로 로그인</a>}
        </div>
      ) : ytmLive ? (
        <div className="guide-done">
          <p>수집 중 · 마지막 확인 {ago(ytmStatus.checked)} · 누적 {ytmStatus.plays.toLocaleString()}곡</p>
          <div className="btn-row">
            <button className="btn" onClick={testYtmNow} disabled={ytmBusy}>{ytmBusy ? '확인 중…' : '지금 확인'}</button>
            <button className="btn ghost" onClick={disconnectYtm} disabled={ytmBusy}>연결 해제</button>
            <a className="btn ghost" href="/import">과거 Takeout 불러오기</a>
          </div>
          {ytmRecent?.length > 0 && (
            <ol className="recent-list" style={{ marginTop: 14 }}>
              {ytmRecent.map((r, i) => <li key={i}><b>{r.track}</b><span>{r.artist}</span></li>)}
            </ol>
          )}
        </div>
      ) : (
        <>
          <div className="conn-guide-top" style={{ marginTop: 14 }}>
            <h3 style={{ fontSize: 13.5, fontWeight: 700, margin: 0 }}>PC 브라우저에서 쿠키 1회 복사</h3>
            <div className="mini-seg">
              <button type="button" aria-pressed={browser === 'chrome'} onClick={() => setBrowser('chrome')}>Chrome · Edge</button>
              <button type="button" aria-pressed={browser === 'safari'} onClick={() => setBrowser('safari')}>Safari</button>
            </div>
          </div>
          <ol className="guide-ol">
            {browser === 'chrome' ? (
              <>
                <li>PC에서 <a href="https://music.youtube.com/history" target="_blank" rel="noreferrer" style={{ textDecoration: 'underline' }}>music.youtube.com/history</a> 로그인 후 <kbd>F12</kbd>(또는 <kbd>⌥⌘I</kbd>) → <b>Network</b> 탭</li>
                <li>새로고침(<kbd>F5</kbd>) 후 목록의 <code>browse</code> 요청을 우클릭 → <b>Copy → Copy as cURL</b></li>
                <li>복사한 내용을 그대로 아래 칸에 붙여넣고 연결을 누르세요.</li>
              </>
            ) : (
              <>
                <li>Safari에서 <a href="https://music.youtube.com/history" target="_blank" rel="noreferrer" style={{ textDecoration: 'underline' }}>music.youtube.com/history</a> 로그인 후 <kbd>⌥⌘I</kbd> → <b>네트워크</b> 탭</li>
                <li>새로고침 후 <code>browse</code> 요청 클릭 → 요청 헤더의 <code>Cookie</code> 값을 복사하세요.</li>
                <li>아래 칸에 붙여넣고 연결을 누르세요.</li>
              </>
            )}
          </ol>
          <form onSubmit={connectYtm} style={{ marginTop: 14 }}>
            <input
              className="lb-token"
              type="password"
              autoComplete="off"
              placeholder="Cookie 값 또는 Copy as cURL 전체 붙여넣기"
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
        </>
      )}
      {ytmMsg && <p className="note" style={{ marginTop: 10 }}>{ytmMsg}</p>}
    </div>
  );

  const IosAppleBox = () => (
    <div className="guide-card">
      <p className="guide-k">아이폰 · Mac · 웹 지원 · 2분 자동 수집</p>
      <h2>Apple Music 직접 연결</h2>
      <p className="guide-lead">
        별도 앱 없이 최근 재생 목록을 2분마다 직접 수집합니다. 30초 이상 들은 곡만 기록되며 한글·영문 곡명을 자동으로 맞춥니다.
      </p>

      {!signedIn ? (
        <div className="guide-login-bar">
          <p>먼저 Google로 로그인한 뒤 Apple Music 토큰을 연결해 주세요.</p>
          {googleEnabled && <a className="btn" href="/api/auth/google/login">Google로 로그인</a>}
        </div>
      ) : appleLive ? (
        <div className="guide-done">
          <p>수집 중 · 마지막 확인 {ago(appleStatus.checked)} · 누적 {appleStatus.plays.toLocaleString()}곡</p>
          <div className="btn-row">
            <button className="btn" onClick={testAppleNow} disabled={appleBusy}>{appleBusy ? '확인 중…' : '지금 확인'}</button>
            {!user?.appleOnly && <button className="btn ghost" onClick={disconnectApple} disabled={appleBusy}>연결 해제</button>}
            <a className="btn ghost" href="/import">과거 Apple CSV 불러오기</a>
          </div>
          {appleRecent?.length > 0 && (
            <ol className="recent-list" style={{ marginTop: 14 }}>
              {appleRecent.map((r, i) => <li key={i}><b>{r.track}</b><span>{r.artist}</span></li>)}
            </ol>
          )}
        </div>
      ) : (
        <>
          <div className="conn-guide-top" style={{ marginTop: 14 }}>
            <h3 style={{ fontSize: 13.5, fontWeight: 700, margin: 0 }}>PC 브라우저에서 토큰 1회 복사</h3>
            <div className="mini-seg">
              <button type="button" aria-pressed={browser === 'chrome'} onClick={() => setBrowser('chrome')}>Chrome · Edge</button>
              <button type="button" aria-pressed={browser === 'safari'} onClick={() => setBrowser('safari')}>Safari</button>
            </div>
          </div>
          <ol className="guide-ol">
            {browser === 'chrome' ? (
              <>
                <li>PC에서 <a href="https://music.apple.com" target="_blank" rel="noreferrer" style={{ textDecoration: 'underline' }}>music.apple.com</a> 로그인 후 <kbd>F12</kbd>(또는 <kbd>⌥⌘I</kbd>)</li>
                <li><b>Application</b> → <b>Cookies</b> → <code>https://music.apple.com</code></li>
                <li><code>media-user-token</code>의 Value를 복사해 아래에 붙여넣으세요.</li>
              </>
            ) : (
              <>
                <li>Safari 설정 → 고급 → &lsquo;웹 개발자용 기능 보기&rsquo; 켜기</li>
                <li>music.apple.com 로그인 → <kbd>⌥⌘I</kbd> → <b>저장 공간</b> → <b>쿠키</b></li>
                <li><code>media-user-token</code> 값을 복사해 아래에 붙여넣으세요.</li>
              </>
            )}
          </ol>
          <form onSubmit={connectApple} style={{ marginTop: 14 }}>
            {!signedIn && (
              <input className="lb-token" type="text" placeholder="표시할 이름 (선택)" value={appleName} onChange={(e) => setAppleName(e.target.value)} disabled={appleBusy} />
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
          <p className="note" style={{ marginTop: 12 }}>
            아이폰 <b>설정 → 앱 → 음악 → 청취 기록 사용</b>이 켜져 있어야 모바일 재생도 함께 수집됩니다.
          </p>
        </>
      )}
      {appleMsg && <p className="note" style={{ marginTop: 10 }}>{appleMsg}</p>}
    </div>
  );

  return (
    <div className="wrap">
      <div className="nav">
        <a className="pill" href="/">← {signedIn ? '돌아가기' : '홈'}</a>
        {signedIn && <a className="pill" href="/import" style={{ marginLeft: 8 }}>과거 기록 불러오기</a>}
      </div>

      <header>
        <p className="eyebrow">연동 안내</p>
        <h1>쓰는 기기와 음악 앱을<br />골라주세요</h1>
        <p className="note" style={{ marginTop: 8 }}>
          본인 환경에 맞는 가장 쉬운 연결 방법만 바로 보여드립니다.
        </p>
      </header>

      {notice === 'google-in-use' && <p className="err" style={{ marginBottom: 14 }}>이미 다른 계정에 연결된 Google 계정입니다.</p>}
      {notice === 'google' && <p className="note" style={{ marginBottom: 14 }}>Google 계정이 연결됐습니다.</p>}
      {notice === 'spotify' && <p className="note" style={{ marginBottom: 14 }}>Spotify가 연결됐습니다.</p>}

      {/* 1. Device + App Selector */}
      <div className="finder">
        <div className="finder-row">
          <span className="finder-label">기기</span>
          <div className="seg">
            {DEVICES.map((d) => (
              <button key={d.id} type="button" aria-pressed={device === d.id} onClick={() => setDevice(d.id)}>
                {d.label}
              </button>
            ))}
          </div>
        </div>
        <div className="finder-row">
          <span className="finder-label">음악 앱</span>
          <div className="seg">
            {APPS.map((a) => (
              <button key={a.id} type="button" aria-pressed={app === a.id} onClick={() => setApp(a.id)}>
                {a.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 2. Tailored Single-Path Setup Card */}
      {method === 'scrobble-android' && <ScrobbleBox isAndroid />}
      {method === 'scrobble-pc' && <ScrobbleBox isAndroid={false} />}
      {method === 'ios-spotify' && <IosSpotifyBox />}
      {method === 'ios-ytm' && <IosYtmBox />}
      {method === 'ios-apple' && <IosAppleBox />}
      {method === 'ios-other' && (
        <div className="guide-card">
          <p className="guide-k">안내</p>
          <h2>아이폰에서는 멜론 · 플로 · 벅스 백그라운드 수집이 제한됩니다</h2>
          <p className="guide-lead">
            iOS 보안 정책상 외부 앱이 타사 음악 앱의 재생 기록을 읽을 수 없습니다.
            PC 웹 플레이어(<b>Web Scrobbler</b>)나 갤럭시 기기(<b>Pano Scrobbler</b>)에서 들을 때는 실시간 수집이 가능합니다.
          </p>
          <div className="btn-row" style={{ marginTop: 14 }}>
            <button type="button" className="btn ghost" onClick={() => setDevice('pc')}>PC 브라우저 방법 보기</button>
            <button type="button" className="btn ghost" onClick={() => setApp('spotify')}>Spotify / YTM / Apple 보기</button>
          </div>
        </div>
      )}

      {/* 3. Connected Accounts Overview & Past Import */}
      <div className="conn-section-head">
        <h2>내 연결 상태</h2>
        <button type="button" className="pill" onClick={() => setShowAll((v) => !v)}>
          {showAll ? '간략히' : '전체 보기'}
        </button>
      </div>

      <div className="conn-list">
        <section className="conn-row">
          <div className="conn-row-head">
            <div>
              <h2>Google 계정</h2>
              <p>{user?.googleEmail ? user.googleEmail : '기기가 바뀌어도 기록을 이어볼 수 있게 로그인합니다.'}</p>
            </div>
            <div className="conn-row-act">
              {user?.googleEmail ? (
                <span className="conn-state on">연결됨</span>
              ) : googleEnabled ? (
                <a className="pill" href="/api/auth/google/login">{signedIn ? '연결' : '로그인'}</a>
              ) : (
                <span className="conn-state">미설정</span>
              )}
            </div>
          </div>
        </section>

        <section className="conn-row">
          <div className="conn-row-head">
            <div>
              <h2>Spotify</h2>
              <p>{user?.hasSpotify ? '직접 연결됨 · 20분 자동 수집' : lbName ? `ListenBrainz(${lbName}) 경유 수집 중` : '미연결'}</p>
            </div>
            <div className="conn-row-act">
              {(user?.hasSpotify || lbName) && <span className="conn-state on">연결됨</span>}
              <button type="button" className="pill" onClick={() => { setDevice('ios'); setApp('spotify'); scrollTo({ top: 0, behavior: 'smooth' }); }}>
                설정
              </button>
            </div>
          </div>
        </section>

        <section className="conn-row">
          <div className="conn-row-head">
            <div>
              <h2>YouTube Music</h2>
              <p>{ytmLive ? `2분마다 수집 중 · ${ytmStatus.plays.toLocaleString()}곡` : ytmStatus?.error ? '쿠키 만료됨' : '미연결'}</p>
            </div>
            <div className="conn-row-act">
              {ytmLive && <span className="conn-state on">수집 중</span>}
              {ytmStatus?.error && <span className="conn-state warn">만료</span>}
              <button type="button" className="pill" onClick={() => { setDevice('ios'); setApp('ytm'); scrollTo({ top: 0, behavior: 'smooth' }); }}>
                {ytmLive ? '관리' : '설정'}
              </button>
            </div>
          </div>
        </section>

        <section className="conn-row">
          <div className="conn-row-head">
            <div>
              <h2>Apple Music</h2>
              <p>{appleLive ? `2분마다 수집 중 · ${appleStatus.plays.toLocaleString()}곡` : appleStatus?.error ? '토큰 만료됨' : '미연결'}</p>
            </div>
            <div className="conn-row-act">
              {appleLive && <span className="conn-state on">수집 중</span>}
              {appleStatus?.error && <span className="conn-state warn">만료</span>}
              <button type="button" className="pill" onClick={() => { setDevice('ios'); setApp('apple'); scrollTo({ top: 0, behavior: 'smooth' }); }}>
                {appleLive ? '관리' : '설정'}
              </button>
            </div>
          </div>
        </section>

        {showAll && lastfmEnabled && (
          <section className="conn-row">
            <div className="conn-row-head">
              <div>
                <h2>Last.fm</h2>
                <p>{user?.lastfm ? `${user.lastfm} 연결됨` : 'Last.fm 스크로블 기록 불러오기'}</p>
              </div>
              <div className="conn-row-act">
                {user?.lastfm
                  ? <span className="conn-state on">연결됨</span>
                  : <a className="pill" href="/api/auth/lastfm/login">로그인</a>}
              </div>
            </div>
          </section>
        )}

        <section className="conn-row">
          <div className="conn-row-head">
            <div>
              <h2>플랫폼별 과거 기록 불러오기</h2>
              <p>Spotify JSON · Apple Music CSV · YouTube Takeout · Last.fm / ListenBrainz</p>
            </div>
            <div className="conn-row-act">
              {signedIn
                ? <a className="pill" href="/import">불러오기</a>
                : <span className="conn-state">로그인 필요</span>}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
