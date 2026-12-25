'use client';

import { useMemo } from 'react';
import { artistColor } from '@/lib/genre';

const DAY = 864e5;
const WD = ['월', '화', '수', '목', '금', '토', '일'];
const n = (v) => Math.round(Number(v)).toLocaleString();

/** 이 기간의 재생을 가수끼리 어떻게 나눠 가졌는지: 고리 하나와 그 이름들 */
export function Share({ rows, total, onPick }) {
  const list = useMemo(() => {
    const by = new Map();
    for (const r of rows) {
      const k = r.artist_key ?? r.artist;
      const x = by.get(k) ?? { artist: r.artist, artist_key: r.artist_key, plays: 0 };
      x.plays += Number(r.plays);
      by.set(k, x);
    }
    return [...by.values()].sort((a, b) => b.plays - a.plays);
  }, [rows]);
  const all = Math.max(total ?? 0, list.reduce((a, x) => a + x.plays, 0));
  if (list.length < 3 || !all) return null;
  const top = list.slice(0, 5);
  const rest = all - top.reduce((a, x) => a + x.plays, 0);
  const parts = [...top.map((x) => ({ ...x, color: artistColor(x.artist) })), ...(rest > 0 ? [{ artist: '그 밖', plays: rest, color: 'var(--s-line-2)', other: true }] : [])];
  const R = 42, C = 2 * Math.PI * R;
  let at = 0;
  return (
    <section className="as-box">
      <h3>가수 비중</h3>
      <div className="as-ring">
        <svg viewBox="0 0 100 100" aria-hidden="true">
          {parts.map((p) => {
            const len = (p.plays / all) * C;
            const o = at;
            at += len;
            return <circle key={p.artist} cx="50" cy="50" r={R} fill="none" stroke={p.color} strokeWidth="9"
                           strokeDasharray={`${Math.max(.6, len - 1.6)} ${C}`} strokeDashoffset={-o} data-tip={`${p.artist}|${n(p.plays)}회 · ${Math.round((p.plays / all) * 100)}%`} />;
          })}
        </svg>
        <span><b>{Math.round((top[0].plays / all) * 100)}<small>%</small></b><em>{top[0].artist}</em></span>
      </div>
      <ul>
        {parts.map((p) => {
          const Tag = p.other ? 'div' : 'button';
          return (
            <li key={p.artist}>
              <Tag {...(p.other ? {} : { type: 'button', onClick: () => onPick({ artist: p.artist, track: null, artist_key: p.artist_key }) })}>
                <i style={{ background: p.color }} /><span>{p.artist}</span><b>{Math.round((p.plays / all) * 100)}%</b>
              </Tag>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** 언제 많이 들었는지: 긴 기간은 달마다, 짧은 기간은 날마다. 달을 누르면 그 달로 간다. */
export function Rhythm({ daily, onMonth }) {
  const v = useMemo(() => {
    if (!daily || daily.length < 5) return null;
    const by = new Map(daily.map((d) => [String(d.day).slice(0, 10), Number(d.plays)]));
    const days = [...by.keys()].sort();
    const span = (Date.parse(days.at(-1)) - Date.parse(days[0])) / DAY + 1;
    const week = Array(7).fill(0), cnt = Array(7).fill(0);
    for (const [d, p] of by) { const w = (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7; week[w] += p; cnt[w] += 1; }
    let cols;
    if (span > 62) {
      const m = new Map();
      for (const [d, p] of by) m.set(d.slice(0, 7), (m.get(d.slice(0, 7)) ?? 0) + p);
      cols = [...m].sort((a, b) => a[0].localeCompare(b[0])).slice(-14).map(([k, p], i) => ({
        k, p, label: `${Number(k.slice(5))}`, tip: `${k.slice(0, 4)}년 ${Number(k.slice(5))}월`, y: Number(k.slice(0, 4)), m: Number(k.slice(5)), year: i === 0 || k.endsWith('-01') ? k.slice(0, 4) : null,
      }));
    } else {
      cols = [];
      for (let t = Date.parse(days[0]); t <= Date.parse(days.at(-1)); t += DAY) {
        const d = new Date(t).toISOString().slice(0, 10);
        const dd = Number(d.slice(8));
        cols.push({ k: d, p: by.get(d) ?? 0, label: span <= 10 || dd === 1 || dd % 5 === 0 ? `${dd}` : '', tip: `${Number(d.slice(5, 7))}월 ${dd}일` });
      }
    }
    return { cols, avg: week.map((x, i) => (cnt[i] ? x / cnt[i] : 0)), long: span > 62, wide: span > 6 };
  }, [daily]);
  if (!v) return null;
  const max = Math.max(1, ...v.cols.map((c) => c.p));
  const top = v.cols.reduce((a, b) => (b.p > a.p ? b : a));
  const wmax = Math.max(1, ...v.avg);
  const wtop = v.avg.indexOf(Math.max(...v.avg));
  return (
    <section className="as-box">
      <h3>{v.long ? '달마다' : '날마다'}<span>{top.tip} {n(top.p)}회</span></h3>
      <div className={`as-cols${v.cols.length > 16 ? ' many' : ''}`}>
        {v.cols.map((c) => {
          const Tag = c.m && onMonth ? 'button' : 'div';
          return (
            <Tag key={c.k} data-tip={`${c.tip}|${n(c.p)}회`} data-top={c === top || undefined} {...(Tag === 'button' ? { type: 'button', 'aria-label': `${c.tip} 보기`, onClick: () => onMonth(c.y, c.m) } : {})}>
              <i><u style={{ height: `${c.p ? Math.max(3, (c.p / max) * 100) : 0}%` }} /></i><small>{c.label}</small>
            </Tag>
          );
        })}
      </div>
      {v.wide && (
        <>
          <h3>요일마다<span>하루 평균</span></h3>
          <div className="as-cols week">
            {v.avg.map((a, i) => (
              <div key={WD[i]} data-tip={`${WD[i]}요일|하루 평균 ${a.toFixed(1)}회`} data-top={i === wtop || undefined}>
                <i><u style={{ height: `${a ? Math.max(3, (a / wmax) * 100) : 0}%` }} /></i><small>{WD[i]}</small>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
