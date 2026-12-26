/**
 * Which of one artist's titles are the same song written differently.
 *
 * YouTube writes "작은별 (Little Star)" where Spotify writes "Little Star" and
 * Apple Music in Korea writes "작은별"; a remix is "X (Remix)" here and
 * "X - Remix" there; a video is "'X' M/V". They are one song. A live take, a
 * remix or an instrumental is another recording and stays on its own.
 *
 * Works on normalised titles (normTrack), so everything is lower case and
 * brackets are round.
 */

const VERSION = /\b(remix|rmx|mix|ver|version|inst|instrumental|live|acoustic|stripped|sped|slowed|reverb|8d|edit|demo|preview|karaoke|cover|remaster(ed)?|extended|unplugged|orchestral|piano|session|concert|clip|teaser|intro|outro|interlude|bonus|pt|part|mashup|medley|performance|solo|unit|japanese|korean|english|chinese|cb|ep)\b|어쿠스틱|라이브|리믹스|버전|반주|커버|직캠|교차편집|콘서트|파트|무대|모음|노래방/i;
const HANGUL = /[가-힣]/;
const CJK = /[가-힣ぁ-ゖァ-ヺ一-龥]/;
const LATIN = /[a-z]/;

/** Letters and digits only: how punctuation, spacing and quotes are written does not matter. */
export const loose = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}%+#]/gu, '');

/** 1 all Latin, 2 all Korean/Japanese/Chinese, 0 mixed or neither. */
const script = (s) => (CJK.test(s) ? (LATIN.test(s) ? 0 : 2) : (LATIN.test(s) ? 1 : 0));

