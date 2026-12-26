// Shift rota: Management plan who works which shift on which day; staff see their shifts and can swap with a colleague.
// A swap needs the colleague to agree, then a manager to approve.
import { json, readJson, str, int, bad, forbidden, notFound, need, can, inScope, dateStr, lagosToday, addDays, audit, auditStmt, notify } from '../lib.js';

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export function mondayOf(day) {
  const d = new Date(day + 'T12:00:00Z');
  return addDays(day, -((d.getUTCDay() + 6) % 7));
}
const weekDays = (monday) => DAYS.map((_, i) => addDays(monday, i));
const dayText = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' });
const weekParam = (ctx) => mondayOf(dateStr(ctx.query.get('week') || lagosToday(), 'Week'));

async function shiftsList(env, all = false) {
  return (await env.DB.prepare(`SELECT * FROM shifts ${all ? '' : 'WHERE archived = 0'} ORDER BY start_time, name`).all()).results;
}
// The shift a person works today, if the rota has one (used for clock-in lateness).
export async function shiftToday(env, staffId, day) {
  return env.DB.prepare('SELECT s.* FROM rota r JOIN shifts s ON s.id = r.shift_id WHERE r.staff_id = ? AND r.day = ?').bind(staffId, day).first();
}

// ---------- staff ----------
export async function myRota(request, env, ctx) {
  const monday = weekParam(ctx);
  const days = weekDays(monday);
  const u = ctx.user;
  // Colleagues in the same department, so staff can see who to swap with.
  const [team, swaps, shifts] = await Promise.all([
    env.DB.prepare(`SELECT r.id, r.staff_id, r.day, r.shift_id, r.note, s.full_name FROM rota r JOIN staff s ON s.id = r.staff_id
      WHERE r.day BETWEEN ? AND ? AND s.status IN ('active','restricted') AND (r.staff_id = ? OR (? IS NOT NULL AND s.department_id = ?)) ORDER BY r.day, s.full_name`)
      .bind(days[0], days[6], u.id, u.department_id ?? null, u.department_id ?? null).all(),
    env.DB.prepare(`SELECT w.*, fa.day AS from_day, fa.shift_id AS from_shift, ta.day AS to_day, ta.shift_id AS to_shift, fs.full_name AS from_name, ts.full_name AS to_name
      FROM shift_swaps w JOIN rota fa ON fa.id = w.from_rota_id JOIN rota ta ON ta.id = w.to_rota_id JOIN staff fs ON fs.id = w.from_staff_id JOIN staff ts ON ts.id = w.to_staff_id
      WHERE (w.from_staff_id = ? OR w.to_staff_id = ?) AND (w.status IN ('colleague','manager') OR w.created_at > datetime('now','-30 days')) ORDER BY w.id DESC LIMIT 50`).bind(u.id, u.id).all(),
    shiftsList(env, true),
  ]);
  const today = lagosToday();
  return json({
    week: monday, days, today, shifts,
    mine: team.results.filter((r) => r.staff_id === u.id),
    team: team.results.filter((r) => r.staff_id !== u.id),
    swaps: swaps.results, me: u.id,
    waiting_for_me: swaps.results.filter((w) => w.status === 'colleague' && w.to_staff_id === u.id).length,
    next: (await env.DB.prepare('SELECT r.day, s.name, s.start_time, s.end_time FROM rota r JOIN shifts s ON s.id = r.shift_id WHERE r.staff_id = ? AND r.day >= ? ORDER BY r.day LIMIT 1').bind(u.id, today).first()) || null,
  });
}

