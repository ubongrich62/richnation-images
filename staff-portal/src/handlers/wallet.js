// Wallet: payments (maker -> checker) land in an append-only ledger; withdrawals need Finance approval.
import {
  json, readJson, str, int, oneOf, bad, forbidden, notFound, need, can, auditStmt, audit, notify,
  getSettings, minWithdrawalFor, pushTargetFor, lagosToday, addDays, balanceOf, salaryBalanceOf, nairaToKobo, koboToNaira, parseJsonArray, staffIdsWithRoles, randomId, HttpError,
} from '../lib.js';
import { requirePin } from './security.js';
import { getRules, isApprover, canApproveMoney, needMoneyApprover, approvalsNeeded, approverIds } from './approvals.js';
import { currencyCode, currentRates, toKobo, moneyFor, canSeeNairaFor, fxForUser } from './fx.js';
import { collectRepayment, confirmCardPayment } from './loans.js';
import { mainStatus, myDeductions, nextPayday } from './mainaccount.js';

const CATEGORIES = ['salary', 'performance', 'task', 'bonus', 'commission', 'allowance', 'refund', 'other'];

// ---------- staff side ----------

// ---------- monthly payday ----------
// On payday, what is left of each fixed-salary person's Main account moves to their Wallet (an advance or
// loan due this month is taken first). Performance pay is moved by Management once it reaches the target.
export async function runPayday(env, { force = false, by = null } = {}) {
  const settings = await getSettings(env);
  const day = Number(settings.payout_day) || 0;
  const today = lagosToday();
  const month = today.slice(0, 7);
  if (!force && (!day || Number(today.slice(8)) !== day)) return { ran: false, reason: 'not payday' };
  const done = await env.DB.prepare("SELECT value FROM settings WHERE key = 'payout_last_run'").first();
  if (!force && done?.value === month) return { ran: false, reason: 'already ran this month' };
  const { results: people } = await env.DB.prepare(
    `SELECT s.id, s.pay_type FROM staff s WHERE s.status = 'active' AND s.deleted_at IS NULL AND (COALESCE(s.pay_type,'fixed') = 'fixed'
       OR EXISTS (SELECT 1 FROM loans l WHERE l.staff_id = s.id AND l.status = 'active'))`).all();
  const out = { ran: true, released: [] };
  for (const u of people) {
    if ((u.pay_type || 'fixed') === 'performance') { await collectRepayment(env, u.id, 'wallet', by); continue; }
    const amount = await releaseSalaryOf(env, u.id, by);
    if (amount > 0) out.released.push({ staff_id: u.id, amount_kobo: amount });
  }
  const total = out.released.reduce((a, x) => a + x.amount_kobo, 0);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO settings (key, value) VALUES ('payout_last_run', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(month),
    env.DB.prepare("INSERT INTO audit_log (actor_id, action, entity, details) VALUES (?, 'payday.run', 'ledger', ?)").bind(by, JSON.stringify({ month, released: out.released.length, total_kobo: total })),
  ]);
  if (out.released.length) await notify(env, await approverIds(env), 'Payday: salaries moved to Wallets', `${out.released.length} salary(ies), ${koboToNaira(total)} in total, moved from Main accounts to Wallets. Staff can now withdraw.`, '#/admin/withdrawals');
  return out;
}

// Withdrawals are allowed any day, or (if Management turned that off) from payday to five days after it.
function withdrawWindow(settings, today = lagosToday()) {
  if (settings.withdraw_anytime !== '0') return { open: true };
  const day = Number(settings.payout_day) || 0;
  const d = Number(today.slice(8));
  if (day && d >= day && d <= day + 5) return { open: true };
  return { open: false, next: nextPayday(settings, today) };
}

// Management can run the payday by hand (for example after fixing a missed day).
export async function runPaydayRoute(request, env, ctx) {
  need(ctx.user, 'approvePayments');
  await requirePin(env, ctx, request);
  return json(await runPayday(env, { force: true, by: ctx.user.id }));
}

export async function myWallet(request, env, ctx) {
  const id = ctx.user.id;
  const [bal, pending, ledger, wds, settings] = await Promise.all([
    balanceOf(env, id),
    env.DB.prepare("SELECT id, amount_kobo, category, period, note, created_at, fx_currency, fx_amount, fx_rate FROM payments WHERE staff_id = ? AND status = 'pending' AND category != 'performance' ORDER BY id DESC").bind(id).all(),
    env.DB.prepare('SELECT id, amount_kobo, kind, description, created_at, account FROM ledger WHERE staff_id = ? ORDER BY id DESC LIMIT 100').bind(id).all(),
    env.DB.prepare('SELECT id, amount_kobo, status, method, paid_ref, note, created_at, decided_at, paid_at FROM withdrawals WHERE staff_id = ? ORDER BY id DESC LIMIT 50').bind(id).all(),
    getSettings(env),
  ]);
  const win = withdrawWindow(settings);
  const monthKobo = (await env.DB.prepare("SELECT COALESCE(SUM(amount_kobo),0) AS s FROM ledger WHERE staff_id = ? AND kind = 'payment' AND strftime('%Y-%m', datetime(created_at, '+1 hour')) = ?").bind(id, lagosToday().slice(0, 7)).first()).s;
  return json({
    balance_kobo: bal,
    month_kobo: monthKobo,
    salary_kobo: await salaryBalanceOf(env, id),
    main: await mainStatus(env, settings, ctx.user),
    deductions: (ctx.user.pay_type || 'fixed') === 'fixed' ? await myDeductions(env, id) : [],
    pending_payments: pending.results,
    ledger: ledger.results,
    withdrawals: wds.results,
    min_withdrawal_kobo: minWithdrawalFor(settings),
    pay_type: ctx.user.pay_type || 'fixed',
    payday: { day: Number(settings.payout_day) || 0, next: nextPayday(settings), withdraw_open: win.open, withdraw_anytime: settings.withdraw_anytime !== '0', withdraw_next: win.next || null },
    frozen: ctx.user.status === 'restricted',
    has_bank: !!(ctx.user.bank_account_no && ctx.user.bank_name),
  });
}

