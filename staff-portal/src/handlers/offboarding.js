// Leaving the company: an exit checklist, the final pay, and a clearance letter.
// The checklist is worked out live from the records (company items, money, loans), so it can never be ticked by mistake.
// Only the hand-done steps (handover, ID card, company logins) are ticked by HR.
import {
  json, readJson, str, int, oneOf, bad, forbidden, notFound, need, dateStr, audit, auditStmt, notify,
  getSettings, lagosToday, balanceOf, salaryBalanceOf, koboToNaira, staffIdsWithRoles,
} from '../lib.js';
import { requirePin } from './security.js';
import { needMoneyApprover, approverIds } from './approvals.js';
import { releaseSalaryOf, openPayout } from './wallet.js';
import { collectRepayment, loanLeft, writeOffLoan } from './loans.js';
import { pdfResponse } from './payslip.js';
import { Pdf, textWidth } from '../pdf.js';

const REASONS = { resigned: 'Resigned', contract_end: 'End of contract', dismissed: 'Dismissed', retired: 'Retired', other: 'Other' };
// Steps HR ticks by hand. The exit interview is optional.
const MANUAL = [
  ['handover', 'Work handed over to a colleague', true],
  ['id_card', 'Staff ID card collected', true],
  ['logins', 'Company logins, passwords and social media accounts handed back', true],
  ['interview', 'Exit interview held (optional)', false],
];
const dateText = (d) => new Date(String(d).slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

async function loadExit(env, id) {
  const e = await env.DB.prepare(`SELECT e.*, s.full_name, s.staff_no, s.email, s.role, s.status AS staff_status, s.position_title, s.date_joined, s.pay_type,
      s.bank_name, s.bank_code, s.bank_account_no, s.bank_account_name, d.name AS department_name,
      sb.full_name AS started_by_name, cb.full_name AS completed_by_name
    FROM exits e JOIN staff s ON s.id = e.staff_id LEFT JOIN departments d ON d.id = s.department_id
    LEFT JOIN staff sb ON sb.id = e.started_by LEFT JOIN staff cb ON cb.id = e.completed_by WHERE e.id = ?`).bind(id).first();
  if (!e) throw notFound('Exit not found.');
  e.manual = JSON.parse(e.manual || '{}');
  return e;
}

// Everything that must be true before the person can be signed off.
async function checklist(env, e) {
  const sid = e.staff_id;
  const [items, pay, exp, loanReq, wd] = await env.DB.batch([
    env.DB.prepare("SELECT id, name, kind, tag FROM assets WHERE assigned_to = ? AND status = 'assigned' ORDER BY name").bind(sid),
    env.DB.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(amount_kobo),0) AS k FROM payments WHERE staff_id = ? AND status = 'pending'").bind(sid),
    env.DB.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(amount_kobo),0) AS k FROM expenses WHERE staff_id = ? AND status = 'pending'").bind(sid),
    env.DB.prepare("SELECT COUNT(*) AS n FROM loans WHERE staff_id = ? AND status = 'pending'").bind(sid),
    env.DB.prepare("SELECT id, amount_kobo, status, note FROM withdrawals WHERE staff_id = ? AND status IN ('pending','approved','processing') ORDER BY id DESC LIMIT 1").bind(sid),
  ]);
  const { left: loanOwed } = await loanLeft(env, sid);
  const salary = await salaryBalanceOf(env, sid);
  const wallet = await balanceOf(env, sid);
  const openWd = wd.results[0] || null;
  const waiting = pay.results[0].n + exp.results[0].n + loanReq.results[0].n;
  const auto = [
    { key: 'items', label: 'Company items returned', done: !items.results.length,
      detail: items.results.length ? `Still holding: ${items.results.map((a) => a.name + (a.tag ? ` (${a.tag})` : '')).join(', ')}` : 'Nothing is still with them.' },
    { key: 'waiting', label: 'Nothing waiting for a decision', done: waiting === 0,
      detail: waiting ? [pay.results[0].n && `${pay.results[0].n} payment(s) of ${koboToNaira(pay.results[0].k)}`, exp.results[0].n && `${exp.results[0].n} expense claim(s)`, loanReq.results[0].n && 'an advance or loan request'].filter(Boolean).join(', ') + ' still to approve or decline.' : 'No payments, claims or requests are waiting.' },
    { key: 'loan', label: 'Advance or loan settled', done: loanOwed === 0, detail: loanOwed ? `${koboToNaira(loanOwed)} still owed. Final pay takes it first; you can choose not to collect what is left.` : 'Nothing owed.' },
    { key: 'final_pay', label: 'Final pay sent to their bank', done: salary === 0 && wallet === 0 && !openWd,
      detail: openWd ? `Final pay of ${koboToNaira(openWd.amount_kobo)} is ${openWd.status === 'pending' ? 'waiting for withdrawal approval' : 'being paid'}.`
        : salary || wallet ? `Salary account ${koboToNaira(salary)}, Wallet ${koboToNaira(wallet)}. Press “Settle final pay”.` : e.final_pay_kobo ? `${koboToNaira(e.final_pay_kobo)} paid.` : 'Nothing left to pay.' },
  ];
  const manual = MANUAL.map(([key, label, required]) => ({ key, label, required, manual: true, done: !!e.manual[key], at: e.manual[key] || null }));
  const ready = auto.every((c) => c.done) && manual.every((c) => c.done || !c.required);
  return { auto, manual, ready, money: { salary, wallet, loan_owed: loanOwed, open_withdrawal: openWd } };
}

