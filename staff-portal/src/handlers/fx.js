// Currencies. All pay goes into staff wallets and bank accounts in Naira. Other currencies are used to
// show amounts, to state salaries and to enter payments, converted at the parallel-market rate Management enters.
import { json, readJson, bad, forbidden, notFound, int, auditStmt, notify, getSettings } from '../lib.js';

export const CURRENCIES = {
  USD: { name: 'US dollar', symbol: '$' },
  GBP: { name: 'British pound', symbol: '£' },
  EUR: { name: 'Euro', symbol: '€' },
  CAD: { name: 'Canadian dollar', symbol: 'C$' },
  AED: { name: 'UAE dirham', symbol: 'AED ' },
  CNY: { name: 'Chinese yuan', symbol: '¥' },
};
export const CODES = ['NGN', ...Object.keys(CURRENCIES)];
const RATE_EDITORS = ['super_admin', 'admin', 'finance'];
export const SALARY_EDITORS = ['super_admin', 'admin', 'hr', 'finance'];

// The current rate (Naira for 1 unit) of each currency, or null if none has been entered yet.
export async function currentRates(env) {
  const { results } = await env.DB.prepare(
    `SELECT f.currency, f.naira_per_unit, f.created_at, s.full_name AS set_by_name
     FROM fx_rates f JOIN staff s ON s.id = f.set_by
     WHERE f.id IN (SELECT MAX(id) FROM fx_rates GROUP BY currency)`
  ).all();
  const rates = {}, info = {};
  for (const c of Object.keys(CURRENCIES)) { rates[c] = null; info[c] = null; }
  for (const r of results) if (r.currency in rates) { rates[r.currency] = r.naira_per_unit; info[r.currency] = { at: r.created_at, by: r.set_by_name }; }
  return { rates, info };
}

// Amount in a currency → kobo, at the current rate.
export function toKobo(amount, currency, rates) {
  const n = Number(String(amount ?? '').replace(/[,\s]/g, ''));
  if (!isFinite(n) || n <= 0 || n > 1_000_000_000) throw bad('Amount is invalid.');
  if (currency === 'NGN') return { kobo: Math.round(n * 100), rate: 1, amount: n };
  const rate = rates[currency];
  if (!rate) throw bad(`No exchange rate has been entered for ${currency} yet. Add it under Currencies & rates.`);
  const kobo = Math.round(n * rate * 100);
  if (kobo > 100_000_000_000) throw bad('Amount is too large.');
  return { kobo, rate, amount: Math.round(n * 100) / 100 };
}

export function currencyCode(v, name = 'Currency') {
  const c = String(v || 'NGN').toUpperCase();
  if (!CODES.includes(c)) throw bad(`${name} must be one of ${CODES.join(', ')}.`);
  return c;
}

export async function fxForClient(env) {
  const { rates, info } = await currentRates(env);
  return { currencies: CURRENCIES, rates, info };
}

