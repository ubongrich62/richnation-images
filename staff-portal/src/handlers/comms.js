// Chat (direct, department groups, company channel), announcements, tickets, suggestions, feedback.
import {
  json, readJson, str, int, oneOf, bad, forbidden, notFound, need, can, MANAGEMENT, auditStmt, audit,
  notify, pushLive, phonePush, sign, signingSecret, staffIdsWithRoles,
} from '../lib.js';
import { emailEnabled, brandedEmail, sendEmails } from '../email.js';

// ---------- chat ----------
async function membership(env, convId, staffId) {
  return env.DB.prepare(
    'SELECT c.*, m.last_read_id FROM conversations c JOIN conversation_members m ON m.conversation_id = c.id WHERE c.id = ? AND m.staff_id = ?'
  ).bind(convId, staffId).first();
}

export async function listConversations(request, env, ctx) {
  const { results } = await env.DB.prepare(
    `SELECT c.id, c.kind, c.name, c.admin_only_post, c.last_message_at, m.last_read_id,
       (SELECT COUNT(*) FROM messages x WHERE x.conversation_id = c.id AND x.id > m.last_read_id AND x.sender_id != ?) AS unread,
       (SELECT body FROM messages x WHERE x.conversation_id = c.id ORDER BY x.id DESC LIMIT 1) AS last_body,
       (SELECT s.full_name FROM conversation_members o JOIN staff s ON s.id = o.staff_id WHERE c.kind = 'direct' AND o.conversation_id = c.id AND o.staff_id != ? LIMIT 1) AS other_name,
       (SELECT o.staff_id FROM conversation_members o WHERE c.kind = 'direct' AND o.conversation_id = c.id AND o.staff_id != ? LIMIT 1) AS other_id
     FROM conversations c JOIN conversation_members m ON m.conversation_id = c.id
     WHERE m.staff_id = ? ORDER BY c.kind = 'company' DESC, c.last_message_at DESC NULLS LAST LIMIT 200`
  ).bind(ctx.user.id, ctx.user.id, ctx.user.id, ctx.user.id).all();
  return json({ items: results.map((c) => ({ ...c, title: c.kind === 'direct' ? c.other_name || 'Direct chat' : c.name, last_body: (c.last_body || '').slice(0, 80) })) });
}

export async function openDirect(request, env, ctx) {
  const b = await readJson(request);
  const other = int(b.staff_id, { min: 1, name: 'Staff' });
  if (other === ctx.user.id) throw bad('You cannot chat with yourself.');
  const o = await env.DB.prepare("SELECT id FROM staff WHERE id = ? AND status IN ('active','restricted')").bind(other).first();
  if (!o) throw notFound('Staff not found.');
  const key = [ctx.user.id, other].sort((a, b) => a - b).join(':');
  let c = await env.DB.prepare('SELECT id FROM conversations WHERE direct_key = ?').bind(key).first();
  if (!c) {
    await env.DB.prepare("INSERT OR IGNORE INTO conversations (kind, direct_key) VALUES ('direct', ?)").bind(key).run();
    c = await env.DB.prepare('SELECT id FROM conversations WHERE direct_key = ?').bind(key).first();
    await env.DB.batch([
      env.DB.prepare('INSERT OR IGNORE INTO conversation_members (conversation_id, staff_id) VALUES (?, ?)').bind(c.id, ctx.user.id),
      env.DB.prepare('INSERT OR IGNORE INTO conversation_members (conversation_id, staff_id) VALUES (?, ?)').bind(c.id, other),
    ]);
  }
  return json({ id: c.id });
}

export async function listMessages(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const conv = await membership(env, id, ctx.user.id);
  if (!conv) throw notFound();
  const before = int(ctx.query.get('before'), { min: 1, optional: true });
  const after = int(ctx.query.get('after'), { min: 0, optional: true });
  let sql = `SELECT m.id, m.sender_id, m.body, m.file_id, m.created_at, s.full_name AS sender_name, f.filename, f.mime
    FROM messages m JOIN staff s ON s.id = m.sender_id LEFT JOIN files f ON f.id = m.file_id WHERE m.conversation_id = ?`;
  const binds = [id];
  if (before) { sql += ' AND m.id < ?'; binds.push(before); }
  if (after !== null) { sql += ' AND m.id > ?'; binds.push(after); }
  sql += after !== null ? ' ORDER BY m.id ASC LIMIT 100' : ' ORDER BY m.id DESC LIMIT 50';
  const { results } = await env.DB.prepare(sql).bind(...binds).all();
  const items = after !== null ? results : results.reverse();
  const maxId = items.length ? items[items.length - 1].id : 0;
  if (maxId > (conv.last_read_id || 0)) {
    await env.DB.prepare('UPDATE conversation_members SET last_read_id = ? WHERE conversation_id = ? AND staff_id = ? AND last_read_id < ?').bind(maxId, id, ctx.user.id, maxId).run();
  }
  const { results: members } = await env.DB.prepare(
    'SELECT s.id, s.full_name, s.position_title FROM conversation_members m JOIN staff s ON s.id = m.staff_id WHERE m.conversation_id = ? LIMIT 300'
  ).bind(id).all();
  return json({ conversation: { id: conv.id, kind: conv.kind, name: conv.name, admin_only_post: conv.admin_only_post }, items, members });
}

