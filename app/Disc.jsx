'use client';

import { useEffect, useState } from 'react';
import { hiRes } from '@/lib/hires';

/**
 * 순위를 레코드판으로 그린다. 고리 하나가 한 곡이고, 바깥이 1위, 길이가 값이다.
 * 가운데 딱지에는 고른 고리의 값과 이름이 적힌다.
 */
/** 좁은 화면에서는 이름이 읽히도록 고리를 줄이고 넓힌다. */
const WIDE = { n: 8, r0: 274, step: 22, stroke: 13, font: 14.5, cut: 13 };
const NARROW = { n: 5, r0: 268, step: 35, stroke: 21, font: 25, cut: 9 };
/** 1위가 도는 만큼. 남은 왼쪽 위에는 이름이 들어간다. */
const TURN = 0.74;

const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export default function Disc({ items, onPick, label }) {
  const [hover, setHover] = useState(null);
  const [d, setD] = useState(WIDE);
  useEffect(() => {
    const q = matchMedia('(max-width: 700px)');
    const set = () => setD(q.matches ? NARROW : WIDE);
    set();
    q.addEventListener('change', set);
    return () => q.removeEventListener('change', set);
  }, []);
  const top = items.slice(0, d.n);
  const max = Math.max(1, ...top.map((x) => x.value));
  const on = top[hover] ?? top[0];
  return (
    <div className="disc" onPointerLeave={() => setHover(null)}>
      <svg viewBox="0 0 600 600" role="group" aria-label={label}>
        <defs>
          <radialGradient id="disc-face" cx="38%" cy="26%" r="85%">
            <stop offset="0" className="disc-a" /><stop offset="1" className="disc-b" />
          </radialGradient>
        </defs>
        <circle cx="300" cy="300" r="298" fill="url(#disc-face)" />
        {Array.from({ length: 34 }, (_, i) => <circle key={i} cx="300" cy="300" r={290 - i * 5.5} className="disc-groove" />)}
        {Array.from({ length: d.n }, (_, i) => {
          const x = top[i];
          const r = d.r0 - i * d.step;
          const len = x ? Math.max(6, (x.value / max) * TURN * 1000) : 0;
          return (
            <g key={i} className={`disc-ring${x ? '' : ' none'}${hover != null && hover !== i ? ' dim' : ''}`}
               role={x && onPick ? 'button' : undefined} tabIndex={x && onPick ? 0 : undefined}
               aria-label={x ? `${i + 1}위 ${x.name}, ${x.text}` : undefined}
               onPointerEnter={() => x && setHover(i)} onFocus={() => x && setHover(i)} onBlur={() => setHover(null)}
               onClick={() => x && onPick?.(x)}
               onKeyDown={(e) => { if (x && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onPick?.(x); } }}>
              <circle cx="300" cy="300" r={r} className="disc-hit" style={{ strokeWidth: d.step }} />
              <circle cx="300" cy="300" r={r} className="disc-arc" pathLength="1000" transform="rotate(-90 300 300)"
                      style={{ stroke: x?.color ?? 'transparent', strokeWidth: d.stroke, strokeDasharray: `${len} 1000` }} />
              {x && <text x={300 - d.stroke - 4} y={300 - r + d.font * 0.35} style={{ fontSize: d.font }}>{cut(x.name, d.cut)}<tspan dx="8" className="disc-no">{i + 1}</tspan></text>}
            </g>
          );
        })}
      </svg>
      <i className="disc-sheen" aria-hidden="true" />
      {on && (
        <div className={`disc-label${on.img ? ' img' : ''}`} style={{ '--c': on.color }} aria-hidden="true">
          {on.img && <img src={hiRes(on.img)} alt="" />}
          <b>{on.text}</b>
          <span>{on.name}</span>
          {on.sub && <em>{on.sub}</em>}
        </div>
      )}
    </div>
  );
}
