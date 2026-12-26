// Daily Word & Greetings. Automatic Christian messages for every staff member:
//  • 6 am (Nigeria time): Word for today (Tue/Thu/Fri), Monday new week, Wednesday prayer & fasting, Sunday,
//    special days (Christmas, New Year, Good Friday, Easter, Workers' Day, Independence Day), birthdays and
//    work milestones (1 week, every month up to 11 months, every full year).
//  • 6 pm: Friday weekend greeting, Saturday Sunday-reminder, New Year's Eve crossover.
// Each goes to the person's notifications and phone, shows on the dashboard, and broadcast ones are also posted in the
// RichNation General group. Management edit the messages, and the AI writer drafts new ones as suggestions; a
// suggestion nobody has looked at after 3 days can be used automatically (when Management switch that on).
// Bible verses always come from the library, never from the AI, so Scripture is never misquoted.
import { json, readJson, str, int, oneOf, bad, forbidden, notFound, notify, lagosNow, lagosToday, getSettings, audit } from '../lib.js';
import { DEFAULTS, KINDS, GNB_NOTICE } from '../word-content.js';
import { postToGeneral } from './comms.js';
import { pushLive } from '../lib.js';
import { sendPushEach } from '../push.js';
import { runAI } from './assistant.js';

const MANAGERS = ['super_admin', 'admin', 'hr'];
const BROADCAST = ['daily', 'monday', 'wednesday', 'friday', 'saturday', 'sunday', 'christmas', 'newyear_eve', 'newyear', 'good_friday', 'easter', 'workers_day', 'independence'];
const SPECIAL = ['christmas', 'newyear_eve', 'newyear', 'good_friday', 'easter', 'workers_day', 'independence'];
const MILESTONES = ['m1w', 'm1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9', 'm10', 'm11', 'anniversary'];
const AI_KINDS = ['daily', 'monday', 'wednesday', 'friday', 'saturday', 'sunday'];
const SETTING_KEYS = ['enabled', 'daily', 'monday', 'wednesday', 'friday', 'saturday', 'sunday', 'special', 'birthday', 'milestones', 'tell_team', 'post_general', 'ai_suggest', 'ai_auto_use'];
const DEFAULT_SETTINGS = Object.fromEntries(SETTING_KEYS.map((k) => [k, true]));

const first = (name) => String(name || '').split(' ')[0] || 'there';
const need = (ctx) => { if (!MANAGERS.includes(ctx.user.role)) throw forbidden('Only the Owner, Admins and HR manage the Daily Word.'); };

export async function wordSettings(env) {
  const s = await getSettings(env);
  let v = {};
  try { v = JSON.parse(s.word_settings || '{}'); } catch {}
  return { ...DEFAULT_SETTINGS, ...v };
}

// Copies the default messages into the table the first time.
export async function ensureSeed(env) {
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM word_items').first();
  if (n.n > 0) return;
  const stmts = [];
  for (const [kind, items] of Object.entries(DEFAULTS)) for (const x of items) {
    stmts.push(env.DB.prepare("INSERT INTO word_items (kind, ref, verse, title, body, status, source) VALUES (?,?,?,?,?, 'active', 'default')").bind(kind, x.ref || '', x.verse || '', x.title, x.body));
  }
  for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
}

// ---------- dates ----------
function easter(y) { // Gregorian (Anonymous) algorithm
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
const shift = (date, days) => new Date(Date.parse(date + 'T00:00:00Z') + days * 864e5).toISOString().slice(0, 10);
const weekday = (date) => new Date(date + 'T00:00:00Z').getUTCDay();
export function specialFor(date) {
  const md = date.slice(5), e = easter(Number(date.slice(0, 4)));
  if (md === '12-25') return 'christmas';
  if (md === '01-01') return 'newyear';
  if (date === e) return 'easter';
  if (date === shift(e, -2)) return 'good_friday';
  if (md === '05-01') return 'workers_day';
  if (md === '10-01') return 'independence';
  return null;
}
export function morningKind(date) {
  const sp = specialFor(date);
  if (sp) return sp;
  return { 0: 'sunday', 1: 'monday', 2: 'daily', 3: 'wednesday', 4: 'daily', 5: 'daily', 6: null }[weekday(date)];
}
export function eveningKind(date) {
  if (date.slice(5) === '12-31') return 'newyear_eve';
  return { 5: 'friday', 6: 'saturday' }[weekday(date)] || null;
}
const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
// Which milestone (if any) a join date reaches today.
export function milestoneFor(joined, today) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(joined || '')) || joined >= today) return null;
  if (shift(joined, 7) === today) return { kind: 'm1w' };
  const [jy, jm, jd] = joined.split('-').map(Number), [ty, tm, td] = today.split('-').map(Number);
  const months = (ty - jy) * 12 + (tm - jm);
  if (months < 1 || td !== Math.min(jd, daysInMonth(ty, tm))) return null;
  if (months % 12 === 0) return { kind: 'anniversary', years: months / 12 };
  if (months < 12) return { kind: 'm' + months };
  return null;
}

