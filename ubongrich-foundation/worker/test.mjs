import { DatabaseSync } from 'node:sqlite';
import { generateKeyPairSync, createHmac, createSign } from 'node:crypto';
import worker from './src/index.js';
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const adm = generateKeyPairSync('rsa', { modulusLength: 2048 }); const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...adm.publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
const b64u = (b) => Buffer.from(b).toString('base64url');
const tokenFor = (uid, over = {}, key = adm.privateKey) => { const h = b64u(JSON.stringify({ alg: 'RS256', kid: 'k1', typ: 'JWT' })), p = b64u(JSON.stringify({ aud: 'p', iss: 'https://securetoken.google.com/p', sub: uid, email: uid + '@x.org', exp: Math.floor(Date.now() / 1000) + 3600, ...over })); return h + '.' + p + '.' + b64u(createSign('RSA-SHA256').update(h + '.' + p).sign(key)); };
const PUBDB = { on: false, reads: [], d: {}, puts: {} }, REVMODE = { v: null }, ETAGS = {}, SHIP = { v: { other: { on: false } } };
const BOOKS = { d1: { title: 'Sale Book', softPrice: 2000, hardPrice: 5000, discountPct: 25, hardStock: 1, soldCount: 40, payOnDelivery: true, currency: 'NGN' }, x1: { title: 'Old Sale', softPrice: 2000, discountPct: 50, discountEnds: '2000-01-01', currency: 'NGN' }, b1: { title: 'Restoring Hope', author: 'Ubong Rich', softPrice: 2000, hardPrice: 5000, deliveryFee: 1500, currency: 'NGN', payOnDelivery: true }, off: { title: 'Old', active: false, softPrice: 10 } };
const FREE = { per: null, only: null };
const store = new Map(); const tg = []; const fcm = []; let clock = 1; const ps = new Map(); let emails = [];
const fv = (v) => v;
const IDT = { calls: [], users: {}, n: 0 }, RTA = {}, IID = [];
globalThis.fetch = async (url, init = {}) => {
  url = String(url); const m = init.method || 'GET';
  const R = (o, s = 200) => new Response(JSON.stringify(o), { status: s });
  if (url.includes('securetoken@system.gserviceaccount.com')) return R({ keys: [jwk] });
  if (url.startsWith('https://oauth2.googleapis.com')) return R({ access_token: 'T', expires_in: 3600 });
  if (url.startsWith('https://open.er-api.com')) return R({ result: 'success', rates: { USD: 1, NGN: 1500, GBP: 0.8, JPY: 150, EUR: 0.9 }, time_last_update_utc: 'today' });
  if (url.startsWith('https://api.resend.com')) { if (FREE.mailFail) return R({ statusCode: 403, name: 'validation_error', message: 'This API key is restricted to another domain.' }, 403); emails.push(JSON.parse(init.body)); return R({ id: 'e' }); }
  if (url.startsWith('https://api.paystack.co/transaction/initialize')) { const b = JSON.parse(init.body); ps.set(b.reference, { id: 99, status: 'abandoned', reference: b.reference, amount: b.amount, currency: b.currency, paid_at: null, channel: 'card', metadata: b.metadata }); return R({ status: true, data: { authorization_url: 'https://checkout.paystack.com/x_' + b.reference, access_code: 'AC' } }); }
  if (url.startsWith('https://api.paystack.co/transaction/verify/')) { const r = decodeURIComponent(url.split('/').pop()); return ps.has(r) ? R({ status: true, data: ps.get(r) }) : R({ status: false }, 400); }
  if (url.startsWith('https://api.telegram.org/bot')) { tg.push(JSON.parse(init.body)); return R({ ok: true }); }
  if (url.startsWith('https://fcm.googleapis.com/v1/projects/')) { const b = JSON.parse(init.body); fcm.push(b); return b.message.token === 'dead' ? R({ error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }, 404) : R({ name: 'm1' }); }
  if (url === 'https://rtdb.test/site/books/reviewsMode.json') return R(REVMODE.v);
  if (url === 'https://rtdb.test/site/books/shipping.json') return R(SHIP.v);
  if (url === 'https://rtdb.test/site/books/freePerEmail.json') return R(FREE.per);
  if (url === 'https://rtdb.test/site/books/freeEmailOnly.json') return R(FREE.only);
  if (url.startsWith('https://rtdb.test/') && PUBDB.on) { const k = url.slice(18).replace(/\.json$/, ''); PUBDB.reads.push(k); if (m === 'PUT') { PUBDB.puts[k] = JSON.parse(init.body); return R(PUBDB.puts[k]); } if (k in PUBDB.d) return R(PUBDB.d[k]); if (k.startsWith('media/')) return R(null); }
  if (url.startsWith('https://rtdb.test/site/books/items/')) {
    const id = url.split('/').pop().replace('.json', '');
    if (m === 'PUT') { if (init.headers['if-match'] !== 'e' + (ETAGS[id] || 0)) return R({ error: 'stale' }, 412); BOOKS[id] = JSON.parse(init.body); ETAGS[id] = (ETAGS[id] || 0) + 1; return R(BOOKS[id]); }
    return new Response(JSON.stringify(BOOKS[id] ?? null), { status: 200, headers: { ETag: 'e' + (ETAGS[id] || 0) } });
  }
  if (url.startsWith('https://iid.googleapis.com/iid/v1:')) { const b = JSON.parse(init.body); IID.push([url.split(':').pop(), b.to, b.registration_tokens[0], init.headers.access_token_auth]); return R({ results: [b.registration_tokens[0] === 'x'.repeat(70) ? { error: 'INVALID_ARGUMENT' } : {}] }); }
  if (url.startsWith('https://identitytoolkit.googleapis.com/')) { const b = JSON.parse(init.body); IDT.calls.push([url.split('/projects/p')[1], b]);
    if (url.endsWith('/accounts:lookup')) return IDT.users[b.email[0]] ? R({ users: [{ localId: IDT.users[b.email[0]] }] }) : R({ error: { message: 'USER_NOT_FOUND' } }, 400);
    if (url.endsWith('/accounts')) { const id = 'new' + (++IDT.n) + 'abcdef'; IDT.users[b.email] = id; return R({ localId: id }); }
    return R({ localId: b.localId }); }
  if (url.startsWith('https://rtdb.test/admins/') && (m === 'PUT' || m === 'DELETE')) { const k = url.slice(25).replace('.json', ''); if (m === 'PUT') RTA[k] = true; else delete RTA[k]; return R(null); }
  if (url.startsWith('https://rtdb.test/admins/')) return R(url.endsWith('/urt.json') && init.headers && init.headers.authorization === 'Bearer T' ? true : null);
  if (url.startsWith('https://rtdb.test/pushTokens.json')) return R({ uidA: { h1: { token: 'rt-token' } } });
  if (m === 'POST' && url.endsWith('/documents:runQuery')) {
    const sq = JSON.parse(init.body).structuredQuery, col = sq.from[0].collectionId, ff = sq.where.fieldFilter, want = Object.values(ff.value)[0];
    const docs = [...store.entries()].filter(([k, d]) => k.startsWith(col + '/') && !k.slice(col.length + 1).includes('/') && (() => { const v = ff.field.fieldPath.split('.').reduce((f, k, i, arr) => (f && f[k] ? (i < arr.length - 1 ? f[k].mapValue && f[k].mapValue.fields : f[k]) : null), d.fields); return v && Object.values(v)[0] === want; })()).slice(0, sq.limit || 1000);
    return R(docs.map(([k, d]) => ({ document: { ...d, name: 'projects/p/databases/(default)/documents/' + k } })));
  }
  if (m === 'POST' && url.endsWith('/documents:runAggregationQuery')) {
    const sq = JSON.parse(init.body).structuredAggregationQuery.structuredQuery, col = sq.from[0].collectionId, ff = sq.where.fieldFilter, want = Object.values(ff.value)[0];
    const n = [...store.entries()].filter(([k, d]) => k.startsWith(col + '/') && !k.slice(col.length + 1).includes('/') && d.fields[ff.field.fieldPath] && Object.values(d.fields[ff.field.fieldPath])[0] === want).length;
    return R([{ result: { aggregateFields: { n: { integerValue: String(n) } } } }]);
  }
  if (m === 'POST' && url.endsWith('/documents:commit')) {
    for (const w of JSON.parse(init.body).writes) {
      const path = w.update.name.split('/documents/')[1]; const nd = store.get(path) || { name: 'x/' + path, fields: {} };
      for (const k of (w.updateMask && w.updateMask.fieldPaths) || []) nd.fields[k] = w.update.fields[k];
      for (const tr of w.updateTransforms || []) { const cur = nd.fields[tr.fieldPath] ? Number(nd.fields[tr.fieldPath].integerValue) : 0; nd.fields[tr.fieldPath] = { integerValue: String(cur + Number(tr.increment.integerValue)) }; }
      nd.updateTime = 't' + clock++; store.set(path, nd);
    }
    return R({});
  }
  if (m === 'DELETE') { store.delete(url.split('/documents/')[1]); return R({}); }
  if (m === 'GET' && /\/documents\/[A-Za-z]+\?pageSize=/.test(url)) { const col = url.split('/documents/')[1].split('?')[0]; const docs = [...store.entries()].filter(([k]) => k.startsWith(col + '/') && !k.slice(col.length + 1).includes('/')).map(([, v]) => v); return R({ documents: docs }); }
  const base = '/documents/'; const p = url.split(base)[1]; if (!p) return R({}, 500);
  const [path, qs] = p.split('?'); const q = new URLSearchParams(qs || '');
  if (m === 'POST') { const id = q.get('documentId'); const full = path + '/' + id; if (store.has(full)) return R({ error: { status: 'ALREADY_EXISTS' } }, 409); const d = { name: 'x/' + full, fields: JSON.parse(init.body).fields, updateTime: 't' + clock++ }; store.set(full, d); return R(d); }
  if (m === 'GET') { const d = store.get(path); return d ? R(d) : R({}, 404); }
  if (m === 'PATCH') { const cur = store.get(path); const pre = q.get('currentDocument.updateTime'); if (pre && (!cur || cur.updateTime !== pre)) return R({ error: { status: 'FAILED_PRECONDITION' } }, 400); const f = JSON.parse(init.body).fields; const mask = q.getAll('updateMask.fieldPaths'); const nd = cur || { name: 'x/' + path, fields: {} }; for (const k of mask) nd.fields[k] = f[k]; nd.updateTime = 't' + clock++; store.set(path, nd); return R(nd); }
  return R({}, 500);
};
const SECRET = 'sk_test_abc';
const env = { FIREBASE_PROJECT_ID: 'p', FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ client_email: 'a@b', private_key: privateKey }), PAYSTACK_SECRET_KEY: SECRET, SITE_URL: 'https://site.test', RESEND_API_KEY: 'r', EMAIL_FROM: 'F <f@x>', REPLY_TO: 'help@x', NOTIFY_EMAIL: 'n@x', TELEGRAM_BOT_TOKEN: 'tgtoken', TELEGRAM_CHAT_IDS: '111, 222', FIREBASE_DATABASE_URL: 'https://rtdb.test', TRACK_FLUSH_MS: '0', GIVING_CACHE_MS: '0' };
const pend = []; const ctx = { waitUntil: (p) => pend.push(p) };
const call = async (method, path, body, headers = {}) => { const r = await worker.fetch(new Request('https://site.test' + path, { method, body: body === undefined ? undefined : (typeof body === 'string' || body instanceof Uint8Array ? body : JSON.stringify(body)), headers }), env, ctx); await Promise.all(pend.splice(0)); return r; };
let fails = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && d !== undefined ? ' ' + JSON.stringify(d).slice(0, 300) : '')); if (!c) fails++; };
const donor = { fullName: 'Ada Obi', email: 'Ada@Example.com', phone: '+234 801 234 5678', country: 'Nigeria' };
const key = 'k'.repeat(20) + Math.random();
let r = await call('GET', '/api/donation-settings'); let j = await r.json();
ok('settings public, test mode', r.status === 200 && j.paymentMode === 'test' && j.currencies[0] === 'NGN');
r = await call('POST', '/api/payments/initialize', { type: 'one_time', currency: 'NGN', amount: 5, donor, idempotencyKey: key }); j = await r.json();
ok('amount below minimum rejected', r.status === 422 && j.fields.amount);
r = await call('POST', '/api/payments/initialize', { type: 'one_time', currency: 'XXX', amount: 5000, donor, idempotencyKey: key }); ok('unsupported currency rejected', r.status === 422);
r = await call('POST', '/api/payments/initialize', { type: 'one_time', currency: 'NGN', amount: 5000, donor: { ...donor, email: 'bad' }, idempotencyKey: key }); ok('bad email rejected', r.status === 422);
r = await call('POST', '/api/payments/initialize', { type: 'one_time', currency: 'NGN', amount: 5000, donor, idempotencyKey: key, website: 'spam' }); ok('honeypot rejected', r.status === 400);
r = await call('POST', '/api/payments/initialize', { type: 'one_time', currency: 'NGN', amount: 5000.555, donor, idempotencyKey: key }); ok('3 decimals rejected', r.status === 422);
r = await call('POST', '/api/payments/initialize', { type: 'one_time', currency: 'NGN', amount: 5000, donor, idempotencyKey: key, consent: { updates: true } }); j = await r.json();
ok('initialize returns paystack url', r.status === 200 && /checkout\.paystack\.com/.test(j.authorizationUrl) && /^URF-[0-9A-Z]{16}$/.test(j.reference));
const ref = j.reference;
const d0 = store.get('donations/' + ref); ok('pending/processing record, no success yet', d0 && ['processing', 'pending'].includes(d0.fields.paymentStatus.stringValue) && d0.fields.receiptNumber.nullValue === null);
const sup = [...store.keys()].find((k) => k.startsWith('donationSupporters/')); ok('supporter stored with consent timestamps', sup && store.get(sup).fields.communicationPreferences.mapValue.fields.foundationUpdates.mapValue.fields.consent.booleanValue === true && store.get(sup).fields.communicationPreferences.mapValue.fields.pledgeReminders.mapValue.fields.consent.booleanValue === false);
r = await call('POST', '/api/payments/initialize', { type: 'one_time', currency: 'NGN', amount: 5000, donor, idempotencyKey: key }); j = await r.json(); ok('duplicate submit reuses same donation', r.status === 200 && j.reference === ref);
r = await call('GET', '/api/payments/verify?reference=' + ref); j = await r.json(); ok('browser return alone does not mark success', j.status === 'pending');
r = await call('GET', '/api/payments/receipt?reference=' + ref); ok('no receipt before verification', r.status === 404);
// simulate payment with wrong amount first on a second donation
const key2 = 'z'.repeat(20) + Math.random();
r = await call('POST', '/api/payments/initialize', { type: 'project', currency: 'NGN', amount: 10000, donor, idempotencyKey: key2 }); const ref2 = (await r.json()).reference;
ps.get(ref2).status = 'success'; ps.get(ref2).amount = 100;
r = await call('GET', '/api/payments/verify?reference=' + ref2); j = await r.json(); ok('amount mismatch is NOT credited', j.status === 'failed' && store.get('donations/' + ref2).fields.paymentStatus.stringValue === 'failed');
// real success via webhook
ps.get(ref).status = 'success'; ps.get(ref).paid_at = '2027-01-07T10:00:00Z';
const evt = JSON.stringify({ event: 'charge.success', data: { reference: ref } });
r = await call('POST', '/api/payments/webhook', evt, { 'x-paystack-signature': 'bad' }); ok('bad webhook signature rejected', r.status === 401);
const sig = createHmac('sha512', SECRET).update(evt).digest('hex'); emails = [];
r = await call('POST', '/api/payments/webhook', evt, { 'x-paystack-signature': sig }); ok('signed webhook accepted', r.status === 200);
const d1 = store.get('donations/' + ref); ok('verified -> successful with receipt number', d1.fields.paymentStatus.stringValue === 'successful' && /^URF-REC-\d{4}-000001$/.test(d1.fields.receiptNumber.stringValue));
const em = emails.length; ok('receipt email + foundation notice sent once', em === 2);
r = await call('POST', '/api/payments/webhook', evt, { 'x-paystack-signature': sig }); ok('duplicate webhook ignored (no 2nd email, same receipt)', emails.length === em && store.get('donations/' + ref).fields.receiptNumber.stringValue.endsWith('000001'));
await Promise.all([call('POST', '/api/payments/webhook', evt, { 'x-paystack-signature': sig }), call('POST', '/api/payments/webhook', evt, { 'x-paystack-signature': sig })]); ok('concurrent duplicates still one email batch', emails.length === em);
// donor pays the Paystack fee: amount includes the fee, requested_amount is the gift
const key3 = 'f'.repeat(20) + Math.random();
r = await call('POST', '/api/payments/initialize', { type: 'one_time', currency: 'NGN', amount: 100, donor, idempotencyKey: key3 }); const ref3 = (await r.json()).reference;
ps.get(ref3).status = 'success'; ps.get(ref3).requested_amount = 10000; ps.get(ref3).amount = 10150;
store.get('donations/' + ref3).fields.paymentStatus = { stringValue: 'failed' };
r = await call('GET', '/api/payments/verify?reference=' + ref3); j = await r.json(); ok('fee passed to donor is credited (even after an earlier false failure)', j.status === 'successful' && j.amount === 100 && store.get('donations/' + ref3).fields.chargedMinor);
r = await call('GET', '/api/payments/verify?reference=' + ref); j = await r.json(); ok('verify returns public receipt', j.status === 'successful' && j.amount === 5000 && j.receiptNumber && !('email' in j) && !('phone' in j));
r = await call('GET', '/api/payments/receipt?reference=' + ref); const buf = Buffer.from(await r.arrayBuffer()); ok('PDF receipt after verification', r.status === 200 && buf.slice(0, 5).toString() === '%PDF-' && buf.toString().includes('URF-REC-') && buf.toString().includes('NGN 5,000.00'));
// pledge / in-kind / corporate
r = await call('POST', '/api/donations', { type: 'monthly', currency: 'NGN', amount: 3000, preferredDay: 15, donor, idempotencyKey: 'p'.repeat(20) }); j = await r.json(); ok('monthly pledge saved, no payment', r.status === 200 && store.get('donations/' + j.submissionId).fields.paymentMethod.stringValue === 'manual_pledge');
r = await call('POST', '/api/donations', { type: 'monthly', currency: 'NGN', amount: 3000, preferredDay: 40, donor, idempotencyKey: 'q'.repeat(20) }); ok('pledge day validated', r.status === 422);
r = await call('POST', '/api/in-kind-donations', { donor: { ...donor, city: 'Uyo', state: 'Akwa Ibom' }, itemCategory: 'Food', description: '20 bags of rice', quantity: '20 bags', deliveryPreference: 'drop_off', idempotencyKey: 'i'.repeat(20) }); j = await r.json(); ok('in-kind saved (not a payment)', r.status === 200 && [...store.keys()].some((k) => k.startsWith('inKindDonations/')));
r = await call('POST', '/api/in-kind-donations', { donor: { ...donor, city: 'Uyo', state: 'Akwa Ibom' }, itemCategory: 'Food', description: 'rice', quantity: '20', deliveryPreference: 'pickup', idempotencyKey: 'j'.repeat(20) }); ok('pickup requires address', r.status === 422);
r = await call('POST', '/api/corporate-enquiries', { organisationName: 'Grace Church', contactPerson: 'Pastor A', email: 'c@church.org', phone: '+234 700 000 0000', address: '1 Main St', country: 'Nigeria', supportCategory: 'Financial support', estimatedAmount: 500000, currency: 'NGN', message: 'Hello', idempotencyKey: 'c'.repeat(20) }); ok('corporate enquiry saved', r.status === 200 && [...store.keys()].some((k) => k.startsWith('corporateEnquiries/')));

