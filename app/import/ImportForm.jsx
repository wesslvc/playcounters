'use client';

import { useState } from 'react';
import { blankStats, consume, flush, parseJson } from '@/lib/youtube';

const BATCH = 1500;

const PLATFORMS = [
  { id: 'spotify', label: 'Spotify' },
  { id: 'apple', label: 'Apple Music' },
  { id: 'youtube', label: 'YouTube Music' },
  { id: 'scrobble', label: 'Last.fm · ListenBrainz' },
];

/** Minimal RFC-4180 CSV parser handling quoted commas, quotes, and CRLF. */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const s = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (inQuotes) {
      if (ch === '"' && s[i + 1] === '"') { field += '"'; i += 1; }
      else if (ch === '"') inQuotes = false;
      else field += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i += 1;
      row.push(field);
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function parseAppleCsv(text) {
  const table = parseCsv(text);
  if (table.length < 2) return [];
  const head = table[0].map((h) => h.trim().toLowerCase());
  const col = (...names) => names.map((n) => head.indexOf(n)).find((i) => i >= 0) ?? -1;

  const iTrack = col('song name', 'track description', 'title', 'content name');
  const iArtist = col('artist name', 'artist');
  const iAlbum = col('album name', 'container name', 'album');
  const iTime = col('event end timestamp', 'event start timestamp', 'event received timestamp', 'date played');
  const iMs = col('play duration milliseconds', 'media duration in milliseconds');
  const iFullMs = col('media duration in milliseconds');

  const out = [];
  for (let r = 1; r < table.length; r += 1) {
    const line = table[r];
    let track = iTrack >= 0 ? (line[iTrack] || '').trim() : '';
    let artist = iArtist >= 0 ? (line[iArtist] || '').trim() : '';
    // "Apple Music - Play History Daily Tracks.csv" packs "Artist - Track" into Track Description
    if (!artist && track.includes(' - ')) {
      const idx = track.indexOf(' - ');
      artist = track.slice(0, idx).trim();
      track = track.slice(idx + 3).trim();
    }
    const rawTime = iTime >= 0 ? (line[iTime] || '').trim() : '';
    if (!track || !artist || !rawTime) continue;

    // Handle YYYYMMDD dates (from Daily Tracks CSV) or ISO timestamps
    const iso = /^\d{8}$/.test(rawTime)
      ? `${rawTime.slice(0, 4)}-${rawTime.slice(4, 6)}-${rawTime.slice(6, 8)}T12:00:00.000Z`
      : rawTime;
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) continue;

    const ms = iMs >= 0 ? Number(line[iMs]) : 210000;
    if (Number.isFinite(ms) && ms > 0 && ms < 30000) continue; // enforce 30s rule
    const fullMs = iFullMs >= 0 ? Number(line[iFullMs]) : null;

    out.push({
      played_at: d.toISOString(),
      track,
      artist,
      album: iAlbum >= 0 ? (line[iAlbum] || '').trim() || null : null,
      ms_played: Number.isFinite(ms) && ms >= 30000 ? Math.round(ms) : 210000,
      track_ms: Number.isFinite(fullMs) && fullMs > 0 ? Math.round(fullMs) : null,
    });
  }
  return out;
}

