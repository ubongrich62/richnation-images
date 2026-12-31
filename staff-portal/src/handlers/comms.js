// Chat (direct, department groups, company channel), announcements, tickets, suggestions, feedback.
import { checkSpam } from '../guard.js';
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
       (SELECT CASE WHEN x.deleted_at IS NOT NULL THEN 'Message deleted' WHEN x.voice_ms IS NOT NULL THEN 'Voice message' WHEN x.body = '' AND x.file_id IS NOT NULL THEN 'Photo or file' ELSE x.body END FROM messages x WHERE x.conversation_id = c.id ORDER BY x.id DESC LIMIT 1) AS last_body,
       (SELECT CASE WHEN x.as_company = 1 THEN 0 ELSE x.sender_id END FROM messages x WHERE x.conversation_id = c.id ORDER BY x.id DESC LIMIT 1) AS last_sender_id,
       (SELECT s.photo_file_id FROM conversation_members o JOIN staff s ON s.id = o.staff_id WHERE c.kind = 'direct' AND o.conversation_id = c.id AND o.staff_id != ? LIMIT 1) AS other_photo,
       (SELECT s.full_name FROM conversation_members o JOIN staff s ON s.id = o.staff_id WHERE c.kind = 'direct' AND o.conversation_id = c.id AND o.staff_id != ? LIMIT 1) AS other_name,
       (SELECT o.staff_id FROM conversation_members o WHERE c.kind = 'direct' AND o.conversation_id = c.id AND o.staff_id != ? LIMIT 1) AS other_id
     FROM conversations c JOIN conversation_members m ON m.conversation_id = c.id
     WHERE m.staff_id = ? ORDER BY c.kind = 'company' DESC, c.kind = 'general' DESC, c.last_message_at DESC NULLS LAST LIMIT 200`
  ).bind(ctx.user.id, ctx.user.id, ctx.user.id, ctx.user.id, ctx.user.id).all();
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

const MSG_COLUMNS = `m.id, m.sender_id, CASE WHEN m.deleted_at IS NULL THEN m.body ELSE '' END AS body,
    CASE WHEN m.deleted_at IS NULL THEN m.file_id END AS file_id, m.reply_to_id, m.deleted_at, m.created_at, m.edited_at, m.voice_ms,
    CASE WHEN m.deleted_at IS NULL THEN m.original_body END AS original_body,
    m.as_company, CASE WHEN m.as_company = 1 THEN 'RichNation Global Ltd' ELSE s.full_name END AS sender_name,
    CASE WHEN m.as_company = 1 THEN NULL ELSE s.photo_file_id END AS sender_photo, f.filename, f.mime,
    r.sender_id AS reply_sender_id, CASE WHEN r.as_company = 1 THEN 'RichNation Global Ltd' ELSE rs.full_name END AS reply_sender_name,
    CASE WHEN r.deleted_at IS NOT NULL THEN 'Message deleted' WHEN r.voice_ms IS NOT NULL THEN 'Voice message' WHEN r.body = '' THEN 'Photo or file' ELSE substr(r.body, 1, 160) END AS reply_body`;
const MSG_FROM = `FROM messages m JOIN staff s ON s.id = m.sender_id LEFT JOIN files f ON f.id = m.file_id AND m.deleted_at IS NULL
    LEFT JOIN messages r ON r.id = m.reply_to_id LEFT JOIN staff rs ON rs.id = r.sender_id`;

// Every photo and file of a message, in order: the first is messages.file_id, the rest are in message_files.
export async function withFiles(env, items) {
  const live = items.filter((m) => !m.deleted_at);
  const ids = live.map((m) => m.id);
  const by = new Map();
  if (ids.length) {
    const { results } = await env.DB.prepare(
      `SELECT x.message_id, f.id, f.filename, f.mime FROM message_files x JOIN files f ON f.id = x.file_id
       WHERE x.message_id IN (${ids.map(() => '?').join(',')}) ORDER BY x.message_id, x.position`
    ).bind(...ids).all();
    for (const r of results) {
      if (!by.has(r.message_id)) by.set(r.message_id, []);
      by.get(r.message_id).push({ id: r.id, filename: r.filename, mime: r.mime });
    }
  }
  return items.map((m) => ({ ...m, files: m.deleted_at ? [] : [...(m.file_id ? [{ id: m.file_id, filename: m.filename, mime: m.mime }] : []), ...(by.get(m.id) || [])] }));
}
// Only the Owner and Management see what an edited message said before.
const SEES_ORIGINAL = ['super_admin', 'admin', 'hr', 'finance', 'supervisor'];
const hideOriginal = (user, items) => (SEES_ORIGINAL.includes(user.role) ? items : items.map(({ original_body, ...m }) => m));

async function withReactions(env, items) {
  if (!items.length) return items;
  const ids = items.map((m) => m.id);
  const { results } = await env.DB.prepare(
    `SELECT message_id, reaction, staff_id FROM message_reactions WHERE message_id IN (${ids.map(() => '?').join(',')})`
  ).bind(...ids).all();
  const by = new Map();
  for (const r of results) {
    if (!by.has(r.message_id)) by.set(r.message_id, []);
    by.get(r.message_id).push({ reaction: r.reaction, staff_id: r.staff_id });
  }
  return items.map((m) => ({ ...m, reactions: by.get(m.id) || [] }));
}

async function markRead(env, conv, staffId, maxId) {
  if (maxId <= (conv.last_read_id || 0)) return;
  await env.DB.prepare('UPDATE conversation_members SET last_read_id = ? WHERE conversation_id = ? AND staff_id = ? AND last_read_id < ?').bind(maxId, conv.id, staffId, maxId).run();
  const { results } = await env.DB.prepare('SELECT staff_id FROM conversation_members WHERE conversation_id = ? AND staff_id != ?').bind(conv.id, staffId).all();
  await pushLive(env, results.map((x) => x.staff_id), { type: 'read', conversation_id: conv.id, staff_id: staffId, last_read_id: maxId });
}

export async function listMessages(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const conv = await membership(env, id, ctx.user.id);
  if (!conv) throw notFound();
  const before = int(ctx.query.get('before'), { min: 1, optional: true });
  const after = int(ctx.query.get('after'), { min: 0, optional: true });
  let sql = `SELECT ${MSG_COLUMNS} ${MSG_FROM} WHERE m.conversation_id = ?`;
  const binds = [id];
  if (before) { sql += ' AND m.id < ?'; binds.push(before); }
  if (after !== null) { sql += ' AND m.id > ?'; binds.push(after); }
  sql += after !== null ? ' ORDER BY m.id ASC LIMIT 100' : ' ORDER BY m.id DESC LIMIT 60';
  const { results } = await env.DB.prepare(sql).bind(...binds).all();
  const items = hideOriginal(ctx.user, await withFiles(env, await withReactions(env, after !== null ? results : results.reverse())));
  const maxId = items.length ? items[items.length - 1].id : 0;
  if (!before) await markRead(env, conv, ctx.user.id, maxId);
  const { results: members } = await env.DB.prepare(
    `SELECT s.id, s.full_name, s.position_title, s.photo_file_id, s.last_seen_at, m.last_read_id
     FROM conversation_members m JOIN staff s ON s.id = m.staff_id WHERE m.conversation_id = ? LIMIT 300`
  ).bind(id).all();
  return json({ conversation: { id: conv.id, kind: conv.kind, name: conv.name, admin_only_post: conv.admin_only_post }, items, members, has_more: after === null && results.length === 60 });
}

export async function readConversation(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const conv = await membership(env, id, ctx.user.id);
  if (!conv) throw notFound();
  const b = await readJson(request);
  const last = int(b.last_id, { min: 1, name: 'Message' });
  const ok = await env.DB.prepare('SELECT id FROM messages WHERE id = ? AND conversation_id = ?').bind(last, id).first();
  if (!ok) throw notFound();
  await markRead(env, conv, ctx.user.id, last);
  return json({ ok: true });
}

// "Ada is typing…": nothing is stored, the others just get a short live signal.
export async function typing(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const conv = await membership(env, id, ctx.user.id);
  if (!conv) throw notFound();
  const { results } = await env.DB.prepare('SELECT staff_id FROM conversation_members WHERE conversation_id = ? AND staff_id != ?').bind(id, ctx.user.id).all();
  await pushLive(env, results.map((x) => x.staff_id), { type: 'typing', conversation_id: id, staff_id: ctx.user.id, name: ctx.user.full_name.split(' ')[0] });
  return json({ ok: true });
}

export const REACTIONS = ['like', 'love', 'laugh', 'wow', 'fire', 'clap', 'done', 'star'];

export async function react(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const mid = int(ctx.params.mid, { min: 1 });
  const conv = await membership(env, id, ctx.user.id);
  if (!conv) throw notFound();
  const msg = await env.DB.prepare('SELECT id FROM messages WHERE id = ? AND conversation_id = ? AND deleted_at IS NULL').bind(mid, id).first();
  if (!msg) throw notFound();
  const b = await readJson(request);
  const reaction = b.reaction ? oneOf(b.reaction, REACTIONS, 'Reaction') : null;
  if (reaction) {
    await env.DB.prepare('INSERT INTO message_reactions (message_id, staff_id, reaction) VALUES (?,?,?) ON CONFLICT(message_id, staff_id) DO UPDATE SET reaction = excluded.reaction, created_at = datetime(\'now\')').bind(mid, ctx.user.id, reaction).run();
  } else {
    await env.DB.prepare('DELETE FROM message_reactions WHERE message_id = ? AND staff_id = ?').bind(mid, ctx.user.id).run();
  }
  const [withR] = await withReactions(env, [{ id: mid }]);
  const { results } = await env.DB.prepare('SELECT staff_id FROM conversation_members WHERE conversation_id = ?').bind(id).all();
  await pushLive(env, results.map((x) => x.staff_id), { type: 'reaction', conversation_id: id, message_id: mid, reactions: withR.reactions });
  return json({ ok: true, reactions: withR.reactions });
}

// "Delete for everyone": your own messages, within 24 hours. Management can remove any message.
export async function deleteMessage(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const mid = int(ctx.params.mid, { min: 1 });
  const conv = await membership(env, id, ctx.user.id);
  if (!conv) throw notFound();
  const msg = await env.DB.prepare("SELECT id, sender_id, created_at > datetime('now', '-1 day') AS recent FROM messages WHERE id = ? AND conversation_id = ? AND deleted_at IS NULL").bind(mid, id).first();
  if (!msg) throw notFound();
  const mgmt = ['super_admin', 'admin', 'hr'].includes(ctx.user.role);
  if (!mgmt && (msg.sender_id !== ctx.user.id || !msg.recent)) throw forbidden('You can only delete your own messages, within 24 hours.');
  await env.DB.batch([
    env.DB.prepare("UPDATE messages SET deleted_at = datetime('now'), deleted_by = ? WHERE id = ?").bind(ctx.user.id, mid),
    env.DB.prepare('DELETE FROM message_reactions WHERE message_id = ?').bind(mid),
    auditStmt(env, ctx, 'chat.delete', 'message', mid, msg.sender_id === ctx.user.id ? 'own message' : 'removed by management'),
  ]);
  const { results } = await env.DB.prepare('SELECT staff_id FROM conversation_members WHERE conversation_id = ?').bind(id).all();
  await pushLive(env, results.map((x) => x.staff_id), { type: 'deleted', conversation_id: id, message_id: mid });
  return json({ ok: true });
}

// Edit your own message within 24 hours. The first wording is kept for the Owner and Management, and everyone sees "edited".
export async function editMessage(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const mid = int(ctx.params.mid, { min: 1 });
  const conv = await membership(env, id, ctx.user.id);
  if (!conv) throw notFound();
  const msg = await env.DB.prepare("SELECT id, sender_id, body, file_id, voice_ms, created_at > datetime('now', '-1 day') AS recent FROM messages WHERE id = ? AND conversation_id = ? AND deleted_at IS NULL").bind(mid, id).first();
  if (!msg) throw notFound();
  if (msg.sender_id !== ctx.user.id) throw forbidden('You can only edit your own messages.');
  if (!msg.recent) throw bad('Messages can only be edited within 24 hours of sending.');
  if (msg.voice_ms) throw bad('A voice note cannot be edited. Delete it and record a new one.');
  const b = await readJson(request, 20_000);
  const body = str(b.body, { max: 4000, name: 'Message', trim: false }).trim();
  if (!body && !msg.file_id) throw bad('The message cannot be empty. Delete it instead.');
  if (body === msg.body) return json({ ok: true, unchanged: true });
  await checkSpam(env, ctx, body);
  await env.DB.batch([
    env.DB.prepare("UPDATE messages SET original_body = COALESCE(original_body, body), body = ?, edited_at = datetime('now') WHERE id = ?").bind(body, mid),
    auditStmt(env, ctx, 'chat.edit', 'message', mid, { conversation: id }),
  ]);
  const row = await env.DB.prepare(`SELECT ${MSG_COLUMNS} ${MSG_FROM} WHERE m.id = ?`).bind(mid).first();
  const [full] = await withFiles(env, await withReactions(env, [row]));
  const { results } = await env.DB.prepare('SELECT m.staff_id, s.role FROM conversation_members m JOIN staff s ON s.id = m.staff_id WHERE m.conversation_id = ?').bind(id).all();
  const { original_body, ...plain } = full;
  const seeIds = results.filter((x) => SEES_ORIGINAL.includes(x.role)).map((x) => x.staff_id);
  const otherIds = results.filter((x) => !SEES_ORIGINAL.includes(x.role)).map((x) => x.staff_id);
  if (seeIds.length) await pushLive(env, seeIds, { type: 'edited', conversation_id: id, message: { ...full, conversation_id: id } });
  if (otherIds.length) await pushLive(env, otherIds, { type: 'edited', conversation_id: id, message: { ...plain, conversation_id: id } });
  return json({ ok: true, message: { ...(SEES_ORIGINAL.includes(ctx.user.role) ? full : plain), conversation_id: id } });
}

// Who is online right now (has the portal open) and when the others were last seen.
export async function presence(request, env, ctx) {
  const ids = String(ctx.query.get('ids') || '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 300);
  if (!ids.length) return json({ items: [] });
  const online = await onlineIds(env, ids);
  const { results } = await env.DB.prepare(`SELECT id, last_seen_at FROM staff WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all();
  return json({ items: results.map((r) => ({ id: r.id, online: online.has(r.id), last_seen_at: r.last_seen_at })) });
}

