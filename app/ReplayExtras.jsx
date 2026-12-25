'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MARKS, Mark } from './Sources';
import { Cover, Count, shortDay } from './ui';
import { useStoryClock } from './Stories';
import { artistColor } from '@/lib/genre';
import { pointsForRank } from '@/lib/rank';

const NAME = Object.fromEntries(MARKS.map(([k, name]) => [k, name]));
// Bars use their own colors: the marks' reds (Apple Music, YouTube) are too
// close to tell apart side by side, so Apple Music takes its app's violet.
const COLOR = { spotify: 'var(--c2)', youtube: 'var(--c4)', apple: 'var(--c5)' };
const ORDER = MARKS.map(([k]) => k);
const n = (v) => Number(v).toLocaleString();
const DAY = 864e5;
const dayNum = (d) => Math.round(Date.parse(`${String(d).slice(0, 10)}T00:00:00Z`) / DAY);

/**
 * Everything about where the listening happened, worked out from each day's
 * plays by service: the shares, when each service was first and last used,
 * the days more than one was, and how often the main one changed.
 */
export function platformStats(sources, sourceDays) {
  const total = (sources ?? []).reduce((s, x) => s + Number(x.plays), 0);
  const shares = ORDER.map((k) => {
    const row = (sources ?? []).find((x) => x.service === k);
    return { k, plays: Number(row?.plays ?? 0), minutes: Number(row?.minutes ?? 0), share: total ? Number(row?.plays ?? 0) / total : 0 };
  }).filter((x) => x.plays > 0).sort((a, b) => b.plays - a.plays);

  const byDay = new Map();
  for (const r of sourceDays ?? []) {
    const d = String(r.day).slice(0, 10);
    const m = byDay.get(d) ?? {};
    m[r.service] = Number(r.plays);
    byDay.set(d, m);
  }
  const days = [...byDay.keys()].sort();
  const span = {};
  for (const d of days) {
    for (const k of Object.keys(byDay.get(d))) {
      const s = span[k] ?? { first: d, last: d, days: 0 };
      s.last = d; s.days += 1;
      span[k] = s;
    }
  }
  // days on more than one service, and the longest run of them
  let both = 0; let best = { days: 0, from: null, to: null }; let prev = null; let cur = null;
  // the day's main service, and how often it changed hands
  let switches = 0; let lastMain = null; const moves = [];
  for (const d of days) {
    const m = byDay.get(d);
    const ks = Object.keys(m);
    if (ks.length > 1) {
      both += 1;
      if (prev != null && dayNum(d) === prev + 1 && cur) { cur.days += 1; cur.to = d; } else cur = { days: 1, from: d, to: d };
      if (cur.days > best.days) best = { ...cur };
      prev = dayNum(d);
    } else { cur = null; prev = null; }
    const main = ks.sort((a, b) => m[b] - m[a])[0];
    if (lastMain && main !== lastMain) { switches += 1; if (moves.length < 40) moves.push({ day: d, from: lastMain, to: main }); }
    lastMain = main;
  }
  // months, for the trail
  const months = new Map();
  for (const d of days) {
    const key = d.slice(0, 7);
    const m = months.get(key) ?? {};
    for (const [k, v] of Object.entries(byDay.get(d))) m[k] = (m[k] ?? 0) + v;
    months.set(key, m);
  }
  return { total, shares, span, both, bestBoth: best, switches, moves, months, main: shares[0]?.k ?? null };
}