export async function listExits(request, env, ctx) {
  need(ctx.user, 'manageStaff');
  const { results } = await env.DB.prepare(`SELECT e.id, e.staff_id, e.last_day, e.reason, e.status, e.created_at, e.completed_at, e.final_pay_kobo, s.full_name, s.staff_no, d.name AS department_name
    FROM exits e JOIN staff s ON s.id = e.staff_id LEFT JOIN departments d ON d.id = s.department_id
    ORDER BY CASE e.status WHEN 'open' THEN 0 ELSE 1 END, e.last_day DESC LIMIT 300`).all();
  for (const r of results) if (r.status === 'open') r.ready = (await checklist(env, await loadExit(env, r.id))).ready;
  return json({ items: results, reasons: REASONS });
}

export async function getExit(request, env, ctx) {
  need(ctx.user, 'manageStaff');
  const e = await loadExit(env, int(ctx.params.id, { min: 1 }));
  const c = await checklist(env, e);
  const { results: items } = await env.DB.prepare("SELECT id, name, kind, tag, value_kobo FROM assets WHERE assigned_to = ? AND status = 'assigned'").bind(e.staff_id).all();
  return json({ exit: { ...e, bank_account_no: e.bank_account_no ? '•••• ' + String(e.bank_account_no).slice(-4) : null }, checklist: c, items, reasons: REASONS });
}

export async function startExit(request, env, ctx) {
  need(ctx.user, 'manageStaff');
  const b = await readJson(request);
  const sid = int(b.staff_id, { min: 1, name: 'Staff member' });
  if (sid === ctx.user.id) throw forbidden('You cannot start your own exit.');
  const s = await env.DB.prepare('SELECT id, full_name, role, status FROM staff WHERE id = ? AND deleted_at IS NULL').bind(sid).first();
  if (!s) throw notFound('Staff member not found.');
  if (s.role === 'super_admin') throw forbidden('The Super Admin account cannot be closed this way.');
  if (s.status === 'exited') throw bad(`${s.full_name} has already left.`);
  const lastDay = dateStr(b.last_day, 'Last working day');
  const reason = oneOf(b.reason || 'resigned', Object.keys(REASONS), 'Reason');
  const note = str(b.note, { max: 1000 });
  const old = await env.DB.prepare('SELECT id, status FROM exits WHERE staff_id = ?').bind(sid).first();
  if (old?.status === 'open') throw bad('An exit is already in progress for this person.');
  if (old) await env.DB.prepare("UPDATE exits SET last_day = ?, reason = ?, note = ?, manual = '{}', status = 'open', final_pay_kobo = NULL, written_off_kobo = 0, ref = NULL, started_by = ?, completed_by = NULL, created_at = datetime('now'), completed_at = NULL WHERE id = ?").bind(lastDay, reason, note, ctx.user.id, old.id).run();
  else await env.DB.prepare('INSERT INTO exits (staff_id, last_day, reason, note, started_by) VALUES (?,?,?,?,?)').bind(sid, lastDay, reason, note, ctx.user.id).run();
  const id = old?.id ?? (await env.DB.prepare('SELECT id FROM exits WHERE staff_id = ?').bind(sid).first()).id;
  await audit(env, ctx, 'exit.start', 'staff', sid, { last_day: lastDay, reason });
  const { results: held } = await env.DB.prepare("SELECT name, tag FROM assets WHERE assigned_to = ? AND status = 'assigned'").bind(sid).all();
  await notify(env, [sid], 'Your last working day',
    `Your last working day is ${dateText(lastDay)}.` + (held.length ? ` Please return these company items before then: ${held.map((a) => a.name + (a.tag ? ` (${a.tag})` : '')).join(', ')}.` : '') +
    ' Hand over your work and company logins to your manager. Your final pay will be sent to your bank account once everything is settled.', '#/');
  return json({ ok: true, id });
}

