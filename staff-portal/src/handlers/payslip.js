// Monthly payslips as PDF files. Staff download their own; HR, admins and Finance can download anyone's.
// Months follow Lagos time, the same as the dashboard's earnings panel.
import { json, bad, forbidden, notFound, int, can, audit, lagosToday } from '../lib.js';
import { currentRates, getPolicy, canSeeNairaFor, effectiveCurrency } from './fx.js';
import { Pdf, textWidth } from '../pdf.js';

const LAGOS_MONTH = "strftime('%Y-%m', datetime(created_at, '+1 hour'))";
const CATEGORY = { salary: 'Salary', bonus: 'Bonus', commission: 'Commission', allowance: 'Allowance', refund: 'Refund', performance: 'Performance pay', other: 'Other payment' };
const monthName = (m) => new Date(m + '-15T12:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dateText = (iso) => new Date(iso.replace(' ', 'T') + 'Z').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' });
// The end of a Lagos month, written in UTC like the ledger's times.
const monthEndUtc = (m) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 1) - 3600e3).toISOString().slice(0, 19).replace('T', ' '); };

function checkMonth(m) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(m))) throw bad('Choose a month.');
  if (m > lagosToday().slice(0, 7)) throw bad('That month has not started yet.');
  return m;
}

async function payslipData(env, staffId, month) {
  const u = await env.DB.prepare(`SELECT s.*, d.name AS department_name FROM staff s LEFT JOIN departments d ON d.id = s.department_id WHERE s.id = ? AND s.deleted_at IS NULL`).bind(staffId).first();
  if (!u) throw notFound('Staff member not found.');
  const end = monthEndUtc(month);
  const [earn, released, withdrawn, wallet, salary, ded, other] = await env.DB.batch([
    env.DB.prepare(`SELECT l.amount_kobo, l.description, l.created_at, l.account, p.category, p.note FROM ledger l LEFT JOIN payments p ON l.ref_type = 'payment' AND p.id = l.ref_id
      WHERE l.staff_id = ? AND l.kind = 'payment' AND strftime('%Y-%m', datetime(l.created_at, '+1 hour')) = ? ORDER BY l.id`).bind(staffId, month),
    env.DB.prepare(`SELECT COALESCE(SUM(amount_kobo),0) AS k FROM ledger WHERE staff_id = ? AND kind = 'salary_release' AND account = 'wallet' AND ${LAGOS_MONTH} = ?`).bind(staffId, month),
    env.DB.prepare(`SELECT COALESCE(SUM(amount_kobo),0) AS k, COUNT(*) AS n FROM withdrawals WHERE staff_id = ? AND status = 'paid' AND strftime('%Y-%m', datetime(paid_at, '+1 hour')) = ?`).bind(staffId, month),
    env.DB.prepare("SELECT COALESCE(SUM(amount_kobo),0) AS k FROM ledger WHERE staff_id = ? AND account = 'wallet' AND created_at <= ?").bind(staffId, end),
    env.DB.prepare("SELECT COALESCE(SUM(amount_kobo),0) AS k FROM ledger WHERE staff_id = ? AND account = 'salary' AND created_at <= ?").bind(staffId, end),
    env.DB.prepare(`SELECT amount_kobo, description, created_at FROM ledger WHERE staff_id = ? AND kind IN ('loan_repayment','deduction','deduction_refund') AND ${LAGOS_MONTH} = ? ORDER BY id`).bind(staffId, month),
    env.DB.prepare(`SELECT COALESCE(SUM(CASE WHEN kind = 'loan' THEN amount_kobo END),0) AS lent, COALESCE(SUM(CASE WHEN kind = 'expense' THEN amount_kobo END),0) AS refunded
      FROM ledger WHERE staff_id = ? AND kind IN ('loan','expense') AND ${LAGOS_MONTH} = ?`).bind(staffId, month),
  ]);
  const rows = earn.results.map((r) => ({
    date: r.created_at, amount_kobo: r.amount_kobo,
    text: [CATEGORY[r.category] || r.description || 'Payment', r.note].filter(Boolean).join(' - '),
  }));
  const gross = rows.reduce((a, r) => a + r.amount_kobo, 0);
  const dedRows = ded.results.map((r) => ({ date: r.created_at, amount_kobo: -r.amount_kobo, text: r.description }));
  const deductions = dedRows.reduce((a, r) => a + r.amount_kobo, 0);
  return { u, month, rows, gross, dedRows, deductions, net: gross - deductions, lent: other.results[0].lent, refunded: other.results[0].refunded, released: released.results[0].k, withdrawn: withdrawn.results[0].k, withdrawals: withdrawn.results[0].n, wallet_end: wallet.results[0].k, salary_end: salary.results[0].k };
}

