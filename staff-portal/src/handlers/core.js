// Profile, staff management, departments, policy, settings, notifications, audit.
import { companyLook, personalLook } from './chatlook.js';
import { officeLocation } from './people.js';
import { canApproveMoney } from './approvals.js';
import { mainStatus, nextPayday, estimateMonth, salaryKoboOf, topEarners } from './mainaccount.js';
import { resolveAccount, namesMatch, surnameOf } from './wallet.js';
import { requirePin } from './security.js';
import { fxForUser, SALARY_EDITORS, payNotice, checkFixedSalary, currencyCode, currentRates } from './fx.js';
import { createLogin, checkTempPassword, tempPasswordFor } from './security.js';
import {
  json, readJson, str, int, oneOf, dateStr, bad, forbidden, notFound, need, can, inScope, MANAGEMENT,
  audit, auditStmt, notify, getSettings, minWithdrawalFor, balanceOf, salaryBalanceOf, ROLES, DEFAULT_SETTINGS, staffIdsWithRoles,
  encryptText, accessOf,
} from '../lib.js';
import { sanitizeHtml } from '../sanitize.js';
import { DEFAULT_DEPARTMENTS, DEFAULT_RULES, DEFAULT_HANDBOOK, DEFAULT_HANDBOOK_TITLE, LEAVE_TYPES } from '../seed.js';

const PUBLIC_STAFF_FIELDS =
  'id, staff_no, full_name, email, role, status, department_id, position_title, photo_file_id';

export function publicUser(u) {
  return {
    id: u.id, staff_no: u.staff_no, full_name: u.full_name, email: u.email, role: u.role, status: u.status,
    department_id: u.department_id, position_id: u.position_id, position_title: u.position_title,
    job_description: u.job_description, line_manager_id: u.line_manager_id, phone: u.phone, address: u.address,
    next_of_kin: u.next_of_kin, date_joined: u.date_joined, photo_file_id: u.photo_file_id,
    bank_name: u.bank_name, bank_code: u.bank_code,
    bank_account_no: u.bank_account_no ? '******' + u.bank_account_no.slice(-4) : '',
    bank_account_name: u.bank_account_name, bank_change_pending: !!u.bank_change_pending,
    policy_version_accepted: u.policy_version_accepted, last_login_at: u.last_login_at,
  };
}

// Load defaults the very first time (departments, rulebook, handbook, settings, group chats).
export async function bootstrapIfEmpty(env, ctx) {
  const done = await env.DB.prepare("SELECT value FROM settings WHERE key = 'bootstrapped'").first();
  if (done) return;
  const stmts = [];
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    stmts.push(env.DB.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').bind(k, v));
  }
  for (const [code, category, title, description] of DEFAULT_RULES) {
    stmts.push(env.DB.prepare('INSERT OR IGNORE INTO rules (code, title, description, category) VALUES (?,?,?,?)').bind(code, title, description, category));
  }
  stmts.push(env.DB.prepare('INSERT OR IGNORE INTO policies (version, title, content_html, change_note, published_by) VALUES (1, ?, ?, ?, ?)')
    .bind(DEFAULT_HANDBOOK_TITLE, DEFAULT_HANDBOOK.trim(), 'First version', ctx.user?.id ?? null));
  stmts.push(env.DB.prepare("INSERT OR IGNORE INTO conversations (kind, name, admin_only_post) VALUES ('company', 'RichNation — Company channel', 1)"));
  for (const d of DEFAULT_DEPARTMENTS) {
    stmts.push(env.DB.prepare('INSERT OR IGNORE INTO departments (name) VALUES (?)').bind(d.name));
  }
  await env.DB.batch(stmts);
  const { results: depts } = await env.DB.prepare('SELECT id, name FROM departments').all();
  const posStmts = [];
  for (const d of DEFAULT_DEPARTMENTS) {
    const dep = depts.find((x) => x.name === d.name);
    for (const [title, jd] of d.positions) {
      posStmts.push(env.DB.prepare('INSERT INTO positions (department_id, title, job_description) VALUES (?,?,?)').bind(dep.id, title, jd));
    }
    posStmts.push(env.DB.prepare("INSERT INTO conversations (kind, name, department_id) VALUES ('group', ?, ?)").bind(d.name + ' team', dep.id));
  }
  posStmts.push(env.DB.prepare("INSERT INTO settings (key, value) VALUES ('bootstrapped', '1')"));
  await env.DB.batch(posStmts);
  const mgmt = depts.find((x) => x.name === 'Management');
  if (ctx.user && mgmt) {
    await env.DB.prepare('UPDATE staff SET department_id = COALESCE(department_id, ?) WHERE id = ?').bind(mgmt.id, ctx.user.id).run();
  }
  await syncMemberships(env);
  await audit(env, ctx, 'system.bootstrap', 'settings', null, 'Default handbook, rules, departments and settings loaded');
}

// Keep group chat memberships in line with departments.
export async function syncMemberships(env, staffId = null) {
  const filter = staffId ? 'AND s.id = ?' : '';
  const binds = staffId ? [staffId] : [];
  await env.DB.batch([
    // The all-staff General group, where everyone can chat (created once).
    env.DB.prepare("INSERT INTO conversations (kind, name, admin_only_post) SELECT 'general', 'RichNation General', 0 WHERE NOT EXISTS (SELECT 1 FROM conversations WHERE kind = 'general')"),
    env.DB.prepare(`INSERT OR IGNORE INTO conversation_members (conversation_id, staff_id)
      SELECT c.id, s.id FROM conversations c JOIN staff s ON s.status IN ('active','restricted','invited')
      WHERE c.kind IN ('company', 'general') ${filter}`).bind(...binds),
    env.DB.prepare(`INSERT OR IGNORE INTO conversation_members (conversation_id, staff_id)
      SELECT c.id, s.id FROM conversations c JOIN staff s ON s.department_id = c.department_id
      WHERE c.kind = 'group' ${filter}`).bind(...binds),
    env.DB.prepare(`DELETE FROM conversation_members WHERE conversation_id IN (SELECT id FROM conversations WHERE kind = 'group')
      AND NOT EXISTS (SELECT 1 FROM staff s JOIN conversations c ON c.id = conversation_members.conversation_id
        WHERE s.id = conversation_members.staff_id AND s.department_id = c.department_id)`),
  ]);
}

