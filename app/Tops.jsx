'use client';

import { useEffect, useState } from 'react';
import { hiRes } from '@/lib/hires';

/* 표지가 없을 때 대신 그리는 그림 여덟 */
const ART = [
  <><circle cx="36" cy="62" r="26" /><circle cx="64" cy="52" r="32" opacity=".55" /></>,
  <><circle cx="50" cy="58" r="22" /><path d="M0 58h100v42H0z" opacity=".5" /></>,
  <><path d="M50 18 82 66H50z" /><path d="M46 30v36H22z" opacity=".55" /><path d="M14 74h72l-12 12H26z" /></>,
  <path d="M-10 70 70-10h22L-10 92zM18 110 110 18v22L40 110z" />,
  <g strokeWidth="5" strokeLinecap="round" stroke="currentColor"><path d="M20 14v34M36 34v44M52 10v30M52 58v28M68 30v40M84 16v26" /></g>,
  <><path d="M50 50V14a36 36 0 0 1 36 36z" /><path d="M50 50h36a36 36 0 0 1-36 36z" opacity=".55" /><path d="M50 50v36a36 36 0 0 1-36-36z" /><path d="M50 50H14a36 36 0 0 1 36-36z" opacity=".55" /></>,
  <><path d="M12 82a38 38 0 0 1 76 0z" opacity=".45" /><path d="M26 82a24 24 0 0 1 48 0z" /></>,
  <path d="M16 24h10v52H16zM34 24h10v52H34zM52 24h10v52H52zM70 24h10v52H70z" />,
];
const artOf = (x, i) => ART[x.art ?? ([...x.name].reduce((n, c) => n + c.codePointAt(0), i) % ART.length)];

/**
 * 순위를 기둥으로 세운다. 기둥 하나가 한 곡이고 높이가 값이며, 머리에 앨범 표지가 얹힌다.
 * 왼쪽이 1위. 좁은 자리에서는 다섯까지만 보인다.
 */
export default function Tops({ items, onPick, label }) {
  const [up, setUp] = useState(false);
  useEffect(() => { const t = requestAnimationFrame(() => setUp(true)); return () => cancelAnimationFrame(t); }, []);
  const top = items.slice(0, 7);
  const max = Math.max(1, ...top.map((x) => x.value));
  const Tag = onPick ? 'button' : 'div';
  return (
    <div className="tops"><div className="tops-in" role="group" aria-label={label}>
      {top.map((x, i) => (
        <Tag key={i} className="tp" {...(onPick ? { type: 'button', onClick: () => onPick(x), 'aria-label': `${i + 1}위 ${x.name}, ${x.text}` } : {})}>
          <span className="tp-col">
            <b className="tp-v">{x.text}</b>
            <span className="tp-bar" style={{ '--c': x.color, '--h': up ? x.value / max : 0 }}>
              <span className={`tp-art${x.round ? ' round' : ''}`}>
                <svg viewBox="0 0 100 100" fill="currentColor" aria-hidden="true">{artOf(x, i)}</svg>
                {x.img && <img key={x.img} src={hiRes(x.img)} alt="" />}
              </span>
            </span>
          </span>
          <span className="tp-n"><i>{i + 1}</i>{x.name}</span>
        </Tag>
      ))}
    </div></div>
  );
}
