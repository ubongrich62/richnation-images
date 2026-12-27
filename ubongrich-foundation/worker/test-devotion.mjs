// Tests for Daily Word (worker/src/devotion.js): run with  node worker/test-devotion.mjs
import { DatabaseSync } from 'node:sqlite';
import { generateKeyPairSync, createSign } from 'node:crypto';
import worker from './src/index.js';
import { easterMd, compose, lagos, defaultWords, defaultVerses } from './src/devotion.js';

const sa = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const idk = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...idk.publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
const b64u = (b) => Buffer.from(b).toString('base64url');
const tok = (uid) => { const h = b64u(JSON.stringify({ alg: 'RS256', kid: 'k1', typ: 'JWT' })), p = b64u(JSON.stringify({ aud: 'p', iss: 'https://securetoken.google.com/p', sub: uid, email: uid + '@example.org', email_verified: true, iat: Math.floor(realNow() / 1000) - 10, exp: Math.floor(realNow() / 1000) + 3000, auth_time: Math.floor(realNow() / 1000) - 10 })); const s = createSign('RSA-SHA256'); s.update(h + '.' + p); return h + '.' + p + '.' + b64u(s.sign(idk.privateKey)); };
const A = (uid) => ({ authorization: 'Bearer ' + tok(uid) });
const ADMINS = { boss1: { role: 'owner' }, view1: { role: 'viewer' } };
const fcm = [], mails = [];
globalThis.fetch = async (url, init = {}) => {
  url = String(url); const R = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json' } });
  if (url.includes('securetoken@system.gserviceaccount.com')) return R({ keys: [jwk] });
  if (url.startsWith('https://oauth2.googleapis.com')) return R({ access_token: 'T', expires_in: 3600 });
  if (url.startsWith('https://fcm.googleapis.com/')) { const b = JSON.parse(init.body); fcm.push(b.message); return b.message.token === 'd'.repeat(80) ? R({ error: { details: [{ errorCode: 'UNREGISTERED' }] } }, 404) : R({ name: 'm' }); }
  if (url.startsWith('https://api.resend.com/')) { mails.push(JSON.parse(init.body)); return R({ id: 'e1', data: [] }); }
  if (url.includes('/documents/admins/')) { const id = url.split('/documents/admins/')[1].split('?')[0]; const a = ADMINS[id]; return a ? R({ name: 'x/admins/' + id, fields: { role: { stringValue: a.role } }, updateTime: '2026-01-01T00:00:00Z' }) : R({}, 404); }
  return R({}, 404);
};
const db = new DatabaseSync(':memory:');
const st = (sql, args = []) => ({ bind: (...a) => st(sql, a), run: async () => { const x = db.prepare(sql).run(...args); return { success: true, meta: { changes: Number(x.changes) } }; }, first: async () => { const r = db.prepare(sql).get(...args); return r ? { ...r } : null; }, all: async () => ({ results: db.prepare(sql).all(...args).map((r) => ({ ...r })) }) });
const DB = { prepare: (sql) => st(sql), batch: async (L) => { const out = []; for (const s of L) out.push(await s.run()); return out; } };
const HUB = { idFromName: () => 'id', get: () => ({ fetch: async () => Response.json({ ok: true, list: [] }) }) };
const env = { FIREBASE_PROJECT_ID: 'p', FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ client_email: 'a@b', private_key: sa.privateKey }), SITE_URL: 'https://site.test', DB, HUB };
const realNow = Date.now.bind(Date); let fake = null; Date.now = () => fake ?? realNow();
const pend = []; const ctx = { waitUntil: (p) => pend.push(p) };
let ip = 1;
const J = async (method, path, body, headers = {}) => { const r = await worker.fetch(new Request('https://site.test' + path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'cf-connecting-ip': '10.1.' + (ip++ % 250) + '.1', ...headers } }), env, ctx); await Promise.all(pend.splice(0)); return [r.status, await r.json().catch(() => ({}))]; };
const at = async (iso) => { fake = Date.parse(iso); await worker.scheduled({}, env, ctx); await Promise.all(pend.splice(0)); fake = null; };
let fails = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && d !== undefined ? ' ' + JSON.stringify(d).slice(0, 400) : '')); if (!c) fails++; };
const topic = () => fcm.filter((m) => m.topic === 'updates');

