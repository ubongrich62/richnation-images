// Main account: money waits here before it moves to the Wallet (where it can be withdrawn).
// - Fixed salary: the month's salary is put in on the 1st, locked. Payment approvers may deduct from it with a
//   written reason (at most a set share of the month's salary). On payday what is left moves to the Wallet.
// - Performance pay: approved earnings build up here. Once they reach the target (₦80,000 by default),
//   Management are told and move it to the Wallet.
import {
  json, readJson, str, int, bad, forbidden, notFound, notify, audit, auditStmt, getSettings, lagosToday,
  salaryBalanceOf, koboToNaira, nairaToKobo, pushTargetFor,
} from '../lib.js';
import { requirePin } from './security.js';
import { canApproveMoney, needMoneyApprover, approverIds } from './approvals.js';
import { moneyFor, currentRates, toKobo } from './fx.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthName = (ym) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
const maxPct = (settings) => Math.min(100, Math.max(0, Number(settings.max_deduction_pct ?? 50)));

// The next payday on or after today (YYYY-MM-DD), or null when there is no payday.
export function nextPayday(settings, today = lagosToday()) {
  const day = Number(settings.payout_day) || 0;
  if (!day) return null;
  const [y, m, d] = today.split('-').map(Number);
  return new Date(Date.UTC(y, d <= day ? m - 1 : m, day)).toISOString().slice(0, 10);
}

async function creditedThisMonth(env, staffId, month) {
  return (await env.DB.prepare('SELECT amount_kobo FROM salary_credits WHERE staff_id = ? AND month = ?').bind(staffId, month).first())?.amount_kobo || 0;
}
async function deductedIn(env, staffId, month) {
  return (await env.DB.prepare("SELECT COALESCE(SUM(amount_kobo),0) AS k FROM salary_deductions WHERE staff_id = ? AND month = ? AND status != 'refunded'").bind(staffId, month).first()).k;
}

// What the staff member's Main account card shows.
export async function mainStatus(env, settings, u) {
  const today = lagosToday(), month = today.slice(0, 7);
  const main = await salaryBalanceOf(env, u.id);
  if ((u.pay_type || 'fixed') === 'performance') {
    const target = pushTargetFor(settings);
    return { type: 'performance', main_kobo: main, target_kobo: target, reached: main >= target && main > 0, short_kobo: Math.max(0, target - main),
      pct: Math.min(100, Math.round((main / Math.max(1, target)) * 100)) };
  }
  const salary = await creditedThisMonth(env, u.id, month);
  const deducted = await deductedIn(env, u.id, month);
  return { type: 'fixed', main_kobo: main, month, month_name: monthName(month), salary_kobo: salary, deducted_kobo: deducted,
    release_date: nextPayday(settings, today), max_deduct_kobo: Math.floor((salary * maxPct(settings)) / 100) };
}

// ---------- estimated revenue ----------
// A simple estimate of what someone will earn this month.
// Fixed salary: what is already in, plus the monthly salary if it has not been added yet.
// Performance pay: the pace so far, counted over at least 7 days so one early payment does not inflate it.
export function estimateMonth({ earned, payType, credited, salaryKobo, today }) {
  const [y, m, d] = today.split('-').map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (payType !== 'performance') return earned + (credited ? 0 : salaryKobo || 0);
  return Math.max(earned, Math.round((earned / Math.max(7, d)) * days));
}

// Monthly salary in kobo at today's rate (0 when it cannot be converted).
export function salaryKoboOf(u, rates) {
  if (!(u.salary_amount > 0)) return 0;
  try { return toKobo(u.salary_amount, u.salary_currency || 'NGN', rates).kobo; } catch { return 0; }
}

