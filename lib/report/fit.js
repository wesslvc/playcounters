/**
 * Will a text fit its cell on the form? The form fills its page to within a
 * line, so a cell that runs over grows the table and pushes the form onto a
 * second page. This lays text out the way 한글 does in these cells (Korean
 * breaks between any two letters, Latin words stay whole, every paragraph
 * starts a new line) with each font's widths, and counts the lines.
 *
 * Sizes are in HWPUNIT (1/7200 inch), as in the form: a cell's width less
 * its margins, the font's size, and the lines the cell holds.
 */

// the fonts used in these cells: 굴림 (proportional) and 굴림체 (monospaced)
const ADVANCE = {
  gulim: (ch) => (ch === ' ' ? 0.5 : ch.charCodeAt(0) < 0x2e80 ? 0.56 : 1),
  gulimche: (ch) => (ch.charCodeAt(0) < 0x2e80 ? 0.5 : 1),
};

const SAFETY = 0.96; // a little room, so a near miss never wraps in 한글

export const CELLS = {
  // the application (신청서)
  plan: { font: 'gulim', size: 1300, width: 38795 - 1020, lines: 11, label: '학습 계획' },
  place1: { font: 'gulim', size: 1300, width: 38795 - 1020, lines: 1, label: '장소' },
  address1: { font: 'gulim', size: 1300, width: 16903 - 1020, lines: 1, label: '주소' },
  phone1: { font: 'gulim', size: 1300, width: 10391 - 1020, lines: 1, label: '전화번호' },
  // the report (결과보고서)
  study: { font: 'gulimche', size: 1200, width: 20032 - 1020, lines: 13, label: '필수적인 학습' },
  experience: { font: 'gulimche', size: 1200, width: 20353 - 1020, lines: 13, label: '체험적인 학습' },
  place2: { font: 'gulimche', size: 1200, width: 40385 - 1020, lines: 1, label: '장소' },
  address2: { font: 'gulimche', size: 1200, width: 18071 - 1020, lines: 1, label: '주소' },
};

/** How many lines `text` (paragraphs split on \n) takes in `cell`, at font size `size`. */
export function lineCount(text, cell, size = cell.size) {
  const adv = ADVANCE[cell.font];
  const room = (cell.width * SAFETY) / size;
  let lines = 0;
  for (const para of String(text ?? '').split('\n')) {
    lines += 1;
    let used = 0;
    // a Latin word or number is one piece; each Korean letter and each space is its own
    const pieces = para.match(/[\x21-\x7e]+|./gu) ?? [];
    for (const piece of pieces) {
      const w = [...piece].reduce((s, ch) => s + adv(ch), 0);
      if (used + w > room && used > 0) {
        lines += 1;
        used = piece === ' ' ? 0 : w;
      } else used += w;
      // a word wider than the whole line is broken across lines all the same
      while (used > room) { lines += 1; used -= room; }
    }
  }
  return lines;
}

/** { lines, max, ok } for a text in one of the CELLS. */
export function fits(text, key, size) {
  const cell = CELLS[key];
  const lines = lineCount(text, cell, size);
  return { lines, max: cell.lines, ok: lines <= cell.lines };
}

/**
 * The first of `options` ([font size, lines the row holds at that size],
 * largest first) at which a text fits its cell, or null when none does.
 * The short rows (address, phone) hold one line at the form's size and two
 * at the smallest, so a long address goes small and onto two lines.
 */
export function sizeToFit(text, key, options) {
  return options.find(([size, lines]) => lineCount(text, CELLS[key], size) <= lines)?.[0] ?? null;
}

// the sizes to try in each table's short cells, with the lines each fits in the row
export const SMALL_1 = [[1300, 1], [1100, 1], [1000, 2]]; // the application: 굴림 13, 11, 10pt
export const SMALL_2 = [[1200, 1], [1100, 1], [900, 2]]; // the report: 굴림체 12, 11, 9pt
