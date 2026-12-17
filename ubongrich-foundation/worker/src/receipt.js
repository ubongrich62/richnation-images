// Branded PDF receipt (A4, one page): black header with the foundation logo, orange amount panel,
// details table, thank-you note, "PAID" stamp and a QR code that opens the receipt check page.
// Built by hand with the standard PDF fonts, so the Worker needs no extra library.
import { LOGO_JPEG_B64, LOGO_W, LOGO_H } from './receipt-logo.js';
import { qrMatrix } from './qr.js';

const W = 595, H = 842;
const ORANGE = '0.961 0.510 0.125', BLACK = '0.067 0.067 0.067', INK = '0.11 0.11 0.11', GREY = '0.42 0.42 0.42', LINE = '0.90 0.90 0.90', SOFT = '0.992 0.953 0.914';

// Standard widths (1/1000 em) of Helvetica and Helvetica-Bold for characters 32 to 126.
const HV = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const HB = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];

// Unicode -> Windows-1252 (the standard fonts' encoding). Anything else becomes '?'. The naira sign is written as NGN.
const CP = { '\u20ac': 0x80, '\u201a': 0x82, '\u2026': 0x85, '\u2018': 0x91, '\u2019': 0x92, '\u201c': 0x93, '\u201d': 0x94, '\u2022': 0x95, '\u2013': 0x96, '\u2014': 0x97, '\u2122': 0x99 };
function win(s) {
  s = String(s == null ? '' : s).replace(/\u20a6\s?/g, 'NGN ').replace(/[\u2000-\u200b\u202f\u00a0]/g, ' ');
  let o = '';
  for (const ch of s) { const c = ch.codePointAt(0); o += c < 32 ? ' ' : c < 256 ? ch : CP[ch] ? String.fromCharCode(CP[ch]) : '?'; }
  return o;
}
const pdfStr = (s) => '(' + [...s].map((ch) => { const c = ch.charCodeAt(0); return ch === '(' || ch === ')' || ch === '\\' ? '\\' + ch : c > 126 ? '\\' + c.toString(8).padStart(3, '0') : ch; }).join('') + ')';
const wOf = (s, size, bold) => { let w = 0; for (const ch of s) { const c = ch.charCodeAt(0); w += (c >= 32 && c <= 126 ? (bold ? HB : HV)[c - 32] : 556); } return (w * size) / 1000; };
function fit(s, size, bold, max) { s = win(s); if (wOf(s, size, bold) <= max) return s; while (s.length > 1 && wOf(s + '...', size, bold) > max) s = s.slice(0, -1); return s.trimEnd() + '...'; }
function wrap(s, size, bold, max) {
  const out = []; let line = '';
  for (const word of win(s).split(/\s+/).filter(Boolean)) { const t = line ? line + ' ' + word : word; if (wOf(t, size, bold) > max && line) { out.push(line); line = word; } else line = t; }
  if (line) out.push(line);
  return out;
}
const n = (v) => (Math.round(v * 100) / 100).toString();

