// Shared helpers for the Staff Portal API.
import { sendPush } from './push.js';

export class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code || 'error';
  }
}

export const bad = (msg) => new HttpError(400, msg, 'bad_request');
export const forbidden = (msg = 'You are not allowed to do this.') => new HttpError(403, msg, 'forbidden');
export const notFound = (msg = 'Not found.') => new HttpError(404, msg, 'not_found');

export function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...extra,
    },
  });
}

export async function readJson(request, maxBytes = 1_000_000) {
  const len = Number(request.headers.get('content-length') || 0);
  if (len > maxBytes) throw bad('Request is too large.');
  const text = await request.text();
  if (text.length > maxBytes) throw bad('Request is too large.');
  if (!text) return {};
  try {
    const body = JSON.parse(text);
    if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw bad('Invalid request body.');
  }
}

// ---------- input checks ----------
export function str(v, { max = 500, min = 0, name = 'Field', trim = true } = {}) {
  if (v === undefined || v === null) v = '';
  if (typeof v !== 'string' && typeof v !== 'number') throw bad(`${name} is invalid.`);
  let s = String(v);
  if (trim) s = s.trim();
  // remove control characters except newline / tab
  s = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  if (s.length < min) throw bad(min === 1 ? `${name} is required.` : `${name} is too short.`);
  if (s.length > max) throw bad(`${name} is too long (max ${max} characters).`);
  return s;
}

export function int(v, { min = -Infinity, max = Infinity, name = 'Number', optional = false } = {}) {
  if ((v === undefined || v === null || v === '') && optional) return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw bad(`${name} is invalid.`);
  return n;
}

export function oneOf(v, list, name = 'Value') {
  if (!list.includes(v)) throw bad(`${name} is invalid.`);
  return v;
}

export function dateStr(v, name = 'Date', optional = false) {
  if (!v && optional) return null;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(Date.parse(v + 'T00:00:00Z'))) {
    throw bad(`${name} is invalid.`);
  }
  return v;
}

// Naira (from the user, e.g. 80000 or "80,000.50") -> kobo integer
export function nairaToKobo(v, name = 'Amount') {
  const n = Number(String(v ?? '').replace(/[,\s₦]/g, ''));
  if (!isFinite(n) || n <= 0 || n > 1_000_000_000) throw bad(`${name} is invalid.`);
  return Math.round(n * 100);
}

export const koboToNaira = (k) =>
  '₦' + (Number(k || 0) / 100).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// ---------- dates (Nigeria time, UTC+1, no daylight saving) ----------