// ---------- choosing and filling a message ----------
async function pick(env, kind, settings) {
  const autoUse = settings.ai_auto_use ? " OR (status = 'suggested' AND created_at <= datetime('now', '-3 days'))" : '';
  const item = await env.DB.prepare(`SELECT * FROM word_items WHERE kind = ? AND (status = 'active'${autoUse}) ORDER BY last_sent_at IS NOT NULL, last_sent_at, id LIMIT 1`).bind(kind).first();
  if (!item) return null;
  await env.DB.prepare("UPDATE word_items SET last_sent_at = datetime('now'), status = CASE WHEN status = 'suggested' THEN 'active' ELSE status END WHERE id = ?").bind(item.id).run();
  return item;
}
export function fill(text, vars) {
  return String(text || '').replace(/\{(name|company|years)\}/g, (_, k) => (vars[k] ?? '')).replace(/(\d+) year\(s\)/g, (_, n) => `${n} year${n === '1' ? '' : 's'}`);
}
function fullBody(item, vars) {
  const body = fill(item.body, vars);
  return item.ref && item.verse ? `${body}\n\n“${item.verse}”\n— ${item.ref} (GNB)` : body;
}
async function staffList(env) {
  const { results } = await env.DB.prepare(`SELECT id, full_name, date_joined, json_extract(profile_data, '$.date_of_birth') AS dob
    FROM staff WHERE status IN ('active','restricted') AND deleted_at IS NULL`).all();
  return results;
}
const companyName = async (env) => { const s = await getSettings(env); return String(s.company_name || 'RichNation Global Ltd').replace(/ Limited$/, ' Ltd'); };

// Sends one broadcast message to everyone, once per slot. Returns what was sent, or null.
export async function broadcast(env, kind, slot, { by = null, force = false } = {}) {
  const settings = await wordSettings(env);
  if (!force) {
    if (!settings.enabled) return null;
    const key = SPECIAL.includes(kind) ? 'special' : kind;
    if (settings[key] === false) return null;
  }
  await ensureSeed(env);
  const claim = await env.DB.prepare("INSERT OR IGNORE INTO word_log (slot, kind, title, body) VALUES (?, ?, '', '')").bind(slot, kind).run();
  if (!claim.meta.changes) return null; // already sent for this slot
  const item = await pick(env, kind, settings);
  if (!item) { await env.DB.prepare('DELETE FROM word_log WHERE slot = ?').bind(slot).run(); return null; }
  const company = await companyName(env);
  const people = await staffList(env);
  // Everyone gets their own name. Saved in a few big batches and sent to phones in one go, so a large team stays
  // well inside Cloudflare's limit on database calls per run (one call per person used to cut the phone part off).
  const msgs = people.map((p) => { const vars = { name: first(p.full_name), company }; return { id: p.id, title: fill(item.title, vars), body: fullBody(item, vars), link: '#/', tag: 'word' }; });
  for (let i = 0; i < msgs.length; i += 50) {
    await env.DB.batch(msgs.slice(i, i + 50).map((m) => env.DB.prepare('INSERT INTO notifications (staff_id, title, body, link) VALUES (?,?,?,?)').bind(m.id, m.title, m.body, m.link)));
  }
  const groupVars = { name: 'everyone', company };
  await pushLive(env, people.map((p) => p.id), { type: 'notification', title: fill(item.title, groupVars), body: fill(item.body, groupVars), link: '#/' });
  const push = await sendPushEach(env, msgs).catch((e) => ({ sent: 0, note: 'Push failed: ' + e?.message }));
  const text = fullBody(item, groupVars);
  if (settings.post_general) await postToGeneral(env, `📖 ${fill(item.title, groupVars)}\n\n${text}`).catch((e) => console.log('word general', e?.message));
  await env.DB.prepare('UPDATE word_log SET item_id = ?, title = ?, body = ?, ref = ?, verse = ?, recipients = ?, source = ?, sent_by = ?, pushed = ?, push_note = ? WHERE slot = ?')
    .bind(item.id, fill(item.title, groupVars), fill(item.body, groupVars), item.ref, item.verse, people.length, item.source, by, push.sent || 0, push.note || null, slot).run();
  return { kind, item_id: item.id, recipients: people.length, phones: push.sent || 0, push_note: push.note || '' };
}

