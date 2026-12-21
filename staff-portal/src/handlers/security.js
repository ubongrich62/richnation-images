// Login security: authenticator codes for Management, temporary passwords, resets.
import {
  json, readJson, bad, forbidden, notFound, HttpError, str, int, need, audit, auditStmt, notify,
  encryptText, decryptText, newTotpSecret, checkTotp, MANAGEMENT,
} from '../lib.js';
import { issueMfaToken } from '../auth.js';

const ISSUER = 'RichNation Global';

async function tooManyFailures(env, staffId) {
  const r = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM audit_log WHERE actor_id = ? AND action = 'mfa.failed' AND created_at > datetime('now', '-15 minutes')"
  ).bind(staffId).first();
  return r.n >= 5;
}

// Step 1 of first-time setup: make a new authenticator key for this manager.
export async function mfaSetup(request, env, ctx) {
  const u = ctx.user;
  if (!MANAGEMENT.includes(u.role)) throw forbidden();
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
  if (!MANAGEMENT.includes(u.role)) throw forbidden();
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
  await env.DB.batch([
    env.DB.prepare('UPDATE staff SET totp_secret = ?, totp_last_step = ? WHERE id = ?').bind(stored, step, u.id),
    auditStmt(env, ctx, firstTime ? 'mfa.enabled' : 'mfa.ok', 'staff', u.id, ''),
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

// Super Admin / Management: clear a manager's authenticator (lost phone). They set it up again at next login.
export async function resetStaffMfa(request, env, ctx) {
  need(ctx.user, 'decideCases');
  const id = int(ctx.params.id, { min: 1 });
  if (id === ctx.user.id) throw forbidden('Ask another member of management to reset your authenticator.');
  const s = await env.DB.prepare('SELECT id, role FROM staff WHERE id = ?').bind(id).first();
  if (!s) throw notFound();
  if (s.role === 'super_admin' && ctx.user.role !== 'super_admin') throw forbidden();
  await env.DB.batch([
    env.DB.prepare('UPDATE staff SET totp_secret = NULL, totp_last_step = 0, sessions_valid_after = ? WHERE id = ?').bind(Math.floor(Date.now() / 1000), id),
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
