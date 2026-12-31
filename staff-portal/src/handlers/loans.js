// Salary advances and loans, and expense claims.
// An advance or loan, once approved, is paid into the Wallet and paid back automatically each month:
// the amount due is taken from the Main account when salary is released, and from the Wallet
// (on payday, before a withdrawal, and in the nightly job). Missed amounts carry over to the next month.
// An expense claim with a receipt photo, once approved, is paid back into the Wallet.
import {
  json, readJson, str, int, oneOf, bad, forbidden, notFound, dateStr, auditStmt, audit, notify,
  getSettings, lagosToday, addDays, nairaToKobo, koboToNaira, balanceOf,
} from '../lib.js';
import { requirePin } from './security.js';
import { needMoneyApprover, canApproveMoney, approverIds } from './approvals.js';
import { currencyCode, currentRates, moneyFor, canSeeNairaFor, fxForUser } from './fx.js';
import { paystack } from './wallet.js';

const thisMonth = () => lagosToday().slice(0, 7);
const addMonths = (m, n) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo - 1 + n, 1)).toISOString().slice(0, 7); };
const monthsBetween = (a, b) => { const [y1, m1] = a.split('-').map(Number); const [y2, m2] = b.split('-').map(Number); return (y2 - y1) * 12 + (m2 - m1); };
const monthName = (m) => new Date(m + '-15T12:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const KIND = { advance: 'salary advance', loan: 'staff loan' };
const GRACE_DAYS = 3; // a repayment still unpaid this many days after its due date counts as late
// Repayments are due on payday each month.
const dueDay = (settings) => { const d = Number(settings.payout_day); return d >= 1 && d <= 28 ? d : 28; };
const dueDateOf = (month, settings) => `${month}-${String(dueDay(settings)).padStart(2, '0')}`;
const niceDate = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
// The next repayment still to be made: its date and amount.
function nextDue(loan, repaid, settings) {
  if (!loan.first_month || loan.status !== 'active') return null;
  for (let i = 0; i < loan.months; i++) {
    const expected = Math.min(loan.monthly_kobo * (i + 1), loan.amount_kobo);
    if (expected > repaid) {
      const month = addMonths(loan.first_month, i);
      return { date: dueDateOf(month, settings), amount_kobo: expected - repaid, month };
    }
  }
  return null;
}
const roundUp1000 = (k) => Math.ceil(k / 100000) * 100000;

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
  if (r.meta.changes) {
    await notify(env, [loan.staff_id], `Your ${KIND[loan.kind]} is fully paid back`, `Well done. Your ${KIND[loan.kind]} of ${await moneyFor(env, loan.staff_id, loan.amount_kobo)} is fully paid back.`, '#/loans');
    await updateRecord(env, loan).catch((e) => console.log('loan record', e?.message));
  }
  return true;
}

