// Signing tools shared by the staff app and the guarantor's page (no other imports, so the guarantor page stays small).
// 1. signaturePad(): sign with a finger or mouse on the screen.
// 2. thumbCapture(): take a close-up picture of the right thumb; it is turned into a clear black-and-white print.
// 3. confirmFingerprint(): the phone checks the person's fingerprint (or face) with its own sensor. Phones never give
//    the fingerprint itself to any website; the portal keeps the phone's signed confirmation instead.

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

// Camera picture of the thumb, made into a clear black-and-white print (stronger contrast so the lines show).
export function thumbCapture({ label = 'Take a picture of your right thumb' } = {}) {
  let blob = null;
  const preview = el('div', { class: 'thumb-preview' }, el('span', null, '👍'));
  const input = el('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true });
  const status = el('div', { class: 'small muted' }, 'Hold your right thumb close to the back camera, in good light, with the lines of your thumb facing the camera. Tap the screen to focus before you take it.');
  input.addEventListener('change', async () => {
    const f = input.files[0]; input.value = '';
    if (!f) return;
    try {
      blob = await toPrint(f);
      const url = URL.createObjectURL(blob);
      preview.replaceChildren(el('img', { src: url, alt: 'Thumbprint' }));
      status.textContent = 'Thumbprint taken. If the lines are not clear, take it again.';
      btn.textContent = 'Take it again';
    } catch { status.textContent = 'That picture could not be used. Please try again.'; }
  });
  const btn = el('button', { type: 'button', class: 'btn secondary', onclick: () => input.click() }, label);
  return { node: el('div', { class: 'thumb-wrap' }, preview, el('div', null, btn, input, status)), has: () => !!blob, blob: () => blob };
}

async function toPrint(file) {
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); });
  // Centre square crop, 720px.
  const s = Math.min(img.naturalWidth, img.naturalHeight), N = 720;
  const c = document.createElement('canvas'); c.width = N; c.height = N;
  const x = c.getContext('2d');
  x.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, N, N);
  const d = x.getImageData(0, 0, N, N), p = d.data;
  // Greyscale, then stretch the contrast between the darkest and lightest 2%.
  const g = new Uint8ClampedArray(N * N), hist = new Uint32Array(256);
  for (let i = 0; i < g.length; i++) { const v = (p[i * 4] * 0.3 + p[i * 4 + 1] * 0.59 + p[i * 4 + 2] * 0.11) | 0; g[i] = v; hist[v]++; }
  let lo = 0, hi = 255, acc = 0;
  for (; lo < 255 && (acc += hist[lo]) < g.length * 0.02; lo++);
  acc = 0; for (; hi > 0 && (acc += hist[hi]) < g.length * 0.02; hi--);
  const span = Math.max(1, hi - lo);
  for (let i = 0; i < g.length; i++) { const v = Math.max(0, Math.min(255, ((g[i] - lo) * 255) / span)); p[i * 4] = p[i * 4 + 1] = p[i * 4 + 2] = v; p[i * 4 + 3] = 255; }
  x.putImageData(d, 0, 0);
  return toBlob(c, 'image/jpeg', 0.9);
}

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

export async function fingerprintAvailable() {
  try { return !!(window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()); } catch { return false; }
}

// getChallenge(): the server's { challenge, exp, sig, rp, user }. Returns the proof to send back.
export async function confirmFingerprint(getChallenge) {
  const c = await getChallenge();
  const cred = await navigator.credentials.create({ publicKey: {
    challenge: fromB64url(c.challenge),
    rp: { name: 'RichNation Global Ltd', id: c.rp },
    user: { id: fromB64url(c.user.id), name: c.user.name || 'user', displayName: c.user.display || 'user' },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
    timeout: 90000, attestation: 'none',
  } });
  const authData = cred.response.getAuthenticatorData ? cred.response.getAuthenticatorData() : null;
  if (!authData) throw new Error('This browser is too old for the fingerprint check. Please update it.');
  return { challenge: c.challenge, exp: c.exp, sig: c.sig, clientData: b64url(cred.response.clientDataJSON), authData: b64url(authData), credId: cred.id };
}

// The fingerprint step as a block: a button, the result, and a "my phone has no fingerprint" fallback.
export function fingerprintStep(getChallenge) {
  let proof = null, skipped = '';
  const status = el('div', { class: 'small muted' }, 'Your phone will ask for your fingerprint (or face). The fingerprint stays on your phone: the company only receives your phone’s confirmation.');
  const btn = el('button', { type: 'button', class: 'btn', onclick: async () => {
    btn.disabled = true;
    try { proof = await confirmFingerprint(getChallenge); status.textContent = '✔ Fingerprint confirmed by your phone.'; status.className = 'small ok-text'; btn.textContent = 'Fingerprint confirmed'; }
    catch (e) { btn.disabled = false; status.textContent = e?.name === 'NotAllowedError' ? 'The fingerprint check was cancelled or timed out. Please try again.' : (e?.message || 'The fingerprint check did not work.'); status.className = 'small err-text'; }
  } }, '🔒 Confirm with my fingerprint');
  const none = el('button', { type: 'button', class: 'btn sm ghost', onclick: () => { skipped = 'The person said their phone has no fingerprint or face check'; status.textContent = 'Noted: your phone has no fingerprint check. Your drawn signature and thumbprint will be used.'; status.className = 'small muted'; none.hidden = true; } }, 'My phone has no fingerprint check');
  fingerprintAvailable().then((ok) => { if (!ok) { btn.hidden = true; skipped = 'No fingerprint or face check on this phone or browser'; status.textContent = 'This phone or browser has no fingerprint check, so your drawn signature and thumbprint will be used.'; none.hidden = true; } });
  return { node: el('div', { class: 'fp-wrap' }, btn, ' ', none, status), proof: () => proof, reason: () => skipped, done: () => !!proof || !!skipped };
}
