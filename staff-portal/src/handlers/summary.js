// Monthly summary for the owner and admins: payroll, withdrawals, reports, strikes and more.
// Sent automatically on the 1st of each month (for the month before), and on demand from the Management app.
import { json, bad, forbidden, notify, audit, lagosToday } from '../lib.js';
import { emailEnabled, brandedEmail, sendEmails } from '../email.js';

const READERS = ['super_admin', 'admin'];
const naira = (k) => '₦' + (Number(k || 0) / 100).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const monthName = (m) => new Date(m + '-15T12:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const nextMonth = (m) => { const [y, mo] = m.split('-').map(Number); return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`; };
export const lastMonth = () => { const [y, mo] = lagosToday().split('-').map(Number); return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`; };

export async function buildSummary(env, month) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw bad('Month must look like 2026-12.');
  const from = month + '-01', to = nextMonth(month) + '-01';
  const D = env.DB;
  const one = (sql, ...v) => D.prepare(sql).bind(...v).first();
  const all = async (sql, ...v) => (await D.prepare(sql).bind(...v).all()).results;
  const [pay, payByCat, releases, wdPaid, wdOpen, wdFailed, reps, late, topLate, strikes, strikeTop, staff, joined, left, leave, tickets, paused, restricted] = await Promise.all([
    one("SELECT COUNT(*) AS n, COALESCE(SUM(amount_kobo),0) AS k FROM payments WHERE status = 'approved' AND decided_at >= ? AND decided_at < ?", from, to),
    all("SELECT category, COUNT(*) AS n, COALESCE(SUM(amount_kobo),0) AS k FROM payments WHERE status = 'approved' AND decided_at >= ? AND decided_at < ? GROUP BY category ORDER BY k DESC", from, to),
    one("SELECT COUNT(*) AS n, COALESCE(SUM(amount_kobo),0) AS k FROM ledger WHERE kind = 'salary_release' AND account = 'wallet' AND created_at >= ? AND created_at < ?", from, to),
    one("SELECT COUNT(*) AS n, COALESCE(SUM(amount_kobo),0) AS k FROM withdrawals WHERE status = 'paid' AND paid_at >= ? AND paid_at < ?", from, to),
    one("SELECT COUNT(*) AS n, COALESCE(SUM(amount_kobo),0) AS k FROM withdrawals WHERE status IN ('pending','approved','processing')"),
    one("SELECT COUNT(*) AS n FROM withdrawals WHERE status IN ('failed','rejected') AND created_at >= ? AND created_at < ?", from, to),
    one("SELECT COUNT(*) AS n, SUM(status = 'approved') AS approved, SUM(status = 'returned') AS returned, SUM(status = 'pending') AS waiting FROM reports WHERE submitted_at >= ? AND submitted_at < ?", from, to),
    one("SELECT COUNT(*) AS n FROM reports WHERE on_time = 0 AND submitted_at >= ? AND submitted_at < ?", from, to),
    all("SELECT s.full_name AS name, COUNT(*) AS n FROM reports r JOIN staff s ON s.id = r.staff_id WHERE r.on_time = 0 AND r.submitted_at >= ? AND r.submitted_at < ? GROUP BY r.staff_id ORDER BY n DESC LIMIT 5", from, to),
    one("SELECT COUNT(*) AS n FROM strikes WHERE created_at >= ? AND created_at < ?", from, to),
    all("SELECT s.full_name AS name, COUNT(*) AS n FROM strikes k JOIN staff s ON s.id = k.staff_id WHERE k.created_at >= ? AND k.created_at < ? GROUP BY k.staff_id ORDER BY n DESC LIMIT 5", from, to),
    one("SELECT COUNT(*) AS n FROM staff WHERE status = 'active' AND deleted_at IS NULL"),
    one("SELECT COUNT(*) AS n FROM staff WHERE created_at >= ? AND created_at < ? AND deleted_at IS NULL", from, to),
    one("SELECT COUNT(*) AS n FROM audit_log WHERE action IN ('staff.deleted','staff.exited') AND created_at >= ? AND created_at < ?", from, to),
    one("SELECT COUNT(*) AS n FROM leave_requests WHERE status = 'approved' AND decided_at >= ? AND decided_at < ?", from, to),
    one("SELECT COUNT(*) AS n FROM tickets WHERE status != 'resolved'"),
    one("SELECT COUNT(*) AS n FROM staff WHERE guarantor_locked_at IS NOT NULL AND deleted_at IS NULL"),
    one("SELECT COUNT(*) AS n FROM staff WHERE status = 'restricted' AND deleted_at IS NULL"),
  ]);
  return {
    month, month_name: monthName(month),
    payroll: { total_kobo: pay.k, count: pay.n, by_category: payByCat, salary_released_kobo: releases.k, salary_releases: releases.n },
    withdrawals: { paid_kobo: wdPaid.k, paid: wdPaid.n, waiting: wdOpen.n, waiting_kobo: wdOpen.k, failed_or_rejected: wdFailed.n },
    reports: { submitted: reps.n || 0, approved: reps.approved || 0, returned: reps.returned || 0, waiting: reps.waiting || 0, late: late.n, most_late: topLate },
    strikes: { issued: strikes.n, most: strikeTop, restricted_staff: restricted.n },
    staff: { active: staff.n, joined: joined.n, left: left.n, paused_for_guarantors: paused.n },
    leave_approved: leave.n, open_support_tickets: tickets.n,
  };
}

// Plain text version, used for the email and the in-app message.
export function summaryText(s) {
  const lines = (arr, unit) => arr.length ? arr.map((x) => `   • ${x.name}: ${x.n} ${unit}${x.n === 1 ? '' : 's'}`).join('\n') : '';
  const cats = s.payroll.by_category.map((c) => `   • ${c.category[0].toUpperCase() + c.category.slice(1)}: ${naira(c.k)} (${c.n})`).join('\n');
  return [
    `PAYROLL\nTotal approved pay: ${naira(s.payroll.total_kobo)} in ${s.payroll.count} payment${s.payroll.count === 1 ? '' : 's'}.${cats ? '\n' + cats : ''}\nSalary released to wallets: ${naira(s.payroll.salary_released_kobo)}.`,
    `WITHDRAWALS\nPaid out: ${naira(s.withdrawals.paid_kobo)} in ${s.withdrawals.paid} withdrawal${s.withdrawals.paid === 1 ? '' : 's'}.\nStill waiting now: ${s.withdrawals.waiting} (${naira(s.withdrawals.waiting_kobo)}).\nFailed or rejected: ${s.withdrawals.failed_or_rejected}.`,
    `REPORTS\nSubmitted: ${s.reports.submitted} · Approved: ${s.reports.approved} · Returned: ${s.reports.returned} · Waiting for review: ${s.reports.waiting}.\nLate reports: ${s.reports.late}.${s.reports.most_late.length ? '\nMost late:\n' + lines(s.reports.most_late, 'late report') : ''}`,
    `STRIKES\nIssued: ${s.strikes.issued}. Staff restricted (3 strikes): ${s.strikes.restricted_staff}.${s.strikes.most.length ? '\n' + lines(s.strikes.most, 'strike') : ''}`,
    `STAFF\nActive staff: ${s.staff.active}. Joined: ${s.staff.joined}. Left: ${s.staff.left}.\nAccounts paused for missing guarantors: ${s.staff.paused_for_guarantors}.\nLeave approved: ${s.leave_approved}. Open support tickets: ${s.open_support_tickets}.`,
  ].join('\n\n');
}

export async function sendSummary(env, month, ctx = null) {
  const s = await buildSummary(env, month);
  const text = summaryText(s);
  const { results: people } = await env.DB.prepare(`SELECT id, email, full_name, role FROM staff WHERE role IN (${READERS.map(() => '?').join(',')}) AND status = 'active' AND deleted_at IS NULL`).bind(...READERS).all();
  await notify(env, people.map((p) => p.id), `Monthly summary: ${s.month_name}`, text.slice(0, 900), '#/admin/summary?month=' + month).catch(() => {});
  let emailed = 0;
  if (emailEnabled(env)) {
    emailed = await sendEmails(env, people, (p) => ({ subject: `Monthly summary: ${s.month_name}`, ...brandedEmail(env, {
      kicker: 'Monthly summary', title: `${s.month_name} at RichNation`, recipientName: p.full_name.split(' ')[0], recipientRole: p.role,
      body: `Here is how ${s.month_name} went.\n\n${text}`, link: '#/admin/summary?month=' + month, buttonText: 'Open the full summary',
    }) })).catch(() => 0);
  }
  if (ctx) await audit(env, ctx, 'summary.sent', 'settings', null, month);
  return { summary: s, recipients: people.length, emailed, email_enabled: emailEnabled(env) };
}

// Cron, on the 1st: send last month's summary once.
export async function monthlySummaryCron(env) {
  if (lagosToday().slice(8) !== '01') return;
  const month = lastMonth();
  const done = await env.DB.prepare("SELECT value FROM settings WHERE key = 'summary_sent'").first();
  if (done?.value === month) return;
  await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('summary_sent', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(month).run();
  await sendSummary(env, month);
}

function needReader(u) { if (!READERS.includes(u.role)) throw forbidden('Only the owner and admins can see the monthly summary.'); }

export async function getSummary(request, env, ctx) {
  needReader(ctx.user);
  const s = await buildSummary(env, ctx.query.get('month') || lastMonth());
  return json({ ...s, text: summaryText(s) });
}

export async function sendSummaryNow(request, env, ctx) {
  needReader(ctx.user);
  const month = ctx.query.get('month') || lastMonth();
  const r = await sendSummary(env, month, ctx);
  return json({ ok: true, recipients: r.recipients, emailed: r.emailed, email_enabled: r.email_enabled });
}
