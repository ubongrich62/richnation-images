// Phone notifications (device registration) and messages / instructions from management.
import { json, readJson, str, int, oneOf, bad, forbidden, notFound, need, audit, notify, lagosToday } from '../lib.js';
import { validEndpoint, pushEnabled, sendPush, pushKeysMatch } from '../push.js';
import { emailEnabled, brandedEmail, sendEmails } from '../email.js';

// ---------- devices that receive notifications ----------
export async function pushConfig(request, env) {
  return json({ enabled: pushEnabled(env), public_key: env.VAPID_PUBLIC_KEY || '', email_enabled: emailEnabled(env) });
}

export async function pushSubscribe(request, env, ctx) {
  const b = await readJson(request);
  const endpoint = str(b.endpoint, { min: 10, max: 800, name: 'Endpoint' });
  if (!validEndpoint(endpoint, env)) throw bad('This notification service is not supported.');
  const p256dh = str(b.keys?.p256dh, { min: 80, max: 120, name: 'Key' });
  const auth = str(b.keys?.auth, { min: 16, max: 40, name: 'Key' });
  const device = str(b.device, { max: 80 });
  // A phone gets notifications for each account signed in on it; signing out removes only that account.
  await env.DB.prepare(
    `INSERT INTO push_subscriptions (staff_id, endpoint, p256dh, auth, device) VALUES (?,?,?,?,?)
     ON CONFLICT(endpoint, staff_id) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, device = excluded.device`
  ).bind(ctx.user.id, endpoint, p256dh, auth, device).run();
  return json({ ok: true });
}

export async function pushUnsubscribe(request, env, ctx) {
  const b = await readJson(request);
  const endpoint = str(b.endpoint, { max: 800 });
  if (endpoint) await env.DB.prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND staff_id = ?').bind(endpoint, ctx.user.id).run();
  return json({ ok: true });
}

export async function pushTest(request, env, ctx) {
  const r = await sendPush(env, ctx.user.id, { title: 'Notifications are on', body: 'You will now receive RichNation messages on this device.', link: '#/', tag: 'test' });
  const keys = await pushKeysMatch(env);
  // Say plainly why nothing arrived, so the person (or Management) knows what to do.
  let problem = '';
  if (!keys) problem = 'The portal’s notification key is not set up correctly. Please tell the Owner.';
  else if (!r.devices) problem = 'This phone is not signed up for notifications yet. Close the app, open it again and allow notifications.';
  else if (!r.sent) problem = `The notification service refused the message (${r.results[0]?.status || 'no answer'}). Please tell the Owner.`;
  return json({ ok: true, sent: r.sent, devices: r.devices, problem });
}

// ---------- messages and instructions from management ----------
const ACTIVE = "status IN ('active','restricted','invited')"; // invited staff see it at their first login (and by email at once)

