// Verifies Firebase ID tokens inside the Worker (no Firebase Admin SDK needed),
// then loads the staff member from D1. The role always comes from OUR database.
import { profileIncomplete } from './handlers/profile.js';
import { guarantorLockCheck } from './handlers/guarantors.js';
import { LOCK_TEXT } from './guard.js';
import { HttpError, b64urlDecode, audit, notify, MANAGEMENT, sign, verifySig, signingSecret, accessOf } from './lib.js';

const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
let jwksCache = { keys: null, exp: 0 };

async function getKeys() {
  if (jwksCache.keys && Date.now() < jwksCache.exp) return jwksCache.keys;
  const res = await fetch(JWKS_URL, { cf: { cacheTtl: 3600, cacheEverything: true } });
  if (!res.ok) throw new HttpError(503, 'Login service unavailable, please try again.', 'auth_unavailable');
  const data = await res.json();
  const maxAge = Number((res.headers.get('cache-control') || '').match(/max-age=(\d+)/)?.[1] || 3600);
  jwksCache = { keys: data.keys, exp: Date.now() + Math.min(maxAge, 21600) * 1000 };
  return data.keys;
}

const unauth = (msg = 'Please log in again.') => new HttpError(401, msg, 'unauthenticated');

export async function verifyFirebaseToken(token, projectId) {
  const parts = token.split('.');
  if (parts.length !== 3) throw unauth();
  let header, payload;
  try {
    header = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[0])));
    payload = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[1])));
  } catch {
    throw unauth();
  }
  if (header.alg !== 'RS256' || !header.kid) throw unauth();
  const keys = await getKeys();
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    jwksCache.exp = 0; // keys may have rotated
    throw unauth();
  }
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    b64urlDecode(parts[2]),
    new TextEncoder().encode(parts[0] + '.' + parts[1])
  );
  if (!ok) throw unauth();
  const now = Math.floor(Date.now() / 1000);
  if (payload.aud !== projectId) throw unauth();
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) throw unauth();
  if (typeof payload.exp !== 'number' || payload.exp < now - 30) throw unauth('Your session expired. Please log in again.');
  if (typeof payload.iat !== 'number' || payload.iat > now + 60) throw unauth();
  if (typeof payload.auth_time !== 'number' || payload.auth_time > now + 60) throw unauth();
  if (!payload.sub) throw unauth();
  return payload;
}

// Local development only: lets `wrangler dev` run without Firebase.
// Works ONLY when DEV_AUTH_BYPASS=true AND the request is to localhost.
function devPayload(token, request, env) {
  const host = new URL(request.url).hostname;
  if (env.DEV_AUTH_BYPASS !== 'true' || !['localhost', '127.0.0.1'].includes(host)) return null;
  if (!token.startsWith('dev:')) return null;
  const email = token.slice(4).toLowerCase();
  const now = Math.floor(Date.now() / 1000);
  // Tests can pretend the password was typed some seconds ago.
  const age = Number(request.headers.get('x-test-auth-age')) || 0;
  return { sub: 'dev-' + email, email, email_verified: true, auth_time: now - age, iat: now };
}

// Paths a staff member may use before accepting the current company policy.
const PRE_MFA = new Set(['GET /api/me', 'POST /api/mfa/setup', 'POST /api/mfa/verify', 'POST /api/me/signout-all']);
// Staff who have not set up the authenticator yet may open their dashboard first. After 5 seconds the app asks
// them to install it, turn on notifications and set up the authenticator; nothing else works until that is done.
const DASHBOARD_ONLY = new Set(['POST /api/session', 'GET /api/dashboard', 'GET /api/me/guarantors', 'GET /api/fx', 'GET /api/look',
  'GET /api/notifications', 'POST /api/notifications/read', 'GET /api/unread', 'GET /api/inbox', 'POST /api/presence/ping',
  'POST /api/push/subscribe', 'POST /api/push/unsubscribe', 'POST /api/push/test', 'PUT /api/me/currency', 'GET /api/celebrations', 'GET /api/me/trainings']);
