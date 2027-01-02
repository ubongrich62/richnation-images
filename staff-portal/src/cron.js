// Scheduled jobs (Worker Cron Triggers — replaces Firebase Cloud Functions).
import { lagosToday, lagosNow, addDays, notify } from './lib.js';
import { paystackSweep } from './handlers/wallet.js';
import { airtimeSweep } from './handlers/airtime.js';
import { meetingsCron } from './handlers/meetings.js';
import { prune } from './handlers/activity.js';
import { runPayday } from './handlers/wallet.js';
import { creditSalaries } from './handlers/mainaccount.js';
import { monthlySummaryCron } from './handlers/summary.js';
import { celebrationEmails } from './handlers/celebrations.js';
import { loanRepaymentsCron } from './handlers/loans.js';
import { morningJob, eveningJob } from './handlers/word.js';
import { funJob } from './handlers/fun.js';

const BACKUP_TABLES = [
  'departments', 'positions', 'staff', 'files', 'reports', 'ledger', 'payments', 'withdrawals', 'rules', 'strikes', 'cases',
  'letters', 'leave_requests', 'attendance', 'tasks', 'conversations', 'conversation_members', 'messages', 'message_files', 'investors', 'clients', 'client_files', 'announcements',
  'announcement_reads', 'tickets', 'ticket_replies', 'suggestions', 'feedback', 'appraisals', 'policies', 'policy_acceptances',
  'audit_log', 'settings', 'directives', 'directive_recipients', 'fx_rates',
];

// Which daily job (if any) the 5-minute tick at this time should also run.
export function dailyJobAt(d) {
  if (d.getUTCMinutes() >= 5) return null;
  return { 1: '0 1 * * *', 5: '0 5 * * *', 11: '0 11 * * *', 17: '0 17 * * *' }[d.getUTCHours()] || null;
}

export async function runScheduled(event, env) {
  // One schedule, every 5 minutes (the free plan allows only 5 schedules for the whole Cloudflare account):
  // meeting reminders each time, and each daily job in the first 5 minutes of its hour (UTC).
  if (event.cron === '*/5 * * * *') {
    await meetingsCron(env).catch((e) => console.log('meeting reminders failed', e?.message));
    await paystackSweep(env).catch((e) => console.log('paystack check failed', e?.message));
    await airtimeSweep(env).catch((e) => console.log('airtime check failed', e?.message));
    const daily = dailyJobAt(new Date(event.scheduledTime || Date.now()));
    if (daily) { console.log('daily job', daily); await runScheduled({ cron: daily, scheduledTime: event.scheduledTime }, env); }
    return;
  }
  const hour = lagosNow().getUTCHours();
  // 6 am Nigeria time: Daily Word, birthdays and work milestones.
  if (event.cron === '0 5 * * *' || hour === 6) {
    await morningJob(env).catch((e) => console.log('daily word morning failed', e?.message));
    return;
  }
  // 12 noon Nigeria time: the "Did you know?" or fun card of the day.
  if (event.cron === '0 11 * * *' || hour === 12) {
    await funJob(env).catch((e) => console.log('fun card failed', e?.message));
    return;
  }
  if (event.cron === '0 1 * * *' || hour === 2) {
    await expireStrikes(env);
    await loanRepaymentsCron(env).catch((e) => console.log('loan repayments failed', e?.message));
    await creditSalaries(env).catch((e) => console.log('salary credit failed', e?.message));
    await runPayday(env).catch((e) => console.log('payday failed', e?.message));
    await prune(env).catch((e) => console.log('prune failed', e?.message));
    await celebrationEmails(env).catch((e) => console.log('celebration emails failed', e?.message));
    await monthlySummaryCron(env).catch((e) => console.log('monthly summary failed', e?.message));
    await backup(env);
  } else {
    await remindDailyReports(env);
    await eveningJob(env).catch((e) => console.log('daily word evening failed', e?.message));
  }
}

async function expireStrikes(env) {
  await env.DB.prepare("UPDATE strikes SET status = 'expired' WHERE status = 'active' AND expires_at < ?").bind(lagosToday()).run();
}

// Nightly backup of every table to R2 as JSON. Keeps 30 days.
async function backup(env) {
  const day = lagosToday();
  const dump = { created_at: new Date().toISOString(), tables: {} };
  for (const t of BACKUP_TABLES) {
    const rows = [];
    let last = 0;
    // page through by rowid to stay within limits
    for (;;) {
      const { results } = await env.DB.prepare(`SELECT rowid AS _rowid, * FROM ${t} WHERE rowid > ? ORDER BY rowid LIMIT 5000`).bind(last).all();
      rows.push(...results);
      if (results.length < 5000) break;
      last = results[results.length - 1]._rowid;
    }
    dump.tables[t] = rows;
  }
  await env.FILES.put(`backups/${day}.json`, JSON.stringify(dump), { httpMetadata: { contentType: 'application/json' } });
  const old = addDays(day, -30);
  const list = await env.FILES.list({ prefix: 'backups/' });
  for (const o of list.objects) {
    const d = o.key.slice(8, 18);
    if (d < old) await env.FILES.delete(o.key);
  }
}

// 6 pm reminder on weekdays to staff who have not submitted today's daily report.
async function remindDailyReports(env) {
  const now = lagosNow();
  const wd = now.getUTCDay();
  if (wd === 0 || wd === 6) return;
  const day = lagosToday();
  const { results } = await env.DB.prepare(
    `SELECT s.id FROM staff s WHERE s.status = 'active' AND s.role != 'super_admin'
       AND NOT EXISTS (SELECT 1 FROM reports r WHERE r.staff_id = s.id AND r.type = 'daily' AND r.period = ? AND r.status IN ('pending','approved'))
       AND NOT EXISTS (SELECT 1 FROM leave_requests l WHERE l.staff_id = s.id AND l.status = 'approved' AND l.start_date <= ? AND l.end_date >= ?)`
  ).bind(day, day, day).all();
  if (results.length) await notify(env, results.map((r) => r.id), 'Daily report reminder', 'Your daily report is due by 11:59 pm today.', '#/reports/new?type=daily');
}
