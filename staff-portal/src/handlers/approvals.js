// Who may approve money (payments into wallets and withdrawals), and how many approvals each needs.
// The Super Admin (owner) sets this in System settings. The owner can always approve.
import { json, readJson, int, bad, forbidden, auditStmt, getSettings, hasAccess } from '../lib.js';

export const APPROVER_ROLES = ['super_admin', 'admin', 'finance', 'hr'];

export const DEFAULT_RULES = {
  who: 'roles',               // 'roles' = the roles and people below; 'owner_only' = only the Super Admin
  roles: ['super_admin', 'finance'],
  people: [],                 // named staff who may approve as well (staff ids)
  payment_approvals: 1,       // approvals needed before a payment lands in a wallet
  withdrawal_approvals: 1,    // approvals needed for a normal withdrawal
  big_withdrawal_approvals: 2, // approvals needed for a withdrawal at or above the "big amount" in settings
};

function parse(raw) {
  try { return raw ? { ...DEFAULT_RULES, ...JSON.parse(raw) } : { ...DEFAULT_RULES }; } catch { return { ...DEFAULT_RULES }; }
}

export async function getRules(env) {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'approval_rules'").first();
  const r = parse(row?.value);
  if (!r.roles.includes('super_admin')) r.roles = ['super_admin', ...r.roles];
  return r;
}

export function isApprover(rules, user) {
  if (!user) return false;
  if (user.role === 'super_admin') return true;
  // Given "Approve money" by the owner or an admin on their staff page.
  if (hasAccess(user, 'approve')) return true;
  if (rules.who === 'owner_only') return false;
  return rules.roles.includes(user.role) || rules.people.includes(user.id);
}

export async function canApproveMoney(env, user) {
  return isApprover(await getRules(env), user);
}

export async function needMoneyApprover(env, user) {
  const rules = await getRules(env);
  if (!isApprover(rules, user)) throw forbidden('You are not one of the people who approve payments.');
  return rules;
}

// How many approvals a payment or withdrawal needs. With "only the owner", one approval is enough.
export async function approvalsNeeded(env, rules, kind, amountKobo) {
  if (rules.who === 'owner_only') return 1;
  if (kind === 'payment') return rules.payment_approvals;
  const settings = await getSettings(env);
  return amountKobo >= Number(settings.dual_approval_kobo) ? Math.max(rules.big_withdrawal_approvals, rules.withdrawal_approvals) : rules.withdrawal_approvals;
}

// Everyone who may approve (for notifications).
export async function approverIds(env, rules) {
  const r = rules || (await getRules(env));
  const roles = r.who === 'owner_only' ? ['super_admin'] : r.roles;
  const { results } = await env.DB.prepare(
    `SELECT id FROM staff WHERE status IN ('active','restricted') AND (role IN (${roles.map(() => '?').join(',')}) OR access LIKE '%"approve"%'${r.who === 'owner_only' || !r.people.length ? '' : ` OR id IN (${r.people.map(() => '?').join(',')})`})`
  ).bind(...roles, ...(r.who === 'owner_only' ? [] : r.people)).all();
  return results.map((x) => x.id);
}

export async function getApprovalRules(request, env, ctx) {
  if (ctx.user.role !== 'super_admin') throw forbidden();
  const rules = await getRules(env);
  const { results } = await env.DB.prepare(
    "SELECT id, full_name, role, position_title FROM staff WHERE status IN ('active','restricted','invited') ORDER BY full_name LIMIT 1000"
  ).all();
  return json({ rules, roles: APPROVER_ROLES, people: results });
}

export async function saveApprovalRules(request, env, ctx) {
  if (ctx.user.role !== 'super_admin') throw forbidden('Only the Super Admin can change who approves payments.');
  const b = await readJson(request);
  const who = b.who === 'owner_only' ? 'owner_only' : 'roles';
  const roles = Array.isArray(b.roles) ? [...new Set(b.roles.filter((r) => APPROVER_ROLES.includes(r)))] : DEFAULT_RULES.roles;
  if (!roles.includes('super_admin')) roles.unshift('super_admin');
  const people = Array.isArray(b.people) ? [...new Set(b.people.map((x) => int(x, { min: 1, name: 'Person' })))].slice(0, 50) : [];
  if (people.length) {
    const { results } = await env.DB.prepare(`SELECT id FROM staff WHERE id IN (${people.map(() => '?').join(',')})`).bind(...people).all();
    if (results.length !== people.length) throw bad('One of the chosen people was not found.');
  }
  const count = (v, name) => int(v ?? 1, { min: 1, max: 3, name });
  const rules = {
    who, roles, people,
    payment_approvals: count(b.payment_approvals, 'Approvals for payments'),
    withdrawal_approvals: count(b.withdrawal_approvals, 'Approvals for withdrawals'),
    big_withdrawal_approvals: count(b.big_withdrawal_approvals, 'Approvals for big withdrawals'),
  };
  // Make sure enough people can approve, or money would get stuck.
  if (who === 'roles') {
    const ids = await approverIds(env, rules);
    const most = Math.max(rules.payment_approvals, rules.withdrawal_approvals, rules.big_withdrawal_approvals);
    if (ids.length < most) throw bad(`Only ${ids.length} active ${ids.length === 1 ? 'person' : 'people'} can approve, but you asked for ${most} approvals. Add more approvers or lower the number.`);
  }
  await env.DB.batch([
    env.DB.prepare("INSERT INTO settings (key, value) VALUES ('approval_rules', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(rules)),
    auditStmt(env, ctx, 'settings.approval_rules', 'settings', null, rules),
  ]);
  return json({ ok: true, rules });
}
