/**
 * Fill the school's field-trip form (lib/report/template.js) for one round and
 * pack it back into a .hwpx file, by editing the form's own XML: each value
 * goes into its cell in the form's own paragraph and character styles, so
 * the result is the form as the school made it, only filled in.
 *
 * Cells are found by table (0 the application, 1 the report) and their
 * address in the table. Paragraphs that are written new carry no saved line
 * layout (linesegarray), so 한글 lays them out afresh on opening.
 */
import { TEMPLATE } from './template';
import { ROUNDS } from './places';
import { sizeToFit, SMALL_1, SMALL_2 } from './fit';

const fromB64 = (s) => (typeof Buffer !== 'undefined' ? new Uint8Array(Buffer.from(s, 'base64')) : Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));
const utf8 = (s) => new TextEncoder().encode(s);
const text = (b) => new TextDecoder().decode(b);
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// a cell's XML, by table and address
function findCell(xml, table, col, row) {
  const tables = [...xml.matchAll(/<hp:tbl\b[\s\S]*?<\/hp:tbl>/g)];
  const t = tables[table];
  if (!t) throw new Error(`no table ${table}`);
  for (const c of t[0].matchAll(/<hp:tc\b[\s\S]*?<\/hp:tc>/g)) {
    if (c[0].includes(`<hp:cellAddr colAddr="${col}" rowAddr="${row}"/>`)) {
      return { start: t.index + c.index, end: t.index + c.index + c[0].length, xml: c[0] };
    }
  }
  throw new Error(`no cell ${col},${row} in table ${table}`);
}

function editCell(xml, table, col, row, edit) {
  const c = findCell(xml, table, col, row);
  // an edited cell loses the line layout 한글 saved for its old text, so 한글 lays it out anew
  const cell = edit(c.xml).replace(/<hp:linesegarray>[\s\S]*?<\/hp:linesegarray>/g, '');
  return xml.slice(0, c.start) + cell + xml.slice(c.end);
}

/** Replace a cell's paragraphs with `lines`, one paragraph each, in the cell's own (or given) styles. */
function setCell(xml, table, col, row, lines, { charPr, paraPr } = {}) {
  return editCell(xml, table, col, row, (cell) => {
    const p = cell.match(/<hp:p ([^>]*)>/)[1].replace(/paraPrIDRef="\d+"/, (m) => (paraPr ? `paraPrIDRef="${paraPr}"` : m));
    const run = charPr ?? cell.match(/charPrIDRef="(\d+)"/)[1];
    const body = lines.map((l) => `<hp:p ${p}><hp:run charPrIDRef="${run}">${l ? `<hp:t>${esc(l)}</hp:t>` : ''}</hp:run></hp:p>`).join('');
    return cell.replace(/(<hp:subList\b[^>]*>)[\s\S]*(<\/hp:subList>)/, `$1${body}$2`);
  });
}

/** Replace one piece of text inside a cell, keeping its runs. */
function swap(xml, table, col, row, from, to) {
  return editCell(xml, table, col, row, (cell) => {
    if (!cell.includes(from)) throw new Error(`form changed: "${from}" not in cell ${col},${row}`);
    return cell.replace(from, esc(to));
  });
}

// a name set into a signature line, keeping the line about as long as before
const signed = (name, room) => {
  const w = [...name].reduce((s, ch) => s + (ch.charCodeAt(0) < 0x2e80 ? 1 : 2), 0);
  const left = 4;
  return ' '.repeat(left) + name + ' '.repeat(Math.max(2, room - left - w));
};

/**
 * One round's form, filled. `d`: { name, grade, cls, num, address, phone,
 * parent, places: [{name}], plan: [lines], study, experience, applied:[m,d],
 * reported:[m,d] }. Returns the .hwpx file's bytes.
 */
