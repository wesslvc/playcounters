import { artistColor } from '@/lib/genre';

/** 표지가 없을 때 대신 그리는 그림. 이름이 같으면 어디서나 같은 그림이 나온다. */
const ART = [
  <><circle cx="36" cy="62" r="26" /><circle cx="64" cy="52" r="32" opacity=".55" /></>,
  <><circle cx="50" cy="58" r="22" /><path d="M0 58h100v42H0z" opacity=".5" /></>,
  <><path d="M50 18 82 66H50z" /><path d="M46 30v36H22z" opacity=".55" /><path d="M14 74h72l-12 12H26z" /></>,
  <path d="M-10 70 70-10h22L-10 92zM18 110 110 18v22L40 110z" />,
  <g strokeWidth="5" strokeLinecap="round" stroke="currentColor"><path d="M20 14v34M36 34v44M52 10v30M52 58v28M68 30v40M84 16v26" /></g>,
  <><path d="M50 50V14a36 36 0 0 1 36 36z" /><path d="M50 50h36a36 36 0 0 1-36 36z" opacity=".55" /><path d="M50 50v36a36 36 0 0 1-36-36z" /><path d="M50 50H14a36 36 0 0 1 36-36z" opacity=".55" /></>,
  <><path d="M12 82a38 38 0 0 1 76 0z" opacity=".45" /><path d="M26 82a24 24 0 0 1 48 0z" /></>,
  <path d="M16 24h10v52H16zM34 24h10v52H34zM52 24h10v52H52zM70 24h10v52H70z" />,
  <><path d="M0 100V70l26-28 24 26 14-14 36 36v10z" /><circle cx="70" cy="28" r="10" opacity=".55" /></>,
  <path d="M62 16a36 36 0 1 0 22 56A32 32 0 0 1 62 16z" />,
  <g fill="none" stroke="currentColor" strokeWidth="7" strokeLinecap="round"><path d="M12 34q19-18 38 0t38 0" /><path d="M12 54q19-18 38 0t38 0" opacity=".55" /><path d="M12 74q19-18 38 0t38 0" /></g>,
  <><circle cx="30" cy="30" r="12" /><circle cx="70" cy="30" r="12" opacity=".5" /><circle cx="30" cy="70" r="12" opacity=".5" /><circle cx="70" cy="70" r="12" /></>,
];

/** 가수의 색을 표지 바탕으로 쓸 만큼 누그러뜨린 것 */
export const coverColor = (artist) => `color-mix(in oklab, ${artistColor(artist)} 74%, #ece7dd)`;

export default function Art({ name, art }) {
  // 그림 열둘에 어두운 잉크와 밝은 잉크 — 같은 가수의 곡끼리도 갈린다
  const h = [...String(name ?? '')].reduce((n, c) => Math.imul(n ^ c.codePointAt(0), 16777619) >>> 0, 2166136261);
  const i = art ?? (h >>> 7) % ART.length;
  const pale = art == null && (h >>> 21) % 2 === 1;
  return <svg viewBox="0 0 100 100" fill="currentColor" data-pale={pale || undefined} aria-hidden="true">{ART[i]}</svg>;
}
