import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { db } from '@/lib/db';
import { ask } from '@/lib/openai';
import { KINDS, problems, isBanned, homeArea, startPoint } from '@/lib/report/places';

/**
 * Picks the places for both rounds: five for the first, four for the second,
 * none in both, at most one mountain and one stream a round, never
 * 고덕평생학습관. The student chooses how: near home, close to each other
 * (so a day's travel is short), or easy (free, open, quick to see and to
 * photograph, nothing to book), or the easiest to reach by bus and subway.
 * Each place comes with the way there by public transport from home, looked
 * up on the web. For that the road address and the building's name (an
 * apartment complex, say) are sent; the unit (dong-ho) never leaves the
 * browser.
 */

export const dynamic = 'force-dynamic';
export const maxDuration = 120; // a route search for each place takes a while

const MODEL = () => process.env.OPENAI_MODEL_REPORT || process.env.OPENAI_MODEL_FAST || 'gpt-6-luna';
const PER_DAY = 40;

const MODES = {
  transit: '집에서 대중교통으로 가기 가장 쉬운 곳. 집 앞 정류장·역에서 갈아타지 않거나 한 번만 갈아타고, 문 앞까지 40분 안에 닿는 곳. 걷는 거리도 짧게.',
  near: '집에서 가장 가까운 곳 위주. 걸어서나 버스로 짧게 갈 수 있는 곳부터.',
  cluster: '서로 가까이 붙어 있는 곳들. 각 회차의 장소들이 한 동네나 지하철 몇 정거장 안에 모여 있어 이동이 편하게.',
  easy: '가장 부담 없는 곳. 무료이거나 아주 싸고, 예약 없이 아무 때나 들어갈 수 있고, 30분~1시간이면 둘러보고 인증 사진을 찍을 수 있는 곳. 공원, 무료 박물관·전시관, 대학 캠퍼스, 도서관, 하천 산책로 같은 곳. 집에서 멀지 않은 곳.',
};

const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['first', 'second'],
  properties: Object.fromEntries(['first', 'second'].map((k) => [k, {
    type: 'array',
    items: {
      type: 'object', additionalProperties: false, required: ['name', 'kind', 'why', 'how'],
      properties: {
        name: { type: 'string' },
        kind: { type: 'string', enum: Object.keys(KINDS) },
        why: { type: 'string' },
        how: { type: 'string' },
      },
    },
  }])),
};

const INSTRUCTIONS = `고등학생의 개인 교외체험학습 장소를 고른다. 실제로 있고 지금 갈 수 있는 서울·수도권의 공개된 장소만.
- first: 1차(5일) 장소 정확히 5곳, second: 2차(4일) 장소 정확히 4곳. 하루에 한 곳씩 순서대로.
- 두 회차에 같은 장소가 있으면 안 되고, 한 회차 안에서도 겹치면 안 된다. 같은 유적·공원·캠퍼스의 일부이거나 바로 붙어 있어 사실상 같은 곳(예: 암사동 유적과 암사역사공원, 올림픽공원과 그 안의 박물관)도 겹친 것으로 보고 9곳 모두 확실히 다른 곳으로.
- 한 회차에 산(kind=mountain)은 최대 1곳, 천·하천 산책로(kind=stream)는 최대 1곳.
- 고덕평생학습관은 공사 중이라 절대 넣지 말 것.
- 체험학습으로 인정받기 좋은 곳(역사, 자연, 대학 탐방, 문화·예술, 과학)으로. 놀이공원·쇼핑몰·카페만 가는 곳은 피할 것.
- 이름은 지도에서 바로 찾을 수 있는 정식 이름으로 짧게. kind는 장소 종류.
- why: 이 학생에게 왜 좋은지 한 줄(25자 이내). 거리나 이동을 말할 때는 학생이 사는 동네 기준.
- how: 출발지(start)에서 그곳까지 가는 대중교통 길 한 줄(30자 이내). 가까운 정류장·역 이름, 버스 번호나 지하철 노선, 대략 걸리는 시간. 예: "고덕역 5호선→광화문역, 약 40분", "3318번 버스 15분". 걸어갈 수 있으면 "걸어서 10분".
- 웹 검색으로 출발지 근처 정류장·역과 노선을 확인하고, 확인되지 않는 버스 번호는 지어내지 말고 지하철 노선이나 "버스 1번 환승"처럼 쓸 것.
- 고르는 방식(mode)을 가장 중요하게 따른다.`;

