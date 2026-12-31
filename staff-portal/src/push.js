// Phone / computer notifications (Web Push) sent straight from the Worker.
// Standards: RFC 8291 (message encryption), RFC 8188 (aes128gcm), RFC 8292 (VAPID sender identity).
// Keys: VAPID_PUBLIC_KEY (wrangler.toml var) and VAPID_PRIVATE_KEY (secret, never in Git).
import { b64url, b64urlDecode, MANAGEMENT } from './lib.js';

const enc = new TextEncoder();
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

// Only real push services are allowed as destinations (stops the server being used to call other sites).
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /\.notify\.windows\.com$/, /^android\.googleapis\.com$/];
export function validEndpoint(endpoint, env) {
  let u;
  try { u = new URL(endpoint); } catch { return false; }
  if (u.protocol === 'https:' && PUSH_HOSTS.some((re) => re.test(u.hostname))) return true;
  // Local tests only: a fake push service on this computer.
  return env.DEV_AUTH_BYPASS === 'true' && u.protocol === 'http:' && u.hostname === '127.0.0.1';
}

async function hkdf(salt, ikm, info, length) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

// Encrypts one message for one browser (aes128gcm). Returns the request body.
export async function encryptPayload(payload, p256dh, auth) {
  const uaPublic = b64urlDecode(p256dh);
  const authSecret = b64urlDecode(auth);
  if (uaPublic.length !== 65 || authSecret.length < 16) throw new Error('bad subscription keys');
  const local = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', local.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, local.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const plain = concat(enc.encode(payload), new Uint8Array([2])); // 2 = last (only) record
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, plain));
  const header = new Uint8Array(21);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = 65;
  return concat(header, asPublic, cipher);
}

let signKey = null;
let signKeyFor = '';
async function vapidKey(env) {
  if (signKey && signKeyFor === env.VAPID_PUBLIC_KEY) return signKey;
  const pub = b64urlDecode(env.VAPID_PUBLIC_KEY);
  signKey = await crypto.subtle.importKey('jwk', {
    kty: 'EC', crv: 'P-256', d: env.VAPID_PRIVATE_KEY, x: b64url(pub.slice(1, 33)), y: b64url(pub.slice(33, 65)), ext: true,
  }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  signKeyFor = env.VAPID_PUBLIC_KEY;
  return signKey;
}

const jwtCache = new Map(); // audience -> { jwt, exp }
export async function vapidHeader(env, endpoint) {
  const aud = new URL(endpoint).origin;
  const now = Math.floor(Date.now() / 1000);
  let c = jwtCache.get(aud);
  if (!c || c.exp - now < 3600) {
    const exp = now + 12 * 3600;
    const head = b64url(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
    const body = b64url(enc.encode(JSON.stringify({ aud, exp, sub: env.VAPID_SUBJECT || 'https://richnation-staff-portal.richnationmall-rng.workers.dev' })));
    const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, await vapidKey(env), enc.encode(`${head}.${body}`)));
    c = { jwt: `${head}.${body}.${b64url(sig)}`, exp };
    jwtCache.set(aud, c);
  }
  return `vapid t=${c.jwt}, k=${env.VAPID_PUBLIC_KEY}`;
}

export const pushEnabled = (env) => !!(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);

