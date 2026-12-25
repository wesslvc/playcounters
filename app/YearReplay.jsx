'use client';

import Art, { coverColor } from './Art';
import Tops from './Tops';
import { topItems } from './topItems';
import { hiRes } from '@/lib/hires';

import { useEffect, useMemo, useRef, useState } from 'react';
import { artistLine, useCredits } from './useCredits';
import { useGenres, seedGenres } from './useGenres';
import { useCovers, coverOf } from './useCovers';
import { familyLabel, artistColor } from '@/lib/genre';
import { Section, Cover, Stat, Count, dayLabel, shortDay } from './ui';
import { shareCard } from './share';
import { Export } from './Replay';
import Stories, { SK, SH, SSub } from './Stories';
import { platformStats, PlatformShare, PlatformTrail, platformLine, Tower, towerDur, MiniBars, CoverStrip, Chase, GlobeFlight } from './ReplayExtras';
import { Mark, MARKS } from './Sources';
import { songPicker, pickMoodMatch } from '../lib/storyMusic';
import { pointsForRank } from '@/lib/rank';
import { AWARD_GROUPS, gpRecords, formatValue } from '@/lib/awards';
import { loadCareer, loadRecords } from './data';

const KST = 9 * 3600e3;
const DOW = ['월', '화', '수', '목', '금', '토', '일'];
const target = (r) => ({ artist: r.artist, track: r.track ?? null, artist_key: r.artist_key, track_key: r.track_key ?? null });
const n = (v) => Number(v).toLocaleString();
const hours = (min) => Math.round(min / 60);

/**
 * A floating note for whatever the pointer (or finger) is on. Each chart
 * keeps its own, placed inside the chart's box.
 */
function useTip() {
  const box = useRef(null);
  const [tip, setTip] = useState(null);
  const show = (e, body) => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    const p = e.touches?.[0] ?? e;
    setTip({ x: p.clientX - r.left, y: p.clientY - r.top, w: r.width, body });
  };
  const hide = () => setTip(null);
  const node = tip && (
    <div className="yr-tip" style={{ left: Math.min(Math.max(tip.x, 70), tip.w - 70), top: tip.y }}>{tip.body}</div>
  );
  return { box, show, hide, node };
}

/** Hours per month, the busiest month named. */
function MonthBars({ months, live }) {
  const t = useTip();
  const max = Math.max(1, ...months.map((m) => m.minutes));
  const peak = months.reduce((a, b) => (b.minutes > a.minutes ? b : a), months[0]);
  const nowM = new Date(Date.now() + KST).getUTCMonth() + 1;
  return (
    <div className="yr-card">
      <p className="yr-lede"><b>{peak.month}월</b>에 가장 많이 들었어요 · {n(hours(peak.minutes))}시간</p>
      <div className="yr-months" ref={t.box} onMouseLeave={t.hide} data-interactive>
        {months.map((m) => (
          <div key={m.month} className="yr-mcol"
               onMouseMove={(e) => t.show(e, <><b>{m.month}월</b>{n(hours(m.minutes))}시간 · {n(m.plays)}회 · {m.days}일</>)}
               onTouchStart={(e) => t.show(e, <><b>{m.month}월</b>{n(hours(m.minutes))}시간 · {n(m.plays)}회 · {m.days}일</>)}>
            {m.minutes > 0 && <em>{n(hours(m.minutes))}</em>}
            <span className="yr-mbar" data-peak={m.month === peak.month || undefined}
                  data-future={live && m.month > nowM ? true : undefined}
                  style={{ height: `${Math.max(m.minutes ? 2 : 0, (m.minutes / max) * 100)}%` }} />
            <i>{m.month}</i>
          </div>
        ))}
        {t.node}
      </div>
    </div>
  );
}

/** Every day of the year in a grid: weeks across, Monday to Sunday down. */
function Heatmap({ year, days, vertical }) {
  const t = useTip();
  const by = useMemo(() => new Map(days.map((d) => [d.day, d])), [days]);
  const start = Date.UTC(year, 0, 1);
  const lead = (new Date(start).getUTCDay() + 6) % 7;
  const len = Math.round((Date.UTC(year + 1, 0, 1) - start) / 864e5);
  const sorted = days.map((d) => d.plays).sort((a, b) => a - b);
  const q = (p) => sorted[Math.floor((sorted.length - 1) * p)] ?? 0;
  const cuts = [q(0.25), q(0.5), q(0.75), q(0.93)];
  const level = (v) => (!v ? 0 : 1 + cuts.filter((c) => v > c).length);
  const cells = [];
  for (let i = 0; i < len; i += 1) {
    const day = new Date(start + i * 864e5).toISOString().slice(0, 10);
    const d = by.get(day);
    const k = i + lead;
    cells.push({ day, d, col: Math.floor(k / 7), row: k % 7 });
  }
  const cols = Math.ceil((len + lead) / 7);
  const monthCols = Array.from({ length: 12 }, (_, m) => {
    const i = Math.round((Date.UTC(year, m, 1) - start) / 864e5);
    return { m: m + 1, col: Math.floor((i + lead) / 7) };
  });
  const S = 11; const G = 3;
  const tipOf = (c) => <><b>{dayLabel(c.day)}</b>{c.d ? `${n(c.d.plays)}회 · ${n(Math.round(c.d.minutes))}분` : '안 들음'}</>;
  if (vertical) {
    // one row per month, the days across: the shape a tall card can hold
    const V = 9; const VG = 2.4; const X = 24; const RS = V + VG + 8;
    return (
      <div className="yr-card">
        <div className="yr-heat yr-heat-v" ref={t.box} onMouseLeave={t.hide} data-interactive>
          <svg viewBox={`0 0 ${X + 31 * (V + VG)} ${12 + 12 * RS}`} role="img" aria-label={`${year}년 날마다 들은 양`}>
            {[1, 10, 20, 31].map((d) => <text key={d} x={X + (d - 1) * (V + VG) + V / 2} y={8} className="yr-heat-m mid">{d}</text>)}
            {Array.from({ length: 12 }, (_, m) => <text key={m} x={0} y={12 + m * RS + 7.6} className="yr-heat-m">{m + 1}월</text>)}
            {cells.map((c) => {
              const m = Number(c.day.slice(5, 7)) - 1;
              const d = Number(c.day.slice(8, 10)) - 1;
              return (
                <rect key={c.day} x={X + d * (V + VG)} y={12 + m * RS} width={V} height={V} rx={2}
                      className={`yr-l${level(c.d?.plays)}`}
                      onMouseMove={(e) => t.show(e, tipOf(c))} onTouchStart={(e) => t.show(e, tipOf(c))} />
              );
            })}
          </svg>
          {t.node}
        </div>
        <div className="yr-heat-key" aria-hidden="true">
          <span>적게</span>{[0, 1, 2, 3, 4, 5].map((l) => <i key={l} className={`yr-l${l}`} />)}<span>많이</span>
        </div>
      </div>
    );
  }
  return (
    <div className="yr-card">
      <div className="yr-heat" ref={t.box} onMouseLeave={t.hide}>
        <svg viewBox={`0 0 ${22 + cols * (S + G)} ${16 + 7 * (S + G)}`} role="img" aria-label={`${year}년 날마다 들은 양`}>
          {monthCols.map(({ m, col }) => (
            <text key={m} x={22 + col * (S + G)} y={10} className="yr-heat-m">{m}월</text>
          ))}
          {[0, 2, 4].map((r) => <text key={r} x={0} y={16 + r * (S + G) + 9} className="yr-heat-m">{DOW[r]}</text>)}
          {cells.map((c) => (
            <rect key={c.day} x={22 + c.col * (S + G)} y={16 + c.row * (S + G)} width={S} height={S} rx={2.5}
                  className={`yr-l${level(c.d?.plays)}`}
                  onMouseMove={(e) => t.show(e, tipOf(c))}
                  onTouchStart={(e) => t.show(e, tipOf(c))} />
          ))}
        </svg>
        {t.node}
      </div>
      <div className="yr-heat-key" aria-hidden="true">
        <span>적게</span>{[0, 1, 2, 3, 4, 5].map((l) => <i key={l} className={`yr-l${l}`} />)}<span>많이</span>
      </div>
    </div>
  );
}

