import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { db } from '@/lib/db';
import { ask } from '@/lib/openai';
import { KINDS, PLACES, problems, isBanned, homeArea, startPoint } from '@/lib/report/places';

/**
 * Picks the places for both rounds: five for the first, four for the second,
 * none in both, at most one mountain and one stream a round, never
 * 고덕평생학습관. Picked for the least effort, every way at once: free and
 * open without booking, quick to see and photograph, easy by bus and subway,
 * near home, and each round's places close together; nothing far.
 * Each place comes with the way there by public transport from home, looked
 * up on the web. For that the road address and the building's name (an
 * apartment complex, say) are sent; the unit (dong-ho) never leaves the
 * browser.
 */

export const dynamic = 'force-dynamic';
export const maxDuration = 300; // a route search for each place, on the slower Flex tier

const MODEL = () => process.env.OPENAI_MODEL_REPORT || process.env.OPENAI_MODEL_FAST || 'gpt-6-luna';
const PER_DAY = 40;

// one way of picking: the least effort, every way at once
const WAY = `"날먹"이 되는 곳. 아래를 모두 함께 따져 가장 편한 곳을 고른다.
1) 무료이거나 아주 싸고, 예약 없이 아무 때나 들어갈 수 있고, 30분~1시간이면 둘러보고 인증 사진을 찍을 수 있는 곳.
2) 출발지에서 대중교통으로 쉽게: 갈아타지 않거나 한 번만, 문 앞까지 40분 안. 걸어갈 수 있으면 더 좋다.
3) 집에서 가까운 곳부터.
4) 한 회차의 장소들은 서로 가까이 모여 있어 이동이 편하게.
5) 안에 들어가 오래 볼 필요 없이 입구 표지석·안내판·정문 앞에서 인증 사진만 찍고 바로 나올 수 있는 곳.
7) 산·등산로·언덕처럼 올라가야 하는 곳은 절대 넣지 말 것(kind=mountain 금지). 평지로 걷는 곳만.
8) 대학 캠퍼스도 좋다(정문 앞 인증 사진). 단 위 거리 조건 안에서.
9) 지하철역이나 버스정류장에서 걸어서 10분 안. 한참 걸어 들어가야 하는 큰 공원 안쪽이나 외진 곳은 빼기.
6) 한 회차 장소들을 하루 안에 다 돌며 사진을 다 찍을 수 있을 만큼 서로 가깝게. 특히 역 하나에 내려서 걸어서 여러 곳을 찍을 수 있는 묶음(예: 광화문역 - 광화문광장·경복궁·청계천·서울역사박물관, 올림픽공원역 - 올림픽공원·한성백제박물관·몽촌토성·한국체대, 종로3가역 - 탑골공원·종묘·창덕궁)을 적극적으로 써서, 한 회차를 1~2개 역으로 끝낼 수 있게.
10) 5호선 한 번에 가는 곳(고덕·상일동에서 광화문까지, 둔촌동·올림픽공원·방이, 강일·미사·하남) 우선.
11) station: 그곳에서 가장 가까운 지하철역 이름.
5호선으로 한 번에 가는 곳은 광화문까지 괜찮다(최대 50분). 그 밖에는 30분 안, 한 번 환승까지. 강남·서초·마포 쪽은 멀다.
반드시 지도에 실제로 있는 장소만, 지도 검색에 바로 나오는 정식 이름으로. 확실하지 않은 곳은 넣지 말 것.
작은 동네 놀이터 수준의 공원보다는 이름 있는 공원·유적·하천·도서관·대학처럼 체험학습으로 인정받을 만한 곳.`;

const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['first', 'second'],
  properties: Object.fromEntries(['first', 'second'].map((k) => [k, {
    type: 'array',
    items: {
      type: 'object', additionalProperties: false, required: ['name', 'kind', 'why', 'how', 'station'],
      properties: {
        name: { type: 'string' },
        station: { type: 'string' },
        kind: { type: 'string', enum: Object.keys(KINDS) },
        why: { type: 'string' },
        how: { type: 'string' },
      },
    },
  }])),
};

const INSTRUCTIONS = `고등학생의 개인 교외체험학습 장소를 고른다. 실제로 있고 지금 갈 수 있는 서울·수도권의 공개된 장소만.
- first: 1차(5일)에 쓸 후보 정확히 8곳, second: 2차(4일)에 쓸 후보 정확히 7곳. 학생이 이 중 1차 5곳, 2차 4곳을 고른다. 좋은 순서대로(앞쪽 5곳·4곳만 써도 규칙에 맞게).
- 후보 15곳 모두 서로 달라야 하고 두 회차에 같은 장소가 있으면 안 되고, 한 회차 안에서도 겹치면 안 된다. 같은 장소를 이름만 바꾼 것(예: 암사동 유적과 암사역사공원)도 겹친 것. 같은 공원 안이라도 이름이 따로 있는 시설(올림픽공원과 한성백제박물관)은 다른 곳으로 쳐도 된다.
- 한 회차 후보에 천·하천 산책로(kind=stream)는 최대 2곳(실제로 쓰는 건 1곳).
- 고덕평생학습관은 공사 중이라 절대 넣지 말 것.
- 체험학습으로 인정받기 좋은 곳(역사, 자연, 대학 탐방, 문화·예술, 과학)으로. 놀이공원·쇼핑몰·카페만 가는 곳은 피할 것.
- 이름은 지도에서 바로 찾을 수 있는 정식 이름으로 짧게. kind는 장소 종류.
- why: 이 학생에게 왜 좋은지 한 줄(25자 이내). 거리나 이동을 말할 때는 학생이 사는 동네 기준.
- how: 출발지(start)에서 그곳까지 가는 대중교통 길 한 줄(30자 이내). 가까운 정류장·역 이름, 버스 번호나 지하철 노선, 대략 걸리는 시간. 예: "고덕역 5호선→광화문역, 약 40분", "3318번 버스 15분". 걸어갈 수 있으면 "걸어서 10분".
- 웹 검색으로 출발지 근처 정류장·역과 노선을 확인하고, 확인되지 않는 버스 번호는 지어내지 말고 지하철 노선이나 "버스 1번 환승"처럼 쓸 것.
- 고르는 방식(way)의 모든 조건(날먹, 가까움, 교통, 서로 붙어 있음)을 항상 종합해서 따진다. 그중 first에 적힌 것을 조금 더 무겁게 보되 나머지를 버리지 말 것. 범위(range)를 지킬 것. 종류는 골고루.`;