export async function createDirective(request, env, ctx) {
  need(ctx.user, 'announce');
  const b = await readJson(request, 50_000);
  const kind = oneOf(b.kind, ['message', 'instruction'], 'Type');
  const title = str(b.title, { min: 3, max: 150, name: 'Subject' });
  const body = str(b.body, { min: 2, max: 20000, name: 'Message', trim: false }).trim();
  const audience = oneOf(b.audience, ['all', 'department', 'staff'], 'Send to');
  const delivery = oneOf(b.delivery || 'both', ['portal', 'email', 'both'], 'Delivery');
  if (delivery !== 'portal' && !emailEnabled(env)) throw bad('Email is not set up yet. Choose "Portal only", or ask the Super Admin to set up email.');
  const due = b.due_date ? str(b.due_date, { max: 10 }) : null;
  if (due && (!/^\d{4}-\d{2}-\d{2}$/.test(due) || due < lagosToday())) throw bad('Due date must be today or later.');
  let deptId = null;
  let ids = [];
  if (audience === 'all') {
    ids = (await env.DB.prepare(`SELECT id FROM staff WHERE ${ACTIVE}`).all()).results.map((x) => x.id);
  } else if (audience === 'department') {
    deptId = int(b.department_id, { min: 1, name: 'Department' });
    ids = (await env.DB.prepare(`SELECT id FROM staff WHERE ${ACTIVE} AND department_id = ?`).bind(deptId).all()).results.map((x) => x.id);
  } else {
    const wanted = [...new Set((Array.isArray(b.staff_ids) ? b.staff_ids : []).map((x) => int(x, { min: 1 })))].slice(0, 500);
    if (!wanted.length) throw bad('Choose at least one staff member.');
    ids = (await env.DB.prepare(`SELECT id FROM staff WHERE ${ACTIVE} AND id IN (${wanted.map(() => '?').join(',')})`).bind(...wanted).all()).results.map((x) => x.id);
  }
  ids = ids.filter((x) => x !== ctx.user.id);
  if (!ids.length) throw bad('Nobody would receive this message. Check who you are sending it to.');

  const r = await env.DB.prepare('INSERT INTO directives (kind, title, body, audience, department_id, due_date, delivery, created_by) VALUES (?,?,?,?,?,?,?,?)')
    .bind(kind, title, body, audience, deptId, due, delivery, ctx.user.id).run();
  const id = r.meta.last_row_id;
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    await env.DB.batch(chunk.map((sid) => env.DB.prepare('INSERT INTO directive_recipients (directive_id, staff_id) VALUES (?, ?)').bind(id, sid)));
  }
  await audit(env, ctx, 'directive.create', 'directive', id, { kind, audience, delivery, recipients: ids.length });
  const head = kind === 'instruction' ? `Instruction from ${ctx.user.full_name}` : `Message from ${ctx.user.full_name}`;
  // The message is always kept in the portal Inbox (so it is on record and the assistant knows it);
  // "portal" / "both" also pop it up and send a phone notification, "email" / "both" email it.
  if (delivery !== 'email') await notify(env, ids, head, title, '#/inbox/' + id, { tag: 'directive-' + id });
  if (delivery !== 'portal') {
    const job = emailDirective(env, id, ids, { kind, title, body, due, sender: ctx.user });
    if (env.waitUntil) env.waitUntil(job); else await job;
  }
  return json({ ok: true, id, recipients: ids.length, emailing: delivery !== 'portal' });
}

async function emailDirective(env, id, ids, { kind, title, body, due, sender }) {
  const people = [];
  for (let i = 0; i < ids.length; i += 90) {
    const chunk = ids.slice(i, i + 90);
    people.push(...(await env.DB.prepare(`SELECT email, full_name, role FROM staff WHERE id IN (${chunk.map(() => '?').join(',')})`).bind(...chunk).all()).results);
  }
  const n = await sendEmails(env, people, (p) => {
    const m = brandedEmail(env, {
      kicker: kind === 'instruction' ? 'Instruction from management' : 'Message from management',
      title, body, due, sender: sender.full_name, senderTitle: sender.position_title, link: '#/inbox/' + id,
      recipientName: p.full_name.split(' ')[0], recipientRole: p.role, buttonText: kind === 'instruction' ? 'Open and mark as done' : 'Open in the portal',
    });
    return { subject: `${kind === 'instruction' ? '[Action needed] ' : ''}${title}`, ...m };
  });
  await env.DB.prepare('UPDATE directives SET emailed = ? WHERE id = ?').bind(n, id).run();
}

// Correct a sent message or instruction. The person who sent it, or the Owner / an Admin, can edit it. The first wording is
// kept for Management, staff see "edited", and the recipients are told it changed.
export async function editDirective(request, env, ctx) {
  need(ctx.user, 'announce');
  const id = int(ctx.params.id, { min: 1 });
  const d = await env.DB.prepare('SELECT id, kind, title, body, created_by FROM directives WHERE id = ?').bind(id).first();
  if (!d) throw notFound();
  if (d.created_by !== ctx.user.id && !['super_admin', 'admin'].includes(ctx.user.role)) throw forbidden('Only the person who sent it, the Owner or an Admin can edit this message.');
  const b = await readJson(request, 50_000);
  const title = str(b.title, { min: 3, max: 150, name: 'Subject' });
  const body = str(b.body, { min: 2, max: 20000, name: 'Message', trim: false }).trim();
  if (title === d.title && body === d.body) return json({ ok: true, unchanged: true });
  await env.DB.prepare("UPDATE directives SET original_title = COALESCE(original_title, title), original_body = COALESCE(original_body, body), title = ?, body = ?, edited_at = datetime('now') WHERE id = ?").bind(title, body, id).run();
  await audit(env, ctx, 'directive.edit', 'directive', id, { title_changed: title !== d.title });
  const ids = (await env.DB.prepare('SELECT staff_id FROM directive_recipients WHERE directive_id = ?').bind(id).all()).results.map((x) => x.staff_id);
  if (ids.length) await notify(env, ids, `${d.kind === 'instruction' ? 'Instruction' : 'Message'} updated by ${ctx.user.full_name}`, title, '#/inbox/' + id, { tag: 'directive-' + id });
  return json({ ok: true });
}