function parseScrobbleExport(text, filename) {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const out = [];

  // ListenBrainz JSON / JSONL or Last.fm JSON
  if (/\.jsonl?$/i.test(filename) || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const items = [];
    if (trimmed.startsWith('[')) {
      const arr = JSON.parse(trimmed);
      if (Array.isArray(arr)) items.push(...arr);
    } else {
      for (const line of trimmed.split(/\r?\n/)) {
        if (!line.trim()) continue;
        try { items.push(JSON.parse(line)); } catch {}
      }
    }
    for (const it of items) {
      const meta = it.track_metadata ?? it;
      const track = String(meta.track_name ?? it.track ?? it.name ?? '').trim();
      const artist = String(meta.artist_name ?? it.artist?.['#text'] ?? it.artist?.name ?? it.artist ?? '').trim();
      const album = String(meta.release_name ?? it.album?.['#text'] ?? it.album ?? '').trim() || null;
      const ts = it.listened_at ?? it.uts ?? it.date?.uts ?? it.timestamp ?? it.played_at;
      if (!track || !artist || !ts) continue;
      const d = typeof ts === 'number' || /^\d{9,10}$/.test(String(ts))
        ? new Date(Number(ts) * 1000)
        : new Date(ts);
      if (Number.isNaN(d.getTime())) continue;
      const dur = meta.additional_info?.duration_ms ?? (meta.additional_info?.duration ? meta.additional_info.duration * 1000 : null);
      out.push({
        played_at: d.toISOString(),
        track,
        artist,
        album,
        ms_played: Number.isFinite(Number(dur)) && Number(dur) >= 30000 ? Math.round(Number(dur)) : 210000,
      });
    }
    return out;
  }

  // Last.fm CSV export (uts,utc_time,artist,artist_mbid,album,album_mbid,track,track_mbid OR artist,album,track,date)
  const table = parseCsv(text);
  if (table.length < 2) return [];
  const firstLower = table[0].map((c) => c.trim().toLowerCase());
  const hasHeader = firstLower.some((c) => ['artist', 'track', 'uts', 'utc_time', 'date'].includes(c));
  const startRow = hasHeader ? 1 : 0;
  const idx = (names, fallback) => {
    if (!hasHeader) return fallback;
    const hit = names.map((n) => firstLower.indexOf(n)).find((i) => i >= 0);
    return hit ?? fallback;
  };
  const iArtist = idx(['artist', 'artist_name'], 0);
  const iAlbum = idx(['album', 'release_name'], 1);
  const iTrack = idx(['track', 'track_name', 'song'], 2);
  const iTime = idx(['uts', 'utc_time', 'date', 'timestamp', 'played_at'], 3);

  for (let r = startRow; r < table.length; r += 1) {
    const line = table[r];
    const artist = (line[iArtist] || '').trim();
    const track = (line[iTrack] || '').trim();
    const album = iAlbum >= 0 ? (line[iAlbum] || '').trim() || null : null;
    const rawTime = (line[iTime] || '').trim();
    if (!artist || !track || !rawTime) continue;
    const d = /^\d{9,10}$/.test(rawTime) ? new Date(Number(rawTime) * 1000) : new Date(rawTime);
    if (Number.isNaN(d.getTime())) continue;
    out.push({ played_at: d.toISOString(), track, artist, album, ms_played: 210000 });
  }
  return out;
}