export async function onlineIds(env, ids = null) {
  if (!env.HUB) return new Set();
  try {
    const stub = env.HUB.get(env.HUB.idFromName('hub'));
    const r = await stub.fetch('https://hub/online', { method: 'POST', body: JSON.stringify({ ids }) });
    const d = await r.json();
    return new Set(d.online || []);
  } catch {
    return new Set();
  }
}

export async function sendMessage(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const conv = await membership(env, id, ctx.user.id);
  if (!conv) throw notFound();
  if (conv.admin_only_post && !can(ctx.user, 'announce')) throw forbidden('Only management can post in the company channel.');
  const b = await readJson(request, 20_000);
  const body = str(b.body, { max: 4000, name: 'Message', trim: false }).trim();
  // Up to 10 photos or files in one message (file_ids); file_id alone still works for older apps.
  const rawIds = Array.isArray(b.file_ids) ? b.file_ids : b.file_id ? [b.file_id] : [];
  if (rawIds.length > 10) throw bad('You can send up to 10 files at a time.');
  const fileIds = [...new Set(rawIds.map((x) => int(x, { min: 1, name: 'Attachment' })))];
  const fileId = fileIds[0] || null;
  const replyTo = int(b.reply_to_id, { min: 1, optional: true });
  // A voice note: one recording, up to 5 minutes, with no text.
  const voiceMs = b.voice_ms == null ? null : int(b.voice_ms, { min: 300, max: 5 * 60 * 1000 + 2000, name: 'Voice note length' });
  if (voiceMs && (fileIds.length !== 1 || body)) throw bad('A voice note is sent on its own.');
  if (!body && !fileId) throw bad('Message is empty.');
  await checkSpam(env, ctx, body);
  if (replyTo) {
    const r0 = await env.DB.prepare('SELECT id FROM messages WHERE id = ? AND conversation_id = ?').bind(replyTo, id).first();
    if (!r0) throw bad('The message you are replying to was not found.');
  }
  if (fileIds.length) {
    const { results: own } = await env.DB.prepare(`SELECT id FROM files WHERE owner_id = ? AND purpose = 'chat' AND id IN (${fileIds.map(() => '?').join(',')})`).bind(ctx.user.id, ...fileIds).all();
    if (own.length !== fileIds.length) throw bad('Attachment not found.');
    const { results: audio } = await env.DB.prepare(`SELECT id FROM files WHERE mime LIKE 'audio/%' AND id IN (${fileIds.map(() => '?').join(',')})`).bind(...fileIds).all();
    if (audio.length && !voiceMs) throw bad('Voice notes are recorded with the microphone button.');
    if (voiceMs && !audio.length) throw bad('A voice note must be a recording.');
  }
  const r = await env.DB.prepare('INSERT INTO messages (conversation_id, sender_id, body, file_id, reply_to_id, voice_ms) VALUES (?,?,?,?,?,?)').bind(id, ctx.user.id, body, fileId, replyTo, voiceMs).run();
  const msgId = r.meta.last_row_id;
  await env.DB.batch([
    ...fileIds.slice(1).map((f, i) => env.DB.prepare('INSERT INTO message_files (message_id, file_id, position) VALUES (?,?,?)').bind(msgId, f, i + 1)),
    env.DB.prepare("UPDATE conversations SET last_message_at = datetime('now') WHERE id = ?").bind(id),
    env.DB.prepare('UPDATE conversation_members SET last_read_id = ? WHERE conversation_id = ? AND staff_id = ?').bind(msgId, id, ctx.user.id),
  ]);
  const { results } = await env.DB.prepare('SELECT staff_id FROM conversation_members WHERE conversation_id = ?').bind(id).all();
  const row = await env.DB.prepare(`SELECT ${MSG_COLUMNS} ${MSG_FROM} WHERE m.id = ?`).bind(msgId).first();
  const [withF] = await withFiles(env, [row]);
  const msg = { ...withF, conversation_id: id, reactions: [] };
  await pushLive(env, results.map((x) => x.staff_id), { type: 'message', message: msg });
  const title = conv.kind === 'direct' ? ctx.user.full_name : `${ctx.user.full_name} · ${conv.name || 'Group'}`;
  phonePush(env, results.map((x) => x.staff_id).filter((x) => x !== ctx.user.id), { title, body: voiceMs ? `🎤 Voice message (${Math.floor(Math.round(voiceMs / 1000) / 60)}:${String(Math.round(voiceMs / 1000) % 60).padStart(2, '0')})` : body || (fileIds.length > 1 ? `Sent ${fileIds.length} photos or files` : 'Sent a photo or file'), link: '#/messages/' + id, tag: 'chat-' + id });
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
        `SELECT email, full_name, role FROM staff WHERE status IN ('active','restricted') ${dept ? 'AND department_id = ?' : ''} AND id != ?`
      ).bind(...(dept ? [dept, sender.id] : [sender.id])).all();
      await sendEmails(env, people, (p) => ({
        subject: `Announcement: ${title}`,
        ...brandedEmail(env, { kicker: 'Company announcement', title, body, sender: sender.full_name, senderTitle: sender.position_title, link: '#/announcements', recipientName: p.full_name.split(' ')[0], recipientRole: p.role }),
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

// An automatic post in the all-staff "RichNation General" group (Daily Word, birthdays). It shows as from
// "RichNation Global Ltd" (as_company); the Owner's account is only stored because every message needs a sender.
export async function postToGeneral(env, body) {
  const [conv, owner] = await Promise.all([
    env.DB.prepare("SELECT id FROM conversations WHERE kind = 'general' ORDER BY id LIMIT 1").first(),
    env.DB.prepare("SELECT id FROM staff WHERE role = 'super_admin' AND deleted_at IS NULL ORDER BY id LIMIT 1").first(),
  ]);
  if (!conv || !owner) return null;
  const r = await env.DB.prepare('INSERT INTO messages (conversation_id, sender_id, body, as_company) VALUES (?,?,?,1)').bind(conv.id, owner.id, String(body).slice(0, 4000)).run();
  const msgId = r.meta.last_row_id;
  await env.DB.prepare("UPDATE conversations SET last_message_at = datetime('now') WHERE id = ?").bind(conv.id).run();
  const { results } = await env.DB.prepare('SELECT staff_id FROM conversation_members WHERE conversation_id = ?').bind(conv.id).all();
  const row = await env.DB.prepare(`SELECT ${MSG_COLUMNS} ${MSG_FROM} WHERE m.id = ?`).bind(msgId).first();
  await pushLive(env, results.map((x) => x.staff_id), { type: 'message', message: { ...row, conversation_id: conv.id, reactions: [] } });
  return msgId;
}