export async function requestWithdrawal(request, env, ctx) {
  const u = ctx.user;
  if (u.status === 'restricted') throw forbidden('Your wallet is frozen while management reviews your case.');
  if (!u.bank_account_no || !u.bank_name) throw bad('Please add your bank details in your profile first (HR must approve them).');
  await requirePin(env, ctx, request);
  const b = await readJson(request);
  await collectRepayment(env, u.id, 'wallet', u.id); // what is due on an advance or loan is paid back first
  const bal = await balanceOf(env, u.id);
  // Staff may type the amount in their own currency; it is converted to Naira at today's rate.
  // "all" withdraws the whole balance (no rounding left over).
  const cur = b.currency ? currencyCode(b.currency) : 'NGN';
  let amount;
  if (b.all) amount = bal;
  else if (cur === 'NGN') {
    if (!canSeeNairaFor(u) && (await fxForUser(env, u)).mine !== 'NGN') throw bad('Enter the amount in your own currency.');
    amount = nairaToKobo(b.amount);
  } else {
    const { rates } = await currentRates(env);
    const n = Number(String(b.amount ?? '').replace(/[,\s]/g, ''));
    if (!rates[cur] || !isFinite(n) || n <= 0) throw bad('Enter a valid amount.');
    amount = Math.round(n * rates[cur] * 100);
  }
  const settings = await getSettings(env);
  const win = withdrawWindow(settings);
  if (!win.open) throw bad(`Withdrawals open on payday${win.next ? ` (${win.next})` : ''} and stay open for five days.`);
  const min = minWithdrawalFor(settings);
  if (amount < min) throw bad(`The minimum withdrawal is ${await moneyFor(env, u.id, min)}.`);
  if (amount > bal) throw bad(`You can withdraw up to ${await moneyFor(env, u.id, bal)}.`);
  const snapshot = JSON.stringify({ bank_name: u.bank_name, bank_code: u.bank_code, account_no: u.bank_account_no, account_name: u.bank_account_name });
  // Atomic: the withdrawal is only created if the balance is enough and no other one is open,
  // and the money is held (debited) in the same transaction.
  const res = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO withdrawals (staff_id, amount_kobo, bank_snapshot)
       SELECT ?, ?, ? WHERE (SELECT COALESCE(SUM(amount_kobo),0) FROM ledger WHERE staff_id = ? AND account = 'wallet') >= ?
         AND NOT EXISTS (SELECT 1 FROM withdrawals WHERE staff_id = ? AND status IN ('pending','approved','processing'))`
    ).bind(u.id, amount, snapshot, u.id, amount, u.id),
    env.DB.prepare(
      `INSERT INTO ledger (staff_id, amount_kobo, kind, description, ref_type, ref_id, created_by)
       SELECT ?, ?, 'withdrawal', 'Withdrawal request (held until paid or rejected)', 'withdrawal', last_insert_rowid(), ? WHERE changes() = 1`
    ).bind(u.id, -amount, u.id),
  ]);
  if (res[0].meta.changes !== 1) throw bad('You already have a withdrawal in progress, or your balance is not enough.');
  const wid = res[0].meta.last_row_id;
  await audit(env, ctx, 'withdrawal.request', 'withdrawal', wid, { amount });
  await notify(env, await approverIds(env), 'Withdrawal request', `${u.full_name} requested ${koboToNaira(amount)}.\nPay to: ${u.bank_account_name}, ${u.bank_name}, account ${u.bank_account_no}.`, '#/admin/withdrawals?open=' + wid);
  return json({ ok: true, id: wid });
}

// ---------- management: payments ----------
// Money for approved work (a performance report or a task). It waits for approval like any other payment.
export async function enterWorkPayment(env, ctx, staffId, kobo, category, period, note, source) {
  const s = await env.DB.prepare('SELECT id, full_name, status FROM staff WHERE id = ?').bind(staffId).first();
  if (!s || s.status === 'exited') throw bad('This staff member has exited.');
  const r = await env.DB.prepare('INSERT INTO payments (staff_id, amount_kobo, category, period, note, created_by, source) VALUES (?,?,?,?,?,?,?)')
    .bind(staffId, kobo, category, period.slice(0, 20), note.slice(0, 500), ctx.user.id, source).run();
  const id = r.meta.last_row_id;
  await audit(env, ctx, 'payment.create', 'payment', id, { category, source, amount: kobo });
  const approvers = (await approverIds(env)).filter((x) => x !== ctx.user.id && x !== staffId);
  await notify(env, approvers, 'Payment waiting for approval', `${koboToNaira(kobo)} for ${s.full_name} (${note.slice(0, 80)}), entered by ${ctx.user.full_name}.`, '#/admin/payments');
  // Performance pay is added silently: the staff member just sees their earnings go up once it is approved.
  if (category !== 'performance') await notify(env, staffId, 'Payment on the way', `${await moneyFor(env, staffId, kobo)} for ${note.slice(0, 80)} is waiting for approval.`, '#/wallet');
  return id;
}

async function insertPayment(env, ctx, staffId, amount, category, period, note, fx = null) {
  const s = await env.DB.prepare('SELECT id, full_name, status FROM staff WHERE id = ?').bind(staffId).first();
  if (!s || s.status === 'exited') throw bad(`Staff #${staffId} not found or has exited.`);
  const r = await env.DB.prepare('INSERT INTO payments (staff_id, amount_kobo, category, period, note, created_by, fx_currency, fx_amount, fx_rate) VALUES (?,?,?,?,?,?,?,?,?)')
    .bind(staffId, amount, category, period, note, ctx.user.id, fx?.currency ?? null, fx?.amount ?? null, fx?.rate ?? null).run();
  return { id: r.meta.last_row_id, staff: s };
}

export async function createPayment(request, env, ctx) {
  need(ctx.user, 'createPayments');
  const b = await readJson(request, 200_000);
  const category = oneOf(b.category, CATEGORIES, 'Category');
  const period = str(b.period, { max: 20, name: 'Period' });
  const note = str(b.note, { max: 500, name: 'Note' });
  const items = Array.isArray(b.items) ? b.items : [{ staff_id: b.staff_id, amount: b.amount }];
  if (!items.length || items.length > 500) throw bad('Add between 1 and 500 staff.');
  // Amounts can be typed in another currency; they are converted to Naira at today's rate, and the rate is kept.
  const currency = currencyCode(b.currency);
  const { rates } = currency === 'NGN' ? { rates: {} } : await currentRates(env);
  const created = [];
  for (const it of items) {
    const staffId = int(it.staff_id, { min: 1, name: 'Staff' });
    const amount = currency === 'NGN' ? nairaToKobo(it.amount) : null;
    const conv = currency === 'NGN' ? null : toKobo(it.amount, currency, rates);
    const p = await insertPayment(env, ctx, staffId, amount ?? conv.kobo, category, period, note, conv && { currency, amount: conv.amount, rate: conv.rate });
    created.push(p.id);
  }
  await audit(env, ctx, 'payment.create', 'payment', created[0], { count: created.length, category, period, currency });
  const approvers = (await approverIds(env)).filter((x) => x !== ctx.user.id);
  await notify(env, approvers, 'Payments waiting for approval', `${created.length} ${category} payment(s) entered by ${ctx.user.full_name}.`, '#/admin/payments');
  const staffIds = items.map((i) => Number(i.staff_id));
  if (category !== 'performance') await notify(env, staffIds, 'Payment on the way', `A ${category} payment has been entered and is waiting for approval.`, '#/wallet');
  return json({ ok: true, ids: created });
}