// Like a loan company: paying on time raises the person's limit; paying late does not,
// late loans in a row lower it, and too many pause borrowing until Management opens it again.
async function updateRecord(env, loan) {
  const settings = await getSettings(env);
  const fresh = await env.DB.prepare('SELECT late_months FROM loans WHERE id = ?').bind(loan.id).first();
  const s = await env.DB.prepare('SELECT id, full_name, advance_eligible, advance_limit_kobo, loan_eligible, loan_limit_kobo, loan_cap_kobo, loan_late_streak FROM staff WHERE id = ?').bind(loan.staff_id).first();
  if (!s) return;
  const pct = Math.max(0, Number(settings.loan_growth_pct) || 0);
  const isAdv = loan.kind === 'advance';
  const col = isAdv ? 'advance_limit_kobo' : 'loan_limit_kobo';
  if (!fresh.late_months) {
    // On time: the limit for this kind (advance or loan) goes up.
    let limit = s[col];
    if ((isAdv ? s.advance_eligible : s.loan_eligible) && pct > 0 && limit > 0) {
      const grown = roundUp1000(limit * (1 + pct / 100));
      limit = s.loan_cap_kobo > 0 ? Math.max(limit, Math.min(grown, s.loan_cap_kobo)) : grown;
    }
    await env.DB.prepare(`UPDATE staff SET loan_on_time = loan_on_time + 1, loan_late_streak = 0, ${col} = ? WHERE id = ?`).bind(limit, s.id).run();
    if (limit > s[col]) await notify(env, [s.id], isAdv ? 'Your salary advance limit has gone up' : 'Your loan limit has gone up', `Thank you for paying back on time. You can now ${isAdv ? 'take a salary advance of' : 'borrow'} up to ${await moneyFor(env, s.id, limit)}.`, '#/loans');
    return;
  }
  // Late: two late in a row lower both limits; too many pause all borrowing.
  const streak = s.loan_late_streak + 1;
  const pause = Math.max(1, Number(settings.loan_late_pause) || 3);
  const down = (k) => (streak >= 2 && pct > 0 ? Math.floor((k * (1 - pct / 100)) / 100000) * 100000 : k);
  const adv = down(s.advance_limit_kobo), lim = down(s.loan_limit_kobo);
  const paused = streak >= pause;
  await env.DB.prepare('UPDATE staff SET loan_late = loan_late + 1, loan_late_streak = ?, advance_limit_kobo = ?, loan_limit_kobo = ?, advance_eligible = ?, loan_eligible = ? WHERE id = ?')
    .bind(streak, adv, lim, paused ? 0 : s.advance_eligible, paused ? 0 : s.loan_eligible, s.id).run();
  if (paused && (s.advance_eligible || s.loan_eligible)) {
    await notify(env, [s.id], 'Borrowing is paused for you', 'Some of your recent repayments were late, so salary advances and loans are paused for now. Management can open them again. Paying on time keeps your limit growing.', '#/loans');
    await notify(env, (await approverIds(env)).filter((x) => x !== s.id), 'Borrowing paused', `${s.full_name} paid back ${streak} times late in a row, so their salary advances and loans were paused. You can open them again under Advances & loans → Who can borrow.`, '#/admin/loans?tab=people');
  } else if (adv < s.advance_limit_kobo || lim < s.loan_limit_kobo) {
    await notify(env, [s.id], 'Your borrowing limit has gone down', 'Some repayments were late twice in a row, so your limit is lower for now. Pay on time and it will grow again.', '#/loans');
  } else {
    await notify(env, [s.id], 'Your limit stays the same', 'Some repayments were late, so your limit did not go up this time. Pay on time next time and it will grow.', '#/loans');
  }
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

// Nightly job: take what is due from the Wallet for everyone with an active advance or loan,
// then send reminders (3 days before, on the day) and record late repayments.
export async function loanRepaymentsCron(env) {
  const { results } = await env.DB.prepare("SELECT DISTINCT staff_id FROM loans WHERE status = 'active'").all();
  let total = 0;
  for (const r of results) total += await collectRepayment(env, r.staff_id, 'wallet');
  await loanReminders(env).catch((e) => console.log('loan reminders failed', e?.message));
  return total;
}

export async function loanReminders(env, today = lagosToday()) {
  const settings = await getSettings(env);
  const month = today.slice(0, 7), day = Number(today.slice(8, 10)), due = dueDay(settings);
  const { results } = await env.DB.prepare("SELECT * FROM loans WHERE status = 'active'").all();
  let sent = 0;
  for (const loan of results) {
    const repaid = await repaidOf(env, loan.id);
    const owed = dueBy(loan, month, repaid);
    if (owed <= 0) continue;
    // Late: a repayment still unpaid GRACE_DAYS after its due date (this month's, or last month's).
    const lateMonth = day >= due + GRACE_DAYS ? month : addMonths(month, -1);
    const overdue = dueBy(loan, lateMonth, repaid);
    let key = null, title, body;
    if (overdue > 0 && loan.last_late_month !== lateMonth) {
      await env.DB.prepare('UPDATE loans SET late_months = late_months + 1, last_late_month = ? WHERE id = ?').bind(lateMonth, loan.id).run();
      key = lateMonth + ':late'; title = 'Your loan repayment is late';
      body = `${await moneyFor(env, loan.staff_id, overdue)} was due on ${niceDate(dueDateOf(lateMonth, settings))} and has not been paid. Please pay it now in the portal (Advances & loans → Pay now). Late repayments stop your loan limit from going up.`;
    } else if (day === due - 3 || day === due) {
      const m = await moneyFor(env, loan.staff_id, owed), date = niceDate(dueDateOf(month, settings));
      key = month + (day === due ? ':today' : ':soon');
      title = day === due ? 'Loan repayment due today' : 'Loan repayment due in 3 days';
      body = day === due ? `${m} is due today. If it is not paid within ${GRACE_DAYS} days, it counts as late.`
        : `${m} is due on ${date}. Pay it in the portal from your Wallet or by card or bank transfer, or it will be taken from your salary on payday.`;
    }
    if (!key || loan.last_reminder === key) continue;
    await env.DB.prepare('UPDATE loans SET last_reminder = ? WHERE id = ?').bind(key, loan.id).run();
    await notify(env, [loan.staff_id], title, body, '#/loans', { tag: 'loan-' + loan.id });
    sent++;
  }
  return sent;
}

function loanView(l, repaid, settings) {
  const month = thisMonth();
  const next = settings ? nextDue(l, repaid, settings) : null;
  // Overdue: what should have been paid by the last due date that has passed.
  const lastDueMonth = settings && lagosToday() > dueDateOf(month, settings) ? month : addMonths(month, -1);
  const overdue = l.status === 'active' && settings ? dueBy(l, lastDueMonth, repaid) : 0;
  return { ...l, repaid_kobo: repaid, next_due: next, overdue_kobo: Math.max(0, overdue), remaining_kobo: Math.max(0, l.amount_kobo - repaid), due_now_kobo: l.status === 'active' ? dueBy(l, month, repaid) : 0,
    first_month_name: l.first_month ? monthName(l.first_month) : null, last_month_name: l.first_month ? monthName(addMonths(l.first_month, l.months - 1)) : null };
}

async function borrower(env, id) {
  return env.DB.prepare('SELECT id, advance_eligible, advance_limit_kobo, loan_eligible, loan_limit_kobo, loan_max_months, loan_cap_kobo, loan_on_time, loan_late FROM staff WHERE id = ?').bind(id).first();
}
// What this person may ask for. Management opens salary advances and staff loans separately, person by person.
function allowed(me) {
  const advance = !!me?.advance_eligible && me.advance_limit_kobo >= 100000;
  const loan = !!me?.loan_eligible && me.loan_limit_kobo >= 100000;
  return { advance, loan, any: advance || loan, maxMonths: Math.max(2, me?.loan_max_months || 2) };
}
export const NOT_OPEN = 'Borrowing is not open for you yet. At RichNation, salary advances and staff loans are a reward for consistent excellence. Management reviews each person’s performance, commitment and conduct, and opens them for those who qualify. Keep giving your best. Management will let you know as soon as you are eligible.';
async function eligibility(env, u, settings, me) {
  if (settings.loans_enabled === '0') return 'Salary advances and loans are switched off at the moment.';
  if (u.status !== 'active') return 'Your account must be active to ask for an advance or a loan.';
  if (!allowed(me).any) return NOT_OPEN;
  const open = await env.DB.prepare("SELECT status FROM loans WHERE staff_id = ? AND status IN ('pending','active') LIMIT 1").bind(u.id).first();
  if (open) return open.status === 'pending' ? 'You already have a request waiting for a decision.' : 'Pay back your current advance or loan before you ask for another one.';
  return '';
}

// ---------- staff ----------
export async function myLoans(request, env, ctx) {
  const settings = await getSettings(env);
  const me = await borrower(env, ctx.user.id);
  const { results } = await env.DB.prepare('SELECT * FROM loans WHERE staff_id = ? ORDER BY id DESC LIMIT 50').bind(ctx.user.id).all();
  const items = [];
  for (const l of results) items.push(loanView(l, l.status === 'pending' || l.status === 'rejected' || l.status === 'cancelled' ? 0 : await repaidOf(env, l.id), settings));
  const { results: pays } = await env.DB.prepare("SELECT reference, paid_kobo, channel, paid_at FROM loan_payments WHERE staff_id = ? AND status = 'paid' ORDER BY id DESC LIMIT 20").bind(ctx.user.id).all();
  const ok = allowed(me);
  return json({ items, card_payments: pays, card_pay: !!env.PAYSTACK_SECRET_KEY,
    rules: { enabled: settings.loans_enabled !== '0', eligible: ok.any, advance: ok.advance, loan: ok.loan,
      advance_limit_kobo: ok.advance ? me.advance_limit_kobo : 0, limit_kobo: ok.loan ? me.loan_limit_kobo : 0, max_months: ok.loan ? ok.maxMonths : 1,
      growth_pct: Number(settings.loan_growth_pct) || 0, due_day: dueDay(settings), grace_days: GRACE_DAYS, on_time: me?.loan_on_time || 0, late: me?.loan_late || 0 },
    not_eligible: await eligibility(env, ctx.user, settings, me) });
}

export async function requestLoan(request, env, ctx) {
  const u = ctx.user;
  const settings = await getSettings(env);
  const me = await borrower(env, u.id);
  const why = await eligibility(env, u, settings, me);
  if (why) throw bad(why);
  const b = await readJson(request);
  const kind = oneOf(b.kind, ['advance', 'loan'], 'Type');
  const ok = allowed(me);
  if (kind === 'advance' && !ok.advance) throw bad('Salary advances are not open for you at the moment. Management will let you know when you are eligible.');
  if (kind === 'loan' && !ok.loan) throw bad('Staff loans are not open for you at the moment. Management will let you know when you are eligible.');
  const amount = await amountFromUser(env, u, b);
  const months = kind === 'advance' ? 1 : int(b.months, { min: 2, max: ok.maxMonths, name: 'Number of months' });
  const max = kind === 'advance' ? me.advance_limit_kobo : me.loan_limit_kobo;
  if (amount < 100000) throw bad(`The smallest amount is ${await moneyFor(env, u.id, 100000)}.`);
  if (amount > max) throw bad(`Your ${kind === 'advance' ? 'salary advance' : 'loan'} limit is ${await moneyFor(env, u.id, max)}. Paying back on time makes it grow.`);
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
  const settings = await getSettings(env);
  const where = tab === 'closed' ? "l.status IN ('repaid','rejected','cancelled','written_off')" : 'l.status = ?';
  const stmt = env.DB.prepare(`SELECT l.*, s.full_name, s.staff_no, s.pay_type, s.loan_limit_kobo, s.advance_limit_kobo, s.loan_on_time, s.loan_late, d.full_name AS decided_by_name FROM loans l JOIN staff s ON s.id = l.staff_id
    LEFT JOIN staff d ON d.id = l.decided_by WHERE ${where} ORDER BY l.id DESC LIMIT 300`);
  const { results } = await (tab === 'closed' ? stmt : stmt.bind(tab)).all();
  const items = [];
  for (const l of results) items.push(loanView(l, ['active', 'repaid'].includes(l.status) ? await repaidOf(env, l.id) : 0, settings));
  const out = (await env.DB.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(amount_kobo),0) AS lent FROM loans WHERE status = 'active'").first());
  const sum = (f) => items.reduce((a, l) => a + f(l), 0);
  const month = thisMonth();
  return json({ items, me: ctx.user.id, active_count: out.n,
    owed_kobo: tab === 'active' ? sum((l) => l.remaining_kobo) : 0,
    due_this_month_kobo: tab === 'active' ? sum((l) => (l.next_due && l.next_due.month <= month ? l.next_due.amount_kobo : 0)) : 0,
    overdue_kobo: tab === 'active' ? sum((l) => l.overdue_kobo) : 0,
    overdue_count: tab === 'active' ? items.filter((l) => l.overdue_kobo > 0).length : 0 });
}

// ---------- who can borrow (Management sets each person's limit) ----------
export async function loanPeople(request, env, ctx) {
  if (!(await canApproveMoney(env, ctx.user))) throw forbidden('Only payment approvers can manage loans.');
  const settings = await getSettings(env);
  const { results } = await env.DB.prepare(
    `SELECT s.id, s.full_name, s.staff_no, s.position_title, s.date_joined, s.pay_type, s.advance_eligible, s.advance_limit_kobo, s.loan_eligible, s.loan_limit_kobo, s.loan_max_months, s.loan_cap_kobo,
       s.loan_on_time, s.loan_late, s.loan_late_streak, s.loan_note,
       (SELECT l.id FROM loans l WHERE l.staff_id = s.id AND l.status IN ('pending','active') ORDER BY l.id DESC LIMIT 1) AS open_loan
     FROM staff s WHERE s.status IN ('active','restricted') ORDER BY (s.advance_eligible + s.loan_eligible) DESC, s.full_name LIMIT 1000`).all();
  for (const r of results) {
    if (!r.open_loan) continue;
    const l = await env.DB.prepare('SELECT * FROM loans WHERE id = ?').bind(r.open_loan).first();
    r.open = loanView(l, l.status === 'active' ? await repaidOf(env, l.id) : 0, settings);
  }
  return json({ items: results, me: ctx.user.id, growth_pct: Number(settings.loan_growth_pct) || 0, late_pause: Number(settings.loan_late_pause) || 3, loans_enabled: settings.loans_enabled !== '0' });
}

const KIND_NAME = { advance: 'salary advances', loan: 'staff loans' };
const monthsText = (m) => (m > 1 ? `, paid back over up to ${m} months` : '');

export async function setLoanPerson(request, env, ctx) {
  await needMoneyApprover(env, ctx.user);
  await requirePin(env, ctx, request);
  const id = int(ctx.params.id, { min: 1 });
  if (id === ctx.user.id) throw forbidden('Another approver must set your own borrowing.');
  const s = await env.DB.prepare("SELECT id, full_name, status, advance_eligible, advance_limit_kobo, loan_eligible, loan_limit_kobo, loan_max_months, loan_cap_kobo FROM staff WHERE id = ? AND status IN ('active','restricted')").bind(id).first();
  if (!s) throw notFound('Staff member not found.');
  const b = await readJson(request);
  const blank = (v) => v === '' || v == null || Number(String(v).replace(/[,\s₦]/g, '')) === 0;
  const advOn = b.advance ? 1 : 0, loanOn = b.loan ? 1 : 0;
  const advLimit = blank(b.advance_limit) ? (advOn ? 0 : s.advance_limit_kobo) : nairaToKobo(b.advance_limit, 'Salary advance limit');
  const loanLimit = blank(b.loan_limit) ? (loanOn ? 0 : s.loan_limit_kobo) : nairaToKobo(b.loan_limit, 'Loan limit');
  if (advOn && advLimit < 100000) throw bad(`Set a salary advance limit of at least ${koboToNaira(100000)}.`);
  if (loanOn && loanLimit < 100000) throw bad(`Set a loan limit of at least ${koboToNaira(100000)}.`);
  const months = int(b.max_months ?? Math.max(2, s.loan_max_months), { min: 2, max: 24, name: 'Longest repayment time' });
  const cap = blank(b.cap) ? 0 : nairaToKobo(b.cap, 'Highest limit');
  if (cap && cap < Math.max(advOn ? advLimit : 0, loanOn ? loanLimit : 0)) throw bad('The highest a limit can grow to cannot be below the limits themselves.');
  const note = str(b.note, { max: 500, name: 'Note' });
  const message = str(b.message, { max: 1500, name: 'Message' });
  const stmts = [
    env.DB.prepare(`UPDATE staff SET advance_eligible = ?, advance_limit_kobo = ?, loan_eligible = ?, loan_limit_kobo = ?, loan_max_months = ?, loan_cap_kobo = ?, loan_note = ?,
      loan_late_streak = CASE WHEN (? = 1 OR ? = 1) AND advance_eligible = 0 AND loan_eligible = 0 THEN 0 ELSE loan_late_streak END WHERE id = ?`)
      .bind(advOn, advLimit, loanOn, loanLimit, months, cap, note, advOn, loanOn, id),
    auditStmt(env, ctx, 'loan.set_person', 'staff', id, { advOn, advLimit, loanOn, loanLimit, months, cap }),
  ];
  // A request still waiting for something that has just been closed is declined.
  const closed = [!advOn && s.advance_eligible ? 'advance' : null, !loanOn && s.loan_eligible ? 'loan' : null].filter(Boolean);
  for (const k of closed) stmts.push(env.DB.prepare("UPDATE loans SET status = 'rejected', decided_by = ?, decision_note = ?, decided_at = datetime('now') WHERE staff_id = ? AND kind = ? AND status = 'pending'")
    .bind(ctx.user.id, `You no longer qualify for ${KIND_NAME[k]} at the moment.`, id, k));
  await env.DB.batch(stmts);
  const opened = [advOn && !s.advance_eligible ? 'advance' : null, loanOn && !s.loan_eligible ? 'loan' : null].filter(Boolean);
  const raised = (advOn && s.advance_eligible && advLimit > s.advance_limit_kobo) || (loanOn && s.loan_eligible && (loanLimit > s.loan_limit_kobo || months > s.loan_max_months));
  const parts = [];
  if (advOn) parts.push(`take a salary advance of up to ${await moneyFor(env, id, advLimit)} (paid back from your next salary)`);
  if (loanOn) parts.push(`borrow a staff loan of up to ${await moneyFor(env, id, loanLimit)}${monthsText(months)}`);
  const custom = message.length >= 10 ? message : '';
  if (opened.length || raised) {
    const title = opened.length ? `You are now eligible for ${opened.map((k) => (k === 'advance' ? 'a salary advance' : 'a staff loan')).join(' and ')}` : 'Your borrowing limit has gone up';
    const def = opened.length
      ? `Congratulations! Because of your hard work and commitment, Management has opened ${opened.map((k) => KIND_NAME[k]).join(' and ')} for you. You can now ${parts.join(', and ')}, with no interest. Open Advance & loans to apply. Pay back on time and your limit will grow.`
      : `Good news! Management has increased your borrowing. You can now ${parts.join(', and ')}. There is no interest. Thank you for your excellent work.`;
    await notify(env, [id], title, custom || def, '#/loans');
  } else if (closed.length) {
    const what = closed.map((k) => KIND_NAME[k]).join(' and ');
    const def = `After reviewing recent performance and conduct, Management has paused your access to ${what} for now. This is not permanent. Keep improving and giving your best, and Management will review it again. If you have questions, please speak with your manager.`;
    await notify(env, [id], 'Update on your borrowing', custom || def, '#/loans');
  }
  return json({ ok: true, opened, closed });
}

// Open salary advances for every active staff member who does not have them yet, with one limit.
export async function openAdvancesForAll(request, env, ctx) {
  await needMoneyApprover(env, ctx.user);
  await requirePin(env, ctx, request);
  const b = await readJson(request);
  const limit = nairaToKobo(b.limit, 'Salary advance limit');
  if (limit < 100000) throw bad(`Set a salary advance limit of at least ${koboToNaira(100000)}.`);
  const message = str(b.message, { max: 1500, name: 'Message' });
  const { results } = await env.DB.prepare("SELECT id FROM staff WHERE status = 'active' AND advance_eligible = 0 AND id != ?").bind(ctx.user.id).all();
  if (!results.length) return json({ ok: true, opened: 0 });
  const ids = results.map((r) => r.id);
  await env.DB.batch([
    ...ids.map((sid) => env.DB.prepare('UPDATE staff SET advance_eligible = 1, advance_limit_kobo = ? WHERE id = ? AND advance_eligible = 0').bind(limit, sid)),
    auditStmt(env, ctx, 'loan.open_advances_all', 'staff', null, { limit, count: ids.length }),
  ]);
  // Each person sees the amount in their own currency.
  for (const sid of ids) {
    const def = `Good news! Management has opened salary advances for you. You can now take a salary advance of up to ${await moneyFor(env, sid, limit)}, paid back from your next salary, with no interest. Open Advance & loans in the portal when you need it. Pay back on time and your limit will grow.`;
    await notify(env, [sid], 'You are now eligible for a salary advance', message.length >= 10 ? message : def, '#/loans');
  }
  return json({ ok: true, opened: ids.length });
}

// ---------- paying back by card, bank transfer or USSD (Paystack, into the company account) ----------
export async function startCardRepay(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const loan = await env.DB.prepare("SELECT * FROM loans WHERE id = ? AND staff_id = ? AND status = 'active'").bind(id, ctx.user.id).first();
  if (!loan) throw notFound('This advance or loan is not active.');
  if (!env.PAYSTACK_SECRET_KEY) throw bad('Paying by card or bank transfer is not available yet. Pay from your Wallet instead.');
  const b = await readJson(request);
  const left = loan.amount_kobo - (await repaidOf(env, id));
  const amount = b.all ? left : Math.min(await amountFromUser(env, ctx.user, b), left);
  if (amount < 10000 && amount < left) throw bad(`The smallest payment is ${await moneyFor(env, ctx.user.id, 10000)}.`);
  if (amount <= 0) throw bad('There is nothing left to pay.');
  const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM loan_payments WHERE staff_id = ? AND created_at > datetime('now','-1 hour')").bind(ctx.user.id).first();
  if (recent.n >= 10) throw bad('Too many payment attempts. Please wait a while and try again.');
  const reference = `RNL-${id}-${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
  const u = await env.DB.prepare('SELECT email FROM staff WHERE id = ?').bind(ctx.user.id).first();
  await env.DB.prepare('INSERT INTO loan_payments (loan_id, staff_id, reference, amount_kobo) VALUES (?, ?, ?, ?)').bind(id, ctx.user.id, reference, amount).run();
  const origin = new URL(request.url).origin;
  const data = await paystack(env, '/transaction/initialize', 'POST', {
    email: u.email, amount, currency: 'NGN', reference, callback_url: origin + '/staff/#/loans',
    metadata: { purpose: 'loan_repayment', loan_id: id, staff_id: ctx.user.id },
  });
  await audit(env, ctx, 'loan.card_start', 'loan', id, { amount, reference });
  return json({ ok: true, url: data.authorization_url, reference });
}

export async function verifyCardRepay(request, env, ctx) {
  const b = await readJson(request);
  const ref = str(b.reference, { min: 6, max: 80, name: 'Reference' });
  const p = await env.DB.prepare('SELECT * FROM loan_payments WHERE reference = ? AND staff_id = ?').bind(ref, ctx.user.id).first();
  if (!p) throw notFound('Payment not found.');
  const r = await confirmCardPayment(env, ref);
  return json({ ok: true, status: r.status, paid_kobo: r.paid_kobo || 0 });
}

// Checks the payment with Paystack itself before it counts (used by the return page and the webhook).
export async function confirmCardPayment(env, ref) {
  const p = await env.DB.prepare('SELECT * FROM loan_payments WHERE reference = ?').bind(ref).first();
  if (!p) return { status: 'unknown' };
  if (p.status !== 'pending') return p;
  const d = await paystack(env, `/transaction/verify/${encodeURIComponent(ref)}`);
  if (d.status !== 'success') {
    if (['failed', 'reversed'].includes(d.status)) await env.DB.prepare("UPDATE loan_payments SET status = 'failed' WHERE id = ? AND status = 'pending'").bind(p.id).run();
    return { ...p, status: d.status === 'failed' || d.status === 'reversed' ? 'failed' : 'pending' };
  }
  if (d.reference !== ref || (d.currency && d.currency !== 'NGN')) return { ...p, status: 'pending' };
  const paid = Math.round(Number(d.amount) || 0);
  if (paid <= 0) return { ...p, status: 'pending' };
  const claim = await env.DB.prepare("UPDATE loan_payments SET status = 'paid', paid_kobo = ?, channel = ?, paid_at = datetime('now') WHERE id = ? AND status = 'pending'")
    .bind(paid, String(d.channel || '').slice(0, 30), p.id).run();
  if (claim.meta.changes !== 1) return await env.DB.prepare('SELECT * FROM loan_payments WHERE id = ?').bind(p.id).first();
  const loan = await env.DB.prepare('SELECT * FROM loans WHERE id = ?').bind(p.loan_id).first();
  const left = loan.status === 'active' ? Math.max(0, loan.amount_kobo - (await repaidOf(env, loan.id))) : 0;
  const toLoan = Math.min(paid, left), extra = paid - toLoan;
  const how = { card: 'card', bank: 'bank', bank_transfer: 'bank transfer', ussd: 'USSD' }[d.channel] || 'Paystack';
  const sys = { user: null, ip: 'paystack', ua: 'loan-payment' };
  const stmts = [
    env.DB.prepare("INSERT INTO ledger (staff_id, amount_kobo, kind, description, ref_type, ref_id, created_by, account) VALUES (?, ?, 'card_payment', ?, 'loan', ?, NULL, 'paystack')")
      .bind(p.staff_id, paid, `Paid by ${how} (ref ${ref})`, loan.id),
  ];
  if (toLoan > 0) stmts.push(env.DB.prepare("INSERT INTO ledger (staff_id, amount_kobo, kind, description, ref_type, ref_id, created_by, account) VALUES (?, ?, 'loan_repayment', ?, 'loan', ?, NULL, 'paystack')")
    .bind(p.staff_id, -toLoan, `${loan.kind === 'advance' ? 'Salary advance' : 'Loan'} repayment (paid by ${how})`, loan.id));
  if (extra > 0) stmts.push(
    env.DB.prepare("INSERT INTO ledger (staff_id, amount_kobo, kind, description, ref_type, ref_id, created_by, account) VALUES (?, ?, 'card_payment', ?, 'loan', ?, NULL, 'paystack')")
      .bind(p.staff_id, -extra, 'Extra payment moved to your Wallet', loan.id),
    env.DB.prepare("INSERT INTO ledger (staff_id, amount_kobo, kind, description, ref_type, ref_id, created_by, account) VALUES (?, ?, 'adjustment', ?, 'loan', ?, NULL, 'wallet')")
      .bind(p.staff_id, extra, 'Extra loan payment returned to your Wallet', loan.id));
  stmts.push(auditStmt(env, sys, 'loan.card_paid', 'loan', loan.id, { ref, paid, toLoan, extra }));
  await env.DB.batch(stmts);
  if (loan.status === 'active') await finishIfRepaid(env, loan);
  const leftNow = Math.max(0, left - toLoan);
  await notify(env, [p.staff_id], 'Repayment received', `Thank you. We received ${await moneyFor(env, p.staff_id, paid)} by ${how}.${extra ? ` ${await moneyFor(env, p.staff_id, extra)} more than you owed went into your Wallet.` : ''} ${leftNow ? `Left to pay: ${await moneyFor(env, p.staff_id, leftNow)}.` : 'Your loan is fully paid back.'} Reference: ${ref}`, '#/loans');
  const who = await env.DB.prepare('SELECT full_name FROM staff WHERE id = ?').bind(p.staff_id).first();
  await notify(env, (await approverIds(env)).filter((x) => x !== p.staff_id), 'Loan repayment received', `${who?.full_name || 'A staff member'} paid ${koboToNaira(paid)} by ${how} towards their ${KIND[loan.kind]}. Reference: ${ref}`, '#/admin/loans?tab=active');
  return { ...p, status: 'paid', paid_kobo: paid };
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

// Owner only: run the loan reminders now (a test date is allowed only on a local test server).
export async function runRemindersRoute(request, env, ctx) {
  if (ctx.user.role !== 'super_admin') throw forbidden('Only the Owner can run this.');
  const b = await readJson(request);
  const local = env.DEV_AUTH_BYPASS === 'true' && ['localhost', '127.0.0.1'].includes(new URL(request.url).hostname);
  const date = local && /^\d{4}-\d{2}-\d{2}$/.test(String(b.date || '')) ? b.date : lagosToday();
  return json({ ok: true, date, sent: await loanReminders(env, date) });
}