export async function tickExit(request, env, ctx) {
  need(ctx.user, 'manageStaff');
  const e = await loadExit(env, int(ctx.params.id, { min: 1 }));
  if (e.status !== 'open') throw bad('This exit is already closed.');
  const b = await readJson(request);
  const key = oneOf(b.key, MANUAL.map((m) => m[0]), 'Step');
  if (b.done) e.manual[key] = new Date(Date.now() + 3600e3).toISOString().slice(0, 16).replace('T', ' '); // Lagos time else delete e.manual[key];
  await env.DB.batch([
    env.DB.prepare('UPDATE exits SET manual = ? WHERE id = ?').bind(JSON.stringify(e.manual), e.id),
    auditStmt(env, ctx, 'exit.tick', 'staff', e.staff_id, { key, done: !!b.done }),
  ]);
  return getExit(request, env, { ...ctx, params: { id: String(e.id) } });
}

// Final pay: release the Salary account, take what is owed on an advance or loan, then send the rest to their bank.
export async function settleExit(request, env, ctx) {
  await needMoneyApprover(env, ctx.user);
  const e = await loadExit(env, int(ctx.params.id, { min: 1 }));
  if (e.status !== 'open') throw bad('This exit is already closed.');
  if (e.staff_id === ctx.user.id) throw forbidden('You cannot settle your own final pay.');
  const b = await readJson(request);
  await requirePin(env, ctx, request);
  const before = await checklist(env, e);
  if (!before.auto.find((c) => c.key === 'waiting').done) throw bad('First approve or decline the payments, claims and requests still waiting for this person, so the final pay is complete.');
  if (before.money.open_withdrawal) throw bad('A payment to their bank is already in progress. Wait for it to finish.');
  // What was in the Salary account and owed on a loan before settling, so the summary counts every step.
  const released = before.money.salary;
  const owedBefore = before.money.loan_owed;
  await releaseSalaryOf(env, e.staff_id, ctx.user.id, { quiet: true });
  let { left } = await loanLeft(env, e.staff_id);
  let writtenOff = 0;
  if (left) left -= await collectRepayment(env, e.staff_id, 'wallet', ctx.user.id, { extraKobo: left });
  const repaid = owedBefore - left;
  if (left > 0) {
    if (!b.write_off) {
      await audit(env, ctx, 'exit.settle', 'staff', e.staff_id, { released, repaid, owed: left });
      return json({ ok: false, owed_kobo: left, released_kobo: released, repaid_kobo: repaid, message: `Their pay did not cover the loan: ${koboToNaira(left)} is still owed. Collect it another way, or choose not to collect it.` });
    }
    writtenOff = await writeOffLoan(env, e.staff_id, ctx.user.id);
  }
  const wallet = await balanceOf(env, e.staff_id);
  let wid = 0;
  if (wallet > 0) {
    if (!e.bank_account_no || !e.bank_name) throw bad('They have no approved bank account. Add one on their profile first, then settle again.');
    wid = await openPayout(env, { id: e.staff_id, bank_name: e.bank_name, bank_code: e.bank_code, bank_account_no: e.bank_account_no, bank_account_name: e.bank_account_name }, wallet, 'Final pay', ctx.user.id);
    if (!wid) throw bad('Could not open the final payment. Reload and try again.');
  }
  await env.DB.prepare('UPDATE exits SET final_pay_kobo = ?, written_off_kobo = written_off_kobo + ? WHERE id = ?').bind(wallet, writtenOff, e.id).run();
  await audit(env, ctx, 'exit.settle', 'staff', e.staff_id, { released, repaid, written_off: writtenOff, final_pay: wallet, withdrawal: wid });
  if (wid) await notify(env, (await approverIds(env)).filter((x) => x !== ctx.user.id), 'Final pay to approve', `${e.full_name}'s final pay of ${koboToNaira(wallet)} is waiting for withdrawal approval.`, '#/admin/withdrawals?open=' + wid);
  await notify(env, [e.staff_id], 'Your final pay', wallet ? `Your final pay of ${koboToNaira(wallet)} is on its way to your ${e.bank_name} account.` : 'Your final pay has been worked out. There was nothing left to pay.', '#/wallet');
  return json({ ok: true, released_kobo: released, repaid_kobo: repaid, written_off_kobo: writtenOff, final_pay_kobo: wallet, withdrawal_id: wid });
}

