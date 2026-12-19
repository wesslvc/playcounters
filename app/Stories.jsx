'use client';

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { hiRes } from '@/lib/hires';

// Comfortable reading pace: enough time to absorb the card & enjoy the music
const readTime = (chars) => Math.min(6800, Math.max(5200, 4500 + chars * 10));

// lets a card restart its own clock (the Grand Prix tower, replayed)
const StoryClock = createContext(null);
export const useStoryClock = () => useContext(StoryClock);

const previews = new Map();
const songKey = (x) => (x ? [x.artist, x.track ?? '', x.artist_key ?? '', x.album ?? ''].join('\u0000') : '');

function fetchPreview(song) {
  const k = songKey(song);
  if (!k) return Promise.resolve(null);
  if (!previews.has(k)) {
    const q = new URLSearchParams();
    for (const f of ['artist', 'track', 'artist_key', 'album']) if (song[f]) q.set(f, song[f]);
    previews.set(k, fetch(`/api/preview?v=3&${q}`).then((r) => (r.ok ? r.json() : null)).catch(() => null));
  }
  return previews.get(k);
}

/**
 * Equal-power smooth gain ramp over `ms` (uses Web Audio gain node on iOS
 * where HTMLAudioElement.volume is read-only).
 */
function fade(audio, to, ms = 1100) {
  const token = {};
  audio._fade = token;
  const from = level(audio);
  const start = performance.now();
  return new Promise((done) => {
    const step = () => {
      if (audio._fade !== token) { done(false); return; }
      const p = Math.min(1, (performance.now() - start) / ms);
      // Equal-power curve: smooth overlapping crossfade with constant perceived loudness
      const e = to > from ? Math.sin((p * Math.PI) / 2) : 1 - Math.cos((p * Math.PI) / 2);
      put(audio, from + (to - from) * e);
      if (p < 1) setTimeout(step, 16); else done(true);
    };
    step();
  });
}

function put(audio, v) {
  const x = Math.max(0, Math.min(1, v));
  audio._lv = x;
  const g = audio._gain;
  if (g) g.gain.value = x;
  else audio.volume = x;
}
const setLevel = (audio, v) => { audio._fade = {}; put(audio, v); };
const level = (audio) => audio._lv ?? (audio._gain ? audio._gain.gain.value : audio.volume);

const VOL = 0.88;
// True simultaneous equal-power crossfade — zero dead-air silence gap, zero screen freeze
const XFADE_MS = 1200;
const END_XFADE_S = 1.6;
// Let every song breathe for at least 16s across slides instead of chopping every 4s
const MIN_PLAY_MS = 16000;
const MAX_PLAY_S = 27.5;

const SILENCE = 'data:audio/wav;base64,UklGRkQDAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YSADAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==';

const warmed = new Map();
function warm(url) {
  if (!url || warmed.has(url)) return;
  const a = new Audio();
  a.preload = 'auto';
  a.crossOrigin = 'anonymous';
  a.src = url;
  warmed.set(url, a);
  if (warmed.size > 14) warmed.delete(warmed.keys().next().value);
}

