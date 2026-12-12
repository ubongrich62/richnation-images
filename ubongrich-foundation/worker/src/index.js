// UbongRich Foundation donation API (Cloudflare Worker). Serves /api/* and falls through to static assets.
import { getDoc, createDoc, patchDoc, commitIncrements, deleteDoc, listDocs, FsError, token as gToken } from './firestore.js';
import { getRates, verifyIdToken, base32, HttpError, readJson, check, DONOR, rateLimit, refFromKey, supporterId, REF_RE, hmacSha512Hex, timingEq, sha256, psInit, psVerify, payMode, receiptPdf, sendEmail, emailShell, esc, money } from './lib.js';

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

function headers(req, env, extra = {}) {
  const h = { 'x-content-type-options': 'nosniff', 'cache-control': 'no-store', ...extra };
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
async function pushTokens(env) {
  const out = [];
  try { let t = null; do { const r = await listDocs(env, 'pushTokens', t); t = r.next; r.docs.forEach((d) => d.data.token && out.push({ token: d.data.token, fsId: d.id })); } while (t); } catch (e) { console.error('pushTokens fs', e.message); }
  if (env.FIREBASE_DATABASE_URL) {
    try {
      const r = await fetch(env.FIREBASE_DATABASE_URL.replace(/\/$/, '') + '/pushTokens.json', { headers: { authorization: 'Bearer ' + (await gToken(env)) } });
      if (r.ok) { const j = await r.json(); Object.values(j || {}).forEach((u) => Object.values(u || {}).forEach((x) => x && x.token && out.push({ token: x.token }))); }
    } catch (e) { console.error('pushTokens rtdb', e.message); }
  }
  const seen = new Set(); return out.filter((x) => !seen.has(x.token) && seen.add(x.token));
}
async function pushNotify(env, title, body) {
  const list = await pushTokens(env);
  if (!list.length) return 'not_configured';
  const link = (env.SITE_URL || '').replace(/\/$/, '') + '/admin/';
  let sent = 0;
  for (const t of list.slice(0, 50)) {
    try {
      const r = await fetch(`https://fcm.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/messages:send`, { method: 'POST', headers: { authorization: 'Bearer ' + (await gToken(env)), 'content-type': 'application/json' }, body: JSON.stringify({ message: { token: t.token, notification: { title: title.slice(0, 120), body: body.slice(0, 400) }, data: { link }, webpush: { headers: { Urgency: 'high' }, notification: { requireInteraction: true, tag: 'ubong-admin', renotify: true }, fcm_options: { link } } } }) });
      if (r.ok) sent++;
      else if ((r.status === 404 || r.status === 400) && t.fsId) { const j = await r.json().catch(() => ({})); if (/UNREGISTERED|INVALID_ARGUMENT|not a valid FCM/i.test(JSON.stringify(j))) await deleteDoc(env, 'pushTokens/' + t.fsId).catch(() => {}); }
    } catch (e) { console.error('push', e.message); }
  }
  return sent ? 'sent' : 'failed';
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
    if (Object.keys(incr).length) await commitIncrements(env, 'stats/totals', { incr });
  } catch (e) { console.error('totals', e.message); }
}
const slug = (n) => String(n || 'other').toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 24) || 'other';
async function givingStats(env) {
  const s = await settings(env), ps = s.publicStats || {};
  if (!ps.show) return { show: false };
  const t = await getDoc(env, 'stats/totals'), d = t ? t.data : {}, cur = {}, names = {};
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
  await activity(env, sid, 'donation_started', `${p.top.type}: ${money(p.amountMinor, p.money.currency)}`, reference);
  let init;
  try {
    init = await psInit(env, { email: p.donor.email, amount: p.amountMinor, currency: p.money.currency, reference, callback_url: siteUrl(env, req) + '/?donation=return', metadata: { donationId: reference, donationType: p.top.type, projectId: doc.projectId } });
  } catch (e) {
    await patchDoc(env, 'donations/' + reference, { paymentStatus: 'failed', failureReason: 'initialize_failed', updatedAt: new Date() }).catch(() => {});
    throw e;
  }
  await patchDoc(env, 'donations/' + reference, { paymentStatus: 'processing', authorizationUrl: init.authorization_url, accessCode: init.access_code, updatedAt: new Date() });
  return { authorizationUrl: init.authorization_url, reference };
}