// A personal message (birthday or milestone), at most once. Used by the 6 am job and, as a back-up, when the person
// opens the portal that day.
export async function sendPersonal(env, person, kind, { years = null, today = lagosToday(), tellTeam = true } = {}) {
  const settings = await wordSettings(env);
  if (!settings.enabled || (kind === 'birthday' ? !settings.birthday : !settings.milestones)) return null;
  const year = Number(today.slice(0, 4));
  const ckind = kind === 'birthday' ? 'birthday' : kind === 'anniversary' ? 'anniversary' : 'milestone_' + kind;
  const r = await env.DB.prepare('INSERT OR IGNORE INTO celebrations (staff_id, kind, year) VALUES (?, ?, ?)').bind(person.id, ckind, kind.startsWith('m') ? 0 : year).run();
  if (!r.meta?.changes) return null;
  await ensureSeed(env);
  const item = await pick(env, kind, settings);
  if (!item) return null;
  const company = await companyName(env);
  const vars = { name: first(person.full_name), company, years: years ?? '' };
  const title = fill(item.title, vars), body = fullBody(item, vars);
  await env.DB.prepare('INSERT INTO notifications (staff_id, title, body, link) VALUES (?,?,?,?)').bind(person.id, title, body, '#/').run();
  await pushLive(env, [person.id], { type: 'notification', title, body, link: '#/' });
  const push = await sendPushEach(env, [{ id: person.id, title, body, link: '#/', tag: 'celebration' }]).catch(() => ({ sent: 0 }));
  await env.DB.prepare('INSERT OR IGNORE INTO word_log (slot, kind, item_id, title, body, ref, verse, recipients, source, pushed, push_note) VALUES (?,?,?,?,?,?,?,1,?,?,?)')
    .bind(`${kind}:${person.id}:${today}`, kind, item.id, title, fill(item.body, vars), item.ref, item.verse, item.source, push.sent || 0, push.note || null).run();
  if (kind === 'birthday' && tellTeam && settings.tell_team) {
    const others = (await staffList(env)).filter((x) => x.id !== person.id).map((x) => x.id);
    const t = `Today is ${person.full_name}’s birthday 🎂`, bd = `Celebrate ${first(person.full_name)} today! Send a birthday wish and a prayer in Messages.`;
    for (let i = 0; i < others.length; i += 50) await env.DB.batch(others.slice(i, i + 50).map((id) => env.DB.prepare('INSERT INTO notifications (staff_id, title, body, link) VALUES (?,?,?,?)').bind(id, t, bd, '#/messages')));
    await pushLive(env, others, { type: 'notification', title: t, body: bd, link: '#/messages' });
    await sendPushEach(env, others.map((id) => ({ id, title: t, body: bd, link: '#/messages', tag: 'celebration' }))).catch(() => {});
    if (settings.post_general) await postToGeneral(env, `🎂 Happy birthday, ${person.full_name}!\n\nThe whole ${company} family celebrates you today. May God bless your new year with favour, good health and joy.\n\nEveryone, please join us to wish ${first(person.full_name)} a happy birthday! 🎉`).catch(() => {});
  }
  return { kind, item_id: item.id };
}