export async function listPayments(request, env, ctx) {
  const rules = await getRules(env);
  const approver = isApprover(rules, ctx.user);
  if (!can(ctx.user, 'createPayments') && !approver) throw forbidden();
  const status = oneOf(ctx.query.get('status') || 'pending', ['pending', 'approved', 'rejected'], 'Status');
  const { results } = await env.DB.prepare(
    `SELECT p.*, s.full_name, s.staff_no, c.full_name AS created_by_name, a.full_name AS approved_by_name
     FROM payments p JOIN staff s ON s.id = p.staff_id JOIN staff c ON c.id = p.created_by LEFT JOIN staff a ON a.id = p.approved_by
     WHERE p.status = ? ORDER BY p.id DESC LIMIT 300`
  ).bind(status).all();
  return json({ items: results.map((p) => ({ ...p, approvals: parseJsonArray(p.approvals) })), can_approve: approver, needed: await approvalsNeeded(env, rules, 'payment', 0), me: ctx.user.id });
}

export async function decidePayment(request, env, ctx) {
  const rules = await needMoneyApprover(env, ctx.user);
  await requirePin(env, ctx, request);
  const id = int(ctx.params.id, { min: 1 });
  const b = await readJson(request);
  const approve = b.approve === true;
  const note = str(b.note, { max: 500 });
  const p = await env.DB.prepare('SELECT p.*, s.pay_type, s.full_name AS staff_name FROM payments p JOIN staff s ON s.id = p.staff_id WHERE p.id = ?').bind(id).first();
  if (!p) throw notFound();
  if (p.status !== 'pending') throw bad('This payment has already been decided.');
  // Salary, and all pay for performance-based staff (except money paid back for expenses), goes to the Main account.
  const toMain = p.category === 'salary' || ((p.pay_type || 'fixed') === 'performance' && p.category !== 'refund');
  const mainBefore = toMain ? await salaryBalanceOf(env, p.staff_id) : 0;
  if (p.staff_id === ctx.user.id) throw forbidden('You cannot approve a payment to yourself.');
  const settings = await getSettings(env);
  const selfOk = (settings.single_approver_mode === '1' || rules.who === 'owner_only') && ctx.user.role === 'super_admin';
  if (approve && p.created_by === ctx.user.id && !selfOk) throw forbidden('A different person must approve a payment you entered (two-person rule).');
  const approvals = parseJsonArray(p.approvals);
  if (approve && approvals.includes(ctx.user.id)) throw bad('You have already approved this payment. Another approver is needed.');
  const needed = await approvalsNeeded(env, rules, 'payment', p.amount_kobo);
  if (approve && approvals.length + 1 < needed) {
    // Not enough approvals yet: record this one and wait for the next approver.
    approvals.push(ctx.user.id);
    const r = await env.DB.batch([
      env.DB.prepare("UPDATE payments SET approvals = ? WHERE id = ? AND status = 'pending'").bind(JSON.stringify(approvals), id),
      auditStmt(env, ctx, 'payment.approve', 'payment', id, { amount: p.amount_kobo, staff: p.staff_id, approvals: approvals.length, needed }),
    ]);
    if (r[0].meta.changes !== 1) throw bad('This payment has already been decided.');
    await notify(env, (await approverIds(env, rules)).filter((x) => !approvals.includes(x) && x !== p.staff_id && x !== p.created_by), 'Another approval needed',
      `Payment #${id} (${koboToNaira(p.amount_kobo)}) has ${approvals.length} of ${needed} approvals.`, '#/admin/payments');
    return json({ ok: true, status: 'pending', approvals: approvals.length, needed });
  }
  if (approve) approvals.push(ctx.user.id);
  const stmts = [];
  if (approve) {
    stmts.push(env.DB.prepare(
      `INSERT INTO ledger (staff_id, amount_kobo, kind, description, ref_type, ref_id, created_by, account)
       SELECT staff_id, amount_kobo, 'payment', ? , 'payment', id, ?, ? FROM payments WHERE id = ? AND status = 'pending'`
    ).bind(p.category === 'performance' ? `Performance earnings${p.period ? ' — ' + p.period : ''}` : `${p.category[0].toUpperCase() + p.category.slice(1)}${p.period ? ' — ' + p.period : ''}${p.fx_currency ? ` [${p.fx_currency} ${Number(p.fx_amount).toLocaleString('en-US')} at ₦${Number(p.fx_rate).toLocaleString('en-US')}]` : ''}${p.note ? ' (' + p.note + ')' : ''}`.slice(0, 300), ctx.user.id, toMain ? 'salary' : 'wallet', id));
  }
  stmts.push(env.DB.prepare("UPDATE payments SET status = ?, approved_by = ?, approvals = ?, decision_note = ?, decided_at = datetime('now') WHERE id = ? AND status = 'pending'")
    .bind(approve ? 'approved' : 'rejected', ctx.user.id, JSON.stringify(approvals), note, id));
  stmts.push(auditStmt(env, ctx, approve ? 'payment.approve' : 'payment.reject', 'payment', id, { amount: p.amount_kobo, staff: p.staff_id, approvals: approvals.length, needed }));
  const res = await env.DB.batch(stmts);
  if (res[approve ? 1 : 0].meta.changes !== 1) throw bad('This payment has already been decided.');
  if (approve && toMain && p.pay_type === 'performance') {
    // Performance pay that has just reached the target: Management are asked to move it to the Wallet.
    const target = pushTargetFor(await getSettings(env));
    const after = mainBefore + p.amount_kobo;
    if (mainBefore < target && after >= target) {
      await notify(env, (await approverIds(env)).filter((x) => x !== p.staff_id), 'Ready to move to Wallet',
        `${p.staff_name} has reached ${koboToNaira(target)} in their Main account (${koboToNaira(after)}). Move it to their Wallet so they can withdraw.`, '#/admin/main');
      await notify(env, p.staff_id, 'Payment minimum reached', `Your Main account has reached ${await moneyFor(env, p.staff_id, target)}. Management will move it to your Wallet.`, '#/wallet');
    }
  }
  if (p.category !== 'performance') await notify(env, p.staff_id, approve ? (toMain ? 'Money added to your Main account' : 'Money added to your wallet') : 'Payment not approved',
    approve ? (toMain ? `${await moneyFor(env, p.staff_id, p.amount_kobo)} (${p.category}) is in your Main account. ${p.pay_type === 'performance' ? 'It moves to your Wallet once your Main account reaches the payment minimum.' : 'It moves to your Wallet on payday.'}` : `${await moneyFor(env, p.staff_id, p.amount_kobo)} (${p.category}) is now in your wallet.`) : `A ${p.category} payment was not approved.${note ? ' ' + note : ''}`, '#/wallet');
  return json({ ok: true, status: approve ? 'approved' : 'rejected', approvals: approvals.length, needed });
}

