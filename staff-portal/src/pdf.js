// A very small PDF writer for payslips: A4 pages, Helvetica text, filled boxes and lines.
// Built in, so no outside service ever sees staff pay. Coordinates are measured from the top-left corner.
const W = 595, H = 842;

// Approximate Helvetica widths (thousandths of the font size), close enough to right-align amounts.
function charWidth(c) {
  if (/[0-9]/.test(c)) return 556;
  if (' ,.:;/!|'.includes(c)) return 278;
  if ('-()[]'.includes(c)) return 333;
  if ('ijl\''.includes(c)) return 222;
  if ('ft'.includes(c)) return 278;
  if (c === 'r') return 333;
  if ('mM'.includes(c)) return 833;
  if (c === 'W') return 944;
  if (c === 'w') return 722;
  if ('sckvxyz'.includes(c)) return 500;
  if (/[a-z]/.test(c)) return 556;
  if (c === 'I') return 278;
  if (c === 'J') return 500;
  if ('GOQ'.includes(c)) return 778;
  if ('CDHNRU'.includes(c)) return 722;
  if ('FTZ'.includes(c)) return 611;
  if (c === 'L') return 556;
  return 667;
}
export const textWidth = (s, size, bold = false) => [...s].reduce((a, c) => a + charWidth(c), 0) * size / 1000; // Helvetica-Bold digits have the same width, so amounts line up

// Only plain characters go into the PDF (the built-in fonts cannot draw ₦ and similar signs).
export function plain(s) {
  return String(s ?? '')
    .replace(/₦\s?/g, 'NGN ').replace(/[–—]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[•·]/g, '-').replace(/…/g, '...')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7E]/g, '');
}
const esc = (s) => plain(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
const rgb = (hex) => { const n = parseInt(hex.replace('#', ''), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => (v / 255).toFixed(3)).join(' '); };
const num = (v) => Number(v).toFixed(2);

export class Pdf {
  constructor(title = 'Document') { this.title = plain(title); this.pages = []; this.newPage(); }
  newPage() { this.ops = []; this.pages.push(this.ops); }
  text(x, y, s, { size = 10, bold = false, color = '#111111', align = 'left', maxWidth = 0 } = {}) {
    let t = plain(s);
    if (maxWidth) while (t.length > 1 && textWidth(t, size, bold) > maxWidth) t = t.slice(0, -2) + '.';
    const w = textWidth(t, size, bold);
    const left = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
    this.ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${rgb(color)} rg ${num(left)} ${num(H - y)} Td (${esc(t)}) Tj ET`);
    return w;
  }
  // Wraps long text onto several lines; returns the y below the last line.
  para(x, y, s, { size = 9, width = 500, lineGap = 4, ...o } = {}) {
    const words = plain(s).split(/\s+/);
    let line = '';
    for (const word of words) {
      const next = line ? line + ' ' + word : word;
      if (line && textWidth(next, size) > width) { this.text(x, y, line, { size, ...o }); y += size + lineGap; line = word; } else line = next;
    }
    if (line) { this.text(x, y, line, { size, ...o }); y += size + lineGap; }
    return y;
  }
  box(x, y, w, h, color) { this.ops.push(`${rgb(color)} rg ${num(x)} ${num(H - y - h)} ${num(w)} ${num(h)} re f`); }
  line(x1, y1, x2, y2, color = '#DDDDDD', width = 0.8) { this.ops.push(`${rgb(color)} RG ${width} w ${num(x1)} ${num(H - y1)} m ${num(x2)} ${num(H - y2)} l S`); }
  bytes() {
    const objs = [];
    const add = (s) => { objs.push(s); return objs.length; };
    const catalog = add(null), pagesId = add(null), f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const kids = [];
    for (const ops of this.pages) {
      const body = ops.join('\n');
      const content = add(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
      kids.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${content} 0 R >>`));
    }
    objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
    objs[pagesId - 1] = `<< /Type /Pages /Kids [${kids.map((k) => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`;
    const info = add(`<< /Title (${esc(this.title)}) /Producer (RichNation staff portal) >>`);
    let out = '%PDF-1.4\n';
    const offsets = [];
    objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = out.length;
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('');
    out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return new TextEncoder().encode(out); // everything is plain ASCII, so characters = bytes
  }
}
export const PAGE = { W, H };