export function lagosNow() {
  return new Date(Date.now() + 60 * 60 * 1000);
}
export function lagosToday() {
  return lagosNow().toISOString().slice(0, 10);
}
export function isoWeek(dateString) {
  const d = new Date(dateString + 'T00:00:00Z');
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}
export function weekdaysBetween(start, end) {
  let count = 0;
  const d = new Date(start + 'T00:00:00Z');
  const e = new Date(end + 'T00:00:00Z');
  while (d <= e) {
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) count++;
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return count;
}
export function addDays(dateString, n) {
  const d = new Date(dateString + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// ---------- roles ----------
export const ROLES = ['super_admin', 'admin', 'hr', 'finance', 'supervisor', 'staff'];
export const MANAGEMENT = ['super_admin', 'admin', 'hr', 'finance', 'supervisor'];

export const CAN = {
  manageStaff: ['super_admin', 'admin', 'hr'],
  reviewReports: ['super_admin', 'admin', 'supervisor'],
  createPayments: ['super_admin', 'admin', 'finance'],
  approvePayments: ['super_admin', 'finance'],
  approveWithdrawals: ['super_admin', 'finance'],
  issueStrikes: ['super_admin', 'admin', 'hr'],
  decideCases: ['super_admin', 'admin'],
  manageLeave: ['super_admin', 'admin', 'hr'],
  recommendLeave: ['supervisor'],
  managePolicies: ['super_admin', 'admin', 'hr'],
  announce: ['super_admin', 'admin', 'hr'],
  manageTickets: ['super_admin', 'admin', 'hr'],
  viewAudit: ['super_admin', 'admin'],
  settings: ['super_admin'],
  assignTasks: ['super_admin', 'admin', 'hr', 'supervisor'],
  viewAllStaff: ['super_admin', 'admin', 'hr', 'finance', 'supervisor'],
};

// Extra access the owner or an admin can give one person, whatever their role (for example the Accountant).
// 'approve' makes them a money approver (payments, withdrawals, advances & loans, expense claims).
export const ACCESS = ['payments', 'approve', 'accounts', 'tasks', 'reports', 'investors'];
export function accessOf(user) {
  try { const a = JSON.parse(user?.access || '[]'); return Array.isArray(a) ? ACCESS.filter((k) => a.includes(k)) : []; } catch { return []; }
}
export const hasAccess = (user, key) => accessOf(user).includes(key);
const ACCESS_FOR = { createPayments: 'payments', assignTasks: 'tasks', reviewReports: 'reports' };

export function can(user, action) {
  return CAN[action]?.includes(user.role) || (ACCESS_FOR[action] ? hasAccess(user, ACCESS_FOR[action]) : false);
}
export function need(user, action) {
  if (!can(user, action)) throw forbidden();
}

// Supervisors only see their own department.
export function inScope(user, target) {
  if (user.role === 'supervisor') return target.department_id === user.department_id;
  return true;
}

// ---------- audit / notifications ----------
export function auditStmt(env, ctx, action, entity = '', entityId = null, details = '') {
  return env.DB.prepare(
    'INSERT INTO audit_log (actor_id, action, entity, entity_id, details, ip, user_agent) VALUES (?,?,?,?,?,?,?)'
  ).bind(
    ctx.user?.id ?? null,
    action,
    entity,
    entityId,
    typeof details === 'string' ? details : JSON.stringify(details),
    ctx.ip || null,
    (ctx.ua || '').slice(0, 200)
  );
}

export async function audit(env, ctx, action, entity, entityId, details) {
  await auditStmt(env, ctx, action, entity, entityId, details).run();
}

export async function notify(env, staffIds, title, body = '', link = '', { tag = '' } = {}) {
  const ids = [...new Set([].concat(staffIds).filter(Boolean))];
  if (!ids.length) return;
  for (let i = 0; i < ids.length; i += 50) {
    await env.DB.batch(
      ids.slice(i, i + 50).map((id) =>
        env.DB.prepare('INSERT INTO notifications (staff_id, title, body, link) VALUES (?,?,?,?)').bind(id, title, body, link)
      )
    );
  }
  await pushLive(env, ids, { type: 'notification', title, body, link });
  phonePush(env, ids, { title, body, link, tag });
}

// Notification to phones / computers, even when the app is closed. Runs after the reply is sent.
export function phonePush(env, staffIds, message) {
  const p = sendPush(env, staffIds, message).catch((e) => console.log('phone push failed', e?.message));
  if (env.waitUntil) env.waitUntil(p);
  return p;
}

// Real-time push through the chat hub Durable Object (best effort).
export async function pushLive(env, staffIds, payload) {
  if (!env.HUB) return;
  try {
    const stub = env.HUB.get(env.HUB.idFromName('hub'));
    await stub.fetch('https://hub/broadcast', {
      method: 'POST',
      body: JSON.stringify({ to: staffIds, payload }),
    });
  } catch (e) {
    console.log('pushLive failed', e?.message);
  }
}

export async function staffIdsWithRoles(env, roles) {
  const q = `SELECT id FROM staff WHERE status IN ('active','restricted') AND role IN (${roles.map(() => '?').join(',')})`;
  const { results } = await env.DB.prepare(q).bind(...roles).all();
  return results.map((r) => r.id);
}

// Minimum withdrawal depends on how the person is paid.
// Everyone withdraws from their Wallet from the same minimum (₦100 by default).
export const minWithdrawalFor = (settings) => Number(settings.min_withdrawal_fixed_kobo ?? 10000);
// Performance pay builds up in the Main account until it reaches this amount; then Management move it to the Wallet.
export const pushTargetFor = (settings) => Number(settings.min_withdrawal_kobo ?? 8000000);

// ---------- settings ----------
export const DEFAULT_SETTINGS = {
  company_name: 'RichNation Global Limited',
  min_withdrawal_kobo: '8000000', // ₦80,000 — performance pay moves from the Main account to the Wallet once it reaches this
  min_withdrawal_fixed_kobo: '10000', // ₦100 — smallest withdrawal from the Wallet (everyone)
  max_deduction_pct: '50', // most of one month's fixed salary that can be deducted
  min_fixed_salary_kobo: '8000000', // ₦80,000 — lowest monthly fixed salary
  dual_approval_kobo: '50000000', // ₦500,000 needs two approvals
  auto_pay: '0', // 1 = once a withdrawal is fully approved, Paystack sends the money straight away
  auto_pay_daily_limit_kobo: '200000000', // ₦2,000,000 a day at most is sent automatically
  single_approver_mode: '0', // 1 = Super Admin may approve their own maker entries (small team start)
  strike_expiry_days: '90',
  strike_limit: '3',
  leave_annual_days: '20',
  leave_sick_days: '10',
  leave_casual_days: '5',
  leave_maternity_days: '84',
  leave_paternity_days: '10',
  leave_compassionate_days: '5',
  leave_study_days: '10',
  work_start_time: '08:00',
  idle_logout_minutes: '10', // sign out after this many minutes without use, on each device
  late_after_minutes: '15',
  daily_report_deadline: '23:59',
  weekly_report_due_day: 'Sunday',
  monthly_report_due_day: '3',
  ai_daily_limit: '40',
  require_app: '1', // 1 = everyone must install the app and turn on notifications
  payout_day: '20', // monthly payday (1–28); balances that reached the minimum are paid out that day. 0 = no payday
  withdraw_anytime: '1', // 1 = staff may also request a withdrawal between paydays
  celebrate_team: '1',
  loans_enabled: '1', // 1 = staff can ask for a salary advance or a loan
  loan_max_kobo: '20000000', // ₦200,000 at most for one advance or loan
  loan_max_months: '3', // a loan is paid back over at most this many months
  loan_min_service_days: '30', // (no longer used: Management chooses who may borrow)
  loan_growth_pct: '20', // a loan paid back on time raises the person's limit by this much
  loan_late_pause: '3', // this many late loans in a row pauses the person's borrowing
  airtime_enabled: '0', // 1 = staff can buy airtime and data from their Wallet (needs VTpass connected)
  airtime_daily_kobo: '500000', // most one person can spend on airtime and data a day (0 = no limit)
  expenses_enabled: '1', // 1 = staff can claim back money they spent for work // 1 = everyone sees today's birthdays and work anniversaries on their dashboard
};

export async function getSettings(env) {
  const { results } = await env.DB.prepare('SELECT key, value FROM settings').all();
  const s = { ...DEFAULT_SETTINGS };
  for (const r of results) s[r.key] = r.value;
  return s;
}

// The Wallet: what the person can withdraw. (Salary waits in the Main account until it is released.)
export async function salaryBalanceOf(env, staffId) {
  return (await env.DB.prepare("SELECT COALESCE(SUM(amount_kobo),0) AS bal FROM ledger WHERE staff_id = ? AND account = 'salary'").bind(staffId).first()).bal;
}

export async function balanceOf(env, staffId) {
  const row = await env.DB.prepare("SELECT COALESCE(SUM(amount_kobo),0) AS bal FROM ledger WHERE staff_id = ? AND account = 'wallet'")
    .bind(staffId)
    .first();
  return row.bal;
}

// ---------- crypto helpers ----------
const enc = new TextEncoder();
export function b64url(bytes) {
  let s = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (const b of arr) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function b64urlDecode(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function hmacKey(secret) {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
export async function sign(secret, data) {
  const key = await hmacKey(secret);
  return b64url(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}
export async function verifySig(secret, data, sig) {
  const key = await hmacKey(secret);
  try {
    return await crypto.subtle.verify('HMAC', key, b64urlDecode(sig), enc.encode(data));
  } catch {
    return false;
  }
}
export function randomId(bytes = 16) {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}
export function signingSecret(env) {
  if (!env.APP_SECRET || env.APP_SECRET.length < 32) {
    throw new HttpError(500, 'Server is not configured (APP_SECRET missing).', 'config');
  }
  return env.APP_SECRET;
}

export function parseJsonArray(s) {
  try {
    const v = JSON.parse(s || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

// ---------- encryption for stored secrets (authenticator keys, temporary passwords) ----------
async function aesKey(env) {
  const raw = await crypto.subtle.digest('SHA-256', enc.encode('rng-store:' + signingSecret(env)));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
export async function encryptText(env, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(env), enc.encode(text));
  return b64url(iv) + '.' + b64url(data);
}
export async function decryptText(env, blob) {
  if (!blob) return null;
  const [iv, data] = blob.split('.');
  const out = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64urlDecode(iv) }, await aesKey(env), b64urlDecode(data));
  return new TextDecoder().decode(out);
}

// ---------- authenticator app codes (TOTP, RFC 6238: 6 digits, 30 seconds) ----------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function newTotpSecret() {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  let bits = '', out = '';
  for (const b of bytes) bits += b.toString(2).padStart(8, '0');
  for (let i = 0; i + 5 <= bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5), 2)];
  return out;
}
function b32decode(s) {
  let bits = '';
  for (const c of s.replace(/=+$/, '').toUpperCase()) bits += B32.indexOf(c).toString(2).padStart(5, '0');
  const out = new Uint8Array(Math.floor(bits.length / 8));
  for (let i = 0; i < out.length; i++) out[i] = parseInt(bits.slice(i * 8, i * 8 + 8), 2);
  return out;
}
export async function totpAt(secret, step) {
  const key = await crypto.subtle.importKey('raw', b32decode(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const msg = new Uint8Array(8);
  let s = step;
  for (let i = 7; i >= 0; i--) { msg[i] = s & 0xff; s = Math.floor(s / 256); }
  const h = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg));
  const o = h[19] & 0xf;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1000000).padStart(6, '0');
}
// Returns the matching time step (to block re-use of the same code), or 0 if the code is wrong.
export async function checkTotp(secret, code, lastStep = 0) {
  if (!/^\d{6}$/.test(String(code || ''))) return 0;
  const now = Math.floor(Date.now() / 30000);
  for (const step of [now, now - 1, now + 1]) {
    if (step > lastStep && (await totpAt(secret, step)) === String(code)) return step;
  }
  return 0;
}