// ---------- management: withdrawals ----------
export async function listWithdrawals(request, env, ctx) {
  const rules = await needMoneyApprover(env, ctx.user);
  const status = ctx.query.get('status') || 'open';
  const where = status === 'open' ? "w.status IN ('pending','approved','processing')" : 'w.status = ?';
  const stmt = env.DB.prepare(
    `SELECT w.*, s.full_name, s.staff_no, d.full_name AS decided_by_name FROM withdrawals w JOIN staff s ON s.id = w.staff_id
     LEFT JOIN staff d ON d.id = w.decided_by WHERE ${where} ORDER BY w.id DESC LIMIT 300`
  );
  const { results } = await (status === 'open' ? stmt : stmt.bind(status)).all();
  const settings = await getSettings(env);
  const normal = await approvalsNeeded(env, rules, 'withdrawal', 0);
  const big = await approvalsNeeded(env, rules, 'withdrawal', Number(settings.dual_approval_kobo));
  return json({ items: results.map((w) => ({ ...w, bank: JSON.parse(w.bank_snapshot), approvals: parseJsonArray(w.approvals), needed: w.amount_kobo >= Number(settings.dual_approval_kobo) ? big : normal })), dual_approval_kobo: Number(settings.dual_approval_kobo),
    normal_needed: await approvalsNeeded(env, rules, 'withdrawal', 0), big_needed: await approvalsNeeded(env, rules, 'withdrawal', Number(settings.dual_approval_kobo)), owner_only: rules.who === 'owner_only', me: ctx.user.id });
}

async function loadWd(env, ctx, id) {
  const w = await env.DB.prepare('SELECT * FROM withdrawals WHERE id = ?').bind(id).first();
  if (!w) throw notFound();
  if (w.staff_id === ctx.user.id) throw forbidden('You cannot handle your own withdrawal.');
  return w;
}

export async function approveWithdrawal(request, env, ctx) {
  const rules = await needMoneyApprover(env, ctx.user);
  await requirePin(env, ctx, request);
  const id = int(ctx.params.id, { min: 1 });
  const w = await loadWd(env, ctx, id);
  if (w.status !== 'pending') throw bad('This withdrawal is not waiting for approval.');
  const approvals = parseJsonArray(w.approvals);
  if (approvals.includes(ctx.user.id)) throw bad('You have already approved this. Another approver is needed.');
  approvals.push(ctx.user.id);
  const needed = await approvalsNeeded(env, rules, 'withdrawal', w.amount_kobo);
  const done = approvals.length >= needed;
  const res = await env.DB.batch([
    env.DB.prepare(`UPDATE withdrawals SET approvals = ?, status = ?, decided_by = ?, decided_at = CASE WHEN ? THEN datetime('now') ELSE decided_at END WHERE id = ? AND status = 'pending'`)
      .bind(JSON.stringify(approvals), done ? 'approved' : 'pending', ctx.user.id, done ? 1 : 0, id),
    auditStmt(env, ctx, 'withdrawal.approve', 'withdrawal', id, { approvals: approvals.length, needed }),
  ]);
  if (res[0].meta.changes !== 1) throw bad('This withdrawal changed. Please reload.');
  if (done) {
    let bank = {};
    try { bank = JSON.parse(w.bank_snapshot || '{}'); } catch {}
    const acct = String(bank.account_no || '');
    const where = bank.bank_name ? ` (${bank.bank_name}${acct ? `, ending ${acct.slice(-4)}` : ''})` : '';
    await notify(env, w.staff_id, 'Your payment has been sent',
      `Good news! Your withdrawal of ${await moneyFor(env, w.staff_id, w.amount_kobo)} has been approved and has left RichNation's portal on its way to your bank account${where}.\n\n` +
      'Please expect the money in your account within 2 to 3 working days. Weekends and public holidays are not counted.\n\n' +
      'If you have not received it after 3 working days:\n1. Please contact your bank first, as the money has already left our end.\n2. If your bank cannot find it, get in touch with your admin through Support in the portal, and we will help you trace it.\n\n' +
      'Thank you for your hard work.\nRichNation Global Ltd', '#/wallet');
  }
  else await notify(env, (await approverIds(env, rules)).filter((x) => !approvals.includes(x) && x !== w.staff_id), 'Another approval needed', `Withdrawal #${id} (${koboToNaira(w.amount_kobo)}) has ${approvals.length} of ${needed} approvals.`, '#/admin/withdrawals?open=' + id);
  const auto = done ? await autoPay(env, ctx, id) : null;
  return json({ ok: true, status: done ? 'approved' : 'pending', approvals: approvals.length, needed, auto });
}