export function fillSection(round, d) {
  const R = ROUNDS[round];
  let x = text(fromB64(TEMPLATE['Contents/section0.xml']));
  const placeLine = d.places.map((p) => p.name).join(', ');
  const [fm, fd] = R.from;
  const [tm, td] = R.to;
  const [am, ad] = d.applied ?? R.applied;
  const [rm, rd] = d.reported ?? R.reported;
  const grade = `${d.grade}학년 ${d.cls}반 ${d.num}번`;

  // the application (table 0)
  x = setCell(x, 0, 2, 2, [d.name]);
  x = setCell(x, 0, 7, 2, [grade]);
  const char1 = (t, key) => ({ 1300: '8', 1100: '9', 1000: '6' })[sizeToFit(t, key, SMALL_1) ?? 1000];
  const char2 = (t, key) => ({ 1200: '24', 1100: '25', 900: '22' })[sizeToFit(t, key, SMALL_2) ?? 900];
  x = setCell(x, 0, 2, 3, [d.address], { charPr: char1(d.address, 'address1') });
  x = setCell(x, 0, 7, 3, [d.phone], { charPr: char1(d.phone, 'phone1') });
  x = swap(x, 0, 1, 4, '2026년  12월  22일부터   2026년 12월 28일까지 ', `2026년  ${fm}월  ${fd}일부터   2026년 ${tm}월 ${td}일까지 `);
  x = swap(x, 0, 1, 4, '(  4 / 4  )', `(  ${R.count}  )`);
  x = setCell(x, 0, 1, 5, [placeLine], { charPr: char1(placeLine, 'place1') });
  x = setCell(x, 0, 1, 6, d.plan, { paraPr: '13' });
  x = swap(x, 0, 0, 7, ' (           )의 책임', ` (  ${d.name}  )의 책임`);
  x = swap(x, 0, 0, 7, '    2026 년   12월    4일', `    2026 년   ${am}월    ${ad}일`);
  x = swap(x, 0, 0, 7, '학    생 :                   ', `학    생 :${signed(d.name, 19)}`);
  if (d.parent) x = swap(x, 0, 0, 7, '학 부 모 :                   ', `학 부 모 :${signed(d.parent, 19)}`);

  // the report (table 1)
  x = setCell(x, 1, 2, 2, [d.name]);
  x = setCell(x, 1, 6, 2, [grade]);
  x = setCell(x, 1, 2, 3, [d.address], { charPr: char2(d.address, 'address2') });
  x = setCell(x, 1, 6, 3, [d.phone]);
  x = swap(x, 1, 1, 4, '2026년  12월 14일 부터     2026년  12월  18일', `2026년  ${fm}월 ${fd}일 부터     2026년  ${tm}월  ${td}일`);
  x = swap(x, 1, 1, 4, '(     5 / 5    )', `(     ${R.count}    )`);
  x = setCell(x, 1, 1, 5, [placeLine], { charPr: char2(placeLine, 'place2') });
  x = setCell(x, 1, 1, 7, d.study.split('\n'), { paraPr: '13' });
  x = setCell(x, 1, 4, 7, d.experience.split('\n'), { paraPr: '13' });
  x = swap(x, 1, 3, 8, '      2026 년   12 월  20일', `      2026 년   ${rm} 월  ${rd}일`);
  x = swap(x, 1, 3, 8, '학      생             ', `학      생${signed(d.name, 13)}`);
  if (d.parent) x = swap(x, 1, 3, 8, '학  부  모             ', `학  부  모${signed(d.parent, 13)}`);

  return x;
}

/** The form's style sheet (fonts, sizes), for drawing it. */
export const headerXml = () => text(fromB64(TEMPLATE['Contents/header.xml']));

/** One round's form, filled, as the bytes of a .hwpx file. */
export function fillForm(round, d) {
  const x = fillSection(round, d);
  // the preview text 한글 shows before opening, and no stale thumbnail
  const preview = `${ROUNDS[round].label} 개인 교외체험학습 신청서·결과보고서 - ${d.name}\n${d.places.map((p) => p.name).join(', ')}`;
  const files = Object.entries(TEMPLATE)
    .filter(([p]) => p !== 'Preview/PrvImage.png')
    .map(([p, b64]) => [p, p === 'Contents/section0.xml' ? utf8(x) : p === 'Preview/PrvText.txt' ? utf8(preview) : fromB64(b64)]);
  return zip(files);
}

// --- a minimal zip writer: every entry stored (no compression), mimetype first, as .hwpx wants

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(b) {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i += 1) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function zip(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  const u16 = (v) => [v & 0xff, (v >>> 8) & 0xff];
  const u32 = (v) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
  for (const [name, data] of files) {
    const n = utf8(name);
    const crc = crc32(data);
    const head = [...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(n.length), ...u16(0)];
    parts.push(Uint8Array.from(head), n, data);
    central.push(Uint8Array.from([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(n.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset)]), n);
    offset += head.length + n.length + data.length;
  }
  const size = central.reduce((s, b) => s + b.length, 0);
  const end = Uint8Array.from([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(size), ...u32(offset), ...u16(0)]);
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((s, b) => s + b.length, 0));
  let at = 0;
  for (const b of all) { out.set(b, at); at += b.length; }
  return out;
}