// An amount written for one staff member: in Naira if they may see Naira, otherwise in their own currency.
export async function moneyFor(env, staffId, kobo) {
  const naira = '₦' + (kobo / 100).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const u = await env.DB.prepare('SELECT id, role, can_see_naira, can_pick_currency, view_currency FROM staff WHERE id = ?').bind(staffId).first();
  if (!u || canSeeNairaFor(u)) return naira;
  const [{ rates }, policy] = await Promise.all([currentRates(env), getPolicy(env)]);
  const c = effectiveCurrency(u, policy, rates);
  if (c === 'NGN') return naira;
  return `${c} ${(kobo / 100 / rates[c]).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// ---------- currency rules ----------
// mode 'choose': each person picks their own currency (a pop-up asks the first time the app opens).
// mode 'fixed': Management picks one currency everyone sees; only people given permission may change it.
// Management accounts can always choose. Money is always paid in Naira whatever is shown.
const POLICY_EDITORS = ['super_admin', 'admin'];
const DEFAULT_POLICY = { mode: 'choose', currency: 'NGN' };
export async function getPolicy(env) {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'currency_policy'").first();
  try { const p = JSON.parse(row?.value || 'null'); if (p && ['choose', 'fixed'].includes(p.mode) && CODES.includes(p.currency)) return p; } catch { /* use default */ }
  return { ...DEFAULT_POLICY };
}
// Staff see only their own currency unless Management lets them see Naira. Management always can.
export const canSeeNairaFor = (u) => u.role !== 'staff' || !!u.can_see_naira;
export const canChoose = (u, policy) => policy.mode === 'choose' || u.role !== 'staff' || !!u.can_pick_currency;
export function effectiveCurrency(u, policy, rates) {
  let c = canChoose(u, policy) ? u.view_currency || 'NGN' : policy.currency;
  if (c !== 'NGN' && !rates[c]) c = 'NGN';
  return c;
}
export async function fxForUser(env, u) {
  const [fx, policy] = await Promise.all([fxForClient(env), getPolicy(env)]);
  const can = canChoose(u, policy);
  const anyRate = Object.values(fx.rates).some(Boolean);
  const mine = effectiveCurrency(u, policy, fx.rates);
  const canSeeNaira = canSeeNairaFor(u);
  return {
    ...fx, mine, can_choose: can, can_see_naira: canSeeNaira,
    must_choose: can && u.role === 'staff' && anyRate && (!u.currency_chosen || (mine === 'NGN' && !canSeeNaira)),
    set_by_management: !can,
  };
}

export async function getFx(request, env, ctx) {
  return json({ ...(await fxForUser(env, ctx.user)), can_edit: RATE_EDITORS.includes(ctx.user.role) });
}

export async function savePolicy(request, env, ctx) {
  if (!POLICY_EDITORS.includes(ctx.user.role)) throw forbidden('Only the Super Admin and Admin can set the currency rules.');
  const b = await readJson(request);
  const mode = ['choose', 'fixed'].includes(b.mode) ? b.mode : null;
  if (!mode) throw bad('Choose whether staff pick their own currency or everyone uses one currency.');
  const currency = currencyCode(b.currency);
  if (currency !== 'NGN') {
    const { rates } = await currentRates(env);
    if (!rates[currency]) throw bad(`Add a rate for ${currency} first.`);
  }
  const before = await getPolicy(env);
  const policy = { mode, currency };
  if (before.mode === mode && before.currency === currency) throw bad('Nothing changed.');
  const message = payMessage(b);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO settings (key, value) VALUES ('currency_policy', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(policy)),
    auditStmt(env, ctx, 'fx.policy', 'settings', null, { before, after: policy }),
  ]);
  const { results: everyone } = await env.DB.prepare("SELECT id FROM staff WHERE status != 'exited' AND id != ?").bind(ctx.user.id).all();
  await payNotice(env, ctx, everyone.map((r) => r.id), mode === 'fixed' ? `Earnings are now shown to everyone in ${currency}.` : `You can now choose the currency your earnings are shown in (default ${currency}).`, message);
  return json({ ok: true, policy });
}

// Let one staff member choose their own currency even when everyone else uses Management's currency.
export async function setCurrencyAccess(request, env, ctx) {
  if (!POLICY_EDITORS.includes(ctx.user.role)) throw forbidden();
  const id = int(ctx.params.id, { min: 1 });
  const s = await env.DB.prepare('SELECT id, can_pick_currency FROM staff WHERE id = ?').bind(id).first();
  if (!s) throw notFound();
  const b = await readJson(request);
  const allowed = b.allowed ? 1 : 0;
  const message = payMessage(b);
  await env.DB.batch([
    env.DB.prepare('UPDATE staff SET can_pick_currency = ? WHERE id = ?').bind(allowed, id),
    auditStmt(env, ctx, 'staff.currency_access', 'staff', id, { allowed: !!allowed }),
  ]);
  await payNotice(env, ctx, [id], allowed ? 'You can now choose your own currency in your profile.' : 'Your currency is now set by management.', message);
  return json({ ok: true, can_pick_currency: !!allowed });
}

// Naira is hidden from staff unless Management ticks this for them.
export async function setNairaAccess(request, env, ctx) {
  if (!POLICY_EDITORS.includes(ctx.user.role)) throw forbidden();
  const id = int(ctx.params.id, { min: 1 });
  const s = await env.DB.prepare('SELECT id, can_see_naira FROM staff WHERE id = ?').bind(id).first();
  if (!s) throw notFound();
  const b = await readJson(request);
  const allowed = b.allowed ? 1 : 0;
  const message = payMessage(b);
  await env.DB.batch([
    env.DB.prepare('UPDATE staff SET can_see_naira = ? WHERE id = ?').bind(allowed, id),
    auditStmt(env, ctx, 'staff.naira_access', 'staff', id, { allowed: !!allowed }),
  ]);
  await payNotice(env, ctx, [id], allowed ? 'You can now see your earnings in Naira too. Switch it on in your profile or wallet.' : 'Your earnings are now shown only in your chosen currency.', message);
  return json({ ok: true, can_see_naira: !!allowed });
}

export async function saveRates(request, env, ctx) {
  if (!RATE_EDITORS.includes(ctx.user.role)) throw forbidden();
  const b = await readJson(request);
  const rates = b.rates && typeof b.rates === 'object' ? b.rates : {};
  const { rates: now } = await currentRates(env);
  const stmts = [], changed = {};
  for (const [code, v] of Object.entries(rates)) {
    if (!(code in CURRENCIES)) throw bad(`Unknown currency ${code}.`);
    if (v === null || v === '' || v === undefined) continue;
    const n = Math.round(Number(String(v).replace(/[,\s₦]/g, '')) * 100) / 100;
    if (!isFinite(n) || n <= 0 || n > 100_000) throw bad(`The rate for ${code} is invalid. Enter how many Naira buy 1 ${code}.`);
    if (now[code] === n) continue;
    stmts.push(env.DB.prepare('INSERT INTO fx_rates (currency, naira_per_unit, set_by) VALUES (?,?,?)').bind(code, n, ctx.user.id));
    changed[code] = { from: now[code], to: n };
  }
  if (!stmts.length) throw bad('No rate was changed.');
  stmts.push(auditStmt(env, ctx, 'fx.rates', 'settings', null, changed));
  await env.DB.batch(stmts);
  return listRates(request, env, ctx);
}

// Current rates plus the last changes (for the Currencies & rates page).
export async function listRates(request, env, ctx) {
  if (!RATE_EDITORS.includes(ctx.user.role)) throw forbidden();
  const out = await fxForClient(env);
  const { results } = await env.DB.prepare(
    'SELECT f.currency, f.naira_per_unit, f.created_at, s.full_name AS set_by_name FROM fx_rates f JOIN staff s ON s.id = f.set_by ORDER BY f.id DESC LIMIT 60'
  ).all();
  return json({ ...out, history: results, policy: await getPolicy(env), can_set_policy: POLICY_EDITORS.includes(ctx.user.role) });
}

// The person's own choice of currency for showing their earnings.
export async function setMyCurrency(request, env, ctx) {
  if (!canChoose(ctx.user, await getPolicy(env))) throw forbidden('Management has set the currency for everyone.');
  const b = await readJson(request);
  const c = currencyCode(b.currency);
  const { rates } = await currentRates(env);
  if (c !== 'NGN' && !rates[c]) throw bad(`${c} is not available yet: Management has not entered its rate.`);
  if (c === 'NGN' && !canSeeNairaFor(ctx.user) && Object.values(rates).some(Boolean)) throw bad('Choose one of the currencies offered.');
  await env.DB.prepare('UPDATE staff SET view_currency = ?, currency_chosen = 1 WHERE id = ?').bind(c, ctx.user.id).run();
  return json({ ok: true, currency: c });
}

// Every change Management makes to someone's pay is sent to them, with Management's own message.
export function payMessage(b) {
  const m = String(b.message || '').trim().slice(0, 1000);
  if (m.length < 5) throw bad('Write a short message to the staff explaining what changed and why. They will receive it with the notification.');
  return m;
}
export async function payNotice(env, ctx, staffIds, summary, message) {
  await notify(env, staffIds, 'Your pay details changed', `${summary}\n\nMessage from ${ctx.user.full_name} (Management): ${message}`, '#/wallet');
}
const nairaText = (n) => Number(n).toLocaleString('en-NG', { maximumFractionDigits: 2 });

// A fixed salary may not be below the minimum Management set (₦80,000 a month by default).
export async function checkFixedSalary(env, payType, amount, currency) {
  if (payType !== 'fixed' || amount === null) return;
  const min = Number((await getSettings(env)).min_fixed_salary_kobo ?? 8000000);
  if (!min) return;
  let kobo = Math.round(amount * 100);
  if (currency !== 'NGN') {
    const rate = (await currentRates(env)).rates[currency];
    if (!rate) throw bad(`Enter today's ${currency} rate under Currencies first, so the salary can be checked against the minimum.`);
    kobo = Math.round(amount * rate * 100);
  }
  if (kobo < min) throw bad(`A fixed salary must be at least ₦${(min / 100).toLocaleString('en-NG')} a month${currency !== 'NGN' ? ` (this is about ₦${Math.round(kobo / 100).toLocaleString('en-NG')})` : ''}. You can change the minimum in Settings.`);
}

