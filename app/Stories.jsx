'use client';

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { hiRes } from '@/lib/hires';

const DEFAULT_DUR = 5800;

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

const VOL = 0.88;
const XFADE_S = 1.55;
const END_XFADE_S = 2.0;
const MAX_PLAY_S = 26.5;

const SILENCE = 'data:audio/wav;base64,UklGRkQDAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YSADAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==';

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

/**
 * Hardware-thread Web Audio ramp (zero JS-timer jitter or clicks).
 * Falls back to smooth rAF volume ramp when AudioContext is unavailable.
 */
function rampGain(audio, ctx, target, durSec = XFADE_S) {
  const token = {};
  audio._fade = token;
  const to = Math.max(0, Math.min(1, target));
  const g = audio._gain;
  if (g && ctx && ctx.state === 'running') {
    const now = ctx.currentTime;
    const cur = Math.max(0, Math.min(1, audio._lv ?? g.gain.value));
    try {
      g.gain.cancelScheduledValues(now);
      g.gain.setValueAtTime(cur, now);
      if (durSec <= 0.02) {
        g.gain.setValueAtTime(to, now);
      } else {
        g.gain.linearRampToValueAtTime(to, now + durSec);
      }
      audio._lv = to;
      return new Promise((res) => setTimeout(() => res(audio._fade === token), Math.round(durSec * 1000) + 30));
    } catch {
      // Fall through to rAF ramp
    }
  }
  const from = audio._lv ?? (g ? g.gain.value : audio.volume);
  const start = performance.now();
  const ms = Math.max(20, durSec * 1000);
  return new Promise((done) => {
    const step = () => {
      if (audio._fade !== token) { done(false); return; }
      const p = Math.min(1, (performance.now() - start) / ms);
      const e = to > from ? Math.sin((p * Math.PI) / 2) : 1 - Math.cos((p * Math.PI) / 2);
      const v = Math.max(0, Math.min(1, from + (to - from) * e));
      audio._lv = v;
      if (g) g.gain.value = v;
      else audio.volume = v;
      if (p < 1) requestAnimationFrame(step);
      else done(true);
    };
    requestAnimationFrame(step);
  });
}

function setInstant(audio, ctx, v) {
  audio._fade = {};
  const x = Math.max(0, Math.min(1, v));
  audio._lv = x;
  if (audio._gain && ctx) {
    try {
      audio._gain.gain.cancelScheduledValues(ctx.currentTime);
      audio._gain.gain.setValueAtTime(x, ctx.currentTime);
      return;
    } catch { /* fallback */ }
  }
  if (audio._gain) audio._gain.gain.value = x;
  else audio.volume = x;
}