// ---------- AI suggestions ----------
async function aiWrite(env, kind, company) {
  if (!env.AI) return null;
  const verse = await env.DB.prepare("SELECT ref, verse FROM word_items WHERE ref != '' AND verse != '' AND status = 'active' AND kind IN ('daily', ?) ORDER BY RANDOM() LIMIT 1").bind(kind).first();
  if (!verse) return null;
  const what = { daily: 'a one- or two-sentence morning encouragement for work', monday: 'a Monday "happy new week" message with a short prayer committing the week to God', wednesday: 'a Wednesday midweek reminder about prayer life and fasting', friday: 'a Friday evening weekend greeting thanking God for the week', saturday: 'a Saturday evening reminder about church tomorrow: the meaning of Sunday and how to behave in God’s house (punctual, decent dress, phone silent, attentive, worship, give cheerfully, greet others)', sunday: 'a Sunday morning greeting encouraging worship' }[kind];
  const system = `You write short, warm, inspiring Christian messages for staff of ${company}, a Nigerian company built on faith in God. Use simple, clear English. Never quote or invent Bible verses yourself: a verse is added separately. Never mention money or politics. Use {name} for the staff member's first name.
Reply in exactly this format and nothing else:
TITLE: (at most 60 characters, may end with one emoji)
MESSAGE: (2 to 5 short sentences)`;
  const out = await runAI(env, [{ role: 'system', content: system }, { role: 'user', content: `Write ${what}. It goes with this verse: ${verse.ref} — "${verse.verse}"` }], 400);
  if (!out) return null;
  // Read the reply loosely: the small AI model does not always keep to the format.
  const clean = out.replace(/\*\*/g, '').replace(/\r/g, '');
  let title = (clean.match(/TITLE:\s*(.+)/i) || [])[1] || '';
  let body = (clean.match(/MESSAGE:\s*([\s\S]+)/i) || [])[1] || '';
  if (!title || !body) {
    const lines = clean.split('\n').map((x) => x.trim()).filter(Boolean);
    title = title || lines[0] || ''; body = body || lines.slice(1).join('\n');
  }
  title = title.replace(/^["“]|["”]$/g, '').trim().slice(0, 80);
  body = body.replace(/^["“]|["”]$/g, '').trim().slice(0, 900);
  if (title.length < 4 || body.length < 20 || /https?:|www\.|<|>/i.test(title + body)) return null;
  return { title, body, ref: verse.ref, verse: verse.verse };
}
async function saveSuggestion(env, kind, s) {
  const r = await env.DB.prepare("INSERT INTO word_items (kind, ref, verse, title, body, status, source) VALUES (?,?,?,?,?, 'suggested', 'ai')").bind(kind, s.ref, s.verse, s.title, s.body).run();
  return r.meta.last_row_id;
}
// Once a week the AI drafts new suggestions so the library stays fresh, even when nobody has time.
async function weeklySuggestions(env, settings) {
  if (!settings.ai_suggest || !env.AI) return 0;
  const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM word_items WHERE source = 'ai' AND created_at > datetime('now', '-7 days')").first();
  if (recent.n > 0) return 0;
  const company = await companyName(env);
  let made = 0;
  for (const kind of ['monday', 'wednesday', 'saturday']) {
    const s = await aiWrite(env, kind, company);
    if (s) { await saveSuggestion(env, kind, s); made++; }
  }
  if (made) {
    const { results } = await env.DB.prepare(`SELECT id FROM staff WHERE role IN ('super_admin','admin','hr') AND status = 'active' AND deleted_at IS NULL`).all();
    await notify(env, results.map((x) => x.id), 'New Daily Word suggestions', `The system wrote ${made} new message suggestion(s). Please check and approve them${settings.ai_auto_use ? '; if nobody does, they are used automatically after 3 days' : ''}.`, '#/admin/word?tab=suggested').catch(() => {});
  }
  return made;
}

// ---------- the 6 am and 6 pm jobs ----------
export async function morningJob(env, today = lagosToday()) {
  const settings = await wordSettings(env);
  if (!settings.enabled) return { skipped: true };
  await ensureSeed(env);
  const out = { broadcast: null, personal: [] };
  const kind = morningKind(today);
  if (kind) out.broadcast = await broadcast(env, kind, `morning:${today}`);
  for (const p of await staffList(env)) {
    const md = String(p.dob || '').slice(5);
    const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(p.dob || '')) && (md === today.slice(5) || (md === '02-29' && !isLeap(Number(today.slice(0, 4))) && today.slice(5) === '02-28'))) {
      if (await sendPersonal(env, p, 'birthday', { today })) out.personal.push({ id: p.id, kind: 'birthday' });
    }
    const m = milestoneFor(p.date_joined, today);
    if (m && (await sendPersonal(env, p, m.kind, { years: m.years, today }))) out.personal.push({ id: p.id, kind: m.kind });
  }
  await weeklySuggestions(env, settings).catch((e) => console.log('word suggestions', e?.message));
  return out;
}
export async function eveningJob(env, today = lagosToday()) {
  const kind = eveningKind(today);
  return kind ? { broadcast: await broadcast(env, kind, `evening:${today}`) } : { broadcast: null };
}

