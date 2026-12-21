// Shared helpers for the Staff Portal API.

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

export function can(user, action) {
  return CAN[action]?.includes(user.role) || false;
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

export async function notify(env, staffIds, title, body = '', link = '') {
  const ids = [...new Set([].concat(staffIds).filter(Boolean))];
  if (!ids.length) return;
  await env.DB.batch(
    ids.map((id) =>
      env.DB.prepare('INSERT INTO notifications (staff_id, title, body, link) VALUES (?,?,?,?)').bind(id, title, body, link)
    )
  );
  await pushLive(env, ids, { type: 'notification', title, body, link });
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

// ---------- settings ----------
export const DEFAULT_SETTINGS = {
  company_name: 'RichNation Global Limited',
  min_withdrawal_kobo: '8000000', // ₦80,000
  dual_approval_kobo: '50000000', // ₦500,000 needs two approvals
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
  late_after_minutes: '15',
  daily_report_deadline: '23:59',
  weekly_report_due_day: 'Sunday',
  monthly_report_due_day: '3',
  ai_daily_limit: '40',
};

export async function getSettings(env) {
  const { results } = await env.DB.prepare('SELECT key, value FROM settings').all();
  const s = { ...DEFAULT_SETTINGS };
  for (const r of results) s[r.key] = r.value;
  return s;
}

export async function balanceOf(env, staffId) {
  const row = await env.DB.prepare('SELECT COALESCE(SUM(amount_kobo),0) AS bal FROM ledger WHERE staff_id = ?')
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