export async function rejectWithdrawal(request, env, ctx) {
  await needMoneyApprover(env, ctx.user);
  const id = int(ctx.params.id, { min: 1 });
  const w = await loadWd(env, ctx, id);
  const b = await readJson(request);
  const note = str(b.note, { min: 5, max: 500, name: 'Reason' });
  if (!['pending', 'approved'].includes(w.status)) throw bad('This withdrawal can no longer be rejected.');
  const res = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO ledger (staff_id, amount_kobo, kind, description, ref_type, ref_id, created_by)
       SELECT staff_id, amount_kobo, 'withdrawal_reversal', 'Withdrawal rejected — money returned to wallet', 'withdrawal', id, ? FROM withdrawals WHERE id = ? AND status IN ('pending','approved')`
    ).bind(ctx.user.id, id),
    env.DB.prepare("UPDATE withdrawals SET status = 'rejected', note = ?, decided_by = ?, decided_at = datetime('now') WHERE id = ? AND status IN ('pending','approved')").bind(note, ctx.user.id, id),
    auditStmt(env, ctx, 'withdrawal.reject', 'withdrawal', id, note),
  ]);
  if (res[1].meta.changes !== 1) throw bad('This withdrawal changed. Please reload.');
  await notify(env, w.staff_id, 'Withdrawal rejected', `Your withdrawal of ${await moneyFor(env, w.staff_id, w.amount_kobo)} was rejected: ${note}. The money is back in your wallet.`, '#/wallet');
  return json({ ok: true });
}

export async function markPaid(request, env, ctx) {
  await needMoneyApprover(env, ctx.user);
  await requirePin(env, ctx, request);
  const id = int(ctx.params.id, { min: 1 });
  const w = await loadWd(env, ctx, id);
  const b = await readJson(request);
  const ref = str(b.reference, { min: 3, max: 100, name: 'Bank transfer reference' });
  if (w.status !== 'approved') throw bad('Only approved withdrawals can be marked as paid.');
  await env.DB.batch([
    env.DB.prepare("UPDATE withdrawals SET status = 'paid', method = 'manual', paid_ref = ?, paid_at = datetime('now') WHERE id = ? AND status = 'approved'").bind(ref, id),
    auditStmt(env, ctx, 'withdrawal.paid_manual', 'withdrawal', id, ref),
  ]);
  await notify(env, w.staff_id, 'Withdrawal paid', `${await moneyFor(env, w.staff_id, w.amount_kobo)} has been sent to your bank account. Reference: ${ref}`, '#/wallet');
  return json({ ok: true });
}

// ---------- Paystack ----------
export async function paystack(env, path, method = 'GET', body) {
  if (!env.PAYSTACK_SECRET_KEY) throw bad('Paystack is not connected. Add the PAYSTACK_SECRET_KEY secret first.');
  const api = env.DEV_AUTH_BYPASS === 'true' && env.PAYSTACK_API_URL ? env.PAYSTACK_API_URL : 'https://api.paystack.co';
  const res = await fetch(api + path, {
    method,
    headers: { authorization: 'Bearer ' + env.PAYSTACK_SECRET_KEY, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.status === false) {
    const msg = String(data.message || 'request failed');
    // Paystack's own block on the account: transfers to other people are not switched on yet.
    if (/third party payouts?/i.test(msg)) throw new HttpError(502, 'Paystack has not switched on payouts to staff for the company account yet. Finish the business verification in the Paystack dashboard, or ask Paystack support to enable Transfers. Until then, pay by bank and use “Mark paid (manual)”.', 'paystack');
    throw new HttpError(502, 'Paystack: ' + msg, 'paystack');
  }
  return data.data;
}

// ---------- account name check ----------
const words = (t) => String(t || '').toUpperCase().replace(/[^A-Z ]+/g, ' ').split(/\s+/).filter((w) => w.length >= 2);
// The bank account must be in the staff member's own name: at least their surname (the last name on the portal) must appear.
export const surnameOf = (portalName) => words(portalName).pop() || '';
export function namesMatch(portalName, accountName) {
  const surname = surnameOf(portalName), theirs = new Set(words(accountName));
  return !!surname && theirs.has(surname);
}
export async function resolveAccount(env, bankCode, accountNo) {
  if (!/^\d{10}$/.test(String(accountNo))) throw bad('Account number must be 10 digits.');
  if (!/^[0-9A-Za-z-]{2,10}$/.test(String(bankCode))) throw bad('Choose your bank first.');
  try {
    const d = await paystack(env, `/bank/resolve?account_number=${accountNo}&bank_code=${encodeURIComponent(bankCode)}`);
    if (!d?.account_name) throw new Error('none');
    return String(d.account_name).trim();
  } catch (e) {
    if (e instanceof HttpError && e.status === 400) throw e;
    throw bad('We could not find this account. Check the bank and the account number.');
  }
}
// While a staff member types their account number, the account name appears so they can confirm it.
export async function resolveBankAccount(request, env, ctx) {
  if (!env.PAYSTACK_SECRET_KEY) return json({ available: false });
  const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE actor_id = ? AND action = 'bank.lookup' AND created_at > datetime('now', '-1 hour')").bind(ctx.user.id).first();
  if ((recent?.n || 0) >= 20) throw new HttpError(429, 'Too many account checks. Please wait an hour and try again.', 'rate_limited');
  const q = ctx.query;
  const accountNo = String(q.get('account_number') || ''), bankCode = String(q.get('bank_code') || '');
  await audit(env, ctx, 'bank.lookup', 'staff', ctx.user.id, `…${accountNo.slice(-4)}`);
  const name = await resolveAccount(env, bankCode, accountNo);
  return json({ available: true, account_name: name, matches: namesMatch(ctx.user.full_name, name), portal_name: ctx.user.full_name, surname: surnameOf(ctx.user.full_name) });
}

export async function listBanks(request, env) {
  if (!env.PAYSTACK_SECRET_KEY) return json({ items: [] });
  const cache = caches.default;
  const key = new Request('https://cache.internal/paystack-banks');
  const hit = await cache.match(key);
  if (hit) return new Response(hit.body, hit);
  const data = await paystack(env, '/bank?country=nigeria&perPage=200');
  const resp = json({ items: data.map((b) => ({ name: b.name, code: b.code })) });
  resp.headers.set('cache-control', 'public, max-age=86400');
  await cache.put(key, resp.clone());
  resp.headers.set('cache-control', 'no-store');
  return resp;
}

// Sends an approved withdrawal through Paystack. Used by the Pay button and by automatic payments.
async function sendByPaystack(env, ctx, w) {
  const id = w.id;
  const bank = JSON.parse(w.bank_snapshot);
  if (!bank.bank_code) throw bad('This staff member has no bank code saved. Ask HR to update their bank details, or pay manually.');
  const staff = await env.DB.prepare('SELECT paystack_recipient FROM staff WHERE id = ?').bind(w.staff_id).first();
  let recipient = staff.paystack_recipient;
  if (!recipient) {
    const r = await paystack(env, '/transferrecipient', 'POST', {
      type: 'nuban', name: bank.account_name, account_number: bank.account_no, bank_code: bank.bank_code, currency: 'NGN',
    });
    recipient = r.recipient_code;
    await env.DB.prepare('UPDATE staff SET paystack_recipient = ? WHERE id = ?').bind(recipient, w.staff_id).run();
  }
  const reference = `rngwd${id}${randomId(6).replace(/[^a-z0-9]/gi, '').toLowerCase()}`.slice(0, 50);
  // Mark processing first so it cannot be paid twice.
  const lock = await env.DB.prepare("UPDATE withdrawals SET status = 'processing', method = 'paystack', paid_ref = ? WHERE id = ? AND status = 'approved'").bind(reference, id).run();
  if (lock.meta.changes !== 1) throw bad('This withdrawal changed. Please reload.');
  try {
    const t = await paystack(env, '/transfer', 'POST', {
      source: 'balance', amount: w.amount_kobo, recipient, reference, reason: `RichNation Global Ltd - Staff Wallet withdrawal #${id}`,
    });
    await audit(env, ctx, 'withdrawal.paystack_started', 'withdrawal', id, { reference, status: t.status });
    // Paystack asks for an OTP when "Confirm transfers with OTP" is on: an approver types it in the Management app.
    await env.DB.prepare('UPDATE withdrawals SET note = ? WHERE id = ?').bind(t.status === 'otp' ? OTP_NOTE : '', id).run();
    if (t.status === 'otp') await notify(env, (await approverIds(env)).filter((x) => x !== w.staff_id), 'Enter the Paystack OTP',
      `Paystack sent a code to confirm withdrawal #${id} (${koboToNaira(w.amount_kobo)}). Open Withdrawals and tap Enter Paystack OTP.`, '#/admin/withdrawals?open=' + id);
    if (t.status === 'success') {
      await env.DB.prepare("UPDATE withdrawals SET status = 'paid', paid_at = datetime('now') WHERE id = ?").bind(id).run();
      await notify(env, w.staff_id, 'Withdrawal paid', `${await moneyFor(env, w.staff_id, w.amount_kobo)} has been sent to your bank account.`, '#/wallet');
    }
    if (['rejected', 'blocked', 'failed'].includes(t.status)) {
      await env.DB.prepare("UPDATE withdrawals SET status = 'approved', note = ? WHERE id = ? AND status = 'processing'").bind(`Paystack ${t.status} this payment. Pay by hand or try again.`, id).run();
      throw bad(`Paystack ${t.status} this payment. Pay by hand or try again.`);
    }
    return { paystack_status: t.status, reference };
  } catch (e) {
    await env.DB.prepare("UPDATE withdrawals SET status = 'approved', note = ? WHERE id = ? AND status = 'processing'").bind('Paystack error: ' + e.message, id).run();
    await audit(env, ctx, 'withdrawal.paystack_failed', 'withdrawal', id, e.message);
    throw e;
  }
}