// ---------- API ----------
// GET /api/word/today: the latest broadcast message for the dashboard card (today's, or the most recent one).
export async function today(request, env, ctx) {
  const row = await env.DB.prepare("SELECT kind, title, body, ref, verse, created_at FROM word_log WHERE recipients > 0 AND kind IN (" + BROADCAST.map(() => '?').join(',') + ") AND title != '' ORDER BY id DESC LIMIT 1").bind(...BROADCAST).first();
  if (!row) return json({ word: null });
  return json({ word: { ...row, title: row.title.replace(/everyone/g, first(ctx.user.full_name)), body: row.body.replace(/\beveryone\b/g, first(ctx.user.full_name)) }, notice: GNB_NOTICE });
}

export async function adminOverview(request, env, ctx) {
  need(ctx);
  await ensureSeed(env);
  const url = new URL(request.url);
  const kind = url.searchParams.get('kind') || '';
  const status = url.searchParams.get('status') || '';
  const where = [], binds = [];
  if (kind && KINDS[kind]) { where.push('kind = ?'); binds.push(kind); }
  if (['active', 'off', 'suggested'].includes(status)) { where.push('status = ?'); binds.push(status); }
  const [items, counts, log, settings] = await Promise.all([
    env.DB.prepare(`SELECT id, kind, ref, verse, title, body, status, source, last_sent_at, created_at FROM word_items ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY kind, id LIMIT 400`).bind(...binds).all(),
    env.DB.prepare('SELECT status, COUNT(*) AS n FROM word_items GROUP BY status').all(),
    env.DB.prepare('SELECT w.slot, w.kind, w.title, w.recipients, w.pushed, w.push_note, w.source, w.created_at, s.full_name AS sent_by_name FROM word_log w LEFT JOIN staff s ON s.id = w.sent_by WHERE w.title != \'\' ORDER BY w.id DESC LIMIT 40').all(),
    wordSettings(env),
  ]);
  return json({ items: items.results, counts: Object.fromEntries(counts.results.map((r) => [r.status, r.n])), log: log.results, settings, kinds: KINDS, ai: !!env.AI, notice: GNB_NOTICE,
    next: { morning: morningKind(lagosToday()), evening: eveningKind(lagosToday()), tomorrow: morningKind(shift(lagosToday(), 1)) } });
}