export async function requestSwap(request, env, ctx) {
  const b = await readJson(request);
  const from = await env.DB.prepare('SELECT * FROM rota WHERE id = ?').bind(int(b.from_rota_id, { min: 1, name: 'Your shift' })).first();
  const to = await env.DB.prepare('SELECT r.*, s.full_name, s.status FROM rota r JOIN staff s ON s.id = r.staff_id WHERE r.id = ?').bind(int(b.to_rota_id, { min: 1, name: 'Colleague’s shift' })).first();
  if (!from || from.staff_id !== ctx.user.id) throw forbidden('Choose one of your own shifts.');
  if (!to || to.staff_id === ctx.user.id) throw bad('Choose a colleague’s shift.');
  if (!['active', 'restricted'].includes(to.status)) throw bad('That colleague is not available.');
  const today = lagosToday();
  if (from.day < today || to.day < today) throw bad('You can only swap shifts that have not happened yet.');
  if (from.day === to.day && from.shift_id === to.shift_id) throw bad('Those two shifts are the same.');
  if (from.day !== to.day) {
    if (await env.DB.prepare('SELECT 1 FROM rota WHERE staff_id = ? AND day = ?').bind(ctx.user.id, to.day).first()) throw bad(`You already work on ${dayText(to.day)}, so you cannot take that shift.`);
    if (await env.DB.prepare('SELECT 1 FROM rota WHERE staff_id = ? AND day = ?').bind(to.staff_id, from.day).first()) throw bad(`${to.full_name} already works on ${dayText(from.day)}.`);
  }
  if (await env.DB.prepare("SELECT 1 FROM shift_swaps WHERE status IN ('colleague','manager') AND (from_rota_id IN (?,?) OR to_rota_id IN (?,?))").bind(from.id, to.id, from.id, to.id).first())
    throw bad('One of these shifts already has a swap waiting.');
  const reason = str(b.reason, { max: 300 });
  const r = await env.DB.prepare('INSERT INTO shift_swaps (from_rota_id, to_rota_id, from_staff_id, to_staff_id, reason) VALUES (?,?,?,?,?)').bind(from.id, to.id, ctx.user.id, to.staff_id, reason).run();
  await audit(env, ctx, 'rota.swap_request', 'shift_swap', r.meta.last_row_id, { from: from.id, to: to.id });
  await notify(env, [to.staff_id], 'Shift swap request', `${ctx.user.full_name} would like to swap: you take their shift on ${dayText(from.day)}, they take yours on ${dayText(to.day)}.${reason ? ` Reason: ${reason}` : ''}`, '#/rota');
  return json({ ok: true, id: r.meta.last_row_id });
}

async function loadSwap(env, id) {
  const w = await env.DB.prepare(`SELECT w.*, fa.day AS from_day, ta.day AS to_day, fs.full_name AS from_name, ts.full_name AS to_name, fs.department_id AS from_dept, ts.department_id AS to_dept
    FROM shift_swaps w JOIN rota fa ON fa.id = w.from_rota_id JOIN rota ta ON ta.id = w.to_rota_id JOIN staff fs ON fs.id = w.from_staff_id JOIN staff ts ON ts.id = w.to_staff_id WHERE w.id = ?`).bind(id).first();
  if (!w) throw notFound('Swap not found.');
  return w;
}
// Managers who can approve a swap: anyone who plans the rota, and a supervisor only for their own department.
async function swapApprovers(env, w) {
  const { results } = await env.DB.prepare("SELECT id, role, department_id FROM staff WHERE status = 'active' AND role IN ('super_admin','admin','hr','supervisor')").all();
  return results.filter((m) => m.id !== w.from_staff_id && m.id !== w.to_staff_id && (m.role !== 'supervisor' || (m.department_id === w.from_dept && m.department_id === w.to_dept))).map((m) => m.id);
}

export async function answerSwap(request, env, ctx) {
  const w = await loadSwap(env, int(ctx.params.id, { min: 1 }));
  if (w.to_staff_id !== ctx.user.id) throw forbidden('This request is not for you.');
  if (w.status !== 'colleague') throw bad('This request has already been answered.');
  const b = await readJson(request);
  const status = b.accept ? 'manager' : 'declined';
  await env.DB.batch([
    env.DB.prepare("UPDATE shift_swaps SET status = ?, decided_at = CASE WHEN ? = 'declined' THEN datetime('now') END WHERE id = ? AND status = 'colleague'").bind(status, status, w.id),
    auditStmt(env, ctx, 'rota.swap_answer', 'shift_swap', w.id, status),
  ]);
  await notify(env, [w.from_staff_id], b.accept ? 'Swap agreed' : 'Swap declined', b.accept ? `${w.to_name} agreed to swap. A manager will now approve it.` : `${w.to_name} cannot swap shifts this time.`, '#/rota');
  if (b.accept) await notify(env, await swapApprovers(env, w), 'Shift swap to approve', `${w.from_name} and ${w.to_name} want to swap shifts (${dayText(w.from_day)} and ${dayText(w.to_day)}).`, '#/admin/rota?tab=swaps');
  return json({ ok: true, status });
}

