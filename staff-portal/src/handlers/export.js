// Excel file for the company's accountant: one month of payments, withdrawals, advances and loans, and expense claims.
// Bank account numbers show only their last 4 digits. Built in the Worker; no outside service sees the data.
import { bad, forbidden, can, audit, getSettings, lagosToday, hasAccess } from '../lib.js';
import { buildXlsx } from '../xlsx.js';

const N = (k) => Math.round(Number(k || 0)) / 100; // kobo to naira, kept as a number so Excel can add it up
const LAGOS = (col) => `strftime('%Y-%m', datetime(${col}, '+1 hour'))`;
const dt = (s) => (s ? new Date(String(s).replace(' ', 'T') + 'Z').toLocaleString('en-GB', { timeZone: 'Africa/Lagos', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const cap = (s) => String(s || '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
const mask = (n) => (n ? '•••• ' + String(n).slice(-4) : '');

export async function accountantExport(request, env, ctx) {
  if (!can(ctx.user, 'createPayments') && !can(ctx.user, 'approvePayments') && !hasAccess(ctx.user, 'accounts')) throw forbidden('Only Finance and admins can download the accounts.');
  const month = ctx.query.get('month') || lagosToday().slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw bad('Choose a month.');
  const s = await getSettings(env);
  const [pay, wd, loans, exp, repay] = await env.DB.batch([
    env.DB.prepare(`SELECT p.*, s.full_name, s.staff_no, d.name AS dept, c.full_name AS by_name FROM payments p JOIN staff s ON s.id = p.staff_id
      LEFT JOIN departments d ON d.id = s.department_id LEFT JOIN staff c ON c.id = p.created_by WHERE ${LAGOS('p.created_at')} = ? ORDER BY p.created_at`).bind(month),
    env.DB.prepare(`SELECT w.*, s.full_name, s.staff_no FROM withdrawals w JOIN staff s ON s.id = w.staff_id WHERE ${LAGOS('w.created_at')} = ? ORDER BY w.created_at`).bind(month),
    env.DB.prepare(`SELECT l.*, s.full_name, s.staff_no,
        (SELECT COALESCE(-SUM(amount_kobo),0) FROM ledger g WHERE g.kind = 'loan_repayment' AND g.ref_type = 'loan' AND g.ref_id = l.id) AS repaid
      FROM loans l JOIN staff s ON s.id = l.staff_id WHERE ${LAGOS('l.created_at')} = ? OR l.status = 'active' OR ${LAGOS('COALESCE(l.repaid_at, l.decided_at)')} = ? ORDER BY l.created_at`).bind(month, month),
    env.DB.prepare(`SELECT e.*, s.full_name, s.staff_no FROM expenses e JOIN staff s ON s.id = e.staff_id WHERE ${LAGOS('e.created_at')} = ? ORDER BY e.created_at`).bind(month),
    env.DB.prepare(`SELECT COALESCE(-SUM(amount_kobo),0) AS k FROM ledger WHERE kind = 'loan_repayment' AND ${LAGOS('created_at')} = ?`).bind(month),
  ]);
  const P = pay.results, W = wd.results, L = loans.results, E = exp.results;
  const sum = (rows, f) => rows.filter(f).reduce((a, r) => a + r.amount_kobo, 0);
  const totalRow = (cols, label, values) => { const r = cols.map((_, i) => values[i] ?? ''); r[0] = label; r.__bold = true; return r; };

  const payCols = [{ label: 'Date', width: 20 }, { label: 'Staff no.', width: 12 }, { label: 'Name', width: 26 }, { label: 'Department', width: 18 }, { label: 'Type', width: 14 },
    { label: 'Period', width: 14 }, { label: 'Amount (NGN)', width: 16, money: true }, { label: 'Status', width: 12 }, { label: 'Entered by', width: 22 }, { label: 'Note', width: 40 }];
  const wdCols = [{ label: 'Requested', width: 20 }, { label: 'Staff no.', width: 12 }, { label: 'Name', width: 26 }, { label: 'Amount (NGN)', width: 16, money: true }, { label: 'Status', width: 12 },
    { label: 'Bank', width: 22 }, { label: 'Account', width: 12 }, { label: 'Paid by', width: 12 }, { label: 'Reference', width: 26 }, { label: 'Paid on', width: 20 }, { label: 'Note', width: 30 }];
  const loanCols = [{ label: 'Requested', width: 20 }, { label: 'Staff no.', width: 12 }, { label: 'Name', width: 26 }, { label: 'Type', width: 12 }, { label: 'Amount (NGN)', width: 16, money: true },
    { label: 'Months', width: 9 }, { label: 'Monthly (NGN)', width: 15, money: true }, { label: 'Paid back (NGN)', width: 16, money: true }, { label: 'Still owed (NGN)', width: 16, money: true }, { label: 'Status', width: 14 }];
  const expCols = [{ label: 'Claimed', width: 20 }, { label: 'Spent on', width: 12 }, { label: 'Staff no.', width: 12 }, { label: 'Name', width: 26 }, { label: 'Category', width: 16 },
    { label: 'Amount (NGN)', width: 16, money: true }, { label: 'Status', width: 12 }, { label: 'Description', width: 44 }];

  const approvedPay = sum(P, (r) => r.status === 'approved');
  const paidOut = sum(W, (r) => r.status === 'paid');
  const owedNow = L.filter((l) => l.status === 'active').reduce((a, l) => a + Math.max(0, l.amount_kobo - l.repaid), 0);
  const givenNow = (l) => (l.created_at || '').slice(0, 7) === month && ['active', 'repaid', 'written_off'].includes(l.status);
  const lent = sum(L, givenNow);
  const sheets = [
    { name: 'Summary', columns: [{ label: 'Item', width: 46 }, { label: 'Count', width: 10 }, { label: 'Amount (NGN)', width: 18, money: true }],
      rows: [
        [`${s.company_name || 'RichNation Global Ltd'}: accounts for ${new Date(month + '-15T12:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })}`, '', ''],
        ['Payments approved (money earned by staff)', P.filter((r) => r.status === 'approved').length, N(approvedPay)],
        ['Payments still waiting for approval', P.filter((r) => r.status === 'pending').length, N(sum(P, (r) => r.status === 'pending'))],
        ['Paid out to staff bank accounts', W.filter((r) => r.status === 'paid').length, N(paidOut)],
        ['Payouts not yet finished', W.filter((r) => ['pending', 'approved', 'processing'].includes(r.status)).length, N(sum(W, (r) => ['pending', 'approved', 'processing'].includes(r.status)))],
        ['Expense claims approved (paid back to staff)', E.filter((r) => r.status === 'approved').length, N(sum(E, (r) => r.status === 'approved'))],
        ['Advances and loans given this month', L.filter(givenNow).length, N(lent)],
        ['Advance and loan repayments collected', '', N(repay.results[0].k)],
        ['Still owed on advances and loans (today)', L.filter((l) => l.status === 'active').length, N(owedNow)],
        ['', '', ''],
        [`Produced by the staff portal on ${dt(new Date().toISOString().slice(0, 19).replace('T', ' '))}. Bank account numbers show the last 4 digits only.`, '', ''],
      ] },
    { name: 'Payments', columns: payCols, rows: [
      ...P.map((r) => [dt(r.created_at), r.staff_no, r.full_name, r.dept || '', cap(r.category), r.period, N(r.amount_kobo), cap(r.status), r.by_name || '', r.note]),
      totalRow(payCols, 'Total approved', { 6: N(approvedPay) }),
    ] },
    { name: 'Withdrawals', columns: wdCols, rows: [
      ...W.map((r) => { const b = JSON.parse(r.bank_snapshot || '{}'); return [dt(r.created_at), r.staff_no, r.full_name, N(r.amount_kobo), cap(r.status), b.bank_name || '', mask(b.account_no), cap(r.method || ''), r.paid_ref || '', dt(r.paid_at), r.note]; }),
      totalRow(wdCols, 'Total paid', { 3: N(paidOut) }),
    ] },
    { name: 'Advances and loans', columns: loanCols, rows: L.map((l) => [dt(l.created_at), l.staff_no, l.full_name, cap(l.kind), N(l.amount_kobo), l.months, N(l.monthly_kobo), N(l.repaid),
      ['active'].includes(l.status) ? N(Math.max(0, l.amount_kobo - l.repaid)) : 0, cap(l.status)]) },
    { name: 'Expense claims', columns: expCols, rows: [
      ...E.map((r) => [dt(r.created_at), r.spent_on, r.staff_no, r.full_name, cap(r.category), N(r.amount_kobo), cap(r.status), r.description]),
      totalRow(expCols, 'Total approved', { 5: N(sum(E, (r) => r.status === 'approved')) }),
    ] },
  ];
  await audit(env, ctx, 'export.accounts', 'export', null, month);
  return new Response(buildXlsx(sheets), { headers: {
    'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'content-disposition': `attachment; filename="RichNation-accounts-${month}.xlsx"`, 'cache-control': 'no-store' } });
}