export async function completeExit(request, env, ctx) {
  need(ctx.user, 'manageStaff');
  const e = await loadExit(env, int(ctx.params.id, { min: 1 }));
  if (e.status !== 'open') throw bad('This exit is already closed.');
  const c = await checklist(env, e);
  if (!c.ready) throw bad('Finish every step on the checklist first.');
  const today = lagosToday();
  const ref = `CL-${String(e.staff_no || e.staff_id).replace(/[^\w-]/g, '')}-${today.replace(/-/g, '')}`;
  await env.DB.batch([
    env.DB.prepare("UPDATE exits SET status = 'completed', completed_by = ?, completed_at = datetime('now'), ref = ? WHERE id = ?").bind(ctx.user.id, ref, e.id),
    env.DB.prepare("UPDATE staff SET status = 'exited', sessions_valid_after = ? WHERE id = ?").bind(Math.floor(Date.now() / 1000), e.staff_id),
    env.DB.prepare('DELETE FROM rota WHERE staff_id = ? AND day > ?').bind(e.staff_id, today),
    env.DB.prepare("UPDATE shift_swaps SET status = 'cancelled', decided_at = datetime('now') WHERE status IN ('colleague','manager') AND (from_staff_id = ? OR to_staff_id = ?)").bind(e.staff_id, e.staff_id),
    env.DB.prepare("DELETE FROM kpis WHERE staff_id = ? AND status = 'open'").bind(e.staff_id),
    auditStmt(env, ctx, 'exit.complete', 'staff', e.staff_id, { ref }),
  ]);
  const hr = (await staffIdsWithRoles(env, ['super_admin', 'admin', 'hr'])).filter((x) => x !== ctx.user.id);
  await notify(env, hr, 'Staff member has left', `${e.full_name} (${e.staff_no}) has been signed off. Their clearance letter is ready.`, '#/admin/exits/' + e.id);
  return json({ ok: true, ref });
}

export async function cancelExit(request, env, ctx) {
  need(ctx.user, 'manageStaff');
  const e = await loadExit(env, int(ctx.params.id, { min: 1 }));
  if (e.status !== 'open') throw bad('Only an exit in progress can be cancelled.');
  await env.DB.batch([
    env.DB.prepare("UPDATE exits SET status = 'cancelled', completed_at = datetime('now') WHERE id = ?").bind(e.id),
    auditStmt(env, ctx, 'exit.cancel', 'staff', e.staff_id, ''),
  ]);
  await notify(env, [e.staff_id], 'You are staying with us', 'Your exit has been cancelled. Welcome back.', '#/');
  return json({ ok: true });
}

