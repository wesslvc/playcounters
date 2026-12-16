'use client';

import { useState } from 'react';

const ago = (ms) => {
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 90) return '방금';
  if (s < 3600) return `${Math.round(s / 60)}분 전`;
  return `${Math.round(s / 3600)}시간 전`;
};

export default function Connect({ signedIn, status: initial }) {
  const [token, setToken] = useState('');
  const [status, setStatus] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [recent, setRecent] = useState(null);

  async function connect(e) {
    e.preventDefault();
    setBusy(true);
    setMsg('');
    try {
      const res = await fetch('/api/apple/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || res.status);
      setToken('');
      setRecent(json.recent);
      setStatus({ checked: Date.now(), error: null, plays: status?.plays ?? 0 });
      setMsg('연결됐어요. 지금 목록은 기준으로만 쓰고, 이제부터 듣는 곡이 1분 안에 들어옵니다.');
    } catch (err) {
      setMsg(String(err.message || err));
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    await fetch('/api/apple/connect', { method: 'DELETE' });
    setBusy(false);
    setStatus(null);
    setRecent(null);
    setMsg('연결을 끊었어요. 이미 들어온 기록은 그대로 남습니다.');
  }

  const live = status && !status.error;

  return (
    <div className="wrap">
      <div className="nav"><a className="pill" href="/">← 홈</a><a className="pill" href="/listenbrainz">ListenBrainz 연결</a></div>
      <header>
        <p className="eyebrow">연결</p>
        <h1>Apple Music<br /><em>1분마다</em></h1>
      </header>

      {!signedIn ? (
        <div className="panel"><p>먼저 로그인해 주세요.</p></div>
      ) : (
        <>
          {status && (
            <div className="panel">
              <h2>{live ? '연결됨' : '다시 연결이 필요해요'}</h2>
              <p>
                {live
                  ? <>Apple Music 최근 재생 목록을 1분마다 확인하고 있어요. 마지막 확인 {status.checked ? ago(status.checked) : '—'} · 지금까지 {status.plays.toLocaleString()}곡.</>
                  : <>토큰이 만료됐어요. music.apple.com에 다시 로그인해서 새 토큰을 아래에 붙여 넣어 주세요.</>}
              </p>
              {recent?.length > 0 && (
                <p className="note">지금 Apple이 알려준 최근 곡: {recent.map((r) => `${r.artist} – ${r.track}`).join(' · ')}</p>
              )}
              <button className="btn ghost" onClick={disconnect} disabled={busy}>연결 끊기</button>
            </div>
          )}
          {!live && (
            <form className="panel" onSubmit={connect}>
              <h2>media-user-token 붙여넣기</h2>
              <p>
                컴퓨터 브라우저에서 <b>music.apple.com</b>에 로그인한 다음, 아래 순서로 쿠키 값을 복사해 붙여 넣으세요.
                이 값은 Apple Music 재생 목록을 읽는 데만 쓰고, 끊으면 바로 지웁니다.
              </p>
              <input
                className="lb-token"
                type="password"
                autoComplete="off"
                placeholder="media-user-token"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                disabled={busy}
              />
              <button className="btn" type="submit" disabled={busy || !token.trim()}>{busy ? '확인 중…' : '연결'}</button>
              <a className="btn ghost" href="https://music.apple.com" target="_blank" rel="noreferrer">music.apple.com 열기</a>
            </form>
          )}
        </>
      )}
      {msg && <div className="panel"><p className="note">{msg}</p></div>}

      <div className="panel">
        <h2>토큰 찾는 법</h2>
        <p>
          <b>Chrome · Edge</b> — music.apple.com에서 F12(맥은 ⌥⌘I) → <b>Application</b> 탭 → 왼쪽 Cookies → https://music.apple.com → <b>media-user-token</b>의 Value 복사.<br />
          <b>Safari</b> — 설정 → 고급 → &lsquo;웹 개발자용 기능 보기&rsquo; 켜기 → music.apple.com에서 ⌥⌘I → <b>저장 공간</b> 탭 → 쿠키 → media-user-token 복사.
        </p>
        <p className="note">
          아이폰에서 설정 → Apple Music → &lsquo;청취 기록 사용&rsquo;이 켜져 있어야 아이폰 재생도 목록에 올라옵니다.
          Apple 공식 방식이 아니라서 Apple이 웹 플레이어를 바꾸면 멈출 수 있고, 토큰은 몇 달마다 다시 넣어야 해요.
          같은 곡을 연달아 반복하면 목록이 그대로라 한 번만 잡힙니다.
        </p>
      </div>
    </div>
  );
}