const OTP_NOTE = 'Waiting for the Paystack OTP. Enter the code Paystack sent you.';

// The transfer Paystack is holding for this withdrawal (found by our reference).
async function heldTransfer(env, ctx) {
  await needMoneyApprover(env, ctx.user);
  const w = await loadWd(env, ctx, int(ctx.params.id, { min: 1 }));
  if (w.status !== 'processing' || w.method !== 'paystack' || !w.paid_ref) throw bad('This withdrawal is not waiting for a Paystack OTP.');
  const t = await paystack(env, '/transfer/verify/' + encodeURIComponent(w.paid_ref));
  if (!t?.transfer_code) throw bad('Paystack could not find this payment. Please check the Paystack dashboard.');
  return { w, t };
}

export async function paystackOtp(request, env, ctx) {
  await requirePin(env, ctx, request);
  const b = await readJson(request);
  const otp = String(b.otp || '').replace(/\s/g, '');
  if (!/^\d{4,8}$/.test(otp)) throw bad('Enter the code Paystack sent you (numbers only).');
  const { w, t } = await heldTransfer(env, ctx);
  if (t.status === 'success') return settledPaid(env, ctx, w);
  if (t.status !== 'otp') throw bad(`Paystack says this payment is ${t.status}. It does not need an OTP now.`);
  const r = await paystack(env, '/transfer/finalize_transfer', 'POST', { transfer_code: t.transfer_code, otp });
  await audit(env, ctx, 'withdrawal.paystack_otp', 'withdrawal', w.id, { status: r?.status });
  if (r?.status === 'success') return settledPaid(env, ctx, w);
  await env.DB.prepare("UPDATE withdrawals SET note = '' WHERE id = ?").bind(w.id).run();
  return json({ ok: true, status: r?.status || 'pending' });
}

export async function paystackResendOtp(request, env, ctx) {
  const { w, t } = await heldTransfer(env, ctx);
  if (t.status !== 'otp') throw bad(`Paystack says this payment is ${t.status}. It does not need an OTP now.`);
  await paystack(env, '/transfer/resend_otp', 'POST', { transfer_code: t.transfer_code, reason: 'transfer' });
  await audit(env, ctx, 'withdrawal.paystack_otp_resent', 'withdrawal', w.id, null);
  return json({ ok: true });
}

// What Paystack says about a transfer now → the withdrawal's status. Used by "Check with Paystack", by the
// 5-minute check (so a payment never waits on Paystack reporting back) and by the webhook.
async function applyTransfer(env, actor, w, status) {
  if (w.status !== 'processing') return w.status;
  if (status === 'success') {
    const r = await env.DB.prepare("UPDATE withdrawals SET status = 'paid', note = '', paid_at = datetime('now') WHERE id = ? AND status = 'processing'").bind(w.id).run();
    if (r.meta.changes === 1) {
      await audit(env, actor, 'withdrawal.paystack_success', 'withdrawal', w.id, w.paid_ref);
      await notify(env, w.staff_id, 'Withdrawal paid', `${await moneyFor(env, w.staff_id, w.amount_kobo)} has been sent to your bank account.`, '#/wallet');
    }
    return 'paid';
  }
  if (['failed', 'reversed', 'rejected', 'blocked', 'abandoned'].includes(status)) {
    const r = await env.DB.prepare("UPDATE withdrawals SET status = 'approved', note = ? WHERE id = ? AND status = 'processing'").bind(`Paystack says this payment ${{ reversed: 'was reversed', abandoned: 'was never confirmed', rejected: 'was rejected', blocked: 'was blocked', failed: 'failed' }[status]}. Nothing was sent. Pay by bank and use Mark paid, or try Paystack again.`, w.id).run();
    if (r.meta.changes === 1) {
      await audit(env, actor, 'withdrawal.paystack_' + status, 'withdrawal', w.id, w.paid_ref);
      await notify(env, await approverIds(env), 'Paystack payment did not go through', `Withdrawal #${w.id} (${koboToNaira(w.amount_kobo)}): Paystack says ${status}. Nothing was sent. Pay by bank or try again.`, '#/admin/withdrawals');
    }
    return 'approved';
  }
  // Still waiting: remember whether Paystack is waiting for an OTP, so the app shows the OTP box only then.
  await env.DB.prepare('UPDATE withdrawals SET note = ? WHERE id = ? AND status = \'processing\'').bind(status === 'otp' ? OTP_NOTE : '', w.id).run();
  return 'processing';
}

// POST /api/admin/withdrawals/:id/paystack-check — ask Paystack what happened to this payment.
export async function paystackCheck(request, env, ctx) {
  await needMoneyApprover(env, ctx.user);
  const w = await loadWd(env, ctx, int(ctx.params.id, { min: 1 }));
  if (w.method !== 'paystack' || !w.paid_ref) throw bad('This withdrawal was not sent with Paystack.');
  if (w.status !== 'processing') return json({ ok: true, status: w.status, paystack_status: null });
  let t;
  try { t = await paystack(env, '/transfer/verify/' + encodeURIComponent(w.paid_ref)); }
  catch (e) {
    // Paystack has no record: the transfer was never created, so nothing left the account.
    if (/not found|could not be found|no transfer/i.test(e.message)) t = { status: 'failed' };
    else throw e;
  }
  const status = await applyTransfer(env, ctx, w, t?.status);
  return json({ ok: true, status, paystack_status: t?.status || null });
}

// Every 5 minutes: check Paystack payments that are still waiting (up to 10 at a time, for 7 days).
export async function paystackSweep(env) {
  if (!env.PAYSTACK_SECRET_KEY) return 0;
  const { results } = await env.DB.prepare("SELECT * FROM withdrawals WHERE status = 'processing' AND method = 'paystack' AND paid_ref IS NOT NULL AND decided_at < datetime('now', '-2 minutes') AND decided_at > datetime('now', '-7 days') ORDER BY id LIMIT 10").all();
  const sys = { user: null, ip: 'paystack', ua: 'check' };
  for (const w of results) {
    try { const t = await paystack(env, '/transfer/verify/' + encodeURIComponent(w.paid_ref)); await applyTransfer(env, sys, w, t?.status); }
    catch (e) { console.log('paystack check failed', w.id, e?.message); }
  }
  return results.length;
}

