import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
// Full API test. Run with: npm test  (starts a fresh local copy; nothing touches the live site).
// End-to-end API smoke test against local wrangler dev (dev token bypass).
const B = 'http://127.0.0.1:8787';
// A phone's answer to the fingerprint check, built the way a real phone builds it (WebAuthn "none" attestation).
const { createHash: _h } = await import('node:crypto');
const _b64u = (b) => Buffer.from(b).toString('base64url');
function _cborHead(major, n) { return n < 24 ? Buffer.from([(major << 5) | n]) : n < 256 ? Buffer.from([(major << 5) | 24, n]) : Buffer.from([(major << 5) | 25, n >> 8, n & 255]); }
function _cbor(v) {
  if (Buffer.isBuffer(v)) return Buffer.concat([_cborHead(2, v.length), v]);
  if (typeof v === 'string') { const b = Buffer.from(v); return Buffer.concat([_cborHead(3, b.length), b]); }
  const keys = Object.keys(v); return Buffer.concat([_cborHead(5, keys.length), ...keys.flatMap((k) => [_cbor(k), _cbor(v[k])])]);
}
function phoneAnswer(challenge, { uv = true, origin = B, host = '127.0.0.1', type = 'webauthn.create' } = {}) {
  const authData = Buffer.concat([_h('sha256').update(host).digest(), Buffer.from([uv ? 0x05 : 0x01]), Buffer.from([0, 0, 0, 0])]);
  return { id: 'test-credential', client_data: _b64u(JSON.stringify({ type, challenge, origin })), attestation: _b64u(_cbor({ fmt: 'none', attStmt: {}, authData })) };
}
let pass = 0, fail = 0;
const ok = (c, m, extra = '') => { if (c) { pass++; console.log('  ✔', m); } else { fail++; console.log('  ✘', m, extra); } };
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { newBrowser, decrypt, checkVapid } from './push-decrypt.mjs';

// Fake push service and fake email service (port 8790): record what the portal sends.
const inbox = { push: [], email: [] };
const fake = createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    if (req.url.startsWith('/push/')) inbox.push.push({ path: req.url, headers: req.headers, body });
    else if (req.url === '/emails/batch') inbox.email.push(...JSON.parse(body.toString()));
    else if (req.url.startsWith('/sfu/')) { // fake Cloudflare video service
      const path = req.url.slice(4).split('?')[0];
      const b = body.length ? JSON.parse(body.toString()) : {};
      inbox.sfu = [...(inbox.sfu || []), { path, method: req.method, auth: req.headers.authorization, body: b }];
      const send = (d) => { res.writeHead(200, { 'content-type': 'application/json', connection: 'close' }); res.end(JSON.stringify(d)); };
      if (path.endsWith('/sessions/new')) return send({ sessionId: 'sess' + Math.random().toString(36).slice(2, 12) });
      if (path.endsWith('/tracks/new')) {
        const local = (b.tracks || []).every((t) => t.location === 'local');
        if (local) return send({ sessionDescription: { type: 'answer', sdp: 'v=0 fake-answer' }, tracks: b.tracks.map((t) => ({ mid: t.mid, trackName: t.trackName })) });
        return send({ requiresImmediateRenegotiation: true, sessionDescription: { type: 'offer', sdp: 'v=0 fake-offer' }, tracks: b.tracks.map((t, i) => ({ mid: 'r' + i, trackName: t.trackName, sessionId: t.sessionId })) });
      }
      return send({ tracks: [] });
    }
    else if (req.url.startsWith('/vtpass/')) { // a pretend VTpass, answering like the real one
      const u = new URL('http://x' + req.url.slice(7)); const path = u.pathname;
      const send = (data) => { res.writeHead(200, { 'content-type': 'application/json', connection: 'close' }); res.end(JSON.stringify(data)); };
      const key = req.headers['api-key'];
      inbox.vtpass = [...(inbox.vtpass || []), { path, method: req.method, key, pub: req.headers['public-key'], sec: req.headers['secret-key'], body: body.length ? JSON.parse(body.toString()) : null }];
      if (key !== 'vt-test-api-key-1234') { send({ code: '087', response_description: 'INVALID CREDENTIALS' }); return; }
      if (path === '/balance') { send(req.headers['public-key'] ? { code: 1, contents: { balance: 48250.5 } } : { code: '087' }); return; }
      if (path === '/service-variations') { send({ response_description: '000', content: { serviceID: u.searchParams.get('serviceID'), variations: [
        { variation_code: 'mtn-10mb-100', name: 'N100 100MB - 24 hrs', variation_amount: '100.00', fixedPrice: 'Yes' },
        { variation_code: 'mtn-100mb-1000', name: 'N1000 1.5GB - 30 days', variation_amount: '1000.00', fixedPrice: 'Yes' },
        { variation_code: 'mtn-huge', name: 'Too big', variation_amount: '450000.00', fixedPrice: 'Yes' }] } }); return; }
      const b = JSON.parse(body.toString() || '{}');
      if (!req.headers['secret-key']) { send({ code: '087' }); return; }
      if (path === '/pay') {
        const ph = b.phone, tx = (st) => ({ code: st === 'failed' ? '016' : '000', response_description: st === 'failed' ? 'TRANSACTION FAILED' : 'TRANSACTION SUCCESSFUL', content: { transactions: { status: st, transactionId: 'VT' + Date.now() } }, requestId: b.request_id });
        if (ph === '08022222222') { send(tx('failed')); return; }
        if (ph === '08033333333') { send({ code: '099', response_description: 'TRANSACTION IS PROCESSING', content: { transactions: { status: 'pending' } } }); return; }
        if (ph === '08044444444') { send({ code: '018', response_description: 'LOW WALLET BALANCE' }); return; }
        send(tx('delivered')); return;
      }
      if (path === '/requery') { send({ code: '000', content: { transactions: { status: inbox.vtRequery || 'pending', transactionId: 'VTQ1' } } }); return; }
      send({ code: '011', response_description: 'INVALID ARGUMENTS' }); return;
    }
    else if (req.url.startsWith('/paystack/')) {
      const path = req.url.slice(9).split('?')[0];
      inbox.paystack = [...(inbox.paystack || []), { path, body: body.length ? JSON.parse(body.toString()) : null }];
      const send = (data) => { res.writeHead(200, { 'content-type': 'application/json', connection: 'close' }); res.end(JSON.stringify({ status: true, data })); };
      if (path.startsWith('/transfer/verify/')) { send({ transfer_code: 'TRF_test', status: inbox.verifyStatus || (inbox.otpDone ? 'success' : 'otp') }); return; }
      if (path === '/transfer/resend_otp') { send({}); return; }
      if (path === '/transaction/initialize') { // a staff member paying back a loan by card
        const t = JSON.parse(body.toString()); inbox.charges = { ...(inbox.charges || {}), [t.reference]: t };
        send({ authorization_url: 'https://checkout.paystack.test/' + t.reference, reference: t.reference }); return;
      }
      if (path.startsWith('/transaction/verify/')) {
        const ref = decodeURIComponent(path.slice('/transaction/verify/'.length)); const t = (inbox.charges || {})[ref];
        send(t ? { status: inbox.chargeStatus || 'success', reference: ref, amount: t.amount + (inbox.chargeExtra || 0), currency: 'NGN', channel: 'card' } : { status: 'failed', reference: ref }); return;
      }
      if (path === '/transfer/finalize_transfer') {
        const f = JSON.parse(body.toString());
        if (f.otp !== '123456') { res.writeHead(400, { 'content-type': 'application/json', connection: 'close' }); res.end(JSON.stringify({ status: false, message: 'Invalid OTP' })); return; }
        inbox.otpDone = true; send({ status: 'success' }); return;
      }
      if (path === '/transfer' && inbox.receivedMode) { send({ status: 'received', reference: JSON.parse(body.toString()).reference }); return; } // OTP off: Paystack queues it and reports later
      if (path === '/transfer' && inbox.otpMode) { send({ status: 'otp', reference: JSON.parse(body.toString()).reference }); return; } // "Confirm transfers with OTP" is on
      if (path === '/transfer') { // like real Paystack: ask the portal's Approval URL first
        const tr = JSON.parse(body.toString());
        fetch(B + '/api/webhooks/paystack-approval', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(tr) })
          .then((a) => { inbox.approval = [...(inbox.approval || []), a.status]; send({ status: a.status === 200 ? 'success' : 'rejected', reference: tr.reference }); })
          .catch(() => send({ status: 'blocked' }));
        return;
      }
      if (path === '/bank/resolve') { // the account name the bank has for each test account number
        const no = new URL('http://x' + req.url).searchParams.get('account_number');
        const names = { '0123456789': 'OBI ADA CHIOMA', '1111111111': 'LAWAL KEMI BLESSING', '0000000000': 'JOHN DOE', '2222222222': 'LAWAL MUSA', '3333333333': 'KEMI ADEYEMI' };
        if (!names[no]) { res.writeHead(422, { 'content-type': 'application/json', connection: 'close' }); res.end(JSON.stringify({ status: false, message: 'Could not resolve account name.' })); return; }
        send({ account_number: no, account_name: names[no] }); return;
      }
      send(path === '/transferrecipient' ? { recipient_code: 'RCP_test' } : path === '/bank' ? [{ name: 'Test Bank', code: '999' }] : {});
      return;
    }
    res.writeHead(req.url === '/push/gone' ? 410 : 201, { 'content-type': 'application/json' });
    res.end('{}');
  });
}).listen(8790, '127.0.0.1');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// Which login each test person uses, and their 12-hour Management pass (after the authenticator code).
const PORTAL = {}, MFA = {}, SECRET = {}, DEVICE = {}, PIN = {}, USED = {};
const dev = (who) => (DEVICE[who] ||= 'testdevice_' + who.replace(/\W/g, '_').padEnd(12, 'x'));
async function call(who, method, path, body, headers = {}) {
  const base = { authorization: 'Bearer dev:' + who, 'x-portal': PORTAL[who] || 'staff', 'x-device': dev(who) };
  if (MFA[who]) base['x-mfa'] = MFA[who];
  if (PIN[who]) base['x-pin'] = PIN[who];
  const init = { method, headers: { ...base, ...headers } };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) { init.body = JSON.stringify(body); init.headers['content-type'] = 'application/json'; }
  const r = await fetch(B + path, init);
  let j; try { j = await r.json(); } catch { j = null; }
  return { s: r.status, j };
}
const O = 'owner@test.local', A = 'ada@test.local', F = 'fin@test.local', M = 'mgr@test.local';
const today = new Date(Date.now() + 3600e3).toISOString().slice(0, 10);
function totp(secret, offset = 0) {
  const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = ''; for (const c of secret) bits += B32.indexOf(c).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + offset));
  const h = createHmac('sha1', key).update(msg).digest(); const o = h[19] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, '0');
}
// A fresh authenticator code (each code works once, so wait for the next 30-second window if needed).
async function code(who) {
  while (Math.floor(Date.now() / 30000) <= (USED[who] || 0)) await wait(1000);
  USED[who] = Math.floor(Date.now() / 30000);
  return totp(SECRET[who]);
}
// Sign in: set up the authenticator the first time (everyone does this once), then the 6-digit PIN.
async function secureLogin(who, portal) {
  if (portal) PORTAL[who] = portal;
  let r = await call(who, 'POST', '/api/session');
  // Staff can open the dashboard before the authenticator, so set it up straight away when there is none yet.
  if (r.j?.code === 'mfa_setup_required' || (!SECRET[who] && r.j?.code !== 'mfa_required' && (await call(who, 'GET', '/api/me')).j?.mfa_enabled === false)) {
    const st = await call(who, 'POST', '/api/mfa/setup');
    SECRET[who] = new URL(st.j.uri).searchParams.get('secret');
    r = await call(who, 'POST', '/api/mfa/verify', { code: await code(who), setup: st.j.setup });
    MFA[who] = r.j?.mfa_token;
  } else if (r.j?.code === 'mfa_required') {
    await call(who, 'POST', '/api/mfa/verify', { code: await code(who) });
  }
  return call(who, 'POST', '/api/session');
}
const mgmtLogin = (who) => secureLogin(who, 'admin');
async function setPin(who, pin) {
  const r = await call(who, 'PUT', '/api/me/pin', { pin }, { 'x-pin': '' });
  if (r.s === 200) PIN[who] = pin;
  return r;
}
PORTAL['ada@test.local'] = 'staff';

console.log('Auth & bootstrap');
let r = await fetch(B + '/api/me'); ok(r.status === 401, 'no token → 401');
r = await call('stranger@x.com', 'POST', '/api/session'); ok(r.s === 403 || r.s === 401, 'non-staff email refused', r.s);
r = await call(O, 'POST', '/api/session'); ok(r.s === 403 && r.j.code === 'wrong_portal', 'owner refused on Staff login', JSON.stringify(r.j));
PORTAL[O] = 'admin';
r = await call(O, 'POST', '/api/session'); ok(r.s === 401 && r.j.code === 'mfa_setup_required', 'Management login asks for authenticator setup', JSON.stringify(r.j));
r = await call(O, 'GET', '/api/admin/staff'); ok(r.s === 401, 'no management data before code', r.s);
{ const st = await call(O, 'POST', '/api/mfa/setup'); ok(st.j?.uri?.startsWith('otpauth://totp/'), 'authenticator QR link made');
  SECRET[O] = new URL(st.j.uri).searchParams.get('secret');
  r = await call(O, 'POST', '/api/mfa/verify', { code: '000000', setup: st.j.setup }); ok(r.s === 400, 'wrong code refused');
  r = await call(O, 'POST', '/api/mfa/verify', { code: await code(O), setup: st.j.setup }); ok(r.s === 200 && r.j.mfa_token, 'right code accepted', JSON.stringify(r.j));
  MFA[O] = r.j.mfa_token;
  r = await call(O, 'POST', '/api/mfa/verify', { code: totp(SECRET[O]) }); ok(r.s === 400, 'same code cannot be used twice'); }
r = await call(O, 'GET', '/api/admin/staff', undefined, { 'x-device': 'another_phone_000000000000' }); ok(r.s === 401 && r.j.code === 'mfa_required' && /new phone or computer/.test(r.j.error), 'a new device needs the authenticator code', JSON.stringify(r.j));
r = await call(O, 'GET', '/api/admin/staff', undefined, { 'x-device': 'another_phone_000000000000' }); ok(r.s === 401 && r.j.code === 'mfa_required', 'the new device keeps asking until its code is entered', r.s);
r = await call(O, 'GET', '/api/admin/staff'); ok(r.s === 200, 'a trusted device keeps working while a new one waits for the code', r.s);
r = await call(O, 'POST', '/api/mfa/verify', { code: await code(O) }, { 'x-device': 'another_phone_000000000000' }); ok(r.s === 200, 'code entered on the new device', r.s);
r = await call(O, 'GET', '/api/admin/staff', undefined, { 'x-device': 'another_phone_000000000000' }); ok(r.s === 200, 'the new device is trusted afterwards', r.s);
r = await call(O, 'GET', '/api/admin/staff'); ok(r.s === 200, 'trusted device needs only the password afterwards', r.s);
r = await call(O, 'GET', '/api/admin/staff', undefined, { 'x-test-country': 'GB' }); ok(r.s === 401 && /different country/.test(r.j.error), 'sign-in from another country needs the code', JSON.stringify(r.j));
r = await call(O, 'POST', '/api/mfa/verify', { code: await code(O) }, { 'x-test-country': 'GB' }); ok(r.s === 200, 'code accepted from the new country');
r = await call(O, 'POST', '/api/session'); ok(r.s === 200 && r.j.user.role === 'super_admin', 'owner becomes super admin', JSON.stringify(r.j));
r = await call(O, 'GET', '/api/dashboard'); ok(r.s === 428, 'policy gate blocks until accepted', r.s);
const pol = await call(O, 'GET', '/api/policy'); ok(pol.j.policy?.version >= 1, 'default handbook seeded');
r = await call(O, 'POST', '/api/policy/accept', { version: pol.j.policy.version, agree: true }); ok(r.s === 200, 'owner accepts policy', JSON.stringify(r.j));
r = await call(O, 'GET', '/api/departments'); ok(r.j.departments.length >= 8, 'departments seeded: ' + r.j.departments.length);
const dept = r.j.departments[0].id; const pos = r.j.positions.find((p) => p.department_id === dept)?.id;
r = await call(O, 'GET', '/api/rules'); ok(r.j.items.length >= 16, 'rules seeded: ' + r.j.items.length); const rule = r.j.items[0].id;