export async function cancelSwap(request, env, ctx) {
  const w = await loadSwap(env, int(ctx.params.id, { min: 1 }));
  if (w.from_staff_id !== ctx.user.id) throw forbidden('Only the person who asked can cancel.');
  if (!['colleague', 'manager'].includes(w.status)) throw bad('This request is already closed.');
  await env.DB.prepare("UPDATE shift_swaps SET status = 'cancelled', decided_at = datetime('now') WHERE id = ?").bind(w.id).run();
  return json({ ok: true });
}

// ---------- management ----------
function needPlanner(user) { need(user, 'assignTasks'); }
const scopeDept = (ctx, requested) => (ctx.user.role === 'supervisor' ? ctx.user.department_id ?? -1 : requested);

export async function adminRota(request, env, ctx) {
  needPlanner(ctx.user);
  const monday = weekParam(ctx);
  const days = weekDays(monday);
  const dept = scopeDept(ctx, int(ctx.query.get('department_id') || null, { min: 1, optional: true }));
  const [people, cells, shifts, swaps] = await Promise.all([
    env.DB.prepare(`SELECT s.id, s.full_name, s.staff_no, s.position_title, s.department_id, d.name AS department_name FROM staff s LEFT JOIN departments d ON d.id = s.department_id
      WHERE s.status IN ('active','restricted') AND s.role != 'super_admin' AND (? IS NULL OR s.department_id = ?) ORDER BY d.name, s.full_name`).bind(dept ?? null, dept ?? null).all(),
    env.DB.prepare('SELECT r.id, r.staff_id, r.day, r.shift_id, r.note FROM rota r WHERE r.day BETWEEN ? AND ?').bind(days[0], days[6]).all(),
    shiftsList(env, true),
    swapQueue(env, ctx),
  ]);
  const ids = new Set(people.results.map((p) => p.id));
  const { results: leave } = await env.DB.prepare("SELECT staff_id, start_date, end_date FROM leave_requests WHERE status = 'approved' AND start_date <= ? AND end_date >= ?").bind(days[6], days[0]).all().catch(() => ({ results: [] }));
  return json({ week: monday, days, people: people.results, cells: cells.results.filter((c) => ids.has(c.staff_id)), shifts, swaps_waiting: swaps.length, leave: leave.filter((l) => ids.has(l.staff_id)), department_id: dept ?? null, locked_department: ctx.user.role === 'supervisor' });
}

export async function setRota(request, env, ctx) {
  needPlanner(ctx.user);
  const b = await readJson(request);
  const day = dateStr(b.day, 'Day');
  if (day < lagosToday()) throw bad('You cannot change days that have passed.');
  const s = await env.DB.prepare('SELECT id, full_name, role, status, department_id FROM staff WHERE id = ?').bind(int(b.staff_id, { min: 1 })).first();
  if (!s || !['active', 'restricted'].includes(s.status)) throw bad('Choose a current staff member.');
  if (!inScope(ctx.user, s)) throw forbidden('You can only plan shifts for your own department.');
  if (!b.shift_id) {
    const cur = await env.DB.prepare('SELECT id FROM rota WHERE staff_id = ? AND day = ?').bind(s.id, day).first();
    if (cur) await env.DB.batch([
      env.DB.prepare("UPDATE shift_swaps SET status = 'cancelled', decided_at = datetime('now') WHERE status IN ('colleague','manager') AND (from_rota_id = ? OR to_rota_id = ?)").bind(cur.id, cur.id),
      env.DB.prepare('DELETE FROM shift_swaps WHERE from_rota_id = ? OR to_rota_id = ?').bind(cur.id, cur.id),
      env.DB.prepare('DELETE FROM rota WHERE id = ?').bind(cur.id),
    ]);
    return json({ ok: true, cell: null });
  }
  const shift = await env.DB.prepare('SELECT id FROM shifts WHERE id = ? AND archived = 0').bind(int(b.shift_id, { min: 1 })).first();
  if (!shift) throw bad('Choose a shift.');
  const note = str(b.note, { max: 200 });
  await env.DB.prepare(`INSERT INTO rota (staff_id, day, shift_id, note, set_by) VALUES (?,?,?,?,?)
    ON CONFLICT(staff_id, day) DO UPDATE SET shift_id = excluded.shift_id, note = excluded.note, set_by = excluded.set_by, updated_at = datetime('now')`).bind(s.id, day, shift.id, note, ctx.user.id).run();
  const cell = await env.DB.prepare('SELECT id, staff_id, day, shift_id, note FROM rota WHERE staff_id = ? AND day = ?').bind(s.id, day).first();
  return json({ ok: true, cell });
}