// Top earning staff this month, for Management (pay received into the Main account or Wallet).
export async function topEarners(env, { limit = 10, departmentId = null } = {}) {
  const today = lagosToday(), month = today.slice(0, 7);
  const dep = departmentId != null ? ' AND s.department_id = ' + Number(departmentId) : '';
  const { results } = await env.DB.prepare(
    `SELECT s.id, s.full_name, s.position_title, s.photo_file_id, COALESCE(s.pay_type, 'fixed') AS pay_type, s.salary_amount, s.salary_currency,
       COALESCE(SUM(CASE WHEN l.kind = 'payment' AND strftime('%Y-%m', datetime(l.created_at, '+1 hour')) = ? THEN l.amount_kobo END), 0) AS earned,
       (SELECT COUNT(*) FROM salary_credits c WHERE c.staff_id = s.id AND c.month = ?) AS credited
     FROM staff s LEFT JOIN ledger l ON l.staff_id = s.id
     WHERE s.status IN ('active','restricted') AND s.deleted_at IS NULL AND s.role != 'super_admin'${dep}
     GROUP BY s.id`
  ).bind(month, month).all();
  const { rates } = await currentRates(env);
  const rows = results.map((r) => ({
    id: r.id, full_name: r.full_name, position_title: r.position_title, photo_file_id: r.photo_file_id, pay_type: r.pay_type,
    earned_kobo: r.earned,
    estimate_kobo: estimateMonth({ earned: r.earned, payType: r.pay_type, credited: r.credited > 0, salaryKobo: salaryKoboOf(r, rates), today }),
  })).filter((r) => r.earned_kobo > 0 || r.estimate_kobo > 0);
  rows.sort((a, b) => b.earned_kobo - a.earned_kobo || b.estimate_kobo - a.estimate_kobo);
  return { month, month_name: monthName(month), items: rows.slice(0, limit), total_earned_kobo: rows.reduce((a, r) => a + r.earned_kobo, 0),
    total_estimate_kobo: rows.reduce((a, r) => a + r.estimate_kobo, 0) };
}

// ---------- monthly salary ----------
// Puts each fixed-salary person's monthly salary in their Main account, once a month. Someone who joined
// during the month gets their first full salary on the 1st of the next month (Management can add part of a month by hand).
export async function creditSalaries(env, { by = null, staffIds = null } = {}) {
  const month = lagosToday().slice(0, 7);
  const where = staffIds ? `id IN (${staffIds.map(() => '?').join(',')})` : `COALESCE(date_joined, date(created_at)) < ?`;
  const { results: people } = await env.DB.prepare(
    `SELECT id, full_name, salary_amount, salary_currency FROM staff WHERE status = 'active' AND deleted_at IS NULL
       AND COALESCE(pay_type, 'fixed') = 'fixed' AND salary_amount > 0 AND ${where}
       AND id NOT IN (SELECT staff_id FROM salary_credits WHERE month = ?)`
  ).bind(...(staffIds || [month + '-01']), month).all();
  if (!people.length) return { credited: [], skipped: [] };
  const { rates } = await currentRates(env);
  const credited = [], skipped = [];
  for (const p of people) {
    let kobo;
    try { kobo = toKobo(p.salary_amount, p.salary_currency || 'NGN', rates).kobo; } catch { skipped.push({ staff_id: p.id, reason: 'no_rate' }); continue; }
    const desc = `Salary — ${monthName(month)}${p.salary_currency && p.salary_currency !== 'NGN' ? ` [${p.salary_currency} ${Number(p.salary_amount).toLocaleString('en-US')} at ₦${Number(rates[p.salary_currency]).toLocaleString('en-US')}]` : ''}`;
    const r = await env.DB.batch([
      env.DB.prepare('INSERT OR IGNORE INTO salary_credits (staff_id, month, amount_kobo, created_by) VALUES (?,?,?,?)').bind(p.id, month, kobo, by),
      env.DB.prepare(`INSERT INTO ledger (staff_id, amount_kobo, kind, description, ref_type, ref_id, created_by, account)
        SELECT ?, ?, 'payment', ?, 'salary_credit', last_insert_rowid(), ?, 'salary' WHERE changes() = 1`).bind(p.id, kobo, desc, by),
    ]);
    if (r[0].meta.changes !== 1) continue;
    credited.push({ staff_id: p.id, amount_kobo: kobo });
    await notify(env, [p.id], `Your ${monthName(month)} salary is in your Main account`,
      `${await moneyFor(env, p.id, kobo)} is in your Main account. It stays locked until payday, then moves to your Wallet.`, '#/wallet');
  }
  if (skipped.length) await notify(env, await approverIds(env), 'Salary not added: exchange rate missing',
    `${skipped.length} salary(ies) set in another currency could not be added because there is no exchange rate. Add the rate under Currencies & rates; salaries are added again overnight.`, '#/admin/currencies');
  if (credited.length) await env.DB.prepare("INSERT INTO audit_log (actor_id, action, entity, details) VALUES (?, 'salary.credit', 'ledger', ?)")
    .bind(by, JSON.stringify({ month, count: credited.length, total_kobo: credited.reduce((a, c) => a + c.amount_kobo, 0) })).run();
  return { credited, skipped };
}

