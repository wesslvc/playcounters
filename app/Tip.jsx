'use client';

import { useEffect, useRef } from 'react';

/** data-tip이 적힌 것에 올리거나 누르면 뜨는 말풍선 하나를 온 화면이 나눠 쓴다. */
export default function Tip() {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    const hide = () => { el.dataset.on = ''; };
    const show = (e) => {
      const t = e.target.closest?.('[data-tip]');
      if (!t) return hide();
      const [a, b] = t.dataset.tip.split('|');
      el.firstChild.textContent = a;
      el.lastChild.textContent = b ?? '';
      const r = t.getBoundingClientRect();
      const w = el.offsetWidth / 2 + 10;
      const above = r.top > 70;
      el.style.left = `${Math.max(w, Math.min(innerWidth - w, r.left + r.width / 2))}px`;
      el.style.top = `${above ? r.top - 9 : r.bottom + 9}px`;
      el.style.transform = `translate(-50%, ${above ? '-100%' : '0'})`;
      el.dataset.on = '1';
      return undefined;
    };
    document.addEventListener('pointerover', show);
    document.addEventListener('pointerdown', show);
    addEventListener('scroll', hide, true);
    return () => { document.removeEventListener('pointerover', show); document.removeEventListener('pointerdown', show); removeEventListener('scroll', hide, true); };
  }, []);
  return <div ref={ref} className="pc-tip" role="tooltip"><b /><span /></div>;
}
