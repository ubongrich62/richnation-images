// Leave & permission, attendance, tasks, performance score, appraisals.
import { placeOf } from './activity.js';
import { enterWorkPayment } from './wallet.js';
import { kpiScore } from './kpis.js';
import { shiftToday } from './rota.js';
import {
  json, readJson, str, int, oneOf, dateStr, bad, forbidden, notFound, need, can, inScope, auditStmt, audit,
  notify, getSettings, lagosToday, lagosNow, weekdaysBetween, staffIdsWithRoles,
  nairaToKobo,
} from '../lib.js';
import { LEAVE_TYPES } from '../seed.js';

// ---------- leave ----------
async function leaveBalances(env, staffId, year) {
  const settings = await getSettings(env);
  const { results } = await env.DB.prepare(
    "SELECT type, SUM(days) AS used FROM leave_requests WHERE staff_id = ? AND status IN ('approved','pending','recommended') AND substr(start_date,1,4) = ? GROUP BY type"
  ).bind(staffId, String(year)).all();
  return LEAVE_TYPES.map(([key, label, sk]) => {
    const allowed = Number(settings[sk]) || 0;
    const used = results.find((r) => r.type === key)?.used || 0;
    return { key, label, allowed, used, left: Math.max(allowed - used, 0) };
  });
}

export async function myLeave(request, env, ctx) {
  const year = lagosToday().slice(0, 4);
  const { results } = await env.DB.prepare(
    `SELECT l.*, c.full_name AS cover_name, d.full_name AS decided_by_name FROM leave_requests l
     LEFT JOIN staff c ON c.id = l.cover_staff_id LEFT JOIN staff d ON d.id = l.decided_by WHERE l.staff_id = ? ORDER BY l.id DESC LIMIT 100`
  ).bind(ctx.user.id).all();
  return json({ items: results, balances: await leaveBalances(env, ctx.user.id, year) });
}

export async function requestLeave(request, env, ctx) {
  if (ctx.user.status === 'restricted') throw forbidden('You cannot make new requests while management reviews your case.');
  const b = await readJson(request);
  const type = oneOf(b.type, LEAVE_TYPES.map((t) => t[0]), 'Leave type');
  const start = dateStr(b.start_date, 'Start date');
  const end = dateStr(b.end_date, 'End date');
  if (end < start) throw bad('End date must be after the start date.');
  if (type !== 'sick' && type !== 'casual' && type !== 'compassionate' && start < lagosToday()) throw bad('Start date cannot be in the past.');
  const days = weekdaysBetween(start, end);
  if (days < 1) throw bad('Your dates do not include any working day.');
  const reason = str(b.reason, { min: 5, max: 2000, name: 'Reason' });
  const cover = int(b.cover_staff_id, { min: 1, optional: true });
  const fileId = int(b.file_id, { min: 1, optional: true });
  if (type === 'sick' && days > 2 && !fileId) throw bad('Please attach a doctor’s note for sick leave longer than 2 days.');
  if (fileId) {
    const f = await env.DB.prepare("SELECT id FROM files WHERE id = ? AND owner_id = ? AND purpose = 'leave'").bind(fileId, ctx.user.id).first();
    if (!f) throw bad('Attachment not found.');
  }
  const balances = await leaveBalances(env, ctx.user.id, start.slice(0, 4));
  const bal = balances.find((x) => x.key === type);
  if (days > bal.left) throw bad(`You only have ${bal.left} ${bal.label.toLowerCase()} day(s) left this year.`);
  if (type === 'annual') {
    const y = await env.DB.prepare(
      "SELECT id FROM reports WHERE staff_id = ? AND type = 'yearly' AND status IN ('pending','approved') AND period IN (?, ?)"
    ).bind(ctx.user.id, start.slice(0, 4), String(Number(start.slice(0, 4)) - 1)).first();
    if (!y) throw bad('Please submit your yearly report before requesting annual leave.');
  }
  const overlap = await env.DB.prepare(
    "SELECT id FROM leave_requests WHERE staff_id = ? AND status IN ('pending','recommended','approved') AND start_date <= ? AND end_date >= ?"
  ).bind(ctx.user.id, end, start).first();
  if (overlap) throw bad('You already have a leave request for these dates.');
  const r = await env.DB.prepare(
    'INSERT INTO leave_requests (staff_id, type, start_date, end_date, days, reason, cover_staff_id, file_id) VALUES (?,?,?,?,?,?,?,?)'
  ).bind(ctx.user.id, type, start, end, days, reason, cover, fileId).run();
  await audit(env, ctx, 'leave.request', 'leave', r.meta.last_row_id, { type, start, end, days });
  const { results } = await env.DB.prepare(
    "SELECT id FROM staff WHERE status = 'active' AND id != ? AND (role IN ('super_admin','admin','hr') OR (role = 'supervisor' AND department_id = ?))"
  ).bind(ctx.user.id, ctx.user.department_id ?? -1).all();
  await notify(env, results.map((x) => x.id), 'Leave request', `${ctx.user.full_name}: ${type} leave, ${start} to ${end} (${days} day(s)).`, '#/admin/leave');
  return json({ ok: true, id: r.meta.last_row_id, days });
}