export function receiptPdf(r) {
  let c = '';
  const fill = (rgb) => { c += rgb + ' rg\n'; };
  const rect = (x, y, w, h, rgb) => { fill(rgb); c += `${n(x)} ${n(y)} ${n(w)} ${n(h)} re f\n`; };
  const round = (x, y, w, h, rad, rgb, stroke) => {
    const k = 0.5523 * rad;
    c += (stroke ? rgb + ' RG ' + stroke + ' w\n' : rgb + ' rg\n') + `${n(x + rad)} ${n(y)} m ${n(x + w - rad)} ${n(y)} l ${n(x + w - rad + k)} ${n(y)} ${n(x + w)} ${n(y + rad - k)} ${n(x + w)} ${n(y + rad)} c ${n(x + w)} ${n(y + h - rad)} l ${n(x + w)} ${n(y + h - rad + k)} ${n(x + w - rad + k)} ${n(y + h)} ${n(x + w - rad)} ${n(y + h)} c ${n(x + rad)} ${n(y + h)} l ${n(x + rad - k)} ${n(y + h)} ${n(x)} ${n(y + h - rad + k)} ${n(x)} ${n(y + h - rad)} c ${n(x)} ${n(y + rad)} l ${n(x)} ${n(y + rad - k)} ${n(x + rad - k)} ${n(y)} ${n(x + rad)} ${n(y)} c ${stroke ? 'S' : 'f'}\n`;
  };
  const hline = (x1, x2, y, rgb, wd) => { c += `${rgb} RG ${wd || 0.7} w ${n(x1)} ${n(y)} m ${n(x2)} ${n(y)} l S\n`; };
  // text: font F1 regular, F2 bold, F3 serif italic. align 'l' | 'r' | 'c' at x. sp = letter spacing.
  const text = (x, y, size, font, s, rgb, align, sp) => {
    s = win(s); const bold = font === 'F2';
    let w = wOf(s, size, bold) + (sp ? sp * Math.max(0, s.length - 1) : 0);
    if (font === 'F3') w *= 0.9;
    const tx = align === 'r' ? x - w : align === 'c' ? x - w / 2 : x;
    c += `BT /${font} ${size} Tf ${sp ? sp + ' Tc ' : ''}${rgb} rg ${n(tx)} ${n(y)} Td ${pdfStr(s)} Tj ${sp ? '0 Tc ' : ''}ET\n`;
  };

  // ---- header band
  rect(0, 712, W, 130, BLACK);
  const lh = 92, lw = (LOGO_W / LOGO_H) * lh;
  c += `q ${n(lw)} 0 0 ${lh} 40 731 cm /Im1 Do Q\n`;
  text(40 + lw + 18, 796, 22, 'F2', 'UbongRich Foundation', '1 1 1');
  text(40 + lw + 18, 777, 10.5, 'F3', 'Seeing the Invisible. Hearing the Unheard. Restoring Hope.', ORANGE);
  const contact = [r.site, r.contact].filter(Boolean).join('   |   ');
  if (contact) text(40 + lw + 18, 752, 8.5, 'F1', contact, '0.78 0.78 0.78');
  text(555, 812, 8.5, 'F2', 'OFFICIAL RECEIPT', ORANGE, 'r', 1.6);
  rect(0, 706, W, 6, ORANGE);

  // ---- title and receipt number
  text(40, 662, 26, 'F2', r.title || 'Receipt', INK);
  wrap(r.intro || '', 10.5, false, 320).slice(0, 2).forEach((l, i) => text(40, 642 - i * 14, 10.5, 'F1', l, GREY));
  text(555, 670, 7.5, 'F2', 'RECEIPT NO.', GREY, 'r', 1.2);
  text(555, 656, 12, 'F2', fit(r.number, 12, true, 190), INK, 'r');
  text(555, 638, 7.5, 'F2', 'DATE ISSUED', GREY, 'r', 1.2);
  text(555, 625, 11, 'F1', r.date || '', INK, 'r');

  // ---- amount panel
  round(40, 520, 515, 82, 12, ORANGE);
  text(62, 578, 8.5, 'F2', r.amountLabel || 'AMOUNT RECEIVED', BLACK, 'l', 1.3);
  text(62, 540, 30, 'F2', fit(r.amount, 30, true, 300), BLACK);
  round(395, 552, 140, 26, 13, '1 1 1');
  text(465, 561, 9.5, 'F2', r.badge || 'PAID', BLACK, 'c', 0.8);
  if (r.badgeNote) text(535, 534, 8, 'F1', fit(r.badgeNote, 8, false, 200), BLACK, 'r');

  // ---- details
  let y = 490;
  const section = (t) => { rect(40, y - 1, 4, 12, ORANGE); text(52, y, 11, 'F2', t, INK); y -= 22; };
  if (Array.isArray(r.items) && r.items.length) {
    section('What you paid for');
    rect(40, y - 6, 515, 20, SOFT);
    text(50, y, 8, 'F2', 'ITEM', GREY, 'l', 1); text(370, y, 8, 'F2', 'QTY', GREY, 'r', 1); text(460, y, 8, 'F2', 'PRICE', GREY, 'r', 1); text(545, y, 8, 'F2', 'AMOUNT', GREY, 'r', 1);
    y -= 22;
    for (const it of r.items.slice(0, 6)) {
      text(50, y, 10, 'F1', fit(it.name, 10, false, 280), INK); text(370, y, 10, 'F1', String(it.qty), INK, 'r'); text(460, y, 10, 'F1', it.unit || '', INK, 'r'); text(545, y, 10, 'F2', it.amount || '', INK, 'r');
      hline(40, 555, y - 8, LINE); y -= 22;
    }
    for (const [l, v, b] of r.totals || []) { text(460, y, 9.5, b ? 'F2' : 'F1', l, b ? INK : GREY, 'r'); text(545, y, b ? 11 : 10, b ? 'F2' : 'F1', v, INK, 'r'); y -= b ? 20 : 17; }
    y -= 10;
  }
  section('Details');
  for (const [l, v] of (r.rows || []).filter((x) => x && x[1]).slice(0, 10)) {
    text(40, y, 9.5, 'F1', l, GREY);
    text(190, y, 10.5, 'F2', fit(v, 10.5, true, 365), INK);
    hline(40, 555, y - 8, LINE); y -= 22;
  }

  // ---- thank-you note, stamp and QR code
  y -= 14;
  const top = Math.min(y, 300);
  rect(40, top - 100, 3.5, 112, ORANGE);
  text(54, top, 17, 'F3', r.thanks || 'Thank you for making a difference.', INK);
  wrap(r.message || '', 9.5, false, 270).slice(0, 5).forEach((l, i) => text(54, top - 20 - i * 13, 9.5, 'F1', l, '0.25 0.25 0.25'));
  text(54, top - 92, 9, 'F1', 'With gratitude,', GREY);
  text(122, top - 92, 9, 'F2', 'The UbongRich Foundation team', INK);
  // round stamp, tilted
  const sx = 388, sy = top - 44;
  c += `q 0.97 -0.26 0.26 0.97 ${n(sx)} ${n(sy)} cm\n`;
  const circ = (rad, wd) => { const k = 0.5523 * rad; c += `${ORANGE} RG ${wd} w ${rad} 0 m ${rad} ${n(k)} ${n(k)} ${rad} 0 ${rad} c ${n(-k)} ${rad} ${-rad} ${n(k)} ${-rad} 0 c ${-rad} ${n(-k)} ${n(-k)} ${-rad} 0 ${-rad} c ${n(k)} ${-rad} ${rad} ${n(-k)} ${rad} 0 c S\n`; };
  circ(36, 2.2); circ(30, 0.8);
  c += `BT /F2 15 Tf ${ORANGE} rg ${n(-wOf(r.stamp || 'PAID', 15, true) / 2)} -3 Td ${pdfStr(win(r.stamp || 'PAID'))} Tj ET\n`;
  c += `BT /F2 5.5 Tf 0.6 Tc ${ORANGE} rg ${n(-(wOf('UBONGRICH', 5.5, true) + 4.8) / 2)} 13 Td (UBONGRICH) Tj 0 Tc ET\n`;
  c += `BT /F2 5.5 Tf 0.6 Tc ${ORANGE} rg ${n(-(wOf('FOUNDATION', 5.5, true) + 5.4) / 2)} -19 Td (FOUNDATION) Tj 0 Tc ET\n`;
  c += 'Q\n';
  if (r.verifyUrl) {
    try {
      const M = qrMatrix(r.verifyUrl), N = M.length, size = 96, cell = size / (N + 2), qx = 459, qy = top - 96;
      round(qx - 4, qy - 4, size + 8, size + 8, 8, LINE, 0.8);
      fill(BLACK);
      for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
        if (!M[i][j]) continue; let k = j; while (k + 1 < N && M[i][k + 1]) k++;
        c += `${n(qx + cell * (j + 1))} ${n(qy + size - cell * (i + 2))} ${n(cell * (k - j + 1))} ${n(cell + 0.05)} re\n`; j = k;
      }
      c += 'f\n';
      text(qx + size / 2, qy - 16, 7.5, 'F2', 'SCAN TO VERIFY', GREY, 'c', 0.8);
    } catch (_) { /* no QR if the link is too long */ }
  }

  // ---- footer
  hline(40, 555, 92, LINE);
  text(40, 78, 7.8, 'F1', 'This receipt was issued electronically by the UbongRich Foundation and is valid without a signature. Please keep it for your records.', GREY);
  if (r.verifyUrl) text(40, 66, 7.8, 'F1', 'Check this receipt at any time: ' + fit(r.verifyUrl, 7.8, false, 400), GREY);
  if (r.contact) text(40, 54, 7.8, 'F1', 'Questions about this receipt: ' + r.contact, GREY);
  text(555, 54, 7.8, 'F1', 'Page 1 of 1', GREY, 'r');
  rect(0, 0, W, 30, BLACK);
  text(W / 2, 11, 8.5, 'F3', 'Seeing the Invisible. Hearing the Unheard. Restoring Hope.', ORANGE, 'c');

  // ---- assemble the file (content is Windows-1252 text, the logo is raw JPEG bytes)
  const jpg = Uint8Array.from(atob(LOGO_JPEG_B64), (ch) => ch.charCodeAt(0));
  const bytesOf = (s) => Uint8Array.from(s, (ch) => ch.charCodeAt(0) & 255);
  const info = `<</Title ${pdfStr(win((r.title || 'Receipt') + ' ' + (r.number || '')))}/Author (UbongRich Foundation)/Creator (UbongRich Foundation)/Producer (UbongRich Foundation)>>`;
  const font = (name) => `<</Type/Font/Subtype/Type1/BaseFont/${name}/Encoding/WinAnsiEncoding>>`;
  const objs = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${W} ${H}]/Resources<</Font<</F1 4 0 R/F2 5 0 R/F3 6 0 R>>/XObject<</Im1 8 0 R>>>>/Contents 7 0 R>>`,
    font('Helvetica'), font('Helvetica-Bold'), font('Times-Italic'),
    [`<</Length ${c.length}>>\nstream\n`, c, '\nendstream'],
    [`<</Type/XObject/Subtype/Image/Width ${LOGO_W}/Height ${LOGO_H}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${jpg.length}>>\nstream\n`, jpg, '\nendstream'],
    info,
  ];
  const parts = []; let len = 0; const off = [];
  const add = (p) => { const b = typeof p === 'string' ? bytesOf(p) : p; parts.push(b); len += b.length; };
  add('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
  objs.forEach((o, i) => { off.push(len); add(`${i + 1} 0 obj\n`); (Array.isArray(o) ? o : [o]).forEach(add); add('\nendobj\n'); });
  const xref = len;
  add(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + off.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<</Size ${objs.length + 1}/Root 1 0 R/Info ${objs.length} 0 R>>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(len); let p = 0; for (const b of parts) { out.set(b, p); p += b.length; }
  return out;
}

// Base64 of bytes (for email attachments).
export function b64(bytes) { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); }
