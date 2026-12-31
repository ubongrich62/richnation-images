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

// True when the secret key really belongs to the public key that phones signed up with. If not, every push
// service refuses our messages, so this is the first thing to check when nobody receives notifications.
let keyOk = null, keyOkFor = '';
export async function pushKeysMatch(env) {
  if (!pushEnabled(env)) return false;
  if (keyOk !== null && keyOkFor === env.VAPID_PUBLIC_KEY + env.VAPID_PRIVATE_KEY.length) return keyOk;
  try {
    const data = enc.encode('key-check');
    const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, await vapidKey(env), data);
    const pub = await crypto.subtle.importKey('raw', b64urlDecode(env.VAPID_PUBLIC_KEY), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    keyOk = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, sig, data);
  } catch { keyOk = false; }
  keyOkFor = env.VAPID_PUBLIC_KEY + env.VAPID_PRIVATE_KEY.length;
  return keyOk;
}

// Sends one prepared payload to each device and records what the push service answered, so a failure can be
// seen in the database (push_subscriptions.last_status / last_error) instead of vanishing.
async function deliver(env, subs, payloadOf) {
  let sent = 0, refused = 0, note = '';
  const gone = [], results = [], done = [];
  await Promise.allSettled(subs.map(async (s) => {
    if (!validEndpoint(s.endpoint, env)) { gone.push(s.id); return; }
    let status = 0, error = '';
    try {
      const res = await fetch(s.endpoint, { method: 'POST', headers: { authorization: await vapidHeader(env, s.endpoint), 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '86400', urgency: 'high' }, body: await encryptPayload(payloadOf(s), s.p256dh, s.auth) });
      status = res.status;
      if (status === 404 || status === 410) { gone.push(s.id); return; }
      if (res.ok) sent++;
      else { refused++; error = (await res.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 200); }
    } catch (e) { refused++; error = 'Push failed: ' + String(e?.message || e).slice(0, 160); }
    if (error && !note) note = `${new URL(s.endpoint).hostname} refused (${status}) ${error}`.trim();
    results.push({ device: s.device || '', status, error });
    done.push(env.DB.prepare("UPDATE push_subscriptions SET last_status = ?, last_error = ?, last_at = datetime('now') WHERE id = ?").bind(status, error, s.id));
  }));
  if (gone.length) done.push(env.DB.prepare(`DELETE FROM push_subscriptions WHERE id IN (${gone.map(() => '?').join(',')})`).bind(...gone));
  if (done.length) await env.DB.batch(done).catch((e) => console.log('push record failed', e?.message));
  if (note) console.log('push refused', note);
  return { sent, refused, gone: gone.length, devices: subs.length, note, results };
}

const clip = (m) => ({ title: String(m.title || 'RichNation').slice(0, 120), body: String(m.body || '').slice(0, 400), link: String(m.link || '#/').slice(0, 200), tag: String(m.tag || '').slice(0, 60) });
const siteOf = (role) => (MANAGEMENT.includes(role) ? '/manage/' : '/staff/'); // Management have their own site: a tap opens it.

async function subsFor(env, ids) {
  const subs = [];
  for (let i = 0; i < ids.length; i += 90) {
    const part = ids.slice(i, i + 90);
    const { results } = await env.DB.prepare(`SELECT p.id, p.staff_id, p.endpoint, p.p256dh, p.auth, p.device, s.role FROM push_subscriptions p JOIN staff s ON s.id = p.staff_id WHERE p.staff_id IN (${part.map(() => '?').join(',')})`).bind(...part).all();
    subs.push(...results);
  }
  return subs;
}

// Sends a different message to each staff member ([{ id, title, body, link, tag }]) with one database read, and
// reports how many phones accepted it. Used for the Daily Word, where everyone gets their own name.
export async function sendPushEach(env, list) {
  const byId = new Map(list.filter((x) => x && x.id).map((x) => [x.id, x]));
  if (!byId.size || !pushEnabled(env)) return { sent: 0, refused: 0, note: pushEnabled(env) ? '' : 'Phone notifications are not set up.' };
  const subs = await subsFor(env, [...byId.keys()]);
  return deliver(env, subs, (s) => JSON.stringify({ ...clip(byId.get(s.staff_id)), site: siteOf(s.role) }));
}

// Sends { title, body, link, tag } to every device of these staff. Removes devices that no longer exist.
export async function sendPush(env, staffIds, message) {
  const ids = [...new Set([].concat(staffIds).filter(Boolean))];
  if (!ids.length || !pushEnabled(env)) return { sent: 0, refused: 0, devices: 0, results: [], note: pushEnabled(env) ? '' : 'Phone notifications are not set up.' };
  const base = clip(message);
  return deliver(env, await subsFor(env, ids), (s) => JSON.stringify({ ...base, site: siteOf(s.role) }));
}
