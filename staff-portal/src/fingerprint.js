// Phone fingerprint (or face) confirmation with the browser's built-in passkey prompt (WebAuthn).
// The phone checks the fingerprint itself and only tells us "the owner unlocked it" (the UV flag).
// No fingerprint image or data is ever sent to the portal.
import { json, bad } from './lib.js';

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s) => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(s).length + 3) % 4)), (c) => c.charCodeAt(0));
const sha256 = async (bytes) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));

// Just enough CBOR to read the attestation object { fmt, attStmt, authData }.
function cbor(bytes) {
  let i = 0;
  const len = (info) => {
    if (info < 24) return info;
    const n = info === 24 ? 1 : info === 25 ? 2 : info === 26 ? 4 : info === 27 ? 8 : -1;
    if (n < 0) throw new Error('cbor');
    let v = 0; for (let k = 0; k < n; k++) v = v * 256 + bytes[i++]; return v;
  };
  const item = () => {
    const b = bytes[i++]; const major = b >> 5; const n = len(b & 31);
    if (major === 0) return n;
    if (major === 1) return -1 - n;
    if (major === 2) { const v = bytes.slice(i, i + n); i += n; return v; }
    if (major === 3) { const v = new TextDecoder().decode(bytes.slice(i, i + n)); i += n; return v; }
    if (major === 4) { const a = []; for (let k = 0; k < n; k++) a.push(item()); return a; }
    if (major === 5) { const m = {}; for (let k = 0; k < n; k++) { const key = item(); m[key] = item(); } return m; }
    if (major === 7) return n === 20 ? false : n === 21 ? true : null;
    throw new Error('cbor');
  };
  return item();
}

export async function fpChallenge(env, owner, userName) {
  const challenge = b64url(crypto.getRandomValues(new Uint8Array(32)));
  await env.DB.batch([
    env.DB.prepare('DELETE FROM fp_checks WHERE expires < ?').bind(Math.floor(Date.now() / 1000)),
    env.DB.prepare('INSERT INTO fp_checks (challenge, owner, expires) VALUES (?,?,?)').bind(challenge, owner, Math.floor(Date.now() / 1000) + 600),
  ]);
  return json({ challenge, user_id: b64url(crypto.getRandomValues(new Uint8Array(16))), user_name: String(userName || 'Signer').slice(0, 60), rp_name: 'RichNation Global Ltd' });
}

// Checks what the phone sent back. Throws a plain-English error if it is not a real fingerprint/face confirmation.
export async function fpVerify(request, env, owner, body) {
  const url = new URL(request.url);
  let client, auth;
  try {
    client = JSON.parse(new TextDecoder().decode(fromB64url(body.client_data)));
    auth = cbor(fromB64url(body.attestation)).authData;
  } catch { throw bad('The fingerprint check could not be read. Please try again.'); }
  if (client.type !== 'webauthn.create' || !client.challenge) throw bad('The fingerprint check could not be read. Please try again.');
  const row = await env.DB.prepare('SELECT * FROM fp_checks WHERE challenge = ? AND owner = ?').bind(client.challenge, owner).first();
  if (!row || row.expires < Date.now() / 1000 || row.verified_at) throw bad('This fingerprint check has expired. Please try again.');
  if (client.origin !== url.origin) throw bad('The fingerprint check came from the wrong website.');
  if (!(auth instanceof Uint8Array) || auth.length < 37) throw bad('The fingerprint check could not be read. Please try again.');
  const rpHash = await sha256(new TextEncoder().encode(url.hostname));
  if (!rpHash.every((v, k) => v === auth[k])) throw bad('The fingerprint check came from the wrong website.');
  const flags = auth[32];
  if (!(flags & 0x01) || !(flags & 0x04)) throw bad('Your phone did not confirm your fingerprint or face. Please try again and use your fingerprint when the phone asks.');
  const data = {
    method: 'Phone fingerprint or face lock',
    verified_at: new Date().toISOString(),
    credential: String(body.id || '').slice(0, 24),
    device: (request.headers.get('user-agent') || '').slice(0, 160),
    ip: request.headers.get('cf-connecting-ip') || '',
  };
  await env.DB.prepare('UPDATE fp_checks SET verified_at = ?, data = ? WHERE challenge = ?').bind(data.verified_at, JSON.stringify(data), client.challenge).run();
  return data;
}

// The latest confirmed check for this person in the last 30 minutes (used when the form is sent).
export async function fpLatest(env, owner) {
  const row = await env.DB.prepare("SELECT data FROM fp_checks WHERE owner = ? AND verified_at IS NOT NULL AND verified_at > ? ORDER BY verified_at DESC LIMIT 1")
    .bind(owner, new Date(Date.now() - 30 * 60e3).toISOString()).first();
  return row ? JSON.parse(row.data) : null;
}