// Management can add this month's salary straight away (for example for someone who joined this month).
export async function creditSalariesRoute(request, env, ctx) {
  await needMoneyApprover(env, ctx.user);
  await requirePin(env, ctx, request);
  const b = await readJson(request);
  const ids = Array.isArray(b.staff_ids) ? b.staff_ids.map((x) => int(x, { min: 1 })).filter((x) => x !== ctx.user.id) : null;
  if (ids && !ids.length) throw bad('Choose who to add the salary for.');
  return json(await creditSalaries(env, { by: ctx.user.id, staffIds: ids }));
}

// ---------- deductions ----------
export async function createDeduction(request, env, ctx) {
  await needMoneyApprover(env, ctx.user);
  await requirePin(env, ctx, request);
  const b = await readJson(request);
  const staffId = int(b.staff_id, { min: 1, name: 'Staff' });
  if (staffId === ctx.user.id) throw forbidden('You cannot deduct from your own salary.');
  const reason = str(b.reason, { min: 10, max: 1000, name: 'Reason' });
  const advice = str(b.advice, { max: 1000, name: 'Advice' });
  const amount = nairaToKobo(b.amount);
  const s = await env.DB.prepare('SELECT id, full_name, status, pay_type FROM staff WHERE id = ? AND deleted_at IS NULL').bind(staffId).first();
  if (!s || s.status === 'exited') throw notFound('Staff member not found.');
  if ((s.pay_type || 'fixed') !== 'fixed') throw bad('Deductions are only for staff on a fixed salary.');
  const settings = await getSettings(env);
  const month = lagosToday().slice(0, 7);
  const salary = await creditedThisMonth(env, staffId, month);
  if (!salary) throw bad(`${s.full_name}'s ${monthName(month)} salary is not in their Main account yet.`);
  const limit = Math.floor((salary * maxPct(settings)) / 100);
  const already = await deductedIn(env, staffId, month);
  if (already + amount > limit) throw bad(`At most ${maxPct(settings)}% of the month's salary (${koboToNaira(limit)}) can be deducted. ${koboToNaira(Math.max(0, limit - already))} is left to deduct this month.`);
  // Only taken if the Main account still holds it (salary not yet released this month).
  const r = await env.DB.batch([
    env.DB.prepare(`INSERT INTO salary_deductions (staff_id, month, amount_kobo, reason, advice, created_by)
      SELECT ?, ?, ?, ?, ?, ? WHERE (SELECT COALESCE(SUM(amount_kobo),0) FROM ledger WHERE staff_id = ? AND account = 'salary') >= ?`)
      .bind(staffId, month, amount, reason, advice, ctx.user.id, staffId, amount),
    env.DB.prepare(`INSERT INTO ledger (staff_id, amount_kobo, kind, description, ref_type, ref_id, created_by, account)
      SELECT ?, ?, 'deduction', ?, 'deduction', last_insert_rowid(), ?, 'salary' WHERE changes() = 1`).bind(staffId, -amount, `Deduction: ${reason}`.slice(0, 300), ctx.user.id),
    env.DB.prepare(`UPDATE salary_deductions SET ledger_id = last_insert_rowid() WHERE id = (SELECT MAX(id) FROM salary_deductions WHERE staff_id = ?) AND ledger_id IS NULL AND changes() = 1`).bind(staffId),
  ]);
  if (r[0].meta.changes !== 1) throw bad('There is not enough in their Main account. This month’s salary may already have moved to the Wallet.');
  const id = r[0].meta.last_row_id;
  await audit(env, ctx, 'salary.deduct', 'salary_deduction', id, { staff: staffId, amount, month });
  await notify(env, [staffId], 'Money deducted from your salary',
    `${await moneyFor(env, staffId, amount)} was deducted from your ${monthName(month)} salary.\nWhy: ${reason}${advice ? `\nHow to do better: ${advice}` : ''}\nIf you think this is wrong, you can reply once from My wallet.`, '#/wallet');
  return json({ ok: true, id });
}

