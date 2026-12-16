'use client';

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { hiRes } from '@/lib/hires';

// a card with nothing moving stays about two seconds, longer the more there is to read
const readTime = (chars) => Math.min(4000, Math.max(2000, 1400 + chars * 10));

// lets a card restart its own clock (the Grand Prix tower, replayed)
const StoryClock = createContext(null);
export const useStoryClock = () => useContext(StoryClock);

/**
 * Story cards, one at a time, nine by sixteen: tap the right of a card (or
 * swipe, or →) for the next, the left for the one before, hold to pause.
 * They move on by themselves until the last. Anything inside a card that can
 * be pressed — a song, a chart — keeps its own taps.
 *
 * Full screen, over everything: the card as large as the screen allows
 * (all of it on a phone), with `head` (a period picker, say) and a close
 * button above it.
 *
 * Each card can name a song (`song`: { artist, track } for that song, or
 * { artist, artist_key, album? } for the listener's most played by them):
 * the music plays each preview through and then moves on to the song of the
 * card that's up (or the next one ahead), so turning cards never cuts a song
 * off. Sound can be turned off; the choice is kept.
 *
 * slides: [{ key, bg?, photo?, chapter?, dur?, song?, node }]. `photo` fills the card
 * sharp (an artist's picture, say); `bg` is blurred behind. With chapters, the bars at the
 * top count the cards of the current chapter, and the chapters are listed
 * above the card to jump between.
 */
const previews = new Map();
const songKey = (x) => (x ? [x.artist, x.track ?? '', x.artist_key ?? '', x.album ?? ''].join('\u0000') : '');
function fetchPreview(song) {
  const k = songKey(song);
  if (!previews.has(k)) {
    const q = new URLSearchParams();
    for (const f of ['artist', 'track', 'artist_key', 'album']) if (song[f]) q.set(f, song[f]);
    previews.set(k, fetch(`/api/preview?${q}`).then((r) => (r.ok ? r.json() : null)).catch(() => null));
  }
  return previews.get(k);
}

/**
 * Fade a player to `to` over `ms`; a newer fade on it wins. Through its Web
 * Audio gain when it has one (iPhone ignores an element's volume), else the
 * element's volume.
 */
function fade(audio, to, ms = 400) {
  const token = {};
  audio._fade = token;
  const g = audio._gain;
  if (g) {
    const ctx = g.context;
    const from = g.gain.value;
    const t = ctx.currentTime;
    g.gain.cancelScheduledValues(t);
    // equal-power curve: no dip in loudness halfway through a crossfade
    const curve = new Float32Array(32).map((_, i) => {
      const p = i / 31;
      const e = to > from ? Math.sin((p * Math.PI) / 2) : 1 - Math.cos((p * Math.PI) / 2);
      return from + (to - from) * e;
    });
    try { g.gain.setValueCurveAtTime(curve, t, ms / 1000); } catch { g.gain.setValueAtTime(to, t); }
    return new Promise((done) => setTimeout(() => done(audio._fade === token), ms + 30));
  }
  return new Promise((done) => {
    const from = audio.volume;
    const start = performance.now();
    const step = (now) => {
      if (audio._fade !== token) { done(false); return; }
      const p = Math.min(1, (now - start) / ms);
      const e = to > from ? Math.sin((p * Math.PI) / 2) : 1 - Math.cos((p * Math.PI) / 2);
      audio.volume = Math.max(0, Math.min(1, from + (to - from) * e));
      if (p < 1) requestAnimationFrame(step); else done(true);
    };
    requestAnimationFrame(step);
  });
}
const setLevel = (audio, v) => { if (audio._gain) { audio._gain.gain.cancelScheduledValues(0); audio._gain.gain.value = v; } else audio.volume = v; };
const level = (audio) => (audio._gain ? audio._gain.gain.value : audio.volume);

const VOL = 0.85;
const XFADE = 1400;
const warmed = new Map();
/** Start downloading a preview so switching to it is instant. */
function warm(url) {
  if (!url || warmed.has(url)) return;
  const a = new Audio();
  a.preload = 'auto';
  a.crossOrigin = 'anonymous';
  a.src = url;
  warmed.set(url, a);
  if (warmed.size > 12) warmed.delete(warmed.keys().next().value);
}