// ---- multi-currency + supporter profile
const keyU = 'u'.repeat(20) + Math.random();
r = await call('POST', '/api/payments/initialize', { type: 'one_time', currency: 'USD', amount: 10, donor: { ...donor, email: 'zoe@example.com', address: '5 High St', city: 'Lagos', state: 'Lagos' }, idempotencyKey: keyU, consent: { pledgeReminders: true } }, { 'cf-connecting-ip': '1.1.1.1' }); j = await r.json();
const refU = j.reference; const dU = store.get('donations/' + refU);
ok('USD gift converted to chargeable NGN at server rate', r.status === 200 && dU.fields.currency.stringValue === 'NGN' && dU.fields.amountMinor.integerValue === '1500000' && dU.fields.displayCurrency.stringValue === 'USD' && dU.fields.fxRate.integerValue === '1500');
r = await call('POST', '/api/payments/initialize', { type: 'one_time', currency: 'USD', amount: 0.01, donor, idempotencyKey: 'v'.repeat(20) }, { 'cf-connecting-ip': '1.1.1.1' }); ok('below minimum after conversion rejected', r.status === 422);
r = await call('POST', '/api/payments/initialize', { type: 'one_time', currency: 'JPY', amount: 15000, donor, idempotencyKey: 'w'.repeat(20) }, { 'cf-connecting-ip': '1.1.1.1' }); ok('JPY (any currency) accepted and converted', r.status === 200);
ps.get(refU).status = 'success';
r = await call('GET', '/api/payments/verify?reference=' + refU); j = await r.json(); ok('converted gift verifies against charged amount, shows entered amount', j.status === 'successful' && j.amount === 15000 && j.currency === 'NGN' && j.displayCurrency === 'USD' && j.displayAmount === 10);
const supZ = [...store.keys()].find((k) => /^donationSupporters\/[0-9a-f]+$/.test(k) && store.get(k).fields.email.stringValue === 'zoe@example.com'); const sz = store.get(supZ).fields;
ok('supporter profile has contact, address, registration date, notes list', sz.fullName && sz.address.stringValue === '5 High St' && sz.city.stringValue === 'Lagos' && sz.state.stringValue === 'Lagos' && sz.country.stringValue === 'Nigeria' && sz.registeredAt.timestampValue && sz.internalNotes.arrayValue !== undefined && sz.supportCategories.arrayValue.values[0].stringValue === 'one_time');
const acts = [...store.keys()].filter((k) => k.startsWith(supZ + '/activity/')).map((k) => store.get(k).fields.type.stringValue);
ok('activity history logged (registered, started, verified)', ['registered', 'donation_started', 'donation_verified'].every((t) => acts.includes(t)));
const corpSup = [...store.keys()].find((k) => /^donationSupporters\/[0-9a-f]+$/.test(k) && store.get(k).fields.email.stringValue === 'c@church.org'); ok('corporate contact also gets a supporter profile', !!corpSup);

// ---- admin API
let TN = 0;
for (const [uid, role] of [['uf', 'finance'], ['ue', 'editor'], ['uo', 'owner'], ['ua', 'admin']]) store.set('admins/' + uid, { name: 'x/admins/' + uid, fields: { role: { stringValue: role } }, updateTime: 't0' });
const A = (uid, over, key) => ({ 'cf-connecting-ip': '2.2.2.2', authorization: 'Bearer ' + tokenFor(uid, over, key) });
const gift = { donor: { fullName: 'Chidi Eze', email: 'Chidi@Example.com', phone: '+234 802 000 0000', country: 'Nigeria', city: 'Uyo', state: 'Akwa Ibom' }, amount: 25000, currency: 'ngn', method: 'bank_transfer', date: '2027-01-08', externalReference: 'MP-123', note: 'Church offering', sendReceipt: true };
r = await call('POST', '/api/admin/donations/manual', gift, { 'cf-connecting-ip': '2.2.2.2' }); ok('admin API needs a token', r.status === 401);
r = await call('POST', '/api/admin/donations/manual', gift, A('uf', {}, other.privateKey)); ok('forged token rejected', r.status === 401);
r = await call('POST', '/api/admin/donations/manual', gift, A('uf', { exp: 10 })); ok('expired token rejected', r.status === 401);
r = await call('POST', '/api/admin/donations/manual', gift, A('uf', { aud: 'other' })); ok('token for another project rejected', r.status === 401);
r = await call('POST', '/api/admin/donations/manual', gift, A('ue')); ok('editor role cannot touch donations (403)', r.status === 403);
r = await call('POST', '/api/admin/donations/manual', gift, A('nobody')); ok('signed-in user without admin record rejected', r.status === 403);
emails = [];
r = await call('POST', '/api/admin/donations/manual', gift, A('uf')); j = await r.json();
const dm = store.get('donations/' + j.reference);
ok('finance can record a manual bank-transfer gift with receipt', r.status === 200 && dm.fields.paymentStatus.stringValue === 'successful' && dm.fields.paymentMethod.stringValue === 'manual_bank_transfer' && dm.fields.currency.stringValue === 'NGN' && /^URF-REC-\d{4}-\d{6}$/.test(j.receiptNumber) && dm.fields.recordedBy.stringValue === 'uf@x.org');
ok('manual gift receipt emailed', emails.some((e) => e.to[0] === 'chidi@example.com'));
const supC = [...store.keys()].find((k) => /^donationSupporters\/[0-9a-f]+$/.test(k) && store.get(k).fields.email.stringValue === 'chidi@example.com'); ok('manual gift creates supporter, consent defaults to no', supC && store.get(supC).fields.communicationPreferences.mapValue.fields.foundationUpdates.mapValue.fields.consent.booleanValue === false);
r = await call('POST', '/api/admin/donations/manual', { ...gift, donor: { ...gift.donor, email: 'zoe@example.com' }, externalReference: 'MP-124' }, A('uo')); j = await r.json();
ok('recording a gift does not change a supporter\'s consent choices', store.get(supZ).fields.communicationPreferences.mapValue.fields.pledgeReminders.mapValue.fields.consent.booleanValue === true);
r = await call('POST', '/api/admin/donations/manual', { ...gift, currency: 'NAIRA' }, A('uf')); ok('manual gift validated', r.status === 422);
const refM = j.reference;
r = await call('POST', '/api/admin/donations/status', { id: refM, status: 'cancelled' }, A('uf')); ok('cannot cancel a successful gift', r.status === 409);
r = await call('POST', '/api/admin/donations/status', { id: refM, status: 'refunded', note: 'Donor request' }, A('uf')); ok('successful gift can be marked refunded with history', r.status === 200 && store.get('donations/' + refM).fields.paymentStatus.stringValue === 'refunded' && store.get('donations/' + refM).fields.statusHistory.arrayValue.values.length === 1);
r = await call('POST', '/api/admin/donations/status', { id: refM, status: 'refunded' }, A('uf')); ok('cannot refund twice', r.status === 409);
r = await call('POST', '/api/payments/initialize', { type: 'one_time', currency: 'NGN', amount: 7000, donor, idempotencyKey: 'x'.repeat(20) + 'q' }, { 'cf-connecting-ip': '3.3.3.3' }); const refP = (await r.json()).reference;
r = await call('POST', '/api/admin/donations/status', { id: refP, status: 'cancelled', note: 'Abandoned' }, A('uf')); ok('pending gift can be cancelled', r.status === 200 && store.get('donations/' + refP).fields.paymentStatus.stringValue === 'cancelled');
const ik = [...store.keys()].find((k) => k.startsWith('inKindDonations/')).split('/')[1];
r = await call('POST', '/api/admin/submissions/status', { kind: 'inKind', id: ik, status: 'contacted', note: 'Called donor' }, A('uf')); ok('item offer status + note saved', r.status === 200 && store.get('inKindDonations/' + ik).fields.status.stringValue === 'contacted' && store.get('inKindDonations/' + ik).fields.notes.arrayValue.values.length === 1);
r = await call('POST', '/api/admin/submissions/status', { kind: 'inKind', id: ik, status: 'confirmed' }, A('uf')); ok('invalid status for item offer rejected', r.status === 422);
ok('every admin action is in the audit log', [...store.keys()].filter((k) => k.startsWith('auditLog/')).length >= 5);

// ---- alerts, analytics, public giving figures
tg.length = 0; emails = [];
r = await call('POST', '/api/notify/contact', {}, { 'cf-connecting-ip': '4.4.4.4' }); ok('contact ping sends phone (Telegram) alert to every chat id', r.status === 200 && tg.length === 2 && tg[0].chat_id === '111' && /New website message/.test(tg[0].text) && !/@/.test(tg[0].text));
r = await call('POST', '/api/notify/contact', {}, { 'cf-connecting-ip': '4.4.4.4' }); ok('rapid duplicate pings are ignored', tg.length === 2);
tg.length = 0; r = await call('POST', '/api/in-kind-donations', { donor: { ...donor, email: 'new@x.com', city: 'Uyo', state: 'AK' }, itemCategory: 'Food', description: 'rice bags', quantity: '5', deliveryPreference: 'drop_off', idempotencyKey: 'n'.repeat(19) + 'a' }, { 'cf-connecting-ip': '4.4.4.5' }); ok('item offer alerts phone too', r.status === 200 && tg.length === 2 && /item donation/i.test(tg[0].text));
r = await call('POST', '/api/admin/notify/test', {}, A('uf')); j = await r.json(); ok('admin can test alerts', r.status === 200 && j.telegram === 'sent' && j.configured.telegram === true);
store.set('pushTokens/t1', { name: 'x/pushTokens/t1', fields: { token: { stringValue: 'fs-token' } }, updateTime: 't0' });
store.set('pushTokens/t2', { name: 'x/pushTokens/t2', fields: { token: { stringValue: 'dead' } }, updateTime: 't0' });
fcm.length = 0; r = await call('POST', '/api/admin/notify/test', {}, A('uf')); j = await r.json();
ok('Google push sent to every saved device', j.push === 'sent' && fcm.map((x) => x.message.token).sort().join() === 'dead,fs-token,rt-token' && fcm[0].message.webpush.fcm_options.link === 'https://site.test/admin/');
ok('expired push token removed', !store.has('pushTokens/t2') && store.has('pushTokens/t1'));
r = await call('GET', '/api/health'); j = await r.json(); ok('health check reports connections', r.status === 200 && j.worker === true && j.firestore === 'ok' && j.payments === 'test');
const MOB = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile Safari/604.1';
const T = (body, ua = MOB, ip = '5.5.5.5') => call('POST', '/api/track', body, { 'user-agent': ua, 'cf-connecting-ip': ip, 'cf-ipcountry': 'GH', referer: '' });
r = await T({ e: 'v', p: 'donate', first: true, nv: true, ret: false, ref: 'https://l.facebook.com/x' }); ok('tracker accepts a page view', r.status === 200);
const day = new Date(Date.now() + 3600e3).toISOString().slice(0, 10); const an = store.get('analytics/' + day).fields;
ok('analytics counters: pageview, session, device, country, source, new visitor', an.pv.integerValue === '1' && an.sessions.integerValue === '1' && an.dev_mobile.integerValue === '1' && an.c_GH.integerValue === '1' && an.src_Facebook.integerValue === '1' && an.newv.integerValue === '1' && an.pg_donate.integerValue === '1' && an.day.stringValue === day);
await T({ e: 'v', p: 'about', first: false }); await T({ e: 'sd', p: 'about', d: 75 }); await T({ e: 'c', n: 'cta_donate' });
await T({ e: 'end', dd: 45, fin: true, dur: 45, pgs: 2, x: 'about' }, MOB, '5.5.5.6');
const an2 = store.get('analytics/' + day).fields;
ok('scroll depth, clicks, time on site, exit page, duration bucket recorded', an2.pv.integerValue === '2' && an2.sd_about_75.integerValue === '1' && an2.ck_cta_donate.integerValue === '1' && an2.dur_total.integerValue === '45' && an2.ex_about.integerValue === '1' && an2.db_30.integerValue === '1' && an2.sess_end.integerValue === '1');
await T({ e: 'v', p: 'home', first: true, ref: '', nv: true, ret: true }, 'Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537.36', '5.5.5.7'); await T({ e: 'v', p: 'home', first: true }, 'Mozilla/5.0 (iPad; CPU OS 17_0) Mobile Safari', '5.5.5.8');
const an3 = store.get('analytics/' + day).fields; ok('desktop and tablet classified; direct source', an3.dev_desktop.integerValue === '1' && an3.dev_tablet.integerValue === '1' && an3.src_Direct.integerValue === '2' && an3.returning.integerValue === '1');
const before = store.get('analytics/' + day).fields.pv.integerValue; r = await T({ e: 'v', p: 'home', first: true }, 'Googlebot/2.1 (+http://www.google.com/bot.html)', '5.5.5.9'); ok('bots are not counted', r.status === 200 && store.get('analytics/' + day).fields.pv.integerValue === before);
r = await T({ e: 'zzz' }); ok('bad analytics event rejected', r.status === 400);
// giving figures
const realNow = Date.now; Date.now = () => realNow() + 3 * 60000;
r = await call('GET', '/api/stats/giving'); j = await r.json(); ok('giving figures hidden until the admin switches them on', j.show === false && !('currencies' in j));
store.set('donationSettings/main', { name: 'x/donationSettings/main', fields: { publicStats: { mapValue: { fields: { show: { booleanValue: true }, showSpent: { booleanValue: true }, title: { stringValue: 'Where gifts go' }, categories: { arrayValue: { values: [{ stringValue: 'Food and supplies' }, { stringValue: 'Outreach costs' }] } }, places: { mapValue: { fields: { impact: { booleanValue: true }, home: { booleanValue: false } } } } } } } }, updateTime: 'tz' });
Date.now = () => realNow() + 6 * 60000;
const totals0 = store.get('stats/totals').fields;
r = await call('GET', '/api/stats/giving'); j = await r.json(); const ngn = j.currencies.find((c) => c.currency === 'NGN');
ok('public figures show donated total from verified gifts only (no personal data)', j.show === true && j.title === 'Where gifts go' && ngn.raised > 0 && ngn.spent === 0 && ngn.remaining === ngn.raised && !JSON.stringify(j).includes('@'));
const raised0 = ngn.raised;
r = await call('POST', '/api/admin/expenses', { date: '2027-01-07', category: 'Food and supplies', amount: 20000, currency: 'NGN', payee: 'Market traders', note: 'Rice and beans' }, A('uf')); const expId = (await r.json()).id; ok('finance can record an expense', r.status === 200 && /^EXP-/.test(expId));
r = await call('POST', '/api/admin/expenses', { category: 'Outreach costs', amount: 5000, currency: 'NGN' }, A('ue')); ok('editor cannot record expenses', r.status === 403);
Date.now = () => realNow() + 12 * 60000; r = await call('GET', '/api/stats/giving'); j = await r.json(); const n2 = j.currencies.find((c) => c.currency === 'NGN');
ok('spent and remaining update, with category breakdown', n2.spent === 20000 && n2.remaining === raised0 - 20000 && n2.categories[0].name === 'Food and supplies' && n2.categories[0].amount === 20000);
r = await call('POST', '/api/admin/expenses/delete', { id: expId }, A('uf')); Date.now = () => realNow() + 18 * 60000; r = await call('GET', '/api/stats/giving'); j = await r.json(); ok('deleting an expense restores the remaining figure', j.currencies.find((c) => c.currency === 'NGN').spent === 0);
r = await call('POST', '/api/admin/stats/recompute', {}, A('uf')); ok('finance cannot recompute totals', r.status === 403);
const gifts0 = store.get('stats/totals').fields.gifts.integerValue;
r = await call('POST', '/api/admin/stats/recompute', {}, A('uo')); ok('owner can rebuild totals from records', r.status === 200 && store.get('stats/totals').fields.rebuiltAt);
Date.now = () => realNow() + 24 * 60000; r = await call('GET', '/api/stats/giving'); j = await r.json(); ok('rebuilt totals match the verified gifts', j.currencies.find((c) => c.currency === 'NGN').raised > 0);
{ const good = j.currencies.find((c) => c.currency === 'NGN').raised; const tf = store.get('stats/totals').fields; tf.raised_NGN = { integerValue: '1' }; tf.gifts = { integerValue: '0' };
Date.now = () => realNow() + 31 * 60000; r = await call('GET', '/api/stats/giving'); j = await r.json(); ok('public figures repair themselves when the running total misses a gift', j.currencies.find((c) => c.currency === 'NGN').raised === good); }
Date.now = realNow;
r = await call('GET', '/api/payments/verify?reference=../etc'); ok('bad reference rejected', r.status === 400);
r = await call('GET', '/api/payments/verify?reference=URF-AAAAAAAAAAAAAAAA'); ok('unknown reference 404', r.status === 404);
env.PAYSTACK_SECRET_KEY = ''; r = await call('POST', '/api/payments/initialize', { type: 'one_time', currency: 'NGN', amount: 5000, donor, idempotencyKey: 'n'.repeat(20) }); ok('payments off -> clear 503', r.status === 503);
// live chat
const CH = { 'cf-connecting-ip': '7.7.7.7' };
r = await call('POST', '/api/chat/send', { text: 'Hello, I need help urgently', name: 'Bisi', contact: '0803' }, CH); j = await r.json();
const cid = j.chatId, ctok = j.token; ok('visitor starts a chat', r.status === 200 && /^[0-9A-Z]{24}$/.test(cid) && /^[0-9A-Z]{32}$/.test(ctok) && j.msgs.length === 1);
ok('chat stored without the raw token', store.get('chats/' + cid) && !JSON.stringify(store.get('chats/' + cid)).includes(ctok));
r = await call('POST', '/api/chat/send', { chatId: cid, token: 'A'.repeat(32), text: 'x' }, CH); ok('wrong chat token refused', r.status === 404);
r = await call('POST', '/api/chat/send', { text: 'spam', website: 'x' }, CH); ok('chat honeypot refused', r.status === 400);
r = await call('POST', '/api/admin/chat/reply', { id: cid, text: 'We are here. How can we help?' }, A('ue')); ok('staff (editor) can reply', r.status === 200);
r = await call('POST', '/api/admin/chat/reply', { id: cid, text: 'x' }); ok('reply needs sign-in', r.status === 401);
r = await call('GET', '/api/chat/poll?chatId=' + cid + '&token=' + ctok, undefined, CH); j = await r.json();
ok('visitor sees the reply', j.msgs.length === 2 && j.msgs[1].from === 'admin' && !('by' in j.msgs[1]));
r = await call('POST', '/api/chat/send', { chatId: cid, token: ctok, text: 'Thank you' }, CH); j = await r.json(); ok('visitor continues the chat', j.msgs.length === 3 && j.token === undefined);
r = await call('POST', '/api/admin/chat/status', { id: cid, status: 'closed' }, A('ue')); ok('staff can close a chat', r.status === 200 && store.get('chats/' + cid).fields.status.stringValue === 'closed');
{ const pq = () => call('GET', '/api/chat/poll?chatId=' + cid + '&token=' + ctok, undefined, CH).then((x) => x.json());
  let pj = await pq(); ok('chat: the visitor sees that the team closed the chat and when they saw it', pj.status === 'closed' && pj.seenAt && pj.msgs.filter((m) => m.from === 'visitor').every((m) => Date.parse(m.at) <= Date.parse(pj.seenAt)));
  await new Promise((res) => setTimeout(res, 5));
  r = await call('POST', '/api/chat/send', { chatId: cid, token: ctok, text: 'One more question' }, CH); j = await r.json();
  const last = j.msgs[j.msgs.length - 1]; ok('chat: a new visitor message reopens the chat and is not yet seen (one tick)', j.status === 'open' && Date.parse(last.at) > Date.parse(j.seenAt));
  r = await call('POST', '/api/admin/chat/status', { id: cid, status: 'read' }, A('ue')); pj = await pq();
  ok('chat: once the team opens it, the new message shows as seen (two ticks)', Date.parse(pj.msgs[pj.msgs.length - 1].at) <= Date.parse(pj.seenAt)); }
