'use client';

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { hiRes } from '@/lib/hires';

// a card with nothing moving stays four seconds, up to five with more to read
const readTime = (chars) => Math.min(5000, Math.max(4000, 3400 + chars * 8));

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
 * Music matches the screen: each card names the songs it shows or is about
 * (`song` first, then `songs`; { artist, track }, or { artist, artist_key,
 * album? } for the listener's most played by them). A song keeps playing
 * while the cards still show it and crossfades into another when they don't.
 * `keep`: a card with nothing to match, which keeps what's playing. Sound can
 * be turned off; the choice is kept.
 *
 * slides: [{ key, bg?, photo?, chapter?, dur?, song?, songs?, keep?, about?, node }]. `photo` fills the card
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
    // v: answers the browser kept from before a matching fix are not reused
    previews.set(k, fetch(`/api/preview?v=3&${q}`).then((r) => (r.ok ? r.json() : null)).catch(() => null));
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
  const from = level(audio);
  const start = performance.now();
  return new Promise((done) => {
    const step = () => {
      if (audio._fade !== token) { done(false); return; }
      const p = Math.min(1, (performance.now() - start) / ms);
      const e = to > from ? Math.sin((p * Math.PI) / 2) : 1 - Math.cos((p * Math.PI) / 2);
      put(audio, from + (to - from) * e);
      if (p < 1) setTimeout(step, 16); else done(true);
    };
    step();
  });
}
// Levels are written straight onto the gain (or the element's volume) and
// remembered here. Scheduled Web Audio ramps were tried first: one started
// while another was still running on the same gain throws, and that left a
// deck silent — the song "not heard" now and then.
function put(audio, v) {
  const x = Math.max(0, Math.min(1, v));
  audio._lv = x;
  const g = audio._gain;
  if (g) {
    g.gain.value = x; // small steps, ~60 a second: no automation timeline to collide
  } else audio.volume = x;
}
const setLevel = (audio, v) => { audio._fade = {}; put(audio, v); };
const level = (audio) => audio._lv ?? (audio._gain ? audio._gain.gain.value : audio.volume);