export async function sendMessage(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const conv = await membership(env, id, ctx.user.id);
  if (!conv) throw notFound();
  if (conv.admin_only_post && !can(ctx.user, 'announce')) throw forbidden('Only management can post in the company channel.');
  const b = await readJson(request, 20_000);
  const body = str(b.body, { max: 4000, name: 'Message', trim: false }).trim();
  const fileId = int(b.file_id, { min: 1, optional: true });
  if (!body && !fileId) throw bad('Message is empty.');
  if (fileId) {
    const f = await env.DB.prepare("SELECT id FROM files WHERE id = ? AND owner_id = ? AND purpose = 'chat'").bind(fileId, ctx.user.id).first();
    if (!f) throw bad('Attachment not found.');
  }
  const r = await env.DB.prepare('INSERT INTO messages (conversation_id, sender_id, body, file_id) VALUES (?,?,?,?)').bind(id, ctx.user.id, body, fileId).run();
  const msgId = r.meta.last_row_id;
  await env.DB.batch([
    env.DB.prepare("UPDATE conversations SET last_message_at = datetime('now') WHERE id = ?").bind(id),
    env.DB.prepare('UPDATE conversation_members SET last_read_id = ? WHERE conversation_id = ? AND staff_id = ?').bind(msgId, id, ctx.user.id),
  ]);
  const { results } = await env.DB.prepare('SELECT staff_id FROM conversation_members WHERE conversation_id = ?').bind(id).all();
  const msg = { id: msgId, conversation_id: id, sender_id: ctx.user.id, sender_name: ctx.user.full_name, body, file_id: fileId, created_at: new Date().toISOString().slice(0, 19).replace('T', ' ') };
  await pushLive(env, results.map((x) => x.staff_id), { type: 'message', message: msg });
  const title = conv.kind === 'direct' ? ctx.user.full_name : `${ctx.user.full_name} · ${conv.name || 'Group'}`;
  phonePush(env, results.map((x) => x.staff_id).filter((x) => x !== ctx.user.id), { title, body: body || 'Sent an attachment', link: '#/messages/' + id, tag: 'chat-' + id });
  return json({ ok: true, message: msg });
}

// Short-lived ticket so the browser can open a WebSocket (browsers cannot send auth headers on WebSockets).
export async function chatTicket(request, env, ctx) {
  const exp = Math.floor(Date.now() / 1000) + 60;
  const data = `${ctx.user.id}.${exp}`;
  return json({ ticket: `${data}.${await sign(signingSecret(env), 'ws:' + data)}` });
}

