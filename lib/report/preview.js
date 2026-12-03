/**
 * Draws a filled form (its section XML, with the header for its styles) as
 * HTML, cell by cell at the form's own sizes: each cell where the form puts
 * it, each paragraph in its font size, line spacing and alignment. Used to
 * show the form before it is downloaded, and to check that nothing runs
 * over its cell: a cell whose text is taller than the cell is marked.
 *
 * Runs in the browser (it uses DOMParser).
 */

const PX = 96 / 7200; // HWPUNIT to CSS px

// stand-ins for the form's fonts, with the same build (proportional or fixed)
const FONTS = {
  굴림: '"Gulim", "Nanum Gothic", sans-serif',
  굴림체: '"GulimChe", "Nanum Gothic Coding", monospace',
  함초롬바탕: '"HCR Batang", "Nanum Myeongjo", serif',
  함초롬돋움: '"HCR Dotum", "Nanum Gothic", sans-serif',
  HY동녘M: '"Nanum Myeongjo", serif',
  한양신명조: '"Nanum Myeongjo", serif',
};

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

function styles(headerXml) {
  const h = new DOMParser().parseFromString(headerXml, 'application/xml');
  const faces = {};
  for (const f of h.getElementsByTagName('hh:fontface')) {
    if (f.getAttribute('lang') !== 'HANGUL') continue;
    for (const font of f.getElementsByTagName('hh:font')) faces[font.getAttribute('id')] = font.getAttribute('face');
  }
  const chars = {};
  for (const c of h.getElementsByTagName('hh:charPr')) {
    const ref = c.getElementsByTagName('hh:fontRef')[0];
    chars[c.getAttribute('id')] = {
      size: Number(c.getAttribute('height')),
      font: FONTS[faces[ref?.getAttribute('hangul')]] ?? 'sans-serif',
      bold: c.getElementsByTagName('hh:bold').length > 0,
    };
  }
  const paras = {};
  for (const p of h.getElementsByTagName('hh:paraPr')) {
    const ls = p.getElementsByTagName('hh:lineSpacing')[0];
    paras[p.getAttribute('id')] = {
      align: (p.getElementsByTagName('hh:align')[0]?.getAttribute('horizontal') ?? 'LEFT').toLowerCase(),
      line: ls?.getAttribute('type') === 'PERCENT' ? Number(ls.getAttribute('value')) / 100 : 1.6,
    };
  }
  return { chars, paras };
}