function useStorySound(slides, at, open) {
  // two players, crossfaded: the one playing and the one coming in
  const decks = useRef(null);
  const live = useRef(0);
  const [on, setOn] = useState(true);
  const [blocked, setBlocked] = useState(false);
  const [now, setNow] = useState(null);
  useEffect(() => {
    try { if (localStorage.getItem('pc-sound') === 'off') setOn(false); } catch { /* private mode */ }
  }, []);
  // the music runs like a radio under the cards: a song plays out its whole
  // preview, then crossfades into the next — the one for the card up now, or
  // the closest one ahead — never cut off by turning a card, never twice
  const slidesRef = useRef(slides);
  slidesRef.current = slides;
  const atRef = useRef(at);
  atRef.current = at;
  const played = useRef(new Set());
  const switching = useRef(false);
  const nextSong = () => {
    const sl = slidesRef.current;
    const order = [...sl.slice(atRef.current), ...sl.slice(0, atRef.current)];
    for (const s of order) if (s?.song && !played.current.has(songKey(s.song))) return s.song;
    played.current.clear(); // heard them all: go round again
    return order.find((s) => s?.song)?.song ?? null;
  };

  const ctx = useRef(null);
  const deck = () => {
    if (!decks.current) {
      decks.current = [new Audio(), new Audio()];
      const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
      if (AC) { try { ctx.current = new AC(); } catch { ctx.current = null; } }
      for (const d of decks.current) {
        d.preload = 'auto'; d.crossOrigin = 'anonymous'; d.volume = ctx.current ? 1 : 0;
        if (ctx.current) {
          const g = ctx.current.createGain();
          g.gain.value = 0;
          ctx.current.createMediaElementSource(d).connect(g).connect(ctx.current.destination);
          d._gain = g;
        }
        // near the end of a preview, the next song comes in over it
        const near = () => {
          if (d !== decks.current[live.current] || switching.current) return;
          if (d.duration && d.duration - d.currentTime < XFADE / 1000 + 0.4) advance.current();
        };
        d.addEventListener('timeupdate', near);
        d.addEventListener('ended', near);
      }
    }
    return decks.current;
  };
  // sound needs a tap first on phones: the element and the audio context both
  const running = () => !ctx.current || ctx.current.state === 'running';
  const start = (a) => a.play().then(() => {
    if (!running()) { setBlocked(true); return false; }
    setBlocked(false);
    return true;
  });
  const tryPlay = useCallback(() => {
    const a = decks.current?.[live.current];
    ctx.current?.resume?.();
    if (!a?.src) { advance.current(); return; }
    a.play().then(() => (ctx.current?.resume?.() ?? Promise.resolve())).then(() => { setBlocked(!running()); fade(a, VOL, 500); }).catch(() => setBlocked(true));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const onRef = useRef(on);
  onRef.current = on;
  const advance = useRef(() => {});
  advance.current = (tries = 0) => {
    if (!onRef.current || tries > 4) return;
    const song = nextSong();
    if (!song) return;
    switching.current = true;
    played.current.add(songKey(song));
    fetchPreview(song).then((p) => {
      if (!onRef.current) { switching.current = false; return; }
      if (!p?.url) { switching.current = false; advance.current(tries + 1); return; }
      const [d0, d1] = deck();
      const playing = live.current === 0 ? d0 : d1;
      const next = live.current === 0 ? d1 : d0;
      live.current = live.current === 0 ? 1 : 0;
      next.src = p.url;
      setLevel(next, 0);
      try { next.currentTime = 0; } catch { /* not loaded yet */ }
      setNow({ artist: p.artist, track: p.track });
      start(next).then(() => {
        fade(next, VOL, XFADE);
        if (!playing.paused) fade(playing, 0, XFADE).then((done) => { if (done) playing.pause(); });
      }).catch(() => setBlocked(true)).finally(() => { switching.current = false; });
      // have the one after ready
      const after = nextSong();
      if (after) fetchPreview(after).then((q) => warm(q?.url));
    });
  };

  // opening (or sound back on) starts the music; sound off fades it out
  useEffect(() => {
    if (!open) return undefined;
    const [d0, d1] = deck();
    const cur = live.current === 0 ? d0 : d1;
    if (!on) {
      fade(cur, 0, 500).then((done) => { if (done) cur.pause(); });
      return undefined;
    }
    if (!cur.src) {
      const t = setTimeout(() => advance.current(), 150);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [on, open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => { for (const d of decks.current ?? []) d.pause(); ctx.current?.close?.(); }, []);

  const toggle = useCallback(() => {
    setOn((v) => {
      const nv = !v;
      try { localStorage.setItem('pc-sound', nv ? 'on' : 'off'); } catch { /* private mode */ }
      if (nv) setTimeout(tryPlay, 0);
      return nv;
    });
  }, [tryPlay]);
  return { on, blocked, now, toggle, unlock: () => { if (on && (blocked || !running())) tryPlay(); } };
}

export default function Stories({ slides, label, head, onClose }) {
  const [i, setI] = useState(0);
  const [auto, setAuto] = useState(true);
  const [held, setHeld] = useState(false);
  const [t, setT] = useState(0);
  const stage = useRef(null);
  const touch = useRef(null);
  const n = slides.length;
  const at = Math.min(i, n - 1);
  const slide = slides[at];
  const [textLen, setTextLen] = useState(0);
  const dur = slide?.dur ?? readTime(textLen);

  const go = useCallback((k) => { setI(Math.max(0, Math.min(n - 1, k))); setT(0); }, [n]);
  const clock = useMemo(() => ({ restart: () => setT(0) }), []);
  const body = useRef(null);
  useLayoutEffect(() => {
    setTextLen((body.current?.textContent ?? '').replace(/\s+/g, '').length);
  }, [at, slides]);
  useEffect(() => { if (i > n - 1) go(n - 1); }, [i, n, go]);

  // the clock that moves the cards on
  const running = auto && !held && at < n - 1;
  useEffect(() => {
    if (!running) return undefined;
    let raf;
    let last = performance.now();
    const step = (now) => {
      if (document.hidden) { last = now; raf = requestAnimationFrame(step); return; }
      // the step is read before the update runs: React may run it later
      const dt = now - last;
      last = now;
      setT((x) => x + dt);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [running, dur, n, at]);

  useEffect(() => {
    if (running && t >= dur) { setI((k) => Math.min(n - 1, k + 1)); setT(0); }
  }, [running, t, dur, n]);

  useEffect(() => {
    const key = (e) => {
      if (!stage.current?.isConnected || e.target.closest?.('input,textarea')) return;
      if (e.key === 'ArrowRight') go(at + 1);
      if (e.key === 'ArrowLeft') go(at - 1);
      if (e.key === ' ' && document.activeElement === stage.current) { e.preventDefault(); setAuto((a) => !a); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [at, go]);

  const [mounted, setMounted] = useState(false);
  const sound = useStorySound(slides, at, Boolean(slides.length));
  const close = useRef(onClose);
  close.current = onClose;
  // a different story (another period) starts from its first card
  useEffect(() => { setI(0); setT(0); }, [label]);
  useEffect(() => {
    setMounted(true);
    const html = document.documentElement;
    const was = html.style.overflow;
    html.style.overflow = 'hidden';
    const esc = (e) => { if (e.key === 'Escape') close.current?.(); };
    window.addEventListener('keydown', esc);
    return () => { html.style.overflow = was; window.removeEventListener('keydown', esc); };
  }, []);

  const chapters = useMemo(() => {
    const out = [];
    slides.forEach((s, k) => { if (s.chapter && !out.some((c) => c.name === s.chapter)) out.push({ name: s.chapter, start: k }); });
    return out;
  }, [slides]);
  const chapter = slide?.chapter;
  const inChapter = chapter ? slides.map((s, k) => [s, k]).filter(([s]) => s.chapter === chapter) : slides.map((s, k) => [s, k]);

  const interactive = (el) => el.closest?.('button,a,input,select,label,[data-interactive]');
  const onUp = (e) => {
    setHeld(false);
    const d = touch.current;
    touch.current = null;
    if (!d || d.moved) return;
    if (Date.now() - d.at > 450) return; // a hold, not a tap
    if (interactive(e.target)) return;
    const r = stage.current.getBoundingClientRect();
    if (e.clientX - r.left < r.width * 0.32) go(at - 1); else go(at + 1);
  };

  if (!mounted) return null;
  return createPortal(
    <div className="story" role="dialog" aria-modal="true" aria-roledescription="스토리" aria-label={label}>
      <div className="story-head">
        <div className="story-head-in">
          {head}
          {chapters.length > 1 && (
            <nav className="story-ch" aria-label="부문">
              {chapters.map((c) => (
                <button key={c.name} className="chip" aria-pressed={c.name === chapter} onClick={() => go(c.start)}>{c.name}</button>
              ))}
            </nav>
          )}
        </div>
        {onClose && (
          <button className="story-close" onClick={onClose} aria-label="닫고 목록으로">
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
          </button>
        )}
      </div>
      {!slide ? <div className="story-loading">{label ? `${label} 불러오는 중…` : '불러오는 중…'}</div> : (
      <div className="story-wrap">
      <button className="story-nav prev" onClick={() => go(at - 1)} disabled={at === 0} aria-label="이전">
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12 4l-6 6 6 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      <div
        ref={stage}
        className="story-stage"
        tabIndex={0}
        onPointerDown={(e) => {
          sound.unlock();
          if (interactive(e.target)) return;
          touch.current = { x: e.clientX, y: e.clientY, at: Date.now(), moved: false };
          setHeld(true);
        }}
        onPointerMove={(e) => {
          const d = touch.current;
          if (!d) return;
          const dx = e.clientX - d.x;
          if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(e.clientY - d.y)) {
            d.moved = true;
            touch.current = null;
            setHeld(false);
            go(dx < 0 ? at + 1 : at - 1);
          }
        }}
        onPointerUp={onUp}
        onPointerCancel={() => { touch.current = null; setHeld(false); }}
        onPointerLeave={() => { if (touch.current) { touch.current = null; setHeld(false); } }}
      >
        {slide.photo
          ? <span key={slide.photo} className="story-photo" style={{ backgroundImage: `url(${hiRes(slide.photo)})` }} aria-hidden="true" />
          : slide.bg && <span key={slide.bg} className="story-bg" style={{ backgroundImage: `url(${slide.bg})` }} aria-hidden="true" />}
        <div className="story-bars" aria-hidden="true">
          {inChapter.map(([s, k]) => (
            <i key={s.key}><b style={{ width: k < at ? '100%' : k > at ? '0%' : `${(t / dur) * 100}%` }} /></i>
          ))}
        </div>
        <div className="story-top">
          <span className="story-now">{sound.on && sound.now
            ? <><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 12.5V3.5l7-1.5v9" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /><circle cx="4.3" cy="12.5" r="1.8" fill="currentColor" /><circle cx="11.3" cy="11" r="1.8" fill="currentColor" /></svg><em>{sound.now.track} · {sound.now.artist}</em></>
            : chapter ?? ''}</span>
          <span className="story-n">{at + 1} / {n}</span>
          <button className={`story-play${sound.blocked && sound.on ? ' nudge' : ''}`} onClick={sound.toggle} aria-label={sound.on ? '소리 끄기' : '소리 켜기'}>
            {sound.on
              ? <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 6h2.5l3.5-3v10l-3.5-3H2.5z" fill="currentColor" /><path d="M11 5.5a3.5 3.5 0 0 1 0 5M12.8 3.6a6 6 0 0 1 0 8.8" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>
              : <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 6h2.5l3.5-3v10l-3.5-3H2.5z" fill="currentColor" /><path d="M11 6l4 4M15 6l-4 4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>}
          </button>
          <button className="story-play" onClick={() => setAuto((a) => !a)} aria-label={auto ? '자동 넘김 멈춤' : '자동 넘김'}>
            {auto
              ? <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3v10M11 3v10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
              : <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3l8 5-8 5z" fill="currentColor" /></svg>}
          </button>
        </div>
        <div key={slide.key} ref={body} className="story-body"><StoryClock.Provider value={clock}>{slide.node}</StoryClock.Provider></div>
      </div>
      <button className="story-nav next" onClick={() => go(at + 1)} disabled={at === n - 1} aria-label="다음">
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M8 4l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      </div>
      )}
    </div>,
    document.body,
  );
}

/** Story cards or the full list, remembered per page. */
export function useStoryView(name) {
  const key = `pc-view-${name}`;
  const [view, setView] = useState('story');
  useEffect(() => {
    try { const v = localStorage.getItem(key); if (v === 'list' || v === 'story') setView(v); } catch { /* private mode */ }
  }, [key]);
  const set = useCallback((v) => {
    setView(v);
    try { localStorage.setItem(key, v); } catch { /* private mode */ }
  }, [key]);
  return [view, set];
}

/* ---------- pieces cards are made of ---------- */

export function SK({ children }) { return <p className="st-k">{children}</p>; }
export function SH({ children, small }) { return <h2 className={small ? 'st-h sm' : 'st-h'}>{children}</h2>; }
export function SSub({ children }) { return <p className="st-sub">{children}</p>; }
