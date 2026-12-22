// Reports: draft -> pending -> approved / rejected / returned (for correction).
import {
  json, readJson, str, int, oneOf, bad, forbidden, notFound, need, can, auditStmt, notify,
  getSettings, lagosToday, isoWeek, addDays, parseJsonArray, staffIdsWithRoles, nairaToKobo,
} from '../lib.js';
import { sanitizeHtml } from '../sanitize.js';
import { enterWorkPayment } from './wallet.js';


const TYPES = ['daily', 'weekly', 'monthly', 'yearly'];

function validatePeriod(type, period) {
  const today = lagosToday();
  const re = { daily: /^\d{4}-\d{2}-\d{2}$/, weekly: /^\d{4}-W\d{2}$/, monthly: /^\d{4}-\d{2}$/, yearly: /^\d{4}$/ }[type];
  if (!re.test(period)) throw bad('Report period is invalid.');
  const current = { daily: today, weekly: isoWeek(today), monthly: today.slice(0, 7), yearly: today.slice(0, 4) }[type];
  if (period > current) throw bad('You cannot submit a report for a future period.');
  return period;
}

function weekSunday(period) {
  const [y, w] = period.split('-W').map(Number);
  const jan4 = new Date(Date.UTC(y, 0, 4));
  const day = jan4.getUTCDay() || 7;
  const monday = new Date(jan4);
  monday.setUTCDate(jan4.getUTCDate() - day + 1 + (w - 1) * 7);
  monday.setUTCDate(monday.getUTCDate() + 6);
  return monday.toISOString().slice(0, 10);
}

function deadlineFor(type, period, settings) {
  if (type === 'daily') return period;
  if (type === 'weekly') return weekSunday(period);
  if (type === 'monthly') {
    const [y, m] = period.split('-').map(Number);
    const next = new Date(Date.UTC(y, m, 1));
    const due = Math.min(Math.max(Number(settings.monthly_report_due_day) || 3, 1), 28);
    return addDays(next.toISOString().slice(0, 10), due - 1);
  }
  return `${Number(period) + 1}-01-15`;
}

async function cleanAttachments(env, userId, list) {
  const ids = parseJsonArray(JSON.stringify(list || [])).map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 10);
  if (!ids.length) return '[]';
  const { results } = await env.DB.prepare(
    `SELECT id FROM files WHERE owner_id = ? AND purpose = 'report' AND id IN (${ids.map(() => '?').join(',')})`
  ).bind(userId, ...ids).all();
  return JSON.stringify(results.map((r) => r.id));
}

async function loadReport(env, ctx, id) {
  const r = await env.DB.prepare(
    `SELECT r.*, s.full_name, s.staff_no, s.department_id, s.position_title, d.name AS department_name, rv.full_name AS reviewer_name
     FROM reports r JOIN staff s ON s.id = r.staff_id LEFT JOIN departments d ON d.id = s.department_id
     LEFT JOIN staff rv ON rv.id = r.reviewed_by WHERE r.id = ?`
  ).bind(id).first();
  if (!r) throw notFound('Report not found.');
  const isOwner = r.staff_id === ctx.user.id;
  const isReviewer = can(ctx.user, 'reviewReports') && (ctx.user.role !== 'supervisor' || r.department_id === ctx.user.department_id);
  if (!isOwner && !isReviewer) throw notFound('Report not found.');
  if (!isOwner && r.status === 'draft') throw notFound('Report not found.');
  return { r, isOwner, isReviewer };
}

