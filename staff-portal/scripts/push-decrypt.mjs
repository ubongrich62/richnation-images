// Test helper: acts like a phone's browser. Makes subscription keys and decrypts pushes (RFC 8291),
// written independently from the Worker code so the tests really check the encryption.
import { createECDH, createHmac, createDecipheriv, randomBytes, createPublicKey, verify } from 'node:crypto';

const hkdf = (salt, ikm, info, len) => {
  const prk = createHmac('sha256', salt).update(ikm).digest();
  return createHmac('sha256', prk).update(Buffer.concat([info, Buffer.from([1])])).digest().subarray(0, len);
};

export function newBrowser() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = randomBytes(16);
  return { ecdh, auth, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } };
}

export function decrypt(browser, body) {
  const salt = body.subarray(0, 16);
  const idlen = body[20];
  const asPublic = body.subarray(21, 21 + idlen);
  const cipher = body.subarray(21 + idlen);
  const shared = browser.ecdh.computeSecret(asPublic);
  const uaPublic = browser.ecdh.getPublicKey();
  const ikm = hkdf(browser.auth, shared, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]), 32);
  const cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  const d = createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(cipher.subarray(cipher.length - 16));
  const plain = Buffer.concat([d.update(cipher.subarray(0, cipher.length - 16)), d.final()]);
  if (plain[plain.length - 1] !== 2) throw new Error('bad padding delimiter');
  return JSON.parse(plain.subarray(0, plain.length - 1).toString());
}

// Checks the VAPID header was signed by the matching private key.
export function checkVapid(header, publicKeyB64) {
  const m = /^vapid t=([^,]+), k=(.+)$/.exec(header || '');
  if (!m || m[2] !== publicKeyB64) return false;
  const [h, p, s] = m[1].split('.');
  const pub = Buffer.from(publicKeyB64, 'base64url');
  const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') }, format: 'jwk' });
  return verify('sha256', Buffer.from(`${h}.${p}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'));
}
