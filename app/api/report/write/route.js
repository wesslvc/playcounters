import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { db } from '@/lib/db';
import { ask } from '@/lib/openai';
import { ROUNDS, KINDS, problems } from '@/lib/report/places';
import { fits } from '@/lib/report/fit';

/**
 * Writes one round's field-trip texts for the form: the plan on the
 * application (a goal, then a line a day: date, place, what to do there) and
 * the two halves of the report (the set study tied to school subjects, and
 * the experience). Each is measured against its cell and rewritten shorter,
 * or trimmed, until it fits, so the form never spills onto a second page.
 *
 * Nothing personal goes to the model: only the places and, if given, what
 * the student is interested in. So that classmates' forms don't read alike,
 * each call takes a random angle and is told the openings recent forms used.
 */

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const MODEL = () => process.env.OPENAI_MODEL_REPORT || process.env.OPENAI_MODEL_FAST || 'gpt-6-luna';
const PER_DAY = 40; // writes a day, per visitor
const RECENT = 'report-recent';

const ANGLES = [
  '진로 탐색과 연결', '교과 내용(역사·과학·사회)과 연결', '지역사회와 환경에 대한 관찰', '기록하고 정리하는 습관',
  '체력과 생활 습관', '문화와 예술 감상', '사람들의 삶과 직업 관찰', '졸업을 앞두고 돌아보는 성장',
];

const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['goal', 'days', 'study', 'experience'],
  properties: {
    goal: { type: 'string' },
    days: { type: 'array', items: { type: 'string' } },
    study: { type: 'string' },
    experience: { type: 'string' },
  },
};

const INSTRUCTIONS = `고등학교 3학년 학생의 "개인 교외체험학습" 신청서와 결과보고서에 들어갈 글을 쓴다. 학교에 내는 공식 서류다.
- goal: 이번 체험학습의 목표 한 문장. 28자 이내. "목표:"는 붙이지 말 것.
- days: 장소 순서대로, 날마다 그곳에서 할 학습 활동 한 문장. 날짜와 장소 이름은 쓰지 말고 활동만. 각 22~32자, "~한다."로 끝맺기. 그 장소에서 실제로 할 수 있는 구체적인 활동.
- study: 결과보고서 "필수적인 학습(과제 학습)". 다녀온 장소들을 교과(한국사, 생명과학, 지구과학, 사회문화, 체육, 미술 등) 내용과 연결해 무엇을 공부하고 정리했는지. 과거형("~했다"). 130~165자, 한 문단.
- experience: 결과보고서 "체험적인 학습". 직접 보고 느낀 점, 새로 알게 된 점. 과거형. 130~165자, 한 문단.
학생이 직접 쓴 것처럼 자연스럽고 담백하게. 과장, 이모지, 영어 남용, 따옴표 금지. 사실과 다른 구체적 숫자나 지어낸 인물은 쓰지 말 것.
주어진 관점을 중심에 두고, 다른 학생들이 이미 쓴 시작 문장과 비슷한 표현은 피해서 이 학생만의 글이 되게 한다.`;

const kst = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

async function allowed(req) {
  const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';
  const key = `report|${crypto.createHash('sha256').update(ip).digest('hex').slice(0, 16)}|${kst()}`;
  try {
    const { data } = await db.from('radio_notes').select('body').eq('key', key).maybeSingle();
    const n = data?.body?.n ?? 0;
    if (n >= PER_DAY) return false;
    await db.from('radio_notes').upsert({ key, body: { n: n + 1 }, created_at: new Date().toISOString() });
  } catch { /* no limit when the store is down */ }
  return true;
}

async function recentOpenings() {
  try {
    const { data } = await db.from('radio_notes').select('body').eq('key', RECENT).maybeSingle();
    return data?.body?.list ?? [];
  } catch { return []; }
}
async function remember(lines) {
  try {
    const list = [...lines, ...(await recentOpenings())].slice(0, 40);
    await db.from('radio_notes').upsert({ key: RECENT, body: { list }, created_at: new Date().toISOString() });
  } catch { /* best effort */ }
}

const firstSentence = (s) => (String(s).match(/^[^.!?]*[.!?]?/) || [''])[0].slice(0, 40);