async function withFiles(env, r) {
  const ids = parseJsonArray(r.attachments);
  let files = [];
  if (ids.length) {
    const { results } = await env.DB.prepare(`SELECT id, filename, mime, size FROM files WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all();
    files = results;
  }
  return { ...r, attachments: ids, files };
}

export async function listMyReports(request, env, ctx) {
  const type = ctx.query.get('type');
  const binds = [ctx.user.id];
  let where = 'staff_id = ?';
  if (type && TYPES.includes(type)) { where += ' AND type = ?'; binds.push(type); }
  const before = int(ctx.query.get('before'), { min: 1, optional: true });
  if (before) { where += ' AND id < ?'; binds.push(before); }
  const { results } = await env.DB.prepare(
    `SELECT id, type, period, title, status, rating, on_time, submitted_at, reviewed_at, updated_at FROM reports WHERE ${where} ORDER BY id DESC LIMIT 50`
  ).bind(...binds).all();
  return json({ items: results });
}

export async function getReport(request, env, ctx) {
  const { r } = await loadReport(env, ctx, int(ctx.params.id, { min: 1 }));
  return json({ report: await withFiles(env, r) });
}

export async function createReport(request, env, ctx) {
  const b = await readJson(request, 500_000);
  const type = oneOf(b.type, TYPES, 'Report type');
  const period = validatePeriod(type, str(b.period, { max: 10, name: 'Period' }));
  const existing = await env.DB.prepare(
    "SELECT id, status FROM reports WHERE staff_id = ? AND type = ? AND period = ? AND status != 'rejected' ORDER BY id DESC LIMIT 1"
  ).bind(ctx.user.id, type, period).first();
  if (existing) {
    throw bad(existing.status === 'draft' || existing.status === 'returned'
      ? 'You already have a draft for this period. Open it from My Reports.'
      : 'You already submitted a report for this period.');
  }
  const html = await sanitizeHtml(str(b.content_html, { max: 200_000, name: 'Report', trim: false }));
  const att = await cleanAttachments(env, ctx.user.id, b.attachments);
  const res = await env.DB.prepare(
    'INSERT INTO reports (staff_id, type, period, title, content_html, attachments) VALUES (?,?,?,?,?,?)'
  ).bind(ctx.user.id, type, period, str(b.title, { max: 200, name: 'Title' }), html, att).run();
  return json({ ok: true, id: res.meta.last_row_id });
}

export async function updateReport(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const { r, isOwner } = await loadReport(env, ctx, id);
  if (!isOwner) throw forbidden();
  if (!['draft', 'returned'].includes(r.status)) throw bad('This report is locked because it has been submitted.');
  const b = await readJson(request, 500_000);
  const html = await sanitizeHtml(str(b.content_html, { max: 200_000, name: 'Report', trim: false }));
  const att = await cleanAttachments(env, ctx.user.id, b.attachments);
  await env.DB.prepare("UPDATE reports SET title = ?, content_html = ?, attachments = ?, updated_at = datetime('now') WHERE id = ? AND status IN ('draft','returned')")
    .bind(str(b.title, { max: 200, name: 'Title' }), html, att, id).run();
  return json({ ok: true, id });
}

export async function deleteDraft(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const { r, isOwner } = await loadReport(env, ctx, id);
  if (!isOwner || r.status !== 'draft') throw bad('Only your own drafts can be deleted.');
  await env.DB.prepare("DELETE FROM reports WHERE id = ? AND status = 'draft'").bind(id).run();
  return json({ ok: true });
}

export async function submitReport(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const { r, isOwner } = await loadReport(env, ctx, id);
  if (!isOwner) throw forbidden();
  if (!['draft', 'returned'].includes(r.status)) throw bad('This report has already been submitted.');
  const text = r.content_html.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim();
  if (text.length < 30) throw bad('Your report is too short. Please fill in the template sections.');
  const settings = await getSettings(env);
  const onTime = r.status === 'returned' ? r.on_time : (lagosToday() <= deadlineFor(r.type, r.period, settings) ? 1 : 0);
  await env.DB.batch([
    env.DB.prepare("UPDATE reports SET status = 'pending', submitted_at = datetime('now'), on_time = ?, updated_at = datetime('now') WHERE id = ?").bind(onTime, id),
    auditStmt(env, ctx, 'report.submit', 'report', id, `${r.type} ${r.period}`),
  ]);
  // Tell the reviewers: supervisors of the same department + management.
  const { results } = await env.DB.prepare(
    "SELECT id FROM staff WHERE status = 'active' AND (role IN ('super_admin','admin') OR (role = 'supervisor' AND department_id = ?)) AND id != ?"
  ).bind(ctx.user.department_id ?? -1, ctx.user.id).all();
  await notify(env, results.map((x) => x.id), 'New report to review', `${ctx.user.full_name} submitted a ${r.type} report (${r.period}).`, '#/admin/reports/' + id);
  return json({ ok: true, on_time: !!onTime });
}

// ---------- management ----------
export async function reviewQueue(request, env, ctx) {
  need(ctx.user, 'reviewReports');
  const q = ctx.query;
  const status = q.get('status') || 'pending';
  const binds = [status];
  let where = 'r.status = ?';
  if (ctx.user.role === 'supervisor') { where += ' AND s.department_id = ?'; binds.push(ctx.user.department_id ?? -1); }
  if (q.get('type') && TYPES.includes(q.get('type'))) { where += ' AND r.type = ?'; binds.push(q.get('type')); }
  if (q.get('department_id')) { where += ' AND s.department_id = ?'; binds.push(Number(q.get('department_id'))); }
  if (q.get('staff_id')) { where += ' AND r.staff_id = ?'; binds.push(Number(q.get('staff_id'))); }
  if (status === 'draft') throw bad('Drafts are private.');
  const { results } = await env.DB.prepare(
    `SELECT r.id, r.type, r.period, r.title, r.status, r.rating, r.on_time, r.submitted_at, r.reviewed_at, s.full_name, s.staff_no, d.name AS department_name
     FROM reports r JOIN staff s ON s.id = r.staff_id LEFT JOIN departments d ON d.id = s.department_id
     WHERE ${where} ORDER BY r.submitted_at ${status === 'pending' ? 'ASC' : 'DESC'} LIMIT 100`
  ).bind(...binds).all();
  return json({ items: results });
}

export async function reviewReport(request, env, ctx) {
  need(ctx.user, 'reviewReports');
  const id = int(ctx.params.id, { min: 1 });
  const { r, isReviewer } = await loadReport(env, ctx, id);
  if (!isReviewer) throw forbidden();
  if (r.staff_id === ctx.user.id) throw forbidden('You cannot review your own report.');
  if (r.status !== 'pending') throw bad('Only pending reports can be reviewed.');
  const b = await readJson(request);
  const decision = oneOf(b.decision, ['approve', 'reject', 'return'], 'Decision');
  const note = str(b.note, { max: 2000, name: 'Note' });
  const rating = decision === 'approve' ? int(b.rating, { min: 1, max: 5, name: 'Rating (1–5 stars)' }) : null;
  if (decision !== 'approve' && note.length < 5) throw bad('Please write a reason for the staff member.');
  const status = { approve: 'approved', reject: 'rejected', return: 'returned' }[decision];
  // Optional: pay the staff member for this work (performance pay). It still needs payment approval.
  const hasPay = decision === 'approve' && b.pay_amount !== undefined && b.pay_amount !== null && String(b.pay_amount).trim() !== '' && Number(b.pay_amount) !== 0;
  const payKobo = hasPay ? nairaToKobo(b.pay_amount, 'Amount to pay') : 0;
  if (hasPay && !can(ctx.user, 'createPayments')) throw forbidden('Only Super Admin, Admin and Finance can add money for a report.');
  await env.DB.batch([
    env.DB.prepare("UPDATE reports SET status = ?, rating = ?, review_note = ?, reviewed_by = ?, reviewed_at = datetime('now') WHERE id = ? AND status = 'pending'")
      .bind(status, rating, note, ctx.user.id, id),
    auditStmt(env, ctx, 'report.' + status, 'report', id, { rating, note: note.slice(0, 200) }),
  ]);
  const msg = { approved: `Your ${r.type} report (${r.period}) was approved${rating ? ` — rated ${rating}/5` : ''}.`, rejected: `Your ${r.type} report (${r.period}) was rejected: ${note}`, returned: `Your ${r.type} report (${r.period}) was returned for correction: ${note}` }[status];
  await notify(env, r.staff_id, 'Report ' + status, msg, '#/reports/' + id);
  let payment_id = null;
  if (payKobo) payment_id = await enterWorkPayment(env, ctx, r.staff_id, payKobo, 'performance', r.period, `${r.type[0].toUpperCase() + r.type.slice(1)} report ${r.period}`, 'report:' + id);
  return json({ ok: true, payment_id });
}

// Staff with no daily report for a day (excluding those on approved leave).
export async function missingReports(request, env, ctx) {
  need(ctx.user, 'reviewReports');
  const day = ctx.query.get('date') || lagosToday();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw bad('Date is invalid.');
  const binds = [day, day, day];
  let deptFilter = '';
  if (ctx.user.role === 'supervisor') { deptFilter = 'AND s.department_id = ?'; binds.push(ctx.user.department_id ?? -1); }
  const { results } = await env.DB.prepare(
    `SELECT s.id, s.full_name, s.staff_no, d.name AS department_name FROM staff s LEFT JOIN departments d ON d.id = s.department_id
     WHERE s.status IN ('active','restricted') AND s.role != 'super_admin'
       AND NOT EXISTS (SELECT 1 FROM reports r WHERE r.staff_id = s.id AND r.type = 'daily' AND r.period = ? AND r.status IN ('pending','approved','returned'))
       AND NOT EXISTS (SELECT 1 FROM leave_requests l WHERE l.staff_id = s.id AND l.status = 'approved' AND l.start_date <= ? AND l.end_date >= ?)
       ${deptFilter} ORDER BY s.full_name`
  ).bind(...binds).all();
  return json({ date: day, items: results });
}

export { deadlineFor, weekSunday };