/** The shares as one bar, each service with its mark, count and share. */
export function PlatformShare({ stats }) {
  if (!stats.shares.length) return null;
  return (
    <div className="pf">
      <div className="pf-bar" aria-hidden="true">
        {stats.shares.map((x) => <i key={x.k} style={{ width: `${x.share * 100}%`, background: COLOR[x.k] }} />)}
      </div>
      <ul className="pf-list">
        {stats.shares.map((x) => (
          <li key={x.k}>
            <Mark k={x.k} size={22} /><i className="pf-dot" style={{ background: COLOR[x.k] }} />
            <span className="pf-nm"><b>{NAME[x.k]}</b><em>{n(x.plays)}회 · {n(Math.round(x.minutes / 60))}시간</em></span>
            <span className="pf-pct">{Math.round(x.share * 100)}<small>%</small></span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The trail between services: each month as a bar split by service, then
 * when each was first and last used, the days on more than one, and how
 * often the main one changed.
 */
export function PlatformTrail({ stats, compact }) {
  const months = [...stats.months.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  if (!months.length) return null;
  const max = Math.max(...months.map(([, m]) => Object.values(m).reduce((s, v) => s + v, 0)));
  const used = ORDER.filter((k) => stats.span[k]);
  return (
    <div className="pf-trail">
      <div className="pf-months" data-interactive>
        {months.map(([key, m]) => {
          const tot = Object.values(m).reduce((s, v) => s + v, 0);
          return (
            <div key={key} className="pf-mcol" data-tip={`${Number(key.slice(5))}월|${ORDER.filter((k) => m[k]).map((k) => `${NAME[k]} ${n(m[k])}`).join(' · ')}`}>
              <span className="pf-stack" style={{ height: `${(tot / max) * 100}%` }}>
                {ORDER.filter((k) => m[k]).map((k) => <i key={k} style={{ flexGrow: m[k], background: COLOR[k] }} />)}
              </span>
              <em>{Number(key.slice(5))}</em>
            </div>
          );
        })}
      </div>
      {!compact && used.length > 0 && (
        <ul className="pf-spans">
          {used.map((k) => (
            <li key={k}>
              <i className="pf-dot" style={{ background: COLOR[k] }} />
              <span>{shortDay(stats.span[k].first)} – {shortDay(stats.span[k].last)}</span>
              <em>{stats.span[k].days}일 사용</em>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One line that says how the services were used together. */
export function platformLine(stats) {
  const used = ORDER.filter((k) => stats.span[k]);
  if (used.length < 2) return used.length ? `${NAME[used[0]]} 하나로 들었어요` : '';
  const parts = [`${stats.both}일은 두 곳 이상에서 들었고`];
  if (stats.bestBoth.days > 1) parts.push(`최장 ${stats.bestBoth.days}일 연속 같이 썼어요`);
  return parts.join(', ');
}

/**
 * Grand Prix standings as an F1 timing tower: round by round (a month a
 * round), points from each month's song top ten on the F1 scale, rows
 * sliding to their new places. In 'artists' mode it is the constructors'
 * table: an artist scores whatever all of their songs scored that round.
 * Plays itself once on show; tap to replay.
 */
export function Tower({ races, rounds, mode = 'tracks', pic, onSelect, label }) {
  const keyOf = (r) => (mode === 'tracks' ? `${r.artist_key}\u0000${r.track_key}` : r.artist_key);
  const table = useMemo(() => {
    const pts = new Map();
    const plays = new Map();
    const wins = new Map();
    const info = new Map();
    const out = [];
    let before = null;
    for (const rd of rounds) {
      const rows = races.filter((r) => r.mo === rd.mo && (rd.yr == null || r.yr == null || r.yr === rd.yr));
      // this round on its own: what each scored and played, for the podium
      const gain = new Map();
      for (const r of rows) {
        const k = keyOf(r);
        const g = gain.get(k) ?? { k, pts: 0, plays: 0, row: r, best: r.place };
        g.pts += pointsForRank(r.place);
        g.plays += Number(r.plays ?? 0);
        if (r.place < g.best) { g.best = r.place; g.row = r; }
        gain.set(k, g);
      }
      for (const r of rows) {
        const k = keyOf(r);
        if (!info.has(k) || r.place === 1) info.set(k, r);
        pts.set(k, (pts.get(k) ?? 0) + pointsForRank(r.place));
        plays.set(k, (plays.get(k) ?? 0) + Number(r.plays ?? 0));
        if (r.place === 1) wins.set(k, (wins.get(k) ?? 0) + 1);
      }
      const order = [...pts.keys()].sort((a, b) => pts.get(b) - pts.get(a) || (wins.get(b) ?? 0) - (wins.get(a) ?? 0) || plays.get(b) - plays.get(a));
      const top = order.slice(0, 10).map((k, i) => ({
        k, pos: i + 1, pts: pts.get(k), plays: plays.get(k), wins: wins.get(k) ?? 0, row: info.get(k), gain: gain.get(k)?.pts ?? 0,
        was: before ? (before.indexOf(k) >= 0 ? before.indexOf(k) + 1 : null) : null,
      }));
      const podium = [...gain.values()].sort((a, b) => b.pts - a.pts || a.best - b.best || b.plays - a.plays).slice(0, 3);
      out.push({ ...rd, top, podium });
      before = order;
    }
    return out;
  }, [races, rounds, mode]); // eslint-disable-line react-hooks/exhaustive-deps

  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(true);
  const story = useStoryClock();
  const replay = () => { setAt(0); setPlaying(true); story?.restart(); };
  useEffect(() => { setAt(0); setPlaying(true); }, [table]);
  useEffect(() => {
    if (!playing) return undefined;
    if (at >= table.length - 1) { setPlaying(false); return undefined; }
    const t = setTimeout(() => setAt((a) => a + 1), at === 0 ? TOWER_FIRST : TOWER_STEP);
    return () => clearTimeout(t);
  }, [at, playing, table.length]);
  const list = useRef(null);
  useSlide(list, at);
  if (!table.length) return null;
  const rd = table[Math.min(at, table.length - 1)];
  return (
    <div className="tower" data-interactive onClick={(e) => { if (!e.target.closest('button')) replay(); }}>
      <div className="tower-head">
        <span className="tower-round">ROUND {at + 1}<em>/{table.length}</em></span>
        <span className="tower-gp">{rd.mo}월 그랑프리{label ? ` · ${label}` : ''}</span>
        <button className="tower-replay" onClick={replay} aria-label="처음부터 다시">
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10a6 6 0 1 0 2-4.5M4 3v3.5h3.5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
      </div>
      {rd.podium.length > 0 && (
        <div className="tw-podium" key={`p-${at}`}>
          {[1, 0, 2].map((i) => rd.podium[i] && (
            <button key={i} className="tw-step" data-p={i + 1}
                    onClick={() => onSelect?.({ artist: rd.podium[i].row.artist, track: mode === 'tracks' ? rd.podium[i].row.track : null, artist_key: rd.podium[i].row.artist_key, track_key: mode === 'tracks' ? rd.podium[i].row.track_key : null })}>
              <Cover src={pic(rd.podium[i].row)} of={mode === 'tracks' ? rd.podium[i].row : { artist: rd.podium[i].row.artist }} size={i === 0 ? 64 : 52} round={mode === 'artists'} />
              <b>{mode === 'tracks' ? rd.podium[i].row.track : rd.podium[i].row.artist}</b>
              <em>+{rd.podium[i].pts}P · {n(rd.podium[i].plays)}회</em>
              <span className="tw-block">{i + 1}</span>
            </button>
          ))}
        </div>
      )}
      <ol className="tower-list" ref={list}>
        {rd.top.map((x) => {
          const d = x.was == null ? null : x.was - x.pos;
          return (
            <li key={x.k} data-k={x.k}>
              <button data-gain={x.gain > 0 || undefined} onClick={() => onSelect?.({ artist: x.row.artist, track: mode === 'tracks' ? x.row.track : null, artist_key: x.row.artist_key, track_key: mode === 'tracks' ? x.row.track_key : null })}>
                <span className="tw-pos" data-p={x.pos <= 3 ? x.pos : undefined}>{x.pos}</span>
                <span className="tw-team" style={{ background: artistColor(x.row.artist) }} />
                <Cover src={pic(x.row)} of={mode === 'tracks' ? x.row : { artist: x.row.artist }} size={26} round={mode === 'artists'} />
                <span className="tw-nm">
                  <b>{mode === 'tracks' ? x.row.track : x.row.artist}</b>
                  {mode === 'tracks' && <em>{x.row.artist}</em>}
                </span>
                <span className={`tw-d${d > 0 ? ' up' : d < 0 ? ' down' : ''}`}>
                  {x.was == null && at > 0 ? 'NEW' : d > 0 ? `▲${d}` : d < 0 ? `▼${-d}` : ''}
                </span>
                <span className="tw-gain" key={`g-${at}`}>{x.gain > 0 ? `+${x.gain}` : ''}</span>
                <span className="tw-score"><b><Count value={x.pts} duration={900} /><small>P</small></b><em><Count value={x.plays} duration={900} />회</em></span>
              </button>
            </li>
          );
        })}
      </ol>
      <p className="tower-foot">{mode === 'tracks'
        ? '위는 이번 라운드 포디움 · 초록 숫자는 이번 라운드에 딴 포인트 · 1위 25 · 2위 18 · 3위 15 … 10위 1'
        : '컨스트럭터 챔피언십 · 가수의 모든 곡이 딴 포인트 합 · 초록 숫자는 이번 라운드에 딴 포인트'}</p>
    </div>
  );
}

/**
 * Rows glide to their new places; rows new to the table rise in, rows
 * leaving fade out where they stood. Slower than the list FLIP so a round
 * reads as one movement.
 */
function useSlide(ref, dep) {
  const prev = useRef(new Map());
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const now = new Map();
    for (const c of el.children) now.set(c.dataset.k, c.getBoundingClientRect().top);
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!still && prev.current.size) {
      const ease = 'cubic-bezier(.45,.05,.25,1)';
      for (const c of el.children) {
        const was = prev.current.get(c.dataset.k);
        const is = now.get(c.dataset.k);
        if (was == null) {
          c.animate([{ transform: 'translateY(18px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 700, easing: ease, fill: 'backwards', delay: 150 });
        } else if (Math.abs(was - is) > 1) {
          c.animate([{ transform: `translateY(${was - is}px)` }, { transform: 'none' }], { duration: 900, easing: ease });
        }
      }
    }
    prev.current = now;
  }, [dep]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** A row of small bars, one per value, the highest picked out. */
export function MiniBars({ values, labels, height = 44 }) {
  const max = Math.max(1, ...values);
  const hi = values.indexOf(Math.max(...values));
  return (
    <div className="minibars" style={{ height }} aria-hidden="true">
      {values.map((v, i) => (
        <span key={i}><i style={{ height: `${Math.max(v ? 4 : 0, (v / max) * 100)}%` }} data-hi={i === hi || undefined} />{labels && <em>{labels[i]}</em>}</span>
      ))}
    </div>
  );
}

/** Covers side by side, each pressable. */
export function CoverStrip({ rows, pic, onSelect, round, size = 52 }) {
  return (
    <div className="coverstrip">
      {rows.map((r, i) => (
        <button key={i} onClick={() => onSelect?.({ artist: r.artist, track: r.track ?? null, artist_key: r.artist_key, track_key: r.track_key ?? null })}
                title={r.track ?? r.artist}>
          <Cover src={pic(r)} of={r} size={size} round={round} />
        </button>
      ))}
    </div>
  );
}

/**
 * Two contenders month by month: running totals as two lines, the gap
 * shaded, each month's leader marked. `a` and `b` are { name, pic, months:
 * plays per month, total }.
 */
export function Chase({ a, b, labels }) {
  const cum = (m) => m.reduce((out, v, i) => { out.push((out[i - 1] ?? 0) + v); return out; }, []);
  const A = cum(a.months); const B = cum(b.months);
  const W = 300; const H = 120; const P = 6;
  const max = Math.max(1, ...A, ...B);
  const x = (i) => P + (i * (W - 2 * P)) / Math.max(1, A.length - 1);
  const y = (v) => H - P - (v / max) * (H - 2 * P);
  const line = (S) => S.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const band = `${line(A)}${B.map((v, i) => `L${x(B.length - 1 - i).toFixed(1)},${y(B[B.length - 1 - i]).toFixed(1)}`).join('')}Z`;
  return (
    <div className="chase">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
        <path d={band} className="chase-gap" />
        <path d={line(B)} className="chase-b" />
        <path d={line(A)} className="chase-a" />
      </svg>
      <div className="chase-x">{labels.map((l, i) => <span key={i}>{l}</span>)}</div>
      <div className="chase-who">
        {[[a, 'a'], [b, 'b']].map(([c, k]) => (
          <div key={k} className={`chase-p ${k}`}>
            <Cover src={c.pic} of={c.artist ? { track: c.name, artist: c.artist } : { artist: c.name }} size={34} round={c.round} />
            <span><b>{c.name}</b><em>{n(c.total)}회</em></span>
          </div>
        ))}
      </div>
    </div>
  );
}

const TOWER_FIRST = 1200;
const TOWER_STEP = 1500;
/** How long a story card with the tower stays: the whole season, then two seconds on the final table. */
export const towerDur = (rounds) => (rounds > 1 ? TOWER_FIRST + TOWER_STEP * (rounds - 2) + 900 + 2000 : 3000);

/**
 * Animated Earth globe with scrolling world-map silhouettes and an airplane
 * orbiting the Earth's circumference, scaled to total listening minutes
 * (900 km/h cruise speed vs 40,075 km Earth circumference).
 */
export function GlobeFlight({ minutes }) {
  const mins = Math.max(0, Number(minutes ?? 0));
  const km = Math.round(mins * 15);
  const laps = mins / 2671.67;
  const lapText = laps >= 10 ? laps.toFixed(1) : laps >= 1 ? laps.toFixed(1) : laps.toFixed(2);
  // One full orbit every ~5.5s (faster if more laps, clamped for smooth feel)
  const speed = Math.max(3.6, Math.min(7, 6.2 - Math.min(laps, 10) * 0.22));

  return (
    <div className="gf">
      <svg className="gf-svg" viewBox="0 0 260 210" role="img" aria-label={`지구 ${lapText}바퀴 비행`}>
        <defs>
          <radialGradient id="gf-ocean" cx="38%" cy="32%" r="68%">
            <stop offset="0%" stopColor="#3B6EF6" stopOpacity="0.92" />
            <stop offset="55%" stopColor="#1B3278" stopOpacity="0.96" />
            <stop offset="100%" stopColor="#0C1430" stopOpacity="1" />
          </radialGradient>
          <radialGradient id="gf-glow" cx="50%" cy="50%" r="50%">
            <stop offset="62%" stopColor="#6D8DFF" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#6D8DFF" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="gf-trail-grad" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0" />
            <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.85" />
          </linearGradient>
          <clipPath id="gf-clip">
            <circle cx="130" cy="105" r="66" />
          </clipPath>
        </defs>

        {/* Soft atmospheric halo */}
        <circle cx="130" cy="105" r="88" fill="url(#gf-glow)" />

        {/* Earth sphere */}
        <circle cx="130" cy="105" r="66" fill="url(#gf-ocean)" stroke="rgba(255,255,255,.22)" strokeWidth="1" />

        {/* Scrolling world-map silhouettes clipped inside the globe */}
        <g clipPath="url(#gf-clip)">
          <g className="gf-map">
            {[0, 180].map((dx) => (
              <g key={dx} transform={`translate(${dx}, 0)`} fill="rgba(167, 224, 255, 0.34)">
                {/* North & South America */}
                <path d="M55,62 C66,58 76,65 74,77 C71,86 62,90 58,97 C53,93 48,84 50,73 Z" />
                <path d="M68,105 C77,104 83,115 79,130 C76,142 68,150 63,144 C61,132 62,115 68,105 Z" />
                {/* Eurasia + Korea/Japan */}
                <path d="M104,58 C124,52 152,55 166,68 C173,77 167,90 156,94 C146,97 136,92 126,95 C114,96 104,88 101,76 Z" />
                <ellipse cx="170" cy="83" rx="3.2" ry="6" transform="rotate(14 170 83)" />
                {/* Africa */}
                <path d="M108,97 C120,94 132,102 131,116 C129,131 121,143 114,141 C107,136 103,114 108,97 Z" />
                {/* Australia */}
                <path d="M158,125 C168,122 178,128 176,138 C173,145 162,146 156,139 Z" />
              </g>
            ))}
          </g>
          {/* Subtle latitude/longitude grid */}
          <ellipse cx="130" cy="105" rx="66" ry="24" fill="none" stroke="rgba(255,255,255,.10)" strokeWidth="0.8" />
          <ellipse cx="130" cy="105" rx="66" ry="48" fill="none" stroke="rgba(255,255,255,.08)" strokeWidth="0.8" />
          <ellipse cx="130" cy="105" rx="30" ry="66" fill="none" stroke="rgba(255,255,255,.10)" strokeWidth="0.8" />
          {/* Specular highlight */}
          <circle cx="108" cy="82" r="28" fill="rgba(255,255,255,.08)" />
        </g>

        {/* Flight orbit track */}
        <circle cx="130" cy="105" r="84" fill="none" stroke="rgba(255,255,255,.18)" strokeWidth="1.2" strokeDasharray="4 5" />

        {/* Orbiting airplane + glowing contrail arc */}
        <g className="gf-orbit" style={{ animationDuration: `${speed.toFixed(2)}s` }}>
          {/* Glowing contrail arc behind the plane */}
          <path d="M 46 105 A 84 84 0 0 1 130 21" fill="none" stroke="url(#gf-trail-grad)" strokeWidth="2.4" strokeLinecap="round" />
          {/* Airplane positioned at top of orbit (130, 21), pointing clockwise (right) */}
          <g transform="translate(130, 21)">
            <circle r="10" fill="rgba(255,255,255,.14)" />
            <path
              d="M9 0 L1 -2.2 L-3 -8.5 L-5.2 -8.5 L-3.2 -2.2 L-7.5 -1.4 L-9.2 -4 L-10.5 -4 L-9.5 0 L-10.5 4 L-9.2 4 L-7.5 1.4 L-3.2 2.2 L-5.2 8.5 L-3 8.5 L1 2.2 Z"
              fill="#FFFFFF"
            />
          </g>
        </g>
      </svg>

      <div className="gf-readout">
        <p className="gf-laps">지구 <b>{lapText}</b><small>바퀴</small></p>
        <p className="gf-km">비행기(900km/h)로 약 {n(km)}km 비행할 시간</p>
      </div>
    </div>
  );
}