/** Drop whole sentences from the end (then letters) until `text` fits its cell. */
function trimToFit(text, key) {
  let t = String(text).trim();
  while (!fits(t, key).ok) {
    const cut = t.replace(/\s*[^.!?]+[.!?]\s*$/, '');
    if (cut && cut !== t && /[.!?]$/.test(cut)) t = cut;
    else t = `${t.slice(0, Math.max(1, t.length - 4)).replace(/[.\s]+$/, '')}.`;
  }
  return t;
}

/** The plan lines: the goal, then "date place - activity" for each day. */
const planLines = (round, places, goal, days) => [
  `목표: ${goal.trim().replace(/[.。]?$/, '.')}`,
  ...places.map((p, i) => `${ROUNDS[round].days[i]} ${p.name} - ${(days[i] || '').trim()}`),
];

export async function POST(req) {
  if (!process.env.OPENAI_API_KEY) return NextResponse.json({ error: 'AI 작성을 쓸 수 없어요' }, { status: 503 });
  let body;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'bad request' }, { status: 400 }); }
  const round = Number(body.round);
  if (!ROUNDS[round]) return NextResponse.json({ error: '1차 또는 2차만 돼요' }, { status: 400 });
  const places = (body.places || []).slice(0, 6).map((p) => ({ name: String(p.name || '').slice(0, 30), kind: KINDS[p.kind] ? p.kind : 'other' }));
  const other = (body.otherPlaces || []).map((p) => ({ name: String(p.name || ''), kind: p.kind }));
  const issues = problems(round === 1 ? { 1: places, 2: other } : { 1: other, 2: places })
    .filter((m) => m.startsWith(ROUNDS[round].label) || !/^[12]차/.test(m));
  if (issues.length) return NextResponse.json({ error: issues[0], issues }, { status: 400 });
  if (!(await allowed(req))) return NextResponse.json({ error: '오늘은 더 작성할 수 없어요. 내일 다시 해 주세요.' }, { status: 429 });

  const angle = ANGLES[crypto.randomInt(ANGLES.length)];
  const input = {
    round: ROUNDS[round].label,
    schedule: places.map((p, i) => ({ day: ROUNDS[round].days[i], place: p.name, kind: KINDS[p.kind] })),
    angle,
    interest: String(body.interest || '').slice(0, 80) || null,
    avoid_openings_used_by_classmates: (await recentOpenings()).slice(0, 20),
  };

  try {
    let out = await ask(MODEL(), INSTRUCTIONS, input, SCHEMA, undefined, 'low');
    let plan = planLines(round, places, out.goal, out.days);
    // over a cell: one rewrite, told by how much
    const over = ['plan', 'study', 'experience'].filter((k) => !fits(k === 'plan' ? plan.join('\n') : out[k], k).ok);
    if (over.length) {
      const note = over.map((k) => {
        const f = fits(k === 'plan' ? plan.join('\n') : out[k], k);
        return `${k}: ${f.lines}줄인데 ${f.max}줄까지만 들어감`;
      }).join(', ');
      try {
        out = await ask(MODEL(), `${INSTRUCTIONS}\n이전 답이 칸을 넘쳤다 (${note}). 같은 내용으로 더 짧게 다시 써라.`, { ...input, previous: out }, SCHEMA, undefined, 'low');
        plan = planLines(round, places, out.goal, out.days);
      } catch { /* keep the first, trimmed below */ }
    }
    // and whatever still runs over, trimmed
    while (!fits(plan.join('\n'), 'plan').ok) {
      const i = plan.reduce((m, l, k) => (l.length > plan[m].length ? k : m), 0);
      plan[i] = `${plan[i].slice(0, -4).replace(/[.\s]+$/, '')}.`;
    }
    const study = trimToFit(out.study, 'study');
    const experience = trimToFit(out.experience, 'experience');
    remember([firstSentence(study), firstSentence(experience)]);
    return NextResponse.json({ plan, study, experience, angle });
  } catch (e) {
    return NextResponse.json({ error: `작성에 실패했어요: ${e.message.slice(0, 120)}` }, { status: 502 });
  }
}