// Staff who may not see Naira get their own currency at today's rate (pay itself is always in Naira).
async function currencyFor(env, viewer, u) {
  if (viewer.id !== u.id || canSeeNairaFor(u)) return { code: 'NGN', rate: 1 };
  const [{ rates, info }, policy] = await Promise.all([currentRates(env), getPolicy(env)]);
  const code = effectiveCurrency(u, policy, rates);
  return code === 'NGN' ? { code: 'NGN', rate: 1 } : { code, rate: rates[code], updated: info?.[code]?.updated_at || null };
}

export function renderPayslip(d, cur, company = 'RichNation Global Ltd') {
  const money = (k) => `${cur.code} ${(k / 100 / cur.rate).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const u = d.u, ref = `PS-${u.staff_no || u.id}-${d.month}`;
  const pdf = new Pdf(`Payslip ${monthName(d.month)} - ${u.full_name}`);
  const L = 40, R = 555, ORANGE = '#FD5A02', BLACK = '#0B0B0B', MUTED = '#666666', SOFT = '#F4F1EE';
  // Header band
  pdf.box(0, 0, 595, 96, BLACK);
  pdf.box(0, 96, 595, 4, ORANGE);
  pdf.text(L, 46, 'Rich', { size: 26, bold: true, color: ORANGE });
  pdf.text(L + textWidth('Rich', 26, true), 46, 'Nation', { size: 26, bold: true, color: '#FFFFFF' });
  pdf.text(L + 2, 66, 'GLOBAL LTD', { size: 11, bold: true, color: ORANGE });
  pdf.text(R, 46, 'PAYSLIP', { size: 22, bold: true, color: '#FFFFFF', align: 'right' });
  pdf.text(R, 66, monthName(d.month), { size: 12, bold: true, color: ORANGE, align: 'right' });
  // Employee details
  let y = 130;
  const pair = (x, label, value) => { pdf.text(x, y, label, { size: 8, color: MUTED }); pdf.text(x, y + 13, value || '-', { size: 10.5, bold: true, maxWidth: 240 }); };
  const rowsLeft = [['Name', u.full_name], ['Staff number', u.staff_no], ['Position', u.position_title], ['Department', u.department_name]];
  const rowsRight = [['Pay period', monthName(d.month)], ['Pay type', u.pay_type === 'performance' ? 'Performance-based' : 'Fixed salary'], ['Date joined', u.date_joined ? dateText(u.date_joined + ' 12:00:00') : '-'], ['Payment reference', ref]];
  for (let i = 0; i < 4; i++) { pair(L, ...rowsLeft[i]); pair(320, ...rowsRight[i]); y += 34; }
  // Earnings table
  y += 6;
  const head = (title) => { pdf.box(L, y, R - L, 22, SOFT); pdf.text(L + 10, y + 15, title, { size: 10, bold: true }); pdf.text(R - 10, y + 15, 'Amount', { size: 9, bold: true, color: MUTED, align: 'right' }); y += 32; };
  head('Earnings');
  if (!d.rows.length) { pdf.text(L + 10, y, 'No earnings were paid in this month.', { size: 9.5, color: MUTED }); y += 18; }
  for (const r of d.rows) {
    if (y > 700) { pdf.newPage(); y = 50; head('Earnings (continued)'); }
    pdf.text(L + 10, y, dateText(r.date), { size: 9, color: MUTED });
    pdf.text(L + 90, y, r.text, { size: 9.5, maxWidth: 300 });
    pdf.text(R - 10, y, money(r.amount_kobo), { size: 9.5, align: 'right' });
    pdf.line(L, y + 7, R, y + 7, '#EEEEEE');
    y += 20;
  }
  pdf.text(L + 10, y + 4, 'Total earnings', { size: 10, bold: true });
  pdf.text(R - 10, y + 4, money(d.gross), { size: 10, bold: true, align: 'right' });
  y += 26;
  head('Deductions');
  if (!d.dedRows.length) { pdf.text(L + 10, y, 'No deductions this month.', { size: 9.5, color: MUTED }); pdf.text(R - 10, y, money(0), { size: 9.5, align: 'right' }); y += 26; }
  else {
    for (const r of d.dedRows) {
      if (y > 700) { pdf.newPage(); y = 50; head('Deductions (continued)'); }
      pdf.text(L + 10, y, dateText(r.date), { size: 9, color: MUTED });
      pdf.text(L + 90, y, r.text, { size: 9.5, maxWidth: 300 });
      pdf.text(R - 10, y, '-' + money(r.amount_kobo), { size: 9.5, align: 'right' });
      pdf.line(L, y + 7, R, y + 7, '#EEEEEE');
      y += 20;
    }
    pdf.text(L + 10, y + 4, 'Total deductions', { size: 10, bold: true });
    pdf.text(R - 10, y + 4, '-' + money(d.deductions), { size: 10, bold: true, align: 'right' });
    y += 26;
  }
  if (y > 680) { pdf.newPage(); y = 50; }
  // Net pay
  pdf.box(L, y, R - L, 44, BLACK);
  pdf.box(L, y, 6, 44, ORANGE);
  pdf.text(L + 20, y + 27, 'NET PAY', { size: 12, bold: true, color: '#FFFFFF' });
  pdf.text(R - 16, y + 28, money(d.net), { size: 16, bold: true, color: ORANGE, align: 'right' });
  y += 66;
  // Money movements
  pdf.text(L, y, 'Your accounts this month', { size: 10.5, bold: true });
  y += 16;
  const mv = [
    ['Moved from your Main account to your Wallet', money(d.released)],
    ...(d.lent ? [['Salary advance or loan paid to your Wallet', money(d.lent)]] : []),
    ...(d.refunded ? [['Expenses paid back to your Wallet', money(d.refunded)]] : []),
    [`Withdrawn to your bank (${d.withdrawals})`, money(d.withdrawn)],
    ['Wallet balance at the end of the month', money(d.wallet_end)],
    ['Main account balance at the end of the month', money(d.salary_end)],
  ];
  for (const [a, b] of mv) { pdf.text(L + 10, y, a, { size: 9.5, color: '#333333' }); pdf.text(R - 10, y, b, { size: 9.5, align: 'right' }); pdf.line(L, y + 7, R, y + 7, '#EEEEEE'); y += 19; }
  // Footer
  y = Math.max(y + 20, 735);
  pdf.line(L, y - 12, R, y - 12, '#DDDDDD');
  const note = cur.code === 'NGN'
    ? 'All amounts are in Nigerian naira (NGN).'
    : `Amounts are shown in ${cur.code} at RichNation's current rate (1 ${cur.code} = NGN ${Number(cur.rate).toLocaleString('en-US')}). All pay is made in Nigerian naira.`;
  y = pdf.para(L, y, `${note} This payslip was produced by the ${company} staff portal on ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Lagos' })}. It is confidential. If anything looks wrong, raise a support ticket in the portal.`, { size: 8, color: MUTED, width: R - L });
  return pdf.bytes();
}

