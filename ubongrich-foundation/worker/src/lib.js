// Shared helpers: validation, crypto, Paystack, PDF receipt, email, rate limiting.
const enc = new TextEncoder();
export class HttpError extends Error { constructor(status, msg, fields) { super(msg); this.status = status; this.fields = fields; } }

const ALPHA = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export function base32(bytes) { let bits = 0, val = 0, out = ''; for (const b of bytes) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += ALPHA[(val >>> (bits - 5)) & 31]; bits -= 5; } } return out; }
export async function sha256(s) { return new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s))); }
export const hex = (u8) => [...u8].map((b) => b.toString(16).padStart(2, '0')).join('');
export const refFromKey = async (k) => 'URF-' + base32(await sha256('ref:' + k)).slice(0, 16);
export const supporterId = async (email) => hex(await sha256('sup:' + email.toLowerCase())).slice(0, 28);
export const REF_RE = /^URF-[0-9A-Z]{16}$/;
export async function hmacSha512Hex(secret, msg) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign']);
  return hex(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(msg))));
}
export function timingEq(a, b) { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }

export const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const money = (minor, cur) => `${cur} ${(minor / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export async function readJson(req, max = 20000) {
  const t = await req.text();
  if (t.length > max) throw new HttpError(413, 'Request too large.');
  try { const j = JSON.parse(t); if (!j || typeof j !== 'object' || Array.isArray(j)) throw 0; return j; } catch { throw new HttpError(400, 'Invalid request.'); }
}
const CTRL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g;
export function check(rules, src) {
  const out = {}, errs = {};
  for (const [k, r] of Object.entries(rules)) {
    let v = src[k];
    if (typeof v === 'string') v = v.replace(CTRL, '').trim();
    if (v === undefined || v === null || v === '') { if (r.req) errs[k] = 'This field is required.'; continue; }
    if (r.type === 'number') {
      v = Number(v);
      if (!Number.isFinite(v) || v < (r.min ?? 0) || v > (r.max ?? 1e12)) { errs[k] = 'Enter a valid number.'; continue; }
    } else {
      if (typeof v !== 'string') { errs[k] = 'Invalid value.'; continue; }
      if (v.length < (r.min || 0) || v.length > (r.max || 200)) { errs[k] = 'Invalid length.'; continue; }
      if (r.re && !r.re.test(v)) { errs[k] = 'Invalid format.'; continue; }
      if (r.in && !r.in.includes(v)) { errs[k] = 'Invalid choice.'; continue; }
    }
    out[k] = v;
  }
  if (Object.keys(errs).length) throw new HttpError(422, 'Please check the highlighted fields.', errs);
  return out;
}
export const DONOR = {
  fullName: { req: 1, min: 2, max: 120 },
  email: { req: 1, max: 254, re: /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/ },
  phone: { max: 24, re: /^\+?[0-9][0-9 ()\-.]{5,22}$/ },
  country: { req: 1, min: 2, max: 80 },
  city: { max: 120 }, state: { max: 120 }, address: { max: 250 },
};

// ---- rate limiting: Cloudflare binding if configured, otherwise best-effort per-isolate counter
const hits = new Map();
export async function rateLimit(env, req, bucket, limit = 10, windowS = 60) {
  const ip = req.headers.get('cf-connecting-ip') || 'unknown';
  if (env.RATE_LIMITER && env.RATE_LIMITER.limit) { const { success } = await env.RATE_LIMITER.limit({ key: bucket + ':' + ip }); if (!success) throw new HttpError(429, 'Too many requests. Please wait a minute and try again.'); return; }
  const k = bucket + ':' + ip, now = Date.now(), a = (hits.get(k) || []).filter((t) => now - t < windowS * 1000);
  if (a.length >= limit) throw new HttpError(429, 'Too many requests. Please wait a minute and try again.');
  a.push(now); hits.set(k, a); if (hits.size > 5000) hits.clear();
}

// ---- exchange rates (USD base). Cached; used only to convert a donor's chosen currency into a currency Paystack can charge.
let fxCache = { t: 0, v: null };
export async function getRates() {
  if (fxCache.v && Date.now() - fxCache.t < 6 * 3600e3) return fxCache.v;
  try {
    const r = await fetch('https://open.er-api.com/v6/latest/USD', { cf: { cacheTtl: 21600, cacheEverything: true } });
    const j = await r.json();
    if (j && j.result === 'success' && j.rates && j.rates.USD === 1) fxCache = { t: Date.now(), v: { rates: j.rates, at: j.time_last_update_utc || null } };
  } catch (e) { console.error('fx', e.message); }
  return fxCache.v;
}
// ---- Paystack (secret key only ever read from env)
export const payMode = (env) => (env.PAYSTACK_SECRET_KEY ? (env.PAYSTACK_SECRET_KEY.startsWith('sk_live_') ? 'live' : 'test') : null);
export async function psInit(env, payload) {
  const r = await fetch('https://api.paystack.co/transaction/initialize', { method: 'POST', headers: { authorization: 'Bearer ' + env.PAYSTACK_SECRET_KEY, 'content-type': 'application/json' }, body: JSON.stringify(payload) });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j || !j.status) throw new HttpError(502, 'The payment service could not start your payment. Please try again.');
  return j.data;
}
export async function psVerify(env, reference) {
  const r = await fetch('https://api.paystack.co/transaction/verify/' + encodeURIComponent(reference), { headers: { authorization: 'Bearer ' + env.PAYSTACK_SECRET_KEY } });
  const j = await r.json().catch(() => null);
  if (!j || !j.status || !j.data) return null;
  return j.data;
}

// ---- minimal single-page PDF receipt (ASCII text only)
export function receiptPdf(r) {
  const A = (s) => String(s == null ? '' : s).replace(/[^\x20-\x7e]/g, '?').replace(/[\\()]/g, '\\$&');
  const L = [
    { t: 'UBONGRICH FOUNDATION', s: 20, y: 810, b: 1, x: 50 },
    { t: 'Donation Receipt', s: 18, y: 740, b: 1 },
    { t: 'Receipt number: ' + r.receiptNumber, s: 12, y: 700 },
    { t: 'Donation reference: ' + r.reference, s: 12, y: 680 },
    { t: 'Date: ' + r.date, s: 12, y: 660 },
    { t: 'Donor: ' + r.donor, s: 12, y: 640 },
    { t: 'Amount charged: ' + r.amount, s: 14, y: 610, b: 1 },
    { t: r.gift ? 'Gift value entered: ' + r.gift : '', s: 10, y: 596 },
    { t: 'Support type: ' + r.type, s: 12, y: 585 },
    { t: 'Project supported: ' + (r.project || 'General Foundation support'), s: 12, y: 565 },
    { t: 'Payment status: Successful (verified)', s: 12, y: 545 },
    { t: 'THANK YOU FOR MAKING A DIFFERENCE.', s: 14, y: 480, b: 1 },
    { t: 'Seeing the Invisible. Hearing the Unheard. Restoring Hope.', s: 11, y: 458 },
    { t: 'Questions about this receipt: ' + (r.contact || ''), s: 10, y: 80 },
  ];
  let c = '0.961 0.51 0.125 rg 0 790 595 52 re f\n0.961 0.51 0.125 rg 50 715 60 4 re f\n0 g\n';
  for (const l of L) c += `BT /${l.b ? 'F2' : 'F1'} ${l.s} Tf ${l.x || 50} ${l.y} Td (${A(l.t)}) Tj ET\n`;
  const objs = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 4 0 R/F2 5 0 R>>>>/Contents 6 0 R>>', '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>', '<</Type/Font/Subtype/Type1/BaseFont/Helvetica-Bold>>', `<</Length ${c.length}>>\nstream\n${c}endstream`];
  let out = '%PDF-1.4\n'; const off = [];
  objs.forEach((o, i) => { off.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + off.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`;
  return enc.encode(out);
}