export async function cancelLeave(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const r = await env.DB.prepare("UPDATE leave_requests SET status = 'cancelled' WHERE id = ? AND staff_id = ? AND status IN ('pending','recommended')").bind(id, ctx.user.id).run();
  if (r.meta.changes !== 1) throw bad('Only pending requests can be cancelled.');
  return json({ ok: true });
}

export async function leaveQueue(request, env, ctx) {
  if (!can(ctx.user, 'manageLeave') && !can(ctx.user, 'recommendLeave')) throw forbidden();
  const status = ctx.query.get('status') || 'open';
  const binds = [];
  let where = status === 'open' ? "l.status IN ('pending','recommended')" : 'l.status = ?';
  if (status !== 'open') binds.push(status);
  if (ctx.user.role === 'supervisor') { where += ' AND s.department_id = ?'; binds.push(ctx.user.department_id ?? -1); }
  const { results } = await env.DB.prepare(
    `SELECT l.*, s.full_name, s.staff_no, d.name AS department_name, c.full_name AS cover_name FROM leave_requests l
     JOIN staff s ON s.id = l.staff_id LEFT JOIN departments d ON d.id = s.department_id LEFT JOIN staff c ON c.id = l.cover_staff_id
     WHERE ${where} ORDER BY l.start_date LIMIT 200`
  ).bind(...binds).all();
  return json({ items: results });
}

export async function leaveCalendar(request, env, ctx) {
  need(ctx.user, 'viewAllStaff');
  const month = ctx.query.get('month') || lagosToday().slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(month)) throw bad('Month is invalid.');
  const { results } = await env.DB.prepare(
    `SELECT l.id, l.type, l.start_date, l.end_date, s.full_name FROM leave_requests l JOIN staff s ON s.id = l.staff_id
     WHERE l.status = 'approved' AND l.start_date <= ? AND l.end_date >= ? ORDER BY l.start_date`
  ).bind(month + '-31', month + '-01').all();
  return json({ month, items: results });
}

