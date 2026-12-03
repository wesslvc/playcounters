/**
 * The two rounds of personal field trips, the places to choose from, and the
 * school's rules for choosing them. Shared by the /report page and its API.
 *
 * The rules, from the class notices:
 *  - round 1 (12/14 Mon to 12/18 Fri): five places, one a day; round 2
 *    (12/22 Tue to 12/28 Mon, the school days only): four places
 *  - no place in both rounds
 *  - at most one mountain (산) and one stream (천) per round
 *  - 고덕평생학습관 is closed for building work, so not allowed
 */

export const ROUNDS = {
  1: {
    label: '1차',
    days: ['12/14(월)', '12/15(화)', '12/16(수)', '12/17(목)', '12/18(금)'],
    from: [12, 14],
    to: [12, 18],
    count: '5 / 5',
    applied: [12, 4], // when the application is dated
    reported: [12, 21], // when the report is dated: the day it is handed in
  },
  2: {
    label: '2차',
    days: ['12/22(화)', '12/23(수)', '12/24(목)', '12/28(월)'],
    from: [12, 22],
    to: [12, 28],
    count: '4 / 4',
    applied: [12, 4],
    reported: [12, 29],
  },
};

export const KINDS = {
  mountain: '산',
  stream: '천',
  history: '역사·박물관',
  campus: '대학 탐방',
  park: '공원·자연',
  culture: '문화·예술',
  other: '기타',
};

// only places near 고덕동 (강동구): the neighbourhood, 강동·송파·광진·하남. Real places,
// open without booking, where a photo at the sign or gate is quick, and close enough
// together to photograph a whole round in one day. Far ones left out.
export const PLACES = [
  { name: '고덕산', kind: 'mountain' },
  { name: '일자산', kind: 'mountain' },
  { name: '아차산', kind: 'mountain' },
  { name: '검단산', kind: 'mountain' },
  { name: '명일근린공원 숲길', kind: 'mountain' },
  { name: '이성산성', kind: 'mountain' },
  { name: '고덕천', kind: 'stream' },
  { name: '성내천', kind: 'stream' },
  { name: '탄천', kind: 'stream' },
  { name: '망월천(미사)', kind: 'stream' },
  { name: '덕풍천', kind: 'stream' },
  { name: '암사동 선사유적지', kind: 'history' },
  { name: '한성백제박물관', kind: 'history' },
  { name: '몽촌토성', kind: 'history' },
  { name: '풍납토성', kind: 'history' },
  { name: '방이동 고분군', kind: 'history' },
  { name: '석촌동 고분군', kind: 'history' },
  { name: '하남역사박물관', kind: 'history' },
  { name: '건국대학교', kind: 'campus' },
  { name: '세종대학교', kind: 'campus' },
  { name: '한국체육대학교', kind: 'campus' },
  { name: '올림픽공원', kind: 'park' },
  { name: '길동생태공원', kind: 'park' },
  { name: '둔촌동 생태습지', kind: 'park' },
  { name: '고덕수변생태공원', kind: 'park' },
  { name: '암사생태공원', kind: 'park' },
  { name: '광나루 한강공원', kind: 'park' },
  { name: '허브천문공원', kind: 'park' },
  { name: '천호공원', kind: 'park' },
  { name: '샘터근린공원', kind: 'park' },
  { name: '아차산 생태공원', kind: 'park' },
  { name: '미사호수공원', kind: 'park' },
  { name: '미사경정공원', kind: 'park' },
  { name: '당정뜰', kind: 'park' },
  { name: '나무고아원', kind: 'park' },
  { name: '석촌호수', kind: 'park' },
  { name: '서울어린이대공원', kind: 'park' },
  { name: '강동아트센터', kind: 'culture' },
  { name: '강동숲속도서관', kind: 'culture' },
  { name: '해공도서관', kind: 'culture' },
  { name: '강동구립 암사도서관', kind: 'culture' },
  { name: '강동구립 성내도서관', kind: 'culture' },
  { name: '강풀만화거리', kind: 'culture' },
  { name: '송파책박물관', kind: 'culture' },
  { name: '소마미술관', kind: 'culture' },
  { name: '영화관람', kind: 'culture' },
];