// ---------- session / me ----------
export async function session(request, env, ctx) {
  if (ctx.user.role === 'super_admin') await bootstrapIfEmpty(env, ctx);
  await env.DB.batch([
    env.DB.prepare("UPDATE staff SET last_login_at = datetime('now'), login_fails = 0 WHERE id = ?").bind(ctx.user.id),
    auditStmt(env, ctx, 'auth.login', 'staff', ctx.user.id, ''),
  ]);
  return me(request, env, ctx);
}

export async function me(request, env, ctx) {
  const u = await env.DB.prepare('SELECT * FROM staff WHERE id = ?').bind(ctx.user.id).first();
  const policy = await env.DB.prepare('SELECT MAX(version) AS v FROM policies').first();
  const dept = u.department_id ? await env.DB.prepare('SELECT name FROM departments WHERE id = ?').bind(u.department_id).first() : null;
  const manager = u.line_manager_id ? await env.DB.prepare('SELECT full_name FROM staff WHERE id = ?').bind(u.line_manager_id).first() : null;
  const settings = await getSettings(env);
  return json({
    user: { ...publicUser(u), department_name: dept?.name || '', line_manager_name: manager?.full_name || '' },
    policy_version: policy?.v || 0,
    settings: {
      company_name: settings.company_name,
      min_withdrawal_kobo: minWithdrawalFor(settings, u),
      min_fixed_salary_kobo: Number(settings.min_fixed_salary_kobo ?? 8000000),
      work_start_time: settings.work_start_time,
      idle_logout_minutes: Number(settings.idle_logout_minutes) || 10,
      require_app: settings.require_app === '1',
    },
    push_public_key: env.VAPID_PUBLIC_KEY || '',
    can_view_passwords: u.role === 'super_admin' || u.role === 'admin',
    leave_types: LEAVE_TYPES.map(([key, label, sk]) => ({ key, label, days: Number(settings[sk]) })),
    must_change_password: !!u.must_change_password,
    mfa_enabled: !!u.totp_secret,
    pin_set: !!u.pin_hash,
    trusted_devices: (() => { try { return JSON.parse(u.known_devices || '[]').length; } catch { return 0; } })(),
    paystack_enabled: !!env.PAYSTACK_SECRET_KEY,
    ai_enabled: !!env.AI,
    chat_look: { company: await companyLook(env), mine: personalLook(u) },
    can_approve_money: await canApproveMoney(env, u),
    access: accessOf(u),
    fx: await fxForUser(env, u),
    salary: u.salary_amount && (u.pay_type || 'fixed') === 'fixed' ? { amount: u.salary_amount, currency: u.salary_currency } : null,
    pay_type: u.pay_type || 'fixed',
  });
}

export async function updateMe(request, env, ctx) {
  const b = await readJson(request);
  const phone = str(b.phone, { max: 30, name: 'Phone' });
  const address = str(b.address, { max: 300, name: 'Address' });
  const nok = str(b.next_of_kin, { max: 300, name: 'Next of kin' });
  const photo = int(b.photo_file_id, { min: 1, optional: true, name: 'Photo' });
  if (photo) {
    const f = await env.DB.prepare("SELECT id FROM files WHERE id = ? AND owner_id = ? AND purpose = 'profile'").bind(photo, ctx.user.id).first();
    if (!f) throw bad('Photo not found.');
  }
  await env.DB.batch([
    env.DB.prepare('UPDATE staff SET phone = ?, address = ?, next_of_kin = ?, photo_file_id = COALESCE(?, photo_file_id) WHERE id = ?')
      .bind(phone, address, nok, photo, ctx.user.id),
    auditStmt(env, ctx, 'profile.update', 'staff', ctx.user.id, ''),
  ]);
  return me(request, env, ctx);
}

// Bank change: requested by staff, approved by HR (prevents payout fraud).
export async function requestBankChange(request, env, ctx) {
  await requirePin(env, ctx, request);
  const b = await readJson(request);
  const data = {
    bank_name: str(b.bank_name, { max: 100, min: 2, name: 'Bank name' }),
    bank_code: str(b.bank_code, { max: 10, name: 'Bank code' }),
    bank_account_no: str(b.bank_account_no, { max: 10, min: 10, name: 'Account number' }),
    bank_account_name: str(b.bank_account_name, { max: 120, min: 3, name: 'Account name' }),
  };
  if (!/^\d{10}$/.test(data.bank_account_no)) throw bad('Account number must be 10 digits (NUBAN).');
  // With Paystack connected, the account name comes from the bank itself and must match the name on the portal.
  if (env.PAYSTACK_SECRET_KEY && data.bank_code) {
    data.bank_account_name = await resolveAccount(env, data.bank_code, data.bank_account_no);
    if (!namesMatch(ctx.user.full_name, data.bank_account_name)) {
      throw bad(`This account belongs to “${data.bank_account_name}”. Your surname on the portal (${surnameOf(ctx.user.full_name)}) is not in this name. Use a bank account in your own name, or ask HR to correct your name on the portal.`);
    }
    data.verified = true;
  }
  await env.DB.batch([
    env.DB.prepare('UPDATE staff SET bank_change_pending = ? WHERE id = ?').bind(JSON.stringify(data), ctx.user.id),
    auditStmt(env, ctx, 'bank.change_requested', 'staff', ctx.user.id, { bank: data.bank_name, last4: data.bank_account_no.slice(-4) }),
  ]);
  await notify(env, await staffIdsWithRoles(env, ['hr', 'super_admin']), 'Bank details change request', `${ctx.user.full_name} asked to change bank details.`, '#/admin/staff/' + ctx.user.id);
  return json({ ok: true });
}