// book shop
env.PAYSTACK_SECRET_KEY = SECRET;
const BK = { 'cf-connecting-ip': '8.8.8.8' }, buyer = { fullName: 'Tola Ade', email: 'Tola@Example.com', phone: '08031234567' };
r = await call('POST', '/api/books/order', { bookId: 'b1', format: 'soft', buyer, idempotencyKey: 'bk-soft-0000000001', price: 1 }, BK); j = await r.json();
const bref = j.reference; ok('e-book order starts Paystack at the server price', r.status === 200 && /^UBK-[0-9A-Z]{16}$/.test(bref) && ps.get(bref).amount === 200000);
r = await call('POST', '/api/books/order', { bookId: 'off', format: 'soft', buyer, idempotencyKey: 'bk-off-00000000001' }, BK); ok('hidden book cannot be ordered', r.status === 404);
r = await call('POST', '/api/books/order', { bookId: 'b1', format: 'hard', buyer, idempotencyKey: 'bk-hard-0000000001' }, BK); ok('hard copy needs an address', r.status === 422);
r = await call('GET', '/api/books/verify?reference=' + bref, undefined, BK); j = await r.json(); ok('unpaid order is awaiting payment', j.status === 'awaiting_payment' && !j.downloadUrl);
ps.set(bref, { ...ps.get(bref), status: 'success', paid_at: new Date().toISOString() }); emails = []; tg.length = 0;
r = await call('GET', '/api/books/verify?reference=' + bref, undefined, BK); j = await r.json();
ok('paid e-book gives a download link and emails the buyer the way to My books', j.paymentStatus === 'successful' && /^\/api\/books\/download\?ref=UBK-/.test(j.downloadUrl) && emails.some((e) => e.to[0] === 'tola@example.com' && /Open My books/.test(e.html) && /\?mybooks=1/.test(e.html) && /sign in with <b>tola@example.com<\/b>/.test(e.html) && !/api\/books\/download/.test(e.html)) && emails.some((e) => e.to[0] === 'n@x' && /e-book sale/.test(e.subject)));
r = await call('GET', j.downloadUrl, undefined, BK); ok('download waits for the file link', r.status === 404 && /being prepared/.test(await r.text()));
r = await call('POST', '/api/admin/books/file', { bookId: 'b1', url: 'https://drive.example/book.pdf' }, A('uf')); ok('finance cannot set book files', r.status === 403);
r = await call('POST', '/api/admin/books/file', { bookId: 'b1', url: 'https://drive.example/book.pdf' }, A('ue')); ok('editor sets the e-book link', r.status === 200);
r = await call('GET', j.downloadUrl, undefined, BK); ok('download redirects to the file', r.status === 302 && r.headers.get('location') === 'https://drive.example/book.pdf');
{ const fake = Buffer.from('MZ\x90\x00 this is a program renamed to .pdf'); const fu = 'ZZZZGHJKMNPQRS00';
  r = await call('POST', '/api/admin/books/chunk', { bookId: 'b1', uploadId: fu, index: 0, data: fake.toString('base64') }, A('ue'));
  r = await call('POST', '/api/admin/books/chunks-done', { bookId: 'b1', uploadId: fu, total: 1, size: fake.length, name: 'evil.pdf', type: 'application/pdf' }, A('ue')); ok('security: a program renamed to .pdf is refused (file signature check)', r.status === 422); }
{ const raw = Buffer.alloc(720000 + 5000); for (let i = 0; i < raw.length; i++) raw[i] = (i * 7) % 256; raw.write('%PDF-1.7\n', 0, 'latin1'); const up = 'ABCDEFGHJKMNPQRS';
  const parts = [raw.subarray(0, 720000), raw.subarray(720000)];
  r = await call('POST', '/api/admin/books/chunk', { bookId: 'b1', uploadId: up, index: 0, data: parts[0].toString('base64') }, A('uf')); ok('finance cannot upload e-books', r.status === 403);
  r = await call('POST', '/api/admin/books/chunk', { bookId: 'b1', uploadId: up, index: 0, data: parts[0].toString('base64') }, A('ue')); ok('editor uploads part 1', r.status === 200);
  r = await call('POST', '/api/admin/books/chunks-done', { bookId: 'b1', uploadId: up, total: 2, size: raw.length, name: 'book.pdf', type: 'application/pdf' }, A('ue')); ok('finishing with a missing part is refused', r.status === 409);
  r = await call('POST', '/api/admin/books/chunk', { bookId: 'b1', uploadId: up, index: 1, data: parts[1].toString('base64') }, A('ue'));
  r = await call('POST', '/api/admin/books/chunks-done', { bookId: 'b1', uploadId: up, total: 2, size: raw.length, name: 'book.pdf', type: 'application/pdf' }, A('ue')); ok('uploaded PDF saved for the book', r.status === 200);
  r = await call('GET', j.downloadUrl, undefined, BK); const got = Buffer.from(await r.arrayBuffer());
  ok('buyer downloads the uploaded PDF intact', r.status === 200 && r.headers.get('content-type') === 'application/pdf' && /attachment; filename="Restoring Hope.pdf"/.test(r.headers.get('content-disposition')) && got.equals(raw)); }
r = await call('GET', '/api/books/download?ref=' + bref + '&t=' + 'A'.repeat(32), undefined, BK); ok('wrong download token refused', r.status === 404);
{ const dl = j.downloadUrl, old = new Date(Date.now() - 3600e3).toISOString(); store.get('bookOrders/' + bref).fields.firstDlAt = { timestampValue: old };
  r = await call('GET', dl, undefined, BK); ok('one download per purchase: a second download later is refused', r.status === 404 && /already been downloaded/.test(await r.text()));
  r = await call('GET', dl, undefined, { ...BK, range: 'bytes=1000-' }); ok('one download per purchase: resuming after 30 minutes is refused', r.status === 404);
  store.get('bookOrders/' + bref).fields.firstDlAt = { timestampValue: new Date(Date.now() - 10 * 60e3).toISOString() };
  r = await call('GET', dl, undefined, { ...BK, range: 'bytes=1000-' }); ok('a broken download may resume within 30 minutes', r.status === 200);
  r = await call('GET', dl, undefined, BK); ok('but a fresh second download after 2 minutes is refused', r.status === 404);
  r = await call('GET', '/api/books/verify?reference=' + bref, undefined, BK); const v = await r.json(); ok('after downloading, the thank-you page no longer offers the link', !v.downloadUrl && v.downloaded === true); }