function useStorySound(slides, at, open) {
  const decks = useRef(null);
  const live = useRef(0);
  const [on, setOn] = useState(true);
  const [blocked, setBlocked] = useState(false);
  const [now, setNow] = useState(null);
  useEffect(() => {
    try { if (localStorage.getItem('pc-sound') === 'off') setOn(false); } catch { /* private mode */ }
  }, []);

  const slidesRef = useRef(slides);
  slidesRef.current = slides;
  const heard = useRef(new Map());
  const current = useRef(null);
  const startedAt = useRef(0);
  const swap = useRef(null);
  const switching = useRef(false);
  const atRef = useRef(at);
  atRef.current = at;
  const onRef = useRef(on);
  onRef.current = on;

  const listOf = (sl) => {
    if (!sl) return [];
    const out = [];
    const seen = new Set();
    for (const x of [sl.song, ...(sl.songs ?? [])]) {
      const k = songKey(x);
      if (x && !seen.has(k)) { seen.add(k); out.push(x); }
    }
    return out;
  };

  const ctx = useRef(null);
  const deck = () => {
    if (!decks.current) {
      decks.current = [new Audio(), new Audio()];
      const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
      if (AC) { try { ctx.current = new AC(); } catch { ctx.current = null; } }
      for (const d of decks.current) {
        d.preload = 'auto';
        d.crossOrigin = 'anonymous';
        d.volume = ctx.current ? 1 : 0;
        if (ctx.current) {
          const g = ctx.current.createGain();
          g.gain.value = 0;
          ctx.current.createMediaElementSource(d).connect(g).connect(ctx.current.destination);
          d._gain = g;
        }
        const near = () => {
          if (d !== decks.current[live.current] || switching.current || d.src === SILENCE) return;
          const rem = d.duration ? d.duration - d.currentTime : 99;
          if (d.currentTime >= MAX_PLAY_S || rem < END_XFADE_S) {
            const h = heard.current.get(current.current);
            if (h) h.done = true;
            playNext.current(0, true);
          }
        };
        d.addEventListener('timeupdate', near);
        d.addEventListener('ended', near);
      }
    }
    return decks.current;
  };

  const running = () => !ctx.current || ctx.current.state === 'running';
  const wake = () => Promise.race([
    (ctx.current?.resume?.() ?? Promise.resolve()).catch(() => {}),
    new Promise((r) => setTimeout(r, 250)),
  ]);
  const startAudio = (a) => wake().then(() => a.play()).then(() => {
    if (!running()) { setBlocked(true); return false; }
    setBlocked(false);
    return true;
  });

  const prime = () => {
    const ds = deck();
    const c = ctx.current;
    if (c && !c._watched) {
      c._watched = true;
      c.onstatechange = () => {
        if (c.state === 'running') setBlocked(false);
        else if (onRef.current && c.state !== 'closed') setBlocked(true);
      };
    }
    try { c?.resume?.(); } catch { /* not allowed yet */ }
    for (const d of ds) {
      if (d._primed || !d.paused) continue;
      if (!d.src) d.src = SILENCE;
      const p = d.play();
      if (p) {
        p.then(() => {
          d._primed = true;
          if (d.src === SILENCE || d !== ds[live.current]) d.pause();
        }).catch(() => {});
      }
    }
  };

  // Equal-power overlapping crossfade into `song`
  const playSong = (song, then) => {
    const k = songKey(song);
    if (!k) { then?.(false); return; }
    switching.current = true;
    fetchPreview(song).then((p) => {
      if (!onRef.current || !p?.url) {
        switching.current = false;
        then?.(Boolean(p?.url));
        return;
      }
      const [d0, d1] = deck();
      const outgoing = live.current === 0 ? d0 : d1;
      const incoming = live.current === 0 ? d1 : d0;
      const prevH = heard.current.get(current.current);
      if (prevH) prevH.done = true;

      live.current = live.current === 0 ? 1 : 0;
      current.current = k;
      startedAt.current = performance.now();
      const h = heard.current.get(k) ?? { done: false };
      heard.current.set(k, h);

      const token = {};
      swap.current = token;
      incoming.src = p.url;
      setLevel(incoming, 0);

      const name = { artist: song.track ? song.artist : p.artist, track: song.track ?? p.track };
      setNow(name);

      // Start incoming deck IMMEDIATELY while outgoing deck fades out simultaneously
      const hasOutgoing = !outgoing.paused && outgoing.src !== SILENCE && level(outgoing) > 0.02;
      if (hasOutgoing) {
        fade(outgoing, 0, XFADE_MS).then((ok) => {
          if (ok && swap.current === token) outgoing.pause();
        });
      } else {
        setLevel(outgoing, 0);
        outgoing.pause();
      }

      startAudio(incoming)
        .then(() => {
          if (swap.current !== token) return;
          return fade(incoming, VOL, hasOutgoing ? XFADE_MS : 700);
        })
        .catch(() => setBlocked(true))
        .finally(() => { switching.current = false; });

      then?.(true);
    });
  };

  const fresh = (k) => !heard.current.get(k)?.done;

  // Pick the best unheard song from current slide, then nearby upcoming slides
  const choose = (k0, skip, allowReplay = false) => {
    const sl = slidesRef.current;
    // 1. Try current slide's own songs first
    for (const x of listOf(sl[k0])) {
      const k = songKey(x);
      if (k !== skip && fresh(k)) return x;
    }
    // 2. Look ahead through upcoming slides so music never stalls
    for (let idx = k0 + 1; idx < sl.length; idx += 1) {
      for (const x of listOf(sl[idx])) {
        const k = songKey(x);
        if (k !== skip && fresh(k)) return x;
      }
    }
    // 3. Wrap around earlier slides
    for (let idx = 0; idx < k0; idx += 1) {
      for (const x of listOf(sl[idx])) {
        const k = songKey(x);
        if (k !== skip && fresh(k)) return x;
      }
    }
    if (!allowReplay) return null;
    // Reset heard pool when everything has been heard
    for (const v of heard.current.values()) v.done = false;
    for (const x of listOf(sl[k0])) {
      if (songKey(x) !== skip) return x;
    }
    return listOf(sl[k0])[0] ?? null;
  };

  const playNext = useRef(() => {});
  playNext.current = (tries = 0, allowReplay = true) => {
    if (!onRef.current || tries > 6) return;
    const pick = choose(atRef.current, current.current, allowReplay);
    if (!pick) return;
    playSong(pick, (ok) => {
      if (!ok) {
        heard.current.set(songKey(pick), { done: true });
        playNext.current(tries + 1, allowReplay);
      }
    });
  };

  const tryPlay = useCallback(() => {
    prime();
    const a = decks.current?.[live.current];
    if (!a?.src || a.src === SILENCE) { playNext.current(0, true); return; }
    a.play()
      .then(() => (ctx.current?.resume?.() ?? Promise.resolve()))
      .then(() => { setBlocked(!running()); fade(a, VOL, 500); })
      .catch(() => setBlocked(true));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Natural continuous music pacing:
  // - On first open (nothing playing yet), start immediately.
  // - While playing, let each song run at least MIN_PLAY_MS (16s) across cards!
  // - Only switch early when the user explicitly jumps chapters via forceNext().
  useEffect(() => {
    if (!open || !on || blocked || !slides.length) return undefined;
    const elapsed = performance.now() - startedAt.current;
    const nothingYet = !current.current;
    const slide = slides[at];
    const readyForChange = !nothingYet && elapsed >= MIN_PLAY_MS && !slide?.keep;

    if (!nothingYet && !readyForChange) return undefined;
    if (switching.current) return undefined;

    const pick = choose(at, nothingYet ? null : current.current, true);
    if (!pick || songKey(pick) === current.current) return undefined;

    const t = setTimeout(() => {
      if (atRef.current !== at || switching.current) return;
      playSong(pick, (ok) => {
        if (!ok) {
          heard.current.set(songKey(pick), { done: true });
          playNext.current(1, true);
        }
      });
    }, nothingYet ? 60 : 180);
    return () => clearTimeout(t);
  }, [at, on, open, blocked, slides.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // Warm upcoming previews ahead of time for zero-latency crossfade
  useEffect(() => {
    if (!open || !on) return;
    for (let k = at; k < Math.min(slides.length, at + 5); k += 1) {
      const sg = slides[k]?.song ?? slides[k]?.songs?.[0];
      if (sg) fetchPreview(sg).then((p) => warm(p?.url));
    }
  }, [at, open, on, slides]);

  // Smooth fade-out when muted
  useEffect(() => {
    if (!open || on) return;
    const a = decks.current?.[live.current];
    if (a) fade(a, 0, 450).then((done) => { if (done) a.pause(); });
  }, [on, open]);

  useEffect(() => () => {
    for (const d of decks.current ?? []) d.pause();
    ctx.current?.close?.();
  }, []);

  const toggle = useCallback(() => {
    setOn((v) => {
      const nv = !v;
      try { localStorage.setItem('pc-sound', nv ? 'on' : 'off'); } catch { /* private mode */ }
      if (nv) setTimeout(tryPlay, 0);
      return nv;
    });
  }, [tryPlay]);

  const skipTrack = useCallback(() => {
    prime();
    if (!onRef.current) return;
    playNext.current(0, true);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => { if (open && onRef.current) prime(); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    on,
    blocked,
    now,
    toggle,
    skipTrack,
    unlock: () => { prime(); if (on && (blocked || !running())) tryPlay(); },
  };
}

/**
 * The picture behind the card. A new one fades in over the last, which stays
 * until it has — avoiding any blank flash between cards.
 */
function Backdrop({ photo, bg, ambient }) {
  const src = photo ? hiRes(photo) : bg ?? null;
  const id = `${photo ? 'p' : 'b'}:${src ?? ''}`;
  const [layers, setLayers] = useState([]);
  useEffect(() => {
    setLayers((ls) => (ls[ls.length - 1]?.id === id ? ls : [...ls.slice(-1), { id, src, photo: Boolean(photo) }]));
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (layers.length < 2) return undefined;
    const t = setTimeout(() => setLayers((ls) => ls.slice(-1)), 1100);
    return () => clearTimeout(t);
  }, [layers]);
  return layers.map((l) => (l.src
    ? <span key={l.id} className={ambient ? 'story-ambient' : (l.photo ? 'story-photo' : 'story-bg')} style={{ backgroundImage: `url(${l.src})` }} aria-hidden="true" />
    : null));
}

const NO_CLOCK = { restart: () => {} };

export default function Stories({ slides, label, head, onClose }) {
  const [i, setI] = useState(0);
  const [auto, setAuto] = useState(true);
  const [held, setHeld] = useState(false);
  const tRef = useRef(0);
  const bar = useRef(null);
  const stage = useRef(null);
  const touch = useRef(null);
  const n = slides.length;
  const at = Math.min(i, Math.max(0, n - 1));
  const slide = slides[at];
  const [textLen, setTextLen] = useState(0);
  const dur = slide?.dur ?? readTime(textLen);

  const go = useCallback((k) => { tRef.current = 0; setI(Math.max(0, Math.min(n - 1, k))); }, [n]);
  const durRef = useRef(dur);
  durRef.current = dur;
  const paint = () => { if (bar.current) bar.current.style.width = `${Math.min(100, (tRef.current / durRef.current) * 100)}%`; };
  const clock = useMemo(() => ({ restart: () => { tRef.current = 0; paint(); } }), []); // eslint-disable-line react-hooks/exhaustive-deps
  const body = useRef(null);

  useLayoutEffect(() => {
    setTextLen((body.current?.textContent ?? '').replace(/\s+/g, '').length);
  }, [at, slides]);
  useEffect(() => { if (i > n - 1 && n > 0) go(n - 1); }, [i, n, go]);

  // Preload upcoming slide artwork
  useEffect(() => {
    for (let k = at + 1; k < Math.min(n, at + 4); k += 1) {
      for (const src of [slides[k]?.photo && hiRes(slides[k].photo), slides[k]?.bg]) {
        if (!src) continue;
        const img = new Image();
        img.decoding = 'async';
        img.src = src;
        img.decode?.().catch(() => {});
      }
    }
  }, [at, n, slides]);

  const sound = useStorySound(slides, at, Boolean(slides.length));

  const [leaving, setLeaving] = useState(null);
  const [after, setAfter] = useState(null);
  const shownSlide = useRef(null);
  useLayoutEffect(() => {
    const was = shownSlide.current;
    shownSlide.current = slide;
    if (!was || was.key === slide?.key) return undefined;
    setLeaving(was);
    setAfter(slide?.key);
    const t = setTimeout(() => setLeaving(null), 320);
    return () => clearTimeout(t);
  }, [slide]);

  const running = auto && !held && at < n - 1;
  useEffect(() => {
    if (!running) return undefined;
    let raf;
    let last = performance.now();
    const step = (now) => {
      if (document.hidden) { last = now; raf = requestAnimationFrame(step); return; }
      tRef.current += now - last;
      last = now;
      paint();
      if (tRef.current >= dur) { tRef.current = 0; setI((k) => Math.min(n - 1, k + 1)); return; }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [running, dur, n, at]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const key = (e) => {
      if (!stage.current?.isConnected || e.target.closest?.('input,textarea')) return;
      if (e.key === 'ArrowRight') go(at + 1);
      if (e.key === 'ArrowLeft') go(at - 1);
      if (e.key === 'n' || e.key === 'N') sound.skipTrack();
      if (e.key === ' ') { e.preventDefault(); setAuto((a) => !a); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [at, go, sound.skipTrack]);

  const [mounted, setMounted] = useState(false);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => { setI(0); tRef.current = 0; }, [label]);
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
  const inChapter = slides.map((s, k) => [s, k]).filter(([s]) => !s.bridge && (!chapter || s.chapter === chapter));
  const total = slides.filter((s) => !s.bridge).length;
  const shown = Math.min(total, slides.slice(0, at + 1).filter((s) => !s.bridge).length + (slide?.bridge ? 1 : 0));

  const interactive = (el) => el.closest?.('button,a,input,select,label,[data-interactive]');
  const onUp = (e) => {
    setHeld(false);
    const d = touch.current;
    touch.current = null;
    if (!d || d.moved) return;
    if (Date.now() - d.at > 450) return;
    if (interactive(e.target)) return;
    const r = stage.current.getBoundingClientRect();
    if (e.clientX - r.left < r.width * 0.32) go(at - 1); else go(at + 1);
  };

  if (!mounted) return null;
  return createPortal(
    <div className="story" onPointerDownCapture={sound.unlock} role="dialog" aria-modal="true" aria-roledescription="스토리" aria-label={label}>
      {slide && <Backdrop photo={slide.photo} bg={slide.bg} ambient />}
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
            <Backdrop photo={slide.photo} bg={slide.bg} />
            <div className="story-bars" aria-hidden="true">
              {inChapter.map(([s, k]) => (
                <i key={s.key}>
                  {k === at
                    ? <b key="now" ref={bar} style={{ width: `${Math.min(100, (tRef.current / dur) * 100)}%` }} />
                    : <b key={k < at ? 'done' : 'next'} style={{ width: k < at ? '100%' : '0%' }} />}
                </i>
              ))}
            </div>

            <div className="story-top">
              <span className="story-now-pill">
                {sound.on && sound.now ? (
                  <>
                    <span className={`eq-bars${sound.blocked ? ' paused' : ''}`} aria-hidden="true"><i /><i /><i /></span>
                    <em>{sound.now.track} · {sound.now.artist}</em>
                  </>
                ) : (
                  <em>{chapter ?? label}</em>
                )}
              </span>
              <span className="story-n">{shown}/{total}</span>
              {sound.on && (
                <button className="story-play" onClick={sound.skipTrack} title="다음 노래로 전환 (N)" aria-label="다음 노래">
                  <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3.5l6.5 4.5L3 12.5zM11.5 3.5v9" fill="currentColor" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
                </button>
              )}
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

            {[leaving && leaving.key !== slide.key ? leaving : null, slide].filter(Boolean).map((sl) => (sl === slide
              ? <div key={sl.key} ref={body} className={`story-body${after === slide.key ? ' after' : ''}`}><StoryClock.Provider value={clock}>{sl.node}</StoryClock.Provider></div>
              : <div key={sl.key} className="story-body leaving" aria-hidden="true"><StoryClock.Provider value={NO_CLOCK}>{sl.node}</StoryClock.Provider></div>))}
          </div>

          <button className="story-nav next" onClick={() => go(at + 1)} disabled={at === n - 1} aria-label="다음">
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M8 4l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
        </div>
      )}

      <p className="story-kbd-hint">← → 카드 이동 · Space 일시정지 · N 다음 곡 · Esc 닫기</p>
    </div>,
    document.body,
  );
}

/** Story cards or the full list, remembered per page. */
export function useStoryView(name, defaultView = 'list') {
  const key = `pc-view-${name}`;
  const [view, setView] = useState(defaultView);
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
