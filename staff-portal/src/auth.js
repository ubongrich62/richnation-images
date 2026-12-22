// Verifies Firebase ID tokens inside the Worker (no Firebase Admin SDK needed),
// then loads the staff member from D1. The role always comes from OUR database.
import { HttpError, b64urlDecode, audit, MANAGEMENT, sign, verifySig, signingSecret } from './lib.js';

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
  return { sub: 'dev-' + email, email, email_verified: true, auth_time: now, iat: now };
}

// Paths a staff member may use before accepting the current company policy.
const PRE_MFA = new Set(['GET /api/me', 'POST /api/mfa/setup', 'POST /api/mfa/verify', 'POST /api/me/signout-all']);
const PRE_PASSWORD = new Set(['GET /api/me', 'POST /api/me/password-changed', 'POST /api/me/signout-all', 'POST /api/mfa/setup', 'POST /api/mfa/verify']);
const PRE_POLICY = new Set([...PRE_PASSWORD, 'GET /api/policy', 'POST /api/policy/accept']);

// Proof that a manager entered their authenticator code: "<staffId>.<expiry>.<signature>", valid 12 hours.
const MFA_HOURS = 12;
function mfaData(user, payload, exp) {
  return `mfa|${user.id}|${exp}|${payload.sub}|${user.sessions_valid_after || 0}`;
}
export async function issueMfaToken(env, user, payload) {
  const exp = Math.floor(Date.now() / 1000) + MFA_HOURS * 3600;
  return `${user.id}.${exp}.${await sign(signingSecret(env), mfaData(user, payload, exp))}`;
}
async function validMfaToken(env, user, payload, t) {
  if (!t || !user.totp_secret) return false;
  const [id, exp, sig] = t.split('.');
  if (Number(id) !== user.id || !(Number(exp) > Date.now() / 1000)) return false;
  return verifySig(signingSecret(env), mfaData(user, payload, Number(exp)), sig);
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
  if (!isMgmt && portal === 'admin') {
    throw new HttpError(403, 'This is a staff account. Please log in on the Staff site.', 'wrong_portal');
  }

  // 2. Management must also enter the 6-digit code from their authenticator app.
  if (isMgmt && !PRE_MFA.has(routeKey) && !(await validMfaToken(env, user, payload, request.headers.get('x-mfa')))) {
    throw new HttpError(401, 'Enter the 6-digit code from your authenticator app.', user.totp_secret ? 'mfa_required' : 'mfa_setup_required');
  }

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
  return user;
}

// Step-up check: sensitive actions need a password re-entry in the last 5 minutes.
export function requireRecentLogin(ctx, seconds = 300) {
  const now = Math.floor(Date.now() / 1000);
  if (!ctx.token || now - ctx.token.auth_time > seconds) {
    throw new HttpError(401, 'For your security, please confirm your password to continue.', 'reauth_required');
  }
}
