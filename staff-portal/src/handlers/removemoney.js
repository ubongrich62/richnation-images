// Remove money (Owner and Admins): take money out of a staff member's Wallet and/or Main account, down to ₦0 if
// needed, for example after theft, fraud, an overpayment or a dismissal. A written reason is required, the
// person removing it must type their password again, the staff member is told why, and it goes in the audit log.
// Afterwards Management can start the exit (terminate) or delete the account.
import { json, readJson, str, int, oneOf, bad, forbidden, notFound, nairaToKobo, koboToNaira, auditStmt, notify, balanceOf, salaryBalanceOf } from '../lib.js';
import { requireRecentLogin } from '../auth.js';
import { moneyFor } from './fx.js';

const REMOVERS = ['super_admin', 'admin'];
const ACCOUNT_NAME = { wallet: 'Wallet', salary: 'Main account' };

async function target(env, ctx) {
  if (!REMOVERS.includes(ctx.user.role)) throw forbidden('Only the Owner and Admins can remove money.');
  const id = int(ctx.params.id, { min: 1 });
  const s = await env.DB.prepare('SELECT id, full_name, role, status FROM staff WHERE id = ? AND deleted_at IS NULL').bind(id).first();
  if (!s) throw notFound('Staff not found.');
  if (id === ctx.user.id) throw forbidden('You cannot remove money from your own account.');
  if (s.role === 'super_admin') throw forbidden('Money cannot be removed from the Owner’s account.');
  if (s.role !== 'staff' && ctx.user.role !== 'super_admin') throw forbidden('Only the Owner can remove money from a Management account.');
  return s;
}

async function summary(env, id) {
  const [wallet, salary, open, pay] = await Promise.all([
    balanceOf(env, id), salaryBalanceOf(env, id),
    env.DB.prepare("SELECT id, amount_kobo, status FROM withdrawals WHERE staff_id = ? AND status IN ('pending','approved','processing') ORDER BY id").bind(id).all(),
    env.DB.prepare("SELECT id, amount_kobo FROM payments WHERE staff_id = ? AND status = 'pending' ORDER BY id").bind(id).all(),
  ]);
  return { wallet_kobo: wallet, salary_kobo: salary, open_withdrawals: open.results, pending_payments: pay.results };
}

export async function moneySummary(request, env, ctx) {
  const s = await target(env, ctx);
  return json({ staff: { id: s.id, full_name: s.full_name, status: s.status }, ...(await summary(env, s.id)) });
}

export async function removeMoney(request, env, ctx) {
  const s = await target(env, ctx);
  const b = await readJson(request);
  const account = oneOf(b.account, ['wallet', 'salary', 'both'], 'Account');
  const all = b.all === true || account === 'both';
  const reason = str(b.reason, { min: 10, max: 1000, name: 'Reason' });
  const amount = all ? null : nairaToKobo(b.amount);
  if (!all && amount <= 0) throw bad('Enter the amount to remove.');
  // Always confirm with the password, typed within the last 2 minutes.
  requireRecentLogin(ctx, 120);
  const accounts = account === 'both' ? ['wallet', 'salary'] : [account];
  const removed = [];
  for (const acc of accounts) {
    const bal = acc === 'wallet' ? await balanceOf(env, s.id) : await salaryBalanceOf(env, s.id);
    const take = all ? bal : amount;
    if (take <= 0) continue;
    if (take > bal) throw bad(`Their ${ACCOUNT_NAME[acc]} only has ${koboToNaira(Math.max(0, bal))}.`);
    // Only taken if the balance is still what was checked (nothing can go below ₦0).
    const res = await env.DB.batch([
      env.DB.prepare(`INSERT INTO ledger (staff_id, amount_kobo, kind, description, ref_type, created_by, account)
        SELECT ?, ?, 'deduction', ?, 'removal', ?, ? WHERE (SELECT COALESCE(SUM(amount_kobo),0) FROM ledger WHERE staff_id = ? AND account = ?) = ?`)
        .bind(s.id, -take, `Removed by Management: ${reason}`.slice(0, 300), ctx.user.id, acc, s.id, acc, bal),
      auditStmt(env, ctx, 'money.remove', 'staff', s.id, { account: acc, amount_kobo: take, balance_before: bal, reason: reason.slice(0, 300) }),
    ]);
    if (res[0].meta.changes !== 1) throw bad('Their balance changed just now. Open the page again and try once more.');
    removed.push({ account: acc, amount_kobo: take });
  }
  if (!removed.length) throw bad(account === 'both' ? 'There is no money in their Wallet or Main account.' : `There is no money in their ${ACCOUNT_NAME[account]}.`);
  const lines = await Promise.all(removed.map(async (r) => `${await moneyFor(env, s.id, r.amount_kobo)} from your ${ACCOUNT_NAME[r.account]}`));
  await notify(env, [s.id], 'Money removed by Management', `Management removed ${lines.join(' and ')}.\nReason: ${reason}`, '#/wallet');
  return json({ ok: true, removed, ...(await summary(env, s.id)) });
}