export async function decideLeave(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const l = await env.DB.prepare('SELECT l.*, s.department_id, s.full_name FROM leave_requests l JOIN staff s ON s.id = l.staff_id WHERE l.id = ?').bind(id).first();
  if (!l) throw notFound();
  if (l.staff_id === ctx.user.id) throw forbidden('You cannot decide your own leave.');
  const b = await readJson(request);
  const decision = oneOf(b.decision, ['recommend', 'approve', 'reject'], 'Decision');
  const note = str(b.note, { max: 1000 });
  if (decision === 'recommend') {
    if (!can(ctx.user, 'recommendLeave') || l.department_id !== ctx.user.department_id) throw forbidden();
    if (l.status !== 'pending') throw bad('Already handled.');
    await env.DB.batch([
      env.DB.prepare("UPDATE leave_requests SET status = 'recommended', supervisor_note = ? WHERE id = ?").bind(note || 'Recommended', id),
      auditStmt(env, ctx, 'leave.recommend', 'leave', id, note),
    ]);
    await notify(env, await staffIdsWithRoles(env, ['hr', 'admin']), 'Leave recommended', `${l.full_name}'s leave was recommended by their supervisor.`, '#/admin/leave');
    return json({ ok: true });
  }
  need(ctx.user, 'manageLeave');
  if (!['pending', 'recommended'].includes(l.status)) throw bad('Already handled.');
  if (decision === 'reject' && note.length < 5) throw bad('Please give a reason.');
  const status = decision === 'approve' ? 'approved' : 'rejected';
  await env.DB.batch([
    env.DB.prepare("UPDATE leave_requests SET status = ?, decision_note = ?, decided_by = ?, decided_at = datetime('now') WHERE id = ?").bind(status, note, ctx.user.id, id),
    auditStmt(env, ctx, 'leave.' + status, 'leave', id, note),
  ]);
  await notify(env, l.staff_id, `Leave ${status}`, `Your ${l.type} leave (${l.start_date} to ${l.end_date}) was ${status}.${note ? ' ' + note : ''}`, '#/leave');
  return json({ ok: true });
}

// ---------- attendance ----------
// ---------- office location (checked only at clock-in and clock-out; no tracking) ----------
// Stored as one setting: { on, name, lat, lng, radius_m }. Only the distance and "at office"/"away" are
// kept for each clock-in and clock-out, never the staff member's own coordinates.
export async function officeLocation(env) {
  const r = await env.DB.prepare("SELECT value FROM settings WHERE key = 'office_location'").first();
  let o = {};
  try { o = r ? JSON.parse(r.value) : {}; } catch { o = {}; }
  const ready = Number.isFinite(o.lat) && Number.isFinite(o.lng);
  return { on: !!o.on && ready, ready, name: o.name || 'the office', lat: ready ? o.lat : null, lng: ready ? o.lng : null, radius_m: o.radius_m || 150 };
}

// Distance in metres between two points on Earth.
export function metresBetween(lat1, lng1, lat2, lng2) {
  const R = 6371000, rad = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(a))));
}

const LOC_ERRORS = { denied: 'Location permission was not given', unavailable: 'The phone could not find its location', timeout: 'Finding the location took too long', unsupported: 'This device cannot share its location' };
// What to record for this clock-in or clock-out. The phone's accuracy (up to 100 m) counts in the staff
// member's favour, so a weak GPS signal inside the office still reads "At office".
function placeCheck(office, b) {
  if (!office.on) return null;
  const lat = Number(b.lat), lng = Number(b.lng);
  if (b.lat == null || b.lng == null || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return { distance: null, at_office: null, accuracy: null, error: LOC_ERRORS[b.loc_error] || LOC_ERRORS.unavailable };
  }
  const accuracy = Number.isFinite(Number(b.accuracy)) && Number(b.accuracy) > 0 ? Math.min(Math.round(Number(b.accuracy)), 100000) : null;
  const distance = metresBetween(lat, lng, office.lat, office.lng);
  return { distance, accuracy, at_office: distance - Math.min(accuracy || 0, 100) <= office.radius_m ? 1 : 0, error: null };
}
const placeReply = (office, p) => (p ? { checked: true, office: office.name, radius_m: office.radius_m, at_office: p.at_office == null ? null : !!p.at_office, distance_m: p.distance, accuracy_m: p.accuracy, error: p.error } : { checked: false });

export async function getOffice(request, env, ctx) {
  need(ctx.user, 'viewAllStaff');
  return json(await officeLocation(env));
}