// Management removes wrong bank details. The staff member is asked to add them again before they can continue.
export async function deleteStaffBank(request, env, ctx) {
  need(ctx.user, 'manageStaff');
  const id = int(ctx.params.id, { min: 1 });
  await requirePin(env, ctx, request);
  const s = await env.DB.prepare('SELECT id, full_name, bank_account_no, bank_change_pending, deleted_at FROM staff WHERE id = ?').bind(id).first();
  if (!s || s.deleted_at) throw notFound();
  if (!s.bank_account_no && !s.bank_change_pending) throw bad('This staff member has no bank details saved.');
  const busy = await env.DB.prepare("SELECT id FROM withdrawals WHERE staff_id = ? AND status = 'processing' LIMIT 1").bind(id).first();
  if (busy) throw bad(`Withdrawal #${busy.id} is being sent to this bank account right now. Wait until it is paid or failed.`);
  const b = await readJson(request).catch(() => ({}));
  const reason = String(b.reason || '').trim().slice(0, 300);
  await env.DB.batch([
    env.DB.prepare("UPDATE staff SET bank_name = '', bank_code = '', bank_account_no = '', bank_account_name = '', bank_change_pending = NULL, paystack_recipient = NULL WHERE id = ?").bind(id),
    auditStmt(env, ctx, 'bank.deleted_by_management', 'staff', id, { last4: (s.bank_account_no || '').slice(-4), reason }),
  ]);
  await notify(env, id, 'Please add your bank details again', `Management removed your bank details${reason ? ': ' + reason : '.'} Please add the correct bank account in your own name. The account name appears automatically while you type.`, '#/profile');
  return json({ ok: true });
}

export async function decideBankChange(request, env, ctx) {
  need(ctx.user, 'manageStaff');
  const id = int(ctx.params.id, { min: 1 });
  const b = await readJson(request);
  const approve = b.approve === true;
  const s = await env.DB.prepare('SELECT id, bank_change_pending FROM staff WHERE id = ?').bind(id).first();
  if (!s || !s.bank_change_pending) throw notFound('No pending bank change.');
  if (id === ctx.user.id) throw forbidden('You cannot approve your own bank change.');
  const d = JSON.parse(s.bank_change_pending);
  const stmts = approve
    ? [env.DB.prepare('UPDATE staff SET bank_name=?, bank_code=?, bank_account_no=?, bank_account_name=?, bank_change_pending=NULL, paystack_recipient=NULL WHERE id=?')
        .bind(d.bank_name, d.bank_code, d.bank_account_no, d.bank_account_name, id)]
    : [env.DB.prepare('UPDATE staff SET bank_change_pending = NULL WHERE id = ?').bind(id)];
  stmts.push(auditStmt(env, ctx, approve ? 'bank.change_approved' : 'bank.change_rejected', 'staff', id, ''));
  await env.DB.batch(stmts);
  await notify(env, id, approve ? 'Bank details updated' : 'Bank change rejected', approve ? 'Your new bank details were approved.' : 'Your bank change request was not approved. Contact HR.', '#/profile');
  return json({ ok: true });
}

export async function signOutAll(request, env, ctx) {
  const now = Math.floor(Date.now() / 1000);
  await env.DB.batch([
    env.DB.prepare('UPDATE staff SET sessions_valid_after = ? WHERE id = ?').bind(now, ctx.user.id),
    auditStmt(env, ctx, 'auth.signout_all', 'staff', ctx.user.id, ''),
  ]);
  return json({ ok: true });
}

export async function loginHistory(request, env, ctx) {
  const { results } = await env.DB.prepare(
    "SELECT created_at, ip, user_agent FROM audit_log WHERE actor_id = ? AND action = 'auth.login' ORDER BY id DESC LIMIT 20"
  ).bind(ctx.user.id).all();
  return json({ items: results });
}

