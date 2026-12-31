// Extra access for one person, set by the owner or an admin on the staff page (for example the Accountant).
import { json, readJson, bad, forbidden, notFound, audit, notify, ACCESS, accessOf } from '../lib.js';

const LABEL = {
  payments: 'Payments (prepare salary, top-ups and bonuses)',
  approve: 'Approve money (payments, withdrawals, advances & loans, expense claims)',
  accounts: 'Accounts (Excel download)',
  tasks: 'Give tasks to staff',
  reports: 'Review staff reports',
  investors: 'Investors & clients',
};

export async function setAccess(request, env, ctx) {
  const id = ctx.params.id;
  const me = ctx.user;
  if (!['super_admin', 'admin'].includes(me.role)) throw forbidden('Only the owner or an admin can change access.');
  const s = await env.DB.prepare('SELECT id, full_name, role, status, access FROM staff WHERE id = ? AND deleted_at IS NULL').bind(Number(id)).first();
  if (!s) throw notFound();
  if (s.role === 'super_admin') throw bad('The owner already has full access.');
  if (s.id === me.id) throw bad('You cannot change your own access.');
  const b = await readJson(request);
  const wanted = Array.isArray(b.access) ? ACCESS.filter((k) => b.access.includes(k)) : null;
  if (!wanted) throw bad('Choose the access to give.');
  // Only the owner can let someone approve money or see investors.
  const ownerOnly = ['approve', 'investors'];
  const before = accessOf(s);
  if (me.role !== 'super_admin') {
    for (const k of ownerOnly) if (wanted.includes(k) !== before.includes(k)) throw forbidden('Only the owner can give or remove "Approve money" or "Investors & clients".');
  }
  await env.DB.prepare('UPDATE staff SET access = ? WHERE id = ?').bind(JSON.stringify(wanted), s.id).run();
  const added = wanted.filter((k) => !before.includes(k)), removed = before.filter((k) => !wanted.includes(k));
  await audit(env, ctx, 'staff.access', 'staff', s.id, JSON.stringify({ added, removed }));
  if (added.length || removed.length) {
    const lines = [added.length ? 'You can now: ' + added.map((k) => LABEL[k]).join('; ') + '.' : '', removed.length ? 'Removed: ' + removed.map((k) => LABEL[k]).join('; ') + '.' : ''].filter(Boolean).join('\n');
    await notify(env, [s.id], 'Your portal access changed', lines + (wanted.length ? '\nOpen the Management app (the portal address with /manage/ at the end) and log in with your usual email and password to do this work.' : ''), '#/').catch(() => {});
  }
  return json({ ok: true, access: wanted });
}