console.log('Staff');
r = await call(O, 'POST', '/api/admin/staff', { email: 'x@test.local', full_name: 'No Password', role: 'staff' }); ok(r.s === 400, 'temporary password required');
const mk = async (email, name, role) => (await call(O, 'POST', '/api/admin/staff', { email, full_name: name, role, department_id: dept, position_id: pos, date_joined: today, temp_password: 'Welcome2026x', pay_type: 'fixed', salary_amount: '100000', salary_currency: 'NGN' })).j;
{
  const base = { full_name: 'Pay Type Test', role: 'staff', department_id: dept, date_joined: today, position_title: 'Sales Rep', temp_password: 'Welcome2026x' };
  r = await call(O, 'POST', '/api/admin/staff', { ...base, email: 'pt1@test.local', pay_type: 'fixed' }); ok(r.s === 400 && /monthly salary/.test(r.j.error), 'a fixed-salary person needs a salary', JSON.stringify(r.j));
  r = await call(O, 'POST', '/api/admin/staff', { ...base, email: 'pt1@test.local', pay_type: 'fixed', salary_amount: '50000' }); ok(r.s === 400 && /at least ₦80,000/.test(r.j.error), 'a fixed salary below ₦80,000 is refused', JSON.stringify(r.j));
  r = await call(O, 'POST', '/api/admin/staff', { ...base, email: 'pt1@test.local', pay_type: 'performance' }); ok(r.s === 200, 'a performance-based person needs no salary', JSON.stringify(r.j));
  r = await call(O, 'GET', `/api/admin/staff/${r.j.id}`); ok(r.j.pay_type === 'performance' || r.j.staff?.pay_type === 'performance', 'their pay type is saved', JSON.stringify(r.j).slice(0, 200));
}
const a = await mk(A, 'Ada Obi', 'staff'); ok(a.staff_no?.startsWith('RNG-'), 'create staff ' + a.staff_no, JSON.stringify(a));
const f = await mk(F, 'Femi Finance', 'finance'); ok(f.id, 'create finance');
const m = await mk(M, 'Mary Manager', 'admin'); ok(m.id, 'create management');
r = await call(O, 'POST', '/api/admin/staff', { email: A, full_name: 'Dup', role: 'staff' }); ok(r.s === 400 || r.s === 409, 'duplicate email refused', r.s);
ok(a.temp_password === 'Welcome2026x', 'HR sees the temporary password once created');
r = await call(O, 'GET', '/api/admin/staff/' + a.id); ok(r.j.staff.temp_password === 'Welcome2026x' && r.j.staff.must_change_password, 'temporary password visible to HR until changed');
PORTAL[A] = 'admin'; r = await call(A, 'POST', '/api/session'); ok(r.s === 403 && r.j.code === 'wrong_portal', 'staff refused on Management login'); PORTAL[A] = 'staff';
r = await call(A, 'GET', '/api/dashboard'); ok(r.s === 428 && r.j.code === 'password_change_required', 'staff are not asked for the authenticator before their dashboard', JSON.stringify(r.j));
r = await call(A, 'GET', '/api/wallet'); ok(r.s === 401 && r.j.code === 'mfa_setup_required', 'but nothing else works until the authenticator is set up', JSON.stringify(r.j));
await secureLogin(A, 'staff');
r = await call(A, 'GET', '/api/dashboard'); ok(r.s === 428 && r.j.code === 'password_change_required', 'staff must change temporary password first', JSON.stringify(r.j));
await mgmtLogin(F); await mgmtLogin(M);
for (const e of [A, F, M]) { await call(e, 'POST', '/api/me/password-changed'); await call(e, 'POST', '/api/session'); await call(e, 'POST', '/api/policy/accept', { version: pol.j.policy.version, agree: true }); }
r = await call(O, 'GET', '/api/admin/staff/' + a.id); ok(r.j.staff.temp_password === null && !r.j.staff.must_change_password, 'temporary password hidden after change');
console.log('Required staff profile');
r = await call(A, 'GET', '/api/dashboard'); ok(r.s === 428 && r.j.code === 'profile_required', 'staff must complete their profile before using the portal', JSON.stringify(r.j));
r = await call(A, 'GET', '/api/me/profile-form'); ok(r.s === 200 && r.j.fields.some((f) => f.key === 'date_of_birth') && r.j.missing.includes('Profile photo') && r.j.missing.includes('Bank details'), 'the form lists what is missing', JSON.stringify(r.j.missing));
const goodProfile = { date_of_birth: '1995-04-12', gender: 'Female', marital_status: 'Single', nationality: 'Nigerian', state_of_origin: 'Lagos', phone: '+234 803 000 0000', personal_email: 'ada.personal@example.com', address: '1 Test Street, Lagos', nok_name: 'Grace Obi', nok_relationship: 'Mother', nok_phone: '08030000001', nok_address: '1 Test Street, Lagos' };
r = await call(A, 'PUT', '/api/me/profile-form', { values: { ...goodProfile, date_of_birth: '2024-01-01' } }); ok(r.s === 400 && /date of birth/.test(r.j.error), 'an impossible date of birth is refused', JSON.stringify(r.j));
r = await call(A, 'PUT', '/api/me/profile-form', { values: { ...goodProfile, personal_email: 'nope' } }); ok(r.s === 400, 'a bad email is refused', r.s);
r = await call(A, 'PUT', '/api/me/profile-form', { values: { ...goodProfile, gender: 'Robot' } }); ok(r.s === 400, 'a choice outside the list is refused', r.s);
r = await call(A, 'GET', '/api/me/profile-form'); ok(!r.j.fields.some((f) => f.key.startsWith('nok_')), 'next of kin is no longer asked', JSON.stringify(r.j.fields.map((f) => f.key)));
{ const pfd = new FormData(); pfd.append('file', new Blob([Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'))], { type: 'image/png' }), 'me.png'); pfd.append('purpose', 'profile');
  r = await call(A, 'POST', '/api/files', pfd); ok(r.s === 200, 'photo upload works before the profile is finished', JSON.stringify(r.j)); globalThis.photoId = r.j?.file?.id; }
r = await call(A, 'PUT', '/api/me/profile-form', { values: goodProfile, photo_file_id: photoId }); ok(r.s === 200 && !r.j.complete && r.j.missing.join() === 'Bank details', 'saved, but bank details still missing', JSON.stringify(r.j));
r = await call(A, 'GET', '/api/dashboard'); ok(r.s === 428, 'still blocked until everything is in', r.s);
r = await call(A, 'POST', '/api/me/bank', { bank_name: 'Test Bank', bank_code: '999', bank_account_no: '0123456789', bank_account_name: 'Ada Obi' }); ok(r.s === 428 && r.j.code === 'pin_setup_required', 'adding the bank asks for a PIN first', r.j.code);
r = await setPin(A, '730215'); ok(r.s === 200, 'Ada chooses her PIN');
r = await call(A, 'POST', '/api/me/bank', { bank_name: 'Test Bank', bank_code: '999', bank_account_no: '0123456789', bank_account_name: 'Ada Obi' }); ok(r.s === 200, 'bank details sent to HR', JSON.stringify(r.j));
r = await call(A, 'PUT', '/api/me/profile-form', { values: goodProfile }); ok(r.s === 200 && r.j.complete, 'profile complete', JSON.stringify(r.j));
r = await call(A, 'GET', '/api/dashboard'); ok(r.s === 200, 'the portal opens once the profile is complete (guarantors can be done later)', r.s);
console.log('Guarantors and signatures');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const up = async (who, purpose) => { const fd = new FormData(); fd.append('file', new Blob([PNG], { type: 'image/png' }), purpose + '.png'); fd.append('purpose', purpose); return (await call(who, 'POST', '/api/files', fd)).j.file?.id; };
r = await call(A, 'GET', '/api/me/guarantors'); ok(r.s === 200 && r.j.required === 2 && r.j.missing.length === 3, 'two guarantors and a signature are required', JSON.stringify(r.j.missing));
r = await call(A, 'POST', '/api/me/guarantors/1', { full_name: 'Femi Finance', phone: '0800', email: F }); ok(r.s === 400, 'a bad phone number is refused', r.s);
r = await call(A, 'POST', '/api/me/guarantors/1', { full_name: 'Chief Bello Musa', phone: '08031112222' }); ok(r.s === 400 && /email/i.test(r.j.error), 'the guarantor’s email address is required', JSON.stringify(r.j));
r = await call(A, 'POST', '/api/me/guarantors/1', { full_name: 'Chief Bello Musa', phone: '08031112222', email: 'bello@example.com' }); ok(r.s === 200 && r.j.path.startsWith('/guarantor.html#t='), 'guarantor 1 link created', JSON.stringify(r.j));
const g1 = r.j.path.split('#t=')[1];
r = await call(A, 'POST', '/api/me/guarantors/2', { full_name: 'Chief Bello Musa', phone: '08031112222', email: 'bello2@example.com' }); ok(r.s === 400 && /different/.test(r.j.error), 'the two guarantors must be different people', JSON.stringify(r.j));
r = await call(A, 'POST', '/api/me/guarantors/2', { full_name: 'Mrs Grace Eze', phone: '08035556666', email: 'grace@example.com' }); ok(r.s === 200, 'guarantor 2 link created', r.s); let g2 = r.j.path.split('#t=')[1];
r = await call(A, 'POST', '/api/me/guarantors/3', { full_name: 'Third Person', phone: '08037778888', email: 'third@example.com' }); ok(r.s === 400, 'no third guarantor when two are required', r.s);
let gid2Last = 0;
{ let g2new;
  r = await call(A, 'POST', '/api/me/guarantors/2/link'); ok(r.s === 200 && r.j.path.startsWith('/guarantor.html#t=') && r.j.full_name === 'Mrs Grace Eze', 'staff can get the link again to send it', JSON.stringify(r.j)); g2new = r.j.path.split('#t=')[1];
  r = await fetch(B + '/api/g', { headers: { 'x-guarantor-token': g2 } }); ok(r.status === 401, 'the old link stops working once a new one is made', r.status);
  r = await call(O, 'GET', `/api/admin/staff/${a.id}/guarantors`); gid2Last = r.j.items.find((g) => g.slot === 2).id; const gid2 = r.j.items.find((g) => g.slot === 2).id; ok(r.j.staff_name === 'Ada Obi', 'management see whose guarantors they are');
  r = await call(O, 'POST', `/api/admin/guarantors/${gid2}/link`); ok(r.s === 200 && r.j.staff_name === 'Ada Obi', 'management can get a pending guarantor’s link to send', JSON.stringify(r.j)); g2new = r.j.path.split('#t=')[1];
  r = await call(O, 'POST', `/api/admin/staff/${a.id}/guarantors/2`, { full_name: 'Mrs Grace Eze', phone: '08035556666', email: 'grace@example.com' }); ok(r.s === 200 && r.j.path.startsWith('/guarantor.html#t='), 'management can name a guarantor for a staff member', JSON.stringify(r.j)); g2new = r.j.path.split('#t=')[1];
  r = await call(O, 'POST', `/api/admin/staff/${a.id}/guarantors/2`, { full_name: 'Chief Bello Musa', phone: '08031112222', email: 'bello2@example.com' }); ok(r.s === 400 && /different/.test(r.j.error), 'management also cannot name the same person twice', JSON.stringify(r.j));
  g2 = g2new; }
ok(inbox.email.some((e) => e.to[0] === 'bello@example.com' && /guarantor\.html#t=/.test(e.html)), 'the guarantor is emailed their private link');
const sigId = await up(A, 'signature');
r = await call(A, 'POST', '/api/me/undertaking', {}); ok(r.s === 400, 'the undertaking needs a signature', r.s);
r = await call(A, 'POST', '/api/me/undertaking', { signature_file_id: sigId }); ok(r.s === 400 && /fingerprint/i.test(r.j.error), 'the undertaking needs the fingerprint step first', JSON.stringify(r.j));
{ let c = await call(A, 'GET', '/api/me/fp'); ok(c.s === 200 && c.j.challenge && c.j.rp_name === 'RichNation Global Ltd', 'the fingerprint check starts', JSON.stringify(c.j));
  r = await call(A, 'POST', '/api/me/fp', phoneAnswer(c.j.challenge, { uv: false })); ok(r.s === 400 && /did not confirm/.test(r.j.error), 'a phone answer without fingerprint/face confirmation is refused', JSON.stringify(r.j));
  r = await call(A, 'POST', '/api/me/fp', phoneAnswer(c.j.challenge, { origin: 'https://evil.example' })); ok(r.s === 400 && /wrong website/.test(r.j.error), 'an answer from another website is refused', JSON.stringify(r.j));
  r = await call(A, 'POST', '/api/me/fp', phoneAnswer(c.j.challenge, { host: 'evil.example' })); ok(r.s === 400 && /wrong website/.test(r.j.error), 'a passkey made for another website is refused', JSON.stringify(r.j));
  r = await call(A, 'POST', '/api/me/fp', phoneAnswer('made-up-challenge-made-up-challenge')); ok(r.s === 400 && /expired/.test(r.j.error), 'a made-up challenge is refused', JSON.stringify(r.j));
  r = await call(A, 'POST', '/api/me/fp', phoneAnswer(c.j.challenge)); ok(r.s === 200 && r.j.verified_at, 'a real fingerprint confirmation is accepted', JSON.stringify(r.j));
  r = await call(A, 'POST', '/api/me/fp', phoneAnswer(c.j.challenge)); ok(r.s === 400, 'the same confirmation cannot be used twice', r.s); }
r = await call(A, 'POST', '/api/me/undertaking', { signature_file_id: sigId }); ok(r.s === 200, 'Ada signs her undertaking with her hand and her fingerprint', JSON.stringify(r.j));
r = await call(A, 'GET', '/api/me/guarantors'); ok(r.j.missing.length === 0, 'nothing left to do once guarantors are named and the undertaking is signed', JSON.stringify(r.j.missing));
// The guarantor's own page (no login).
const G = async (tok, method, path, body) => { const isForm = body instanceof FormData; const res = await fetch(B + path, { method, headers: { 'x-guarantor-token': tok, ...(body && !isForm ? { 'content-type': 'application/json' } : {}) }, body: isForm ? body : body ? JSON.stringify(body) : undefined }); return { s: res.status, j: await res.json().catch(() => ({})) }; };
r = await G('wrong-token-wrong-token-wrong-token', 'GET', '/api/g'); ok(r.s === 401, 'a wrong guarantor link is refused', r.s);
r = await G(g1, 'GET', '/api/g'); ok(r.s === 200 && r.j.staff_name === 'Ada Obi' && /Chief Bello Musa/.test(r.j.agreement) && /Ada Obi/.test(r.j.agreement), 'the guarantor sees the undertaking with both names', JSON.stringify(r.j).slice(0, 160));
const gv = { full_name: 'Chief Bello Musa', phone: '08031112222', email: 'bello@example.com', address: '12 Marina Road, Lagos', occupation: 'Civil servant', workplace: 'Lagos State Secretariat', relationship: 'Uncle', years_known: '15', id_type: 'National ID card (NIN)', id_number: '12345678901' };
r = await G(g1, 'PUT', '/api/g', { values: gv, agree: true }); ok(r.s === 400 && /Passport photo/.test(r.j.error), 'photo, ID and signature are required', JSON.stringify(r.j));
for (const kind of ['photo', 'id', 'signature']) { const fd = new FormData(); fd.append('file', new Blob([PNG], { type: 'image/png' }), kind + '.png'); fd.append('kind', kind); r = await G(g1, 'POST', '/api/g/file', fd); ok(r.s === 200, 'guarantor uploads ' + kind, JSON.stringify(r.j)); }
{ const fd = new FormData(); fd.append('file', new Blob([Uint8Array.from([0x4d, 0x5a, 0x90, 0])], { type: 'image/png' }), 'x.png'); fd.append('kind', 'photo'); r = await G(g1, 'POST', '/api/g/file', fd); ok(r.s === 400, 'a program file is blocked on the guarantor page', r.s); }
r = await G(g1, 'PUT', '/api/g', { values: { ...gv, years_known: 'many' }, agree: true }); ok(r.s === 400, 'years known must be a number', r.s);
r = await G(g1, 'PUT', '/api/g', { values: gv }); ok(r.s === 400 && /agree/.test(r.j.error), 'the guarantor must agree to the undertaking', r.s);
r = await G(g1, 'PUT', '/api/g', { values: gv, agree: true }); ok(r.s === 400 && /fingerprint/i.test(r.j.error), 'the guarantor must do the fingerprint step', JSON.stringify(r.j));
{ const c = await G(g1, 'GET', '/api/g/fp'); ok(c.s === 200 && c.j.challenge, 'the guarantor’s fingerprint check starts', c.s);
  r = await G('wrong-token-wrong-token-wrong-token', 'GET', '/api/g/fp'); ok(r.s === 401, 'no fingerprint check without the private link', r.s);
  r = await G(g1, 'POST', '/api/g/fp', phoneAnswer(c.j.challenge)); ok(r.s === 200, 'the guarantor confirms with their phone fingerprint', JSON.stringify(r.j)); }
r = await G(g1, 'PUT', '/api/g', { values: gv, agree: true }); ok(r.s === 200, 'the guarantor signs and sends', JSON.stringify(r.j));
r = await call(O, 'GET', '/api/notifications'); ok((r.j.items || r.j).some((x) => x.title === 'Guarantor form signed'), 'HR is told the guarantor signed');
r = await call(O, 'GET', `/api/admin/staff/${a.id}/guarantors`); ok(r.s === 200 && r.j.items[0].status === 'submitted' && r.j.items[0].files.signature && r.j.items[0].details['Occupation'] === 'Civil servant' && r.j.my_sign.signature_file_id, 'management see details, the guarantor’s signature and the staff signature', JSON.stringify(r.j).slice(0, 200));
ok(r.j.items[0].fingerprint?.verified_at && r.j.items[0].fingerprint.method === 'Phone fingerprint or face lock' && r.j.my_sign.fingerprint?.verified_at, 'management see both fingerprint confirmations (guarantor and staff)', JSON.stringify(r.j.items[0].fingerprint));
const gThumb = r.j.items[0].files.signature;
r = await call(O, 'GET', `/api/files/${gThumb}/link`); ok(r.s === 200, 'management can open the guarantor’s signature', r.s);
r = await call(A, 'GET', `/api/files/${gThumb}/link`); ok(r.s === 404, 'the staff member cannot open their guarantor’s files', r.s);
r = await call(A, 'GET', `/api/admin/staff/${a.id}/guarantors`); ok(r.s === 403, 'staff cannot see the management view', r.s);
r = await call(O, 'GET', '/api/admin/guarantors?status=submitted'); ok(r.j.items.some((g) => g.full_name === 'Chief Bello Musa'), 'listed under “To check”');
r = await call(O, 'POST', `/api/admin/guarantors/${r.j.items[0].id}/decide`, { approve: true }); ok(r.s === 200, 'HR approves the guarantor', r.s);
r = await G(g1, 'GET', '/api/g'); ok(r.s === 401, 'the link stops working once approved', r.s);
r = await call(O, 'GET', `/api/admin/staff/${a.id}/guarantors`); const g2id = r.j.items.find((g) => g.slot === 2).id;
r = await call(O, 'POST', `/api/admin/guarantors/${g2id}/decide`, { approve: false, note: 'Not signed yet' }); ok(r.s === 200, 'HR can refuse a guarantor', r.s);
r = await call(A, 'GET', '/api/me/guarantors'); ok(r.j.missing.includes('Guarantor 2'), 'a refused guarantor must be replaced', JSON.stringify(r.j.missing));
r = await call(O, 'GET', '/api/admin/guarantors/not-finished'); ok(r.j.items.some((x) => x.staff_id === a.id), 'listed under Not finished', JSON.stringify(r.j));
r = await call(O, 'POST', `/api/admin/staff/${a.id}/guarantors/remind`); ok(r.s === 200, 'HR reminds Ada', JSON.stringify(r.j));
r = await call(A, 'GET', '/api/notifications'); ok((r.j.items || r.j).some((x) => x.title === 'Reminder: complete your guarantors'), 'Ada gets the reminder');
r = await call(O, 'POST', '/api/admin/guarantors/remind-all'); ok(r.s === 200 && r.j.reminded >= 1, 'remind everyone', JSON.stringify(r.j));
r = await call(A, 'POST', '/api/me/guarantors/2', { full_name: 'Mr Tunde Ade', phone: '08039990000', email: 'tunde@example.com' }); ok(r.s === 200, 'Ada names a new guarantor', r.s);
r = await call(A, 'GET', '/api/me/guarantors'); ok(r.j.missing.length === 0, 'all done again', JSON.stringify(r.j.missing));
r = await call(F, 'PUT', '/api/admin/guarantor-form', { required: 1, agreement: 'x'.repeat(60) }); ok(r.s === 403, 'finance cannot change the guarantor form', r.s);
r = await call(O, 'PUT', '/api/admin/guarantor-form', { required: 2, agreement: 'I, {guarantor}, guarantee {staff} at {company}. ' + 'Agreed terms. '.repeat(5) }); ok(r.s === 200 && /\{guarantor\}/.test(r.j.agreement), 'admin edits the undertaking', r.s);
r = await call(O, 'PUT', '/api/admin/guarantor-form', { required: 2, reset: true }); ok(r.s === 200 && /GUARANTOR'S UNDERTAKING/.test(r.j.agreement), 'admin restores the original wording', r.s);
r = await call(O, 'GET', `/api/admin/staff/${a.id}/profile`); ok(r.s === 200 && r.j.values.nationality === 'Nigerian' && r.j.completed_at, 'management see the answers', JSON.stringify(r.j.values));
r = await call(A, 'GET', `/api/admin/staff/${a.id}/profile`); ok(r.s === 403, 'staff cannot see the admin view', r.s);
r = await call(O, 'GET', '/api/notifications'); ok((r.j.items || r.j).some((x) => x.title === 'Profile completed'), 'management told the profile is complete');
r = await call(F, 'PUT', '/api/admin/profile-fields', { fields: [{ label: 'X', type: 'text' }] }); ok(r.s === 403, 'finance cannot change the form', r.s);
r = await call(O, 'GET', '/api/admin/profile-fields'); const pfFields = r.j.fields;
r = await call(O, 'PUT', '/api/admin/profile-fields', { fields: [...pfFields, { label: 'Blood group', type: 'select', options: 'A, B, AB, O', required: true, section: 'Health' }] }); ok(r.s === 200 && r.j.fields.some((f) => f.key === 'f_blood_group' && f.options.length === 4), 'admin adds a required field', JSON.stringify(r.j.fields?.slice(-1)));
r = await call(A, 'GET', '/api/dashboard'); ok(r.s === 428 && r.j.code === 'profile_required', 'a new required field asks staff to fill it in', r.s);
r = await call(A, 'PUT', '/api/me/profile-form', { values: { f_blood_group: 'O' } }); ok(r.s === 200 && r.j.complete, 'staff fill in only the new field', JSON.stringify(r.j));
r = await call(O, 'PUT', '/api/admin/profile-fields', { fields: [{ label: 'Choice', type: 'select', options: 'one' }] }); ok(r.s === 400, 'a choice list needs at least 2 options', r.s);
r = await call(O, 'PUT', '/api/admin/profile-fields', { reset: true }); ok(r.s === 200, 'admin restores the original form', r.s);
r = await call(O, 'POST', `/api/admin/staff/${a.id}/bank`, { approve: true }); ok(r.s === 200, 'HR approves the bank details', r.s);
console.log('Access & permissions (for example the Accountant)');
// A separate staff account, so the refused checks below do not count towards Ada's automatic lock.
const T = 'acct@test.local'; PORTAL[T] = 'staff';
const tt = await mk(T, 'Tolu Obi', 'staff'); ok(tt.id, 'create the accountant (a staff account)');
await secureLogin(T, 'staff'); await call(T, 'POST', '/api/me/password-changed'); await call(T, 'POST', '/api/session');
await call(T, 'POST', '/api/policy/accept', { version: pol.j.policy.version, agree: true });
{ const ph = await up(T, 'profile'); r = await setPin(T, '730216'); ok(r.s === 200, 'the accountant sets a PIN', JSON.stringify(r.j));
  r = await call(T, 'POST', '/api/me/bank', { bank_name: 'Test Bank', bank_code: '999', bank_account_no: '0123456789', bank_account_name: 'Tolu Obi' }); ok(r.s === 200, 'the accountant adds bank details', JSON.stringify(r.j));
  r = await call(T, 'PUT', '/api/me/profile-form', { values: { ...goodProfile, personal_email: 'tolu@example.com' }, photo_file_id: ph }); ok(r.j.complete, 'the accountant finishes their profile', JSON.stringify(r.j)); }
r = await call(M, 'PUT', `/api/admin/staff/${tt.id}/access`, { access: ['payments', 'approve'] }); ok(r.s === 403, 'an admin cannot let someone approve money (owner only)', r.s);
r = await call(T, 'GET', '/api/admin/payments'); ok(r.s === 403, 'without access, staff cannot see payments', r.s);
r = await call(M, 'PUT', `/api/admin/staff/${tt.id}/access`, { access: ['payments', 'accounts'] }); ok(r.s === 200 && r.j.access.join() === 'payments,accounts', 'an admin gives payments and accounts access', JSON.stringify(r.j));
PORTAL[T] = 'admin';
r = await call(T, 'POST', '/api/session'); ok(r.s === 200, 'a staff member with access can log in to the Management app', JSON.stringify(r.j).slice(0, 200));
r = await call(T, 'GET', '/api/me'); ok(r.j.access?.join() === 'payments,accounts' && r.j.can_approve_money === false, 'the app knows their access', JSON.stringify(r.j.access));
r = await call(T, 'GET', '/api/admin/payments'); ok(r.s === 200, 'they can see payments', r.s);
r = await call(T, 'GET', '/api/admin/withdrawals'); ok(r.s === 403, 'but cannot approve withdrawals without "Approve money"', r.s);
r = await call(T, 'GET', '/api/admin/staff'); ok(r.s === 403, 'and cannot see the staff list', r.s);
r = await call(O, 'PUT', `/api/admin/staff/${tt.id}/access`, { access: ['payments', 'approve', 'accounts'] }); ok(r.s === 200, 'the owner adds "Approve money"', r.s);
r = await call(T, 'GET', '/api/admin/withdrawals'); ok(r.s === 200, 'now they can see withdrawals to approve', r.s);
r = await call(T, 'GET', '/api/admin/loans'); ok(r.s === 200, 'and advances & loans', r.s);
r = await call(T, 'PUT', `/api/admin/staff/${tt.id}/access`, { access: ['investors'] }); ok(r.s === 403, 'they cannot change access themselves', r.s);
console.log('Investors & clients');
{
  const pdf = new FormData(); pdf.append('file', new Blob([Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n')], { type: 'application/pdf' }), 'agreement.pdf'); pdf.append('purpose', 'investor');
  let x = await call(O, 'POST', '/api/files', pdf); const agr = x.j?.file?.id; ok(x.s === 200 && agr, 'the Owner uploads an investor agreement', JSON.stringify(x.j));
  x = await call(O, 'POST', '/api/admin/investors', { full_name: 'Chidi Okafor', phone: '+234 803 000 0000', email: 'chidi@example.com', amount: '5,000,000', percentage: 60, joined_on: '2026-01-15', notes: 'First investor', agreement_file_id: agr });
  const i1 = x.j.id; ok(x.s === 200 && i1, 'the Owner adds an investor with the agreement', JSON.stringify(x.j));
  x = await call(O, 'POST', '/api/admin/investors', { full_name: 'Bisi Ade', amount: 2000000, percentage: 25 }); const i2 = x.j.id; ok(x.s === 200, 'a second investor', JSON.stringify(x.j));
  x = await call(O, 'POST', '/api/admin/investors', { full_name: 'Too Much', percentage: 140 }); ok(x.s === 400, 'a share over 100% is refused', x.s);
  x = await call(O, 'POST', '/api/admin/investors', { full_name: 'Bad Email', email: 'not-an-email' }); ok(x.s === 400, 'a wrong email is refused', x.s);
  x = await call(O, 'GET', '/api/admin/investors'); ok(x.j.total_percentage === 85 && x.j.total_amount_kobo === 700000000 && x.j.investors.find((i) => i.id === i1).agreement_name === 'agreement.pdf', 'totals: 85% (not 100%) and ₦7,000,000', JSON.stringify(x.j).slice(0, 300));
  x = await call(O, 'PUT', '/api/admin/investors/' + i2, { full_name: 'Bisi Ade', amount: 2000000, percentage: 40 }); ok(x.s === 200, 'edit an investor', x.s);
  x = await call(O, 'GET', '/api/admin/investors'); ok(x.j.total_percentage === 100, 'now the shares add up to 100%');
  const cf = new FormData(); cf.append('file', new Blob([PNG], { type: 'image/png' }), 'brief.png'); cf.append('purpose', 'client');
  x = await call(O, 'POST', '/api/files', cf); const cfile = x.j?.file?.id;
  x = await call(O, 'POST', '/api/admin/clients', { name: 'Grace Hotel', company: 'Grace Hotels Ltd', contact: '0803 111 2222', service: 'Brand design', start_date: '2026-03-01', status: 'active', file_ids: [cfile] });
  const c1 = x.j.id; ok(x.s === 200 && c1, 'add a client with a file', JSON.stringify(x.j));
  x = await call(O, 'POST', '/api/admin/clients', { name: 'Odd', status: 'unknown' }); ok(x.s === 400, 'an unknown client status is refused', x.s);
  x = await call(O, 'GET', '/api/admin/investors'); ok(x.j.clients.find((c) => c.id === c1)?.files?.length === 1, 'the client shows its file');
  x = await call(O, 'PUT', '/api/admin/clients/' + c1, { name: 'Grace Hotel', company: 'Grace Hotels Ltd', status: 'active', channel_name: 'Grace Hotel TV', channel_url: 'youtube.com/@gracehoteltv', fee: '300,000', paid: 100000, file_ids: [cfile] });
  ok(x.s === 200, 'add the YouTube channel, amount to pay and amount paid', JSON.stringify(x.j));
  x = await call(O, 'GET', '/api/admin/investors'); let gc = x.j.clients.find((c) => c.id === c1);
  ok(gc.channel_name === 'Grace Hotel TV' && gc.channel_url === 'https://youtube.com/@gracehoteltv' && gc.fee_kobo === 30000000 && gc.paid_kobo === 10000000 && x.j.total_owing_kobo === 20000000, 'channel saved and ₦200,000 still owing', JSON.stringify(gc).slice(0, 300));
  x = await call(O, 'PUT', '/api/admin/clients/' + c1, { name: 'Grace Hotel', channel_url: 'https://evil.example.com/x', file_ids: [cfile] }); ok(x.s === 400, 'a channel link that is not YouTube is refused', x.s);
  x = await call(O, 'PUT', '/api/admin/clients/' + c1, { name: 'Grace Hotel', fee: 1000, paid: 5000, file_ids: [cfile] }); ok(x.s === 400, 'paid more than the amount to pay is refused', x.s);
  x = await call(O, 'POST', `/api/admin/clients/${c1}/payment`, { amount: 250000 }); ok(x.s === 400, 'a payment bigger than what is owed is refused', x.s);
  x = await call(O, 'POST', `/api/admin/clients/${c1}/payment`, { amount: 150000, note: 'Bank transfer' }); ok(x.s === 200 && x.j.owing_kobo === 5000000, 'record a payment: ₦50,000 left', JSON.stringify(x.j));
  x = await call(O, 'GET', '/api/admin/investors/history'); ok(x.j.items.some((a) => a.action === 'client.payment' && /paid ₦150,000/.test(a.details)), 'the payment is in the history');
  x = await call(M, 'GET', '/api/admin/investors'); ok(x.s === 403, 'an Admin without access cannot open the register', x.s);
  x = await call(M, 'GET', `/api/files/${agr}/link`); ok(x.s === 403 || x.s === 404, 'an Admin cannot open an investor agreement', x.s);
  x = await call(M, 'PUT', `/api/admin/staff/${tt.id}/access`, { access: ['investors'] }); ok(x.s === 403, 'only the Owner can give Investors & clients access', x.s);
  x = await call(O, 'PUT', `/api/admin/staff/${tt.id}/access`, { access: ['investors'] }); ok(x.s === 200, 'the Owner gives the accountant Investors & clients access', x.s);
  x = await call(T, 'GET', '/api/admin/investors'); ok(x.s === 200 && x.j.investors.length === 2, 'with access they can see the register', x.s);
  x = await call(T, 'GET', `/api/files/${agr}/link`); ok(x.s === 200, 'and open the agreement', x.s);
  x = await call(T, 'GET', '/api/admin/investors/export'); ok(x.s === 200, 'download the Excel file', x.s);
  x = await call(O, 'DELETE', '/api/admin/clients/' + c1, undefined, { 'x-test-auth-age': '900' }); ok(x.s === 401 && x.j.code === 'reauth_required', 'deleting asks for the password again', JSON.stringify(x.j));
  x = await call(O, 'DELETE', '/api/admin/clients/' + c1); ok(x.s === 200, 'delete the client after the password', x.s);
  x = await call(O, 'DELETE', '/api/admin/investors/' + i2); ok(x.s === 200, 'delete an investor', x.s);
  x = await call(O, 'GET', '/api/admin/investors/history'); const acts = x.j.items.map((a) => a.action);
  ok(['investor.add', 'investor.edit', 'investor.delete', 'client.add', 'client.delete', 'client.payment', 'investor.export'].every((k) => acts.includes(k)), 'every change is in the history', acts.join());
  x = await call(O, 'GET', `/api/files/${cfile}/link`); ok(x.s === 404, 'the deleted client’s file is gone', x.s);
}
r = await call(O, 'PUT', `/api/admin/staff/${tt.id}/access`, { access: [] }); ok(r.s === 200, 'the owner removes all access', r.s);
r = await call(T, 'POST', '/api/session'); ok(r.s === 403 && r.j.code === 'wrong_portal', 'without access they are back to the Staff app only', r.s);
PORTAL[T] = 'staff';
execSync(`npx wrangler d1 execute DB --local -c wrangler.test.toml --command "UPDATE staff SET status = 'exited' WHERE id = ${tt.id}"`, { stdio: 'ignore', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
console.log('Money PIN');
r = await call(A, 'PUT', '/api/me/pin', { pin: '111111', current_pin: '730215' }); ok(r.s === 400, 'an easy PIN (111111) is refused', r.s);
r = await call(A, 'PUT', '/api/me/pin', { pin: '123456', current_pin: '730215' }); ok(r.s === 400, 'a running PIN (123456) is refused', r.s);
r = await call(A, 'PUT', '/api/me/pin', { pin: '12345', current_pin: '730215' }); ok(r.s === 400, 'a PIN must be 6 digits', r.s);
for (const [who, pin] of [[O, '402918'], [F, '518274'], [M, '864203']]) { r = await setPin(who, pin); ok(r.s === 200, 'PIN set for ' + who.split('@')[0], JSON.stringify(r.j)); }
r = await call(A, 'PUT', '/api/me/pin', { pin: '730216' }, { 'x-pin': '' }); ok(r.s === 403 && r.j.code === 'pin_wrong', 'changing the PIN needs the current PIN', JSON.stringify(r.j));
r = await call(O, 'POST', `/api/admin/staff/${m.id}/reset-mfa`); ok(r.s === 200, 'management can reset a lost authenticator');
r = await call(M, 'GET', '/api/admin/overview'); ok(r.s === 401, 'reset authenticator ends that manager’s pass', r.s);
MFA[M] = null; await mgmtLogin(M); r = await call(M, 'GET', '/api/admin/overview'); ok(r.s === 200, 'manager sets authenticator up again', r.s);
r = await call(O, 'POST', `/api/admin/staff/${a.id}/reset-password`); ok(r.s === 200, 'password reset email (skipped locally)');
r = await call(A, 'GET', '/api/me'); ok(r.j.user.status === 'active', 'staff activated on first login', r.j.user?.status);
r = await call(A, 'GET', '/api/admin/staff'); ok(r.s === 403, 'staff blocked from admin list', r.s);
r = await call(O, 'GET', '/api/admin/staff/' + a.id); ok(r.s === 200 && r.j.staff.email === A, 'staff detail');

console.log('Reports');
r = await call(A, 'POST', '/api/reports', { type: 'daily', period: today, title: 'Daily', content_html: '<h3>Tasks completed</h3><p>Called twelve customers about the new price list and logged every response in the sales sheet. Did <b>work</b><script>alert(1)</script><img src=x onerror=alert(2)></p><a href="javascript:x">l</a>' });
ok(r.s === 200, 'create daily report', JSON.stringify(r.j)); const rid = r.j.id || r.j.report?.id;
r = await call(A, 'GET', '/api/reports/' + rid); const html = r.j.report?.content_html || '';
ok(!/script|onerror|javascript|<img/i.test(html) && html.includes('<b>work</b>'), 'HTML sanitised: ' + html);
r = await call(A, 'POST', `/api/reports/${rid}/submit`); ok(r.s === 200, 'submit report', JSON.stringify(r.j));
r = await call(O, 'GET', '/api/admin/reports'); ok(r.j.items.some((x) => x.id === rid), 'appears in review queue');
r = await call(O, 'POST', `/api/admin/reports/${rid}/review`, { decision: 'approve' }); ok(r.s === 400, 'approve without rating refused');
r = await call(O, 'POST', `/api/admin/reports/${rid}/review`, { decision: 'approve', rating: 4, note: 'Good' }); ok(r.s === 200, 'approved with rating', JSON.stringify(r.j));
r = await call(O, 'GET', '/api/admin/reports/missing?date=' + today); ok(r.s === 200 && !r.j.items.some((x) => x.id === a.id), 'missing list excludes Ada');

console.log('Wallet');
r = await call(O, 'POST', '/api/admin/payments', { category: 'bonus', period: 'Dec 2026', items: [{ staff_id: a.id, amount: '100000' }] }); ok(r.s === 200, 'payment entered', JSON.stringify(r.j)); const pid = r.j.ids?.[0];
r = await call(O, 'POST', `/api/admin/payments/${pid}/decide`, { approve: true }); ok(r.s === 403, 'maker cannot approve own entry', r.s);
r = await call(A, 'GET', '/api/wallet'); ok(r.j.balance_kobo === 0, 'not in wallet before approval', r.j.balance_kobo);
r = await call(F, 'POST', `/api/admin/payments/${pid}/decide`, { approve: true }); ok(r.s === 200, 'finance approves', JSON.stringify(r.j));
r = await call(F, 'POST', `/api/admin/payments/${pid}/decide`, { approve: true }); ok(r.s === 400, 'double approval refused', r.s);
r = await call(A, 'GET', '/api/wallet'); ok(r.j.balance_kobo === 10000000, 'wallet ₦100,000', r.j.balance_kobo);
r = await call(A, 'POST', '/api/me/bank', { bank_name: 'Test Bank', bank_code: '999', bank_account_no: '0123456789', bank_account_name: 'Ada Obi' }); ok(r.s === 200, 'bank change requested', JSON.stringify(r.j));
r = await call(O, 'POST', `/api/admin/staff/${a.id}/bank`, { approve: true }); ok(r.s === 200, 'bank change approved', JSON.stringify(r.j));
r = await call(A, 'POST', '/api/wallet/withdraw', { amount: '80000' }); ok(r.s === 200, 'withdraw ₦80,000', JSON.stringify(r.j)); const wid = r.j.id;
r = await call(A, 'POST', '/api/wallet/withdraw', { amount: '80000' }); ok(r.s === 400, 'second withdraw (insufficient) refused', JSON.stringify(r.j));
r = await call(A, 'GET', '/api/wallet'); ok(r.j.balance_kobo === 2000000, 'balance held → ₦20,000', r.j.balance_kobo);
r = await call(A, 'POST', `/api/admin/withdrawals/${wid}/approve`); ok(r.s === 403, 'staff cannot approve', r.s);
r = await call(F, 'POST', `/api/admin/withdrawals/${wid}/approve`); ok(r.j?.status === 'approved', 'finance approves withdrawal', JSON.stringify(r.j));
r = await call(F, 'POST', `/api/admin/withdrawals/${wid}/paid`, { reference: 'TRF-123456' }); ok(r.s === 200, 'marked paid', JSON.stringify(r.j));
r = await call(O, 'GET', '/api/admin/wallets'); ok(r.j.total_liability_kobo === 2000000, 'liability ₦20,000', r.j.total_liability_kobo);

console.log('Discipline (3 strikes)');
let last;
for (let i = 1; i <= 3; i++) last = await call(O, 'POST', '/api/admin/strikes', { staff_id: a.id, rule_id: rule, details: `Test breach number ${i} on ${today}` });
ok(last.j?.restricted === true && last.j.active_strikes === 3, '3rd strike restricts account', JSON.stringify(last.j));
r = await call(A, 'GET', '/api/me'); ok(r.j.user.status === 'restricted', 'Ada restricted');
r = await call(A, 'POST', '/api/wallet/withdraw', { amount: '80000' }); ok(r.s === 403 || r.s === 400, 'restricted cannot withdraw', r.s);
r = await call(O, 'GET', '/api/admin/cases'); const cs = r.j.items.find((c) => c.status === 'open'); ok(!!cs, 'case opened automatically');
r = await call(A, 'GET', '/api/strikes'); const sk = r.j.items[0];
r = await call(A, 'POST', `/api/strikes/${sk.id}/appeal`, { text: 'I was on approved duty elsewhere at that time.' }); ok(r.s === 200, 'appeal submitted', JSON.stringify(r.j));
r = await call(M, 'POST', `/api/admin/strikes/${sk.id}/appeal`, { uphold: false, note: 'Appeal accepted after checking.' }); ok(r.s === 200, 'appeal decided by other manager', JSON.stringify(r.j));
r = await call(O, 'POST', `/api/admin/cases/${cs.id}/close`, { outcome: 'reinstated', notes: 'Met with staff; reinstated with warning.' }); ok(r.s === 200, 'case closed', JSON.stringify(r.j));
r = await call(A, 'GET', '/api/me'); ok(r.j.user.status === 'active', 'Ada reinstated');
r = await call(O, 'POST', '/api/admin/letters', { staff_id: a.id, kind: 'commendation', subject: 'Well done', body: 'Management commends you for excellent December work.' }); ok(r.s === 200, 'letter issued', JSON.stringify(r.j));

console.log('Leave, attendance, tasks, appraisal');
r = await call(A, 'POST', '/api/leave', { type: 'annual', start_date: '2027-02-01', end_date: '2027-02-03', reason: 'Family travel plans' }); ok(r.s === 400 && /yearly/i.test(r.j?.error || ''), 'annual leave needs yearly report', JSON.stringify(r.j));
r = await call(A, 'POST', '/api/leave', { type: 'casual', start_date: '2027-01-11', end_date: '2027-01-11', reason: 'Personal errand' }); ok(r.s === 200, 'casual leave requested', JSON.stringify(r.j)); const lid = r.j.id;
r = await call(O, 'POST', `/api/admin/leave/${lid}/decide`, { decision: 'approve' }); ok(r.s === 200, 'leave approved', JSON.stringify(r.j));
r = await call(A, 'POST', '/api/attendance', { action: 'in' }); ok(r.s === 200, 'clock in', JSON.stringify(r.j));
r = await call(A, 'POST', '/api/attendance', { action: 'in' }); ok(r.s === 400, 'double clock-in refused', r.s);
r = await call(O, 'POST', '/api/admin/tasks', { assigned_to: a.id, title: 'Prepare price list', priority: 'high' }); ok(r.s === 200, 'task assigned', JSON.stringify(r.j)); const tid = r.j.id;
r = await call(A, 'POST', `/api/tasks/${tid}/status`, { status: 'done' }); ok(r.s === 200, 'task done');
r = await call(A, 'POST', `/api/tasks/${tid}/status`, { status: 'approved' }); ok(r.s === 403, 'staff cannot self-approve task', r.s);
r = await call(O, 'POST', `/api/tasks/${tid}/status`, { status: 'approved' }); ok(r.s === 200, 'manager approves task');
r = await call(A, 'POST', '/api/appraisals', { period: '2026-Q4', self_review: 'I delivered all daily reports and helped the sales team close deals.', self_rating: 4 }); ok(r.s === 200, 'self appraisal', JSON.stringify(r.j));
r = await call(O, 'GET', '/api/admin/appraisals'); const ap = r.j.items[0];
r = await call(O, 'POST', '/api/admin/appraisals/' + ap.id, { manager_review: 'Reliable and consistent. Next goal: lead a project.', manager_rating: 4 }); ok(r.s === 200, 'appraisal completed', JSON.stringify(r.j));
r = await call(O, 'GET', '/api/admin/performance'); ok(r.s === 200 && r.j.items.length >= 1, 'team performance: ' + JSON.stringify(r.j.items[0]));

console.log('Comms');
r = await call(A, 'POST', '/api/chat/direct', { staff_id: m.id }); ok(r.s === 200, 'open direct chat', JSON.stringify(r.j)); const cid = r.j.id || r.j.conversation_id;
r = await call(A, 'POST', `/api/chat/${cid}/messages`, { body: 'Hello manager' }); ok(r.s === 200, 'send message', JSON.stringify(r.j));
r = await call(F, 'GET', `/api/chat/${cid}/messages`); ok(r.s === 403 || r.s === 404, 'outsider cannot read chat', r.s);
r = await call(M, 'GET', `/api/chat/${cid}/messages`); ok(r.j?.items?.some((x) => x.body === 'Hello manager'), 'recipient reads message');
r = await call(A, 'POST', '/api/chat/ticket'); ok(r.s === 200 && r.j.ticket, 'websocket ticket issued');
{
  const first = (await call(M, 'GET', `/api/chat/${cid}/messages`)).j.items.find((x) => x.body === 'Hello manager');
  r = await call(M, 'POST', `/api/chat/${cid}/messages`, { body: 'Hello Ada', reply_to_id: first.id });
  ok(r.s === 200 && r.j.message.reply_to_id === first.id && r.j.message.reply_body === 'Hello manager' && r.j.message.reply_sender_name, 'reply quotes the earlier message', JSON.stringify(r.j));
  const reply = r.j.message;
  r = await call(A, 'GET', `/api/chat/${cid}/messages`); ok(r.j.members.find((x) => x.id === m.id).last_read_id >= first.id, 'read receipt: manager has read Ada’s message');
  r = await call(A, 'POST', `/api/chat/${cid}/messages/${reply.id}/react`, { reaction: 'love' }); ok(r.s === 200 && r.j.reactions[0].reaction === 'love', 'react to a message');
  r = await call(A, 'POST', `/api/chat/${cid}/messages/${reply.id}/react`, { reaction: 'banana' }); ok(r.s === 400, 'unknown reaction refused', r.s);
  r = await call(M, 'GET', `/api/chat/${cid}/messages`); ok(r.j.items.find((x) => x.id === reply.id).reactions.length === 1, 'reaction shows for everyone');
  r = await call(A, 'POST', `/api/chat/${cid}/typing`); ok(r.s === 200, '“typing…” signal');
  r = await call(F, 'POST', `/api/chat/${cid}/typing`); ok(r.s === 404, 'outsider cannot send typing signal', r.s);
  r = await call(A, 'DELETE', `/api/chat/${cid}/messages/${reply.id}`); ok(r.s === 403, 'cannot delete someone else’s message', r.s);
  r = await call(A, 'DELETE', `/api/chat/${cid}/messages/${first.id}`); ok(r.s === 200, 'delete own message for everyone');
  r = await call(M, 'GET', `/api/chat/${cid}/messages`); const gone = r.j.items.find((x) => x.id === first.id);
  ok(gone.deleted_at && gone.body === '' && r.j.items.find((x) => x.id === reply.id).reply_body === 'Message deleted', 'deleted message hidden, reply shows “Message deleted”');
  r = await call(A, 'POST', `/api/chat/${cid}/read`, { last_id: reply.id }); ok(r.s === 200, 'mark conversation read');
  r = await call(A, 'GET', `/api/chat/presence?ids=${m.id}`); ok(r.s === 200 && r.j.items[0].id === m.id && 'online' in r.j.items[0] && r.j.items[0].last_seen_at, 'online / last seen', JSON.stringify(r.j));
  r = await call(A, 'GET', '/api/chat'); ok(r.j.items.find((x) => x.id === cid).last_body === 'Hello Ada', 'chat list shows latest message');
}
console.log('Chat: several files, editing, original wording');
{
  const f1 = await up(A, 'chat'), f2 = await up(A, 'chat'), f3 = await up(A, 'chat');
  let x = await call(A, 'POST', `/api/chat/${cid}/messages`, { body: 'Three designs', file_ids: [f1, f2, f3] });
  ok(x.s === 200 && x.j.message.files?.length === 3 && x.j.message.files.every((f) => f.mime === 'image/png'), 'send 3 pictures in one message', JSON.stringify(x.j).slice(0, 300));
  const album = x.j.message;
  x = await call(M, 'GET', `/api/chat/${cid}/messages`); ok(x.j.items.find((i) => i.id === album.id)?.files?.map((f) => f.id).join() === [f1, f2, f3].join(), 'the other person sees all 3, in order');
  x = await call(M, 'GET', `/api/files/${f3}/link`); ok(x.s === 200, 'the other person can open the third picture', x.s);
  x = await call(F, 'GET', `/api/files/${f3}/link`); ok(x.s === 403 || x.s === 404, 'an outsider cannot open it', x.s);
  const many = []; for (let i = 0; i < 11; i++) many.push(f1);
  x = await call(A, 'POST', `/api/chat/${cid}/messages`, { body: 'too many', file_ids: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] }); ok(x.s === 400 && /up to 10/.test(x.j.error), 'more than 10 files refused', JSON.stringify(x.j));
  const mf = await up(M, 'chat');
  x = await call(A, 'POST', `/api/chat/${cid}/messages`, { body: 'not mine', file_ids: [f1, mf] }); ok(x.s === 400, 'someone else’s file cannot be sent', x.s);
  x = await call(A, 'PUT', `/api/chat/${cid}/messages/${album.id}`, { body: 'Three designs for the concert' }); ok(x.s === 200 && x.j.message.edited_at && x.j.message.body === 'Three designs for the concert' && !('original_body' in x.j.message), 'edit own message (staff do not get the original)', JSON.stringify(x.j).slice(0, 300));
  x = await call(A, 'PUT', `/api/chat/${cid}/messages/${album.id}`, { body: 'Three designs, final' }); ok(x.s === 200, 'edit it again', x.s);
  x = await call(M, 'GET', `/api/chat/${cid}/messages`); const seen = x.j.items.find((i) => i.id === album.id);
  ok(seen.body === 'Three designs, final' && seen.edited_at && seen.original_body === 'Three designs', 'Management see "edited" and the first wording', JSON.stringify(seen).slice(0, 300));
  x = await call(A, 'GET', `/api/chat/${cid}/messages`); ok(!('original_body' in x.j.items.find((i) => i.id === album.id)), 'staff do not see the first wording');
  x = await call(M, 'PUT', `/api/chat/${cid}/messages/${album.id}`, { body: 'hijack' }); ok(x.s === 403, 'nobody can edit someone else’s message, not even Management', x.s);
  x = await call(A, 'PUT', `/api/chat/${cid}/messages/${album.id}`, { body: '' }); ok(x.s === 200 || x.s === 400, 'empty text on a picture message is allowed (pictures stay)', x.s);
  execSync(`npx wrangler d1 execute DB --local -c wrangler.test.toml --command "UPDATE messages SET created_at = datetime('now', '-2 days') WHERE id = ${album.id}"`, { stdio: 'ignore', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  x = await call(A, 'PUT', `/api/chat/${cid}/messages/${album.id}`, { body: 'late change' }); ok(x.s === 400 && /24 hours/.test(x.j.error), 'no edits after 24 hours', JSON.stringify(x.j));
  // Management messages (directives) can be corrected too.
  x = await call(O, 'POST', '/api/admin/messages', { kind: 'message', title: 'Meeting on Friday', body: 'The meeting is at 10am.', audience: 'staff', staff_ids: [m.id], delivery: 'portal' });
  const did = x.j.id; ok(x.s === 200 && did, 'owner sends a message', JSON.stringify(x.j));
  x = await call(O, 'PUT', '/api/admin/messages/' + did, { title: 'Meeting on Friday', body: 'The meeting is at 11am.' }); ok(x.s === 200, 'owner edits the message', x.s);
  x = await call(M, 'GET', '/api/inbox'); const got = x.j.items.find((i) => i.id === did); ok(got?.body === 'The meeting is at 11am.' && got.edited_at && !('original_body' in got), 'the person who got it sees the new wording marked edited', JSON.stringify(got));
  x = await call(O, 'GET', '/api/admin/messages/' + did); ok(x.j.directive.original_body === 'The meeting is at 10am.', 'Management can see the original');
  x = await call(F, 'PUT', '/api/admin/messages/' + did, { title: 'Changed', body: 'Changed text' }); ok(x.s === 403, 'only the sender, the Owner or an Admin can edit it', x.s);
}
console.log('Chat: voice notes');
{
  // A recording starts with the WebM (or MP4/Ogg) signature; the server checks the bytes, not the name.
  const WEBM = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, ...new Array(200).fill(7)]);
  const M4A = new Uint8Array([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20, ...new Array(200).fill(3)]);
  const rec = async (who, bytes, purpose = 'chat', name = 'voice.webm') => { const fd = new FormData(); fd.append('file', new Blob([bytes]), name); fd.append('purpose', purpose); return call(who, 'POST', '/api/files', fd); };
  let x = await rec(A, WEBM); ok(x.s === 200 && x.j.file.mime === 'audio/webm', 'a WebM voice recording uploads for chat', JSON.stringify(x.j));
  const v1 = x.j.file.id;
  x = await rec(A, M4A, 'chat', 'voice.m4a'); ok(x.s === 200 && x.j.file.mime === 'audio/mp4', 'an iPhone (MP4) voice recording uploads', JSON.stringify(x.j));
  const v2 = x.j.file.id;
  x = await rec(A, WEBM, 'report', 'voice.webm'); ok(x.s === 400, 'a sound file is refused anywhere but chat', x.s);
  x = await call(A, 'POST', `/api/chat/${cid}/messages`, { body: '', file_ids: [v1] }); ok(x.s === 400, 'a recording cannot be sent as an ordinary file', x.s);
  x = await call(A, 'POST', `/api/chat/${cid}/messages`, { body: 'hello', file_ids: [v1], voice_ms: 4000 }); ok(x.s === 400, 'a voice note cannot carry text', x.s);
  x = await call(A, 'POST', `/api/chat/${cid}/messages`, { body: '', file_ids: [v1], voice_ms: 6 * 60 * 1000 }); ok(x.s === 400, 'longer than 5 minutes is refused', x.s);
  const pic = await up(A, 'chat');
  x = await call(A, 'POST', `/api/chat/${cid}/messages`, { body: '', file_ids: [pic], voice_ms: 4000 }); ok(x.s === 400, 'a picture cannot pretend to be a voice note', x.s);
  x = await call(A, 'POST', `/api/chat/${cid}/messages`, { body: '', file_ids: [v1], voice_ms: 12400 });
  ok(x.s === 200 && x.j.message.voice_ms === 12400 && x.j.message.files?.[0]?.mime === 'audio/webm', 'send a 12-second voice note', JSON.stringify(x.j).slice(0, 300));
  const vn = x.j.message;
  x = await call(M, 'GET', `/api/chat/${cid}/messages`); ok(x.j.items.find((i) => i.id === vn.id)?.voice_ms === 12400, 'the other person receives the voice note with its length');
  x = await call(M, 'GET', `/api/files/${v1}/link`); ok(x.s === 200, 'the other person can play it', x.s);
  x = await call(F, 'GET', `/api/files/${v1}/link`); ok(x.s === 403 || x.s === 404, 'an outsider cannot play it', x.s);
  x = await call(M, 'GET', '/api/chat'); ok(x.j.items.find((c) => c.id === cid)?.last_body === 'Voice message', 'the chat list says "Voice message"', x.j.items.find((c) => c.id === cid)?.last_body);
  x = await call(A, 'PUT', `/api/chat/${cid}/messages/${vn.id}`, { body: 'changed' }); ok(x.s === 400, 'a voice note cannot be edited', x.s);
  x = await call(M, 'POST', `/api/chat/${cid}/messages`, { body: 'Got it', reply_to_id: vn.id }); ok(x.s === 200 && x.j.message.reply_body === 'Voice message', 'a reply to a voice note says "Voice message"', x.j.message?.reply_body);
  x = await call(A, 'POST', `/api/chat/${cid}/messages`, { body: '', file_ids: [v2], voice_ms: 3000 }); ok(x.s === 200, 'an iPhone voice note sends too', x.s);
}

console.log('Designs');
{
  const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
  const up = async (name = 'flyer.png') => { const fd = new FormData(); fd.append('file', new Blob([png], { type: 'image/png' }), name); fd.append('purpose', 'design'); return call(A, 'POST', '/api/files', fd); };
  let x = await call(A, 'GET', '/api/designs'); ok(x.s === 200 && x.j.brands.includes('RichNation WBPT Podcast') && x.j.brands.includes('UbongRich Foundation') && x.j.kinds.includes('Billboard'), 'designer sees every RichNation brand and design type', JSON.stringify(x.j.brands));
  const fd0 = new FormData(); fd0.append('file', new Blob([Buffer.from('PK\x03\x04hello')], { type: 'application/zip' }), 'notes.docx'); fd0.append('purpose', 'design');
  x = await call(A, 'POST', '/api/files', fd0); ok(x.s === 400, 'a Word file is not accepted as a design', x.s);
  x = await up(); const f1 = x.j?.file?.id; ok(x.s === 200 && f1, 'designer uploads a design picture', JSON.stringify(x.j));
  x = await call(A, 'POST', '/api/designs', { brand: 'Not a brand', kind: 'Flyer', title: 'Concert flyer', file_id: f1 }); ok(x.s === 400, 'unknown brand refused', x.s);
  x = await call(A, 'POST', '/api/designs', { brand: 'RichNation Music', kind: 'Flyer', title: 'December concert flyer', note: 'A4 and Instagram size', file_id: f1 }); const did = x.j?.id; ok(x.s === 200 && did, 'design sent for approval', JSON.stringify(x.j));
  x = await call(A, 'POST', '/api/designs', { brand: 'RichNation Music', kind: 'Flyer', title: 'Same file again', file_id: f1 }); ok(x.s === 400, 'the same file cannot be sent twice', x.s);
  x = await call(O, 'GET', '/api/admin/designs?status=pending'); ok(x.j.items?.some((d) => d.id === did && d.designer_name && d.mime === 'image/png'), 'Management see the design waiting', JSON.stringify(x.j.items?.[0]));
  x = await call(F, 'GET', '/api/admin/designs'); ok(x.s === 403, 'Finance cannot approve designs', x.s);
  x = await call(M, 'POST', `/api/admin/designs/${did}/review`, { decision: 'changes', note: '' }); ok(x.s === 400, 'asking for changes needs a comment', x.s);
  x = await call(M, 'POST', `/api/admin/designs/${did}/review`, { decision: 'changes', note: 'Make the date bigger and add the venue.' }); ok(x.s === 200 && x.j.status === 'changes', 'Admin asks for changes', JSON.stringify(x.j));
  x = await call(A, 'GET', `/api/designs/${did}`); ok(x.j.design.status === 'changes' && x.j.design.review_note.includes('venue') && !x.j.can_review, 'designer sees what to change');
  x = await call(M, 'POST', `/api/admin/designs/${did}/review`, { decision: 'approve' }); ok(x.s === 400, 'cannot approve before the new version comes', x.s);
  x = await up('flyer-v2.png'); const f2 = x.j.file.id;
  x = await call(A, 'POST', `/api/designs/${did}/versions`, { file_id: f2, note: 'Bigger date, venue added' }); ok(x.s === 200 && x.j.version === 2, 'designer sends version 2', JSON.stringify(x.j));
  x = await call(O, 'GET', `/api/designs/${did}`); ok(x.j.versions.length === 2 && x.j.versions[1].status === 'changes' && x.j.versions[0].status === 'pending' && x.j.can_review, 'both versions are kept', JSON.stringify(x.j.versions));
  x = await call(O, 'POST', `/api/admin/designs/${did}/review`, { decision: 'approve', note: 'Great work' }); ok(x.s === 200 && x.j.status === 'approved', 'Owner approves the design');
  x = await call(A, 'POST', `/api/designs/${did}/versions`, { file_id: f2 }); ok(x.s === 400, 'an approved design cannot be changed', x.s);
  x = await call(O, 'GET', '/api/admin/designs?status=approved&brand=' + encodeURIComponent('RichNation Music')); ok(x.j.items.some((d) => d.id === did) && x.j.designers.some((s) => s.approved >= 1), 'approved design is in the brand library and counts for the designer');
  x = await call(A, 'GET', `/api/files/${f2}/link`); ok(x.s === 200, 'designer can open their design file');
  x = await call(F, 'GET', `/api/designs/${did}`); ok(x.s === 404, 'other staff cannot see the design', x.s);
  x = await call(O, 'PUT', '/api/admin/design-brands', { brands: ['RichNation Music', 'RichNation Kids'] }); ok(x.s === 200, 'Management edit the brand list');
  x = await call(A, 'GET', '/api/designs'); ok(x.j.brands.includes('RichNation Kids'), 'designers see the new brand');
  x = await call(O, 'GET', '/api/admin/design-brands'); await call(O, 'PUT', '/api/admin/design-brands', { brands: x.j.defaults });
}
console.log('Video meetings');
{
  const ids = { [A]: (await call(A, 'GET', '/api/me')).j.user.id, [O]: (await call(O, 'GET', '/api/me')).j.user.id };
  const lagos = (minsFromNow) => new Date(Date.now() + (minsFromNow + 60) * 60000).toISOString().slice(0, 16); // Lagos = UTC+1
  let x = await call(T, 'POST', '/api/admin/meetings', { title: 'Not allowed', starts_at: lagos(60), audience: 'all' }); ok(x.s === 403, 'ordinary staff cannot book a meeting', x.s);
  x = await call(O, 'POST', '/api/admin/meetings', { title: 'Too late', starts_at: lagos(-60), audience: 'all' }); ok(x.s === 400, 'a time in the past is refused', x.s);
  x = await call(O, 'POST', '/api/admin/meetings', { title: 'General staff meeting', agenda: 'Targets for January', starts_at: lagos(30), duration_min: 45, audience: 'staff', staff_ids: [ids[A]] });
  ok(x.s === 200 && x.j.invited === 1, 'the Owner books a meeting for chosen staff', JSON.stringify(x.j));
  const mid = x.j.id;
  x = await call(A, 'GET', '/api/notifications'); ok((x.j.items || []).some((n) => n.title === 'Meeting: General staff meeting' && n.link === '#/meetings/' + mid), 'the invited person is notified', JSON.stringify((x.j.items || []).slice(0, 2)));
  x = await call(A, 'GET', '/api/meetings'); ok(x.j.items.some((m) => m.id === mid && m.status === 'scheduled'), 'the invited person sees it in Meetings');
  x = await call(A, 'GET', '/api/meetings/now'); ok(x.j.next?.id === mid, 'it shows as the next meeting today', JSON.stringify(x.j));
  x = await call(F, 'GET', `/api/meetings/${mid}`); ok(x.s === 404, 'someone not invited cannot open it', x.s);
  x = await call(A, 'POST', `/api/meetings/${mid}/join`); ok(x.s === 400 && /not started/.test(x.j.error), 'staff cannot join before it starts', JSON.stringify(x.j));
  x = await call(F, 'POST', `/api/admin/meetings/${mid}/start`); ok(x.s === 403, 'someone who is not a host cannot start it', x.s);
  x = await call(O, 'POST', `/api/admin/meetings/${mid}/start`); ok(x.s === 200, 'the Owner starts the meeting', JSON.stringify(x.j));
  x = await call(A, 'GET', '/api/notifications'); ok((x.j.items || []).some((n) => n.title === 'Meeting started: General staff meeting' && n.link === `#/meetings/${mid}/room`), 'staff are told it started, with a link to join', JSON.stringify((x.j.items || []).slice(0, 1)));
  x = await call(O, 'POST', `/api/meetings/${mid}/join`); ok(x.s === 200 && x.j.session_id && x.j.ice_servers?.length, 'the Owner joins', JSON.stringify(x.j));
  const oSess = x.j.session_id;
  x = await call(A, 'POST', `/api/meetings/${mid}/join`); ok(x.s === 200 && x.j.session_id, 'the invited person joins');
  const aSess = x.j.session_id;
  x = await call(F, 'POST', `/api/meetings/${mid}/join`); ok(x.s === 404, 'someone not invited cannot join', x.s);
  x = await call(A, 'POST', `/api/meetings/${mid}/publish`, { sdp: 'v=0 fake-offer-from-ada', tracks: [{ mid: '0', name: 'audio' }, { mid: '1', name: 'video' }] });
  ok(x.s === 200 && x.j.sdp === 'v=0 fake-answer', 'camera and microphone are sent to the meeting', JSON.stringify(x.j));
  ok((inbox.sfu || []).every((r) => r.auth === 'Bearer local-test-not-a-real-key'), 'the video service key is added by the server, never by the phone');
  x = await call(O, 'POST', `/api/meetings/${mid}/state`, { mic: true, cam: true });
  const ada = x.j.people?.find((p) => p.session_id === aSess);
  ok(x.s === 200 && ada && ada.tracks.join() === 'audio,video' && x.j.people.length === 2, 'everyone in the room is listed with what they send', JSON.stringify(x.j).slice(0, 300));
  x = await call(O, 'POST', `/api/meetings/${mid}/pull`, { tracks: [{ session_id: aSess, name: 'video' }, { session_id: aSess, name: 'audio' }] });
  ok(x.s === 200 && x.j.renegotiate && x.j.tracks.length === 2, 'the Owner receives Ada\'s video and sound', JSON.stringify(x.j));
  x = await call(O, 'POST', `/api/meetings/${mid}/renegotiate`, { sdp: 'v=0 fake-answer-from-owner' }); ok(x.s === 200, 'the connection is completed', x.s);
  x = await call(O, 'POST', `/api/meetings/${mid}/pull`, { tracks: [{ session_id: 'sessSomeoneElse1', name: 'video' }] }); ok(x.s === 200 && !x.j.tracks.length, 'video from outside this meeting cannot be received', JSON.stringify(x.j));
  x = await call(O, 'POST', `/api/meetings/${mid}/pull`, { tracks: [{ session_id: aSess, name: 'screen' }] }); ok(!x.j.tracks?.length, 'a track the person is not sending cannot be requested', JSON.stringify(x.j));
  x = await call(F, 'POST', `/api/meetings/${mid}/pull`, { tracks: [{ session_id: aSess, name: 'video' }] }); ok(x.s === 400 || x.s === 404, 'someone outside the meeting cannot receive anything', x.s);
  x = await call(F, 'POST', `/api/admin/meetings/${mid}/mute-all`); ok(x.s === 403, 'someone who is not a host cannot mute everyone', x.s);
  x = await call(O, 'POST', `/api/admin/meetings/${mid}/mute-all`); ok(x.s === 200, 'the host mutes everyone', x.s);
  x = await call(A, 'POST', `/api/meetings/${mid}/state`, { mic: false, cam: true }); ok(x.j.mute_seq === 1, 'staff phones are told to mute', JSON.stringify(x.j).slice(0, 120));
  x = await call(O, 'POST', `/api/meetings/${mid}/state`, { mic: true, cam: true }); ok(x.j.people.find((p) => p.session_id === aSess)?.mic === false, 'everyone sees Ada is muted');
  x = await call(F, 'POST', `/api/admin/meetings/${mid}/remove`, { staff_id: ids[O] }); ok(x.s === 403, 'someone who is not a host cannot remove anyone', x.s);
  x = await call(O, 'POST', `/api/admin/meetings/${mid}/remove`, { staff_id: ids[A] }); ok(x.s === 200, 'the host removes a person', JSON.stringify(x.j));
  x = await call(A, 'POST', `/api/meetings/${mid}/state`, { mic: true }); ok(x.j.removed === true, 'the removed person is told', JSON.stringify(x.j));
  x = await call(A, 'POST', `/api/meetings/${mid}/join`); ok(x.s === 403, 'a removed person cannot join again', x.s);
  x = await call(O, 'GET', `/api/admin/meetings/${mid}/attendance`);
  ok(x.s === 200 && x.j.came === 1 && x.j.invited === 1 && x.j.missed === 0 && x.j.items.find((r) => r.id === ids[A])?.removed === 1, 'attendance shows who came', JSON.stringify(x.j).slice(0, 300));
  x = await call(F, 'GET', `/api/admin/meetings/${mid}/attendance`); ok(x.s === 403, 'someone who is not a host cannot see attendance', x.s);
  x = await call(O, 'POST', `/api/admin/meetings/${mid}/end`); ok(x.s === 200, 'the host ends the meeting', x.s);
  x = await call(O, 'POST', `/api/meetings/${mid}/state`, {}); ok(x.j.gone === true, 'the room closes for everyone', JSON.stringify(x.j));
  x = await call(O, 'POST', `/api/admin/meetings/${mid}/cancel`); ok(x.s === 400, 'a finished meeting cannot be cancelled', x.s);
  // The 5-minute job sends a reminder 10 minutes before (once).
  x = await call(O, 'POST', '/api/admin/meetings', { title: 'Quick huddle', starts_at: lagos(8), audience: 'staff', staff_ids: [ids[A]] });
  ok(x.s === 200, 'a meeting in 8 minutes is booked', JSON.stringify(x.j));
  const huddle = x.j.id;
  let cr = await fetch(B + '/__scheduled?cron=' + encodeURIComponent('*/5 * * * *')); ok(cr.ok, 'the 5-minute job runs', cr.status);
  await fetch(B + '/__scheduled?cron=' + encodeURIComponent('*/5 * * * *'));
  x = await call(A, 'GET', '/api/notifications');
  const soon = (x.j.items || []).filter((n) => n.title === 'Meeting soon: Quick huddle');
  ok(soon.length === 1 && /Starts in about [78] minutes/.test(soon[0].body), 'staff get one reminder before the meeting', JSON.stringify(soon));
  await call(O, 'POST', `/api/admin/meetings/${huddle}/cancel`);
  x = await call(O, 'POST', '/api/admin/meetings', { title: 'Department check-in', starts_at: lagos(120), audience: 'all' });
  const m2 = x.j.id;
  ok(x.s === 200 && x.j.invited >= 3, 'a meeting for everyone invites all staff', JSON.stringify(x.j));
  x = await call(O, 'POST', `/api/admin/meetings/${m2}/cancel`); ok(x.s === 200, 'a booked meeting can be cancelled', x.s);
  x = await call(A, 'GET', '/api/notifications'); ok((x.j.items || []).some((n) => n.title === 'Meeting cancelled: Department check-in'), 'staff are told it was cancelled');
}

console.log('Clock-in office location');
{
  let x = await call(F, 'PUT', '/api/admin/office', { on: true, name: 'Test office', radius_m: 150, lat: 6.4281, lng: 3.4219 }); ok(x.s === 403, 'Finance cannot set the office location', x.s);
  x = await call(O, 'PUT', '/api/admin/office', { on: true, name: 'Test office', radius_m: 150 }); ok(x.s === 400, 'the check cannot be turned on without a location', x.s);
  x = await call(O, 'PUT', '/api/admin/office', { on: true, name: 'Test office', radius_m: 150, lat: 95, lng: 3.4 }); ok(x.s === 400, 'an impossible location is refused', x.s);
  x = await call(O, 'PUT', '/api/admin/office', { on: true, name: 'Test office', radius_m: 10, lat: 6.4281, lng: 3.4219 }); ok(x.s === 400, 'a distance under 30 m is refused', x.s);
  x = await call(O, 'PUT', '/api/admin/office', { on: true, name: 'Test office', radius_m: 150, lat: 6.4281, lng: 3.4219 }); ok(x.s === 200 && x.j.office.on, 'the Owner sets the office location and turns the check on', JSON.stringify(x.j));
  x = await call(F, 'GET', '/api/attendance'); ok(x.s === 200 && x.j.office?.on === true && x.j.office.lat === undefined, 'staff are told the check is on, without the office coordinates', JSON.stringify(x.j.office));
  // Finance clocks in about 60 m away (inside), then out about 2.2 km away with a note.
  x = await call(F, 'POST', '/api/attendance', { action: 'in', lat: 6.4286, lng: 3.4220, accuracy: 20 });
  ok(x.s === 200 && x.j.place?.checked && x.j.place.at_office === true && x.j.place.distance_m > 40 && x.j.place.distance_m < 80, 'clocking in inside the office reads "At office" with the distance', JSON.stringify(x.j));
  x = await call(F, 'POST', '/api/attendance', { action: 'out', lat: 6.4481, lng: 3.4219, accuracy: 15 });
  ok(x.s === 200 && x.j.place.at_office === false && x.j.place.distance_m > 2000 && x.j.place.distance_m < 2400, 'clocking out 2 km away reads "Away"', JSON.stringify(x.j));
  x = await call(F, 'POST', '/api/attendance/note', { which: 'out', note: 'Client visit in Ikoyi' }); ok(x.s === 200, 'a note can be added', x.s);
  x = await call(O, 'GET', '/api/admin/attendance');
  const row = x.j.items.find((r) => r.clock_in && r.clock_out_note === 'Client visit in Ikoyi');
  ok(row && row.clock_in_at_office === 1 && row.clock_out_at_office === 0 && !('clock_in_lat' in row), 'Management sees At office / Away, the distance and the note, never the coordinates', JSON.stringify(row).slice(0, 300));
  const kept = await call(O, 'GET', '/api/admin/office'); ok(kept.s === 200 && kept.j.radius_m === 150, 'the office setting is kept', JSON.stringify(kept.j));
  x = await call(O, 'PUT', '/api/admin/office', { on: false, name: 'Test office', radius_m: 150, lat: 6.4281, lng: 3.4219 }); ok(x.s === 200 && !x.j.office.on, 'the check can be turned off again', JSON.stringify(x.j));
}

console.log('Channels & company worth');
{
  let x = await call(F, 'GET', '/api/admin/channels'); ok(x.s === 403, 'Finance cannot open channels', x.s);
  x = await call(M, 'GET', '/api/admin/channels'); ok(x.s === 403 || x.s === 200, 'Management access follows the role', x.s);
  x = await call(O, 'POST', '/api/admin/channels', { platform: 'youtube', name: 'RichNation WBPT Podcast', url: 'youtube.com/@richnation', followers: '12,500', views: '1,200,000', posts: '310', currency: 'USD', revenue_month: '850.50', revenue_total: '9,400' });
  ok(x.s === 200 && x.j.id, 'the Owner adds the YouTube channel', JSON.stringify(x.j));
  const yt = x.j.id;
  x = await call(O, 'POST', '/api/admin/channels', { platform: 'youtube', name: 'richnation wbpt podcast', currency: 'NGN' }); ok(x.s === 400, 'the same channel cannot be added twice', x.s);
  x = await call(O, 'POST', '/api/admin/channels', { platform: 'tiktok', name: 'RichNation Stories', followers: '40000', views: '3000000', currency: 'NGN', revenue_month: '150,000' }); ok(x.s === 200, 'a TikTok channel in Naira', JSON.stringify(x.j));
  x = await call(O, 'POST', '/api/admin/channels', { platform: 'facebook', name: 'Bad', followers: '-5' }); ok(x.s === 400, 'negative numbers are refused', x.s);
  x = await call(O, 'POST', '/api/admin/channels', { platform: 'myspace', name: 'Bad' }); ok(x.s === 400, 'an unknown platform is refused', x.s);
  x = await call(O, 'PUT', `/api/admin/channels/${yt}`, { platform: 'youtube', name: 'RichNation WBPT Podcast', url: 'https://youtube.com/@richnation', followers: '13,000', views: '1,250,000', posts: '315', currency: 'USD', revenue_month: '900', revenue_total: '10,300' });
  ok(x.s === 200, 'the channel figures are updated', JSON.stringify(x.j));
  x = await call(O, 'POST', '/api/admin/company-worth', { amount: '250,000,000', currency: 'NGN', note: 'Channels, equipment and contracts' }); ok(x.s === 200, 'the company worth is entered', JSON.stringify(x.j));
  x = await call(O, 'POST', '/api/admin/company-worth', { amount: '0' }); ok(x.s === 400, 'a worth of 0 is refused', x.s);
  x = await call(O, 'GET', '/api/admin/channels');
  const c = x.j.channels?.find((r) => r.id === yt);
  ok(x.s === 200 && c.followers === 13000 && c.previous?.followers === 12500 && c.revenue_month_minor === 90000 && c.url === 'https://youtube.com/@richnation', 'the list shows the new figures and the previous ones', JSON.stringify(c).slice(0, 300));
  ok(x.j.totals.followers >= 53000 && x.j.totals.channels >= 2, 'totals add up the channels', JSON.stringify(x.j.totals));
  const usd = x.j.rates.USD;
  ok(usd ? c.revenue_month_kobo === Math.round(90000 * usd) : x.j.missing_rates.includes('USD'), 'dollar revenue is converted to Naira at the entered rate', JSON.stringify([usd, c.revenue_month_kobo, x.j.missing_rates]));
  ok(x.j.worth?.amount_minor === 25000000000 && x.j.worth.set_by_name, 'the latest company worth is shown with who set it', JSON.stringify(x.j.worth));
  x = await call(O, 'GET', `/api/admin/channels/${yt}/history`); ok(x.s === 200 && x.j.items.length === 2, 'each update is kept in the history', JSON.stringify(x.j).slice(0, 200));
  x = await call(T, 'GET', `/api/admin/channels/${yt}/history`); ok(x.s === 403, 'other staff cannot see channel history', x.s);
  x = await call(O, 'DELETE', `/api/admin/channels/${yt}`); ok(x.s === 200, 'a channel can be removed', x.s);
  x = await call(O, 'GET', '/api/admin/channels'); ok(!x.j.channels.some((r) => r.id === yt), 'the removed channel is gone');
}

console.log('Waiting-for-you counts');
{
  let x = await call(O, 'GET', '/api/admin/pending');
  ok(x.s === 200 && typeof x.j.counts.designs === 'number' && typeof x.j.counts.reports === 'number' && typeof x.j.total === 'number', 'the Owner gets a count for each item', JSON.stringify(x.j));
  const total = Object.values(x.j.counts).reduce((a, b) => a + b, 0);
  ok(x.j.total === total, 'the total adds up', x.j.total + ' vs ' + total);
  const d0 = x.j.counts.designs;
  const fd = new FormData(); fd.append('file', new Blob([PNG], { type: 'image/png' }), 'count.png'); fd.append('purpose', 'design');
  const fid = (await call(A, 'POST', '/api/files', fd)).j.file?.id;
  const nd = await call(A, 'POST', '/api/designs', { brand: 'RichNation Music', kind: 'Flyer', title: 'Count test', file_id: fid });
  x = await call(O, 'GET', '/api/admin/pending');
  ok(nd.s === 200 && x.j.counts.designs === d0 + 1, 'a new design adds one to "Designs to approve"', `${nd.s} ${d0} -> ${x.j.counts.designs}`);
  x = await call(A, 'GET', '/api/admin/pending'); ok(x.s === 200 && x.j.total === 0 && !Object.keys(x.j.counts).length, 'ordinary staff see no Management counts', JSON.stringify(x.j));
  x = await call(F, 'GET', '/api/admin/pending'); ok(x.s === 200 && 'payments' in x.j.counts && !('designs' in x.j.counts), 'Finance sees payment counts but not design counts', JSON.stringify(x.j.counts));
}

console.log('Remove money');
{
  // A throw-away staff member with money in both accounts.
  let x = await call(O, 'POST', '/api/admin/staff', { email: 'rm@test.local', full_name: 'Remo Money', role: 'staff', department_id: dept, date_joined: today, position_title: 'Sales Rep', temp_password: 'Welcome2026x', pay_type: 'fixed', salary_amount: '100000', salary_currency: 'NGN' });
  const rid = x.j?.id; ok(x.s === 200 && rid, 'test staff created', JSON.stringify(x.j));
  x = await call(O, 'POST', '/api/admin/payments', { category: 'bonus', period: 'Dec 2026', items: [{ staff_id: rid, amount: '30000' }] }); const rp = x.j.ids?.[0];
  x = await call(F, 'POST', `/api/admin/payments/${rp}/decide`, { approve: true }); ok(x.s === 200, 'test staff gets ₦30,000 in the Wallet');
  x = await call(O, 'PUT', `/api/admin/staff/${rid}`, { status: 'active' }); ok(x.s === 200, 'test staff made active', JSON.stringify(x.j));
  x = await call(F, 'POST', '/api/admin/salary/credit', { staff_ids: [rid] }); ok(x.s === 200, 'test staff gets the month’s salary in the Main account', JSON.stringify(x.j));
  x = await call(O, 'GET', `/api/admin/staff/${rid}/money`); ok(x.s === 200 && 'wallet_kobo' in x.j && 'salary_kobo' in x.j, 'Management see Wallet and Main account before removing', JSON.stringify(x.j));
  x = await call(F, 'GET', `/api/admin/staff/${rid}/money`); ok(x.s === 403, 'Finance cannot remove money', x.s);
  x = await call(O, 'POST', `/api/admin/staff/${rid}/remove-money`, { account: 'both', reason: 'short' }); ok(x.s === 400, 'a reason is required', x.s);
  x = await call(O, 'POST', `/api/admin/staff/${rid}/remove-money`, { account: 'both', reason: 'Theft of company goods from the store.' }, { 'x-test-auth-age': '600' }); ok(x.s === 401 && x.j.code === 'reauth_required', 'removing money asks for the password again', JSON.stringify(x.j));
  x = await call(O, 'GET', `/api/admin/staff/${rid}/money`); const before = x.j; ok(before.wallet_kobo === 3000000 && before.salary_kobo > 0, 'nothing was removed without the password', JSON.stringify(before));
  x = await call(O, 'POST', `/api/admin/staff/${rid}/remove-money`, { account: 'wallet', amount: '50000', reason: 'Money paid by mistake (overpayment).' }); ok(x.s === 400, 'cannot remove more than they have', x.s);
  x = await call(O, 'POST', `/api/admin/staff/${rid}/remove-money`, { account: 'wallet', amount: '10000', reason: 'Money paid by mistake (overpayment).' }); ok(x.s === 200 && x.j.wallet_kobo === 2000000, 'part of the Wallet removed', JSON.stringify(x.j));
  x = await call(M, 'POST', `/api/admin/staff/${rid}/remove-money`, { account: 'both', reason: 'Theft or loss of company money or goods.' }); ok(x.s === 200 && x.j.wallet_kobo === 0 && x.j.salary_kobo === 0 && x.j.removed.length === 2, 'Admin removes everything, leaving ₦0', JSON.stringify(x.j));
  x = await call(O, 'POST', `/api/admin/staff/${rid}/remove-money`, { account: 'both', reason: 'Theft or loss of company money or goods.' }); ok(x.s === 400, 'nothing left to remove', x.s);
  x = await call(O, 'GET', '/api/admin/audit?action=money.remove'); ok(JSON.stringify(x.j).includes('money.remove'), 'every removal is in the audit log');
  x = await call(O, 'DELETE', `/api/admin/staff/${rid}`, { confirm_name: 'Remo Money' }); ok(x.s === 200, 'with ₦0 left, the account can be deleted', JSON.stringify(x.j));
  x = await call(M, 'GET', `/api/admin/staff/${f.id}/money`); ok(x.s === 403, 'an Admin cannot remove money from another Management account (Owner only)', x.s);
}
console.log('Daily Word & Greetings');
{
  let x;
  x = await call(F, 'GET', '/api/admin/word'); ok(x.s === 403, 'Finance cannot manage the Daily Word', x.s);
  x = await call(O, 'GET', '/api/admin/word');
  ok(x.s === 200 && x.j.items.length >= 90 && x.j.items.some((i) => i.kind === 'birthday') && x.j.items.some((i) => i.kind === 'm3'), 'ready-made messages are loaded (verses, birthdays, milestones)', x.j.items?.length);
  ok(x.j.items.filter((i) => i.kind === 'daily').every((i) => i.ref && i.verse), 'every daily message has a Bible verse');
  // Special days and weekdays pick the right message.
  x = await call(O, 'POST', '/api/admin/word/run', { slot: 'morning', date: '2027-12-25' }); ok(x.s === 200 && x.j.broadcast?.kind === 'christmas', 'Christmas morning sends the Christmas message', JSON.stringify(x.j));
  const christmasTo = x.j.broadcast?.recipients;
  x = await call(O, 'POST', '/api/admin/word/run', { slot: 'morning', date: '2027-12-25' }); ok(x.s === 200 && x.j.broadcast === null, 'the same morning is never sent twice', JSON.stringify(x.j));
  x = await call(O, 'POST', '/api/admin/word/run', { slot: 'morning', date: '2027-03-28' }); ok(x.j.broadcast?.kind === 'easter', 'Easter Sunday is worked out (28 March 2027)', JSON.stringify(x.j));
  x = await call(O, 'POST', '/api/admin/word/run', { slot: 'morning', date: '2027-03-26' }); ok(x.j.broadcast?.kind === 'good_friday', 'Good Friday is two days before Easter', JSON.stringify(x.j));
  x = await call(O, 'POST', '/api/admin/word/run', { slot: 'morning', date: '2027-01-04' }); ok(x.j.broadcast?.kind === 'monday', 'Monday morning: new week message', JSON.stringify(x.j));
  x = await call(O, 'POST', '/api/admin/word/run', { slot: 'morning', date: '2027-01-06' }); ok(x.j.broadcast?.kind === 'wednesday', 'Wednesday morning: prayer and fasting', JSON.stringify(x.j));
  x = await call(O, 'POST', '/api/admin/word/run', { slot: 'morning', date: '2027-01-05' }); ok(x.j.broadcast?.kind === 'daily', 'Tuesday morning: Word for today', JSON.stringify(x.j));
  x = await call(O, 'POST', '/api/admin/word/run', { slot: 'morning', date: '2027-01-09' }); ok(x.j.broadcast === null, 'nothing on Saturday morning', JSON.stringify(x.j));
  x = await call(O, 'POST', '/api/admin/word/run', { slot: 'evening', date: '2027-01-09' }); ok(x.j.broadcast?.kind === 'saturday', 'Saturday evening: Sunday reminder', JSON.stringify(x.j));
  x = await call(O, 'POST', '/api/admin/word/run', { slot: 'evening', date: '2027-01-08' }); ok(x.j.broadcast?.kind === 'friday', 'Friday evening: weekend greeting', JSON.stringify(x.j));
  x = await call(O, 'POST', '/api/admin/word/run', { slot: 'evening', date: '2027-12-31' }); ok(x.j.broadcast?.kind === 'newyear_eve', 'New Year’s Eve: crossover message', JSON.stringify(x.j));
  x = await call(M, 'POST', '/api/admin/word/run', { slot: 'morning' }); ok(x.s === 403, 'only the Owner can run the job by hand', x.s);
  ok(christmasTo > 0, 'messages go to every active staff member', christmasTo);
  x = await call(A, 'GET', '/api/notifications'); const notes = x.j.items || x.j.notifications || [];
  ok(notes.some((n) => /Merry Christmas, Ada/.test(n.title) && /Luke 2:11/.test(n.body)), 'staff get it by name, with the verse', JSON.stringify(notes.slice(0, 2)));
  x = await call(A, 'GET', '/api/word/today'); ok(x.s === 200 && x.j.word && !/everyone/.test(x.j.word.title) && /Good News Bible/.test(x.j.notice), 'the dashboard shows the latest Daily Word', JSON.stringify(x.j));
  x = await call(A, 'GET', '/api/celebrations'); ok(x.s === 200 && x.j.word, 'the dashboard card comes with the celebrations', JSON.stringify(x.j).slice(0, 200));
  // Management edit the library.
  x = await call(F, 'POST', '/api/admin/word/items', { kind: 'daily', title: 'Hi', body: 'xxxxxxxxxxxx' }); ok(x.s === 403, 'Finance cannot add messages', x.s);
  x = await call(O, 'POST', '/api/admin/word/items', { kind: 'monday', title: 'Test new week', body: 'Good morning {name}, a test.', ref: 'Psalm 23:1' }); ok(x.s === 400, 'a reference needs its verse', x.s);
  x = await call(M, 'POST', '/api/admin/word/items', { kind: 'monday', title: 'Test new week {name}', body: 'Good morning {name}, a test message.', ref: 'Psalm 23:1', verse: 'The LORD is my shepherd; I have everything I need.' });
  const wid = x.j.id; ok(x.s === 200 && wid, 'an Admin adds a message', JSON.stringify(x.j));
  x = await call(O, 'PUT', `/api/admin/word/items/${wid}`, { status: 'off' }); ok(x.s === 200, 'a message can be switched off');
  x = await call(O, 'PUT', `/api/admin/word/items/${wid}`, { title: 'Edited new week' }); ok(x.s === 200, 'a message can be edited');
  x = await call(O, 'DELETE', `/api/admin/word/items/${wid}`); ok(x.s === 200, 'a message can be deleted');
  x = await call(O, 'POST', '/api/admin/word/send', { kind: 'sunday' }); ok(x.s === 200 && x.j.recipients > 0, 'Send now sends to everyone', JSON.stringify(x.j));
  x = await call(O, 'POST', '/api/admin/word/send', { kind: 'birthday' }); ok(x.s === 400, 'personal messages cannot be broadcast', x.s);
  x = await call(O, 'PUT', '/api/admin/word/settings', { daily: false }); ok(x.s === 200 && x.j.settings.daily === false && x.j.settings.monday === true, 'settings can be switched off one by one');
  x = await call(O, 'POST', '/api/admin/word/run', { slot: 'morning', date: '2027-01-07' }); ok(x.j.broadcast === null, 'a switched-off message type is not sent', JSON.stringify(x.j));
  await call(O, 'PUT', '/api/admin/word/settings', { daily: true });
  // Birthdays and work milestones.
  const bday = '2031-' + goodProfile.date_of_birth.slice(5); // a year that is not today's, so the real birthday test later still works
  x = await call(O, 'POST', '/api/admin/word/run', { slot: 'morning', date: bday }); ok(x.s === 200 && x.j.personal.some((p) => p.kind === 'birthday'), 'the system sends birthdays at 6 am by itself', JSON.stringify(x.j));
  x = await call(A, 'GET', '/api/notifications'); ok((x.j.items || x.j.notifications || []).some((n) => /birthday, Ada|day, Ada/.test(n.title)), 'Ada gets her birthday message', '');
  x = await call(O, 'GET', '/api/notifications'); ok((x.j.items || x.j.notifications || []).some((n) => /birthday 🎂/.test(n.title) && /Ada/.test(n.title)), 'colleagues are told it is her birthday');
  x = await call(O, 'POST', '/api/admin/word/run', { slot: 'morning', date: bday }); ok(!x.j.personal?.length, 'a birthday is only sent once');
  x = await call(O, 'POST', '/api/admin/staff', { email: 'ms@test.local', full_name: 'Mile Stone', role: 'staff', department_id: dept, date_joined: '2026-11-30', position_title: 'Cashier', temp_password: 'Welcome2026x', pay_type: 'fixed', salary_amount: '100000', salary_currency: 'NGN' });
  const msid = x.j.id; ok(x.s === 200 && msid, 'a newer staff member is added', JSON.stringify(x.j));
  x = await call(O, 'PUT', `/api/admin/staff/${msid}`, { status: 'active' }); ok(x.s === 200, 'and made active', JSON.stringify(x.j));
  x = await call(O, 'POST', '/api/admin/word/run', { slot: 'morning', date: '2026-12-07' }); ok(x.j.personal?.some((p) => p.id === msid && p.kind === 'm1w'), 'one week at the company', JSON.stringify(x.j));
  x = await call(O, 'POST', '/api/admin/word/run', { slot: 'morning', date: '2027-02-28' }); ok(x.j.personal?.some((p) => p.id === msid && p.kind === 'm3'), 'three months (joined 30th, short February counts on the 28th)', JSON.stringify(x.j));
  x = await call(O, 'POST', '/api/admin/word/run', { slot: 'morning', date: '2027-11-30' }); ok(x.j.personal?.some((p) => p.id === msid && p.kind === 'anniversary'), 'one full year', JSON.stringify(x.j));
  x = await call(O, 'GET', '/api/admin/word'); ok(x.j.log.length > 0 && x.j.log.some((l) => l.kind === 'christmas'), 'Management see what was sent');
  // The RichNation General group gets the broadcast too.
  x = await call(A, 'GET', '/api/chat'); const gen = (x.j.items || x.j.conversations || []).find((c) => c.kind === 'general');
  if (gen) { x = await call(A, 'GET', `/api/chat/${gen.id}/messages`); const posts = (x.j.items || x.j.messages || []).filter((m) => m.as_company);
    ok(posts.length && posts.every((m) => m.sender_name === 'RichNation Global Ltd' && !m.sender_photo && !/Automatic message/.test(m.body)), 'the Daily Word is posted in the General group from RichNation Global Ltd, with no extra note', JSON.stringify(posts[0])); }
  x = await call(O, 'POST', '/api/admin/word/send', { kind: 'friday' }); ok(x.s === 200 && typeof x.j.phones === 'number', 'Management see how many phones got it', JSON.stringify(x.j));
  x = await call(O, 'GET', '/api/admin/salaries'); ok(x.s === 200 && x.j.items.every((s) => 'view_currency' in s && 'currency_chosen' in s), 'Management see which currency each staff member chose');
  await call(O, 'DELETE', `/api/admin/staff/${msid}`, {});
}

console.log('General group and Chat monitor');
{
  r = await call(A, 'GET', '/api/chat'); const gen = r.j.items.find((x) => x.kind === 'general');
  ok(gen && gen.title === 'RichNation General' && !gen.admin_only_post, 'every staff member is in the RichNation General group', JSON.stringify(r.j.items.map((x) => x.kind)));
  r = await call(A, 'POST', `/api/chat/${gen.id}/messages`, { body: 'Good morning everyone' }); ok(r.s === 200, 'staff can chat in the General group', JSON.stringify(r.j));
  r = await call(M, 'GET', `/api/chat/${gen.id}/messages`); ok(r.j?.items?.some((x) => x.body === 'Good morning everyone'), 'other staff see General group messages');
  const first = (await call(O, 'GET', `/api/admin/chats/${cid}`)).j;
  ok(first.conversation?.kind === 'direct' && first.people?.length === 2, 'Owner opens a private chat in Chat monitor', JSON.stringify(first).slice(0, 300));
  const del = first.items?.find((x) => x.body === 'Hello manager');
  ok(del && del.deleted_at && del.deleted_by_sender && del.deleted_by_name, 'Chat monitor shows a deleted message and who deleted it', JSON.stringify(del));
  r = await call(O, 'GET', '/api/admin/chats?kind=direct'); ok(r.j.items?.some((x) => x.id === cid && x.title.includes('&')), 'private chats listed with both names', JSON.stringify(r.j.items?.[0]));
  r = await call(O, 'GET', '/api/admin/chats?kind=deleted'); ok(r.j.items?.some((x) => x.id === cid && x.deleted >= 1), 'chats with deleted messages listed');
  r = await call(O, 'GET', '/api/admin/chats?kind=groups'); ok(r.j.items?.some((x) => x.kind === 'general'), 'groups listed in Chat monitor');
  r = await call(F, 'GET', '/api/admin/chats'); ok(r.s === 403, 'Finance cannot open Chat monitor', r.s);
  r = await call(M, 'GET', `/api/admin/chats/${cid}`); ok(r.s === 403, 'an Admin cannot read private chats (Owner only)', r.s);
  r = await call(O, 'GET', `/api/admin/chats/${cid}`, undefined, { 'x-test-auth-age': '900' }); ok(r.s === 401 && r.j.code === 'reauth_required', 'the Owner must confirm the password before reading chats', JSON.stringify(r.j));
  r = await call(O, 'POST', `/api/admin/chats/${cid}/messages/${del.id}/purge`, {}, { 'x-pin': '' }); ok(r.s === 428, 'delete for good needs the PIN', r.s);
  r = await call(O, 'POST', `/api/admin/chats/${cid}/messages/${del.id}/purge`, {}); ok(r.s === 200, 'Owner deletes a message for good', JSON.stringify(r.j));
  r = await call(O, 'GET', `/api/admin/chats/${cid}`); const p = r.j.items.find((x) => x.id === del.id);
  ok(p.purged_at && p.body === '' && !p.file_id && p.purged_by_name, 'the text is wiped for good, with who did it', JSON.stringify(p));
  r = await call(O, 'POST', `/api/admin/chats/${cid}/messages/${del.id}/purge`, {}); ok(r.s === 404, 'cannot delete for good twice', r.s);
  r = await call(M, 'GET', `/api/chat/${cid}/messages`); ok(r.j.items.find((x) => x.id === del.id)?.deleted_at, 'staff still see “Message deleted”');
  r = await call(O, 'GET', '/api/admin/audit?action=chat.purge'); ok(r.s === 200 && JSON.stringify(r.j).includes('chat.purge'), 'delete for good is in the audit log', r.s);
}
console.log('Chat look');
r = await call(A, 'GET', '/api/me'); ok(r.j.chat_look?.company?.accent === '#FD5A02' && r.j.chat_look.mine === null, 'default chat look is RichNation orange');
r = await call(A, 'PUT', '/api/chat/look', { accent: '#2563eb', wallpaper: 'ocean', bubble: 'glass', anim: 'drop', text: 'lg', sound: false }); ok(r.s === 200 && r.j.mine.accent === '#2563EB', 'staff choose their own chat colour and wallpaper', JSON.stringify(r.j));
r = await call(A, 'PUT', '/api/chat/look', { accent: 'red; background:url(x)' }); ok(r.s === 400, 'bad colour refused', r.s);
r = await call(A, 'PUT', '/api/chat/look', { wallpaper: 'file:999999' }); ok(r.s === 400, 'unknown wallpaper picture refused', r.s);
{
  const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
  const fd = new FormData(); fd.append('file', new Blob([png], { type: 'image/png' }), 'wall.png'); fd.append('purpose', 'wallpaper');
  r = await call(A, 'POST', '/api/files', fd); const wid = r.j?.file?.id; ok(r.s === 200 && wid, 'upload a wallpaper picture', JSON.stringify(r.j));
  r = await call(A, 'PUT', '/api/chat/look', { wallpaper: 'file:' + wid }); ok(r.s === 200 && r.j.mine.wallpaper === 'file:' + wid, 'own picture as chat wallpaper'); ok(r.j?.mine?.accent === '#2563EB', 'saving one choice keeps the others', JSON.stringify(r.j));
  r = await call(M, 'PUT', '/api/chat/look', { wallpaper: 'file:' + wid }); ok(r.s === 400, 'cannot use someone else’s uploaded picture', r.s);
}
r = await call(A, 'PUT', '/api/admin/chat-look', { accent: '#000000' }); ok(r.s === 403, 'staff cannot change the company chat look', r.s);
r = await call(O, 'PUT', '/api/admin/chat-look', { accent: '#16a34a', wallpaper: 'doodle', allow_personal: false }); ok(r.s === 200 && r.j.company.accent === '#16A34A', 'management sets the company chat look');
r = await call(A, 'PUT', '/api/chat/look', { accent: '#2563eb' }); ok(r.s === 403, 'personal look locked when management says so', r.s);
r = await call(A, 'GET', '/api/me'); ok(r.j.chat_look.company.wallpaper === 'doodle' && r.j.chat_look.company.allow_personal === false, 'everyone gets the company look');
await call(O, 'PUT', '/api/admin/chat-look', { accent: '#FD5A02', wallpaper: 'richnation', allow_personal: true });
r = await call(O, 'POST', '/api/admin/announcements', { title: 'Year-end party', body: 'Join us on Friday at 5pm.' }); ok(r.s === 200, 'announcement');
r = await call(A, 'POST', '/api/tickets', { category: 'Salary / Wallet', subject: 'Question', body: 'When is salary paid?' }); ok(r.s === 200, 'ticket created', JSON.stringify(r.j));
r = await call(F, 'GET', '/api/tickets?all=1'); ok(r.j.items.length >= 1, 'finance sees wallet ticket');
r = await call(A, 'POST', '/api/suggestions', { category: 'Suggestion', body: 'Please add a water dispenser on floor 2.' }); ok(r.s === 200, 'anonymous suggestion', JSON.stringify(r.j));
r = await call(O, 'GET', '/api/admin/suggestions'); ok(r.j.items.length && !('staff_id' in r.j.items[0]), 'suggestion stores no sender');
r = await call(A, 'POST', '/api/feedback', { topic: 'portal', rating: 5, body: 'Easy to use portal.' }); ok(r.s === 200, 'review left');
r = await call(A, 'POST', '/api/assistant', { message: 'How do I withdraw money?' }); ok(r.s === 200 && (r.j.reply || r.j.answer), 'assistant answers (FAQ): ' + String(r.j?.reply || r.j?.answer || JSON.stringify(r.j)).slice(0, 80));
r = await call(A, 'POST', '/api/assistant', { message: 'Help me plan my day' }); ok(r.s === 200 && /plan for your day, Ada/.test(r.j.reply) && /daily report/.test(r.j.reply) && !/Support › New ticket/.test(r.j.reply), 'the assistant plans the day from her own tasks', r.j.reply?.slice(0, 120));
r = await call(A, 'POST', '/api/assistant', { message: 'How can I improve my work?' }); ok(r.s === 200 && /grow in your work/.test(r.j.reply), 'the assistant gives tips to improve work', r.j.reply?.slice(0, 120));

console.log('Files');
const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
let fd = new FormData(); fd.append('file', new Blob([png], { type: 'image/png' }), 'x.png'); fd.append('purpose', 'report');
r = await call(A, 'POST', '/api/files', fd); ok(r.s === 200 && r.j.file?.id, 'upload PNG', JSON.stringify(r.j)); const fid = r.j.file?.id;
fd = new FormData(); fd.append('file', new Blob(['<html><script>alert(1)</script>'], { type: 'image/png' }), 'evil.png'); fd.append('purpose', 'report');
r = await call(A, 'POST', '/api/files', fd); ok(r.s === 401 && r.j.code === 'mfa_required' && /virus|program/.test(r.j.error), 'a file hiding a script is blocked and locks the account', JSON.stringify(r.j));
r = await call(A, 'GET', '/api/dashboard'); ok(r.s === 401 && /dangerous|program|virus/.test(r.j.error) && /new password/.test(r.j.error), 'locked on every page, with the reason and what to do', JSON.stringify(r.j));
r = await call(O, 'GET', '/api/notifications'); ok((r.j.items || r.j).some((x) => x.title === 'Account locked automatically'), 'management are alerted');
r = await call(A, 'POST', '/api/mfa/verify', { code: await code(A) }); ok(r.s === 200, 'the authenticator code unlocks', r.s);
r = await call(A, 'GET', '/api/dashboard'); ok(r.s === 428 && r.j.code === 'password_change_required', 'then a new password is required', r.j.code);
await call(A, 'POST', '/api/me/password-changed');
r = await call(A, 'GET', '/api/dashboard'); ok(r.s === 200, 'back in after the new password', r.s);
fd = new FormData(); fd.append('file', new Blob([Uint8Array.from([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0])], { type: 'image/png' }), 'photo.png'); fd.append('purpose', 'report');
r = await call(O, 'POST', '/api/files', fd); ok(r.s === 400 || r.s === 401, 'a program file is blocked for the Super Admin too', r.s);
r = await call(O, 'GET', '/api/dashboard'); ok(r.s === 200, 'the Super Admin is alerted, not locked', r.s);
r = await call(A, 'GET', `/api/files/${fid}/link`); ok(r.j?.url?.includes('sig='), 'signed link');
let raw = await fetch(B + r.j.url); ok(raw.status === 200 && raw.headers.get('content-type') === 'image/png', 'signed link serves file');
raw = await fetch(B + r.j.url.replace(/sig=[^&]+/, 'sig=AAAA')); ok(raw.status === 403, 'tampered signature refused', raw.status);
r = await call(F, 'GET', `/api/files/${fid}/link`); ok(r.s === 403 || r.s === 404, 'other staff cannot get file link', r.s);

console.log('Admin & security');
r = await call(O, 'GET', '/api/admin/overview'); ok(r.s === 200 && r.j.staff >= 3, 'overview: ' + JSON.stringify(r.j));
r = await call(O, 'PUT', '/api/admin/settings', { min_withdrawal_kobo: '9000000', message: 'Changed for testing.' }); ok(r.j?.settings?.min_withdrawal_kobo === '9000000', 'settings saved');
r = await call(O, 'PUT', '/api/admin/settings', { min_withdrawal_kobo: '1; DROP TABLE x' }); ok(r.s === 400, 'bad setting refused');
r = await call(M, 'GET', '/api/admin/settings'); ok(r.s === 403, 'only super admin edits settings', r.s);
r = await call(O, 'GET', '/api/admin/audit'); ok(r.j.items.length > 10, 'audit log entries: ' + r.j.items.length);
r = await call(O, 'GET', '/api/admin/policy/acceptance'); ok(r.s === 200, 'acceptance report');
r = await call(O, 'GET', '/api/me', undefined, { origin: 'https://evil.example' }); ok(r.s === 403, 'foreign origin blocked', r.s);
r = await call(A, 'PUT', '/api/admin/staff/' + a.id, { role: 'super_admin' }); ok(r.s === 403, 'staff cannot promote self', r.s);
r = await call(O, 'PUT', '/api/admin/staff/' + a.id, { status: 'suspended' }); ok(r.s === 200, 'suspend staff', JSON.stringify(r.j));
r = await call(A, 'GET', '/api/me'); ok(r.s === 403 || r.s === 401, 'suspended staff locked out', r.s);
r = await call(O, 'PUT', '/api/admin/staff/' + a.id, { status: 'active' }); ok(r.s === 200, 'reactivate');
const page = await fetch(B + '/'); ok(page.status === 200 && page.headers.get('content-security-policy'), 'index served with CSP header');
const js = await fetch(B + '/js/pages-admin.js'); ok(js.status === 200, 'admin page script served');

console.log('Phone notifications');
r = await call(A, 'GET', '/api/push/config'); ok(r.j.enabled && r.j.public_key?.length > 80, 'notification keys configured', JSON.stringify(r.j));
const VAPID_PUB = r.j.public_key;
const phone = newBrowser();
r = await call(A, 'POST', '/api/push/subscribe', { endpoint: 'https://evil.example/collect', keys: phone.keys }); ok(r.s === 400, 'unknown notification service refused', r.s);
r = await call(A, 'POST', '/api/push/subscribe', { endpoint: 'http://127.0.0.1:8790/push/ada', keys: phone.keys, device: 'Test phone' }); ok(r.s === 200, 'phone registered', JSON.stringify(r.j));
inbox.push.length = 0;
r = await call(A, 'POST', '/api/push/test'); ok(r.j.sent >= 1 && r.j.problem === '', 'the test notification reports no problem', JSON.stringify(r.j)); await wait(800);
{ const hz = await fetch(B + '/api/health').then((x) => x.json()); ok(hz.push_ready === true, 'health check: the notification keys match', JSON.stringify(hz)); }
let got = inbox.push.find((x) => x.path === '/push/ada');
ok(got && got.headers['content-encoding'] === 'aes128gcm', 'push delivered encrypted');
ok(got && checkVapid(got.headers.authorization, VAPID_PUB), 'push signed with the portal key');
let msg = got && decrypt(phone, got.body); ok(msg?.title === 'Notifications are on', 'phone can decrypt the push', JSON.stringify(msg));
r = await call(O, 'POST', '/api/push/subscribe', { endpoint: 'http://127.0.0.1:8790/push/ada', keys: phone.keys, device: 'Same phone, Management app' }); ok(r.s === 200, 'the same phone also registered for a second account', r.s);
inbox.push.length = 0; await call(A, 'POST', '/api/push/test'); await call(O, 'POST', '/api/push/test'); await wait(800);
ok(inbox.push.filter((x) => x.path === '/push/ada').length === 2, 'one phone gets notifications for both accounts', inbox.push.length);
await call(O, 'POST', '/api/push/unsubscribe', { endpoint: 'http://127.0.0.1:8790/push/ada' });
inbox.push.length = 0; await call(A, 'POST', '/api/push/test'); await wait(800); ok(inbox.push.some((x) => x.path === '/push/ada'), 'signing out one account keeps the other’s notifications');
const oldPhone = newBrowser();
r = await call(F, 'POST', '/api/push/subscribe', { endpoint: 'http://127.0.0.1:8790/push/gone', keys: oldPhone.keys });
await call(F, 'POST', '/api/push/test'); await wait(800);
r = await call(F, 'POST', '/api/push/test'); await wait(500);
ok(inbox.push.filter((x) => x.path === '/push/gone').length === 1, 'dead device removed after first failure');

console.log('Messages from management');
inbox.push.length = 0; inbox.email.length = 0;
r = await call(A, 'POST', '/api/admin/messages', { kind: 'message', title: 'Hello', body: 'Hi', audience: 'all' }); ok(r.s === 403, 'staff cannot send management messages', r.s);
r = await call(O, 'POST', '/api/admin/messages', { kind: 'instruction', title: 'Update your profile', body: 'Please fill every section of your profile.', audience: 'staff', staff_ids: [a.id], due_date: '2099-01-31', delivery: 'both' });
ok(r.s === 200 && r.j.recipients === 1, 'instruction sent to one staff member', JSON.stringify(r.j)); const d1 = r.j.id;
await wait(1000);
msg = inbox.push.find((x) => x.path === '/push/ada'); msg = msg && decrypt(phone, msg.body);
ok(msg?.title?.startsWith('Instruction from') && msg.link === '#/inbox/' + d1, 'instruction arrives on the phone', JSON.stringify(msg));
const mail = inbox.email.find((e) => e.to[0] === A);
ok(mail && mail.subject === '[Action needed] Update your profile' && mail.html.includes('logo-email.png') && mail.html.includes('2099-01-31'), 'branded email sent to the staff email', JSON.stringify(mail?.subject));
ok(!inbox.email.some((e) => e.to[0] === F), 'email only to the chosen staff');
ok(mail && !mail.html.includes('<script'), 'email text is escaped');
r = await call(A, 'GET', '/api/inbox?unread=1'); ok(r.j.items.length === 1 && r.j.items[0].title === 'Update your profile', 'staff sees it as a pop-up');
r = await call(F, 'GET', '/api/inbox'); ok(!r.j.items.some((x) => x.id === d1), 'other staff do not see it');
r = await call(A, 'POST', `/api/inbox/${d1}/done`, { note: 'Profile completed.' }); ok(r.s === 200, 'staff marks instruction done');
r = await call(A, 'GET', '/api/inbox?unread=1'); ok(r.j.items.length === 0, 'no pop-up after it is done');
r = await call(O, 'GET', '/api/admin/messages/' + d1); ok(r.j.recipients[0].done_at && r.j.recipients[0].note === 'Profile completed.', 'management sees who completed it');
r = await call(O, 'POST', '/api/admin/messages', { kind: 'message', title: 'Team update', body: 'Great work this week.', audience: 'all', delivery: 'portal' });
ok(r.s === 200 && r.j.recipients >= 3 && !r.j.emailing, 'message to everyone (portal only)', JSON.stringify(r.j));
r = await call(O, 'GET', '/api/admin/messages'); ok(r.j.items.filter((x) => x.title !== 'Meeting on Friday').length === 2 && r.j.items.some((x) => x.done_count === 1), 'message list with read / done counts');
r = await call(A, 'POST', '/api/assistant', { message: 'Do I have any message from management?' }); ok(r.s === 200 && /Team update|Update your profile/.test(r.j.reply), 'assistant knows the latest message', r.j.reply);
r = await call(A, 'POST', '/api/assistant', { message: 'Can you help me with my girlfriend?' }); ok(/work and business only/.test(r.j.reply) && /\?\s*$/.test(r.j.reply), 'assistant declines relationship topics');
r = await call(A, 'POST', '/api/assistant', { message: 'How do I withdraw?' }); ok(/other question/.test(r.j.reply), 'assistant always offers another question');
inbox.email.length = 0;
r = await call(O, 'POST', '/api/admin/announcements', { title: 'Office closed Friday', body: 'The office will be closed on Friday for the holiday.', send_email: true });
await wait(800); ok(r.s === 200 && inbox.email.length >= 2 && inbox.email[0].subject.startsWith('Announcement:'), 'announcement also emailed', inbox.email.length);

console.log('Writing suggestions');
r = await call(O, 'POST', '/api/admin/suggest', { kind: 'job_description', title: 'Sales Executive' }); ok(r.j.text?.includes('Main duties') && /customers/i.test(r.j.text), 'job description suggested from title');
r = await call(O, 'POST', '/api/admin/suggest', { kind: 'job_description', title: 'Content Creator', name: 'Mary Okon' }); ok(/^Welcome to RichNation Global Ltd, Mary!/.test(r.j.text) && /Mary is a Content Creator at RichNation Global Ltd. Mary creates/.test(r.j.text) && /YouTube/.test(r.j.text), 'the suggestion welcomes the person by name and says what they do', r.j.text?.slice(0, 200));
r = await call(O, 'POST', '/api/admin/suggest', { kind: 'instruction' }); ok(r.j.ideas?.length >= 3, 'ideas always available');
r = await call(A, 'POST', '/api/admin/suggest', { kind: 'message' }); ok(r.s === 403, 'staff cannot use management suggestions', r.s);
r = await call(O, 'GET', '/api/admin/job-titles'); ok(r.j.items.length >= 1, 'saved job titles listed');

console.log('Password copy (company policy)');
r = await call(O, 'GET', `/api/admin/staff/${a.id}/password`); ok(r.j.password === 'Welcome2026x', 'Super Admin sees current password (temporary one)', JSON.stringify(r.j));
r = await call(A, 'POST', '/api/me/password-sync', { password: 'AdaNewPass2027' }); ok(r.j.changed === true, 'new password saved after change');
r = await call(M, 'GET', `/api/admin/staff/${a.id}/password`); ok(r.j.password === 'AdaNewPass2027', 'Management sees the changed password');
r = await call(F, 'GET', `/api/admin/staff/${a.id}/password`); ok(r.s === 403, 'Finance cannot view passwords', r.s);
r = await call(M, 'GET', `/api/admin/staff/1/password`); ok(r.s === 403, 'nobody can view the Super Admin password', r.s);
r = await call(O, 'GET', '/api/admin/audit'); ok(r.j.items.some((x) => x.action === 'staff.password_viewed'), 'every password view is logged');
await call(A, 'POST', '/api/push/unsubscribe', { endpoint: 'http://127.0.0.1:8790/push/ada' });
inbox.push.length = 0; await call(A, 'POST', '/api/push/test'); await wait(500); ok(inbox.push.length === 0, 'logged-out device gets no more notifications');
console.log('Who approves money');
r = await call(M, 'GET', '/api/admin/approval-rules'); ok(r.s === 403, 'only the Super Admin sees the approval rules', r.s);
r = await call(O, 'GET', '/api/admin/approval-rules'); ok(r.j.rules.roles.includes('finance') && r.j.rules.payment_approvals === 1, 'default: Super Admin and Finance, one approval');
r = await call(M, 'GET', '/api/me'); ok(r.j.can_approve_money === false, 'admin is not an approver by default');
r = await call(O, 'PUT', '/api/admin/approval-rules', { who: 'roles', roles: ['finance'], people: [], payment_approvals: 3, withdrawal_approvals: 1, big_withdrawal_approvals: 2 }); ok(r.s === 400 && /approve/.test(r.j.error || r.j.message || ''), 'cannot ask for more approvals than there are approvers', JSON.stringify(r.j));
r = await call(O, 'PUT', '/api/admin/approval-rules', { who: 'roles', roles: ['finance'], people: [m.id], payment_approvals: 2, withdrawal_approvals: 1, big_withdrawal_approvals: 2 }); ok(r.s === 200 && r.j.rules.roles.includes('super_admin') && r.j.rules.people[0] === m.id, 'owner adds a named approver and asks for two approvals', JSON.stringify(r.j));
r = await call(M, 'GET', '/api/me'); ok(r.j.can_approve_money === true, 'the named person can now approve');
r = await call(F, 'POST', '/api/admin/payments', { category: 'bonus', period: 'Dec 2026', items: [{ staff_id: a.id, amount: '5000' }] }); const p2 = r.j.ids?.[0]; ok(p2, 'finance enters a payment');
r = await call(M, 'POST', `/api/admin/payments/${p2}/decide`, { approve: true }); ok(r.s === 200 && r.j.status === 'pending' && r.j.approvals === 1 && r.j.needed === 2, 'first approval recorded, payment still waiting', JSON.stringify(r.j));
r = await call(M, 'POST', `/api/admin/payments/${p2}/decide`, { approve: true }); ok(r.s === 400, 'the same person cannot approve twice', r.s);
const before = (await call(A, 'GET', '/api/wallet')).j.balance_kobo;
r = await call(O, 'POST', `/api/admin/payments/${p2}/decide`, { approve: true }); ok(r.s === 200 && r.j.status === 'approved', 'second approval lands the money', JSON.stringify(r.j));
r = await call(A, 'GET', '/api/wallet'); ok(r.j.balance_kobo === before + 500000, 'wallet credited once', `${before} → ${r.j.balance_kobo}`);
r = await call(O, 'PUT', '/api/admin/approval-rules', { who: 'owner_only' }); ok(r.s === 200 && r.j.rules.who === 'owner_only', 'owner sets “only me”');
r = await call(F, 'GET', '/api/admin/withdrawals'); ok(r.s === 403, 'finance can no longer approve when it is owner only', r.s);
r = await call(O, 'POST', '/api/admin/payments', { category: 'bonus', period: 'Dec 2026', items: [{ staff_id: a.id, amount: '1000' }] }); const p3 = r.j.ids?.[0];
r = await call(O, 'POST', `/api/admin/payments/${p3}/decide`, { approve: true }); ok(r.s === 200 && r.j.status === 'approved', 'with “only me”, the owner approves their own entry', JSON.stringify(r.j));
await call(O, 'PUT', '/api/admin/approval-rules', { who: 'roles', roles: ['super_admin', 'finance'], people: [], payment_approvals: 1, withdrawal_approvals: 1, big_withdrawal_approvals: 2 });

console.log('Positions');
r = await call(O, 'POST', '/api/admin/positions', { title: 'Temporary Role', department_id: dept, job_description: 'Short-term duties.' }); const tmp = r.j.positions.find((x) => x.title === 'Temporary Role'); ok(tmp, 'position created');
r = await call(O, 'POST', '/api/admin/positions', { id: tmp.id, title: 'Temporary Role 2', department_id: dept, job_description: 'Edited duties.' }); ok(r.j.positions.some((x) => x.id === tmp.id && x.job_description === 'Edited duties.'), 'position title and description edited');
r = await call(O, 'PUT', `/api/admin/staff/${a.id}`, { position_id: tmp.id, position_title: 'Temporary Role 2', job_description: 'Edited duties, plus front desk.' }); ok(r.s === 200, 'staff given a position with an edited description', JSON.stringify(r.j));
r = await call(A, 'DELETE', `/api/admin/positions/${tmp.id}`); ok(r.s === 403, 'staff cannot delete positions', r.s);
r = await call(O, 'DELETE', `/api/admin/positions/${tmp.id}`); ok(r.s === 200 && !r.j.positions.some((x) => x.id === tmp.id), 'position deleted');
r = await call(A, 'GET', '/api/me'); ok(r.j.user.position_title === 'Temporary Role 2' && !r.j.user.position_id, 'staff keep their title after the position is deleted', JSON.stringify(r.j.user));

console.log('Separate Management site');
r = await fetch(B + '/manage/'); let sitePage = await r.text(); ok(r.status === 200 && sitePage.includes('/manage.webmanifest') && sitePage.includes('Management'), 'Management site has its own app');
r = await fetch(B + '/'); sitePage = await r.text(); ok(sitePage.includes('/manifest.webmanifest') && !sitePage.includes('/manage.webmanifest'), 'Staff site keeps the staff app');
r = await fetch(B + '/manage', { redirect: 'manual' }); ok(r.status === 301 && r.headers.get('location').endsWith('/manage/'), '/manage goes to /manage/');
r = await fetch(B + '/manage.webmanifest'); const mf = await r.json(); ok(mf.id === '/manage/' && mf.scope === '/manage/', 'Management app installs separately');
r = await fetch(B + '/manifest.webmanifest'); const sf = await r.json(); ok(sf.id === '/' && sf.scope === '/staff/' && sf.start_url.startsWith('/staff/'), 'Staff app has its own section, so it does not cover the Management app');
r = await fetch(B + '/staff/'); sitePage = await r.text(); ok(r.status === 200 && sitePage.includes('/manifest.webmanifest'), 'Staff app section opens the staff site');
PORTAL[M] = 'staff'; r = await call(M, 'POST', '/api/session'); PORTAL[M] = 'admin'; ok(r.s === 403 && r.j.code === 'wrong_portal' && /Management site/.test(r.j.error || r.j.message), 'Management account on the Staff site is sent to the Management site', JSON.stringify(r.j));

console.log('Staff activity');
r = await call(A, 'POST', '/api/presence/ping', { route: '#/wallet', app: true }); ok(r.s === 200, 'heartbeat accepted');
await call(A, 'POST', '/api/presence/ping', { route: '#/reports' });
await call(A, 'POST', '/api/presence/ping', {});
r = await call(A, 'GET', '/api/admin/activity'); ok(r.s === 403, 'staff cannot see activity', r.s);
r = await call(F, 'GET', '/api/admin/activity'); ok(r.s === 403, 'finance cannot see activity', r.s);
r = await call(M, 'GET', '/api/admin/activity'); const ada = r.j?.items?.find((x) => x.id === a.id);
ok(r.s === 200 && ada && ada.sessions === 1 && ada.pages === 2 && ada.first_seen && ada.is_app === 1, 'management sees time, pages and app use', JSON.stringify(ada));
ok(!r.j.items.some((x) => x.role === 'super_admin'), 'the Super Admin’s own activity is hidden from other managers');
ok(Array.isArray(r.j.hours) && Array.isArray(r.j.days) && r.j.top_pages.some((p) => p.route === '#/wallet'), 'charts data and most used pages');
r = await call(O, 'GET', '/api/admin/activity/' + a.id); ok(r.s === 200 && r.j.sessions.length === 1 && r.j.pages.length === 2 && r.j.sessions[0].device, 'activity detail with sessions, pages and device', JSON.stringify(r.j.sessions?.[0]));
r = await call(M, 'GET', '/api/admin/activity/1'); ok(r.s === 404, 'managers cannot open the Super Admin’s activity', r.s);
r = await call(A, 'GET', '/api/me'); ok(!JSON.stringify(r.j).includes('staff_sessions') && r.s === 200, 'nothing about tracking is sent to staff');
console.log('Look & animations');
r = await fetch(B + '/api/look'); let lk = await r.json(); ok(r.status === 200 && lk.look.splash === 'full' && lk.options.page.includes('flip'), 'the look can be read before login (for the opening animation)');
r = await call(A, 'PUT', '/api/admin/look', { page: 'fade' }); ok(r.s === 403, 'staff cannot change the look', r.s);
r = await call(F, 'PUT', '/api/admin/look', { page: 'fade' }); ok(r.s === 403, 'finance cannot change the look', r.s);
r = await call(M, 'PUT', '/api/admin/look', { page: 'disco' }); ok(r.s === 400, 'unknown choices are refused', r.s);
r = await call(M, 'PUT', '/api/admin/look', { ripple: 'yes' }); ok(r.s === 400, 'switches must be on or off', r.s);
r = await call(M, 'PUT', '/api/admin/look', { page: 'flip', welcome: 'confetti', splash: 'short', ripple: false }); ok(r.s === 200 && r.j.look.page === 'flip' && r.j.look.ripple === false && r.j.look.login_bg === 'crystals', 'management saves new effects; the rest stay', JSON.stringify(r.j.look));
r = await fetch(B + '/api/look'); lk = await r.json(); ok(lk.look.welcome === 'confetti' && lk.look.splash === 'short', 'everyone gets the new look');
r = await call(O, 'GET', '/api/admin/audit'); ok(r.j.items.some((x) => x.action === 'settings.look'), 'look changes are in the audit log');
r = await call(O, 'PUT', '/api/admin/look', { reset: true }); ok(r.s === 200 && r.j.look.page === 'rise' && r.j.look.ripple === true, 'original look can be put back');

console.log('Managers’ own pages on the Management site');
r = await call(M, 'GET', '/api/wallet'); ok(r.s === 200 && 'balance_kobo' in r.j, 'manager sees their own wallet', r.s);
r = await call(M, 'GET', '/api/leave'); ok(r.s === 200, 'manager sees their own leave', r.s);
r = await call(M, 'POST', '/api/attendance', { action: 'in' }); ok(r.s === 200 && r.j.time, 'manager can clock in from the Management site', JSON.stringify(r.j));

console.log('Currencies, rates and salaries');
r = await call(A, 'GET', '/api/fx'); ok(r.s === 200 && 'USD' in r.j.currencies && r.j.can_edit === false && r.j.mine === 'NGN', 'staff can read the currencies; they start in Naira', JSON.stringify(r.j));
r = await call(A, 'PUT', '/api/admin/fx', { rates: { USD: 1600 } }); ok(r.s === 403, 'staff cannot set rates', r.s);
r = await call(A, 'PUT', '/api/me/currency', { currency: 'USD' }); ok(r.s === 400, 'a currency with no rate cannot be chosen', r.s);
r = await call(F, 'PUT', '/api/admin/fx', { rates: { USD: 'abc' } }); ok(r.s === 400, 'bad rates are refused', r.s);
r = await call(F, 'PUT', '/api/admin/fx', { rates: { XYZ: 10 } }); ok(r.s === 400, 'unknown currencies are refused', r.s);
r = await call(F, 'PUT', '/api/admin/fx', { rates: { USD: '1,600', GBP: 2050.5 } }); ok(r.s === 200 && r.j.rates.USD === 1600 && r.j.rates.GBP === 2050.5 && r.j.rates.EUR === null, 'finance sets parallel-market rates', JSON.stringify(r.j.rates));
r = await call(F, 'PUT', '/api/admin/fx', { rates: { USD: 1600 } }); ok(r.s === 400, 'saving the same rate again changes nothing', r.s);
r = await call(M, 'GET', '/api/admin/fx'); ok(r.s === 200 && r.j.history.length === 2, 'rate history is kept', r.j.history?.length);
r = await call(A, 'PUT', '/api/me/currency', { currency: 'USD' }); ok(r.s === 200, 'staff choose to see their earnings in dollars', r.s);
r = await call(A, 'GET', '/api/me'); ok(r.j.fx.mine === 'USD' && r.j.fx.rates.USD === 1600, 'their choice and the rates come with their account', JSON.stringify(r.j.fx));
r = await call(O, 'POST', '/api/admin/payments', { category: 'salary', period: 'Jan 2027', currency: 'EUR', items: [{ staff_id: a.id, amount: '100' }] }); ok(r.s === 400, 'a payment cannot use a currency with no rate', r.s);
r = await call(O, 'POST', '/api/admin/payments', { category: 'salary', period: 'Jan 2027', currency: 'USD', items: [{ staff_id: a.id, amount: '250.50' }] }); ok(r.s === 200, 'a payment can be entered in dollars', JSON.stringify(r.j)); const fxp = r.j.ids?.[0];
r = await call(O, 'GET', '/api/admin/payments'); const fxRow = r.j.items.find((x) => x.id === fxp);
ok(fxRow && fxRow.amount_kobo === 40080000 && fxRow.fx_currency === 'USD' && fxRow.fx_amount === 250.5 && fxRow.fx_rate === 1600, 'it is converted to Naira at today’s rate and the rate is kept', JSON.stringify(fxRow));
r = await call(A, 'GET', '/api/wallet'); ok(r.j.pending_payments.some((x) => x.id === fxp && x.fx_currency === 'USD'), 'staff see the dollar amount on the waiting payment');
r = await call(A, 'PUT', `/api/admin/staff/${a.id}/salary`, { amount: 500, currency: 'USD', message: 'Changed for testing.' }); ok(r.s === 403, 'staff cannot set salaries', r.s);
r = await call(F, 'PUT', `/api/admin/staff/${a.id}/salary`, { amount: 500, currency: 'ABC', message: 'Changed for testing.' }); ok(r.s === 400, 'salary currency must be known', r.s);
r = await call(F, 'PUT', `/api/admin/staff/${a.id}/salary`, { amount: 500, currency: 'USD' }); ok(r.s === 400 && /message/.test(r.j.error), 'a pay change needs a message to the staff', JSON.stringify(r.j));
r = await call(F, 'PUT', `/api/admin/staff/${a.id}/salary`, { amount: 500, currency: 'USD', message: 'Changed for testing.' }); ok(r.s === 200 && r.j.salary_currency === 'USD', 'finance sets a salary in dollars', JSON.stringify(r.j));
r = await call(F, 'PUT', `/api/admin/staff/${a.id}/salary`, { amount: 40000, currency: 'NGN', message: 'Changed for testing.' }); ok(r.s === 400 && /at least/.test(r.j.error), 'a fixed salary below the minimum is refused', JSON.stringify(r.j));
r = await call(O, 'PUT', '/api/admin/settings', { min_fixed_salary_kobo: '-5' }); ok(r.s === 400, 'the lowest salary setting is checked', r.s);
r = await call(A, 'GET', '/api/notifications'); { const n = (r.j.items || r.j).find((x) => x.title === 'Your pay details changed'); ok(n && /USD 500/.test(n.body) && /Changed for testing/.test(n.body), 'staff are told what changed, with Management’s message', JSON.stringify(n)); }
console.log('Naira hidden unless allowed');
r = await call(A, 'GET', '/api/me'); ok(r.j.fx.can_see_naira === false && r.j.fx.mine === 'USD', 'staff do not see Naira by default', JSON.stringify(r.j.fx));
r = await call(A, 'PUT', '/api/me/currency', { currency: 'NGN' }); ok(r.s === 400, 'staff cannot switch to Naira without permission', r.s);
r = await call(M, 'GET', '/api/me'); ok(r.j.fx.can_see_naira === true, 'management always see Naira');
r = await call(F, 'PUT', `/api/admin/staff/${a.id}/naira-access`, { allowed: true, message: 'x' }); ok(r.s === 403, 'finance cannot give Naira access', r.s);
r = await call(M, 'PUT', `/api/admin/staff/${a.id}/naira-access`, { allowed: true }); ok(r.s === 400, 'Naira access change needs a message', r.s);
r = await call(M, 'PUT', `/api/admin/staff/${a.id}/naira-access`, { allowed: true, message: 'You may now view Naira.' }); ok(r.s === 200, 'admin lets Ada see Naira', r.s);
r = await call(A, 'GET', '/api/me'); ok(r.j.fx.can_see_naira === true, 'Ada now sees Naira');
r = await call(M, 'PUT', `/api/admin/staff/${a.id}/naira-access`, { allowed: false, message: 'Back to dollars only.' }); ok(r.s === 200, 'admin hides Naira again', r.s);
r = await call(M, 'PUT', '/api/admin/staff/1/salary', { amount: 9000, currency: 'GBP', message: 'Changed for testing.' }); ok(r.s === 403, 'only the Super Admin can set the Super Admin’s salary', r.s);
r = await call(M, 'GET', '/api/admin/staff/' + a.id); ok(r.j.staff.salary_amount === 500 && r.j.staff.salary_currency === 'USD' && r.j.staff.can_edit_salary, 'management sees the salary on the staff page', JSON.stringify(r.j.staff.salary_amount));
r = await call(M, 'GET', '/api/admin/salaries'); ok(r.s === 200 && r.j.items.some((x) => x.id === a.id && x.salary_amount === 500) && !r.j.items.some((x) => x.role === 'super_admin'), 'salaries list for management, without the Super Admin', r.s);
r = await call(A, 'GET', '/api/admin/salaries'); ok(r.s === 403, 'staff cannot see the salaries list', r.s);
r = await call(A, 'GET', '/api/me'); ok(r.j.salary?.amount === 500 && r.j.salary?.currency === 'USD', 'staff see their own salary', JSON.stringify(r.j.salary));
r = await call(O, 'GET', '/api/admin/audit'); ok(r.j.items.some((x) => x.action === 'fx.rates') && r.j.items.some((x) => x.action === 'staff.salary'), 'rate and salary changes are in the audit log');

console.log('Pay type, minimum withdrawals and pay for approved work');
r = await call(A, 'GET', '/api/wallet'); ok(r.j.pay_type === 'fixed' && r.j.min_withdrawal_kobo === 10000, 'fixed-salary staff can withdraw from ₦100', JSON.stringify([r.j.pay_type, r.j.min_withdrawal_kobo]));
r = await call(A, 'POST', '/api/wallet/withdraw', { amount: '50' }); ok(r.s === 400 && /own currency/.test(r.j.error), 'staff who cannot see Naira withdraw in their own currency', JSON.stringify(r.j));
r = await call(A, 'POST', '/api/wallet/withdraw', { amount: '0.03', currency: 'USD' }); ok(r.s === 400 && /USD 0\.06/.test(r.j.error || r.j.message || JSON.stringify(r.j)), 'below ₦100 refused for fixed salary', JSON.stringify(r.j));
r = await call(F, 'PUT', `/api/admin/staff/${a.id}/salary`, { amount: 500, currency: 'USD', pay_type: 'bonus', message: 'Changed for testing.' }); ok(r.s === 400, 'unknown pay type refused', r.s);
r = await call(F, 'PUT', `/api/admin/staff/${a.id}/salary`, { amount: 500, currency: 'USD', pay_type: 'performance', message: 'Changed for testing.' }); ok(r.s === 200 && r.j.pay_type === 'performance', 'finance makes Ada performance-based', JSON.stringify(r.j));
r = await call(A, 'GET', '/api/wallet'); ok(r.j.min_withdrawal_kobo === 10000 && r.j.main.type === 'performance' && r.j.main.target_kobo === 9000000, 'performance pay builds up to the payment minimum (₦90,000 after the earlier change); the Wallet minimum stays ₦100', JSON.stringify([r.j.min_withdrawal_kobo, r.j.main]));
r = await call(A, 'POST', '/api/wallet/withdraw', { amount: '0.01', currency: 'USD' }); ok(r.s === 400 && /minimum withdrawal/.test(JSON.stringify(r.j)), 'below the Wallet minimum is refused', JSON.stringify(r.j));
r = await call(O, 'PUT', '/api/admin/settings', { min_withdrawal_fixed_kobo: '50000', message: 'Changed for testing.' }); ok(r.s === 200, 'management changes the fixed-salary minimum', r.s);
r = await call(M, 'POST', '/api/admin/tasks', { assigned_to: a.id, title: 'Visit three new shops', reward: '7500' }); ok(r.s === 200, 'task with pay attached', JSON.stringify(r.j)); const tk = r.j.id;
r = await call(A, 'GET', '/api/tasks'); ok(r.j.items?.some((t) => t.id === tk && t.reward_kobo === 750000), 'staff see the pay on their task');
r = await call(A, 'POST', `/api/tasks/${tk}/status`, { status: 'approved' }); ok(r.s === 403, 'staff cannot approve their own task', r.s);
r = await call(A, 'POST', `/api/tasks/${tk}/status`, { status: 'done' }); ok(r.s === 200, 'staff mark the task done', r.s);
r = await call(M, 'POST', `/api/tasks/${tk}/status`, { status: 'approved' }); ok(r.s === 200 && r.j.payment_id, 'approving the task enters the payment', JSON.stringify(r.j)); const tpay = r.j.payment_id;
r = await call(M, 'POST', `/api/tasks/${tk}/status`, { status: 'approved' }); ok(r.s === 400, 'a task cannot be approved (and paid) twice', r.s);
r = await call(O, 'GET', '/api/admin/payments'); let wp = r.j.items.find((x) => x.id === tpay);
ok(wp && wp.amount_kobo === 750000 && wp.category === 'task' && wp.source === 'task:' + tk && wp.status === 'pending', 'task pay waits for the usual approval', JSON.stringify(wp));
r = await call(A, 'POST', '/api/reports', { type: 'monthly', period: today.slice(0, 7), title: 'Month', content_html: '<p>Closed fourteen sales this month and opened two new distributor accounts in Abuja.</p>' }); const mrid = r.j.id || r.j.report?.id;
r = await call(A, 'POST', `/api/reports/${mrid}/submit`); ok(r.s === 200, 'performance report submitted', JSON.stringify(r.j));
r = await call(M, 'POST', `/api/admin/reports/${mrid}/review`, { decision: 'approve', rating: 5, note: 'Great month', pay_amount: '-5' }); ok(r.s === 400, 'a negative pay amount is refused', r.s);
r = await call(M, 'POST', `/api/admin/reports/${mrid}/review`, { decision: 'approve', rating: 5, note: 'Great month', pay_amount: '25000' }); ok(r.s === 200 && r.j.payment_id, 'approving a report can top up the wallet', JSON.stringify(r.j));
r = await call(O, 'GET', '/api/admin/payments'); wp = r.j.items.find((x) => x.id === r.j.items.find((y) => y.source === 'report:' + mrid)?.id);
ok(wp && wp.amount_kobo === 2500000 && wp.category === 'performance', 'report pay entered as performance pay', JSON.stringify(wp));
r = await call(A, 'GET', '/api/wallet'); ok(!r.j.pending_payments.some((x) => x.amount_kobo === 2500000), 'report pay is not shown to staff while it waits (added silently)');

console.log('Currency rules');
r = await call(A, 'GET', '/api/fx'); ok(r.j.can_choose === true && r.j.must_choose === false && r.j.mine === 'USD', 'Ada already chose dollars, so no pop-up', JSON.stringify([r.j.can_choose, r.j.must_choose, r.j.mine]));
r = await call(F, 'PUT', '/api/admin/currency-policy', { mode: 'fixed', currency: 'GBP', message: 'Changed for testing.' }); ok(r.s === 403, 'finance cannot set the currency rule', r.s);
r = await call(M, 'PUT', '/api/admin/currency-policy', { mode: 'fixed', currency: 'CNY', message: 'Changed for testing.' }); ok(r.s === 400, 'a currency with no rate cannot be set for everyone', r.s);
r = await call(M, 'PUT', '/api/admin/currency-policy', { mode: 'fixed', currency: 'GBP', message: 'Changed for testing.' }); ok(r.s === 200 && r.j.policy.currency === 'GBP', 'admin sets pounds for everyone', JSON.stringify(r.j));
r = await call(A, 'GET', '/api/me'); ok(r.j.fx.mine === 'GBP' && r.j.fx.can_choose === false && r.j.fx.must_choose === false, 'staff now see pounds and cannot change it', JSON.stringify(r.j.fx.mine));
r = await call(A, 'PUT', '/api/me/currency', { currency: 'USD' }); ok(r.s === 403, 'staff cannot switch away from the currency Management set', r.s);
r = await call(F, 'GET', '/api/fx'); ok(r.j.can_choose === true, 'management accounts can still choose', JSON.stringify(r.j.can_choose));
r = await call(F, 'PUT', `/api/admin/staff/${a.id}/currency-access`, { allowed: true, message: 'Changed for testing.' }); ok(r.s === 403, 'finance cannot give currency permission', r.s);
r = await call(M, 'PUT', `/api/admin/staff/${a.id}/currency-access`, { allowed: true, message: 'Changed for testing.' }); ok(r.s === 200, 'admin lets Ada choose her own currency', r.s);
r = await call(A, 'GET', '/api/me'); ok(r.j.fx.can_choose === true && r.j.fx.mine === 'USD', 'Ada sees her own choice again', JSON.stringify(r.j.fx.mine));
r = await call(A, 'PUT', '/api/me/currency', { currency: 'GBP' }); ok(r.s === 200, 'Ada can switch currency', r.s);
r = await call(M, 'GET', '/api/admin/staff/' + a.id); ok(r.j.staff.can_pick_currency === true && r.j.staff.pay_type === 'performance', 'staff page shows the permission and pay type');
r = await call(M, 'PUT', '/api/admin/currency-policy', { mode: 'choose', currency: 'NGN', message: 'Changed for testing.' }); ok(r.s === 200, 'back to staff choosing', r.s);
r = await call(O, 'GET', '/api/admin/audit'); ok(['fx.policy', 'staff.currency_access'].every((k) => r.j.items.some((x) => x.action === k)), 'currency rule changes are in the audit log');

console.log('Earnings panel and monthly payday');
r = await call(A, 'GET', '/api/dashboard'); const E = r.j.earnings;
ok(E && E.by_month.length === 6 && E.month_kobo > 0 && E.activity.length > 0, 'dashboard has earnings, six months and activity', JSON.stringify(E && [E.by_month.length, E.month_kobo, E.activity.length]));
ok(E.main && E.main.type === 'performance' && E.main.target_kobo === 9000000 && typeof E.main.pct === 'number', 'the dashboard shows progress to the payment minimum', JSON.stringify(E.main));
ok(E.revenue && E.revenue.estimate_kobo >= E.revenue.month_kobo && E.revenue.last28_kobo > 0 && 'last_month_kobo' in E.revenue && /^\d{4}-\d{2}-\d{2}$/.test(E.next_payday), 'staff see their estimated revenue and next payday', JSON.stringify([E.revenue, E.next_payday]));
ok(E.bank && E.bank.last4 === '6789' && !JSON.stringify(E).includes('0123456789'), 'only the last 4 digits of the bank account are shown', JSON.stringify(E.bank));
r = await call(O, 'PUT', '/api/admin/settings', { payout_day: '31', message: 'Changed for testing.' }); ok(r.s === 400, 'a payday after the 28th is refused', r.s);
const pdTest = Number(today.slice(8)) >= 10 ? 3 : 20; // a payday whose five-day window does not include today
r = await call(O, 'PUT', '/api/admin/settings', { payout_day: String(pdTest), withdraw_anytime: '0', message: 'Changed for testing.' }); ok(r.s === 200, 'management moves payday and limits withdrawals to payday week', r.s);
r = await call(A, 'GET', '/api/wallet'); ok(r.j.payday.day === pdTest && r.j.payday.withdraw_anytime === false && r.j.payday.withdraw_open === false, 'staff see the new payday', JSON.stringify(r.j.payday));
r = await call(A, 'POST', '/api/wallet/withdraw', { all: true }); ok(r.s === 400 && /open on payday/.test(JSON.stringify(r.j)), 'withdrawing outside payday week is refused when limited', JSON.stringify(r.j));
r = await call(M, 'POST', '/api/admin/payday/run'); ok(r.s === 403, 'admin cannot run payday (Super Admin and Finance only)', r.s);
r = await call(F, 'POST', '/api/admin/payday/run'); ok(r.s === 200 && r.j.ran && !r.j.released.some((x) => x.staff_id === a.id), 'payday does not move performance pay (Management do that at the minimum)', JSON.stringify(r.j));
r = await call(O, 'GET', '/api/admin/audit'); ok(r.j.items.some((x) => x.action === 'payday.run'), 'payday run is in the audit log');
r = await call(O, 'PUT', '/api/admin/settings', { payout_day: '20', withdraw_anytime: '1', message: 'Changed for testing.' }); ok(r.s === 200, 'settings restored', r.s);
r = await call(F, 'PUT', `/api/admin/staff/${a.id}/salary`, { amount: 500, currency: 'USD', pay_type: 'fixed', message: 'Changed for testing.' }); ok(r.s === 200, 'Ada goes back to a fixed salary', r.s);

console.log('Signed out after 10 minutes without use');
const IDLE = { 'x-device': 'idle_test_device_000000000' };
await call(A, 'GET', '/api/dashboard', undefined, IDLE);
r = await call(A, 'POST', '/api/mfa/verify', { code: await code(A) }, IDLE); ok(r.s === 200, 'test device trusted', r.s);
r = await call(A, 'GET', '/api/dashboard', undefined, { ...IDLE, 'x-test-clock': '300' }); ok(r.s === 200, 'used again after 5 minutes: no password needed', r.s);
r = await call(A, 'GET', '/api/dashboard', undefined, { ...IDLE, 'x-test-clock': '1000' }); ok(r.s === 401 && r.j.code === 'session_idle' && /10 minutes/.test(r.j.error), 'after 10 minutes without use the password is needed again', JSON.stringify(r.j));
r = await call(A, 'GET', '/api/dashboard', undefined, { ...IDLE, 'x-test-clock': '1000', 'x-test-auth-age': '-1000' }); ok(r.s === 200, 'a fresh password sign-in opens it again', r.s);
r = await call(O, 'PUT', '/api/admin/settings', { idle_logout_minutes: '1' }); ok(r.s === 400, 'sign-out time must be at least 2 minutes', r.s);
r = await call(O, 'PUT', '/api/admin/settings', { idle_logout_minutes: '15' }); ok(r.s === 200, 'management can change the sign-out time', r.s);
r = await call(O, 'PUT', '/api/admin/settings', { idle_logout_minutes: '10' });
console.log('PIN and sign-in locks');
r = await call(A, 'POST', '/api/wallet/withdraw', { amount: '100' }, { 'x-pin': '' }); ok(r.s === 428 && r.j.code === 'pin_required', 'withdrawing asks for the PIN', JSON.stringify(r.j));
r = await call(A, 'POST', '/api/wallet/withdraw', { amount: '100' }, { 'x-pin': '000001' }); ok(r.s === 403 && /2 tries left/.test(r.j.error), 'wrong PIN: 2 tries left', JSON.stringify(r.j));
r = await call(A, 'POST', '/api/wallet/withdraw', { amount: '100' }, { 'x-pin': '000002' }); ok(r.s === 403 && /1 try left/.test(r.j.error), 'wrong PIN: 1 try left', JSON.stringify(r.j));
r = await call(A, 'POST', '/api/wallet/withdraw', { amount: '100' }, { 'x-pin': '000003' }); ok(r.s === 401 && r.j.code === 'mfa_required', '3 wrong PINs lock the account', JSON.stringify(r.j));
r = await call(A, 'GET', '/api/dashboard'); ok(r.s === 401 && /wrong PIN was entered 3 times/.test(r.j.error), 'locked until the authenticator code is entered', JSON.stringify(r.j));
r = await call(A, 'POST', '/api/mfa/verify', { code: '000000' }); ok(r.s === 400, 'a wrong authenticator code does not unlock');
r = await call(A, 'POST', '/api/mfa/verify', { code: await code(A) }); ok(r.s === 200, 'authenticator code unlocks', r.s);
r = await call(A, 'GET', '/api/dashboard'); ok(r.s === 200, 'back in after the code', r.s);
r = await call(A, 'POST', '/api/me/pin/reset', { code: await code(A) }); ok(r.s === 200, 'forgot PIN: authenticator code clears it', r.s);
r = await call(A, 'POST', '/api/wallet/withdraw', { amount: '100' }); ok(r.s === 428 && r.j.code === 'pin_setup_required', 'a new PIN is needed after clearing it', JSON.stringify(r.j));
r = await setPin(A, '730215'); ok(r.s === 200, 'new PIN set');
r = await call(A, 'POST', '/api/me/bank', { bank_name: 'Other Bank', bank_account_no: '9999999999', bank_account_name: 'Ada Obi' }, { 'x-pin': '' }); ok(r.s === 428, 'bank change asks for the PIN', r.s);
for (let i = 0; i < 3; i++) await fetch(B + '/api/auth/failed', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: A }) });
r = await call(A, 'GET', '/api/dashboard'); ok(r.s === 401 && /wrong password 3 times/.test(r.j.error), '3 wrong passwords: the next sign-in needs the code', JSON.stringify(r.j));
r = await fetch(B + '/api/auth/failed', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'nobody@nowhere.test' }) }); ok(r.status === 200, 'unknown email gets the same answer (does not reveal who is staff)');
r = await call(A, 'POST', '/api/mfa/verify', { code: await code(A) }); ok(r.s === 200, 'code clears the wrong-password lock', r.s);
r = await call(O, 'GET', '/api/admin/audit'); ok(['pin.failed', 'security.step_up', 'pin.reset', 'mfa.ok'].every((k) => r.j.items.some((x) => x.action === k)), 'security events are in the audit log');
r = await call(M, 'POST', `/api/admin/staff/${a.id}/reset-pin`); ok(r.s === 200, 'admin can clear a forgotten PIN', r.s); PIN[A] = null;
r = await setPin(A, '730215'); ok(r.s === 200, 'Ada sets her PIN again');

console.log('Automatic payments');
r = await call(F, 'PUT', '/api/admin/settings', { auto_pay: '1' }); ok(r.s === 403, 'only the Super Admin can turn on automatic payments', r.s);
r = await call(O, 'PUT', '/api/admin/settings', { auto_pay: '1', auto_pay_daily_limit_kobo: '100000000' }); ok(r.s === 200, 'Super Admin turns on automatic payments', JSON.stringify(r.j));
await call(O, 'PUT', '/api/admin/settings', { min_withdrawal_kobo: '1000', message: 'Lower minimum for a short time.' });
r = await call(A, 'POST', '/api/wallet/withdraw', { all: true }); ok(r.s === 200, 'Ada withdraws the rest', JSON.stringify(r.j)); const autoWd = r.j.id;
r = await call(F, 'GET', '/api/notifications'); ok((r.j.items || r.j).some((x) => x.title === 'Withdrawal request' && /0123456789/.test(x.body)), 'approvers see the account number in the notice');
r = await call(F, 'POST', `/api/admin/withdrawals/${autoWd}/approve`); ok(r.s === 200 && r.j.auto?.auto === 'sent', 'paid by Paystack as soon as it is approved', JSON.stringify(r.j));
ok((inbox.paystack || []).some((x) => x.path === '/transfer' && x.body.amount > 0 && x.body.recipient === 'RCP_test'), 'Paystack was asked to send the money');
ok((inbox.approval || []).includes(200), 'the portal approved its own payment when Paystack asked', JSON.stringify(inbox.approval));
r = await call(F, 'GET', '/api/admin/withdrawals?status=paid'); ok(r.j.items.some((w) => w.id === autoWd && w.method === 'paystack'), 'shown as paid by Paystack');
{ const tr = (inbox.paystack || []).find((x) => x.path === '/transfer').body;
  const ap = async (b) => (await fetch(B + '/api/webhooks/paystack-approval', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })).status;
  ok(await ap(tr) === 400, 'Paystack approval: a payment already finished is not approved again');
  ok(await ap({ ...tr, reference: 'stolen123' }) === 400, 'Paystack approval: a payment the portal did not start is refused');
  ok(await ap({ reference: 'rngwd99999abc', amount: 5000, recipient: 'RCP_x' }) === 400, 'Paystack approval: an unknown withdrawal is refused'); }
r = await call(O, 'PUT', '/api/admin/settings', { auto_pay: '0' }); ok(r.s === 200, 'automatic payments turned off again', r.s);
await call(O, 'PUT', '/api/admin/settings', { min_withdrawal_kobo: '8000000', message: 'Minimum back to normal.' });
console.log('Automatic locks: spam and unusual activity');
r = await call(F, 'GET', '/api/chat'); const spamConv = r.j.items.find((c) => c.kind === 'group' && !c.admin_only_post)?.id;
ok(spamConv, 'Femi has a team chat', JSON.stringify(r.j).slice(0, 200));
for (let i = 0; i < 20; i++) await call(F, 'POST', `/api/chat/${spamConv}/messages`, { body: 'Buy now ' + i });
r = await call(F, 'POST', `/api/chat/${spamConv}/messages`, { body: 'one more' }); ok(r.s === 401 && /messages/.test(r.j.error), '20 messages in a minute locks the account', JSON.stringify(r.j));
r = await call(F, 'POST', '/api/mfa/verify', { code: await code(F) }); ok(r.s === 200, 'spam lock: the authenticator code unlocks', r.s);
r = await call(F, 'GET', '/api/dashboard'); ok(r.s === 200, 'no new password needed for a spam lock', r.s);
let probe; for (let i = 0; i < 16; i++) { probe = await call(A, 'GET', '/api/admin/settings'); if (probe.s === 401) break; }
ok(probe.s === 401 && probe.j.code === 'mfa_required' && /not allowed to use/.test(probe.j.error), 'a staff account trying management pages again and again is locked', JSON.stringify(probe.j));
r = await call(O, 'GET', '/api/admin/audit'); ok(r.j.items.some((x) => x.action === 'security.auto_lock'), 'automatic locks are in the audit log');
r = await call(A, 'POST', '/api/mfa/verify', { code: await code(A) }); await call(A, 'POST', '/api/me/password-changed');
r = await call(A, 'GET', '/api/dashboard'); ok(r.s === 200, 'unlocked again', r.s);


console.log('Salary account and Wallet');
{
  const before = (await call(A, 'GET', '/api/wallet')).j;
  let x = await call(F, 'POST', '/api/admin/payments', { category: 'salary', period: 'Test salary', items: [{ staff_id: a.id, amount: '1000' }] });
  ok(x.s === 200, 'salary entered', JSON.stringify(x.j));
  const pid = x.j.id || x.j.ids?.[0];
  x = await call(O, 'POST', `/api/admin/payments/${pid}/decide`, { approve: true });
  ok(x.s === 200, 'salary approved', JSON.stringify(x.j));
  let w = (await call(A, 'GET', '/api/wallet')).j;
  ok(w.salary_kobo - (before.salary_kobo || 0) === 100000 && w.balance_kobo === before.balance_kobo, 'approved salary waits in the Salary account, not the Wallet', JSON.stringify([w.salary_kobo, w.balance_kobo, before.balance_kobo]));
  x = await call(O, 'GET', '/api/admin/salary'); ok(x.j.items.some((i) => i.id === a.id && i.salary_kobo >= 100000), 'Management see the Salary accounts', JSON.stringify(x.j));
  x = await call(O, 'POST', '/api/admin/salary/release', { staff_ids: [a.id] }); ok(x.s === 200 && x.j.released.length === 1, 'salary released', JSON.stringify(x.j));
  w = (await call(A, 'GET', '/api/wallet')).j;
  ok(w.salary_kobo === 0 && w.balance_kobo - before.balance_kobo === 100000 + (before.salary_kobo || 0), 'released salary is now in the Wallet', JSON.stringify([w.salary_kobo, w.balance_kobo]));
  x = await call(O, 'POST', '/api/admin/salary/release', { staff_ids: [a.id] }); ok(x.s === 200 && x.j.released.length === 0, 'nothing is released twice', JSON.stringify(x.j));
  x = await call(A, 'GET', '/api/notifications'); ok((x.j.items || x.j).some((n) => n.title === 'Money moved to your Wallet'), 'staff told the salary is in their Wallet');
}
console.log('Silent performance pay');
{
  const before = (await call(A, 'GET', '/api/wallet')).j;
  const topBefore = ((await call(A, 'GET', '/api/notifications')).j.items || [])[0]?.id;
  let x = await call(F, 'POST', '/api/admin/payments', { category: 'performance', period: '2026-12-21', items: [{ staff_id: a.id, amount: '700' }] });
  const pid = x.j.ids?.[0]; ok(pid, 'performance pay entered');
  let w = (await call(A, 'GET', '/api/wallet')).j;
  ok(!w.pending_payments.some((p) => p.id === pid), 'staff do not see performance pay waiting');
  x = await call(O, 'POST', `/api/admin/payments/${pid}/decide`, { approve: true }); ok(x.s === 200, 'performance pay approved', JSON.stringify(x.j));
  w = (await call(A, 'GET', '/api/wallet')).j;
  ok(w.balance_kobo - before.balance_kobo === 70000, 'balance went up', JSON.stringify([w.balance_kobo, before.balance_kobo]));
  ok(w.ledger[0].description === 'Performance earnings — 2026-12-21', 'statement just says Performance earnings', w.ledger[0].description);
  const items = (await call(A, 'GET', '/api/notifications')).j.items || [];
  ok(items[0]?.id === topBefore, 'staff get no message about it', items.slice(0, 2).map((n) => n.title).join(', '));
}
console.log('App updates');
{
  const res = await fetch(B + '/api/version'); const j = await res.json();
  ok(res.status === 200 && /^[0-9a-f]{12}$/.test(j.version) && Array.isArray(j.notes) && j.notes.length === 0 && typeof j.staff_notice === 'boolean', 'the app version can be read without signing in, but not what changed', JSON.stringify(j));
  { const st = await call(A, 'GET', '/api/version/notes'); ok(st.s === 200 && st.j.notes.length === 0, 'staff never get the list of changes', JSON.stringify(st.j));
    const mg = await call(O, 'GET', '/api/version/notes'); ok(mg.s === 200 && mg.j.notes.length > 0, 'Management get the list of changes', mg.s);
    const anon = await fetch(B + '/api/version/notes'); ok(anon.status === 401, 'the list needs signing in', anon.status); }
  const r2 = await fetch(B + '/api/health'); ok(r2.headers.get('x-app-version') === j.version, 'every answer carries the app version');
  const page = await (await fetch(B + '/')).text(); ok(page.includes(`<meta name="app-version" content="${j.version}">`), 'the staff page carries the same version');
  const mpage = await (await fetch(B + '/manage/')).text(); ok(mpage.includes(j.version), 'the Management page carries the same version');
}
console.log('Paystack OTP');
{
  await call(O, 'PUT', '/api/admin/settings', { min_withdrawal_kobo: '1000', message: 'Lower minimum for a short time.' });
  let x = await call(F, 'POST', '/api/admin/payments', { category: 'bonus', period: 'OTP test', items: [{ staff_id: a.id, amount: '200' }] });
  await call(O, 'POST', `/api/admin/payments/${x.j.ids[0]}/decide`, { approve: true });
  inbox.otpMode = true;
  x = await call(A, 'POST', '/api/wallet/withdraw', { all: true }); ok(x.s === 200, 'Ada withdraws her balance', JSON.stringify(x.j)); const wid = x.j.id;
  for (const who of [O, F]) { const s2 = (await call(O, 'GET', '/api/admin/withdrawals?status=open')).j.items.find((w) => w.id === wid)?.status; if (s2 === 'pending') await call(who, 'POST', `/api/admin/withdrawals/${wid}/approve`); }
  x = await call(O, 'POST', `/api/admin/withdrawals/${wid}/paystack`); ok(x.s === 200 && x.j.paystack_status === 'otp', 'Paystack holds it for an OTP', JSON.stringify(x.j));
  let w = (await call(O, 'GET', '/api/admin/withdrawals?status=open')).j.items.find((y) => y.id === wid);
  ok(w?.status === 'processing' && /Paystack OTP/.test(w.note), 'it waits for the OTP', JSON.stringify(w && [w.status, w.note]));
  ok(((await call(O, 'GET', '/api/notifications')).j.items || []).some((n) => n.title === 'Enter the Paystack OTP'), 'approvers are told to enter the OTP');
  x = await call(O, 'POST', `/api/admin/withdrawals/${wid}/paystack-otp/resend`); ok(x.s === 200, 'the OTP can be sent again', JSON.stringify(x.j));
  x = await call(O, 'POST', `/api/admin/withdrawals/${wid}/paystack-otp`, { otp: '999999' }); ok(x.s === 502 && /Invalid OTP/.test(x.j.error), 'a wrong OTP is refused', JSON.stringify(x.j));
  x = await call(O, 'POST', `/api/admin/withdrawals/${wid}/paystack-otp`, { otp: '123456' }); ok(x.s === 200 && x.j.status === 'success', 'the right OTP sends the money', JSON.stringify(x.j));
  w = (await call(O, 'GET', '/api/admin/withdrawals?status=paid')).j.items.find((y) => y.id === wid); ok(w?.status === 'paid', 'shown as paid');
  ok(((await call(A, 'GET', '/api/notifications')).j.items || []).some((n) => n.title === 'Withdrawal paid'), 'Ada is told it was paid');
  inbox.otpMode = false;
  // OTP switched off: Paystack answers "received" and finishes later. The portal must not ask for an OTP,
  // and "Check with Paystack" (or the 5-minute check) settles it without waiting for Paystack to report back.
  const sendOne = async (amount) => {
    let y = await call(F, 'POST', '/api/admin/payments', { category: 'bonus', period: 'Check test ' + amount, items: [{ staff_id: a.id, amount }] });
    await call(O, 'POST', `/api/admin/payments/${y.j.ids[0]}/decide`, { approve: true }); y = await call(A, 'POST', '/api/wallet/withdraw', { all: true }); const id = y.j.id;
    for (const who of [O, F]) { const s2 = (await call(O, 'GET', '/api/admin/withdrawals?status=open')).j.items.find((v) => v.id === id)?.status; if (s2 === 'pending') await call(who, 'POST', `/api/admin/withdrawals/${id}/approve`); }
    y = await call(O, 'POST', `/api/admin/withdrawals/${id}/paystack`); return [id, y];
  };
  inbox.receivedMode = true; inbox.verifyStatus = 'received';
  let [cid, y] = await sendOne('1500');
  ok(y.s === 200 && y.j.paystack_status === 'received', 'with OTP off, Paystack accepts the payment to send', JSON.stringify(y.j));
  w = (await call(O, 'GET', '/api/admin/withdrawals?status=open')).j.items.find((v) => v.id === cid);
  ok(w?.status === 'processing' && !/OTP/.test(w.note || ''), 'it waits without asking for an OTP', JSON.stringify(w && [w.status, w.note]));
  x = await call(O, 'POST', `/api/admin/withdrawals/${cid}/paystack-otp`, { otp: '123456' }); ok(x.s === 400 && /does not need an OTP/.test(x.j.error), 'typing an OTP is refused because none is needed', JSON.stringify(x.j));
  x = await call(O, 'POST', `/api/admin/withdrawals/${cid}/paystack-check`); ok(x.s === 200 && x.j.status === 'processing' && x.j.paystack_status === 'received', 'Check with Paystack: still sending', JSON.stringify(x.j));
  inbox.verifyStatus = 'success';
  x = await call(O, 'POST', `/api/admin/withdrawals/${cid}/paystack-check`); ok(x.s === 200 && x.j.status === 'paid', 'Check with Paystack: sent, so it is marked paid', JSON.stringify(x.j));
  ok(((await call(A, 'GET', '/api/notifications')).j.items || []).filter((n) => n.title === 'Withdrawal paid').length >= 2, 'Ada is told it was paid');
  x = await call(M, 'POST', `/api/admin/withdrawals/${cid}/paystack-check`); ok(x.s === 403, 'someone who does not approve money cannot use the check', x.s);
  // A payment Paystack could not send goes back to "approved" so it can be paid by bank.
  inbox.verifyStatus = 'failed';
  [cid, y] = await sendOne('1600');
  x = await call(O, 'POST', `/api/admin/withdrawals/${cid}/paystack-check`); ok(x.s === 200 && x.j.status === 'approved', 'a failed Paystack payment goes back to approved', JSON.stringify(x.j));
  w = (await call(O, 'GET', '/api/admin/withdrawals?status=open')).j.items.find((v) => v.id === cid); ok(w?.status === 'approved' && /Nothing was sent/.test(w.note), 'with a note that nothing was sent', JSON.stringify(w && [w.status, w.note]));
  x = await call(O, 'POST', `/api/admin/withdrawals/${cid}/paid`, { reference: 'BANK-REF-CHECK-160' }); ok(x.s === 200, 'it can then be paid by bank and marked paid', JSON.stringify(x.j));
  // The 5-minute check settles a waiting payment by itself.
  inbox.verifyStatus = 'received';
  [cid, y] = await sendOne('1700');
  execSync(`npx wrangler d1 execute DB --local -c wrangler.test.toml --command "UPDATE withdrawals SET decided_at = datetime('now','-10 minutes') WHERE id = ${cid}"`, { stdio: 'ignore', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  inbox.verifyStatus = 'success';
  await fetch(B + '/__scheduled?cron=' + encodeURIComponent('*/5 * * * *')); await new Promise((r) => setTimeout(r, 1500));
  w = (await call(O, 'GET', '/api/admin/withdrawals?status=paid')).j.items.find((v) => v.id === cid); ok(w?.status === 'paid', 'the 5-minute check marks it paid by itself', JSON.stringify(w && w.status));
  inbox.receivedMode = false; delete inbox.verifyStatus;
  await call(O, 'PUT', '/api/admin/settings', { min_withdrawal_kobo: '8000000', message: 'Minimum back to normal.' });
}
console.log('Airtime and data (VTpass)');
{
  const sh = (sql) => execSync(`npx wrangler d1 execute DB --local -c wrangler.test.toml --command "${sql}"`, { stdio: 'ignore', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  let x = await call(A, 'GET', '/api/airtime'); ok(x.s === 200 && x.j.enabled === false, 'airtime is off until VTpass is connected', JSON.stringify(x.j).slice(0, 200));
  x = await call(F, 'PUT', '/api/admin/airtime/keys', { api_key: 'vt-test-api-key-1234', public_key: 'PK_test12345678', secret_key: 'SK_test12345678' }); ok(x.s === 403, 'only the Owner can connect VTpass', x.s);
  x = await call(O, 'PUT', '/api/admin/airtime/keys', { api_key: 'vt-test-api-key-1234', public_key: 'test12345678', secret_key: 'SK_test12345678' }); ok(x.s === 400 && /PK_/.test(x.j.error), 'a wrong public key is caught', JSON.stringify(x.j));
  x = await call(O, 'PUT', '/api/admin/airtime/keys', { api_key: 'vt-wrong-key-9999', public_key: 'PK_test12345678', secret_key: 'SK_test12345678' }); ok(x.s === 400 && /did not accept/.test(x.j.error), 'keys VTpass refuses are not kept', JSON.stringify(x.j));
  x = await call(O, 'PUT', '/api/admin/airtime/settings', { enabled: true, daily: '2000' }); ok(x.s === 400 && /Connect VTpass/.test(x.j.error), 'cannot switch on before connecting', JSON.stringify(x.j));
  x = await call(O, 'PUT', '/api/admin/airtime/keys', { api_key: 'vt-test-api-key-1234', public_key: 'PK_test12345678', secret_key: 'SK_test12345678' }); ok(x.s === 200 && x.j.balance_kobo === 4825050, 'the Owner connects VTpass and sees its balance', JSON.stringify(x.j));
  const stored = execSync(`npx wrangler d1 execute DB --local -c wrangler.test.toml --json --command "SELECT value FROM settings WHERE key='vtpass_keys'"`, { env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } }).toString();
  ok(stored.includes('vtpass_keys') === false && !stored.includes('SK_test') && !stored.includes('vt-test-api-key'), 'the keys are stored encrypted, not as typed');
  x = await call(O, 'PUT', '/api/admin/airtime/settings', { enabled: true, daily: '2000' }); ok(x.s === 200, 'the Owner switches airtime on with a ₦2,000 daily limit', JSON.stringify(x.j));
  x = await call(F, 'POST', '/api/admin/payments', { category: 'bonus', period: 'Airtime test', items: [{ staff_id: a.id, amount: '3000' }] });
  await call(O, 'POST', `/api/admin/payments/${x.j.ids[0]}/decide`, { approve: true });
  const bal = async () => (await call(A, 'GET', '/api/airtime')).j.balance_kobo;
  const b0 = await bal();
  x = await call(A, 'GET', '/api/airtime'); ok(x.j.enabled === true && x.j.left_today_kobo === 200000, 'staff see airtime switched on and ₦2,000 left today', JSON.stringify(x.j).slice(0, 200));
  x = await call(A, 'POST', '/api/airtime/buy', { kind: 'airtime', network: 'mtn', phone: '0801 111 1111', amount: '500' }, { 'x-pin': '' }); ok(x.s === 428, 'buying airtime needs the PIN', x.s);
  x = await call(A, 'POST', '/api/airtime/buy', { kind: 'airtime', network: 'mtn', phone: '0801 111 1111', amount: '500' }); ok(x.s === 200 && x.j.status === 'delivered', 'Ada buys ₦500 MTN airtime and it is sent', JSON.stringify(x.j));
  ok(await bal() === b0 - 50000, 'the ₦500 left her Wallet');
  const pay = (inbox.vtpass || []).filter((v) => v.path === '/pay').at(-1);
  ok(pay?.body?.serviceID === 'mtn' && pay.body.amount === 500 && pay.body.phone === '08011111111' && /^\d{12}[A-Za-z0-9]+$/.test(pay.body.request_id) && pay.sec === 'SK_test12345678', 'VTpass got the right request, with a dated reference and the secret key', JSON.stringify(pay));
  x = await call(A, 'GET', '/api/airtime/plans?network=mtn'); ok(x.s === 200 && x.j.plans.length === 2 && x.j.plans[0].code === 'mtn-10mb-100', 'data bundles load from VTpass (too-big ones left out)', JSON.stringify(x.j).slice(0, 200));
  x = await call(A, 'POST', '/api/airtime/buy', { kind: 'data', network: 'mtn', phone: '+2348011111111', plan: 'mtn-10mb-100', amount: '1' }); ok(x.s === 200 && x.j.status === 'delivered', 'Ada buys a data bundle', JSON.stringify(x.j));
  ok(await bal() === b0 - 60000, 'the bundle cost its VTpass price (₦100), not what the phone sent');
  ok((inbox.vtpass || []).filter((v) => v.path === '/pay').at(-1)?.body?.billersCode === '08011111111', 'the +234 number was changed to 080…');
  x = await call(A, 'POST', '/api/airtime/buy', { kind: 'data', network: 'mtn', phone: '08011111111', plan: 'mtn-fake' }); ok(x.s === 400, 'a made-up bundle is refused', JSON.stringify(x.j));
  x = await call(A, 'POST', '/api/airtime/buy', { kind: 'airtime', network: 'glo', phone: '08022222222', amount: '200' }); ok(x.s === 200 && x.j.status === 'refunded', 'a failed purchase is reported', JSON.stringify(x.j));
  ok(await bal() === b0 - 60000, 'and its money goes straight back to the Wallet');
  ok(((await call(A, 'GET', '/api/notifications')).j.items || []).some((n) => n.title === 'Airtime did not go through'), 'Ada is told it did not go through');
  x = await call(A, 'POST', '/api/airtime/buy', { kind: 'airtime', network: 'airtel', phone: '08033333333', amount: '300' }); ok(x.s === 200 && x.j.status === 'pending', 'a slow purchase is shown as on its way', JSON.stringify(x.j));
  const pid = x.j.id;
  x = await call(A, 'POST', '/api/airtime/buy', { kind: 'airtime', network: 'mtn', phone: '08011111111', amount: '1500' }); ok(x.s === 400 && /a day/.test(x.j.error), 'the daily limit is kept (₦900 spent, ₦1,500 more refused)', JSON.stringify(x.j));
  x = await call(A, 'POST', '/api/airtime/buy', { kind: 'airtime', network: 'mtn', phone: '12345', amount: '100' }); ok(x.s === 400 && /11 digits/.test(x.j.error), 'a wrong phone number is refused', JSON.stringify(x.j));
  x = await call(A, 'POST', '/api/airtime/buy', { kind: 'airtime', network: 'mtn', phone: '08011111111', amount: '20' }); ok(x.s === 400, 'below ₦50 is refused', JSON.stringify(x.j));
  x = await call(A, 'POST', '/api/airtime/buy', { kind: 'airtime', network: '9mobile', phone: '08044444444', amount: '100' }); ok(x.j.status === 'refunded', 'when VTpass is out of money the purchase is refunded', JSON.stringify(x.j));
  ok(((await call(O, 'GET', '/api/notifications')).j.items || []).some((n) => n.title === 'Top up VTpass'), 'the Owner is told to top up VTpass');
  sh(`UPDATE airtime SET created_at = datetime('now','-10 minutes') WHERE id = ${pid}`);
  inbox.vtRequery = 'delivered';
  await fetch(B + '/__scheduled?cron=' + encodeURIComponent('*/5 * * * *')); await new Promise((r) => setTimeout(r, 1500));
  x = await call(O, 'GET', '/api/admin/airtime');
  ok(x.s === 200 && x.j.items.find((v) => v.id === pid)?.status === 'delivered', 'the 5-minute check confirms the slow one was sent', JSON.stringify(x.j.items?.find((v) => v.id === pid)));
  ok(x.j.connected && x.j.enabled && x.j.vt_balance_kobo === 4825050 && x.j.month_count === 3, 'Management sees purchases, totals and the VTpass balance', JSON.stringify({ ...x.j, items: x.j.items.length }));
  ok(((await call(A, 'GET', '/api/wallet')).j.ledger || []).some((l) => l.kind === 'airtime_refund'), 'refunds show on the Wallet statement');
  x = await call(F, 'PUT', '/api/admin/airtime/settings', { enabled: false, daily: '0' }); ok(x.s === 403, 'Finance cannot change the airtime settings', x.s);
  x = await call(O, 'PUT', '/api/admin/airtime/settings', { enabled: false, daily: '2000' }); ok(x.s === 200, 'switched off again');
  x = await call(A, 'POST', '/api/airtime/buy', { kind: 'airtime', network: 'mtn', phone: '08011111111', amount: '100' }); ok(x.s === 400 && /not switched on/.test(x.j.error), 'nobody can buy while it is off', JSON.stringify(x.j));
  delete inbox.vtRequery;
}
console.log('First login, guarantor deadline, bank name check, deleting staff');
{
  const sh = (sql) => execSync(`npx wrangler d1 execute DB --local -c wrangler.test.toml --command "${sql}"`, { stdio: 'ignore', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  const K = 'kemi@test.local'; PORTAL[K] = 'staff';
  const k = await mk(K, 'Kemi Lawal', 'staff'); ok(k.id, 'create Kemi');
  let x = await call(K, 'POST', '/api/session'); ok(x.s === 428 && x.j.code === 'password_change_required', 'a new staff member starts with the password, not the authenticator', JSON.stringify(x.j));
  await call(K, 'POST', '/api/me/password-changed');
  x = await call(K, 'POST', '/api/policy/accept', { version: pol.j.policy.version, agree: true }); ok(x.s === 200, 'the policy can be accepted before the authenticator', JSON.stringify(x.j));
  x = await call(K, 'PUT', '/api/me/profile-form', { values: { ...goodProfile, personal_email: 'kemi@example.com' }, photo_file_id: await up(K, 'profile') }); ok(x.s === 200, 'the profile can be filled in', JSON.stringify(x.j));
  await setPin(K, '481526');
  x = await call(K, 'GET', '/api/banks/resolve?bank_code=999&account_number=1111111111'); ok(x.s === 200 && x.j.account_name === 'LAWAL KEMI BLESSING' && x.j.matches, 'the account name appears while typing and matches', JSON.stringify(x.j));
  x = await call(K, 'GET', '/api/banks/resolve?bank_code=999&account_number=0000000000'); ok(x.s === 200 && x.j.account_name === 'JOHN DOE' && !x.j.matches, 'someone else’s account is shown as not matching', JSON.stringify(x.j));
  x = await call(K, 'GET', '/api/banks/resolve?bank_code=999&account_number=9999999999'); ok(x.s === 400 && /could not find/.test(x.j.error), 'an unknown account is explained', JSON.stringify(x.j));
  x = await call(K, 'GET', '/api/banks/resolve?bank_code=999&account_number=2222222222'); ok(x.s === 200 && x.j.matches === true && x.j.surname === 'LAWAL', 'same surname, other first name: accepted', JSON.stringify(x.j));
  x = await call(K, 'GET', '/api/banks/resolve?bank_code=999&account_number=3333333333'); ok(x.s === 200 && x.j.matches === false, 'first name only, different surname: refused', JSON.stringify(x.j));
  x = await call(K, 'POST', '/api/me/bank', { bank_name: 'Test Bank', bank_code: '999', bank_account_no: '0000000000', bank_account_name: 'Kemi Lawal' }); ok(x.s === 400 && /is not in this name/.test(x.j.error), 'a bank account in another name is refused, whatever name is typed', JSON.stringify(x.j));
  x = await call(K, 'POST', '/api/me/bank', { bank_name: 'Test Bank', bank_code: '999', bank_account_no: '1111111111', bank_account_name: 'typed name is ignored' }); ok(x.s === 200, 'her own account is accepted', JSON.stringify(x.j));
  x = await call(O, 'GET', '/api/admin/staff/' + k.id); ok(x.j.staff.bank_change_request?.bank_account_name === 'LAWAL KEMI BLESSING' && x.j.staff.bank_change_request.verified, 'HR sees the name from the bank, marked as confirmed', JSON.stringify(x.j.staff.bank_change_request));
  x = await call(K, 'GET', '/api/dashboard'); ok(x.s === 200, 'the dashboard opens before the authenticator is set up', x.s);
  x = await call(K, 'POST', '/api/session'); ok(x.s === 200 && x.j.mfa_enabled === false, 'the app knows the authenticator is still to do', JSON.stringify(x.j?.mfa_enabled));
  x = await call(K, 'GET', '/api/leave'); ok(x.s === 401 && x.j.code === 'mfa_setup_required', 'other pages wait for the authenticator', JSON.stringify(x.j));
  await secureLogin(K, 'staff');
  x = await call(K, 'GET', '/api/leave'); ok(x.s === 200, 'everything works once it is set up', x.s);
  // 24 hours for the guarantor forms.
  x = await call(K, 'GET', '/api/me/guarantors'); ok(x.j.due_at && x.j.seconds_left > 86000 && x.j.seconds_left <= 86400 && x.j.to_do.length >= 3, 'the 24-hour countdown starts', JSON.stringify([x.j.seconds_left, x.j.to_do]));
  const due1 = x.j.due_at;
  x = await call(K, 'GET', '/api/me/guarantors'); ok(x.j.due_at === due1, 'reloading does not restart the countdown');
  x = await call(F, 'GET', '/api/me/guarantors'); ok(x.s !== 200 || !x.j.due_at, 'Management accounts have no countdown', JSON.stringify(x.j?.due_at));
  sh(`UPDATE staff SET guarantor_due_at = 1000 WHERE id = ${k.id}`);
  x = await call(K, 'GET', '/api/dashboard'); ok(x.s === 423 && x.j.code === 'guarantor_locked' && /contact management/i.test(x.j.error), 'after 24 hours the account is paused', JSON.stringify(x.j));
  x = await call(K, 'GET', '/api/me/guarantors'); ok(x.s === 423, 'even the guarantor page waits for management', x.s);
  x = await call(K, 'GET', '/api/me'); ok(x.s === 200, 'they can still see who they are and log out', x.s);
  ok(((await call(O, 'GET', '/api/notifications')).j.items || []).some((n) => n.title === 'Account paused: guarantors missing'), 'management are told the account was paused');
  x = await call(O, 'GET', `/api/admin/staff/${k.id}/guarantors`); ok(x.j.deadline?.paused, 'the staff page shows it as paused', JSON.stringify(x.j.deadline));
  x = await call(A, 'POST', `/api/admin/staff/${k.id}/guarantor-extend`); ok(x.s === 403, 'staff cannot reactivate accounts', x.s);
  x = await call(O, 'POST', `/api/admin/staff/${k.id}/guarantor-extend`); ok(x.s === 200 && x.j.due_at > Date.now() / 1000 + 86000, 'management reactivate it for another 24 hours', JSON.stringify(x.j));
  x = await call(K, 'GET', '/api/dashboard'); ok(x.s === 200, 'the dashboard works again', x.s);
  ok(((await call(K, 'GET', '/api/notifications')).j.items || []).some((n) => n.title === 'Your account is active again'), 'Kemi is told she has 24 hours');
  // Management removes wrong bank details.
  x = await call(A, 'DELETE', `/api/admin/staff/${k.id}/bank`); ok(x.s === 403 || x.s === 401, 'staff cannot delete bank details', x.s);
  x = await call(O, 'DELETE', `/api/admin/staff/${k.id}/bank`, { reason: 'Wrong account number.' }); ok(x.s === 200, 'management delete the bank details', JSON.stringify(x.j));
  x = await call(K, 'GET', '/api/dashboard'); ok(x.s === 428 && x.j.code === 'profile_required', 'Kemi must add her bank details again before continuing', JSON.stringify(x.j));
  ok(((await call(K, 'GET', '/api/notifications')).j.items || []).some((n) => n.title === 'Please add your bank details again' && /Wrong account number/.test(n.body)), 'Kemi is told why');
  // Deleting a staff member.
  await call(F, 'POST', '/api/admin/payments', { category: 'bonus', period: 'Delete test', items: [{ staff_id: k.id, amount: '50' }] });
  x = await call(O, 'DELETE', `/api/admin/staff/${k.id}`, { confirm_name: 'Kemi Lawal' }); ok(x.s === 400 && /waiting for approval/.test(x.j.error), 'deleting waits while a payment is pending', JSON.stringify(x.j));
  const pid = (await call(O, 'GET', '/api/admin/payments?status=pending')).j.items.find((p) => p.staff_id === k.id)?.id;
  await call(O, 'POST', `/api/admin/payments/${pid}/decide`, { approve: false, note: 'Test' });
  x = await call(A, 'DELETE', `/api/admin/staff/${k.id}`, { confirm_name: 'Kemi Lawal' }); ok(x.s === 403 || x.s === 401, 'staff cannot delete anyone', x.s);
  x = await call(M, 'DELETE', `/api/admin/staff/${(await call(O, 'GET', '/api/me')).j.user.id}`, { confirm_name: 'x' }); ok(x.s === 403 || x.s === 400, 'nobody can delete the owner', x.s);
  x = await call(O, 'DELETE', `/api/admin/staff/${k.id}`, { confirm_name: 'Kemi' }); ok(x.s === 400 && /full name/.test(x.j.error), 'the full name must be typed to confirm', JSON.stringify(x.j));
  x = await call(O, 'DELETE', `/api/admin/staff/${k.id}`, { confirm_name: '  kemi   LAWAL ' }); ok(x.s === 200, 'management delete Kemi', JSON.stringify(x.j));
  x = await call(K, 'POST', '/api/session'); ok(x.s === 403 && x.j.code === 'not_staff', 'her login no longer works', JSON.stringify(x.j));
  x = await call(O, 'GET', '/api/admin/staff'); ok(!x.j.items.some((s) => s.id === k.id || /Kemi/.test(s.full_name)), 'she is gone from the staff list');
  x = await call(O, 'GET', '/api/admin/staff/' + k.id); ok(x.s === 404, 'her staff page is gone', x.s);
  x = await call(O, 'DELETE', `/api/admin/staff/${k.id}`, { confirm_name: 'Former staff #' + k.id }); ok(x.s === 404, 'she cannot be deleted twice', x.s);
}
console.log('Payslips, ID card, celebrations');
{
  const sh2 = (sql) => execSync(`npx wrangler d1 execute DB --local -c wrangler.test.toml --command "${sql}"`, { stdio: 'ignore', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  const raw = async (who, path) => {
    const hd = { authorization: 'Bearer dev:' + who, 'x-portal': PORTAL[who] || 'staff', 'x-device': dev(who) };
    if (MFA[who]) hd['x-mfa'] = MFA[who];
    const r = await fetch(B + path, { headers: hd });
    return { s: r.status, type: r.headers.get('content-type') || '', text: Buffer.from(await r.arrayBuffer()).toString('latin1') };
  };
  // An earlier check locked Ada on purpose (too many refused pages). She unlocks with her authenticator code.
  sh2("UPDATE staff SET must_change_password = 0, temp_password = NULL WHERE email = 'ada@test.local'");
  await secureLogin(A);
  const me = (await call(A, 'GET', '/api/me')).j;
  const adaId = me.id || me.user?.id;
  const month = today.slice(0, 7);
  let x = await call(A, 'GET', '/api/me/payslips'); ok(x.s === 200 && x.j.items.some((p) => p.month === month && p.earned_kobo > 0), 'staff see their payslip months', JSON.stringify(x.j).slice(0, 200));
  let p = await raw(A, '/api/me/payslip?month=' + month);
  ok(p.s === 200 && p.type.includes('application/pdf') && p.text.startsWith('%PDF-1.4') && p.text.includes('%%EOF'), 'payslip is a PDF file', p.s + ' ' + p.type + ' ' + p.text.slice(0, 40));
  ok(p.text.includes('(PAYSLIP)') && p.text.includes('(Ada Obi)') && p.text.includes('(Total earnings)') && p.text.includes('(NET PAY)'), 'payslip shows name, earnings and net pay');
  const nairaOk = me.can_see_naira || me.settings?.can_see_naira;
  ok(nairaOk ? /\(NGN [\d,]+\.\d\d\)/.test(p.text) : !/\(NGN [\d,]+\.\d\d\)/.test(p.text), 'staff payslip follows the Naira rule', nairaOk);
  const pdfObjs = (p.text.match(/^\d+ 0 obj$/gm) || []).length;
  const xrefCount = Number((p.text.match(/xref\n0 (\d+)/) || [])[1]);
  ok(xrefCount === pdfObjs + 1, 'PDF index matches its contents', `${xrefCount} vs ${pdfObjs}`);
  const off = Number((p.text.match(/startxref\n(\d+)/) || [])[1]); ok(off > 0 && p.text.slice(off, off + 4) === 'xref', 'PDF index position is right');
  x = await call(A, 'GET', '/api/me/payslip?month=2099-01'); ok(x.s === 400, 'future month refused', x.s);
  p = await raw(F, `/api/admin/staff/${adaId}/payslip?month=${month}`); ok(p.s === 200 && /\(NGN [\d,]+\.\d\d\)/.test(p.text), 'Finance downloads a payslip in Naira', p.s);
  // ID card
  x = await call(A, 'GET', '/api/me/id-card'); ok(x.s === 200 && /^\/verify\.html#t=[\w-]{20,}$/.test(x.j.verify_path) && x.j.full_name === 'Ada Obi', 'staff get an ID card with a QR link', JSON.stringify(x.j).slice(0, 200));
  const t1 = x.j.verify_path.split('t=')[1];
  x = await call(A, 'GET', '/api/me/id-card'); ok(x.j.verify_path.endsWith(t1), 'the card stays the same');
  let v = await (await fetch(B + '/api/verify?t=' + t1)).json(); ok(v.valid === true && v.full_name === 'Ada Obi' && !('email' in v) && !('phone' in v), 'scanning shows a valid card, without private details', JSON.stringify(v));
  v = await (await fetch(B + '/api/verify?t=nonsense-token-that-is-fake')).json(); ok(v.valid === false, 'an unknown card is not valid');
  x = await call(O, 'POST', `/api/admin/staff/${adaId}/id-card`); ok(x.s === 200, 'owner issues a new card', x.s);
  v = await (await fetch(B + '/api/verify?t=' + t1)).json(); ok(v.valid === false, 'the old card stops working');
  x = await call(A, 'GET', '/api/me/id-card'); const t2 = x.j.verify_path.split('t=')[1]; ok(t2 && t2 !== t1, 'the staff member sees the new card');
  sh2(`UPDATE staff SET status = 'exited' WHERE id = ${adaId}`);
  v = await (await fetch(B + '/api/verify?t=' + t2)).json(); ok(v.valid === false && /no longer works/.test(v.reason) && !v.photo_url, 'a card of someone who left shows as not valid', JSON.stringify(v));
  sh2(`UPDATE staff SET status = 'active' WHERE id = ${adaId}`);
  // Birthday and work anniversary
  const yrs = 3, joined = (Number(today.slice(0, 4)) - yrs) + today.slice(4);
  sh2(`UPDATE staff SET profile_data = json_set(profile_data, '$.date_of_birth', '1995${today.slice(4)}'), date_joined = '${joined}' WHERE id = ${adaId}`);
  x = await call(A, 'GET', '/api/celebrations');
  ok(x.s === 200 && x.j.mine.some((g) => g.kind === 'birthday' && g.title.startsWith('Happy birthday, Ada')) && x.j.mine.some((g) => g.kind === 'anniversary' && g.years === yrs), 'staff see their own birthday and anniversary greeting', JSON.stringify(x.j));
  await call(A, 'GET', '/api/celebrations');
  const notes = ((await call(A, 'GET', '/api/notifications')).j.items || []).filter((n) => n.title.startsWith('Happy birthday, Ada'));
  ok(notes.length === 1, 'the birthday message is sent once only', notes.length);
  x = await call(M, 'GET', '/api/celebrations'); ok(x.j.team.some((e) => e.name === 'Ada Obi' && e.kind === 'birthday'), 'colleagues see who is celebrating', JSON.stringify(x.j.team));
  x = await call(O, 'PUT', '/api/admin/settings', { celebrate_team: '0' }); ok(x.s === 200, 'Management can turn off the team box', JSON.stringify(x.j));
  x = await call(M, 'GET', '/api/celebrations'); ok(x.j.team.length === 0, 'with it off, colleagues see nothing');
  x = await call(A, 'GET', '/api/celebrations'); ok(x.j.mine.length === 2, 'the person still gets their own greeting');
  await call(O, 'PUT', '/api/admin/settings', { celebrate_team: '1' });
  x = await call(O, 'PUT', '/api/admin/settings', { celebrate_team: 'yes' }); ok(x.s === 400, 'a wrong value is refused', x.s);
  // Last, because refused pages count towards Ada's automatic lock.
  x = await call(A, 'GET', `/api/admin/staff/${adaId}/payslips`); ok(x.s === 403 || x.s === 401, 'staff cannot open other payslips', x.s);
  x = await call(A, 'POST', `/api/admin/staff/${adaId}/id-card`); ok(x.s === 403 || x.s === 401, 'staff cannot reissue cards', x.s);
}
console.log('Advances & loans, expenses, training, KPI targets');
{
  const sh3 = (sql) => execSync(`npx wrangler d1 execute DB --local -c wrangler.test.toml --command "${sql}"`, { stdio: 'ignore', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  // The last Stage 2 checks locked Ada again on purpose (refused pages); she unlocks with her authenticator code.
  sh3("UPDATE staff SET must_change_password = 0, temp_password = NULL, can_see_naira = 1 WHERE email = 'ada@test.local'"); // amounts below are typed in Naira
  await secureLogin(A);
  const me0 = (await call(A, 'GET', '/api/me')).j;
  const adaU = me0.user || me0;
  const adaId = adaU.id;
  const month = today.slice(0, 7);
  const wal = async () => (await call(A, 'GET', '/api/wallet')).j;
  // ---- advances and loans ----
  let x = await call(A, 'GET', '/api/me/loans'); ok(x.s === 200 && /not open for you/.test(x.j.not_eligible) && !x.j.rules.eligible, 'nobody can borrow until Management opens it for them', JSON.stringify(x.j).slice(0, 200));
  x = await call(A, 'POST', '/api/me/loans', { kind: 'advance', amount: '5000', reason: 'Transport money until payday' }); ok(x.s === 400 && /not open/.test(x.j.error), 'a request without permission is refused', JSON.stringify(x.j));
  x = await call(M, 'GET', '/api/admin/loan-people'); ok(x.s === 403, 'only payment approvers set who can borrow', x.s);
  x = await call(F, 'GET', '/api/admin/loan-people'); ok(x.s === 200 && x.j.items.some((p) => p.id === adaId && !p.loan_eligible), 'approvers see everyone and their record', x.s);
  const finId = (await call(F, 'GET', '/api/me')).j.user.id;
  x = await call(F, 'PUT', `/api/admin/loan-people/${finId}`, { loan: true, loan_limit: '500000', max_months: 6 }); ok(x.s === 403, 'nobody sets their own borrowing', x.s);
  x = await call(F, 'PUT', `/api/admin/loan-people/${adaId}`, { loan: true, loan_limit: '500', max_months: 3 }); ok(x.s === 400, 'a limit must be at least ₦1,000', x.s);
  x = await call(F, 'PUT', `/api/admin/loan-people/${adaId}`, { loan: true, loan_limit: '200000', max_months: 3, cap: '100000' }); ok(x.s === 400, 'the highest limit cannot be below the limit', x.s);
  x = await call(F, 'PUT', `/api/admin/loan-people/${adaId}`, { advance: true, advance_limit: '250000', loan: true, loan_limit: '200000', max_months: 3, cap: '260000', note: 'Reliable', message: 'Congratulations, Ada! You can now borrow up to ₦200,000.' }); ok(x.s === 200, 'Finance opens borrowing for Ada with her own limit', JSON.stringify(x.j));
  x = await call(A, 'GET', '/api/notifications'); ok((x.j.items || x.j).some((n) => /You are now eligible for a salary advance and a staff loan/.test(n.title) && /Congratulations, Ada/.test(n.body)), 'Ada gets Management’s message', '');
  x = await call(A, 'GET', '/api/me/loans'); ok(x.s === 200 && x.j.not_eligible === '' && x.j.rules.max_months === 3 && x.j.rules.limit_kobo === 20000000 && x.j.rules.growth_pct === 20, 'Ada sees her own limit and repayment time', JSON.stringify(x.j.rules));
  ok(!JSON.stringify(x.j).includes('Reliable'), 'staff do not see Management’s private note');
  x = await call(A, 'POST', '/api/me/loans', { kind: 'loan', amount: '300000', months: 3, reason: 'School fees for my children' }); ok(x.s === 400 && /Your loan limit is/.test(x.j.error), 'more than her limit is refused', JSON.stringify(x.j));
  x = await call(A, 'POST', '/api/me/loans', { kind: 'loan', amount: '30000', months: 3, reason: 'short' }); ok(x.s === 400, 'a reason is needed', x.s);
  x = await call(A, 'POST', '/api/me/loans', { kind: 'loan', amount: '30000', months: 3, reason: 'School fees for my children' }); ok(x.s === 200, 'staff ask for a loan', JSON.stringify(x.j));
  const loanId = x.j.id;
  x = await call(A, 'POST', '/api/me/loans', { kind: 'advance', amount: '5000', reason: 'Another request please' }); ok(x.s === 400, 'only one request at a time', x.s);
  x = await call(M, 'GET', '/api/admin/loans'); ok(x.s === 403, 'people who cannot approve money do not see loans', x.s);
  x = await call(F, 'GET', '/api/admin/loans'); ok(x.s === 200 && x.j.items.some((l) => l.id === loanId && l.monthly_kobo === 1000000), 'Finance sees the request', JSON.stringify(x.j).slice(0, 200));
  const w0 = await wal();
  x = await call(F, 'POST', `/api/admin/loans/${loanId}/decide`, { approve: false }); ok(x.s === 400, 'declining needs a reason', x.s);
  x = await call(F, 'POST', `/api/admin/loans/${loanId}/decide`, { approve: true }); ok(x.s === 200 && x.j.status === 'active', 'Finance approves the loan', JSON.stringify(x.j));
  x = await call(F, 'POST', `/api/admin/loans/${loanId}/decide`, { approve: true }); ok(x.s === 400, 'it cannot be approved twice', x.s);
  let w1 = await wal(); ok(w1.balance_kobo - w0.balance_kobo === 3000000, 'the loan is paid into the Wallet', w1.balance_kobo - w0.balance_kobo);
  x = await call(A, 'GET', '/api/me/loans'); let L = x.j.items.find((l) => l.id === loanId);
  ok(L.status === 'active' && L.due_now_kobo === 0 && L.remaining_kobo === 3000000, 'repayments start next month', JSON.stringify(L));
  // Pretend the first repayment month has come, then release a salary: the repayment comes out of it.
  sh3(`UPDATE loans SET first_month = '${month}' WHERE id = ${loanId}`);
  x = await call(F, 'POST', '/api/admin/payments', { category: 'salary', period: 'Loan test', items: [{ staff_id: adaId, amount: '20000' }] });
  await call(O, 'POST', `/api/admin/payments/${x.j.ids[0]}/decide`, { approve: true });
  w1 = await wal();
  x = await call(O, 'POST', '/api/admin/salary/release', { staff_ids: [adaId] }); ok(x.s === 200 && x.j.released[0]?.amount_kobo === 1000000, 'the monthly repayment comes out of the salary first', JSON.stringify(x.j));
  let w2 = await wal(); ok(w2.balance_kobo - w1.balance_kobo === 1000000 && w2.ledger.some((l) => l.kind === 'loan_repayment' && l.account === 'salary' && l.amount_kobo === -1000000), 'the rest of the salary reaches the Wallet', w2.balance_kobo - w1.balance_kobo);
  x = await call(A, 'GET', '/api/me/loans'); L = x.j.items.find((l) => l.id === loanId); ok(L.repaid_kobo === 1000000 && L.due_now_kobo === 0, 'one month is paid back', JSON.stringify(L));
  x = await call(F, 'POST', '/api/admin/payments', { category: 'salary', period: 'Loan test 2', items: [{ staff_id: adaId, amount: '5000' }] });
  await call(O, 'POST', `/api/admin/payments/${x.j.ids[0]}/decide`, { approve: true });
  x = await call(O, 'POST', '/api/admin/salary/release', { staff_ids: [adaId] }); ok(x.j.released[0]?.amount_kobo === 500000, 'nothing more is taken in the same month', JSON.stringify(x.j));
  x = await call(A, 'POST', `/api/me/loans/${loanId}/repay`, { amount: '5000' }); ok(x.s === 200 && x.j.taken_kobo === 500000, 'staff pay part back early', JSON.stringify(x.j));
  x = await call(A, 'POST', `/api/me/loans/${loanId}/repay`, { all: true }); ok(x.s === 200 && x.j.remaining_kobo === 0, 'staff pay back the rest', JSON.stringify(x.j));
  x = await call(A, 'GET', '/api/me/loans'); ok(x.j.items.find((l) => l.id === loanId).status === 'repaid' && x.j.not_eligible === '', 'the loan is marked paid back', JSON.stringify(x.j.items[0]));
  ok(x.j.rules.limit_kobo === 24000000 && x.j.rules.on_time === 1, 'paying on time raises her limit by 20% (₦200,000 → ₦240,000)', JSON.stringify(x.j.rules));
  x = await call(A, 'GET', '/api/notifications'); ok((x.j.items || x.j).some((n) => /fully paid back/.test(n.title)), 'staff are told when it is paid back');
  x = await call(A, 'POST', '/api/me/loans', { kind: 'advance', amount: '5000', reason: 'Transport money until payday' }); const adv = x.j.id; ok(x.s === 200, 'staff ask for an advance');
  x = await call(F, 'POST', `/api/admin/loans/${adv}/decide`, { approve: false, note: 'Please wait until next month.' }); ok(x.s === 200 && x.j.status === 'rejected', 'an advance can be declined with a reason');
  x = await call(A, 'POST', '/api/me/loans', { kind: 'advance', amount: '5000', reason: 'Transport money until payday' }); const adv2 = x.j.id;
  x = await call(A, 'POST', `/api/me/loans/${adv2}/cancel`); ok(x.s === 200, 'staff can cancel a waiting request');
  // ---- paying back by card into the company account; late repayments; limit growth stops at the ceiling ----
  { let y = await call(A, 'POST', '/api/me/loans', { kind: 'advance', amount: '10000', reason: 'Transport money until payday' }); const cid = y.j.id;
    await call(F, 'POST', `/api/admin/loans/${cid}/decide`, { approve: true });
    sh3(`UPDATE loans SET first_month = '${month}' WHERE id = ${cid}`);
    y = await call(A, 'GET', '/api/me/loans'); let C = y.j.items.find((l) => l.id === cid);
    ok(C.next_due && C.next_due.amount_kobo === 1000000 && /^\d{4}-\d{2}-20$/.test(C.next_due.date) && y.j.card_pay === true, 'staff see the next payment and its due date', JSON.stringify(C.next_due));
    y = await call(A, 'POST', `/api/me/loans/${cid}/card`, { amount: '4000' }); const ref = y.j.reference;
    ok(y.s === 200 && /^https:\/\/checkout\.paystack\.test\//.test(y.j.url) && /^RNL-/.test(ref), 'paying by card opens Paystack checkout', JSON.stringify(y.j));
    ok(inbox.charges[ref]?.amount === 400000 && inbox.charges[ref]?.metadata?.loan_id === cid && /#\/loans$/.test(inbox.charges[ref]?.callback_url), 'the right amount and loan are sent to Paystack', JSON.stringify(inbox.charges[ref]));
    y = await call(F, 'POST', '/api/me/loans/verify-card', { reference: ref }); ok(y.s === 404, 'nobody can confirm someone else’s payment', y.s);
    const wb = (await wal()).balance_kobo;
    y = await call(A, 'POST', '/api/me/loans/verify-card', { reference: ref }); ok(y.s === 200 && y.j.status === 'paid' && y.j.paid_kobo === 400000, 'the payment is checked with Paystack and counted', JSON.stringify(y.j));
    y = await call(A, 'POST', '/api/me/loans/verify-card', { reference: ref }); ok(y.j.status === 'paid', 'checking again is safe');
    y = await call(A, 'GET', '/api/me/loans'); C = y.j.items.find((l) => l.id === cid);
    ok(C.repaid_kobo === 400000 && C.remaining_kobo === 600000 && y.j.card_payments.length === 1, 'it counts once, and shows under card payments', JSON.stringify({ r: C.repaid_kobo, p: y.j.card_payments.length }));
    ok((await wal()).balance_kobo === wb, 'the Wallet is not touched by a card payment', 'wallet changed');
    // Paying more than is owed: the extra goes into the Wallet.
    inbox.chargeExtra = 100000;
    y = await call(A, 'POST', `/api/me/loans/${cid}/card`, { all: true }); const ref2 = y.j.reference;
    y = await call(A, 'POST', '/api/me/loans/verify-card', { reference: ref2 }); inbox.chargeExtra = 0;
    y = await call(A, 'GET', '/api/me/loans'); C = y.j.items.find((l) => l.id === cid);
    ok(C.status === 'repaid' && (await wal()).balance_kobo === wb + 100000, 'the loan is paid back and the extra ₦1,000 goes to the Wallet', JSON.stringify({ s: C.status }));
    ok(y.j.rules.advance_limit_kobo === 26000000 && y.j.rules.limit_kobo === 24000000, 'an on-time advance raises the advance limit, only up to the highest limit set (₦260,000)', JSON.stringify(y.j.rules));
    // A failed card payment counts nothing.
    y = await call(A, 'POST', '/api/me/loans', { kind: 'loan', amount: '20000', months: 2, reason: 'Rent balance for this month' }); const lid3 = y.j.id;
    await call(F, 'POST', `/api/admin/loans/${lid3}/decide`, { approve: true });
    inbox.chargeStatus = 'failed';
    y = await call(A, 'POST', `/api/me/loans/${lid3}/card`, { amount: '5000' }); y = await call(A, 'POST', '/api/me/loans/verify-card', { reference: y.j.reference }); inbox.chargeStatus = '';
    ok(y.j.status === 'failed', 'a failed card payment counts nothing', JSON.stringify(y.j));
    // Late: the first repayment month was last month and nothing was paid.
    const prev = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7) - 2, 1)).toISOString().slice(0, 7);
    sh3(`UPDATE loans SET first_month = '${prev}' WHERE id = ${lid3}`);
    y = await call(O, 'POST', '/api/admin/loans/run-reminders', { date: `${month}-18` }); ok(y.s === 200 && y.j.sent >= 1, 'reminders go out (late from last month)', JSON.stringify(y.j));
    y = await call(O, 'POST', '/api/admin/loans/run-reminders', { date: `${month}-18` }); ok(y.j.sent === 0, 'the same reminder is not sent twice', JSON.stringify(y.j));
    y = await call(F, 'GET', '/api/admin/loans?status=active'); const B = y.j.items.find((l) => l.id === lid3);
    ok(B && B.late_months === 1 && B.overdue_kobo === (Number(today.slice(8, 10)) > 20 ? 2000000 : 1000000) && y.j.overdue_count >= 1 && y.j.overdue_kobo >= 1000000, 'the loan book shows it as overdue', JSON.stringify({ late: B?.late_months, o: B?.overdue_kobo, c: y.j.overdue_count }));
    y = await call(A, 'POST', `/api/me/loans/${lid3}/repay`, { all: true });
    y = await call(A, 'GET', '/api/me/loans'); ok(y.j.rules.limit_kobo === 24000000 && y.j.rules.late === 1 && y.j.items.find((l) => l.id === lid3).late_months === 1, 'a late loan does not raise the limit', JSON.stringify(y.j.rules));
    y = await call(F, 'PUT', `/api/admin/loan-people/${adaId}`, { advance: true, advance_limit: '260000', loan: false }); ok(y.s === 200 && y.j.closed.includes('loan'), 'Management can close loans but keep advances', JSON.stringify(y.j));
    y = await call(A, 'GET', '/api/me/loans'); ok(y.j.rules.advance && !y.j.rules.loan && y.j.not_eligible === '', 'then only salary advances are offered', JSON.stringify(y.j.rules));
    y = await call(A, 'POST', '/api/me/loans', { kind: 'loan', amount: '20000', months: 2, reason: 'Rent balance for this month' }); ok(y.s === 400 && /not open for you/.test(y.j.error), 'a loan request is refused', JSON.stringify(y.j));
    y = await call(A, 'POST', '/api/me/loans', { kind: 'advance', amount: '5000', reason: 'Transport money until payday' }); const padv = y.j.id; ok(y.s === 200, 'an advance request still works', JSON.stringify(y.j));
    y = await call(F, 'PUT', `/api/admin/loan-people/${adaId}`, { advance: false, loan: false, message: 'Dear Ada, you no longer qualify for salary advances at the moment.' }); ok(y.s === 200, 'Management can close borrowing for someone', JSON.stringify(y.j));
    y = await call(A, 'GET', '/api/notifications'); ok((y.j.items || y.j).some((n) => n.title === 'Update on your borrowing' && /no longer qualify/.test(n.body)), 'they get a message that they are not eligible any more', '');
    y = await call(A, 'GET', '/api/me/loans'); ok(y.j.items.find((l) => l.id === padv)?.status === 'rejected', 'their waiting request is declined', y.j.items.find((l) => l.id === padv)?.status);
    y = await call(A, 'GET', '/api/me/loans'); ok(/not open for you/.test(y.j.not_eligible), 'then they cannot ask', y.j.not_eligible);
    y = await call(M, 'POST', '/api/admin/loan-people/open-advances', { limit: '20000' }); ok(y.s === 403, 'only approvers open advances for everyone', y.s);
    y = await call(F, 'POST', '/api/admin/loan-people/open-advances', { limit: '20000' }); ok(y.s === 200 && y.j.opened >= 2, 'approvers open salary advances for everyone at once', JSON.stringify(y.j));
    y = await call(A, 'GET', '/api/me/loans'); ok(y.j.rules.advance && y.j.rules.advance_limit_kobo === 2000000 && !y.j.rules.loan, 'everyone can then take a salary advance', JSON.stringify(y.j.rules));
    y = await call(F, 'GET', '/api/me/loans'); ok(!y.j.rules.advance, 'the approver does not open advances for themselves', JSON.stringify(y.j.rules));
    await call(F, 'PUT', `/api/admin/loan-people/${adaId}`, { advance: true, advance_limit: '200000', loan: true, loan_limit: '200000', max_months: 3 }); }
  // ---- expense claims ----
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const fd = new FormData(); fd.append('file', new Blob([png], { type: 'image/png' }), 'receipt.png'); fd.append('purpose', 'receipt');
  x = await call(A, 'POST', '/api/files', fd); ok(x.s === 200, 'staff upload a receipt photo', JSON.stringify(x.j)); const rec = x.j.file.id;
  const claim = { category: 'transport', spent_on: today, amount: '2500', description: 'Taxi to deliver orders' };
  x = await call(A, 'POST', '/api/me/expenses', claim); ok(x.s === 400 && /receipt/.test(x.j.error), 'a receipt is required', JSON.stringify(x.j));
  x = await call(A, 'POST', '/api/me/expenses', { ...claim, receipt_file_id: rec, spent_on: '2099-01-01' }); ok(x.s === 400, 'a future date is refused', x.s);
  x = await call(A, 'POST', '/api/me/expenses', { ...claim, receipt_file_id: rec }); ok(x.s === 200, 'staff claim an expense', JSON.stringify(x.j)); const exp = x.j.id;
  x = await call(A, 'POST', '/api/me/expenses', { ...claim, receipt_file_id: rec }); ok(x.s === 400, 'the same receipt cannot be used twice', x.s);
  x = await call(M, 'GET', '/api/admin/expenses'); ok(x.s === 403, 'people who cannot approve money do not see claims', x.s);
  x = await call(F, 'GET', '/api/admin/expenses'); ok(x.j.items.some((e) => e.id === exp), 'Finance sees the claim');
  x = await call(F, 'GET', `/api/files/${rec}/link`); ok(x.s === 200 && x.j.url, 'Finance can open the receipt', x.s);
  const w3 = await wal();
  x = await call(F, 'POST', `/api/admin/expenses/${exp}/decide`, { approve: true }); ok(x.s === 200, 'Finance approves the claim', JSON.stringify(x.j));
  x = await call(F, 'POST', `/api/admin/expenses/${exp}/decide`, { approve: true }); ok(x.s === 400, 'a claim is paid once only', x.s);
  ok((await wal()).balance_kobo - w3.balance_kobo === 250000, 'the claim is paid into the Wallet');
  // ---- payslip shows deductions, the loan and the refund ----
  const ph = { authorization: 'Bearer dev:' + A, 'x-portal': 'staff', 'x-device': dev(A) }; if (MFA[A]) ph['x-mfa'] = MFA[A];
  const slip = Buffer.from(await (await fetch(B + '/api/me/payslip?month=' + month, { headers: ph })).arrayBuffer()).toString('latin1');
  ok(slip.includes('(Total deductions)') && slip.includes('(Salary advance or loan paid to your Wallet)') && slip.includes('(Expenses paid back to your Wallet)'), 'the payslip shows repayments as deductions, the loan and the refund');
  // ---- training ----
  x = await call(F, 'POST', '/api/admin/trainings', { title: 'Welcome', content_html: '<p>Hello there, welcome to the team.</p>' }); ok(x.s === 403, 'Finance cannot publish training', x.s);
  x = await call(M, 'POST', '/api/admin/trainings', { title: 'Welcome guide', content_html: '<p>Hi</p>' }); ok(x.s === 400, 'a document needs content or a file', x.s);
  x = await call(M, 'POST', '/api/admin/trainings', { title: 'Welcome guide', summary: 'Your first week', content_html: '<p>Welcome to RichNation. Clock in by 8:00 and send your daily report.</p><script>alert(1)</script>' }); ok(x.s === 200, 'Management publish a training document', JSON.stringify(x.j));
  const tr = x.j.id;
  x = await call(A, 'GET', '/api/me/trainings'); ok(x.j.to_read >= 1 && x.j.items.some((t) => t.id === tr && !t.read_at), 'staff see it as to read');
  x = await call(A, 'GET', '/api/me/trainings/' + tr); ok(x.s === 200 && !x.j.training.content_html.includes('<script'), 'the content is cleaned', x.j.training?.content_html);
  x = await call(A, 'POST', `/api/me/trainings/${tr}/read`); ok(x.s === 200, 'staff confirm they read it');
  x = await call(A, 'GET', '/api/me/trainings'); ok(x.j.items.find((t) => t.id === tr).read_at, 'it is marked as read');
  x = await call(M, 'GET', `/api/admin/trainings/${tr}/readers`); ok(x.j.items.some((p) => p.id === adaId && p.read_at) && x.j.items.some((p) => !p.read_at), 'Management see who has and has not read it');
  x = await call(M, 'POST', `/api/admin/trainings/${tr}/remind`); ok(x.s === 200 && x.j.reminded >= 1, 'Management remind those who have not read it', JSON.stringify(x.j));
  x = await call(M, 'PUT', '/api/admin/trainings/' + tr, { title: 'Welcome guide', summary: 'Your first week', content_html: '<p>Welcome to RichNation. Clock in by 8:30 now and send your daily report.</p>', reread: true }); ok(x.s === 200, 'Management update it and ask for a new read');
  x = await call(A, 'GET', '/api/me/trainings'); ok(!x.j.items.find((t) => t.id === tr).read_at, 'staff must read it again');
  const dep = (await call(O, 'GET', '/api/departments')).j.departments.find((d) => d.id !== adaU.department_id);
  x = await call(M, 'POST', '/api/admin/trainings', { title: 'Warehouse safety', content_html: '<p>Wear your safety boots in the warehouse at all times.</p>', department_id: dep.id }); const tr2 = x.j.id;
  x = await call(A, 'GET', '/api/me/trainings'); ok(!x.j.items.some((t) => t.id === tr2), 'a document for another department is not shown');
  x = await call(M, 'PUT', '/api/admin/trainings/' + tr, { archived: true }); x = await call(A, 'GET', '/api/me/trainings'); ok(!x.j.items.some((t) => t.id === tr), 'an archived document is hidden');
  // ---- KPI targets ----
  x = await call(F, 'POST', '/api/admin/kpis', { staff_ids: [adaId], month, title: 'New customers', target: 20 }); ok(x.s === 403, 'Finance cannot set targets', x.s);
  x = await call(O, 'POST', '/api/admin/kpis', { staff_ids: [adaId], month: '2020-01', title: 'New customers', target: 20 }); ok(x.s === 400, 'targets cannot be set for past months', x.s);
  x = await call(O, 'POST', '/api/admin/kpis', { staff_ids: [adaId], month, title: 'New customers', unit: 'customers', target: 20, reward: '10000' }); ok(x.s === 200, 'Management set a target with performance pay', JSON.stringify(x.j));
  const k1 = x.j.ids[0];
  x = await call(O, 'POST', '/api/admin/kpis', { staff_ids: [adaId], month, title: 'Orders delivered', target: 10, weight: 2 }); const k2 = x.j.ids[0];
  x = await call(A, 'GET', '/api/me/kpis'); ok(x.j.items.length === 2 && x.j.score === 0, 'staff see their targets', JSON.stringify(x.j).slice(0, 200));
  x = await call(A, 'PUT', '/api/me/kpis/' + k1, { actual: 10, note: 'Halfway there' }); ok(x.s === 200, 'staff update their progress');
  x = await call(A, 'GET', '/api/me/kpis'); ok(x.j.items.find((k) => k.id === k1).achievement === 50, 'progress is shown as a percentage');
  x = await call(A, 'GET', '/api/performance'); ok(x.j.performance.parts.kpi && x.j.performance.parts.kpi.max === 25, 'targets count in the performance score', JSON.stringify(x.j.performance.parts.kpi));
  x = await call(O, 'POST', `/api/admin/kpis/${k1}/close`, { actual: 15 }); ok(x.s === 200 && x.j.achievement === 75 && x.j.pay_kobo === 750000 && x.j.payment_id, 'closing pays in proportion, through payment approval', JSON.stringify(x.j));
  x = await call(O, 'GET', '/api/admin/payments?status=pending'); ok(x.j.items.some((p) => p.id && p.source === 'kpi:' + k1 && p.category === 'performance' && p.amount_kobo === 750000), 'the performance pay waits for approval');
  x = await call(A, 'PUT', '/api/me/kpis/' + k1, { actual: 20 }); ok(x.s === 400, 'a closed target cannot be changed by staff', x.s);
  x = await call(O, 'DELETE', '/api/admin/kpis/' + k2); ok(x.s === 200, 'an open target can be deleted');
  x = await call(O, 'PUT', '/api/admin/settings', { loan_growth_pct: '150' }); ok(x.s === 400, 'the limit increase is checked', x.s);
  x = await call(O, 'PUT', '/api/admin/settings', { loans_enabled: '0' }); x = await call(A, 'POST', '/api/me/loans', { kind: 'advance', amount: '5000', reason: 'Transport money until payday' }); ok(x.s === 400 && /switched off/.test(x.j.error), 'Management can switch loans off', JSON.stringify(x.j));
  await call(O, 'PUT', '/api/admin/settings', { loans_enabled: '1' });
}
console.log('Monthly summary');
{
  const month = today.slice(0, 7);
  let x = await call(O, 'GET', '/api/admin/summary?month=' + month); ok(x.s === 200 && x.j.payroll.total_kobo > 0 && x.j.withdrawals.paid >= 1 && typeof x.j.reports.late === 'number' && /PAYROLL/.test(x.j.text), 'the owner sees this month’s summary', JSON.stringify(x.j).slice(0, 300));
  x = await call(F, 'GET', '/api/admin/summary?month=' + month); ok(x.s === 403, 'finance cannot open it', x.s);
  x = await call(O, 'GET', '/api/admin/summary?month=2026-13'); ok(x.s === 400, 'a wrong month is refused', x.s);
  const before = inbox.email.length;
  x = await call(O, 'POST', '/api/admin/summary/send?month=' + month); ok(x.s === 200 && x.j.recipients >= 2, 'sent to the owner and admins', JSON.stringify(x.j));
  ok(inbox.email.slice(before).some((e) => /Monthly summary|at RichNation/.test(e.subject) && /Total approved pay/.test(e.text || e.html)), 'the email has the payroll total', JSON.stringify(inbox.email.slice(before).map((e) => e.subject)));
  ok(((await call(M, 'GET', '/api/notifications')).j.items || []).some((n) => n.title.startsWith('Monthly summary')), 'admins get it in the app too');
}
console.log('Main account and Wallet');
{
  const shm = (sql) => execSync(`npx wrangler d1 execute DB --local -c wrangler.test.toml --command "${sql}"`, { stdio: 'ignore', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  const finId = (await call(F, 'GET', '/api/me')).j.user?.id ?? (await call(F, 'GET', '/api/me')).j.id;
  const fx1 = await mk('fixed1@test.local', 'Fola Fixed', 'staff');
  const pf1 = await mk('perf1@test.local', 'Pere Performance', 'staff');
  shm(`UPDATE staff SET status = 'active', date_joined = '2025-01-01' WHERE id IN (${fx1.id}, ${pf1.id})`);
  let x = await call(F, 'PUT', `/api/admin/staff/${pf1.id}/salary`, { amount: '', currency: 'NGN', pay_type: 'performance', message: 'You are now performance-based.' }); ok(x.s === 200, 'Pere is performance-based', JSON.stringify(x.j));
  x = await call(M, 'POST', '/api/admin/salary/credit', { staff_ids: [fx1.id] }); ok(x.s === 403, 'only payment approvers add salaries by hand', x.s);
  x = await call(F, 'POST', '/api/admin/salary/credit', { staff_ids: [fx1.id, pf1.id] }); ok(x.s === 200 && x.j.credited.length === 1 && x.j.credited[0].amount_kobo === 10000000, 'the month’s salary goes into the Main account (fixed staff only)', JSON.stringify(x.j));
  x = await call(F, 'POST', '/api/admin/salary/credit', { staff_ids: [fx1.id] }); ok(x.s === 200 && x.j.credited.length === 0, 'a salary is added only once a month', JSON.stringify(x.j));
  x = await call(F, 'GET', '/api/admin/salary'); const row = x.j.items.find((r) => r.id === fx1.id); ok(row && row.salary_kobo === 10000000 && row.pay_type === 'fixed', 'Management see it in Main accounts', JSON.stringify(row));
  // deductions
  x = await call(M, 'POST', '/api/admin/deductions', { staff_id: fx1.id, amount: '5000', reason: 'Weekly target of 20 orders not met.' }); ok(x.s === 403, 'only payment approvers can deduct', x.s);
  x = await call(F, 'POST', '/api/admin/deductions', { staff_id: finId, amount: '5000', reason: 'Trying to deduct from myself.' }); ok(x.s === 403, 'nobody deducts from their own salary', x.s);
  x = await call(F, 'POST', '/api/admin/deductions', { staff_id: fx1.id, amount: '5000', reason: 'Late' }); ok(x.s === 400, 'a proper reason is needed', x.s);
  x = await call(F, 'POST', '/api/admin/deductions', { staff_id: fx1.id, amount: '60000', reason: 'Weekly target of 20 orders not met.' }); ok(x.s === 400 && /50%/.test(x.j.error), 'at most half of the month’s salary', JSON.stringify(x.j));
  x = await call(F, 'POST', '/api/admin/deductions', { staff_id: pf1.id, amount: '5000', reason: 'Weekly target of 20 orders not met.' }); ok(x.s === 400, 'no deductions for performance-based staff', x.s);
  x = await call(F, 'POST', '/api/admin/deductions', { staff_id: fx1.id, amount: '15000', reason: 'The weekly sales target of 20 orders was not met (12 orders).', advice: 'Follow up every customer enquiry the same day.' }); ok(x.s === 200, 'Finance deducts ₦15,000 with a reason and advice', JSON.stringify(x.j));
  const dId = x.j.id;
  x = await call(F, 'POST', '/api/admin/deductions', { staff_id: fx1.id, amount: '40000', reason: 'A second deduction that goes over the limit.' }); ok(x.s === 400 && /₦35,000/.test(x.j.error), 'what is left to deduct is shown', JSON.stringify(x.j));
  x = await call(F, 'GET', '/api/admin/salary'); ok(x.j.items.find((r) => r.id === fx1.id).salary_kobo === 8500000, 'the Main account goes down');
  x = await call(F, 'GET', '/api/admin/deductions'); ok(x.j.items.some((d) => d.id === dId && d.status === 'applied' && d.full_name === 'Fola Fixed'), 'the deduction is listed', JSON.stringify(x.j.items[0]));
  x = await call(A, 'POST', `/api/deductions/${dId}/appeal`, { text: 'This is not my deduction at all.' }); ok(x.s === 404, 'only the person can reply', x.s);
  x = await call(O, 'POST', `/api/admin/deductions/${dId}/decide`, { refund: false, note: '' }); ok(x.s === 400, 'keeping a deduction needs a note', x.s);
  x = await call(O, 'POST', `/api/admin/deductions/${dId}/decide`, { refund: false, note: 'The target was agreed in advance.' }); ok(x.s === 200 && x.j.status === 'kept', 'the owner keeps it', JSON.stringify(x.j));
  x = await call(F, 'POST', '/api/admin/deductions', { staff_id: fx1.id, amount: '5000', reason: 'Came in late three times this week.' }); const d2 = x.j.id; ok(x.s === 200, 'a second deduction');
  x = await call(F, 'POST', `/api/admin/deductions/${d2}/decide`, { refund: true }); ok(x.s === 200 && x.j.account === 'salary', 'given back to the Main account while the salary is still there', JSON.stringify(x.j));
  x = await call(F, 'GET', '/api/admin/salary'); ok(x.j.items.find((r) => r.id === fx1.id).salary_kobo === 8500000, 'the money is back');
  x = await call(F, 'POST', `/api/admin/deductions/${d2}/decide`, { refund: true }); ok(x.s === 400, 'it cannot be given back twice', x.s);
  // Ada replies to a deduction
  x = await call(F, 'POST', '/api/admin/salary/credit', { staff_ids: [a.id] }); ok(x.s === 200 && x.j.credited.length === 1, 'Ada’s salary (set in dollars) is converted and added', JSON.stringify(x.j));
  x = await call(F, 'POST', '/api/admin/deductions', { staff_id: a.id, amount: '1000', reason: 'Daily report missing on Monday and Tuesday.', advice: 'Send the report before 6 pm.' }); const dA = x.j.id; ok(x.s === 200, 'a deduction for Ada');
  x = await call(A, 'GET', '/api/wallet'); ok(x.j.main.type === 'fixed' && x.j.main.deducted_kobo === 100000 && x.j.deductions[0]?.advice === 'Send the report before 6 pm.', 'Ada sees the deduction, why and how to do better', JSON.stringify([x.j.main, x.j.deductions[0]]));
  ok(((await call(A, 'GET', '/api/notifications')).j.items || []).some((n) => n.title === 'Money deducted from your salary' && /Why: Daily report/.test(n.body)), 'Ada is told straight away');
  x = await call(A, 'POST', `/api/deductions/${dA}/appeal`, { text: 'No' }); ok(x.s === 400, 'a reply needs a few words', x.s);
  x = await call(A, 'POST', `/api/deductions/${dA}/appeal`, { text: 'I sent both reports by email because the portal was down.' }); ok(x.s === 200, 'Ada replies', JSON.stringify(x.j));
  x = await call(A, 'POST', `/api/deductions/${dA}/appeal`, { text: 'Replying a second time to the same deduction.' }); ok(x.s === 400, 'only one reply', x.s);
  ok(((await call(F, 'GET', '/api/notifications')).j.items || []).some((n) => n.title === 'A deduction was appealed'), 'approvers are told about the reply');
  x = await call(O, 'POST', `/api/admin/deductions/${dA}/decide`, { refund: true, note: 'Confirmed: the portal was down.' }); ok(x.s === 200 && x.j.status === 'refunded', 'the owner gives it back');
  x = await call(A, 'GET', '/api/wallet'); ok(x.j.main.deducted_kobo === 0 && x.j.deductions[0].status === 'refunded', 'Ada sees it was given back', JSON.stringify(x.j.main));
  // payday: the fixed salary moves to the Wallet; performance pay does not
  x = await call(F, 'POST', '/api/admin/payments', { category: 'performance', period: 'Test', items: [{ staff_id: pf1.id, amount: '50000' }] });
  await call(O, 'POST', `/api/admin/payments/${x.j.ids[0]}/decide`, { approve: true });
  x = await call(F, 'GET', '/api/admin/salary'); const p1 = x.j.items.find((r) => r.id === pf1.id); ok(p1 && p1.salary_kobo === 5000000 && !p1.reached && p1.target_kobo === 8000000, 'performance pay builds up in the Main account', JSON.stringify(p1));
  x = await call(F, 'POST', '/api/admin/salary/release', { staff_ids: [pf1.id] }); ok(x.s === 400 && /not reached/.test(x.j.error), 'it cannot move to the Wallet before the minimum', JSON.stringify(x.j));
  x = await call(F, 'POST', '/api/admin/payments', { category: 'bonus', period: 'Test', items: [{ staff_id: pf1.id, amount: '30000' }] });
  await call(O, 'POST', `/api/admin/payments/${x.j.ids[0]}/decide`, { approve: true });
  ok(((await call(F, 'GET', '/api/notifications')).j.items || []).some((n) => n.title === 'Ready to move to Wallet' && /Pere Performance/.test(n.body)), 'approvers are told the minimum is reached');
  x = await call(F, 'GET', '/api/admin/salary'); ok(x.j.items.find((r) => r.id === pf1.id).reached === true && x.j.ready >= 1, 'shown as ready', JSON.stringify(x.j.ready));
  x = await call(F, 'POST', '/api/admin/payday/run'); ok(x.s === 200 && x.j.released.some((r) => r.staff_id === fx1.id && r.amount_kobo === 8500000) && !x.j.released.some((r) => r.staff_id === pf1.id), 'payday moves what is left of the fixed salary to the Wallet', JSON.stringify(x.j));
  x = await call(F, 'POST', '/api/admin/deductions', { staff_id: fx1.id, amount: '1000', reason: 'Trying again after payday has passed.' }); ok(x.s === 400 && /not enough/.test(x.j.error), 'no deductions once the salary has moved', JSON.stringify(x.j));
  x = await call(F, 'POST', '/api/admin/salary/release', { staff_ids: [pf1.id] }); ok(x.s === 200 && x.j.released[0]?.amount_kobo === 8000000, 'Finance moves the performance pay to the Wallet', JSON.stringify(x.j));
  x = await call(F, 'GET', `/api/admin/staff/${pf1.id}/ledger`); ok((x.j.balance_kobo === 8000000 && x.j.salary_kobo === 0), 'it is now in the Wallet', JSON.stringify([x.s, x.j.balance_kobo, x.j.salary_kobo]));
  x = await call(F, 'GET', `/api/admin/staff/${fx1.id}/ledger`); ok(x.j.items.some((l) => l.kind === 'deduction') && x.j.items.some((l) => l.kind === 'deduction_refund'), 'deductions and refunds are in the statement');
  x = await call(O, 'PUT', '/api/admin/settings', { max_deduction_pct: '150', message: 'Testing.' }); ok(x.s === 400, 'the deduction limit is checked', x.s);
  x = await call(O, 'GET', '/api/admin/overview'); const te = x.j.top_earners;
  ok(te && te.items.length > 0 && te.items.every((r, k, arr) => k === 0 || arr[k - 1].earned_kobo >= r.earned_kobo) && te.items.some((r) => r.id === fx1.id && r.estimate_kobo >= r.earned_kobo), 'Management see top earning staff, highest first, with an estimate', JSON.stringify(te && te.items.slice(0, 3)));
  ok(!te.items.some((r) => r.full_name === 'Owner Test' || r.role === 'super_admin') && !('salary_amount' in te.items[0]), 'the list leaves out the Super Admin and raw salary settings');
  x = await call(M, 'GET', '/api/admin/overview'); ok(x.j.top_earners, 'admins see it too');
  x = await call(A, 'GET', '/api/revenue'); const rv = x.j;
  ok(x.s === 200 && rv.total_kobo > 0 && rv.by_type.some((t) => t.key === 'salary' && t.kobo > 0) && rv.by_type.reduce((a, t) => a + t.kobo, 0) === rv.total_kobo, 'Ada sees her revenue since joining, by type', JSON.stringify(rv && rv.by_type));
  ok(rv.by_month.length >= 1 && rv.by_month.reduce((a, m) => a + m.kobo, 0) === rv.total_kobo && rv.estimate.year_kobo >= rv.estimate.year_earned_kobo && rv.estimate.month_kobo >= rv.estimate.month_earned_kobo, 'month by month adds up, with month and year estimates', JSON.stringify(rv.estimate));
  ok(!rv.by_type.some((t) => t.key === 'refund' || t.key === 'loan'), 'loans and expense refunds are not counted as earnings');
  x = await call(F, 'GET', '/api/revenue'); ok(x.s === 200 && x.j.total_kobo !== rv.total_kobo, 'each person sees only their own revenue');
}
console.log('Stage 4: company items, rota, staff of the month, suggestion box, surveys, accounts file, leaving');
{
  const sh4 = (sql) => execSync(`npx wrangler d1 execute DB --local -c wrangler.test.toml --command "${sql}"`, { stdio: 'ignore', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  const idOf = async (who) => { const j = (await call(who, 'GET', '/api/me')).j; return (j.user || j).id; };
  const adaId = await idOf(A), finId = await idOf(F), ownerId = await idOf(O);
  const month = today.slice(0, 7);
  const tomorrow = new Date(Date.parse(today + 'T12:00:00Z') + 864e5).toISOString().slice(0, 10);
  const raw = async (who, path) => {
    const headers = { authorization: 'Bearer dev:' + who, 'x-portal': PORTAL[who] || 'staff', 'x-device': dev(who) };
    if (MFA[who]) headers['x-mfa'] = MFA[who];
    const r = await fetch(B + path, { headers });
    return { s: r.status, type: r.headers.get('content-type') || '', bytes: Buffer.from(await r.arrayBuffer()) };
  };
  // ---- company items ----
  let x = await call(O, 'POST', '/api/admin/assets', { name: 'HP laptop', kind: 'laptop', tag: 'SN-001', value: '350000' }); ok(x.s === 200 && x.j.id, 'HR adds a company item', JSON.stringify(x.j));
  const laptop = x.j.id;
  x = await call(O, 'POST', '/api/admin/assets', { name: 'Another laptop', kind: 'laptop', tag: 'SN-001' }); ok(x.s === 400, 'the same serial number cannot be used twice', x.s);
  x = await call(O, 'POST', `/api/admin/assets/${laptop}/move`, { action: 'assign', staff_id: adaId, note: 'With charger' }); ok(x.s === 200, 'HR gives it to Ada', JSON.stringify(x.j));
  x = await call(O, 'POST', `/api/admin/assets/${laptop}/move`, { action: 'assign', staff_id: finId }); ok(x.s === 400, 'an item with someone cannot be given again', x.s);
  x = await call(A, 'GET', '/api/me/items'); ok(x.j.items.length === 1 && x.j.to_confirm === 1, 'Ada sees it and is asked to confirm', JSON.stringify(x.j).slice(0, 200));
  x = await call(A, 'POST', `/api/me/items/${laptop}/confirm`); ok(x.s === 200, 'Ada confirms she received it');
  x = await call(F, 'POST', `/api/me/items/${laptop}/confirm`); ok(x.s === 403, 'someone else cannot confirm it', x.s);
  x = await call(O, 'POST', `/api/admin/assets/${laptop}/move`, { action: 'lost', note: '' }); ok(x.s === 400, 'marking lost needs a reason', x.s);
  x = await call(O, 'GET', `/api/admin/assets/${laptop}/history`); ok(['added', 'assigned', 'confirmed'].every((a) => x.j.events.some((e) => e.action === a)), 'the history is kept', JSON.stringify(x.j.events.map((e) => e.action)));
  x = await call(O, 'GET', '/api/admin/assets'); ok(x.j.totals.assigned === 1 && x.j.totals.value_out_kobo === 35000000, 'the register shows what is with staff', JSON.stringify(x.j.totals));
  // ---- shift rota ----
  x = await call(O, 'GET', '/api/admin/shifts'); ok(x.j.items.length >= 2, 'two shift types come ready', x.j.items.length);
  const [morning, evening] = x.j.items;
  x = await call(O, 'POST', '/api/admin/shifts', { name: 'Night', start_time: '25:00', end_time: '06:00' }); ok(x.s === 400, 'a wrong time is refused', x.s);
  x = await call(O, 'PUT', '/api/admin/rota', { staff_id: adaId, day: '2020-01-06', shift_id: morning.id }); ok(x.s === 400, 'past days cannot be planned', x.s);
  x = await call(O, 'PUT', '/api/admin/rota', { staff_id: adaId, day: today, shift_id: morning.id }); ok(x.s === 200 && x.j.cell.shift_id === morning.id, 'Ada gets the morning shift today', JSON.stringify(x.j));
  const adaCell = x.j.cell.id;
  x = await call(O, 'PUT', '/api/admin/rota', { staff_id: finId, day: tomorrow, shift_id: evening.id }); const finCell = x.j.cell.id;
  x = await call(A, 'GET', '/api/rota?week=' + today); ok(x.j.mine.some((c) => c.id === adaCell), 'Ada sees her shift', JSON.stringify(x.j.mine));
  x = await call(A, 'POST', '/api/rota/swaps', { from_rota_id: finCell, to_rota_id: adaCell }); ok(x.s === 403, 'staff cannot offer someone else’s shift', x.s);
  x = await call(A, 'POST', '/api/rota/swaps', { from_rota_id: adaCell, to_rota_id: finCell, reason: 'Doctor’s appointment' }); ok(x.s === 200, 'Ada asks Femi to swap', JSON.stringify(x.j));
  const swapId = x.j.id;
  x = await call(A, 'POST', '/api/rota/swaps', { from_rota_id: adaCell, to_rota_id: finCell }); ok(x.s === 400, 'a shift can only have one swap waiting', x.s);
  x = await call(A, 'POST', `/api/rota/swaps/${swapId}/answer`, { accept: true }); ok(x.s === 403, 'only the colleague can agree', x.s);
  x = await call(F, 'POST', `/api/rota/swaps/${swapId}/answer`, { accept: true }); ok(x.s === 200 && x.j.status === 'manager', 'Femi agrees; a manager now approves', JSON.stringify(x.j));
  x = await call(M, 'GET', '/api/admin/rota/swaps'); ok(x.j.items.some((w) => w.id === swapId), 'the manager sees the swap');
  x = await call(M, 'POST', `/api/admin/rota/swaps/${swapId}/decide`, { approve: false }); ok(x.s === 400, 'declining a swap needs a reason', x.s);
  x = await call(M, 'POST', `/api/admin/rota/swaps/${swapId}/decide`, { approve: true }); ok(x.s === 200 && x.j.status === 'approved', 'the manager approves', JSON.stringify(x.j));
  x = await call(A, 'GET', '/api/rota?week=' + tomorrow); ok(x.j.mine.some((c) => c.day === tomorrow && c.shift_id === evening.id), 'Ada now works tomorrow evening', JSON.stringify(x.j.mine));
  x = await call(O, 'POST', '/api/admin/rota/copy', { week: new Date(Date.parse(today + 'T12:00:00Z') + 7 * 864e5).toISOString().slice(0, 10) }); ok(x.s === 200 && typeof x.j.added === 'number', 'last week can be copied', JSON.stringify(x.j));
  x = await call(O, 'POST', '/api/admin/rota/publish', { week: today }); ok(x.s === 200 && x.j.told >= 1, 'staff are told their shifts are ready', JSON.stringify(x.j));
  // ---- staff of the month ----
  x = await call(O, 'GET', '/api/admin/awards/candidates?month=' + month); ok(x.s === 200 && x.j.candidates.length >= 1 && typeof x.j.candidates[0].score === 'number', 'the portal suggests people by score', JSON.stringify(x.j).slice(0, 200));
  x = await call(O, 'POST', '/api/admin/awards', { month, staff_id: adaId, citation: 'Great.' }); ok(x.s === 400, 'a proper reason is needed', x.s);
  x = await call(O, 'POST', '/api/admin/awards', { month, staff_id: ownerId, citation: 'For running the company very well this month.' }); ok(x.s === 403, 'you cannot choose yourself', x.s);
  x = await call(O, 'POST', '/api/admin/awards', { month, staff_id: adaId, citation: 'Ada sent every report on time and helped two new colleagues settle in.', bonus: '5000' }); ok(x.s === 200, 'Ada is Staff of the month, with a bonus', JSON.stringify(x.j));
  const awardId = x.j.id;
  x = await call(O, 'POST', '/api/admin/awards', { month, staff_id: finId, citation: 'Femi kept the accounts tidy all month long, great work.' }); ok(x.s === 400, 'only one per month', x.s);
  x = await call(O, 'GET', '/api/admin/payments?status=pending'); ok(x.j.items.some((p) => p.source === 'award:' + awardId && p.category === 'bonus' && p.amount_kobo === 500000), 'the bonus waits for payment approval');
  x = await call(A, 'GET', '/api/awards'); ok(x.j.latest && x.j.latest.staff_id === adaId, 'everyone sees the winner', JSON.stringify(x.j.latest));
  ok(((await call(F, 'GET', '/api/notifications')).j.items || []).some((n) => n.title.startsWith('Staff of the month')), 'everyone is told');
  x = await call(O, 'DELETE', '/api/admin/awards/' + awardId); ok(x.s === 400, 'an award with a bonus cannot be removed', x.s);
  x = await call(F, 'POST', '/api/admin/awards', { month, staff_id: adaId, citation: 'Someone from Finance trying to choose a winner.' }); ok(x.s === 403, 'Finance cannot choose', x.s);
  // ---- suggestion box ----
  x = await call(A, 'POST', '/api/suggestions', { category: 'Suggestion', body: 'Could we have a short team meeting every Monday?', sign: true }); ok(x.s === 200, 'staff can sign a suggestion');
  x = await call(O, 'GET', '/api/admin/suggestions'); const signed = x.j.items.find((g) => g.signed_name === 'Ada Obi'); ok(signed && x.j.items.some((g) => !g.signed_name), 'a signed one shows the name; others stay anonymous', JSON.stringify(x.j.items.map((g) => g.signed_name)));
  x = await call(O, 'POST', '/api/admin/suggestions/' + signed.id, { status: 'actioned', shared: true }); ok(x.s === 400, 'sharing needs a reply', x.s);
  x = await call(O, 'POST', '/api/admin/suggestions/' + signed.id, { status: 'actioned', reply: 'Good idea. We start next Monday at 9 am.', shared: true }); ok(x.s === 200, 'the owner replies and shares it');
  x = await call(A, 'GET', '/api/suggestions'); ok(x.j.items.some((g) => g.id === signed.id && /next Monday/.test(g.reply)), 'staff see the shared answer');
  for (let i = 0; i < 3; i++) await call(A, 'POST', '/api/suggestions', { category: 'Other', body: 'Test message number ' + i + ' for the daily limit.' });
  x = await call(A, 'POST', '/api/suggestions', { category: 'Other', body: 'One message too many for one day.' }); ok(x.s === 400 && /5 messages a day/.test(x.j.error), 'at most 5 messages a day', JSON.stringify(x.j));
  x = await call(F, 'GET', '/api/admin/suggestions'); ok(x.s === 403, 'Finance cannot read the box', x.s);
  // ---- surveys ----
  x = await call(O, 'POST', '/api/admin/voice/surveys', { title: 'Empty survey', questions: [] }); ok(x.s === 400, 'a survey needs questions', x.s);
  x = await call(O, 'POST', '/api/admin/voice/surveys', { title: 'Bad choice', questions: [{ type: 'choice', text: 'Pick one', options: 'Only one' }] }); ok(x.s === 400, 'a choice needs two options', x.s);
  const qs = [{ type: 'rating', text: 'How happy are you at work?' }, { type: 'choice', text: 'Best day for training?', options: 'Monday\nFriday' }, { type: 'text', text: 'Anything else?', required: false }];
  x = await call(O, 'POST', '/api/admin/voice/surveys', { title: 'Team mood', questions: qs }); ok(x.s === 200, 'the owner sends an anonymous survey', JSON.stringify(x.j));
  const sv = x.j.id;
  x = await call(A, 'GET', '/api/voice/surveys'); ok(x.j.to_answer >= 1, 'staff are asked to answer');
  x = await call(A, 'POST', '/api/voice/surveys/' + sv, { answers: { q1: 4 } }); ok(x.s === 400, 'required questions must be answered', x.s);
  x = await call(A, 'POST', '/api/voice/surveys/' + sv, { answers: { q1: 4, q2: 'Sunday' } }); ok(x.s === 400, 'only listed options are accepted', x.s);
  x = await call(A, 'POST', '/api/voice/surveys/' + sv, { answers: { q1: 4, q2: 'Monday', q3: 'More fans please' } }); ok(x.s === 200, 'Ada answers');
  x = await call(A, 'POST', '/api/voice/surveys/' + sv, { answers: { q1: 5, q2: 'Monday' } }); ok(x.s === 400, 'one answer per person', x.s);
  x = await call(O, 'GET', `/api/admin/voice/surveys/${sv}/results`); ok(x.j.hidden === true && x.j.count === 1, 'results stay hidden under 3 answers', JSON.stringify(x.j).slice(0, 120));
  await call(F, 'POST', '/api/voice/surveys/' + sv, { answers: { q1: 2, q2: 'Friday' } });
  await call(M, 'POST', '/api/voice/surveys/' + sv, { answers: { q1: 3, q2: 'Monday', q3: 'All good' } });
  x = await call(O, 'GET', `/api/admin/voice/surveys/${sv}/results`); const res = x.j.results || [];
  ok(x.j.count === 3 && res[0].average === 3 && res[1].tally.find((t) => t.option === 'Monday').n === 2 && res[2].texts.every((t) => t.name === null), 'results show averages and counts, with no names', JSON.stringify(x.j).slice(0, 300));
  x = await call(O, 'POST', `/api/admin/voice/surveys/${sv}/close`, {}); x = await call(O, 'POST', '/api/admin/voice/surveys', { title: 'Named one', anonymous: false, questions: [{ type: 'text', text: 'Your idea?' }] }); const named = x.j.id;
  await call(A, 'POST', '/api/voice/surveys/' + named, { answers: { q1: 'A staff party' } });
  x = await call(O, 'GET', `/api/admin/voice/surveys/${named}/results`); ok(x.j.results[0].texts[0].name === 'Ada Obi', 'a named survey shows who answered', JSON.stringify(x.j.results));
  x = await call(F, 'POST', '/api/voice/surveys/' + sv, { answers: { q1: 1, q2: 'Friday' } }); ok(x.s === 400, 'a closed survey takes no answers', x.s);
  // ---- accounts file for the accountant ----
  x = await raw(F, '/api/admin/export?month=' + month);
  ok(x.s === 200 && /spreadsheetml/.test(x.type) && x.bytes.slice(0, 2).toString() === 'PK', 'Finance downloads the Excel file', x.s + ' ' + x.type);
  const xfile = '/tmp/claude-0/s/904575891152/scratchpad/accounts-test.xlsx';
  writeFileSync(xfile, x.bytes);
  let sheets = ''; try { sheets = execSync(`python3 -I -c "import zipfile,sys,re; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; w=z.read('xl/workbook.xml').decode(); print('|'.join(re.findall(r'name=\\"([^\\"]+)\\"', w))); s=z.read('xl/worksheets/sheet3.xml').decode(); print('MASK' if '0123456789' not in s else 'FULL')" ${xfile}`).toString(); } catch (e) { sheets = String(e); }
  ok(/Summary\|Payments\|Withdrawals\|Advances and loans\|Expense claims/.test(sheets) && /MASK/.test(sheets), 'the file opens, has all sheets, and hides bank numbers', sheets);
  x = await call(F, 'GET', '/api/admin/export?month=2026-13'); ok(x.s === 400, 'a wrong month is refused', x.s);
  // ---- leaving the company ----
  const lv = await mk('leaver@test.local', 'Lee Leaver', 'staff'); const lid = lv.id;
  const lv2 = await mk('leaver2@test.local', 'Second Leaver', 'staff'); const lid2 = lv2.id;
  sh4(`UPDATE staff SET status = 'active', bank_name = 'Test Bank', bank_code = '999', bank_account_no = '0987654321', bank_account_name = 'Lee Leaver' WHERE id IN (${lid}, ${lid2})`);
  sh4(`INSERT INTO ledger (staff_id, amount_kobo, kind, description, account) VALUES (${lid}, 2500000, 'payment', 'Test pay', 'wallet'), (${lid}, 1000000, 'payment', 'Test salary', 'salary'), (${lid2}, 1000000, 'payment', 'Test pay', 'wallet')`);
  sh4(`INSERT INTO loans (staff_id, kind, amount_kobo, months, monthly_kobo, reason, status, first_month) VALUES (${lid}, 'loan', 2000000, 2, 1000000, 'Test loan', 'active', '${month}'), (${lid2}, 'loan', 5000000, 2, 2500000, 'Test loan', 'active', '${month}')`);
  x = await call(O, 'POST', '/api/admin/assets', { name: 'Shop key', kind: 'key', staff_id: lid }); const key = x.j.id;
  x = await call(O, 'POST', '/api/admin/exits', { staff_id: ownerId, last_day: today }); ok(x.s === 403, 'no one starts their own exit', x.s);
  x = await call(O, 'POST', '/api/admin/exits', { staff_id: lid, last_day: today, reason: 'resigned', note: 'Moving to Abuja' }); ok(x.s === 200 && x.j.id, 'HR starts an exit', JSON.stringify(x.j));
  const ex = x.j.id;
  x = await call(O, 'POST', '/api/admin/exits', { staff_id: lid, last_day: today }); ok(x.s === 400, 'only one exit at a time', x.s);
  x = await call(O, 'GET', '/api/admin/exits/' + ex); const chk = x.j.checklist;
  ok(!chk.ready && !chk.auto.find((c) => c.key === 'items').done && chk.money.wallet === 2500000 && chk.money.salary === 1000000 && chk.money.loan_owed === 2000000 && x.j.exit.bank_account_no === '•••• 4321', 'the checklist sees items, money and the loan', JSON.stringify(chk).slice(0, 300));
  x = await call(O, 'POST', `/api/admin/exits/${ex}/complete`); ok(x.s === 400, 'it cannot be completed early', x.s);
  x = await call(M, 'POST', `/api/admin/exits/${ex}/settle`, {}); ok(x.s === 403, 'only a payment approver settles final pay', x.s);
  x = await call(F, 'POST', `/api/admin/exits/${ex}/settle`, {}); ok(x.s === 200 && x.j.ok && x.j.released_kobo === 1000000 && x.j.repaid_kobo === 2000000 && x.j.final_pay_kobo === 1500000 && x.j.withdrawal_id, 'final pay: salary released, loan taken, rest sent to the bank', JSON.stringify(x.j));
  x = await call(F, 'GET', '/api/admin/withdrawals?status=pending'); ok((x.j.items || []).some((w) => w.staff_id === lid && w.amount_kobo === 1500000), 'the final pay waits in Withdrawals', JSON.stringify(x.j).slice(0, 200));
  sh4(`UPDATE withdrawals SET status = 'paid', paid_at = datetime('now') WHERE staff_id = ${lid}`);
  x = await call(O, 'POST', `/api/admin/assets/${key}/move`, { action: 'return' }); ok(x.s === 200, 'the key is returned');
  for (const k of ['handover', 'id_card']) await call(O, 'POST', `/api/admin/exits/${ex}/tick`, { key: k, done: true });
  x = await call(O, 'GET', '/api/admin/exits/' + ex); ok(!x.j.checklist.ready, 'still not ready while company logins are not handed back', JSON.stringify(x.j.checklist.manual));
  x = await call(O, 'POST', `/api/admin/exits/${ex}/tick`, { key: 'logins', done: true }); ok(x.j.checklist.ready, 'everything is ticked', JSON.stringify(x.j.checklist).slice(0, 300));
  x = await call(O, 'POST', `/api/admin/exits/${ex}/complete`); ok(x.s === 200 && /^CL-/.test(x.j.ref), 'HR completes the exit', JSON.stringify(x.j));
  x = await call(O, 'GET', '/api/admin/staff/' + lid); ok(x.j.staff.status === 'exited', 'the person is marked as left', x.j.staff.status);
  x = await raw(O, `/api/admin/exits/${ex}/letter`); ok(x.s === 200 && x.bytes.slice(0, 5).toString() === '%PDF-', 'the clearance letter downloads', x.s + ' ' + x.type);
  x = await call(O, 'POST', '/api/admin/exits', { staff_id: lid2, last_day: today, reason: 'contract_end' }); const ex2 = x.j.id;
  x = await call(F, 'POST', `/api/admin/exits/${ex2}/settle`, {}); ok(x.s === 200 && x.j.ok === false && x.j.owed_kobo === 4000000, 'pay that does not cover the loan is reported', JSON.stringify(x.j));
  x = await call(F, 'POST', `/api/admin/exits/${ex2}/settle`, { write_off: true }); ok(x.s === 200 && x.j.ok && x.j.written_off_kobo === 4000000 && x.j.final_pay_kobo === 0, 'the rest can be written off', JSON.stringify(x.j));
  x = await call(O, 'GET', '/api/admin/loans?status=closed'); ok((x.j.items || []).some((l) => l.staff_id === lid2 && l.status === 'written_off'), 'the loan shows as written off', JSON.stringify((x.j.items || []).map((l) => l.status)));
  x = await call(O, 'POST', `/api/admin/exits/${ex2}/cancel`); ok(x.s === 200, 'an exit can be cancelled');
  x = await call(O, 'GET', '/api/admin/exits'); ok(x.j.items.some((e) => e.id === ex && e.status === 'completed') && x.j.items.some((e) => e.id === ex2 && e.status === 'cancelled'), 'the list shows both', JSON.stringify(x.j.items.map((e) => e.status)));
  x = await call(F, 'GET', '/api/admin/exits'); ok(x.s === 403, 'Finance does not manage exits', x.s);
  // Last, because refused pages count towards Ada's automatic lock.
  x = await call(A, 'GET', '/api/admin/assets'); ok(x.s === 403 || x.s === 401, 'staff cannot open the items register', x.s);
  x = await raw(A, '/api/admin/export?month=' + month); ok(x.s === 403 || x.s === 401, 'staff cannot download the accounts', x.s);
r = await call(A, 'POST', `/api/admin/guarantors/${gid2Last}/link`); ok(r.s === 403 || r.s === 401, 'staff cannot use the management guarantor-link route', r.s);
  x = await call(A, 'GET', '/api/admin/overview'); ok(x.s === 403 || x.s === 401, 'staff cannot see other people’s earnings', x.s);
}
fake.close();
{ let x;
{ const long = ('Dear RichNation Family,\n\n' + '**A word about our Founder** and a long paragraph about the portal. '.repeat(140)).slice(0, 10000);
  x = await call(O, 'POST', '/api/admin/messages', { kind: 'message', title: 'Long welcome', body: long, audience: 'staff', staff_ids: [3], delivery: 'portal' }); ok(x.s === 200, 'a long message (10,000 characters) is sent whole', JSON.stringify(x.j));
  const lid = x.j.id; x = await call(O, 'GET', `/api/admin/messages/${lid}`); const got = x.j.item || x.j.directive || x.j; ok(got && got.body === long.trim(), 'nothing is cut off', String(got?.body?.length) + ' vs ' + long.trim().length); }
}
{ let x;
  // ---- Did you know? & fun cards ----
  x = await call(O, 'GET', '/api/admin/fun'); ok(x.s === 200 && x.j.cards.length >= 100 && x.j.cards.every((c) => c.status === 'ready'), 'about 100 ready-made fun cards are in the library', x.j.cards?.length);
  ok(['company', 'joke', 'curiosity'].every((k) => x.j.cards.some((c) => c.kind === k)), 'there are company facts, jokes and curiosity cards', '');
  x = await call(F, 'GET', '/api/admin/fun'); ok(x.s === 403, 'Finance does not manage fun cards', x.s);
  x = await call(O, 'POST', '/api/admin/fun/cards', { kind: 'joke', question: 'Hi', answer: 'x' }); ok(x.s === 400, 'a too-short question is refused', JSON.stringify(x.j));
  x = await call(O, 'POST', '/api/admin/fun/cards', { kind: 'company', question: 'Did you know you can test notifications?', answer: 'Yes, in Settings.', link: 'https://evil.example' }); ok(x.s === 400, 'only portal pages can be linked', JSON.stringify(x.j));
  x = await call(O, 'POST', '/api/admin/fun/cards', { kind: 'joke', topic: 'Office', emoji: '🖨️', style: 'green', question: 'Why did the printer stay calm?', answer: 'It knew how to handle pressure! 😄' }); const fc = x.j.id; ok(x.s === 200 && fc, 'Management add their own card', JSON.stringify(x.j));
  x = await call(F, 'GET', '/api/fun'); const before = x.j.unseen; ok(x.s === 200, 'staff can open the fun feed', x.s);
  x = await call(O, 'POST', `/api/admin/fun/cards/${fc}/send`, {}); const sid = x.j.send_id; ok(x.s === 200 && x.j.recipients >= 2, 'a card is sent to everyone now', JSON.stringify(x.j));
  x = await call(F, 'GET', '/api/notifications'); ok((x.j.items || x.j).some((n) => n.title === '😂 Joke time!' && /printer/.test(n.body) && !/pressure/.test(n.body)), 'staff get a notification that keeps the answer hidden', '');
  x = await call(F, 'GET', '/api/fun'); const top = x.j.items[0];
  ok(top.send_id === sid && top.style === 'green' && top.is_new && x.j.unseen === before + 1, 'the card is first in the feed and counted as new', JSON.stringify({ unseen: x.j.unseen, before, top }));
  x = await call(F, 'POST', `/api/fun/${sid}/react`, { emoji: '😂' }); ok(x.s === 200 && x.j.mine === '😂' && x.j.counts['😂'] === 1, 'staff react with an emoji', JSON.stringify(x.j));
  x = await call(O, 'POST', `/api/fun/${sid}/react`, { emoji: '😂' }); ok(x.j.counts['😂'] === 2, 'reactions are counted', JSON.stringify(x.j));
  x = await call(F, 'POST', `/api/fun/${sid}/react`, { emoji: '❤️' }); ok(x.j.mine === '❤️' && x.j.counts['😂'] === 1 && x.j.counts['❤️'] === 1, 'changing a reaction moves it', JSON.stringify(x.j));
  x = await call(F, 'POST', `/api/fun/${sid}/react`, { emoji: '❤️' }); ok(x.j.mine === null && !x.j.counts['❤️'], 'the same emoji again takes it back', JSON.stringify(x.j));
  x = await call(F, 'POST', `/api/fun/${sid}/react`, { emoji: '💩' }); ok(x.s === 400, 'only the five reactions are allowed', x.s);
  x = await call(F, 'GET', '/api/fun?seen=1'); ok(x.j.unseen === 0, 'opening the page marks the cards as seen', x.j.unseen);
  x = await call(F, 'GET', '/api/fun'); ok(x.j.unseen === 0 && !x.j.items[0].is_new, 'and they stay seen', x.j.unseen);
  x = await call(O, 'GET', '/api/admin/fun'); ok(x.j.log.some((l) => l.id === sid && l.reactions === 1 && /😂 1/.test(l.breakdown)), 'Management see the reactions', JSON.stringify(x.j.log[0]));
  // The 12 noon job: a joke on Friday, nothing at the weekend, and only once a day.
  const dayOf = (want) => { const d = new Date(); while (d.getUTCDay() !== want) d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
  x = await call(O, 'POST', '/api/admin/fun/run', { date: dayOf(5) }); ok(x.s === 200 && x.j.sent && x.j.sent.recipients >= 2, 'the Friday noon card goes out', JSON.stringify(x.j));
  const friCard = x.j.sent?.card_id;
  x = await call(O, 'GET', '/api/admin/fun'); ok(x.j.cards.find((c) => c.id === friCard)?.kind === 'joke', 'Friday’s card is a joke', x.j.cards.find((c) => c.id === friCard)?.kind);
  x = await call(O, 'POST', '/api/admin/fun/run', { date: dayOf(5) }); ok(x.j.sent === null, 'it is sent only once that day', JSON.stringify(x.j));
  x = await call(O, 'POST', '/api/admin/fun/run', { date: dayOf(6) }); ok(x.j.sent === null, 'nothing is sent on Saturday', JSON.stringify(x.j));
  x = await call(M, 'POST', '/api/admin/fun/run', {}); ok(x.s === 403, 'only the Owner runs the job by hand', x.s);
  x = await call(O, 'PUT', '/api/admin/fun/settings', { auto: false }); ok(x.s === 200 && x.j.settings.auto === false, 'automatic cards can be switched off', JSON.stringify(x.j));
  x = await call(O, 'POST', '/api/admin/fun/run', { date: dayOf(2) }); ok(x.j.sent === null, 'then nothing goes out automatically', JSON.stringify(x.j));
  await call(O, 'PUT', '/api/admin/fun/settings', { auto: true });
  x = await call(O, 'PUT', `/api/admin/fun/cards/${fc}`, { status: 'off' }); ok(x.s === 200, 'a card can be switched off', x.s);
  x = await call(O, 'DELETE', `/api/admin/fun/cards/${fc}`); ok(x.s === 200, 'a card can be deleted', x.s);
  x = await call(F, 'GET', '/api/fun'); ok(!x.j.items.some((i) => i.send_id === sid), 'a deleted card leaves the feed', '');
  x = await call(A, 'GET', '/api/admin/fun'); ok(x.s === 403 || x.s === 401, 'staff cannot manage fun cards', x.s);
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
