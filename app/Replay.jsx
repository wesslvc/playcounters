'use client';

import Tops from './Tops';
import { topItems } from './topItems';
import { hiRes } from '@/lib/hires';
import { songPicker, pickMoodMatch } from '@/lib/storyMusic';
import { pointsForRank } from '@/lib/rank';

import { useEffect, useMemo, useState } from 'react';
import { artistLine, useCredits } from './useCredits';
import { useGenres, seedGenres } from './useGenres';
import { useCovers, coverOf } from './useCovers';
import { familyLabel } from '@/lib/genre';
import { Seg, Section, Cover, Stat, Delta, Count, dayLabel } from './ui';
import { shareCard } from './share';
import YearReplay from './YearReplay';
import Stories, { useStoryView, SK, SH, SSub } from './Stories';
import { platformStats, PlatformShare, PlatformTrail, platformLine, Tower, towerDur, CoverStrip, GlobeFlight } from './ReplayExtras';
import { Mark, MARKS } from './Sources';

const KST = 9 * 3600e3;
const Q_MONTHS = { 1: '1–3월', 2: '4–6월', 3: '7–9월', 4: '10–12월' };

/** Every quarter that holds plays, newest first, from the calendar. */
function quartersOf(calendar) {
  const m = new Map();
  for (const c of calendar ?? []) {
    const y = Number(c.day.slice(0, 4));
    const q = Math.ceil(Number(c.day.slice(5, 7)) / 3);
    const k = `${y}-${q}`;
    m.set(k, { y, q, plays: (m.get(k)?.plays ?? 0) + Number(c.plays) });
  }
  return [...m.values()].sort((a, b) => b.y - a.y || b.q - a.q);
}

const target = (r) => ({ artist: r.artist, track: r.track ?? null, artist_key: r.artist_key, track_key: r.track_key ?? null });

/**
 * Save the top songs as a Spotify playlist, or copy them as text for any
 * other service. The playlist needs a permission older logins don't have;
 * the server says so and the button turns into a reconnect.
 */
export function Export({ tracks, name, description }) {
  const [n, setN] = useState(25);
  const [state, setState] = useState(null);
  const pick = tracks.slice(0, n);

  async function save() {
    setState({ busy: true });
    try {
      const res = await fetch('/api/playlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          description: `${description} ${pick.length}곡 · playcounters`,
          items: pick.map((t) => ({ artist: t.artist, track: t.track })),
        }),
      });
      const j = await res.json();
      if (j.reauth) return setState({ reauth: true });
      if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
      setState({ done: j });
    } catch (e) {
      setState({ error: e.message });
    }
  }

  async function copy() {
    const text = pick.map((t, i) => `${i + 1}. ${t.track} — ${artistLine(t)}`).join('\n');
    try {
      await navigator.clipboard.writeText(`${name}\n\n${text}`);
      setState({ copied: true });
    } catch {
      setState({ error: '복사하지 못했습니다.' });
    }
  }

  return (
    <div className="export">
      <div className="export-row">
        <Seg size="sm" label="곡 수" options={[[25, '25곡'], [50, '50곡'], [100, '100곡']]} value={n}
             onChange={(v) => { setN(v); setState(null); }} />
        <div className="export-btns">
          <button className="btn" onClick={save} disabled={state?.busy || !pick.length}>
            {state?.busy ? '만드는 중…' : 'Spotify에 저장'}
          </button>
          <button className="btn ghost" onClick={copy} disabled={!pick.length}>목록 복사</button>
        </div>
      </div>
      {state?.done && (
        <p className="export-msg">
          {state.done.added}곡 저장됨 ·{' '}
          <a href={state.done.url} target="_blank" rel="noreferrer">Spotify에서 열기</a>
          {state.done.missing?.length > 0 && <span> · {state.done.missing.length}곡 못 찾음</span>}
        </p>
      )}
      {state?.reauth && (
        <p className="export-msg">
          권한이 필요해요 · <a href="/api/auth/login">Spotify 다시 연결</a>
        </p>
      )}
      {state?.copied && <p className="export-msg">{pick.length}곡 복사됨</p>}
      {state?.error && <p className="export-msg err">{state.error}</p>}
    </div>
  );
}