export const OFFICE_EDITORS = ['super_admin', 'admin', 'hr'];
export async function saveOffice(request, env, ctx) {
  if (!OFFICE_EDITORS.includes(ctx.user.role)) throw forbidden('Only the Owner, Admin and HR can set the office location.');
  const b = await readJson(request, 2000);
  const on = !!b.on;
  const name = str(b.name || '', { max: 80, name: 'Office name' }) || 'the office';
  const radius = int(b.radius_m, { min: 30, max: 5000, name: 'Distance' });
  let lat = b.lat === '' || b.lat == null ? null : Number(b.lat), lng = b.lng === '' || b.lng == null ? null : Number(b.lng);
  if ((lat == null) !== (lng == null) || (lat != null && (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180))) throw bad('Enter the office location as latitude and longitude, for example 6.4281 and 3.4219, or press "Use my current location" while you are in the office.');
  if (on && lat == null) throw bad('Set the office location first, then turn the check on.');
  if (lat != null) { lat = Math.round(lat * 1e6) / 1e6; lng = Math.round(lng * 1e6) / 1e6; }
  const value = JSON.stringify({ on, name, lat, lng, radius_m: radius });
  await env.DB.batch([
    env.DB.prepare("INSERT INTO settings (key, value) VALUES ('office_location', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(value),
    auditStmt(env, ctx, 'settings.office_location', 'settings', 0, { on, name, radius_m: radius, set: lat != null }),
  ]);
  return json({ ok: true, office: await officeLocation(env) });
}

// POST /api/attendance/note { which: 'in'|'out', note } — a short reason, for example when away from the office.
export async function clockNote(request, env, ctx) {
  const b = await readJson(request, 2000);
  const which = oneOf(b.which, ['in', 'out'], 'Which');
  const note = str(b.note || '', { max: 300, name: 'Note' }) || null;
  const col = which === 'in' ? 'clock_in_note' : 'clock_out_note';
  const r = await env.DB.prepare(`UPDATE attendance SET ${col} = ? WHERE staff_id = ? AND day = ? AND ${which === 'in' ? 'clock_in' : 'clock_out'} IS NOT NULL`).bind(note, ctx.user.id, lagosToday()).run();
  if (r.meta.changes !== 1) throw bad(which === 'in' ? 'Clock in first.' : 'Clock out first.');
  return json({ ok: true });
}

export async function clock(request, env, ctx) {
  const b = await readJson(request, 2000);
  const action = oneOf(b.action, ['in', 'out'], 'Action');
  const today = lagosToday();
  const time = lagosNow().toISOString().slice(11, 16);
  const office = await officeLocation(env);
  const p = placeCheck(office, b);
  if (action === 'in') {
    const settings = await getSettings(env);
    // Someone on the rota today is late against their own shift's start time.
    const shift = await shiftToday(env, ctx.user.id, today);
    const [h, m] = (shift?.start_time || settings.work_start_time || '08:00').split(':').map(Number);
    const [ch, cm] = time.split(':').map(Number);
    const late = ch * 60 + cm > h * 60 + m + (Number(settings.late_after_minutes) || 15) ? 1 : 0;
    const r = await env.DB.prepare('INSERT OR IGNORE INTO attendance (staff_id, day, clock_in, late, clock_in_place, clock_in_distance_m, clock_in_accuracy, clock_in_at_office, clock_in_loc_error) VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(ctx.user.id, today, time, late, placeOf(request), p?.distance ?? null, p?.accuracy ?? null, p?.at_office ?? null, p?.error ?? null).run();
    if (r.meta.changes !== 1) throw bad('You have already clocked in today.');
    return json({ ok: true, time, late: !!late, place: placeReply(office, p) });
  }
  const r = await env.DB.prepare('UPDATE attendance SET clock_out = ?, clock_out_distance_m = ?, clock_out_accuracy = ?, clock_out_at_office = ?, clock_out_loc_error = ? WHERE staff_id = ? AND day = ? AND clock_in IS NOT NULL AND clock_out IS NULL')
    .bind(time, p?.distance ?? null, p?.accuracy ?? null, p?.at_office ?? null, p?.error ?? null, ctx.user.id, today).run();
  if (r.meta.changes !== 1) throw bad('Clock in first, or you have already clocked out.');
  return json({ ok: true, time, place: placeReply(office, p) });
}

export async function myAttendance(request, env, ctx) {
  const month = ctx.query.get('month') || lagosToday().slice(0, 7);
  const { results } = await env.DB.prepare(`SELECT a.day, a.clock_in, a.clock_out, a.late, a.clock_in_distance_m, a.clock_in_at_office, a.clock_in_loc_error, a.clock_in_note, a.clock_out_distance_m, a.clock_out_at_office, a.clock_out_loc_error, a.clock_out_note FROM attendance a WHERE a.staff_id = ? AND a.day LIKE ? ORDER BY a.day DESC`).bind(ctx.user.id, month + '%').all();
  const office = await officeLocation(env);
  return json({ month, items: results, office: { on: office.on, name: office.name, radius_m: office.radius_m } });
}

export async function attendanceReport(request, env, ctx) {
  need(ctx.user, 'viewAllStaff');
  const day = ctx.query.get('date') || lagosToday();
  const binds = [day];
  let f = '';
  if (ctx.user.role === 'supervisor') { f = 'AND s.department_id = ?'; binds.push(ctx.user.department_id ?? -1); }
  const { results } = await env.DB.prepare(
    `SELECT s.id, s.full_name, s.staff_no, a.clock_in, a.clock_out, a.late, a.clock_in_distance_m, a.clock_in_at_office, a.clock_in_loc_error, a.clock_in_note, a.clock_out_distance_m, a.clock_out_at_office, a.clock_out_loc_error, a.clock_out_note FROM staff s LEFT JOIN attendance a ON a.staff_id = s.id AND a.day = ?
     WHERE s.status IN ('active','restricted') ${f} ORDER BY a.clock_in IS NULL, a.clock_in`
  ).bind(...binds).all();
  const office = await officeLocation(env);
  return json({ date: day, items: results, office: { on: office.on, ready: office.ready, name: office.name, radius_m: office.radius_m } });
}

// ---------- tasks ----------
export async function myTasks(request, env, ctx) {
  const { results } = await env.DB.prepare(
    `SELECT t.*, a.full_name AS assigned_by_name FROM tasks t JOIN staff a ON a.id = t.assigned_by WHERE t.assigned_to = ?
     ORDER BY CASE t.status WHEN 'in_progress' THEN 0 WHEN 'todo' THEN 1 WHEN 'done' THEN 2 ELSE 3 END, t.due_date IS NULL, t.due_date LIMIT 200`
  ).bind(ctx.user.id).all();
  return json({ items: results });
}

export async function createTask(request, env, ctx) {
  need(ctx.user, 'assignTasks');
  const b = await readJson(request);
  const to = int(b.assigned_to, { min: 1, name: 'Staff' });
  const target = await env.DB.prepare('SELECT id, department_id FROM staff WHERE id = ?').bind(to).first();
  if (!target || !inScope(ctx.user, target)) throw bad('Choose a staff member in your team.');
  const reward = taskReward(b.reward, ctx);
  const r = await env.DB.prepare('INSERT INTO tasks (title, description, assigned_to, assigned_by, due_date, priority, reward_kobo) VALUES (?,?,?,?,?,?,?)').bind(
    str(b.title, { min: 3, max: 200, name: 'Title' }), str(b.description, { max: 3000 }), to, ctx.user.id,
    dateStr(b.due_date, 'Due date', true), oneOf(b.priority || 'normal', ['low', 'normal', 'high', 'urgent'], 'Priority'), reward
  ).run();
  await audit(env, ctx, 'task.create', 'task', r.meta.last_row_id, { to });
  await notify(env, to, 'New task assigned', str(b.title, { max: 200 }), '#/tasks');
  return json({ ok: true, id: r.meta.last_row_id });
}

// Money paid into the wallet when a task is approved (only people who can enter payments set it).
function taskReward(v, ctx) {
  if (v === undefined || v === null || String(v).trim() === '' || Number(v) === 0) return null;
  if (!can(ctx.user, 'createPayments')) throw forbidden('Only Super Admin, Admin and Finance can attach money to a task.');
  return nairaToKobo(v, 'Task payment');
}

export async function updateTaskStatus(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const t = await env.DB.prepare('SELECT t.*, s.department_id FROM tasks t JOIN staff s ON s.id = t.assigned_to WHERE t.id = ?').bind(id).first();
  if (!t) throw notFound();
  const b = await readJson(request);
  const status = oneOf(b.status, ['todo', 'in_progress', 'done', 'approved'], 'Status');
  const isAssignee = t.assigned_to === ctx.user.id;
  const isManager = can(ctx.user, 'assignTasks') && inScope(ctx.user, t) && t.assigned_to !== ctx.user.id;
  if (status === 'approved' ? !isManager : !(isAssignee || isManager)) throw forbidden();
  if (t.status === 'approved') throw bad('This task is already approved.');
  const reward = status === 'approved' && b.reward !== undefined ? taskReward(b.reward, ctx) : t.reward_kobo;
  const res = await env.DB.prepare("UPDATE tasks SET status = ?, reward_kobo = ?, done_at = CASE WHEN ? IN ('done','approved') THEN COALESCE(done_at, datetime('now')) ELSE NULL END WHERE id = ? AND status != 'approved'").bind(status, reward, status, id).run();
  if (res.meta.changes !== 1) throw bad('This task is already approved.');
  if (status === 'done' && isAssignee) await notify(env, t.assigned_by, 'Task completed', `${ctx.user.full_name} finished: ${t.title}`, '#/admin/tasks');
  let payment_id = null;
  if (status === 'approved') {
    await notify(env, t.assigned_to, 'Task approved', t.title, '#/tasks');
    if (reward) payment_id = await enterWorkPayment(env, ctx, t.assigned_to, reward, 'task', new Date().toISOString().slice(0, 7), `Task: ${t.title}`, 'task:' + id);
  }
  return json({ ok: true, payment_id });
}

export async function teamTasks(request, env, ctx) {
  need(ctx.user, 'assignTasks');
  const binds = [];
  let f = '';
  if (ctx.user.role === 'supervisor') { f = 'WHERE s.department_id = ?'; binds.push(ctx.user.department_id ?? -1); }
  const { results } = await env.DB.prepare(
    `SELECT t.*, s.full_name AS assignee_name FROM tasks t JOIN staff s ON s.id = t.assigned_to ${f} ORDER BY t.id DESC LIMIT 300`
  ).bind(...binds).all();
  return json({ items: results });
}

// ---------- performance ----------
export async function computePerformance(env, staffId, month) {
  const start = month + '-01';
  const today = lagosToday();
  const lastDay = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const end = lastDay < today ? lastDay : today;
  if (end < start) return null;
  const [leave, reports, att, strikes] = await Promise.all([
    env.DB.prepare("SELECT start_date, end_date FROM leave_requests WHERE staff_id = ? AND status = 'approved' AND start_date <= ? AND end_date >= ?").bind(staffId, end, start).all(),
    env.DB.prepare("SELECT type, on_time, rating, status FROM reports WHERE staff_id = ? AND status IN ('pending','approved','returned') AND ((type = 'daily' AND period BETWEEN ? AND ?) OR (type = 'monthly' AND period = ?))").bind(staffId, start, end, month).all(),
    env.DB.prepare('SELECT COUNT(*) AS days, SUM(late) AS late FROM attendance WHERE staff_id = ? AND day BETWEEN ? AND ?').bind(staffId, start, end).first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM strikes WHERE staff_id = ? AND status IN ('active','appealed')").bind(staffId).first(),
  ]);
  const taskRows = (await env.DB.prepare('SELECT status, due_date, done_at FROM tasks WHERE assigned_to = ? AND due_date BETWEEN ? AND ?').bind(staffId, start, end).all()).results;
  let leaveDays = 0;
  for (const l of leave.results) {
    const s = l.start_date > start ? l.start_date : start;
    const e = l.end_date < end ? l.end_date : end;
    if (e >= s) leaveDays += weekdaysBetween(s, e);
  }
  const expectedDays = Math.max(weekdaysBetween(start, end) - leaveDays, 0);
  const daily = reports.results.filter((r) => r.type === 'daily');
  const onTime = daily.filter((r) => r.on_time === 1).length;
  const submission = expectedDays ? Math.min(onTime / expectedDays, 1) : 1;
  const rated = reports.results.filter((r) => r.rating);
  const quality = rated.length ? rated.reduce((a, r) => a + r.rating, 0) / rated.length / 5 : (daily.length ? 0.6 : 0);
  const due = taskRows.length;
  const doneOnTime = taskRows.filter((t) => ['done', 'approved'].includes(t.status) && t.done_at && t.done_at.slice(0, 10) <= t.due_date).length;
  const taskScore = due ? doneOnTime / due : 1;
  const attended = att?.days || 0;
  const lateDays = att?.late || 0;
  const attendance = expectedDays ? Math.min(Math.max(attended - lateDays * 0.5, 0) / expectedDays, 1) : 1;
  // With KPI targets for the month, they count for 25 points and the other parts are scaled down.
  const kpi = await kpiScore(env, staffId, month);
  const W = kpi ? { submission: 20, quality: 20, tasks: 20, attendance: 15, kpi: 25 } : { submission: 25, quality: 30, tasks: 25, attendance: 20, kpi: 0 };
  let score = submission * W.submission + quality * W.quality + taskScore * W.tasks + attendance * W.attendance + (kpi ? kpi.value * W.kpi : 0);
  const strikePenalty = Math.min(strikes.n * 10, 30);
  score = Math.max(Math.round(score - strikePenalty), 0);
  const grade = score >= 90 ? ['Excellent', 1.5] : score >= 75 ? ['Very good', 1.2] : score >= 60 ? ['Good', 1.0] : score >= 40 ? ['Needs improvement', 0.5] : ['Poor', 0];
  return {
    month, score, grade: grade[0], bonus_multiplier: grade[1],
    parts: {
      submission: { score: Math.round(submission * W.submission), max: W.submission, detail: `${onTime} of ${expectedDays} daily reports on time` },
      quality: { score: Math.round(quality * W.quality), max: W.quality, detail: rated.length ? `Average ${(quality * 5).toFixed(1)}/5 from ${rated.length} rated report(s)` : 'No rated reports yet' },
      tasks: { score: Math.round(taskScore * W.tasks), max: W.tasks, detail: due ? `${doneOnTime} of ${due} tasks done on time` : 'No tasks due' },
      attendance: { score: Math.round(attendance * W.attendance), max: W.attendance, detail: `${attended} day(s) clocked in, ${lateDays} late` },
      ...(kpi ? { kpi: { score: Math.round(kpi.value * W.kpi), max: W.kpi, detail: `${kpi.met} of ${kpi.count} target(s) reached (${Math.round(kpi.value * 100)}% overall)` } } : {}),
      strikes: { penalty: strikePenalty, detail: `${strikes.n} active strike(s)` },
    },
  };
}

export async function myPerformance(request, env, ctx) {
  const month = ctx.query.get('month') || lagosToday().slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(month)) throw bad('Month is invalid.');
  return json({ performance: await computePerformance(env, ctx.user.id, month) });
}

export async function teamPerformance(request, env, ctx) {
  need(ctx.user, 'viewAllStaff');
  const month = ctx.query.get('month') || lagosToday().slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(month)) throw bad('Month is invalid.');
  const binds = [];
  let f = '';
  if (ctx.user.role === 'supervisor') { f = 'AND department_id = ?'; binds.push(ctx.user.department_id ?? -1); }
  const { results } = await env.DB.prepare(`SELECT id, full_name, staff_no FROM staff WHERE status IN ('active','restricted') AND role != 'super_admin' ${f} ORDER BY full_name LIMIT 300`).bind(...binds).all();
  const out = [];
  for (const s of results) {
    const p = await computePerformance(env, s.id, month);
    out.push({ ...s, score: p?.score ?? 0, grade: p?.grade ?? '—', bonus_multiplier: p?.bonus_multiplier ?? 0 });
  }
  out.sort((a, b) => b.score - a.score);
  return json({ month, items: out });
}