// ---- the calendar and the words
ok('daily word: Easter dates', easterMd(2026) === '04-05' && easterMd(2027) === '03-28' && easterMd(2025) === '04-20');
const W = defaultWords(), V = defaultVerses();
const mon = compose('morning', lagos(Date.parse('2027-01-04T06:00:00Z')), W, V);
ok('daily word: Monday is the new-week word with a Good News verse and credit', mon.title === 'Happy new week!' && mon.verse && /Good News/.test(mon.credit), mon);
const bd = compose('bday', lagos(Date.parse('2027-01-04T06:00:00Z')), W, V, { name: 'Grace' });
ok('daily word: birthday title uses the first name', bd.title === 'Happy birthday, Grace!', bd.title);
const bd2 = compose('bday', lagos(Date.parse('2027-01-04T06:00:00Z')), W, V, {});
ok('daily word: birthday without a name reads well', bd2.title === 'Happy birthday!', bd2.title);
const mo = compose('months', lagos(Date.parse('2027-01-04T06:00:00Z')), W, V, { n: 'one month' });
ok('daily word: milestone title starts with a capital', mo.title === 'One month with us!', mo.title);
ok('daily word: verse library has under 500 verses (the Good News allowance)', V.length > 60 && V.length < 500, V.length);

// ---- the website card
let [s, j] = await J('GET', '/api/devotion/today');
ok('daily word: website gets today\'s word, verse and credit', s === 200 && j.on && j.word.title && j.word.verse.ref && /American Bible Society/.test(j.credit) && j.personal.bday.texts.length, j);

// ---- a phone signs up for personal messages (on 29 December 2026)
fake = Date.parse('2026-12-29T10:00:00Z');
[s] = await J('POST', '/api/devotion/me', { d: 'bad' }); ok('daily word: a bad phone id is refused', s === 400);
[s, j] = await J('POST', '/api/devotion/me', { d: 'A'.repeat(22), b: '02-31' }); ok('daily word: an impossible birthday is refused', s === 422);
[s] = await J('POST', '/api/devotion/me', { d: 'A'.repeat(22), t: 'a'.repeat(80), b: '01-05', f: Date.parse('2026-12-29T09:00:00Z') });
ok('daily word: a phone saves its token and birthday', s === 200 && db.prepare("SELECT bday, first_day FROM dv_people WHERE id = ?").get('A'.repeat(22)).bday === '01-05');
await J('POST', '/api/devotion/me', { d: 'B'.repeat(22), t: 'd'.repeat(80), b: '01-05' });
await J('POST', '/api/devotion/me', { d: 'C'.repeat(22), t: 'c'.repeat(80), f: Date.parse('2026-12-29T09:00:00Z') });
fake = null;

// ---- the schedule (Nigeria is UTC+1: 06:00 there is 05:00 UTC)
fcm.length = 0;
await at('2027-01-04T04:58:00Z'); ok('daily word: nothing before 06:00 Nigeria time', topic().length === 0);
await at('2027-01-04T05:00:30Z');
ok('daily word: Monday 06:00 sends the new-week word to every phone', topic().length === 1 && topic()[0].notification.title === 'Happy new week!' && topic()[0].data.mid.length === 16, topic());
const post = db.prepare("SELECT text FROM comm_msgs WHERE room = 'daily' ORDER BY id DESC").get();
ok('daily word: it is posted in the Community Daily Word room as the Foundation', post && /Happy new week!/.test(post.text) && /\(GNT\)/.test(post.text) && db.prepare("SELECT name FROM comm_members WHERE id = 'ubf-daily'").get().name === 'UbongRich Foundation');
await at('2027-01-04T05:01:00Z'); ok('daily word: it is sent only once', topic().length === 1);
ok('daily word: history keeps a line', db.prepare("SELECT COUNT(*) AS n FROM dv_log WHERE kind = 'morning'").get().n === 1);

