// How many things are waiting for this person to act on, one number per Management menu item.
// Each count follows the same rules as its page, so a number never points at something the person cannot open.
import { json, accessOf } from '../lib.js';
import { canApproveMoney } from './approvals.js';

export async function pendingCounts(request, env, ctx) {
  const u = ctx.user, r = u.role;
  const any = (...roles) => roles.includes(r);
  const access = accessOf(u);
  const has = (k) => access.includes(k);
  const money = await canApproveMoney(env, u);
  const dept = u.department_id ?? -1;
  const q = {};
  const add = (key, sql, ...binds) => { q[key] = env.DB.prepare(sql).bind(...binds); };

  if (any('super_admin', 'admin', 'supervisor') || has('reports')) {
    if (r === 'supervisor') add('reports', "SELECT COUNT(*) AS n FROM reports x JOIN staff s ON s.id = x.staff_id WHERE x.status = 'pending' AND s.department_id = ?", dept);
    else add('reports', "SELECT COUNT(*) AS n FROM reports WHERE status = 'pending'");
  }
  if (any('super_admin', 'admin', 'finance') || has('payments') || money) add('payments', "SELECT COUNT(*) AS n FROM payments WHERE status = 'pending'");
  if (money) {
    add('withdrawals', "SELECT COUNT(*) AS n FROM withdrawals WHERE status = 'pending'");
    add('loans', "SELECT COUNT(*) AS n FROM loans WHERE status = 'pending'");
    add('expenses', "SELECT COUNT(*) AS n FROM expenses WHERE status = 'pending'");
    add('main', "SELECT COUNT(*) AS n FROM salary_deductions WHERE status = 'appealed'");
  }
  if (any('super_admin', 'admin', 'hr', 'supervisor')) {
    if (r === 'supervisor') add('leave', "SELECT COUNT(*) AS n FROM leave_requests x JOIN staff s ON s.id = x.staff_id WHERE x.status = 'pending' AND s.department_id = ?", dept);
    else add('leave', "SELECT COUNT(*) AS n FROM leave_requests WHERE status IN ('pending','recommended')");
  }
  if (any('super_admin', 'admin', 'hr')) {
    add('guarantors', "SELECT COUNT(*) AS n FROM guarantors WHERE status = 'submitted'");
    add('discipline', "SELECT COUNT(*) AS n FROM strikes WHERE status = 'appealed'");
  }
  if (any('super_admin', 'admin', 'hr', 'finance')) add('tickets', "SELECT COUNT(*) AS n FROM tickets WHERE status IN ('open','in_progress')");
  if (any('super_admin', 'admin')) {
    add('designs', "SELECT COUNT(*) AS n FROM designs WHERE status = 'pending'");
    add('suggestions', "SELECT COUNT(*) AS n FROM suggestions WHERE status = 'new'");
  }
  const keys = Object.keys(q);
  const counts = {};
  if (keys.length) {
    const res = await env.DB.batch(keys.map((k) => q[k]));
    keys.forEach((k, i) => { counts[k] = Number(res[i].results?.[0]?.n || 0); });
  }
  return json({ counts, total: Object.values(counts).reduce((a, b) => a + b, 0) });
}