/** One quarter as story cards. */
function QuarterStories({ data, tracks, artists, songCovers, artistCovers, genres, estimate, topGenre, onSelect, head, onClose }) {
  const s = data.summary;
  const no1 = tracks[0];
  const a1 = artists[0];
  const img = (t) => coverOf(songCovers, 'tracks', t);
  const aImg = (a) => coverOf(artistCovers, 'artists', a);
  const n = (v) => Number(v).toLocaleString();
  const label = `${data.year} Q${data.q}`;
  const pstats = platformStats(data.sources, data.sourceDays);
  const main = pstats.shares[0];
  const pname = (k) => MARKS.find((x) => x[0] === k)?.[1] ?? k;
  const rounds = data.months.filter((m) => m.top).map((m) => ({ yr: data.year, mo: m.month }));
  const row = (t, i) => (
    <li key={`${t.artist_key}-${t.track_key}`}>
      <button onClick={() => onSelect(target(t))}>
        <span className="st-rk">{i + 1}</span>
        <Cover src={img(t)} of={t} size={48} />
        <span><b>{t.track}</b><em>{artistLine(t)}</em></span>
        <span className="st-v">{n(t.plays)}회</span>
      </button>
    </li>
  );
  const share = () => shareCard({
    kicker: `Replay · ${label}`,
    title: no1?.track ?? label,
    sub: no1 ? `이번 분기의 노래 · ${artistLine(no1)}` : null,
    image: img(no1),
    stats: [[`${Math.round(s.minutes / 60).toLocaleString()}`, '시간'], [s.plays.toLocaleString(), '재생'], [s.tracks.toLocaleString(), '곡']],
    list: tracks.slice(0, 5).map((t, i) => ({ rank: i + 1, title: t.track, sub: t.artist, value: `${n(t.plays)}회`, image: img(t) })),
    foot: `${data.year}년 ${Q_MONTHS[data.q]} 재생 기록`,
  }, `replay-${data.year}-q${data.q}`);
  // every song once, no artist more than twice; the top song only on its own card
  const moodOf = (t) => genres?.[t.artist]?.family ?? null;
  const { pickExact } = songPicker(tracks, { seed: data.year * 10 + data.q, to: 30, moodOf });
  const byArtist = (a) => (a ? tracks.filter((t) => t.artist_key === a.artist_key) : []);
  const music = {};
  // each lead is a song the card itself shows
  music.intro = pickExact(no1); // the top song, its card and the top list
  music.artist = pickExact(byArtist(a1).slice(0, 8));
  music.new = pickExact(data.debuts.top.slice(0, 3));
  music.albums = pickExact(data.albums.slice(0, 1).flatMap((al) => tracks.filter((t) => t.artist_key === al.artist_key && t.album === al.album)));
  music.months = pickExact([...data.months].reverse().map((m) => m.top));
  // the season standings by points, for the tower
  const rt = data.rounds?.tracks ?? [];
  const standing = (() => { const m = new Map(); for (const r of rt) { const k = `${r.artist_key}\u0000${r.track_key}`; const v = m.get(k) ?? { r, pts: 0 }; v.pts += pointsForRank(r.place); m.set(k, v); } return [...m.values()].sort((x, y) => y.pts - x.pts).map((v) => tracks.find((t) => t.artist_key === v.r.artist_key && t.track_key === v.r.track_key) ?? v.r); })();
  music.tower = pickExact(standing.slice(0, 3));
  const slides = [
    { key: 'intro', bg: img(no1), song: music.intro, node: (
      <>
        <SK>Replay · {data.year}년 {Q_MONTHS[data.q]}{data.live ? ' · 진행 중' : ''}</SK>
        <SH>{data.year} Q{data.q}</SH>
        <div className="st-fill">
          <p className="st-giant"><Count value={Math.round(s.minutes / 60)} /><small>시간</small></p>
          <SSub>석 달 동안 들은 음악</SSub>
          {main && <p className="st-meta st-plat"><Mark k={main.k} size={16} /> 주로 {pname(main.k)}에서 · {Math.round(main.share * 100)}%</p>}
          <CoverStrip rows={tracks.slice(0, 5)} pic={img} onSelect={onSelect} size={64} />
          {s.busiest && <p className="st-note">가장 많이 들은 날 {s.busiest.day.slice(5).replace('-', '/')} · {n(s.busiest.plays)}회 · 하루 평균 {Math.round(s.minutes / s.span)}분</p>}
        </div>
        <div className="st-stats">
          <div><b>{n(s.plays)}</b><span>재생</span></div>
          <div><b>{s.days}일</b><span>들은 날 / {s.span}일</span></div>
          <div><b>{n(s.tracks)}</b><span>곡</span></div>
          <div><b>{s.artists != null ? n(s.artists) : '—'}</b><span>가수</span></div>
        </div>
      </>
    ) },
    no1 && { key: 'song', bg: img(no1), node: (
      <>
        <SK>이번 분기의 노래</SK>
        <button className="st-hero-cover" onClick={() => onSelect(target(no1))}><Cover src={img(no1)} of={no1} size={300} /></button>
        <p className="st-title">{no1.track}</p>
        <p className="st-meta">{artistLine(no1)}</p>
        <div className="st-end st-stats">
          <div><b>{n(no1.plays)}회</b><span>재생</span></div>
          <div><b>{no1.days}일</b><span>이 노래를 들은 날</span></div>
          <div><b>{(no1.plays / Math.max(1, s.plays) * 100).toFixed(1)}%</b><span>분기 재생 중</span></div>
          <div><b>{(data.rounds?.tracks ?? []).filter((r) => r.yr === data.year && r.artist_key === no1.artist_key && r.track_key === no1.track_key).length}개월</b><span>월간 Top 10</span></div>
        </div>
      </>
    ) },
    { key: 'songs', bg: img(tracks[1]) ?? img(no1), node: (
      <>
        <SK>Top Songs</SK>
        <SH small>이번 분기 가장 많이 들은 노래</SH>
        <ol className="st-list">{tracks.slice(0, 5).map(row)}</ol>
        <div className="st-end"><Export tracks={tracks} name={`Replay ${label}`} description={`${data.year}년 ${data.q}분기 가장 많이 들은`} /></div>
      </>
    ) },
    a1 && { key: 'artist', photo: aImg(a1), bg: img(no1), song: music.artist, node: (
      <>
        <SK>이번 분기의 가수{topGenre ? ` · ${topGenre}` : ''}</SK>
        <div className="st-end">
          <button className="st-plain" onClick={() => onSelect(target(a1))}><p className="st-h">{a1.artist}</p></button>
          <p className="st-meta">{n(a1.plays)}회 · 전체 재생의 {Math.round((Number(a1.plays) / s.plays) * 100)}%</p>
          {byArtist(a1).length > 0 && (
            <ol className="st-list" style={{ marginTop: 14 }}>
              {byArtist(a1).slice(0, 3).map(row)}
            </ol>
          )}
        </div>
      </>
    ) },
    artists.length > 1 && { key: 'artists', bg: aImg(artists[1]), node: (
      <>
        <SK>Top Artists</SK>
        <SH small>이번 분기 가장 많이 들은 가수</SH>
        <div className="st-mosaic">
          {artists.slice(0, 5).map((a, i) => (
            <button key={a.artist_key} onClick={() => onSelect(target(a))}>
              {aImg(a) && <img src={hiRes(aImg(a))} alt="" />}
              <i>{i + 1}</i>
              <span><b>{a.artist}</b><em>{n(a.plays)}회</em></span>
            </button>
          ))}
        </div>
      </>
    ) },
    data.albums.length > 0 && { key: 'albums', bg: img(data.albums[0]), song: music.albums, node: (
      <>
        <SK>Top Albums</SK>
        <SH small>앨범으로 보면</SH>
        <ol className="st-list lg">
          {data.albums.map((a, i) => (
            <li key={`${a.artist_key}-${a.album}`}>
              <button onClick={() => onSelect(target(a))}>
                <span className="st-rk">{i + 1}</span>
                <Cover src={img(a)} of={a} size={60} />
                <span><b>{a.album}</b><em>{a.artist}</em></span>
                <span className="st-v">{n(a.plays)}회</span>
              </button>
            </li>
          ))}
        </ol>
      </>
    ) },
    { key: 'months', bg: img(data.months.find((m) => m.top)?.top), song: music.months, node: (
      <>
        <SK>Month by Month</SK>
        <SH small>달마다 1위</SH>
        <ol className="st-list lg">
          {data.months.map((m) => (
            <li key={m.month}>
              <button disabled={!m.top} onClick={() => m.top && onSelect(target(m.top))}>
                <span className="st-rk" style={{ fontSize: 13 }}>{m.month}월</span>
                <Cover src={m.top ? img(m.top) : null} of={m.top} size={60} />
                <span><b>{m.top?.track ?? '—'}</b><em>{m.top ? m.top.artist : '아직 기록 없음'}</em></span>
                <span className="st-v">{m.top ? `${n(m.top.plays)}회` : ''}</span>
              </button>
            </li>
          ))}
        </ol>
      </>
    ) },
    rounds.length > 1 && { key: 'tower', dur: towerDur(rounds.length), bg: img(no1), song: music.tower, node: (
      <>
        <SK>그랑프리 · 분기 순위</SK>
        <SH small>석 달, 세 라운드</SH>
        <div className="st-end"><Tower races={data.rounds.tracks} rounds={rounds} mode="tracks" pic={img} onSelect={onSelect} /></div>
      </>
    ) },
    pstats.shares.length > 0 && { key: 'platform', bg: img(no1), node: (
      <>
        <SK>주로 쓴 플랫폼</SK>
        <SH small>{pname(main.k)}에서<br />{Math.round(main.share * 100)}%를 들었어요</SH>
        <div className="st-fill"><PlatformShare stats={pstats} /></div>
        {Object.keys(pstats.span).length > 1 && (
          <div className="st-end">
            <SSub>{platformLine(pstats)} · 주 플랫폼 {pstats.switches}번 바뀜</SSub>
            <div style={{ marginTop: 12 }}><PlatformTrail stats={pstats} compact /></div>
          </div>
        )}
      </>
    ) },
    { key: 'new', bg: img(data.debuts.top[0]), song: music.new, node: (
      <>
        <SK>Discoveries</SK>
        <SH small>처음 들은 곡 {n(data.debuts.total)}개<br />처음 만난 가수 {n(data.debuts.artists)}명</SH>
        {s.busiest && <SSub>가장 많이 들은 날은 {dayLabel(s.busiest.day)} · {s.busiest.plays}회</SSub>}
        <ol className="st-list">
          {data.debuts.top.map((t, i) => (
            <li key={`${t.artist_key}-${t.track_key}`}>
              <button onClick={() => onSelect(target(t))}>
                <span className="st-rk">{i + 1}</span>
                <Cover src={img(t)} of={t} size={48} />
                <span><b>{t.track}</b><em>{t.artist}</em></span>
                <span className="st-v">{n(t.plays)}회</span>
              </button>
            </li>
          ))}
        </ol>
      </>
    ) },
    { key: 'outro', bg: img(no1), node: (
      <>
        <SK>Replay · {label}</SK>
        <SH small>{no1 ? `${no1.track}의 석 달` : label}</SH>
        <ol className="st-list">{tracks.slice(0, 5).map(row)}</ol>
        <div className="st-end">
          <button className="share-btn st-share" onClick={share}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3v10M6 7l4-4 4 4M4 12v4h12v-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
            이미지로 공유
          </button>
        </div>
      </>
    ) },
  ].filter(Boolean);
  // Fun Quarter Scale & Focus card
  const qMin = Number(s.minutes ?? 0);
  const qFlights = Math.max(1, Math.round(qMin / 140));
  const qMovies = Math.max(1, Math.round(qMin / 120));
  const qRepeat = (s.plays / Math.max(1, s.tracks)).toFixed(1);
  slides.push({
    key: 'scale',
    bg: img(no1),
    node: (
      <>
        <SK>이번 분기의 밀도</SK>
        <SH small>석 달 동안 흐른<br />{n(Math.round(qMin / 60))}시간의 기록</SH>
        <SSub>하루 평균 {Math.round(qMin / Math.max(1, s.span))}분 · 곡당 평균 {qRepeat}회 반복</SSub>
        <div className="st-fill">
          <GlobeFlight minutes={qMin} />
        </div>
        <div className="st-stats">
          <div><b>영화 {n(qMovies)}편</b><span>2시간 장편 영화 기준</span></div>
          <div><b>{s.busiest ? `${n(s.busiest.plays)}회` : `${s.days}일`}</b><span>{s.busiest ? `최다일 · ${dayLabel(s.busiest.day)}` : '들은 날'}</span></div>
        </div>
      </>
    ),
  });

  // Mood-coherent 3–4 card pacing: 4 smooth chapters across the quarter,
  // avoiding duplicates (e.g. #1 Artist plays their 2nd top track if #1 was already Quarter's #1 Song).
  const L = (...xs) => xs.flat().filter((x) => x?.track).map((t) => ({ artist: t.artist, track: t.track }));
  const usedQ = new Set();
  const qId = (x) => (x ? `${(x.artist_key ?? x.artist ?? '').toLowerCase()}\u0000${(x.track_key ?? x.track ?? '').toLowerCase()}` : '');
  const reserveQ = (x) => { if (x?.track) usedQ.add(qId(x)); return x?.track ? { artist: x.artist, track: x.track, mood: moodOf(x) } : null; };
  const pickQMood = (prevMood, ...cands) => {
    const chosen = pickMoodMatch(cands, { used: usedQ, idOf: qId, moodOf, prevMood, window: 6, fallback: no1 });
    return chosen ? { artist: chosen.artist, track: chosen.track, mood: moodOf(chosen) } : null;
  };

  const qNo1 = reserveQ(no1);
  const m1 = qNo1?.mood ?? moodOf(no1);
  const qArtist = pickQMood(
    m1,
    byArtist(a1),
    data.albums.slice(0, 3).flatMap((al) => tracks.filter((t) => t.artist_key === al.artist_key && t.album === al.album)),
    artists.slice(1, 5).flatMap((a) => byArtist(a).slice(0, 2)),
  );
  const m2 = qArtist?.mood ?? m1;
  const qRace = pickQMood(m2, standing.slice(0, 8), [...data.months].reverse().map((m) => m.top), tracks.slice(3, 15));
  const m3 = qRace?.mood ?? m2;
  const qClose = pickQMood(m1 ?? m3, data.debuts.top, tracks.slice(0, 8));

  const Q_ACTS = {
    // Act 1 (3 cards): Intro -> Scale -> #1 Song
    intro:    { chapter: '이번 분기의 노래', act: 'q-top',    song: qNo1,    songs: L(no1, tracks.slice(1, 5)) },
    scale:    { chapter: '이번 분기의 노래', act: 'q-top',    song: qNo1,    songs: L(no1, tracks.slice(1, 5)) },
    song:     { chapter: '이번 분기의 노래', act: 'q-top',    exact: true, song: qNo1, songs: L(no1) },
    // Act 2 (4 cards): Top Songs -> #1 Artist (2nd top song if #1 used) -> Top Artists -> Top Albums
    songs:    { chapter: '이번 분기의 노래', act: 'q-artist', song: qArtist, songs: L(qArtist, tracks.slice(1, 6)) },
    artist:   { chapter: '아티스트 · 앨범',  act: 'q-artist', song: qArtist, songs: L(qArtist, byArtist(a1)) },
    artists:  { chapter: '아티스트 · 앨범',  act: 'q-artist', song: qArtist, songs: L(qArtist, artists.slice(0, 6).flatMap((a) => byArtist(a).slice(0, 2))) },
    albums:   { chapter: '아티스트 · 앨범',  act: 'q-artist', song: qArtist, songs: L(qArtist, data.albums.slice(0, 5).flatMap((al) => tracks.filter((t) => t.artist_key === al.artist_key && t.album === al.album))) },
    // Act 3 (3 cards): Months -> GP Tower -> Platform
    months:   { chapter: '월간 그랑프리',    act: 'q-race',   song: qRace,   songs: L(qRace, [...data.months].reverse().map((m) => m.top)) },
    tower:    { chapter: '월간 그랑프리',    act: 'q-race',   song: qRace,   songs: L(qRace, standing.slice(0, 8)) },
    platform: { chapter: '월간 그랑프리',    act: 'q-race',   song: qRace,   songs: L(qRace, standing.slice(0, 8)) },
    // Act 4 (2 cards): Discoveries -> Outro
    new:      { chapter: '발견 · 요약',      act: 'q-close',  song: qClose,  songs: L(qClose, data.debuts.top) },
    outro:    { chapter: '발견 · 요약',      act: 'q-close',  song: qClose,  songs: L(qClose, tracks.slice(0, 8)) },
  };

  const ORDER = ['intro', 'scale', 'song', 'songs', 'artist', 'artists', 'albums', 'months', 'tower', 'platform', 'new', 'outro'];
  slides.sort((x, y) => (ORDER.indexOf(x.key) + 100) % 100 - (ORDER.indexOf(y.key) + 100) % 100);
  for (const sl of slides) {
    const m = Q_ACTS[sl.key];
    if (!m) continue;
    sl.chapter = m.chapter;
    sl.act = m.act;
    if (m.exact) sl.exact = true;
    if (m.keep) sl.keep = true;
    if (m.song) sl.song = m.song;
    if (m.songs?.length) sl.songs = m.songs;
  }
  return <Stories slides={slides} label={`Replay ${label}`} head={head} onClose={onClose} />;
}

