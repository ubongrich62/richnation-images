// Chat monitor (Management app): only the Owner can read every chat, including private chats between staff and
// messages that were deleted, and can delete a message for good. The Owner must confirm their password first
// (valid for 10 minutes). Opening a chat here does not mark it as read, and staff are not shown it was opened.
import { json, int, str, forbidden, notFound, auditStmt, audit, pushLive } from '../lib.js';
import { requirePin } from './security.js';
import { requireRecentLogin } from '../auth.js';

export const CHAT_MONITORS = ['super_admin'];
const need = (ctx) => {
  if (!CHAT_MONITORS.includes(ctx.user.role)) throw forbidden('Only the Owner can open Chat monitor.');
  requireRecentLogin(ctx, 600);
};

export async function listChats(request, env, ctx) {
  need(ctx);
  const kind = ctx.query.get('kind') || 'direct';
  const q = str(ctx.query.get('q'), { max: 60 }).toLowerCase();
  const where = kind === 'deleted' ? "EXISTS (SELECT 1 FROM messages d WHERE d.conversation_id = c.id AND d.deleted_at IS NOT NULL AND d.purged_at IS NULL)"
    : kind === 'groups' ? "c.kind IN ('general','company','group')" : "c.kind = 'direct'";
  const { results } = await env.DB.prepare(
    `SELECT c.id, c.kind, c.name, c.last_message_at,
       (SELECT group_concat(s.full_name, ' & ') FROM conversation_members m JOIN staff s ON s.id = m.staff_id WHERE m.conversation_id = c.id AND c.kind = 'direct') AS people,
       (SELECT COUNT(*) FROM conversation_members m WHERE m.conversation_id = c.id) AS members,
       (SELECT COUNT(*) FROM messages x WHERE x.conversation_id = c.id) AS messages,
       (SELECT COUNT(*) FROM messages x WHERE x.conversation_id = c.id AND x.deleted_at IS NOT NULL AND x.purged_at IS NULL) AS deleted,
       (SELECT CASE WHEN x.purged_at IS NOT NULL THEN 'Deleted for good' WHEN x.body = '' AND x.file_id IS NOT NULL THEN 'Photo or file' ELSE substr(x.body, 1, 90) END FROM messages x WHERE x.conversation_id = c.id ORDER BY x.id DESC LIMIT 1) AS last_body
     FROM conversations c WHERE ${where} AND EXISTS (SELECT 1 FROM messages y WHERE y.conversation_id = c.id)
     ORDER BY c.last_message_at DESC NULLS LAST LIMIT 300`).all();
  const items = results.map((c) => ({ ...c, title: c.kind === 'direct' ? (c.people || 'Private chat') : c.name }))
    .filter((c) => !q || c.title.toLowerCase().includes(q));
  return json({ items });
}

export async function readChat(request, env, ctx) {
  need(ctx);
  const id = int(ctx.params.id, { min: 1 });
  const before = int(ctx.query.get('before'), { min: 1, optional: true });
  const c = await env.DB.prepare('SELECT id, kind, name FROM conversations WHERE id = ?').bind(id).first();
  if (!c) throw notFound();
  const { results: people } = await env.DB.prepare('SELECT s.id, s.full_name, s.position_title, s.photo_file_id FROM conversation_members m JOIN staff s ON s.id = m.staff_id WHERE m.conversation_id = ? ORDER BY s.full_name LIMIT 500').bind(id).all();
  const { results } = await env.DB.prepare(
    `SELECT m.id, m.sender_id, s.full_name AS sender_name, s.photo_file_id AS sender_photo, m.body, m.file_id, f.filename, f.mime, m.created_at, m.edited_at, m.original_body, m.voice_ms,
       m.deleted_at, d.full_name AS deleted_by_name, m.deleted_by = m.sender_id AS deleted_by_sender, m.purged_at, p.full_name AS purged_by_name
     FROM messages m JOIN staff s ON s.id = m.sender_id LEFT JOIN files f ON f.id = m.file_id
       LEFT JOIN staff d ON d.id = m.deleted_by LEFT JOIN staff p ON p.id = m.purged_by
     WHERE m.conversation_id = ? ${before ? 'AND m.id < ?' : ''} ORDER BY m.id DESC LIMIT 150`).bind(...(before ? [id, before] : [id])).all();
  if (!before) await audit(env, ctx, 'chat.monitor_open', 'conversation', id, c.kind === 'direct' ? 'private chat' : c.name);
  const title = c.kind === 'direct' ? people.map((p) => p.full_name).join(' & ') : c.name;
  return json({ conversation: { id: c.id, kind: c.kind, title }, people: c.kind === 'direct' ? people : people.length, items: (await withMonitorFiles(env, results)).reverse(), has_more: results.length === 150 });
}