// While the account is paused for missing guarantors, only these work.
const PAUSED_OK = new Set(['GET /api/me', 'POST /api/me/signout-all', 'POST /api/push/unsubscribe']);
const PRE_PASSWORD = new Set(['GET /api/me', 'POST /api/me/password-changed', 'POST /api/me/signout-all', 'POST /api/mfa/setup', 'POST /api/mfa/verify']);
const PRE_POLICY = new Set([...PRE_PASSWORD, 'GET /api/policy', 'POST /api/policy/accept']);
// While the staff profile is not finished, only what is needed to finish it works.
const PRE_PROFILE = new Set([...PRE_POLICY, 'GET /api/me/profile-form', 'PUT /api/me/profile-form', 'POST /api/files', 'GET /api/files/:id/link',
  'GET /api/banks', 'GET /api/banks/resolve', 'POST /api/me/bank', 'PUT /api/me/pin',
  'POST /api/me/pin/reset', 'GET /api/look', 'GET /api/notifications']);

// Proof that the authenticator code was entered (kept for older app versions): "<staffId>.<expiry>.<signature>".
const MFA_HOURS = 12;
function mfaData(user, payload, exp) {
  return `mfa|${user.id}|${exp}|${payload.sub}|${user.sessions_valid_after || 0}`;
}
export async function issueMfaToken(env, user, payload) {
  const exp = Math.floor(Date.now() / 1000) + MFA_HOURS * 3600;
  return `${user.id}.${exp}.${await sign(signingSecret(env), mfaData(user, payload, exp))}`;
}
export async function authenticate(request, env, ctx, routeKey) {
  const header = request.headers.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) throw unauth();

  const payload = devPayload(token, request, env) || (await verifyFirebaseToken(token, env.FIREBASE_PROJECT_ID));
  if (!payload.email) throw unauth();
  const email = String(payload.email).toLowerCase();

  // Accounts that HR created (with a temporary password) are already linked to this login,
  // so they do not need the email-verification step. Self-activated accounts do.
  let user = await env.DB.prepare('SELECT * FROM staff WHERE uid = ?').bind(payload.sub).first();
  if (!user && payload.email_verified !== true) {
    throw new HttpError(403, 'Please verify your email address first. Check your inbox for the link.', 'email_unverified');
  }
  if (user && user.status === 'invited') {
    // First login with the temporary password that HR gave them.
    await env.DB.prepare("UPDATE staff SET status = 'active' WHERE id = ?").bind(user.id).run();
    user.status = 'active';
    ctx.user = user;
    await audit(env, ctx, 'account.activated', 'staff', user.id, '');
  }
  if (!user) {
    user = await env.DB.prepare('SELECT * FROM staff WHERE email = ?').bind(email).first();
    if (user && user.uid && user.uid !== payload.sub) throw new HttpError(403, 'This account is already linked. Contact HR.', 'forbidden');

    // First ever login by the owner: create the Super Admin account.
    if (!user && env.SUPER_ADMIN_EMAIL && email === env.SUPER_ADMIN_EMAIL.toLowerCase()) {
      const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM staff WHERE role = 'super_admin'").first();
      if (count.n === 0) {
        await env.DB.prepare(
          "INSERT INTO staff (email, full_name, role, status, staff_no, date_joined, position_title) VALUES (?, ?, 'super_admin', 'invited', 'RNG-0001', date('now'), 'Chief Executive Officer')"
        ).bind(email, payload.name || 'Super Admin').run();
        user = await env.DB.prepare('SELECT * FROM staff WHERE email = ?').bind(email).first();
      }
    }
    if (!user) throw new HttpError(403, 'Your email is not registered as RichNation staff. Contact HR for an invite.', 'not_staff');
    await env.DB.prepare("UPDATE staff SET uid = ?, status = CASE WHEN status = 'invited' THEN 'active' ELSE status END WHERE id = ?")
      .bind(payload.sub, user.id)
      .run();
    user = await env.DB.prepare('SELECT * FROM staff WHERE id = ?').bind(user.id).first();
    ctx.user = user;
    await audit(env, ctx, 'account.activated', 'staff', user.id, '');
  }

  if (user.status === 'suspended' || user.status === 'exited') {
    throw new HttpError(403, 'Your portal access is closed. Contact management.', 'account_closed');
  }
  if (payload.auth_time < (user.sessions_valid_after || 0)) {
    throw unauth('You were signed out from all devices. Please log in again.');
  }

  ctx.user = user;
  ctx.token = payload;
  ctx.dev = String(payload.sub).startsWith('dev-') && env.DEV_AUTH_BYPASS === 'true';

  // 1. Staff and Management log in separately: each login only accepts its own kind of account.
  const portal = request.headers.get('x-portal');
  const isMgmt = MANAGEMENT.includes(user.role);
  if (portal !== 'admin' && portal !== 'staff') throw new HttpError(400, 'Please reload the portal.', 'portal_missing');
  if (isMgmt && portal !== 'admin') {
    throw new HttpError(403, 'This is a Management account. Management have their own site and app. Please log in on the Management site.', 'wrong_portal');
  }
  // A staff member given extra access (for example the Accountant) also uses the Management app for that work.
  if (!isMgmt && portal === 'admin' && !accessOf(user).length) {
    throw new HttpError(403, 'This is a staff account. Please log in on the Staff site.', 'wrong_portal');
  }

  // 2. Not used for 10 minutes on this device (app left open or closed): the password is needed again.
  await checkIdle(request, env, user, payload);

  // 3. The authenticator code is asked for only when something looks risky: a new phone or computer,
  //    a sign-in from another country, 3 wrong passwords or 3 wrong PINs. Everyone sets it up once.
  const firstSetup = !isMgmt && !user.totp_secret && (DASHBOARD_ONLY.has(routeKey) || PRE_PROFILE.has(routeKey));
  if (!PRE_MFA.has(routeKey) && !firstSetup) await checkTrust(request, env, ctx, user);

  // 3. A temporary password from HR must be changed before anything else.
  if (user.must_change_password && !PRE_PASSWORD.has(routeKey)) {
    throw new HttpError(428, 'Please change your temporary password to continue.', 'password_change_required');
  }

  if (!PRE_POLICY.has(routeKey)) {
    const latest = await env.DB.prepare('SELECT MAX(version) AS v FROM policies').first();
    if ((latest?.v || 0) > (user.policy_version_accepted || 0)) {
      throw new HttpError(428, 'Please read and accept the company policy to continue.', 'policy_required');
    }
  }
  if (!PRE_PROFILE.has(routeKey) && (await profileIncomplete(env, user))) {
    throw new HttpError(428, 'Please complete your staff profile to continue.', 'profile_required');
  }
  // 4. Guarantor forms are due within 24 hours. After that the account is paused until Management reactivates it.
  if (!isMgmt && !PAUSED_OK.has(routeKey) && user.guarantor_due_at && Date.now() / 1000 > user.guarantor_due_at) {
    await guarantorLockCheck(env, ctx, user);
  }
  return user;
}