// ---- transactional email (Resend). Returns 'sent' | 'failed' | 'not_configured'
export async function sendEmail(env, { to, subject, html, text }) {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM || !to) return 'not_configured';
  try {
    const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { authorization: 'Bearer ' + env.RESEND_API_KEY, 'content-type': 'application/json' }, body: JSON.stringify({ from: env.EMAIL_FROM, to: [to], subject, html, text, reply_to: env.REPLY_TO || undefined }) });
    return r.ok ? 'sent' : 'failed';
  } catch { return 'failed'; }
}
export const emailShell = (title, bodyHtml) => `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#111"><div style="background:#F58220;padding:18px 22px;font-weight:700;font-size:18px">UBONGRICH FOUNDATION</div><div style="padding:22px;border:1px solid #F2F2F2"><h2 style="margin:0 0 12px">${esc(title)}</h2>${bodyHtml}<p style="color:#808080;font-size:13px;margin-top:24px">Seeing the Invisible. Hearing the Unheard. Restoring Hope.</p></div></div>`;

// ---- Firebase sign-in token verification (for the admin portal). Verifies signature, issuer, audience and expiry.
let jwks = { t: 0, keys: null };
const b64uBytes = (s) => { s = s.replace(/-/g, '+').replace(/_/g, '/'); s += '='.repeat((4 - (s.length % 4)) % 4); return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); };
async function googleKeys() {
  if (jwks.keys && Date.now() - jwks.t < 3600e3) return jwks.keys;
  const r = await fetch('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');
  const j = await r.json();
  jwks = { t: Date.now(), keys: j.keys || [] };
  return jwks.keys;
}
export async function verifyIdToken(env, token) {
  const bad = () => new HttpError(401, 'Please sign in again.');
  try {
    const [h, p, sg] = token.split('.');
    if (!sg) throw 0;
    const hd = JSON.parse(new TextDecoder().decode(b64uBytes(h))), pl = JSON.parse(new TextDecoder().decode(b64uBytes(p)));
    if (hd.alg !== 'RS256') throw 0;
    const jwk = (await googleKeys()).find((k) => k.kid === hd.kid);
    if (!jwk) throw 0;
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64uBytes(sg), enc.encode(h + '.' + p));
    const now = Date.now() / 1000;
    if (!ok || pl.aud !== env.FIREBASE_PROJECT_ID || pl.iss !== 'https://securetoken.google.com/' + env.FIREBASE_PROJECT_ID || !(pl.exp > now) || !pl.sub) throw 0;
    if (typeof pl.iat === 'number' && pl.iat > now + 300) throw 0; // issued in the future: clock trick or forged
    const fb = pl.firebase || {};
    return { uid: pl.sub, email: pl.email || '', authTime: Number(pl.auth_time) || 0, mfa: !!fb.sign_in_second_factor };
  } catch (e) { if (e instanceof HttpError) throw e; throw bad(); }
}
