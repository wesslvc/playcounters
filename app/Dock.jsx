'use client';

import { useLayoutEffect, useRef } from 'react';

/** 바닥에 뜬 띠. 흰 표시가 고른 것으로 미끄러진다. items = [key, label, href?] */
export default function Dock({ items, value, onPick, label }) {
  const nav = useRef(null);
  const mark = useRef(null);
  useLayoutEffect(() => {
    const place = (jump) => {
      const box = nav.current, i = mark.current;
      const on = box?.querySelector('.on');
      if (!on || !i) return;
      if (jump) i.style.transition = 'none';
      i.style.width = `${on.offsetWidth}px`;
      i.style.transform = `translateX(${on.offsetLeft}px)`;
      if (jump) { void i.offsetWidth; i.style.transition = ''; }
      box.scrollTo({ left: on.offsetLeft - (box.clientWidth - on.offsetWidth) / 2, behavior: jump ? 'instant' : 'smooth' });
    };
    place(!mark.current.style.width);
    const again = () => place(true);
    addEventListener('resize', again);
    document.fonts?.ready.then(again);
    return () => removeEventListener('resize', again);
  }, [value]);
  return (
    <nav className="s-dock" aria-label={label} ref={nav}>
      <i className="s-dock-m" ref={mark} />
      {items.map(([k, text, href]) => (href
        ? <a key={k} href={href} className={k === value ? 'on' : ''} aria-current={k === value ? 'page' : undefined}
             onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); onPick(k); }}>{text}</a>
        : <button key={k} type="button" className={k === value ? 'on' : ''} aria-pressed={k === value} onClick={() => onPick(k)}>{text}</button>
      ))}
    </nav>
  );
}