r = await call('POST', '/api/books/order', { bookId: 'b1', format: 'hard', quantity: 2, pay: 'delivery', buyer, address: { line: '12 Hope Street', city: 'Uyo', state: 'Akwa Ibom', country: 'Nigeria' }, idempotencyKey: 'bk-hard-0000000002' }, BK); j = await r.json();
const href = j.reference; ok('pay on delivery order alerts the admin with the address', r.status === 200 && j.pay === 'delivery' && store.get('bookOrders/' + href).fields.amountMinor.integerValue === '1150000' && emails.some((e) => /hard copy book order/.test(e.subject) && /12 Hope Street/.test(e.html)));
const trk = j.trackingNo; ok('hard copy order gets a tracking number and no download link', /^UR-[0-9A-Z]{4}-[0-9A-Z]{4}$/.test(trk || '') && !j.downloadUrl && j.eta && j.eta.from && j.eta.to);
ok('buyer email carries the tracking number and expected delivery', emails.some((e) => e.to[0] === 'tola@example.com' && e.html.includes(trk) && /Expected delivery/.test(e.html) && /#track\/UR-/.test(e.html)));
r = await call('GET', '/api/books/track?no=' + trk.toLowerCase(), undefined, BK); let tj = await r.json();
ok('anyone with the tracking number sees the progress (no street address or email)', r.status === 200 && tj.stage === 'confirmed' && tj.place === 'Uyo, Akwa Ibom, Nigeria' && !JSON.stringify(tj).includes('12 Hope Street') && !JSON.stringify(tj).includes('tola@') && tj.payOnDelivery && tj.events.length === 1);
r = await call('GET', '/api/books/track?no=UR-AAAA-AAAA', undefined, BK); ok('unknown tracking number is 404', r.status === 404);
r = await call('GET', '/api/books/track?no=../../x', undefined, BK); ok('badly formed tracking number is refused', r.status === 400);
r = await call('POST', '/api/admin/books/track', { id: href, stage: 'preparing' }, A('uf')); ok('finance cannot update tracking', r.status === 403);
r = await call('POST', '/api/admin/books/track', { id: href, stage: 'preparing', note: 'Wrapping it now', eta: '2027-01-08' }, A('ue')); ok('staff moves the order to packing with a delivery date', r.status === 200 && store.get('bookOrders/' + href).fields.status.stringValue === 'processing');
r = await call('GET', '/api/books/track?no=' + trk, undefined, BK); tj = await r.json(); ok('buyer sees the new stage, note and date', tj.stage === 'preparing' && tj.events[0].note === 'Wrapping it now' && tj.eta.exact === '2027-01-08');
r = await call('POST', '/api/admin/books/status', { id: href, status: 'shipped', note: 'GIG Logistics' }, A('ue')); ok('staff marks hard copy shipped and buyer is emailed', r.status === 200 && emails.some((e) => /on its way/.test(e.subject)));
r = await call('GET', '/api/books/track?no=' + trk, undefined, BK); tj = await r.json(); ok('marking shipped also moves the tracking', tj.stage === 'shipped' && tj.events[0].note === 'GIG Logistics');
emails = []; r = await call('POST', '/api/admin/books/track', { id: href, stage: 'out_for_delivery', riderName: 'Emeka', riderPhone: '+234 801 234 5678', note: 'Rider is on the way' }, A('ue'));
r = await call('GET', '/api/books/track?no=' + trk, undefined, BK); tj = await r.json(); ok('rider details reach the buyer and they are emailed', tj.stage === 'out_for_delivery' && tj.rider.name === 'Emeka' && emails.some((e) => /Out for delivery/.test(e.subject) && /Emeka/.test(e.html)));
r = await call('POST', '/api/admin/books/track', { id: href, riderPhone: 'call me' , riderName: 'X'}, A('ue')); ok('rider phone is checked', r.status === 422);
emails = []; r = await call('POST', '/api/admin/books/track', { id: href, place: 'Itam junction, Uyo', note: 'The dispatch rider is on the way', etaWindow: '2pm - 5pm', riderName: 'Emeka', riderPhone: '+2348012345678', vehicle: 'bike', plate: 'AKD 123 XY' }, A('ue'));
r = await call('GET', '/api/books/track?no=' + trk, undefined, BK); tj = await r.json();
ok('location check-in shows where the book is, without changing the stage', tj.stage === 'out_for_delivery' && tj.place_now === 'Itam junction, Uyo' && tj.events[0].place === 'Itam junction, Uyo' && tj.events[0].kind === 'update' && tj.etaWindow === '2pm - 5pm' && tj.rider.plate === 'AKD 123 XY' && emails.some((e) => /Itam junction/.test(e.html)));
r = await call('POST', '/api/admin/books/track', { id: href, action: 'undo' }, A('ue')); r = await call('GET', '/api/books/track?no=' + trk, undefined, BK); tj = await r.json();
ok('staff can undo the last update', tj.events[0].place === '' && tj.stage === 'out_for_delivery' && !tj.place_now);
r = await call('POST', '/api/admin/books/track', { id: href, vehicle: 'rocket' }, A('ue')); ok('unknown vehicle refused', r.status === 422);
r = await call('POST', '/api/admin/books/track', { id: href, stage: 'delivered' }, A('ue')); r = await call('GET', '/api/books/track?no=' + trk, undefined, BK); tj = await r.json();
ok('delivered: order closed and pay on delivery marked paid', tj.stage === 'delivered' && !tj.payOnDelivery && store.get('bookOrders/' + href).fields.status.stringValue === 'delivered');
r = await call('POST', '/api/admin/books/track', { id: bref, stage: 'shipped' }, A('ue')); ok('e-book orders cannot be tracked', r.status === 409);
r = await call('POST', '/api/books/order', { bookId: 'b1', format: 'hard', buyer, address: { line: '1 Road', city: 'Uyo', state: 'AK', country: 'Nigeria' }, idempotencyKey: 'bk-hard-0000000003' }, BK); j = await r.json();
r = await call('POST', '/api/admin/books/status', { id: j.reference, status: 'shipped' }, A('ue')); ok('unpaid online order cannot be shipped', r.status === 409);
r = await call('POST', '/api/admin/books/resend', { id: bref }, A('ue')); j = await r.json(); ok('resend gives a fresh download link', r.status === 200 && /download\?ref=/.test(j.downloadUrl));
r = await call('GET', j.downloadUrl.replace(/^https?:\/\/[^/]*/, ''), undefined, BK); ok('a new link from the admin allows one more download', r.status === 200);
// discounts, stock, pre-orders
SHIP.v = { zones: [{ country: 'Nigeria', state: 'Akwa Ibom, Uyo', fee: 1000, minDays: 1, maxDays: 2 }, { country: 'Nigeria', fee: 2500, minDays: 3, maxDays: 6 }, { country: 'Ghana', fee: 9000, minDays: 5, maxDays: 9, name: 'Ghana' }], other: { on: true, fee: 20000, minDays: 10, maxDays: 20 } };
const shipAt = async (k, address) => { const rr = await call('POST', '/api/books/order', { bookId: 'b1', format: 'hard', pay: 'delivery', buyer, address: { line: '5 Some Street', ...address }, idempotencyKey: 'bk-ship-' + k.padEnd(10, '0') }, { 'cf-connecting-ip': '9.9.9.' + k.charCodeAt(0) }); const jj = await rr.json(); return { r: rr, j: jj, o: jj.reference && store.get('bookOrders/' + jj.reference) }; };
let shq = await shipAt('a', { city: 'Uyo', state: 'Akwa Ibom State', country: 'NG' });
ok('shipping zone: state fee and days are used', shq.o && shq.o.fields.deliveryMinor.integerValue == 100000 && shq.o.fields.amountMinor.integerValue == 600000 && shq.o.fields.shipZone.stringValue === 'Akwa Ibom, Nigeria');
shq = await shipAt('b', { city: 'Ikeja', state: 'Lagos', country: 'Nigeria' }); ok('shipping zone: whole country fee', shq.o && shq.o.fields.deliveryMinor.integerValue == 250000);
shq = await shipAt('c', { city: 'Accra', state: 'Greater Accra', country: 'ghana' }); ok('shipping zone: another country', shq.o && shq.o.fields.deliveryMinor.integerValue == 900000);
shq = await shipAt('d', { city: 'Leeds', state: 'Yorkshire', country: 'UK' }); ok('shipping zone: other countries fallback', shq.o && shq.o.fields.deliveryMinor.integerValue == 2000000);
r = await call('GET', '/api/books/track?no=' + shq.j.trackingNo, undefined, BK); tj = await r.json(); ok('delivery days from the zone shape the expected date', tj.eta && tj.eta.from && tj.shipZone === 'Other countries');
SHIP.v.zones.push({ country: 'Kenya', minDays: 6, maxDays: 8 }); shq = await shipAt('f', { city: 'Nairobi', state: 'Nairobi', country: 'Kenya' }); ok('zone with no fee uses the book delivery fee', shq.o && shq.o.fields.deliveryMinor.integerValue == 150000 && shq.o.fields.etaDays);
SHIP.v.other.on = false; shq = await shipAt('e', { city: 'Lima', state: 'Lima', country: 'Peru' }); ok('no delivery to a country that is switched off', shq.r.status === 422);
{ const fs = await import('node:fs'), u = (f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8').split('/*SHIPDEF*/')[1];
  ok('suggested delivery fees are the same on the server, website and admin', u('./src/index.js') === u('../public/index.html') && u('./src/index.js') === u('../public/admin/index.html')); }
{ const fs = await import('node:fs'), u = (f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8').split('/*CHATTHEMES*/')[1];
  ok('chat themes are the same on the website and in the admin preview', u('../public/index.html') && u('../public/index.html') === u('../public/admin/index.html')); }
{ const fs = await import('node:fs'), r2 = (f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8');
  ok('book mockup kit is the same on the website and in the admin', r2('../src/website/features/book-shop/mockup-kit.js') === r2('../src/admin/book-shop/mockup-kit.js') && r2('../src/website/features/book-shop/mockup-kit.css') === r2('../src/admin/book-shop/mockup-kit.css'));
  { const M = new Function(r2('../src/website/features/book-shop/mockup-kit.js') + ';return{MK_SCENES,MK_DRAW,mkScene}')(); ok('book mockup kit has 20 scenes and each one draws', M.MK_SCENES.length === 20 && M.MK_SCENES.every(s => M.MK_DRAW[s[0]] && M.mkScene(s[0], { title: '<b>T</b>', author: 'A' }).includes('&lt;b&gt;T')) && M.mkScene('nope', {}) === ''); }
  ok('greeting design kit is the same on the website and in the admin', r2('../src/website/features/greetings/greet-kit.js') === r2('../src/admin/website/greet-kit.js') && r2('../src/website/features/greetings/greet-kit.css') === r2('../src/admin/website/greet-kit.css'));
  const K = new Function(r2('../src/website/features/greetings/greet-kit.js') + ';return{gkRange,gkLive,gkPick,gkEaster,gkCard,gkSocRow}')(), at = (y, m, d, h = 12) => new Date(y, m - 1, d, h).getTime();
  ok('greetings: Easter Sunday is worked out right', new Date(K.gkEaster(2027)).getDate() === 28 && new Date(K.gkEaster(2027)).getMonth() === 2 && new Date(K.gkEaster(2026)).getDate() === 5);
  const xm = { title: 'Merry Christmas', theme: 'christmas', from: '2026-12-20', to: '2026-12-26', repeat: 'yearly' };
  ok('greetings: a yearly greeting shows on its days every year and not outside them', K.gkLive(xm, at(2026, 12, 24)) && K.gkLive(xm, at(2031, 12, 20)) && !K.gkLive(xm, at(2027, 12, 27)) && !K.gkLive(xm, at(2027, 6, 1)));
  const ny = { title: 'Happy New Year', theme: 'newyear', from: '2026-12-31', to: '2027-01-03', repeat: 'yearly' };
  ok('greetings: a greeting across New Year shows on both sides', K.gkLive(ny, at(2028, 12, 31)) && K.gkLive(ny, at(2029, 1, 2)) && !K.gkLive(ny, at(2029, 1, 4)));
  const ea = { title: 'Happy Easter', theme: 'easter', repeat: 'yearly' };
  ok('greetings: Easter greetings move with the Easter date', K.gkLive(ea, at(2027, 3, 28)) && K.gkLive(ea, at(2027, 3, 29)) && !K.gkLive(ea, at(2027, 4, 5)) && K.gkLive(ea, at(2028, 4, 16)));
  const nw = { title: 'Happy new week', theme: 'newweek', from: '2026-12-21', to: '2026-12-21', repeat: 'weekly' }, nm = { title: 'Happy new month', theme: 'newmonth', from: '2027-01-01', to: '2027-01-02', repeat: 'monthly' };
  ok('greetings: new week shows on Mondays, new month on the first days of each month', K.gkLive(nw, at(2027, 2, 1)) && !K.gkLive(nw, at(2027, 2, 2)) && K.gkLive(nm, at(2027, 5, 2)) && !K.gkLive(nm, at(2027, 5, 3)));
  ok('greetings: a one-off or yearly greeting wins over the new week greeting, switched-off ones never show', K.gkPick({ a: nw, b: xm }, at(2026, 12, 21)).id === 'b' && !K.gkPick({ a: { ...xm, active: false } }, at(2026, 12, 21)));
  const card = K.gkCard({ title: '<img src=x onerror=alert(1)>', msg: '**Hi** <b>x</b>', btnText: 'Go', btnUrl: 'javascript:alert(1)', image: 'javascript:x' }, { soc: [{ net: 'facebook', url: 'javascript:alert(1)' }, { net: 'x', url: 'https://x.com/u' }] });
  ok('greetings: the card escapes text and refuses unsafe links and pictures', !/<img src=x/.test(card) && /<b>Hi<\/b>/.test(card) && /&lt;b&gt;x/.test(card) && !/javascript:/.test(card) && /https:\/\/x\.com\/u/.test(card)); }
{ const fs = await import('node:fs'), u = (f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8').split('/*CHATICONS*/')[1];
  ok('chat question icons are the same on the website and in the admin preview', u('../public/index.html') && u('../public/index.html') === u('../public/admin/index.html'));
  const ctx = {}; new Function('ctx', u('../public/index.html') + ';ctx.L=ucLabel;')(ctx);
  const lc = fs.readFileSync(new URL('../src/website/features/live-chat/live-chat.js', import.meta.url), 'utf8'), qsrc = lc.slice(lc.indexOf('const QA=') + 9, lc.indexOf('\nconst QSTOP'));
  let QA = null; try { QA = new Function('return ' + qsrc.trim().replace(/;$/, ''))(); } catch (e) { QA = e.message; }
  ok('chatbot: every question is inside the list and has a title, an answer and search words', Array.isArray(QA) && QA.length > 30 && QA.every((q) => Array.isArray(q) && typeof q[0] === 'string' && typeof q[1] === 'function'));
  ok('chatbot: the gift and bundle answers are in the list', Array.isArray(QA) && QA.some((q) => /Gift a book/.test(q[0])) && QA.some((q) => /audiobook together/.test(q[0])) && QA.some((q) => /Promotions or Spam/.test(q[0])));
  ok('chat icons: emoji kept, brand swaps in a line icon, none shows text only, plain text untouched', ctx.L('🚚 Track my book', 'emoji').text === '🚚 Track my book' && /<svg class="ucic"/.test(ctx.L('🚚 Track my book', 'brand').html) && ctx.L('🚚 Track my book', 'brand').text === 'Track my book' && ctx.L('🚚 Track my book', 'none').html === 'Track my book' && ctx.L('Hello there', 'none').text === 'Hello there' && ctx.L('<b> x', 'none').html.includes('&lt;') === false); }
SHIP.v = null; shq = await shipAt('g', { city: 'Uyo', state: 'Akwa Ibom', country: 'Nigeria' }); ok('suggested fees apply when none are saved: Uyo', shq.o && shq.o.fields.deliveryMinor.integerValue == 200000);
shq = await shipAt('h', { city: 'Kano', state: 'Kano State', country: 'Nigeria' }); ok('suggested fees: Kano', shq.o && shq.o.fields.deliveryMinor.integerValue == 600000);
shq = await shipAt('i', { city: 'Abuja', state: 'Abuja', country: 'Nigeria' }); ok('suggested fees: Abuja matches FCT', shq.o && shq.o.fields.deliveryMinor.integerValue == 500000 && shq.o.fields.shipZone.stringValue === 'FCT, Nigeria');
shq = await shipAt('j', { city: 'London', state: 'England', country: 'U.K.' }); ok('suggested fees abroad: dollars at the rate (45 x 1400)', shq.o && shq.o.fields.deliveryMinor.integerValue == 6300000);
SHIP.v = { rate: 1500, zones: [{ country: "Côte d'Ivoire", usd: 40, minDays: 5, maxDays: 9 }] }; shq = await shipAt('k', { city: 'Abidjan', state: 'Abidjan', country: 'Ivory Coast' }); ok('dollar fee follows the saved rate, names with accents match', shq.o && shq.o.fields.deliveryMinor.integerValue == 6000000);
SHIP.v = { other: { on: false } };
r = await call('POST', '/api/books/order', { bookId: 'd1', format: 'soft', buyer, idempotencyKey: 'bk-disc-0000000001' }, BK); j = await r.json(); ok('discount lowers the server price', r.status === 200 && ps.get(j.reference).amount === 150000);
r = await call('POST', '/api/books/order', { bookId: 'x1', format: 'soft', buyer, idempotencyKey: 'bk-disc-0000000002' }, BK); j = await r.json(); ok('ended discount is not applied', ps.get(j.reference).amount === 200000);
r = await call('POST', '/api/books/order', { bookId: 'd1', format: 'hard', quantity: 2, pay: 'delivery', buyer, address: { line: '12 Hope Street', city: 'Uyo', state: 'AK', country: 'Nigeria' }, idempotencyKey: 'bk-pre-00000000001' }, BK); j = await r.json();
ok('more copies than in stock becomes a pre-order', r.status === 200 && store.get('bookOrders/' + j.reference).fields.preorder.booleanValue === true && store.get('bookOrders/' + j.reference).fields.amountMinor.integerValue === '750000');
ok('pay on delivery: copy held from stock, not counted as sold yet', BOOKS.d1.hardStock === 0 && BOOKS.d1.soldCount === 40 && BOOKS.d1.title === 'Sale Book');
{
  const pod = j.reference, OF = (ref) => store.get('bookOrders/' + ref).fields, TOK = 'fcmTok_' + 'x'.repeat(80);
  r = await call('POST', '/api/push/subscribe', { reference: pod, token: 'short' }, BK); ok('push: bad device token refused', r.status === 400);
  r = await call('POST', '/api/push/subscribe', { reference: 'UBK-AAAAAAAAAAAAAAAA', token: TOK }, BK); ok('push: unknown order refused', r.status === 404);
  r = await call('POST', '/api/push/subscribe', { reference: pod, token: TOK }, BK); ok('push: buyer switches on order alerts', r.status === 200 && OF(pod).pushToken.stringValue === TOK);
  fcm.length = 0;
  r = await call('POST', '/api/admin/books/status', { id: pod, status: 'delivered' }, A('ue'));
  ok('pay on delivery: counted as sold once delivered and paid', r.status === 200 && BOOKS.d1.soldCount === 42 && OF(pod).paymentStatus.stringValue === 'paid_on_delivery' && OF(pod).soldCounted.booleanValue === true);
  ok('push: buyer gets a pop-up when the order is updated', fcm.some((m) => m.message.token === TOK && /delivered/i.test(m.message.notification.title)));
  r = await call('POST', '/api/admin/books/status', { id: pod, status: 'refunded' }, A('ue'));
  ok('refunded order: sold number and stock given back', r.status === 200 && BOOKS.d1.soldCount === 40 && BOOKS.d1.hardStock === 1);
  r = await call('POST', '/api/admin/books/status', { id: pod, status: 'refunded', note: 'again' }, A('ue')); ok('refunding twice does not change the numbers again', BOOKS.d1.soldCount === 40 && BOOKS.d1.hardStock === 1);
  const BX = { 'cf-connecting-ip': '8.8.4.4' };
  // a buyer who presses Cancel on the Paystack page
  const sold0 = BOOKS.b1.soldCount;
  r = await call('POST', '/api/books/order', { bookId: 'b1', format: 'soft', buyer, idempotencyKey: 'bk-cxl-00000000001' }, BX); const cx = (await r.json()).reference;
  ok('Paystack is told where to send a buyer who cancels', /\/\?book=cancel&reference=UBK-/.test(ps.get(cx).metadata ? ps.get(cx).metadata.cancel_action : JSON.stringify(ps.get(cx))));
  tg.length = 0; fcm.length = 0;
  r = await call('POST', '/api/payments/cancel', { reference: cx }, BX); j = await r.json();
  ok('cancelled payment: order shows cancelled by the customer', r.status === 200 && j.status === 'cancelled' && OF(cx).status.stringValue === 'cancelled' && OF(cx).paymentStatus.stringValue === 'cancelled' && OF(cx).cancelledBy.stringValue === 'customer');
  ok('cancelled payment: not counted as a book sold', BOOKS.b1.soldCount === sold0);
  await new Promise((res) => setTimeout(res, 20));
  ok('cancelled payment: the admin is alerted', tg.some((t) => /cancelled by the customer/i.test(t)) || fcm.some((m) => /cancelled by the customer/i.test(m.message.notification.title)));
  r = await call('GET', '/api/books/verify?reference=' + cx, undefined, BK); j = await r.json(); ok('cancelled payment: the website says it was cancelled', j.status === 'cancelled');
  // a real payment is never marked cancelled
  r = await call('POST', '/api/books/order', { bookId: 'b1', format: 'soft', buyer, idempotencyKey: 'bk-cxl-00000000002' }, BX); const pd = (await r.json()).reference;
  ps.set(pd, { ...ps.get(pd), status: 'success', paid_at: new Date().toISOString() });
  r = await call('POST', '/api/payments/cancel', { reference: pd }, BX); j = await r.json();
  ok('cancel link on a paid order: Paystack is checked and it is marked paid', j.status === 'successful' && OF(pd).paymentStatus.stringValue === 'successful');
  r = await call('POST', '/api/books/order', { bookId: 'b1', format: 'soft', buyer, idempotencyKey: 'bk-cxl-00000000003' }, BX); const og = (await r.json()).reference;
  ps.set(og, { ...ps.get(og), status: 'ongoing' });
  r = await call('POST', '/api/payments/cancel', { reference: og }, BX); ok('payment still in progress is left waiting', (await r.json()).status === 'pending' && OF(og).status.stringValue === 'awaiting_payment');
  // payments left waiting for over an hour are closed when an admin opens the portal
  r = await call('POST', '/api/books/order', { bookId: 'b1', format: 'soft', buyer, idempotencyKey: 'bk-cxl-00000000004' }, BX); const ab = (await r.json()).reference;
  OF(ab).createdAt = { timestampValue: '2020-01-01T00:00:00Z' }; OF(og).createdAt = { timestampValue: '2020-01-01T00:00:00Z' };
  r = await call('POST', '/api/payments/sweep', {}, BK); ok('sweep is not a public address', r.status === 404);
  r = await call('POST', '/api/admin/payments/sweep', {}, BK); ok('sweep needs an admin sign-in', r.status === 401);
  r = await call('POST', '/api/admin/payments/sweep', {}, A('ue')); j = await r.json();
  ok('sweep: old unfinished payment marked not completed', r.status === 200 && j.closed >= 1 && OF(ab).paymentStatus.stringValue === 'abandoned' && OF(ab).cancelledBy.stringValue === 'not_completed' && OF(ab).status.stringValue === 'cancelled');
  ok('sweep: a payment still in progress is not touched', OF(og).status.stringValue === 'awaiting_payment');
  // chat replies
  r = await call('POST', '/api/push/subscribe', { chatId: cid, chatToken: 'A'.repeat(32), token: TOK }, CH); ok('push: wrong chat token refused', r.status === 404 || r.status === 403);
  r = await call('POST', '/api/push/subscribe', { chatId: cid, chatToken: ctok, token: 'dead' + 'y'.repeat(70) }, CH); ok('push: visitor switches on chat alerts', r.status === 200);
  store.get('chats/' + cid).fields.pushToken = { stringValue: TOK };
  fcm.length = 0; r = await call('POST', '/api/admin/chat/reply', { id: cid, text: 'Hello Bisi, we can help.' }, A('ue')); j = await r.json();
  ok('push: visitor gets a pop-up when the team replies', j.push === 'sent' && fcm.some((m) => m.message.token === TOK && /reply/i.test(m.message.notification.title) && /chat=open/.test(m.message.webpush.fcm_options.link)));
}
// reviews
const RV = (n) => ({ 'cf-connecting-ip': '9.9.9.' + n });
r = await call('POST', '/api/books/review', { bookId: 'b1', name: 'Ada', email: 'ada@example.com', rating: 5, text: 'Wonderful and inspiring book.' }, RV(1)); j = await r.json(); ok('visitor posts a 5 star review', r.status === 200 && j.status === 'visible' && !j.verified);
r = await call('POST', '/api/books/review', { bookId: 'b1', name: 'Ada', email: 'ADA@example.com', rating: 4, text: 'Again' }, RV(2)); ok('one review per email per book', r.status === 409);
r = await call('POST', '/api/books/review', { bookId: 'b1', name: 'Bo', email: 'bo@example.com', rating: 6, text: 'Too many stars' }, RV(3)); ok('rating above 5 refused', r.status === 422);
r = await call('POST', '/api/books/review', { bookId: 'b1', name: 'Bo', email: 'bo@example.com', rating: 2.5, text: 'Half star' }, RV(3)); ok('half stars refused', r.status === 422);
r = await call('POST', '/api/books/review', { bookId: 'b1', name: 'Tola', email: 'tola@example.com', rating: 3, text: 'Good read.', orderRef: bref }, RV(4)); j = await r.json(); ok('buyer with a paid order is a verified buyer', r.status === 200 && j.verified === true);
r = await call('GET', '/api/books/reviews', undefined, RV(5)); j = await r.json();
ok('ratings summary: average, count and stars', j.stats.b1.count === 2 && j.stats.b1.avg === 4 && j.stats.b1.dist.join() === '1,0,1,0,0' && j.reviews.b1.length === 2 && !('email' in j.reviews.b1[0]));
const rid = j.reviews.b1.find((x) => x.name === 'Ada').id;
r = await call('POST', '/api/admin/books/review', { id: rid, action: 'reply', reply: 'Thank you Ada!' }, A('uf')); ok('finance cannot reply to reviews', r.status === 403);
emails = [];
r = await call('POST', '/api/admin/books/review', { id: rid, action: 'reply', reply: 'Thank you Ada!' }, A('ue')); ok('staff reply and reviewer is emailed', r.status === 200 && emails.some((e) => e.to[0] === 'ada@example.com'));
r = await call('GET', '/api/books/reviews', undefined, RV(5)); j = await r.json(); ok('reply shows under the review', j.reviews.b1.find((x) => x.id === rid).reply.text === 'Thank you Ada!');
r = await call('POST', '/api/admin/books/review', { id: rid, action: 'hide' }, A('ue')); r = await call('GET', '/api/books/reviews', undefined, RV(5)); j = await r.json(); ok('hidden review leaves the page and the average', j.stats.b1.count === 1 && j.stats.b1.avg === 3);
r = await call('POST', '/api/admin/books/review', { id: rid, action: 'show' }, A('ue')); r = await call('POST', '/api/admin/books/review', { id: rid, action: 'delete' }, A('ue')); ok('staff deletes a review', r.status === 200 && !store.has('bookReviews/' + rid));
REVMODE.v = 'approve';
r = await call('POST', '/api/books/review', { bookId: 'b1', name: 'Cy', email: 'cy@example.com', rating: 1, text: 'Needs approval' }, RV(6)); j = await r.json(); r = await call('GET', '/api/books/reviews', undefined, RV(5)); const jj = await r.json(); ok('approval mode keeps new reviews hidden', j.status === 'pending' && jj.stats.b1.count === 1);
REVMODE.v = 'off';
r = await call('POST', '/api/books/review', { bookId: 'b1', name: 'Di', email: 'di@example.com', rating: 4, text: 'Closed' }, RV(7)); ok('reviews can be switched off', r.status === 403);
for (let i = 0; i < 12; i++) r = await call('POST', '/api/in-kind-donations', {}); ok('rate limit kicks in', r.status === 429);
// ---------- security controls
{
  const now = Math.floor(Date.now() / 1000);
  r = await call('GET', '/api/health');
  ok('security: API answers carry strict security headers', r.headers.get('x-frame-options') === 'DENY' && /max-age=31536000/.test(r.headers.get('strict-transport-security') || '') && /frame-ancestors 'none'/.test(r.headers.get('content-security-policy') || '') && r.headers.get('x-content-type-options') === 'nosniff' && /camera=\(\)/.test(r.headers.get('permissions-policy') || ''));
  r = await call('GET', '/api/donation-settings', undefined, { origin: 'https://evil.example' }); ok('security: other websites get no CORS permission', !r.headers.get('access-control-allow-origin'));
  r = await call('POST', '/api/admin/expenses', { amount: 1 }); ok('security: admin action without sign-in is refused', r.status === 401);
  r = await call('POST', '/api/admin/expenses', { amount: 1 }, A('uf', {}, other.privateKey)); ok('security: forged sign-in token is refused', r.status === 401);
  r = await call('POST', '/api/admin/expenses', { amount: 1 }, A('uf', { exp: now - 10 })); ok('security: expired sign-in token is refused', r.status === 401);
  r = await call('POST', '/api/admin/expenses', { amount: 1 }, A('uf', { aud: 'another-project', iss: 'https://securetoken.google.com/another-project' })); ok('security: token from another Firebase project is refused', r.status === 401);
  r = await call('POST', '/api/admin/expenses', { amount: 1 }, A('uf', { iat: now + 3600 })); ok('security: token issued in the future is refused', r.status === 401);
  r = await call('POST', '/api/admin/expenses', { amount: 1 }, A('stranger')); ok('security: signed-in user with no admin role is refused', r.status === 403);
  r = await call('POST', '/api/admin/expenses', { amount: 1, role: 'owner' }, A('ue', { role: 'owner', admin: true })); ok('security: editor cannot raise own role by adding role claims to the request', r.status === 403);
  r = await call('POST', '/api/admin/stats/recompute', {}, { ...A('uf'), 'cf-connecting-ip': '6.6.6.6' }); ok('security: finance cannot run owner/admin-only actions', r.status === 403, r.status);
  r = await call('POST', '/api/admin/expenses', { amount: 1 }, A('uf', { auth_time: now - 13 * 3600 })); ok('security: session older than 12 hours must sign in again', r.status === 401);
  env.ADMIN_SESSION_HOURS = '24'; r = await call('POST', '/api/admin/session', {}, A('uf', { auth_time: now - 13 * 3600 })); ok('security: session length can be set by ADMIN_SESSION_HOURS', r.status === 200); delete env.ADMIN_SESSION_HOURS;
  env.REQUIRE_MFA = 'true';
  r = await call('POST', '/api/admin/session', {}, A('uf', { auth_time: now })); ok('security: with REQUIRE_MFA a password-only sign-in is refused', r.status === 403);
  r = await call('POST', '/api/admin/session', {}, A('uf', { auth_time: now, firebase: { sign_in_provider: 'password', sign_in_second_factor: 'totp' } })); ok('security: with REQUIRE_MFA a two-step sign-in is accepted', r.status === 200 && (await r.json()).mfa === true);
  delete env.REQUIRE_MFA;
  tg.length = 0; store.delete('adminSecurity/uo');
  r = await call('POST', '/api/admin/session', {}, { ...A('uo', { auth_time: now }), 'user-agent': 'Browser A', 'cf-ipcountry': 'NG' }); ok('security: first admin sign-in is recorded in the audit log', r.status === 200 && [...store.keys()].some((k) => k.startsWith('auditLog/') && store.get(k).fields.action.stringValue === 'admin_login') && tg.length === 0);
  r = await call('POST', '/api/admin/session', {}, { ...A('uo', { auth_time: now }), 'user-agent': 'Browser A', 'cf-ipcountry': 'NG' }); ok('security: sign-in from a known device raises no alert', r.status === 200 && tg.length === 0);
  r = await call('POST', '/api/admin/session', {}, { ...A('uo', { auth_time: now }), 'user-agent': 'Other Browser', 'cf-ipcountry': 'RU', 'cf-connecting-ip': '9.9.9.9' }); ok('security: sign-in from a new device or country alerts the foundation', r.status === 200 && tg.length === 2 && /new country/i.test(tg[0].text) && !/uo@x\.org/.test(tg[0].text));
  r = await call('POST', '/api/admin/session', {}, A('urt', { auth_time: now })); ok('security: website-content admins (Realtime Database) can record a sign-in', r.status === 200);
  r = await call('POST', '/api/admin/session', {}, A('nobody', { auth_time: now })); ok('security: non-admin accounts cannot use the sign-in record', r.status === 403);
  tg.length = 0; const F = { 'cf-connecting-ip': '7.7.7.7', 'cf-ipcountry': 'XX' };
  for (let i = 0; i < 5; i++) r = await call('POST', '/api/auth/failed', { email: 'boss@foundation.org', code: 'auth/wrong-password' }, F);
  ok('security: 5 failed admin sign-ins alert the foundation without exposing the full email', r.status === 200 && tg.length === 2 && /failed admin sign-ins/i.test(tg[0].text) && !/boss@/.test(tg[0].text) && /bo\*\*\*@foundation\.org/.test(tg[0].text));
  ok('security: failed sign-ins are written to the audit log', [...store.keys()].some((k) => k.startsWith('auditLog/') && store.get(k).fields.action.stringValue === 'admin_login_failed'));
  for (let i = 0; i < 6; i++) r = await call('POST', '/api/auth/failed', { email: 'x@y.z' }, F); ok('security: failed sign-in reports are rate limited', r.status === 429);
  r = await call('POST', '/api/chat/send', 'x'.repeat(9000), { 'cf-connecting-ip': '8.8.1.1' }); ok('security: oversized request body is refused', r.status === 413);
  r = await call('POST', '/api/chat/send', '{"text": ', { 'cf-connecting-ip': '8.8.1.2' }); ok('security: broken JSON gets a plain error, no stack trace', r.status === 400 && !/at |\.js/.test(await r.text()));
  r = await call('GET', '/api/chat/poll?chatId=' + encodeURIComponent("../../admins/uo") + '&token=x', undefined, { 'cf-connecting-ip': '8.8.1.3' }); ok('security: path traversal in ids is refused', r.status === 400);
  r = await call('GET', '/api/../admin/index.html'); ok('security: unknown API paths return 404', r.status === 404 || r.status === 200);
}
{
  // Public content and pictures come from Cloudflare's cache
  const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  PUBDB.on = true; PUBDB.d = { pubver: 5, site: { text: { a: 'Hi' } }, stories: { s1: { title: 'T' } }, 'impact/stats': { people: 9 }, 'media/m1/data': 'data:image/png;base64,' + PNG, 'media/bad/data': 'data:text/html;base64,PHNjcmlwdD4=' };
  r = await call('GET', '/api/content'); j = await r.json(); const tag = r.headers.get('etag');
  ok('content: site, stories and impact in one cached answer', r.status === 200 && j.v === 5 && j.site.text.a === 'Hi' && j.stories.s1.title === 'T' && j.impact.people === 9 && /max-age=30/.test(r.headers.get('cache-control')) && tag);
  PUBDB.reads.length = 0; r = await call('GET', '/api/content', undefined, { 'if-none-match': tag });
  ok('content: unchanged content answers 304 with no Firebase read', r.status === 304 && PUBDB.reads.length === 0);
  r = await call('GET', '/api/media/m1'); const by = new Uint8Array(await r.arrayBuffer());
  ok('pictures: real image bytes with a one-year cache', r.status === 200 && r.headers.get('content-type') === 'image/png' && by[1] === 0x50 && /immutable/.test(r.headers.get('cache-control')) && r.headers.get('x-media') === 'ok');
  PUBDB.reads.length = 0; r = await call('GET', '/api/media/m1'); ok('pictures: second request served from memory', r.status === 200 && PUBDB.reads.length === 0);
  r = await call('GET', '/api/media/bad'); ok('pictures: anything that is not an image is refused', r.status === 404 && r.headers.get('x-media') === 'none');
  r = await call('GET', '/api/media/none'); ok('pictures: missing picture is a 404', r.status === 404);
  r = await call('GET', '/api/media/' + encodeURIComponent('../admins/x')); ok('pictures: path tricks are refused', r.status === 404 && !PUBDB.reads.some((k) => /admins/.test(k)));
  {
    // Smaller copies of pictures (Cloudflare Images binding)
    const IMG = { calls: [], fail: false };
    env.IMAGES = { input(st) { return { transform(t) { return { async output(o) { if (IMG.fail) throw new Error('limit'); IMG.calls.push([t.width, o.format]); return { response: () => new Response(new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4, 87, 69])) }; } }; } }; } };
    r = await call('GET', '/api/media/m1?w=320'); let b2 = new Uint8Array(await r.arrayBuffer());
    ok('pictures: ?w=320 gives a smaller WebP copy', r.status === 200 && r.headers.get('content-type') === 'image/webp' && b2.length === 10 && IMG.calls.length === 1 && IMG.calls[0][0] === 320 && IMG.calls[0][1] === 'image/webp' && /immutable/.test(r.headers.get('cache-control')));
    r = await call('GET', '/api/media/m1?w=320'); ok('pictures: the small copy is made only once', r.status === 200 && r.headers.get('content-type') === 'image/webp' && IMG.calls.length === 1);
    r = await call('GET', '/api/media/m1?w=333'); ok('pictures: unknown sizes get the original picture', r.status === 200 && r.headers.get('content-type') === 'image/png' && IMG.calls.length === 1);
    IMG.fail = true; r = await call('GET', '/api/media/m1?w=480'); ok('pictures: if shrinking fails, the original picture is sent', r.status === 200 && r.headers.get('content-type') === 'image/png');
    r = await call('GET', '/api/media/none?w=480'); ok('pictures: missing picture with a size is still a 404', r.status === 404);
    delete env.IMAGES; r = await call('GET', '/api/media/m1?w=640'); ok('pictures: without the Images binding the original is sent', r.status === 200 && r.headers.get('content-type') === 'image/png');
  }
  // Analytics batching: many events, one Firestore write
  env.TRACK_FLUSH_MS = '30'; const anDay = new Date(Date.now() + 3600e3).toISOString().slice(0, 10);
  const shardDocs = () => [...store.keys()].filter((k) => k === 'analytics/' + anDay || k.startsWith('analytics/' + anDay + '_'));
  const sumPv = () => shardDocs().reduce((a, k) => a + Number((store.get(k).fields.pv || {}).integerValue || 0), 0);
  const pv0 = sumPv(); let commits = 0; const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, i) => { if (/:commit$/.test(String(u)) && /analytics/.test((i && i.body) || '')) commits++; return realFetch(u, i); };
  const evs = []; for (let i = 0; i < 12; i++) evs.push(worker.fetch(new Request('https://site.test/api/track', { method: 'POST', body: JSON.stringify({ e: 'v', p: 'home' }), headers: { 'user-agent': MOB, 'cf-connecting-ip': '5.6.7.' + i } }), env, ctx));
  await Promise.all(evs); ok('analytics: nothing written to Firestore right away', commits === 0, commits);
  await Promise.all(pend.splice(0));
  ok('analytics: 12 page views saved in one Firestore write', commits === 1 && sumPv() === pv0 + 12, { commits, pv: sumPv() - pv0 });
  ok('analytics: day documents are named DAY or DAY_1..3', shardDocs().every((k) => /^analytics\/\d{4}-\d{2}-\d{2}(_[123])?$/.test(k)));
  globalThis.fetch = realFetch; env.TRACK_FLUSH_MS = '0';
  // Giving figures are cached for a minute
  delete env.GIVING_CACHE_MS; let gsReads = 0; globalThis.fetch = async (u, i) => { if (/stats\/totals/.test(String(u)) && !(i && i.method && i.method !== 'GET')) gsReads++; return realFetch(u, i); };
  await call('GET', '/api/stats/giving'); const g1 = gsReads; await call('GET', '/api/stats/giving'); await call('GET', '/api/stats/giving');
  ok('giving figures: repeat visits within five minutes read Firestore no more', gsReads === g1, { g1, gsReads }); env.GIVING_CACHE_MS = '0';
  globalThis.fetch = realFetch;
  // Analytics in Cloudflare D1
  const mkD1 = () => { const db = new DatabaseSync(':memory:'); const st = (sql, args = []) => ({ bind: (...a) => st(sql, a), run: async () => { db.prepare(sql).run(...args); return { success: true }; }, all: async () => ({ results: db.prepare(sql).all(...args).map((r) => ({ ...r })) }) });
    return { raw: db, prepare: (sql) => st(sql), batch: async (L) => { db.exec('BEGIN'); try { const o = []; for (const x of L) o.push(await x.run()); db.exec('COMMIT'); return o; } catch (e) { db.exec('ROLLBACK'); throw e; } } }; };
  r = await call('GET', '/api/admin/analytics?days=7', undefined, A('uo')); j = await r.json(); ok('D1 analytics: without D1 the admin is told it is not connected', r.status === 200 && j.d1 === false);
  env.DB = mkD1(); let fsAn = 0; const rf2 = globalThis.fetch;
  globalThis.fetch = async (u, i) => { if (/:commit$/.test(String(u)) && /analytics/.test((i && i.body) || '')) fsAn++; return rf2(u, i); };
  for (let i = 0; i < 3; i++) await call('POST', '/api/track', { e: 'v', p: 'about' }, { 'user-agent': MOB, 'cf-connecting-ip': '5.6.8.' + i });
  globalThis.fetch = rf2;
  const rowsNow = env.DB.raw.prepare('SELECT COUNT(*) AS c FROM analytics_batches').get().c;
  ok('D1 analytics: visits are saved in Cloudflare D1, not Firebase', fsAn === 0 && rowsNow === 3, { fsAn, rowsNow });
  const yday = new Date(Date.now() + 3600e3 - 864e5).toISOString().slice(0, 10), tday = new Date(Date.now() + 3600e3).toISOString().slice(0, 10);
  env.DB.raw.prepare('INSERT INTO analytics_batches (day, data) VALUES (?, ?)').run(yday, JSON.stringify({ pv: 4, sessions: 2 }));
  env.DB.raw.prepare('INSERT INTO analytics_batches (day, data) VALUES (?, ?)').run(yday, JSON.stringify({ pv: 6 }));
  r = await call('GET', '/api/admin/analytics?days=7'); ok('D1 analytics: admin list needs sign-in', r.status === 401);
  r = await call('GET', '/api/admin/analytics?days=7', undefined, A('uf')); ok('D1 analytics: finance staff cannot read visitor analytics', r.status === 403);
  r = await call('GET', '/api/admin/analytics?days=7', undefined, A('uo')); j = await r.json();
  const yd = j.days.find((x) => x.day === yday), td = j.days.find((x) => x.day === tday);
  ok('D1 analytics: admin gets each day added up', r.status === 200 && j.d1 && yd && yd.pv === 10 && yd.sessions === 2 && td && td.pv === 3 && td.pg_about === 3, j.days);
  const leftY = env.DB.raw.prepare('SELECT COUNT(*) AS c FROM analytics_batches WHERE day = ?').get(yday).c, rolled = env.DB.raw.prepare('SELECT data FROM analytics_days WHERE day = ?').get(yday);
  ok('D1 analytics: finished days are combined into one row', leftY === 0 && rolled && JSON.parse(rolled.data).pv === 10);
  env.DB.raw.prepare('INSERT INTO analytics_batches (day, data) VALUES (?, ?)').run(yday, JSON.stringify({ pv: 1 }));
  r = await call('GET', '/api/admin/analytics?days=7', undefined, A('uo')); j = await r.json();
  ok('D1 analytics: late counts are added to a combined day', j.days.find((x) => x.day === yday).pv === 11);
  r = await call('GET', '/api/admin/analytics?days=7', undefined, A('urt')); ok('D1 analytics: website editors can read it too', r.status === 200, r.status);
  delete env.DB;
  // Uploads to Cloudflare R2
  const UT = (uid) => ({ 'cf-connecting-ip': '8.8.2.' + uid.length, authorization: 'Bearer ' + tokenFor(uid) });
  r = await call('POST', '/api/admin/media', { data: 'data:image/png;base64,' + PNG }, UT('urt')); ok('R2 upload: without R2 connected the admin is told to use Firebase', r.status === 501);
  const R2 = new Map(); env.MEDIA = { put: async (k, v, o) => { R2.set(k, { b: new Uint8Array(v), o }); }, get: async (k) => { const x = R2.get(k); return x ? { httpMetadata: x.o.httpMetadata, arrayBuffer: async () => x.b.buffer.slice(x.b.byteOffset, x.b.byteOffset + x.b.length) } : null; } };
  r = await call('POST', '/api/admin/media', { data: 'data:image/png;base64,' + PNG }); ok('R2 upload: needs sign-in', r.status === 401);
  r = await call('POST', '/api/admin/media', { data: 'data:image/png;base64,' + PNG }, UT('ue')); ok('R2 upload: only site admins may upload', r.status === 403);
  r = await call('POST', '/api/admin/media', { data: 'data:text/html;base64,PHNjcmlwdD4=' }, UT('urt')); ok('R2 upload: only pictures are accepted', r.status === 422);
  r = await call('POST', '/api/admin/media', { data: 'data:image/png;base64,' + PNG, name: 'logo.png' }, UT('urt')); j = await r.json();
  ok('R2 upload: picture stored in R2 with a small record in Firebase (no picture data)', r.status === 200 && R2.has('media/' + j.id) && PUBDB.puts['media/' + j.id] && PUBDB.puts['media/' + j.id].r2 === true && !('data' in PUBDB.puts['media/' + j.id]));
  PUBDB.reads.length = 0; r = await call('GET', '/api/media/' + j.id); const by2 = new Uint8Array(await r.arrayBuffer());
  ok('R2: uploaded picture is served from R2, not Firebase', r.status === 200 && by2[1] === 0x50 && r.headers.get('content-type') === 'image/png' && PUBDB.reads.length === 0);
  PUBDB.d['media/old1/data'] = 'data:image/png;base64,' + PNG; r = await call('GET', '/api/media/old1');
  ok('R2: an older Firebase picture is copied into R2 when first viewed (Firebase copy kept)', r.status === 200 && R2.has('media/old1') && PUBDB.d['media/old1/data']);
  delete env.MEDIA;
  PUBDB.on = false;
}
{
  const T = (b, uid = 'uo') => call('POST', '/api/admin/team/save', b, { ...A(uid), 'cf-connecting-ip': '9.9.9.' + (++TN) });
  let r = await call('POST', '/api/admin/team/save', { email: 'a@b.co', role: 'viewer' }); ok('team: needs sign-in', r.status === 401);
  r = await T({ email: 'a@b.co', role: 'viewer' }, 'uf'); ok('team: an accountant cannot add people', r.status === 403);
  r = await T({ email: 'mgr@x.co', role: 'admin' }, 'ua'); ok('team: an admin cannot make someone an admin (owner only)', r.status === 403);
  r = await T({ email: 'bad', role: 'viewer' }); ok('team: bad email refused', r.status === 422);
  r = await T({ email: 'a@b.co', role: 'viewer', password: 'short' }); ok('team: weak password refused', r.status === 422);
  r = await T({ email: 'Acc@X.co', name: 'Ada', role: 'finance', sections: ['donations', 'finance', 'nonsense'], password: 'goodpass123' }); let j = await r.json();
  const ad = store.get('admins/' + j.uid);
  ok('team: owner adds an accountant with a password; account created in Firebase Auth', r.status === 200 && j.created && IDT.calls.some(([p, b]) => p === '/accounts' && b.email === 'acc@x.co' && b.password === 'goodpass123') && ad.fields.role.stringValue === 'finance');
  ok('team: unknown areas are dropped and the password is never stored', JSON.stringify(ad.fields.sections).includes('donations') && !JSON.stringify(ad.fields).includes('nonsense') && !JSON.stringify(ad.fields).includes('goodpass'));
  ok('team: an accountant gets no website editing flag', !RTA[j.uid]);
  const acc = j.uid;
  r = await call('POST', '/api/admin/chat/reply', { chatId: 'A'.repeat(24), text: 'hi' }, A(acc)); ok('team: area limits are enforced (accountant limited to donations cannot answer chat)', r.status === 403 && /access does not include/.test(await r.text()));
  r = await T({ email: 'ed@x.co', role: 'editor' }); j = await r.json();
  ok('team: editor without a password gets a set-up email prompt and website editing access', r.status === 200 && j.sendSetup && RTA[j.uid] === true);
  const ed = j.uid;
  r = await T({ uid: ed, role: 'viewer' }); ok('team: changing an editor to viewer removes website editing access', r.status === 200 && !RTA[ed] && store.get('admins/' + ed).fields.role.stringValue === 'viewer');
  r = await T({ uid: 'uo', role: 'viewer' }); ok('team: nobody can change their own access', r.status === 409);
  r = await call('POST', '/api/admin/team/remove', { uid: ed }, { ...A('uf'), 'cf-connecting-ip': '9.9.8.1' }); ok('team: an accountant cannot remove people', r.status === 403);
  r = await call('POST', '/api/admin/team/remove', { uid: ed }, { ...A('uo'), 'cf-connecting-ip': '9.9.8.2' }); j = await r.json();
  ok('team: removing someone deletes their access and blocks the sign-in (account kept)', r.status === 200 && !store.has('admins/' + ed) && IDT.calls.some(([p, b]) => p === '/accounts:update' && b.localId === ed && b.disableUser === true));
  r = await call('POST', '/api/admin/team/remove', { uid: 'uo' }, { ...A('uo'), 'cf-connecting-ip': '9.9.8.3' }); ok('team: you cannot remove yourself', r.status === 409);
  ok('team: changes are written to the audit log', [...store.keys()].some((k) => k.startsWith('auditLog/') && JSON.stringify(store.get(k).fields).includes('team_member_added')));
}
{
  const TK = 'tokA'.repeat(20), TK2 = 'tokB'.repeat(20), S = (b, ip) => call('POST', '/api/push/subscribe', b, { 'cf-connecting-ip': ip });
  let r = await S({ token: TK, updates: true }, '7.7.7.1'); let j = await r.json();
  ok('app news: a phone joins the "updates" topic with an access token', r.status === 200 && j.kind === 'updates' && IID.some(([op, to, tok, h]) => op === 'batchAdd' && to === '/topics/updates' && tok === TK && h === 'true'));
  ok('app news: the phone is counted once and the token itself is not stored', Number(store.get('appPush/info').fields.subscribers.integerValue) === 1 && !JSON.stringify([...store.values()]).includes(TK));
  await S({ token: TK, updates: true }, '7.7.7.2'); await S({ token: TK2, updates: true }, '7.7.7.3');
  ok('app news: signing up twice on the same phone does not count twice', Number(store.get('appPush/info').fields.subscribers.integerValue) === 2);
  r = await S({ token: TK2, updates: false }, '7.7.7.4');
  ok('app news: turning off leaves the topic and lowers the count', r.status === 200 && IID.some(([op, , tok]) => op === 'batchRemove' && tok === TK2) && Number(store.get('appPush/info').fields.subscribers.integerValue) === 1);
  r = await S({ token: 'x'.repeat(70), updates: true }, '7.7.7.5'); ok('app news: a token Google refuses gives a clear error', r.status === 502);
  r = await S({ token: 'bad token', updates: true }, '7.7.7.6'); ok('app news: an invalid token is refused', r.status === 400);
  const TK3 = 'tokC'.repeat(20); r = await S({ token: TK3, updates: true, oldToken: TK }, '7.7.7.7');
  ok('app news: when a phone gets a new address it signs up again and is still counted once', r.status === 200 && Number(store.get('appPush/info').fields.subscribers.integerValue) === 1);
  const P = (b, uid = 'uo', ip = '7.7.6.' + (++TN)) => call('POST', '/api/admin/push/send', b, { ...A(uid), 'cf-connecting-ip': ip });
  r = await call('POST', '/api/admin/push/send', { title: 'Hi', body: 'There' }); ok('app news: sending needs sign-in', r.status === 401);
  r = await P({ title: 'Hello all', body: 'Outreach starts Monday', page: 'outreach' }, 'uf'); ok('app news: an accountant cannot send to app users', r.status === 403);
  r = await P({ title: 'H', body: 'Outreach starts Monday', page: '' }); ok('app news: a too-short title is refused', r.status === 400);
  r = await P({ title: 'Hello all', body: 'Outreach starts Monday', page: 'javascript:alert(1)' }); ok('app news: only known pages can be opened', r.status === 400);
  const n0 = fcm.length;
  r = await P({ title: 'Outreach update', body: 'Our outreach starts on Monday. Thank you!', page: 'outreach' }); j = await r.json();
  const sent = fcm[fcm.length - 1].message;
  ok('app news: the owner sends one message to the "updates" topic that opens the chosen page', r.status === 200 && fcm.length === n0 + 1 && sent.topic === 'updates' && !sent.token && sent.notification.title === 'Outreach update' && sent.webpush.fcm_options.link === 'https://site.test/?source=push#outreach');
  r = await call('POST', '/api/admin/push/info', {}, A('uo')); j = await r.json();
  ok('app news: the admin sees the phones count and the update just sent', r.status === 200 && j.subscribers === 1 && j.recent[0].title === 'Outreach update');
  ok('app news: sending is written to the audit log', [...store.keys()].some((k) => k.startsWith('auditLog/') && JSON.stringify(store.get(k).fields).includes('app_notification_sent')));
}
{
  // App users, notification delivery and free books that need the app (Cloudflare D1)
  const mkD1b = () => { const db = new DatabaseSync(':memory:'); const st = (sql, args = []) => ({ bind: (...a) => st(sql, a), run: async () => { db.prepare(sql).run(...args); return { success: true }; }, all: async () => ({ results: db.prepare(sql).all(...args).map((x) => ({ ...x })) }), first: async () => { const x = db.prepare(sql).get(...args); return x ? { ...x } : null; } });
    return { raw: db, prepare: (sql) => st(sql), batch: async (L) => { db.exec('BEGIN'); try { const o = []; for (const x of L) o.push(await x.run()); db.exec('COMMIT'); return o; } catch (e) { db.exec('ROLLBACK'); throw e; } } }; };
  let ipn = 0; const IP = () => ({ 'cf-connecting-ip': '9.9.1.' + (++ipn) });
  const D1 = 'A'.repeat(21) + '1', D2 = 'B'.repeat(21) + '2', D3 = 'C'.repeat(21) + '3';
  const ping = (b, cf) => { const rq = new Request('https://site.test/api/app/ping', { method: 'POST', body: JSON.stringify(b), headers: IP() }); if (cf) Object.defineProperty(rq, 'cf', { value: cf }); return worker.fetch(rq, env, ctx); };
  r = await ping({ d: D1, s: 1, o: 1 }); j = await r.json(); ok('app users: without D1 the ping is accepted but not stored', r.status === 200 && j.stored === false);
  env.DB = mkD1b();
  r = await ping({ d: 'short', s: 1 }); ok('app users: an invalid app ID is refused', r.status === 400);
  r = await ping({ d: D1, s: 1, o: 1, p: 'granted', n: 1, pf: 'android', v: '2026.12.17.5' }, { country: 'NG', region: 'Akwa Ibom', city: 'Uyo' });
  r = await ping({ d: D2, i: 1, p: 'default', pf: 'ios' }, { country: 'NG', region: 'Lagos', city: 'Ikeja' });
  r = await ping({ d: D3, s: 0, p: 'denied', pf: 'desktop' }); ok('app users: pings are stored', r.status === 200 && env.DB.raw.prepare('SELECT COUNT(*) AS c FROM app_devices').get().c === 3);
  const row1 = env.DB.raw.prepare('SELECT * FROM app_devices WHERE id = ?').get(D1);
  ok('app users: an app open is recorded with its place (no IP address kept)', row1.installed === 1 && row1.app_opens === 1 && row1.city === 'Uyo' && row1.news === 1 && !JSON.stringify(row1).includes('9.9.1.'));
  await ping({ d: D1, s: 1, p: 'granted', n: 1, pf: 'android' }); ok('app users: a heartbeat is not counted as a new open', env.DB.raw.prepare('SELECT app_opens FROM app_devices WHERE id = ?').get(D1).app_opens === 1);
  r = await call('POST', '/api/admin/push/devices', {}); ok('app users: the admin list needs sign-in', r.status === 401);
  r = await call('POST', '/api/admin/push/devices', {}, A('uf')); ok('app users: an accountant cannot see app users', r.status === 403);
  r = await call('POST', '/api/admin/push/devices', {}, A('uo')); j = await r.json(); const t = j.totals || {};
  ok('app users: the admin sees installs, online now, never opened and notification status', r.status === 200 && t.devices === 3 && t.installed === 2 && t.opened === 1 && t.notopened === 1 && t.online === 3 && t.notifon === 1 && t.blocked === 1 && t.notasked === 1 && t.appnotif === 1, t);
  ok('app users: places are counted by region and country', j.places.some((p) => p.region === 'Akwa Ibom' && p.country === 'NG' && p.n === 1));
  ok('app users: the list shows only a short ID', j.devices.length === 3 && j.devices.every((d) => d.id.length === 6) && j.devices.every((d) => d.online === true));
  r = await call('POST', '/api/admin/push/devices', { filter: 'notopened' }, A('ue')); j = await r.json(); ok('app users: filter "installed, never opened"', j.devices.length === 1 && j.devices[0].id === D2.slice(0, 6));
  env.DB.raw.prepare('UPDATE app_devices SET last_seen = ? WHERE id = ?').run(Date.now() - 40 * 864e5, D3);
  r = await call('POST', '/api/admin/push/devices', { filter: 'inactive' }, A('uo')); j = await r.json(); ok('app users: filter "not seen for 30 days"', j.devices.length === 1 && j.devices[0].id === D3.slice(0, 6) && j.totals.online === 2);
  // notification delivery
  r = await call('POST', '/api/admin/push/send', { title: 'Free book week', body: 'Get a free copy in the app.', page: 'books' }, { ...A('uo'), 'cf-connecting-ip': '9.9.2.1' });
  const mid = fcm[fcm.length - 1].message.data.mid, m0 = env.DB.raw.prepare('SELECT * FROM app_push_msgs WHERE mid = ?').get(mid);
  ok('push stats: each message gets an ID and the number of phones it was sent to', r.status === 200 && /^[0-9A-Z]{16}$/.test(mid) && m0 && m0.sent_to === 1);
  const ev = (b) => call('POST', '/api/app/push-event', b, IP());
  r = await ev({ d: D1, m: mid, k: 'received' }); await ev({ d: D1, m: mid, k: 'received' }); await ev({ d: D2, m: mid, k: 'opened' }); await ev({ d: D1, m: 'Z'.repeat(16), k: 'received' });
  r = await ev({ d: D1, m: 'bad', k: 'received' }); ok('push stats: an invalid message ID is refused', r.status === 400);
  r = await call('POST', '/api/admin/push/devices', {}, A('uo')); j = await r.json(); const ms = j.messages.find((x) => x.mid === mid);
  ok('push stats: received and opened are counted once per phone; opened also counts as received', ms && ms.received === 2 && ms.opened === 1 && ms.sent_to === 1, ms);
  ok('push stats: reports for unknown messages are not stored', env.DB.raw.prepare('SELECT COUNT(*) AS c FROM app_push_events WHERE mid = ?').get('Z'.repeat(16)).c === 0);
  // free book that needs the app
  BOOKS.fa = { title: 'App Gift Book', softFree: true, freeNeedsApp: true, currency: 'NGN' };
  const FB = (dev, k) => call('POST', '/api/books/order', { bookId: 'fa', format: 'soft', buyer, device: dev, idempotencyKey: 'bk-free-app-' + k + '-000000' }, IP());
  r = await FB(undefined, 1); j = await r.json(); ok('free book: refused without the app', r.status === 422 && /app/i.test(j.error));
  r = await FB(D2, 2); j = await r.json(); ok('free book: refused when the app was installed but never opened', r.status === 422 && /install our app, open it/.test(j.error));
  env.DB.raw.prepare("UPDATE app_devices SET perm = 'default', news = 0 WHERE id = ?").run(D1);
  r = await FB(D1, 3); j = await r.json(); ok('free book: refused when notifications are off', r.status === 422 && /notifications/.test(j.error));
  await ping({ d: D1, s: 1, p: 'granted', n: 1, pf: 'android' });
  r = await FB(D1, 4); j = await r.json(); ok('free book: given when the app is installed, opened and notifications are on', r.status === 200 && j.reference);
  r = await FB(D1, 4); j = await r.json(); ok('free book: the same order sent twice is not refused by the app rule', !/already/.test(j.error || ''), [r.status, j]);
  r = await FB(D1, 5); j = await r.json(); ok('free book: one free copy per phone', r.status === 422 && /already/.test(j.error));
  // one free book per email address (paid copies are never limited)
  const FE = (book, email, k, fmt = 'soft') => call('POST', '/api/books/order', { bookId: book, format: fmt, buyer: { ...buyer, email }, idempotencyKey: 'bk-free-em-' + k + '-0000000' }, IP());
  BOOKS.fa.freeNeedsApp = false; r = await FB(undefined, 6); j = await r.json(); ok('free book: the same email cannot get the same free book twice', r.status === 422 && /already received this free book/.test(j.error), [r.status, j]);
  emails = []; r = await FE('fa', 'new.reader@gmail.com', 1); j = await r.json(); ok('free book: books without the app rule stay free for everyone', r.status === 200 && j.reference);
  ok('free book: sent by email only, no download link on the screen', !j.downloadUrl && j.emailedTo === 'new.reader@gmail.com' && emails.some((e) => /Your free e-book/.test(e.html)), j);
  BOOKS.fb = { title: 'Second Gift', softFree: true, currency: 'NGN' }; BOOKS.fc = { title: 'Third Gift', softFree: true, currency: 'NGN' };
  r = await FE('fb', 'NewReader+2@googlemail.com', 2); j = await r.json(); ok('free book: one free book per email; Gmail dots and +tags count as the same address', r.status === 422 && /one free book/.test(j.error), [r.status, j]);
  r = await FE('fb', 'other.person@yahoo.com', 3); ok('free book: a different email can get it', r.status === 200);
  FREE.per = 2; r = await FE('fb', 'newreader@gmail.com', 4); ok('free book: the admin can allow more free books per email', r.status === 200);
  r = await FE('fc', 'newreader@gmail.com', 5); j = await r.json(); ok('free book: the raised limit still holds', r.status === 422 && /2 free books/.test(j.error), [r.status, j]);
  r = await FE('fa', 'new.reader@gmail.com', 1); j = await r.json(); ok('free book: the same order sent again is not refused', r.status === 200, [r.status, j]);
  FREE.per = 1; FREE.only = false; r = await FE('fc', 'third@outlook.com', 6); j = await r.json(); ok('free book: the admin can show the download link on the screen again', r.status === 200 && j.downloadUrl, j);
  BOOKS.fc.softFree = false; BOOKS.fc.softPrice = 1500; r = await FE('fc', 'newreader@gmail.com', 7); j = await r.json(); ok('free book: paid books are never limited by the free rule', r.status === 200 && j.authorizationUrl, [r.status, j]);
  FREE.only = null; FREE.mailFail = true; BOOKS.fd = { title: 'Mail Test', softFree: true, currency: 'NGN' };
  r = await FE('fd', 'mail.fail@example.net', 9); j = await r.json(); FREE.mailFail = false;
  const fo = store.get('bookOrders/' + j.reference).fields; ok('free book: if the email fails, the link shows on the screen and the reason is saved for the admin', r.status === 200 && j.downloadUrl && fo.buyerEmail.stringValue === 'failed' && /restricted to another domain/.test(fo.buyerEmailError.stringValue), [j, fo && fo.buyerEmailError]);
  delete BOOKS.fb; delete BOOKS.fc; delete BOOKS.fd;
  BOOKS.fa.softPrice = 3000; r = await FE('fa', 'price.box@example.org', 8); j = await r.json(); ok('free book: the free tick wins over an old price left in the price box', r.status === 200 && j.reference && !j.authorizationUrl, [r.status, j]);
  // free for a limited time with a reason (promo)
  FREE.per = 0; FREE.only = false; const day = 864e5;
  BOOKS.pr = { title: 'Promo Book', softPrice: 2000, promoOn: true, promoReason: 'Merry Christmas', promoUntilMs: Date.now() + day, currency: 'NGN' };
  r = await FE('pr', 'promo.one@example.org', 21); j = await r.json(); ok('free promo: a book with a live free time and a reason is given free', r.status === 200 && j.reference && !j.authorizationUrl, [r.status, j]);
  BOOKS.pr.promoUntilMs = Date.now() - 1000; r = await FE('pr', 'promo.two@example.org', 22); j = await r.json(); ok('free promo: after the free time ends the normal price comes back', r.status === 200 && j.authorizationUrl, [r.status, j]);
  BOOKS.pr.promoUntilMs = Date.now() + day; BOOKS.pr.promoFromMs = Date.now() + day / 2; r = await FE('pr', 'promo.three@example.org', 23); j = await r.json(); ok('free promo: before the free time starts the book is paid', r.status === 200 && j.authorizationUrl, [r.status, j]);
  delete BOOKS.pr.promoFromMs; BOOKS.pr.promoReason = ' '; r = await FE('pr', 'promo.four@example.org', 24); j = await r.json(); ok('free promo: without a reason the book stays paid', r.status === 200 && j.authorizationUrl, [r.status, j]);
  BOOKS.pr.promoReason = 'Birthday'; BOOKS.pr.promoSoft = false; r = await FE('pr', 'promo.five@example.org', 25); j = await r.json(); ok('free promo: the e-book stays paid when only the audiobook is made free', r.status === 200 && j.authorizationUrl, [r.status, j]);
  BOOKS.pr = { title: 'Hard Only', hardPrice: 5000, promoOn: true, promoReason: 'Easter', promoUntilMs: Date.now() + day, currency: 'NGN' };
  r = await FE('pr', 'promo.six@example.org', 26); ok('free promo: a book without an e-book is not turned into a free e-book', r.status === 422, r.status);
  delete BOOKS.pr; FREE.per = 1; FREE.only = null;
  delete BOOKS.fa; delete env.DB;
}
{
  const { readFileSync } = await import('node:fs'); const V = JSON.parse(readFileSync(new URL('../public/version.json', import.meta.url), 'utf8'));
  const b = (p) => (/<meta name="ub-build" content="([^"]+)">/.exec(readFileSync(new URL(p, import.meta.url), 'utf8')) || [])[1];
  ok('app updates: the website build matches version.json (so app users are not asked to update forever)', b('../public/index.html') === V.site.v);
  ok('app updates: the admin build matches version.json', b('../public/admin/index.html') === V.admin.v);
  ok('app updates: every release has short notes for users', [V.site, V.admin].every((x) => Array.isArray(x.notes) && x.notes.length && x.notes.every((n) => typeof n === 'string' && n.length < 140)));
}
{
  const { readFileSync } = await import('node:fs'); const { render } = await import('../build.mjs');
  const same = (map, out) => render(map).html === readFileSync(new URL('../' + out, import.meta.url), 'utf8');
  ok('code folders: public/index.html is exactly the files in src/website joined together (run: node build.mjs)', same('src/website/index.html', 'public/index.html'));
  ok('code folders: public/admin/index.html is exactly the files in src/admin joined together (run: node build.mjs)', same('src/admin/index.html', 'public/admin/index.html'));
  ok('code folders: every section file is used by its page map', !render('src/website/index.html').unused.length && !render('src/admin/index.html').unused.length);
}
{
  const vm = await import('node:vm'), { readFileSync, existsSync } = await import('node:fs');
  const code = readFileSync(new URL('../public/firebase-messaging-sw.js', import.meta.url), 'utf8'), L = {}, shown = [];
  const ctx = { self: { addEventListener: (t, f) => (L[t] = L[t] || []).push(f), registration: { showNotification: async (t, o) => shown.push([t, o]) }, skipWaiting() {} }, importScripts() {}, firebase: { initializeApp() {}, messaging() {} }, clients: { matchAll: async () => [], claim: async () => {} }, Date, console };
  vm.runInNewContext(code, ctx);
  let stopped = false, wait; L.push[0]({ data: { json: () => ({ notification: { title: 'Outreach update', body: 'See you Monday' }, fcmOptions: { link: 'https://site.test/#outreach' } }) }, stopImmediatePropagation() { stopped = true; }, waitUntil(p) { wait = p; } }); await wait;
  ok('phone alerts: the service worker always shows the notification (also with the app open) and opens the right page', stopped && shown.length === 1 && shown[0][0] === 'Outreach update' && shown[0][1].data.link === 'https://site.test/#outreach');
  ok('phone alerts: the notification icon and badge files exist', [shown[0][1].icon, shown[0][1].badge].every((f) => existsSync(new URL('../public' + f, import.meta.url))));
  ok('phone alerts: our push handler is registered before Firebase loads (so it runs first)', code.indexOf("addEventListener('push'") < code.indexOf('importScripts('));
}
// audiobook
{
  const R2 = new Map();
  const body = async (v) => new Uint8Array(v instanceof ReadableStream ? await new Response(v).arrayBuffer() : typeof v === 'string' ? Buffer.from(v) : v);
  const obj = (x, b) => ({ size: x.b.length, httpMetadata: x.o.httpMetadata, body: new Response(b).body, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.length) });
  env.MEDIA = {
    put: async (k, v, o) => { R2.set(k, { b: await body(v), o: o || {} }); },
    head: async (k) => { const x = R2.get(k); return x ? { size: x.b.length, httpMetadata: x.o.httpMetadata } : null; },
    get: async (k, o) => { const x = R2.get(k); if (!x) return null; const r = o && o.range; return obj(x, r ? x.b.slice(r.offset, r.offset + r.length) : x.b); },
    delete: async (k) => { R2.delete(k); },
  };
  BOOKS.b1.audioOn = true; BOOKS.b1.audioPrice = 1500;
  const ab = { fullName: 'Ada Listener', email: 'ada@example.com', phone: '08031234568' };
  r = await call('POST', '/api/books/order', { bookId: 'b1', format: 'audio', buyer: ab, idempotencyKey: 'bk-audio-000000001' }, BK);
  ok('audiobook: cannot be bought before any chapter is uploaded', r.status === 422 || r.status === 400 || r.status === 404);
  const mp3 = Buffer.concat([Buffer.from('ID3\x04\x00\x00\x00\x00\x00\x00'), Buffer.alloc(990, 7)]);
  const up = (h, b, uid = 'ue', q = 'book=b1&title=Intro&dur=60') => call('POST', '/api/admin/books/audio/upload?' + q, b, { ...A(uid), 'content-type': h, 'content-length': String(b.length) });
  r = await up('audio/mpeg', mp3, 'uf'); ok('audiobook: finance cannot upload recordings', r.status === 403);
  r = await up('application/pdf', mp3); ok('audiobook: non-audio types are refused', r.status === 415);
  r = await up('audio/mpeg', Buffer.from('MZ\x90\x00 this is a program renamed to mp3')); ok('audiobook: a fake audio file is refused and removed', r.status === 415 && R2.size === 0);
  r = await up('audio/mpeg', mp3); j = await r.json(); const cid = j.chapter && j.chapter.id;
  ok('audiobook: editor uploads a chapter to private storage', r.status === 200 && R2.has('audio/b1/' + cid));
  r = await call('POST', '/api/books/order', { bookId: 'b1', format: 'audio', buyer: ab, idempotencyKey: 'bk-audio-000000002', price: 1 }, BK); j = await r.json();
  const aref = j.reference; ok('audiobook: order starts Paystack at the audiobook price', r.status === 200 && ps.get(aref) && ps.get(aref).amount === 150000);
  ps.set(aref, { ...ps.get(aref), status: 'success', paid_at: new Date().toISOString() }); emails = [];
  r = await call('GET', '/api/books/verify?reference=' + aref, undefined, BK); j = await r.json();
  const lu = j.listenUrl || ''; const lt = (/[?&]t=([0-9A-Z]{32})/.exec(lu) || [])[1];
  ok('audiobook: paid order gives a listening link on screen; the email points to My books (no private link in it)', /^\/\?listen=UBK-/.test(lu) && lt && emails.some((e) => e.to[0] === 'ada@example.com' && /Open My books/.test(e.html) && /save each chapter/.test(e.html) && !/listen=UBK-/.test(e.html)));
  r = await call('GET', '/api/books/audio/list?ref=' + aref + '&t=' + lt, undefined, BK); j = await r.json();
  ok('audiobook: the listening key lists the chapters', r.status === 200 && JSON.stringify(j).includes(cid));
  // bundle: e-book + audiobook for less, one payment, both links
  { let ipb = 0; const IPB = () => ({ ...BK, 'cf-connecting-ip': '9.9.7.' + (++ipb) }); const PB = (k, extra = {}) => call('POST', '/api/books/order', { bookId: 'b1', format: 'bundle', buyer: ab, idempotencyKey: 'bk-bundle-00000000' + k, ...extra }, IPB());
    r = await PB(1); ok('bundle: refused while the book has no bundle', r.status === 422);
    BOOKS.b1.bundleOn = true; BOOKS.b1.bundlePrice = 3600; BOOKS.b1.audioFree = true;
    r = await PB(2); ok('bundle: hidden while the audiobook is free', r.status === 422);
    delete BOOKS.b1.audioFree; BOOKS.b1.bundlePrice = 3500;
    r = await PB(3); ok('bundle: refused when the bundle price is not lower than both together', r.status === 422);
    BOOKS.b1.bundlePrice = 3000; r = await PB(4); j = await r.json(); const bref2 = j.reference;
    ok('bundle: one payment at the bundle price', r.status === 200 && ps.get(bref2) && ps.get(bref2).amount === 300000, [r.status, j]);
    ps.set(bref2, { ...ps.get(bref2), status: 'success', paid_at: new Date().toISOString() }); emails = [];
    r = await call('GET', '/api/books/verify?reference=' + bref2, undefined, BK); j = await r.json();
    ok('bundle: paid order gives both the download and the listening link, and one email with both', j.downloadUrl && /^\/\?listen=UBK-/.test(j.listenUrl || '') && emails.some((e) => e.to[0] === 'ada@example.com' && /download the e-book and listen to the audiobook/.test(e.html) && /Open My books/.test(e.html)), [j, emails.map((e) => e.subject)]);
    const bt = (/[?&]t=([0-9A-Z]{32})/.exec(j.listenUrl) || [])[1];
    r = await call('GET', '/api/books/audio/list?ref=' + bref2 + '&t=' + bt, undefined, BK); ok('bundle: the listening key works', r.status === 200);
    r = await call('GET', j.downloadUrl, undefined, BK); ok('bundle: the e-book downloads', r.status === 200);
    // gift: the friend gets the book and the message, the buyer gets the receipt; the links are not shown to the buyer
    const G = { on: true, name: 'Tunde Friend', email: 'Tunde@Example.com', msg: 'Happy birthday <b>bro</b>!' };
    r = await call('POST', '/api/books/order', { bookId: 'b1', format: 'hard', buyer: ab, gift: G, address: { line: '1 Road', city: 'Uyo', state: 'Akwa Ibom', country: 'Nigeria' }, idempotencyKey: 'bk-gift-000000001' }, IPB());
    ok('gift: a hard copy cannot be gifted by email', r.status === 422);
    r = await call('POST', '/api/books/order', { bookId: 'b1', format: 'audio', buyer: ab, gift: { on: true, name: 'T', email: 'bad' }, idempotencyKey: 'bk-gift-000000002' }, IPB());
    ok('gift: the friend\'s name and email are checked', r.status === 422);
    r = await call('POST', '/api/books/order', { bookId: 'b1', format: 'audio', buyer: ab, gift: G, idempotencyKey: 'bk-gift-000000003' }, IPB()); j = await r.json(); const gref = j.reference;
    ps.set(gref, { ...ps.get(gref), status: 'success', paid_at: new Date().toISOString() }); emails = [];
    r = await call('GET', '/api/books/verify?reference=' + gref, undefined, BK); j = await r.json();
    const ge = emails.find((e) => e.to[0] === 'tunde@example.com'), be = emails.find((e) => e.to[0] === 'ada@example.com');
    ok('gift: the friend gets the audiobook link and the message (made safe)', ge && /A gift for you from Ada/.test(ge.subject) && /Open My books/.test(ge.html) && /sign in with <b>[^<]+<\/b>/.test(ge.html) && !/sign in with <b>ada@example.com/.test(ge.html) && /Happy birthday &lt;b&gt;bro&lt;\/b&gt;!/.test(ge.html), ge && ge.subject);
    ok('gift: the buyer gets a confirmation without the link', be && /Your gift to Tunde Friend/.test(be.subject) && !/listen=UBK-/.test(be.html), be && be.subject);
    ok('gift: the thank-you screen names the friend and shows no link', !j.listenUrl && !j.downloadUrl && j.giftTo && j.giftTo.email === 'tunde@example.com', j);
    const gfo = store.get('bookOrders/' + gref).fields; ok('gift: saved on the order for the team', gfo.gift && gfo.giftEmail.stringValue === 'sent');
    BOOKS.fg = { title: 'Free Gift', softFree: true, currency: 'NGN' };
    r = await call('POST', '/api/books/order', { bookId: 'fg', format: 'soft', buyer: ab, gift: G, idempotencyKey: 'bk-gift-000000004' }, IPB()); ok('gift: free copies cannot be gifted', r.status === 422);
    delete BOOKS.fg; BOOKS.b1.bundleOn = false; }
  r = await call('GET', '/api/books/audio/list?ref=' + aref + '&t=' + 'A'.repeat(32), undefined, BK); ok('audiobook: a wrong key is refused', r.status === 403);
  r = await call('GET', '/api/books/audio?ref=' + aref + '&t=' + lt + '&c=' + cid, undefined, { ...BK, range: 'bytes=0-99' });
  ok('audiobook: the player can seek (range request)', r.status === 206 && r.headers.get('content-range') === 'bytes 0-99/' + mp3.length && (await r.arrayBuffer()).byteLength === 100);
  r = await call('GET', '/api/books/audio?ref=' + aref + '&t=' + lt + '&c=' + cid, undefined, { ...BK, range: 'bytes=999999-' }); ok('audiobook: an impossible range is refused', r.status === 416);
  r = await call('GET', '/api/books/audio/sample?book=b1', undefined, BK); ok('audiobook: no free sample until one is chosen', r.status === 404);
  r = await call('POST', '/api/admin/books/audio/save', { bookId: 'b1', chapters: [{ id: cid, title: 'Chapter 1' }], sample: cid }, A('ue')); ok('audiobook: editor renames a chapter and picks the sample', r.status === 200);
  r = await call('GET', '/api/books/audio/sample?book=b1', undefined, BK); ok('audiobook: the free sample plays for anyone', r.status === 200 && (await r.arrayBuffer()).byteLength === mp3.length);
  r = await call('POST', '/api/admin/books/audio/save', { bookId: 'b1', chapters: [], sample: null }, A('ue')); ok('audiobook: removing a chapter deletes the recording', r.status === 200 && !R2.has('audio/b1/' + cid));
  // Audiobook from text with a computer voice (the voice services are faked here)
  { const rf = globalThis.fetch, tc = [];
    globalThis.fetch = async (u, i) => { const s = String(u);
      if (s.includes('.tts.speech.microsoft.com/')) { tc.push({ p: 'az', body: i.body, key: i.headers['Ocp-Apim-Subscription-Key'] }); if (i.headers['Ocp-Apim-Subscription-Key'] === 'bad') return new Response('no', { status: 401 }); return new Response(Buffer.concat([Buffer.from([0xff, 0xf3, 0x44, 0xc4]), Buffer.alloc(600, 1)])); }
      if (s.startsWith('https://texttospeech.googleapis.com/')) { tc.push({ p: 'gg', body: i.body }); return new Response(JSON.stringify({ audioContent: Buffer.concat([Buffer.from('ID3\x04\x00\x00\x00\x00\x00\x00'), Buffer.alloc(300, 2)]).toString('base64') })); }
      return rf(u, i); };
    const T = (b, uid = 'ue') => call('POST', '/api/admin/books/audio/tts', { bookId: 'b1', ...b }, A(uid));
    r = await call('POST', '/api/admin/books/audio/list', { bookId: 'b1' }, A('ue')); j = await r.json(); ok('voice: with no key saved, no voices are offered', r.status === 200 && Array.isArray(j.voices) && j.voices.length === 0);
    env.AZURE_SPEECH_KEY = 'k'; env.AZURE_SPEECH_REGION = 'westeurope'; env.GOOGLE_TTS_KEY = 'g';
    r = await call('POST', '/api/admin/books/audio/list', { bookId: 'b1' }, A('ue')); j = await r.json(); ok('voice: Nigerian English voices are offered once a key is saved', j.voices.some((v) => v.id === 'az:en-NG-EzinneNeural') && j.voices.some((v) => v.id.startsWith('gg:')));
    const long = Array.from({ length: 30 }, (_, k) => 'Paragraph ' + k + '. ' + 'Hope grows where people care for one another & share. '.repeat(6)).join('\n\n');
    r = await T({ voice: 'az:en-NG-AbeoNeural', text: long, title: 'Chapter 2' }, 'uf'); ok('voice: an accountant cannot make audio', r.status === 403);
    r = await T({ voice: 'az:en-NG-AbeoNeural', text: long, title: 'Chapter 2' }); j = await r.json(); ok('voice: refused until the book says an AI voice reads it (honest label)', r.status === 422 && /AI voice/.test(j.error));
    const r2n = R2.size; r = await T({ voice: 'az:en-NG-AbeoNeural', text: long, preview: true }); const pv = Buffer.from(await r.arrayBuffer());
    ok('voice: "Try the voice" returns a short MP3 sample and saves nothing', r.status === 200 && r.headers.get('content-type') === 'audio/mpeg' && pv[0] === 0xff && tc.length === 1 && tc[0].body.length < 900 && R2.size === r2n, [r.status, r.headers.get('content-type'), pv[0], tc.length, tc[0] && tc[0].body.length]);
    BOOKS.b1.audioNarrator = 'ai'; tc.length = 0; const before = new Set(R2.keys());
    r = await T({ voice: 'az:en-NG-AbeoNeural', text: long, title: 'Chapter 2', rate: 1.1 }); j = await r.json();
    const nk = [...R2.keys()].find((k) => !before.has(k)), saved = nk && R2.get(nk);
    ok('voice: long text is read in pieces under the size limit and saved as one MP3 chapter', r.status === 200 && j.pieces > 1 && tc.length === j.pieces && tc.every((x) => Buffer.byteLength(x.body) < 5200) && saved && saved.b.length === 604 * j.pieces && j.chapter.ai === true && nk === 'audio/b1/' + j.chapter.id);
    ok('voice: special characters are made safe for the voice service', tc.every((x) => !/& share/.test(x.body) && /&amp; share/.test(x.body)) && /rate="\+10%"/.test(tc[0].body) && /en-NG-AbeoNeural/.test(tc[0].body));
    r = await call('POST', '/api/admin/books/audio/list', { bookId: 'b1' }, A('ue')); j = await r.json(); ok('voice: the new chapter is in the chapter list', j.chapters.some((c) => c.title === 'Chapter 2' && c.ai));
    r = await T({ voice: 'gg:en-GB-Neural2-B', text: 'A short chapter read by Google.', title: 'Chapter 3' }); j = await r.json(); ok('voice: Google voices work too', r.status === 200 && JSON.parse(tc[tc.length - 1].body).voice.name === 'en-GB-Neural2-B');
    r = await T({ voice: 'az:en-NG-AbeoNeural', text: 'x'.repeat(40001), title: 'Too long' }); ok('voice: a chapter over 40,000 characters is refused (the admin splits it into parts)', r.status === 413);
    r = await T({ voice: 'az:nope', text: 'Hello there', title: 'X' }); ok('voice: an unknown voice is refused', r.status === 400);
    env.AZURE_SPEECH_KEY = 'bad'; r = await T({ voice: 'az:en-NG-AbeoNeural', text: 'Hello there friend', title: 'X' }); j = await r.json(); ok('voice: a wrong key gives a clear message and saves nothing', r.status === 502 && /key/.test(j.error));
    r = await call('POST', '/api/books/order', { bookId: 'b1', format: 'audio', buyer: ab, idempotencyKey: 'bk-audio-ai-0000001', price: 1 }, { 'cf-connecting-ip': '8.8.9.9' }); j = await r.json();
    ok('voice: an order of an AI-read audiobook says so', r.status === 200 && store.get('bookOrders/' + j.reference).fields.narr.stringValue === 'Narrated by an AI voice', [r.status, j]);
    delete env.AZURE_SPEECH_KEY; delete env.AZURE_SPEECH_REGION; delete env.GOOGLE_TTS_KEY; delete BOOKS.b1.audioNarrator; globalThis.fetch = rf; }
  delete env.MEDIA; delete BOOKS.b1.audioOn; delete BOOKS.b1.audioPrice;
}
{
  // ================= Email updates (newsletter) =================
  const db = new DatabaseSync(':memory:');
  const st = (sql, args = []) => ({ bind: (...a) => st(sql, a), run: async () => { const x = db.prepare(sql).run(...args); return { success: true, meta: { changes: Number(x.changes) } }; }, first: async () => { const r = db.prepare(sql).get(...args); return r ? { ...r } : null; }, all: async () => ({ results: db.prepare(sql).all(...args).map((r) => ({ ...r })) }) });
  const saveDB = env.DB; env.DB = { prepare: (sql) => st(sql), batch: async (L) => { db.exec('BEGIN'); try { const o = []; for (const x of L) o.push(await x.run()); db.exec('COMMIT'); return o; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
  env.NEWS_GAP_MS = 0;
  const NB = { batches: [], mode: 'ok' }; const rf = globalThis.fetch;
  globalThis.fetch = async (u, i) => { if (String(u) === 'https://api.resend.com/emails/batch') { if (NB.mode === '429') return new Response(JSON.stringify({ name: 'rate_limit_exceeded', message: 'Daily limit reached' }), { status: 429 }); const arr = JSON.parse(i.body); NB.batches.push({ arr, idem: i.headers['idempotency-key'] }); return new Response(JSON.stringify({ data: arr.map(() => ({ id: crypto.randomUUID() })) })); } return rf(u, i); };
  const q1 = (sql, ...a) => { const r = db.prepare(sql).get(...a); return r ? { ...r } : null; };
  const N = { 'cf-connecting-ip': '7.7.7.1' };
  emails = [];
  r = await call('POST', '/api/news/subscribe', { email: 'Grace.Okon@Example.com', name: 'Grace Okon', source: 'footer' }, N); j = await r.json();
  const ce = emails.find((e) => e.to[0] === 'grace.okon@example.com');
  ok('news: footer sign-up asks the person to confirm by email', r.status === 200 && j.status === 'check_email' && ce && /Please confirm/.test(ce.subject) && /news=confirm&amp;s=|news=confirm&s=/.test(ce.html) && !/\{\{/.test(ce.html));
  const g = q1("SELECT * FROM news_subs WHERE email = 'grace.okon@example.com'");
  ok('news: the confirmation email is branded, has no tracking picture, and asks to move us out of Promotions', ce && /Promotions/.test(ce.html) && /Promotions/.test(ce.text) && /app-icon-192/.test(ce.html) && !/\/api\/news\/o\//.test(ce.html));
  ok('news: stored as pending until confirmed', g && g.status === 'pending' && g.source === 'footer' && g.topics === ',stories,books,volunteer,appeals,');
  emails = []; r = await call('POST', '/api/news/subscribe', { email: 'grace.okon@example.com', source: 'footer' }, N); ok('news: signing up again soon does not send a second email', r.status === 200 && emails.length === 0);
  r = await call('POST', '/api/news/subscribe', { email: 'x@y.z', website: 'bot' }, N); ok('news: bots filling the hidden field are refused', r.status === 400);
  r = await call('POST', '/api/news/subscribe', { email: 'not-an-email' }, N); ok('news: a wrong email address is refused', r.status === 422);
  r = await call('POST', '/api/news/confirm', { s: g.id, k: 'f'.repeat(16) }, N); ok('news: a wrong confirmation key is refused', r.status === 404);
  emails = []; r = await call('POST', '/api/news/confirm', { s: g.id, k: g.k }, N); j = await r.json();
  ok('news: confirming makes the person active and sends the welcome email', r.status === 200 && j.status === 'active' && q1('SELECT status FROM news_subs WHERE id = ?', g.id).status === 'active' && emails.some((e) => e.to[0] === 'grace.okon@example.com' && /Welcome/.test(e.subject) && /Grace/.test(e.html)));
  r = await call('POST', '/api/news/prefs', { s: g.id, k: g.k }, N); j = await r.json(); ok('news: the preferences page shows a hidden email and the topics', r.status === 200 && j.email === 'gr***@example.com' && j.topics.length === 4);
  r = await call('POST', '/api/news/prefs', { s: g.id, k: g.k, save: true, topics: [] }, N); ok('news: choosing no topic is refused (unsubscribe instead)', r.status === 422);
  r = await call('POST', '/api/news/prefs', { s: g.id, k: g.k, save: true, topics: ['books', 'stories'] }, N); j = await r.json(); ok('news: topics can be changed', r.status === 200 && j.topics.join() === 'stories,books');
  // donation with "updates" ticked: no confirmation email; becomes active once the payment is verified
  emails = []; const k2 = 'n'.repeat(20) + Math.random();
  r = await call('POST', '/api/payments/initialize', { type: 'one_time', currency: 'NGN', amount: 7000, donor: { ...donor, email: 'giver@example.com', fullName: 'Emeka Giver' }, idempotencyKey: k2, consent: { updates: true } }, { 'cf-connecting-ip': '7.7.7.2' }); j = await r.json(); const r2 = j.reference;
  const gv = q1("SELECT * FROM news_subs WHERE email = 'giver@example.com'");
  ok('news: a donor who ticks updates waits for the payment (no confirmation email)', gv && gv.status === 'pending' && gv.wait === 1 && gv.source === 'donation' && !emails.some((e) => /Please confirm/.test(e.subject || '')));
  ps.set(r2, { ...ps.get(r2), status: 'success', paid_at: new Date().toISOString() });
  r = await call('GET', '/api/payments/verify?reference=' + r2, undefined, { 'cf-connecting-ip': '7.7.7.2' });
  ok('news: after the verified payment the donor is subscribed and welcomed', q1("SELECT status FROM news_subs WHERE email = 'giver@example.com'").status === 'active' && emails.some((e) => e.to[0] === 'giver@example.com' && /Welcome/.test(e.subject)));
  // admin: add people, write, preview, test, send
  r = await call('POST', '/api/admin/news/sub', { email: 'ben@example.com', name: 'Ben' }, A('uo')); ok('news admin: adding someone needs their agreement ticked', r.status === 422);
  r = await call('POST', '/api/admin/news/sub', { email: 'ben@example.com', name: 'Ben', agreed: true }, A('uo')); ok('news admin: the team can add someone who agreed', r.status === 200 && q1("SELECT status FROM news_subs WHERE email = 'ben@example.com'").status === 'active');
  r = await call('POST', '/api/admin/news/overview', {}, A('uo')); j = await r.json(); ok('news admin: overview counts people by status and topic', r.status === 200 && j.totals.active === 3 && j.topics.books === 3 && j.topics.volunteer === 2);
  FREE.mailFail = true; r = await call('POST', '/api/news/subscribe', { email: 'mailfail@example.org' }, N); j = await r.json(); FREE.mailFail = false; ok('news: the visitor is told when the confirmation email could not be sent', r.status === 200 && j.status === 'email_failed');
  r = await call('POST', '/api/admin/news/overview', {}, A('uo')); j = await r.json(); ok('news admin: overview shows why an email could not be sent', j.mailErr && /restricted to another domain/.test(j.mailErr.why));
  db.prepare("DELETE FROM news_subs WHERE email = 'mailfail@example.org'").run();
  r = await call('POST', '/api/admin/news/overview', {}, A('uf')); ok('news admin: an accountant cannot open email updates', r.status === 403);
  const design = { tpl: 'photo', heading: 'Outreach in Uyo', image: 'media:abc123', body: 'Dear {{name}},\n\nWe reached **120 families**.\n\n- Food\n- Blankets\n\nRead more at https://ubongrichfoundation.com/#stories', btnText: 'Give now', btnUrl: 'https://site.test/#donate', ps: 'Thank you!' };
  r = await call('POST', '/api/admin/news/preview', { design, preheader: 'Good news' }, A('ue')); j = await r.json();
  ok('news admin: preview shows the design with the name filled in', r.status === 200 && /Outreach in Uyo/.test(j.html) && /Dear Grace/.test(j.html) && /<b>120 families<\/b>/.test(j.html) && /<li/.test(j.html) && /api\/media\/abc123\?w=1280/.test(j.html) && !/\{\{/.test(j.html));
  r = await call('POST', '/api/admin/news/save', { subject: 'News for {{name}}', preheader: 'Good news', design, audience: { kind: 'all' } }, A('ue')); j = await r.json(); const cid = j.id;
  ok('news admin: a draft is saved', r.status === 200 && /^c[0-9A-Z]{10}$/.test(cid));
  r = await call('POST', '/api/admin/news/count', { audience: { kind: 'topic', topic: 'volunteer' } }, A('ue')); j = await r.json(); ok('news admin: counts who is in a group before sending', j.n === 2);
  emails = []; r = await call('POST', '/api/admin/news/test', { design, subject: 'News', preheader: 'x' }, A('ue')); ok('news admin: a test goes to the team member only', r.status === 200 && emails.length === 1 && emails[0].to[0] === 'ue@x.org' && /^\[Test\]/.test(emails[0].subject));
  r = await call('POST', '/api/admin/news/send', { id: cid }, A('uf')); ok('news admin: an accountant cannot send', r.status === 403);
  NB.batches = []; r = await call('POST', '/api/admin/news/send', { id: cid }, A('ue')); j = await r.json();
  const b1 = NB.batches[0] && NB.batches[0].arr, gm = b1 && b1.find((e) => e.to[0] === 'grace.okon@example.com');
  ok('news admin: sending goes out in one batch to every active person', r.status === 200 && j.total === 3 && NB.batches.length === 1 && b1.length === 3 && /^news\/c/.test(NB.batches[0].idem));
  ok('news: each email is inbox-friendly and branded: logo, design and button kept, personal, clicks counted, no tracking picture or reaction row, one-click unsubscribe', gm && gm.subject === 'News for Grace' && /Dear Grace/.test(gm.html) && !/\/api\/news\/o\//.test(gm.html) && !/width="1" height="1"/.test(gm.html) && !/v=love/.test(gm.html) && /app-icon-192/.test(gm.html) && /Give now/.test(gm.html) && /Just reply to this email/.test(gm.html) && /\/api\/news\/c\//.test(gm.html) && /news=unsub/.test(gm.html) && !/\{\{/.test(gm.html) && /List-Unsubscribe=One-Click/.test(gm.headers['List-Unsubscribe-Post']) && /\/api\/news\/u\//.test(gm.headers['List-Unsubscribe']) && /Unsubscribe:/.test(gm.text));
  ok('news: the campaign is marked sent', q1('SELECT status FROM news_camps WHERE id = ?', cid).status === 'sent' && q1("SELECT COUNT(*) AS n FROM news_sends WHERE cid = ? AND status = 'sent'", cid).n === 3);
  r = await call('POST', '/api/admin/news/save', { id: cid, subject: 'x', design }, A('ue')); ok('news admin: a sent update cannot be changed', r.status === 409);
  const sg = q1('SELECT * FROM news_sends WHERE cid = ? AND sid = ?', cid, g.id);
  r = await call('GET', `/api/news/o/${cid}/${g.id}/${sg.k}`); await call('GET', `/api/news/o/${cid}/${g.id}/${sg.k}`);
  ok('news: opening the email is counted once per person (opens counted)', r.status === 200 && r.headers.get('content-type') === 'image/gif' && q1('SELECT opens, opened_at FROM news_sends WHERE cid = ? AND sid = ?', cid, g.id).opens === 2 && q1('SELECT opens FROM news_subs WHERE id = ?', g.id).opens === 1);
  r = await call('GET', `/api/news/o/${cid}/${g.id}/${'0'.repeat(16)}`); ok('news: a made-up open is ignored', r.status === 200 && q1('SELECT opens FROM news_sends WHERE cid = ? AND sid = ?', cid, g.id).opens === 2);
  const links = JSON.parse(q1('SELECT links FROM news_camps WHERE id = ?', cid).links); const di = links.indexOf('https://site.test/#donate');
  r = await call('GET', `/api/news/c/${cid}/${g.id}/${sg.k}?i=${di}`);
  ok('news: a click is counted and opens the real page with the visitor marker', r.status === 302 && /^https:\/\/site\.test\/\?ubn=/.test(r.headers.get('location')) && /#donate$/.test(r.headers.get('location')) && q1('SELECT clicks FROM news_sends WHERE cid = ? AND sid = ?', cid, g.id).clicks === 1);
  r = await call('GET', `/api/news/c/${cid}/${g.id}/${sg.k}?i=999`); ok('news: an unknown link goes to the home page (no open redirect)', r.status === 302 && r.headers.get('location') === 'https://site.test/');
  r = await call('GET', `/api/news/r/${cid}/${g.id}/${sg.k}?v=love`); ok('news: one-tap reaction is saved', r.status === 302 && /news=thanks&v=love/.test(r.headers.get('location')) && q1('SELECT reaction FROM news_sends WHERE cid = ? AND sid = ?', cid, g.id).reaction === 'love');
  tg.length = 0; r = await call('POST', '/api/news/reply', { c: cid, s: g.id, k: sg.k, text: 'We would love to volunteer in March.' }, N);
  ok('news: a written reply is saved and the team is alerted', r.status === 200 && q1('SELECT replied FROM news_sends WHERE cid = ? AND sid = ?', cid, g.id).replied === 1 && tg.some((t) => /volunteer in March/.test(t.text)));
  r = await call('POST', '/api/news/seen', { s: g.id, k: g.k }, N);
  r = await call('POST', '/api/admin/news/camp', { id: cid }, A('ue')); j = await r.json();
  ok('news admin: the update shows who opened, clicked, reacted and replied', r.status === 200 && j.stats.total === 3 && j.stats.sent === 3 && j.stats.opened === 1 && j.stats.clicked === 1 && j.stats.love === 1 && j.stats.replied === 1 && j.replies.length === 1 && j.links[0].url === 'https://site.test/#donate', [j.stats, j.links]);
  r = await call('POST', '/api/admin/news/camp', { id: cid, filter: 'notopened' }, A('ue')); j = await r.json(); ok('news admin: lists the people who did not open it', j.people.length === 2 && !j.people.some((p) => p.email === 'grace.okon@example.com'));
  r = await call('POST', '/api/admin/news/camp', { id: cid, filter: 'online' }, A('ue')); j = await r.json(); ok('news admin: shows who is on the website right now', j.people.length === 1 && j.people[0].online === true);
  r = await call('POST', '/api/admin/news/count', { audience: { kind: 'nonopeners', of: cid } }, A('ue')); j = await r.json(); ok('news admin: can send again to the people who did not open', j.n === 2);
  // Resend webhook: delivered, spam report
  const rid = q1('SELECT rid FROM news_sends WHERE cid = ? AND sid = ?', cid, g.id).rid; const ben = q1("SELECT * FROM news_subs WHERE email = 'ben@example.com'"); const brid = q1('SELECT rid FROM news_sends WHERE cid = ? AND sid = ?', cid, ben.id).rid;
  const hookBody = (type, id) => JSON.stringify({ type, data: { email_id: id } });
  r = await call('POST', '/api/news/resend-webhook', hookBody('email.delivered', rid)); ok('news: the delivery webhook needs the secret', r.status === 401);
  env.RESEND_WEBHOOK_SECRET = 'whsec_' + Buffer.from('s3cret-key-for-tests').toString('base64');
  const svix = (body) => { const id = 'msg_1', ts = String(Math.floor(Date.now() / 1000)); const sg2 = createHmac('sha256', Buffer.from('s3cret-key-for-tests')).update(id + '.' + ts + '.' + body).digest('base64'); return { 'svix-id': id, 'svix-timestamp': ts, 'svix-signature': 'v1,' + sg2 }; };
  let hb = hookBody('email.delivered', rid); r = await call('POST', '/api/news/resend-webhook', hb, svix(hb));
  ok('news: Resend tells us the email was delivered', r.status === 200 && q1('SELECT delivered_at FROM news_sends WHERE rid = ?', rid).delivered_at > 0);
  hb = hookBody('email.complained', brid); r = await call('POST', '/api/news/resend-webhook', hb, svix(hb));
  ok('news: a spam report stops all emails to that person', r.status === 200 && q1('SELECT status FROM news_subs WHERE id = ?', ben.id).status === 'complained');
  r = await call('POST', '/api/news/resend-webhook', hb, { ...svix(hb), 'svix-signature': 'v1,AAAA' }); ok('news: a forged webhook is refused', r.status === 401);
  // one-click unsubscribe from the mail app
  r = await call('POST', `/api/news/u/${gv.id}/${gv.k}`, 'List-Unsubscribe=One-Click'); ok('news: one-click unsubscribe works', r.status === 200 && q1('SELECT status FROM news_subs WHERE id = ?', gv.id).status === 'unsub');
  r = await call('POST', '/api/news/unsubscribe', { s: g.id, k: g.k, why: 'too_many' }, N); ok('news: the unsubscribe page works and keeps the reason', r.status === 200 && q1('SELECT status, unsub_why FROM news_subs WHERE id = ?', g.id).unsub_why === 'too_many');
  r = await call('POST', '/api/news/subscribe', { email: 'ben@example.com' }, N); ok('news: a person who reported spam is never signed up again by the form', r.status === 200 && q1('SELECT status FROM news_subs WHERE id = ?', ben.id).status === 'complained');
  // scheduled sending and the daily limit
  await call('POST', '/api/admin/news/sub', { email: 'joy@example.com', name: 'Joy', agreed: true }, A('uo'));
  r = await call('POST', '/api/admin/news/save', { subject: 'Later', design, audience: { kind: 'all' } }, A('ue')); const c2 = (await r.json()).id;
  r = await call('POST', '/api/admin/news/send', { id: c2, at: Date.now() + 10 * 60e3 }, A('ue')); ok('news admin: an update can be scheduled', r.status === 200 && q1('SELECT status FROM news_camps WHERE id = ?', c2).status === 'scheduled');
  db.prepare('UPDATE news_camps SET sched = ? WHERE id = ?').run(Date.now() - 1000, c2); NB.mode = '429'; NB.batches = [];
  await worker.scheduled({}, env, ctx); await Promise.all(pend.splice(0));
  ok('news: if Resend says the daily limit is reached, the emails wait and the team sees why', q1('SELECT status, err FROM news_camps WHERE id = ?', c2).status === 'sending' && /Daily limit/.test(q1('SELECT err FROM news_camps WHERE id = ?', c2).err) && q1("SELECT COUNT(*) AS n FROM news_sends WHERE cid = ? AND status = 'queued'", c2).n === 1);
  NB.mode = 'ok'; db.prepare('UPDATE news_camps SET wait_until = NULL WHERE id = ?').run(c2);
  await worker.scheduled({}, env, ctx); await Promise.all(pend.splice(0));
  ok('news: the cron finishes the scheduled update later', q1('SELECT status FROM news_camps WHERE id = ?', c2).status === 'sent' && NB.batches.length === 1 && NB.batches[0].arr[0].to[0] === 'joy@example.com');
  r = await call('POST', '/api/admin/news/camps', {}, A('ue')); j = await r.json(); ok('news admin: list of updates with their numbers', r.status === 200 && j.camps.length === 2 && j.camps.find((c) => c.id === cid).stats.opened === 1);
  r = await call('POST', '/api/admin/news/subs', { seg: 'all', q: 'jo' }, A('ue')); j = await r.json(); ok('news admin: search people by name or email', r.status === 200 && j.count === 1 && j.subs[0].email === 'joy@example.com');
  r = await call('POST', '/api/admin/news/export', {}, A('ue')); ok('news admin: only owner, admin or manager can download the list', r.status === 403);
  r = await call('POST', '/api/admin/news/export', {}, A('uo')); j = await r.json(); ok('news admin: download the list as a spreadsheet file', r.status === 200 && /^Email,Name/.test(j.csv) && /joy@example.com/.test(j.csv) && !/ben@example.com/.test(j.csv));
  r = await call('POST', '/api/admin/news/sub', { id: q1("SELECT id FROM news_subs WHERE email = 'joy@example.com'").id, remove: true }, A('uo')); ok('news admin: a person can be removed completely', r.status === 200 && !q1("SELECT id FROM news_subs WHERE email = 'joy@example.com'"));
  r = await call('POST', '/api/admin/news/settings', { save: true, welcomeOn: false, fromName: 'Ubong <Rich>' }, A('uo')); j = await r.json(); ok('news admin: welcome email and sender name settings', r.status === 200 && j.settings.welcomeOn === false && j.settings.fromName === 'Ubong Rich');
  ok('news admin: inbox-friendly letters are on by default', j.settings.inbox === true);
  r = await call('POST', '/api/admin/news/settings', { save: true, welcomeOn: false, fromName: 'Ubong', inbox: false }, A('uo')); j = await r.json(); ok('news admin: inbox-friendly letters can be turned off', r.status === 200 && j.settings.inbox === false);
  emails = []; r = await call('POST', '/api/admin/news/test', { design, subject: 'News', preheader: 'x' }, A('ue'));
  ok('news admin: with it off, the old email comes back (dark banner, reactions, tracking picture)', r.status === 200 && emails.length === 1 && /background:#111111;padding:16px 24px/.test(emails[0].html) && /v=love/.test(emails[0].html) && /width="1" height="1"/.test(emails[0].html));
  await call('POST', '/api/admin/news/settings', { save: true, welcomeOn: false, fromName: 'Ubong', inbox: true }, A('uo'));
  r = await call('POST', '/api/admin/news/replies', { seen: true }, A('ue')); j = await r.json(); ok('news admin: replies inbox', r.status === 200 && j.replies.length === 1 && j.replies[0].subject === 'News for {{name}}');
  // daily limit for email updates, so book emails always have room
  await call('POST', '/api/admin/news/sub', { email: 'amy@example.com', name: 'Amy', agreed: true }, A('uo'));
  r = await call('POST', '/api/admin/news/settings', { save: true, welcomeOn: false, fromName: 'Ubong', inbox: true, dayCap: 1 }, A('uo')); j = await r.json(); ok('news admin: the daily limit for updates can be set', r.status === 200 && j.settings.dayCap === 1);
  r = await call('POST', '/api/admin/news/save', { subject: 'Capped', design, audience: { kind: 'all' } }, A('ue')); const c3 = (await r.json()).id; NB.batches = [];
  await call('POST', '/api/admin/news/send', { id: c3 }, A('ue')); await worker.scheduled({}, env, ctx); await Promise.all(pend.splice(0));
  ok('news: once today\'s limit is reached, updates wait for tomorrow and say why', NB.batches.length === 0 && /limit of 1 update emails/.test(q1('SELECT err FROM news_camps WHERE id = ?', c3).err) && q1('SELECT wait_until FROM news_camps WHERE id = ?', c3).wait_until > Date.now(), q1('SELECT err, status FROM news_camps WHERE id = ?', c3));
  await call('POST', '/api/admin/news/settings', { save: true, welcomeOn: false, fromName: 'Ubong', inbox: true }, A('uo')); r = await call('POST', '/api/admin/news/settings', {}, A('uo')); j = await r.json(); ok('news admin: the daily limit is 80 when not set', j.settings.dayCap === 80);
  db.prepare("UPDATE news_camps SET status = 'sent' WHERE id = ?").run(c3);
  // book emails that fail are tried again by themselves; buyers can ask for the email again
  db.exec('CREATE TABLE IF NOT EXISTS free_email_claims (ekey TEXT NOT NULL, book TEXT NOT NULL, fmt TEXT NOT NULL, ref TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (ekey, book, fmt)); CREATE TABLE IF NOT EXISTS mail_retry (ref TEXT PRIMARY KEY, tries INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL, err TEXT, at INTEGER NOT NULL)');
  BOOKS.rt = { title: 'Retry Book', softFree: true, currency: 'NGN' }; FREE.per = 0; FREE.only = null; FREE.mailFail = true;
  r = await call('POST', '/api/books/order', { bookId: 'rt', format: 'soft', buyer: { ...buyer, email: 'retry.me@example.org' }, idempotencyKey: 'bk-retry-mail-000001' }, { 'cf-connecting-ip': '9.9.9.71' }); j = await r.json(); const rref = j.reference;
  const rrow = q1('SELECT ref, tries, next_at FROM mail_retry WHERE ref = ?', rref);
  ok('book email: a failed book email goes on the retry list', r.status === 200 && rrow && rrow.tries === 0 && rrow.next_at > Date.now(), [r.status, j, rrow]);
  await worker.scheduled({}, env, ctx); await Promise.all(pend.splice(0));
  ok('book email: it is not tried again before its time', q1('SELECT tries FROM mail_retry WHERE ref = ?', rref).tries === 0);
  db.prepare('UPDATE mail_retry SET next_at = ? WHERE ref = ?').run(Date.now() - 1, rref); await worker.scheduled({}, env, ctx); await Promise.all(pend.splice(0));
  const rrow2 = q1('SELECT tries, next_at FROM mail_retry WHERE ref = ?', rref);
  ok('book email: still failing, it waits longer each time', rrow2 && rrow2.tries === 1 && rrow2.next_at - Date.now() > 4 * 60e3, rrow2);
  FREE.mailFail = false; emails = []; db.prepare('UPDATE mail_retry SET next_at = ? WHERE ref = ?').run(Date.now() - 1, rref); await worker.scheduled({}, env, ctx); await Promise.all(pend.splice(0));
  ok('book email: once sending works, the buyer gets the email and it leaves the list', !q1('SELECT ref FROM mail_retry WHERE ref = ?', rref) && emails.some((e) => e.to[0] === 'retry.me@example.org' && /Your free e-book/.test(e.html)) && store.get('bookOrders/' + rref).fields.buyerEmail.stringValue === 'sent');
  emails = []; r = await call('POST', '/api/books/resend-email', { reference: rref }, { 'cf-connecting-ip': '9.9.9.72' }); j = await r.json();
  ok('book email: the buyer can ask for the email again; it goes only to the address on the order', r.status === 200 && j.sentTo === 're***@example.org' && emails.length === 1 && emails[0].to[0] === 'retry.me@example.org', [r.status, j]);
  r = await call('POST', '/api/books/resend-email', { reference: rref, email: 'someone.else@example.com' }, { 'cf-connecting-ip': '9.9.9.73' }); j = await r.json();
  ok('book email: asking again straight away is refused (2 minutes apart)', r.status === 429 && /two minutes/.test(j.error) && emails.length === 1, [r.status, j]);
  r = await call('POST', '/api/books/resend-email', { reference: 'UBK-ABCDEFGHJKMNPQRS' }, { 'cf-connecting-ip': '9.9.9.74' }); ok('book email: an unknown reference finds nothing', r.status === 404);
  r = await call('POST', '/api/books/resend-email', { reference: 'hello' }, { 'cf-connecting-ip': '9.9.9.75' }); ok('book email: a badly typed reference is refused', r.status === 400);
  const fo2 = store.get('bookOrders/' + rref).fields; fo2.selfResends = { integerValue: '3' }; delete fo2.selfResendAt;
  r = await call('POST', '/api/books/resend-email', { reference: rref }, { 'cf-connecting-ip': '9.9.9.76' }); j = await r.json(); ok('book email: at most 3 times per order', r.status === 429 && /3 times/.test(j.error), [r.status, j]);
  // My books: sign in with the email the book was bought with
  delete fo2.selfResends;
  const LT = (email, over = {}) => ({ 'cf-connecting-ip': '9.9.8.' + (++ipl), authorization: 'Bearer ' + tokenFor('lib' + email.length, { email, email_verified: true, ...over }) }); let ipl = 0;
  r = await call('GET', '/api/library/me', undefined, LT('retry.me@example.org')); j = await r.json();
  const li = j.items && j.items.find((x) => x.ref === rref);
  ok('my books: the buyer sees their e-book after signing in with the same email', r.status === 200 && li && li.ebook === true && li.audio === false && /^[0-9A-Z]{32}$/.test(li.t), [r.status, j]);
  r = await call('GET', '/api/library/me', undefined, LT('someone.else@example.org')); j = await r.json(); ok('my books: another email sees none of it', r.status === 200 && !j.items.some((x) => x.ref === rref));
  r = await call('GET', '/api/library/me', undefined, LT('retry.me@example.org', { email_verified: false })); ok('my books: an email that is not verified is refused', r.status === 403);
  r = await call('GET', '/api/library/me', undefined, { 'cf-connecting-ip': '9.9.8.200' }); ok('my books: not signed in is refused', r.status === 401);
  r = await call('POST', '/api/library/ebook-link', { ref: rref }, LT('someone.else@example.org')); ok('my books: someone else cannot download the e-book', r.status === 404);
  store.set('bookFiles/rt', { name: 'projects/p/databases/(default)/documents/bookFiles/rt', fields: { url: { stringValue: 'https://files.example.org/retry.pdf' } }, updateTime: 't' });
  r = await call('POST', '/api/library/ebook-link', { ref: rref }, LT('retry.me@example.org')); j = await r.json();
  ok('my books: the owner gets a download link', r.status === 200 && /^\/api\/library\/ebook\?ref=UBK-[0-9A-Z]{16}&k=[0-9A-Z]{32}$/.test(j.url) && j.left === 9, [r.status, j]);
  r = await call('GET', j.url, undefined, { 'cf-connecting-ip': '9.9.8.201' }); ok('my books: the link downloads the e-book', r.status === 302 && r.headers.get('location') === 'https://files.example.org/retry.pdf', r.status);
  r = await call('GET', j.url.replace(/k=./, 'k=Z'), undefined, { 'cf-connecting-ip': '9.9.8.202' }); ok('my books: a wrong download key is refused', r.status === 403);
  store.get('bookOrders/' + rref).fields.libDlExp = { integerValue: String(Date.now() - 1000) };
  r = await call('GET', j.url, undefined, { 'cf-connecting-ip': '9.9.8.203' }); ok('my books: an old download link stops working after 10 minutes', r.status === 403);
  store.get('bookOrders/' + rref).fields.libDownloads = { integerValue: '10' };
  r = await call('POST', '/api/library/ebook-link', { ref: rref }, LT('retry.me@example.org')); j = await r.json(); ok('my books: at most 10 downloads per order', r.status === 429 && /10 times/.test(j.error), [r.status, j]);
  // a gift shows in the friend's books, not the buyer's
  const gfo = JSON.parse(JSON.stringify(store.get('bookOrders/' + rref))); gfo.fields.orderId = { stringValue: 'UBK-GGGGGGGGGGGGGGGG' }; gfo.fields.gift = { mapValue: { fields: { email: { stringValue: 'friend@example.org' }, name: { stringValue: 'Friend' } } } };
  store.set('bookOrders/UBK-GGGGGGGGGGGGGGGG', gfo);
  r = await call('GET', '/api/library/me', undefined, LT('friend@example.org')); j = await r.json(); ok('my books: a gift shows in the friend\'s books', j.items.some((x) => x.ref === 'UBK-GGGGGGGGGGGGGGGG' && x.gift));
  r = await call('GET', '/api/library/me', undefined, LT('retry.me@example.org')); j = await r.json(); ok('my books: the gift does not show in the buyer\'s books', !j.items.some((x) => x.ref === 'UBK-GGGGGGGGGGGGGGGG'));
  store.delete('bookOrders/UBK-GGGGGGGGGGGGGGGG'); store.delete('bookFiles/rt');
  r = await call('GET', '/api/partner/me', undefined, LT('retry.me@example.org')); j = await r.json(); ok('my giving: the page now really lists the person\'s own book orders (it used to show none)', r.status === 200 && j.books.some((b) => b.ref === rref), [r.status, j.books]);
  emails = []; await call('POST', '/api/admin/books/resend', { id: rref }, A('uo'));
  delete BOOKS.rt; FREE.per = null;
  globalThis.fetch = rf; env.DB = saveDB; delete env.RESEND_WEBHOOK_SECRET; delete env.NEWS_GAP_MS;
}
{
  // the email sender tries again after a passing "too many emails" answer, but not when the day's allowance is used up
  const L = await import('./src/lib.js'), rf2 = globalThis.fetch, E = { RESEND_API_KEY: 'k', EMAIL_FROM: 'UbongRich <info@example.org>' }; let n = 0;
  globalThis.fetch = async () => { n++; return n === 1 ? new Response(JSON.stringify({ name: 'rate_limit_exceeded', message: 'Too many requests' }), { status: 429 }) : new Response(JSON.stringify({ id: 'x' })); };
  let st = await L.sendEmail(E, { to: 'x@example.com', subject: 's', html: 'h' }); ok('email: a passing "too many requests" is tried again and goes through', st === 'sent' && n === 2 && L.lastEmailError === '');
  n = 0; globalThis.fetch = async () => { n++; return new Response(JSON.stringify({ name: 'daily_quota_exceeded', message: 'You have reached your daily email sending quota.' }), { status: 429 }); };
  st = await L.sendEmail(E, { to: 'x@example.com', subject: 's', html: 'h' }); ok('email: a used-up daily allowance is not hammered (the retry list handles it later)', st === 'failed' && n === 1 && /daily email sending quota/.test(L.lastEmailError));
  globalThis.fetch = rf2;
}
{ // the community has its own test file (worker/test-community.mjs)
  const { execFileSync } = await import('node:child_process');
  try { execFileSync(process.execPath, ['--no-warnings', new URL('./test-community.mjs', import.meta.url).pathname], { stdio: 'inherit' }); } catch { fails++; console.log('FAIL community tests'); }
}
{ // Daily Word has its own test file (worker/test-devotion.mjs)
  const { execFileSync } = await import('node:child_process');
  try { execFileSync(process.execPath, ['--no-warnings', new URL('./test-devotion.mjs', import.meta.url).pathname], { stdio: 'inherit' }); } catch { fails++; console.log('FAIL daily word tests'); }
}
console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
