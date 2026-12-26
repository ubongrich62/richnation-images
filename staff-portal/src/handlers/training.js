// Training and onboarding documents. Management (HR) publish them for everyone or one department;
// staff read each one and confirm "I have read and understood it". Management see who has not read it yet.
import { json, readJson, str, int, bad, notFound, need, auditStmt, audit, notify } from '../lib.js';
import { sanitizeHtml } from '../sanitize.js';

// Which documents apply to this person (everyone, or their department).
const FOR_ME = 't.archived = 0 AND (t.department_id IS NULL OR t.department_id = ?)';

export async function myTrainings(request, env, ctx) {
  const { results } = await env.DB.prepare(
    `SELECT t.id, t.title, t.summary, t.required, t.file_id, t.updated_at, t.created_at, r.read_at FROM trainings t
     LEFT JOIN training_reads r ON r.training_id = t.id AND r.staff_id = ? WHERE ${FOR_ME} ORDER BY (r.read_at IS NULL) DESC, t.id DESC`
  ).bind(ctx.user.id, ctx.user.department_id ?? -1).all();
  return json({ items: results, to_read: results.filter((t) => t.required && !t.read_at).length });
}

export async function myTraining(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const t = await env.DB.prepare(`SELECT t.*, r.read_at FROM trainings t LEFT JOIN training_reads r ON r.training_id = t.id AND r.staff_id = ? WHERE t.id = ? AND ${FOR_ME}`)
    .bind(ctx.user.id, id, ctx.user.department_id ?? -1).first();
  if (!t) throw notFound('This document is not available.');
  return json({ training: t });
}

export async function confirmTraining(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const t = await env.DB.prepare(`SELECT t.id, t.title FROM trainings t WHERE t.id = ? AND ${FOR_ME}`).bind(id, ctx.user.department_id ?? -1).first();
  if (!t) throw notFound('This document is not available.');
  await env.DB.batch([
    env.DB.prepare('INSERT OR IGNORE INTO training_reads (training_id, staff_id) VALUES (?, ?)').bind(id, ctx.user.id),
    auditStmt(env, ctx, 'training.read', 'training', id, t.title.slice(0, 100)),
  ]);
  return json({ ok: true });
}

// ---------- management ----------
async function audienceIds(env, departmentId) {
  const { results } = await env.DB.prepare(`SELECT id FROM staff WHERE status IN ('active','restricted') AND deleted_at IS NULL ${departmentId ? 'AND department_id = ?' : ''}`)
    .bind(...(departmentId ? [departmentId] : [])).all();
  return results.map((r) => r.id);
}

export async function listTrainings(request, env, ctx) {
  need(ctx.user, 'managePolicies');
  const { results } = await env.DB.prepare(
    `SELECT t.*, d.name AS department_name, (SELECT COUNT(*) FROM training_reads r JOIN staff s ON s.id = r.staff_id WHERE r.training_id = t.id AND s.status IN ('active','restricted')) AS read_count,
       (SELECT COUNT(*) FROM staff s WHERE s.status IN ('active','restricted') AND s.deleted_at IS NULL AND (t.department_id IS NULL OR s.department_id = t.department_id)) AS audience_count
     FROM trainings t LEFT JOIN departments d ON d.id = t.department_id ORDER BY t.archived, t.id DESC LIMIT 300`
  ).all();
  return json({ items: results });
}

async function readBody(env, b) {
  const title = str(b.title, { min: 3, max: 150, name: 'Title' });
  const summary = str(b.summary, { max: 400, name: 'Short summary' });
  const content = await sanitizeHtml(String(b.content_html || ''), 200_000);
  const fileId = b.file_id ? int(b.file_id, { min: 1, name: 'Attached file' }) : null;
  if (fileId && !(await env.DB.prepare("SELECT 1 FROM files WHERE id = ? AND purpose = 'training'").bind(fileId).first())) throw bad('The attached file was not found. Upload it again.');
  if (!fileId && content.replace(/<[^>]*>/g, '').trim().length < 20) throw bad('Write the training content, or attach a file (PDF, Word or PowerPoint).');
  const dep = b.department_id ? int(b.department_id, { min: 1, name: 'Department' }) : null;
  if (dep && !(await env.DB.prepare('SELECT 1 FROM departments WHERE id = ?').bind(dep).first())) throw bad('Department not found.');
  return { title, summary, content, fileId, dep, required: b.required === false ? 0 : 1 };
}