const kst = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

async function allowed(req) {
  const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';
  const key = `report-pick|${crypto.createHash('sha256').update(ip).digest('hex').slice(0, 16)}|${kst()}`;
  try {
    const { data } = await db.from('radio_notes').select('body').eq('key', key).maybeSingle();
    const n = data?.body?.n ?? 0;
    if (n >= PER_DAY) return false;
    await db.from('radio_notes').upsert({ key, body: { n: n + 1 }, created_at: new Date().toISOString() });
  } catch { /* no limit when the store is down */ }
  return true;
}


const clean = (list) => (list || []).map((p) => ({
  name: String(p.name || '').trim().slice(0, 30),
  kind: KINDS[p.kind] ? p.kind : 'other',
  why: String(p.why || '').trim().slice(0, 60),
  how: String(p.how || '').trim().slice(0, 60),
})).filter((p) => p.name && !isBanned(p.name));

export async function POST(req) {
  if (!process.env.OPENAI_API_KEY) return NextResponse.json({ error: 'AI 추천을 쓸 수 없어요' }, { status: 503 });
  let body;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'bad request' }, { status: 400 }); }
  const mode = MODES[body.mode] ? body.mode : 'easy';
  // the browser sends the address without the unit (dong-ho); trimmed again here in case
  const start = startPoint(body.start);
  const home = homeArea(start);
  if (!home) return NextResponse.json({ error: '주소에서 구·동을 찾지 못했어요. 내 정보의 주소를 확인해 주세요.' }, { status: 400 });
  if (!(await allowed(req))) return NextResponse.json({ error: '오늘은 더 추천받을 수 없어요. 내일 다시 해 주세요.' }, { status: 429 });

  const input = {
    start, // where each trip starts: the road address and the building, no unit
    home_area: home,
    school: '서울 강동구 고덕동 광문고등학교',
    mode: MODES[mode],
    interest: String(body.interest || '').slice(0, 80) || null,
    avoid: (body.avoid || []).map((n) => String(n).slice(0, 30)).slice(0, 20),
  };
  // routes looked up on the web; when that is slow or fails, the model's own knowledge
  const search = [{ type: 'web_search', search_context_size: 'low' }];
  const go = async (instructions, inp) => {
    try { return await ask(MODEL(), instructions, inp, SCHEMA, AbortSignal.timeout(75000), 'low', null, search); } catch (e) {
      if (/openai 4\d\d/.test(e.message) && !/web_search|tool/i.test(e.message)) throw e;
      return ask(MODEL(), instructions, inp, SCHEMA, AbortSignal.timeout(35000), 'low');
    }
  };
  try {
    let out = await go(INSTRUCTIONS, input);
    let picks = { 1: clean(out.first).slice(0, 5), 2: clean(out.second).slice(0, 4) };
    let issues = problems(picks);
    if (issues.length) {
      // one more go, told what was wrong
      out = await ask(MODEL(), `${INSTRUCTIONS}\n이전 답의 문제: ${issues.join(' / ')} 이 문제를 고쳐서 다시. 바꾸지 않는 곳의 how는 그대로 둘 것.`, { ...input, previous: out }, SCHEMA, AbortSignal.timeout(30000), 'low');
      picks = { 1: clean(out.first).slice(0, 5), 2: clean(out.second).slice(0, 4) };
      issues = problems(picks);
    }
    return NextResponse.json({ picks, issues, home: start });
  } catch (e) {
    return NextResponse.json({ error: `추천에 실패했어요: ${e.message.slice(0, 120)}` }, { status: 502 });
  }
}