// ---------- dashboard ----------
export async function dashboard(request, env, ctx) {
  const id = ctx.user.id;
  const today = new Date(Date.now() + 3600e3).toISOString().slice(0, 10);
  const [bal, pendingPay, pendingWd, strikes, reportToday, unreadN, ann, leave, tasks] = await Promise.all([
    balanceOf(env, id),
    env.DB.prepare("SELECT COALESCE(SUM(amount_kobo),0) AS s, COUNT(*) AS n FROM payments WHERE staff_id = ? AND status = 'pending' AND category != 'performance'").bind(id).first(),
    env.DB.prepare("SELECT COALESCE(SUM(amount_kobo),0) AS s FROM withdrawals WHERE staff_id = ? AND status IN ('pending','approved','processing')").bind(id).first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM strikes WHERE staff_id = ? AND status IN ('active','appealed')").bind(id).first(),
    env.DB.prepare("SELECT status FROM reports WHERE staff_id = ? AND type = 'daily' AND period = ? AND status != 'rejected' ORDER BY id DESC LIMIT 1").bind(id, today).first(),
    env.DB.prepare('SELECT COUNT(*) AS n FROM notifications WHERE staff_id = ? AND is_read = 0').bind(id).first(),
    env.DB.prepare(`SELECT a.id, a.title, a.created_at, (r.staff_id IS NOT NULL) AS is_read FROM announcements a
      LEFT JOIN announcement_reads r ON r.announcement_id = a.id AND r.staff_id = ?
      WHERE a.department_id IS NULL OR a.department_id = ? ORDER BY a.id DESC LIMIT 5`).bind(id, ctx.user.department_id ?? -1).all(),
    env.DB.prepare("SELECT type, start_date, end_date, status FROM leave_requests WHERE staff_id = ? AND status IN ('pending','recommended','approved') AND end_date >= ? ORDER BY start_date LIMIT 3").bind(id, today).all(),
    env.DB.prepare("SELECT id, title, due_date, status FROM tasks WHERE assigned_to = ? AND status IN ('todo','in_progress') ORDER BY due_date IS NULL, due_date LIMIT 5").bind(id).all(),
  ]);
  const settings = await getSettings(env);
  const att = await env.DB.prepare('SELECT clock_in, clock_out FROM attendance WHERE staff_id = ? AND day = ?').bind(id, today).first();
  // Earnings panel: what was paid in this month and before, what was withdrawn, what is on the way, and recent activity.
  const month = today.slice(0, 7);
  const first = new Date(month + '-01T00:00:00Z');
  const months = Array.from({ length: 6 }, (_, i) => new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() - 5 + i, 1)).toISOString().slice(0, 7));
  const lagosMonth = "strftime('%Y-%m', datetime(created_at, '+1 hour'))";
  const earnBatch = await env.DB.batch([
    env.DB.prepare(`SELECT ${lagosMonth} AS m, SUM(amount_kobo) AS s FROM ledger WHERE staff_id = ? AND kind = 'payment' GROUP BY m`).bind(id),
    env.DB.prepare(`SELECT COALESCE(SUM(amount_kobo),0) AS total, COALESCE(SUM(CASE WHEN strftime('%Y-%m', datetime(COALESCE(paid_at, created_at), '+1 hour')) = ? THEN amount_kobo END),0) AS month, COUNT(*) AS n FROM withdrawals WHERE staff_id = ? AND status = 'paid'`).bind(month, id),
    env.DB.prepare("SELECT amount_kobo, category, period, note, created_at FROM payments WHERE staff_id = ? AND status = 'pending' AND category != 'performance' ORDER BY id DESC LIMIT 3").bind(id),
    env.DB.prepare("SELECT amount_kobo, status, created_at FROM withdrawals WHERE staff_id = ? AND status IN ('pending','approved','processing') ORDER BY id DESC LIMIT 1").bind(id),
    env.DB.prepare('SELECT amount_kobo, kind, description, created_at FROM ledger WHERE staff_id = ? ORDER BY id DESC LIMIT 8').bind(id),
    env.DB.prepare("SELECT COALESCE(SUM(amount_kobo),0) AS s FROM ledger WHERE staff_id = ? AND kind = 'payment' AND created_at >= datetime('now', '-28 days')").bind(id),
    env.DB.prepare('SELECT COUNT(*) AS n FROM salary_credits WHERE staff_id = ? AND month = ?').bind(id, month),
  ]);
  const last28 = earnBatch[5].results[0].s, creditedNow = earnBatch[6].results[0].n > 0;
  const [earn, wd, pendList, openWd, activity] = earnBatch;
  const byMonth = Object.fromEntries(earn.results.map((r) => [r.m, r.s]));
  const { rates: fxRates } = await currentRates(env);
  const u = ctx.user;
  return json({
    balance_kobo: bal,
    salary_kobo: await salaryBalanceOf(env, id),
    pending_payments_kobo: pendingPay.s,
    pending_payments_count: pendingPay.n,
    withdrawals_in_progress_kobo: pendingWd.s,
    min_withdrawal_kobo: minWithdrawalFor(settings, ctx.user),
    strikes: strikes.n,
    strike_limit: Number(settings.strike_limit),
    daily_report_status: reportToday?.status || 'missing',
    unread_notifications: unreadN.n,
    announcements: ann.results,
    leave: leave.results,
    tasks: tasks.results,
    attendance: att || null,
    office_check: (await officeLocation(env)).on,
    today,
    status: ctx.user.status,
    pay_type: u.pay_type || 'fixed',
    earnings: {
      month_kobo: byMonth[month] || 0,
      last_month_kobo: byMonth[months[4]] || 0,
      total_kobo: earn.results.reduce((a, r) => a + r.s, 0),
      by_month: months.map((m) => ({ month: m, kobo: byMonth[m] || 0 })),
      withdrawn_total_kobo: wd.results[0].total,
      withdrawn_month_kobo: wd.results[0].month,
      withdrawals_paid: wd.results[0].n,
      pending: pendList.results,
      open_withdrawal: openWd.results[0] || null,
      activity: activity.results,
      bank: u.bank_account_no ? { name: u.bank_name, last4: String(u.bank_account_no).slice(-4) } : null,
      main: await mainStatus(env, settings, u),
      next_payday: nextPayday(settings, today),
      revenue: {
        last28_kobo: last28,
        month_kobo: byMonth[month] || 0,
        estimate_kobo: estimateMonth({ earned: byMonth[month] || 0, payType: u.pay_type || 'fixed', credited: creditedNow, salaryKobo: salaryKoboOf(u, fxRates), today }),
        last_month_kobo: byMonth[months[4]] || 0,
      },
    },
  });
}

// ---------- departments & positions ----------
export async function listDepartments(request, env) {
  const [d, p] = await Promise.all([
    env.DB.prepare('SELECT d.id, d.name, (SELECT COUNT(*) FROM staff s WHERE s.department_id = d.id AND s.status != \'exited\') AS staff_count FROM departments d ORDER BY d.name').all(),
    env.DB.prepare('SELECT id, department_id, title, job_description FROM positions ORDER BY title').all(),
  ]);
  return json({ departments: d.results, positions: p.results });
}

export async function saveDepartment(request, env, ctx) {
  need(ctx.user, 'manageStaff');
  const b = await readJson(request);
  const name = str(b.name, { min: 2, max: 80, name: 'Department name' });
  const id = int(b.id, { min: 1, optional: true });
  if (id) {
    await env.DB.prepare('UPDATE departments SET name = ? WHERE id = ?').bind(name, id).run();
    await env.DB.prepare("UPDATE conversations SET name = ? WHERE kind = 'group' AND department_id = ?").bind(name + ' team', id).run();
  } else {
    const r = await env.DB.prepare('INSERT INTO departments (name) VALUES (?)').bind(name).run();
    await env.DB.prepare("INSERT INTO conversations (kind, name, department_id) VALUES ('group', ?, ?)").bind(name + ' team', r.meta.last_row_id).run();
  }
  await audit(env, ctx, id ? 'department.update' : 'department.create', 'department', id, name);
  return listDepartments(request, env);
}

// Delete a department. Staff must be moved out first; its saved positions are deleted with it.
export async function deleteDepartment(request, env, ctx) {
  need(ctx.user, 'manageStaff');
  const id = int(ctx.params.id, { min: 1 });
  const d = await env.DB.prepare('SELECT name, (SELECT COUNT(*) FROM staff WHERE department_id = departments.id AND status != \'exited\') AS n FROM departments WHERE id = ?').bind(id).first();
  if (!d) throw notFound();
  if (d.n > 0) throw bad(`${d.name} still has ${d.n} staff. Move them to another department first.`);
  await env.DB.batch([
    env.DB.prepare('UPDATE staff SET department_id = NULL WHERE department_id = ?').bind(id),
    env.DB.prepare('UPDATE staff SET position_id = NULL WHERE position_id IN (SELECT id FROM positions WHERE department_id = ?)').bind(id),
    env.DB.prepare('DELETE FROM positions WHERE department_id = ?').bind(id),
    env.DB.prepare('DELETE FROM departments WHERE id = ?').bind(id),
    auditStmt(env, ctx, 'department.delete', 'department', id, d.name),
  ]);
  return listDepartments(request, env);
}