// The clearance letter: proof that the person left with everything settled.
export async function clearanceLetter(request, env, ctx) {
  need(ctx.user, 'manageStaff');
  const e = await loadExit(env, int(ctx.params.id, { min: 1 }));
  if (e.status !== 'completed') throw bad('The clearance letter is ready once the exit is completed.');
  const s = await getSettings(env);
  const company = s.company_name || 'RichNation Global Ltd';
  const { results: returned } = await env.DB.prepare(
    "SELECT DISTINCT a.name, a.tag FROM asset_events ev JOIN assets a ON a.id = ev.asset_id WHERE ev.staff_id = ? AND ev.action IN ('returned') ORDER BY a.name"
  ).bind(e.staff_id).all();
  const pdf = new Pdf(`Clearance letter - ${e.full_name}`);
  const L = 50, R = 545, ORANGE = '#FD5A02', BLACK = '#0B0B0B', MUTED = '#666666';
  pdf.box(0, 0, 595, 90, BLACK); pdf.box(0, 90, 595, 4, ORANGE);
  pdf.text(L, 44, 'Rich', { size: 24, bold: true, color: ORANGE });
  pdf.text(L + textWidth('Rich', 24, true), 44, 'Nation', { size: 24, bold: true, color: '#FFFFFF' });
  pdf.text(L + 2, 62, 'GLOBAL LTD', { size: 10, bold: true, color: ORANGE });
  pdf.text(R, 44, 'CLEARANCE LETTER', { size: 16, bold: true, color: '#FFFFFF', align: 'right' });
  pdf.text(R, 62, `Ref: ${e.ref}`, { size: 9.5, color: ORANGE, align: 'right' });
  let y = 130;
  pdf.text(L, y, dateText(e.completed_at), { size: 10, color: MUTED }); y += 30;
  pdf.text(L, y, 'TO WHOM IT MAY CONCERN', { size: 12, bold: true }); y += 26;
  const p = (t, o = {}) => { y = pdf.para(L, y, t, { size: 10.5, width: R - L, lineGap: 5, ...o }) + 8; };
  p(`This is to confirm that ${e.full_name} (staff number ${e.staff_no}) worked with ${company} as ${e.position_title || 'a member of staff'}${e.department_name ? ` in the ${e.department_name} department` : ''}, from ${e.date_joined ? dateText(e.date_joined) : 'the date of joining'} to ${dateText(e.last_day)}.`);
  p(`${e.full_name} has completed the company's exit process. All company items have been returned, work and company logins have been handed over, and all money matters between ${e.full_name} and the company have been settled.`);
  y += 4;
  const rows = [
    ['Reason for leaving', REASONS[e.reason] || 'Other'],
    ['Last working day', dateText(e.last_day)],
    ['Final pay', e.final_pay_kobo ? koboToNaira(e.final_pay_kobo).replace('₦', 'NGN ') : 'Nothing was due'],
    ['Company items returned', returned.length ? returned.map((a) => a.name).join(', ') : 'None were issued'],
  ];
  for (const [a, v] of rows) {
    pdf.text(L, y, a, { size: 9, color: MUTED });
    y = pdf.para(L + 170, y, v, { size: 10, width: R - L - 170, bold: true }) + 6;
    pdf.line(L, y - 4, R, y - 4, '#EEEEEE'); y += 6;
  }
  y += 14;
  p('We thank them for their service and wish them every success.');
  y += 30;
  pdf.line(L, y, L + 200, y, '#999999'); y += 14;
  pdf.text(L, y, e.completed_by_name || 'Management', { size: 10.5, bold: true }); y += 14;
  pdf.text(L, y, `For ${company}`, { size: 9.5, color: MUTED });
  pdf.para(L, 790, `Reference ${e.ref}. This letter was produced by the ${company} staff portal. Contact the company to confirm it.`, { size: 8, color: MUTED, width: R - L });
  await audit(env, ctx, 'exit.letter', 'staff', e.staff_id, e.ref);
  return pdfResponse(pdf.bytes(), `RichNation-clearance-${String(e.staff_no || e.staff_id).replace(/[^\w-]/g, '')}.pdf`);
}
