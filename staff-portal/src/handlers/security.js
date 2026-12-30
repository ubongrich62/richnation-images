// Login security: authenticator codes for Management, temporary passwords, resets.
import {
  json, readJson, bad, forbidden, notFound, HttpError, str, int, need, audit, auditStmt, notify,
  encryptText, decryptText, newTotpSecret, checkTotp, MANAGEMENT, randomId,
} from '../lib.js';
import { issueMfaToken, deviceKey, countryOf, requireStepUp } from '../auth.js';

const ISSUER = 'RichNation Global';
const parseList = (t) => { try { const a = JSON.parse(t || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };

async function tooManyFailures(env, staffId) {
  const r = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM audit_log WHERE actor_id = ? AND action = 'mfa.failed' AND created_at > datetime('now', '-15 minutes')"
  ).bind(staffId).first();
  return r.n >= 5;
}

// Step 1 of first-time setup: make a new authenticator key for this manager.
export async function mfaSetup(request, env, ctx) {
  const u = ctx.user;
  if (u.totp_secret) throw bad('Your authenticator app is already set up. Ask the Super Admin to reset it if you lost your phone.');
  const secret = newTotpSecret();
  const exp = Math.floor(Date.now() / 1000) + 900;
  const setup = await encryptText(env, JSON.stringify({ secret, id: u.id, exp }));
  const label = encodeURIComponent(`${ISSUER}:${u.email}`);
  return json({
    secret: secret.replace(/(.{4})/g, '$1 ').trim(),
    uri: `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(ISSUER)}&algorithm=SHA1&digits=6&period=30`,
    setup,
  });
}

// Checks the 6-digit code (and finishes setup the first time). Returns the 12-hour management pass.
export async function mfaVerify(request, env, ctx) {
  const u = ctx.user;
  if (await tooManyFailures(env, u.id)) throw new HttpError(429, 'Too many wrong codes. Wait 15 minutes and try again.', 'rate_limited');
  const b = await readJson(request);
  const code = String(b.code || '').replace(/\s/g, '');
  let secret;
  let firstTime = false;
  if (u.totp_secret) {
    secret = await decryptText(env, u.totp_secret);
  } else {
    let s;
    try { s = JSON.parse(await decryptText(env, str(b.setup, { max: 1000 }))); } catch { throw bad('Setup expired. Please start again.'); }
    if (s.id !== u.id || s.exp < Date.now() / 1000) throw bad('Setup expired. Please start again.');
    secret = s.secret;
    firstTime = true;
  }
  const step = await checkTotp(secret, code, u.totp_last_step || 0);
  if (!step) {
    await audit(env, ctx, 'mfa.failed', 'staff', u.id, '');
    throw bad('That code is not correct. Check the time on your phone is automatic, then try the newest code.');
  }
  const stored = firstTime ? await encryptText(env, secret) : u.totp_secret;
  // The right code also trusts this device and country, and clears any lock from wrong passwords or PINs.
  const dev = await deviceKey(env, u, request);
  const country = countryOf(request, env);
  const addTo = (list, v) => (v ? [v, ...parseList(list).filter((x) => x !== v)].slice(0, 10) : parseList(list));
  await env.DB.batch([
    env.DB.prepare("UPDATE staff SET totp_secret = ?, totp_last_step = ?, step_up = 0, step_up_reason = '', login_fails = 0, pin_fails = 0, known_devices = ?, known_countries = ? WHERE id = ?")
      .bind(stored, step, JSON.stringify(addTo(u.known_devices, dev)), JSON.stringify(addTo(u.known_countries, country)), u.id),
    auditStmt(env, ctx, firstTime ? 'mfa.enabled' : 'mfa.ok', 'staff', u.id, u.step_up_reason || 'device'),
  ]);
  u.totp_secret = stored;
  return json({ ok: true, mfa_token: await issueMfaToken(env, u, ctx.token) });
}

// Called right after the staff member replaced their temporary password.
export async function passwordChanged(request, env, ctx) {
  const u = ctx.user;
  if (!u.must_change_password) return json({ ok: true });
  // The browser re-confirms the old password before changing it, so the login must be fresh.
  if (!ctx.dev && Math.floor(Date.now() / 1000) - ctx.token.auth_time > 600) {
    throw new HttpError(401, 'Please confirm your password again.', 'reauth_required');
  }
  await env.DB.batch([
    env.DB.prepare('UPDATE staff SET must_change_password = 0, temp_password = NULL WHERE id = ?').bind(u.id),
    auditStmt(env, ctx, 'auth.password_changed', 'staff', u.id, 'temporary password replaced'),
  ]);
  return json({ ok: true });
}

// ---------- Firebase (login service) calls, using the public web key ----------
async function firebase(env, action, body) {
  if (!env.FIREBASE_API_KEY) throw new HttpError(500, 'Server is not configured (FIREBASE_API_KEY missing).', 'config');
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:${action}?key=${env.FIREBASE_API_KEY}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const code = data?.error?.message || 'UNKNOWN';
    if (code.startsWith('EMAIL_EXISTS')) throw bad('This email already has a login. Ask the staff member to use "Forgot password", or use another email.');
    if (code.startsWith('WEAK_PASSWORD')) throw bad('The temporary password is too weak. Use at least 10 characters with letters and numbers.');
    if (code.startsWith('OPERATION_NOT_ALLOWED') || code.startsWith('ADMIN_ONLY_OPERATION')) throw bad('In Firebase, turn on Email/Password sign-in and allow new accounts.');
    throw new HttpError(502, 'The login service refused the request (' + code + ').', 'firebase');
  }
  return data;
}