async function nextReceipt(env) {
  for (let i = 0; i < 8; i++) {
    const cur = await getDoc(env, 'donationSettings/receiptCounter'); let n;
    try {
      if (!cur) { await createDoc(env, 'donationSettings', 'receiptCounter', { n: 1, updatedAt: new Date() }); n = 1; }
      else { n = (cur.data.n || 0) + 1; await patchDoc(env, 'donationSettings/receiptCounter', { n, updatedAt: new Date() }, cur.updateTime); }
      return `URF-REC-${new Date().getUTCFullYear()}-${String(n).padStart(6, '0')}`;
    } catch (e) { if (e.code !== 'conflict' && e.code !== 'exists') throw e; }
  }
  throw new Error('receipt counter busy');
}

async function emailReceipt(env, d) {
  const link = (env.SITE_URL || '').replace(/\/$/, '') + '/api/payments/receipt?reference=' + d.paymentReference;
  const html = emailShell('Thank you for making a difference.', `<p>Dear ${esc(d.fullName)},</p><p>We have received and verified your gift of <b>${esc(money(d.amountMinor, d.currency))}</b>${d.displayCurrency && d.displayCurrency !== d.currency ? ' (you entered ' + esc(d.displayCurrency + ' ' + d.displayAmount) + ', converted at the exchange rate shown at checkout)' : ''}. Your generosity is helping us continue the work of seeing the invisible, hearing the unheard and restoring hope.</p><p>Receipt number: <b>${esc(d.receiptNumber)}</b><br>Reference: ${esc(d.paymentReference)}</p><p><a href="${esc(link)}">Download your receipt (PDF)</a></p>`);
  const st = await sendEmail(env, { to: d.email, subject: 'Your UbongRich Foundation donation receipt ' + d.receiptNumber, html, text: `Thank you. Receipt ${d.receiptNumber}, reference ${d.paymentReference}. Download: ${link}` });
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
      return done;
    } catch (e) { if (e.code !== 'conflict') throw e; }
  }
  const last = await getDoc(env, 'donations/' + id);
  return last ? last.data : null;
}

const publicReceipt = (d) => ({ status: 'successful', donorName: d.fullName, amount: d.amountMinor / 100, currency: d.currency, reference: d.paymentReference, receiptNumber: d.receiptNumber, date: iso(d.verifiedAt), project: d.projectName || null, donationType: d.donationType, displayAmount: d.displayAmount ?? null, displayCurrency: d.displayCurrency ?? null });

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
  return { status: 'pending', reference: ref };
}