async function availableMonths(env, staffId) {
  const { results } = await env.DB.prepare(`SELECT ${LAGOS_MONTH} AS m, COALESCE(SUM(CASE WHEN kind = 'payment' THEN amount_kobo END),0) AS earned FROM ledger WHERE staff_id = ? GROUP BY m ORDER BY m DESC LIMIT 24`).bind(staffId).all();
  const now = lagosToday().slice(0, 7);
  if (!results.some((r) => r.m === now)) results.unshift({ m: now, earned: 0 });
  return results.map((r) => ({ month: r.m, name: monthName(r.m), earned_kobo: r.earned, current: r.m === now }));
}

export const pdfResponse = (bytes, name) => new Response(bytes, { headers: { 'content-type': 'application/pdf', 'content-disposition': `attachment; filename="${name}"`, 'cache-control': 'no-store' } });
const fileName = (u, m) => `RichNation-payslip-${m}-${String(u.staff_no || u.id).replace(/[^\w-]/g, '')}.pdf`;
const PAYSLIP_READERS = (u) => can(u, 'manageStaff') || can(u, 'createPayments');

export async function myPayslips(request, env, ctx) {
  return json({ items: await availableMonths(env, ctx.user.id) });
}
export async function myPayslipPdf(request, env, ctx) {
  const d = await payslipData(env, ctx.user.id, checkMonth(ctx.query.get('month')));
  return pdfResponse(renderPayslip(d, await currencyFor(env, ctx.user, d.u)), fileName(d.u, d.month));
}
export async function staffPayslips(request, env, ctx) {
  if (!PAYSLIP_READERS(ctx.user)) throw forbidden('Only HR, admins and Finance can see staff payslips.');
  return json({ items: await availableMonths(env, int(ctx.params.id, { min: 1 })) });
}
export async function staffPayslipPdf(request, env, ctx) {
  if (!PAYSLIP_READERS(ctx.user)) throw forbidden('Only HR, admins and Finance can see staff payslips.');
  const d = await payslipData(env, int(ctx.params.id, { min: 1 }), checkMonth(ctx.query.get('month')));
  await audit(env, ctx, 'payslip.download', 'staff', d.u.id, d.month);
  return pdfResponse(renderPayslip(d, { code: 'NGN', rate: 1 }), fileName(d.u, d.month));
}
