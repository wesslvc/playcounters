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
  culture: '문화·도서관',
  market: '시장·거리',
  other: '기타',
};

// the easiest places: flat (no mountains), a few minutes' walk from a station, open
// without booking, with a sign or gate to photograph. Mostly along line 5 (one ride
// from 고덕), each with its nearest station, so a day can go to one station and take
// several photos there
export const PLACES = [
  // 고덕·상일동·명일
  { name: '고덕천', kind: 'stream', station: '고덕역' },
  { name: '샘터근린공원', kind: 'park', station: '고덕역' },
  { name: '강동아트센터', kind: 'culture', station: '고덕역' },
  { name: '고덕수변생태공원', kind: 'park', station: '고덕역' },
  { name: '강동숲속도서관', kind: 'culture', station: '상일동역' },
  // 명일·굽은다리
  { name: '명일전통시장', kind: 'market', station: '명일역' },
  // 강일
  { name: '강동구립 강일도서관', kind: 'culture', station: '강일역' },
  // 길동·강동·천호
  { name: '길동생태공원', kind: 'park', station: '길동역' },
  { name: '길동복조리시장', kind: 'market', station: '길동역' },
  { name: '강동구립 둔촌도서관', kind: 'culture', station: '길동역' },
  { name: '해공도서관', kind: 'culture', station: '강동역' },
  { name: '강풀만화거리', kind: 'culture', station: '강동역' },
  { name: '강동구립 성내도서관', kind: 'culture', station: '강동역' },
  { name: '천호공원', kind: 'park', station: '천호역' },
  { name: '풍납토성', kind: 'history', station: '천호역' },
  { name: '광진교 8번가', kind: 'park', station: '천호역' },
  { name: '강동구립 천호도서관', kind: 'culture', station: '천호역' },
  // 암사
  { name: '암사동 선사유적지', kind: 'history', station: '암사역' },
  { name: '강동구립 암사도서관', kind: 'culture', station: '암사역' },
  { name: '암사종합시장', kind: 'market', station: '암사역' },
  { name: '암사생태공원', kind: 'park', station: '암사역' },
  // 광나루·아차산·군자
  { name: '광나루 한강공원', kind: 'park', station: '광나루역' },
  { name: '서울어린이대공원', kind: 'park', station: '아차산역' },
  { name: '세종대학교', kind: 'campus', station: '군자역' },
  { name: '건국대학교', kind: 'campus', station: '군자역' },
  // 왕십리·동대문·종로·광화문 (line 5, one ride)
  { name: '한양대학교', kind: 'campus', station: '왕십리역' },
  { name: '동대문디자인플라자(DDP)', kind: 'culture', station: '동대문역사문화공원역' },
  { name: '흥인지문', kind: 'history', station: '동대문역사문화공원역' },
  { name: '탑골공원', kind: 'history', station: '종로3가역' },
  { name: '종묘', kind: 'history', station: '종로3가역' },
  { name: '창덕궁', kind: 'history', station: '종로3가역' },
  { name: '광화문광장(세종대왕상)', kind: 'history', station: '광화문역' },
  { name: '경복궁', kind: 'history', station: '광화문역' },
  { name: '청계천', kind: 'stream', station: '광화문역' },
  { name: '서울역사박물관', kind: 'history', station: '광화문역' },
  { name: '경희궁', kind: 'history', station: '광화문역' },
  // 둔촌·올림픽공원·방이 (the 마천 branch)
  { name: '올림픽공원', kind: 'park', station: '올림픽공원역' },
  { name: '한성백제박물관', kind: 'history', station: '올림픽공원역' },
  { name: '몽촌토성', kind: 'history', station: '올림픽공원역' },
  { name: '한국체육대학교', kind: 'campus', station: '올림픽공원역' },
  { name: '성내천', kind: 'stream', station: '방이역' },
  { name: '방이동 고분군', kind: 'history', station: '방이역' },
  // 미사·하남 (the 하남 branch)
  { name: '미사호수공원', kind: 'park', station: '미사역' },
  { name: '망월천(미사)', kind: 'stream', station: '미사역' },
  { name: '미사경정공원', kind: 'park', station: '미사역' },
  { name: '하남시립 미사도서관', kind: 'culture', station: '미사역' },
  { name: '하남역사박물관', kind: 'history', station: '하남시청역' },
  // 잠실·석촌 (one change)
  { name: '석촌호수', kind: 'park', station: '잠실역' },
  { name: '석촌동 고분군', kind: 'history', station: '석촌고분역' },
  { name: '송파책박물관', kind: 'culture', station: '송파역' },
  { name: '영화관람', kind: 'culture', station: '' },
];

/** Stations with two places or more: where a day can take several photos. */
export const CLUSTERS = Object.entries(PLACES.reduce((m, p) => {
  if (p.station) (m[p.station] ||= []).push(p);
  return m;
}, {})).filter(([, list]) => list.length >= 2);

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
