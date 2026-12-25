'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/**
 * 바닥에 뜬 띠. 흰 표시가 고른 것으로 미끄러진다. items = [key, label, href?]
 * more에 적은 것들은 폰에서 '더보기' 안으로 들어간다. 띠가 화면 폭을 넘지 않게.
 */
export default function Dock({ items, value, onPick, label, more = [] }) {
  const nav = useRef(null);
  const mark = useRef(null);
  const [open, setOpen] = useState(false);
  const inMore = items.find(([k]) => k === value && more.includes(k));
  useLayoutEffect(() => {
    const place = (jump) => {
      const box = nav.current, i = mark.current;
      const on = [...(box?.querySelectorAll('.on') ?? [])].find((e) => e.offsetWidth);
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
  useEffect(() => {
    if (!open) return undefined;
    const out = (e) => { if (!e.target.closest?.('.dock-more, .dock-more-btn')) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') { setOpen(false); nav.current.querySelector('.dock-more-btn').focus(); } };
    addEventListener('pointerdown', out); addEventListener('keydown', esc);
    return () => { removeEventListener('pointerdown', out); removeEventListener('keydown', esc); };
  }, [open]);
  const item = ([k, text, href], cls = '') => {
    const p = { key: k, className: `${cls}${k === value ? ' on' : ''}`.trim() };
    const pick = () => { setOpen(false); onPick(k); };
    return href
      ? <a {...p} href={href} aria-current={k === value ? 'page' : undefined} onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); pick(); }}>{text}</a>
      : <button {...p} type="button" aria-pressed={k === value} onClick={pick}>{text}</button>;
  };
  return (
    <>
      {open && <div className="dock-more" id="dock-more">{items.filter(([k]) => more.includes(k)).map((x) => item(x))}</div>}
      <nav className="s-dock" aria-label={label} ref={nav}>
        <i className="s-dock-m" ref={mark} />
        {items.map((x) => item(x, more.includes(x[0]) ? 'in-more' : ''))}
        {more.length > 0 && (
          <button type="button" className={`dock-more-btn${inMore ? ' on' : ''}`} aria-expanded={open} aria-controls="dock-more" onClick={() => setOpen((v) => !v)}>
            {inMore ? inMore[1] : '더보기'}
          </button>
        )}
      </nav>
    </>
  );
}