const VOL = 0.85;
// a change of song: the old one eases out, a breath of quiet, the new one eases in
const FADE_OUT = 1000;
const GAP = 250;
const FADE_IN = 1400;
const XFADE = FADE_OUT + GAP; // how early before a preview ends the change starts
// no song runs on longer than this: the next one comes in
const MAX_PLAY = 22;
// a tenth of a second of silence, to start a player inside a tap
const SILENCE = 'data:audio/wav;base64,UklGRkQDAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YSADAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==';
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
  // What plays is what's on screen. Each card lists the songs it shows or
  // is about (`songs`, led by `song`); the song playing carries on as long
  // as the card showing is one it belongs to, and only a card it doesn't
  // belong to brings in one of its own — with the card, the old one fading
  // out under it. After
  // MAX_PLAY seconds a song gives way to another the card shows. A card
  // with `keep` (nothing to match) keeps whatever is playing. A card that is
  // `about` one song (its `song`) brings that one in. A song plays once, unless
  // a card has nothing else of its own to play.
  const slidesRef = useRef(slides);
  slidesRef.current = slides;
  const heard = useRef(new Map()); // song key -> { pos, done, from }; done once it has played
  const current = useRef(null); // key of the song playing
  const startedAt = useRef(0);
  const swap = useRef(null); // the change of song under way
  const tired = useRef(false); // played its time: changes at the next card
  const [veil, setVeil] = useState(false); // the card waits while the song changes
  const [coming, setComing] = useState(null); // the song it changes to
  const [retry, setRetry] = useState(0);
  const fails = useRef({ at: -1, n: 0 });
  const switching = useRef(false);
  const atRef = useRef(at);
  atRef.current = at;
  const listOf = (sl) => {
    if (!sl) return [];
    const out = []; const seen = new Set();
    for (const x of [sl.song, ...(sl.songs ?? [])]) { const k = songKey(x); if (x && !seen.has(k)) { seen.add(k); out.push(x); } }
    return out;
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
        // near the end of a song, the next one comes in over it
        const near = () => {
          if (d !== decks.current[live.current] || switching.current || d.src === SILENCE) return;
          const h0 = heard.current.get(current.current);
          const long = h0 && d.currentTime - (h0.from ?? 0) > MAX_PLAY;
          const ending = d.duration && d.duration - d.currentTime < XFADE / 1000 + 0.4;
          if (long) tired.current = true; // (acted on at the next card, not mid-card)
          if (ending) {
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
  // sound needs a tap first on phones: the element and the audio context both
  const running = () => !ctx.current || ctx.current.state === 'running';
  // resume() can hang on an iPhone outside a tap: never wait on it for long
  const wake = () => Promise.race([
    (ctx.current?.resume?.() ?? Promise.resolve()).catch(() => {}),
    new Promise((r) => setTimeout(r, 300)),
  ]);
  const start = (a) => wake().then(() => a.play()).then(() => {
    if (!running()) { setBlocked(true); return false; }
    setBlocked(false);
    return true;
  });
  // Phones let sound start only inside a tap. On every tap (and as the story
  // opens, still inside the tap that opened it) the audio context is made and
  // resumed and both players are started once on a moment of silence, so
  // later changes of song, which come after a network wait, are allowed.
  const prime = () => {
    const ds = deck();
    const c = ctx.current;
    if (c && !c._watched) {
      c._watched = true;
      c.onstatechange = () => { if (c.state === 'running') setBlocked(false); else if (onRef.current && c.state !== 'closed') setBlocked(true); };
    }
    try { c?.resume?.(); } catch { /* not allowed yet */ }
    for (const d of ds) {
      if (d._primed || !d.paused) continue;
      if (!d.src) d.src = SILENCE;
      const p = d.play();
      if (p) p.then(() => { d._primed = true; if (d.src === SILENCE) d.pause(); else if (d !== ds[live.current]) d.pause(); }).catch(() => {});
    }
  };
  const tryPlay = useCallback(() => {
    prime();
    const a = decks.current?.[live.current];
    if (a?.src === SILENCE) { playNext.current(); return; }
    if (!a?.src) { playNext.current(); return; }
    a.play().then(() => (ctx.current?.resume?.() ?? Promise.resolve())).then(() => { setBlocked(!running()); fade(a, VOL, 500); }).catch(() => setBlocked(true));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const onRef = useRef(on);
  onRef.current = on;
  // change to `song`: the one playing eases out, then this one eases in
  const playSong = (song, then, comesIn) => {
    const k = songKey(song);
    switching.current = true;
    fetchPreview(song).then((p) => {
      if (!onRef.current || !p?.url) { switching.current = false; then?.(Boolean(p?.url)); return; }
      const [d0, d1] = deck();
      const playing = live.current === 0 ? d0 : d1;
      const next = live.current === 0 ? d1 : d0;
      const was = heard.current.get(current.current);
      if (was) was.done = true; // a song is heard once: it never comes back
      live.current = live.current === 0 ? 1 : 0;
      current.current = k;
      startedAt.current = performance.now();
      tired.current = false;
      const h = heard.current.get(k) ?? { pos: 0, done: false };
      h.from = h.pos;
      heard.current.set(k, h);
      const token = {};
      swap.current = token;
      next.src = p.url;
      setLevel(next, 0);
      const seek = () => { try { next.currentTime = h.pos; } catch { /* not loaded yet */ } };
      if (h.pos) { if (next.readyState >= 1) seek(); else next.addEventListener('loadedmetadata', seek, { once: true }); }
      // named as in the listening history (집에 돌아가는 길 stays itself), not as the catalog spells it
      const name = { artist: song.track ? song.artist : p.artist, track: song.track ?? p.track };
      setComing(name);
      const come = () => {
        if (swap.current !== token) return; // another change took over
        setNow(name);
        comesIn?.();
        start(next).then(() => fade(next, VOL, FADE_IN))
          .catch(() => setBlocked(true)).finally(() => { switching.current = false; });
      };
      if (!playing.paused && level(playing) > 0.02) {
        fade(playing, 0, FADE_OUT).then(() => {
          if (swap.current === token) playing.pause();
          setTimeout(come, GAP);
        });
      } else { setLevel(playing, 0); playing.pause(); come(); }
      then?.(true);
    });
  };
  const fresh = (k) => { const h = heard.current.get(k); return !h || !h.done; };
  // the card's songs, best first: its own lead song, then the others it
  // shows — leaving out a song that leads a card still to come. With `again`,
  // when every one has played, the card's first song comes back (from later in
  // its preview) rather than anything off screen.
  const choose = (k0, skip, again) => {
    const sl = slidesRef.current;
    const later = new Set(sl.slice(k0 + 1).map((x) => songKey(x?.song)).filter(Boolean));
    const own = songKey(sl[k0]?.song);
    const list = listOf(sl[k0]);
    const pick = list.find((x) => { const k = songKey(x); return k !== skip && fresh(k) && (k === own || !later.has(k)); });
    if (pick || !again) return pick ?? null;
    const back = list.find((x) => songKey(x) !== skip);
    if (back) { const h = heard.current.get(songKey(back)); if (h) { h.done = false; h.pos = 9; } }
    return back ?? null;
  };
  const playNext = useRef(() => {});
  playNext.current = (tries = 0, ending = false) => {
    if (!onRef.current || tries > 5) return;
    // a song that ran its time gives way to another this card shows; at the
    // very end of its preview, one of the card's songs comes round again
    const pick = choose(atRef.current, current.current, ending);
    if (!pick) return;
    playSong(pick, (ok) => {
      if (!ok) { heard.current.set(songKey(pick), { pos: 0, done: true }); playNext.current(tries + 1, ending); }
    });
  };

  // a card the playing song doesn't belong to brings in one of its own
  // (a card about one song — `about`, its `song` — brings that one in if it's still unheard)
  const slide = slides[at];
  const lead = slide?.about ? songKey(slide.song) : '';
  const belongs = !slide || slide.keep
    || (lead && fresh(lead) ? lead === current.current : listOf(slide).some((x) => songKey(x) === current.current));
  // A change of song always gets its time: the card holds back (its clock
  // stopped) while the old song eases out, and comes in as the new one rises.
  useEffect(() => {
    const needs = !belongs || (tired.current && !slide?.keep);
    if (!open || !on || !needs || blocked) return undefined;
    const pick = choose(at, tired.current ? current.current : null, true);
    if (!pick || songKey(pick) === current.current) return undefined;
    let done = false;
    const lift = () => { if (!done) { done = true; setVeil(false); } };
    const t = setTimeout(() => {
      if (atRef.current !== at) return;
      if (current.current) setVeil(true);
      // no preview for it: set it aside and try the card's next song
      playSong(pick, (ok) => { if (!ok) { heard.current.set(songKey(pick), { pos: 0, done: true }); lift(); const f = fails.current; if (f.at !== at) { f.at = at; f.n = 0; } if (++f.n <= 3) setRetry((r) => r + 1); } }, () => setTimeout(lift, 500));
    }, 120);
    const cap = setTimeout(lift, 4000); // never stuck behind a slow preview
    return () => { clearTimeout(t); clearTimeout(cap); lift(); };
  }, [at, belongs, on, open, retry, blocked]); // eslint-disable-line react-hooks/exhaustive-deps

  // the next run's song, loaded ahead
  useEffect(() => {
    if (!open || !on) return;
    for (let k = at + 1; k < Math.min(slides.length, at + 3); k += 1) {
      const sg = slides[k]?.song ?? slides[k]?.songs?.[0];
      if (sg) fetchPreview(sg).then((p) => warm(p?.url));
    }
  }, [at, open, on, slides]);

  // sound off fades it out
  useEffect(() => {
    if (!open || on) return;
    const a = decks.current?.[live.current];
    if (a) fade(a, 0, 500).then((done) => { if (done) a.pause(); });
  }, [on, open]);

  useEffect(() => () => { for (const d of decks.current ?? []) d.pause(); ctx.current?.close?.(); }, []);

  const toggle = useCallback(() => {
    setOn((v) => {
      const nv = !v;
      try { localStorage.setItem('pc-sound', nv ? 'on' : 'off'); } catch { /* private mode */ }
      if (nv) setTimeout(tryPlay, 0);
      return nv;
    });
  }, [tryPlay]);
  useLayoutEffect(() => { if (open && onRef.current) prime(); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  return { on, blocked, now, veil, coming, toggle, unlock: () => { prime(); if (on && (blocked || !running())) tryPlay(); } };
}

/**
 * The picture behind the card. A new one fades in over the last, which stays
 * until it has — swapping one for the other left a frame with neither, a
 * flash between cards.
 */
function Backdrop({ photo, bg }) {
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
    ? <span key={l.id} className={l.photo ? 'story-photo' : 'story-bg'} style={{ backgroundImage: `url(${l.src})` }} aria-hidden="true" />
    : null));
}

const NO_CLOCK = { restart: () => {} };

export default function Stories({ slides, label, head, onClose }) {
  const [i, setI] = useState(0);
  const [auto, setAuto] = useState(true);
  const [held, setHeld] = useState(false);
  // the card's elapsed time lives in a ref and is painted straight onto the
  // bar: a state update every frame re-rendered the whole story 60 times a second
  const tRef = useRef(0);
  const bar = useRef(null);
  const stage = useRef(null);
  const touch = useRef(null);
  const n = slides.length;
  const at = Math.min(i, n - 1);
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
  useEffect(() => { if (i > n - 1) go(n - 1); }, [i, n, go]);
  // the next cards' pictures, fetched and decoded before they're needed
  useEffect(() => {
    for (let k = at + 1; k < Math.min(n, at + 3); k += 1) {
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
  // the card going out eases away under the one coming in, instead of vanishing
  const [leaving, setLeaving] = useState(null);
  const [after, setAfter] = useState(null);
  const shownSlide = useRef(null);
  // (before paint, so the new card never shows a frame on top of the old one)
  useLayoutEffect(() => {
    const was = shownSlide.current;
    shownSlide.current = slide;
    if (!was || was.key === slide?.key) return undefined;
    setLeaving(was);
    setAfter(slide?.key); // kept for the card's whole life: dropping it midway would jump its animation
    const t = setTimeout(() => setLeaving(null), 300);
    return () => clearTimeout(t);
  }, [slide]);
  // the clock that moves the cards on
  const running = auto && !held && !sound.veil && at < n - 1;
  useEffect(() => {
    if (!running) return undefined;
    let raf;
    let last = performance.now();
    const step = (now) => {
      if (document.hidden) { last = now; raf = requestAnimationFrame(step); return; }
      // the step is read before the update runs: React may run it later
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
      if (e.key === ' ' && document.activeElement === stage.current) { e.preventDefault(); setAuto((a) => !a); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [at, go]);

  const [mounted, setMounted] = useState(false);
  const close = useRef(onClose);
  close.current = onClose;
  // a different story (another period) starts from its first card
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
  // the short lines between parts only hold time: no bar, no number of their own
  const inChapter = slides.map((s, k) => [s, k]).filter(([s]) => !s.bridge && (!chapter || s.chapter === chapter));
  const total = slides.filter((s) => !s.bridge).length;
  const shown = Math.min(total, slides.slice(0, at + 1).filter((s) => !s.bridge).length + (slide?.bridge ? 1 : 0));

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
    <div className="story" onPointerDownCapture={sound.unlock} role="dialog" aria-modal="true" aria-roledescription="스토리" aria-label={label}>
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
            <i key={s.key}>{k === at
              ? <b key="now" ref={bar} style={{ width: `${Math.min(100, (tRef.current / dur) * 100)}%` }} />
              : <b key={k < at ? 'done' : 'next'} style={{ width: k < at ? '100%' : '0%' }} />}</i>
          ))}
        </div>
        <div className="story-top">
          <span className="story-now">{sound.on && sound.now
            ? <><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 12.5V3.5l7-1.5v9" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /><circle cx="4.3" cy="12.5" r="1.8" fill="currentColor" /><circle cx="11.3" cy="11" r="1.8" fill="currentColor" /></svg><em>{sound.now.track} · {sound.now.artist}</em></>
            : chapter ?? ''}</span>
          <span className="story-n">{shown} / {total}</span>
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
        {/* one keyed list, so the card going out is the same element, not a fresh copy restarting its animations */}
        {[leaving && leaving.key !== slide.key ? leaving : null, slide].filter(Boolean).map((sl) => (sl === slide
          ? <div key={sl.key} ref={body} className={`story-body${sound.veil ? ' veiled' : ''}${after === slide.key ? ' after' : ''}`}><StoryClock.Provider value={clock}>{sl.node}</StoryClock.Provider></div>
          : <div key={sl.key} className="story-body leaving" aria-hidden="true"><StoryClock.Provider value={NO_CLOCK}>{sl.node}</StoryClock.Provider></div>))}
        {sound.veil && sound.coming && (
          <div className="story-next" aria-hidden="true"><i>♪</i><b>{sound.coming.track}</b><em>{sound.coming.artist}</em></div>
        )}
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