export async function listDeductions(request, env, ctx) {
  if (!(await canApproveMoney(env, ctx.user))) throw forbidden();
  const status = ctx.query.get('status') || 'all';
  const where = status === 'all' ? '' : status === 'appealed' ? "WHERE d.status = 'appealed'" : 'WHERE d.status = ?';
  const stmt = env.DB.prepare(`SELECT d.*, s.full_name, s.staff_no, c.full_name AS created_by_name, x.full_name AS decided_by_name FROM salary_deductions d
    JOIN staff s ON s.id = d.staff_id JOIN staff c ON c.id = d.created_by LEFT JOIN staff x ON x.id = d.decided_by ${where} ORDER BY d.id DESC LIMIT 300`);
  const { results } = await (status === 'all' || status === 'appealed' ? stmt : stmt.bind(status)).all();
  const appeals = (await env.DB.prepare("SELECT COUNT(*) AS n FROM salary_deductions WHERE status = 'appealed'").first()).n;
  return json({ items: results, appeals, max_pct: maxPct(await getSettings(env)), me: ctx.user.id });
}

export async function myDeductions(env, staffId) {
  const { results } = await env.DB.prepare(
    `SELECT d.id, d.month, d.amount_kobo, d.reason, d.advice, d.status, d.appeal, d.appealed_at, d.decision_note, d.decided_at, d.created_at, c.full_name AS created_by_name
     FROM salary_deductions d JOIN staff c ON c.id = d.created_by WHERE d.staff_id = ? ORDER BY d.id DESC LIMIT 24`).bind(staffId).all();
  return results;
}

export async function appealDeduction(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const text = str((await readJson(request)).text, { min: 10, max: 1500, name: 'Your reply' });
  const d = await env.DB.prepare('SELECT * FROM salary_deductions WHERE id = ?').bind(id).first();
  if (!d || d.staff_id !== ctx.user.id) throw notFound();
  if (d.status !== 'applied') throw bad('You have already replied to this deduction, or it has been decided.');
  const r = await env.DB.batch([
    env.DB.prepare("UPDATE salary_deductions SET status = 'appealed', appeal = ?, appealed_at = datetime('now') WHERE id = ? AND status = 'applied'").bind(text, id),
    auditStmt(env, ctx, 'salary.deduct.appeal', 'salary_deduction', id, {}),
  ]);
  if (r[0].meta.changes !== 1) throw bad('You have already replied to this deduction.');
  await notify(env, (await approverIds(env)).filter((x) => x !== ctx.user.id), 'A deduction was appealed',
    `${ctx.user.full_name} replied to a ${koboToNaira(d.amount_kobo)} deduction: “${text.slice(0, 160)}”`, '#/admin/main?tab=deductions');
  return json({ ok: true });
}