function readItem(b) {
  const kind = oneOf(b.kind, Object.keys(KINDS), 'Type');
  const title = str(b.title, { min: 3, max: 120, name: 'Title' });
  const body = str(b.body, { min: 10, max: 2000, name: 'Message', trim: false }).trim();
  const ref = str(b.ref, { max: 60, name: 'Bible reference' });
  const verse = str(b.verse, { max: 800, name: 'Verse', trim: false }).trim();
  if ((ref && !verse) || (!ref && verse)) throw bad('Give both the Bible reference and the verse, or neither.');
  return { kind, title, body, ref, verse };
}
export async function addItem(request, env, ctx) {
  need(ctx);
  const x = readItem(await readJson(request));
  const r = await env.DB.prepare("INSERT INTO word_items (kind, ref, verse, title, body, status, source, created_by) VALUES (?,?,?,?,?, 'active', 'custom', ?)").bind(x.kind, x.ref, x.verse, x.title, x.body, ctx.user.id).run();
  await audit(env, ctx, 'word.add', 'word_item', r.meta.last_row_id, { kind: x.kind });
  return json({ ok: true, id: r.meta.last_row_id });
}
export async function updateItem(request, env, ctx) {
  need(ctx);
  const id = int(ctx.params.id, { min: 1 });
  const b = await readJson(request);
  const cur = await env.DB.prepare('SELECT * FROM word_items WHERE id = ?').bind(id).first();
  if (!cur) throw notFound('Message not found.');
  if (b.status !== undefined && Object.keys(b).length === 1) {
    const status = oneOf(b.status, ['active', 'off'], 'Status');
    await env.DB.prepare("UPDATE word_items SET status = ?, updated_at = datetime('now') WHERE id = ?").bind(status, id).run();
    await audit(env, ctx, status === 'active' && cur.status === 'suggested' ? 'word.approve' : 'word.status', 'word_item', id, { status });
    return json({ ok: true });
  }
  const x = readItem({ ...cur, ...b });
  const status = b.status ? oneOf(b.status, ['active', 'off'], 'Status') : cur.status === 'suggested' ? 'active' : cur.status;
  await env.DB.prepare("UPDATE word_items SET kind = ?, ref = ?, verse = ?, title = ?, body = ?, status = ?, updated_at = datetime('now') WHERE id = ?").bind(x.kind, x.ref, x.verse, x.title, x.body, status, id).run();
  await audit(env, ctx, 'word.edit', 'word_item', id, {});
  return json({ ok: true });
}
export async function deleteItem(request, env, ctx) {
  need(ctx);
  const id = int(ctx.params.id, { min: 1 });
  const r = await env.DB.prepare('DELETE FROM word_items WHERE id = ?').bind(id).run();
  if (!r.meta.changes) throw notFound('Message not found.');
  await audit(env, ctx, 'word.delete', 'word_item', id, {});
  return json({ ok: true });
}
export async function saveSettings(request, env, ctx) {
  need(ctx);
  const b = await readJson(request);
  const cur = await wordSettings(env);
  for (const k of SETTING_KEYS) if (typeof b[k] === 'boolean') cur[k] = b[k];
  await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('word_settings', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(cur)).run();
  await audit(env, ctx, 'word.settings', 'settings', 0, cur);
  return json({ ok: true, settings: cur });
}
// POST /api/admin/word/send { kind } — send a message to everyone now (for example on a special occasion).
export async function sendNow(request, env, ctx) {
  need(ctx);
  const b = await readJson(request);
  const kind = oneOf(b.kind, BROADCAST, 'Type');
  const r = await broadcast(env, kind, `manual:${kind}:${Date.now()}`, { by: ctx.user.id, force: true });
  if (!r) throw bad('There is no switched-on message of that type to send. Add or switch one on first.');
  await audit(env, ctx, 'word.send', 'word_item', r.item_id, { kind, recipients: r.recipients });
  return json({ ok: true, ...r });
}
// POST /api/admin/word/suggest { kind } — the AI writes a new suggestion for Management to check.
export async function suggestNow(request, env, ctx) {
  need(ctx);
  const b = await readJson(request);
  const kind = oneOf(b.kind, AI_KINDS, 'Type');
  if (!env.AI) throw bad('The AI writer is not available right now. You can still write a message yourself.');
  const s = await aiWrite(env, kind, await companyName(env));
  if (!s) {
    const err = await env.DB.prepare("SELECT value FROM settings WHERE key = 'ai_last_error'").first();
    const recent = err && Date.now() - Date.parse(err.value.slice(0, 24)) < 60_000;
    throw bad(recent ? `The AI service did not answer (${err.value.slice(25, 200)}). You can write a message yourself with “Add message”.` : 'The AI wrote something unclear. Please press the button again.');
  }
  const id = await saveSuggestion(env, kind, s);
  return json({ ok: true, id, ...s });
}

// POST /api/admin/word/run { slot: 'morning'|'evening' } — Owner only: run today's automatic job now (if it has not
// already run). On local test servers a date can be given, to check special days.
export async function runNowRoute(request, env, ctx) {
  if (ctx.user.role !== 'super_admin') throw forbidden('Only the Owner can run this.');
  const b = await readJson(request);
  const slot = oneOf(b.slot, ['morning', 'evening'], 'Slot');
  const local = env.DEV_AUTH_BYPASS === 'true' && ['localhost', '127.0.0.1'].includes(new URL(request.url).hostname);
  const date = local && /^\d{4}-\d{2}-\d{2}$/.test(String(b.date || '')) ? b.date : lagosToday();
  return json({ ok: true, date, ...(slot === 'morning' ? await morningJob(env, date) : await eveningJob(env, date)) });
}