async function settledPaid(env, ctx, w) {
  const r = await env.DB.prepare("UPDATE withdrawals SET status = 'paid', note = '', paid_at = datetime('now') WHERE id = ? AND status = 'processing'").bind(w.id).run();
  if (r.meta.changes === 1) await notify(env, w.staff_id, 'Withdrawal paid', `${await moneyFor(env, w.staff_id, w.amount_kobo)} has been sent to your bank account.`, '#/wallet');
  return json({ ok: true, status: 'success' });
}

export async function payWithPaystack(request, env, ctx) {
  await needMoneyApprover(env, ctx.user);
  await requirePin(env, ctx, request);
  const id = int(ctx.params.id, { min: 1 });
  const w = await loadWd(env, ctx, id);
  if (w.status !== 'approved') throw bad('Only approved withdrawals can be paid.');
  return json({ ok: true, ...(await sendByPaystack(env, ctx, w)) });
}

// Automatic payment once fully approved, within the daily limit. Failures leave it approved for a person to pay.
async function autoPay(env, ctx, id) {
  const settings = await getSettings(env);
  if (settings.auto_pay !== '1' || !env.PAYSTACK_SECRET_KEY) return null;
  const w = await env.DB.prepare('SELECT * FROM withdrawals WHERE id = ?').bind(id).first();
  // Lagos time is UTC+1: "today" starts at midnight in Lagos.
  const today = await env.DB.prepare("SELECT COALESCE(SUM(amount_kobo),0) AS n FROM withdrawals WHERE method = 'paystack' AND status IN ('processing','paid') AND date(COALESCE(paid_at, decided_at), '+1 hour') = date('now', '+1 hour')").first();
  if (today.n + w.amount_kobo > Number(settings.auto_pay_daily_limit_kobo)) {
    await notify(env, await approverIds(env), 'Pay this withdrawal by hand', `Withdrawal #${id} (${koboToNaira(w.amount_kobo)}) was not sent automatically because today's automatic limit of ${koboToNaira(Number(settings.auto_pay_daily_limit_kobo))} would be passed.`, '#/admin/withdrawals?open=' + id);
    return { auto: 'limit' };
  }
  try { return { auto: 'sent', ...(await sendByPaystack(env, ctx, w)) }; }
  catch (e) {
    await notify(env, await approverIds(env), 'Automatic payment failed', `Withdrawal #${id} could not be sent by Paystack: ${e.message}. Retry or pay by hand.`, '#/admin/withdrawals?open=' + id);
    return { auto: 'failed' };
  }
}

// Paystack "Approval URL": before any transfer leaves the Paystack balance, Paystack asks us to confirm it.
// We say yes only to a withdrawal the portal itself is sending right now: same reference, same amount, same
// recipient. A transfer started anywhere else (for example with a stolen key) is refused.
export async function paystackApproval(request, env) {
  const no = (why) => { console.log('paystack approval refused:', why); return new Response(JSON.stringify({ ok: false }), { status: 400, headers: { 'content-type': 'application/json' } }); };
  const raw = await request.text();
  let body;
  try { body = JSON.parse(raw); } catch { return no('unreadable'); }
  const t = body?.data && body.data.reference ? body.data : body;
  const ref = String(t?.reference || '');
  if (!/^rngwd\d+[a-z0-9]*$/.test(ref)) return no('unknown reference');
  const w = await env.DB.prepare("SELECT w.id, w.amount_kobo, w.status, s.paystack_recipient FROM withdrawals w JOIN staff s ON s.id = w.staff_id WHERE w.paid_ref = ? AND w.method = 'paystack'").bind(ref).first();
  // Kept in the audit log, so Management can see that Paystack asked and what the portal answered.
  const sys = { user: null, ip: 'paystack', ua: 'approval' };
  const refuse = async (why) => { if (w) await audit(env, sys, 'withdrawal.paystack_approval_refused', 'withdrawal', w.id, why).catch(() => {}); return no(why); };
  if (!w || w.status !== 'processing') return refuse('no matching withdrawal waiting to be sent');
  if (Number(t.amount) !== w.amount_kobo) return refuse('amount differs');
  const rc = typeof t.recipient === 'object' ? t.recipient?.recipient_code : t.recipient;
  if (rc && w.paystack_recipient && rc !== w.paystack_recipient) return refuse('recipient differs');
  await audit(env, sys, 'withdrawal.paystack_approval_ok', 'withdrawal', w.id, ref).catch(() => {});
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
}

// Paystack webhook: confirms final transfer status. Verified with HMAC SHA-512.
export async function paystackWebhook(request, env) {
  if (!env.PAYSTACK_SECRET_KEY) return new Response('not configured', { status: 404 });
  const raw = await request.text();
  const sig = request.headers.get('x-paystack-signature') || '';
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.PAYSTACK_SECRET_KEY), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign']);
  const mac = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw)))].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (mac.length !== sig.length || !timingSafeEqual(mac, sig)) return new Response('bad signature', { status: 401 });
  const evt = JSON.parse(raw);
  const ref = evt?.data?.reference;
  if (!ref) return new Response('ok');
  // A staff member paying back a loan by card, bank transfer or USSD.
  if (evt.event === 'charge.success' && /^RNL-/.test(ref)) {
    await confirmCardPayment(env, ref).catch((e) => console.log('loan payment check failed', e?.message));
    return new Response('ok');
  }
  const w = await env.DB.prepare("SELECT * FROM withdrawals WHERE paid_ref = ? AND method = 'paystack'").bind(ref).first();
  if (!w) return new Response('ok');
  const sys = { user: null, ip: 'paystack', ua: 'webhook' };
  if (evt.event === 'transfer.success' && w.status === 'processing') {
    await applyTransfer(env, sys, w, 'success');
  } else if ((evt.event === 'transfer.failed' || evt.event === 'transfer.reversed') && ['processing', 'paid'].includes(w.status)) {
    await env.DB.batch([
      env.DB.prepare("UPDATE withdrawals SET status = 'approved', note = ? WHERE id = ?").bind(`Paystack ${evt.event.split('.')[1]} — retry or pay manually`, w.id),
      auditStmt(env, sys, 'withdrawal.' + evt.event.replace('.', '_'), 'withdrawal', w.id, ref),
    ]);
    await notify(env, await approverIds(env), 'Paystack transfer failed', `Withdrawal #${w.id} failed on Paystack. Retry or pay manually.`, '#/admin/withdrawals');
  }
  return new Response('ok');
}