async function webhook(req, env, ctx) {
  const raw = await req.text();
  const sig = req.headers.get('x-paystack-signature') || '';
  if (!env.PAYSTACK_SECRET_KEY || !timingEq(sig, await hmacSha512Hex(env.PAYSTACK_SECRET_KEY, raw))) throw new HttpError(401, 'Invalid signature.');
  let ev; try { ev = JSON.parse(raw); } catch { throw new HttpError(400, 'Invalid request.'); }
  const data = ev.data || {};
  if (ev.event === 'charge.success' && REF_RE.test(data.reference || '')) {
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
  const bytes = receiptPdf({ receiptNumber: d.receiptNumber, reference: d.paymentReference, date: iso(d.verifiedAt).slice(0, 10), donor: d.fullName, amount: money(d.amountMinor, d.currency), gift: d.displayCurrency && d.displayCurrency !== d.currency ? `${d.displayCurrency} ${d.displayAmount}` : '', type: d.donationType.replace('_', ' '), project: d.projectName, contact: env.REPLY_TO || '' });
  return new Response(bytes, { headers: headers(req, env, { 'content-type': 'application/pdf', 'content-disposition': `attachment; filename="${d.receiptNumber}.pdf"` }) });
}

// ---------- pledges, in-kind, corporate
async function pledge(req, env) {
  const p = await parseDonation(req, env, { pledge: true });
  if (!['monthly', 'hope_partner'].includes(p.top.type)) throw new HttpError(400, 'Invalid request.');
  const reference = await refFromKey(p.top.idempotencyKey), sid = await supporterId(p.donor.email), now = new Date();
  const doc = { donationId: reference, supporterId: sid, fullName: p.donor.fullName, email: p.donor.email, phone: p.donor.phone || null, country: p.donor.country, ...p.money, donationType: p.top.type, ...p.extra, projectId: null, campaignId: null, paymentMethod: 'manual_pledge', paymentReference: reference, paymentStatus: 'pending', pledge: true, createdAt: now, updatedAt: now };
  try { await createDoc(env, 'donations', reference, doc); } catch (e) { if (e.code !== 'exists') throw e; return { submissionId: reference, duplicate: true }; }
  await upsertSupporter(env, sid, p.donor, p.top.type, p.consent);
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
  await activity(env, sid, 'corporate_enquiry', `${c.organisationName}: ${c.supportCategory}`, id);
  await sendEmail(env, { to: c.email, subject: 'We received your enquiry', html: emailShell('Thank you', `<p>Dear ${esc(c.contactPerson)},</p><p>We have received the enquiry from ${esc(c.organisationName)}. Our team will be in touch. This is an enquiry confirmation, not a donation receipt.</p><p>Reference: ${esc(id)}</p>`), text: 'We received your enquiry. Reference ' + id });
  await notifyFoundation(env, 'New corporate or institutional enquiry', `<p>${esc(c.organisationName)}: ${esc(c.contactPerson)} (${esc(c.email)}, ${esc(c.phone)}). Category: ${esc(c.supportCategory)}.</p>`);
  return { submissionId: id };
}


// ---------- admin API (Firebase sign-in required; role stored in Firestore admins/{uid}.role)
const FIN = ['owner', 'admin', 'finance'];
async function who(req, env, roles) {
  const m = /^Bearer (.+)$/.exec(req.headers.get('authorization') || '');
  if (!m) throw new HttpError(401, 'Please sign in.');
  const u = await verifyIdToken(env, m[1]);
  const d = await getDoc(env, 'admins/' + u.uid);
  const role = d && d.data.role;
  if (!role || !roles.includes(role)) throw new HttpError(403, 'You do not have permission to do this.');
  return { ...u, role };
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
async function adminRecompute(req, env) {
  const u = await who(req, env, ['owner', 'admin']);
  const incr = { gifts: 0 };
  const add = (k, v) => { incr[k] = (incr[k] || 0) + v; };
  let tok = null;
  do { const r = await listDocs(env, 'donations', tok); tok = r.next; for (const d of r.docs) if (d.data.paymentStatus === 'successful') { add('raised_' + d.data.currency, d.data.amountMinor); incr.gifts++; } } while (tok);
  do { const r = await listDocs(env, 'expenses', tok); tok = r.next; for (const d of r.docs) { add('spent_' + d.data.currency, d.data.amountMinor); add(`spentcat_${d.data.categorySlug}_${d.data.currency}`, d.data.amountMinor); } } while (tok);
  await deleteDoc(env, 'stats/totals');
  await commitIncrements(env, 'stats/totals', { set: { rebuiltAt: new Date() }, incr });
  await audit(env, u, 'totals_recomputed', 'stats/totals', Object.keys(incr).length + ' fields');
  return { ok: true, fields: Object.keys(incr).length };
}
async function adminNotifyTest(req, env) {
  const u = await who(req, env, FIN);
  const r = await notifyFoundation(env, 'Test alert from your admin portal', `<p>If you can read this, alerts work. Sent by ${esc(u.email || u.uid)}.</p>`);
  return { ...r, configured: { email: !!env.NOTIFY_EMAIL, telegram: !!(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_IDS), push: r.push !== 'not_configured' } };
}
// What is connected. Used by the admin dashboard "System check". Reveals no secrets.
async function health(env) {
  let firestore = 'not_configured';
  if (env.FIREBASE_SERVICE_ACCOUNT) { try { await getDoc(env, 'donationSettings/main'); firestore = 'ok'; } catch (e) { firestore = 'failed: ' + String(e.message).slice(0, 120); } }
  return { ok: true, worker: true, firestore, payments: payMode(env) || 'off', email: !!(env.RESEND_API_KEY && env.EMAIL_FROM), telegram: !!(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_IDS), pushDatabase: !!env.FIREBASE_DATABASE_URL, version: 'motion1', time: new Date().toISOString() };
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
const CHAT_ID = /^[0-9A-HJKMNP-TV-Z]{24}$/, CHAT_TOK = /^[0-9A-HJKMNP-TV-Z]{32}$/, STAFF_ALL = ['owner', 'admin', 'finance', 'editor'];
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
  return { chatId: id, token: b.chatId ? undefined : tok, msgs: pubMsgs(data.msgs), status: 'open' };
}
async function chatPoll(req, env) {
  await rateLimit(env, req, 'chatp', 40, 60);
  const u = new URL(req.url), cur = await chatAuth(env, u.searchParams.get('chatId'), u.searchParams.get('token'));
  return { msgs: pubMsgs(cur.data.msgs), status: cur.data.status || 'open' };
}
async function adminChatReply(req, env) {
  await rateLimit(env, req, 'adm', 60, 60);
  const u = await who(req, env, STAFF_ALL);
  const x = check({ id: { req: 1, re: CHAT_ID }, text: { req: 1, min: 1, max: 2000 } }, await readJson(req));
  const d = await chatAppend(env, x.id, { from: 'admin', text: x.text, at: new Date(), by: u.email || u.uid }, { unread: false, status: 'open' });
  return { ok: true, msgs: d.msgs.length };
}
async function adminChatStatus(req, env) {
  await rateLimit(env, req, 'adm', 60, 60);
  await who(req, env, STAFF_ALL);
  const x = check({ id: { req: 1, re: CHAT_ID }, status: { req: 1, in: ['open', 'closed', 'read'] } }, await readJson(req));
  if (!(await getDoc(env, 'chats/' + x.id))) throw new HttpError(404, 'Chat not found.');
  const up = x.status === 'read' ? { unread: false } : { status: x.status, unread: false };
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
async function track(req, env) {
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
  if (Object.keys(incr).length) { const day = dayKey(); await commitIncrements(env, 'analytics/' + day, { set: { day }, incr }); }
  return { ok: true };
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS ? env.ASSETS.fetch(req) : new Response('Not found', { status: 404 });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: headers(req, env) });
    try {
      const k = req.method + ' ' + url.pathname;
      switch (k) {
        case 'GET /api/donation-settings': {
          const s = await settings(env); const fx = await getRates();
          return json(req, env, { amounts: s.amounts, currencies: s.currencies, chargeCurrencies: s.chargeCurrencies, rates: fx ? fx.rates : null, ratesAt: fx ? fx.at : null, minAmounts: s.minAmounts, projects: activeProjects(s), itemCategories: s.itemCategories, corporateCategories: s.corporateCategories, messages: s.messages || {}, paymentMode: payMode(env), paymentsEnabled: !!payMode(env) }, 200, { 'cache-control': 'public, max-age=60' });
        }
        case 'GET /api/projects/active': return json(req, env, { projects: activeProjects(await settings(env)) }, 200, { 'cache-control': 'public, max-age=60' });
        case 'POST /api/payments/initialize': return json(req, env, await initialize(req, env, ctx));
        case 'POST /api/donations': return json(req, env, await pledge(req, env));
        case 'GET /api/payments/verify': return json(req, env, await verify(req, env, ctx));
        case 'POST /api/payments/webhook': return json(req, env, await webhook(req, env, ctx));
        case 'GET /api/payments/receipt': return await receipt(req, env);
        case 'GET /api/stats/giving': return json(req, env, await givingStats(env), 200, { 'cache-control': 'public, max-age=60' });
        case 'GET /api/health': return json(req, env, await health(env));
        case 'POST /api/track': return json(req, env, await track(req, env));
        case 'POST /api/notify/contact': return json(req, env, await contactPing(req, env));
        case 'POST /api/chat/send': return json(req, env, await chatSend(req, env, ctx));
        case 'GET /api/chat/poll': return json(req, env, await chatPoll(req, env), 200, { 'cache-control': 'no-store' });
        case 'POST /api/admin/chat/reply': return json(req, env, await adminChatReply(req, env));
        case 'POST /api/admin/chat/status': return json(req, env, await adminChatStatus(req, env));
        case 'POST /api/admin/expenses': return json(req, env, await adminExpense(req, env));
        case 'POST /api/admin/expenses/delete': return json(req, env, await adminExpenseDelete(req, env));
        case 'POST /api/admin/stats/recompute': return json(req, env, await adminRecompute(req, env));
        case 'POST /api/admin/notify/test': return json(req, env, await adminNotifyTest(req, env));
        case 'POST /api/admin/donations/manual': return json(req, env, await adminManual(req, env, ctx));
        case 'POST /api/admin/donations/status': return json(req, env, await adminStatus(req, env));
        case 'POST /api/admin/submissions/status': return json(req, env, await adminSubmission(req, env));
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