// birthdays at 07:00 (one phone gone: its token is cleared)
fcm.length = 0;
await at('2027-01-05T06:00:10Z');
await at('2027-01-05T06:01:10Z');
const personalB = fcm.filter((m) => m.token);
ok('daily word: birthday wishes go to the phones whose birthday it is', personalB.some((m) => m.token === 'a'.repeat(80) && /birthday/i.test(m.notification.title)), personalB);
ok('daily word: a phone that no longer exists loses its token', db.prepare('SELECT tok FROM dv_people WHERE id = ?').get('B'.repeat(22)).tok === null);
// milestone: first visit 2026-12-29, one week later is 2027-01-05 at 09:00
fcm.length = 0;
await at('2027-01-05T08:00:10Z'); await at('2027-01-05T08:01:10Z');
ok('daily word: one week with us goes to phones that first came a week ago', fcm.filter((m) => m.token === 'c'.repeat(80) && m.notification.title === 'One week with us!').length === 1, fcm.map((m) => m.notification.title));
await at('2027-01-05T08:02:10Z');
ok('daily word: the milestone is not sent twice', fcm.filter((m) => m.token === 'c'.repeat(80) && m.notification.title === 'One week with us!').length === 1);

// Wednesday: the 05:30 prayer reminder replaces the 06:00 morning word
fcm.length = 0;
await at('2027-01-06T04:30:10Z'); await at('2027-01-06T05:00:10Z'); await at('2027-01-06T05:01:10Z');
ok('daily word: Wednesday sends only the prayer and fasting reminder', topic().length === 1 && /prayer and fasting/i.test(topic()[0].notification.title), topic().map((m) => m.notification.title));
// Saturday 18:00 Sunday preparation
fcm.length = 0;
await at('2027-01-09T17:00:10Z'); await at('2027-01-09T17:01:10Z'); await at('2027-01-09T17:02:10Z'); await at('2027-01-09T17:03:10Z');
ok('daily word: Saturday evening sends the Sunday preparation', topic().some((m) => /Sunday/.test(m.notification.title)), topic().map((m) => m.notification.title));
// Christmas replaces the morning word
fcm.length = 0;
await at('2027-12-25T05:00:10Z'); await at('2027-12-25T06:00:10Z');
ok('daily word: Christmas Day sends Merry Christmas instead of the morning word', topic().length === 1 && /Merry Christmas/.test(topic()[0].notification.title), topic().map((m) => m.notification.title));
// late: after an outage a slot more than 3 hours late is skipped
fcm.length = 0;
await at('2027-01-07T10:00:10Z');
ok('daily word: a slot more than 3 hours late is skipped', topic().length === 0);

// ---- admin
[s] = await J('POST', '/api/admin/devotion/info', {}); ok('daily word admin: sign-in required', s === 401);
[s, j] = await J('POST', '/api/admin/devotion/info', {}, A('view1')); ok('daily word admin: a viewer can look', s === 200 && j.week.length === 8 && j.verses.length > 60);
[s] = await J('POST', '/api/admin/devotion/save', { settings: { on: false } }, A('view1')); ok('daily word admin: a viewer cannot change it', s === 403);
const words = j.words; words.morning[1].texts = ['Our own Monday words for the team.'];
[s, j] = await J('POST', '/api/admin/devotion/save', { words }, A('boss1'));
ok('daily word admin: the owner edits the words', s === 200 && j.words.morning[1].texts[0] === 'Our own Monday words for the team.');
[s, j] = await J('POST', '/api/admin/devotion/preview', { kind: 'morning', date: '2027-01-11' }, A('boss1'));
ok('daily word admin: preview uses the edited words', s === 200 && j.msg.text === 'Our own Monday words for the team.', j);
fcm.length = 0;
[s, j] = await J('POST', '/api/admin/devotion/send', { kind: 'weekend', community: false }, A('boss1'));
ok('daily word admin: send now goes to phones and never emails', s === 200 && j.sent.includes('push') && !j.sent.includes('email') && topic().length === 1, j);
[s] = await J('POST', '/api/admin/devotion/save', { settings: { on: false } }, A('boss1'));
fcm.length = 0;
await at('2027-01-11T05:00:10Z');
ok('daily word admin: switched off, nothing is sent', s === 200 && topic().length === 0);

console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
process.exit(fails ? 1 : 0);
