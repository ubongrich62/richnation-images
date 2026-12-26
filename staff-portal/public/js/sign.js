// The signature pad shared by the staff app and the guarantor's page (no other imports, so the guarantor page stays small).
// signaturePad(): sign with a finger or mouse on the screen.

const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'style') Object.assign(e.style, v);
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
  return e;
};

const toBlob = (canvas, type = 'image/png', q) => new Promise((r) => canvas.toBlob(r, type, q));

export function signaturePad({ label = 'Sign here with your finger' } = {}) {
  const canvas = el('canvas', { class: 'sig-canvas', 'aria-label': label });
  const hint = el('div', { class: 'sig-hint' }, label);
  let drawn = 0, last = null;
  const ctx = canvas.getContext('2d');
  const size = () => {
    const r = canvas.getBoundingClientRect();
    if (!r.width) return;
    const keep = drawn ? canvas.toDataURL() : null;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    canvas.width = r.width * dpr; canvas.height = r.height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineWidth = 2.6; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#0b0b0b';
    if (keep) { const i = new Image(); i.onload = () => ctx.drawImage(i, 0, 0, r.width, r.height); i.src = keep; }
  };
  new ResizeObserver(size).observe(canvas);
  const pos = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  canvas.addEventListener('pointerdown', (e) => { e.preventDefault(); canvas.setPointerCapture(e.pointerId); last = pos(e); hint.hidden = true; });
  canvas.addEventListener('pointermove', (e) => {
    if (!last) return;
    const p = pos(e);
    ctx.beginPath(); ctx.moveTo(...last); ctx.lineTo(...p); ctx.stroke();
    drawn += Math.hypot(p[0] - last[0], p[1] - last[1]); last = p;
  });
  const end = () => { last = null; };
  canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
  const clear = () => { ctx.clearRect(0, 0, canvas.width, canvas.height); drawn = 0; hint.hidden = false; };
  const node = el('div', { class: 'sig-wrap' }, el('div', { class: 'sig-box' }, canvas, hint, el('div', { class: 'sig-line' })),
    el('button', { type: 'button', class: 'btn sm ghost', onclick: clear }, 'Clear and sign again'));
  return {
    node, clear,
    isSigned: () => drawn > 60,
    // A white-background PNG, trimmed to the signature.
    async blob() {
      const out = document.createElement('canvas');
      out.width = canvas.width; out.height = canvas.height;
      const o = out.getContext('2d'); o.fillStyle = '#fff'; o.fillRect(0, 0, out.width, out.height); o.drawImage(canvas, 0, 0);
      return toBlob(out);
    },
  };
}

