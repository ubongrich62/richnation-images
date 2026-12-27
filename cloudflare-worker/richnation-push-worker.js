// RichNation Mall — Cloudflare Worker, sends push notifications via Firebase
// Cloud Messaging (FCM). (Rebuild version.)
//
// FCM stays on Firebase on purpose — see CLAUDE.md: push notifications are
// a Firebase-only feature we keep. What changed is WHERE device tokens are
// looked up from: the old version read rn_mall_admin_fcm_tokens out of
// Realtime Database using a service-account access token; this version
// reads admin_push_tokens/customer_push_tokens/rider_push_tokens out of D1,
// since that's where tokens are registered now (there is no Realtime
// Database in this rebuild at all).
//
// ── HOW TO DEPLOY ──
// 1. Firebase console -> Project settings -> Cloud Messaging -> Web
//    configuration -> generate a VAPID key pair if you don't have one (the
//    app needs this too, it's fine to be public).
// 2. Same Project settings -> Service accounts -> Generate new private key.
//    Keep the downloaded .json file private.
// 3. Bind the same D1 database as the other Workers (variable name DB).
// 4. Settings -> Variables and Secrets -> Secret FIREBASE_SERVICE_ACCOUNT =
//    the entire contents of that .json file.
// 5. Paste this file in, Deploy.

const ALLOWED_ORIGINS = ['https://richnationmall.com', 'https://www.richnationmall.com', 'https://rnm-web.richnationmall-rng.workers.dev'];
function pickAllowOrigin(origin) { return ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0]; }
function corsHeaders(origin) {
  return { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Vary': 'Origin' };
}
function json(body, status, origin) {
  return new Response(JSON.stringify(body), { status: status || 200, headers: { 'Content-Type': 'application/json', ...corsHeaders(origin) } });
}

function base64url(input) {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : new Uint8Array(input);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function pemToArrayBuffer(pem) {
  const b64 = pem.replace(/-----BEGIN PRIVATE KEY-----/, '').replace(/-----END PRIVATE KEY-----/, '').replace(/\s+/g, '');
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

let _cachedToken = null, _cachedTokenExp = 0;
async function getAccessToken(serviceAccount) {
  const now = Math.floor(Date.now() / 1000);
  if (_cachedToken && _cachedTokenExp > now + 60) return _cachedToken;
  const header = { alg: 'RS256', typ: 'JWT' };
  const claims = {
    iss: serviceAccount.client_email,
    // Only the messaging scope is needed now — the broader
    // database/identitytoolkit/userinfo scopes the old version needed to
    // also read Realtime Database with this same token are gone, because
    // this Worker no longer touches Firebase's database at all.
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    exp: now + 3600,
    iat: now,
  };
  const signingInput = base64url(JSON.stringify(header)) + '.' + base64url(JSON.stringify(claims));
  const cryptoKey = await crypto.subtle.importKey('pkcs8', pemToArrayBuffer(serviceAccount.private_key), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', cryptoKey, new TextEncoder().encode(signingInput));
  const jwt = signingInput + '.' + base64url(signature);
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer') + '&assertion=' + jwt,
  });
  const tokenData = await tokenRes.json();
  if (!tokenData.access_token) throw new Error('Could not get an access token from Google: ' + JSON.stringify(tokenData));
  _cachedToken = tokenData.access_token;
  _cachedTokenExp = now + (tokenData.expires_in || 3600);
  return _cachedToken;
}

async function sendOne(serviceAccount, accessToken, token, title, body, data, url) {
  const message = {
    message: {
      token,
      notification: { title, body },
      data: Object.keys(data || {}).reduce((acc, k) => { acc[k] = String(data[k]); return acc; }, {}),
      webpush: { notification: { icon: 'https://richnationmall.com/images/branding/richnation-logo-v3.png' }, fcm_options: url ? { link: url } : undefined },
    },
  };
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${serviceAccount.project_id}/messages:send`, {
    method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify(message),
  });
  const result = await res.json();
  const isInvalidToken = !res.ok && result.error?.status && ['NOT_FOUND', 'UNREGISTERED', 'INVALID_ARGUMENT'].includes(result.error.status);
  return { token, ok: res.ok, invalidToken: isInvalidToken, error: res.ok ? null : result.error?.message };
}

const AUDIENCE_TABLES = { admin: 'admin_push_tokens', customer: 'customer_push_tokens', rider: 'rider_push_tokens' };

export default {
  async fetch(request, env) {
    const allowOrigin = pickAllowOrigin(request.headers.get('Origin'));
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(allowOrigin) });
    if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405, allowOrigin);
    if (!env.FIREBASE_SERVICE_ACCOUNT) return json({ error: 'FIREBASE_SERVICE_ACCOUNT secret is missing' }, 500, allowOrigin);

    let payload;
    try { payload = await request.json(); } catch { return json({ error: 'Invalid JSON body' }, 400, allowOrigin); }
    if (!payload.title || !payload.body) return json({ error: 'title and body are required' }, 400, allowOrigin);

    let serviceAccount;
    try { serviceAccount = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT); } catch { return json({ error: 'FIREBASE_SERVICE_ACCOUNT secret is not valid JSON' }, 500, allowOrigin); }

    let accessToken;
    try { accessToken = await getAccessToken(serviceAccount); } catch (e) { return json({ error: 'Auth with Google failed: ' + e.message }, 502, allowOrigin); }

    let tokens;
    let audienceTable = null;
    // notifyAudience: looks tokens up itself from D1 instead of trusting the
    // caller with device tokens directly — same reasoning as the old
    // notifyAdmins did, now generalized to any of the three token tables.
    if (payload.notifyAudience && AUDIENCE_TABLES[payload.notifyAudience]) {
      audienceTable = AUDIENCE_TABLES[payload.notifyAudience];
      const { results } = await env.DB.prepare(`SELECT token FROM ${audienceTable}`).all();
      tokens = results.map((r) => r.token);
    } else {
      tokens = Array.isArray(payload.tokens) ? payload.tokens.filter(Boolean) : payload.token ? [payload.token] : [];
    }
    if (!tokens.length) return json({ results: [] }, 200, allowOrigin);

    const results = await Promise.all(tokens.map((t) => sendOne(serviceAccount, accessToken, t, payload.title, payload.body, payload.data, payload.url)));

    if (audienceTable) {
      const dead = results.filter((r) => r.invalidToken);
      if (dead.length) {
        await env.DB.batch(dead.map((r) => env.DB.prepare(`DELETE FROM ${audienceTable} WHERE token = ?`).bind(r.token)));
      }
    }
    return json({ results }, 200, allowOrigin);
  },
};
