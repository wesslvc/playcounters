'use client';

import { useEffect, useState } from 'react';
import { hiRes } from '@/lib/hires';
import Art from './Art';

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
                <Art name={x.name} art={x.art} />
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