export async function listDirectivesAdmin(request, env, ctx) {
  need(ctx.user, 'announce');
  const { results } = await env.DB.prepare(
    `SELECT d.*, s.full_name AS author, dep.name AS department_name,
       (SELECT COUNT(*) FROM directive_recipients r WHERE r.directive_id = d.id) AS total,
       (SELECT COUNT(*) FROM directive_recipients r WHERE r.directive_id = d.id AND r.read_at IS NOT NULL) AS read_count,
       (SELECT COUNT(*) FROM directive_recipients r WHERE r.directive_id = d.id AND r.done_at IS NOT NULL) AS done_count
     FROM directives d JOIN staff s ON s.id = d.created_by LEFT JOIN departments dep ON dep.id = d.department_id
     ORDER BY d.id DESC LIMIT 200`
  ).all();
  return json({ items: results });
}

export async function getDirectiveAdmin(request, env, ctx) {
  need(ctx.user, 'announce');
  const id = int(ctx.params.id, { min: 1 });
  const d = await env.DB.prepare('SELECT d.*, s.full_name AS author FROM directives d JOIN staff s ON s.id = d.created_by WHERE d.id = ?').bind(id).first();
  if (!d) throw notFound();
  const { results } = await env.DB.prepare(
    `SELECT r.staff_id, r.read_at, r.done_at, r.note, s.full_name, s.staff_no, s.position_title
     FROM directive_recipients r JOIN staff s ON s.id = r.staff_id WHERE r.directive_id = ? ORDER BY s.full_name`
  ).bind(id).all();
  return json({ directive: d, recipients: results });
}

export async function myDirectives(request, env, ctx) {
  const unread = ctx.query.get('unread') === '1';
  const { results } = await env.DB.prepare(
    `SELECT d.id, d.kind, d.title, d.body, d.due_date, d.created_at, d.edited_at, s.full_name AS author, s.position_title AS author_title,
       r.read_at, r.done_at, r.note
     FROM directive_recipients r JOIN directives d ON d.id = r.directive_id JOIN staff s ON s.id = d.created_by
     WHERE r.staff_id = ? ${unread ? 'AND r.read_at IS NULL' : ''}
     ORDER BY d.id DESC LIMIT ${unread ? 10 : 200}`
  ).bind(ctx.user.id).all();
  return json({ items: results });
}

async function myRow(env, id, staffId) {
  const r = await env.DB.prepare(
    'SELECT r.*, d.kind, d.title, d.created_by FROM directive_recipients r JOIN directives d ON d.id = r.directive_id WHERE r.directive_id = ? AND r.staff_id = ?'
  ).bind(id, staffId).first();
  if (!r) throw notFound();
  return r;
}

export async function readDirective(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  await myRow(env, id, ctx.user.id);
  await env.DB.prepare("UPDATE directive_recipients SET read_at = COALESCE(read_at, datetime('now')) WHERE directive_id = ? AND staff_id = ?").bind(id, ctx.user.id).run();
  return json({ ok: true });
}

export async function doneDirective(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const row = await myRow(env, id, ctx.user.id);
  if (row.kind !== 'instruction') throw bad('Only instructions can be marked as done.');
  if (row.done_at) return json({ ok: true });
  const b = await readJson(request);
  const note = str(b.note, { max: 1000, name: 'Note' });
  await env.DB.prepare("UPDATE directive_recipients SET done_at = datetime('now'), read_at = COALESCE(read_at, datetime('now')), note = ? WHERE directive_id = ? AND staff_id = ?")
    .bind(note, id, ctx.user.id).run();
  await notify(env, row.created_by, `${ctx.user.full_name} completed an instruction`, row.title + (note ? ` — “${note.slice(0, 120)}”` : ''), '#/admin/messages/' + id);
  return json({ ok: true });
}