export const isDev = (env) => env.DEV_AUTH_BYPASS === 'true' && !env.FIREBASE_API_KEY;

// Creates the staff member's login with the temporary password. Returns the Firebase user id.
export async function createLogin(env, email, password) {
  if (isDev(env)) return 'dev-' + email;
  const r = await firebase(env, 'signUp', { email, password, returnSecureToken: true });
  return r.localId;
}

export function checkTempPassword(p) {
  const s = str(p, { min: 10, max: 64, name: 'Temporary password', trim: false });
  if (!/[a-zA-Z]/.test(s) || !/\d/.test(s)) throw bad('Temporary password needs letters and numbers (at least 10 characters).');
  return s;
}

// Management: email the staff member a link to set a new password.
export async function resetStaffPassword(request, env, ctx) {
  need(ctx.user, 'manageStaff');
  const id = int(ctx.params.id, { min: 1 });
  const s = await env.DB.prepare('SELECT id, email, role FROM staff WHERE id = ?').bind(id).first();
  if (!s) throw notFound();
  if (s.role === 'super_admin' && ctx.user.role !== 'super_admin') throw forbidden();
  if (!isDev(env)) await firebase(env, 'sendOobCode', { requestType: 'PASSWORD_RESET', email: s.email });
  await audit(env, ctx, 'staff.password_reset_sent', 'staff', id, '');
  await notify(env, id, 'Password reset requested', 'Management sent a password reset link to your email.', '#/settings');
  return json({ ok: true });
}

// Management: clear someone's authenticator (lost phone). They set it up again at next login.
export async function resetStaffMfa(request, env, ctx) {
  need(ctx.user, 'decideCases');
  const id = int(ctx.params.id, { min: 1 });
  if (id === ctx.user.id) throw forbidden('Ask another member of management to reset your authenticator.');
  const s = await env.DB.prepare('SELECT id, role FROM staff WHERE id = ?').bind(id).first();
  if (!s) throw notFound();
  if (s.role === 'super_admin' && ctx.user.role !== 'super_admin') throw forbidden();
  await env.DB.batch([
    env.DB.prepare("UPDATE staff SET totp_secret = NULL, totp_last_step = 0, known_devices = '[]', known_countries = '[]', step_up = 0, step_up_reason = '', pin_fails = 0, login_fails = 0, sessions_valid_after = ? WHERE id = ?").bind(Math.floor(Date.now() / 1000), id),
    auditStmt(env, ctx, 'staff.mfa_reset', 'staff', id, ''),
  ]);
  return json({ ok: true });
}

// ---------- company copy of the portal password ----------
// Company policy (owner's decision): Super Admin and Management can view a staff member's current portal
// password. Staff are told this on the password screens. The copy is encrypted, every view is logged,
// and nobody can view the Super Admin's password.
export const canViewPasswords = (u) => u.role === 'super_admin' || u.role === 'admin';

// The browser sends the password it just logged in with (or the new one after a change).
// It is checked with Firebase before it is stored, so only the real current password is kept.
export async function passwordSync(request, env, ctx) {
  const u = ctx.user;
  const b = await readJson(request);
  const pw = str(b.password, { min: 6, max: 128, name: 'Password', trim: false });
  if (u.password_enc) {
    const old = await decryptText(env, u.password_enc).catch(() => null);
    if (old === pw) return json({ ok: true, changed: false });
  }
  if (!isDev(env)) {
    const r = await firebase(env, 'signInWithPassword', { email: u.email, password: pw, returnSecureToken: false }).catch(() => null);
    if (!r || r.localId !== u.uid) throw bad('Password could not be confirmed.');
  }
  await env.DB.prepare("UPDATE staff SET password_enc = ?, password_updated_at = datetime('now') WHERE id = ?")
    .bind(await encryptText(env, pw), u.id).run();
  return json({ ok: true, changed: true });
}