// ---------- appraisals ----------
export async function myAppraisals(request, env, ctx) {
  const { results } = await env.DB.prepare('SELECT * FROM appraisals WHERE staff_id = ? ORDER BY period DESC').bind(ctx.user.id).all();
  return json({ items: results });
}

export async function submitSelfAppraisal(request, env, ctx) {
  const b = await readJson(request);
  const period = str(b.period, { max: 7, name: 'Period' });
  if (!/^\d{4}-Q[1-4]$/.test(period)) throw bad('Period must look like 2026-Q4.');
  const review = str(b.self_review, { min: 30, max: 5000, name: 'Self review' });
  const rating = int(b.self_rating, { min: 1, max: 5, name: 'Self rating' });
  await env.DB.prepare(
    `INSERT INTO appraisals (staff_id, period, self_review, self_rating, status) VALUES (?,?,?,?,'submitted')
     ON CONFLICT(staff_id, period) DO UPDATE SET self_review = excluded.self_review, self_rating = excluded.self_rating, status = 'submitted' WHERE appraisals.status != 'completed'`
  ).bind(ctx.user.id, period, review, rating).run();
  return json({ ok: true });
}

export async function appraisalQueue(request, env, ctx) {
  need(ctx.user, 'reviewReports');
  const binds = [];
  let f = '';
  if (ctx.user.role === 'supervisor') { f = 'AND s.department_id = ?'; binds.push(ctx.user.department_id ?? -1); }
  const { results } = await env.DB.prepare(
    `SELECT a.*, s.full_name, s.staff_no FROM appraisals a JOIN staff s ON s.id = a.staff_id WHERE 1=1 ${f} ORDER BY a.status = 'submitted' DESC, a.period DESC LIMIT 200`
  ).bind(...binds).all();
  return json({ items: results });
}

export async function completeAppraisal(request, env, ctx) {
  need(ctx.user, 'reviewReports');
  const id = int(ctx.params.id, { min: 1 });
  const a = await env.DB.prepare('SELECT a.*, s.department_id FROM appraisals a JOIN staff s ON s.id = a.staff_id WHERE a.id = ?').bind(id).first();
  if (!a || !inScope(ctx.user, a)) throw notFound();
  if (a.staff_id === ctx.user.id) throw forbidden();
  const b = await readJson(request);
  await env.DB.batch([
    env.DB.prepare("UPDATE appraisals SET manager_review = ?, manager_rating = ?, reviewed_by = ?, status = 'completed' WHERE id = ?").bind(
      str(b.manager_review, { min: 20, max: 5000, name: 'Manager review' }), int(b.manager_rating, { min: 1, max: 5, name: 'Rating' }), ctx.user.id, id),
    auditStmt(env, ctx, 'appraisal.complete', 'appraisal', id, ''),
  ]);
  await notify(env, a.staff_id, 'Appraisal completed', `Your ${a.period} appraisal has been completed.`, '#/appraisals');
  return json({ ok: true });
}