export async function savePosition(request, env, ctx) {
  need(ctx.user, 'manageStaff');
  const b = await readJson(request);
  const id = int(b.id, { min: 1, optional: true });
  const title = str(b.title, { min: 2, max: 100, name: 'Position title' });
  const jd = str(b.job_description, { max: 5000, name: 'Job description' });
  const dept = int(b.department_id, { min: 1, name: 'Department' });
  if (id) await env.DB.prepare('UPDATE positions SET title=?, job_description=?, department_id=? WHERE id=?').bind(title, jd, dept, id).run();
  else await env.DB.prepare('INSERT INTO positions (title, job_description, department_id) VALUES (?,?,?)').bind(title, jd, dept).run();
  await audit(env, ctx, id ? 'position.update' : 'position.create', 'position', id, title);
  return listDepartments(request, env);
}

export async function deletePosition(request, env, ctx) {
  need(ctx.user, 'manageStaff');
  const id = int(ctx.params.id, { min: 1 });
  const p = await env.DB.prepare('SELECT title FROM positions WHERE id = ?').bind(id).first();
  if (!p) throw bad('That position was not found.');
  // Staff keep their title and job description; they are just no longer linked to this position.
  await env.DB.batch([
    env.DB.prepare('UPDATE staff SET position_id = NULL WHERE position_id = ?').bind(id),
    env.DB.prepare('DELETE FROM positions WHERE id = ?').bind(id),
  ]);
  await audit(env, ctx, 'position.delete', 'position', id, p.title);
  return listDepartments(request, env);
}

// ---------- staff management ----------
export async function directory(request, env, ctx) {
  // Basic directory every staff member can see (for chat and cover selection).
  const { results } = await env.DB.prepare(
    `SELECT s.id, s.full_name, s.position_title, s.role, s.photo_file_id, d.name AS department_name
     FROM staff s LEFT JOIN departments d ON d.id = s.department_id
     WHERE s.status IN ('active','restricted') ORDER BY s.full_name LIMIT 1000`
  ).all();
  return json({ items: results });
}

export async function listStaff(request, env, ctx) {
  need(ctx.user, 'viewAllStaff');
  const q = ctx.query;
  const where = ['s.deleted_at IS NULL'];
  const binds = [];
  if (ctx.user.role === 'supervisor') { where.push('s.department_id = ?'); binds.push(ctx.user.department_id ?? -1); }
  if (q.get('status')) { where.push('s.status = ?'); binds.push(q.get('status')); }
  if (q.get('department_id')) { where.push('s.department_id = ?'); binds.push(Number(q.get('department_id'))); }
  if (q.get('q')) { where.push('(s.full_name LIKE ? OR s.email LIKE ? OR s.staff_no LIKE ?)'); const t = '%' + q.get('q').slice(0, 50) + '%'; binds.push(t, t, t); }
  const sql = `SELECT s.id, s.staff_no, s.full_name, s.email, s.role, s.status, s.position_title, s.department_id, d.name AS department_name,
      s.last_login_at, s.bank_change_pending IS NOT NULL AS bank_change_pending,
      (SELECT COUNT(*) FROM strikes k WHERE k.staff_id = s.id AND k.status IN ('active','appealed')) AS strikes
    FROM staff s LEFT JOIN departments d ON d.id = s.department_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY s.full_name LIMIT 500`;
  const { results } = await env.DB.prepare(sql).bind(...binds).all();
  return json({ items: results });
}

export async function getStaff(request, env, ctx) {
  need(ctx.user, 'viewAllStaff');
  const id = int(ctx.params.id, { min: 1 });
  const s = await env.DB.prepare('SELECT * FROM staff WHERE id = ?').bind(id).first();
  if (!s || s.deleted_at || !inScope(ctx.user, s)) throw notFound();
  const out = publicUser(s);
  out.access = accessOf(s);
  if (can(ctx.user, 'manageStaff') || (await canApproveMoney(env, ctx.user))) {
    out.bank_account_no = s.bank_account_no;
    out.bank_change_request = s.bank_change_pending ? JSON.parse(s.bank_change_pending) : null;
  }
  if (SALARY_EDITORS.includes(ctx.user.role)) {
    out.salary_amount = s.salary_amount;
    out.salary_currency = s.salary_currency || 'NGN';
    out.pay_type = s.pay_type || 'fixed';
    out.can_pick_currency = !!s.can_pick_currency;
    out.can_edit_salary = s.role !== 'super_admin' || ctx.user.role === 'super_admin';
  }
  if (can(ctx.user, 'manageStaff')) {
    out.must_change_password = !!s.must_change_password;
    out.temp_password = await tempPasswordFor(env, s);
    out.mfa_enabled = !!s.totp_secret;
    out.pin_set = !!s.pin_hash;
    out.can_see_naira = !!s.can_see_naira;
  }
  const [bal, strikes, files] = await Promise.all([
    (await canApproveMoney(env, ctx.user)) || can(ctx.user, 'createPayments') ? balanceOf(env, id) : null,
    env.DB.prepare('SELECT id, rule_text, details, status, created_at, expires_at FROM strikes WHERE staff_id = ? ORDER BY id DESC LIMIT 50').bind(id).all(),
    can(ctx.user, 'manageStaff')
      ? env.DB.prepare("SELECT id, filename, mime, size, created_at FROM files WHERE owner_id = ? AND purpose = 'document' ORDER BY id DESC").bind(id).all()
      : { results: [] },
  ]);
  return json({ staff: out, balance_kobo: bal, strikes: strikes.results, documents: files.results });
}

async function nextStaffNo(env) {
  const row = await env.DB.prepare("SELECT staff_no FROM staff WHERE staff_no LIKE 'RNG-%' ORDER BY CAST(SUBSTR(staff_no, 5) AS INTEGER) DESC LIMIT 1").first();
  const n = row ? parseInt(row.staff_no.slice(4), 10) + 1 : 1;
  return 'RNG-' + String(n).padStart(4, '0');
}

function validateRoleChange(actor, newRole) {
  if (newRole === 'super_admin' && actor.role !== 'super_admin') throw forbidden('Only the Super Admin can create another Super Admin.');
  if (['admin', 'finance', 'hr'].includes(newRole) && !['super_admin', 'admin'].includes(actor.role)) {
    throw forbidden('Only management can give management roles.');
  }
}