/** The wrapping a video title puts around the song's own name. */
function unwrap(title, artistKey) {
  let t = String(title).replace(/[‘’´`′]/g, "'").replace(/[“”″]/g, '"').trim();
  const video = /\s*[-|]?\s*\(?\b(m\/v|mv|official\s+(music\s+)?video|official\s+audio|music\s+video|lyrics?\s+video)\b\)?\s*$/;
  if (video.test(t)) {
    t = t.replace(video, '').trim();
    if (artistKey && t.startsWith(`${artistKey} - `)) t = t.slice(artistKey.length + 3).trim();
    const q = t.match(/^(['"])(.+)\1$/);
    if (q) t = q[2].trim();
  }
  return t;
}

/** Top-level bracketed parts and what is left outside them. */
function split(t) {
  const parts = [];
  let out = ''; let depth = 0; let cur = '';
  for (const ch of t) {
    if (ch === '(') { if (depth) cur += ch; depth += 1; continue; }
    if (ch === ')' && depth) { depth -= 1; if (depth) cur += ch; else { parts.push(cur.trim()); cur = ''; out += ' '; } continue; }
    if (depth) cur += ch; else out += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return { out: out.replace(/\s+/g, ' ').trim(), parts };
}

/**
 * A title taken apart: `ver` the recording (empty for the song itself), and
 * its names, `a` in Korean/Japanese/Chinese and `b` in Latin letters, either
 * of which may be missing. `cut` when YouTube cut the title short with "...".
 */
export function parseTitle(title, artistKey = '') {
  const t = unwrap(title, artistKey);
  const { out, parts } = split(t);
  let main = out;
  const ver = [];
  const names = [];
  // "X - Remix" is "X (Remix)"
  const dash = main.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (dash && VERSION.test(dash[2])) { main = dash[1]; ver.push(dash[2]); }
  const extra = [];
  const cut = /(\.\.\.|…)$/.test(t);
  for (const p of parts) {
    const bare = p.replace(/(\.\.\.|…)$/, '').replace(/\s*\((prod|produced|feat|ft)\b[^)]*\)/g, '').trim();
    // the producer and the guests don't make it another song
    if (!loose(bare) || loose(bare) === loose(main) || /^(prod|produced|feat|ft)\b/.test(bare)) continue;
    if (VERSION.test(bare)) ver.push(bare);
    else if (script(main) && script(bare) && script(bare) !== script(main) && !names.length) names.push(bare);
    else extra.push(bare);
  }
  // "시간과 낙엽 Time and Fallen Leaves": two names side by side
  if (!names.length && !script(main)) {
    const m = main.match(/^([^a-z]*[가-힣ぁ-ゖァ-ヺ一-龥][^a-z]*)\s+([a-z0-9'"][^가-힣ぁ-ゖァ-ヺ一-龥]*)$/);
    const w = m ? m[2].split(' ').filter((x) => LATIN.test(x)) : [];
    if (m && w.length && loose(m[1]).length >= 2 && loose(m[2]).length >= 3 && !VERSION.test(m[2])) { main = m[1].trim(); names.push(m[2].trim()); }
  }
  // "well," and "Well…?" are two songs
  const tone = cut ? '' : (main.replace(/\.{3}/g, '…').match(/[?,…]+$/)?.[0] ?? '');
  const all = [main, ...names];
  const a = all.find((x) => script(x) === 2);
  const b = all.find((x) => script(x) !== 2);
  return {
    ver: ver.map(loose).sort().join('|') + (extra.length ? `~${extra.map(loose).sort().join('|')}` : ''),
    a: a ? loose(a) : '',
    b: b ? loose(b) : '',
    cut,
    tone,
  };
}

const agree = (x, y, cut) => x === y || (cut && Math.min(x.length, y.length) >= 12 && (x.startsWith(y) || y.startsWith(x)));

/**
 * `titles` is one artist's [{ key, plays }]. Returns [{ from, into }]: each
 * `from` title is the same song as `into`, the way it is best written (the
 * plain Latin title when there is one, as Spotify has it, else the most
 * played). A title that could be either of two songs is left alone.
 */
export function sameSongs(titles, artistKey = '') {
  const list = titles.map((t) => ({ ...t, ...parseTitle(t.key, artistKey) })).filter((t) => t.a || t.b);
  const parent = list.map((_, i) => i);
  const root = (i) => { while (parent[i] !== i) i = parent[i]; return i; };
  const join = (i, j) => { parent[root(i)] = root(j); };
  const by = new Map();
  const put = (k, i) => { if (!by.has(k)) by.set(k, []); by.get(k).push(i); };
  list.forEach((t, i) => { if (t.a) put(`${t.ver} a ${t.a}`, i); if (t.b) put(`${t.ver} b ${t.b}`, i); });

  const clash = (s, t) => {
    if (s.tone && t.tone && s.tone !== t.tone) return true;
    const cut = s.cut || t.cut;
    return (s.a && t.a && !agree(s.a, t.a, cut)) || (s.b && t.b && !agree(s.b, t.b, cut));
  };
  for (const [k, ids] of by) {
    if (ids.length < 2) continue;
    const side = k.includes(' a ') && list[ids[0]].a && k.endsWith(` a ${list[ids[0]].a}`) ? 'b' : 'a';
    // the other-language names that go with this one: two different ones means two songs share it
    const others = [];
    for (const i of ids) {
      const o = list[i][side];
      if (o && !others.some((x) => agree(x, o, true))) others.push(o);
    }
    if (others.length > 1) {
      for (const i of ids) for (const j of ids) if (i < j && list[i][side] && list[j][side] && !clash(list[i], list[j])) join(i, j);
      continue;
    }
    const tones = new Set(ids.map((i) => list[i].tone).filter(Boolean));
    if (tones.size > 1) {
      for (const i of ids) for (const j of ids) if (i < j && list[i].tone === list[j].tone) join(i, j);
      continue;
    }
    for (const i of ids.slice(1)) join(i, ids[0]);
  }
  // titles cut short match by how they start
  list.forEach((t, i) => {
    if (!t.cut) return;
    const hits = list.map((u, j) => j).filter((j) => j !== i && list[j].ver === t.ver && !clash(t, list[j])
      && ((t.a && list[j].a && agree(t.a, list[j].a, true)) || (t.b && list[j].b && agree(t.b, list[j].b, true))));
    if (new Set(hits.map(root)).size === 1) join(i, hits[0]);
  });

  const groups = new Map();
  list.forEach((t, i) => { const r = root(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(t); });
  const out = [];
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    // never one group with two different names in the same language
    if (g.some((s) => g.some((t) => clash(s, t)))) continue;
    const plain = (t) => (t.b && !t.a && !t.cut ? 0 : t.cut ? 2 : 1);
    const [best] = [...g].sort((x, y) => plain(x) - plain(y) || loose(x.key).length - loose(y.key).length || y.plays - x.plays || x.key.length - y.key.length);
    for (const t of g) if (t.key !== best.key) out.push({ from: t.key, into: best.key, plays: t.plays });
  }
  return out;
}

/** Korean titles with no other name known: what the Apple catalog can translate. */
export const needsName = (key) => HANGUL.test(key) && !LATIN.test(key);
