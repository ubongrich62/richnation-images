// KPI targets. Management set monthly targets for each person (for example "20 new customers").
// Staff update their progress; Management confirm the final figure and close the target.
// Achievement counts towards the performance score, and a target can carry performance pay that is
// paid in proportion to what was reached (through the normal payment approval).
import { json, readJson, str, int, bad, forbidden, notFound, need, can, inScope, auditStmt, audit, notify, lagosToday, nairaToKobo } from '../lib.js';
import { enterWorkPayment } from './wallet.js';
import { moneyFor } from './fx.js';

const monthOk = (m) => { if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(m))) throw bad('Choose a month.'); return m; };
const num = (v, name, { min = 0, optional = false } = {}) => {
  if (optional && (v === null || v === undefined || String(v).trim() === '')) return null;
  const n = Number(String(v ?? '').replace(/[,\s]/g, ''));
  if (!isFinite(n) || n < min || n > 1e12) throw bad(`${name} must be a number.`);
  return Math.round(n * 100) / 100;
};
export const achievement = (k) => (k.target > 0 && k.actual !== null && k.actual !== undefined ? Math.min(Math.max(k.actual / k.target, 0), 1) : 0);
const rewardFor = (k) => Math.round((k.reward_kobo || 0) * achievement(k));

// Weighted achievement for one month (0 to 1), or null when the person has no targets that month.
export async function kpiScore(env, staffId, month) {
  const { results } = await env.DB.prepare('SELECT target, actual, weight FROM kpis WHERE staff_id = ? AND month = ?').bind(staffId, month).all();
  if (!results.length) return null;
  const w = results.reduce((a, k) => a + (k.weight || 1), 0);
  return { value: results.reduce((a, k) => a + achievement(k) * (k.weight || 1), 0) / w, count: results.length, met: results.filter((k) => achievement(k) >= 1).length };
}

const view = (k) => ({ ...k, achievement: Math.round(achievement(k) * 100), reward_now_kobo: rewardFor(k) });

// ---------- staff ----------
export async function myKpis(request, env, ctx) {
  const month = monthOk(ctx.query.get('month') || lagosToday().slice(0, 7));
  const { results } = await env.DB.prepare('SELECT * FROM kpis WHERE staff_id = ? AND month = ? ORDER BY id').bind(ctx.user.id, month).all();
  const { results: months } = await env.DB.prepare('SELECT DISTINCT month FROM kpis WHERE staff_id = ? ORDER BY month DESC LIMIT 24').bind(ctx.user.id).all();
  const s = await kpiScore(env, ctx.user.id, month);
  return json({ month, items: results.map(view), score: s ? Math.round(s.value * 100) : null, months: months.map((m) => m.month) });
}

export async function updateMyKpi(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const b = await readJson(request);
  const actual = num(b.actual, 'Progress');
  const note = str(b.note, { max: 500, name: 'Note' });
  const k = await env.DB.prepare('SELECT * FROM kpis WHERE id = ? AND staff_id = ?').bind(id, ctx.user.id).first();
  if (!k) throw notFound();
  if (k.status !== 'open') throw bad('This target has been closed by Management.');
  await env.DB.batch([
    env.DB.prepare("UPDATE kpis SET actual = ?, staff_note = ?, updated_at = datetime('now') WHERE id = ? AND status = 'open'").bind(actual, note, id),
    auditStmt(env, ctx, 'kpi.progress', 'kpi', id, { actual }),
  ]);
  return json({ ok: true });
}

// ---------- management ----------
async function staffInScope(env, ctx, staffId) {
  const s = await env.DB.prepare('SELECT id, full_name, department_id, status FROM staff WHERE id = ? AND deleted_at IS NULL').bind(staffId).first();
  if (!s || !inScope(ctx.user, s)) throw notFound('Staff member not found.');
  return s;
}

export async function listKpis(request, env, ctx) {
  need(ctx.user, 'assignTasks');
  const month = monthOk(ctx.query.get('month') || lagosToday().slice(0, 7));
  const binds = [month];
  let f = '';
  if (ctx.user.role === 'supervisor') { f = 'AND s.department_id = ?'; binds.push(ctx.user.department_id ?? -1); }
  const { results } = await env.DB.prepare(
    `SELECT k.*, s.full_name, s.staff_no, c.full_name AS closed_by_name FROM kpis k JOIN staff s ON s.id = k.staff_id LEFT JOIN staff c ON c.id = k.closed_by
     WHERE k.month = ? ${f} ORDER BY s.full_name, k.id`
  ).bind(...binds).all();
  return json({ month, items: results.map(view), can_pay: can(ctx.user, 'createPayments') });
}

function readKpi(b) {
  return {
    title: str(b.title, { min: 3, max: 150, name: 'Target' }),
    unit: str(b.unit, { max: 30, name: 'Unit' }),
    target: (() => { const t = num(b.target, 'Target number'); if (t <= 0) throw bad('The target number must be more than 0.'); return t; })(),
    weight: int(b.weight ?? 1, { min: 1, max: 10, name: 'Importance' }),
    reward: b.reward === undefined || b.reward === null || String(b.reward).trim() === '' || Number(b.reward) === 0 ? 0 : nairaToKobo(b.reward, 'Performance pay'),
  };
}