export default function ImportForm() {
  const [platform, setPlatform] = useState('spotify');
  const [status, setStatus] = useState('idle');   // idle | working | done | error
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState('');
  const [plainYouTube, setPlainYouTube] = useState(false);

  async function send(batch, source) {
    const res = await fetch('/api/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ batch, source }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || res.status);
    return json.inserted ?? 0;
  }

  async function uploadBatches(rows, source, label = '') {
    let total = 0;
    for (let i = 0; i < rows.length; i += BATCH) {
      const batch = rows.slice(i, i + BATCH);
      setMessage(`${label}올리는 중… ${(i + batch.length).toLocaleString()} / ${rows.length.toLocaleString()}`);
      total += await send(batch, source);
      setProgress(Math.round(((i + batch.length) / rows.length) * 100));
    }
    return total;
  }

  async function handleSpotify(event) {
    const files = [...event.target.files].filter((f) => f.name.endsWith('.json'));
    event.target.value = '';
    if (!files.length) {
      setStatus('error');
      setMessage('.json 파일을 선택해 주세요. zip은 먼저 풀어야 합니다.');
      return;
    }

    setStatus('working');
    setProgress(0);
    setMessage('파일을 읽는 중…');

    let all = [];
    for (const file of files) {
      try {
        const parsed = JSON.parse(await file.text());
        if (!Array.isArray(parsed)) throw new Error('array 아님');
        all = all.concat(parsed);
      } catch {
        setStatus('error');
        setMessage(`${file.name} 을 읽지 못했습니다. Spotify 확장 스트리밍 기록 파일인지 확인해 주세요.`);
        return;
      }
    }

    const music = all.filter((r) => r.master_metadata_track_name && r.ts);
    if (!music.length) {
      setStatus('error');
      setMessage('음악 재생 기록이 없는 파일입니다. Streaming_History_Audio 로 시작하는 파일을 올려 주세요.');
      return;
    }

    try {
      const total = await uploadBatches(music, 'spotify');
      setStatus('done');
      setMessage(`Spotify 기록 ${total.toLocaleString()}건을 합쳤습니다. (중복 기록 자동 제외)`);
    } catch (e) {
      setStatus('error');
      setMessage(`업로드가 중단됐습니다: ${e.message}. 다시 올리면 이어서 진행됩니다.`);
    }
  }

  async function handleApple(event) {
    const files = [...event.target.files].filter((f) => /\.csv$/i.test(f.name));
    event.target.value = '';
    if (!files.length) {
      setStatus('error');
      setMessage('.csv 파일을 선택해 주세요. Apple 데이터 zip을 먼저 풀어야 합니다.');
      return;
    }

    setStatus('working');
    setProgress(0);
    setMessage('Apple Music CSV를 읽는 중…');

    let rows = [];
    for (const file of files) {
      rows = rows.concat(parseAppleCsv(await file.text()));
    }
    if (!rows.length) {
      setStatus('error');
      setMessage('재생 기록을 찾지 못했습니다. Apple Music Play Activity.csv 파일인지 확인해 주세요.');
      return;
    }

    try {
      const total = await uploadBatches(rows, 'apple', 'Apple Music ');
      setStatus('done');
      setProgress(100);
      setMessage(`Apple Music 기록 ${total.toLocaleString()}건을 합쳤습니다. (30초 미만 스킵 및 중복 제외)`);
    } catch (e) {
      setStatus('error');
      setMessage(`업로드가 중단됐습니다: ${e.message}`);
    }
  }

  async function handleScrobbleFile(event) {
    const files = [...event.target.files];
    event.target.value = '';
    if (!files.length) return;

    setStatus('working');
    setProgress(0);
    setMessage('파일을 읽는 중…');

    let rows = [];
    try {
      for (const file of files) {
        rows = rows.concat(parseScrobbleExport(await file.text(), file.name));
      }
    } catch {
      setStatus('error');
      setMessage('파일 형식을 읽지 못했습니다. Last.fm CSV 또는 ListenBrainz JSON/JSONL 파일인지 확인해 주세요.');
      return;
    }

    if (!rows.length) {
      setStatus('error');
      setMessage('곡·가수·시각이 포함된 재생 기록을 찾지 못했습니다.');
      return;
    }

    try {
      const total = await uploadBatches(rows, 'listenbrainz');
      setStatus('done');
      setProgress(100);
      setMessage(`스크로블 기록 ${total.toLocaleString()}건을 합쳤습니다.`);
    } catch (e) {
      setStatus('error');
      setMessage(`업로드가 중단됐습니다: ${e.message}`);
    }
  }

  async function handleYouTube(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const isJson = /\.json$/i.test(file.name);
    if (!isJson && !/\.html?$/i.test(file.name)) {
      setStatus('error');
      setMessage('watch-history.html 또는 watch-history.json 파일을 선택해 주세요. zip은 먼저 풀어야 합니다.');
      return;
    }

    setStatus('working');
    setProgress(0);
    setMessage('파일을 읽는 중…');

    if (isJson) return handleYouTubeJson(file);

    const stats = blankStats();
    const opts = { includePlainYouTube: plainYouTube, stats };
    const reader = file.stream().getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let pending = [];
    let read = 0;
    let total = 0;
    let found = 0;

    const drain = async (force) => {
      while (pending.length >= BATCH || (force && pending.length)) {
        const batch = pending.slice(0, BATCH);
        pending = pending.slice(BATCH);
        total += await send(batch, 'youtube');
      }
    };

    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        read += value.byteLength;
        buffer += decoder.decode(value, { stream: true });

        const { rows, remainder } = consume(buffer, opts);
        buffer = remainder;
        pending.push(...rows);
        found += rows.length;

        await drain(false);
        setProgress(Math.round((read / file.size) * 100));
        setMessage(`읽는 중… ${found.toLocaleString()}건 발견 · ${Math.round((read / file.size) * 100)}%`);
      }

      buffer += decoder.decode();
      const last = consume(buffer, opts);
      pending.push(...last.rows, ...flush(last.remainder, opts));
      await drain(true);

      setMessage('재생 시간 계산 중…');
      await fetch('/api/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: 'youtube', finalize: true }),
      });
    } catch (e) {
      setStatus('error');
      setMessage(`업로드가 중단됐습니다: ${e.message}. 다시 올리면 이어서 진행됩니다.`);
      return;
    }

    if (!total && !found) {
      setStatus('error');
      setMessage(
        stats.cells === 0
          ? '이 파일에서 활동 기록을 찾지 못했습니다. Takeout의 watch-history.html이 맞는지 확인해 주세요.'
          : `기록 ${stats.cells.toLocaleString()}개를 읽었지만 넣을 수 있는 음악이 없습니다. ` +
            (stats.product === stats.cells
              ? '위의 “일반 YouTube 영상도 포함”을 켜고 다시 시도해 보세요.'
              : '')
      );
      return;
    }

    setStatus('done');
    setProgress(100);
    setMessage(`YouTube 기록 ${total.toLocaleString()}건을 합쳤습니다.`);
  }

  async function handleYouTubeJson(file) {
    let entries;
    try {
      entries = JSON.parse(await file.text());
    } catch {
      setStatus('error');
      setMessage(`${file.name} 을 읽지 못했습니다. Takeout의 watch-history.json이 맞는지 확인해 주세요.`);
      return;
    }

    const { rows, stats } = parseJson(entries, { includePlainYouTube: plainYouTube });
    if (!rows.length) {
      setStatus('error');
      setMessage(`기록 ${stats.cells.toLocaleString()}개를 읽었지만 넣을 수 있는 음악이 없습니다.`);
      return;
    }

    try {
      const total = await uploadBatches(rows, 'youtube', 'YouTube ');
      setMessage('재생 시간 계산 중…');
      await fetch('/api/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: 'youtube', finalize: true }),
      });
      setStatus('done');
      setProgress(100);
      setMessage(`YouTube 기록 ${total.toLocaleString()}건을 합쳤습니다. (중복 제외)`);
    } catch (e) {
      setStatus('error');
      setMessage(`업로드가 중단됐습니다: ${e.message}`);
    }
  }

  const busy = status === 'working';

  return (
    <div className="wrap">
      <nav className="nav">
        <a className="pill" href="/">← 홈</a>
        <a className="pill" href="/connect" style={{ marginLeft: 8 }}>실시간 연동 설정</a>
      </nav>

      <header>
        <p className="eyebrow">과거 기록 불러오기</p>
        <h1>플랫폼별 기록 합치기</h1>
        <p className="note" style={{ marginTop: 6 }}>
          사용하던 음악 앱을 고르면 파일 받는 법과 업로드 창이 바로 나옵니다. 이미 있는 기록은 중복 없이 건너뜁니다.
        </p>
      </header>

      <div className="seg" role="tablist" aria-label="플랫폼 선택" style={{ marginBottom: 18 }}>
        {PLATFORMS.map((p) => (
          <button
            key={p.id}
            role="tab"
            aria-selected={platform === p.id}
            aria-pressed={platform === p.id}
            onClick={() => { setPlatform(p.id); setStatus('idle'); setMessage(''); }}
            disabled={busy}
          >
            {p.label}
          </button>
        ))}
      </div>

      {platform === 'spotify' && (
        <div className="panel">
          <h2>Spotify 확장 스트리밍 기록 (JSON)</h2>
          <p>
            <code>Streaming_History_Audio_*.json</code> 파일을 한 번에 여러 개 선택해 올리세요.
          </p>
          <input type="file" accept=".json,application/json" multiple onChange={handleSpotify} disabled={busy} />
          <div className="conn-guide">
            <h3>파일 받는 법</h3>
            <p>
              1. Spotify 개인정보 설정 → 데이터 다운로드에서 <b>확장 스트리밍 기록</b> 체크 후 신청<br />
              2. 이메일로 받은 zip 파일 압축 해제 → <code>Streaming_History_Audio_*.json</code> 파일 선택
            </p>
            <div className="btn-row" style={{ marginTop: 10 }}>
              <a className="btn ghost" href="https://www.spotify.com/account/privacy/" target="_blank" rel="noreferrer">Spotify 개인정보 설정 ↗</a>
            </div>
          </div>
        </div>
      )}

      {platform === 'apple' && (
        <div className="panel">
          <h2>Apple Music 재생 활동 기록 (CSV)</h2>
          <p>
            <code>Apple Music Play Activity.csv</code> (또는 <code>Play History Daily Tracks.csv</code>) 파일을 선택하세요. 30초 미만 스킵은 자동으로 제외됩니다.
          </p>
          <input type="file" accept=".csv,text/csv" multiple onChange={handleApple} disabled={busy} />
          <div className="conn-guide">
            <h3>파일 받는 법</h3>
            <p>
              1. <b>privacy.apple.com</b> 로그인 → <b>데이터 사본 요청</b><br />
              2. <b>Apple 미디어 서비스 정보</b>만 선택 후 요청 (보통 3~7일 소요)<br />
              3. 받은 zip 안의 <code>Apple Music Activity/Apple Music Play Activity.csv</code> 파일 선택
            </p>
            <div className="btn-row" style={{ marginTop: 10 }}>
              <a className="btn ghost" href="https://privacy.apple.com/" target="_blank" rel="noreferrer">Apple 개인정보 포털 ↗</a>
            </div>
          </div>
        </div>
      )}

      {platform === 'youtube' && (
        <div className="panel">
          <h2>YouTube Music 시청 기록 (HTML · JSON)</h2>
          <p>
            Google Takeout에서 받은 <code>시청 기록.html</code> / <code>watch-history.html</code> 또는 <code>.json</code> 파일을 올리세요. 수백 MB 파일도 브라우저에서 나눠 처리합니다.
          </p>
          <label className="check">
            <input type="checkbox" checked={plainYouTube} onChange={(e) => setPlainYouTube(e.target.checked)} disabled={busy} />
            일반 YouTube 영상도 포함 (기본은 YouTube Music만)
          </label>
          <input type="file" accept=".html,.htm,.json,text/html,application/json" onChange={handleYouTube} disabled={busy} />
          <div className="conn-guide">
            <h3>파일 받는 법</h3>
            <p>
              1. <b>takeout.google.com</b> → 모두 선택 해제 후 <b>YouTube 및 YouTube Music</b>만 체크<br />
              2. &ldquo;모든 YouTube 데이터 포함&rdquo; 클릭 → <b>기록</b>만 선택해 내보내기<br />
              3. 받은 zip 안의 <code>기록/시청 기록.html</code> (또는 <code>watch-history.json</code>) 선택
            </p>
            <div className="btn-row" style={{ marginTop: 10 }}>
              <a className="btn ghost" href="https://takeout.google.com/" target="_blank" rel="noreferrer">Google Takeout ↗</a>
            </div>
          </div>
        </div>
      )}

      {platform === 'scrobble' && (
        <div className="panel">
          <h2>Last.fm · ListenBrainz 백업 파일 (CSV · JSON)</h2>
          <p>
            Last.fm 내보내기 CSV 또는 ListenBrainz 백업 JSON / JSONL 파일을 선택하면 과거 스크로블이 그대로 들어옵니다.
          </p>
          <input type="file" accept=".csv,.json,.jsonl,text/csv,application/json" multiple onChange={handleScrobbleFile} disabled={busy} />
          <div className="conn-guide">
            <h3>지원 형식</h3>
            <p>
              · ListenBrainz 설정 → Export Listens (<code>.json</code> / <code>.jsonl</code>)<br />
              · Last.fm CSV 백업 (<code>artist, album, track, date/uts</code> 컬럼 포함)
            </p>
            <div className="btn-row" style={{ marginTop: 10 }}>
              <a className="btn ghost" href="https://listenbrainz.org/settings/export/" target="_blank" rel="noreferrer">ListenBrainz 내보내기 ↗</a>
            </div>
          </div>
        </div>
      )}

      {status !== 'idle' && (
        <div className="panel">
          {busy && <div className="bar"><div style={{ width: progress + '%' }} /></div>}
          <p className={status === 'error' ? 'err' : 'note'}>{message}</p>
          {status === 'done' && <a className="btn" href="/" style={{ marginTop: 12 }}>차트 보러 가기</a>}
        </div>
      )}

      <p className="foot">
        파일은 브라우저 안에서 직접 읽어 곡·가수·시각만 전송하며, IP 주소나 개인정보는 서버로 올라가지 않습니다.
      </p>
    </div>
  );
}