// The monitor also sees the files of deleted messages, so it lists every attachment whatever the message state.
async function withMonitorFiles(env, items) {
  const ids = items.map((m) => m.id);
  if (!ids.length) return items;
  const { results } = await env.DB.prepare(`SELECT x.message_id, f.id, f.filename, f.mime FROM message_files x JOIN files f ON f.id = x.file_id WHERE x.message_id IN (${ids.map(() => '?').join(',')}) ORDER BY x.position`).bind(...ids).all();
  return items.map((m) => ({ ...m, files: [...(m.file_id ? [{ id: m.file_id, filename: m.filename, mime: m.mime }] : []), ...results.filter((r) => r.message_id === m.id).map(({ message_id, ...f }) => f)] }));
}

// Delete for good: the text and any photo or file are wiped and cannot be brought back. Needs the PIN.
export async function purgeMessage(request, env, ctx) {
  need(ctx);
  await requirePin(env, ctx, request);
  const id = int(ctx.params.id, { min: 1 });
  const mid = int(ctx.params.mid, { min: 1 });
  const m = await env.DB.prepare('SELECT m.id, m.sender_id, m.file_id, f.r2_key FROM messages m LEFT JOIN files f ON f.id = m.file_id WHERE m.id = ? AND m.conversation_id = ? AND m.purged_at IS NULL').bind(mid, id).first();
  if (!m) throw notFound('This message was not found, or it was already deleted for good.');
  const { results: extra } = await env.DB.prepare('SELECT f.id, f.r2_key FROM message_files x JOIN files f ON f.id = x.file_id WHERE x.message_id = ?').bind(mid).all();
  await env.DB.batch([
    env.DB.prepare("UPDATE messages SET body = '', file_id = NULL, deleted_at = COALESCE(deleted_at, datetime('now')), deleted_by = COALESCE(deleted_by, ?), purged_at = datetime('now'), purged_by = ? WHERE id = ?").bind(ctx.user.id, ctx.user.id, mid),
    env.DB.prepare('DELETE FROM message_reactions WHERE message_id = ?').bind(mid),
    env.DB.prepare('DELETE FROM message_files WHERE message_id = ?').bind(mid),
    ...extra.map((f) => env.DB.prepare('DELETE FROM files WHERE id = ? AND NOT EXISTS (SELECT 1 FROM messages WHERE file_id = ?) AND NOT EXISTS (SELECT 1 FROM message_files WHERE file_id = ?)').bind(f.id, f.id, f.id)),
    ...(m.file_id ? [env.DB.prepare('DELETE FROM files WHERE id = ? AND NOT EXISTS (SELECT 1 FROM messages WHERE file_id = ? AND id != ?)').bind(m.file_id, m.file_id, mid)] : []),
    auditStmt(env, ctx, 'chat.purge', 'message', mid, { conversation: id, sender: m.sender_id, had_file: !!m.file_id, files: (m.file_id ? 1 : 0) + extra.length }),
  ]);
  for (const key of [m.r2_key, ...extra.map((f) => f.r2_key)].filter(Boolean)) {
    const still = await env.DB.prepare('SELECT 1 FROM files WHERE r2_key = ?').bind(key).first();
    if (!still) await env.FILES.delete(key).catch(() => {});
  }
  const { results } = await env.DB.prepare('SELECT staff_id FROM conversation_members WHERE conversation_id = ?').bind(id).all();
  await pushLive(env, results.map((x) => x.staff_id), { type: 'deleted', conversation_id: id, message_id: mid });
  return json({ ok: true });
}