export async function createStaff(request, env, ctx) {
  need(ctx.user, 'manageStaff');
  const b = await readJson(request);
  const email = str(b.email, { min: 5, max: 200, name: 'Email' }).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad('Email address is invalid.');
  const role = oneOf(b.role || 'staff', ROLES, 'Role');
  validateRoleChange(ctx.user, role);
  const exists = await env.DB.prepare('SELECT id FROM staff WHERE email = ?').bind(email).first();
  if (exists) throw bad('A staff member with this email already exists.');
  const positionId = int(b.position_id, { min: 1, optional: true });
  let positionTitle = str(b.position_title, { max: 100 });
  let jd = str(b.job_description, { max: 5000 });
  if (positionId) {
    const p = await env.DB.prepare('SELECT title, job_description FROM positions WHERE id = ?').bind(positionId).first();
    if (p) { positionTitle = positionTitle || p.title; jd = jd || p.job_description; }
  }
  const fullName = str(b.full_name, { min: 3, max: 120, name: 'Full name' });
  if (positionTitle.length < 2) throw bad('Type the position (job title).');
  const deptId = int(b.department_id, { min: 1, optional: true });
  // A new position typed here can be saved to the department's list for next time.
  let newPositionId = positionId;
  if (b.save_position && !positionId) {
    if (!deptId) throw bad('Choose a department to save the position to.');
    const same = await env.DB.prepare('SELECT id FROM positions WHERE lower(title) = lower(?) AND department_id = ?').bind(positionTitle, deptId).first();
    if (same) newPositionId = same.id;
    else {
      const pr = await env.DB.prepare('INSERT INTO positions (title, department_id, job_description) VALUES (?,?,?)').bind(positionTitle, deptId, jd).run();
      newPositionId = pr.meta.last_row_id;
      await audit(env, ctx, 'position.create', 'position', newPositionId, positionTitle);
    }
  }
  // How they are paid is chosen when they are registered; a fixed salary needs its monthly amount.
  const payType = oneOf(b.pay_type || 'fixed', ['fixed', 'performance'], 'Pay type');
  let salaryAmount = null, salaryCurrency = 'NGN';
  if (payType === 'fixed') {
    salaryCurrency = currencyCode(b.salary_currency || 'NGN');
    salaryAmount = Math.round(Number(String(b.salary_amount ?? '').replace(/[,\s]/g, '')) * 100) / 100;
    if (!isFinite(salaryAmount) || salaryAmount <= 0 || salaryAmount > 1_000_000_000) throw bad('Enter their monthly salary.');
    await checkFixedSalary(env, payType, salaryAmount, salaryCurrency);
  }
  const tempPassword = checkTempPassword(b.temp_password);
  const staffNo = await nextStaffNo(env);
  // Create the login first (Firebase), so HR can hand over the temporary password straight away.
  const uid = await createLogin(env, email, tempPassword);
  const r = await env.DB.prepare(
    `INSERT INTO staff (email, full_name, role, status, staff_no, department_id, position_id, position_title, job_description, line_manager_id, phone, date_joined,
       uid, must_change_password, temp_password, password_enc, password_updated_at, pay_type, salary_amount, salary_currency)
     VALUES (?, ?, ?, 'invited', ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, datetime('now'), ?, ?, ?)`
  ).bind(
    email, fullName, role, staffNo,
    deptId, newPositionId, positionTitle, jd,
    int(b.line_manager_id, { min: 1, optional: true }), str(b.phone, { max: 30 }),
    dateStr(b.date_joined, 'Date joined', true) || new Date().toISOString().slice(0, 10),
    uid, await encryptText(env, tempPassword), await encryptText(env, tempPassword), payType, salaryAmount, salaryCurrency
  ).run();
  const id = r.meta.last_row_id;
  await syncMemberships(env, id);
  await audit(env, ctx, 'staff.create', 'staff', id, { email, role, staffNo });
  return json({ ok: true, id, staff_no: staffNo, temp_password: tempPassword });
}

export async function updateStaff(request, env, ctx) {
  need(ctx.user, 'manageStaff');
  const id = int(ctx.params.id, { min: 1 });
  const s = await env.DB.prepare('SELECT * FROM staff WHERE id = ?').bind(id).first();
  if (!s) throw notFound();
  if (s.role === 'super_admin' && ctx.user.role !== 'super_admin') throw forbidden('Only the Super Admin can edit this account.');
  const b = await readJson(request);
  const role = oneOf(b.role ?? s.role, ROLES, 'Role');
  if (role !== s.role) validateRoleChange(ctx.user, role);
  if (id === ctx.user.id && role !== s.role) throw forbidden('You cannot change your own role.');
  const status = oneOf(b.status ?? s.status, ['invited', 'active', 'restricted', 'suspended', 'exited'], 'Status');
  if (id === ctx.user.id && status !== s.status) throw forbidden('You cannot change your own status.');
  if (s.status === 'restricted' && status === 'active' && !can(ctx.user, 'decideCases')) {
    throw forbidden('Only management can lift a 3-strike restriction (close the case instead).');
  }
  await env.DB.prepare(
    `UPDATE staff SET full_name=?, role=?, status=?, department_id=?, position_id=?, position_title=?, job_description=?, line_manager_id=?, phone=?, date_joined=? WHERE id=?`
  ).bind(
    str(b.full_name ?? s.full_name, { min: 3, max: 120, name: 'Full name' }), role, status,
    int(b.department_id ?? s.department_id, { min: 1, optional: true }),
    int(b.position_id ?? s.position_id, { min: 1, optional: true }),
    str(b.position_title ?? s.position_title, { max: 100 }),
    str(b.job_description ?? s.job_description, { max: 5000 }),
    int(b.line_manager_id ?? s.line_manager_id, { min: 1, optional: true }),
    str(b.phone ?? s.phone, { max: 30 }),
    dateStr(b.date_joined ?? s.date_joined, 'Date joined', true), id
  ).run();
  if (status === 'suspended' || status === 'exited') {
    await env.DB.prepare('UPDATE staff SET sessions_valid_after = ? WHERE id = ?').bind(Math.floor(Date.now() / 1000), id).run();
  }
  await syncMemberships(env);
  await audit(env, ctx, 'staff.update', 'staff', id, { role, status, before: { role: s.role, status: s.status } });
  return getStaff(request, env, ctx);
}