export async function createTraining(request, env, ctx) {
  need(ctx.user, 'managePolicies');
  const v = await readBody(env, await readJson(request, 400_000));
  const r = await env.DB.prepare('INSERT INTO trainings (title, summary, content_html, file_id, required, department_id, created_by) VALUES (?,?,?,?,?,?,?)')
    .bind(v.title, v.summary, v.content, v.fileId, v.required, v.dep, ctx.user.id).run();
  const id = r.meta.last_row_id;
  await audit(env, ctx, 'training.create', 'training', id, v.title);
  await notify(env, (await audienceIds(env, v.dep)).filter((x) => x !== ctx.user.id), v.required ? 'New training to read' : 'New training document',
    `${v.title}${v.required ? ' — please read it and confirm.' : ''}`, '#/training/' + id);
  return json({ ok: true, id });
}

export async function updateTraining(request, env, ctx) {
  need(ctx.user, 'managePolicies');
  const id = int(ctx.params.id, { min: 1 });
  const b = await readJson(request, 400_000);
  const t = await env.DB.prepare('SELECT * FROM trainings WHERE id = ?').bind(id).first();
  if (!t) throw notFound();
  if (b.archived !== undefined && Object.keys(b).length === 1) {
    await env.DB.batch([env.DB.prepare("UPDATE trainings SET archived = ?, updated_at = datetime('now') WHERE id = ?").bind(b.archived ? 1 : 0, id),
      auditStmt(env, ctx, b.archived ? 'training.archive' : 'training.restore', 'training', id, t.title)]);
    return json({ ok: true });
  }
  const v = await readBody(env, b);
  const stmts = [env.DB.prepare("UPDATE trainings SET title = ?, summary = ?, content_html = ?, file_id = ?, required = ?, department_id = ?, updated_at = datetime('now') WHERE id = ?")
    .bind(v.title, v.summary, v.content, v.fileId, v.required, v.dep, id), auditStmt(env, ctx, 'training.update', 'training', id, { reread: !!b.reread })];
  // After a big change, everyone can be asked to read it again.
  if (b.reread) stmts.push(env.DB.prepare('DELETE FROM training_reads WHERE training_id = ?').bind(id));
  await env.DB.batch(stmts);
  if (b.reread) await notify(env, await audienceIds(env, v.dep), 'Training updated', `"${v.title}" has changed. Please read it again and confirm.`, '#/training/' + id);
  return json({ ok: true });
}

export async function trainingReaders(request, env, ctx) {
  need(ctx.user, 'managePolicies');
  const id = int(ctx.params.id, { min: 1 });
  const t = await env.DB.prepare('SELECT * FROM trainings WHERE id = ?').bind(id).first();
  if (!t) throw notFound();
  const { results } = await env.DB.prepare(
    `SELECT s.id, s.full_name, s.staff_no, r.read_at FROM staff s LEFT JOIN training_reads r ON r.staff_id = s.id AND r.training_id = ?
     WHERE s.status IN ('active','restricted') AND s.deleted_at IS NULL AND (? IS NULL OR s.department_id = ?) ORDER BY (r.read_at IS NULL) DESC, s.full_name`
  ).bind(id, t.department_id, t.department_id).all();
  return json({ training: t, items: results });
}

export async function remindTraining(request, env, ctx) {
  need(ctx.user, 'managePolicies');
  const id = int(ctx.params.id, { min: 1 });
  const t = await env.DB.prepare('SELECT * FROM trainings WHERE id = ? AND archived = 0').bind(id).first();
  if (!t) throw notFound();
  const { results } = await env.DB.prepare(
    `SELECT s.id FROM staff s WHERE s.status IN ('active','restricted') AND s.deleted_at IS NULL AND (? IS NULL OR s.department_id = ?)
     AND NOT EXISTS (SELECT 1 FROM training_reads r WHERE r.training_id = ? AND r.staff_id = s.id)`
  ).bind(t.department_id, t.department_id, id).all();
  const ids = results.map((r) => r.id).filter((x) => x !== ctx.user.id);
  if (ids.length) await notify(env, ids, 'Reminder: training to read', `Please read "${t.title}" and confirm that you have read it.`, '#/training/' + id);
  await audit(env, ctx, 'training.remind', 'training', id, { count: ids.length });
  return json({ ok: true, reminded: ids.length });
}
