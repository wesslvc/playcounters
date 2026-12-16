'use client';

import { useState } from 'react';

export default function Connect({ signedIn, linked, only }) {
  const [token, setToken] = useState('');
  const [name, setName] = useState(linked);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  async function connect(e) {
    e.preventDefault();
    setBusy(true);
    setMsg('');
    try {
      const res = await fetch('/api/auth/listenbrainz', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || res.status);
      setToken('');
      if (!json.linked) { location.href = '/'; return; }
      setName(json.name);
      setMsg('연결됐어요. 다음 동기화(20분 안, 또는 새로고침 버튼)부터 들어옵니다.');
    } catch (err) {
      setMsg(String(err.message || err));
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    const res = await fetch('/api/auth/listenbrainz', { method: 'DELETE' });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setMsg(json.error || '끊지 못했어요.'); return; }
    setName(null);
    setMsg('연결을 끊었어요. 이미 들어온 기록은 그대로 남습니다.');
  }

  return (
    <div className="wrap">
      <div className="nav"><a className="pill" href="/">← 홈</a></div>
      <header>
        <p className="eyebrow">연결</p>
        <h1>Apple Music<br /><em>ListenBrainz로</em></h1>
      </header>

      {name ? (
        <div className="panel">
          <h2>{name} 연결됨</h2>
          <p>
            ListenBrainz에 쌓이는 재생이 20분마다 들어옵니다.
            {!only && ' Spotify에서 들은 건 이미 따로 들어오니, ListenBrainz에 Spotify에서 온 기록이 있으면 건너뜁니다.'}
          </p>
          {!only && <button className="btn ghost" onClick={disconnect} disabled={busy}>연결 끊기</button>}
        </div>
      ) : (
        <form className="panel" onSubmit={connect}>
          <h2>사용자 토큰 붙여넣기</h2>
          <p>
            listenbrainz.org/settings 에 있는 <b>User token</b>을 복사해 여기에 붙여 넣으세요.
            어느 계정인지 확인하는 데만 쓰고 저장하지 않습니다.
            {signedIn ? ' 지금 로그인한 계정에 Apple Music 기록이 합쳐집니다.' : ' 로그인돼 있지 않아서, ListenBrainz 계정으로 새로 시작합니다.'}
          </p>
          <input
            className="lb-token"
            type="password"
            autoComplete="off"
            placeholder="User token"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            disabled={busy}
          />
          <button className="btn" type="submit" disabled={busy || !token.trim()}>{busy ? '확인 중…' : '연결'}</button>
          <a className="btn ghost" href="https://listenbrainz.org/settings/" target="_blank" rel="noreferrer">토큰 받으러 가기</a>
        </form>
      )}
      {msg && <div className="panel"><p className="note">{msg}</p></div>}

      <div className="panel">
        <h2>아이폰 준비</h2>
        <p>
          <b>1.</b> ListenBrainz 가입 (무료, MusicBrainz 계정).<br />
          <b>2.</b> 아이폰에 스크로블러 앱을 깔고 ListenBrainz로 로그인해 Apple Music 스크로블을 켭니다.<br />
          <b>3.</b> 여기서 토큰을 한 번 붙여 넣으면 끝.
        </p>
        <p className="note">
          아이폰은 다른 앱이 뒤에서 재생을 지켜보지 못하게 해서, 스크로블러 앱을 가끔 열어 줘야
          그동안 들은 곡이 올라갑니다. 보관함에 없는 곡이나 같은 곡 반복 재생은 앱에 따라 빠질 수 있어요.
        </p>
      </div>
    </div>
  );
}
