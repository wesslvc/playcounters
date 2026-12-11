'use client';

import { useEffect, useRef, useState } from 'react';
import { readExif, caption } from './exif';
import { drawPersonal, makerLogoFile, TYPE_SETS } from './frame';

/**
 * The personal frame: my own photos, one frame each, with my mark and name
 * instead of 필름곳간's film strip and credits. Each photo's camera and
 * settings come from its own EXIF; the fields here fill in what a photo is
 * missing (editing apps often strip it), and the place goes on every photo.
 * Nothing leaves the browser.
 */

const KEEP = 'pc-exif-personal';
const BUILT_IN = '/exif/logos/magpie-small.svg';

const loadImage = (src) => new Promise((resolve, reject) => {
  const im = new Image();
  im.onload = () => resolve(im);
  im.onerror = () => reject(new Error('이 형식은 이 브라우저에서 열 수 없어요. JPEG로 올려 주세요.'));
  im.src = typeof src === 'string' ? src : URL.createObjectURL(src);
});

async function logoData(file) {
  const im = await loadImage(file);
  const s = Math.min(1, 512 / Math.max(im.naturalWidth, im.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(im.naturalWidth * s);
  c.height = Math.round(im.naturalHeight * s);
  c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
  return c.toDataURL('image/png');
}

const toFile = (canvas, name) => new Promise((resolve) => canvas.toBlob((b) => resolve(new File([b], name, { type: 'image/jpeg' })), 'image/jpeg', 0.95));
const EMPTY = { make: '', model: '', settings: '', lens: '', taken: '' };

export default function Personal() {
  const [name, setName] = useState('1.slvc');
  const [custom, setCustom] = useState(null); // a logo picked on this device
  const [logo, setLogo] = useState(null);
  const [photos, setPhotos] = useState([]); // { img, lines, makerLogo }
  const [fill, setFill] = useState(EMPTY); // for photos without the details
  const [place, setPlace] = useState('');
  const [note, setNote] = useState(null);
  const [busy, setBusy] = useState(false);
  const [makers, setMakers] = useState({}); // maker logo file -> Image
  const [type, setType] = useState('newsreader'); // the frame's type set
  const [, setLoaded] = useState(0);
  const canvases = useRef([]);

  useEffect(() => {
    try {
      const kept = JSON.parse(localStorage.getItem(KEEP) ?? 'null');
      if (kept?.name) setName(kept.name);
      if (kept?.logo) setCustom(kept.logo);
      if (TYPE_SETS[kept?.type]) setType(kept.type);
    } catch { /* first visit */ }
  }, []);
  const keep = (next) => { try { localStorage.setItem(KEEP, JSON.stringify({ type, ...next })); } catch { setNote('로고가 너무 커서 이 기기에 저장하지 못했어요.'); } };
  // the chosen set's fonts come from the web: draw again once they are in
  const T = TYPE_SETS[type];
  useEffect(() => {
    const fams = [T.name.font, T.body, T.mono].map((f) => `${T.name.style || ''} 400 40px ${f}`);
    Promise.all(fams.map((f) => document.fonts?.load?.(f, 'Aa1'))).finally(() => setLoaded((n) => n + 1));
  }, [type]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { loadImage(custom || BUILT_IN).then(setLogo).catch(() => setLogo(null)); }, [custom]);

  async function addPhotos(files) {
    setNote(null);
    const got = [];
    for (const f of files) {
      try {
        const lines = caption(readExif(await f.arrayBuffer()));
        got.push({ img: await loadImage(f), lines });
      } catch (e) { setNote(e.message); }
    }
    setPhotos((p) => {
      const all = [...p, ...got];
      // the fields start from the first photo that has the details
      const src = all.find((x) => x.lines.make || x.lines.model || x.lines.settings);
      if (src) setFill((f) => (Object.values(f).some(Boolean) ? f : { ...EMPTY, ...src.lines }));
      return all;
    });
  }

  // each photo's own details, the fields filling the gaps
  const linesOf = (ph) => {
    const own = ph.lines;
    const has = own.make || own.model || own.settings;
    return has ? { ...own, lens: own.lens || fill.lens, taken: own.taken || fill.taken } : fill;
  };

  const files = photos.map((ph) => makerLogoFile(linesOf(ph).make, linesOf(ph).model));
  useEffect(() => {
    files.filter((f) => f && !(f in makers)).forEach((f) => {
      loadImage(f).then((im) => setMakers((m) => ({ ...m, [f]: im }))).catch(() => setMakers((m) => ({ ...m, [f]: null })));
    });
  });

  useEffect(() => {
    photos.forEach((ph, i) => {
      const c = canvases.current[i];
      if (c) drawPersonal(c, ph.img, { ...linesOf(ph), name, place, no: i + 1, makerLogo: makers[files[i]] ?? null }, logo, T);
    });
  });

  async function saveAll() {
    setBusy(true);
    try {
      const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const out = [];
      for (let i = 0; i < photos.length; i += 1) out.push(await toFile(canvases.current[i], `${stamp}-${name || 'photo'}-${i + 1}.jpg`));
      if (navigator.canShare?.({ files: out })) {
        try { await navigator.share({ files: out }); return; } catch (err) { if (err.name === 'AbortError') return; }
      }
      for (const f of out) {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(f);
        a.download = f.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        await new Promise((r) => setTimeout(r, 300));
      }
    } finally { setBusy(false); }
  }

  const set = (k) => (e) => setFill((l) => ({ ...l, [k]: e.target.value }));
  return (
    <>
      <section className="ex-sec">
        <h2><small>01</small>나</h2>
        <div className="ex-me">
          <label className="ex-logo">
            <input type="file" accept="image/png,image/svg+xml,image/*" onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              try { const d = await logoData(f); setCustom(d); keep({ name, logo: d }); } catch (err) { setNote(err.message); }
            }} />
            <img src={custom || BUILT_IN} alt="" />
          </label>
          <div className="ex-me-side">
            <input value={name} aria-label="이름" onChange={(e) => { setName(e.target.value); keep({ name: e.target.value, logo: custom }); }} />
            {custom && <button className="ex-reset" onClick={() => { setCustom(null); keep({ name, logo: null }); }}>기본 로고로</button>}
            <p className="ex-hint">로고를 누르면 다른 이미지로 바꿀 수 있어요. 이 기기에만 기억해요.</p>
          </div>
        </div>
      </section>

      <section className="ex-sec">
        <h2><small>02</small>사진 <small>{photos.length ? `${photos.length}장` : ''}</small></h2>
        <label className="ex-slot ex-add">
          <input type="file" accept="image/jpeg,image/*" multiple onChange={(e) => { addPhotos([...(e.target.files || [])]); e.target.value = ''; }} />
          <b>{photos.length ? '사진 더 넣기' : '사진 고르기'}</b>
          <span>여러 장 한 번에 골라도 돼요. 한 장마다 프레임이 하나씩 나와요.</span>
        </label>
        {note && <p className="ex-note">{note}</p>}
      </section>

      {photos.length > 0 && (
        <>
          <section className="ex-sec">
            <h2><small>03</small>촬영 정보</h2>
            <div className="ex-fields">
              <label className="ex-wide">장소<input value={place} onChange={(e) => setPlace(e.target.value)} placeholder="Seongsu, Seoul" /></label>
              <label>제조사<input value={fill.make} onChange={set('make')} placeholder="FUJIFILM" /></label>
              <label>기종<input value={fill.model} onChange={set('model')} placeholder="X100V" /></label>
              <label>설정<input value={fill.settings} onChange={set('settings')} placeholder="23mm  F/2  1/250s  ISO200" /></label>
              <label>날짜<input value={fill.taken} onChange={set('taken')} placeholder="2026.11.27 14:03" /></label>
            </div>
            <div className="ex-type" role="radiogroup" aria-label="글씨체">
              <span>글씨체</span>
              {Object.entries(TYPE_SETS).map(([k, t]) => (
                <button key={k} role="radio" aria-checked={type === k} onClick={() => { setType(k); keep({ name, logo: custom, type: k }); }}>
                  <i style={{ fontFamily: t.name.font, fontStyle: t.name.style || 'normal', fontWeight: t.name.weight }}>{name || '1.slvc'}</i>
                  <small style={{ fontFamily: t.body }}>{t.label}</small>
                </button>
              ))}
            </div>
            <p className="ex-hint">카메라·설정은 사진마다 자기 촬영 정보를 써요. 위 칸은 촬영 정보가 지워진 사진에만 들어가요. 장소는 모든 사진에 들어가고, 영어로 적으면 잘 어울려요.</p>
          </section>

          <section className="ex-sec">
            <h2><small>04</small>미리보기</h2>
            <div className="ex-out">
              {photos.map((ph, i) => (
                <figure key={i}>
                  <canvas ref={(c) => { canvases.current[i] = c; }} />
                  <figcaption>
                    {i + 1}번째
                    <button className="ex-reset ex-del" onClick={() => setPhotos((p) => p.filter((_, k) => k !== i))}>빼기</button>
                  </figcaption>
                </figure>
              ))}
            </div>
            <button className="ex-save" onClick={saveAll} disabled={busy}>{busy ? '만드는 중…' : `${photos.length}장 저장하기`}</button>
          </section>
        </>
      )}
    </>
  );
}