const FIRST = {
  cluster: '서로 붙어 있는 곳 우선: 한 회차를 역 1~2개에서 걸어서 다 찍을 수 있게',
  near: '집(출발지)에서 가까운 곳 우선: 걸어서 가거나 한두 정거장',
  transit: '대중교통이 편한 곳 우선: 갈아타지 않고 한 번에, 역에서 바로',
};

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


// a place on the list keeps its own kind, whatever the model called it
const KNOWN = new Map(PLACES.map((p) => [p.name.replace(/\s+/g, ''), p.kind]));
const clean = (list) => (list || []).map((p) => ({
  name: String(p.name || '').trim().slice(0, 30),
  kind: KNOWN.get(String(p.name || '').replace(/\s+/g, '')) || (KINDS[p.kind] ? p.kind : 'other'),
  why: String(p.why || '').trim().slice(0, 60),
  how: String(p.how || '').trim().slice(0, 60),
  station: String(p.station || '').trim().slice(0, 20),
})).filter((p) => p.name && !isBanned(p.name) && p.kind !== 'mountain');

export async function POST(req) {
  if (!process.env.OPENAI_API_KEY) return NextResponse.json({ error: 'AI 추천을 쓸 수 없어요' }, { status: 503 });
  let body;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'bad request' }, { status: 400 }); }
  // the browser sends the address without the unit (dong-ho); trimmed again here in case
  // a full address, or just a station or a building ("상일동역", "고덕아르테온")
  const start = startPoint(body.start);
  if (!start) return NextResponse.json({ error: '출발할 곳을 알 수 없어요. 내 정보에 주소나 가까운 역 이름을 넣어 주세요.' }, { status: 400 });
  const home = homeArea(start) || `${start} (서울 강동구 고덕동 근처)`;
  if (!(await allowed(req))) return NextResponse.json({ error: '오늘은 더 추천받을 수 없어요. 내일 다시 해 주세요.' }, { status: 429 });

  const input = {
    start, // where each trip starts: the road address and the building, no unit
    home_area: home,
    school: '서울 강동구 고덕동 광문고등학교',
    // what to weigh a little more; everything else is still weighed together
    first: FIRST[body.first] || FIRST.cluster,
    range: body.range === 'far' ? '5호선으로 한 번에 가는 곳이면 광화문까지 가도 된다' : '강동구·하남 미사·송파 동쪽 동네 안에서만. 광화문·종로·동대문·왕십리는 넣지 말 것',
    known_easy_places: PLACES.filter((p) => p.station).map((p) => `${p.name}(${p.station})`),
    way: WAY,
    avoid: (body.avoid || []).map((n) => String(n).slice(0, 30)).slice(0, 20),
  };
  // routes looked up on the web; when that is slow or fails, the model's own knowledge
  const search = [{ type: 'web_search', search_context_size: 'low' }];
  const go = async (instructions, inp) => {
    try { return await ask(MODEL(), instructions, inp, SCHEMA, AbortSignal.timeout(150000), 'low', 'flex', search); } catch (e) {
      if (/openai 4\d\d/.test(e.message) && !/web_search|tool/i.test(e.message)) throw e;
      return ask(MODEL(), instructions, inp, SCHEMA, AbortSignal.timeout(60000), 'low', 'flex');
    }
  };
  try {
    let out = await go(INSTRUCTIONS, input);
    // candidates, and the picks: the first that fit the rules
    const choose = (o) => {
      const cands = { 1: clean(o.first).slice(0, 8), 2: clean(o.second).slice(0, 7) };
      const seen = new Set(cands[1].map((p) => p.name));
      cands[2] = cands[2].filter((p) => !seen.has(p.name));
      const take = (list, n) => {
        const out = [];
        for (const p of list) {
          if (out.length >= n) break;
          if (p.kind === 'stream' && out.some((q) => q.kind === 'stream')) continue;
          out.push(p);
        }
        return out;
      };
      return { cands, picks: { 1: take(cands[1], 5), 2: take(cands[2], 4) } };
    };
    let { cands, picks } = choose(out);
    let issues = problems(picks);
    if (issues.length) {
      // one more go, told what was wrong
      out = await ask(MODEL(), `${INSTRUCTIONS}\n이전 답의 문제: ${issues.join(' / ')} 이 문제를 고쳐서 다시. 바꾸지 않는 곳의 how는 그대로 둘 것.`, { ...input, previous: out }, SCHEMA, AbortSignal.timeout(80000), 'low', 'flex');
      ({ cands, picks } = choose(out));
      issues = problems(picks);
    }
    return NextResponse.json({ picks, cands, issues, home: start });
  } catch (e) {
    return NextResponse.json({ error: `추천에 실패했어요: ${e.message.slice(0, 120)}` }, { status: 502 });
  }
}