export async function viewPassword(request, env, ctx) {
  if (!canViewPasswords(ctx.user)) throw forbidden('Only the Super Admin and Management can view passwords.');
  const id = int(ctx.params.id, { min: 1 });
  const s = await env.DB.prepare('SELECT id, role, password_enc, password_updated_at FROM staff WHERE id = ?').bind(id).first();
  if (!s) throw notFound();
  if (s.role === 'super_admin' && s.id !== ctx.user.id) throw forbidden('Nobody can view the Super Admin’s password.');
  const password = s.password_enc ? await decryptText(env, s.password_enc).catch(() => null) : null;
  await audit(env, ctx, 'staff.password_viewed', 'staff', id, '');
  return json({ password, updated_at: s.password_updated_at });
}

export async function tempPasswordFor(env, s) {
  return s.must_change_password && s.temp_password ? decryptText(env, s.temp_password).catch(() => null) : null;
}

// ---------- wrong passwords ----------
// The app reports a wrong password typed on the login screen. After 3 in a row the account needs the
// authenticator code at the next sign-in. (Firebase also blocks fast password guessing on its side.)
export async function loginFailed(request, env) {
  const b = await readJson(request).catch(() => ({}));
  const email = String(b.email || '').trim().toLowerCase().slice(0, 200);
  const ip = request.headers.get('cf-connecting-ip') || '';
  const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'login.failed' AND ip = ? AND created_at > datetime('now', '-1 hour')").bind(ip).first();
  if (recent.n >= 50 || !/^[^@\s]+@[^@\s]+$/.test(email)) return json({ ok: true });
  const u = await env.DB.prepare("SELECT * FROM staff WHERE email = ? AND status IN ('active','restricted','invited')").bind(email).first();
  await env.DB.prepare("INSERT INTO audit_log (actor_id, action, entity, entity_id, details, ip, user_agent) VALUES (NULL, 'login.failed', 'staff', ?, '', ?, ?)")
    .bind(u?.id ?? null, ip, (request.headers.get('user-agent') || '').slice(0, 200)).run();
  if (!u) return json({ ok: true }); // same answer either way: it does not reveal who is staff
  const fails = (u.login_fails || 0) + 1;
  await env.DB.prepare('UPDATE staff SET login_fails = ? WHERE id = ?').bind(fails, u.id).run();
  if (fails >= 3 && !u.step_up) {
    await requireStepUp(env, u, 'wrong_password');
    await notify(env, [u.id], 'Wrong password 3 times', 'Someone entered a wrong password 3 times on your account. Your authenticator code will be needed to sign in. If this was not you, change your password.', '#/profile');
  }
  return json({ ok: true });
}

// ---------- transaction PIN ----------
// A 6-digit PIN is asked for before money moves: withdrawals, bank changes and money approvals.
// Stored only as a salted PBKDF2 hash. 3 wrong PINs lock the account until the authenticator code is entered.
const enc = new TextEncoder();
async function pinHash(pin, salt) {
  const key = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: 100000 }, key, 256);
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function same(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
async function pinMatches(u, pin) {
  if (!u.pin_hash || !/^\d{6}$/.test(pin)) return false;
  const [salt, hash] = u.pin_hash.split(':');
  return same(await pinHash(pin, salt), hash);
}
function checkNewPin(pin) {
  if (!/^\d{6}$/.test(pin)) throw bad('Your PIN must be exactly 6 digits.');
  if (/^(\d)\1{5}$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin)) throw bad('That PIN is too easy to guess. Avoid repeated or running numbers.');
}

async function wrongPin(env, ctx, u) {
  const fails = (u.pin_fails || 0) + 1;
  await env.DB.batch([
    env.DB.prepare('UPDATE staff SET pin_fails = ? WHERE id = ?').bind(fails >= 3 ? 0 : fails, u.id),
    auditStmt(env, ctx, 'pin.failed', 'staff', u.id, String(fails)),
  ]);
  if (fails >= 3) {
    const err = await requireStepUp(env, u, 'wrong_pin');
    await notify(env, [u.id], 'Wrong PIN 3 times', 'A wrong PIN was entered 3 times. Your account is locked until your authenticator code is entered. If this was not you, contact management now.', '#/profile');
    throw err;
  }
  throw new HttpError(403, `That PIN is not correct. ${3 - fails} ${3 - fails === 1 ? 'try' : 'tries'} left before your account is locked.`, 'pin_wrong');
}