// Keep the deduction, or give the money back (to the Main account if this month's salary is still there,
// otherwise to the Wallet).
export async function decideDeduction(request, env, ctx) {
  await needMoneyApprover(env, ctx.user);
  await requirePin(env, ctx, request);
  const id = int(ctx.params.id, { min: 1 });
  const b = await readJson(request);
  const refund = b.refund === true;
  const note = str(b.note, { max: 1000, name: 'Note' });
  if (!refund && note.length < 5) throw bad('Explain in a few words why the deduction stays.');
  const d = await env.DB.prepare('SELECT * FROM salary_deductions WHERE id = ?').bind(id).first();
  if (!d) throw notFound();
  if (d.staff_id === ctx.user.id) throw forbidden('You cannot decide on your own deduction.');
  if (!['applied', 'appealed'].includes(d.status)) throw bad('This deduction has already been decided.');
  const stmts = [env.DB.prepare("UPDATE salary_deductions SET status = ?, decided_by = ?, decision_note = ?, decided_at = datetime('now') WHERE id = ? AND status IN ('applied','appealed')")
    .bind(refund ? 'refunded' : 'kept', ctx.user.id, note, id)];
  let account = 'salary';
  if (refund) {
    const moved = await env.DB.prepare("SELECT 1 FROM ledger WHERE staff_id = ? AND kind = 'salary_release' AND account = 'salary' AND id > ? LIMIT 1").bind(d.staff_id, d.ledger_id || 0).first();
    account = moved ? 'wallet' : 'salary';
    stmts.push(env.DB.prepare(`INSERT INTO ledger (staff_id, amount_kobo, kind, description, ref_type, ref_id, created_by, account)
      SELECT ?, ?, 'deduction_refund', 'Deduction given back', 'deduction', ?, ?, ? WHERE changes() = 1`).bind(d.staff_id, d.amount_kobo, id, ctx.user.id, account));
  }
  stmts.push(auditStmt(env, ctx, refund ? 'salary.deduct.refund' : 'salary.deduct.keep', 'salary_deduction', id, { amount: d.amount_kobo }));
  const r = await env.DB.batch(stmts);
  if (r[0].meta.changes !== 1) throw bad('This deduction has already been decided.');
  await notify(env, [d.staff_id], refund ? 'Deduction given back' : 'Deduction kept',
    refund ? `${await moneyFor(env, d.staff_id, d.amount_kobo)} has been given back to your ${account === 'salary' ? 'Main account' : 'Wallet'}.${note ? ' ' + note : ''}`
      : `Management reviewed your reply and kept the ${await moneyFor(env, d.staff_id, d.amount_kobo)} deduction. ${note}`, '#/wallet');
  return json({ ok: true, status: refund ? 'refunded' : 'kept', account });
}