const norm = (s) => (s || '').replace(/\s+/g, '').replace(/[()·.,]/g, '').toLowerCase();
export const BANNED = ['고덕평생학습관'];
export const isBanned = (name) => BANNED.some((b) => norm(name).includes(norm(b)));

/** The kind of a place typed by hand: a mountain or a stream by its name, else 'other'. */
export function guessKind(name) {
  const n = (name || '').trim();
  if (/(산|산성|봉)$/.test(n) || /산\s*(둘레길|등산|산책)/.test(n)) return 'mountain';
  if (/(천|강|하천)$/.test(n) || /천\s*(산책|둘레길)/.test(n)) return 'stream';
  return 'other';
}

/** What is wrong with a choice of places, round by round, as a list of messages. */
export function problems(picks) {
  const out = [];
  const seen = new Map();
  for (const r of [1, 2]) {
    const list = picks[r] || [];
    const need = ROUNDS[r].days.length;
    if (list.length !== need) out.push(`${ROUNDS[r].label}는 ${need}곳을 골라야 해요 (지금 ${list.length}곳).`);
    const mountains = list.filter((p) => p.kind === 'mountain');
    const streams = list.filter((p) => p.kind === 'stream');
    if (mountains.length > 1) out.push(`${ROUNDS[r].label}에 산이 ${mountains.length}곳이에요. 산은 한 곳만 돼요.`);
    if (streams.length > 1) out.push(`${ROUNDS[r].label}에 천이 ${streams.length}곳이에요. 천은 한 곳만 돼요.`);
    for (const p of list) {
      if (isBanned(p.name)) out.push(`${p.name}은 공사 중이라 갈 수 없어요.`);
      const key = norm(p.name);
      if (seen.has(key) && seen.get(key) !== r) out.push(`${p.name}이 1차와 2차에 모두 들어 있어요. 겹치면 안 돼요.`);
      else if (seen.has(key)) out.push(`${p.name}이 ${ROUNDS[r].label}에 두 번 들어 있어요.`);
      seen.set(key, r);
    }
  }
  return out;
}

/** The district and neighbourhood of an address ("서울 강동구 고덕동"), and nothing finer. */
export function homeArea(address) {
  const a = String(address || '');
  const city = (a.match(/(서울|경기|인천|하남|남양주|구리|성남|광주)[가-힣]*/) || [''])[0];
  const gu = (a.match(/[가-힣]+(구|시|군)(?=\s|$)/g) || []).filter((x) => x !== city)[0] || '';
  // a neighbourhood starts with a letter ("고덕2동"), so a building ("101동") never counts;
  // a road-name address gives its road instead, without the number
  const dong = (a.match(/(?:^|\s)([가-힣][가-힣0-9]*(?:동|읍|면))(?=\s|$|[,(])/) || [])[1] || '';
  const road = dong ? '' : (a.match(/(?:^|\s)([가-힣][가-힣0-9]*(?:로|길))(?=\s|$)/) || [])[1] || '';
  return [city, gu, dong || road].filter(Boolean).join(' ') || null;
}

/**
 * Where a trip starts, for finding routes: the address with the building name
 * (an apartment complex's name, say) but without the unit, so "고덕로 123,
 * 고덕아르테온 101동 1004호" becomes "고덕로 123, 고덕아르테온". A route
 * needs the building, never the flat.
 */
export function startPoint(address) {
  return String(address || '')
    .replace(/\d+\s*동\s*\d+\s*호/g, '')
    .replace(/(?:^|[\s,])\d+\s*(?:호|층)(?=\s|$|,|\))/g, ' ')
    .replace(/(?:^|[\s,])\d+\s*동(?=\s|$|,|\))/g, ' ')
    .replace(/\(\s*\)/g, '')
    .replace(/\s*,\s*(?=,|$)/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 80);
}