// Call before any action that moves money. The PIN comes in the x-pin header.
export async function requirePin(env, ctx, request) {
  const u = ctx.user;
  if (!u.pin_hash) throw new HttpError(428, 'Set your 6-digit PIN first. It protects withdrawals and money approvals.', 'pin_setup_required');
  const pin = String(request.headers.get('x-pin') || '');
  if (!pin) throw new HttpError(428, 'Enter your 6-digit PIN to continue.', 'pin_required');
  if (!(await pinMatches(u, pin))) await wrongPin(env, ctx, u);
  if (u.pin_fails) await env.DB.prepare('UPDATE staff SET pin_fails = 0 WHERE id = ?').bind(u.id).run();
}

// Set the PIN the first time, or change it (needs the current PIN).
export async function setPin(request, env, ctx) {
  const u = ctx.user;
  const b = await readJson(request);
  const pin = String(b.pin || '');
  if (u.pin_hash && !(await pinMatches(u, String(b.current_pin || '')))) await wrongPin(env, ctx, u);
  checkNewPin(pin);
  const salt = randomId(16);
  await env.DB.batch([
    env.DB.prepare('UPDATE staff SET pin_hash = ?, pin_fails = 0 WHERE id = ?').bind(`${salt}:${await pinHash(pin, salt)}`, u.id),
    auditStmt(env, ctx, u.pin_hash ? 'pin.changed' : 'pin.set', 'staff', u.id, ''),
  ]);
  await notify(env, [u.id], u.pin_hash ? 'PIN changed' : 'PIN set', u.pin_hash ? 'Your PIN was changed. If this was not you, contact management now.' : 'Your PIN is set. You will be asked for it before money moves.', '#/profile');
  return json({ ok: true });
}

// Forgot PIN: the authenticator code clears it so a new one can be set.
export async function resetPin(request, env, ctx) {
  const u = ctx.user;
  if (!u.totp_secret) throw bad('Set up your authenticator app first.');
  if (await tooManyFailures(env, u.id)) throw new HttpError(429, 'Too many wrong codes. Wait 15 minutes and try again.', 'rate_limited');
  const b = await readJson(request);
  const step = await checkTotp(await decryptText(env, u.totp_secret), String(b.code || '').replace(/\s/g, ''), u.totp_last_step || 0);
  if (!step) { await audit(env, ctx, 'mfa.failed', 'staff', u.id, 'pin reset'); throw bad('That code is not correct. Try the newest code.'); }
  await env.DB.batch([
    env.DB.prepare('UPDATE staff SET pin_hash = NULL, pin_fails = 0, totp_last_step = ? WHERE id = ?').bind(step, u.id),
    auditStmt(env, ctx, 'pin.reset', 'staff', u.id, ''),
  ]);
  return json({ ok: true });
}

// Management: clear a person's PIN (they set a new one next time money moves).
export async function resetStaffPin(request, env, ctx) {
  need(ctx.user, 'decideCases');
  const id = int(ctx.params.id, { min: 1 });
  if (id === ctx.user.id) throw forbidden('Use "Forgot PIN" on your own profile.');
  const s = await env.DB.prepare('SELECT id, role FROM staff WHERE id = ?').bind(id).first();
  if (!s) throw notFound();
  if (s.role === 'super_admin' && ctx.user.role !== 'super_admin') throw forbidden();
  await env.DB.batch([
    env.DB.prepare('UPDATE staff SET pin_hash = NULL, pin_fails = 0 WHERE id = ?').bind(id),
    auditStmt(env, ctx, 'staff.pin_reset', 'staff', id, ''),
  ]);
  await notify(env, [id], 'PIN cleared by management', 'Management cleared your PIN. Set a new one the next time you withdraw.', '#/profile');
  return json({ ok: true });
}

// Sign out every trusted device: each needs the authenticator code again.
export async function forgetDevices(request, env, ctx) {
  await env.DB.batch([
    env.DB.prepare("UPDATE staff SET known_devices = '[]' WHERE id = ?").bind(ctx.user.id),
    auditStmt(env, ctx, 'security.devices_cleared', 'staff', ctx.user.id, ''),
  ]);
  return json({ ok: true });
}