// Copies last week's plan into this week (only into empty days, and only for people still here).
export async function copyWeek(request, env, ctx) {
  needPlanner(ctx.user);
  const b = await readJson(request);
  const monday = mondayOf(dateStr(b.week, 'Week'));
  const dept = scopeDept(ctx, int(b.department_id || null, { min: 1, optional: true }));
  const today = lagosToday();
  const r = await env.DB.prepare(`INSERT OR IGNORE INTO rota (staff_id, day, shift_id, note, set_by)
    SELECT r.staff_id, date(r.day, '+7 days'), r.shift_id, r.note, ? FROM rota r JOIN staff s ON s.id = r.staff_id JOIN shifts sh ON sh.id = r.shift_id
    WHERE r.day BETWEEN ? AND ? AND date(r.day, '+7 days') >= ? AND s.status IN ('active','restricted') AND sh.archived = 0 AND (? IS NULL OR s.department_id = ?)`)
    .bind(ctx.user.id, addDays(monday, -7), addDays(monday, -1), today, dept ?? null, dept ?? null).run();
  await audit(env, ctx, 'rota.copy', 'rota', null, { week: monday, added: r.meta.changes });
  return json({ ok: true, added: r.meta.changes });
}

// Tells everyone with shifts in the week that the rota is ready.
export async function publishWeek(request, env, ctx) {
  needPlanner(ctx.user);
  const b = await readJson(request);
  const monday = mondayOf(dateStr(b.week, 'Week'));
  const dept = scopeDept(ctx, int(b.department_id || null, { min: 1, optional: true }));
  const { results } = await env.DB.prepare(`SELECT r.staff_id, GROUP_CONCAT(sh.name || ' ' || substr(r.day, 9, 2), ', ') AS list FROM rota r JOIN staff s ON s.id = r.staff_id JOIN shifts sh ON sh.id = r.shift_id
    WHERE r.day BETWEEN ? AND ? AND (? IS NULL OR s.department_id = ?) GROUP BY r.staff_id`).bind(monday, addDays(monday, 6), dept ?? null, dept ?? null).all();
  const label = new Date(monday + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
  for (const r of results) await notify(env, [r.staff_id], 'Your shifts are ready', `Your shifts for the week starting ${label} are ready. Open My shifts to see them.`, '#/rota?week=' + monday);
  await audit(env, ctx, 'rota.publish', 'rota', null, { week: monday, people: results.length });
  return json({ ok: true, told: results.length });
}

async function swapQueue(env, ctx) {
  const { results } = await env.DB.prepare(`SELECT w.*, fa.day AS from_day, fa.shift_id AS from_shift, ta.day AS to_day, ta.shift_id AS to_shift, fs.full_name AS from_name, ts.full_name AS to_name, fs.department_id AS from_dept, ts.department_id AS to_dept
    FROM shift_swaps w JOIN rota fa ON fa.id = w.from_rota_id JOIN rota ta ON ta.id = w.to_rota_id JOIN staff fs ON fs.id = w.from_staff_id JOIN staff ts ON ts.id = w.to_staff_id
    WHERE w.status = 'manager' ORDER BY w.id`).all();
  return results.filter((w) => ctx.user.role !== 'supervisor' || (w.from_dept === ctx.user.department_id && w.to_dept === ctx.user.department_id));
}
export async function listSwaps(request, env, ctx) {
  needPlanner(ctx.user);
  return json({ items: await swapQueue(env, ctx), shifts: await shiftsList(env, true), me: ctx.user.id });
}

export async function decideSwap(request, env, ctx) {
  needPlanner(ctx.user);
  const w = await loadSwap(env, int(ctx.params.id, { min: 1 }));
  if (w.status !== 'manager') throw bad('This swap is not waiting for a manager.');
  if ([w.from_staff_id, w.to_staff_id].includes(ctx.user.id)) throw forbidden('Another manager must approve a swap you are part of.');
  if (ctx.user.role === 'supervisor' && (w.from_dept !== ctx.user.department_id || w.to_dept !== ctx.user.department_id)) throw forbidden('You can only approve swaps in your own department.');
  const b = await readJson(request);
  const note = str(b.note, { max: 300 });
  if (!b.approve) {
    if (note.length < 3) throw bad('Write a short reason.');
    await env.DB.prepare("UPDATE shift_swaps SET status = 'declined', decided_by = ?, decision_note = ?, decided_at = datetime('now') WHERE id = ? AND status = 'manager'").bind(ctx.user.id, note, w.id).run();
    await notify(env, [w.from_staff_id, w.to_staff_id], 'Shift swap not approved', `The swap between ${w.from_name} and ${w.to_name} was not approved: ${note}`, '#/rota');
    return json({ ok: true, status: 'declined' });
  }
  const a = await env.DB.prepare('SELECT * FROM rota WHERE id = ?').bind(w.from_rota_id).first();
  const c = await env.DB.prepare('SELECT * FROM rota WHERE id = ?').bind(w.to_rota_id).first();
  if (!a || !c || a.staff_id !== w.from_staff_id || c.staff_id !== w.to_staff_id) throw bad('The rota changed since this swap was asked. Ask them to request it again.');
  // Each person keeps their own row and takes the other's day and shift.
  const r = await env.DB.batch([
    env.DB.prepare("UPDATE shift_swaps SET status = 'approved', decided_by = ?, decision_note = ?, decided_at = datetime('now') WHERE id = ? AND status = 'manager'").bind(ctx.user.id, note, w.id),
    env.DB.prepare("UPDATE rota SET day = ?, shift_id = ?, set_by = ?, updated_at = datetime('now') WHERE id = ? AND changes() = 1").bind(c.day, c.shift_id, ctx.user.id, a.id),
    env.DB.prepare("UPDATE rota SET day = ?, shift_id = ?, set_by = ?, updated_at = datetime('now') WHERE id = ? AND changes() = 1").bind(a.day, a.shift_id, ctx.user.id, c.id),
  ]).catch(() => { throw bad('One of them already has a shift on that day. Change the rota by hand instead.'); });
  if (r[0].meta.changes !== 1) throw bad('This swap was just decided by someone else.');
  await audit(env, ctx, 'rota.swap_approve', 'shift_swap', w.id, '');
  await notify(env, [w.from_staff_id, w.to_staff_id], 'Shift swap approved', `The swap between ${w.from_name} and ${w.to_name} is approved. Check My shifts for your new times.`, '#/rota');
  return json({ ok: true, status: 'approved' });
}

// ---------- shift types ----------
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export async function listShifts(request, env, ctx) {
  needPlanner(ctx.user);
  return json({ items: await shiftsList(env, true) });
}
export async function saveShift(request, env, ctx) {
  need(ctx.user, 'manageStaff');
  const b = await readJson(request);
  const name = str(b.name, { min: 2, max: 40, name: 'Shift name' });
  if (!TIME.test(b.start_time || '') || !TIME.test(b.end_time || '')) throw bad('Enter start and end times like 08:00.');
  const color = /^#[0-9a-fA-F]{6}$/.test(b.color || '') ? b.color : '#FD5A02';
  const id = int(ctx.params.id || null, { min: 1, optional: true });
  if (id) await env.DB.prepare('UPDATE shifts SET name = ?, start_time = ?, end_time = ?, color = ?, archived = ? WHERE id = ?').bind(name, b.start_time, b.end_time, color, b.archived ? 1 : 0, id).run();
  else await env.DB.prepare('INSERT INTO shifts (name, start_time, end_time, color) VALUES (?,?,?,?)').bind(name, b.start_time, b.end_time, color).run();
  await audit(env, ctx, 'rota.shift_save', 'shift', id, { name, start: b.start_time, end: b.end_time });
  return json({ ok: true, items: await shiftsList(env, true) });
}