/** Wait until the audio element has buffered enough to play smoothly (or timeout). */
function waitCanPlay(audio, ms = 2200) {
  if (audio.readyState >= 3) return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      audio.removeEventListener('canplay', finish);
      audio.removeEventListener('loadeddata', finish);
      audio.removeEventListener('error', finish);
      clearTimeout(t);
      resolve();
    };
    const t = setTimeout(finish, ms);
    audio.addEventListener('canplay', finish, { once: true });
    audio.addEventListener('loadeddata', finish, { once: true });
    audio.addEventListener('error', finish, { once: true });
  });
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
  const currentKey = useRef(null);
  const currentAct = useRef(null);
  const playedKeys = useRef(new Set());
  const slidesOnSong = useRef(0);
  const swapToken = useRef(null);
  const switching = useRef(false);
  const atRef = useRef(at);
  atRef.current = at;
  const onRef = useRef(on);
  onRef.current = on;
  const ctx = useRef(null);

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
            // Seamlessly roll into the next song matching the current slide (or loop smoothly if only 1)
            cycleSlideSong.current();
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

  /**
   * Pre-buffer incoming preview FIRST while outgoing keeps playing cleanly,
   * then launch synchronized hardware Web Audio crossfade (zero gap/stutter).
   */
  const crossfadeTo = async (song, actTag) => {
    const k = songKey(song);
    if (!k) return false;
    const token = {};
    swapToken.current = token;
    switching.current = true;

    const p = await fetchPreview(song);
    if (swapToken.current !== token || !onRef.current || !p?.url) {
      if (swapToken.current === token) switching.current = false;
      return false;
    }

    const [d0, d1] = deck();
    const outgoing = live.current === 0 ? d0 : d1;
    const incoming = live.current === 0 ? d1 : d0;

    // Load & pre-buffer incoming silently while outgoing continues uninterrupted
    setInstant(incoming, ctx.current, 0);
    incoming.src = p.url;
    incoming.load();
    await waitCanPlay(incoming);
    if (swapToken.current !== token || !onRef.current) {
      if (swapToken.current === token) switching.current = false;
      return false;
    }

    try {
      await wake();
      await incoming.play();
      if (!running()) {
        setBlocked(true);
        switching.current = false;
        return false;
      }
      setBlocked(false);
    } catch {
      setBlocked(true);
      switching.current = false;
      return false;
    }

    if (swapToken.current !== token || !onRef.current) {
      incoming.pause();
      if (swapToken.current === token) switching.current = false;
      return false;
    }

    // Both decks are active — execute synchronized overlapping crossfade!
    live.current = live.current === 0 ? 1 : 0;
    currentKey.current = k;
    currentAct.current = actTag ?? null;
    playedKeys.current.add(k);
    slidesOnSong.current = 1;
    setNow({
      artist: song.track ? song.artist : p.artist,
      track: song.track ?? p.track,
      cover: song.cover ?? null,
    });

    const hasOutgoing = !outgoing.paused && outgoing.src !== SILENCE && (outgoing._lv ?? 0) > 0.02;
    if (hasOutgoing) {
      rampGain(outgoing, ctx.current, 0, XFADE_S).then((ok) => {
        if (ok && swapToken.current === token) outgoing.pause();
      });
    } else {
      setInstant(outgoing, ctx.current, 0);
      outgoing.pause();
    }
    rampGain(incoming, ctx.current, VOL, hasOutgoing ? XFADE_S : 0.75).finally(() => {
      if (swapToken.current === token) switching.current = false;
    });
    return true;
  };

  /** Try candidates from `list` in order; when `avoidPlayed` is true, prefer songs not yet played in this story. */
  const playFirstValid = async (list, actTag, { avoidPlayed = true, skipKey = null } = {}) => {
    const ordered = avoidPlayed
      ? [
          ...list.filter((s) => !playedKeys.current.has(songKey(s))),
          ...list.filter((s) => playedKeys.current.has(songKey(s))),
        ]
      : list;
    for (const song of ordered) {
      if (skipKey && songKey(song) === skipKey) continue;
      const ok = await crossfadeTo(song, actTag);
      if (ok) return true;
    }
    return false;
  };

  const cycleSlideSong = useRef(() => {});
  cycleSlideSong.current = () => {
    if (!onRef.current) return;
    const sl = slidesRef.current[atRef.current];
    const list = listOf(sl);
    // Prefer an unplayed candidate from this slide first, then any other song, else replay smoothly
    const unplayed = list.filter((x) => songKey(x) !== currentKey.current && !playedKeys.current.has(songKey(x)));
    const other = list.filter((x) => songKey(x) !== currentKey.current);
    const candidates = unplayed.length ? unplayed : (other.length ? other : list);
    if (candidates.length) playFirstValid(candidates, sl?.act ?? null, { avoidPlayed: false });
  };

  const tryPlay = useCallback(() => {
    prime();
    const a = decks.current?.[live.current];
    if (!a?.src || a.src === SILENCE) {
      const sl = slidesRef.current[atRef.current];
      const list = listOf(sl);
      if (list.length) playFirstValid(list, sl?.act ?? null, { avoidPlayed: !sl?.exact });
      return;
    }
    wake()
      .then(() => a.play())
      .then(() => { setBlocked(!running()); rampGain(a, ctx.current, VOL, 0.5); })
      .catch(() => setBlocked(true));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Reset play-history when story closes/reopens or switches period
  const firstSlideKey = slides[0]?.key ?? '';
  useEffect(() => {
    if (!open) return;
    playedKeys.current = new Set();
    slidesOnSong.current = 0;
  }, [open, firstSlideKey, slides.length]);

  // Card-to-song matching:
  // - Exact cards (the featured song is directly displayed on screen) always play their exact song.
  // - Non-exact cards stay continuous within the same 3–4 card Act so the mood flows naturally
  //   without jarring jumps, then crossfade cleanly into the next Act's mood-matched song.
  const slide = slides[at];
  useEffect(() => {
    if (!open || !on || blocked || !slide) return undefined;
    const list = listOf(slide);
    if (!list.length) return undefined;

    const cur = currentKey.current;
    const sameAct = Boolean(slide.act && currentAct.current && slide.act === currentAct.current);
    const leadKey = songKey(slide.song);

    if (cur) {
      if (slide.exact) {
        if (leadKey && leadKey === cur) {
          slidesOnSong.current += 1;
          return undefined;
        }
      } else if ((sameAct || slide.keep) && slidesOnSong.current < 4) {
        slidesOnSong.current += 1;
        return undefined;
      }
    }

    const t = setTimeout(() => {
      if (atRef.current !== at) return;
      playFirstValid(list, slide.act ?? null, {
        avoidPlayed: !slide.exact,
        skipKey: slide.exact ? null : cur,
      });
    }, cur ? 90 : 40);
    return () => clearTimeout(t);
  }, [at, on, open, blocked, slide?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  // Pre-fetch & pre-warm upcoming acts' previews so crossfades start immediately
  useEffect(() => {
    if (!open || !on) return;
    const seen = new Set();
    for (let k = at; k < Math.min(slides.length, at + 6); k += 1) {
      const sg = slides[k]?.song ?? slides[k]?.songs?.[0];
      const sk = songKey(sg);
      if (sg && !seen.has(sk)) {
        seen.add(sk);
        fetchPreview(sg).then((p) => warm(p?.url));
      }
    }
  }, [at, open, on, slides]);

  // Smooth fade-out on mute
  useEffect(() => {
    if (!open || on) return;
    const a = decks.current?.[live.current];
    if (a) rampGain(a, ctx.current, 0, 0.4).then((done) => { if (done) a.pause(); });
  }, [on, open]);

  useEffect(() => () => {
    for (const d of decks.current ?? []) d.pause();
    ctx.current?.close?.();
    // 다시 붙을 때 닫힌 소리판을 되살리려 들지 않게 비워 둔다
    decks.current = null;
    ctx.current = null;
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
    cycleSlideSong.current();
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

function Backdrop({ photo, bg, ambient }) {
  const src = photo ? hiRes(photo) : bg ?? null;
  const id = `${photo ? 'p' : 'b'}:${src ?? 'none'}`;
  const [layers, setLayers] = useState([{ id, src, photo: Boolean(photo) }]);
  useEffect(() => {
    setLayers((ls) => (ls[ls.length - 1]?.id === id ? ls : [...ls.slice(-1), { id, src, photo: Boolean(photo) }]));
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (layers.length < 2) return undefined;
    const t = setTimeout(() => setLayers((ls) => ls.slice(-1)), 750);
    return () => clearTimeout(t);
  }, [layers]);
  return layers.map((l) => (
    <span
      key={l.id}
      className={ambient ? 'story-ambient' : (l.photo ? 'story-photo' : 'story-bg')}
      style={l.src ? { backgroundImage: `url(${l.src})` } : undefined}
      aria-hidden="true"
    />
  ));
}

const NO_CLOCK = { restart: () => {} };

export default function Stories({ slides, label, head, onClose }) {
  const [i, setI] = useState(0);
  const [dir, setDir] = useState(1);
  const [auto, setAuto] = useState(true);
  const [held, setHeld] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const tRef = useRef(0);
  const bar = useRef(null);
  const stage = useRef(null);
  const touch = useRef(null);
  const n = slides.length;
  const at = Math.min(i, Math.max(0, n - 1));
  const slide = slides[at];
  const dur = slide?.dur ?? DEFAULT_DUR;

  const go = useCallback((k) => {
    const next = Math.max(0, Math.min(n - 1, k));
    setI((prev) => {
      if (next !== prev) setDir(next > prev ? 1 : -1);
      return next;
    });
    tRef.current = 0;
  }, [n]);

  const durRef = useRef(dur);
  durRef.current = dur;
  const paint = () => { if (bar.current) bar.current.style.width = `${Math.min(100, (tRef.current / durRef.current) * 100)}%`; };
  const clock = useMemo(() => ({ restart: () => { tRef.current = 0; paint(); } }), []); // eslint-disable-line react-hooks/exhaustive-deps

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

  // Simultaneous directional slide crossfade (ZERO blank gap between cards!)
  const [leaving, setLeaving] = useState(null);
  const shownSlide = useRef(null);
  useLayoutEffect(() => {
    const was = shownSlide.current;
    shownSlide.current = slide;
    if (!was || was.key === slide?.key) return undefined;
    setLeaving(was);
    const t = setTimeout(() => setLeaving(null), 380);
    return () => clearTimeout(t);
  }, [slide]);

  const running = auto && !held && !sheetOpen && at < n - 1;
  useEffect(() => {
    if (!running) return undefined;
    let raf;
    let last = performance.now();
    const step = (now) => {
      if (document.hidden) { last = now; raf = requestAnimationFrame(step); return; }
      tRef.current += now - last;
      last = now;
      paint();
      if (tRef.current >= dur) {
        tRef.current = 0;
        setDir(1);
        setI((k) => Math.min(n - 1, k + 1));
        return;
      }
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
  useEffect(() => { setI(0); setDir(1); tRef.current = 0; }, [label]);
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
    slides.forEach((s, k) => {
      const ch = s.chapter;
      if (ch && !out.some((c) => c.name === ch)) out.push({ name: ch, start: k });
    });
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
      <div className={`story-head${sheetOpen ? ' mobile-open' : ''}`}>
        <div className="story-head-in" onClick={(e) => { if (e.target.closest('button')) setSheetOpen(false); }}>
          {head}
          {chapters.length > 1 && (
            <nav className="story-ch" aria-label="부문">
              {chapters.map((c) => (
                <button key={c.name} className="chip" aria-pressed={c.name === chapter} onClick={() => { go(c.start); setSheetOpen(false); }}>{c.name}</button>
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
        <div className="story-theater">
          <div className="story-wrap">
            <button className="story-nav prev" onClick={() => go(at - 1)} disabled={at === 0} aria-label="이전">
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12 4l-6 6 6 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>

            <div
              ref={stage}
              className="story-stage"
              data-dir={dir > 0 ? 'fwd' : 'back'}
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
                {(head || chapters.length > 1) && (
                  <button className="story-play mobile-only" onClick={() => setSheetOpen((v) => !v)} aria-label="목차 및 기간">
                    <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
                  </button>
                )}
                {sound.on && (
                  <button className="story-play" onClick={sound.skipTrack} title="이 카드의 다른 노래 (N)" aria-label="다른 노래">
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
                {onClose && (
                  <button className="story-play mobile-only" onClick={onClose} aria-label="닫기">
                    <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" /></svg>
                  </button>
                )}
              </div>

              {[leaving && leaving.key !== slide.key ? leaving : null, slide].filter(Boolean).map((sl) => (sl === slide
                ? <div key={sl.key} className="story-body entering"><StoryClock.Provider value={clock}>{sl.node}</StoryClock.Provider></div>
                : <div key={sl.key} className="story-body leaving" aria-hidden="true"><StoryClock.Provider value={NO_CLOCK}>{sl.node}</StoryClock.Provider></div>))}
            </div>

            <button className="story-nav next" onClick={() => go(at + 1)} disabled={at === n - 1} aria-label="다음">
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M8 4l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
          </div>

          <aside className="story-rail" aria-label="스토리 정보">
            <div className="rail-card">
              <p className="rail-k">NOW PLAYING</p>
              {sound.on && sound.now ? (
                <div className="rail-now">
                  <span className={`eq-bars${sound.blocked ? ' paused' : ''}`} aria-hidden="true"><i /><i /><i /></span>
                  <div>
                    <b>{sound.now.track}</b>
                    <span>{sound.now.artist}</span>
                  </div>
                </div>
              ) : (
                <p className="rail-muted">{sound.on ? '미리듣기 준비 중…' : '소리 꺼짐'}</p>
              )}
              <div className="rail-ctrls">
                <button onClick={() => setAuto((a) => !a)}>{auto ? '일시정지' : '자동 재생'}</button>
                <button onClick={sound.toggle}>{sound.on ? '음소거' : '소리 켜기'}</button>
                {sound.on && <button onClick={sound.skipTrack}>다른 곡 ⏭</button>}
              </div>
            </div>

            {chapters.length > 1 && (
              <div className="rail-card rail-chapters">
                <p className="rail-k">CHAPTERS</p>
                <ol>
                  {chapters.map((c, idx) => (
                    <li key={c.name}>
                      <button aria-current={c.name === chapter ? 'step' : undefined} onClick={() => go(c.start)}>
                        <span>{String(idx + 1).padStart(2, '0')}</span>
                        <b>{c.name}</b>
                      </button>
                    </li>
                  ))}
                </ol>
              </div>
            )}

            <p className="rail-hint">← → 이동 · Space 일시정지 · N 다른 곡 · Esc 닫기</p>
          </aside>
        </div>
      )}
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
