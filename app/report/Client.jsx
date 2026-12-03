'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ROUNDS, KINDS, PLACES, CLUSTERS, problems, isBanned, guessKind, startPoint, homeArea } from '@/lib/report/places';
import { fits, sizeToFit, SMALL_1, SMALL_2 } from '@/lib/report/fit';
import { fillSection, fillForm, headerXml } from '@/lib/report/hwpx';
import { formHtml, overflowing, FORM_CSS } from '@/lib/report/preview';

/**
 * 개인 교외체험학습 서류: the school's application and report forms for both
 * rounds, filled in. The student enters their details once, picks the places
 * for each round (the school's rules checked as they go), has the texts
 * written (and can edit them), sees each form drawn as it will print, and
 * downloads one .hwpx per round with both pages. Nothing entered is kept
 * anywhere: not on the server, not in the browser (a reload starts afresh).
 * Only the places (and, to find routes, the home address without its unit)
 * are sent, to have the texts and the picks written.
 */

const blank = { name: '', grade: '3', cls: '', num: '', address: '', phone: '', parent: '' };
// where the trips start when no home address is given: the school
const SCHOOL = '서울특별시 강동구 동남로 968 광문고등학교';
const blankText = { plan: '', study: '', experience: '' };


export default function Client() {
  const [me, setMe] = useState(blank);
  const [picks, setPicks] = useState({ 1: [], 2: [] });
  const [texts, setTexts] = useState({ 1: blankText, 2: blankText });
  const [dates, setDates] = useState({ 1: { applied: ROUNDS[1].applied, reported: ROUNDS[1].reported }, 2: { applied: ROUNDS[2].applied, reported: ROUNDS[2].reported } });
  const [round, setRound] = useState(1);
  const [custom, setCustom] = useState('');
  const [cands, setCands] = useState({ 1: [], 2: [] }); // the AI's candidates, more than needed
  const [likes, setLikes] = useState([]); // kinds of place the student prefers
  const [range, setRange] = useState('near'); // 'near': the neighbourhood; 'far': line 5 as far as 광화문
  const [oneStation, setOneStation] = useState(true);
  const [busy, setBusy] = useState(new Set()); // what is running: 'pick', 1, 2
  const start = (k) => setBusy((b) => new Set(b).add(k));
  const done = (k) => setBusy((b) => { const n = new Set(b); n.delete(k); return n; });
  const [note, setNote] = useState(null);

  const issues = problems(picks);
  const other = round === 1 ? 2 : 1;
  const list = picks[round];
  const need = ROUNDS[round].days.length;
  const usedElsewhere = new Set(picks[other].map((p) => p.name));
  const hasKind = (k) => list.some((p) => p.kind === k);

  function add(place) {
    setNote(null);
    if (isBanned(place.name)) { setNote(`${place.name}은 공사 중이라 갈 수 없어요.`); return; }
    if (list.some((p) => p.name === place.name)) { setPicks((ps) => ({ ...ps, [round]: list.filter((p) => p.name !== place.name) })); return; }
    if (usedElsewhere.has(place.name)) { setNote(`${place.name}은 ${ROUNDS[other].label}에 이미 있어요. 1차와 2차 장소는 겹치면 안 돼요.`); return; }
    if (list.length >= need) { setNote(`${ROUNDS[round].label}는 ${need}곳까지예요. 하나를 빼고 넣어 주세요.`); return; }
    if ((place.kind === 'mountain' || place.kind === 'stream') && hasKind(place.kind)) {
      setNote(`${KINDS[place.kind]}은 한 번에 한 곳만 돼요.`); return;
    }
    setPicks((ps) => ({ ...ps, [round]: [...list, place] }));
  }
  function addCustom() {
    const name = custom.trim();
    if (!name) return;
    add({ name, kind: guessKind(name) });
    setCustom('');
  }
  const move = (i, d) => setPicks((ps) => {
    const l = [...ps[round]];
    const j = i + d;
    if (j < 0 || j >= l.length) return ps;
    [l[i], l[j]] = [l[j], l[i]];
    return { ...ps, [round]: l };
  });

  // trips start from home when given, else from school
  const from = (homeArea(me.address) && startPoint(me.address)) || SCHOOL;

  async function aiPick() {
    if ((picks[1].length || picks[2].length) && !window.confirm('지금 고른 장소를 AI 추천으로 바꿀까요?')) return;
    start('pick'); setNote(null);
    try {
      const res = await fetch('/api/report/pick', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ start: from, likes, range, oneStation }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || '추천에 실패했어요');
      setPicks(j.picks);
      setCands(j.cands ?? { 1: [], 2: [] });
      setTexts({ 1: blankText, 2: blankText }); // the texts were written for the old places
      if (j.issues?.length) setNote(`AI 추천에 손볼 곳이 있어요: ${j.issues[0]}`);
    } catch (e) { setNote(e.message); } finally { done('pick'); }
  }

  async function write(r) {
    start(r); setNote(null);
    try {
      const res = await fetch('/api/report/write', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ round: r, places: picks[r], otherPlaces: picks[r === 1 ? 2 : 1] }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || '작성에 실패했어요');
      setTexts((t) => ({ ...t, [r]: { plan: j.plan.join('\n'), study: j.study, experience: j.experience } }));
    } catch (e) { setNote(`${ROUNDS[r].label}: ${e.message}`); } finally { done(r); }
  }

  const missing = ['name', 'cls', 'num', 'phone'].filter((k) => !String(me[k]).trim());
  const formData = (r) => ({
    ...me, places: picks[r], plan: texts[r].plan.split('\n'), study: texts[r].study, experience: texts[r].experience,
    applied: dates[r].applied, reported: dates[r].reported,
  });
  const textsFit = (r) => ['plan', 'study', 'experience'].every((k) => fits(texts[r][k], k).ok);
  const canPreview = (r) => !missing.length && picks[r].length === ROUNDS[r].days.length && texts[r].plan && texts[r].study && texts[r].experience;
  const canBuild = (r) => addrOk && !missing.length && picks[r].length === ROUNDS[r].days.length && texts[r].plan && texts[r].study && texts[r].experience && textsFit(r)
    && !problems(picks).some((m) => m.startsWith(ROUNDS[r].label) || !/^[12]차/.test(m));

  function download(r) {
    const bytes = fillForm(r, formData(r));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/hwp+zip' }));
    a.download = `${ROUNDS[r].label}_체험학습_신청서·보고서_${me.grade}${String(me.cls).padStart(2, '0')}${String(me.num).padStart(2, '0')}_${me.name}.hwpx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  const set = (k) => (e) => setMe((m) => ({ ...m, [k]: e.target.value }));
  const addrOk = !me.address.trim() || !!homeArea(me.address);
  const addrFit = !me.address || (sizeToFit(me.address, 'address1', SMALL_1) && sizeToFit(me.address, 'address2', SMALL_2));

  return (
    <div className="rp-page">
      <main className="rp">
        <h1>체험학습 서류</h1>
        <p className="rp-banner">여기에는 입력한 정보가 그 어떠한 것도 저장되지 않습니다. 새로고침하면 처음부터예요.</p>
        <p className="rp-sub">개인 교외체험학습 신청서와 결과보고서를 학교 양식(.hwpx) 그대로 채워 드려요. 1차와 2차 각각, 한 파일에 신청서·보고서 두 장이 들어가요.</p>

        <section className="rp-sec">
          <h2><small>01</small>내 정보</h2>
          <div className="rp-grid">
            <label>이름<input value={me.name} onChange={set('name')} placeholder="원은성" /></label>
            <label className="rp-short">학년<input value={me.grade} onChange={set('grade')} inputMode="numeric" /></label>
            <label className="rp-short">반<input value={me.cls} onChange={set('cls')} inputMode="numeric" placeholder="1" /></label>
            <label className="rp-short">번호<input value={me.num} onChange={set('num')} inputMode="numeric" placeholder="14" /></label>
            <label className="rp-wide"><span>집 주소 (서류용) <em>선택 · 신청서·보고서 주소란에 그대로 들어가요. "상일동역" 같은 역·건물 이름만은 안 되고, 도로명 주소로 써 주세요. 안 쓰면 주소란은 비고, 장소는 학교(광문고)에서 출발하는 걸로 골라요</em></span><input value={me.address} onChange={set('address')} placeholder="서울특별시 강동구 고덕로 333 고덕아르테온 105동 1203호" /></label>
            <label>전화번호<input value={me.phone} onChange={set('phone')} inputMode="tel" placeholder="010-0000-0000" /></label>
            <label><span>보호자 이름 <em>선택</em></span><input value={me.parent} onChange={set('parent')} placeholder="서명란 옆에 들어가요" /></label>
          </div>
          {!addrOk && <p className="rp-warn">서류에 들어가는 주소라 역·건물 이름만으로는 안 돼요. "서울특별시 강동구 ○○로 123"처럼 도로명 주소로 써 주세요.</p>}
          {!addrFit && <p className="rp-warn">주소가 너무 길어서 양식 칸에 다 안 들어가요. 조금 줄여 주세요.</p>}
          <p className="rp-hint">예: 30114 원은성 → 학년 3, 반 1, 번호 14, 이름 원은성. 주소를 비워 두면 서류의 주소 칸도 비어요.</p>
        </section>

        <section className="rp-sec">
          <h2><small>02</small>장소</h2>
          <div className="rp-aipick">
            <b>AI가 골라 주기</b>
            <p className="rp-hint rp-tight">산·오르막 없이 평지로, 역·정류장에서 10분 안에 걸어가서 정문·표지석 앞에서 사진만 찍고 나올 수 있는 곳만 골라요. 무료·예약 없음, 한 회차를 하루에 다 찍을 수 있게 가까이. 먼 곳은 빼요.</p>
            <div className="rp-prefs">
              <span>좋아하는 곳 <em>여러 개 · 안 고르면 골고루</em></span>
              <div className="rp-chips">
                {Object.entries(KINDS).filter(([k]) => k !== 'other' && k !== 'mountain').map(([k, label]) => (
                  <button key={k} className="rp-chip" aria-pressed={likes.includes(k)}
                          onClick={() => setLikes((l) => (l.includes(k) ? l.filter((x) => x !== k) : [...l, k]))}>{k === 'stream' ? '하천 산책' : label}</button>
                ))}
              </div>
              <span>범위</span>
              <div className="rp-chips">
                <button className="rp-chip" aria-pressed={range === 'near'} onClick={() => setRange('near')}>동네만 (명일·고덕·상일·강일·미사·천호·암사)</button>
                <button className="rp-chip" aria-pressed={range === 'far'} onClick={() => setRange('far')}>5호선 타고 광화문까지</button>
              </div>
              <span>이동</span>
              <div className="rp-chips">
                <button className="rp-chip" aria-pressed={oneStation} onClick={() => setOneStation(true)}>한 역에 몰아서</button>
                <button className="rp-chip" aria-pressed={!oneStation} onClick={() => setOneStation(false)}>상관없음</button>
              </div>
            </div>
            <button className="rp-ai" onClick={aiPick} disabled={busy.has('pick') || busy.has(1) || busy.has(2)}>{busy.has('pick') ? '고르는 중…' : '날먹 장소로 1차·2차 다 골라 주기'}</button>
            <p className="rp-hint">출발: {from}{me.address.trim() ? ' (길찾기를 위해 동·호수만 빼고 보내요)' : ' (집 주소를 넣으면 집에서 출발해요)'}. 장소마다 가는 길도 같이 찾아 줘요. 1분쯤 걸려요.</p>
          </div>
          <div className="rp-tabs" role="tablist">
            {[1, 2].map((r) => (
              <button key={r} role="tab" aria-selected={round === r} onClick={() => setRound(r)}>
                {ROUNDS[r].label} <span>{picks[r].length}/{ROUNDS[r].days.length}</span>
              </button>
            ))}
          </div>
          {cands[round].length > 0 && (
            <div className="rp-cands">
              <span>AI 후보 {cands[round].length}곳 · 눌러서 넣고 빼세요 ({list.length}/{need})</span>
              {cands[round].map((p) => {
                const on = list.some((x) => x.name === p.name);
                return (
                  <button key={p.name} className="rp-cand" aria-pressed={on} onClick={() => add(p)}>
                    <b>{on ? '✓ ' : '+ '}{p.name}<i>{KINDS[p.kind]}{p.station ? ` · ${p.station}` : ''}</i></b>
                    {p.how && <small className="rp-how">🚌 {p.how}</small>}
                    {p.why && <small className="rp-why">{p.why}</small>}
                  </button>
                );
              })}
            </div>
          )}
          <ol className="rp-days">
            {ROUNDS[round].days.map((d, i) => (
              <li key={d}>
                <b>{d}</b>
                {list[i] ? (
                  <span className="rp-day">
                    <span>{list[i].name}<i>{KINDS[list[i].kind]}</i>{list[i].why && <small className="rp-why">{list[i].why}</small>}{list[i].how && <small className="rp-how">🚌 {list[i].how}</small>}</span>
                    <span className="rp-day-act">
                      <button onClick={() => move(i, -1)} aria-label="위로" disabled={i === 0}>↑</button>
                      <button onClick={() => move(i, 1)} aria-label="아래로" disabled={i === list.length - 1}>↓</button>
                      <button onClick={() => add(list[i])} aria-label="빼기">✕</button>
                    </span>
                  </span>
                ) : <span className="rp-empty">아래에서 고르세요</span>}
              </li>
            ))}
          </ol>
          {Object.entries(KINDS).filter(([k]) => PLACES.some((p) => p.kind === k)).map(([k, label]) => (
            <div key={k} className="rp-kind">
              <span>{label}{(k === 'mountain' || k === 'stream') && <em> · 한 곳만</em>}</span>
              <div className="rp-chips">
                {PLACES.filter((p) => p.kind === k).map((p) => {
                  const on = list.some((x) => x.name === p.name);
                  const off = !on && (usedElsewhere.has(p.name) || ((k === 'mountain' || k === 'stream') && hasKind(k)) || list.length >= need);
                  return (
                    <button key={p.name} className="rp-chip" aria-pressed={on} data-off={off || undefined} onClick={() => add(p)}
                            title={usedElsewhere.has(p.name) ? `${ROUNDS[other].label}에서 골랐어요` : undefined}>
                      {p.name}{usedElsewhere.has(p.name) && <i>{ROUNDS[other].label}</i>}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          <details className="rp-clusters">
            <summary>한 역에서 여러 곳 찍기 ({CLUSTERS.length}개 역)</summary>
            <p className="rp-hint rp-tight">역 하나에 내려서 걸어서 여러 곳을 찍을 수 있어요. 하루에 몰아서 찍기 좋아요.</p>
            {CLUSTERS.map(([st, ps]) => (
              <div key={st} className="rp-kind">
                <span>{st}</span>
                <div className="rp-chips">
                  {ps.map((p) => {
                    const on = list.some((x) => x.name === p.name);
                    return (
                      <button key={p.name} className="rp-chip" aria-pressed={on} data-off={(!on && (usedElsewhere.has(p.name) || list.length >= need)) || undefined} onClick={() => add(p)}>
                        {p.name}{usedElsewhere.has(p.name) && <i>{ROUNDS[other].label}</i>}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </details>
          <div className="rp-custom">
            <input value={custom} onChange={(e) => setCustom(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addCustom()} placeholder="목록에 없는 곳 직접 넣기 (예: 롯데월드, 하남 스타필드)" />
            <button onClick={addCustom}>넣기</button>
          </div>
          {note && <p className="rp-warn">{note}</p>}
          {issues.length > 0 && <ul className="rp-issues">{issues.map((m) => <li key={m}>{m}</li>)}</ul>}
          <p className="rp-hint">고덕평생학습관은 공사 중이라 안 돼요. 1차와 2차 장소는 모두 달라야 하고, 한 번에 산 한 곳·천 한 곳까지만 돼요.</p>
        </section>

        <section className="rp-sec">
          <h2><small>03</small>내용</h2>
          <button className="rp-ai rp-both" onClick={() => { write(1); write(2); }}
                  disabled={busy.size > 0 || picks[1].length !== ROUNDS[1].days.length || picks[2].length !== ROUNDS[2].days.length}>
            {busy.has(1) || busy.has(2) ? '1차·2차 쓰는 중…' : '1차·2차 동시에 AI로 쓰기'}
          </button>
          {[1, 2].map((r) => (
            <div key={r} className="rp-round">
              <div className="rp-round-head">
                <h3>{ROUNDS[r].label} <span>{ROUNDS[r].days[0]} ~ {ROUNDS[r].days.at(-1)}</span></h3>
                <button className="rp-ai" onClick={() => write(r)} disabled={busy.has(r) || busy.has('pick') || picks[r].length !== ROUNDS[r].days.length}>
                  {busy.has(r) ? '쓰는 중…' : texts[r].plan ? 'AI로 다시 쓰기' : 'AI로 쓰기'}
                </button>
              </div>
              {picks[r].length !== ROUNDS[r].days.length && <p className="rp-hint">장소 {ROUNDS[r].days.length}곳을 먼저 골라 주세요.</p>}
              {texts[r].plan && (
                <>
                  <Field label="신청서 · 학습 계획" cell="plan" value={texts[r].plan} rows={7} onChange={(v) => setTexts((t) => ({ ...t, [r]: { ...t[r], plan: v } }))} />
                  <div className="rp-two">
                    <Field label="보고서 · 필수적인 학습(과제 학습)" cell="study" value={texts[r].study} rows={6} onChange={(v) => setTexts((t) => ({ ...t, [r]: { ...t[r], study: v } }))} />
                    <Field label="보고서 · 체험적인 학습" cell="experience" value={texts[r].experience} rows={6} onChange={(v) => setTexts((t) => ({ ...t, [r]: { ...t[r], experience: v } }))} />
                  </div>
                  <div className="rp-dates">
                    <DateField label="신청서 날짜" value={dates[r].applied} onChange={(v) => setDates((d) => ({ ...d, [r]: { ...d[r], applied: v } }))} />
                    <DateField label="보고서 날짜" value={dates[r].reported} onChange={(v) => setDates((d) => ({ ...d, [r]: { ...d[r], reported: v } }))} />
                  </div>
                </>
              )}
            </div>
          ))}
        </section>

        <section className="rp-sec">
          <h2><small>04</small>미리보기 · 저장</h2>
          {missing.length > 0 && <p className="rp-warn">내 정보에서 {missing.map((k) => ({ name: '이름', cls: '반', num: '번호', address: '주소', phone: '전화번호' })[k]).join(', ')}을(를) 채워 주세요.</p>}
          {[1, 2].map((r) => (
            <div key={r} className="rp-round">
              <div className="rp-round-head">
                <h3>{ROUNDS[r].label} 신청서 · 결과보고서</h3>
                <button className="rp-save" onClick={() => download(r)} disabled={!canBuild(r)}>.hwpx 저장</button>
              </div>
              {canPreview(r) ? <Preview round={r} data={formData(r)} /> : <p className="rp-hint">정보, 장소, 내용을 다 채우면 여기 양식이 그대로 보여요.</p>}
            </div>
          ))}
        </section>
      </main>
    </div>
  );
}

function Field({ label, cell, value, rows, onChange }) {
  const f = fits(value, cell);
  return (
    <label className="rp-field">
      <span>{label}<b data-over={!f.ok || undefined}>{f.lines}/{f.max}줄</b></span>
      <textarea rows={rows} value={value} onChange={(e) => onChange(e.target.value)} />
      {!f.ok && <em>칸을 넘쳐요. {f.lines - f.max}줄만큼 줄여 주세요.</em>}
    </label>
  );
}

function DateField({ label, value, onChange }) {
  return (
    <label className="rp-date">{label}
      <span>
        <input value={value[0]} inputMode="numeric" onChange={(e) => onChange([Number(e.target.value) || value[0], value[1]])} />월
        <input value={value[1]} inputMode="numeric" onChange={(e) => onChange([value[0], Number(e.target.value) || value[1]])} />일
      </span>
    </label>
  );
}

/** The two pages as they will print, any cell that runs over marked red. */
function Preview({ round, data }) {
  const box = useRef(null);
  const [width, setWidth] = useState(0);
  const [over, setOver] = useState([]);
  const header = useMemo(() => headerXml(), []);
  const section = useMemo(() => {
    try { return fillSection(round, data); } catch { return null; }
  }, [round, JSON.stringify(data)]); // eslint-disable-line react-hooks/exhaustive-deps
  // drawn once plain to measure, then again with any overflowing cell marked
  const pages = useMemo(() => (section ? formHtml(section, header, 1, over) : []), [section, header, over]);

  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    let live = true;
    // measured once the fonts are in (earlier, fallback fonts can make a cell look overfull)
    const check = () => {
      if (!live) return;
      const bad = overflowing(el).map((c) => c.dataset.addr).sort();
      setOver((o) => (o.join() === bad.join() ? o : bad));
    };
    (document.fonts?.ready ?? Promise.resolve()).then(check);
    const t = setTimeout(check, 1200);
    return () => { live = false; clearTimeout(t); };
  }, [section, width]);

  const scale = width ? Math.min(1, width / (47610 * (96 / 7200))) : 1;
  return (
    <div className="rp-preview" ref={box}>
      <style>{FORM_CSS}</style>
      {over.length > 0 && <p className="rp-warn">빨간 칸은 글이 넘쳐요. 위에서 줄여 주세요.</p>}
      {pages.map((p, i) => (
        <div key={i} className="rp-pagewrap" style={{ height: `calc(${scale} * ${p.match(/height:([\d.]+)px/)[1]}px + 16px)` }}>
          <div style={{ transform: `scale(${scale})`, transformOrigin: 'top left' }} dangerouslySetInnerHTML={{ __html: p }} />
        </div>
      ))}
    </div>
  );
}