export async function unreadCount(request, env, ctx) {
  const r = await env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM messages x JOIN conversation_members m ON m.conversation_id = x.conversation_id
              WHERE m.staff_id = ? AND x.id > m.last_read_id AND x.sender_id != ?) AS messages,
            (SELECT COUNT(*) FROM notifications WHERE staff_id = ? AND is_read = 0) AS notifications`
  ).bind(ctx.user.id, ctx.user.id, ctx.user.id).first();
  return json(r);
}

// ---------- announcements ----------
export async function listAnnouncements(request, env, ctx) {
  const all = can(ctx.user, 'announce');
  const { results } = await env.DB.prepare(
    `SELECT a.*, s.full_name AS author, d.name AS department_name, (r.staff_id IS NOT NULL) AS is_read,
       ${all ? '(SELECT COUNT(*) FROM announcement_reads x WHERE x.announcement_id = a.id)' : 'NULL'} AS read_count
     FROM announcements a JOIN staff s ON s.id = a.created_by LEFT JOIN departments d ON d.id = a.department_id
     LEFT JOIN announcement_reads r ON r.announcement_id = a.id AND r.staff_id = ?
     WHERE ? OR a.department_id IS NULL OR a.department_id = ? ORDER BY a.id DESC LIMIT 100`
  ).bind(ctx.user.id, all ? 1 : 0, ctx.user.department_id ?? -1).all();
  return json({ items: results });
}

export async function createAnnouncement(request, env, ctx) {
  need(ctx.user, 'announce');
  const b = await readJson(request, 50_000);
  const title = str(b.title, { min: 3, max: 200, name: 'Title' });
  const body = str(b.body, { min: 5, max: 10_000, name: 'Message' });
  const dept = int(b.department_id, { min: 1, optional: true });
  const r = await env.DB.prepare('INSERT INTO announcements (title, body, department_id, created_by) VALUES (?,?,?,?)').bind(title, body, dept, ctx.user.id).run();
  await audit(env, ctx, 'announcement.create', 'announcement', r.meta.last_row_id, title);
  const q = dept ? "SELECT id FROM staff WHERE status IN ('active','restricted') AND department_id = ?" : "SELECT id FROM staff WHERE status IN ('active','restricted')";
  const { results } = await (dept ? env.DB.prepare(q).bind(dept) : env.DB.prepare(q)).all();
  const ids = results.map((x) => x.id).filter((x) => x !== ctx.user.id);
  await notify(env, ids, 'New announcement', title, '#/announcements', { tag: 'announcement' });
  if (b.send_email) {
    if (!emailEnabled(env)) throw bad('The announcement was posted, but email is not set up yet, so no emails were sent.');
    const sender = ctx.user;
    const job = (async () => {
      const { results: people } = await env.DB.prepare(
        `SELECT email, full_name FROM staff WHERE status IN ('active','restricted') ${dept ? 'AND department_id = ?' : ''} AND id != ?`
      ).bind(...(dept ? [dept, sender.id] : [sender.id])).all();
      await sendEmails(env, people, (p) => ({
        subject: `Announcement: ${title}`,
        ...brandedEmail(env, { kicker: 'Company announcement', title, body, sender: sender.full_name, senderTitle: sender.position_title, link: '#/announcements', recipientName: p.full_name.split(' ')[0] }),
      }));
    })();
    if (env.waitUntil) env.waitUntil(job); else await job;
  }
  return json({ ok: true });
}

export async function readAnnouncement(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  await env.DB.prepare('INSERT OR IGNORE INTO announcement_reads (announcement_id, staff_id) VALUES (?, ?)').bind(id, ctx.user.id).run();
  return json({ ok: true });
}

// ---------- tickets ----------
const TICKET_CATEGORIES = ['IT / Portal', 'Salary / Wallet', 'HR', 'Complaint', 'Request', 'Other'];

export async function listTickets(request, env, ctx) {
  const wantAll = ctx.query.get('all') === '1';
  const all = wantAll && can(ctx.user, 'manageTickets');
  // Finance handles Salary / Wallet tickets only.
  const wallet = wantAll && !all && can(ctx.user, 'approvePayments');
  const { results } = await env.DB.prepare(
    `SELECT t.*, s.full_name, (SELECT COUNT(*) FROM ticket_replies r WHERE r.ticket_id = t.id) AS replies FROM tickets t JOIN staff s ON s.id = t.staff_id
     WHERE ? OR t.staff_id = ? OR (? AND t.category = 'Salary / Wallet') ORDER BY t.status = 'resolved', t.updated_at DESC LIMIT 200`
  ).bind(all ? 1 : 0, ctx.user.id, wallet ? 1 : 0).all();
  return json({ items: results, categories: TICKET_CATEGORIES });
}

export async function createTicket(request, env, ctx) {
  const b = await readJson(request, 20_000);
  const category = oneOf(b.category, TICKET_CATEGORIES, 'Category');
  const subject = str(b.subject, { min: 3, max: 200, name: 'Subject' });
  const body = str(b.body, { min: 5, max: 5000, name: 'Details' });
  const r = await env.DB.prepare('INSERT INTO tickets (staff_id, category, subject) VALUES (?,?,?)').bind(ctx.user.id, category, subject).run();
  const id = r.meta.last_row_id;
  await env.DB.prepare('INSERT INTO ticket_replies (ticket_id, staff_id, body) VALUES (?,?,?)').bind(id, ctx.user.id, body).run();
  const roles = category === 'Salary / Wallet' ? ['finance', 'super_admin'] : ['hr', 'admin', 'super_admin'];
  await notify(env, (await staffIdsWithRoles(env, roles)).filter((x) => x !== ctx.user.id), 'New support ticket', `${category}: ${subject}`, '#/support/' + id);
  return json({ ok: true, id });
}

export async function getTicket(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const t = await env.DB.prepare('SELECT t.*, s.full_name FROM tickets t JOIN staff s ON s.id = t.staff_id WHERE t.id = ?').bind(id).first();
  if (!t || (t.staff_id !== ctx.user.id && !can(ctx.user, 'manageTickets') && !(t.category === 'Salary / Wallet' && can(ctx.user, 'approvePayments')))) throw notFound();
  const { results } = await env.DB.prepare(
    'SELECT r.id, r.body, r.created_at, r.staff_id, s.full_name, s.role FROM ticket_replies r JOIN staff s ON s.id = r.staff_id WHERE r.ticket_id = ? ORDER BY r.id'
  ).bind(id).all();
  return json({ ticket: t, replies: results });
}

export async function replyTicket(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const t = await env.DB.prepare('SELECT * FROM tickets WHERE id = ?').bind(id).first();
  const staffSide = t && t.staff_id === ctx.user.id;
  const mgmtSide = t && (can(ctx.user, 'manageTickets') || (t.category === 'Salary / Wallet' && can(ctx.user, 'approvePayments')));
  if (!t || (!staffSide && !mgmtSide)) throw notFound();
  const b = await readJson(request, 20_000);
  const body = str(b.body, { max: 5000, name: 'Reply' });
  const status = b.status ? oneOf(b.status, ['open', 'in_progress', 'resolved'], 'Status') : null;
  if (status && !mgmtSide && status !== 'resolved') throw forbidden();
  const stmts = [];
  if (body) stmts.push(env.DB.prepare('INSERT INTO ticket_replies (ticket_id, staff_id, body) VALUES (?,?,?)').bind(id, ctx.user.id, body));
  stmts.push(env.DB.prepare("UPDATE tickets SET status = COALESCE(?, CASE WHEN status = 'resolved' AND ? THEN 'open' ELSE status END), updated_at = datetime('now') WHERE id = ?").bind(status, staffSide ? 1 : 0, id));
  await env.DB.batch(stmts);
  if (!staffSide) await notify(env, t.staff_id, 'Support reply', `Update on: ${t.subject}`, '#/support/' + id);
  return json({ ok: true });
}

// ---------- anonymous suggestions (no staff id is ever stored) ----------
export async function createSuggestion(request, env, ctx) {
  const b = await readJson(request, 20_000);
  const category = oneOf(b.category, ['Suggestion', 'Complaint', 'Report wrongdoing', 'Other'], 'Category');
  const body = str(b.body, { min: 10, max: 5000, name: 'Message' });
  await env.DB.prepare('INSERT INTO suggestions (category, body) VALUES (?, ?)').bind(category, body).run();
  // Deliberately NOT written to the audit log, to protect anonymity.
  return json({ ok: true });
}

export async function listSuggestions(request, env, ctx) {
  if (!['super_admin', 'admin'].includes(ctx.user.role)) throw forbidden();
  const { results } = await env.DB.prepare('SELECT * FROM suggestions ORDER BY id DESC LIMIT 300').all();
  return json({ items: results });
}

export async function updateSuggestion(request, env, ctx) {
  if (!['super_admin', 'admin'].includes(ctx.user.role)) throw forbidden();
  const b = await readJson(request);
  await env.DB.prepare('UPDATE suggestions SET status = ? WHERE id = ?').bind(oneOf(b.status, ['new', 'reviewed', 'actioned'], 'Status'), int(ctx.params.id, { min: 1 })).run();
  return json({ ok: true });
}

// ---------- feedback / reviews ----------
export async function createFeedback(request, env, ctx) {
  const b = await readJson(request, 20_000);
  await env.DB.prepare('INSERT INTO feedback (staff_id, topic, rating, body) VALUES (?,?,?,?)').bind(
    ctx.user.id, oneOf(b.topic, ['company', 'management', 'process', 'portal'], 'Topic'),
    int(b.rating, { min: 1, max: 5, name: 'Rating' }), str(b.body, { min: 5, max: 5000, name: 'Review' })
  ).run();
  return json({ ok: true });
}

export async function listFeedback(request, env, ctx) {
  if (!MANAGEMENT.includes(ctx.user.role) || ctx.user.role === 'supervisor') throw forbidden();
  const { results } = await env.DB.prepare(
    'SELECT f.*, s.full_name FROM feedback f JOIN staff s ON s.id = f.staff_id ORDER BY f.id DESC LIMIT 300'
  ).all();
  return json({ items: results });
}