/** The day as a clock face: plays in each hour, and the week under it. */
function Clock({ clock }) {
  const t = useTip();
  const hrs = Array(24).fill(0);
  const dows = Array(7).fill(0);
  for (const [dow, hr, plays] of clock.grid ?? []) { hrs[hr] += Number(plays); dows[dow - 1] += Number(plays); }
  const total = hrs.reduce((a, b) => a + b, 0);
  if (!total) return null;
  const maxH = Math.max(...hrs);
  const maxD = Math.max(...dows);
  const peakH = hrs.indexOf(maxH);
  const peakD = dows.indexOf(maxD);
  const night = [22, 23, 0, 1, 2, 3, 4].reduce((s, h) => s + hrs[h], 0) / total;
  const morning = [5, 6, 7, 8, 9, 10, 11].reduce((s, h) => s + hrs[h], 0) / total;
  const kind = night > 0.3 ? '올빼미형' : morning > 0.33 ? '아침형' : '낮에 듣는 편';
  const tops = new Map((clock.tops ?? []).map((x) => [x.hour, x]));
  const C = 120; const R0 = 46; const R1 = 112;
  const arc = (h, v) => {
    const r = R0 + (R1 - R0) * (v / maxH);
    const a0 = ((h / 24) * 360 - 90 + 1.6) * (Math.PI / 180);
    const a1 = (((h + 1) / 24) * 360 - 90 - 1.6) * (Math.PI / 180);
    const p = (rad, a) => `${C + rad * Math.cos(a)} ${C + rad * Math.sin(a)}`;
    return `M${p(R0, a0)} L${p(r, a0)} A${r} ${r} 0 0 1 ${p(r, a1)} L${p(R0, a1)} A${R0} ${R0} 0 0 0 ${p(R0, a0)}Z`;
  };
  const note = (h) => {
    const top = tops.get(h);
    return <><b>{h}시</b>{n(hrs[h])}회 ({Math.round((hrs[h] / total) * 100)}%){top ? <em>{top.track} — {top.artist}</em> : null}</>;
  };
  return (
    <div className="yr-card yr-clock-card">
      <div className="yr-clock" ref={t.box} onMouseLeave={t.hide} data-interactive>
        <svg viewBox="0 0 240 240" role="img" aria-label="시간대별 재생">
          <circle cx={C} cy={C} r={R1} className="yr-clock-ring" />
          {hrs.map((v, h) => (
            <path key={h} d={arc(h, Math.max(v, maxH * 0.015))} data-peak={h === peakH || undefined}
                  onMouseMove={(e) => t.show(e, note(h))} onTouchStart={(e) => t.show(e, note(h))} />
          ))}
          {[0, 6, 12, 18].map((h) => {
            const a = ((h / 24) * 360 - 90) * (Math.PI / 180);
            return <text key={h} x={C + 34 * Math.cos(a)} y={C + 34 * Math.sin(a) + 3.5} className="yr-clock-h">{h}</text>;
          })}
        </svg>
        {t.node}
      </div>
      <div className="yr-clock-side">
        <p className="yr-k">가장 많이 듣는 시간</p>
        <p className="yr-big">{peakH}시<small>–{(peakH + 1) % 24}시</small></p>
        <p className="yr-sub">{kind}{tops.get(peakH) ? ` · 이 시간의 노래 ${tops.get(peakH).track}` : ''}</p>
        <div className="yr-dows">
          {dows.map((v, i) => (
            <div key={i} className="yr-dow">
              <span><i style={{ height: `${(v / maxD) * 100}%` }} data-peak={i === peakD || undefined} /></span>
              <b>{DOW[i]}</b>
            </div>
          ))}
        </div>
        <p className="yr-sub">{DOW[peakD]}요일에 제일 많이 · 주말 {Math.round(((dows[5] + dows[6]) / total) * 100)}%</p>
      </div>
    </div>
  );
}

/** The year's five biggest artists through the twelve monthly races. */
function Bump({ runs, months, live, onSelect, narrow }) {
  const [on, setOn] = useState(null);
  const nowM = new Date(Date.now() + KST).getUTCMonth() + 1;
  const last = live ? nowM : 12;
  const W = narrow ? 400 : 640; const H = narrow ? 330 : 300; const L = 10; const Rr = narrow ? 104 : 128; const T = 18; const B = 28;
  const x = (i) => L + (i * (W - L - Rr)) / 11;
  const OUT = 11;
  const y = (p) => T + ((Math.min(p, OUT) - 1) * (H - T - B)) / (OUT - 1);
  if (!runs.length) return null;
  const ends = runs.map((r) => { const p = r.places[last - 1]; return { k: r.artist_key, y: y(p ? p.place : OUT) }; })
    .sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i += 1) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + (narrow ? 17 : 14));
  const labelY = new Map(ends.map((e) => [e.k, e.y]));
  return (
    <div className="yr-card yr-bump">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Top 5 가수의 달별 순위" data-interactive>
        {[1, 5, 10].map((p) => (
          <g key={p}><line x1={L} x2={x(11)} y1={y(p)} y2={y(p)} className="yr-grid" /><text x={x(11) + 8} y={y(p) + 3.5} className="yr-axis">{p}위</text></g>
        ))}
        <text x={x(11) + 8} y={y(OUT) + 3.5} className="yr-axis">밖</text>
        {months.map((m, i) => <text key={m.month} x={x(i)} y={H - 8} className="yr-axis mid">{m.month}</text>)}
        {runs.map((r) => {
          const pts = r.places.slice(0, last).map((p, i) => [x(i), y(p ? p.place : OUT), p]);
          const d = pts.map(([px, py], i) => `${i ? 'L' : 'M'}${px} ${py}`).join(' ');
          const dim = on && on !== r.artist_key;
          const end = pts[pts.length - 1];
          return (
            <g key={r.artist_key} className="yr-run" data-dim={dim || undefined}
               onMouseEnter={() => setOn(r.artist_key)} onMouseLeave={() => setOn(null)}
               onClick={() => onSelect(target(r))}>
              <path d={d} className="yr-run-hit" />
              <path d={d} stroke={`color-mix(in oklab, ${artistColor(r.artist)} 78%, var(--ink))`} className="yr-run-line" />
              {pts.map(([px, py, p], i) => (
                <circle key={i} cx={px} cy={py} r={p?.place === 1 ? 5.5 : 4} fill={`color-mix(in oklab, ${artistColor(r.artist)} 78%, var(--ink))`} className="yr-run-dot">
                  <title>{`${r.artist} · ${i + 1}월 ${p ? `${p.place}위 · ${p.plays}회` : 'Top 10 밖'}`}</title>
                </circle>
              ))}
              {end && <text x={W - Rr + (narrow ? 32 : 34)} y={labelY.get(r.artist_key) + 4} className="yr-run-name">{r.artist}</text>}
            </g>
          );
        })}
      </svg>
      <p className="yr-sub yr-bump-note">
        {runs.map((r) => ({ r, wins: r.places.filter((p) => p?.place === 1).length })).filter((x) => x.wins)
          .map((x) => `${x.r.artist} 1위 ${x.wins}번`).join(' · ') || '달마다 1위가 매번 달랐어요'}
      </p>
    </div>
  );
}

/** Artists by hours, bars to scale. */
function ArtistBars({ artists, covers, onSelect }) {
  const max = Math.max(1, ...artists.map((a) => Number(a.minutes)));
  return (
    <ol className="yr-abars">
      {artists.map((a, i) => (
        <li key={a.artist_key}>
          <button onClick={() => onSelect(target(a))}>
            <span className="yr-abars-rk">{i + 1}</span>
            <Cover src={coverOf(covers, 'artists', a)} of={a} size={36} round />
            <span className="yr-abars-main">
              <span className="yr-abars-top"><b>{a.artist}</b><em>{n(hours(Number(a.minutes)))}시간 · {n(a.plays)}회</em></span>
              <span className="yr-abars-bar"><i style={{ width: `${(Number(a.minutes) / max) * 100}%`, background: artistColor(a.artist) }} /></span>
            </span>
          </button>
        </li>
      ))}
    </ol>
  );
}

/** Genres by share of plays, from the year's top fifty artists. */
function genreRows(artists, genres) {
  {
    const by = new Map();
    let all = 0;
    for (const a of artists) {
      const f = genres[a.artist]?.family;
      if (!f) continue;
      all += Number(a.plays);
      by.set(f, (by.get(f) ?? 0) + Number(a.plays));
    }
    const list = [...by].filter(([f]) => f !== 'other').sort((a, b) => b[1] - a[1]).slice(0, 6)
      .map(([f, v]) => ({ label: familyLabel(f), share: v / all }));
    return list;
  }
}

function Genres({ rows }) {
  return (
    <div className="yr-genres">
      {rows.map((g, i) => (
        <div key={g.label} className="yr-genre">
          <span><b>{g.label}</b><em>{Math.round(g.share * 100)}%</em></span>
          <span className="yr-genre-bar"><i style={{ width: `${g.share * 100}%`, opacity: 1 - i * 0.12 }} /></span>
        </div>
      ))}
    </div>
  );
}

const pct = (a, b) => (b ? Math.round(((a - b) / b) * 100) : null);
const local = (at) => new Date(new Date(at).getTime() + KST).toISOString();