/**
 * Replay, three months at a time: the quarter's top songs, artists and
 * albums, what was new in it, each month's number one — and the songs
 * ready to take away as a playlist.
 */
export default function Replay({ source, estimate, calendar, version, onSelect, onContext }) {
  const quarters = useMemo(() => quartersOf(calendar), [calendar]);
  // the year-end wrap of each year, ahead of its quarters
  const tabs = useMemo(() => {
    const out = [];
    for (const x of quarters) {
      if (!out.some((t) => t.y === x.y && t.q === 0)) out.push({ y: x.y, q: 0 });
      out.push(x);
    }
    return out;
  }, [quarters]);
  const [pick, setPick] = useState(null);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [shown, setShown] = useState(10);
  const [view, setView] = useStoryView('replay');
  // what's on screen, for the race radio: the quarter's songs
  useEffect(() => {
    if (!pick) return;
    const at = (y, m) => new Date(Date.UTC(y, m - 1, 1) - 9 * 3600e3).toISOString();
    if (!pick.q) {
      onContext?.({ view: 'replay', from: at(pick.y, 1), to: at(pick.y, 13), mode: 'tracks', label: `${pick.y} Replay` });
      return;
    }
    const m0 = (pick.q - 1) * 3 + 1;
    onContext?.({ view: 'replay', from: at(pick.y, m0), to: at(pick.y, m0 + 3), mode: 'tracks', label: `${pick.y} Q${pick.q}` });
  }, [pick, onContext]);

  useEffect(() => {
    if (!quarters.length || tabs.some((x) => pick && x.y === pick.y && x.q === pick.q)) return;
    // December onward, the year's wrap opens first; otherwise the latest quarter
    const kst = new Date(Date.now() + KST);
    const wrapTime = kst.getUTCMonth() === 11 || quarters[0].y < kst.getUTCFullYear();
    setPick(wrapTime ? { y: quarters[0].y, q: 0 } : quarters[0]);
  }, [quarters, tabs, pick]);

  useEffect(() => {
    if (!pick || !pick.q) return;
    const ctl = new AbortController();
    setData(null);
    setError(null);
    setShown(10);
    const qs = new URLSearchParams({ year: String(pick.y), q: String(pick.q), source });
    if (estimate) qs.set('estimate', '1');
    fetch(`/api/replay?${qs}`, { signal: ctl.signal })
      .then((r) => r.json())
      .then((j) => { if (j.error) throw new Error(j.error); seedGenres(j.genres); setData(j); })
      .catch((e) => { if (e.name !== 'AbortError') setError(e.message); });
    return () => ctl.abort();
  }, [pick, source, estimate, version]);

  const tracks = useMemo(() => data?.tracks ?? [], [data]);
  const artists = useMemo(() => data?.artists ?? [], [data]);
  const coverRows = useMemo(() => (data
    ? [...tracks.slice(0, shown), ...data.albums, ...data.months.map((m) => m.top).filter(Boolean), ...data.debuts.top, ...(data.rounds?.tracks ?? [])]
    : null), [data, tracks, shown]);
  const topArtists = useMemo(() => (data ? artists.slice(0, 10) : null), [data, artists]);
  const creditRows = useMemo(() => (data ? tracks.slice(0, 100) : null), [data, tracks]);
  const artistNames = useMemo(() => topArtists?.map((a) => a.artist) ?? null, [topArtists]);
  const songCovers = useCovers('tracks', coverRows);
  const artistCovers = useCovers('artists', topArtists);
  useCredits(creditRows);
  const genres = useGenres(artistNames);

  const topGenre = useMemo(() => {
    const by = new Map();
    for (const a of artists) {
      const f = genres[a.artist]?.family;
      if (!f || f === 'other') continue;
      by.set(f, (by.get(f) ?? 0) + Number(a.plays));
    }
    const best = [...by].sort((a, b) => b[1] - a[1])[0];
    return best ? familyLabel(best[0]) : null;
  }, [artists, genres]);

  if (!quarters.length) return <div className="skeleton"><i /><i /><i /></div>;

  const now = new Date(Date.now() + KST);
  const isLive = (x) => x.y === now.getUTCFullYear() && x.q === Math.ceil((now.getUTCMonth() + 1) / 3);
  const closeStory = () => setView('list');
  const periodHead = (
    <div className="story-periods" role="tablist" aria-label="기간">
      {tabs.map((x) => (
        <button key={`${x.y}-${x.q}`} aria-pressed={pick?.y === x.y && pick?.q === x.q} onClick={() => setPick(x)}>
          {x.q ? `${x.y} Q${x.q}` : `${x.y} Replay`}
        </button>
      ))}
    </div>
  );
  const s = data?.summary;
  const no1 = tracks[0];
  const heroImg = coverOf(songCovers, 'tracks', no1);
  const prevComplete = data && Object.keys(data.prevRank).length < 200;

  return (
    <section className="view replay">
      <div className="replay-toolbar">
        <div className="quarters" role="tablist" aria-label="분기">
          {tabs.map((x) => (
            <button key={`${x.y}-${x.q}`} role="tab" aria-selected={pick?.y === x.y && pick?.q === x.q}
                    className={x.q ? undefined : 'yr-tab'} onClick={() => setPick(x)}>
              <b>{x.q ? `${x.y} Q${x.q}` : `${x.y} Replay`}</b>
              <span>{x.q ? (isLive(x) ? '진행 중' : Q_MONTHS[x.q]) : '연말결산'}</span>
            </button>
          ))}
        </div>
        <div className="view-toggle">
          <button className="story-launch-btn" onClick={() => setView('story')}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 3l9 5-9 5z" fill="currentColor" /></svg>
            스토리로 감상
          </button>
        </div>
      </div>

      {pick && !pick.q && (
        <YearReplay year={pick.y} source={source} estimate={estimate} version={version} onSelect={onSelect} view={view}
                    storyHead={periodHead} onStoryClose={closeStory} onStoryOpen={() => setView('story')} />
      )}

      {pick?.q > 0 && view === 'story' && (data ? (
        <QuarterStories data={data} tracks={tracks} artists={artists} songCovers={songCovers} artistCovers={artistCovers} genres={genres}
                        estimate={estimate} topGenre={topGenre} onSelect={onSelect} head={periodHead} onClose={closeStory} />
      ) : !error && <Stories slides={[]} label={`${pick.y} Q${pick.q}`} head={periodHead} onClose={closeStory} />)}

      {pick?.q > 0 && error && <p className="err">{error}</p>}
      {pick?.q > 0 && !error && !data && <div className="skeleton tall"><i /><i /><i /></div>}

      {pick?.q > 0 && data && view === 'list' && (
        <>
          <div className="replay-bento">
            <div className="replay-hero">
              <Tops label="많이 들은 곡" onPick={(x) => onSelect(x.row)}
                    items={topItems(tracks, { mode: 'tracks', covers: songCovers, value: (r) => r.plays, text: (r) => `${Number(r.plays).toLocaleString()}회` })} />
              <div className="replay-in">
                <p className="replay-k">Replay · {data.year}년 {Q_MONTHS[data.q]}{data.live ? ' · 진행 중' : ''}</p>
                <h1>{data.year}<span> Q{data.q}</span></h1>
                <p className="replay-big">
                  <b><Count value={Math.round(s.minutes / 60)} /></b>시간
                </p>
                <div className="stats on-dark">
                  <Stat value={s.plays.toLocaleString()} label="재생" />
                  <Stat value={s.tracks.toLocaleString()} label="곡" />
                  <Stat value={s.artists?.toLocaleString() ?? '—'} label="가수" />
                  <Stat value={`${s.days}`} label={`들은 날 / ${s.span}일`} />
                </div>
                <div className="hero-action-row">
                  <button className="story-launch-btn on-dark" onClick={() => setView('story')}>
                    <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 3l9 5-9 5z" fill="currentColor" /></svg>
                    음악과 함께 스토리 보기
                  </button>
                  <button className="share-btn" onClick={() => shareCard({
                    kicker: `Replay · ${data.year} Q${data.q}`,
                    title: no1?.track ?? `${data.year} Q${data.q}`,
                    sub: no1 ? `이번 분기의 노래 · ${artistLine(no1)}` : null,
                    image: heroImg,
                    stats: [[`${Math.round(s.minutes / 60).toLocaleString()}`, '시간'], [s.plays.toLocaleString(), '재생'], [s.tracks.toLocaleString(), '곡']],
                    list: tracks.slice(0, 5).map((t, i) => ({ rank: i + 1, title: t.track, sub: t.artist, value: `${Number(t.plays).toLocaleString()}회`, image: coverOf(songCovers, 'tracks', t) })),
                    foot: `${data.year}년 ${Q_MONTHS[data.q]} 재생 기록`,
                  }, `replay-${data.year}-q${data.q}`)}>
                    <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3v10M6 7l4-4 4 4M4 12v4h12v-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
                    이미지로 공유
                  </button>
                </div>
              </div>
            </div>

            {no1 && (
              <button className="replay-no1 spot" onClick={() => onSelect(target(no1))}>
                {heroImg && <span className="spot-bg" aria-hidden="true" style={{ backgroundImage: `url(${heroImg})` }} />}
                <Cover src={heroImg} of={no1} size={168} />
                <span>
                  <em>이번 분기의 노래</em>
                  <b>{no1.track}</b>
                  <span>{artistLine(no1)}</span>
                  <i>{Number(no1.plays).toLocaleString()}회 · {no1.days}일</i>
                </span>
              </button>
            )}
          </div>

          <div className="replay-split">
            <div className="replay-col-main">
              <Section title="Top Songs" />
              <Export tracks={tracks} name={`Replay ${data.year} Q${data.q}`} description={`${data.year}년 ${data.q}분기 가장 많이 들은`} />
              <ol className="ranks">
                {tracks.slice(0, shown).map((t, i) => {
                  const before = data.prevRank[`${t.artist_key}\u0000${t.track_key}`];
                  const delta = before != null ? before - (i + 1) : prevComplete ? undefined : null;
                  return (
                    <li key={`${t.artist_key}-${t.track_key}`}>
                      <button className="row" onClick={() => onSelect(target(t))}>
                        <span className="rk" data-top={i < 3 || undefined}>{i + 1}</span>
                        <Cover src={coverOf(songCovers, 'tracks', t)} of={t} size={44} />
                        <span className="nm"><b>{t.track}</b><span>{artistLine(t)}</span></span>
                        <span className="val">{Number(t.plays).toLocaleString()}<small>회</small><Delta value={delta} /></span>
                      </button>
                    </li>
                  );
                })}
              </ol>
              {tracks.length > shown && (
                <div className="more">
                  <button className="btn ghost" onClick={() => setShown((n) => Math.min(n + 15, 100))}>더 보기</button>
                </div>
              )}

              {artists.length > 0 && (
                <>
                  <Section title="Top Artists" sub={topGenre} />
                  <div className="artist-grid">
                    {artists.slice(0, 10).map((a, i) => (
                      <button key={a.artist_key} className={i === 0 ? 'artist-tile first spot' : 'artist-tile'}
                              onClick={() => onSelect(target(a))}>
                        {i === 0 && coverOf(artistCovers, 'artists', a) && (
                          <span className="spot-bg" aria-hidden="true" style={{ backgroundImage: `url(${coverOf(artistCovers, 'artists', a)})` }} />
                        )}
                        <Cover src={coverOf(artistCovers, 'artists', a)} of={a} size={i === 0 ? 124 : 76} round />
                        <span className="artist-rk">{i + 1}</span>
                        {i === 0 ? (
                          <div className="artist-first-info">
                            <em className="artist-first-k">이번 분기의 가수</em>
                            <b>{a.artist}</b>
                            <span>{Number(a.plays).toLocaleString()}회</span>
                          </div>
                        ) : (
                          <>
                            <b>{a.artist}</b>
                            <span>{Number(a.plays).toLocaleString()}회</span>
                          </>
                        )}
                      </button>
                    ))}
                  </div>
                </>
              )}

              {data.albums.length > 0 && (
                <>
                  <Section title="Top Albums" />
                  <div className="album-row">
                    {data.albums.map((a, i) => (
                      <div key={`${a.artist_key}-${a.album}`} className="album">
                        <Cover src={coverOf(songCovers, 'tracks', a)} of={a} size={132} />
                        <span className="album-rk">{i + 1}</span>
                        <b>{a.album}</b>
                        <span>{a.artist} · {a.plays.toLocaleString()}회</span>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>

            <aside className="replay-col-side">
              <Section title="Month by Month" />
              <div className="months3">
                {data.months.map((m) => (
                  <button key={m.month} className="month-card" disabled={!m.top} onClick={() => m.top && onSelect(target(m.top))}>
                    <span className="month-k">{m.month}월</span>
                    <Cover src={m.top ? coverOf(songCovers, 'tracks', m.top) : null} of={m.top} size={64} />
                    <b>{m.top?.track ?? '—'}</b>
                    <span>{m.top ? `${m.top.artist} · ${Number(m.top.plays).toLocaleString()}회` : '아직 기록 없음'}</span>
                  </button>
                ))}
              </div>

              {data.rounds?.tracks?.length > 0 && data.months.filter((m) => m.top).length > 1 && (
                <>
                  <Section title="분기 그랑프리" sub="달마다 한 라운드 · 포인트 순위" />
                  <Tower races={data.rounds.tracks} rounds={data.months.filter((m) => m.top).map((m) => ({ yr: data.year, mo: m.month }))}
                         mode="tracks" pic={(r) => coverOf(songCovers, 'tracks', r)} onSelect={onSelect} />
                </>
              )}

              {data.sources?.length > 0 && (() => {
                const ps = platformStats(data.sources, data.sourceDays);
                return (
                  <>
                    <Section title="플랫폼" sub={platformLine(ps)} />
                    <div className="yr-taste">
                      <div className="yr-card"><PlatformShare stats={ps} /></div>
                      {Object.keys(ps.span).length > 1 && <div className="yr-card"><PlatformTrail stats={ps} /></div>}
                    </div>
                  </>
                );
              })()}

              <Section title="Discoveries" />
              <div className="discover">
                <div className="discover-big">
                  <Stat value={data.debuts.total.toLocaleString()} label="새로 들은 곡" />
                  <Stat value={data.debuts.artists.toLocaleString()} label="새로 만난 가수" />
                  {s.busiest && <Stat value={`${s.busiest.plays}회`} label="가장 많이 들은 날" sub={dayLabel(s.busiest.day)} />}
                </div>
                {data.debuts.top.length > 0 && (
                  <ol className="ranks compact">
                    {data.debuts.top.map((t, i) => (
                      <li key={`${t.artist_key}-${t.track_key}`}>
                        <button className="row" onClick={() => onSelect(target(t))}>
                          <span className="rk">{i + 1}</span>
                          <Cover src={coverOf(songCovers, 'tracks', t)} of={t} size={40} />
                          <span className="nm"><b>{t.track}</b><span>{t.artist} · {dayLabel(new Date(new Date(t.first_at).getTime() + KST).toISOString())} 처음</span></span>
                          <span className="val">{Number(t.plays).toLocaleString()}<small>회</small></span>
                        </button>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </aside>
          </div>
        </>
      )}
    </section>
  );
}