export async function createKpi(request, env, ctx) {
  need(ctx.user, 'assignTasks');
  const b = await readJson(request);
  const month = monthOk(b.month);
  if (month < lagosToday().slice(0, 7)) throw bad('Targets can only be set for this month or a later month.');
  const v = readKpi(b);
  if (v.reward && !can(ctx.user, 'createPayments')) throw forbidden('Only Super Admin, Admin and Finance can attach performance pay to a target.');
  const ids = (Array.isArray(b.staff_ids) ? b.staff_ids : [b.staff_id]).map((x) => int(x, { min: 1, name: 'Staff' }));
  if (!ids.length || ids.length > 300) throw bad('Choose who the target is for.');
  const created = [];
  for (const sid of ids) {
    const s = await staffInScope(env, ctx, sid);
    if (s.status === 'exited') continue;
    const r = await env.DB.prepare('INSERT INTO kpis (staff_id, month, title, unit, target, weight, reward_kobo, created_by) VALUES (?,?,?,?,?,?,?,?)')
      .bind(sid, month, v.title, v.unit, v.target, v.weight, v.reward, ctx.user.id).run();
    created.push(r.meta.last_row_id);
    await notify(env, [sid], 'New target for ' + new Date(month + '-15T12:00:00Z').toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' }),
      `${v.title}: ${v.target.toLocaleString('en-US')}${v.unit ? ' ' + v.unit : ''}.${v.reward ? ` Reaching it earns up to ${await moneyFor(env, sid, v.reward)} performance pay.` : ''}`, '#/kpis');
  }
  await audit(env, ctx, 'kpi.create', 'kpi', created[0] ?? null, { count: created.length, month, title: v.title });
  return json({ ok: true, ids: created });
}

async function loadForManage(env, ctx) {
  need(ctx.user, 'assignTasks');
  const id = int(ctx.params.id, { min: 1 });
  const k = await env.DB.prepare('SELECT k.*, s.department_id, s.full_name FROM kpis k JOIN staff s ON s.id = k.staff_id WHERE k.id = ?').bind(id).first();
  if (!k || !inScope(ctx.user, k)) throw notFound();
  if (k.staff_id === ctx.user.id) throw forbidden('You cannot manage your own targets.');
  return k;
}

export async function updateKpi(request, env, ctx) {
  const k = await loadForManage(env, ctx);
  if (k.status !== 'open') throw bad('This target is closed.');
  const b = await readJson(request);
  const v = readKpi(b);
  if (v.reward !== k.reward_kobo && !can(ctx.user, 'createPayments')) throw forbidden('Only Super Admin, Admin and Finance can change performance pay.');
  const actual = b.actual === undefined ? k.actual : num(b.actual, 'Progress', { optional: true });
  await env.DB.batch([
    env.DB.prepare("UPDATE kpis SET title = ?, unit = ?, target = ?, weight = ?, reward_kobo = ?, actual = ?, updated_at = datetime('now') WHERE id = ?")
      .bind(v.title, v.unit, v.target, v.weight, v.reward, actual, k.id),
    auditStmt(env, ctx, 'kpi.update', 'kpi', k.id, { target: v.target, reward: v.reward }),
  ]);
  return json({ ok: true });
}

export async function deleteKpi(request, env, ctx) {
  const k = await loadForManage(env, ctx);
  if (k.status !== 'open') throw bad('A closed target cannot be deleted.');
  await env.DB.batch([env.DB.prepare("DELETE FROM kpis WHERE id = ? AND status = 'open'").bind(k.id), auditStmt(env, ctx, 'kpi.delete', 'kpi', k.id, k.title)]);
  return json({ ok: true });
}

// Confirm the final figure and close. Performance pay (if any) is entered for approval.
export async function closeKpi(request, env, ctx) {
  const k = await loadForManage(env, ctx);
  if (k.status !== 'open') throw bad('This target is already closed.');
  const b = await readJson(request);
  const actual = num(b.actual ?? k.actual, 'Final figure');
  const closed = { ...k, actual };
  const pay = rewardFor(closed);
  if (pay && !can(ctx.user, 'createPayments')) throw forbidden('This target carries performance pay, so Super Admin, Admin or Finance must close it.');
  const r = await env.DB.prepare("UPDATE kpis SET actual = ?, status = 'closed', closed_by = ?, closed_at = datetime('now'), updated_at = datetime('now') WHERE id = ? AND status = 'open'")
    .bind(actual, ctx.user.id, k.id).run();
  if (r.meta.changes !== 1) throw bad('This target is already closed.');
  let payment_id = null;
  const pct = Math.round(achievement(closed) * 100);
  if (pay) {
    payment_id = await enterWorkPayment(env, ctx, k.staff_id, pay, 'performance', k.month, `Target: ${k.title} (${pct}% reached)`, 'kpi:' + k.id);
    await env.DB.prepare('UPDATE kpis SET payment_id = ? WHERE id = ?').bind(payment_id, k.id).run();
  }
  await audit(env, ctx, 'kpi.close', 'kpi', k.id, { actual, pct, pay });
  await notify(env, [k.staff_id], 'Target result confirmed', `${k.title}: ${actual.toLocaleString('en-US')} of ${k.target.toLocaleString('en-US')}${k.unit ? ' ' + k.unit : ''} (${pct}%).`, '#/kpis');
  return json({ ok: true, payment_id, pay_kobo: pay, achievement: pct });
}