// Monthly salary of a staff member, in any currency (paid in Naira).
export async function setSalary(request, env, ctx) {
  if (!SALARY_EDITORS.includes(ctx.user.role)) throw forbidden();
  const id = int(ctx.params.id, { min: 1 });
  const s = await env.DB.prepare('SELECT id, role, salary_amount, salary_currency, pay_type FROM staff WHERE id = ?').bind(id).first();
  if (!s) throw notFound();
  if (s.role === 'super_admin' && ctx.user.role !== 'super_admin') throw forbidden('Only the Super Admin can set this salary.');
  const b = await readJson(request);
  const currency = currencyCode(b.currency);
  let amount = null;
  if (b.amount !== null && b.amount !== '' && b.amount !== undefined) {
    amount = Math.round(Number(String(b.amount).replace(/[,\s]/g, '')) * 100) / 100;
    if (!isFinite(amount) || amount <= 0 || amount > 1_000_000_000) throw bad('Salary is invalid.');
  }
  const payType = b.pay_type === undefined ? s.pay_type || 'fixed' : b.pay_type;
  if (!['fixed', 'performance'].includes(payType)) throw bad('Pay type must be fixed salary or performance-based.');
  await checkFixedSalary(env, payType, amount, currency);
  const message = payMessage(b);
  const parts = [];
  if (payType !== (s.pay_type || 'fixed')) parts.push(`Your pay type is now ${payType === 'fixed' ? 'fixed salary' : 'performance-based'}.`);
  if (amount !== s.salary_amount || currency !== s.salary_currency) parts.push(amount === null ? 'Your monthly salary was removed.' : `Your monthly salary is now ${currency} ${nairaText(amount)}.`);
  if (!parts.length) throw bad('Nothing changed.');
  await env.DB.batch([
    env.DB.prepare('UPDATE staff SET salary_amount = ?, salary_currency = ?, pay_type = ? WHERE id = ?').bind(amount, currency, payType, id),
    auditStmt(env, ctx, 'staff.salary', 'staff', id, { from: { amount: s.salary_amount, currency: s.salary_currency, pay_type: s.pay_type }, to: { amount, currency, pay_type: payType } }),
  ]);
  await payNotice(env, ctx, [id], parts.join(' '), message);
  return json({ ok: true, salary_amount: amount, salary_currency: currency, pay_type: payType });
}

// Everyone's salary with today's Naira value (the Super Admin's own salary is shown only to the Super Admin).
export async function listSalaries(request, env, ctx) {
  if (!SALARY_EDITORS.includes(ctx.user.role)) throw forbidden();
  const { results } = await env.DB.prepare(
    `SELECT s.id, s.staff_no, s.full_name, s.role, s.position_title, s.salary_amount, s.salary_currency, s.pay_type, s.can_pick_currency, s.view_currency, s.currency_chosen, d.name AS department_name
     FROM staff s LEFT JOIN departments d ON d.id = s.department_id
     WHERE s.status != 'exited' ${ctx.user.role === 'super_admin' ? '' : "AND s.role != 'super_admin'"} ORDER BY s.full_name LIMIT 1000`
  ).all();
  return json({ items: results, ...(await fxForClient(env)), policy: await getPolicy(env), can_edit_rates: RATE_EDITORS.includes(ctx.user.role), can_set_policy: POLICY_EDITORS.includes(ctx.user.role) });
}