// ---------- policy ----------
export async function getPolicy(request, env, ctx) {
  const p = await env.DB.prepare('SELECT version, title, content_html, change_note, published_at FROM policies ORDER BY version DESC LIMIT 1').first();
  return json({ policy: p || null, accepted_version: ctx.user.policy_version_accepted });
}

export async function acceptPolicy(request, env, ctx) {
  const b = await readJson(request);
  const p = await env.DB.prepare('SELECT MAX(version) AS v FROM policies').first();
  const v = int(b.version, { min: 1, name: 'Version' });
  if (v !== p.v) throw bad('Please reload and read the latest policy.');
  if (b.agree !== true) throw bad('You must tick that you agree.');
  await env.DB.batch([
    env.DB.prepare('INSERT OR IGNORE INTO policy_acceptances (staff_id, version, ip) VALUES (?,?,?)').bind(ctx.user.id, v, ctx.ip),
    env.DB.prepare('UPDATE staff SET policy_version_accepted = ? WHERE id = ?').bind(v, ctx.user.id),
    auditStmt(env, ctx, 'policy.accept', 'policy', v, ''),
  ]);
  return json({ ok: true });
}

export async function publishPolicy(request, env, ctx) {
  need(ctx.user, 'managePolicies');
  const b = await readJson(request, 500_000);
  const title = str(b.title, { min: 3, max: 200, name: 'Title' });
  const html = await sanitizeHtml(str(b.content_html, { min: 20, max: 400_000, name: 'Policy text', trim: false }));
  const note = str(b.change_note, { max: 500 });
  const cur = await env.DB.prepare('SELECT MAX(version) AS v FROM policies').first();
  const v = (cur.v || 0) + 1;
  await env.DB.batch([
    env.DB.prepare('INSERT INTO policies (version, title, content_html, change_note, published_by) VALUES (?,?,?,?,?)').bind(v, title, html, note, ctx.user.id),
    // The publisher accepts automatically so they are not locked out.
    env.DB.prepare('UPDATE staff SET policy_version_accepted = ? WHERE id = ?').bind(v, ctx.user.id),
    env.DB.prepare('INSERT OR IGNORE INTO policy_acceptances (staff_id, version, ip) VALUES (?,?,?)').bind(ctx.user.id, v, ctx.ip),
    auditStmt(env, ctx, 'policy.publish', 'policy', v, note),
  ]);
  const { results } = await env.DB.prepare("SELECT id FROM staff WHERE status IN ('active','restricted') AND id != ?").bind(ctx.user.id).all();
  await notify(env, results.map((r) => r.id), 'Company policy updated', 'Please read and accept the new version.', '#/policy');
  return json({ ok: true, version: v });
}

export async function policyAcceptanceReport(request, env, ctx) {
  need(ctx.user, 'managePolicies');
  const p = await env.DB.prepare('SELECT MAX(version) AS v FROM policies').first();
  const { results } = await env.DB.prepare(
    `SELECT s.id, s.full_name, s.staff_no, s.policy_version_accepted, a.accepted_at
     FROM staff s LEFT JOIN policy_acceptances a ON a.staff_id = s.id AND a.version = ?
     WHERE s.status IN ('active','restricted','invited') ORDER BY a.accepted_at IS NOT NULL, s.full_name`
  ).bind(p.v || 0).all();
  return json({ version: p.v || 0, items: results });
}

// ---------- settings ----------
export async function getSettingsRoute(request, env, ctx) {
  need(ctx.user, 'settings');
  return json({ settings: await getSettings(env) });
}

export async function saveSettings(request, env, ctx) {
  need(ctx.user, 'settings');
  const b = await readJson(request);
  const stmts = [];
  const changed = {};
  const current = await getSettings(env);
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    if (!(key in b)) continue;
    let v = String(b[key]).trim().slice(0, 200);
    if (key !== 'company_name' && key !== 'weekly_report_due_day' && !/^[\d:]+$/.test(v)) throw bad(`Setting ${key} is invalid.`);
    if (key.endsWith('_kobo') && Number(v) < 0) throw bad(`Setting ${key} is invalid.`);
    if (key === 'payout_day' && !(Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= 28)) throw bad('The payday must be a day from 1 to 28 (or 0 for no payday).');
    if (['withdraw_anytime', 'celebrate_team', 'loans_enabled', 'expenses_enabled'].includes(key) && !['0', '1'].includes(v)) throw bad(`Setting ${key} is invalid.`);
    if (key === 'loan_max_months' && !(Number.isInteger(Number(v)) && Number(v) >= 1 && Number(v) <= 24)) throw bad('Loans can be paid back over 1 to 24 months.');
    if (key === 'loan_min_service_days' && !(Number(v) >= 0 && Number(v) <= 730)) throw bad('Days worked before a loan must be from 0 to 730.');
    if (key === 'loan_growth_pct' && !(Number(v) >= 0 && Number(v) <= 100)) throw bad('The loan limit increase must be from 0% to 100%.');
    if (key === 'loan_late_pause' && !(Number.isInteger(Number(v)) && Number(v) >= 1 && Number(v) <= 10)) throw bad('Late loans before borrowing is paused must be from 1 to 10.');
    if (key === 'auto_pay' && !['0', '1'].includes(v)) throw bad('Setting auto_pay is invalid.');
    if ((key === 'auto_pay' || key === 'auto_pay_daily_limit_kobo') && String(current[key]) !== v) {
      if (ctx.user.role !== 'super_admin') throw forbidden('Only the Super Admin can change automatic payments.');
      if (key === 'auto_pay' && v === '1' && !env.PAYSTACK_SECRET_KEY) throw bad('Connect Paystack first (the PAYSTACK_SECRET_KEY secret), then turn on automatic payments.');
      await requirePin(env, ctx, request);
    }
    if (key === 'min_fixed_salary_kobo' && !(Number(v) >= 0 && Number(v) <= 100000000000)) throw bad('Lowest fixed salary is invalid.');
    if (key === 'max_deduction_pct' && !(Number(v) >= 0 && Number(v) <= 100)) throw bad('The most that can be deducted must be from 0% to 100%.');
    if (key === 'idle_logout_minutes' && !(Number(v) >= 2 && Number(v) <= 120)) throw bad('Sign-out time must be between 2 and 120 minutes.');
    stmts.push(env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(key, v));
    changed[key] = v;
  }
  if (!stmts.length) throw bad('Nothing to save.');
  // Pay rules changed: staff are told what changed, with Management's message.
  const naira = (k) => '₦' + (Number(k) / 100).toLocaleString('en-NG');
  const PAY = {
    payout_day: (v) => (v === '0' ? 'There is no monthly payday now.' : `Payday is now the ${v}${['th', 'st', 'nd', 'rd'][(v % 100 > 10 && v % 100 < 14) || v % 10 > 3 ? 0 : v % 10]} of each month.`),
    withdraw_anytime: (v) => (v === '1' ? 'You can withdraw from your Wallet on any day.' : 'Withdrawals are now open from payday until five days after it.'),
    min_withdrawal_kobo: (v) => `Performance pay now moves to your Wallet once your Main account reaches ${naira(v)}.`,
    min_withdrawal_fixed_kobo: (v) => `The smallest withdrawal from your Wallet is now ${naira(v)}.`,
    max_deduction_pct: (v) => `At most ${v}% of a month's salary can now be deducted.`,
  };
  const payParts = Object.keys(PAY).filter((k) => k in changed && String(current[k]) !== changed[k]).map((k) => PAY[k](changed[k]));
  let payNote = null;
  if (payParts.length) {
    payNote = String(b.message || '').trim().slice(0, 1000);
    if (payNote.length < 5) throw bad('You changed pay rules. Write a short message to staff explaining what changed and why.');
  }
  stmts.push(auditStmt(env, ctx, 'settings.update', 'settings', null, changed));
  await env.DB.batch(stmts);
  if (payNote) {
    const { results: everyone } = await env.DB.prepare("SELECT id FROM staff WHERE status != 'exited' AND id != ?").bind(ctx.user.id).all();
    await payNotice(env, ctx, everyone.map((r) => r.id), payParts.join(' '), payNote);
  }
  return getSettingsRoute(request, env, ctx);
}