/** HTML for the form's tables, one page each; `scale` multiplies the form's own size. */
export function formHtml(sectionXml, headerXml, scale = 1, marked = []) {
  const { chars, paras } = styles(headerXml);
  const doc = new DOMParser().parseFromString(sectionXml, 'application/xml');
  const pages = [];
  for (const [ti, tbl] of [...doc.getElementsByTagName('hp:tbl')].entries()) {
    const cells = [...tbl.getElementsByTagName('hp:tc')]; // (the form has no tables inside tables)
    const info = cells.map((c) => {
      const a = c.getElementsByTagName('hp:cellAddr')[0];
      const sp = c.getElementsByTagName('hp:cellSpan')[0];
      const sz = c.getElementsByTagName('hp:cellSz')[0];
      return {
        c, col: +a.getAttribute('colAddr'), row: +a.getAttribute('rowAddr'),
        cs: +sp.getAttribute('colSpan'), rs: +sp.getAttribute('rowSpan'),
        w: +sz.getAttribute('width'), h: +sz.getAttribute('height'),
        valign: c.getElementsByTagName('hp:subList')[0]?.getAttribute('vertAlign') ?? 'CENTER',
      };
    });
    // column and row positions, from the cells that take up one each (and the rest by subtraction)
    const cols = +tbl.getAttribute('colCnt');
    const rows = +tbl.getAttribute('rowCnt');
    const colW = Array(cols).fill(null);
    const rowH = Array(rows).fill(null);
    for (let pass = 0; pass < 4; pass += 1) {
      for (const i of info) {
        const unknownC = [...Array(i.cs).keys()].map((k) => i.col + k).filter((k) => colW[k] == null);
        if (unknownC.length === 1) colW[unknownC[0]] = i.w - [...Array(i.cs).keys()].reduce((s, k) => s + (colW[i.col + k] ?? 0), 0);
        const unknownR = [...Array(i.rs).keys()].map((k) => i.row + k).filter((k) => rowH[k] == null);
        if (unknownR.length === 1) rowH[unknownR[0]] = i.h - [...Array(i.rs).keys()].reduce((s, k) => s + (rowH[i.row + k] ?? 0), 0);
      }
    }
    const x = (k) => colW.slice(0, k).reduce((s, v) => s + (v ?? 0), 0);
    const y = (k) => rowH.slice(0, k).reduce((s, v) => s + (v ?? 0), 0);
    const W = x(cols);
    const H = y(rows);
    const parts = info.map((i) => {
      const ps = [...i.c.getElementsByTagName('hp:p')].map((p) => {
        const pp = paras[p.getAttribute('paraPrIDRef')] ?? { align: 'left', line: 1.6 };
        const runs = [...p.getElementsByTagName('hp:run')];
        const first = chars[runs[0]?.getAttribute('charPrIDRef')] ?? { size: 1000 };
        const inner = runs.map((r) => {
          const ch = chars[r.getAttribute('charPrIDRef')] ?? { size: 1000, font: 'sans-serif' };
          const t = [...r.getElementsByTagName('hp:t')].map((n) => n.textContent).join('');
          return t ? `<span style="font-weight:${ch.bold ? 700 : 400};font-size:${ch.size * PX * scale}px;font-family:${ch.font}">${esc(t).replace(/ /g, '&nbsp;<wbr>')}</span>` : '';
        }).join('');
        const fs = (first.size * PX) * scale;
        const align = pp.align === 'justify' ? 'justify' : pp.align;
        return `<p style="margin:0;text-align:${align};font-size:${fs}px;line-height:${pp.line}">${inner || '&nbsp;'}</p>`;
      }).join('');
      const mx = 510 * PX * scale;
      const my = 141 * PX * scale;
      const jc = { TOP: 'flex-start', CENTER: 'center', BOTTOM: 'flex-end' }[i.valign] ?? 'center';
      const addr = `${ti},${i.col},${i.row}`;
      return `<div class="hc${marked.includes(addr) ? ' over' : ''}" data-addr="${addr}" style="left:${x(i.col) * PX * scale}px;top:${y(i.row) * PX * scale}px;width:${i.w * PX * scale}px;height:${i.h * PX * scale}px;padding:${my}px ${mx}px;justify-content:${jc}"><div class="hi">${ps}</div></div>`;
    }).join('');
    pages.push(`<div class="hp" style="width:${W * PX * scale}px;height:${H * PX * scale}px">${parts}</div>`);
  }
  return pages;
}

/**
 * The cells we write into (address, phone, place, plan, the two report texts),
 * by "table,col,row". The form's own text elsewhere is left as the school set
 * it, so it is not checked.
 */
export const FILLED = ['0,2,2', '0,7,2', '0,2,3', '0,7,3', '0,1,5', '0,1,6', '1,2,2', '1,6,2', '1,2,3', '1,6,3', '1,1,5', '1,1,7', '1,4,7'];

/** The filled cells (in a rendered page element) whose text is taller than the cell, by address. */
export function overflowing(root) {
  return [...root.querySelectorAll('.hc')].filter((c) => FILLED.includes(c.dataset.addr)).filter((c) => {
    const inner = c.firstElementChild;
    const room = c.clientHeight - parseFloat(getComputedStyle(c).paddingTop) * 2;
    return inner.scrollHeight > room + 1;
  });
}

export const FORM_CSS = `
.hp { position:relative; background:#fff; color:#000; margin:0 auto 16px; box-shadow:0 1px 4px rgba(0,0,0,.25) }
.hc { position:absolute; box-sizing:border-box; border:0.5px solid #000; display:flex; flex-direction:column; overflow:hidden }
.hc .hi { word-break:normal; overflow-wrap:anywhere; white-space:normal }
.hc.over { outline:2px solid #e5484d; outline-offset:-2px; background:rgba(229,72,77,.08) }
`;