// Sends a different message to each staff member ([{ id, title, body, link, tag }]) with one database read, and
// reports how many phones accepted it. Used for the Daily Word, where everyone gets their own name.
export async function sendPushEach(env, list) {
  const byId = new Map(list.filter((x) => x && x.id).map((x) => [x.id, x]));
  if (!byId.size || !pushEnabled(env)) return { sent: 0, refused: 0, note: pushEnabled(env) ? '' : 'Phone notifications are not set up.' };
  const ids = [...byId.keys()];
  const subs = [];
  for (let i = 0; i < ids.length; i += 90) {
    const part = ids.slice(i, i + 90);
    const { results } = await env.DB.prepare(`SELECT p.id, p.staff_id, p.endpoint, p.p256dh, p.auth, s.role FROM push_subscriptions p JOIN staff s ON s.id = p.staff_id WHERE p.staff_id IN (${part.map(() => '?').join(',')})`).bind(...part).all();
    subs.push(...results);
  }
  let sent = 0, refused = 0, note = '';
  const gone = [];
  await Promise.allSettled(subs.map(async (s) => {
    if (!validEndpoint(s.endpoint, env)) { gone.push(s.id); return; }
    const m = byId.get(s.staff_id);
    const payload = JSON.stringify({ title: String(m.title || 'RichNation').slice(0, 120), body: String(m.body || '').slice(0, 400), link: String(m.link || '#/').slice(0, 200), tag: String(m.tag || '').slice(0, 60), site: MANAGEMENT.includes(s.role) ? '/manage/' : '/staff/' });
    try {
      const res = await fetch(s.endpoint, { method: 'POST', headers: { authorization: await vapidHeader(env, s.endpoint), 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '86400', urgency: 'high' }, body: await encryptPayload(payload, s.p256dh, s.auth) });
      if (res.status === 404 || res.status === 410) gone.push(s.id);
      else if (res.ok) sent++;
      else { refused++; if (!note) note = `${new URL(s.endpoint).hostname} refused (${res.status}) ${(await res.text().catch(() => '')).slice(0, 120)}`.trim(); }
    } catch (e) { refused++; if (!note) note = 'Push failed: ' + String(e?.message || e).slice(0, 120); }
  }));
  if (gone.length) await env.DB.prepare(`DELETE FROM push_subscriptions WHERE id IN (${gone.map(() => '?').join(',')})`).bind(...gone).run();
  return { sent, refused, gone: gone.length, devices: subs.length, note };
}

// Sends { title, body, link, tag } to every device of these staff. Removes devices that no longer exist.
export async function sendPush(env, staffIds, message) {
  const ids = [...new Set([].concat(staffIds).filter(Boolean))];
  if (!ids.length || !pushEnabled(env)) return { sent: 0 };
  const { results } = await env.DB.prepare(
    `SELECT p.id, p.endpoint, p.p256dh, p.auth, s.role FROM push_subscriptions p JOIN staff s ON s.id = p.staff_id WHERE p.staff_id IN (${ids.map(() => '?').join(',')})`
  ).bind(...ids).all();
  const base = {
    title: String(message.title || 'RichNation').slice(0, 120),
    body: String(message.body || '').slice(0, 400),
    link: String(message.link || '#/').slice(0, 200),
    tag: String(message.tag || '').slice(0, 60),
  };
  // Management have their own site: a tap on their notification opens it.
  const payloadFor = (role) => JSON.stringify({ ...base, site: MANAGEMENT.includes(role) ? '/manage/' : '/staff/' });
  let sent = 0;
  const gone = [];
  await Promise.allSettled(results.map(async (s) => {
    if (!validEndpoint(s.endpoint, env)) { gone.push(s.id); return; }
    try {
      const res = await fetch(s.endpoint, {
        method: 'POST',
        headers: {
          authorization: await vapidHeader(env, s.endpoint),
          'content-encoding': 'aes128gcm',
          'content-type': 'application/octet-stream',
          ttl: '86400',
          urgency: 'high',
        },
        body: await encryptPayload(payloadFor(s.role), s.p256dh, s.auth),
      });
      if (res.status === 404 || res.status === 410) gone.push(s.id);
      else if (res.ok) sent++;
      else console.log('push refused', res.status, new URL(s.endpoint).hostname);
    } catch (e) {
      console.log('push failed', e?.message);
    }
  }));
  if (gone.length) {
    await env.DB.prepare(`DELETE FROM push_subscriptions WHERE id IN (${gone.map(() => '?').join(',')})`).bind(...gone).run();
  }
  return { sent };
}
