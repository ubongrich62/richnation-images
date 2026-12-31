// UbongRich Foundation donation API (Cloudflare Worker). Serves /api/* and falls through to static assets.
import { getDoc, createDoc, patchDoc, commitIncrements, deleteDoc, listDocs, listWhere, countWhere, FsError, token as gToken } from './firestore.js';
import * as LIB from './lib.js';
import { getRates, verifyIdToken, base32, HttpError, readJson, check, DONOR, rateLimit, refFromKey, supporterId, REF_RE, hmacSha512Hex, timingEq, sha256, hex, psInit, psVerify, payMode, sendEmail, emailShell, esc, money } from './lib.js';
import { receiptPdf, b64 } from './receipt.js';
import { makeNews } from './news.js';
import { makeCommunity } from './community.js';
import { makeDevotion } from './devotion.js';
export { CommunityHub } from './community.js';

const DEFAULTS = {
  amounts: { NGN: [5000, 10000, 25000, 50000, 100000] },
  currencies: ['NGN', 'USD', 'GBP', 'EUR'],            // featured at the top of the currency list
  chargeCurrencies: ['NGN'],                            // currencies your Paystack account can charge directly (add USD/GHS/KES/ZAR once enabled)
  minAmounts: { NGN: 100, GHS: 1, ZAR: 2, KES: 10, USD: 1 },
  maxAmounts: { NGN: 10000000, GHS: 100000, ZAR: 200000, KES: 1000000, USD: 10000 },
  projects: [],
  itemCategories: ['Food', 'Clothing', 'Hygiene products', 'Bedding and blankets', 'School supplies', 'Medical supplies', 'Other'],
  corporateCategories: ['Financial support', 'Essential items', 'Project sponsorship', 'Outreach partnership', 'Volunteer teams', 'Other'],
  messages: {},
  publicStats: { show: false },
};
let cache = { t: 0, v: null };
async function settings(env) {
  if (cache.v && Date.now() - cache.t < 60000) return cache.v;
  let s = {};
  try { const d = await getDoc(env, 'donationSettings/main'); s = d ? d.data : {}; } catch (e) { console.error('settings', e.message); }
  const v = { ...DEFAULTS, ...s };
  // An empty saved list must not hide the built-in choices on the donation forms.
  for (const k of ['itemCategories', 'corporateCategories', 'currencies']) if (!Array.isArray(v[k]) || !v[k].length) v[k] = DEFAULTS[k];
  cache = { t: Date.now(), v };
  return v;
}
const activeProjects = (s) => (Array.isArray(s.projects) ? s.projects : []).filter((p) => p && p.active !== false && p.id && p.name).map((p) => ({ id: String(p.id), name: String(p.name), description: String(p.description || '') }));

// Sent with every API answer: no framing, no sniffing, HTTPS only, no referrer leaks, no powerful browser features.
const SEC_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'cross-origin-opener-policy': 'same-origin',
};
function headers(req, env, extra = {}) {
  const h = { ...SEC_HEADERS, 'cache-control': 'no-store', ...extra };
  const o = req.headers.get('origin');
  if (o && (env.ALLOWED_ORIGINS || '').split(',').map((x) => x.trim()).filter(Boolean).includes(o)) { h['access-control-allow-origin'] = o; h.vary = 'Origin'; h['access-control-allow-headers'] = 'content-type'; h['access-control-allow-methods'] = 'GET,POST,OPTIONS'; }
  return h;
}
const json = (req, env, data, status = 200, extra) => new Response(JSON.stringify(data), { status, headers: headers(req, env, { 'content-type': 'application/json; charset=utf-8', ...extra }) });
const siteUrl = (env, req) => (env.SITE_URL || new URL(req.url).origin).replace(/\/$/, '');
const iso = (d) => (d ? new Date(d).toISOString() : null);

// ---------- shared validation
const CONSENT = (b) => ({ pledgeReminders: !!(b && b.pledgeReminders === true), foundationUpdates: !!(b && b.updates === true) });
const TYPES = ['one_time', 'hope_partner', 'monthly', 'project'];
const FREQ = ['monthly', 'quarterly', 'annually', 'one_time'];

function amountRules(s, cur) {
  return { amount: { req: 1, type: 'number', min: (s.minAmounts && s.minAmounts[cur]) || 1, max: (s.maxAmounts && s.maxAmounts[cur]) || 1e9 } };
}
async function parseDonation(req, env, { pledge }) {
  await rateLimit(env, req, pledge ? 'pledge' : 'init', 10, 60);
  const b = await readJson(req);
  if (b.website) throw new HttpError(400, 'Invalid request.');
  const s = await settings(env);
  const fx = await getRates();
  const direct = Array.isArray(s.chargeCurrencies) && s.chargeCurrencies.length ? s.chargeCurrencies : ['NGN'];
  const allowed = [...new Set([...direct, ...(fx ? Object.keys(fx.rates) : [])])];
  const top = check({ type: { req: 1, in: TYPES }, currency: { req: 1, in: allowed }, idempotencyKey: { req: 1, min: 16, max: 80 }, projectId: { max: 60 } }, b);
  const donor = check(DONOR, b.donor || {});
  donor.email = donor.email.toLowerCase();
  const amt = check({ amount: { req: 1, type: 'number', min: 0.0001, max: 1e12 } }, b);
  if (Math.abs(amt.amount * 100 - Math.round(amt.amount * 100)) > 1e-6) throw new HttpError(422, 'Please check the highlighted fields.', { amount: 'Use at most two decimal places.' });
  // Convert to a currency Paystack can charge when needed. Pledges are recorded in the chosen currency and never charged.
  let chargeCurrency = top.currency, chargeAmount = amt.amount, fxRate = 1, fxAt = null;
  if (!pledge && !direct.includes(top.currency)) {
    if (!fx || !fx.rates[top.currency]) throw new HttpError(503, 'Currency conversion is unavailable right now. Please choose ' + direct[0] + ' or try again shortly.');
    chargeCurrency = direct.includes('USD') ? 'USD' : direct[0];
    fxRate = fx.rates[chargeCurrency] / fx.rates[top.currency];
    chargeAmount = Math.round(amt.amount * fxRate * 100) / 100;
    fxAt = fx.at;
  }
  const mn = (s.minAmounts && s.minAmounts[chargeCurrency]) || 1, mx = (s.maxAmounts && s.maxAmounts[chargeCurrency]) || 1e9;
  if (!pledge && (chargeAmount < mn || chargeAmount > mx)) throw new HttpError(422, 'Please check the highlighted fields.', { amount: chargeAmount < mn ? `The minimum gift is about ${chargeCurrency} ${mn}.` : 'This amount is above the online limit. Please contact us.' });
  const amountMinor = Math.round(chargeAmount * 100);
  const extra = {};
  if (top.type === 'hope_partner') extra.frequency = check({ frequency: { req: 1, in: FREQ } }, b).frequency;
  if (top.type === 'monthly') { extra.frequency = 'monthly'; extra.preferredDay = check({ preferredDay: { req: 1, type: 'number', min: 1, max: 28 } }, b).preferredDay; }
  let project = null;
  if (top.type === 'project' && top.projectId && top.projectId !== 'general') {
    project = activeProjects(s).find((p) => p.id === top.projectId);
    if (!project) throw new HttpError(422, 'Please check the highlighted fields.', { projectId: 'This project is not available.' });
  }
  const money_ = { amount: chargeAmount, amountMinor, currency: chargeCurrency, displayAmount: amt.amount, displayCurrency: top.currency, fxRate, fxAt };
  return { b, s, top, donor, amount: chargeAmount, amountMinor, money: money_, extra, project, consent: CONSENT(b.consent) };
}

async function activity(env, sid, type, detail, ref) {
  try { await createDoc(env, `donationSupporters/${sid}/activity`, Date.now().toString(36) + '-' + crypto.randomUUID().slice(0, 8), { type, detail: detail || '', reference: ref || null, at: new Date() }); }
  catch (e) { console.error('activity', e.message); }
}

async function upsertSupporter(env, sid, donor, category, consent) {
  const now = new Date(), cur = await getDoc(env, 'donationSupporters/' + sid);
  const old = cur ? cur.data : {};
  const cats = new Set(old.supportCategories || []); cats.add(category);
  const op = old.communicationPreferences || {};
  const keep = (k) => !!(op[k] && op[k].consent);
  const cs = consent || { pledgeReminders: keep('pledgeReminders'), foundationUpdates: keep('foundationUpdates') };
  const changed = !cur || (consent && (keep('pledgeReminders') !== cs.pledgeReminders || keep('foundationUpdates') !== cs.foundationUpdates));
  const prefs = {
    pledgeReminders: { consent: cs.pledgeReminders, at: changed ? now : (op.pledgeReminders && op.pledgeReminders.at) || now },
    foundationUpdates: { consent: cs.foundationUpdates, at: changed ? now : (op.foundationUpdates && op.foundationUpdates.at) || now },
  };
  const data = {
    supporterId: sid, fullName: donor.fullName, email: donor.email, phone: donor.phone || old.phone || null, address: donor.address || old.address || null,
    country: donor.country, city: donor.city || old.city || null, state: donor.state || old.state || null,
    supportCategories: [...cats], communicationPreferences: prefs, lastActivityAt: now, updatedAt: now,
  };
  if (!cur) { data.createdAt = now; data.registeredAt = now; data.internalNotes = []; }
  await patchDoc(env, 'donationSupporters/' + sid, data);
  if (!cur) await activity(env, sid, 'registered', 'Supporter profile created (' + category + ')');
  else if (changed) await activity(env, sid, 'preferences_updated', 'Communication preferences updated');
}