// ---------- Revenue: everything a staff member has earned since they joined ----------
// Counts pay that came in (salary, performance pay, bonuses, task pay, commission, allowances, other).
// Advances, loans and expense refunds are not earnings and are left out; deductions are shown separately.
const REVENUE_TYPES = [
  ['salary', 'Salary'], ['performance', 'Performance pay'], ['bonus', 'Bonuses'], ['task', 'Task pay'],
  ['commission', 'Commission'], ['allowance', 'Allowances'], ['other', 'Other pay'],
];
export async function myRevenue(request, env, ctx) {
  const u = ctx.user, today = lagosToday(), month = today.slice(0, 7), year = today.slice(0, 4);
  const lagosMonth = "strftime('%Y-%m', datetime(l.created_at, '+1 hour'))";
  const [rows, ded, credited] = await env.DB.batch([
    env.DB.prepare(
      `SELECT ${lagosMonth} AS m,
         CASE WHEN l.ref_type = 'salary_credit' THEN 'salary' ELSE COALESCE(p.category, 'other') END AS cat,
         SUM(l.amount_kobo) AS k, COUNT(*) AS n
       FROM ledger l LEFT JOIN payments p ON l.ref_type = 'payment' AND p.id = l.ref_id
       WHERE l.staff_id = ? AND l.kind = 'payment' GROUP BY m, cat`).bind(u.id),
    env.DB.prepare("SELECT COALESCE(SUM(amount_kobo),0) AS k FROM ledger WHERE staff_id = ? AND kind IN ('deduction','deduction_refund')").bind(u.id),
    env.DB.prepare('SELECT COUNT(*) AS n FROM salary_credits WHERE staff_id = ? AND month = ?').bind(u.id, month),
  ]);
  const known = new Set(REVENUE_TYPES.map(([k]) => k));
  const byType = Object.fromEntries(REVENUE_TYPES.map(([k]) => [k, { kobo: 0, count: 0 }]));
  const byMonth = {};
  for (const r of rows.results) {
    if (r.cat === 'refund') continue; // money paid back for spending, not earnings
    const cat = known.has(r.cat) ? r.cat : 'other';
    byType[cat].kobo += r.k; byType[cat].count += r.n;
    byMonth[r.m] = (byMonth[r.m] || 0) + r.k;
  }
  // Every month from the one they joined (or their first payment) to now, at most 36.
  const joined = (u.date_joined || '').slice(0, 7);
  const firstPaid = Object.keys(byMonth).sort()[0];
  let start = [joined, firstPaid].filter(Boolean).sort()[0] || month;
  const months = [];
  for (let [y, m] = start.split('-').map(Number); `${y}-${String(m).padStart(2, '0')}` <= month; m === 12 ? (y++, m = 1) : m++) months.push(`${y}-${String(m).padStart(2, '0')}`);
  const shownMonths = months.slice(-36);
  const total = Object.values(byType).reduce((a, t) => a + t.kobo, 0);
  const deductions = -ded.results[0].k; // positive number: what was taken and not given back
  const { rates } = await currentRates(env);
  const payType = u.pay_type || 'fixed';
  const monthEarned = byMonth[month] || 0;
  const monthEstimate = estimateMonth({ earned: monthEarned, payType, credited: credited.results[0].n > 0, salaryKobo: salaryKoboOf(u, rates), today });
  // The rest of the year at the current rate: fixed salary = this month's estimate; performance = average of the last 3 months.
  const remaining = 12 - Number(month.slice(5, 7));
  const recent = [monthEstimate, ...months.slice(-4, -1).reverse().map((m) => byMonth[m] || 0)].slice(0, payType === 'performance' ? 3 : 1);
  const rate = Math.round(recent.reduce((a, k) => a + k, 0) / Math.max(1, recent.length));
  const earnedThisYear = Object.entries(byMonth).filter(([m]) => m.startsWith(year) && m !== month).reduce((a, [, k]) => a + k, 0);
  const worked = months.filter((m) => m !== month || monthEarned > 0).length || 1;
  return json({
    pay_type: payType,
    joined: u.date_joined || null,
    since: start,
    total_kobo: total,
    deductions_kobo: deductions,
    net_kobo: total - deductions,
    average_month_kobo: Math.round(total / worked),
    by_type: REVENUE_TYPES.map(([key, label]) => ({ key, label, kobo: byType[key].kobo, count: byType[key].count })).filter((t) => t.kobo > 0 || t.key === (payType === 'performance' ? 'performance' : 'salary')),
    by_month: shownMonths.map((m) => ({ month: m, kobo: byMonth[m] || 0 })),
    estimate: {
      month: month, month_earned_kobo: monthEarned, month_kobo: monthEstimate,
      year: year, year_earned_kobo: earnedThisYear + monthEarned, year_kobo: earnedThisYear + monthEstimate + rate * remaining,
    },
  });
}