// Each device's last activity is kept on the server, so closing the app does not get around the rule.
// A fresh password sign-in (Firebase auth_time) after the gap starts a new session.
async function checkIdle(request, env, user, payload) {
  const raw = request.headers.get('x-device') || '';
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(raw)) return;
  const dev = (await sign(await signingSecret(env), `idle|${user.id}|${raw}`)).slice(0, 22);
  const row = await env.DB.prepare("SELECT d.last_seen, (SELECT value FROM settings WHERE key = 'idle_logout_minutes') AS mins FROM (SELECT 1) LEFT JOIN device_seen d ON d.staff_id = ? AND d.device = ?").bind(user.id, dev).first();
  const limit = Math.max(1, Number(row?.mins) || 10) * 60;
  let now = Math.floor(Date.now() / 1000);
  // Local tests only: pretend time has moved on.
  if (env.DEV_AUTH_BYPASS === 'true' && ['localhost', '127.0.0.1'].includes(new URL(request.url).hostname)) now += Math.max(0, Number(request.headers.get('x-test-clock')) || 0);
  const last = row?.last_seen || 0;
  if (last && now - last > limit && payload.auth_time < now - limit) {
    throw new HttpError(401, `You were signed out after ${limit / 60} minutes without using the portal. Please enter your password again.`, 'session_idle');
  }
  if (now - last >= 30) {
    await env.DB.prepare('INSERT INTO device_seen (staff_id, device, last_seen) VALUES (?,?,?) ON CONFLICT(staff_id, device) DO UPDATE SET last_seen = excluded.last_seen').bind(user.id, dev, now).run();
  }
}