export default function YearReplay({ year, source, estimate, version, onSelect, view = 'list', storyHead, onStoryClose, onStoryOpen }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [shown, setShown] = useState(10);
  const [book, setBook] = useState(null);

  // the all-time record book, to find the records set this year
  useEffect(() => {
    let live = true;
    setBook(null);
    Promise.all([loadRecords(source, estimate).catch(() => null), loadCareer(source, estimate).catch(() => null)])
      .then(([r, c]) => live && setBook({ ...(r?.records ?? {}), ...(c ? gpRecords(c) : {}) }));
    return () => { live = false; };
  }, [source, estimate, version]);
  const feats = useMemo(() => {
    if (!book) return [];
    const lo = `${year}-01-01`; const hi = `${year + 1}-01-01`;
    const out = [];
    AWARD_GROUPS.forEach((g, gi) => g.items.forEach((def) => {
      const list = book[def.key];
      if (!Array.isArray(list) || def.roster || def.split) return;
      // the count milestones in between (100 → 1000, after 1000...) read flat in
      // a story; how fast a count was reached from the first play stays
      if ((g.key === 'club' || g.key === 'club100') && !/fastest/.test(def.key)) return;
      list.forEach((h, rank) => {
        const at = String(h.reached_at ?? h.to ?? h.from ?? '');
        if (at >= lo && at < hi) out.push({ def, group: g, h, rank: rank + 1, order: gi });
      });
    }));
    return out.sort((a, b) => a.rank - b.rank || a.order - b.order);
  }, [book, year]);

  useEffect(() => {
    const ctl = new AbortController();
    setData(null); setError(null); setShown(10);
    const qs = new URLSearchParams({ year: String(year), source });
    if (estimate) qs.set('estimate', '1');
    fetch(`/api/replay/year?${qs}`, { signal: ctl.signal })
      .then((r) => r.json())
      .then((j) => { if (j.error) throw new Error(j.error); seedGenres(j.genres); setData(j); })
      .catch((e) => { if (e.name !== 'AbortError') setError(e.message); });
    return () => ctl.abort();
  }, [year, source, estimate, version]);

  const tracks = useMemo(() => data?.tracks ?? [], [data]);
  const artists = useMemo(() => data?.artists ?? [], [data]);
  const coverRows = useMemo(() => (data ? [
    ...tracks.slice(0, Math.max(shown, 30)), ...data.albums,
    ...feats.filter((f) => f.h.track).map((f) => f.h),
    ...data.months.map((m) => m.top).filter(Boolean), ...data.debuts.top,
    ...[data.first, data.last].filter(Boolean),
    ...(data.rounds?.tracks ?? []),
  ] : null), [data, tracks, shown, feats]);
  const artistTop = useMemo(() => (data ? [...artists.slice(0, 10), ...new Map([...(data.rounds?.tracks ?? []), ...feats.filter((f) => !f.h.track).map((f) => f.h)].map((r) => [r.artist_key, { artist: r.artist, artist_key: r.artist_key }])).values()] : null), [data, artists, feats]);
  const pstats = useMemo(() => (data ? platformStats(data.sources, data.sourceDays) : null), [data]);
  const songCovers = useCovers('tracks', coverRows);
  const artistCovers = useCovers('artists', artistTop);
  useCredits(useMemo(() => (data ? tracks.slice(0, 100) : null), [data, tracks]));
  const genres = useGenres(useMemo(() => artists.map((a) => a.artist), [artists]));
  const genreList = useMemo(() => genreRows(artists, genres), [artists, genres]);

  if (error) return <p className="err">{error}</p>;
  if (!data) {
    return view === 'story'
      ? <Stories slides={[]} label={`${year} Replay`} head={storyHead} onClose={onStoryClose} />
      : <div className="skeleton tall"><i /><i /><i /></div>;
  }

  const s = data.summary;
  if (!s.plays) return <p className="empty">{year}년에는 아직 기록이 없어요.</p>;
  const no1 = tracks[0];
  const a1 = artists[0];
  const heroImg = coverOf(songCovers, 'tracks', no1);
  const a1Img = coverOf(artistCovers, 'artists', a1);
  const vs = s.prev ? pct(s.minutes, s.prev.minutes) : null;
  const perDay = Math.round(s.minutes / s.span);
  const a1Share = a1 ? Number(a1.plays) / s.plays : 0;
  const loyal = s.top10Share;
  const taste = loyal > 0.55 ? '한 우물 파는 편' : loyal > 0.35 ? '좋아하는 가수 위주로' : '여기저기 넓게';
  const share = () => shareCard({
    kicker: `${year} Replay`,
    title: no1?.track ?? `${year}`,
    sub: no1 ? `올해의 노래 · ${artistLine(no1)}` : null,
    image: heroImg,
    stats: [[n(hours(s.minutes)), '시간'], [n(s.plays), '재생'], [n(s.artists), '가수']],
    list: tracks.slice(0, 5).map((t, i) => ({ rank: i + 1, title: t.track, sub: t.artist, value: `${n(t.plays)}회`, image: coverOf(songCovers, 'tracks', t) })),
    foot: `${year}년 연말결산 · playcounters`,
  }, `replay-${year}`);

  const rounds = data.months.filter((m) => m.top).map((m) => ({ mo: m.month }));
  const pname = (k) => MARKS.find((x) => x[0] === k)?.[1] ?? k;
  const mainShare = pstats.shares[0];
  const towerPic = (mode) => (r) => (mode === 'tracks' ? coverOf(songCovers, 'tracks', r) : coverOf(artistCovers, 'artists', r));

  if (view === 'story') {
    const no1Months = no1 ? data.months.map((m) => Number((data.rounds?.tracks ?? []).find((r) => r.mo === m.month && r.artist_key === no1.artist_key && r.track_key === no1.track_key)?.plays ?? 0)) : [];
    const no1Top10 = no1Months.filter(Boolean).length;
    const no1Peak = no1Months.indexOf(Math.max(0, ...no1Months));
    const grid = data.clock?.grid ?? [];
    const gridSum = grid.reduce((a, [, , v]) => a + Number(v), 0) || 1;
    const lateShare = grid.filter(([, hr]) => hr < 5).reduce((a, [, , v]) => a + Number(v), 0) / gridSum;
    const weekendShare = grid.filter(([dow]) => dow >= 6).reduce((a, [, , v]) => a + Number(v), 0) / gridSum;
    const peak = data.months.reduce((a, b) => (b.minutes > a.minutes ? b : a), data.months[0]);
    // what each card plays: the song itself, or my most played by an artist / on an album
    const moodOf = (t) => genres[t.artist]?.family ?? null;
    const S = (t) => (t ? { artist: t.artist, track: t.track, mood: moodOf(t) } : null);
    const rt = data.rounds?.tracks ?? [];
    const ra = data.rounds?.artists ?? [];
    const kOf = (r) => `${r.artist_key}\u0000${r.track_key}`;
    const sumBy = (rows, key) => { const m = new Map(); for (const r of rows) { const k = key(r); const v = m.get(k) ?? { r, pts: 0 }; v.pts += pointsForRank(r.place); m.set(k, v); } return [...m.values()].sort((x, y) => y.pts - x.pts)[0]?.r ?? null; };
    const champ = sumBy(rt, kOf);
    // the season standings by points, for the music under the tower
    const standings = (rows, key) => { const m = new Map(); for (const r of rows) { const k = key(r); const v = m.get(k) ?? { r, pts: 0 }; v.pts += pointsForRank(r.place); m.set(k, v); } return [...m.values()].sort((x, y) => y.pts - x.pts).map((v) => v.r); };
    const champA = sumBy(rt, (r) => r.artist_key);
    const steady = tracks.slice(0, 50).reduce((b, t) => (Number(t.days) > Number(b?.days ?? -1) ? t : b), null);
    const peakHour = (() => { const h = Array(24).fill(0); for (const [, hr, v] of grid) h[hr] += Number(v); return h.indexOf(Math.max(...h)); })();

    // the chase: number two after number one, month by month
    const monthly = (rows, match) => data.months.map((m) => Number(rows.find((r) => r.mo === m.month && match(r))?.plays ?? 0));
    const no2 = tracks[1];
    const a2 = artists[1];
    const chaseSongs = no1 && no2 ? [
      { name: no1.track, artist: no1.artist, pic: coverOf(songCovers, 'tracks', no1), total: no1.plays, months: monthly(rt, (r) => kOf(r) === kOf(no1)) },
      { name: no2.track, artist: no2.artist, pic: coverOf(songCovers, 'tracks', no2), total: no2.plays, months: monthly(rt, (r) => kOf(r) === kOf(no2)) },
    ] : null;
    const chaseArtists = a1 && a2 && ra.length ? [
      { name: a1.artist, pic: a1Img, round: true, total: a1.plays, months: monthly(ra, (r) => r.artist_key === a1.artist_key) },
      { name: a2.artist, pic: coverOf(artistCovers, 'artists', a2), round: true, total: a2.plays, months: monthly(ra, (r) => r.artist_key === a2.artist_key) },
    ] : null;
    const flips = (pair) => {
      if (!pair) return { n: 0, month: null };
      let a = 0; let b = 0; let lead = null; let count = 0; let month = null;
      pair[0].months.forEach((v, i) => {
        a += v; b += pair[1].months[i];
        const now = a === b ? lead : a > b ? 'a' : 'b';
        if (lead && now !== lead) { count += 1; month = i + 1; }
        if (a || b) lead = now;
      });
      return { n: count, month };
    };
    const songFlip = flips(chaseSongs);
    const chaseLine = chaseSongs
      ? (songFlip.n
        ? `${songFlip.n}번 뒤집혔고, 마지막 역전은 ${songFlip.month}월`
        : `한 번도 뒤집히지 않았어요 · 끝내 ${n(Number(no1.plays) - Number(no2.plays))}회 차이`)
      : null;

    // music: each card's lead song — the one it's about, each once, no artist
    // more than twice; the songs each card shows are listed below (`shows`)
    const keyed = new Map(tracks.map((t) => [`${t.artist_key}\u0000${t.track_key}`, t]));
    const byKey = (r) => (r ? keyed.get(`${r.artist_key}\u0000${r.track_key}`) ?? (r.track ? r : null) : null);
    const { pick, pickOr, pickExact } = songPicker(tracks, { seed: year, to: 30, moodOf });
    const byArtist = (a) => (a ? tracks.filter((t) => t.artist_key === a.artist_key) : []);
    const onAlbum = (al) => (al ? tracks.filter((t) => t.artist_key === al.artist_key && t.album === al.album) : []);
    const music = {};
    // each lead is a song the card itself shows: never one from off screen
    music.intro = pickExact(no1); // the song of the year, its card and the top list
    music.chase = pickExact(no2);
    // the symbols stay what they are, even if another card has the song too
    music.months = S(peak?.top && byKey(peak.top));
    music.tower = S(champ && byKey(champ)) ?? pickExact(standings(rt, kOf).slice(0, 3).map(byKey));
    music.artist = pickExact(byArtist(a1).slice(0, 8));
    music['tower-a'] = pickExact(champA && byArtist(champA).slice(0, 4), standings(rt, (r) => r.artist_key).slice(1, 3).flatMap((r) => byArtist(r).slice(0, 2)));
    music.days = pickExact(steady, tracks.slice(0, 30).sort((x, y) => y.days - x.days).slice(0, 5));
    music.new = pickExact(data.debuts.top.slice(0, 3).map((t) => byKey(t) ?? t));
    music.albums = pickExact(data.albums.slice(0, 1).flatMap(onAlbum));
    music.records = pickExact(data.first && byKey(data.first), data.last && byKey(data.last));
    // records set this year, one card each: the record, its number, and where it
    // stands in the all-time table
    const recCards = [];
    for (const f of feats) {
      const c = recCards.find((x) => x.def.key === f.def.key);
      if (c) c.mine.push(f); else recCards.push({ def: f.def, group: f.group, mine: [f] });
    }
    // no more than two cards for one holder, so the records don't all say the same name
    const perHolder = new Map();
    const varied = recCards.filter((c) => {
      const h = c.mine[0].h; const k = h.track ? `${h.artist_key}\u0000${h.track_key}` : h.artist_key;
      perHolder.set(k, (perHolder.get(k) ?? 0) + 1);
      return perHolder.get(k) <= 2;
    });
    const recs = varied.slice(0, 8).map((c) => ({ ...c, song: c.mine[0].h.track ? S(byKey(c.mine[0].h) ?? c.mine[0].h) : pickExact(byArtist(c.mine[0].h).slice(0, 6)) }));
    // the card that leads a run shows the song it plays when the card itself isn't about it
    const songPick = (m, label, extra) => {
      const t = m && tracks.find((x) => x.artist === m.artist && x.track === m.track);
      if (!t) return null;
      return (
        <button className="st-pick" onClick={() => onSelect(target(t))}>
          <Cover src={coverOf(songCovers, 'tracks', t)} of={t} size={40} />
          <span><em>{label}</em><b>{t.track}</b><i>{t.artist}{extra ? ` · ${extra(t)}` : ''}</i></span>
        </button>
      );
    };
    const songRow = (t, i) => (
      <li key={`${t.artist_key}-${t.track_key}`}>
        <button onClick={() => onSelect(target(t))}>
          <span className="st-rk">{i + 1}</span>
          <Cover src={coverOf(songCovers, 'tracks', t)} of={t} size={48} />
          <span><b>{t.track}</b><em>{artistLine(t)}</em></span>
          <span className="st-v">{n(t.plays)}회</span>
        </button>
      </li>
    );
    const slides = [
      { key: 'intro', bg: heroImg, song: music.intro, node: (
        <>
          <SK>{year} Replay{data.live ? ' · 진행 중' : ''}</SK>
          <SH>올해 음악을<br />이만큼 들었어요</SH>
          <div className="st-fill">
            <p className="st-giant"><Count value={hours(s.minutes)} /><small>시간</small></p>
            <SSub>하루 평균 {perDay}분{vs != null ? ` · 작년보다 ${Math.abs(vs)}% ${vs >= 0 ? '더' : '덜'}` : ''}</SSub>
            {mainShare && <p className="st-meta st-plat"><Mark k={mainShare.k} size={16} /> 주로 {pname(mainShare.k)}에서 · {Math.round(mainShare.share * 100)}%</p>}
            <MiniBars values={data.months.map((m) => m.minutes)} labels={data.months.map((m) => m.month)} height={64} />
            <CoverStrip rows={tracks.slice(0, 5)} pic={(r) => coverOf(songCovers, 'tracks', r)} onSelect={onSelect} size={64} />
          </div>
          <div className="st-stats">
            <div><b>{n(s.plays)}</b><span>재생</span></div>
            <div><b>{s.days}일</b><span>들은 날 / {s.span}일</span></div>
            <div><b>{n(s.tracks)}</b><span>곡</span></div>
            <div><b>{n(s.artists)}</b><span>가수</span></div>
          </div>
        </>
      ) },
      no1 && { key: 'song', bg: heroImg, node: (
        <>
          <SK>올해의 노래</SK>
          <button className="st-hero-cover" onClick={() => onSelect(target(no1))}><Cover src={heroImg} of={no1} size={300} /></button>
          <p className="st-title">{no1.track}</p>
          <p className="st-meta">{artistLine(no1)}</p>
          {no1Top10 > 0 && (
            <div className="st-chart">
              <p className="st-note" style={{ marginTop: 0 }}>달마다 이 노래 재생 · {no1Peak + 1}월에 가장 많이</p>
              <MiniBars values={no1Months} labels={data.months.map((m) => m.month)} height={56} />
            </div>
          )}
          <div className="st-end st-stats">
            <div><b>{n(no1.plays)}회</b><span>재생</span></div>
            <div><b>{no1.days}일</b><span>이 노래를 들은 날</span></div>
            {no1Top10 > 0 && <div><b>{no1Top10}개월</b><span>월간 Top 10</span></div>}
            <div><b>{(no1.plays / s.plays * 100).toFixed(1)}%</b><span>올해 재생 중</span></div>
          </div>
        </>
      ) },
      { key: 'songs', bg: coverOf(songCovers, 'tracks', tracks[1]) ?? heroImg, node: (
        <>
          <SK>Top Songs</SK>
          <SH small>올해 가장 많이 들은 노래</SH>
          <ol className="st-list">{tracks.slice(0, 5).map(songRow)}</ol>
          <div className="st-end"><Export tracks={tracks} name={`Replay ${year}`} description={`${year}년 가장 많이 들은`} /></div>
        </>
      ) },
      a1 && { key: 'artist', photo: a1Img, bg: heroImg, song: music.artist, node: (
        <>
          <SK>올해의 가수</SK>
          {!a1Img && <div className="st-hero-cover"><Cover of={{ artist: a1.artist }} size={300} round /></div>}
          <div className="st-end">
            <button className="st-plain" onClick={() => onSelect(target(a1))}><p className="st-h">{a1.artist}</p></button>
            <p className="st-meta">재생 열 번 중 {Math.max(1, Math.round(a1Share * 10))}번은 이 가수였어요</p>
            <div className="st-stats">
              <div><b>{n(a1.plays)}회</b><span>재생</span></div>
              <div><b>{n(hours(Number(a1.minutes)))}시간</b><span>함께한 시간</span></div>
            </div>
          </div>
        </>
      ) },
      { key: 'artists', bg: coverOf(artistCovers, 'artists', artists[1]) ?? a1Img, node: (
        <>
          <SK>Top Artists</SK>
          <SH small>올해 가장 많이 들은 가수</SH>
          <div className="st-mosaic">
            {artists.slice(0, 5).map((a, i) => (
              <button key={a.artist_key} onClick={() => onSelect(target(a))} style={{ '--c': coverColor(a.artist) }}>
                <Art name={a.artist} />
                {coverOf(artistCovers, 'artists', a) && <img src={hiRes(coverOf(artistCovers, 'artists', a))} alt="" />}
                <i>{i + 1}</i>
                <span><b>{a.artist}</b><em>{n(hours(Number(a.minutes)))}시간 · {n(a.plays)}회</em></span>
              </button>
            ))}
          </div>
        </>
      ) },
      data.albums.length > 0 && { key: 'albums', bg: coverOf(songCovers, 'tracks', data.albums[0]), song: music.albums, node: (
        <>
          <SK>Top Albums</SK>
          <SH small>앨범으로 보면</SH>
          <ol className="st-list lg">
            {data.albums.slice(0, 5).map((a, i) => (
              <li key={`${a.artist_key}-${a.album}`}>
                <button onClick={() => onSelect(target(a))}>
                  <span className="st-rk">{i + 1}</span>
                  <Cover src={coverOf(songCovers, 'tracks', a)} of={a} size={60} />
                  <span><b>{a.album}</b><em>{a.artist} · {a.tracks}곡</em></span>
                  <span className="st-v">{n(a.plays)}회</span>
                </button>
              </li>
            ))}
          </ol>
        </>
      ) },
      { key: 'months', bg: coverOf(songCovers, 'tracks', peak?.top) ?? heroImg, song: music.months, node: (
        <>
          <SK>한 해의 흐름</SK>
          <SH small>{peak.month}월이<br />제일 뜨거웠어요</SH>
          <SSub>{peak.month}월에만 {n(hours(peak.minutes))}시간 · {n(peak.plays)}회</SSub>
          <div className="st-fill"><MonthBars months={data.months} live={data.live} /></div>
          {songPick(music.months, peak.top && music.months?.track === peak.top.track ? `${peak.month}월의 1위` : '이 무렵 많이 들은 곡')}
        </>
      ) },
      { key: 'twelve', bg: coverOf(songCovers, 'tracks', data.months.find((m) => m.top)?.top), node: (
        <>
          <SK>열두 달의 1위</SK>
          <SH small>매달의 그랑프리 우승곡</SH>
          <div className="st-grid four">
            {data.months.map((m) => (
              <button key={m.month} disabled={!m.top} onClick={() => m.top && onSelect(target(m.top))}>
                <Cover src={m.top ? coverOf(songCovers, 'tracks', m.top) : null} of={m.top} size={80} />
                <i>{m.month}월</i>
                <b>{m.top?.track ?? '—'}</b>
              </button>
            ))}
          </div>
        </>
      ) },
      rounds.length > 1 && { key: 'tower', dur: towerDur(rounds.length), bg: heroImg, song: music.tower, node: (
        <>
          <SK>그랑프리 시즌 · 곡</SK>
          <SH small>달마다 한 라운드,<br />순위가 이렇게 바뀌었어요</SH>
          <div className="st-end"><Tower races={data.rounds.tracks} rounds={rounds} mode="tracks" pic={towerPic('tracks')} onSelect={onSelect} /></div>
        </>
      ) },
      rounds.length > 1 && data.rounds.tracks.length > 0 && { key: 'tower-a', dur: towerDur(rounds.length), bg: a1Img, song: music['tower-a'], node: (
        <>
          <SK>그랑프리 시즌 · 컨스트럭터</SK>
          <SH small>곡들이 딴 포인트로<br />가수끼리 겨뤘어요</SH>
          <div className="st-end"><Tower races={data.rounds.tracks} rounds={rounds} mode="artists" pic={towerPic('artists')} onSelect={onSelect} /></div>
        </>
      ) },
      data.runs.length > 0 && { key: 'bump', bg: a1Img ?? heroImg, node: (
        <>
          <SK>Top 5 가수의 한 해</SK>
          <SH small>달마다 순위가<br />이렇게 움직였어요</SH>
          <div className="st-fill"><Bump runs={data.runs} months={data.months} live={data.live} onSelect={onSelect} narrow /></div>
        </>
      ) },
      chaseSongs && { key: 'chase', bg: coverOf(songCovers, 'tracks', no2), song: music.chase, node: (
        <>
          <SK>추격전</SK>
          <SH small>1위를 쫓은<br />2위의 한 해</SH>
          <SSub>{chaseLine}</SSub>
          <div className="st-end">
            <Chase a={chaseSongs[0]} b={chaseSongs[1]} labels={data.months.map((m) => m.month)} />
            {chaseArtists && <Chase a={chaseArtists[0]} b={chaseArtists[1]} labels={data.months.map((m) => m.month)} />}
            <p className="st-note">월간 Top 10에 든 달의 재생을 쌓아 그린 선 · 옆 숫자는 한 해 전체</p>
          </div>
        </>
      ) },
      { key: 'days', bg: coverOf(songCovers, 'tracks', steady) ?? heroImg, song: music.days, node: (
        <>
          <SK>365일</SK>
          <SH small>{s.days}일 들었고<br />{s.streak.days}일 연속이 최고</SH>
          <div className="st-fill st-chart"><Heatmap year={year} days={data.days} vertical /></div>
          {songPick(music.days, steady && music.days?.track === steady.track ? '가장 여러 날 들은 곡' : '꾸준히 들은 곡', (t) => `${t.days}일`)}
        </>
      ) },
      { key: 'clock', bg: heroImg, node: (
        <>
          <SK>언제 듣나</SK>
          <div className="st-fill"><Clock clock={data.clock} /></div>
        </>
      ) },
      pstats.shares.length > 0 && { key: 'platform', bg: heroImg, node: (
        <>
          <SK>주로 쓴 플랫폼</SK>
          <SH small>{pname(mainShare.k)}에서<br />{Math.round(mainShare.share * 100)}%를 들었어요</SH>
          <div className="st-fill"><PlatformShare stats={pstats} /></div>
          <p className="st-note">Apple Music은 ListenBrainz로 들어온 기록</p>
        </>
      ) },
      Object.keys(pstats.span).length > 1 && { key: 'trail', bg: heroImg, node: (
        <>
          <SK>플랫폼을 오간 흔적</SK>
          <SH small>주 플랫폼이<br />{pstats.switches}번 바뀌었어요</SH>
          <SSub>{platformLine(pstats)}</SSub>
          <div className="st-stats three" style={{ marginTop: 22 }}>
            <div><b>{pstats.shares.length}곳</b><span>쓴 플랫폼</span></div>
            <div><b>{pstats.both}일</b><span>같이 쓴 날</span></div>
            <div><b>{pstats.bestBoth.days}일</b><span>최장 연속 같이</span></div>
          </div>
          <div className="st-end"><PlatformTrail stats={pstats} /></div>
        </>
      ) },
      { key: 'taste', bg: a1Img ?? heroImg, node: (
        <>
          <SK>취향</SK>
          <SH small>{taste}</SH>
          <div className="st-chart">
            <p className="st-big-v">{Math.round(loyal * 100)}<small>%</small></p>
            <p className="st-meta">Top 10 가수가 차지한 재생</p>
            <div className="yr-meter"><i style={{ width: `${loyal * 100}%` }} /></div>
            <p className="st-note">나머지 {Math.round((1 - loyal) * 100)}%는 {n(Math.max(0, s.artists - 10))}명이 나눠 가졌어요</p>
            <CoverStrip rows={artists.slice(0, 10)} pic={(r) => coverOf(artistCovers, 'artists', r)} onSelect={onSelect} round size={56} />
          </div>
          <div className="st-stats three">
            <div><b>{n(s.artists)}</b><span>가수</span></div>
            <div><b>{(s.tracks / Math.max(1, s.artists)).toFixed(1)}곡</b><span>가수당</span></div>
            <div><b>{(s.plays / Math.max(1, s.tracks)).toFixed(1)}회</b><span>곡당 재생</span></div>
          </div>
          {genreList.length > 0 && <div className="st-end"><Genres rows={genreList.slice(0, 5)} /></div>}
        </>
      ) },
      data.debuts.total > 0 && { key: 'new', bg: coverOf(songCovers, 'tracks', data.debuts.top[0]), song: music.new, node: (
        <>
          <SK>새로 만난 것들</SK>
          <SH small>처음 들은 곡 {n(data.debuts.total)}개<br />처음 만난 가수 {n(data.debuts.artists)}명</SH>
          {data.debuts.topArtists[0] && <SSub>올해의 발견은 {data.debuts.topArtists[0].artist}</SSub>}
          <ol className="st-list">
            {data.debuts.top.map((t, i) => (
              <li key={`${t.artist_key}-${t.track_key}`}>
                <button onClick={() => onSelect(target(t))}>
                  <span className="st-rk">{i + 1}</span>
                  <Cover src={coverOf(songCovers, 'tracks', t)} of={t} size={48} />
                  <span><b>{t.track}</b><em>{t.artist} · {shortDay(local(t.first_at))} 처음</em></span>
                  <span className="st-v">{n(t.plays)}회</span>
                </button>
              </li>
            ))}
          </ol>
        </>
      ) },
      ...recs.map((c, ci) => {
        const top = c.mine[0];
        const v = formatValue(c.def, top.h.value);
        const num = Number(String(v.v).replace(/,/g, ''));
        const at = String(top.h.reached_at ?? top.h.to ?? top.h.from ?? '').slice(0, 10);
        const isArtist = !top.h.track;
        const pic = isArtist ? coverOf(artistCovers, 'artists', top.h) : coverOf(songCovers, 'tracks', top.h);
        const table = (book?.[c.def.key] ?? []).slice(0, 3);
        const mineAt = new Set(c.mine.map((f) => f.rank));
        return {
          key: `rec-${c.def.key}`, dur: 5200, song: c.song, bg: pic, photo: isArtist ? pic : undefined, node: (
            <>
              <SK>기록 갱신 · {ci + 1}/{recs.length}</SK>
              <SH small>{c.def.title}{c.def.tag && <span className="st-pill">{c.def.tag}</span>}</SH>
              <SSub>{c.def.note}</SSub>
              <div className={isArtist ? 'st-fill st-fill-end' : 'st-fill'}>
                {!isArtist && (
                  <button className="st-hero-cover rec-cover" style={{ width: '46%', margin: '6px 0 12px' }} onClick={() => onSelect(target(top.h))}>
                    <Cover src={pic} of={top.h} size={200} />
                  </button>
                )}
                <p className="rec-value">{Number.isInteger(num) && /^[\d,]+$/.test(v.v) ? <Count value={num} duration={1100} /> : v.v}<small>{v.unit}</small></p>
                <p className="rec-who"><b>{top.h.track ?? top.h.artist}</b>{top.h.track ? ` · ${top.h.artist}` : ''}{at ? ` · ${shortDay(at)}` : ''}</p>
              </div>
              {table.length > 1 && (
                <ol className="rec-table">
                  {table.map((h, i) => {
                    const hv = formatValue(c.def, h.value);
                    return (
                      <li key={i} className={mineAt.has(i + 1) ? 'now' : ''} style={{ animationDelay: `${600 + i * 180}ms` }}>
                        <span className="rk">{i + 1}</span>
                        <span className="nm">{h.track ?? h.artist}</span>
                        <span className="vl">{hv.v}{hv.unit}</span>
                        {mineAt.has(i + 1) && <em>올해</em>}
                      </li>
                    );
                  })}
                </ol>
              )}
            </>
          ),
        };
      }),
      data.months.some((m) => m.first) && { key: 'records', bg: coverOf(songCovers, 'tracks', data.first), song: music.records, node: (
        <>
          <SK>시작과 끝</SK>
          <SH small>매달 처음 들은 곡, 마지막 곡</SH>
          <ol className="st-edges">
            {data.months.filter((m) => m.first).map((m) => (
              <li key={m.month}>
                <i>{m.month}월</i>
                {[m.first, m.last].map((p, j) => (
                  <button key={j} onClick={() => p && onSelect(target(p))} disabled={!p}>
                    <Cover src={p ? coverOf(songCovers, 'tracks', p) : null} of={p} size={34} />
                    <span><b>{p?.track ?? '—'}</b><em>{p?.artist ?? ''}</em></span>
                  </button>
                ))}
              </li>
            ))}
          </ol>
        </>
      ) },
      { key: 'outro', bg: heroImg, node: (
        <div className="st-wrap">
          <div className="sw-hero">
            {a1 && (
              <figure>
                {a1Img ? <span className="sw-photo round" style={{ backgroundImage: `url(${hiRes(a1Img)})` }} /> : <span className="sw-photo round art" style={{ '--c': coverColor(a1.artist) }}><Art name={a1.artist} /></span>}
                <figcaption><em>올해의 가수</em><b>{a1.artist}</b></figcaption>
              </figure>
            )}
            {no1 && (
              <figure>
                {heroImg ? <span className="sw-photo" style={{ backgroundImage: `url(${hiRes(heroImg)})` }} /> : <span className="sw-photo art" style={{ '--c': coverColor(no1.artist) }}><Art name={no1.track} /></span>}
                <figcaption><em>올해의 노래</em><b>{no1.track}</b></figcaption>
              </figure>
            )}
          </div>
          <div className="sw-cols">
            <div>
              <em>최애 가수</em>
              <ol>{artists.slice(0, 5).map((a, i) => <li key={a.artist_key}><span>{i + 1}</span>{a.artist}</li>)}</ol>
            </div>
            <div>
              <em>최애 곡</em>
              <ol>{tracks.slice(0, 5).map((t, i) => <li key={`${t.artist_key}-${t.track_key}`}><span>{i + 1}</span>{t.track}</li>)}</ol>
            </div>
          </div>
          <div className="sw-cols">
            <div><em>총 청취 시간(분)</em><b>{n(s.minutes)}</b></div>
            <div><em>최애 장르</em><b>{genreList[0]?.label ?? '—'}</b></div>
          </div>
          <div className="sw-foot">
            <span>{year} Replay · playcounters</span>
            <button className="share-btn st-share" onClick={share}>
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3v10M6 7l4-4 4 4M4 12v4h12v-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
              공유
            </button>
          </div>
        </div>
      ) },
    ].filter(Boolean);

    // ---- Fun Recap Cards: Scale (시간의 무게), Persona (청취 페르소나), Seasons (사계절 사운드트랙) ----
    const totalMin = Number(s.minutes ?? 0);
    const flights = Math.max(1, Math.round(totalMin / 140)); // 서울↔도쿄 약 2시간 20분
    const movies = Math.max(1, Math.round(totalMin / 120));
    const nonStopDays = (totalMin / 1440).toFixed(1);
    const repeatAvg = (s.plays / Math.max(1, s.tracks)).toFixed(1);

    slides.push({
      key: 'scale',
      bg: heroImg,
      node: (
        <>
          <SK>시간의 무게</SK>
          <SH small>{year}년, 음악이 흐른<br />{n(hours(totalMin))}시간은요</SH>
          <SSub>하루 평균 {perDay}분 · 일 년 중 {nonStopDays}일 내내 재생됐어요</SSub>
          <div className="st-fill">
            <GlobeFlight minutes={totalMin} />
          </div>
          <div className="st-stats">
            <div><b>영화 {n(movies)}편</b><span>2시간 장편 영화 기준</span></div>
            <div><b>{s.streak?.days ? `${s.streak.days}일 연속` : `${s.days}일`}</b><span>{s.busiest ? `최다 ${n(s.busiest.plays)}회 (${dayLabel(s.busiest.day)})` : `곡당 평균 ${repeatAvg}회`}</span></div>
          </div>
        </>
      ),
    });

    // Persona computed from real clock + loyalty + repeat rate
    const hrsArr = Array(24).fill(0);
    const dowsArr = Array(7).fill(0);
    for (const [dow, hr, pl] of data.clock?.grid ?? []) { hrsArr[hr] += Number(pl); dowsArr[dow - 1] += Number(pl); }
    const clkTot = hrsArr.reduce((a, b) => a + b, 0) || 1;
    const nightPct = [22, 23, 0, 1, 2, 3, 4].reduce((acc, h) => acc + hrsArr[h], 0) / clkTot;
    const mornPct = [5, 6, 7, 8, 9, 10, 11].reduce((acc, h) => acc + hrsArr[h], 0) / clkTot;
    const evePct = [17, 18, 19, 20, 21].reduce((acc, h) => acc + hrsArr[h], 0) / clkTot;
    const wkndPct = Math.round(((dowsArr[5] + dowsArr[6]) / clkTot) * 100);
    const peakHr = hrsArr.indexOf(Math.max(...hrsArr));
    const timeTitle = nightPct > 0.30 ? '새벽 감성' : mornPct > 0.32 ? '출근길 모닝' : evePct > 0.30 ? '노을 퇴근길' : '올데이';
    const styleTitle = loyal >= 0.55 ? '한 우물 장인' : loyal <= 0.30 ? '사운드 탐험가' : '취향 큐레이터';
    const personaName = `${timeTitle} ${styleTitle}`;
    const personaDesc = loyal >= 0.55
      ? `좋아하는 아티스트 TOP 10에 전체 재생의 ${Math.round(loyal * 100)}%를 몰아 듣는 깊은 팬심 타입이에요.`
      : loyal <= 0.30
        ? `${n(s.artists)}명의 아티스트를 넘나들며 늘 새로운 사운드를 발견하는 탐험가 타입이에요.`
        : `최애 곡은 반복하면서도 매달 새로운 아티스트를 놓치지 않는 밸런스형 리스너예요.`;

    const nightSharePct = Math.round(nightPct * 100);
    const loyalPct = Math.round(loyal * 100);
    const personaTraits = [
      { left: '낮', right: '밤·새벽', pct: nightSharePct, val: `밤 ${nightSharePct}%` },
      { left: '탐험형', right: '몰입형', pct: loyalPct, val: `집중도 ${loyalPct}%` },
      { left: '평일', right: '주말', pct: wkndPct, val: `주말 ${wkndPct}%` },
    ];

    slides.push({
      key: 'persona',
      bg: a1Img ?? heroImg,
      node: (
        <>
          <SK>{year} 리스닝 타입</SK>
          <SH small>{personaName}</SH>
          <SSub>{personaDesc}</SSub>
          <div className="st-fill persona-body">
            <div className="persona-bars">
              {personaTraits.map((tr) => (
                <div key={tr.left} className="persona-bar-row">
                  <div className="persona-bar-head">
                    <span>{tr.left}</span>
                    <b>{tr.val}</b>
                    <span>{tr.right}</span>
                  </div>
                  <div className="persona-track">
                    <i style={{ width: `${Math.max(8, Math.min(96, tr.pct))}%` }} />
                  </div>
                </div>
              ))}
            </div>
            <div className="persona-grid">
              <div className="persona-tile"><span>최다 시간대</span><b>{peakHr}시 – {(peakHr + 1) % 24}시</b></div>
              <div className="persona-tile"><span>하루 평균</span><b>{perDay}분</b></div>
              <div className="persona-tile"><span>곡당 평균 반복</span><b>{repeatAvg}회</b></div>
              <div className="persona-tile"><span>주력 장르</span><b>{genreList[0]?.label ?? '믹스'}</b></div>
            </div>
            {artists.length > 0 && (
              <div className="persona-cast">
                <span className="persona-cast-k">이 취향을 만든 아티스트</span>
                <div className="persona-cast-row">
                  {artists.slice(0, 4).map((a) => (
                    <button key={a.artist_key} onClick={() => onSelect(target(a))}>
                      <Cover src={coverOf(artistCovers, 'artists', a)} of={a} size={54} round />
                      <span>{a.artist}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
          <div className="st-stats">
            <div><b>{loyalPct}%</b><span>TOP 10 가수 집중도</span></div>
            <div><b>{n(data.debuts.total)}곡</b><span>올해 새로 발견</span></div>
          </div>
        </>
      ),
    });

    // 4 Seasons Soundtrack in chronological Q1->Q4 order: 겨울(Q1) → 봄(Q2) → 여름(Q3) → 가을(Q4)
    const seasonDefs = [
      { id: 'winter', name: '겨울 · Q1', months: [1, 2, 3] },
      { id: 'spring', name: '봄 · Q2', months: [4, 5, 6] },
      { id: 'summer', name: '여름 · Q3', months: [7, 8, 9] },
      { id: 'autumn', name: '가을 · Q4', months: [10, 11, 12] },
    ];
    const seasonCards = seasonDefs.map((sd) => {
      const ms = data.months.filter((m) => sd.months.includes(m.month) && m.top);
      const mins = ms.reduce((acc, m) => acc + Number(m.minutes ?? 0), 0);
      const best = [...ms].sort((a, b) => Number(b.top.plays) - Number(a.top.plays))[0];
      return { ...sd, top: best?.top ?? null, hours: hours(mins) };
    }).filter((x) => x.top);

    if (seasonCards.length >= 2) {
      slides.push({
        key: 'seasons',
        bg: coverOf(songCovers, 'tracks', seasonCards[0].top),
        node: (
          <>
            <SK>사계절 사운드트랙</SK>
            <SH small>겨울부터 가을까지<br />{year}년의 대표곡</SH>
            <div className="season-quad">
              {seasonCards.map((sc) => (
                <button key={sc.id} className="season-cell" onClick={() => onSelect(target(sc.top))}>
                  <Cover src={coverOf(songCovers, 'tracks', sc.top)} of={sc.top} size={76} />
                  <em>{sc.name} · {sc.hours}시간</em>
                  <b>{sc.top.track}</b>
                  <span>{sc.top.artist}</span>
                </button>
              ))}
            </div>
          </>
        ),
      });
    }

    // ---- Mood-Coherent 3–4 Card Scene Pacing ----
    // Keep one song flowing naturally across 3–4 related cards (~18–24s) while
    // chaining genre-family moods smoothly, respecting directly-featured hero songs,
    // and avoiding duplicates (e.g. #1 Artist plays their 2nd top track if #1 was already used).
    const L = (...xs) => xs.flat().filter((x) => x?.track).map(S);
    const tops = (as, k = 2) => as.flatMap((a) => byArtist(a).slice(0, k));
    const usedTrackKeys = new Set();
    const tId = (x) => (x ? `${(x.artist_key ?? x.artist ?? '').toLowerCase()}\u0000${(x.track_key ?? x.track ?? '').toLowerCase()}` : '');
    const reserve = (x) => { if (x?.track) usedTrackKeys.add(tId(x)); return x?.track ? S(x) : null; };
    const pickMood = (prevMood, ...cands) => {
      const chosen = pickMoodMatch(cands, { used: usedTrackKeys, idOf: tId, moodOf, prevMood, window: 6, fallback: no1 });
      return chosen ? S(chosen) : null;
    };

    // Reserve songs directly showcased on their own hero cards first
    const sNo1 = reserve(no1);
    const sNo2 = chaseSongs ? reserve(no2 ?? tracks[1]) : null;
    const monthsExact = music.months && !usedTrackKeys.has(tId(music.months));
    const daysExact = music.days && !usedTrackKeys.has(tId(music.days));
    if (monthsExact) reserve(music.months);
    if (daysExact) reserve(music.days);
    for (const c of recs) {
      const h = c?.mine?.[0]?.h;
      if (h?.track) reserve(byKey(h) ?? h);
    }

    // Chain mood smoothly from scene to scene (3–4 cards per scene)
    const m1 = sNo1?.mood ?? moodOf(no1);
    const m2 = sNo2?.mood ?? m1;
    const sArtist = pickMood(m2, byArtist(a1), data.albums.slice(0, 3).flatMap(onAlbum), tops(artists.slice(1, 5), 2));
    const m3 = sArtist?.mood ?? m2;
    const sSeasons = monthsExact
      ? S(music.months)
      : pickMood(m3, seasonCards.map((x) => byKey(x.top) ?? x.top), [...data.months].sort((x, y) => y.minutes - x.minutes).map((m) => m.top && (byKey(m.top) ?? m.top)));
    const m4 = sSeasons?.mood ?? m3;
    const sHabit = daysExact
      ? S(music.days)
      : pickMood(m4, (data.clock?.tops ?? []).filter((x) => Number(x.hour) === peakHour).map((x) => byKey(x) ?? x), (data.clock?.tops ?? []).sort((a, b) => b.plays - a.plays).map((x) => byKey(x) ?? x), tracks.slice(3, 20));
    const m5 = sHabit?.mood ?? m4;
    const sTower = pickMood(m5, standings(rt, kOf).slice(0, 10).map((x) => byKey(x) ?? x), tops(standings(rt, (r) => r.artist_key).slice(0, 6), 2), tops(data.runs, 2));
    const m6 = sTower?.mood ?? m5;
    const sNew = pickMood(m6, data.debuts.top.map((t) => byKey(t) ?? t), tracks.slice(4, 20));
    // Closing act leans back toward the opening mood (m1) for a cohesive finish
    const sOutro = pickMood(m1 ?? sNew?.mood, data.first && (byKey(data.first) ?? data.first), tracks.slice(0, 10));

    const ACT_META = {
      // Act 1 (3 cards, or 4 if no chase): Intro -> Flight Scale -> #1 Song
      intro:     { chapter: '올해의 노래',     act: 'sc-top',     song: sNo1,     songs: L(no1, tracks.slice(1, 5)) },
      scale:     { chapter: '올해의 노래',     act: 'sc-top',     song: sNo1,     songs: L(no1, tracks.slice(1, 5)) },
      song:      { chapter: '올해의 노래',     act: 'sc-top',     exact: true, song: sNo1, songs: L(no1) },
      songs:     { chapter: '올해의 노래',     act: chaseSongs ? 'sc-chase' : 'sc-top', song: sNo2 ?? sNo1, songs: L(sNo2 ?? sNo1, tracks.slice(0, 5)) },
      chase:     { chapter: '올해의 노래',     act: 'sc-chase',   exact: Boolean(sNo2), song: sNo2 ?? sNo1, songs: L(no2, tracks.slice(1, 5)) },

      // Act 2 (4 cards): #1 Artist (2nd top track if #1 used) -> Top Artists -> Taste -> Top Albums
      artist:    { chapter: '아티스트 · 취향', act: 'sc-artist',  song: sArtist,  songs: L(sArtist, byArtist(a1)) },
      artists:   { chapter: '아티스트 · 취향', act: 'sc-artist',  song: sArtist,  songs: L(sArtist, tops(artists.slice(0, 6), 2)) },
      taste:     { chapter: '아티스트 · 취향', act: 'sc-artist',  song: sArtist,  songs: L(sArtist, tops(artists.slice(0, 6), 2)) },
      albums:    { chapter: '아티스트 · 취향', act: 'sc-artist',  song: sArtist,  songs: L(sArtist, data.albums.slice(0, 5).flatMap(onAlbum)) },

      // Act 3 (3 cards): 4 Seasons -> Peak Month -> 12 Months
      seasons:   { chapter: '사계절 · 습관',   act: 'sc-seasons', song: sSeasons, songs: L(sSeasons, seasonCards.map((x) => x.top)) },
      months:    { chapter: '사계절 · 습관',   act: 'sc-seasons', exact: Boolean(monthsExact), song: sSeasons, songs: L(sSeasons, [...data.months].sort((x, y) => y.minutes - x.minutes).map((m) => m.top)) },
      twelve:    { chapter: '사계절 · 습관',   act: 'sc-seasons', song: sSeasons, songs: L(sSeasons, data.months.map((m) => m.top)) },

      // Act 4 (3–4 cards): Persona -> 24h Clock -> 365 Days -> Platform
      persona:   { chapter: '사계절 · 습관',   act: 'sc-habit',   song: sHabit,   songs: L(sHabit, (data.clock?.tops ?? []).map(byKey)) },
      clock:     { chapter: '사계절 · 습관',   act: 'sc-habit',   song: sHabit,   songs: L(sHabit, (data.clock?.tops ?? []).map(byKey)) },
      days:      { chapter: '사계절 · 습관',   act: 'sc-habit',   exact: Boolean(daysExact), song: sHabit, songs: L(sHabit, steady) },
      platform:  { chapter: '사계절 · 습관',   act: 'sc-habit',   song: sHabit,   songs: L(sHabit, tracks.slice(3, 15)) },
      trail:     { chapter: '사계절 · 습관',   act: 'sc-gp',      song: sTower,   songs: L(sTower, tracks.slice(3, 15)) },

      // Act 5 (3 cards): Song GP -> Artist GP -> Top 5 Bump
      tower:     { chapter: '그랑프리 · 발견', act: 'sc-gp',      song: sTower,   songs: L(sTower, standings(rt, kOf).slice(0, 10).map(byKey)) },
      'tower-a': { chapter: '그랑프리 · 발견', act: 'sc-gp',      song: sTower,   songs: L(sTower, tops(standings(rt, (r) => r.artist_key).slice(0, 6), 2)) },
      bump:      { chapter: '그랑프리 · 발견', act: 'sc-gp',      song: sTower,   songs: L(sTower, tops(data.runs, 2)) },

      // Act 6 (1–3 cards): Discoveries, then Closing (Records -> Outro)
      new:       { chapter: '그랑프리 · 발견', act: 'sc-new',     song: sNew,     songs: L(sNew, data.debuts.top.map((t) => byKey(t) ?? t)) },
      records:   { chapter: '기록 · 요약',     act: 'sc-outro',   song: sOutro,   songs: L(sOutro, data.first, data.last, tracks.slice(0, 8)) },
      outro:     { chapter: '기록 · 요약',     act: 'sc-outro',   song: sOutro,   songs: L(sOutro, tracks.slice(0, 8)) },
    };

    const ORDER = [
      'intro', 'scale', 'song', 'songs', 'chase',
      'artist', 'artists', 'taste', 'albums',
      'seasons', 'months', 'twelve', 'persona', 'clock', 'days', 'platform', 'trail',
      'tower', 'tower-a', 'bump', 'new',
    ];
    const rank = (k) => { const idx = ORDER.indexOf(k); return idx >= 0 ? idx : k === 'outro' ? 99 : k === 'records' ? 98 : 80; };
    slides.sort((x, y) => rank(x.key) - rank(y.key));

    for (const sl of slides) {
      const m = ACT_META[sl.key];
      if (m) {
        sl.chapter = m.chapter;
        sl.act = m.act;
        if (m.exact) sl.exact = true;
        if (m.keep) sl.keep = true;
        if (m.song) sl.song = m.song;
        if (m.songs?.length) sl.songs = m.songs;
      } else if (sl.key.startsWith('rec-')) {
        const c = recs.find((x) => `rec-${x.def.key}` === sl.key);
        const h = c?.mine?.[0]?.h;
        sl.chapter = '기록 · 요약';
        sl.act = `rec-${sl.key}`;
        if (h?.track) {
          sl.exact = true;
          const list = L(byKey(h) ?? h);
          sl.song = list[0] ?? sl.song;
          sl.songs = list;
        } else if (h) {
          // Artist record: pick an unplayed mood-compatible track by this artist
          const chosen = pickMood(m6, byArtist(h));
          sl.song = chosen ?? sl.song;
          sl.songs = L(chosen, byArtist(h));
        }
      }
    }
    return <Stories slides={slides} label={`${year} Replay`} head={storyHead} onClose={onStoryClose} />;
  }

  return (
    <div className="yr">
      <div className="replay-hero yr-hero">
        <Tops label="많이 들은 곡" onPick={(x) => onSelect(target(x.row))}
                    items={topItems(tracks, { mode: 'tracks', covers: songCovers, value: (r) => r.plays, text: (r) => `${Number(r.plays).toLocaleString()}회` })} />
        <div className="replay-in">
          <p className="replay-k">연말결산{data.live ? ' · 진행 중' : ''}</p>
          <h1>{year}<span> Replay</span></h1>
          <p className="replay-big">
            <b><Count value={hours(s.minutes)} /></b>시간
            <span>
              하루 평균 {perDay}분
              {vs != null ? ` · 작년보다 ${Math.abs(vs)}% ${vs >= 0 ? '더' : '덜'}` : ''}
            </span>
          </p>
          <div className="stats on-dark">
            <Stat value={n(s.plays)} label="재생" />
            <Stat value={n(s.tracks)} label="곡" />
            <Stat value={n(s.artists)} label="가수" />
            <Stat value={`${s.days}`} label={`들은 날 / ${s.span}일`} />
          </div>
          <div className="hero-action-row">
            {onStoryOpen && (
              <button className="story-launch-btn on-dark" onClick={onStoryOpen}>
                <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 3l9 5-9 5z" fill="currentColor" /></svg>
                음악과 함께 스토리 보기
              </button>
            )}
            <button className="share-btn" onClick={share}>
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3v10M6 7l4-4 4 4M4 12v4h12v-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
              이미지로 공유
            </button>
          </div>
        </div>
      </div>

      <div className="yr-pair">
        {no1 && (
          <button className="replay-no1 spot" onClick={() => onSelect(target(no1))}>
            {heroImg && <span className="spot-bg" aria-hidden="true" style={{ backgroundImage: `url(${heroImg})` }} />}
            <Cover src={heroImg} of={no1} size={120} />
            <span>
              <em>올해의 노래</em>
              <b>{no1.track}</b>
              <span>{artistLine(no1)}</span>
              <i>{n(no1.plays)}회 · {no1.days}일 · {n(hours(Number(no1.minutes)))}시간</i>
            </span>
          </button>
        )}
        {a1 && (
          <button className="replay-no1 spot" onClick={() => onSelect(target(a1))}>
            {a1Img && <span className="spot-bg" aria-hidden="true" style={{ backgroundImage: `url(${a1Img})` }} />}
            <Cover src={a1Img} of={a1} size={120} round />
            <span>
              <em>올해의 가수</em>
              <b>{a1.artist}</b>
              <span>전체 재생의 {Math.round(a1Share * 100)}%</span>
              <i>{n(a1.plays)}회 · {n(hours(Number(a1.minutes)))}시간</i>
            </span>
          </button>
        )}
      </div>

      <Section title="Top Songs" sub="올해 가장 많이 들은 노래" />
      <Export tracks={tracks} name={`Replay ${year}`} description={`${year}년 가장 많이 들은`} />
      <ol className="ranks">
        {tracks.slice(0, shown).map((t, i) => (
          <li key={`${t.artist_key}-${t.track_key}`}>
            <button className="row" onClick={() => onSelect(target(t))}>
              <span className="rk" data-top={i < 3 || undefined}>{i + 1}</span>
              <Cover src={coverOf(songCovers, 'tracks', t)} of={t} size={44} />
              <span className="nm"><b>{t.track}</b><span>{artistLine(t)}</span></span>
              <span className="val">{n(t.plays)}<small>회</small></span>
            </button>
          </li>
        ))}
      </ol>
      {tracks.length > shown && (
        <div className="more"><button className="btn ghost" onClick={() => setShown((k) => Math.min(k + 20, 100))}>더 보기</button></div>
      )}

      <Section title="Top Artists" sub="들은 시간 순" />
      <ArtistBars artists={artists.slice(0, 10)} covers={artistCovers} onSelect={onSelect} />

      {data.albums.length > 0 && (
        <>
          <Section title="Top Albums" />
          <div className="album-row">
            {data.albums.map((a, i) => (
              <div key={`${a.artist_key}-${a.album}`} className="album">
                <Cover src={coverOf(songCovers, 'tracks', a)} of={a} size={132} />
                <span className="album-rk">{i + 1}</span>
                <b>{a.album}</b>
                <span>{a.artist} · {n(a.plays)}회</span>
              </div>
            ))}
          </div>
        </>
      )}

      <Section title="한 해의 흐름" sub="달마다 들은 시간" />
      <MonthBars months={data.months} live={data.live} />

      <Section title="열두 달의 1위" sub="매달 그랑프리 우승곡" />
      <div className="yr-twelve">
        {data.months.map((m) => (
          <button key={m.month} className="yr-mcard" disabled={!m.top} onClick={() => m.top && onSelect(target(m.top))}>
            <Cover src={m.top ? coverOf(songCovers, 'tracks', m.top) : null} of={m.top} size={200} className="yr-mcover" />
            <span className="yr-mk">{m.month}월</span>
            <b>{m.top?.track ?? '—'}</b>
            <span>{m.top ? `${m.top.artist} · ${n(m.top.plays)}회` : '기록 없음'}</span>
          </button>
        ))}
      </div>

      <Section title="Top 5 가수의 한 해" sub="달마다 가수 순위 · 선을 누르면 자세히" />
      <Bump runs={data.runs} months={data.months} live={data.live} onSelect={onSelect} />

      <Section title="365일" sub={`${s.days}일 들었고, 가장 길게는 ${s.streak.days}일 연속`} />
      <Heatmap year={year} days={data.days} />

      <Section title="언제 듣나" sub="시간대와 요일" />
      <Clock clock={data.clock} />

      {rounds.length > 1 && (
        <>
          <Section title="그랑프리 시즌" sub="달마다 한 라운드 · 포인트 순위가 바뀌는 모습" />
          <div className="yr-towers">
            <Tower races={data.rounds.tracks} rounds={rounds} mode="tracks" pic={towerPic('tracks')} onSelect={onSelect} label="곡" />
            <Tower races={data.rounds.tracks} rounds={rounds} mode="artists" pic={towerPic('artists')} onSelect={onSelect} label="컨스트럭터" />
          </div>
        </>
      )}

      {pstats.shares.length > 0 && (
        <>
          <Section title="플랫폼" sub={platformLine(pstats)} />
          <div className="yr-taste">
            <div className="yr-card"><PlatformShare stats={pstats} /></div>
            {Object.keys(pstats.span).length > 1 && (
              <div className="yr-card">
                <p className="yr-k">달마다 · 주 플랫폼이 {pstats.switches}번 바뀜</p>
                <div style={{ marginTop: 12 }}><PlatformTrail stats={pstats} /></div>
              </div>
            )}
          </div>
        </>
      )}

      <Section title="취향" sub={taste} />
      <div className="yr-taste">
        <div className="yr-card">
          <p className="yr-k">Top 10 가수 비중</p>
          <p className="yr-big">{Math.round(loyal * 100)}<small>%</small></p>
          <div className="yr-meter"><i style={{ width: `${loyal * 100}%` }} /></div>
          <p className="yr-sub">재생 열 번 중 {Math.round(loyal * 10)}번은 Top 10 가수 · 나머지는 {n(Math.max(0, s.artists - 10))}명이 나눠 가짐</p>
        </div>
        {genreList.length > 0 && (
          <div className="yr-card">
            <p className="yr-k">장르</p>
            <Genres rows={genreList} />
          </div>
        )}
      </div>

      {data.debuts.total > 0 && <Section title="새로 만난 것들" />}
      {data.debuts.total > 0 && <div className="discover">
        <div className="discover-big">
          <Stat value={n(data.debuts.total)} label="처음 들은 곡" sub={s.tracks ? `올해 들은 곡의 ${Math.round((data.debuts.total / s.tracks) * 100)}%` : null} />
          <Stat value={n(data.debuts.artists)} label="처음 만난 가수" />
          {data.debuts.topArtists[0] && <Stat value={data.debuts.topArtists[0].artist} label="올해의 발견" sub={`${n(data.debuts.topArtists[0].plays)}회`} />}
        </div>
        {data.debuts.top.length > 0 && (
          <ol className="ranks compact">
            {data.debuts.top.map((t, i) => (
              <li key={`${t.artist_key}-${t.track_key}`}>
                <button className="row" onClick={() => onSelect(target(t))}>
                  <span className="rk">{i + 1}</span>
                  <Cover src={coverOf(songCovers, 'tracks', t)} of={t} size={40} />
                  <span className="nm"><b>{t.track}</b><span>{t.artist} · {shortDay(local(t.first_at))} 처음</span></span>
                  <span className="val">{n(t.plays)}<small>회</small></span>
                </button>
              </li>
            ))}
          </ol>
        )}
      </div>}

      <Section title="올해의 기록" />
      <div className="yr-records">
        {s.busiest && <Stat value={`${n(s.busiest.plays)}회`} label="가장 많이 들은 날" sub={dayLabel(s.busiest.day)} />}
        <Stat value={`${s.streak.days}일`} label="최장 연속" sub={s.streak.from ? `${shortDay(s.streak.from)} – ${shortDay(s.streak.to)}` : null} />
        <Stat value={`${perDay}분`} label="하루 평균" />
        {s.prev && <Stat value={`${vs >= 0 ? '+' : ''}${vs}%`} label="작년 대비" sub={`${n(hours(s.prev.minutes))}시간 → ${n(hours(s.minutes))}시간`} />}
      </div>
      <div className="yr-ends">
        {data.first && (
          <button className="yr-end" onClick={() => onSelect(target(data.first))}>
            <Cover src={coverOf(songCovers, 'tracks', data.first)} of={data.first} size={56} />
            <span><em>올해 첫 곡 · {dayLabel(local(data.first.played_at))}</em><b>{data.first.track}</b><span>{data.first.artist}</span></span>
          </button>
        )}
        {data.last && (
          <button className="yr-end" onClick={() => onSelect(target(data.last))}>
            <Cover src={coverOf(songCovers, 'tracks', data.last)} of={data.last} size={56} />
            <span><em>올해 마지막 곡 · {dayLabel(local(data.last.played_at))}</em><b>{data.last.track}</b><span>{data.last.artist}</span></span>
          </button>
        )}
      </div>
    </div>
  );
}