async function telegram(env, text) {
  const ids = String(env.TELEGRAM_CHAT_IDS || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (!env.TELEGRAM_BOT_TOKEN || !ids.length) return 'not_configured';
  try {
    const rs = await Promise.all(ids.map((id) => fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: id, text: text.slice(0, 3500), disable_web_page_preview: true }) })));
    return rs.every((r) => r.ok) ? 'sent' : 'failed';
  } catch { return 'failed'; }
}
// Google push notifications (Firebase Cloud Messaging). Admins switch them on in the portal (Alerts); their device
// tokens are stored in Firestore pushTokens/{id} or Realtime Database pushTokens/{uid}/{id}. Never throws.
const PUSH_ICON = '/img/app-icon-192-df8ede50.png', PUSH_BADGE = '/img/badge-96-df481e8e.png';
async function pushTokens(env) {
  const out = [];
  try { let t = null; do { const r = await listDocs(env, 'pushTokens', t); t = r.next; r.docs.forEach((d) => d.data.token && out.push({ token: d.data.token, fsId: d.id })); } while (t); } catch (e) { console.error('pushTokens fs', e.message); }
  if (env.FIREBASE_DATABASE_URL) {
    try {
      const r = await fetch(env.FIREBASE_DATABASE_URL.replace(/\/$/, '') + '/pushTokens.json', { headers: { authorization: 'Bearer ' + (await gToken(env)) } });
      if (r.ok) { const j = await r.json(); Object.entries(j || {}).forEach(([uid, u]) => Object.entries(u || {}).forEach(([id, x]) => x && x.token && out.push({ token: x.token, rtPath: 'pushTokens/' + uid + '/' + id }))); }
    } catch (e) { console.error('pushTokens rtdb', e.message); }
  }
  const by = new Map(); out.forEach((x) => by.set(x.token, Object.assign(by.get(x.token) || {}, x))); return [...by.values()];
}
async function pushNotify(env, title, body) {
  const list = await pushTokens(env);
  if (!list.length) return 'not_configured';
  const link = (env.SITE_URL || '').replace(/\/$/, '') + '/admin/';
  let sent = 0;
  for (const t of list.slice(0, 50)) {
    try {
      const r = await fetch(`https://fcm.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/messages:send`, { method: 'POST', headers: { authorization: 'Bearer ' + (await gToken(env)), 'content-type': 'application/json' }, body: JSON.stringify({ message: { token: t.token, notification: { title: title.slice(0, 120), body: body.slice(0, 400) }, data: { link }, webpush: { headers: { Urgency: 'high' }, notification: { requireInteraction: true, tag: 'ubong-admin', renotify: true, icon: PUSH_ICON, badge: PUSH_BADGE }, fcm_options: { link } } } }) });
      if (r.ok) sent++;
      else if (r.status === 404 || r.status === 400) {
        const j = await r.json().catch(() => ({}));
        if (/UNREGISTERED|INVALID_ARGUMENT|not a valid FCM/i.test(JSON.stringify(j))) {
          // this phone no longer accepts alerts (app removed or permission taken away): forget it
          if (t.fsId) await deleteDoc(env, 'pushTokens/' + t.fsId).catch(() => {});
          if (t.rtPath && env.FIREBASE_DATABASE_URL) await fetch(env.FIREBASE_DATABASE_URL.replace(/\/$/, '') + '/' + t.rtPath + '.json', { method: 'DELETE', headers: { authorization: 'Bearer ' + (await gToken(env)) } }).catch(() => {});
        }
      }
    } catch (e) { console.error('push', e.message); }
  }
  return sent ? 'sent' : 'failed';
}
// Pop-up alerts for customers who asked for them on the website: a book buyer (order updates) or a visitor in the
// live chat (admin replies). The device token is kept on that order or chat only, and removed when it stops working.
const PUSH_TOK = /^[A-Za-z0-9_:-]{60,400}$/;
const bookLink = (env, ref) => (env.SITE_URL || '').replace(/\/$/, '') + '/?book=return&reference=' + ref;
async function pushCustomer(env, path, token, title, body, link, tag) {
  if (!token || !PUSH_TOK.test(token)) return 'none';
  try {
    const r = await fetch(`https://fcm.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/messages:send`, { method: 'POST', headers: { authorization: 'Bearer ' + (await gToken(env)), 'content-type': 'application/json' }, body: JSON.stringify({ message: { token, notification: { title: String(title).slice(0, 120), body: String(body).slice(0, 300) }, data: { link, tag }, webpush: { headers: { Urgency: 'high' }, notification: { tag, renotify: true, icon: PUSH_ICON, badge: PUSH_BADGE }, fcm_options: { link } } } }) });
    if (r.ok) return 'sent';
    const j = await r.json().catch(() => ({}));
    if ((r.status === 404 || r.status === 400) && /UNREGISTERED|not a valid FCM|INVALID_ARGUMENT/i.test(JSON.stringify(j))) { await patchDoc(env, path, { pushToken: null }).catch(() => {}); return 'gone'; }
    return 'failed';
  } catch (e) { console.error('push customer', e.message); return 'failed'; }
}
// App news: people who switch on notifications in the website app join the FCM topic "updates", so the team can send
// one message to every phone without keeping a list of tokens. A small record per device (appPushSubs, keyed by a hash
// of the token) only keeps the "phones signed up" number right; appPush/info holds that number and the last updates sent.
const PUSH_TOPIC = 'updates';
async function topicJoin(env, tok, add) {
  const r = await fetch('https://iid.googleapis.com/iid/v1:' + (add ? 'batchAdd' : 'batchRemove'), { method: 'POST', headers: { authorization: 'Bearer ' + (await gToken(env)), access_token_auth: 'true', 'content-type': 'application/json' }, body: JSON.stringify({ to: '/topics/' + PUSH_TOPIC, registration_tokens: [tok] }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || (j.results && j.results[0] && j.results[0].error)) throw new HttpError(502, 'Could not switch on notifications right now. Please try again.');
  const id = (await sha256(tok)).slice(0, 40);
  try {
    if (add) { await createDoc(env, 'appPushSubs', id, { at: new Date().toISOString() }); await commitIncrements(env, 'appPush/info', { incr: { subscribers: 1 } }); }
    else if (await getDoc(env, 'appPushSubs/' + id)) { await deleteDoc(env, 'appPushSubs/' + id); await commitIncrements(env, 'appPush/info', { incr: { subscribers: -1 } }); }
  } catch (e) { if (!(e instanceof FsError && e.code === 'exists')) console.error('push count', e.message); }
}
async function forgetSub(env, tok) {
  try {
    const id = (await sha256(tok)).slice(0, 40);
    if (await getDoc(env, 'appPushSubs/' + id)) { await deleteDoc(env, 'appPushSubs/' + id); await commitIncrements(env, 'appPush/info', { incr: { subscribers: -1 } }); }
  } catch (e) { console.error('push forget', e.message); }
}
async function pushSubscribe(req, env) {
  await rateLimit(env, req, 'push', 10, 60);
  const b = await readJson(req, 2000), tok = String(b.token || '');
  if (!PUSH_TOK.test(tok)) throw new HttpError(400, 'Invalid request.');
  if (b.updates === true || b.updates === false) {
    await topicJoin(env, tok, b.updates);
    // the phone's address changed: count the phone once, not twice
    const oldTok = String(b.oldToken || '');
    if (b.updates && oldTok !== tok && PUSH_TOK.test(oldTok)) await forgetSub(env, oldTok);
    if (b.updates && b.chatId) { try { await chatAuth(env, b.chatId, b.chatToken); await patchDoc(env, 'chats/' + b.chatId, { pushToken: tok }); } catch (_) { /* an old or ended chat does not stop the news sign-up */ } }
    return { ok: true, kind: 'updates', on: b.updates };
  }
  if (b.follow) {
    // a project that has since ended still joins the general followers list
    const f = String(b.follow).slice(0, 60), proj = f !== 'all' && activeProjects(await settings(env)).some((p) => p.id === f);
    await topicAdd(env, tok, 'followers');
    if (proj) await topicAdd(env, tok, PROJ_TOPIC(f));
    return { ok: true, kind: 'follow', follow: proj ? f : 'all' };
  }
  if (b.chatId) { await chatAuth(env, b.chatId, b.chatToken); await patchDoc(env, 'chats/' + b.chatId, { pushToken: tok }); return { ok: true, kind: 'chat' }; }
  let ref = String(b.reference || '');
  if (!ref && b.trackingNo) { const no = String(b.trackingNo).trim().toUpperCase().replace(/\s+/g, ''); const m = TRK_RE.test(no) ? await getDoc(env, 'bookTracking/' + no) : null; ref = m && m.data.orderId || ''; }
  if (!BOOK_RE.test(ref)) throw new HttpError(404, 'We could not find this order.');
  const cur = await getDoc(env, 'bookOrders/' + ref);
  if (!cur) throw new HttpError(404, 'We could not find this order.');
  await patchDoc(env, 'bookOrders/' + ref, { pushToken: tok });
  return { ok: true, kind: 'order' };
}
// ---------- App users (Cloudflare D1, approved by the owner Dec 2026). One anonymous row per phone or browser that has
// installed the website app or turned on notifications: a random ID made on the phone, no name, no IP address.
// Location is the approximate city/region/country Cloudflare already knows for the request (no GPS, never asked).
// The site pings when the app opens and every few minutes while it is on screen; "online now" = seen in the last 5 minutes.
const DEV_ID = /^[0-9A-Z]{22}$/, MSG_ID = /^[0-9A-Z]{16}$/, ONLINE_MS = 5 * 60e3;
let appSchemaOk = false;
async function appSchema(env) {
  if (appSchemaOk) return;
  await env.DB.batch([
    env.DB.prepare('CREATE TABLE IF NOT EXISTS app_devices (id TEXT PRIMARY KEY, first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL, opens INTEGER NOT NULL DEFAULT 0, app_opens INTEGER NOT NULL DEFAULT 0, installed INTEGER NOT NULL DEFAULT 0, installed_at INTEGER, last_app INTEGER, perm TEXT, news INTEGER NOT NULL DEFAULT 0, ever_on INTEGER NOT NULL DEFAULT 0, platform TEXT, country TEXT, region TEXT, city TEXT, ver TEXT)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS app_devices_seen ON app_devices (last_seen)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS app_devices_inst ON app_devices (installed, last_seen)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS app_push_msgs (mid TEXT PRIMARY KEY, title TEXT, at INTEGER NOT NULL, sent_to INTEGER NOT NULL DEFAULT 0)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS app_push_msgs_at ON app_push_msgs (at)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS app_push_events (mid TEXT NOT NULL, dev TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (mid, kind, dev))'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS app_free_claims (book TEXT NOT NULL, dev TEXT NOT NULL, ref TEXT, at INTEGER NOT NULL, PRIMARY KEY (book, dev))'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS free_email_claims (ekey TEXT NOT NULL, book TEXT NOT NULL, fmt TEXT NOT NULL, ref TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (ekey, book, fmt))'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS mail_retry (ref TEXT PRIMARY KEY, tries INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL, err TEXT, at INTEGER NOT NULL)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS mail_retry_next ON mail_retry (next_at)'),
  ]);
  appSchemaOk = true;
}
const place = (req) => { const c = req.cf || {}; const t = (v, n) => String(v || '').replace(/[^\p{L}\p{N} .'-]/gu, '').slice(0, n); return { country: t(c.country, 2).toUpperCase(), region: t(c.region, 60), city: t(c.city, 60) }; };
async function appPing(req, env) {
  await rateLimit(env, req, 'appping', 40, 600);
  const b = await readJson(req, 1000), id = String(b.d || '');
  if (!DEV_ID.test(id)) throw new HttpError(400, 'Invalid request.');
  if (!env.DB) return { ok: true, stored: false };
  await appSchema(env);
  const now = Date.now(), sa = b.s ? 1 : 0, inst = sa || b.i ? 1 : 0, open = b.o ? 1 : 0;
  const perm = ['granted', 'denied', 'default'].includes(b.p) ? b.p : 'none', news = b.n && perm === 'granted' ? 1 : 0;
  const pf = ['android', 'ios', 'desktop'].includes(b.pf) ? b.pf : 'other', ver = String(b.v || '').replace(/[^0-9.]/g, '').slice(0, 20), L = place(req);
  await env.DB.prepare('INSERT INTO app_devices (id, first_seen, last_seen, opens, app_opens, installed, installed_at, last_app, perm, news, ever_on, platform, country, region, city, ver) VALUES (?1, ?2, ?2, ?3, ?4, ?5, CASE WHEN ?5 = 1 THEN ?2 END, CASE WHEN ?6 = 1 THEN ?2 END, ?7, ?8, ?8, ?9, ?10, ?11, ?12, ?13) '
    + 'ON CONFLICT(id) DO UPDATE SET last_seen = ?2, opens = opens + ?3, app_opens = app_opens + ?4, installed = MAX(installed, ?5), installed_at = COALESCE(installed_at, CASE WHEN ?5 = 1 THEN ?2 END), last_app = CASE WHEN ?6 = 1 THEN ?2 ELSE last_app END, perm = ?7, news = ?8, ever_on = MAX(ever_on, ?8), platform = ?9, '
    + "country = CASE WHEN ?10 <> '' THEN ?10 ELSE country END, region = CASE WHEN ?10 <> '' THEN ?11 ELSE region END, city = CASE WHEN ?10 <> '' THEN ?12 ELSE city END, ver = ?13")
    .bind(id, now, open, open && sa ? 1 : 0, inst, sa, perm, news, pf, L.country, L.region, L.city, ver).run();
  return { ok: true };
}
// the phone's service worker reports when a notification arrived and when it was tapped
async function appPushEvent(req, env) {
  await rateLimit(env, req, 'appev', 60, 600);
  const b = await readJson(req, 500), id = String(b.d || ''), mid = String(b.m || ''), kind = b.k === 'opened' ? 'opened' : 'received';
  if (!DEV_ID.test(id) || !MSG_ID.test(mid)) throw new HttpError(400, 'Invalid request.');
  if (!env.DB) return { ok: true, stored: false };
  await appSchema(env);
  const now = Date.now(), ins = (k) => env.DB.prepare('INSERT OR IGNORE INTO app_push_events (mid, dev, kind, at) SELECT ?1, ?2, ?3, ?4 WHERE EXISTS (SELECT 1 FROM app_push_msgs WHERE mid = ?1)').bind(mid, id, k, now);
  await env.DB.batch(kind === 'opened' ? [ins('received'), ins('opened')] : [ins('received')]);
  return { ok: true };
}
const DEV_FILTERS = {
  all: '1 = 1',
  online: 'last_seen > ?1',
  installed: 'installed = 1',
  notopened: 'installed = 1 AND app_opens = 0',
  inactive: 'last_seen < ?2',
  notifon: "perm = 'granted' AND news = 1",
  notifoff: "ever_on = 1 AND NOT (perm = 'granted' AND news = 1)",
  blocked: "perm = 'denied'",
};
async function adminAppUsers(req, env) {
  await who(req, env, EDIT_ROLES);
  if (!env.DB) return { d1: false };
  await appSchema(env);
  const b = await readJson(req, 500), now = Date.now(), on = now - ONLINE_MS, old = now - 30 * 864e5;
  const filter = DEV_FILTERS[b.filter] ? b.filter : 'all', offset = Math.max(0, Math.min(100000, Math.floor(Number(b.offset) || 0)));
  const t = await env.DB.prepare("SELECT COUNT(*) AS devices, SUM(installed) AS installed, SUM(CASE WHEN app_opens > 0 THEN 1 ELSE 0 END) AS opened, SUM(CASE WHEN installed = 1 AND app_opens = 0 THEN 1 ELSE 0 END) AS notopened, "
    + "SUM(CASE WHEN last_seen > ?1 THEN 1 ELSE 0 END) AS online, SUM(CASE WHEN last_seen > ?3 THEN 1 ELSE 0 END) AS day, SUM(CASE WHEN last_seen > ?4 THEN 1 ELSE 0 END) AS week, SUM(CASE WHEN last_seen < ?2 THEN 1 ELSE 0 END) AS inactive, "
    + "SUM(CASE WHEN perm = 'granted' AND news = 1 THEN 1 ELSE 0 END) AS notifon, SUM(CASE WHEN ever_on = 1 AND NOT (perm = 'granted' AND news = 1) THEN 1 ELSE 0 END) AS notifoff, SUM(CASE WHEN perm = 'denied' THEN 1 ELSE 0 END) AS blocked, "
    + "SUM(CASE WHEN perm IS NULL OR perm IN ('default', 'none') THEN 1 ELSE 0 END) AS notasked, SUM(CASE WHEN installed = 1 AND perm = 'granted' AND news = 1 THEN 1 ELSE 0 END) AS appnotif FROM app_devices")
    .bind(on, old, now - 864e5, now - 7 * 864e5).first();
  const totals = {}; for (const [k, v] of Object.entries(t || {})) totals[k] = Number(v) || 0;
  const plat = (await env.DB.prepare('SELECT platform, COUNT(*) AS n FROM app_devices GROUP BY platform ORDER BY n DESC LIMIT 6').all()).results || [];
  const places = (await env.DB.prepare("SELECT country, region, COUNT(*) AS n, SUM(CASE WHEN last_seen > ?1 THEN 1 ELSE 0 END) AS online FROM app_devices WHERE country <> '' GROUP BY country, region ORDER BY n DESC LIMIT 15").bind(on).all()).results || [];
  const rows = (await env.DB.prepare('SELECT id, first_seen, last_seen, opens, app_opens, installed, installed_at, last_app, perm, news, ever_on, platform, country, region, city FROM app_devices WHERE ' + DEV_FILTERS[filter] + ' ORDER BY last_seen DESC LIMIT 50 OFFSET ?3')
    .bind(on, old, offset).all()).results || [];
  const msgs = (await env.DB.prepare("SELECT m.mid, m.title, m.at, m.sent_to, (SELECT COUNT(*) FROM app_push_events e WHERE e.mid = m.mid AND e.kind = 'received') AS received, (SELECT COUNT(*) FROM app_push_events e WHERE e.mid = m.mid AND e.kind = 'opened') AS opened FROM app_push_msgs m ORDER BY m.at DESC LIMIT 15").all()).results || [];
  return { d1: true, now, onlineMs: ONLINE_MS, totals, platforms: plat, places, filter, offset, devices: rows.map((r) => ({ ...r, id: String(r.id).slice(0, 6), online: r.last_seen > on })), messages: msgs };
}
// Free books can require the app: installed, opened as the app, notifications on, and seen in the last 15 minutes.
async function freeBookCheck(env, bookId, dev, ref) {
  if (!DEV_ID.test(String(dev || ''))) return 'Please open this page from the UbongRich Foundation app on your phone to get this free book.';
  if (!env.DB) return 'We cannot check the app right now. Please try again later.';
  await appSchema(env);
  const d = await env.DB.prepare('SELECT installed, app_opens, perm, news, last_seen FROM app_devices WHERE id = ?1').bind(dev).first();
  if (!d || !d.installed || !d.app_opens) return 'Please install our app, open it, and get the book from inside the app.';
  if (!(d.perm === 'granted' && d.news)) return 'Please turn on notifications in the app, then try again.';
  if (Date.now() - d.last_seen > 15 * 60e3) return 'Please open the app again, then try again.';
  const c = await env.DB.prepare('SELECT ref FROM app_free_claims WHERE book = ?1 AND dev = ?2').bind(bookId, dev).first();
  if (c && c.ref !== ref) return 'This phone has already received this free book. Please check your email for the link.';
  return '';
}
// Free books are limited per email address (paid copies never are). Gmail ignores dots and "+anything",
// so john.doe+2@gmail.com counts as johndoe@gmail.com; other providers ignore only "+anything".
function emailKey(e) {
  let [u, d] = String(e || '').trim().toLowerCase().split('@');
  if (!u || !d) return '';
  u = u.split('+')[0];
  if (d === 'googlemail.com') d = 'gmail.com';
  if (d === 'gmail.com') u = u.replace(/\./g, '');
  return u + '@' + d;
}
async function freeRules(env) {
  const base = env.FIREBASE_DATABASE_URL.replace(/\/$/, '') + '/site/books/';
  const get = async (k) => { try { const r = await fetch(base + k + '.json'); return r.ok ? await r.json() : null; } catch (e) { console.error('free rules', e.message); return null; } };
  const [n, only] = await Promise.all([get('freePerEmail'), get('freeEmailOnly')]);
  const per = n === null || n === undefined || n === '' || !Number.isFinite(Number(n)) ? 1 : Math.max(0, Math.floor(Number(n)));
  return { perEmail: per, emailOnly: only !== false };
}
async function freeEmailCheck(env, ekey, bookId, fmt, ref, per) {
  if (!env.DB || !ekey) return '';
  await appSchema(env);
  const same = await env.DB.prepare('SELECT ref FROM free_email_claims WHERE ekey = ?1 AND book = ?2 AND fmt = ?3').bind(ekey, bookId, fmt).first();
  if (same && same.ref !== ref) return 'This email address has already received this free book. Please check your inbox (and spam folder) for the link we sent.';
  if (same || !per) return '';
  const c = await env.DB.prepare('SELECT COUNT(*) AS c FROM free_email_claims WHERE ekey = ?1').bind(ekey).first();
  if (c && c.c >= per) return per === 1 ? 'This email address has already received a free book. Each email address can get one free book. You can still buy any book.' : 'This email address has already received ' + per + ' free books, the most we can give to one email address. You can still buy any book.';
  return '';
}
const APP_PAGES = ['', 'donate', 'books', 'outreach', 'stories', 'impact', 'involved', 'track', 'contact', 'chat'];
async function adminPushInfo(req, env) {
  await who(req, env, EDIT_ROLES);
  const d = await getDoc(env, 'appPush/info');
  return { subscribers: Math.max(0, (d && d.data.subscribers) || 0), recent: (d && Array.isArray(d.data.recent) ? d.data.recent : []).slice(0, 15) };
}
async function adminPushSend(req, env) {
  const me = await who(req, env, EDIT_ROLES);
  await rateLimit(env, req, 'pushsend', 6, 600);
  const b = await readJson(req, 4000);
  const title = String(b.title || '').replace(/\s+/g, ' ').trim(), text = String(b.body || '').replace(/[ \t]+/g, ' ').trim(), page = String(b.page || '');
  if (title.length < 2 || title.length > 65) throw new HttpError(400, 'Please write a title of 2 to 65 characters.');
  if (text.length < 2 || text.length > 240) throw new HttpError(400, 'Please write a message of 2 to 240 characters.');
  if (!APP_PAGES.includes(page)) throw new HttpError(400, 'Please choose a page to open.');
  const base = (env.SITE_URL || '').replace(/\/$/, '');
  const link = base + '/?source=push' + (page === 'chat' ? '&chat=open' : page === 'track' ? '#track' : page ? '#' + page : '');
  const tag = 'ubong-news', mid = rnd(10);
  const r = await fetch(`https://fcm.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/messages:send`, { method: 'POST', headers: { authorization: 'Bearer ' + (await gToken(env)), 'content-type': 'application/json' }, body: JSON.stringify({ message: { topic: PUSH_TOPIC, notification: { title, body: text }, data: { link, tag, mid }, webpush: { headers: { Urgency: 'high', TTL: '259200' }, notification: { tag, renotify: true, icon: PUSH_ICON, badge: PUSH_BADGE }, fcm_options: { link } } } }) });
  if (!r.ok) { const j = await r.json().catch(() => ({})); console.error('push send', r.status, JSON.stringify(j).slice(0, 300)); throw new HttpError(502, 'Google did not accept the notification. Please try again in a minute.'); }
  const d = await getDoc(env, 'appPush/info');
  let sentTo = null;
  if (env.DB) { try { await appSchema(env); sentTo = Number((await env.DB.prepare("SELECT COUNT(*) AS n FROM app_devices WHERE perm = 'granted' AND news = 1").first() || {}).n) || 0; await env.DB.prepare('INSERT OR IGNORE INTO app_push_msgs (mid, title, at, sent_to) VALUES (?1, ?2, ?3, ?4)').bind(mid, title, Date.now(), sentTo).run(); } catch (e) { console.error('push stats', e.message); } }
  const recent = [{ mid, title, body: text, page, at: new Date().toISOString(), by: me.email || me.uid || '' }].concat(d && Array.isArray(d.data.recent) ? d.data.recent : []).slice(0, 15);
  await commitIncrements(env, 'appPush/info', { set: { recent }, incr: { sent: 1 } });
  await audit(env, me, 'app_notification_sent', title);
  return { ok: true, subscribers: Math.max(0, (d && d.data.subscribers) || 0) };
}
const plain = (h) => String(h).replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
// Alerts the foundation by email and by Telegram (instant phone alert). Never throws.
async function notifyFoundation(env, subject, html) {
  const out = { email: 'not_configured', telegram: 'not_configured', push: 'not_configured' };
  try {
    if (env.NOTIFY_EMAIL) out.email = await sendEmail(env, { to: env.NOTIFY_EMAIL, subject, html: emailShell(subject, html), text: subject });
    out.telegram = await telegram(env, `\u{1F514} ${subject}\n${plain(html)}`);
    out.push = await pushNotify(env, subject, plain(html));
  } catch (e) { console.error('notify', e.message); }
  return out;
}

// ---------- giving totals (shown publicly only if the admin switches it on)
async function addTotals(env, { raised = 0, spent = 0, cur, cat, gifts = 0 }) {
  try {
    const incr = {};
    if (raised) incr['raised_' + cur] = raised;
    if (spent) { incr['spent_' + cur] = spent; if (cat) incr[`spentcat_${cat}_${cur}`] = spent; }
    if (gifts) incr.gifts = gifts;
    if (Object.keys(incr).length) { await commitIncrements(env, 'stats/totals', { incr }); gsCache = { t: 0, v: null }; }
  } catch (e) { console.error('totals', e.message); }
}
const slug = (n) => String(n || 'other').toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 24) || 'other';
let lastHeal = 0;
// The public giving figures are kept for five minutes, so visitors don't each cause a Firestore read.
let gsCache = { t: 0, v: null };
async function givingStats(env) {
  const ttl = env.GIVING_CACHE_MS !== undefined && env.GIVING_CACHE_MS !== '' && Number.isFinite(Number(env.GIVING_CACHE_MS)) ? Number(env.GIVING_CACHE_MS) : 300000;
  if (gsCache.v && Date.now() - gsCache.t < ttl) return gsCache.v;
  const v = await givingStatsLoad(env);
  gsCache = { t: Date.now(), v };
  return v;
}
async function givingStatsLoad(env) {
  const s = await settings(env), ps = s.publicStats || {};
  if (!ps.show) return { show: false };
  let t = await getDoc(env, 'stats/totals');
  if (!t || Date.now() - lastHeal > 300000) {
    lastHeal = Date.now();
    try {
      const n = await countWhere(env, 'donations', 'paymentStatus', 'successful');
      if (!t || Number(t.data.gifts || 0) !== n) { await rebuildTotals(env); t = await getDoc(env, 'stats/totals'); }
    } catch (e) { console.error('heal', e.message); }
  }
  const _t = t, d = _t ? _t.data : {}, cur = {}, names = {};
  (ps.categories || []).forEach((n) => { names[slug(n)] = n; });
  for (const [k, v] of Object.entries(d)) {
    let m = /^(raised|spent)_([A-Z]{3})$/.exec(k);
    if (m) { (cur[m[2]] = cur[m[2]] || { currency: m[2], raised: 0, spent: 0, categories: [] })[m[1]] = Math.max(0, v) / 100; continue; }
    m = /^spentcat_([a-z0-9]+)_([A-Z]{3})$/.exec(k);
    if (m && v > 0) (cur[m[2]] = cur[m[2]] || { currency: m[2], raised: 0, spent: 0, categories: [] }).categories.push({ name: names[m[1]] || m[1], amount: v / 100 });
  }
  const showSpent = ps.showSpent !== false;
  const list = Object.values(cur).sort((a, b) => b.raised - a.raised).map((c) => showSpent ? { ...c, remaining: Math.max(0, c.raised - c.spent), categories: ps.showCategories === false ? [] : c.categories.sort((a, b) => b.amount - a.amount) } : { currency: c.currency, raised: c.raised });
  return { show: true, title: ps.title || '', intro: ps.intro || '', places: ps.places || { impact: true }, showSpent, currencies: list, updatedAt: t ? t.updateTime : null };
}

// ---------- payments
async function initialize(req, env, ctx) {
  if (!payMode(env)) throw new HttpError(503, 'Online payments are not switched on yet. Please use the bank transfer details on this page.');
  const p = await parseDonation(req, env, { pledge: false });
  if (!['one_time', 'project', 'hope_partner', 'monthly'].includes(p.top.type)) throw new HttpError(400, 'Invalid request.');
  const reference = await refFromKey(p.top.idempotencyKey);
  const sid = await supporterId(p.donor.email);
  const now = new Date();
  const doc = {
    donationId: reference, supporterId: sid, fullName: p.donor.fullName, email: p.donor.email, phone: p.donor.phone || null, country: p.donor.country,
    ...p.money, donationType: p.top.type, ...p.extra,
    projectId: p.project ? p.project.id : null, projectName: p.project ? p.project.name : null, campaignId: null,
    paymentMethod: 'paystack', paymentReference: reference, paymentStatus: 'pending', receiptNumber: null, verifiedAt: null, createdAt: now, updatedAt: now,
  };
  try {
    await createDoc(env, 'donations', reference, doc);
  } catch (e) {
    if (e.code !== 'exists') throw e;
    const ex = await getDoc(env, 'donations/' + reference);
    if (ex && ex.data.paymentStatus === 'successful') return { alreadyPaid: true, reference };
    if (ex && ex.data.authorizationUrl && ex.data.paymentStatus !== 'failed') return { authorizationUrl: ex.data.authorizationUrl, reference };
    throw new HttpError(409, 'Please refresh the page and try again.');
  }
  await upsertSupporter(env, sid, p.donor, p.top.type, p.consent);
  if (p.consent.foundationUpdates) ctx.waitUntil(NEWS.add(env, req, { email: p.donor.email, name: p.donor.fullName, source: 'donation', confirm: 'wait' }).catch((e) => console.error('news add', e.message)));
  await activity(env, sid, 'donation_started', `${p.top.type}: ${money(p.amountMinor, p.money.currency)}`, reference);
  let init;
  try {
    init = await psInit(env, { email: p.donor.email, amount: p.amountMinor, currency: p.money.currency, reference, callback_url: siteUrl(env, req) + '/?donation=return', metadata: { cancel_action: siteUrl(env, req) + '/?donation=cancel&reference=' + reference, donationId: reference, donationType: p.top.type, projectId: doc.projectId } });
  } catch (e) {
    await patchDoc(env, 'donations/' + reference, { paymentStatus: 'failed', failureReason: 'initialize_failed', updatedAt: new Date() }).catch(() => {});
    throw e;
  }
  await patchDoc(env, 'donations/' + reference, { paymentStatus: 'processing', authorizationUrl: init.authorization_url, accessCode: init.access_code, updatedAt: new Date() });
  return { authorizationUrl: init.authorization_url, reference };
}

async function nextReceipt(env, counter = 'receiptCounter', prefix = 'URF-REC') {
  for (let i = 0; i < 8; i++) {
    const cur = await getDoc(env, 'donationSettings/' + counter); let n;
    try {
      if (!cur) { await createDoc(env, 'donationSettings', counter, { n: 1, updatedAt: new Date() }); n = 1; }
      else { n = (cur.data.n || 0) + 1; await patchDoc(env, 'donationSettings/' + counter, { n, updatedAt: new Date() }, cur.updateTime); }
      return `${prefix}-${new Date().getUTCFullYear()}-${String(n).padStart(6, '0')}`;
    } catch (e) { if (e.code !== 'conflict' && e.code !== 'exists') throw e; }
  }
  throw new Error('receipt counter busy');
}

async function emailReceipt(env, d) {
  const link = (env.SITE_URL || '').replace(/\/$/, '') + '/api/payments/receipt?reference=' + d.paymentReference;
  const html = emailShell('Thank you for making a difference.', `<p>Dear ${esc(d.fullName)},</p><p>We have received and verified your gift of <b>${esc(money(d.amountMinor, d.currency))}</b>${d.displayCurrency && d.displayCurrency !== d.currency ? ' (you entered ' + esc(d.displayCurrency + ' ' + d.displayAmount) + ', converted at the exchange rate shown at checkout)' : ''}. Your generosity is helping us continue the work of seeing the invisible, hearing the unheard and restoring hope.</p><p>Receipt number: <b>${esc(d.receiptNumber)}</b><br>Reference: ${esc(d.paymentReference)}</p><p><a href="${esc(link)}">Download your receipt (PDF)</a></p>`);
  const pdf = donationReceiptPdf(env, d);
  const st = await sendEmail(env, { to: d.email, subject: 'Your UbongRich Foundation donation receipt ' + d.receiptNumber, html, text: `Thank you. Receipt ${d.receiptNumber}, reference ${d.paymentReference}. Download: ${link}`, attachments: [{ filename: d.receiptNumber + '.pdf', content: b64(pdf) }] });
  await patchDoc(env, 'donations/' + d.paymentReference, { receiptEmail: st }).catch(() => {});
  await notifyFoundation(env, 'New verified donation ' + d.receiptNumber, `<p>${esc(d.fullName)} gave ${esc(money(d.amountMinor, d.currency))} (${esc(d.donationType)}).</p>`);
}

// Marks a donation successful only after the Paystack transaction data matches. Safe to call repeatedly (idempotent).
async function finalize(env, ctx, id, ps) {
  for (let i = 0; i < 4; i++) {
    const cur = await getDoc(env, 'donations/' + id);
    if (!cur) return null;
    const d = cur.data;
    if (d.paymentStatus === 'successful' || d.paymentStatus === 'refunded') return d;
    // Paystack adds the card fee to amount when the donor pays it, so credit the gift when at least its amount was paid.
    if (ps.reference !== id || !(Number(ps.amount) >= d.amountMinor) || String(ps.currency).toUpperCase() !== d.currency) {
      await patchDoc(env, 'donations/' + id, { paymentStatus: 'failed', failureReason: 'verification_mismatch', updatedAt: new Date() }, cur.updateTime).catch(() => {});
      return { ...d, paymentStatus: 'failed' };
    }
    const rn = await nextReceipt(env);
    const up = { paymentStatus: 'successful', verifiedAt: new Date(), paidAt: ps.paid_at ? new Date(ps.paid_at) : new Date(), receiptNumber: rn, paystackTransactionId: String(ps.id), paymentMethod: 'paystack_' + (ps.channel || 'online'), chargedMinor: Number(ps.amount) || d.amountMinor, updatedAt: new Date() };
    try {
      await patchDoc(env, 'donations/' + id, up, cur.updateTime);
      const done = { ...d, ...up };
      ctx.waitUntil(addTotals(env, { raised: d.amountMinor, cur: d.currency, gifts: 1 }));
      if (d.supporterId) ctx.waitUntil(activity(env, d.supporterId, 'donation_verified', `${money(d.amountMinor, d.currency)} verified. Receipt ${rn}`, id));
      ctx.waitUntil(emailReceipt(env, done).catch((e) => console.error('email', e.message)));
      ctx.waitUntil(NEWS.activate(env, d.email));
      return done;
    } catch (e) { if (e.code !== 'conflict') throw e; }
  }
  const last = await getDoc(env, 'donations/' + id);
  return last ? last.data : null;
}

const publicReceipt = (d) => ({ status: 'successful', donorName: d.fullName, amount: d.amountMinor / 100, currency: d.currency, reference: d.paymentReference, receiptNumber: d.receiptNumber, date: iso(d.verifiedAt), project: d.projectName || null, projectId: d.projectId || null, donationType: d.donationType, displayAmount: d.displayAmount ?? null, displayCurrency: d.displayCurrency ?? null });

async function verify(req, env, ctx) {
  await rateLimit(env, req, 'verify', 30, 60);
  const ref = new URL(req.url).searchParams.get('reference') || '';
  if (!REF_RE.test(ref)) throw new HttpError(400, 'Invalid reference.');
  const cur = await getDoc(env, 'donations/' + ref);
  if (!cur) throw new HttpError(404, 'We could not find this donation.');
  let d = cur.data;
  if (d.paymentStatus === 'successful') return publicReceipt(d);
  if (d.paymentStatus === 'refunded') return { status: 'refunded', reference: ref };
  const ps = await psVerify(env, ref);
  if (!ps) return { status: d.paymentStatus === 'failed' ? 'failed' : 'pending', reference: ref };
  if (ps.status === 'success') { d = await finalize(env, ctx, ref, ps); return d && d.paymentStatus === 'successful' ? publicReceipt(d) : { status: 'failed', reference: ref }; }
  if (ps.status === 'failed') { await patchDoc(env, 'donations/' + ref, { paymentStatus: 'failed', failureReason: 'payment_failed', updatedAt: new Date() }, cur.updateTime).catch(() => {}); return { status: 'failed', reference: ref }; }
  if (['cancelled', 'abandoned'].includes(d.paymentStatus)) return { status: 'cancelled', reference: ref };
  return { status: 'pending', reference: ref };
}

async function webhook(req, env, ctx) {
  const raw = await req.text();
  const sig = req.headers.get('x-paystack-signature') || '';
  if (!env.PAYSTACK_SECRET_KEY || !timingEq(sig, await hmacSha512Hex(env.PAYSTACK_SECRET_KEY, raw))) throw new HttpError(401, 'Invalid signature.');
  let ev; try { ev = JSON.parse(raw); } catch { throw new HttpError(400, 'Invalid request.'); }
  const data = ev.data || {};
  if (ev.event === 'charge.success' && BOOK_RE.test(data.reference || '')) {
    const ps = await psVerify(env, data.reference); if (ps && ps.status === 'success') await bookPaid(env, data.reference, ps);
  } else if (ev.event === 'charge.success' && REF_RE.test(data.reference || '')) {
    const cur = await getDoc(env, 'donations/' + data.reference);
    if (cur) { const ps = await psVerify(env, data.reference); if (ps && ps.status === 'success') await finalize(env, ctx, data.reference, ps); }
  } else if ((ev.event === 'refund.processed') && REF_RE.test(data.transaction_reference || '')) {
    const cur = await getDoc(env, 'donations/' + data.transaction_reference);
    if (cur && cur.data.paymentStatus !== 'refunded') {
      const ok = await patchDoc(env, 'donations/' + data.transaction_reference, { paymentStatus: 'refunded', updatedAt: new Date() }, cur.updateTime).then(() => true).catch(() => false);
      if (ok && cur.data.paymentStatus === 'successful') await addTotals(env, { raised: -cur.data.amountMinor, cur: cur.data.currency, gifts: -1 });
    }
  }
  return { received: true };
}

async function receipt(req, env) {
  await rateLimit(env, req, 'receipt', 20, 60);
  const ref = new URL(req.url).searchParams.get('reference') || '';
  if (!REF_RE.test(ref)) throw new HttpError(400, 'Invalid reference.');
  const cur = await getDoc(env, 'donations/' + ref);
  if (!cur || cur.data.paymentStatus !== 'successful') throw new HttpError(404, 'A receipt is only available for verified donations.');
  const d = cur.data;
  const bytes = donationReceiptPdf(env, d);
  const inline = new URL(req.url).searchParams.get('view') === '1';
  return new Response(bytes, { headers: headers(req, env, { 'content-type': 'application/pdf', 'content-disposition': `${inline ? 'inline' : 'attachment'}; filename="${d.receiptNumber}.pdf"`, 'cache-control': 'private, no-store' }) });
}

// ---- branded PDF receipts (design in receipt.js)
const LAGOS = { timeZone: 'Africa/Lagos' };
const longDate = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', ...LAGOS }) : '');
const longDateTime = (d) => (d ? longDate(d) + ', ' + new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, ...LAGOS }) + ' (Lagos time)' : '');
const firstName = (s) => String(s || '').trim().split(/\s+/)[0] || 'friend';
const siteBase = (env) => (env.SITE_URL || '').replace(/\/$/, '');
const verifyLink = (env, ref) => (siteBase(env) || 'https://ubongrichfoundation.com') + '/?verify=' + ref;
const receiptCommon = (env) => ({ contact: env.REPLY_TO || '', site: siteBase(env).replace(/^https?:\/\//, '') });
const DTYPE = { one_time: 'One-time gift', hope_partner: 'Hope Partner', monthly: 'Monthly giving', project: 'Project gift' };
const PMETHOD = (m) => (m === 'paystack' ? 'Paid online (Paystack)' : /^manual_/.test(m || '') ? 'Recorded by our team (' + String(m).slice(7).replace(/_/g, ' ') + ')' : m || '');
function donationReceiptPdf(env, d) {
  const conv = d.displayCurrency && d.displayCurrency !== d.currency && d.displayAmount != null ? `${d.displayCurrency} ${Number(d.displayAmount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (converted at checkout)` : '';
  return receiptPdf({
    ...receiptCommon(env), title: 'Donation receipt', number: d.receiptNumber, date: longDate(d.verifiedAt || d.paidAt),
    intro: `Thank you, ${firstName(d.fullName)}. This is the official record of your gift to the UbongRich Foundation.`,
    amount: money(d.amountMinor, d.currency), badge: 'PAID \u00b7 VERIFIED', badgeNote: PMETHOD(d.paymentMethod), stamp: 'PAID',
    rows: [['Received from', d.fullName], ['Email', d.email], ['Support type', (DTYPE[d.donationType] || String(d.donationType || '').replace(/_/g, ' ')) + (d.frequency && d.frequency !== 'one_time' ? ' (' + d.frequency + ')' : '')], ['Project supported', d.projectName || 'Where it is needed most'], ['Payment reference', d.paymentReference], ['Paid on', longDateTime(d.paidAt || d.verifiedAt)], ['Gift entered', conv], ['Status', 'Successful and verified']],
    thanks: 'Thank you for making a difference.',
    message: 'Your gift brings food, care and hope to people society forgets: prisoners, widows, orphans and families in crisis. We will share stories and photos from the work you made possible.',
    verifyUrl: verifyLink(env, d.paymentReference),
  });
}
const BOOK_FMT = { soft: 'e-book', hard: 'hard copy', audio: 'audiobook', bundle: 'e-book and audiobook' };
function bookReceiptPdf(env, o) {
  const pod = o.paymentStatus === 'paid_on_delivery', free = o.paymentStatus === 'free';
  const goods = (o.unitMinor || 0) * (o.quantity || 1), cur = o.currency, items = [{ name: `${o.title} (${BOOK_FMT[o.format] || o.format})`, qty: o.quantity || 1, unit: money(o.unitMinor || 0, cur), amount: money(goods, cur) }];
  const totals = [['Subtotal', money(goods, cur)]];
  if (o.amountMinor - (o.deliveryMinor || 0) < goods) totals.push(['Discount', '-' + money(goods - (o.amountMinor - (o.deliveryMinor || 0)), cur)]);
  if (o.deliveryMinor) totals.push(['Delivery' + (o.address && o.address.state ? ' to ' + o.address.state : ''), money(o.deliveryMinor, cur)]);
  totals.push([free ? 'Total' : 'Total paid', money(o.amountMinor, cur), 1]);
  const st = { paid: 'Paid, preparing your order', processing: 'Paid, preparing your order', shipped: 'Paid, on its way', delivered: 'Paid and delivered' }[o.status] || 'Paid';
  return receiptPdf({
    ...receiptCommon(env), title: o.format === 'hard' ? 'Book purchase receipt' : 'Purchase receipt', number: o.receiptNumber || o.orderId, date: longDate(o.paidAt || o.updatedAt || o.createdAt),
    intro: `Thank you, ${firstName(o.fullName)}. Here is the record of your book purchase.`,
    amount: money(o.amountMinor, cur), amountLabel: free ? 'AMOUNT' : 'AMOUNT RECEIVED', badge: free ? 'FREE \u00b7 CONFIRMED' : pod ? 'PAID ON DELIVERY' : 'PAID \u00b7 VERIFIED', badgeNote: free ? 'No payment needed' : pod ? 'Paid when the book was delivered' : 'Paid online (Paystack)', stamp: free ? 'FREE' : 'PAID',
    items, totals,
    rows: [['Bought by', o.fullName], ['Email', o.email], ['Order reference', o.orderId], ['Tracking number', o.trackingNo || ''], ['Deliver to', o.address ? [o.address.city, o.address.state, o.address.country].filter(Boolean).join(', ') : ''], ['Status', o.format === 'hard' ? st : 'Paid, ready to ' + (o.format === 'audio' ? 'listen' : 'download')]],
    thanks: 'Thank you for supporting our mission.',
    message: 'Every copy you buy helps fund our outreaches to prisoners, widows, orphans and families in crisis. We hope this book blesses you.',
    verifyUrl: verifyLink(env, o.orderId),
  });
}
// Gives a paid book order its own receipt number the first time one is needed.
const withReceiptNote = (html) => html.replace('<p style="color:#808080', '<p style="background:#fff7ef;border-left:4px solid #F58220;padding:10px 12px">Your receipt is attached to this email as a PDF.</p><p style="color:#808080');
async function bookReceiptAttach(env, o) {
  if (!bookIsPaid(o) || !o.email) return undefined;
  try { const r = await bookReceiptNo(env, o); return [{ filename: r.receiptNumber + '.pdf', content: b64(bookReceiptPdf(env, r)) }]; } catch (e) { console.error('book receipt', e.message); return undefined; }
}
async function bookReceiptNo(env, o) {
  if (o.receiptNumber) return o;
  const rn = await nextReceipt(env, 'bookReceiptCounter', 'URF-BKR');
  await patchDoc(env, 'bookOrders/' + o.orderId, { receiptNumber: rn }).catch(() => {});
  return { ...o, receiptNumber: rn };
}
async function bookReceipt(req, env) {
  await rateLimit(env, req, 'receipt', 20, 60);
  const q = new URL(req.url).searchParams, ref = q.get('ref') || q.get('reference') || '';
  if (!BOOK_RE.test(ref)) throw new HttpError(400, 'Invalid reference.');
  const cur = await getDoc(env, 'bookOrders/' + ref);
  if (!cur || !bookIsPaid(cur.data)) throw new HttpError(404, 'A receipt is ready once the order is paid.');
  const o = await bookReceiptNo(env, cur.data);
  return new Response(bookReceiptPdf(env, o), { headers: headers(req, env, { 'content-type': 'application/pdf', 'content-disposition': `${q.get('view') === '1' ? 'inline' : 'attachment'}; filename="${o.receiptNumber}.pdf"`, 'cache-control': 'private, no-store' }) });
}
// Anyone can scan the QR code on a receipt to check it is real. Shows only what is printed on the receipt, never the email.
async function receiptCheck(req, env) {
  await rateLimit(env, req, 'rcheck', 30, 60);
  const ref = new URL(req.url).searchParams.get('ref') || '';
  const initials = (s) => String(s || '').trim().split(/\s+/).map((w, i) => (i === 0 ? w : w[0] + '.')).join(' ');
  if (REF_RE.test(ref)) {
    const cur = await getDoc(env, 'donations/' + ref);
    if (!cur || cur.data.paymentStatus !== 'successful') return { valid: false };
    const d = cur.data;
    return { valid: true, kind: 'donation', receiptNumber: d.receiptNumber, name: initials(d.fullName), amount: money(d.amountMinor, d.currency), date: longDate(d.verifiedAt || d.paidAt), what: d.projectName || DTYPE[d.donationType] || 'Donation' };
  }
  if (BOOK_RE.test(ref)) {
    const cur = await getDoc(env, 'bookOrders/' + ref);
    if (!cur || !bookIsPaid(cur.data)) return { valid: false };
    const o = cur.data;
    return { valid: true, kind: 'book', receiptNumber: o.receiptNumber || o.orderId, name: initials(o.fullName), amount: money(o.amountMinor, o.currency), date: longDate(o.paidAt || o.updatedAt), what: `${o.quantity} x ${o.title} (${BOOK_FMT[o.format] || o.format})` };
  }
  throw new HttpError(400, 'Invalid reference.');
}

// ---------- pledges, in-kind, corporate
async function pledge(req, env) {
  const p = await parseDonation(req, env, { pledge: true });
  if (!['monthly', 'hope_partner'].includes(p.top.type)) throw new HttpError(400, 'Invalid request.');
  const reference = await refFromKey(p.top.idempotencyKey), sid = await supporterId(p.donor.email), now = new Date();
  const doc = { donationId: reference, supporterId: sid, fullName: p.donor.fullName, email: p.donor.email, phone: p.donor.phone || null, country: p.donor.country, ...p.money, donationType: p.top.type, ...p.extra, projectId: null, campaignId: null, paymentMethod: 'manual_pledge', paymentReference: reference, paymentStatus: 'pending', pledge: true, createdAt: now, updatedAt: now };
  try { await createDoc(env, 'donations', reference, doc); } catch (e) { if (e.code !== 'exists') throw e; return { submissionId: reference, duplicate: true }; }
  await upsertSupporter(env, sid, p.donor, p.top.type, p.consent);
  if (p.consent.foundationUpdates) await NEWS.add(env, req, { email: p.donor.email, name: p.donor.fullName, source: 'pledge', confirm: 'email' }).catch((e) => console.error('news add', e.message));
  await activity(env, sid, 'pledge_recorded', `${p.top.type} pledge: ${money(doc.amountMinor, doc.currency)} (${doc.frequency})`, reference);
  const html = emailShell('Thank you for your pledge', `<p>Dear ${esc(doc.fullName)},</p><p>We have recorded your voluntary pledge of <b>${esc(money(doc.amountMinor, doc.currency))}</b> (${esc(doc.frequency)}). <b>No payment has been taken.</b> This is a voluntary, manual commitment and is not a payment receipt.</p><p>Reference: ${esc(reference)}</p>`);
  await sendEmail(env, { to: doc.email, subject: 'Your UbongRich Foundation pledge', html, text: 'Thank you for your pledge. No payment has been taken. Reference ' + reference });
  await notifyFoundation(env, 'New pledge', `<p>${esc(doc.fullName)} pledged ${esc(money(doc.amountMinor, doc.currency))} (${esc(doc.frequency)}).</p>`);
  return { submissionId: reference };
}

async function inKind(req, env) {
  await rateLimit(env, req, 'inkind', 6, 60);
  const b = await readJson(req); if (b.website) throw new HttpError(400, 'Invalid request.');
  const s = await settings(env);
  const donor = check(DONOR, b.donor || {}); donor.email = donor.email.toLowerCase();
  if (!donor.phone) throw new HttpError(422, 'Please check the highlighted fields.', { phone: 'A phone number is required for item donations.' });
  const it = check({ idempotencyKey: { req: 1, min: 16, max: 80 }, itemCategory: { req: 1, in: s.itemCategories }, description: { req: 1, min: 5, max: 1000 }, quantity: { req: 1, max: 60 }, condition: { in: ['new', 'good', 'used'] }, deliveryPreference: { req: 1, in: ['drop_off', 'pickup', 'either'] } }, b);
  if (!donor.city || !donor.state) throw new HttpError(422, 'Please check the highlighted fields.', { city: donor.city ? undefined : 'Required.', state: donor.state ? undefined : 'Required.' });
  if (it.deliveryPreference === 'pickup' && !donor.address) throw new HttpError(422, 'Please check the highlighted fields.', { address: 'An address is needed for pickup.' });
  const id = await refFromKey('ik:' + it.idempotencyKey), sid = await supporterId(donor.email), consent = CONSENT(b.consent), now = new Date();
  const doc = { submissionId: id, supporterId: sid, itemCategory: it.itemCategory, description: it.description, quantity: it.quantity, condition: it.condition || null, deliveryPreference: it.deliveryPreference, location: { address: donor.address || null, city: donor.city, state: donor.state, country: donor.country }, contactName: donor.fullName, contactEmail: donor.email, contactPhone: donor.phone, status: 'new', createdAt: now };
  try { await createDoc(env, 'inKindDonations', id, doc); } catch (e) { if (e.code !== 'exists') throw e; return { submissionId: id, duplicate: true }; }
  await upsertSupporter(env, sid, donor, 'in_kind', consent);
  if (consent.foundationUpdates) await NEWS.add(env, req, { email: donor.email, name: donor.fullName, source: 'donation', confirm: 'email' }).catch((e) => console.error('news add', e.message));
  await activity(env, sid, 'item_offer', `${it.itemCategory}: ${it.description}`.slice(0, 200), id);
  await sendEmail(env, { to: donor.email, subject: 'We received your item donation offer', html: emailShell('Thank you', `<p>Dear ${esc(donor.fullName)},</p><p>We have received your offer to donate: ${esc(it.itemCategory)}. Our team will contact you to arrange next steps. This is a submission confirmation, not a financial receipt.</p><p>Reference: ${esc(id)}</p>`), text: 'We received your item donation offer. Reference ' + id });
  await notifyFoundation(env, 'New item donation offer', `<p>${esc(donor.fullName)} (${esc(donor.email)}, ${esc(donor.phone)}) offers ${esc(it.itemCategory)}: ${esc(it.description)}.</p>`);
  return { submissionId: id };
}

async function corporate(req, env) {
  await rateLimit(env, req, 'corp', 6, 60);
  const b = await readJson(req); if (b.website) throw new HttpError(400, 'Invalid request.');
  const s = await settings(env);
  const c = check({ idempotencyKey: { req: 1, min: 16, max: 80 }, organisationName: { req: 1, min: 2, max: 160 }, contactPerson: { req: 1, min: 2, max: 120 }, email: DONOR.email, phone: { ...DONOR.phone, req: 1 }, address: { req: 1, max: 250 }, country: { req: 1, min: 2, max: 80 }, supportCategory: { req: 1, in: s.corporateCategories }, projectId: { max: 60 }, estimatedAmount: { type: 'number', min: 0, max: 1e12 }, currency: { in: s.currencies }, message: { max: 2000 } }, b);
  c.email = c.email.toLowerCase();
  const id = await refFromKey('co:' + c.idempotencyKey), now = new Date(), sid = await supporterId(c.email);
  const doc = { enquiryId: id, supporterId: sid, organisationName: c.organisationName, contactPerson: c.contactPerson, email: c.email, phone: c.phone, address: c.address, country: c.country, supportCategory: c.supportCategory, projectId: c.projectId || null, estimatedAmount: c.estimatedAmount ?? null, currency: c.currency || null, message: c.message || null, status: 'new', createdAt: now };
  try { await createDoc(env, 'corporateEnquiries', id, doc); } catch (e) { if (e.code !== 'exists') throw e; return { submissionId: id, duplicate: true }; }
  await upsertSupporter(env, sid, { fullName: c.contactPerson, email: c.email, phone: c.phone, address: c.address, country: c.country }, 'corporate', CONSENT(b.consent));
  if (CONSENT(b.consent).foundationUpdates) await NEWS.add(env, req, { email: c.email, name: c.contactPerson, source: 'donation', confirm: 'email' }).catch((e) => console.error('news add', e.message));
  await activity(env, sid, 'corporate_enquiry', `${c.organisationName}: ${c.supportCategory}`, id);
  await sendEmail(env, { to: c.email, subject: 'We received your enquiry', html: emailShell('Thank you', `<p>Dear ${esc(c.contactPerson)},</p><p>We have received the enquiry from ${esc(c.organisationName)}. Our team will be in touch. This is an enquiry confirmation, not a donation receipt.</p><p>Reference: ${esc(id)}</p>`), text: 'We received your enquiry. Reference ' + id });
  await notifyFoundation(env, 'New corporate or institutional enquiry', `<p>${esc(c.organisationName)}: ${esc(c.contactPerson)} (${esc(c.email)}, ${esc(c.phone)}). Category: ${esc(c.supportCategory)}.</p>`);
  return { submissionId: id };
}


// ---------- admin API (Firebase sign-in required; role stored in Firestore admins/{uid}.role)
const FIN = ['owner', 'admin', 'manager', 'finance'];
// Team roles. owner/admin: everything. manager: runs the day to day (donations, books, chat, website) but cannot manage
// the team or payment settings. finance (accountant): donations and money only. editor: website content, books and chat.
// viewer: can look but never change anything. A person may also be limited to chosen areas ("sections").
const ROLES = ['owner', 'admin', 'manager', 'finance', 'editor', 'viewer'];
const SECTIONS = ['dashboard', 'analytics', 'donations', 'supporters', 'inkind', 'corporate', 'finance', 'chat', 'books', 'partners', 'messages', 'ticker', 'pages', 'outreachm', 'stories', 'showroom', 'scriptures', 'popups', 'announce', 'style', 'effects', 'impact', 'site', 'appnotify', 'volunteers', 'followups', 'impactmap', 'proof', 'languages', 'greetings', 'social', 'newsletter', 'community', 'donset', 'alerts', 'security', 'team', 'audit', 'dailyword'];
const CONTENT_SECTIONS = ['chat', 'books', 'partners', 'messages', 'ticker', 'pages', 'outreachm', 'stories', 'showroom', 'scriptures', 'popups', 'announce', 'style', 'effects', 'impact', 'site', 'appnotify', 'volunteers', 'followups', 'impactmap', 'proof', 'languages', 'greetings', 'social', 'dailyword'];
const EDIT_ROLES = ['owner', 'admin', 'manager', 'editor'];
// Which area each admin request belongs to, so a person limited to some areas is refused everywhere else.
function areaOf(req) {
  const p = new URL(req.url).pathname;
  if (/^\/api\/admin\/(donations|submissions)\//.test(p)) return ['donations', 'inkind', 'corporate'];
  if (/^\/api\/admin\/(expenses|stats)/.test(p)) return ['finance'];
  if (p.startsWith('/api/admin/chat/')) return ['chat'];
  if (p.startsWith('/api/admin/books/')) return ['books'];
  if (p.startsWith('/api/admin/analytics')) return ['analytics'];
  if (p.startsWith('/api/admin/push/')) return ['appnotify'];
  if (p.startsWith('/api/admin/volunteers')) return ['volunteers'];
  if (p.startsWith('/api/admin/followup/')) return ['followups'];
  if (p.startsWith('/api/admin/news/')) return ['newsletter'];
  if (p.startsWith('/api/admin/community/')) return ['community'];
  if (p.startsWith('/api/admin/devotion/')) return ['dailyword'];
  return null;
}
const limitedTo = (d) => (d && !['owner', 'admin'].includes(d.role) && Array.isArray(d.sections) && d.sections.length ? d.sections : null);
async function who(req, env, roles) {
  const m = /^Bearer (.+)$/.exec(req.headers.get('authorization') || '');
  if (!m) throw new HttpError(401, 'Please sign in.');
  const u = await verifyIdToken(env, m[1]);
  sessionRules(env, u);
  const d = await getDoc(env, 'admins/' + u.uid);
  const role = d && d.data.role;
  if (!role || !roles.includes(role) || d.data.disabled === true) throw new HttpError(403, 'You do not have permission to do this.');
  const lim = limitedTo(d.data), area = areaOf(req);
  if (lim && area && !area.some((a) => lim.includes(a))) throw new HttpError(403, 'Your access does not include this part of the admin portal.');
  return { ...u, role };
}
// Server-side session rules, enforced on every admin request whatever the browser says.
// ADMIN_SESSION_HOURS (default 12): a sign-in older than this must sign in again.
// REQUIRE_MFA = "true": only sign-ins that used a second factor (authenticator app code) are accepted.
function sessionRules(env, u) {
  const hrs = Math.min(168, Math.max(1, Number(env.ADMIN_SESSION_HOURS) || 12));
  if (u.authTime && Date.now() / 1000 - u.authTime > hrs * 3600) throw new HttpError(401, 'Your session has ended. Please sign in again.');
  if (String(env.REQUIRE_MFA || '').toLowerCase() === 'true' && !u.mfa) throw new HttpError(403, 'Two-step sign-in is required. Sign out, then sign in with your authenticator code.');
}
const ipOf = (req) => req.headers.get('cf-connecting-ip') || 'unknown';
const cc = (req) => { const c = (req.cf && req.cf.country) || req.headers.get('cf-ipcountry') || ''; return /^[A-Z0-9]{2}$/.test(c) ? c : 'XX'; };
const maskEmail = (e) => { const [a, d] = String(e || '').toLowerCase().split('@'); return a && d ? a.slice(0, 2) + '***@' + d : ''; };
async function rtdbAdmin(env, uid) {
  if (!env.FIREBASE_DATABASE_URL || !/^[A-Za-z0-9]{1,128}$/.test(uid)) return false;
  try { const r = await fetch(env.FIREBASE_DATABASE_URL.replace(/\/$/, '') + '/admins/' + uid + '.json', { headers: { authorization: 'Bearer ' + (await gToken(env)) } }); return r.ok && (await r.json()) === true; }
  catch { return false; }
}
// The admin portal calls this right after a successful sign-in. It records the sign-in in the audit log
// and alerts the foundation when an account signs in from a new device or country.
async function adminSession(req, env) {
  await rateLimit(env, req, 'sess', 20, 600);
  const m = /^Bearer (.+)$/.exec(req.headers.get('authorization') || '');
  if (!m) throw new HttpError(401, 'Please sign in.');
  const u = await verifyIdToken(env, m[1]);
  sessionRules(env, u);
  const d = await getDoc(env, 'admins/' + u.uid);
  const role = (d && d.data.disabled !== true && d.data.role) || ((await rtdbAdmin(env, u.uid)) ? 'site-editor' : '');
  if (!role) throw new HttpError(403, 'You do not have permission to do this.');
  const ua = (req.headers.get('user-agent') || '').slice(0, 300), country = cc(req);
  const dev = hex(await sha256('dev:' + u.uid + '|' + ua)).slice(0, 20);
  const st = await getDoc(env, 'adminSecurity/' + u.uid).catch(() => null);
  const known = (st && st.data.devices) || [], countries = (st && st.data.countries) || [];
  const newDev = !known.includes(dev), newCountry = !countries.includes(country);
  const data = { devices: [...new Set([dev, ...known])].slice(0, 20), countries: [...new Set([country, ...countries])].slice(0, 20), lastLoginAt: new Date(), lastCountry: country, logins: ((st && st.data.logins) || 0) + 1, mfa: u.mfa };
  try { if (st) await patchDoc(env, 'adminSecurity/' + u.uid, data); else await createDoc(env, 'adminSecurity', u.uid, data); } catch (e) { console.error('adminSecurity', e.message); }
  const who_ = { uid: u.uid, email: u.email, role };
  await audit(env, who_, 'admin_login', u.uid, `country ${country}${u.mfa ? ', two-step' : ''}${newDev ? ', new device' : ''}`);
  if (st && (newDev || newCountry)) await notifyFoundation(env, 'Admin sign-in from a new ' + (newCountry ? 'country' : 'device'), `<p>${esc(maskEmail(u.email))} (${esc(role)}) signed in to the admin portal from <b>${esc(country)}</b> on a ${newDev ? 'new' : 'known'} device at ${new Date().toUTCString()}.</p><p>If this was not you or your team, change the password at once and remove the account's admin role.</p>`);
  return { ok: true, role, sections: (d && limitedTo(d.data)) || [], newDevice: newDev, mfa: u.mfa, sessionHours: Math.min(168, Math.max(1, Number(env.ADMIN_SESSION_HOURS) || 12)), requireMfa: String(env.REQUIRE_MFA || '').toLowerCase() === 'true' };
}
// The admin sign-in page reports failed attempts here (no password is ever sent). Repeated failures raise an alert.
async function authFailed(req, env) {
  await rateLimit(env, req, 'afail', 10, 600);
  const b = await readJson(req, 1000);
  const email = typeof b.email === 'string' && b.email.length < 255 ? b.email.trim().toLowerCase() : '';
  const code = typeof b.code === 'string' && /^[a-z/-]{1,60}$/.test(b.code) ? b.code : 'unknown';
  const win = Math.floor(Date.now() / 900000), ipH = hex(await sha256('ip:' + ipOf(req))).slice(0, 16);
  const id = ipH + '_' + win;
  let n = 1;
  try {
    const cur = await getDoc(env, 'loginFailures/' + id);
    n = ((cur && cur.data.count) || 0) + 1;
    if (cur) await patchDoc(env, 'loginFailures/' + id, { count: n, lastAt: new Date(), lastEmail: maskEmail(email) });
    else await createDoc(env, 'loginFailures', id, { count: 1, firstAt: new Date(), lastAt: new Date(), country: cc(req), lastEmail: maskEmail(email) });
  } catch (e) { console.error('loginFailures', e.message); }
  if (n === 3 || n === 5 || n === 10) await audit(env, { uid: 'anonymous', email: '', role: 'none' }, 'admin_login_failed', maskEmail(email) || 'unknown', `${n} failed attempts in 15 minutes from one address (country ${cc(req)}, ${code})`);
  if (n === 5) await notifyFoundation(env, 'Warning: repeated failed admin sign-ins', `<p>${n} failed sign-in attempts to the admin portal in 15 minutes from one internet address in <b>${esc(cc(req))}</b>, for ${esc(maskEmail(email) || 'an unknown account')}.</p><p>If this was not you, make sure every admin uses a strong unique password and two-step sign-in.</p>`);
  return { ok: true };
}
// ---------- team: the owner (or an admin) adds people with an email and password, gives them a role and, if wanted,
// limits them to chosen areas. Accounts are Firebase Authentication users; passwords go straight to Google and are never stored here.
const IDT = (env) => `https://identitytoolkit.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}`;
async function idt(env, path, body) {
  const r = await fetch(IDT(env) + path, { method: 'POST', headers: { authorization: 'Bearer ' + (await gToken(env)), 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const msg = (j.error && j.error.message) || String(r.status); const e = new Error(msg); e.idt = msg; throw e; }
  return j;
}
async function rtdbFlag(env, uid, on) {
  if (!env.FIREBASE_DATABASE_URL) return;
  const url = env.FIREBASE_DATABASE_URL.replace(/\/$/, '') + '/admins/' + uid + '.json';
  const r = await fetch(url, { method: on ? 'PUT' : 'DELETE', headers: { authorization: 'Bearer ' + (await gToken(env)), 'content-type': 'application/json' }, body: on ? 'true' : undefined });
  if (!r.ok) throw new HttpError(502, 'Could not update website editing access. Please try again.');
}
const canEditSite = (role, sections) => EDIT_ROLES.includes(role) && (!sections.length || sections.some((x) => CONTENT_SECTIONS.includes(x)));
async function teamSave(req, env) {
  await rateLimit(env, req, 'team', 20, 60);
  const u = await who(req, env, ['owner', 'admin']);
  const b = await readJson(req, 4000);
  const x = check({ uid: { re: /^[A-Za-z0-9]{2,128}$/ }, email: { max: 120 }, name: { max: 80 }, role: { req: 1, in: ROLES } }, b);
  x.password = typeof b.password === 'string' ? b.password : '';
  if (x.password.length > 128) throw new HttpError(422, 'Please check the highlighted fields.', { password: 'Password is too long.' });
  const sections = Array.isArray(b.sections) ? [...new Set(b.sections.filter((k) => SECTIONS.includes(k)))] : [];
  if (['owner', 'admin'].includes(x.role) && u.role !== 'owner') throw new HttpError(403, 'Only the owner can give someone the owner or admin role.');
  let uid = x.uid || '', email = String(x.email || '').trim().toLowerCase(), created = false;
  if (uid === u.uid) throw new HttpError(409, 'You cannot change your own access. Ask another owner.');
  const cur = uid ? await getDoc(env, 'admins/' + uid) : null;
  if (uid && !cur) throw new HttpError(404, 'This team member was not found.');
  if (cur && ['owner', 'admin'].includes(cur.data.role) && u.role !== 'owner') throw new HttpError(403, 'Only the owner can change an owner or admin.');
  if (cur && cur.data.role === 'owner' && x.role !== 'owner') {
    const owners = await countWhere(env, 'admins', 'role', 'owner');
    if (owners <= 1) throw new HttpError(409, 'There must always be at least one owner.');
  }
  if (!uid) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new HttpError(422, 'Please check the highlighted fields.', { email: 'Enter a valid email address.' });
    const pw = x.password;
    if (pw && (pw.length < 10 || !/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw))) throw new HttpError(422, 'Please check the highlighted fields.', { password: 'Use at least 10 characters with letters and numbers, or leave it empty to send a set-up email.' });
    let found = null;
    try { const j = await idt(env, '/accounts:lookup', { email: [email] }); found = j.users && j.users[0]; } catch (e) { if (!/USER_NOT_FOUND/.test(e.idt || '')) throw new HttpError(502, 'Could not reach Firebase Authentication. Please try again.'); }
    if (found) { uid = found.localId; if (pw) await idt(env, '/accounts:update', { localId: uid, password: pw }).catch(() => { throw new HttpError(502, 'Could not set the password. Please try again.'); }); }
    else {
      try { const j = await idt(env, '/accounts', { email, password: pw || rnd(24) + 'a1', displayName: x.name || undefined }); uid = j.localId; created = true; }
      catch (e) { throw new HttpError(502, /EMAIL_EXISTS/.test(e.idt || '') ? 'This email already has an account.' : 'Could not create the account. Please try again.'); }
    }
    if (uid === u.uid) throw new HttpError(409, 'You cannot change your own access. Ask another owner.');
    const ex = await getDoc(env, 'admins/' + uid);
    if (ex && ['owner', 'admin'].includes(ex.data.role) && u.role !== 'owner') throw new HttpError(403, 'Only the owner can change an owner or admin.');
  }
  const now = new Date(), data = { role: x.role, sections, name: x.name || (cur && cur.data.name) || '', email: email || (cur && cur.data.email) || '', disabled: false, updatedAt: now, updatedBy: u.email || u.uid };
  if (!cur) { data.addedAt = now; data.addedBy = u.email || u.uid; }
  await patchDoc(env, 'admins/' + uid, data);
  await rtdbFlag(env, uid, canEditSite(x.role, sections));
  if (cur && cur.data.disabled) await idt(env, '/accounts:update', { localId: uid, disableUser: false }).catch(() => {});
  await audit(env, u, cur ? 'team_member_changed' : 'team_member_added', uid, `${data.email}: ${x.role}${sections.length ? ' (' + sections.join(', ') + ')' : ' (all areas of the role)'}`);
  return { ok: true, uid, created, email: data.email, sendSetup: !x.password && !cur };
}
async function teamRemove(req, env) {
  await rateLimit(env, req, 'team', 20, 60);
  const u = await who(req, env, ['owner', 'admin']);
  const x = check({ uid: { req: 1, re: /^[A-Za-z0-9]{2,128}$/ } }, await readJson(req, 1000));
  if (x.uid === u.uid) throw new HttpError(409, 'You cannot remove yourself.');
  const cur = await getDoc(env, 'admins/' + x.uid);
  if (!cur) throw new HttpError(404, 'This team member was not found.');
  if (['owner', 'admin'].includes(cur.data.role) && u.role !== 'owner') throw new HttpError(403, 'Only the owner can remove an owner or admin.');
  if (cur.data.role === 'owner' && (await countWhere(env, 'admins', 'role', 'owner')) <= 1) throw new HttpError(409, 'There must always be at least one owner.');
  await rtdbFlag(env, x.uid, false);
  await deleteDoc(env, 'admins/' + x.uid);
  let signin = 'blocked';
  try { await idt(env, '/accounts:update', { localId: x.uid, disableUser: true }); } catch { signin = 'not_blocked'; }
  await audit(env, u, 'team_member_removed', x.uid, (cur.data.email || '') + ' (' + cur.data.role + ')');
  return { ok: true, signin };
}
async function audit(env, u, action, target, detail) {
  try { await createDoc(env, 'auditLog', Date.now().toString(36) + '-' + crypto.randomUUID().slice(0, 8), { at: new Date(), by: u.email || u.uid, uid: u.uid, role: u.role, action, target: target || null, detail: detail || '' }); }
  catch (e) { console.error('audit', e.message); }
}
async function adminManual(req, env, ctx) {
  await rateLimit(env, req, 'adm', 60, 60);
  const u = await who(req, env, FIN);
  const b = await readJson(req);
  const donor = check(DONOR, b.donor || {}); donor.email = donor.email.toLowerCase();
  const x = check({ amount: { req: 1, type: 'number', min: 0.01, max: 1e12 }, currency: { req: 1, min: 3, max: 3, re: /^[A-Za-z]{3}$/ }, method: { req: 1, in: ['bank_transfer', 'cash', 'cheque', 'other'] }, date: { re: /^\d{4}-\d{2}-\d{2}$/ }, projectId: { max: 60 }, externalReference: { max: 80 }, note: { max: 500 } }, b);
  if (Math.abs(x.amount * 100 - Math.round(x.amount * 100)) > 1e-6) throw new HttpError(422, 'Please check the highlighted fields.', { amount: 'Use at most two decimal places.' });
  const s = await settings(env);
  let project = null;
  if (x.projectId && x.projectId !== 'general') { project = activeProjects(s).find((p) => p.id === x.projectId); if (!project) throw new HttpError(422, 'Please check the highlighted fields.', { projectId: 'Unknown project.' }); }
  const reference = 'URF-' + base32(crypto.getRandomValues(new Uint8Array(10))).slice(0, 16), sid = await supporterId(donor.email), now = new Date();
  const cur = x.currency.toUpperCase(), receiptNumber = await nextReceipt(env);
  const doc = { donationId: reference, supporterId: sid, fullName: donor.fullName, email: donor.email, phone: donor.phone || null, country: donor.country, amount: x.amount, amountMinor: Math.round(x.amount * 100), currency: cur, displayAmount: x.amount, displayCurrency: cur, fxRate: 1, fxAt: null, donationType: project ? 'project' : 'one_time', projectId: project ? project.id : null, projectName: project ? project.name : null, campaignId: null, paymentMethod: 'manual_' + x.method, paymentReference: reference, externalReference: x.externalReference || null, paymentStatus: 'successful', receiptNumber, verifiedAt: now, paidAt: x.date ? new Date(x.date + 'T12:00:00Z') : now, recordedBy: u.email || u.uid, adminNote: x.note || null, manual: true, createdAt: now, updatedAt: now };
  await createDoc(env, 'donations', reference, doc);
  await upsertSupporter(env, sid, donor, doc.donationType, null);
  await addTotals(env, { raised: doc.amountMinor, cur, gifts: 1 });
  await activity(env, sid, 'donation_recorded', `${money(doc.amountMinor, cur)} recorded by staff (${x.method}). Receipt ${receiptNumber}`, reference);
  await audit(env, u, 'record_manual_gift', reference, `${money(doc.amountMinor, cur)} ${x.method}`);
  if (b.sendReceipt !== false) ctx.waitUntil(emailReceipt(env, doc).catch((e) => console.error('email', e.message)));
  return { reference, receiptNumber };
}
async function adminStatus(req, env) {
  await rateLimit(env, req, 'adm', 60, 60);
  const u = await who(req, env, FIN);
  const x = check({ id: { req: 1, re: REF_RE }, status: { req: 1, in: ['cancelled', 'refunded'] }, note: { max: 500 } }, await readJson(req));
  const cur = await getDoc(env, 'donations/' + x.id);
  if (!cur) throw new HttpError(404, 'Donation not found.');
  const from = cur.data.paymentStatus, ok = x.status === 'cancelled' ? ['pending', 'processing'] : ['successful'];
  if (!ok.includes(from)) throw new HttpError(409, `A ${from} donation cannot be marked ${x.status}.`);
  const hist = (cur.data.statusHistory || []).concat([{ status: x.status, from, at: new Date(), by: u.email || u.uid, note: x.note || '' }]);
  try { await patchDoc(env, 'donations/' + x.id, { paymentStatus: x.status, statusHistory: hist, updatedAt: new Date() }, cur.updateTime); }
  catch (e) { if (e.code === 'conflict') throw new HttpError(409, 'This donation just changed. Refresh and try again.'); throw e; }
  if (x.status === 'refunded') await addTotals(env, { raised: -cur.data.amountMinor, cur: cur.data.currency, gifts: -1 });
  if (cur.data.supporterId) await activity(env, cur.data.supporterId, 'donation_' + x.status, x.note || '', x.id);
  await audit(env, u, 'donation_' + x.status, x.id, x.note);
  return { ok: true, status: x.status };
}
const SUB = { inKind: ['inKindDonations', ['new', 'contacted', 'scheduled', 'received', 'declined', 'closed']], corporate: ['corporateEnquiries', ['new', 'contacted', 'in_discussion', 'confirmed', 'declined', 'closed']] };
async function adminSubmission(req, env) {
  await rateLimit(env, req, 'adm', 60, 60);
  const u = await who(req, env, FIN);
  const b = await readJson(req);
  const k = check({ kind: { req: 1, in: Object.keys(SUB) }, id: { req: 1, re: REF_RE }, note: { max: 500 } }, b);
  const x = check({ status: { req: 1, in: SUB[k.kind][1] } }, b);
  const path = SUB[k.kind][0] + '/' + k.id, cur = await getDoc(env, path);
  if (!cur) throw new HttpError(404, 'Submission not found.');
  const notes = (cur.data.notes || []).concat(k.note ? [{ text: k.note, by: u.email || u.uid, at: new Date() }] : []);
  await patchDoc(env, path, { status: x.status, notes, updatedAt: new Date() });
  await audit(env, u, 'submission_' + x.status, k.id, k.kind + (k.note ? ': ' + k.note : ''));
  return { ok: true, status: x.status };
}

const EXPENSE = { date: { re: /^\d{4}-\d{2}-\d{2}$/ }, category: { req: 1, max: 60 }, amount: { req: 1, type: 'number', min: 0.01, max: 1e12 }, currency: { req: 1, min: 3, max: 3, re: /^[A-Za-z]{3}$/ }, payee: { max: 120 }, note: { max: 300 }, link: { max: 300, re: /^https:\/\// } };
async function adminExpense(req, env) {
  await rateLimit(env, req, 'adm', 60, 60);
  const u = await who(req, env, FIN);
  const x = check(EXPENSE, await readJson(req));
  if (Math.abs(x.amount * 100 - Math.round(x.amount * 100)) > 1e-6) throw new HttpError(422, 'Please check the highlighted fields.', { amount: 'Use at most two decimal places.' });
  const cur = x.currency.toUpperCase(), id = 'EXP-' + base32(crypto.getRandomValues(new Uint8Array(10))).slice(0, 12), now = new Date();
  const doc = { expenseId: id, date: x.date || now.toISOString().slice(0, 10), category: x.category, categorySlug: slug(x.category), amount: x.amount, amountMinor: Math.round(x.amount * 100), currency: cur, payee: x.payee || null, note: x.note || null, link: x.link || null, createdBy: u.email || u.uid, createdAt: now };
  await createDoc(env, 'expenses', id, doc);
  await addTotals(env, { spent: doc.amountMinor, cur, cat: doc.categorySlug });
  await audit(env, u, 'expense_added', id, `${money(doc.amountMinor, cur)} ${x.category}`);
  return { id };
}
async function adminExpenseDelete(req, env) {
  await rateLimit(env, req, 'adm', 60, 60);
  const u = await who(req, env, FIN);
  const x = check({ id: { req: 1, re: /^EXP-[0-9A-Z]{12}$/ } }, await readJson(req));
  const cur = await getDoc(env, 'expenses/' + x.id);
  if (!cur) throw new HttpError(404, 'Expense not found.');
  await deleteDoc(env, 'expenses/' + x.id);
  await addTotals(env, { spent: -cur.data.amountMinor, cur: cur.data.currency, cat: cur.data.categorySlug });
  await audit(env, u, 'expense_deleted', x.id, `${money(cur.data.amountMinor, cur.data.currency)} ${cur.data.category}`);
  return { ok: true };
}
// Rebuilds the totals from the records (use if the figures ever look wrong).
async function rebuildTotals(env) {
  const incr = { gifts: 0 };
  const add = (k, v) => { incr[k] = (incr[k] || 0) + v; };
  let tok = null;
  do { const r = await listDocs(env, 'donations', tok); tok = r.next; for (const d of r.docs) if (d.data.paymentStatus === 'successful') { add('raised_' + d.data.currency, d.data.amountMinor); incr.gifts++; } } while (tok);
  do { const r = await listDocs(env, 'expenses', tok); tok = r.next; for (const d of r.docs) { add('spent_' + d.data.currency, d.data.amountMinor); add(`spentcat_${d.data.categorySlug}_${d.data.currency}`, d.data.amountMinor); } } while (tok);
  await deleteDoc(env, 'stats/totals');
  await commitIncrements(env, 'stats/totals', { set: { rebuiltAt: new Date() }, incr });
  gsCache = { t: 0, v: null };
  return incr;
}
async function adminRecompute(req, env) {
  await rateLimit(env, req, 'recomp', 10, 60);
  const u = await who(req, env, ['owner', 'admin']);
  const incr = await rebuildTotals(env);
  await audit(env, u, 'totals_recomputed', 'stats/totals', Object.keys(incr).length + ' fields');
  return { ok: true, fields: Object.keys(incr).length };
}
async function adminNotifyTest(req, env) {
  await rateLimit(env, req, 'ntest', 5, 60);
  const u = await who(req, env, FIN);
  const r = await notifyFoundation(env, 'Test alert from your admin portal', `<p>If you can read this, alerts work. Sent by ${esc(u.email || u.uid)}.</p>`);
  return { ...r, configured: { email: !!env.NOTIFY_EMAIL, telegram: !!(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_IDS), push: r.push !== 'not_configured' } };
}
// What is connected. Used by the admin dashboard "System check". Reveals no secrets.
async function health(env) {
  let firestore = 'not_configured';
  if (env.FIREBASE_SERVICE_ACCOUNT) { try { await getDoc(env, 'donationSettings/main'); firestore = 'ok'; } catch (e) { console.error('health', e.message); firestore = 'failed'; } }
  return { ok: true, worker: true, firestore, payments: payMode(env) || 'off', email: !!(env.RESEND_API_KEY && env.EMAIL_FROM), storage: !!env.MEDIA, community: { db: !!env.DB, live: !!env.HUB }, telegram: !!(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_IDS), pushDatabase: !!env.FIREBASE_DATABASE_URL, version: 'security1', time: new Date().toISOString() };
}
// A visitor sent a contact message (stored by the website itself). This only pings the team; it carries no message text.
let lastPing = 0;
async function contactPing(req, env) {
  await rateLimit(env, req, 'ping', 5, 60);
  if (Date.now() - lastPing < 15000) return { ok: true };
  lastPing = Date.now();
  await notifyFoundation(env, 'New website message', '<p>Someone sent a message through the contact form. Open the admin portal, Messages, to read it.</p>');
  return { ok: true };
}

// ---------- live chat: visitors message the foundation from any page; staff reply in the admin portal
const CHAT_ID = /^[0-9A-HJKMNP-TV-Z]{24}$/, CHAT_TOK = /^[0-9A-HJKMNP-TV-Z]{32}$/, STAFF_ALL = ['owner', 'admin', 'manager', 'finance', 'editor'];
const rnd = (n) => base32(crypto.getRandomValues(new Uint8Array(n)));
const tokHash = async (t) => base32(await sha256('chat:' + t));
const pubMsgs = (m) => (m || []).slice(-100).map((x) => ({ from: x.from === 'admin' ? 'admin' : 'visitor', text: String(x.text || ''), at: x.at }));
async function chatAuth(env, id, tok) {
  if (!CHAT_ID.test(id || '') || !CHAT_TOK.test(tok || '')) throw new HttpError(400, 'Invalid chat.');
  const cur = await getDoc(env, 'chats/' + id);
  if (!cur || !timingEq(cur.data.tokenHash || '', await tokHash(tok))) throw new HttpError(404, 'Chat not found.');
  return cur;
}
async function chatAppend(env, id, msg, extra, cur) {
  for (let i = 0; i < 4; i++) {
    const c = cur || await getDoc(env, 'chats/' + id); cur = null;
    if (!c) throw new HttpError(404, 'Chat not found.');
    const msgs = [...(c.data.msgs || []), msg].slice(-200);
    try { await patchDoc(env, 'chats/' + id, { msgs, updatedAt: new Date(), lastText: msg.text.slice(0, 140), lastFrom: msg.from, ...extra }, c.updateTime); return { ...c.data, msgs }; }
    catch (e) { if (e.code !== 'conflict') throw e; }
  }
  throw new HttpError(409, 'Please try again.');
}
async function chatSend(req, env, ctx) {
  await rateLimit(env, req, 'chat', 12, 60);
  const b = await readJson(req, 8000);
  if (b.website) throw new HttpError(400, 'Invalid request.');
  const x = check({ text: { req: 1, min: 1, max: 1000 }, name: { max: 80 }, contact: { max: 120 }, page: { max: 40 } }, b);
  const msg = { from: 'visitor', text: x.text, at: new Date() };
  let id = b.chatId, tok = b.token, data, isNew = false;
  if (id) {
    const cur = await chatAuth(env, id, tok);
    const quiet = Date.now() - new Date(cur.data.updatedAt || 0).getTime() > 10 * 60 * 1000;
    const extra = { unread: true, status: 'open' };
    if (x.name && !cur.data.name) extra.name = x.name;
    if (x.contact && !cur.data.contact) extra.contact = x.contact;
    data = await chatAppend(env, id, msg, extra, cur);
    isNew = quiet || cur.data.lastFrom === 'admin';
  } else {
    id = rnd(15); tok = rnd(20); isNew = true;
    data = { tokenHash: await tokHash(tok), name: x.name || '', contact: x.contact || '', page: x.page || '', status: 'open', unread: true, msgs: [msg], lastText: msg.text.slice(0, 140), lastFrom: 'visitor', createdAt: new Date(), updatedAt: new Date() };
    await createDoc(env, 'chats', id, data);
  }
  if (isNew) ctx.waitUntil(notifyFoundation(env, 'New chat message' + (data.name ? ' from ' + data.name : ''), '<p><b>' + esc(data.name || 'A visitor') + '</b>' + (data.contact ? ' (' + esc(data.contact) + ')' : '') + ' wrote:</p><blockquote>' + esc(x.text) + '</blockquote><p>Open the admin portal, Live chat, to reply.</p>').catch((e) => console.error('chat notify', e.message)));
  return { chatId: id, token: b.chatId ? undefined : tok, msgs: pubMsgs(data.msgs), status: 'open', seenAt: data.seenAt || null };
}
async function chatPoll(req, env) {
  await rateLimit(env, req, 'chatp', 40, 60);
  const u = new URL(req.url), cur = await chatAuth(env, u.searchParams.get('chatId'), u.searchParams.get('token'));
  return { msgs: pubMsgs(cur.data.msgs), status: cur.data.status || 'open', seenAt: cur.data.seenAt || null };
}
async function adminChatReply(req, env) {
  await rateLimit(env, req, 'adm', 60, 60);
  const u = await who(req, env, STAFF_ALL);
  const x = check({ id: { req: 1, re: CHAT_ID }, text: { req: 1, min: 1, max: 2000 } }, await readJson(req));
  const d = await chatAppend(env, x.id, { from: 'admin', text: x.text, at: new Date(), by: u.email || u.uid }, { unread: false, status: 'open', seenAt: new Date() });
  const push = d.pushToken ? await pushCustomer(env, 'chats/' + x.id, d.pushToken, 'New reply from UbongRich Foundation', x.text.slice(0, 160), (env.SITE_URL || '').replace(/\/$/, '') + '/?chat=open', 'ubong-chat') : 'none';
  return { ok: true, msgs: d.msgs.length, push };
}
async function adminChatStatus(req, env) {
  await rateLimit(env, req, 'adm', 60, 60);
  await who(req, env, STAFF_ALL);
  const x = check({ id: { req: 1, re: CHAT_ID }, status: { req: 1, in: ['open', 'closed', 'read'] } }, await readJson(req));
  if (!(await getDoc(env, 'chats/' + x.id))) throw new HttpError(404, 'Chat not found.');
  // seenAt: when the team last opened the chat; the visitor's messages up to then show two ticks (seen)
  const up = x.status === 'read' ? { unread: false, seenAt: new Date() } : { status: x.status, unread: false, seenAt: new Date() };
  await patchDoc(env, 'chats/' + x.id, { ...up, updatedAt: new Date() });
  return { ok: true };
}

// ---------- privacy-friendly website analytics (no IP addresses stored; counters only)
const SRC = [[/google\.|bing\.|duckduckgo\.|yahoo\.|ecosia\.|yandex\.|baidu\./, 'Search'], [/facebook\.|fb\.com|fb\.me|messenger\./, 'Facebook'], [/instagram\./, 'Instagram'], [/youtube\.|youtu\.be/, 'YouTube'], [/twitter\.|\bt\.co$|^x\.com$|\.x\.com$/, 'X'], [/whatsapp\.|wa\.me/, 'WhatsApp'], [/tiktok\./, 'TikTok'], [/linkedin\./, 'LinkedIn'], [/telegram\.|\bt\.me$/, 'Telegram'], [/pinterest\./, 'Pinterest'], [/reddit\./, 'Reddit']];
function source(ref, utm, host) {
  const u = String(utm || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 16);
  if (u) { const m = SRC.find(([re]) => re.test(u)); return m ? m[1] : 'Campaign' + u; }
  let h = ''; try { h = new URL(ref).hostname.toLowerCase(); } catch { return 'Direct'; }
  if (!h || h === host) return 'Direct';
  const m = SRC.find(([re]) => re.test(h)); return m ? m[1] : 'Other';
}
const dayKey = () => new Date(Date.now() + 3600e3).toISOString().slice(0, 10);
// Visitor counts are added up in memory and saved about every 20 seconds: one Firestore write instead of one per page view,
// scroll or click. Each batch goes to one of 4 documents for the day (analytics/DAY, DAY_1, DAY_2, DAY_3), so a busy day never
// hits Firestore's limit of about one write per second on a single document. The admin adds the documents of a day together.
const TRK_SHARDS = 4;
// With Cloudflare D1 connected (binding DB), each batch is one row in D1 instead of a Firestore write, so analytics use no Firebase at all.
// Older days are added up into one row per day (analytics_days) when an admin opens the analytics, keeping reads small.
let D1_OK = false;
async function d1Ready(env) {
  if (D1_OK) return;
  await env.DB.batch([
    env.DB.prepare('CREATE TABLE IF NOT EXISTS analytics_batches (id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT NOT NULL, data TEXT NOT NULL)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS analytics_batches_day ON analytics_batches (day)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS analytics_days (day TEXT PRIMARY KEY, data TEXT NOT NULL)'),
  ]);
  D1_OK = true;
}
const addCounts = (t, o) => { for (const [k, v] of Object.entries(o || {})) if (typeof v === 'number' && Number.isFinite(v)) t[k] = (t[k] || 0) + v; return t; };
async function adminAnalytics(req, env) {
  await rateLimit(env, req, 'adm', 60, 60);
  const m = /^Bearer (.+)$/.exec(req.headers.get('authorization') || '');
  if (!m) throw new HttpError(401, 'Please sign in.');
  const u = await verifyIdToken(env, m[1]);
  sessionRules(env, u);
  const d = await getDoc(env, 'admins/' + u.uid);
  const lim = d && limitedTo(d.data);
  if (d && (d.data.disabled === true || (lim && !lim.includes('analytics')))) throw new HttpError(403, 'Your access does not include this part of the admin portal.');
  if (!(d && ['owner', 'admin', 'manager', 'viewer'].includes(d.data.role)) && !(await rtdbAdmin(env, u.uid))) throw new HttpError(403, 'You do not have permission to do this.');
  if (!env.DB) return { d1: false, days: [] };
  const n = Math.min(400, Math.max(1, Math.floor(Number(new URL(req.url).searchParams.get('days')) || 31))), today = dayKey();
  await d1Ready(env);
  // Add up finished days into one row each, then remove their batch rows.
  const odays = ((await env.DB.prepare('SELECT DISTINCT day FROM analytics_batches WHERE day < ? ORDER BY day LIMIT 40').bind(today).all()).results || []).map((r) => r.day);
  const ph = odays.map(() => '?').join(',');
  const old = odays.length ? (await env.DB.prepare('SELECT id, day, data FROM analytics_batches WHERE day IN (' + ph + ') ORDER BY id LIMIT 50000').bind(...odays).all()).results || [] : [];
  if (old.length) {
    const by = {}, maxId = old[old.length - 1].id;
    for (const r of old) { try { addCounts(by[r.day] = by[r.day] || {}, JSON.parse(r.data)); } catch { /* skip a broken row */ } }
    const days = Object.keys(by), ex = (await env.DB.prepare('SELECT day, data FROM analytics_days WHERE day IN (' + days.map(() => '?').join(',') + ')').bind(...days).all()).results || [];
    for (const r of ex) { try { addCounts(by[r.day], JSON.parse(r.data)); } catch { /* keep the new sums */ } }
    await env.DB.batch(days.map((dd) => env.DB.prepare('INSERT INTO analytics_days (day, data) VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET data = excluded.data').bind(dd, JSON.stringify(by[dd])))
      .concat([env.DB.prepare('DELETE FROM analytics_batches WHERE day IN (' + ph + ') AND id <= ?').bind(...odays, maxId)]));
  }
  const since = new Date(Date.now() + 3600e3 - (n - 1) * 864e5).toISOString().slice(0, 10), out = {};
  for (const r of (await env.DB.prepare('SELECT day, data FROM analytics_days WHERE day >= ?').bind(since).all()).results || []) { try { out[r.day] = addCounts({}, JSON.parse(r.data)); } catch { /* skip */ } }
  for (const r of (await env.DB.prepare('SELECT day, data FROM analytics_batches WHERE day >= ?').bind(since).all()).results || []) { try { addCounts(out[r.day] = out[r.day] || {}, JSON.parse(r.data)); } catch { /* skip */ } }
  return { d1: true, days: Object.entries(out).map(([day, c]) => ({ day, ...c })) };
}
let TRK = null;
const trkMs = (env) => { const v = Number(env.TRACK_FLUSH_MS); return Number.isFinite(v) && env.TRACK_FLUSH_MS !== undefined && env.TRACK_FLUSH_MS !== '' ? v : 20000; };
async function trkFlush(env) {
  const b = TRK; TRK = null;
  if (!b || !Object.keys(b.incr).length) return;
  if (env.DB) { try { await d1Ready(env); await env.DB.prepare('INSERT INTO analytics_batches (day, data) VALUES (?, ?)').bind(b.day, JSON.stringify(b.incr)).run(); return; } catch (e) { console.error('analytics d1', e.message); } }
  try { await commitIncrements(env, 'analytics/' + b.day + (b.shard ? '_' + b.shard : ''), { set: { day: b.day }, incr: b.incr }); }
  catch (e) {
    console.error('analytics', e.message);
    if (trkMs(env) > 0) { if (!TRK) TRK = { day: b.day, incr: {}, shard: b.shard }; if (TRK.day === b.day) for (const [k, v] of Object.entries(b.incr)) TRK.incr[k] = (TRK.incr[k] || 0) + v; }
  }
}
async function trkAdd(env, ctx, day, incr) {
  const ms = trkMs(env);
  if (TRK && TRK.day !== day) { const p = trkFlush(env); if (ctx && ctx.waitUntil) ctx.waitUntil(p); else await p; }
  if (!TRK) TRK = { day, incr: {}, shard: ms > 0 ? Math.floor(Math.random() * TRK_SHARDS) : 0 };
  for (const [k, v] of Object.entries(incr)) TRK.incr[k] = (TRK.incr[k] || 0) + v;
  if (ms <= 0 || !ctx || !ctx.waitUntil) return trkFlush(env);
  if (!TRK.timer) { TRK.timer = true; ctx.waitUntil(new Promise((r) => setTimeout(r, ms)).then(() => trkFlush(env))); }
}
async function track(req, env, ctx) {
  await rateLimit(env, req, 'trk', 90, 60);
  const ua = req.headers.get('user-agent') || '';
  if (!ua || /bot|crawl|spider|slurp|preview|monitor|headless|lighthouse|facebookexternalhit|curl|wget/i.test(ua)) return { ok: true };
  let b; try { b = JSON.parse((await req.text()).slice(0, 1200)); } catch { throw new HttpError(400, 'Invalid request.'); }
  const pg = (v) => (/^[a-z0-9-]{1,24}$/.test(v || '') ? v : 'home');
  const dev = /ipad|tablet|(android(?!.*mobile))/i.test(ua) ? 'tablet' : /mobi|iphone|android.*mobile/i.test(ua) ? 'mobile' : 'desktop';
  const br = /edg\//i.test(ua) ? 'Edge' : /opr\/|opera/i.test(ua) ? 'Opera' : /firefox|fxios/i.test(ua) ? 'Firefox' : /chrome|crios/i.test(ua) ? 'Chrome' : /safari/i.test(ua) ? 'Safari' : 'Other';
  const cc = /^[A-Z]{2}$/.test((req.cf && req.cf.country) || req.headers.get('cf-ipcountry') || '') ? (req.cf && req.cf.country) || req.headers.get('cf-ipcountry') : 'XX';
  const incr = {}, hour = String(new Date(Date.now() + 3600e3).getUTCHours()).padStart(2, '0'), e = b.e;
  const n = (k, v = 1) => { incr[k] = (incr[k] || 0) + v; };
  if (e === 'v') {
    n('pv'); n('pg_' + pg(b.p));
    if (b.first) {
      n('sessions'); n('dev_' + dev); n('br_' + br); n('c_' + cc); n('h' + hour); n('en_' + pg(b.p));
      const host = new URL(req.url).hostname, s = source(b.ref, b.utm, host); n('src_' + s);
      if (s === 'Other') { try { n('ref_' + new URL(b.ref).hostname.replace(/[^a-z0-9]/gi, '_').toLowerCase().slice(0, 30)); } catch { /* ignore */ } }
      if (b.nv) { n('visitors'); n(b.ret ? 'returning' : 'newv'); }
    }
  } else if (e === 'sd') { if ([25, 50, 75, 100].includes(b.d)) n(`sd_${pg(b.p)}_${b.d}`); }
  else if (e === 'c') { if (/^[a-z0-9_]{1,24}$/.test(b.n || '')) n('ck_' + b.n); }
  else if (e === 'end') {
    const dd = Math.max(0, Math.min(14400, Math.round(Number(b.dd) || 0)));
    n('dur_total', dd);
    if (b.fin) { const d = Math.max(0, Math.min(14400, Math.round(Number(b.dur) || 0))); n('sess_end'); n('ex_' + pg(b.x)); n('db_' + (d < 10 ? '0' : d < 30 ? '10' : d < 60 ? '30' : d < 180 ? '60' : d < 600 ? '180' : '600')); if (Number(b.pgs) <= 1 && d < 15) n('bounce'); }
  } else throw new HttpError(400, 'Invalid request.');
  if (Object.keys(incr).length) await trkAdd(env, ctx, dayKey(), incr);
  return { ok: true };
}

// ---------- book shop: the admin lists books in Realtime Database site/books/items (public). Orders live in Firestore bookOrders,
// soft-copy links in Firestore bookFiles (staff only). Prices are always read on the server, never taken from the browser.
const BOOK_RE = /^UBK-[0-9A-Z]{16}$/, BOOK_ID = /^[A-Za-z0-9_-]{1,40}$/, BOOK_STAFF = ['owner', 'admin', 'manager', 'editor'];
const BOOK_STATUS = ['awaiting_payment', 'paid', 'processing', 'shipped', 'delivered', 'cancelled', 'refunded'];
const BUYER = { fullName: DONOR.fullName, email: DONOR.email, phone: { req: 1, max: 24, re: DONOR.phone.re } };
// Gift a book (e-book, audiobook or both): the buyer pays and gets the receipt; the friend gets the link and the message.
const GIFT = { name: { req: 1, min: 2, max: 80 }, email: DONOR.email, msg: { max: 500 } };
// Bundle: e-book and audiobook together for less. Only offered while both are on sale for money and the bundle price is lower.
const bookBundleOk = (b) => b.bundleOn === true && b.audioOn === true && !b.softFree && !b.audioFree && Number(b.softPrice) > 0 && Number(b.audioPrice) > 0 && Number(b.bundlePrice) > 0 && Number(b.bundlePrice) < Number(b.softPrice) + Number(b.audioPrice);
const ADDR = { line: { req: 1, min: 3, max: 250 }, city: { req: 1, max: 80 }, state: { req: 1, max: 80 }, country: { req: 1, max: 80 }, notes: { max: 300 } };
const minor = (v) => Math.round(Number(v || 0) * 100);
const lagosDay = () => new Date(Date.now() + 3600e3).toISOString().slice(0, 10);
// Discount set by the admin (percent, optional last day). Applies to the book price, not to delivery.
function bookDisc(b) {
  const p = Math.floor(Number(b.discountPct) || 0);
  if (p <= 0 || p > 90) return 0;
  if (b.discountEnds && /^\d{4}-\d{2}-\d{2}$/.test(b.discountEnds) && b.discountEnds < lagosDay()) return 0;
  return p;
}
const bookUnit = (b, fmt) => { const base = minor(fmt === 'bundle' ? b.bundlePrice : fmt === 'audio' ? b.audioPrice : fmt === true || fmt === 'soft' ? b.softPrice : b.hardPrice), p = bookDisc(b); return p ? Math.round(base * (100 - p) / 100) : base; };
const bookStock = (b) => (b.hardStock === null || b.hardStock === undefined || b.hardStock === '' || !Number.isFinite(Number(b.hardStock)) ? null : Math.max(0, Math.floor(Number(b.hardStock))));
const bookPromoLive = (b, now) => b.promoOn === true && !!String(b.promoReason || '').trim() && Number(b.promoUntilMs) > now && !(Number(b.promoFromMs) > now);
async function bookInfo(env, id) {
  if (!BOOK_ID.test(id || '')) throw new HttpError(422, 'Please check the highlighted fields.', { bookId: 'Please choose a book.' });
  if (!env.FIREBASE_DATABASE_URL) throw new HttpError(503, 'The book shop is not set up yet.');
  let b = null;
  try { const r = await fetch(env.FIREBASE_DATABASE_URL.replace(/\/$/, '') + '/site/books/items/' + id + '.json'); if (r.ok) b = await r.json(); } catch (e) { console.error('book', e.message); }
  if (!b || b.active === false || !b.title) throw new HttpError(404, 'This book is not available right now.');
  // free for a set time with a reason ("Merry Christmas"), set in Admin > Books; the website shows the same (bkFreeFix)
  if (bookPromoLive(b, Date.now())) {
    b.promoNow = true;
    if (b.promoSoft !== false && (Number(b.softPrice) > 0 || b.softFree)) b.softFree = true;
    if (b.promoAudio === true && b.audioOn === true) b.audioFree = true;
  }
  // a ticked "free" box always wins over an old price left in the price box
  if (b.softFree) b.softPrice = 0;
  if (b.audioFree) b.audioPrice = 0;
  return b;
}
// Delivery fees and days per place, set by staff in Shop settings (site/books/shipping). Most specific match wins:
// a zone for the buyer's state or city, then a zone for the whole country, then "other countries".
const CTRY = { 'u s': 'united states', 'u s a': 'united states', 'u k': 'united kingdom', 'ivory coast': 'cote d ivoire', holland: 'netherlands', deutschland: 'germany', 'republic of ireland': 'ireland', ksa: 'saudi arabia', ng: 'nigeria', nga: 'nigeria', 'federal republic of nigeria': 'nigeria', uk: 'united kingdom', gb: 'united kingdom', 'great britain': 'united kingdom', england: 'united kingdom', us: 'united states', usa: 'united states', 'united states of america': 'united states', america: 'united states', gh: 'ghana', za: 'south africa', ca: 'canada', uae: 'united arab emirates', ae: 'united arab emirates' };
const normPlace = (v) => { const k = String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\bstate\b/g, '').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim(); return CTRY[k] || k; };
// Suggested delivery fees from Uyo (keep in step with the copies in public/index.html and public/admin/index.html).
// Used until staff save their own in Shop settings. Fees abroad are in US dollars and turned into Naira at the rate.
const SHIP_DEF = /*SHIPDEF*/{rate:1400,zones:[
{country:'Nigeria',state:'Uyo',fee:2000,minDays:1,maxDays:2},
{country:'Nigeria',state:'Akwa Ibom',fee:2500,minDays:1,maxDays:3},
{country:'Nigeria',state:'Cross River',fee:3500,minDays:2,maxDays:3},
{country:'Nigeria',state:'Rivers',fee:3500,minDays:2,maxDays:3},
{country:'Nigeria',state:'Abia',fee:3500,minDays:2,maxDays:3},
{country:'Nigeria',state:'Bayelsa',fee:4000,minDays:2,maxDays:4},
{country:'Nigeria',state:'Imo',fee:4000,minDays:2,maxDays:4},
{country:'Nigeria',state:'Ebonyi',fee:4000,minDays:2,maxDays:4},
{country:'Nigeria',state:'Enugu',fee:4000,minDays:2,maxDays:4},
{country:'Nigeria',state:'Anambra',fee:4000,minDays:2,maxDays:4},
{country:'Nigeria',state:'Delta',fee:4500,minDays:2,maxDays:4},
{country:'Nigeria',state:'Edo',fee:4500,minDays:2,maxDays:4},
{country:'Nigeria',state:'Lagos',fee:5000,minDays:2,maxDays:3},
{country:'Nigeria',state:'Ogun',fee:5000,minDays:2,maxDays:4},
{country:'Nigeria',state:'Oyo',fee:5000,minDays:2,maxDays:4},
{country:'Nigeria',state:'Osun',fee:5000,minDays:3,maxDays:5},
{country:'Nigeria',state:'Ondo',fee:5000,minDays:3,maxDays:5},
{country:'Nigeria',state:'Ekiti',fee:5000,minDays:3,maxDays:5},
{country:'Nigeria',state:'FCT, Abuja, Federal Capital Territory',fee:5000,minDays:2,maxDays:4},
{country:'Nigeria',state:'Benue',fee:5500,minDays:3,maxDays:5},
{country:'Nigeria',state:'Kogi',fee:5500,minDays:3,maxDays:5},
{country:'Nigeria',state:'Kwara',fee:5500,minDays:3,maxDays:5},
{country:'Nigeria',state:'Nasarawa',fee:5500,minDays:3,maxDays:5},
{country:'Nigeria',state:'Niger',fee:5500,minDays:3,maxDays:5},
{country:'Nigeria',state:'Plateau',fee:5500,minDays:3,maxDays:5},
{country:'Nigeria',state:'Kaduna',fee:6000,minDays:3,maxDays:5},
{country:'Nigeria',state:'Kano',fee:6000,minDays:3,maxDays:5},
{country:'Nigeria',state:'Adamawa',fee:6500,minDays:4,maxDays:6},
{country:'Nigeria',state:'Bauchi',fee:6500,minDays:4,maxDays:6},
{country:'Nigeria',state:'Gombe',fee:6500,minDays:4,maxDays:6},
{country:'Nigeria',state:'Taraba',fee:6500,minDays:4,maxDays:6},
{country:'Nigeria',state:'Jigawa',fee:6500,minDays:4,maxDays:6},
{country:'Nigeria',state:'Katsina',fee:6500,minDays:4,maxDays:6},
{country:'Nigeria',state:'Kebbi',fee:6500,minDays:4,maxDays:7},
{country:'Nigeria',state:'Sokoto',fee:6500,minDays:4,maxDays:7},
{country:'Nigeria',state:'Zamfara',fee:6500,minDays:4,maxDays:7},
{country:'Nigeria',state:'Borno',fee:7000,minDays:4,maxDays:7},
{country:'Nigeria',state:'Yobe',fee:7000,minDays:4,maxDays:7},
{country:'Nigeria',state:'',fee:5500,minDays:3,maxDays:6},
{country:'Ghana',usd:35,minDays:5,maxDays:10},
{country:'Benin',usd:35,minDays:5,maxDays:10},
{country:'Togo',usd:35,minDays:5,maxDays:10},
{country:'Cameroon',usd:35,minDays:5,maxDays:10},
{country:'Côte d’Ivoire',usd:38,minDays:5,maxDays:10},
{country:'Senegal',usd:40,minDays:6,maxDays:12},
{country:'Sierra Leone',usd:40,minDays:6,maxDays:12},
{country:'Liberia',usd:40,minDays:6,maxDays:12},
{country:'Gambia',usd:40,minDays:6,maxDays:12},
{country:'South Africa',usd:45,minDays:6,maxDays:12},
{country:'Kenya',usd:45,minDays:6,maxDays:12},
{country:'Rwanda',usd:45,minDays:6,maxDays:12},
{country:'Uganda',usd:45,minDays:6,maxDays:12},
{country:'Tanzania',usd:45,minDays:6,maxDays:12},
{country:'Egypt',usd:45,minDays:6,maxDays:12},
{country:'United Kingdom',usd:45,minDays:5,maxDays:10},
{country:'Ireland',usd:50,minDays:6,maxDays:12},
{country:'Germany',usd:55,minDays:6,maxDays:12},
{country:'France',usd:55,minDays:6,maxDays:12},
{country:'Netherlands',usd:55,minDays:6,maxDays:12},
{country:'Belgium',usd:55,minDays:6,maxDays:12},
{country:'Italy',usd:55,minDays:6,maxDays:12},
{country:'Spain',usd:55,minDays:6,maxDays:12},
{country:'Sweden',usd:60,minDays:6,maxDays:12},
{country:'Norway',usd:60,minDays:6,maxDays:12},
{country:'United States',usd:60,minDays:6,maxDays:12},
{country:'Canada',usd:60,minDays:6,maxDays:12},
{country:'United Arab Emirates',usd:50,minDays:5,maxDays:10},
{country:'Saudi Arabia',usd:50,minDays:5,maxDays:10},
{country:'Qatar',usd:50,minDays:5,maxDays:10},
{country:'China',usd:65,minDays:7,maxDays:14},
{country:'India',usd:65,minDays:7,maxDays:14},
{country:'Australia',usd:70,minDays:8,maxDays:15},
{country:'New Zealand',usd:75,minDays:8,maxDays:15},
{country:'Brazil',usd:75,minDays:8,maxDays:16}],
other:{on:true,usd:80,minDays:10,maxDays:21}}/*SHIPDEF*/;
async function shipSettings(env) {
  try { const r = await fetch(env.FIREBASE_DATABASE_URL.replace(/\/$/, '') + '/site/books/shipping.json'); if (r.ok) { const v = await r.json(); if (v && (v.zones || v.other)) return v; } } catch (e) { console.error('shipping', e.message); }
  return SHIP_DEF;
}
const shipFee = (z, rate) => { const u = z.usd, f = z.fee; if (u !== '' && u !== null && u !== undefined && Number.isFinite(Number(u))) return Math.max(0, Math.round(Number(u) * (Number(rate) > 0 ? Number(rate) : SHIP_DEF.rate) / 100) * 100); return f === '' || f === null || f === undefined || !Number.isFinite(Number(f)) ? null : Math.max(0, Number(f)); };
function shipZone(sh, a) {
  if (!sh || !a) return null;
  const zones = (Array.isArray(sh.zones) ? sh.zones : Object.values(sh.zones || {})).filter((z) => z && z.country);
  const c = normPlace(a.country || 'Nigeria'), st = normPlace(a.state), ci = normPlace(a.city);
  const ok = (z) => normPlace(z.country) === c;
  const num = (v, d) => (Number.isFinite(Number(v)) && v !== '' && v !== null ? Number(v) : d);
  const out = (z, name) => { const lo = Math.max(0, Math.round(num(z.minDays, 3))), hi = Math.max(lo, Math.round(num(z.maxDays, lo))); return { name, fee: shipFee(z, sh.rate), minDays: lo, maxDays: hi }; };
  const local = zones.find((z) => ok(z) && z.state && String(z.state).split(',').map(normPlace).filter(Boolean).some((s) => s === st || s === ci));
  if (local) return out(local, z2n(local));
  const whole = zones.find((z) => ok(z) && !z.state);
  if (whole) return out(whole, z2n(whole));
  if (sh.other && sh.other.on !== false) return out(sh.other, 'Other countries');
  if (sh.other && sh.other.on === false && zones.length) return { none: true };
  return null;
}
const z2n = (z) => String(z.name || [String(z.state || '').split(',')[0].trim(), z.country].filter(Boolean).join(', ')).slice(0, 80);
async function bookOrder(req, env) {
  await rateLimit(env, req, 'book', 10, 60);
  const b = await readJson(req);
  if (b.website) throw new HttpError(400, 'Invalid request.');
  const top = check({ bookId: { req: 1, max: 40 }, format: { req: 1, in: ['soft', 'hard', 'audio', 'bundle'] }, pay: { in: ['online', 'delivery'] }, quantity: { type: 'number', min: 1, max: 50 }, idempotencyKey: { req: 1, min: 16, max: 100 } }, b);
  const buyer = check(BUYER, b.buyer || {}); buyer.email = buyer.email.toLowerCase();
  const book = await bookInfo(env, top.bookId);
  // "soft" here means any copy that is not posted: the e-book or the audiobook
  const fmt = top.format, soft = fmt !== 'hard';
  const unit = bookUnit(book, fmt);
  const forSale = fmt === 'bundle' ? bookBundleOk(book) : fmt === 'audio' ? book.audioOn === true && (book.audioPrice > 0 || book.audioFree === true) : fmt === 'soft' ? book.softPrice > 0 || book.softFree : book.hardPrice > 0;
  if (forSale && (fmt === 'audio' || fmt === 'bundle') && !(await audioInfo(env, top.bookId)).chapters.length) throw new HttpError(422, 'Please check the highlighted fields.', { format: 'The audiobook is not ready yet. Please choose another format.' });
  if (!forSale) throw new HttpError(422, 'Please check the highlighted fields.', { format: fmt === 'bundle' ? 'The e-book and audiobook bundle is not available for this book right now.' : fmt === 'audio' ? 'This book has no audiobook for sale.' : soft ? 'This book has no soft copy for sale.' : 'This book has no hard copy for sale.' });
  const qty = soft ? 1 : Math.floor(top.quantity || 1);
  const address = soft ? null : check(ADDR, b.address || {});
  const zone = soft ? null : shipZone(await shipSettings(env), address);
  if (zone && zone.none) throw new HttpError(422, 'Please check the highlighted fields.', { country: 'Sorry, we do not deliver to this country yet. Please contact us.' });
  const delivery = soft ? 0 : zone && zone.fee !== null ? minor(zone.fee) : minor(book.deliveryFee);
  const amountMinor = unit * qty + delivery, currency = String(book.currency || 'NGN').toUpperCase();
  const pay = !soft && top.pay === 'delivery' && book.payOnDelivery ? 'delivery' : 'online';
  const stock = bookStock(book), preorder = !soft && (book.preorder === true || (stock !== null && stock < qty));
  if (pay === 'online' && amountMinor > 0 && !payMode(env)) throw new HttpError(503, 'Online payment is not switched on yet. Please contact us to order.');
  if (pay === 'online' && amountMinor > 0 && !(await settings(env)).chargeCurrencies.includes(currency)) throw new HttpError(503, 'This book cannot be paid for online yet. Please contact us to order.');
  const reference = 'UBK-' + (await refFromKey('book:' + top.idempotencyKey)).slice(4), now = new Date();
  const free = amountMinor === 0;
  // a gift goes to a friend's email; only for copies that are not posted, and not for free copies (free limits are per email)
  const gift = b.gift && b.gift.on === true ? check(GIFT, b.gift) : null;
  if (gift && !soft) throw new HttpError(422, 'A hard copy can be sent to a friend by typing their address. Gifts by email are for the e-book or audiobook.');
  if (gift && free) throw new HttpError(422, 'Free copies cannot be sent as gifts. Your friend can get their own free copy on our website.');
  if (gift) gift.email = gift.email.toLowerCase();
  // a free copy can require the app (set per book by staff): installed, opened, notifications on
  const needApp = free && book.freeNeedsApp === true, dev = String(b.device || '');
  if (needApp) { const why = await freeBookCheck(env, top.bookId, dev, reference); if (why) throw new HttpError(422, why); }
  // free copies: limited per email address; paid copies are never limited
  const rules = free ? await freeRules(env) : null, ekey = free ? emailKey(buyer.email) : '';
  if (free) { const why = await freeEmailCheck(env, ekey, top.bookId, fmt, reference, rules.perEmail); if (why) throw new HttpError(422, why, { email: why }); }
  const doc = { soldCounted: false, stockTaken: 0, orderId: reference, bookId: top.bookId, title: String(book.title).slice(0, 200), author: String(book.author || '').slice(0, 120), ...(fmt === 'audio' || fmt === 'bundle' ? { narr: narratorLine(book) } : {}), ...(gift ? { gift: { name: gift.name, email: gift.email, msg: gift.msg || '' } } : {}), format: top.format, quantity: qty, unitMinor: unit, discountPct: bookDisc(book) || null, preorder, releaseDate: preorder && book.releaseDate ? String(book.releaseDate).slice(0, 10) : null, deliveryMinor: delivery, shipZone: zone ? zone.name : null, etaDays: zone ? [zone.minDays, zone.maxDays] : null, amountMinor, currency, ...buyer, phone: buyer.phone || null, address, pay, status: pay === 'delivery' ? 'processing' : free ? 'paid' : 'awaiting_payment', paymentStatus: pay === 'delivery' ? 'pay_on_delivery' : free ? 'free' : 'pending', createdAt: now, updatedAt: now };
  try { await createDoc(env, 'bookOrders', reference, doc); }
  catch (e) {
    if (e.code !== 'exists') throw e;
    const ex = await getDoc(env, 'bookOrders/' + reference);
    if (ex && ex.data.paymentStatus === 'successful') return { alreadyPaid: true, reference };
    if (ex && ex.data.paymentStatus === 'free') { const o = { ...publicBook(ex.data), reference, status: ex.data.status, pay: 'online' }; if (rules && rules.emailOnly && ex.data.buyerEmail === 'sent') { o.downloadUrl = null; o.listenUrl = null; o.emailedTo = ex.data.email; } return o; }
    if (ex && ex.data.authorizationUrl) return { authorizationUrl: ex.data.authorizationUrl, reference };
    if (ex && ex.data.pay === 'delivery') return { ...publicBook(ex.data), reference, status: ex.data.status, pay: 'delivery' };
    throw new HttpError(409, 'Please refresh the page and try again.');
  }
  // "Send me updates" ticked on the order form: an online payment confirms the address; otherwise a confirmation email is sent.
  if (b.updates === true) await NEWS.add(env, req, { email: buyer.email, name: buyer.fullName, source: 'book', confirm: pay === 'online' && !free ? 'wait' : 'email' }).catch((e) => console.error('news add', e.message));
  if (pay === 'delivery' || free) {
    if (needApp) await env.DB.prepare('INSERT OR IGNORE INTO app_free_claims (book, dev, ref, at) VALUES (?1, ?2, ?3, ?4)').bind(top.bookId, dev, reference, Date.now()).run();
    if (free && env.DB && ekey) await env.DB.prepare('INSERT OR IGNORE INTO free_email_claims (ekey, book, fmt, ref, at) VALUES (?1, ?2, ?3, ?4, ?5)').bind(ekey, top.bookId, fmt, reference, Date.now()).run();
    let done = free ? await bookPaid(env, reference, { amount: 0, currency, id: 'free', channel: 'free' }) : doc;
    if (!free) { done = { ...doc, ...(await bookTrackStart(env, doc)) }; await bookNotify(env, done); await bookCount(env, done); await bookEmail(env, done).catch((e) => console.error('book email', e.message)); }
    const out = { ...publicBook(done), reference, status: done.status, pay };
    // a free copy goes to the email address only (so a made-up address gets nothing), unless the email could not be sent
    if (free && rules.emailOnly && done.emailSt === 'sent') { out.downloadUrl = null; out.listenUrl = null; out.emailedTo = buyer.email; }
    return out;
  }
  let init;
  try { init = await psInit(env, { email: buyer.email, amount: amountMinor, currency, reference, callback_url: siteUrl(env, req) + '/?book=return', metadata: { cancel_action: siteUrl(env, req) + '/?book=cancel&reference=' + reference, bookOrder: reference, bookId: top.bookId, format: top.format } }); }
  catch (e) { await patchDoc(env, 'bookOrders/' + reference, { paymentStatus: 'failed', status: 'cancelled', updatedAt: new Date() }).catch(() => {}); throw e; }
  await patchDoc(env, 'bookOrders/' + reference, { authorizationUrl: init.authorization_url, updatedAt: new Date() });
  return { authorizationUrl: init.authorization_url, reference };
}
const listenPath = (ref, tok) => '/?listen=' + ref + '&t=' + tok;
const dlLink = (env, ref, tok) => (env.SITE_URL || '').replace(/\/$/, '') + '/api/books/download?ref=' + ref + '&t=' + tok;
const publicBook = (o) => ({ status: o.status, paymentStatus: o.paymentStatus, reference: o.orderId, title: o.title, format: o.format, quantity: o.quantity, amount: o.amountMinor / 100, currency: o.currency, name: o.fullName, bookId: o.bookId, pay: o.pay, downloadUrl: !o.gift && (o.format === 'soft' || o.format === 'bundle') && o.dlToken && !o.firstDlAt ? '/api/books/download?ref=' + o.orderId + '&t=' + o.dlToken : null, listenUrl: !o.gift && (o.format === 'audio' || o.format === 'bundle') && o.dlToken ? listenPath(o.orderId, o.dlToken) : null, downloaded: !o.gift && (o.format === 'soft' || o.format === 'bundle') && !!o.firstDlAt, giftTo: o.gift ? { name: o.gift.name, email: o.gift.email } : null, trackingNo: o.format === 'hard' ? o.trackingNo || null : null, eta: o.format === 'hard' ? trkEta(o) : null, preorder: !!o.preorder });
async function bookNotify(env, o) {
  const what = `${o.quantity} x ${o.format === 'soft' ? 'soft copy (e-book)' : o.format === 'audio' ? 'audiobook' : o.format === 'bundle' ? 'e-book and audiobook bundle' : 'hard copy'} of "${o.title}"${o.gift ? ' as a gift for ' + o.gift.name + ' (' + o.gift.email + ')' : ''}${o.preorder ? ' (PRE-ORDER: not enough copies in stock)' : ''}`;
  const addr = o.address ? `<p><b>Deliver to:</b> ${esc(o.fullName)}, ${esc(o.address.line)}, ${esc(o.address.city)}, ${esc(o.address.state)}, ${esc(o.address.country)}. Phone ${esc(o.phone || '')}${o.address.notes ? '<br>Note: ' + esc(o.address.notes) : ''}</p>` : '';
  await notifyFoundation(env, (o.format === 'hard' ? 'New hard copy book order ' : o.format === 'audio' ? 'New audiobook sale ' : o.format === 'bundle' ? 'New e-book and audiobook bundle sale ' : 'New e-book sale ') + o.orderId, `<p>${esc(o.fullName)} (${esc(o.email)}) ordered ${esc(what)}. ${o.pay === 'delivery' ? 'Pay on delivery: ' : 'Paid: '}${esc(money(o.amountMinor, o.currency))}.</p>${addr}<p>Open the admin portal, Books and orders.</p>`);
}
const BTN_CSS = 'display:inline-block;background:#F58220;color:#111;padding:12px 20px;border-radius:30px;text-decoration:none;font-weight:700;margin:0 8px 8px 0';
// The e-book download and/or listening buttons for an order (soft, audio or bundle).
function bookLinksHtml(env, o) {
  const dl = o.format === 'soft' || o.format === 'bundle', ls = o.format === 'audio' || o.format === 'bundle', who = o.gift && o.gift.email ? o.gift.email : o.email;
  const what = dl && ls ? 'download the e-book and listen to the audiobook' : dl ? 'download the e-book' : 'listen to the audiobook';
  return `<p><a href="${esc(libUrl(env))}" style="${BTN_CSS}">Open My books</a></p>`
    + `<p>To ${what}, open <b>My books</b> on our website and sign in with <b>${esc(who)}</b>, using Google or a sign-in link we send to this address. No password is needed, and only this email address can open your books.</p>`
    + (ls ? `<p>The audiobook${o.narr ? ' (' + esc(o.narr.charAt(0).toLowerCase() + o.narr.slice(1)) + ')' : ''} plays right on the website as often as you like, and you can save each chapter to your phone as an audio file.</p>` : '')
    + (dl ? '<p>You can download the e-book from My books up to 10 times.</p>' : '');
}
const libUrl = (env) => siteBase(env) + '/?mybooks=1';
// Gift: the friend gets the book and the message; the buyer gets a confirmation and the receipt.
async function bookGiftEmail(env, o) {
  const g = o.gift, from = String(o.fullName || '').trim(), first = from.split(/\s+/)[0] || 'A friend', what = BOOK_FMT[o.format] || 'e-book';
  const msg = g.msg ? `<blockquote style="border-left:4px solid #F58220;margin:14px 0;padding:8px 14px;background:#FFF6EE;border-radius:6px;font-style:italic">${esc(g.msg).replace(/\n/g, '<br>')}</blockquote><p style="margin-top:-6px">&ndash; ${esc(from)}</p>` : '';
  const html1 = emailShell('A book for you', `<p>Dear ${esc(g.name)},</p><p><b>${esc(from)}</b> has sent you a gift: the ${esc(what)} of <b>${esc(o.title)}</b>${o.author ? ' by ' + esc(o.author) : ''}, from the UbongRich Foundation.</p>${msg}${bookLinksHtml(env, o)}<p>If the button does not work, reply to this email and we will help you.</p><p>Gift reference: ${esc(o.orderId)}</p>`);
  const st = o.giftEmail === 'sent' ? 'sent' : await sendEmail(env, { to: g.email, subject: `A gift for you from ${first}: ${o.title}`, html: html1, text: `${from} has sent you the ${what} of "${o.title}". Gift reference ${o.orderId}.` });
  const why1 = st === 'sent' ? null : LIB.lastEmailError || null;
  let html2 = emailShell('Your gift is on its way', `<p>Dear ${esc(first)},</p><p>Thank you. ${st === 'sent' ? 'We have sent' : 'We are sending'} the ${esc(what)} of <b>${esc(o.title)}</b> to <b>${esc(g.name)}</b> (${esc(g.email)})${g.msg ? ', with your message' : ''}.</p>${st === 'sent' ? '<p>Ask them to look in their inbox, and in Promotions or Spam if they cannot see it.</p>' : '<p>The email to your friend could not be sent just now. Our team has been told and will make sure it arrives.</p>'}<p>Order reference: ${esc(o.orderId)}<br>Amount: ${esc(money(o.amountMinor, o.currency))}</p>`);
  const attachments = await bookReceiptAttach(env, o);
  if (attachments) html2 = withReceiptNote(html2);
  const st2 = o.buyerEmail === 'sent' && o.gift && o.giftEmail !== 'sent' ? 'sent' : await sendEmail(env, { to: o.email, subject: 'Your gift to ' + g.name + ' is on its way', html: html2, text: 'Your gift of ' + o.title + ' to ' + g.name + '. Reference ' + o.orderId, attachments });
  const why2 = st2 === 'sent' ? null : LIB.lastEmailError || null;
  await patchDoc(env, 'bookOrders/' + o.orderId, { giftEmail: st, giftEmailError: why1, buyerEmail: st2, buyerEmailError: why2, buyerEmailAt: new Date() }).catch(() => {});
  await mailRetryNote(env, o.orderId, st === 'sent' && st2 === 'sent', why1 || why2);
  if (st !== 'sent' && !o.mailRetry) await notifyFoundation(env, 'Gift email not delivered ' + o.orderId, `<p>The gift email for order ${esc(o.orderId)} to ${esc(g.email)} could not be sent: ${esc(why1 || 'unknown reason')}. Open Books and orders and press "Email the buyer again" when it is fixed.</p>`).catch(() => {});
  return st;
}
async function bookEmail(env, o) {
  if (o.gift && o.gift.email && o.format !== 'hard') return bookGiftEmail(env, o);
  let html, subject;
  if (o.format === 'bundle') {
    subject = 'Your e-book and audiobook: ' + o.title;
    html = emailShell('Thank you for your order', `<p>Dear ${esc(o.fullName)},</p><p>Your payment for the e-book and audiobook of <b>${esc(o.title)}</b> is confirmed.</p>${bookLinksHtml(env, o)}<p>Order reference: ${esc(o.orderId)}<br>Amount: ${esc(money(o.amountMinor, o.currency))}</p>`);
  } else if (o.format === 'audio' || o.format === 'soft') {
    const free = o.paymentStatus === 'free', kind = o.format === 'audio' ? 'audiobook' : 'e-book';
    subject = 'Your ' + kind + ': ' + o.title;
    html = emailShell('Your ' + kind + ' is ready', `<p>Dear ${esc(o.fullName)},</p><p>${free ? 'Your free ' + kind + ' <b>' + esc(o.title) + '</b> is ready.' : 'Your payment for the ' + kind + ' <b>' + esc(o.title) + '</b> is confirmed.'}</p>${bookLinksHtml(env, o)}<p>Order reference: ${esc(o.orderId)}<br>Amount: ${esc(money(o.amountMinor, o.currency))}</p>`);
  } else {
    subject = 'We received your book order ' + o.orderId;
    html = emailShell('Your book is on its way soon', `<p>Dear ${esc(o.fullName)},</p><p>We have received your order for <b>${o.quantity} x ${esc(o.title)}</b> (hard copy). ${o.pay === 'delivery' ? 'You will pay ' + esc(money(o.amountMinor, o.currency)) + ' when it is delivered.' : 'Your payment of ' + esc(money(o.amountMinor, o.currency)) + ' is confirmed.'}</p><p>${o.preorder ? 'This is a pre-order: we will send it as soon as new copies are ready. ' : ''}We will prepare it and deliver it to:<br>${esc(o.address.line)}, ${esc(o.address.city)}, ${esc(o.address.state)}, ${esc(o.address.country)}</p><p>We will contact you on ${esc(o.phone || 'your phone')} about the delivery.</p>${o.trackingNo ? `<div style="background:#fff3e6;border-radius:14px;padding:14px 16px;margin:14px 0"><p style="margin:0 0 4px">Your tracking number</p><p style="font-size:22px;font-weight:800;letter-spacing:2px;margin:0">${esc(o.trackingNo)}</p><p style="margin:8px 0 0">${esc(trkEtaText(trkEta(o)))}</p></div><p><a href="${esc(trkLink(env, o.trackingNo))}" style="display:inline-block;background:#F58220;color:#111;padding:12px 20px;border-radius:30px;text-decoration:none;font-weight:700">Track your book</a></p>` : ''}<p>Order reference: ${esc(o.orderId)}</p>`);
  }
  const attachments = await bookReceiptAttach(env, o);
  if (attachments) html = withReceiptNote(html);
  const st = await sendEmail(env, { to: o.email, subject, html, text: subject + '. Reference ' + o.orderId, attachments });
  const why = st === 'sent' ? null : LIB.lastEmailError || null;
  await patchDoc(env, 'bookOrders/' + o.orderId, { buyerEmail: st, buyerEmailError: why, buyerEmailAt: new Date() }).catch(() => {});
  await mailRetryNote(env, o.orderId, st === 'sent', why);
  return st;
}
// ---- "Send the email again" for buyers (book shop thank-you screen and the listening page). Goes only to the email
// address saved on the order, at most 3 times per order and 2 minutes apart, so it cannot be used to send mail elsewhere.
async function bookResendSelf(req, env) {
  await rateLimit(env, req, 'bkre', 6, 600);
  const b = await readJson(req, 500), ref = String(b.reference || '').trim().toUpperCase();
  if (!BOOK_RE.test(ref)) throw new HttpError(400, 'Please check the order reference. It starts with UBK-.', { reference: 'Please check the order reference.' });
  const cur = await getDoc(env, 'bookOrders/' + ref), o = cur && cur.data;
  if (!o || o.format === 'hard' || !bookIsPaid(o) || !o.dlToken || ['cancelled', 'refunded'].includes(o.status)) throw new HttpError(404, 'We could not find a paid e-book or audiobook order with this reference.');
  const n = Number(o.selfResends) || 0, last = o.selfResendAt ? new Date(o.selfResendAt).getTime() || 0 : 0;
  if (n >= 3) throw new HttpError(429, 'This email has already been sent again 3 times. Please contact us with your reference ' + ref + ' and we will help you.');
  if (Date.now() - last < 120e3) throw new HttpError(429, 'The email was just sent. Please wait two minutes, and check your spam and promotions folders.');
  try { await patchDoc(env, 'bookOrders/' + ref, { selfResends: n + 1, selfResendAt: new Date() }, cur.updateTime); }
  catch (e) { if (e.code === 'conflict') throw new HttpError(409, 'Please try again in a moment.'); throw e; }
  // a gift goes to the friend again; otherwise to the buyer
  const st = await bookEmail(env, o.gift && o.gift.email ? { ...o, giftEmail: null, buyerEmail: 'sent' } : { ...o, buyerEmail: null });
  if (st !== 'sent') throw new HttpError(502, 'The email could not be sent just now. We will keep trying by ourselves, and our team has been told. Reference ' + ref + '.');
  return { ok: true, sentTo: maskEmail(o.gift && o.gift.email ? o.gift.email : o.email) };
}
// ---- Book emails that could not be sent are tried again by themselves (D1 table mail_retry, checked by the
// every-minute cron). Common reason: the email plan's daily allowance was used up. Waits grow from 2 minutes to
// 12 hours; after 9 tries (about a day and a half) the team is told. One Firestore read per retry, none otherwise.
const MAIL_WAIT_MIN = [2, 5, 15, 30, 60, 120, 240, 480, 720];
async function mailRetryNote(env, ref, ok, why) {
  if (!env.DB) return;
  try {
    await appSchema(env);
    if (ok) { await env.DB.prepare('DELETE FROM mail_retry WHERE ref = ?1').bind(ref).run(); return; }
    const row = await env.DB.prepare('SELECT tries FROM mail_retry WHERE ref = ?1').bind(ref).first(), tries = row ? row.tries + 1 : 0;
    if (tries >= MAIL_WAIT_MIN.length) {
      await env.DB.prepare('DELETE FROM mail_retry WHERE ref = ?1').bind(ref).run();
      await notifyFoundation(env, 'Book email still not delivered ' + ref, `<p>The email for book order ${esc(ref)} could not be sent after several tries over about a day and a half: ${esc(why || 'unknown reason')}.</p><p>Open Books and orders, check the buyer's email address and press "Email the buyer again".</p>`).catch(() => {});
      return;
    }
    const now = Date.now(), next = now + MAIL_WAIT_MIN[tries] * 60e3, err = String(why || '').slice(0, 300);
    await env.DB.prepare('INSERT INTO mail_retry (ref, tries, next_at, err, at) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(ref) DO UPDATE SET tries = ?2, next_at = ?3, err = ?4').bind(ref, tries, next, err, now).run();
  } catch (e) { console.error('mail retry note', e.message); }
}
async function mailRetryRun(env) {
  if (!env.DB || !env.RESEND_API_KEY || !env.EMAIL_FROM) return;
  await appSchema(env);
  const due = (await env.DB.prepare('SELECT ref FROM mail_retry WHERE next_at <= ?1 ORDER BY next_at LIMIT 3').bind(Date.now()).all()).results || [];
  for (const r of due) {
    try {
      const cur = BOOK_RE.test(r.ref) ? await getDoc(env, 'bookOrders/' + r.ref) : null, o = cur && cur.data;
      const done = o && o.buyerEmail === 'sent' && (!o.gift || o.format === 'hard' || o.giftEmail === 'sent');
      const live = o && o.email && !['cancelled', 'refunded'].includes(o.status) && (bookIsPaid(o) || o.pay === 'delivery');
      if (!o || done || !live) { await env.DB.prepare('DELETE FROM mail_retry WHERE ref = ?1').bind(r.ref).run(); continue; }
      await bookEmail(env, { ...o, mailRetry: true });
    } catch (e) { console.error('mail retry', r.ref, e.message); }
  }
}
// Marks a book order paid once Paystack confirms the amount. Safe to call more than once.
async function bookPaid(env, id, ps) {
  for (let i = 0; i < 4; i++) {
    const cur = await getDoc(env, 'bookOrders/' + id);
    if (!cur) return null;
    const o = cur.data;
    if (o.paymentStatus === 'successful' || o.paymentStatus === 'free' && o.paidAt) return o;
    if (ps.id !== 'free' && (ps.reference !== id || !(Number(ps.amount) >= o.amountMinor) || String(ps.currency).toUpperCase() !== o.currency)) {
      await patchDoc(env, 'bookOrders/' + id, { paymentStatus: 'failed', failureReason: 'verification_mismatch', updatedAt: new Date() }, cur.updateTime).catch(() => {});
      return { ...o, paymentStatus: 'failed' };
    }
    const tok = o.format !== 'hard' ? rnd(20) : null;
    const up = { paymentStatus: ps.id === 'free' ? 'free' : 'successful', status: o.format !== 'hard' ? 'delivered' : 'paid', paidAt: new Date(), paystackTransactionId: String(ps.id), chargedMinor: Number(ps.amount) || 0, dlToken: tok, downloads: 0, updatedAt: new Date() };
    try {
      await patchDoc(env, 'bookOrders/' + id, up, cur.updateTime);
      let done = { ...o, ...up };
      if (o.format === 'hard') done = { ...done, ...(await bookTrackStart(env, done)) };
      // Before this fix, online orders were never counted until paid, so an order without the new flags starts from zero.
      await bookCount(env, { ...done, soldCounted: o.soldCounted == null ? false : o.soldCounted, stockTaken: o.stockTaken == null ? 0 : o.stockTaken });
      if (ps.id !== 'free') await NEWS.activate(env, o.email);
      done.emailSt = await bookEmail(env, done).catch((e) => { console.error('book email', e.message); return 'failed'; });
      await bookNotify(env, done);
      return done;
    } catch (e) { if (e.code !== 'conflict') throw e; }
  }
  const last = await getDoc(env, 'bookOrders/' + id);
  return last ? last.data : null;
}
// Changes the "sold" number and the hard-copy stock shown on the website by the given amounts (best effort).
// dStock below zero takes copies out of stock, above zero puts them back. Returns how many copies were taken out.
async function bookBump(env, o, dSold, dStock) {
  if (!env.FIREBASE_DATABASE_URL || !o || !o.bookId) return null;
  try {
    const url = env.FIREBASE_DATABASE_URL.replace(/\/$/, '') + '/site/books/items/' + o.bookId + '.json', t = await gToken(env);
    for (let i = 0; i < 3; i++) {
      const r = await fetch(url, { headers: { authorization: 'Bearer ' + t, 'X-Firebase-ETag': 'true' } });
      const etag = r.headers.get('ETag'), b = r.ok ? await r.json() : null;
      if (!b || !etag) return null;
      b.soldCount = Math.max(0, Math.floor(Number(b.soldCount) || 0) + dSold);
      const st = bookStock(b); let taken = 0;
      if (dStock && st !== null) { if (dStock < 0) { taken = Math.min(st, -dStock); b.hardStock = st - taken; } else b.hardStock = st + dStock; }
      const w = await fetch(url, { method: 'PUT', headers: { authorization: 'Bearer ' + t, 'if-match': etag, 'content-type': 'application/json' }, body: JSON.stringify(b) });
      if (w.ok) { await fetch(env.FIREBASE_DATABASE_URL.replace(/\/$/, '') + '/pubver.json', { method: 'PUT', headers: { authorization: 'Bearer ' + t, 'content-type': 'application/json' }, body: String(Date.now()) }).catch(() => {}); return { taken }; }
      if (w.status !== 412) { console.error('book stock', w.status); return null; }
    }
  } catch (e) { console.error('book stock', e.message); }
  return null;
}
// Copies count as sold only once they are paid for (online, free, or paid on delivery). Hard copies are held from stock
// while an order is active (paid, or pay on delivery). Both are given back when an order is cancelled or refunded.
const bookIsPaid = (o) => ['successful', 'free', 'paid_on_delivery'].includes(o.paymentStatus);
const bookLive = (o) => !['cancelled', 'refunded'].includes(o.status);
function bookWas(o) {
  // Orders saved before this fix have no flags: the old code counted paid orders and pay-on-delivery orders straight away.
  const legacy = bookIsPaid(o) || o.pay === 'delivery', q = Math.max(1, Number(o.quantity) || 1);
  return { sold: o.soldCounted == null ? legacy : !!o.soldCounted, stock: o.stockTaken == null ? (o.format === 'hard' && legacy ? q : 0) : Math.max(0, Number(o.stockTaken) || 0) };
}
async function bookCount(env, o) {
  if (!o || !o.orderId) return null;
  const q = Math.max(1, Number(o.quantity) || 1), was = bookWas(o);
  const wantSold = bookLive(o) && bookIsPaid(o), wantStock = o.format === 'hard' && bookLive(o) && (bookIsPaid(o) || o.pay === 'delivery');
  const dSold = (wantSold ? q : 0) - (was.sold ? q : 0), dStock = wantStock ? (was.stock ? 0 : -q) : was.stock;
  let stockTaken = was.stock;
  if (dSold || dStock) {
    const r = await bookBump(env, o, dSold, dStock);
    if (!r) return null;
    stockTaken = dStock < 0 ? r.taken : dStock > 0 ? 0 : was.stock;
  }
  const up = { soldCounted: wantSold, stockTaken };
  if (up.soldCounted !== o.soldCounted || up.stockTaken !== o.stockTaken) await patchDoc(env, 'bookOrders/' + o.orderId, up).catch((e) => console.error('book count', e.message));
  return up;
}

// ---------- payments left unfinished. A buyer or donor who presses Cancel on the Paystack page comes back to
// /?book=cancel or /?donation=cancel, and the page calls /api/payments/cancel. Payments still waiting after an hour are
// checked when an admin opens the portal. Paystack is always asked first, so a real payment is never marked cancelled.
const PS_WAIT = ['ongoing', 'pending', 'processing', 'queued'];
async function payGone(env, ctx, ref, by) {
  const book = BOOK_RE.test(ref);
  if (!book && !REF_RE.test(ref)) throw new HttpError(400, 'Invalid reference.');
  const path = (book ? 'bookOrders/' : 'donations/') + ref, cur = await getDoc(env, path);
  if (!cur) throw new HttpError(404, 'We could not find this payment.');
  const o = cur.data;
  const open = book ? o.status === 'awaiting_payment' && o.paymentStatus === 'pending' && o.pay !== 'delivery' : ['pending', 'processing'].includes(o.paymentStatus) && !o.pledge && o.paymentMethod === 'paystack';
  if (!open) return { status: o.paymentStatus, changed: false };
  const ps = await psVerify(env, ref);
  if (!ps) return { status: 'pending', changed: false };
  if (ps.status === 'success') { if (book) await bookPaid(env, ref, ps); else await finalize(env, ctx, ref, ps); return { status: 'successful', changed: false }; }
  if (PS_WAIT.includes(ps.status)) return { status: 'pending', changed: false };
  const now = new Date(), cust = by === 'customer';
  const label = cust ? 'Cancelled by the customer on the payment page' : 'Not completed: the customer left the payment page without paying';
  const up = { paymentStatus: cust ? 'cancelled' : 'abandoned', cancelledBy: cust ? 'customer' : 'not_completed', cancelReason: label, cancelledAt: now, updatedAt: now };
  if (book) { up.status = 'cancelled'; up.history = (o.history || []).concat([{ status: 'cancelled', from: o.status, at: now, by: 'system', note: label }]); }
  try { await patchDoc(env, path, up, cur.updateTime); } catch (e) { if (e.code === 'conflict') return { status: 'pending', changed: false }; throw e; }
  const what = book ? 'Book order ' : 'Donation ';
  const p = notifyFoundation(env, what + (cust ? 'cancelled by the customer ' : 'payment not completed ') + ref, `<p>${esc(o.fullName || 'Someone')} (${esc(o.email || '')}) ${cust ? 'cancelled' : 'did not finish'} the payment of ${esc(money(o.amountMinor, o.currency))}${book ? ' for "' + esc(o.title) + '"' : ''}.</p><p>Nothing was charged. It is not counted as paid${book ? ' or as a book sold' : ''}.</p>`).catch(() => {});
  if (ctx && ctx.waitUntil) ctx.waitUntil(p); else await p;
  return { status: up.paymentStatus, changed: true };
}
async function payCancel(req, env, ctx) {
  await rateLimit(env, req, 'verify', 30, 60);
  const b = await readJson(req, 1000);
  const r = await payGone(env, ctx, String(b.reference || ''), 'customer');
  return { status: r.status };
}
let lastSweep = 0;
async function adminPaySweep(req, env, ctx) {
  await rateLimit(env, req, 'adm', 60, 60);
  await who(req, env, STAFF_ALL);
  if (Date.now() - lastSweep < 120000) return { checked: 0, closed: 0, skipped: true };
  lastSweep = Date.now();
  const old = Date.now() - 60 * 60 * 1000, refs = [];
  const add = (docs) => docs.forEach((d) => { if (Date.parse(d.data.createdAt) < old) refs.push(d.id); });
  try { add(await listWhere(env, 'bookOrders', 'status', 'awaiting_payment', 40)); } catch (e) { console.error('sweep books', e.message); }
  for (const st of ['processing', 'pending']) { try { add(await listWhere(env, 'donations', 'paymentStatus', st, 40)); } catch (e) { console.error('sweep gifts', e.message); } }
  let closed = 0, checked = 0;
  for (const ref of refs.slice(0, 25)) { try { checked++; if ((await payGone(env, ctx, ref, 'timeout')).changed) closed++; } catch (e) { console.error('sweep', ref, e.message); } }
  return { checked, closed };
}

// ---------- book reviews (Firestore bookReviews, written only by this worker). One review per email per book.
const REV_ID = /^[a-f0-9]{24}$/;
let revCache = { t: 0, v: null };
async function reviewsMode(env) {
  try { const r = await fetch(env.FIREBASE_DATABASE_URL.replace(/\/$/, '') + '/site/books/reviewsMode.json'); const v = r.ok ? await r.json() : null; return ['open', 'approve', 'off'].includes(v) ? v : 'open'; } catch { return 'open'; }
}
async function bookReview(req, env) {
  await rateLimit(env, req, 'rev', 4, 600);
  const b = await readJson(req);
  if (b.website) throw new HttpError(400, 'Invalid request.');
  const x = check({ bookId: { req: 1, max: 40 }, name: { req: 1, min: 2, max: 60 }, email: DONOR.email, rating: { req: 1, type: 'number', min: 1, max: 5 }, text: { req: 1, min: 3, max: 1500 }, orderRef: { max: 30 } }, b);
  if (!Number.isInteger(x.rating)) throw new HttpError(422, 'Please check the highlighted fields.', { rating: 'Choose 1 to 5 stars.' });
  const book = await bookInfo(env, x.bookId);
  const mode = await reviewsMode(env);
  if (mode === 'off') throw new HttpError(403, 'Reviews are closed for now.');
  const email = x.email.toLowerCase();
  const id = [...(await sha256('review|' + x.bookId + '|' + email))].map((n) => n.toString(16).padStart(2, '0')).join('').slice(0, 24);
  let verified = false;
  const ref = String(x.orderRef || '').trim().toUpperCase();
  if (BOOK_RE.test(ref)) {
    const o = await getDoc(env, 'bookOrders/' + ref);
    verified = !!(o && o.data.bookId === x.bookId && o.data.email === email && ['successful', 'free', 'paid_on_delivery'].includes(o.data.paymentStatus));
  }
  const now = new Date(), status = mode === 'approve' ? 'pending' : 'visible';
  try { await createDoc(env, 'bookReviews', id, { bookId: x.bookId, bookTitle: String(book.title).slice(0, 200), name: x.name, email, rating: x.rating, text: x.text, verified, orderRef: verified ? ref : null, status, createdAt: now, updatedAt: now }); }
  catch (e) { if (e.code === 'exists') throw new HttpError(409, 'You have already reviewed this book. Thank you!'); throw e; }
  revCache = { t: 0, v: null };
  await notifyFoundation(env, 'New book review (' + x.rating + ' stars)', `<p>${esc(x.name)} rated <b>${esc(book.title)}</b> ${x.rating}/5${verified ? ' (verified buyer)' : ''}.</p><p>${esc(x.text)}</p><p>${status === 'pending' ? 'It is waiting for your approval. ' : ''}Open the admin portal, Books and orders, Reviews to reply, hide or delete it.</p>`).catch(() => {});
  return { ok: true, status, verified };
}
async function bookReviews(env) {
  if (revCache.v && Date.now() - revCache.t < 20000) return revCache.v;
  const all = []; let pt = null;
  for (let i = 0; i < 5; i++) { const p = await listDocs(env, 'bookReviews', pt); all.push(...p.docs); pt = p.next; if (!pt) break; }
  const stats = {}, reviews = {};
  for (const d of all) {
    const r = d.data;
    if (r.status !== 'visible' || !(r.rating >= 1 && r.rating <= 5)) continue;
    const s = stats[r.bookId] || (stats[r.bookId] = { count: 0, sum: 0, dist: [0, 0, 0, 0, 0] });
    s.count++; s.sum += r.rating; s.dist[5 - r.rating]++;
    (reviews[r.bookId] || (reviews[r.bookId] = [])).push({ id: d.id, name: r.name, rating: r.rating, text: r.text, verified: !!r.verified, date: iso(r.createdAt), reply: r.reply && r.reply.text ? { text: r.reply.text, date: iso(r.reply.at) } : null });
  }
  for (const k in stats) { stats[k].avg = Math.round((stats[k].sum / stats[k].count) * 10) / 10; delete stats[k].sum; }
  for (const k in reviews) reviews[k] = reviews[k].sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 200);
  revCache = { t: Date.now(), v: { stats, reviews } };
  return revCache.v;
}
async function adminBookReview(req, env) {
  await rateLimit(env, req, 'adm', 60, 60);
  const u = await who(req, env, BOOK_STAFF);
  const x = check({ id: { req: 1, re: REV_ID }, action: { req: 1, in: ['show', 'hide', 'delete', 'reply', 'unreply'] }, reply: { max: 1500 } }, await readJson(req));
  const cur = await getDoc(env, 'bookReviews/' + x.id);
  if (!cur) throw new HttpError(404, 'Review not found.');
  if (x.action === 'delete') await deleteDoc(env, 'bookReviews/' + x.id);
  else if (x.action === 'reply') {
    if (!x.reply || x.reply.trim().length < 2) throw new HttpError(422, 'Please check the highlighted fields.', { reply: 'Please type your reply.' });
    const first = !(cur.data.reply && cur.data.reply.text);
    await patchDoc(env, 'bookReviews/' + x.id, { reply: { text: x.reply.trim(), at: new Date(), by: u.email || u.uid }, updatedAt: new Date() });
    if (first && cur.data.email) await sendEmail(env, { to: cur.data.email, subject: 'We replied to your review of ' + cur.data.bookTitle, html: emailShell('Thank you for your review', `<p>Dear ${esc(cur.data.name)},</p><p>The UbongRich Foundation replied to your review of <b>${esc(cur.data.bookTitle)}</b>:</p><blockquote style="border-left:4px solid #F58220;margin:0;padding:6px 12px">${esc(x.reply.trim())}</blockquote>`), text: 'We replied to your review: ' + x.reply.trim() }).catch(() => {});
  } else if (x.action === 'unreply') await patchDoc(env, 'bookReviews/' + x.id, { reply: null, updatedAt: new Date() });
  else await patchDoc(env, 'bookReviews/' + x.id, { status: x.action === 'show' ? 'visible' : 'hidden', updatedAt: new Date() });
  revCache = { t: 0, v: null };
  await audit(env, u, 'book_review_' + x.action, x.id, '');
  return { ok: true };
}
// ---------- hard copy delivery tracking. Each hard copy order gets a tracking number (UR-XXXX-XXXX) that the buyer
// can look up on the website (#track). Staff move it through the stages and can add a rider or courier.
const TRK_RE = /^UR-[0-9A-Z]{4}-[0-9A-Z]{4}$/;
const TRK_STAGES = ['confirmed', 'preparing', 'shipped', 'in_transit', 'out_for_delivery', 'delivered'];
const TRK_ALL = [...TRK_STAGES, 'delayed', 'cancelled'];
const TRK_LABEL = { confirmed: 'Order confirmed', preparing: 'Packing your book', shipped: 'Handed to delivery', in_transit: 'On the way', out_for_delivery: 'Out for delivery', delivered: 'Delivered', delayed: 'Delivery delayed', cancelled: 'Order cancelled' };
const TRK_STATUS = { confirmed: null, preparing: 'processing', shipped: 'shipped', in_transit: 'shipped', out_for_delivery: 'shipped', delivered: 'delivered', delayed: null, cancelled: 'cancelled' };
const trkLink = (env, no) => (env.SITE_URL || '').replace(/\/$/, '') + '/#track/' + no;
const addWorkDays = (d, n) => { const x = new Date(d); let k = 0; while (k < n) { x.setUTCDate(x.getUTCDate() + 1); const w = x.getUTCDay(); if (w !== 0 && w !== 6) k++; } return x; };
// Expected delivery window: Akwa Ibom 1-3 working days, rest of Nigeria 3-7, abroad 7-21. A date set by staff wins.
function trkEta(o) {
  const t = o.tracking || {};
  if (t.eta) return { exact: String(t.eta).slice(0, 10) };
  if (o.preorder && !(t.stage && t.stage !== 'confirmed')) return { preorder: true, release: o.releaseDate || null };
  const a = o.address || {}, ng = /^(nigeria|ng)$/i.test(String(a.country || '').trim()) || !a.country, local = ng && /akwa|uyo/i.test(String(a.state || '') + ' ' + String(a.city || ''));
  const [lo, hi] = Array.isArray(o.etaDays) && o.etaDays.length === 2 ? o.etaDays.map(Number) : local ? [1, 3] : ng ? [3, 7] : [7, 21];
  const from = o.paidAt || o.createdAt || new Date();
  return { from: addWorkDays(from, lo).toISOString().slice(0, 10), to: addWorkDays(from, hi).toISOString().slice(0, 10) };
}
const dLong = (s) => new Date(s + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
function trkEtaText(e) {
  if (!e) return '';
  if (e.exact) return 'Expected delivery: ' + dLong(e.exact) + '.';
  if (e.preorder) return e.release ? 'This is a pre-order. We will send it after ' + dLong(e.release) + ' and tell you the delivery date.' : 'This is a pre-order. We will send it as soon as copies are ready and tell you the delivery date.';
  return 'Expected delivery: between ' + dLong(e.from) + ' and ' + dLong(e.to) + '.';
}
async function bookTrackStart(env, o) {
  if (!o || o.format !== 'hard') return {};
  if (o.trackingNo) return { trackingNo: o.trackingNo, tracking: o.tracking };
  for (let i = 0; i < 5; i++) {
    const r = rnd(8).slice(0, 8), no = 'UR-' + r.slice(0, 4) + '-' + r.slice(4, 8);
    try { await createDoc(env, 'bookTracking', no, { orderId: o.orderId, createdAt: new Date() }); }
    catch (e) { if (e.code === 'exists') continue; console.error('tracking', e.message); return {}; }
    const tracking = { stage: 'confirmed', events: [{ stage: 'confirmed', at: new Date(), note: o.preorder ? 'Pre-order received. We will send your book as soon as copies are ready.' : o.pay === 'delivery' ? 'Order received. You pay when the book arrives.' : 'Payment received. Thank you!' }] };
    await patchDoc(env, 'bookOrders/' + o.orderId, { trackingNo: no, tracking, updatedAt: new Date() }).catch((e) => console.error('tracking', e.message));
    return { trackingNo: no, tracking };
  }
  return {};
}
async function bookTrack(req, env) {
  await rateLimit(env, req, 'trk', 30, 60);
  const no = String(new URL(req.url).searchParams.get('no') || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!TRK_RE.test(no)) throw new HttpError(400, 'Please enter a tracking number like UR-AB12-CD34.');
  const m = await getDoc(env, 'bookTracking/' + no);
  const cur = m && m.data.orderId ? await getDoc(env, 'bookOrders/' + m.data.orderId) : null;
  if (!cur) throw new HttpError(404, 'We could not find this tracking number. Please check it and try again.');
  const o = cur.data, t = o.tracking || { stage: 'confirmed', events: [] };
  const stage = o.status === 'cancelled' || o.status === 'refunded' ? 'cancelled' : t.stage || 'confirmed';
  const a = o.address || {};
  return {
    no, title: o.title, author: o.author || '', bookId: o.bookId, quantity: o.quantity, name: String(o.fullName || '').split(' ')[0],
    stage, delayed: !!t.delayed && stage !== 'delivered', stages: TRK_STAGES, labels: TRK_LABEL, preorder: !!o.preorder,
    events: (t.events || []).map((e) => ({ stage: e.stage, at: iso(e.at), note: e.note || '', place: e.place || '', kind: e.kind || 'stage' })).reverse(),
    place_now: t.place || null, etaWindow: t.etaWindow || null, from: 'UbongRich Foundation, Uyo', city: a.city || '', shipZone: o.shipZone || null,
    deliveredAt: stage === 'delivered' ? iso(((t.events || []).filter((e) => e.stage === 'delivered').pop() || {}).at) : null,
    eta: trkEta(o), place: [a.city, a.state, a.country].filter(Boolean).join(', '),
    rider: t.rider && t.rider.name ? { name: t.rider.name, phone: t.rider.phone || '', vehicle: t.rider.vehicle || 'bike', plate: t.rider.plate || '' } : null,
    courier: t.courier ? { name: t.courier, ref: t.waybill || '' } : null,
    payOnDelivery: o.pay === 'delivery' && o.paymentStatus !== 'paid_on_delivery' ? money(o.amountMinor, o.currency) : null,
    orderedAt: iso(o.createdAt), updatedAt: iso((t.events || []).length ? t.events[t.events.length - 1].at : o.updatedAt),
  };
}
async function adminBookTrack(req, env) {
  await rateLimit(env, req, 'adm', 60, 60);
  const u = await who(req, env, BOOK_STAFF);
  const body = await readJson(req), has = (k) => Object.prototype.hasOwnProperty.call(body, k);
  const x = check({ id: { req: 1, re: BOOK_RE }, stage: { in: TRK_ALL }, note: { max: 400 }, place: { max: 120 }, eta: { max: 10 }, etaWindow: { max: 40 }, riderName: { max: 80 }, riderPhone: { max: 30 }, vehicle: { in: ['bike', 'car', 'van', 'bus', 'walk'] }, plate: { max: 20 }, courier: { max: 80 }, waybill: { max: 80 }, action: { in: ['undo'] } }, body);
  if (x.eta && !/^\d{4}-\d{2}-\d{2}$/.test(x.eta)) throw new HttpError(422, 'Please check the highlighted fields.', { eta: 'Pick a date.' });
  if (x.riderPhone && !/^\+?[0-9][0-9 ()\-.]{5,22}$/.test(x.riderPhone)) throw new HttpError(422, 'Please check the highlighted fields.', { riderPhone: 'Enter a valid phone number.' });
  const cur = await getDoc(env, 'bookOrders/' + x.id);
  if (!cur) throw new HttpError(404, 'Order not found.');
  let o = cur.data;
  if (o.format !== 'hard') throw new HttpError(409, 'Only hard copy orders can be tracked.');
  if (o.pay !== 'delivery' && !['successful', 'free'].includes(o.paymentStatus)) throw new HttpError(409, 'This order is not paid yet.');
  if (!o.trackingNo) o = { ...o, ...(await bookTrackStart(env, o)) };
  if (!o.trackingNo) throw new HttpError(503, 'Could not create a tracking number. Please try again.');
  const t = { ...(o.tracking || { stage: 'confirmed', events: [] }) }, now = new Date(), by = u.email || u.uid;
  t.events = (t.events || []).slice(-60);
  if (has('eta')) t.eta = x.eta || null;
  if (has('etaWindow')) t.etaWindow = x.etaWindow || null;
  if (has('riderName')) t.rider = x.riderName ? { name: x.riderName, phone: x.riderPhone || '', vehicle: x.vehicle || 'bike', plate: x.plate || '' } : null;
  if (has('courier')) { t.courier = x.courier || null; t.waybill = x.waybill || null; }
  let moved = false, undone = null;
  if (x.action === 'undo') {
    if (t.events.length <= 1) throw new HttpError(409, 'There is no update to undo.');
    undone = t.events.pop();
    const last = [...t.events].reverse().find((e) => TRK_STAGES.includes(e.stage));
    t.stage = last ? last.stage : 'confirmed'; t.delayed = t.events.length ? t.events[t.events.length - 1].stage === 'delayed' : false;
    const lp = [...t.events].reverse().find((e) => e.place); t.place = lp ? lp.place : null;
  } else if ((x.stage && x.stage !== t.stage) || x.note || x.place) {
    moved = true;
    const st = x.stage || (t.delayed ? 'delayed' : t.stage || 'confirmed');
    t.events.push({ stage: st, at: now, note: x.note || '', place: x.place || '', by, kind: x.stage && x.stage !== t.stage ? 'stage' : 'update' });
    if (x.place) t.place = x.place;
    if (x.stage === 'delayed') t.delayed = true; else if (x.stage) { t.stage = x.stage; t.delayed = false; }
  }
  const up = { tracking: t, updatedAt: now };
  const ns = moved && x.stage && TRK_STATUS[x.stage];
  if (ns && ns !== o.status) { up.status = ns; up.history = (o.history || []).concat([{ status: ns, from: o.status, at: now, by, note: x.note || TRK_LABEL[x.stage] }]); }
  if (moved && x.stage === 'delivered' && o.pay === 'delivery') up.paymentStatus = 'paid_on_delivery';
  await patchDoc(env, 'bookOrders/' + x.id, up);
  if (up.status || up.paymentStatus) await bookCount(env, { ...o, ...up });
  if (moved && o.pushToken) { const st = x.stage || t.stage; await pushCustomer(env, 'bookOrders/' + x.id, o.pushToken, st === 'delivered' ? 'Your book has been delivered' : (x.stage ? TRK_LABEL[st] : 'Update on your book'), o.title + (x.place ? ' · Now at ' + x.place : '') + (x.note ? ' · ' + x.note : ''), o.trackingNo ? trkLink(env, o.trackingNo) : bookLink(env, x.id), 'ubong-order-' + x.id); }
  let email = 'skipped';
  if (moved && body.notify !== false && o.email) {
    const st = x.stage || t.stage, done = { ...o, ...up }, title = st === 'delivered' ? 'Your book has been delivered' : (x.stage ? TRK_LABEL[st] : 'Update on your book') + ': ' + o.title;
    const rider = t.rider && ['out_for_delivery', 'shipped', 'in_transit'].includes(st) ? `<p>Your delivery: <b>${esc(t.rider.name)}</b>${t.rider.phone ? ' (' + esc(t.rider.phone) + ')' : ''}</p>` : '';
    const att = up.paymentStatus === 'paid_on_delivery' ? await bookReceiptAttach(env, done) : undefined;
    email = await sendEmail(env, { attachments: att, to: o.email, subject: title + ' (' + o.trackingNo + ')', html: (att ? withReceiptNote : (h) => h)(emailShell(title, `<p>Dear ${esc(o.fullName)},</p><p>Update on your order of <b>${o.quantity} x ${esc(o.title)}</b>: <b>${esc(TRK_LABEL[st])}</b>.</p>${x.place ? '<p>Now at: <b>' + esc(x.place) + '</b></p>' : ''}${x.note ? '<p>' + esc(x.note) + '</p>' : ''}${rider}<p>${esc(st === 'delivered' ? 'Thank you for supporting the UbongRich Foundation. We would love to hear what you think of the book.' : trkEtaText(trkEta(done)) + (t.etaWindow ? ' Time: ' + t.etaWindow + '.' : ''))}</p><p><a href="${esc(trkLink(env, o.trackingNo))}" style="display:inline-block;background:#F58220;color:#111;padding:12px 20px;border-radius:30px;text-decoration:none;font-weight:700">Track your book</a></p><p>Tracking number: ${esc(o.trackingNo)}</p>`)), text: title + '. Track: ' + trkLink(env, o.trackingNo) }).catch(() => 'failed');
  }
  await audit(env, u, 'book_track_' + (x.action || x.stage || (x.place ? 'location' : 'details')), x.id, x.note || x.place || (undone ? 'undid ' + undone.stage : ''));
  return { ok: true, trackingNo: o.trackingNo, tracking: t, status: up.status || o.status, email, link: trkLink(env, o.trackingNo) };
}

async function bookVerify(req, env) {
  await rateLimit(env, req, 'verify', 30, 60);
  const ref = new URL(req.url).searchParams.get('reference') || '';
  if (!BOOK_RE.test(ref)) throw new HttpError(400, 'Invalid reference.');
  const cur = await getDoc(env, 'bookOrders/' + ref);
  if (!cur) throw new HttpError(404, 'We could not find this order.');
  let o = cur.data;
  if (o.paymentStatus === 'successful' || o.paymentStatus === 'free' || o.pay === 'delivery' || o.paymentStatus === 'refunded') return publicBook(o);
  const ps = await psVerify(env, ref);
  if (ps && ps.status === 'success') { o = await bookPaid(env, ref, ps); return publicBook(o); }
  if (ps && ps.status === 'failed') { await patchDoc(env, 'bookOrders/' + ref, { paymentStatus: 'failed', updatedAt: new Date() }, cur.updateTime).catch(() => {}); return { status: 'failed', paymentStatus: 'failed', reference: ref }; }
  if (['cancelled', 'abandoned'].includes(o.paymentStatus)) return { status: 'cancelled', paymentStatus: o.paymentStatus, reference: ref };
  return { status: 'awaiting_payment', paymentStatus: 'pending', reference: ref };
}
async function bookDownload(req, env) {
  await rateLimit(env, req, 'dl', 20, 60);
  const u = new URL(req.url), ref = u.searchParams.get('ref') || '', t = u.searchParams.get('t') || '';
  const page = (msg) => new Response(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Download</title><div style="font-family:Arial,sans-serif;max-width:520px;margin:15vh auto;padding:24px;border-radius:20px;background:#fff7ef;text-align:center"><h2>UbongRich Foundation</h2><p>${esc(msg)}</p><p><a href="/#books">Back to the book shop</a></p></div>`, { status: 404, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
  if (!BOOK_RE.test(ref) || !/^[0-9A-Z]{32}$/.test(t)) return page('This download link is not valid.');
  const cur = await getDoc(env, 'bookOrders/' + ref);
  const o = cur && cur.data;
  if (!o || (o.format !== 'soft' && o.format !== 'bundle') || !o.dlToken || !timingEq(o.dlToken, t) || !['successful', 'free'].includes(o.paymentStatus)) return page('This download link is not valid, or the order is not paid yet.');
  // One download per purchase. A browser resuming a broken download (Range request) may continue for 30 minutes,
  // and a phone's download manager may ask again within 2 minutes; anything after that is refused.
  const first = o.firstDlAt ? new Date(o.firstDlAt).getTime() : 0, since = Date.now() - first, resume = /^bytes=\d+-/.test(req.headers.get('range') || '');
  if (first && !((resume && since < 30 * 60e3) || since < 2 * 60e3) || (o.downloads || 0) >= 6) return page('This e-book has already been downloaded. Each purchase includes one download. If your download did not finish, please contact us with your reference ' + ref + ' and we will help you.');
  const f = await getDoc(env, 'bookFiles/' + o.bookId);
  if (!f || (!f.data.url && !f.data.uploadId)) return page('The e-book file is being prepared. We have been told and will email it to you soon.');
  await patchDoc(env, 'bookOrders/' + ref, { downloads: (o.downloads || 0) + 1, lastDownloadAt: new Date(), ...(first ? {} : { firstDlAt: new Date() }) }).catch(() => {});
  return ebookFileResponse(env, o, f);
}
function ebookFileResponse(env, o, f) {
  const url = f.data.url, up = f.data.uploadId;
  if (up) {
    const fname = (String(o.title || 'e-book').replace(/[^\w ()-]/g, '').trim().slice(0, 80) || 'e-book') + '.' + (FILE_TYPES[f.data.type] || 'pdf');
    return new Response(streamChunks(env, { ...f.data, bookId: o.bookId }), { status: 200, headers: { 'content-type': f.data.type || 'application/pdf', 'content-length': String(f.data.size), 'content-disposition': `attachment; filename="${fname}"`, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' } });
  }
  return new Response(null, { status: 302, headers: { location: url, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
}
// E-book files uploaded straight from the admin are kept private in Firestore bookFileChunks, in pieces of up to 720 KB.
const UP_ID = /^[0-9A-Z]{16}$/, CHUNK = 720000, MAX_FILE = 20 * 1024 * 1024;
const FILE_TYPES = { 'application/pdf': 'pdf', 'application/epub+zip': 'epub' };
// Checks the file's first bytes (its "magic number"), so a renamed program or web page cannot pass as an e-book.
function fileSignatureOk(type, b64) {
  let head = '';
  try { head = atob(String(b64 || '').slice(0, 96)); } catch { return false; }
  if (type === 'application/pdf') return head.slice(0, 5) === '%PDF-';
  if (type === 'application/epub+zip') return head.slice(0, 4) === 'PK\x03\x04'; // EPUB is a ZIP container
  return false;
}
async function adminBookChunk(req, env) {
  await rateLimit(env, req, 'upl', 120, 60);
  await who(req, env, BOOK_STAFF);
  const b = await readJson(req, 1100000);
  const x = check({ bookId: { req: 1, re: BOOK_ID }, uploadId: { req: 1, re: UP_ID }, index: { req: 1, type: 'number', min: 0, max: 40 } }, b);
  if (typeof b.data !== 'string' || !b.data || b.data.length > Math.ceil(CHUNK / 3) * 4 || !/^[A-Za-z0-9+/]+=*$/.test(b.data)) throw new HttpError(422, 'This part of the file is not valid.');
  const id = `${x.bookId}_${x.uploadId}_${x.index}`;
  try { await createDoc(env, 'bookFileChunks', id, { bookId: x.bookId, uploadId: x.uploadId, index: x.index, data: b.data, createdAt: new Date() }); }
  catch (e) { if (e.code !== 'exists') throw e; }
  return { ok: true, index: x.index };
}
async function adminBookChunksDone(req, env, ctx) {
  await rateLimit(env, req, 'adm', 60, 60);
  const u = await who(req, env, BOOK_STAFF);
  const x = check({ bookId: { req: 1, re: BOOK_ID }, uploadId: { req: 1, re: UP_ID }, total: { req: 1, type: 'number', min: 1, max: 30 }, size: { req: 1, type: 'number', min: 1, max: MAX_FILE }, name: { req: 1, max: 120 }, type: { req: 1, in: Object.keys(FILE_TYPES) } }, await readJson(req));
  if (Math.ceil(x.size / CHUNK) !== x.total) throw new HttpError(422, 'The file size does not match its parts.');
  const first = await getDoc(env, `bookFileChunks/${x.bookId}_${x.uploadId}_0`);
  if (!first) throw new HttpError(409, 'Part 1 of the file is missing. Please upload it again.');
  if (!fileSignatureOk(x.type, first.data.data)) throw new HttpError(422, 'This file is not a real ' + FILE_TYPES[x.type].toUpperCase() + ' file. Please upload the original PDF or EPUB.');
  for (let i = 1; i < x.total; i++) if (!(await getDoc(env, `bookFileChunks/${x.bookId}_${x.uploadId}_${i}`))) throw new HttpError(409, 'Part ' + (i + 1) + ' of the file is missing. Please upload it again.');
  const prev = await getDoc(env, 'bookFiles/' + x.bookId);
  const rec = { url: null, uploadId: x.uploadId, total: x.total, size: x.size, name: x.name.replace(/[^\w .()-]/g, '_'), type: x.type, updatedAt: new Date(), by: u.email || u.uid };
  if (prev) await patchDoc(env, 'bookFiles/' + x.bookId, rec); else await createDoc(env, 'bookFiles', x.bookId, rec);
  const old = prev && prev.data.uploadId && prev.data.uploadId !== x.uploadId ? prev.data : null;
  if (old) ctx.waitUntil((async () => { for (let i = 0; i < (old.total || 0); i++) await deleteDoc(env, `bookFileChunks/${x.bookId}_${old.uploadId}_${i}`).catch(() => {}); })());
  await audit(env, u, 'book_file_uploaded', x.bookId, `${rec.name} (${Math.round(x.size / 1024)} KB)`);
  return { ok: true, hasFile: true, name: rec.name, size: x.size };
}
function streamChunks(env, f) {
  let i = 0;
  return new ReadableStream({
    async pull(c) {
      if (i >= f.total) { c.close(); return; }
      const d = await getDoc(env, `bookFileChunks/${f.bookId}_${f.uploadId}_${i++}`);
      if (!d) { c.error(new Error('missing part')); return; }
      const bin = atob(d.data.data), u8 = new Uint8Array(bin.length);
      for (let k = 0; k < bin.length; k++) u8[k] = bin.charCodeAt(k);
      c.enqueue(u8);
    },
  });
}
async function adminBookFile(req, env) {
  await rateLimit(env, req, 'adm', 60, 60);
  const u = await who(req, env, BOOK_STAFF);
  const x = check({ bookId: { req: 1, re: BOOK_ID }, url: { max: 1000, re: /^https:\/\/[^\s"'<>]+$/ } }, await readJson(req));
  const now = new Date();
  try { await createDoc(env, 'bookFiles', x.bookId, { url: x.url || null, updatedAt: now, by: u.email || u.uid }); }
  catch (e) { if (e.code !== 'exists') throw e; await patchDoc(env, 'bookFiles/' + x.bookId, { url: x.url || null, uploadId: null, updatedAt: now, by: u.email || u.uid }); }
  await audit(env, u, 'book_file_set', x.bookId, x.url ? 'link saved' : 'link removed');
  return { ok: true, hasFile: !!x.url };
}
async function adminBookStatus(req, env) {
  await rateLimit(env, req, 'adm', 60, 60);
  const u = await who(req, env, BOOK_STAFF);
  const x = check({ id: { req: 1, re: BOOK_RE }, status: { req: 1, in: BOOK_STATUS.filter((s) => s !== 'awaiting_payment') }, note: { max: 500 } }, await readJson(req));
  const cur = await getDoc(env, 'bookOrders/' + x.id);
  if (!cur) throw new HttpError(404, 'Order not found.');
  const o = cur.data;
  if (['paid', 'processing', 'shipped', 'delivered'].includes(x.status) && o.pay !== 'delivery' && !['successful', 'free'].includes(o.paymentStatus)) throw new HttpError(409, 'This order is not paid yet.');
  const hist = (o.history || []).concat([{ status: x.status, from: o.status, at: new Date(), by: u.email || u.uid, note: x.note || '' }]);
  const up = { status: x.status, history: hist, updatedAt: new Date() };
  if (x.status === 'delivered' && o.pay === 'delivery') up.paymentStatus = 'paid_on_delivery';
  const ts = { processing: 'preparing', shipped: 'shipped', delivered: 'delivered', cancelled: 'cancelled', refunded: 'cancelled' }[x.status];
  if (o.format === 'hard' && o.tracking && ts && ts !== o.tracking.stage) up.tracking = { ...o.tracking, stage: ts, delayed: false, events: (o.tracking.events || []).slice(-40).concat([{ stage: ts, at: new Date(), note: x.note || '', by: u.email || u.uid }]) };
  await patchDoc(env, 'bookOrders/' + x.id, up);
  await bookCount(env, { ...o, ...up });
  const pt = { paid: 'Payment confirmed', processing: 'We are preparing your book', shipped: 'Your book is on its way', delivered: 'Your book has been delivered', cancelled: 'Your book order was cancelled', refunded: 'Your book order was refunded' }[x.status];
  if (pt && o.pushToken) await pushCustomer(env, 'bookOrders/' + x.id, o.pushToken, pt, o.title + (x.note ? ': ' + x.note : '') + ' (' + x.id + ')', o.trackingNo ? trkLink(env, o.trackingNo) : bookLink(env, x.id), 'ubong-order-' + x.id);
  if (['shipped', 'delivered'].includes(x.status) && o.format === 'hard') {
    const t = x.status === 'shipped' ? 'Your book is on its way' : 'Your book has been delivered';
    const att = up.paymentStatus === 'paid_on_delivery' ? await bookReceiptAttach(env, { ...o, ...up }) : undefined;
    await sendEmail(env, { attachments: att, to: o.email, subject: t + ' (' + x.id + ')', html: (att ? withReceiptNote : (h) => h)(emailShell(t, `<p>Dear ${esc(o.fullName)},</p><p>${x.status === 'shipped' ? 'We have sent' : 'We have delivered'} <b>${o.quantity} x ${esc(o.title)}</b>.${x.note ? ' ' + esc(x.note) : ''}</p><p>Thank you for supporting the UbongRich Foundation.</p>${o.trackingNo ? `<p><a href="${esc(trkLink(env, o.trackingNo))}">Track your book</a> (tracking number ${esc(o.trackingNo)})</p>` : ''}<p>Order reference: ${esc(x.id)}</p>`)), text: t + '. Reference ' + x.id });
  }
  await audit(env, u, 'book_order_' + x.status, x.id, x.note);
  return { ok: true, status: x.status };
}
async function adminBookResend(req, env) {
  await rateLimit(env, req, 'adm', 30, 60);
  const u = await who(req, env, BOOK_STAFF);
  const x = check({ id: { req: 1, re: BOOK_RE } }, await readJson(req));
  const cur = await getDoc(env, 'bookOrders/' + x.id);
  if (!cur) throw new HttpError(404, 'Order not found.');
  const o = cur.data;
  if (!['successful', 'free'].includes(o.paymentStatus) && o.pay !== 'delivery') throw new HttpError(409, 'This order is not paid yet.');
  let up = {};
  if (o.format === 'soft' || o.format === 'bundle') up = { dlToken: rnd(20), downloads: 0, firstDlAt: null, updatedAt: new Date() };
  if (o.format === 'audio') up = { dlToken: rnd(20), updatedAt: new Date() }; // a fresh key: the old listening link stops working
  if (Object.keys(up).length) await patchDoc(env, 'bookOrders/' + x.id, up);
  const st = await bookEmail(env, { ...o, ...up });
  await audit(env, u, 'book_email_resent', x.id, st);
  return { ok: true, email: st, why: st === 'sent' ? '' : LIB.lastEmailError, downloadUrl: up.dlToken ? (o.format === 'audio' ? siteBase(env) + listenPath(x.id, up.dlToken) : dlLink(env, x.id, up.dlToken)) : null };
}

// ---- Public site content and uploaded pictures, served by Cloudflare so visitors never download them from Firebase.
// Content: kept in memory for 30 seconds; after that only the tiny "pubver" stamp is read, and the rest again only when it changed.
// Pictures: stored once per Cloudflare location, sent with a one-year browser cache (an uploaded picture never changes its id).
const PUB_TTL = 30e3, MEDIA_MAX = 16e6;
let PUB_MEM = null, PUB_P = null, MEDIA_BYTES = 0;
const MEDIA_MEM = new Map();
const rtBase = (env) => env.FIREBASE_DATABASE_URL.replace(/\/$/, '');
async function rtPublic(env, p) {
  const r = await fetch(rtBase(env) + '/' + p + '.json');
  if (!r.ok) throw new HttpError(502, 'The site content could not be loaded.');
  return r.json();
}
async function pubLoad(env) {
  const v = await rtPublic(env, 'pubver');
  if (PUB_MEM && v != null && PUB_MEM.v === v) { PUB_MEM.at = Date.now(); return PUB_MEM; }
  const [site, stories, impact] = await Promise.all([rtPublic(env, 'site'), rtPublic(env, 'stories'), rtPublic(env, 'impact/stats')]);
  const body = JSON.stringify({ v, site: site || {}, stories: stories || {}, impact: impact || null });
  const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body)))].slice(0, 12).map((x) => x.toString(16).padStart(2, '0')).join('');
  return (PUB_MEM = { v, body, tag: '"' + h + '"', at: Date.now() });
}
async function publicContent(req, env) {
  if (!env.FIREBASE_DATABASE_URL) throw new HttpError(503, 'The site content is not set up yet.');
  let c = PUB_MEM && Date.now() - PUB_MEM.at < PUB_TTL ? PUB_MEM : null;
  if (!c) { PUB_P = PUB_P || pubLoad(env).finally(() => { PUB_P = null; }); c = await PUB_P; }
  const extra = { etag: c.tag, 'cache-control': 'public, max-age=30' };
  if ((req.headers.get('if-none-match') || '') === c.tag) return new Response(null, { status: 304, headers: headers(req, env, extra) });
  return new Response(c.body, { headers: headers(req, env, { 'content-type': 'application/json; charset=utf-8', ...extra }) });
}
function mediaRes(req, env, type, bytes) {
  return new Response(bytes, { headers: headers(req, env, { 'content-type': type, 'cache-control': 'public, max-age=31536000, immutable', 'x-media': 'ok' }) });
}
// Smaller copies of a picture: /api/media/<id>?w=480 gives a WebP no wider than 480 pixels, made once by Cloudflare Images
// (binding IMAGES), kept in R2 at v/<id>-<w> and cached for a year. If anything fails, the original picture is sent instead.
const MEDIA_W = [160, 320, 480, 640, 960, 1280];
async function mediaGet(req, env, ctx, id) {
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(id) || !env.FIREBASE_DATABASE_URL) return new Response('Not found', { status: 404, headers: headers(req, env, { 'x-media': 'none', 'cache-control': 'public, max-age=60' }) });
  const w = Number(new URL(req.url).searchParams.get('w')) || 0;
  if (w && MEDIA_W.includes(w) && env.IMAGES) { const v = await mediaSmall(req, env, ctx, id, w); if (v) return v; }
  return mediaOrig(req, env, ctx, id);
}
async function mediaSmall(req, env, ctx, id, w) {
  const vid = id + '-' + w, cache = typeof caches !== 'undefined' && caches.default ? caches.default : null, key = 'https://media.cache.internal/v/' + vid;
  const m = MEDIA_MEM.get('v/' + vid);
  if (m) return mediaRes(req, env, m.type, m.bytes);
  let type = '', bytes = null;
  if (cache) { try { const hit = await cache.match(key); if (hit) { type = hit.headers.get('content-type') || ''; bytes = new Uint8Array(await hit.arrayBuffer()); } } catch {} }
  if (!bytes && env.MEDIA) { try { const o = await env.MEDIA.get('v/' + vid); if (o) { type = (o.httpMetadata && o.httpMetadata.contentType) || 'image/webp'; bytes = new Uint8Array(await o.arrayBuffer()); } } catch (e) { console.error('r2 variant get', e.message); } }
  if (!bytes) {
    const orig = await mediaOrig(req, env, ctx, id);
    if (!orig.ok) return orig;
    const otype = orig.headers.get('content-type') || '', obytes = new Uint8Array(await orig.arrayBuffer());
    if (!/^image\/(jpeg|png|webp)$/.test(otype)) return mediaRes(req, env, otype, obytes); // GIFs keep their movement
    try {
      const r = await env.IMAGES.input(new Response(obytes.slice()).body).transform({ width: w, fit: 'scale-down' }).output({ format: 'image/webp', quality: 80 });
      const out = new Uint8Array(await r.response().arrayBuffer());
      if (out.length && out.length < obytes.length) { type = 'image/webp'; bytes = out; } else { type = otype; bytes = obytes; }
    } catch (e) { console.error('image resize', e.message); return mediaRes(req, env, otype, obytes); }
    if (env.MEDIA) ctx.waitUntil(env.MEDIA.put('v/' + vid, bytes.slice(), { httpMetadata: { contentType: type, cacheControl: 'public, max-age=31536000, immutable' } }).catch((e) => console.error('r2 variant put', e.message)));
  }
  if (cache) ctx.waitUntil(cache.put(key, new Response(bytes.slice(), { headers: { 'content-type': type, 'cache-control': 'public, max-age=31536000, immutable' } })).catch(() => {}));
  if (bytes.length < MEDIA_MAX / 8) {
    MEDIA_MEM.set('v/' + vid, { type, bytes }); MEDIA_BYTES += bytes.length;
    for (const [k, v] of MEDIA_MEM) { if (MEDIA_BYTES <= MEDIA_MAX) break; MEDIA_MEM.delete(k); MEDIA_BYTES -= v.bytes.length; }
  }
  return mediaRes(req, env, type, bytes);
}
async function mediaOrig(req, env, ctx, id) {
  const m = MEDIA_MEM.get(id);
  if (m) { MEDIA_MEM.delete(id); MEDIA_MEM.set(id, m); return mediaRes(req, env, m.type, m.bytes); }
  const cache = typeof caches !== 'undefined' && caches.default ? caches.default : null, key = 'https://media.cache.internal/' + id;
  let type = '', bytes = null;
  if (cache) { try { const hit = await cache.match(key); if (hit) { type = hit.headers.get('content-type') || ''; bytes = new Uint8Array(await hit.arrayBuffer()); } } catch {} }
  if (!bytes && env.MEDIA) { try { const o = await env.MEDIA.get('media/' + id); if (o) { type = (o.httpMetadata && o.httpMetadata.contentType) || 'image/jpeg'; bytes = new Uint8Array(await o.arrayBuffer()); if (cache) ctx.waitUntil(cache.put(key, new Response(bytes.slice(), { headers: { 'content-type': type, 'cache-control': 'public, max-age=31536000, immutable' } })).catch(() => {})); } } catch (e) { console.error('r2 get', e.message); } }
  if (!bytes) {
    const d = await rtPublic(env, 'media/' + id + '/data');
    const x = typeof d === 'string' ? /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(d) : null;
    if (!x) return new Response('Not found', { status: 404, headers: headers(req, env, { 'x-media': 'none', 'cache-control': 'public, max-age=60' }) });
    type = x[1]; const bin = atob(x[2]); bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    if (cache) ctx.waitUntil(cache.put(key, new Response(bytes.slice(), { headers: { 'content-type': type, 'cache-control': 'public, max-age=31536000, immutable' } })).catch(() => {}));
    // An older picture still kept in Firebase is copied into Cloudflare R2 the first time it is viewed (the Firebase copy is kept).
    if (env.MEDIA) ctx.waitUntil(env.MEDIA.put('media/' + id, bytes.slice(), { httpMetadata: { contentType: type, cacheControl: 'public, max-age=31536000, immutable' } }).catch((e) => console.error('r2 copy', e.message)));
  }
  if (bytes.length < MEDIA_MAX / 4) {
    MEDIA_MEM.set(id, { type, bytes }); MEDIA_BYTES += bytes.length;
    for (const [k, v] of MEDIA_MEM) { if (MEDIA_BYTES <= MEDIA_MAX) break; MEDIA_MEM.delete(k); MEDIA_BYTES -= v.bytes.length; }
  }
  return mediaRes(req, env, type, bytes);
}

// Admin picture upload into Cloudflare R2 (binding MEDIA). Same permission as writing pictures in the Realtime Database:
// the person must be listed in admins/<uid>. A small record (no picture data) is kept at media/<id> so the id stays the same everywhere.
async function adminMediaUpload(req, env) {
  await rateLimit(env, req, 'upl', 120, 60);
  if (!env.MEDIA) throw new HttpError(501, 'Cloudflare R2 is not connected yet, so pictures are saved in Firebase.');
  const m = /^Bearer (.+)$/.exec(req.headers.get('authorization') || '');
  if (!m) throw new HttpError(401, 'Please sign in.');
  const u = await verifyIdToken(env, m[1]);
  sessionRules(env, u);
  if (!(await rtdbAdmin(env, u.uid))) throw new HttpError(403, 'You do not have permission to do this.');
  const b = await readJson(req, 1100000);
  const x = typeof b.data === 'string' && b.data.length < 1000000 ? /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(b.data) : null;
  if (!x) throw new HttpError(422, 'This picture could not be read. Use a JPEG, PNG, WebP or GIF picture.');
  const bin = atob(x[2]), bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const id = 'r' + rnd(12).slice(0, 19), name = String(b.name || '').slice(0, 100);
  await env.MEDIA.put('media/' + id, bytes, { httpMetadata: { contentType: x[1], cacheControl: 'public, max-age=31536000, immutable' }, customMetadata: { name, by: u.uid } });
  const w = await fetch(rtBase(env) + '/media/' + id + '.json', { method: 'PUT', headers: { authorization: 'Bearer ' + (await gToken(env)), 'content-type': 'application/json' }, body: JSON.stringify({ r2: true, type: x[1], size: bytes.length, name, createdAt: Date.now() }) });
  if (!w.ok) console.error('media record', w.status);
  return { ok: true, id, stored: 'r2' };
}

// ================= Volunteer shifts =================
// The team lists shifts in the admin (Realtime Database site/volunteer, served with the site content). Visitors book a
// place through the Worker; bookings live in Firestore "volunteers" (never readable by the browser) and the number of
// places taken per shift in "volunteerShifts/<id>".
async function siteData(env) {
  let c = PUB_MEM && Date.now() - PUB_MEM.at < PUB_TTL ? PUB_MEM : null;
  if (!c) { PUB_P = PUB_P || pubLoad(env).finally(() => { PUB_P = null; }); c = await PUB_P; }
  if (!c.parsed) c.parsed = JSON.parse(c.body);
  return c.parsed.site || {};
}
const SHIFT_ID = /^[A-Za-z0-9_-]{1,40}$/;
let VOL_MEM = { at: 0, counts: null };
async function volCounts(env, fresh) {
  if (!fresh && VOL_MEM.counts && Date.now() - VOL_MEM.at < 30e3) return VOL_MEM.counts;
  const counts = {}; let next = null, n = 0;
  do { const r = await listDocs(env, 'volunteerShifts', next); r.docs.forEach((d) => { counts[d.id] = Math.max(0, Number(d.data.booked) || 0); }); next = r.next; } while (next && ++n < 3);
  VOL_MEM = { at: Date.now(), counts };
  return counts;
}
const lagosDate = () => new Date(Date.now() + 3600e3).toISOString().slice(0, 10);
function icsFor(sh, id) {
  const z = (d, t) => { const x = new Date(d + 'T' + (/^\d{2}:\d{2}$/.test(t || '') ? t : '09:00') + ':00+01:00'); return x.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''); };
  const e = (s) => String(s || '').replace(/[\\,;]/g, (m) => '\\' + m).replace(/\r?\n/g, '\\n');
  const end = sh.end && sh.end > (sh.start || '') ? sh.end : null;
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//UbongRich Foundation//Volunteer//EN', 'BEGIN:VEVENT', 'UID:' + id + '@ubongrichfoundation', 'DTSTAMP:' + z(lagosDate(), '00:00'),
    'DTSTART:' + z(sh.date, sh.start), 'DTEND:' + (end ? z(sh.date, end) : z(sh.date, String((parseInt(sh.start || '09', 10) + 3) % 24).padStart(2, '0') + ':00')),
    'SUMMARY:' + e('Volunteering: ' + sh.title), 'LOCATION:' + e(sh.place), 'DESCRIPTION:' + e((sh.role ? 'Role: ' + sh.role + '. ' : '') + (sh.notes || '') + ' UbongRich Foundation'), 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
}
const VOL = { shiftId: { req: 1, re: SHIFT_ID }, fullName: { req: 1, min: 2, max: 120 }, email: DONOR.email, phone: { req: 1, max: 24, re: /^\+?[0-9][0-9 ()\-.]{5,22}$/ }, skills: { max: 300 }, note: { max: 500 } };
async function volunteerBook(req, env) {
  await rateLimit(env, req, 'vol', 6, 600);
  const b = await readJson(req, 4000);
  if (b.website) throw new HttpError(400, 'Invalid request.');
  const x = check(VOL, b); x.email = x.email.toLowerCase();
  const v = (await siteData(env)).volunteer || {}, sh = v.shifts && v.shifts[x.shiftId];
  if (!sh || sh.closed || v.active === false) throw new HttpError(404, 'This volunteer shift is no longer open.');
  if (!sh.date || sh.date < lagosDate()) throw new HttpError(409, 'This shift has already taken place.');
  const slots = Math.max(1, Number(sh.slots) || 1), id = x.shiftId + '_' + hex(await sha256('vol:' + x.email)).slice(0, 16);
  if (await getDoc(env, 'volunteers/' + id)) throw new HttpError(409, 'You have already booked a place on this shift. We look forward to seeing you!');
  let ok = false;
  for (let i = 0; i < 5 && !ok; i++) {
    const cur = await getDoc(env, 'volunteerShifts/' + x.shiftId), booked = cur ? Number(cur.data.booked) || 0 : 0;
    if (booked >= slots) throw new HttpError(409, 'Sorry, this shift is full. Please choose another one.');
    try {
      if (cur) await patchDoc(env, 'volunteerShifts/' + x.shiftId, { booked: booked + 1, updatedAt: new Date() }, cur.updateTime);
      else await createDoc(env, 'volunteerShifts', x.shiftId, { booked: 1, title: String(sh.title || '').slice(0, 120), date: sh.date, updatedAt: new Date() });
      ok = true;
    } catch (e) { if (e.code !== 'conflict' && e.code !== 'exists') throw e; }
  }
  if (!ok) throw new HttpError(409, 'Many people are booking right now. Please try again.');
  const doc = { bookingId: id, shiftId: x.shiftId, shiftTitle: String(sh.title || '').slice(0, 120), shiftDate: sh.date, fullName: x.fullName, email: x.email, phone: x.phone, skills: x.skills || null, note: x.note || null, status: 'booked', createdAt: new Date() };
  try { await createDoc(env, 'volunteers', id, doc); }
  catch (e) { await commitIncrements(env, 'volunteerShifts/' + x.shiftId, { incr: { booked: -1 } }).catch(() => {}); if (e.code === 'exists') throw new HttpError(409, 'You have already booked a place on this shift.'); throw e; }
  VOL_MEM.at = 0;
  const when = `${longDate(sh.date + 'T12:00:00Z')}${sh.start ? ', ' + sh.start + (sh.end ? ' to ' + sh.end : '') : ''}`;
  const ics = icsFor(sh, id);
  await sendEmail(env, { to: x.email, subject: 'You are booked: ' + sh.title, html: emailShell('Thank you for volunteering', `<p>Dear ${esc(x.fullName)},</p><p>Your place is booked. Thank you for giving your time to people who are too often forgotten.</p><p><b>${esc(sh.title)}</b><br>${esc(when)}<br>${esc(sh.place || '')}${sh.role ? '<br>Role: ' + esc(sh.role) : ''}</p>${sh.notes ? '<p>' + esc(sh.notes) + '</p>' : ''}<p>The calendar invitation is attached. If you can no longer come, please reply to this email so someone else can take your place.</p>`), text: 'You are booked: ' + sh.title + ', ' + when, attachments: [{ filename: 'volunteer-shift.ics', content: btoa(unescape(encodeURIComponent(ics))) }] }).catch(() => {});
  await notifyFoundation(env, 'New volunteer: ' + sh.title, `<p>${esc(x.fullName)} (${esc(x.email)}, ${esc(x.phone)}) booked <b>${esc(sh.title)}</b> on ${esc(when)}.</p>${x.skills ? '<p>Skills: ' + esc(x.skills) + '</p>' : ''}`).catch(() => {});
  return { ok: true, booking: id, title: sh.title, when, place: sh.place || '' };
}
async function adminVolunteers(req, env) {
  await who(req, env, EDIT_ROLES.concat(['viewer']));
  const sid = new URL(req.url).searchParams.get('shift') || '';
  if (sid && !SHIFT_ID.test(sid)) throw new HttpError(400, 'Invalid request.');
  const list = sid ? (await listWhere(env, 'volunteers', 'shiftId', sid, 300)).map((d) => d.data) : (await listDocs(env, 'volunteers')).docs.map((d) => d.data);
  return { counts: await volCounts(env, true), bookings: list.map((d) => ({ ...d, createdAt: iso(d.createdAt) })).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))) };
}
async function adminVolunteerStatus(req, env) {
  const u = await who(req, env, EDIT_ROLES);
  const x = check({ id: { req: 1, re: /^[A-Za-z0-9_-]{1,60}$/ }, status: { req: 1, in: ['booked', 'confirmed', 'attended', 'no_show', 'cancelled'] } }, await readJson(req));
  const cur = await getDoc(env, 'volunteers/' + x.id);
  if (!cur) throw new HttpError(404, 'Booking not found.');
  const was = cur.data.status, gone = (s) => s === 'cancelled';
  await patchDoc(env, 'volunteers/' + x.id, { status: x.status, updatedAt: new Date() }, cur.updateTime);
  if (gone(x.status) !== gone(was)) await commitIncrements(env, 'volunteerShifts/' + cur.data.shiftId, { incr: { booked: gone(x.status) ? -1 : 1 } });
  VOL_MEM.at = 0;
  await audit(env, u, 'volunteer_' + x.status, x.id, cur.data.fullName);
  return { ok: true };
}

// ================= My books (the #listen page) =================
// A buyer signs in (Google or an email sign-in link from Firebase) with the email they paid with. The Worker checks the
// sign-in token and lists only that verified email's e-books and audiobooks (gifts: the friend's email). Audiobooks play
// on the site and chapters can be saved as files; e-books download through a 10-minute link, at most 10 times per order.
const LIB_STATUS = ['successful', 'free'];
const libOwns = (o, email) => (o.gift && o.gift.email ? o.gift.email === email : o.email === email);
const libOk = (o) => o && o.format !== 'hard' && LIB_STATUS.includes(o.paymentStatus) && o.dlToken && !['cancelled', 'refunded'].includes(o.status);
async function libraryMe(req, env) {
  await rateLimit(env, req, 'lib', 20, 60);
  const u = await donorFromToken(req, env);
  const [mine, gifts] = await Promise.all([listWhere(env, 'bookOrders', 'email', u.email, 100), listWhere(env, 'bookOrders', 'gift.email', u.email, 50)]);
  const seen = new Set(), items = [];
  for (const o of mine.concat(gifts).map((d) => d.data)) {
    if (!libOk(o) || !libOwns(o, u.email) || seen.has(o.orderId)) continue;
    seen.add(o.orderId);
    items.push({ ref: o.orderId, t: o.dlToken, bookId: o.bookId, title: o.title, author: o.author || '', narr: o.narr || '', format: o.format, ebook: o.format === 'soft' || o.format === 'bundle', audio: o.format === 'audio' || o.format === 'bundle', gift: !!(o.gift && o.gift.email), from: o.gift && o.gift.email ? String(o.fullName || '').split(/\s+/)[0] : '', date: iso(o.paidAt || o.createdAt) });
  }
  await Promise.all(items.filter((x) => x.audio).map(async (x) => { x.narr = await liveNarr(env, x.bookId, x.narr); }));
  items.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  return { email: u.email, items };
}
async function libraryEbookLink(req, env) {
  await rateLimit(env, req, 'libdl', 10, 600);
  const u = await donorFromToken(req, env), b = await readJson(req, 300), ref = String(b.ref || '');
  if (!BOOK_RE.test(ref)) throw new HttpError(400, 'Invalid request.');
  const cur = await getDoc(env, 'bookOrders/' + ref), o = cur && cur.data;
  if (!libOk(o) || !libOwns(o, u.email) || (o.format !== 'soft' && o.format !== 'bundle')) throw new HttpError(404, 'This e-book is not in your books.');
  const n = Number(o.libDownloads) || 0;
  if (n >= 10) throw new HttpError(429, 'This e-book has been downloaded 10 times. Please contact us with your reference ' + ref + ' if you need it again.');
  const k = rnd(20);
  try { await patchDoc(env, 'bookOrders/' + ref, { libDlKey: k, libDlExp: Date.now() + 10 * 60e3, libDownloads: n + 1, lastDownloadAt: new Date() }, cur.updateTime); }
  catch (e) { if (e.code === 'conflict') throw new HttpError(409, 'Please try again.'); throw e; }
  return { url: '/api/library/ebook?ref=' + ref + '&k=' + k, left: 9 - n };
}
async function libraryEbook(req, env) {
  await rateLimit(env, req, 'dl', 20, 60);
  const q = new URL(req.url).searchParams, ref = q.get('ref') || '', k = q.get('k') || '';
  const page = (msg) => new Response(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Download</title><div style="font-family:Arial,sans-serif;max-width:520px;margin:15vh auto;padding:24px;border-radius:20px;background:#fff7ef;text-align:center"><h2>UbongRich Foundation</h2><p>${esc(msg)}</p><p><a href="/#listen">Back to My books</a></p></div>`, { status: 403, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
  if (!BOOK_RE.test(ref) || !/^[0-9A-Z]{32}$/.test(k)) return page('This download link is not valid.');
  const cur = await getDoc(env, 'bookOrders/' + ref), o = cur && cur.data;
  if (!libOk(o) || !o.libDlKey || !timingEq(o.libDlKey, k) || !(Number(o.libDlExp) > Date.now())) return page('This download link has expired. Please open My books and press Download again.');
  const f = await getDoc(env, 'bookFiles/' + o.bookId);
  if (!f || (!f.data.url && !f.data.uploadId)) return page('The e-book file is being prepared. Please try again later.');
  return ebookFileResponse(env, o, f);
}

// ================= My giving (Hope Partner page) =================
// A donor signs in with Google or an email link (Firebase Authentication). The Worker checks the sign-in token and
// shows only the gifts and book orders made with that verified email address.
async function donorFromToken(req, env) {
  const m = /^Bearer (.+)$/.exec(req.headers.get('authorization') || '');
  if (!m) throw new HttpError(401, 'Please sign in.');
  const u = await verifyIdToken(env, m[1]);
  if (!u.email || !u.emailVerified) throw new HttpError(403, 'Please sign in with a verified email address.');
  return { ...u, email: u.email.toLowerCase() };
}
async function partnerMe(req, env) {
  await rateLimit(env, req, 'partner', 20, 60);
  const u = await donorFromToken(req, env), sid = await supporterId(u.email);
  // listWhere gives { id, data, updateTime } for each document; the lists below need the data itself
  const [gifts, books, sup] = await Promise.all([listWhere(env, 'donations', 'supporterId', sid, 200).then((L) => L.map((d) => d.data)), listWhere(env, 'bookOrders', 'email', u.email, 100).then((L) => L.map((d) => d.data)), getDoc(env, 'supporters/' + sid)]);
  const paid = gifts.filter((d) => d.paymentStatus === 'successful').sort((a, b) => String(iso(b.verifiedAt || b.createdAt)).localeCompare(String(iso(a.verifiedAt || a.createdAt))));
  const totals = {}; paid.forEach((d) => { totals[d.currency] = (totals[d.currency] || 0) + (d.amountMinor || 0); });
  const first = paid.length ? iso(paid[paid.length - 1].verifiedAt || paid[paid.length - 1].createdAt) : null;
  const pledges = gifts.filter((d) => d.pledge && ['monthly', 'hope_partner'].includes(d.donationType)).map((d) => ({ amount: money(d.amountMinor, d.currency), type: DTYPE[d.donationType] || d.donationType, frequency: d.frequency || null, day: d.preferredDay || null, at: iso(d.createdAt) }));
  const projects = [...new Set(paid.map((d) => d.projectName).filter(Boolean))];
  return {
    email: u.email, name: (paid[0] && paid[0].fullName) || (sup && sup.data.fullName) || '', since: first,
    count: paid.length, totals: Object.entries(totals).map(([c, v]) => ({ currency: c, amount: money(v, c), minor: v })),
    months: [...new Set(paid.map((d) => String(iso(d.verifiedAt || d.createdAt)).slice(0, 7)))].length,
    gifts: paid.slice(0, 100).map((d) => ({ ref: d.paymentReference, receiptNumber: d.receiptNumber, amount: money(d.amountMinor, d.currency), minor: d.amountMinor || 0, currency: d.currency, date: iso(d.verifiedAt || d.paidAt), type: DTYPE[d.donationType] || d.donationType, project: d.projectName || null, projectId: d.projectId || null })),
    pledges, projects,
    books: books.filter(bookIsPaid).map((o) => ({ ref: o.orderId, title: o.title, format: BOOK_FMT[o.format] || o.format, amount: money(o.amountMinor, o.currency), date: iso(o.paidAt || o.createdAt), trackingNo: o.trackingNo || null })),
    updatesEmail: !!(sup && sup.data.updatesEmail),
  };
}
async function partnerPrefs(req, env) {
  await rateLimit(env, req, 'partner', 20, 60);
  const u = await donorFromToken(req, env), b = await readJson(req, 500);
  const sid = await supporterId(u.email), on = b.updatesEmail === true;
  await commitIncrements(env, 'supporters/' + sid, { set: { email: u.email, updatesEmail: on, updatesAt: new Date() } });
  return { ok: true, updatesEmail: on };
}

// ================= Story follow-ups =================
// After giving, a donor can "follow the story": their phone joins the FCM topic "followers" (and one per project).
// The team posts an update from the admin, and it reaches those phones, plus (if email is set up) donors who chose
// "email me updates" on their giving page.
const PROJ_TOPIC = (id) => 'proj_' + String(id).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
async function topicAdd(env, tok, topic) {
  const r = await fetch('https://iid.googleapis.com/iid/v1:batchAdd', { method: 'POST', headers: { authorization: 'Bearer ' + (await gToken(env)), access_token_auth: 'true', 'content-type': 'application/json' }, body: JSON.stringify({ to: '/topics/' + topic, registration_tokens: [tok] }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || (j.results && j.results[0] && j.results[0].error)) throw new HttpError(502, 'Could not switch on updates right now. Please try again.');
}
async function adminFollowInfo(req, env) {
  await who(req, env, EDIT_ROLES);
  const [d, emails] = await Promise.all([getDoc(env, 'followups/info'), countWhere(env, 'supporters', 'updatesEmail', true).catch(() => null)]);
  return { recent: (d && Array.isArray(d.data.recent) ? d.data.recent : []).slice(0, 15), emailFollowers: emails, emailReady: !!(env.RESEND_API_KEY && env.EMAIL_FROM), projects: activeProjects(await settings(env)).map((p) => ({ id: p.id, name: p.name })) };
}
async function adminFollowSend(req, env) {
  const me = await who(req, env, EDIT_ROLES);
  await rateLimit(env, req, 'followsend', 6, 600);
  const b = await readJson(req, 6000);
  const title = String(b.title || '').replace(/\s+/g, ' ').trim(), text = String(b.body || '').replace(/[ \t]+/g, ' ').trim(), page = String(b.page || 'impact'), proj = String(b.project || '');
  if (title.length < 2 || title.length > 65) throw new HttpError(400, 'Please write a title of 2 to 65 characters.');
  if (text.length < 2 || text.length > 600) throw new HttpError(400, 'Please write a message of 2 to 600 characters.');
  if (!['impact', 'stories', 'outreach', 'map', 'proof', 'partner', 'volunteer', ''].includes(page)) throw new HttpError(400, 'Please choose a page to open.');
  const projects = activeProjects(await settings(env)), p = proj ? projects.find((x) => x.id === proj) : null;
  if (proj && !p) throw new HttpError(400, 'Please choose a project from the list.');
  const link = siteBase(env) + '/?source=followup' + (page ? '#' + page : ''), tag = 'ubong-story';
  const r = await fetch(`https://fcm.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/messages:send`, { method: 'POST', headers: { authorization: 'Bearer ' + (await gToken(env)), 'content-type': 'application/json' }, body: JSON.stringify({ message: { topic: p ? PROJ_TOPIC(p.id) : 'followers', notification: { title, body: text.slice(0, 240) }, data: { link, tag }, webpush: { headers: { Urgency: 'normal', TTL: '604800' }, notification: { tag, renotify: true, icon: PUSH_ICON, badge: PUSH_BADGE }, fcm_options: { link } } } }) });
  const push = r.ok ? 'sent' : 'failed';
  if (!r.ok) console.error('followup push', r.status);
  let emailed = 0;
  if (b.email === true && env.RESEND_API_KEY && env.EMAIL_FROM) {
    const list = (await listWhere(env, 'supporters', 'updatesEmail', true, 100)).map((d) => d.data).filter((s) => s.email);
    const html = emailShell(title, `<p>${esc(text).replace(/\n/g, '<br>')}</p>${p ? '<p style="color:#808080">You are receiving this because you supported ' + esc(p.name) + '.</p>' : ''}<p><a href="${esc(link)}" style="display:inline-block;background:#F58220;color:#111;padding:12px 20px;border-radius:30px;text-decoration:none;font-weight:700">See the update</a></p><p style="font-size:12px;color:#808080">To stop these emails, open your giving page on our website and switch off "Email me updates".</p>`);
    for (const s of list) { if ((await sendEmail(env, { to: s.email, subject: title, html, text: title + '. ' + text + ' ' + link })) === 'sent') emailed++; }
  }
  const d = await getDoc(env, 'followups/info');
  const recent = [{ title, body: text.slice(0, 240), page, project: p ? p.name : 'Everyone who follows', push, emailed, at: new Date().toISOString(), by: me.email || me.uid || '' }].concat(d && Array.isArray(d.data.recent) ? d.data.recent : []).slice(0, 15);
  await commitIncrements(env, 'followups/info', { set: { recent }, incr: { sent: 1 } });
  await audit(env, me, 'story_followup_sent', title);
  if (push === 'failed' && !emailed) throw new HttpError(502, 'Google did not accept the notification. Please try again in a minute.');
  return { ok: true, push, emailed };
}


// ================= Audiobook =================
// Chapters are private files in R2 (audio/<bookId>/<chapterId>), listed in Firestore bookAudio/<bookId>.
// A buyer listens with the key from their order (ref + dlToken); one chapter can be a free sample for everyone.
const AUDIO_TYPES = { 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/ogg': 'ogg', 'audio/webm': 'webm' };
const CHAP_ID = /^[0-9A-Z]{8,20}$/, AUDIO_MAX = 95 * 1024 * 1024;
const audioKey = (bookId, cid) => 'audio/' + bookId + '/' + cid;
const AUD_MEM = new Map(), AUD_OK = new Map();
async function audioInfo(env, bookId, fresh) {
  const m = AUD_MEM.get(bookId);
  if (!fresh && m && Date.now() - m.at < 60e3) return m.v;
  const d = await getDoc(env, 'bookAudio/' + bookId);
  const v = d ? { chapters: Array.isArray(d.data.chapters) ? d.data.chapters : [], sample: d.data.sample || null, updateTime: d.updateTime } : { chapters: [], sample: null, updateTime: null };
  AUD_MEM.set(bookId, { at: Date.now(), v });
  return v;
}
// checks the first bytes, so only real audio files are kept
function audioSigOk(b) {
  const h = (i) => b[i], s = (a, n) => String.fromCharCode(...b.slice(a, a + n));
  if (s(0, 3) === 'ID3') return true; // MP3 with tags
  if (h(0) === 0xff && (h(1) & 0xe0) === 0xe0) return true; // MP3 or AAC frame
  if (s(4, 4) === 'ftyp') return true; // M4A / MP4
  if (s(0, 4) === 'OggS') return true;
  return h(0) === 0x1a && h(1) === 0x45 && h(2) === 0xdf && h(3) === 0xa3; // WebM
}
async function audioStream(req, env, key, cache, saveAs) {
  if (!env.MEDIA) throw new HttpError(503, 'Audio is not set up yet.');
  const head = await env.MEDIA.head(key);
  if (!head) throw new HttpError(404, 'This chapter is not available.');
  const size = head.size, m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get('range') || '');
  let start = 0, end = size - 1, part = false;
  if (m && (m[1] || m[2])) {
    if (m[1] === '') start = Math.max(0, size - Number(m[2])); else { start = Number(m[1]); if (m[2]) end = Math.min(size - 1, Number(m[2])); }
    if (start > end || start >= size) return new Response(null, { status: 416, headers: { 'content-range': 'bytes */' + size } });
    part = true;
  }
  const o = await env.MEDIA.get(key, part ? { range: { offset: start, length: end - start + 1 } } : {});
  if (!o) throw new HttpError(404, 'This chapter is not available.');
  // some phones (iPhone Safari) will not play the older 'audio/x-m4a' name, so M4A is always sent as audio/mp4
  const ct = String((head.httpMetadata && head.httpMetadata.contentType) || 'audio/mpeg').replace(/^audio\/x-m4a$/, 'audio/mp4');
  const hd = { 'content-type': ct, 'accept-ranges': 'bytes', 'content-length': String(end - start + 1), 'cache-control': cache, 'x-content-type-options': 'nosniff', 'content-disposition': saveAs ? `attachment; filename="${saveAs}"` : 'inline' };
  if (part) hd['content-range'] = `bytes ${start}-${end}/${size}`;
  return new Response(o.body, { status: part ? 206 : 200, headers: hd });
}
// the order behind a listening key; remembered for 10 minutes so a player's many small requests cost one database read
async function audioOrder(env, ref, t) {
  if (!BOOK_RE.test(ref) || !/^[0-9A-Z]{32}$/.test(t)) throw new HttpError(403, 'This listening link is not valid.');
  const k = ref + ':' + t, m = AUD_OK.get(k);
  if (m && Date.now() - m.at < 600e3) return m.o;
  const cur = await getDoc(env, 'bookOrders/' + ref), o = cur && cur.data;
  if (!o || (o.format !== 'audio' && o.format !== 'bundle') || !o.dlToken || !timingEq(o.dlToken, t) || !['successful', 'free'].includes(o.paymentStatus)) throw new HttpError(403, 'This listening link is not valid, or the order is not paid yet.');
  if (AUD_OK.size > 2000) AUD_OK.clear();
  AUD_OK.set(k, { at: Date.now(), o });
  return o;
}
async function audioList(req, env) {
  await rateLimit(env, req, 'audl', 30, 60);
  const u = new URL(req.url), o = await audioOrder(env, u.searchParams.get('ref') || '', u.searchParams.get('t') || '');
  const a = await audioInfo(env, o.bookId);
  const narr = await liveNarr(env, o.bookId, o.narr || '');
  return { title: o.title, author: o.author || '', narr, bookId: o.bookId, name: o.fullName, chapters: a.chapters.map((c) => ({ id: c.id, title: c.title, dur: c.dur || null })) };
}
async function audioPlay(req, env) {
  await rateLimit(env, req, 'aud', 240, 60);
  const u = new URL(req.url), o = await audioOrder(env, u.searchParams.get('ref') || '', u.searchParams.get('t') || ''), c = u.searchParams.get('c') || '';
  if (!CHAP_ID.test(c) || !(await audioInfo(env, o.bookId)).chapters.some((x) => x.id === c)) throw new HttpError(404, 'This chapter is not available.');
  // &dl=1: save the chapter as an MP3 (or M4A) file on the phone or computer, from the "My books" page
  const dl = u.searchParams.get('dl') === '1';
  let name = '';
  if (dl) { const ch = (await audioInfo(env, o.bookId)).chapters.find((x) => x.id === c) || {}; name = [o.title, ch.title].filter(Boolean).join(' - ').replace(/[^\w ()-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 100) + '.' + (AUDIO_TYPES[ch.type] || 'mp3'); }
  return audioStream(req, env, audioKey(o.bookId, c), 'private, max-age=3600', name);
}
async function audioSample(req, env) {
  await rateLimit(env, req, 'auds', 240, 60);
  const id = new URL(req.url).searchParams.get('book') || '';
  if (!BOOK_ID.test(id)) throw new HttpError(404, 'No sample.');
  const a = await audioInfo(env, id);
  if (!a.sample || !a.chapters.some((x) => x.id === a.sample)) throw new HttpError(404, 'No sample.');
  return audioStream(req, env, audioKey(id, a.sample), 'public, max-age=3600');
}
async function adminAudioList(req, env) {
  await who(req, env, BOOK_STAFF.concat(['viewer']));
  const x = check({ bookId: { req: 1, re: BOOK_ID } }, await readJson(req));
  const a = await audioInfo(env, x.bookId, true);
  return { chapters: a.chapters, sample: a.sample, ready: !!env.MEDIA, voices: ttsVoices(env) };
}
async function adminAudioUpload(req, env) {
  await rateLimit(env, req, 'audup', 30, 600);
  const u = await who(req, env, BOOK_STAFF);
  if (!env.MEDIA) throw new HttpError(503, 'Cloudflare R2 storage is not connected, so audio cannot be uploaded yet.');
  const q = new URL(req.url).searchParams, bookId = q.get('book') || '', type = String(req.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const title = String(q.get('title') || '').replace(/\s+/g, ' ').trim().slice(0, 120), dur = Math.max(0, Math.min(36000, Math.round(Number(q.get('dur')) || 0)));
  const len = Number(req.headers.get('content-length') || 0);
  if (!BOOK_ID.test(bookId)) throw new HttpError(400, 'Please choose a book.');
  if (!AUDIO_TYPES[type]) throw new HttpError(415, 'Please upload an MP3, M4A, AAC, OGG or WebM audio file.');
  if (!(len > 0) || len > AUDIO_MAX) throw new HttpError(413, 'Each chapter must be smaller than 95 MB. Please split long recordings into chapters.');
  if (!title) throw new HttpError(400, 'Please give the chapter a title.');
  const cid = rnd(10), key = audioKey(bookId, cid);
  await env.MEDIA.put(key, req.body, { httpMetadata: { contentType: type }, customMetadata: { by: u.uid, title } });
  const first = await env.MEDIA.get(key, { range: { offset: 0, length: 16 } });
  const bytes = first ? new Uint8Array(await first.arrayBuffer()) : new Uint8Array(0);
  if (bytes.length < 8 || !audioSigOk(bytes)) { await env.MEDIA.delete(key).catch(() => {}); throw new HttpError(415, 'This file does not look like an audio recording. Please export it as MP3 or M4A and try again.'); }
  return { ok: true, chapter: await audioAddChapter(env, u, bookId, key, { id: cid, title, dur: dur || null, type, size: len }) };
}
// adds a saved recording to the book's chapter list (retries if two people add at once; removes the file if it fails)
async function audioAddChapter(env, u, bookId, key, c) {
  for (let i = 0; i < 4; i++) {
    const a = await audioInfo(env, bookId, true), ch = { ...c, at: new Date().toISOString() };
    try {
      if (a.updateTime) await patchDoc(env, 'bookAudio/' + bookId, { chapters: a.chapters.concat([ch]), updatedAt: new Date() }, a.updateTime);
      else await createDoc(env, 'bookAudio', bookId, { chapters: [ch], sample: null, updatedAt: new Date() });
      AUD_MEM.delete(bookId);
      await audit(env, u, c.ai ? 'audiobook_chapter_voiced' : 'audiobook_chapter_added', bookId, c.title);
      return ch;
    } catch (e) { if (e.code !== 'conflict' && e.code !== 'exists') { await env.MEDIA.delete(key).catch(() => {}); throw e; } }
  }
  await env.MEDIA.delete(key).catch(() => {});
  throw new HttpError(409, 'Please try the upload again.');
}
// ---------- Audiobook from text (Dec 2026). A computer voice reads a chapter's text and the MP3 is saved as a chapter.
// Two services can be used; each needs its own key saved as a Worker secret (never in code):
//   Microsoft Azure Speech: AZURE_SPEECH_KEY and AZURE_SPEECH_REGION (has Nigerian English voices)
//   Google Cloud Text-to-Speech: GOOGLE_TTS_KEY (an API key limited to the Text-to-Speech API)
// The text is read in pieces of under 4,500 bytes (Google's limit is 5,000) and the MP3 pieces are joined.
const TTS_VOICES = [
  { id: 'az:en-NG-AbeoNeural', p: 'azure', lang: 'en-NG', label: 'Nigerian English, man (Abeo)' },
  { id: 'az:en-NG-EzinneNeural', p: 'azure', lang: 'en-NG', label: 'Nigerian English, woman (Ezinne)' },
  { id: 'az:en-GB-RyanNeural', p: 'azure', lang: 'en-GB', label: 'British English, man (Ryan)' },
  { id: 'az:en-GB-SoniaNeural', p: 'azure', lang: 'en-GB', label: 'British English, woman (Sonia)' },
  { id: 'az:en-US-AndrewNeural', p: 'azure', lang: 'en-US', label: 'American English, man (Andrew)' },
  { id: 'az:en-US-AvaNeural', p: 'azure', lang: 'en-US', label: 'American English, woman (Ava)' },
  { id: 'gg:en-GB-Neural2-B', p: 'google', lang: 'en-GB', label: 'British English, man (Google)' },
  { id: 'gg:en-GB-Neural2-C', p: 'google', lang: 'en-GB', label: 'British English, woman (Google)' },
  { id: 'gg:en-US-Neural2-J', p: 'google', lang: 'en-US', label: 'American English, man (Google)' },
  { id: 'gg:en-US-Neural2-F', p: 'google', lang: 'en-US', label: 'American English, woman (Google)' },
];
const TTS_MAX = 40000, TTS_PIECE = 4500, TTS_PREVIEW = 400;
const ttsReady = (env) => ({ azure: !!(env.AZURE_SPEECH_KEY && env.AZURE_SPEECH_REGION), google: !!env.GOOGLE_TTS_KEY });
const ttsVoices = (env) => { const r = ttsReady(env); return TTS_VOICES.filter((v) => r[v.p]).map((v) => ({ id: v.id, label: v.label })); };
const utf8Len = (s) => new TextEncoder().encode(s).length;
// splits at paragraph, then sentence, then word boundaries so no piece is over the byte limit
function ttsPieces(text, max = TTS_PIECE) {
  const out = []; let cur = '';
  const push = (s) => { if (s.trim()) out.push(s.trim()); };
  const add = (part, sep) => {
    if (utf8Len(part) > max) { const sub = sep === '\n\n' ? part.split(/(?<=[.!?…"”'’])\s+/) : part.split(/\s+/); if (sub.length > 1) { sub.forEach((x) => add(x, sep === '\n\n' ? ' ' : ' ')); return; } for (let i = 0; i < part.length; i += Math.floor(max / 4)) add(part.slice(i, i + Math.floor(max / 4)), ''); return; }
    const next = cur ? cur + sep + part : part;
    if (utf8Len(next) > max) { push(cur); cur = part; } else cur = next;
  };
  text.split(/\n\s*\n/).forEach((p) => add(p.replace(/\s*\n\s*/g, ' ').trim(), '\n\n'));
  push(cur);
  return out;
}
const xmlEsc = (s) => s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]);
async function ttsOne(env, v, text, rate) {
  const name = v.id.slice(3), pct = Math.round((rate - 1) * 100);
  let r;
  if (v.p === 'azure') {
    const ssml = `<speak version="1.0" xml:lang="${v.lang}" xmlns="http://www.w3.org/2001/10/synthesis"><voice name="${name}"><prosody rate="${pct >= 0 ? '+' : ''}${pct}%">${xmlEsc(text)}</prosody></voice></speak>`;
    r = await fetch(`https://${env.AZURE_SPEECH_REGION}.tts.speech.microsoft.com/cognitiveservices/v1`, { method: 'POST', headers: { 'Ocp-Apim-Subscription-Key': env.AZURE_SPEECH_KEY, 'content-type': 'application/ssml+xml', 'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3', 'user-agent': 'ubongrich-foundation' }, body: ssml });
    if (r.ok) return new Uint8Array(await r.arrayBuffer());
  } else {
    r = await fetch('https://texttospeech.googleapis.com/v1/text:synthesize', { method: 'POST', headers: { 'x-goog-api-key': env.GOOGLE_TTS_KEY, 'content-type': 'application/json' }, body: JSON.stringify({ input: { text }, voice: { languageCode: v.lang, name }, audioConfig: { audioEncoding: 'MP3', speakingRate: rate } }) });
    if (r.ok) { const j = await r.json(); const bin = atob(j.audioContent || ''); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
  }
  const msg = (await r.text().catch(() => '')).slice(0, 200);
  console.error('tts', v.p, r.status, msg);
  throw new HttpError(502, r.status === 401 || r.status === 403 ? 'The voice service did not accept our key. Please check the key saved for ' + (v.p === 'azure' ? 'Microsoft Azure Speech' : 'Google Text-to-Speech') + '.' : r.status === 429 ? 'The voice service is busy or the monthly allowance is used up. Please try again later.' : 'The voice service could not read this text. Please try again in a minute.');
}
async function adminAudioTts(req, env) {
  const u = await who(req, env, BOOK_STAFF);
  const b = await readJson(req, 200000), preview = b.preview === true;
  await rateLimit(env, req, preview ? 'ttsprev' : 'tts', preview ? 30 : 20, 600);
  const bookId = String(b.bookId || ''), v = TTS_VOICES.find((x) => x.id === b.voice), rate = Math.max(0.8, Math.min(1.2, Number(b.rate) || 1));
  if (!BOOK_ID.test(bookId)) throw new HttpError(400, 'Please choose a book.');
  if (!v || !ttsReady(env)[v.p]) throw new HttpError(400, 'Please choose a voice. If no voices are listed, the voice service key is not saved yet.');
  let text = String(b.text || '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').replace(/[ \t]+/g, ' ').trim();
  if (text.length < 2) throw new HttpError(400, 'Please paste the chapter text.');
  if (preview) {
    text = text.slice(0, TTS_PREVIEW).replace(/\s+\S*$/, '') || text.slice(0, TTS_PREVIEW);
    const mp3 = await ttsOne(env, v, text, rate);
    return new Response(mp3, { headers: headers(req, env, { 'content-type': 'audio/mpeg', 'cache-control': 'no-store' }) });
  }
  if (text.length > TTS_MAX) throw new HttpError(413, 'This chapter is too long for one go. Please split it into parts of up to 40,000 characters.');
  const title = String(b.title || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!title) throw new HttpError(400, 'Please give the chapter a title.');
  if (!env.MEDIA) throw new HttpError(503, 'Cloudflare R2 storage is not connected, so audio cannot be saved yet.');
  const book = await bookInfo(env, bookId);
  if (book.audioNarrator !== 'ai') throw new HttpError(422, 'Please first edit this book and set "Who reads the audiobook" to "An AI voice", so buyers are told the truth.');
  const pieces = ttsPieces(text), parts = new Array(pieces.length);
  for (let i = 0; i < pieces.length; i += 3) await Promise.all(pieces.slice(i, i + 3).map(async (p, k) => { parts[i + k] = await ttsOne(env, v, p, rate); }));
  const size = parts.reduce((n, p) => n + p.length, 0), all = new Uint8Array(size); let o = 0; for (const p of parts) { all.set(p, o); o += p.length; }
  if (!audioSigOk(all.slice(0, 16))) throw new HttpError(502, 'The voice service sent something that is not audio. Please try again.');
  const dur = Math.round(size * 8 / 48000) || null; // 48 kbit/s (Azure); Google's MP3 is close enough for a guide
  const cid = rnd(10), key = audioKey(bookId, cid);
  await env.MEDIA.put(key, all, { httpMetadata: { contentType: 'audio/mpeg' }, customMetadata: { by: u.uid, title, voice: v.id } });
  const ch = await audioAddChapter(env, u, bookId, key, { id: cid, title, dur, type: 'audio/mpeg', size, voice: v.id, ai: true });
  return { ok: true, chapter: ch, pieces: pieces.length };
}
// who reads it, said the same way on the book page, the listening page and the email
// who reads the audiobook, from the book as it is now in Admin > Books (an order keeps the line from the day it was bought,
// so a reader changed later would otherwise still show the old name); remembered for 1 minute per book
const NARR_C = new Map();
async function liveNarr(env, bookId, fallback) {
  if (!BOOK_ID.test(bookId || '') || !env.FIREBASE_DATABASE_URL) return fallback || '';
  const m = NARR_C.get(bookId);
  if (m && Date.now() - m.at < 60e3) return m.v || fallback || '';
  let v = '';
  try {
    const r = await fetch(env.FIREBASE_DATABASE_URL.replace(/\/$/, '') + '/site/books/items/' + bookId + '.json');
    const b = r.ok ? await r.json() : null;
    if (b && b.title) v = narratorLine(b);
  } catch (e) { console.error('narr', e.message); }
  if (NARR_C.size > 500) NARR_C.clear();
  NARR_C.set(bookId, { at: Date.now(), v });
  return v || fallback || '';
}
function narratorLine(book) {
  const a = String(book.author || '').trim();
  if (book.audioNarrator === 'ai') return 'Narrated by an AI voice';
  if (book.audioNarrator === 'clone') return 'AI narration in ' + (a ? a + '’s' : 'the author’s') + ' voice';
  if (book.audioNarrator === 'person' && String(book.audioReader || '').trim()) return 'Read by ' + String(book.audioReader).trim().slice(0, 80);
  return a ? 'Read by ' + a : 'Read by the author';
}
async function adminAudioSave(req, env) {
  const u = await who(req, env, BOOK_STAFF);
  const b = await readJson(req, 20000), bookId = String(b.bookId || '');
  if (!BOOK_ID.test(bookId) || !Array.isArray(b.chapters) || b.chapters.length > 200) throw new HttpError(400, 'Invalid request.');
  const a = await audioInfo(env, bookId, true), have = new Map(a.chapters.map((c) => [c.id, c])), keep = [];
  for (const c of b.chapters) {
    const old = c && have.get(String(c.id));
    if (!old || keep.some((k) => k.id === old.id)) continue;
    keep.push({ ...old, title: String(c.title || old.title).replace(/\s+/g, ' ').trim().slice(0, 120) || old.title });
  }
  const sample = keep.some((c) => c.id === b.sample) ? b.sample : null;
  if (a.updateTime) await patchDoc(env, 'bookAudio/' + bookId, { chapters: keep, sample, updatedAt: new Date() }, a.updateTime);
  else if (keep.length) throw new HttpError(409, 'Please refresh and try again.');
  AUD_MEM.delete(bookId);
  const gone = a.chapters.filter((c) => !keep.some((k) => k.id === c.id));
  if (env.MEDIA) for (const c of gone) await env.MEDIA.delete(audioKey(bookId, c.id)).catch((e) => console.error('audio delete', e.message));
  await audit(env, u, 'audiobook_saved', bookId, keep.length + ' chapters');
  return { ok: true, chapters: keep, sample };
}

// Email updates (worker/src/news.js): subscribers, sending and tracking.
const NEWS = makeNews({ who, json: null, headers, siteUrl, EDIT_ROLES, emailKey, place, rnd, notifyFoundation, audit, listWhere, rateLimit, readJson, HttpError, esc, sendEmail, timingEq, lastEmailError: () => LIB.lastEmailError });

// Community (worker/src/community.js): our own group chat. Reports and join requests alert the team by phone and
// Telegram only (no email, so the small daily email allowance stays free for book and donation emails).
const COMMUNITY = makeCommunity({ who, EDIT_ROLES, verifyIdToken, getDoc, rateLimit, readJson, HttpError, rnd, gToken, PUSH_ICON, PUSH_BADGE, sha256, hex, timingEq,
  alertTeam: (env, title, body) => Promise.all([pushNotify(env, title, body), telegram(env, '\u{1F514} ' + title + '\n' + body)]).catch((e) => console.error('community alert', e.message)) });

// Daily Word (worker/src/devotion.js): automatic Bible verses, greetings, reminders, birthdays and milestones.
const DEVOTION = makeDevotion({ who, EDIT_ROLES, readJson, HttpError, rateLimit, gToken, PUSH_ICON, PUSH_BADGE, rnd, appSchema, audit, DEV_ID, sendEmail, emailShell, esc, getNews: () => NEWS, getCommunity: () => COMMUNITY });

export default {
  // Cron trigger (every minute, wrangler.jsonc): sends waiting and scheduled email updates in batches.
  async scheduled(event, env, ctx) {
    // book emails that could not be sent go first, so they are not crowded out by email updates
    ctx.waitUntil(mailRetryRun(env).catch((e) => console.error('mail retry run', e.message)).then(() => NEWS.pump(env, 5)).catch((e) => console.error('news pump', e.message)));
    ctx.waitUntil(COMMUNITY.sweep(env));
    ctx.waitUntil(DEVOTION.tick(env, ctx).catch((e) => console.error('daily word', e.message)));
  },
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS ? env.ASSETS.fetch(req) : new Response('Not found', { status: 404 });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: headers(req, env) });
    try {
      if (req.method === 'GET' && url.pathname.startsWith('/api/media/')) return await mediaGet(req, env, ctx, decodeURIComponent(url.pathname.slice(11)));
      if (url.pathname.startsWith('/api/news/') || url.pathname.startsWith('/api/admin/news/')) {
        const r = await NEWS.route(req, env, ctx, url, (d, extra) => json(req, env, d, 200, extra));
        if (r) return r;
      }
      if (url.pathname.startsWith('/api/devotion/') || url.pathname.startsWith('/api/admin/devotion/')) {
        const r = await DEVOTION.route(req, env, ctx, url, (d, extra) => json(req, env, d, 200, extra || { 'cache-control': 'no-store' }));
        if (r) return r;
      }
      if (url.pathname.startsWith('/api/community/') || url.pathname.startsWith('/api/admin/community/')) {
        const r = await COMMUNITY.route(req, env, ctx, url, (d) => json(req, env, d, 200, { 'cache-control': 'no-store' }));
        if (r) return r;
      }
      const k = req.method + ' ' + url.pathname;
      switch (k) {
        case 'GET /api/donation-settings': {
          const s = await settings(env); const fx = await getRates();
          return json(req, env, { amounts: s.amounts, currencies: s.currencies, chargeCurrencies: s.chargeCurrencies, rates: fx ? fx.rates : null, ratesAt: fx ? fx.at : null, minAmounts: s.minAmounts, projects: activeProjects(s), itemCategories: s.itemCategories, corporateCategories: s.corporateCategories, messages: s.messages || {}, paymentMode: payMode(env), paymentsEnabled: !!payMode(env) }, 200, { 'cache-control': 'public, max-age=60' });
        }
        case 'GET /api/content': return await publicContent(req, env);
        case 'GET /api/projects/active': return json(req, env, { projects: activeProjects(await settings(env)) }, 200, { 'cache-control': 'public, max-age=60' });
        case 'POST /api/payments/initialize': return json(req, env, await initialize(req, env, ctx));
        case 'POST /api/donations': return json(req, env, await pledge(req, env));
        case 'GET /api/payments/verify': return json(req, env, await verify(req, env, ctx));
        case 'POST /api/payments/webhook': return json(req, env, await webhook(req, env, ctx));
        case 'GET /api/payments/receipt': return await receipt(req, env);
        case 'GET /api/books/receipt': return await bookReceipt(req, env);
        case 'GET /api/volunteer/counts': return json(req, env, { counts: await volCounts(env) }, 200, { 'cache-control': 'public, max-age=20' });
        case 'POST /api/volunteer/book': return json(req, env, await volunteerBook(req, env));
        case 'POST /api/admin/volunteers': return json(req, env, await adminVolunteers(req, env), 200, { 'cache-control': 'no-store' });
        case 'POST /api/admin/volunteers/status': return json(req, env, await adminVolunteerStatus(req, env));
        case 'GET /api/partner/me': return json(req, env, await partnerMe(req, env), 200, { 'cache-control': 'no-store' });
        case 'POST /api/partner/prefs': return json(req, env, await partnerPrefs(req, env));
        case 'POST /api/admin/followup/info': return json(req, env, await adminFollowInfo(req, env));
        case 'POST /api/admin/followup/send': return json(req, env, await adminFollowSend(req, env));
        case 'GET /api/receipts/check': return json(req, env, await receiptCheck(req, env), 200, { 'cache-control': 'no-store' });
        case 'POST /api/payments/cancel': return json(req, env, await payCancel(req, env, ctx));
        case 'POST /api/admin/team/save': return json(req, env, await teamSave(req, env));
        case 'POST /api/admin/team/remove': return json(req, env, await teamRemove(req, env));
        case 'POST /api/admin/payments/sweep': return json(req, env, await adminPaySweep(req, env, ctx));
        case 'POST /api/push/subscribe': return json(req, env, await pushSubscribe(req, env));
        case 'POST /api/admin/push/info': return json(req, env, await adminPushInfo(req, env));
        case 'POST /api/admin/push/send': return json(req, env, await adminPushSend(req, env));
        case 'POST /api/admin/push/devices': return json(req, env, await adminAppUsers(req, env), 200, { 'cache-control': 'no-store' });
        case 'POST /api/app/ping': return json(req, env, await appPing(req, env), 200, { 'cache-control': 'no-store' });
        case 'POST /api/app/push-event': return json(req, env, await appPushEvent(req, env), 200, { 'cache-control': 'no-store' });
        case 'GET /api/stats/giving': return json(req, env, await givingStats(env), 200, { 'cache-control': 'public, max-age=30' });
        case 'GET /api/health': return json(req, env, await health(env));
        case 'POST /api/track': return json(req, env, await track(req, env, ctx));
        case 'POST /api/notify/contact': return json(req, env, await contactPing(req, env));
        case 'POST /api/chat/send': return json(req, env, await chatSend(req, env, ctx));
        case 'GET /api/chat/poll': return json(req, env, await chatPoll(req, env), 200, { 'cache-control': 'no-store' });
        case 'POST /api/admin/session': return json(req, env, await adminSession(req, env));
        case 'POST /api/auth/failed': return json(req, env, await authFailed(req, env));
        case 'POST /api/admin/chat/reply': return json(req, env, await adminChatReply(req, env));
        case 'POST /api/admin/chat/status': return json(req, env, await adminChatStatus(req, env));
        case 'POST /api/admin/expenses': return json(req, env, await adminExpense(req, env));
        case 'POST /api/admin/expenses/delete': return json(req, env, await adminExpenseDelete(req, env));
        case 'POST /api/admin/stats/recompute': return json(req, env, await adminRecompute(req, env));
        case 'POST /api/admin/notify/test': return json(req, env, await adminNotifyTest(req, env));
        case 'POST /api/admin/donations/manual': return json(req, env, await adminManual(req, env, ctx));
        case 'POST /api/admin/donations/status': return json(req, env, await adminStatus(req, env));
        case 'POST /api/admin/submissions/status': return json(req, env, await adminSubmission(req, env));
        case 'POST /api/books/order': return json(req, env, await bookOrder(req, env));
        case 'GET /api/books/verify': return json(req, env, await bookVerify(req, env));
        case 'GET /api/books/download': return await bookDownload(req, env);
        case 'GET /api/books/audio': return await audioPlay(req, env);
        case 'GET /api/books/audio/list': return json(req, env, await audioList(req, env), 200, { 'cache-control': 'no-store' });
        case 'GET /api/books/audio/sample': return await audioSample(req, env);
        case 'POST /api/admin/books/audio/list': return json(req, env, await adminAudioList(req, env));
        case 'POST /api/admin/books/audio/upload': return json(req, env, await adminAudioUpload(req, env));
        case 'POST /api/admin/books/audio/save': return json(req, env, await adminAudioSave(req, env));
        case 'POST /api/admin/books/audio/tts': { const out = await adminAudioTts(req, env); return out instanceof Response ? out : json(req, env, out); }
        case 'GET /api/books/track': return json(req, env, await bookTrack(req, env), 200, { 'cache-control': 'no-store' });
        case 'POST /api/admin/books/track': return json(req, env, await adminBookTrack(req, env));
        case 'GET /api/books/reviews': return json(req, env, await bookReviews(env), 200, { 'cache-control': 'public, max-age=20' });
        case 'POST /api/books/review': return json(req, env, await bookReview(req, env));
        case 'GET /api/library/me': return json(req, env, await libraryMe(req, env), 200, { 'cache-control': 'no-store' });
        case 'POST /api/library/ebook-link': return json(req, env, await libraryEbookLink(req, env));
        case 'GET /api/library/ebook': return await libraryEbook(req, env);
        case 'POST /api/books/resend-email': return json(req, env, await bookResendSelf(req, env));
        case 'POST /api/admin/books/review': return json(req, env, await adminBookReview(req, env));
        case 'GET /api/admin/analytics': return json(req, env, await adminAnalytics(req, env), 200, { 'cache-control': 'no-store' });
        case 'POST /api/admin/media': return json(req, env, await adminMediaUpload(req, env));
        case 'POST /api/admin/books/chunk': return json(req, env, await adminBookChunk(req, env));
        case 'POST /api/admin/books/chunks-done': return json(req, env, await adminBookChunksDone(req, env, ctx));
        case 'POST /api/admin/books/file': return json(req, env, await adminBookFile(req, env));
        case 'POST /api/admin/books/status': return json(req, env, await adminBookStatus(req, env));
        case 'POST /api/admin/books/resend': return json(req, env, await adminBookResend(req, env));
        case 'POST /api/in-kind-donations': return json(req, env, await inKind(req, env));
        case 'POST /api/corporate-enquiries': return json(req, env, await corporate(req, env));
        default: return json(req, env, { error: 'Not found.' }, 404);
      }
    } catch (e) {
      if (e instanceof HttpError) return json(req, env, { error: e.message, fields: e.fields }, e.status);
      console.error(e && e.stack ? e.stack : e);
      return json(req, env, { error: 'Something went wrong. Please try again.' }, 500);
    }
  },
};