const STEP_UP_TEXT = {
  new_device: 'This is a new phone or computer. Enter the 6-digit code from your authenticator app to trust it.',
  new_country: 'We noticed a sign-in from a different country. Enter the 6-digit code from your authenticator app.',
  wrong_password: 'Someone entered a wrong password 3 times on your account. Enter the 6-digit code from your authenticator app.',
  wrong_pin: 'A wrong PIN was entered 3 times. Enter the 6-digit code from your authenticator app to unlock your account.',
};
export const stepUpText = (reason) => STEP_UP_TEXT[reason] || (LOCK_TEXT[reason] ? `${LOCK_TEXT[reason].why} ${LOCK_TEXT[reason].todo}` : null) || 'Enter the 6-digit code from your authenticator app.';
const parse = (t) => { try { const a = JSON.parse(t || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };

// A device is the random id the app keeps on that phone or computer, tied to this person (stored only as a signature).
export async function deviceKey(env, user, request) {
  const raw = String(request.headers.get('x-device') || '');
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(raw)) return null;
  return (await sign(signingSecret(env), `device|${user.id}|${raw}`)).slice(0, 22);
}
export function countryOf(request, env) {
  const host = new URL(request.url).hostname;
  if (env.DEV_AUTH_BYPASS === 'true' && ['localhost', '127.0.0.1'].includes(host) && request.headers.get('x-test-country')) return request.headers.get('x-test-country');
  const c = request.cf?.country;
  return c && c !== 'XX' && c !== 'T1' ? c : null;
}

export async function requireStepUp(env, user, reason) {
  if (!user.step_up) {
    await env.DB.prepare('UPDATE staff SET step_up = 1, step_up_reason = ? WHERE id = ?').bind(reason, user.id).run();
    user.step_up = 1; user.step_up_reason = reason;
    await env.DB.prepare("INSERT INTO audit_log (actor_id, action, entity, entity_id, details) VALUES (?, 'security.step_up', 'staff', ?, ?)").bind(user.id, user.id, reason).run();
  }
  return new HttpError(401, stepUpText(user.step_up_reason || reason), 'mfa_required');
}

// Reasons that only concern the phone or computer being used. They are asked for on that device alone, so a
// trusted device keeps working while a new one waits for the code. Real danger signs (wrong passwords, wrong PINs,
// a blocked file) still lock the whole account until the code is entered.
const DEVICE_REASONS = new Set(['new_device', 'new_country']);
async function checkTrust(request, env, ctx, user) {
  if (!user.totp_secret) throw new HttpError(401, 'Set up your authenticator app once. After that it is only asked for on a new device or if something looks unusual.', 'mfa_setup_required');
  if (user.step_up && !DEVICE_REASONS.has(user.step_up_reason)) throw new HttpError(401, stepUpText(user.step_up_reason), 'mfa_required');
  const dev = await deviceKey(env, user, request);
  const country = countryOf(request, env);
  const devices = parse(user.known_devices), countries = parse(user.known_countries);
  let reason = '';
  if (!dev || !devices.includes(dev)) reason = 'new_device';
  else if (country && countries.length && !countries.includes(country)) reason = 'new_country';
  if (!reason) {
    // An older version of the portal locked every device for a new phone. Clear that so this trusted device works.
    if (user.step_up) {
      await env.DB.prepare("UPDATE staff SET step_up = 0, step_up_reason = '' WHERE id = ? AND step_up_reason IN ('new_device', 'new_country')").bind(user.id).run();
      user.step_up = 0; user.step_up_reason = '';
    }
    return;
  }
  // Tell the person once (not on every request the new device makes while it waits for the code).
  const recent = await env.DB.prepare("SELECT 1 FROM audit_log WHERE actor_id = ? AND action = 'security.step_up' AND details = ? AND created_at > datetime('now', '-30 minutes') LIMIT 1").bind(user.id, reason).first();
  if (!recent) {
    await env.DB.prepare("INSERT INTO audit_log (actor_id, action, entity, entity_id, details) VALUES (?, 'security.step_up', 'staff', ?, ?)").bind(user.id, user.id, reason).run();
    await notify(env, [user.id], 'Sign-in check', reason === 'new_country' ? `A sign-in from ${country} was stopped until your authenticator code is entered. If this was not you, contact management now.` : 'A sign-in on a new device was stopped until your authenticator code is entered. If this was not you, contact management now.', '#/profile').catch(() => {});
  }
  throw new HttpError(401, stepUpText(reason), 'mfa_required');
}

// Step-up check: sensitive actions need a password re-entry in the last 5 minutes.
export function requireRecentLogin(ctx, seconds = 300) {
  const now = Math.floor(Date.now() / 1000);
  if (!ctx.token || now - ctx.token.auth_time > seconds) {
    throw new HttpError(401, 'For your security, please confirm your password to continue.', 'reauth_required');
  }
}