// ---------- notifications ----------
export async function listNotifications(request, env, ctx) {
  const { results } = await env.DB.prepare('SELECT * FROM notifications WHERE staff_id = ? ORDER BY id DESC LIMIT 50').bind(ctx.user.id).all();
  return json({ items: results });
}
export async function readNotifications(request, env, ctx) {
  await env.DB.prepare('UPDATE notifications SET is_read = 1 WHERE staff_id = ? AND is_read = 0').bind(ctx.user.id).run();
  return json({ ok: true });
}

// ---------- audit ----------
export async function listAudit(request, env, ctx) {
  need(ctx.user, 'viewAudit');
  const before = int(ctx.query.get('before'), { min: 1, optional: true });
  const action = ctx.query.get('action');
  const binds = [];
  let where = '1=1';
  if (before) { where += ' AND a.id < ?'; binds.push(before); }
  if (action) { where += ' AND a.action LIKE ?'; binds.push(action.slice(0, 40) + '%'); }
  const { results } = await env.DB.prepare(
    `SELECT a.*, s.full_name AS actor_name FROM audit_log a LEFT JOIN staff s ON s.id = a.actor_id WHERE ${where} ORDER BY a.id DESC LIMIT 100`
  ).bind(...binds).all();
  return json({ items: results });
}

export { PUBLIC_STAFF_FIELDS };

// ---------- management overview ----------
export async function adminOverview(request, env, ctx) {
  if (!['super_admin', 'admin', 'hr', 'finance', 'supervisor'].includes(ctx.user.role)) throw forbidden();
  const today = new Date(Date.now() + 3600e3).toISOString().slice(0, 10);
  const sup = ctx.user.role === 'supervisor';
  const dept = ctx.user.department_id ?? -1;
  const f = sup ? ' AND s.department_id = ' + Number(dept) : '';
  const q = (sql) => env.DB.prepare(sql).first();
  const [staff, pendingReports, submittedToday, wd, pay, leave, cases, appeals, liability, tickets, onLeave, clocked] = await Promise.all([
    q(`SELECT COUNT(*) AS n FROM staff s WHERE s.status IN ('active','restricted')${f}`),
    q(`SELECT COUNT(*) AS n FROM reports r JOIN staff s ON s.id = r.staff_id WHERE r.status = 'pending'${f}`),
    env.DB.prepare(`SELECT COUNT(DISTINCT r.staff_id) AS n FROM reports r JOIN staff s ON s.id = r.staff_id WHERE r.type = 'daily' AND r.period = ? AND r.status IN ('pending','approved','returned')${f}`).bind(today).first(),
    q("SELECT COUNT(*) AS n, COALESCE(SUM(amount_kobo),0) AS s FROM withdrawals WHERE status IN ('pending','approved','processing')"),
    q("SELECT COUNT(*) AS n, COALESCE(SUM(amount_kobo),0) AS s FROM payments WHERE status = 'pending'"),
    q(`SELECT COUNT(*) AS n FROM leave_requests l JOIN staff s ON s.id = l.staff_id WHERE l.status IN ('pending','recommended')${f}`),
    q("SELECT COUNT(*) AS n FROM cases WHERE status = 'open'"),
    q("SELECT COUNT(*) AS n FROM strikes WHERE status = 'appealed'"),
    q('SELECT COALESCE(SUM(amount_kobo),0) AS s FROM ledger'),
    q("SELECT COUNT(*) AS n FROM tickets WHERE status != 'resolved'"),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM leave_requests l JOIN staff s ON s.id = l.staff_id WHERE l.status = 'approved' AND l.start_date <= ? AND l.end_date >= ?${f}`).bind(today, today).first(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM attendance a JOIN staff s ON s.id = a.staff_id WHERE a.day = ?${f}`).bind(today).first(),
  ]);
  const showMoney = ['super_admin', 'admin', 'finance'].includes(ctx.user.role);
  return json({
    today,
    staff: staff.n,
    pending_reports: pendingReports.n,
    submitted_today: submittedToday.n,
    on_leave_today: onLeave.n,
    clocked_in_today: clocked.n,
    open_leave: leave.n,
    open_cases: sup ? null : cases.n,
    open_appeals: sup ? null : appeals.n,
    open_tickets: sup ? null : tickets.n,
    withdrawals: showMoney ? wd : null,
    payments: showMoney ? pay : null,
    liability_kobo: showMoney ? liability.s : null,
    top_earners: showMoney ? await topEarners(env, { limit: 10 }) : null,
  });
}