function timingSafeEqual(a, b) {
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

// Full ledger for a staff member (finance view) + company liability.
export async function walletOverview(request, env, ctx) {
  if (!can(ctx.user, 'createPayments') && !(await canApproveMoney(env, ctx.user))) throw forbidden();
  const [total, rows] = await Promise.all([
    env.DB.prepare('SELECT COALESCE(SUM(amount_kobo),0) AS s FROM ledger').first(),
    env.DB.prepare(
      `SELECT s.id, s.full_name, s.staff_no, COALESCE(SUM(CASE WHEN l.account = 'wallet' THEN l.amount_kobo END),0) AS balance_kobo,
         COALESCE(SUM(CASE WHEN l.account = 'salary' THEN l.amount_kobo END),0) AS salary_kobo FROM staff s LEFT JOIN ledger l ON l.staff_id = s.id
       WHERE s.status != 'exited' GROUP BY s.id ORDER BY balance_kobo DESC LIMIT 1000`
    ).all(),
  ]);
  return json({ total_liability_kobo: total.s, items: rows.results });
}

export async function staffLedger(request, env, ctx) {
  if (!can(ctx.user, 'createPayments') && !(await canApproveMoney(env, ctx.user))) throw forbidden();
  const id = int(ctx.params.id, { min: 1 });
  const { results } = await env.DB.prepare(
    'SELECT l.*, c.full_name AS created_by_name FROM ledger l LEFT JOIN staff c ON c.id = l.created_by WHERE l.staff_id = ? ORDER BY l.id DESC LIMIT 500'
  ).bind(id).all();
  return json({ balance_kobo: await balanceOf(env, id), salary_kobo: await salaryBalanceOf(env, id), items: results });
}

// ---------- salary release ----------
// Approved salary waits in each person's Main account. Management release it (for everyone, or chosen
// people): it moves into the Wallet, where it can be withdrawn. Nobody can release their own salary.
export async function salaryAccounts(request, env, ctx) {
  if (!(await canApproveMoney(env, ctx.user))) throw forbidden();
  const { results } = await env.DB.prepare(
    `SELECT s.id, s.full_name, s.staff_no, COALESCE(s.pay_type, 'fixed') AS pay_type, SUM(l.amount_kobo) AS salary_kobo FROM ledger l JOIN staff s ON s.id = l.staff_id
     WHERE l.account = 'salary' GROUP BY s.id HAVING salary_kobo > 0 ORDER BY s.full_name`).all();
  const settings = await getSettings(env);
  const target = pushTargetFor(settings);
  const items = results.map((r) => ({ ...r, target_kobo: r.pay_type === 'performance' ? target : null, reached: r.pay_type !== 'performance' || r.salary_kobo >= target }));
  return json({ items, total_kobo: results.reduce((a, r) => a + r.salary_kobo, 0), target_kobo: target, payday: nextPayday(settings), ready: items.filter((r) => r.pay_type === 'performance' && r.reached).length, me: ctx.user.id });
}

// Moves one person's Main account into their Wallet (an advance or loan due this month is taken first).
export async function releaseSalaryOf(env, sid, by, { quiet = false } = {}) {
  await collectRepayment(env, sid, 'salary', by);
  const amount = await salaryBalanceOf(env, sid);
  if (amount <= 0) return 0;
  // Both rows only go in if the Main account still holds this amount (so it cannot be released twice).
  const res = await env.DB.batch([
    env.DB.prepare(`INSERT INTO ledger (staff_id, amount_kobo, kind, description, created_by, account)
      SELECT ?, ?, 'salary_release', 'Moved to your Wallet', ?, 'salary' WHERE (SELECT COALESCE(SUM(amount_kobo),0) FROM ledger WHERE staff_id = ? AND account = 'salary') = ?`).bind(sid, -amount, by, sid, amount),
    env.DB.prepare(`INSERT INTO ledger (staff_id, amount_kobo, kind, description, created_by, account)
      SELECT ?, ?, 'salary_release', 'Salary released', ?, 'wallet' WHERE changes() = 1`).bind(sid, amount, by),
  ]);
  if (res[0].meta.changes !== 1) return 0;
  if (!quiet) await notify(env, [sid], 'Money moved to your Wallet', `${await moneyFor(env, sid, amount)} has moved from your Main account into your Wallet. You can withdraw it now.`, '#/wallet');
  return amount;
}

// Opens a payout to the person's bank account and holds the money in the same step.
// Returns the withdrawal id, or 0 if the balance is too low or another payout is already open.
export async function openPayout(env, u, amount, note, by) {
  const snapshot = JSON.stringify({ bank_name: u.bank_name, bank_code: u.bank_code, account_no: u.bank_account_no, account_name: u.bank_account_name });
  const res = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO withdrawals (staff_id, amount_kobo, bank_snapshot, note)
       SELECT ?, ?, ?, ? WHERE (SELECT COALESCE(SUM(amount_kobo),0) FROM ledger WHERE staff_id = ? AND account = 'wallet') >= ?
         AND NOT EXISTS (SELECT 1 FROM withdrawals WHERE staff_id = ? AND status IN ('pending','approved','processing'))`
    ).bind(u.id, amount, snapshot, note, u.id, amount, u.id),
    env.DB.prepare(
      `INSERT INTO ledger (staff_id, amount_kobo, kind, description, ref_type, ref_id, created_by)
       SELECT ?, ?, 'withdrawal', ?, 'withdrawal', last_insert_rowid(), ? WHERE changes() = 1`
    ).bind(u.id, -amount, `${note} (held until paid)`, by),
  ]);
  return res[0].meta.changes === 1 ? res[0].meta.last_row_id : 0;
}

export async function releaseSalary(request, env, ctx) {
  if (!(await canApproveMoney(env, ctx.user))) throw forbidden('Only payment approvers can release salaries.');
  await requirePin(env, ctx, request);
  const b = await readJson(request);
  let ids;
  const target = pushTargetFor(await getSettings(env));
  const all = (await env.DB.prepare("SELECT l.staff_id, COALESCE(s.pay_type,'fixed') AS pay_type, SUM(l.amount_kobo) AS k FROM ledger l JOIN staff s ON s.id = l.staff_id WHERE l.account = 'salary' GROUP BY l.staff_id HAVING k > 0").all()).results;
  const info = new Map(all.map((r) => [r.staff_id, r]));
  if (b.all) ids = all.filter((r) => r.pay_type !== 'performance' || r.k >= target).map((r) => r.staff_id);
  else ids = (Array.isArray(b.staff_ids) ? b.staff_ids : []).map((x) => int(x, { min: 1 }));
  if (!ids.length) throw bad('There is nothing ready to move to a Wallet.');
  const released = [], skippedSelf = ids.includes(ctx.user.id), below = [];
  for (const sid of ids) {
    if (sid === ctx.user.id) continue;
    const r = info.get(sid);
    if (r && r.pay_type === 'performance' && r.k < target) { below.push(sid); continue; }
    const amount = await releaseSalaryOf(env, sid, ctx.user.id);
    if (amount > 0) released.push({ staff_id: sid, amount_kobo: amount });
  }
  await audit(env, ctx, 'salary.release', 'ledger', null, { count: released.length, total_kobo: released.reduce((a, r) => a + r.amount_kobo, 0) });
  if (!released.length && below.length) throw bad(`This performance pay has not reached ${koboToNaira(target)} yet.`);
  return json({ ok: true, released, skipped_self: skippedSelf, below_target: below });
}
