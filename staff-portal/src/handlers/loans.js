// Salary advances and loans, and expense claims.
// An advance or loan, once approved, is paid into the Wallet and paid back automatically each month:
// the amount due is taken from the Salary account when salary is released, and from the Wallet
// (on payday, before a withdrawal, and in the nightly job). Missed amounts carry over to the next month.
// An expense claim with a receipt photo, once approved, is paid back into the Wallet.
import {
  json, readJson, str, int, oneOf, bad, forbidden, notFound, dateStr, auditStmt, audit, notify,
  getSettings, lagosToday, addDays, nairaToKobo, koboToNaira, balanceOf,
} from '../lib.js';
import { requirePin } from './security.js';
import { needMoneyApprover, canApproveMoney, approverIds } from './approvals.js';
import { currencyCode, currentRates, moneyFor, canSeeNairaFor, fxForUser } from './fx.js';

const thisMonth = () => lagosToday().slice(0, 7);
const addMonths = (m, n) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo - 1 + n, 1)).toISOString().slice(0, 7); };
const monthsBetween = (a, b) => { const [y1, m1] = a.split('-').map(Number); const [y2, m2] = b.split('-').map(Number); return (y2 - y1) * 12 + (m2 - m1); };
const monthName = (m) => new Date(m + '-15T12:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const KIND = { advance: 'salary advance', loan: 'staff loan' };

// Staff may type an amount in their own currency; it is converted to Naira at today's rate.
async function amountFromUser(env, u, b, name = 'Amount') {
  const cur = b.currency ? currencyCode(b.currency) : 'NGN';
  if (cur === 'NGN') {
    if (!canSeeNairaFor(u) && (await fxForUser(env, u)).mine !== 'NGN') throw bad('Enter the amount in your own currency.');
    return nairaToKobo(b.amount, name);
  }
  const { rates } = await currentRates(env);
  const n = Number(String(b.amount ?? '').replace(/[,\s]/g, ''));
  if (!rates[cur] || !isFinite(n) || n <= 0) throw bad(`Enter a valid ${name.toLowerCase()}.`);
  return Math.round(n * rates[cur] * 100);
}

async function accountBalance(env, staffId, account) {
  return (await env.DB.prepare('SELECT COALESCE(SUM(amount_kobo),0) AS b FROM ledger WHERE staff_id = ? AND account = ?').bind(staffId, account).first()).b;
}
async function repaidOf(env, loanId) {
  return (await env.DB.prepare("SELECT COALESCE(-SUM(amount_kobo),0) AS k FROM ledger WHERE kind = 'loan_repayment' AND ref_type = 'loan' AND ref_id = ?").bind(loanId).first()).k;
}
// What should have been paid back by the end of this month (arrears from missed months included).
function dueBy(loan, month, repaid) {
  if (!loan.first_month || month < loan.first_month) return 0;
  const months = Math.min(monthsBetween(loan.first_month, month) + 1, loan.months);
  const expected = Math.min(loan.monthly_kobo * months, loan.amount_kobo);
  return Math.max(0, Math.min(expected - repaid, loan.amount_kobo - repaid));
}

async function finishIfRepaid(env, loan) {
  if ((await repaidOf(env, loan.id)) < loan.amount_kobo) return false;
  const r = await env.DB.prepare("UPDATE loans SET status = 'repaid', repaid_at = datetime('now') WHERE id = ? AND status = 'active'").bind(loan.id).run();
  if (r.meta.changes) await notify(env, [loan.staff_id], `Your ${KIND[loan.kind]} is fully paid back`, `Well done. Your ${KIND[loan.kind]} of ${await moneyFor(env, loan.staff_id, loan.amount_kobo)} is fully paid back.`, '#/loans');
  return true;
}

// Takes the repayment that is due from one account. Returns the amount taken.
export async function collectRepayment(env, staffId, account = 'wallet', by = null, { extraKobo = 0 } = {}) {
  const loan = await env.DB.prepare("SELECT * FROM loans WHERE staff_id = ? AND status = 'active' ORDER BY id LIMIT 1").bind(staffId).first();
  if (!loan) return 0;
  const repaid = await repaidOf(env, loan.id);
  if (repaid >= loan.amount_kobo) { await finishIfRepaid(env, loan); return 0; }
  const due = Math.min(dueBy(loan, thisMonth(), repaid) + extraKobo, loan.amount_kobo - repaid);
  const take = Math.min(due, await accountBalance(env, staffId, account));
  if (take <= 0) return 0;
  const label = `${loan.kind === 'advance' ? 'Salary advance' : 'Loan'} repayment${extraKobo ? ' (paid early)' : ''}${account === 'salary' ? ' (from salary)' : ''}`;
  const r = await env.DB.prepare(
    `INSERT INTO ledger (staff_id, amount_kobo, kind, description, ref_type, ref_id, created_by, account)
     SELECT ?, ?, 'loan_repayment', ?, 'loan', ?, ?, ? WHERE (SELECT COALESCE(SUM(amount_kobo),0) FROM ledger WHERE staff_id = ? AND account = ?) >= ?`
  ).bind(staffId, -take, label, loan.id, by, account, staffId, account, take).run();
  if (r.meta.changes !== 1) return 0;
  const left = loan.amount_kobo - repaid - take;
  if (!(await finishIfRepaid(env, loan)) && !extraKobo) {
    await notify(env, [staffId], 'Repayment taken', `${await moneyFor(env, staffId, take)} was taken from your ${account === 'salary' ? 'salary' : 'Wallet'} to pay back your ${KIND[loan.kind]}. ${await moneyFor(env, staffId, left)} is left to pay.`, '#/loans');
  }
  return take;
}

// What is still owed on the person's active advance or loan (0 if none).
export async function loanLeft(env, staffId) {
  const loan = await env.DB.prepare("SELECT * FROM loans WHERE staff_id = ? AND status = 'active' ORDER BY id LIMIT 1").bind(staffId).first();
  if (!loan) return { loan: null, left: 0 };
  return { loan, left: Math.max(0, loan.amount_kobo - (await repaidOf(env, loan.id))) };
}
// When someone leaves, Management may choose not to collect the rest of a loan.
export async function writeOffLoan(env, staffId, by) {
  const { loan, left } = await loanLeft(env, staffId);
  if (!loan || left <= 0) return 0;
  await env.DB.prepare("UPDATE loans SET status = 'written_off', decision_note = ?, repaid_at = datetime('now') WHERE id = ? AND status = 'active'")
    .bind(`Not collected when leaving (${koboToNaira(left)} written off).`, loan.id).run();
  return left;
}

// Nightly job: take what is due from the Wallet for everyone with an active advance or loan.
export async function loanRepaymentsCron(env) {
  const { results } = await env.DB.prepare("SELECT DISTINCT staff_id FROM loans WHERE status = 'active'").all();
  let total = 0;
  for (const r of results) total += await collectRepayment(env, r.staff_id, 'wallet');
  return total;
}

function loanView(l, repaid) {
  const month = thisMonth();
  return { ...l, repaid_kobo: repaid, remaining_kobo: Math.max(0, l.amount_kobo - repaid), due_now_kobo: l.status === 'active' ? dueBy(l, month, repaid) : 0,
    first_month_name: l.first_month ? monthName(l.first_month) : null, last_month_name: l.first_month ? monthName(addMonths(l.first_month, l.months - 1)) : null };
}

async function eligibility(env, u, settings) {
  if (settings.loans_enabled === '0') return 'Salary advances and loans are switched off at the moment.';
  if (u.status !== 'active') return 'Your account must be active to ask for an advance or a loan.';
  const days = Number(settings.loan_min_service_days) || 0;
  if (days && (!u.date_joined || addDays(u.date_joined, days) > lagosToday())) return `You can ask for an advance or a loan once you have worked here for ${days} days.`;
  const open = await env.DB.prepare("SELECT status FROM loans WHERE staff_id = ? AND status IN ('pending','active') LIMIT 1").bind(u.id).first();
  if (open) return open.status === 'pending' ? 'You already have a request waiting for a decision.' : 'Pay back your current advance or loan before you ask for another one.';
  return '';
}

// ---------- staff ----------
export async function myLoans(request, env, ctx) {
  const settings = await getSettings(env);
  const { results } = await env.DB.prepare('SELECT * FROM loans WHERE staff_id = ? ORDER BY id DESC LIMIT 50').bind(ctx.user.id).all();
  const items = [];
  for (const l of results) items.push(loanView(l, l.status === 'pending' || l.status === 'rejected' || l.status === 'cancelled' ? 0 : await repaidOf(env, l.id)));
  return json({ items, rules: { enabled: settings.loans_enabled !== '0', max_kobo: Number(settings.loan_max_kobo), max_months: Number(settings.loan_max_months) || 1, min_service_days: Number(settings.loan_min_service_days) || 0 },
    not_eligible: await eligibility(env, ctx.user, settings) });
}

export async function requestLoan(request, env, ctx) {
  const u = ctx.user;
  const settings = await getSettings(env);
  const why = await eligibility(env, u, settings);
  if (why) throw bad(why);
  const b = await readJson(request);
  const kind = oneOf(b.kind, ['advance', 'loan'], 'Type');
  const amount = await amountFromUser(env, u, b);
  const maxMonths = Math.max(1, Number(settings.loan_max_months) || 1);
  const months = kind === 'advance' ? 1 : int(b.months, { min: 2, max: Math.max(2, maxMonths), name: 'Number of months' });
  if (kind === 'loan' && maxMonths < 2) throw bad('Only salary advances are allowed at the moment.');
  const max = Number(settings.loan_max_kobo);
  if (amount < 100000) throw bad(`The smallest amount is ${await moneyFor(env, u.id, 100000)}.`);
  if (amount > max) throw bad(`The most you can ask for is ${await moneyFor(env, u.id, max)}.`);
  const reason = str(b.reason, { min: 10, max: 1000, name: 'Reason' });
  const monthly = Math.ceil(amount / months);
  const r = await env.DB.prepare(
    `INSERT INTO loans (staff_id, kind, amount_kobo, months, monthly_kobo, reason)
     SELECT ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM loans WHERE staff_id = ? AND status IN ('pending','active'))`
  ).bind(u.id, kind, amount, months, monthly, reason, u.id).run();
  if (r.meta.changes !== 1) throw bad('You already have an advance or loan open.');
  const id = r.meta.last_row_id;
  await audit(env, ctx, 'loan.request', 'loan', id, { kind, amount, months });
  await notify(env, (await approverIds(env)).filter((x) => x !== u.id), kind === 'advance' ? 'Salary advance request' : 'Loan request',
    `${u.full_name} asked for a ${KIND[kind]} of ${koboToNaira(amount)}${months > 1 ? `, paid back over ${months} months` : ''}. Reason: ${reason.slice(0, 120)}`, '#/admin/loans');
  return json({ ok: true, id });
}

export async function cancelLoan(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const r = await env.DB.prepare("UPDATE loans SET status = 'cancelled', decided_at = datetime('now') WHERE id = ? AND staff_id = ? AND status = 'pending'").bind(id, ctx.user.id).run();
  if (r.meta.changes !== 1) throw bad('Only a request that is still waiting can be cancelled.');
  await audit(env, ctx, 'loan.cancel', 'loan', id, '');
  return json({ ok: true });
}

// Pay back early from the Wallet (all of it, or an amount).
export async function repayLoan(request, env, ctx) {
  await requirePin(env, ctx, request);
  const id = int(ctx.params.id, { min: 1 });
  const loan = await env.DB.prepare("SELECT * FROM loans WHERE id = ? AND staff_id = ? AND status = 'active'").bind(id, ctx.user.id).first();
  if (!loan) throw notFound('This advance or loan is not active.');
  const b = await readJson(request);
  const left = loan.amount_kobo - (await repaidOf(env, id));
  const amount = b.all ? left : Math.min(await amountFromUser(env, ctx.user, b), left);
  if (amount <= 0) throw bad('Enter an amount to pay back.');
  if (amount > (await balanceOf(env, ctx.user.id))) throw bad('Your Wallet does not have enough money for this.');
  // Anything due this month is taken first; the rest counts as paying early.
  const repaid = await repaidOf(env, id);
  const due = dueBy(loan, thisMonth(), repaid);
  const taken = await collectRepayment(env, ctx.user.id, 'wallet', ctx.user.id, { extraKobo: Math.max(0, amount - due) });
  if (!taken) throw bad('The repayment could not be taken. Check your Wallet balance and try again.');
  await audit(env, ctx, 'loan.repay', 'loan', id, { amount: taken });
  return json({ ok: true, taken_kobo: taken, remaining_kobo: Math.max(0, left - taken) });
}

// ---------- management ----------
export async function listLoans(request, env, ctx) {
  if (!(await canApproveMoney(env, ctx.user))) throw forbidden('Only payment approvers can see advances and loans.');
  const tab = oneOf(ctx.query.get('status') || 'pending', ['pending', 'active', 'closed'], 'Status');
  const where = tab === 'closed' ? "l.status IN ('repaid','rejected','cancelled','written_off')" : 'l.status = ?';
  const stmt = env.DB.prepare(`SELECT l.*, s.full_name, s.staff_no, s.pay_type, d.full_name AS decided_by_name FROM loans l JOIN staff s ON s.id = l.staff_id
    LEFT JOIN staff d ON d.id = l.decided_by WHERE ${where} ORDER BY l.id DESC LIMIT 300`);
  const { results } = await (tab === 'closed' ? stmt : stmt.bind(tab)).all();
  const items = [];
  for (const l of results) items.push(loanView(l, ['active', 'repaid'].includes(l.status) ? await repaidOf(env, l.id) : 0));
  const out = (await env.DB.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(amount_kobo),0) AS lent FROM loans WHERE status = 'active'").first());
  let owed = 0;
  if (tab === 'active') owed = items.reduce((a, l) => a + l.remaining_kobo, 0);
  return json({ items, me: ctx.user.id, active_count: out.n, owed_kobo: owed });
}

export async function decideLoan(request, env, ctx) {
  await needMoneyApprover(env, ctx.user);
  await requirePin(env, ctx, request);
  const id = int(ctx.params.id, { min: 1 });
  const b = await readJson(request);
  const approve = b.approve === true;
  const note = str(b.note, { max: 500, name: 'Note' });
  const l = await env.DB.prepare('SELECT l.*, s.full_name, s.status AS staff_status FROM loans l JOIN staff s ON s.id = l.staff_id WHERE l.id = ?').bind(id).first();
  if (!l) throw notFound();
  if (l.staff_id === ctx.user.id) throw forbidden('You cannot decide your own request.');
  if (l.status !== 'pending') throw bad('This request has already been decided.');
  if (approve && l.staff_status !== 'active') throw bad('This staff member is not active.');
  if (!approve && note.length < 5) throw bad('Please write a short reason for the staff member.');
  // Repayments start the month after the money is paid.
  const first = addMonths(thisMonth(), 1);
  const stmts = [env.DB.prepare("UPDATE loans SET status = ?, first_month = ?, decided_by = ?, decision_note = ?, decided_at = datetime('now') WHERE id = ? AND status = 'pending'")
    .bind(approve ? 'active' : 'rejected', approve ? first : null, ctx.user.id, note, id)];
  if (approve) stmts.push(env.DB.prepare(`INSERT INTO ledger (staff_id, amount_kobo, kind, description, ref_type, ref_id, created_by, account)
    SELECT ?, ?, 'loan', ?, 'loan', ?, ?, 'wallet' WHERE changes() = 1`).bind(l.staff_id, l.amount_kobo, l.kind === 'advance' ? 'Salary advance' : `Staff loan (${l.months} months)`, id, ctx.user.id));
  stmts.push(auditStmt(env, ctx, approve ? 'loan.approve' : 'loan.reject', 'loan', id, { amount: l.amount_kobo, staff: l.staff_id }));
  const res = await env.DB.batch(stmts);
  if (res[0].meta.changes !== 1) throw bad('This request has already been decided.');
  const m = await moneyFor(env, l.staff_id, l.amount_kobo), each = await moneyFor(env, l.staff_id, l.monthly_kobo);
  await notify(env, [l.staff_id], approve ? `Your ${KIND[l.kind]} was approved` : `Your ${KIND[l.kind]} was not approved`,
    approve ? `${m} is now in your Wallet. ${l.months === 1 ? `It will be paid back from your pay in ${monthName(first)}.` : `${each} will be paid back each month from ${monthName(first)} to ${monthName(addMonths(first, l.months - 1))}.`}${note ? ' ' + note : ''}`
      : `Reason: ${note}`, '#/loans');
  return json({ ok: true, status: approve ? 'active' : 'rejected' });
}

// ---------- expense claims ----------
const EXPENSE_CATEGORIES = ['transport', 'fuel', 'data_airtime', 'meals', 'supplies', 'delivery', 'accommodation', 'other'];

export async function myExpenses(request, env, ctx) {
  const settings = await getSettings(env);
  const { results } = await env.DB.prepare('SELECT * FROM expenses WHERE staff_id = ? ORDER BY id DESC LIMIT 100').bind(ctx.user.id).all();
  return json({ items: results, enabled: settings.expenses_enabled !== '0', categories: EXPENSE_CATEGORIES });
}

export async function claimExpense(request, env, ctx) {
  const u = ctx.user;
  if ((await getSettings(env)).expenses_enabled === '0') throw bad('Expense claims are switched off at the moment.');
  if (u.status !== 'active') throw forbidden('Your account must be active to claim expenses.');
  const b = await readJson(request);
  const category = oneOf(b.category, EXPENSE_CATEGORIES, 'Category');
  const spentOn = dateStr(b.spent_on, 'Date spent');
  const today = lagosToday();
  if (spentOn > today) throw bad('The date spent cannot be in the future.');
  if (spentOn < addDays(today, -90)) throw bad('Claims must be made within 90 days of spending the money.');
  const amount = await amountFromUser(env, u, b);
  if (amount < 10000) throw bad(`The smallest claim is ${await moneyFor(env, u.id, 10000)}.`);
  if (amount > 100000000) throw bad('This claim is too large. Please speak to Finance.');
  const description = str(b.description, { min: 5, max: 1000, name: 'What the money was for' });
  if (!b.receipt_file_id) throw bad('Please attach a photo of the receipt.');
  const fileId = int(b.receipt_file_id, { min: 1, name: 'Receipt' });
  const f = await env.DB.prepare("SELECT id FROM files WHERE id = ? AND owner_id = ? AND purpose = 'receipt'").bind(fileId, u.id).first();
  if (!f) throw bad('Please attach a photo of the receipt.');
  const used = await env.DB.prepare("SELECT 1 FROM expenses WHERE receipt_file_id = ? AND status != 'cancelled'").bind(fileId).first();
  if (used) throw bad('This receipt is already attached to another claim.');
  const r = await env.DB.prepare('INSERT INTO expenses (staff_id, spent_on, category, amount_kobo, description, receipt_file_id) VALUES (?,?,?,?,?,?)')
    .bind(u.id, spentOn, category, amount, description, fileId).run();
  const id = r.meta.last_row_id;
  await audit(env, ctx, 'expense.claim', 'expense', id, { amount, category });
  await notify(env, (await approverIds(env)).filter((x) => x !== u.id), 'Expense claim', `${u.full_name} claimed ${koboToNaira(amount)} for ${category.replace('_', ' / ')}: ${description.slice(0, 100)}`, '#/admin/expenses');
  return json({ ok: true, id });
}

export async function cancelExpense(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const r = await env.DB.prepare("UPDATE expenses SET status = 'cancelled', decided_at = datetime('now') WHERE id = ? AND staff_id = ? AND status = 'pending'").bind(id, ctx.user.id).run();
  if (r.meta.changes !== 1) throw bad('Only a claim that is still waiting can be cancelled.');
  return json({ ok: true });
}

export async function listExpenses(request, env, ctx) {
  if (!(await canApproveMoney(env, ctx.user))) throw forbidden('Only payment approvers can see expense claims.');
  const status = oneOf(ctx.query.get('status') || 'pending', ['pending', 'approved', 'rejected'], 'Status');
  const { results } = await env.DB.prepare(`SELECT e.*, s.full_name, s.staff_no, d.full_name AS decided_by_name FROM expenses e JOIN staff s ON s.id = e.staff_id
    LEFT JOIN staff d ON d.id = e.decided_by WHERE e.status = ? ORDER BY e.id DESC LIMIT 300`).bind(status).all();
  return json({ items: results, me: ctx.user.id });
}

export async function decideExpense(request, env, ctx) {
  await needMoneyApprover(env, ctx.user);
  await requirePin(env, ctx, request);
  const id = int(ctx.params.id, { min: 1 });
  const b = await readJson(request);
  const approve = b.approve === true;
  const note = str(b.note, { max: 500, name: 'Note' });
  const e = await env.DB.prepare('SELECT * FROM expenses WHERE id = ?').bind(id).first();
  if (!e) throw notFound();
  if (e.staff_id === ctx.user.id) throw forbidden('You cannot approve your own claim.');
  if (e.status !== 'pending') throw bad('This claim has already been decided.');
  if (!approve && note.length < 5) throw bad('Please write a short reason for the staff member.');
  const stmts = [env.DB.prepare("UPDATE expenses SET status = ?, decided_by = ?, decision_note = ?, decided_at = datetime('now') WHERE id = ? AND status = 'pending'")
    .bind(approve ? 'approved' : 'rejected', ctx.user.id, note, id)];
  if (approve) stmts.push(env.DB.prepare(`INSERT INTO ledger (staff_id, amount_kobo, kind, description, ref_type, ref_id, created_by, account)
    SELECT ?, ?, 'expense', ?, 'expense', ?, ?, 'wallet' WHERE changes() = 1`).bind(e.staff_id, e.amount_kobo, `Expense refund: ${e.description}`.slice(0, 300), id, ctx.user.id));
  stmts.push(auditStmt(env, ctx, approve ? 'expense.approve' : 'expense.reject', 'expense', id, { amount: e.amount_kobo, staff: e.staff_id }));
  const res = await env.DB.batch(stmts);
  if (res[0].meta.changes !== 1) throw bad('This claim has already been decided.');
  await notify(env, [e.staff_id], approve ? 'Expense claim approved' : 'Expense claim not approved',
    approve ? `${await moneyFor(env, e.staff_id, e.amount_kobo)} has been paid back into your Wallet.${note ? ' ' + note : ''}` : `Your claim for ${await moneyFor(env, e.staff_id, e.amount_kobo)} was not approved. Reason: ${note}`, '#/expenses');
  return json({ ok: true, status: approve ? 'approved' : 'rejected' });
}
