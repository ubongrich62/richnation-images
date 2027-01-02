// Airtime and data from the Wallet, bought through VTpass (vtpass.com).
// The money leaves the Wallet in the same step as the purchase is recorded (so a balance can never be spent
// twice). If VTpass says it failed, the money goes straight back. If VTpass is still working on it, the
// 5-minute schedule asks again until it is delivered or failed.
// The VTpass keys are entered once by the Owner in the Management app and kept encrypted in the database
// (the same protection as authenticator keys). They are never shown again.
import { json, readJson, str, oneOf, bad, forbidden, audit, notify, getSettings, balanceOf, koboToNaira, lagosNow, encryptText, decryptText, randomId } from '../lib.js';
import { requirePin } from './security.js';
import { approverIds, canApproveMoney } from './approvals.js';
import { collectRepayment } from './loans.js';

export const NETWORKS = { mtn: 'MTN', airtel: 'Airtel', glo: 'Glo', '9mobile': '9mobile' };
const AIRTIME_ID = { mtn: 'mtn', airtel: 'airtel', glo: 'glo', '9mobile': 'etisalat' };
const DATA_ID = { mtn: 'mtn-data', airtel: 'airtel-data', glo: 'glo-data', '9mobile': 'etisalat-data' };
const MIN_NAIRA = 50, MAX_NAIRA = 50000;
const MANAGERS = ['super_admin', 'admin'];
const VIEWERS = ['super_admin', 'admin', 'finance'];

// ---------- VTpass ----------
async function vtConfig(env, s) {
  const test = env.DEV_AUTH_BYPASS === 'true' && env.VTPASS_API_URL;
  if (env.VTPASS_API_KEY && env.VTPASS_SECRET_KEY) {
    return { api: env.VTPASS_API_KEY, pub: env.VTPASS_PUBLIC_KEY || '', sec: env.VTPASS_SECRET_KEY, base: test ? env.VTPASS_API_URL : 'https://vtpass.com/api' };
  }
  if (!s.vtpass_keys) return null;
  let k;
  try { k = JSON.parse(await decryptText(env, s.vtpass_keys)); } catch { return null; }
  const base = test ? env.VTPASS_API_URL : s.vtpass_sandbox === '1' ? 'https://sandbox.vtpass.com/api' : 'https://vtpass.com/api';
  return { api: k.api, pub: k.pub, sec: k.sec, base };
}

async function vtpass(cfg, path, body) {
  const headers = { 'api-key': cfg.api, accept: 'application/json' };
  if (body) { headers['secret-key'] = cfg.sec; headers['content-type'] = 'application/json'; } else headers['public-key'] = cfg.pub;
  const res = await fetch(cfg.base + path, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(25000) });
  const text = await res.text();
  let j = null;
  try { j = JSON.parse(text); } catch { /* not JSON */ }
  if (!j) throw Object.assign(new Error('VTpass did not answer clearly.'), { unclear: true });
  return j;
}

// VTpass's answer → delivered | failed | pending.
function outcome(j) {
  const st = String(j?.content?.transactions?.status || '').toLowerCase();
  const code = String(j?.code ?? '');
  if (st === 'delivered' || st === 'successful') return 'delivered';
  if (st === 'failed' || st === 'reversed') return 'failed';
  if (code === '000' || code === '099' || st === 'pending' || st === 'initiated') return 'pending';
  return 'failed';
}
function failReason(j) {
  const code = String(j?.code ?? '');
  if (code === '018') return 'low_balance';
  return String(j?.response_description || j?.content?.errors || 'Not completed').slice(0, 150);
}

// VTpass's reference: Lagos date and time (YYYYMMDDHHmm) first, then random letters.
function requestId() {
  const t = lagosNow().toISOString();
  return t.slice(0, 4) + t.slice(5, 7) + t.slice(8, 10) + t.slice(11, 13) + t.slice(14, 16) + randomId(10).replace(/[^a-zA-Z0-9]/g, 'x');
}

function phoneOf(v) {
  let p = String(v || '').replace(/[\s()-]/g, '');
  if (/^\+?234\d{10}$/.test(p)) p = '0' + p.replace(/^\+?234/, '');
  if (!/^0[789]\d{9}$/.test(p)) throw bad('Enter a Nigerian phone number with 11 digits, for example 08031234567.');
  return p;
}

const todaySpent = async (env, staffId) => (await env.DB.prepare(
  "SELECT COALESCE(SUM(amount_kobo),0) AS s FROM airtime WHERE staff_id = ? AND status != 'refunded' AND date(created_at, '+1 hour') = date('now', '+1 hour')"
).bind(staffId).first()).s;

// Put the money back (once) and mark the purchase refunded.
async function refund(env, a, why) {
  const r = await env.DB.batch([
    env.DB.prepare("UPDATE airtime SET status = 'refunded', note = ?, updated_at = datetime('now') WHERE id = ? AND status IN ('sending','pending')").bind(why, a.id),
    env.DB.prepare(`INSERT INTO ledger (staff_id, amount_kobo, kind, description, ref_type, ref_id)
      SELECT ?, ?, 'airtime_refund', ?, 'airtime', ? WHERE changes() = 1`).bind(a.staff_id, a.amount_kobo, `Refund: ${a.kind === 'data' ? 'data' : 'airtime'} for ${a.phone} did not go through`, a.id),
  ]);
  return r[0].meta.changes === 1;
}
async function delivered(env, a, ref) {
  await env.DB.prepare("UPDATE airtime SET status = 'delivered', provider_ref = COALESCE(?, provider_ref), note = '', updated_at = datetime('now') WHERE id = ? AND status IN ('sending','pending')").bind(ref || null, a.id).run();
}

async function settle(env, a, j) {
  const o = outcome(j);
  const ref = j?.content?.transactions?.transactionId ? String(j.content.transactions.transactionId) : null;
  if (o === 'delivered') { await delivered(env, a, ref); return 'delivered'; }
  if (o === 'pending') { await env.DB.prepare("UPDATE airtime SET status = 'pending', provider_ref = COALESCE(?, provider_ref), updated_at = datetime('now') WHERE id = ? AND status IN ('sending','pending')").bind(ref, a.id).run(); return 'pending'; }
  const why = failReason(j);
  if (await refund(env, a, why === 'low_balance' ? 'The airtime service is being topped up. Your money is back in your Wallet.' : 'It did not go through. Your money is back in your Wallet.')) {
    await notify(env, a.staff_id, 'Airtime did not go through', `Your ${a.kind} for ${a.phone} (${koboToNaira(a.amount_kobo)}) did not go through. The money is back in your Wallet.`, '#/wallet');
    if (why === 'low_balance') await notify(env, await ownersAndAdmins(env), 'Top up VTpass', 'A staff airtime purchase failed because the VTpass balance is too low. Please top up your VTpass wallet.', '#/admin/airtime');
  }
  return 'refunded';
}

async function ownersAndAdmins(env) {
  const { results } = await env.DB.prepare("SELECT id FROM staff WHERE role IN ('super_admin','admin') AND status = 'active'").all();
  return results.map((r) => r.id);
}

// ---------- staff ----------
// GET /api/airtime
export async function airtimeHome(request, env, ctx) {
  const s = await getSettings(env);
  const cfg = await vtConfig(env, s);
  const daily = Number(s.airtime_daily_kobo) || 0;
  const { results } = await env.DB.prepare('SELECT id, kind, network, phone, amount_kobo, plan_name, status, note, created_at FROM airtime WHERE staff_id = ? ORDER BY id DESC LIMIT 20').bind(ctx.user.id).all();
  const spent = await todaySpent(env, ctx.user.id);
  return json({
    enabled: s.airtime_enabled === '1' && !!cfg,
    networks: NETWORKS,
    balance_kobo: await balanceOf(env, ctx.user.id),
    daily_kobo: daily,
    left_today_kobo: daily ? Math.max(0, daily - spent) : null,
    min_kobo: MIN_NAIRA * 100, max_kobo: MAX_NAIRA * 100,
    my_phone: ctx.user.phone || '',
    items: results,
  });
}

// GET /api/airtime/plans?network=mtn — the data bundles VTpass sells for a network.
export async function dataPlans(request, env, ctx) {
  const network = oneOf(new URL(request.url).searchParams.get('network'), Object.keys(NETWORKS), 'Network');
  const s = await getSettings(env);
  const cfg = await vtConfig(env, s);
  if (s.airtime_enabled !== '1' || !cfg) throw bad('Airtime and data are not switched on yet.');
  const j = await vtpass(cfg, '/service-variations?serviceID=' + DATA_ID[network]).catch(() => null);
  const list = j?.content?.variations || j?.content?.varations || [];
  const plans = list
    .map((v) => ({ code: String(v.variation_code), name: String(v.name).slice(0, 120), amount_kobo: Math.round(Number(v.variation_amount) * 100) }))
    .filter((p) => p.code && p.amount_kobo >= MIN_NAIRA * 100 && p.amount_kobo <= MAX_NAIRA * 100)
    .sort((a, b) => a.amount_kobo - b.amount_kobo);
  if (!plans.length) throw bad('Could not load data bundles right now. Please try again in a minute.');
  return json({ plans });
}

// POST /api/airtime/buy  { kind: airtime|data, network, phone, amount (naira, airtime) | plan (code, data) }
export async function buyAirtime(request, env, ctx) {
  const u = ctx.user;
  if (u.status === 'restricted') throw forbidden('Your wallet is frozen while management reviews your case.');
  const s = await getSettings(env);
  const cfg = await vtConfig(env, s);
  if (s.airtime_enabled !== '1' || !cfg) throw bad('Airtime and data are not switched on yet.');
  await requirePin(env, ctx, request);
  const b = await readJson(request);
  const kind = oneOf(b.kind, ['airtime', 'data'], 'Type');
  const network = oneOf(b.network, Object.keys(NETWORKS), 'Network');
  const phone = phoneOf(b.phone);
  let amount, plan = null;
  if (kind === 'airtime') {
    const n = Number(String(b.amount ?? '').replace(/[,\s₦]/g, ''));
    if (!Number.isInteger(n) || n < MIN_NAIRA || n > MAX_NAIRA) throw bad(`Enter an amount from ₦${MIN_NAIRA} to ₦${MAX_NAIRA.toLocaleString('en-GB')}, in whole Naira.`);
    amount = n * 100;
  } else {
    // The price always comes from VTpass, never from the phone.
    const code = str(b.plan, { min: 2, max: 80, name: 'Data bundle' });
    const j = await vtpass(cfg, '/service-variations?serviceID=' + DATA_ID[network]).catch(() => null);
    const v = (j?.content?.variations || j?.content?.varations || []).find((x) => String(x.variation_code) === code);
    if (!v) throw bad('That data bundle is no longer available. Please pick another.');
    plan = { code, name: String(v.name).slice(0, 120) };
    amount = Math.round(Number(v.variation_amount) * 100);
    if (!(amount >= MIN_NAIRA * 100 && amount <= MAX_NAIRA * 100)) throw bad('That data bundle cannot be bought here.');
  }
  await collectRepayment(env, u.id, 'wallet', u.id); // what is due on an advance or loan is paid back first
  const daily = Number(s.airtime_daily_kobo) || 0;
  if (daily && (await todaySpent(env, u.id)) + amount > daily) {
    throw bad(`You can buy up to ${koboToNaira(daily)} of airtime and data a day. You have ${koboToNaira(Math.max(0, daily - (await todaySpent(env, u.id))))} left today.`);
  }
  const rid = requestId();
  const label = kind === 'data' ? `${NETWORKS[network]} data ${plan.name}` : `${NETWORKS[network]} airtime`;
  // Atomic: recorded and paid for only if the Wallet has enough.
  const res = await env.DB.batch([
    env.DB.prepare(`INSERT INTO airtime (staff_id, kind, network, phone, amount_kobo, plan_code, plan_name, request_id)
      SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COALESCE(SUM(amount_kobo),0) FROM ledger WHERE staff_id = ? AND account = 'wallet') >= ?`)
      .bind(u.id, kind, network, phone, amount, plan?.code || null, plan?.name || null, rid, u.id, amount),
    env.DB.prepare(`INSERT INTO ledger (staff_id, amount_kobo, kind, description, ref_type, ref_id, created_by)
      SELECT ?, ?, 'airtime', ?, 'airtime', last_insert_rowid(), ? WHERE changes() = 1`).bind(u.id, -amount, `${label} for ${phone}`, u.id),
  ]);
  if (res[0].meta.changes !== 1) throw bad(`Your Wallet does not have enough. This costs ${koboToNaira(amount)}.`);
  const a = { id: res[0].meta.last_row_id, staff_id: u.id, kind, phone, amount_kobo: amount };
  await audit(env, ctx, 'airtime.buy', 'airtime', a.id, { kind, network, amount });
  const body = kind === 'airtime'
    ? { request_id: rid, serviceID: AIRTIME_ID[network], amount: amount / 100, phone }
    : { request_id: rid, serviceID: DATA_ID[network], billersCode: phone, variation_code: plan.code, amount: amount / 100, phone };
  let status;
  try { status = await settle(env, a, await vtpass(cfg, '/pay', body)); }
  catch (e) {
    // No clear answer (timeout, network): never refund blindly, VTpass may have sent it. Ask again later.
    await env.DB.prepare("UPDATE airtime SET status = 'pending', updated_at = datetime('now') WHERE id = ? AND status = 'sending'").bind(a.id).run();
    status = 'pending';
  }
  const msg = {
    delivered: `${label} for ${phone} was sent.`,
    pending: `${label} for ${phone} is on its way. If it does not arrive, the money comes back to your Wallet by itself.`,
    refunded: 'It did not go through, so your money is back in your Wallet. Please try again later.',
  }[status];
  return json({ ok: status !== 'refunded', status, id: a.id, message: msg });
}

// Every 5 minutes: ask VTpass about purchases that are still on their way. After 2 days with no answer,
// the case is left for Management (shown on the Airtime page).
export async function airtimeSweep(env) {
  const { results } = await env.DB.prepare("SELECT * FROM airtime WHERE status IN ('pending','sending') AND created_at < datetime('now','-1 minute') AND created_at > datetime('now','-2 days') ORDER BY id LIMIT 20").all();
  if (!results.length) return 0;
  const cfg = await vtConfig(env, await getSettings(env));
  if (!cfg) return 0;
  for (const a of results) {
    try {
      const j = await vtpass(cfg, '/requery', { request_id: a.request_id });
      // VTpass has no record of it: it never arrived there, so nothing was sent.
      if (String(j?.code) === '015' || /invalid request ?id|not found/i.test(String(j?.response_description || ''))) { await settle(env, a, { code: '016', content: { transactions: { status: 'failed' } } }); continue; }
      await settle(env, a, j);
    } catch (e) { console.log('airtime check failed', a.id, e?.message); }
  }
  return results.length;
}

// ---------- management ----------
const canView = (ctx) => VIEWERS.includes(ctx.user.role) || ctx.user.can_approve_money;

// GET /api/admin/airtime
export async function adminAirtime(request, env, ctx) {
  if (!canView(ctx) && !(await canApproveMoney(env, ctx.user))) throw forbidden('Only Management can see airtime purchases.');
  const s = await getSettings(env);
  const cfg = await vtConfig(env, s);
  const { results } = await env.DB.prepare(`SELECT a.id, a.kind, a.network, a.phone, a.amount_kobo, a.plan_name, a.status, a.note, a.request_id, a.created_at,
      s.full_name, s.staff_no FROM airtime a JOIN staff s ON s.id = a.staff_id ORDER BY a.id DESC LIMIT 200`).all();
  const month = (await env.DB.prepare("SELECT COALESCE(SUM(amount_kobo),0) AS s, COUNT(*) AS n FROM airtime WHERE status = 'delivered' AND strftime('%Y-%m', created_at, '+1 hour') = strftime('%Y-%m', 'now', '+1 hour')").first());
  let vt_balance_kobo = null;
  if (cfg && MANAGERS.includes(ctx.user.role)) {
    const j = await vtpass(cfg, '/balance').catch(() => null);
    const bal = Number(j?.contents?.balance ?? j?.content?.balance);
    if (isFinite(bal)) vt_balance_kobo = Math.round(bal * 100);
  }
  return json({
    items: results,
    connected: !!cfg,
    keys_from: env.VTPASS_API_KEY ? 'server' : s.vtpass_keys ? 'app' : null,
    sandbox: s.vtpass_sandbox === '1',
    enabled: s.airtime_enabled === '1',
    daily_kobo: Number(s.airtime_daily_kobo) || 0,
    month_kobo: month.s, month_count: month.n,
    vt_balance_kobo,
    can_manage: MANAGERS.includes(ctx.user.role),
    can_connect: ctx.user.role === 'super_admin',
  });
}

// PUT /api/admin/airtime/settings { enabled, daily (naira, 0 = no limit) }
export async function saveAirtimeSettings(request, env, ctx) {
  if (!MANAGERS.includes(ctx.user.role)) throw forbidden('Only the Owner and Admin can change airtime settings.');
  const b = await readJson(request);
  const daily = Number(String(b.daily ?? '').replace(/[,\s₦]/g, ''));
  if (!Number.isInteger(daily) || daily < 0 || daily > 1000000) throw bad('The daily limit must be a whole number of Naira (0 means no limit).');
  const on = b.enabled ? '1' : '0';
  if (on === '1' && !(await vtConfig(env, await getSettings(env)))) throw bad('Connect VTpass first.');
  await env.DB.batch([
    env.DB.prepare("INSERT INTO settings (key, value) VALUES ('airtime_enabled', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(on),
    env.DB.prepare("INSERT INTO settings (key, value) VALUES ('airtime_daily_kobo', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(String(daily * 100)),
  ]);
  await audit(env, ctx, 'airtime.settings', 'settings', null, { enabled: on, daily });
  return json({ ok: true });
}

// PUT /api/admin/airtime/keys { api_key, public_key, secret_key, sandbox } — Owner only, with the PIN.
// DELETE /api/admin/airtime/keys — disconnect.
export async function saveVtpassKeys(request, env, ctx) {
  if (ctx.user.role !== 'super_admin') throw forbidden('Only the Owner can connect VTpass.');
  await requirePin(env, ctx, request);
  const b = await readJson(request);
  const k = {
    api: str(b.api_key, { min: 10, max: 200, name: 'API key' }),
    pub: str(b.public_key, { min: 10, max: 200, name: 'Public key' }),
    sec: str(b.secret_key, { min: 10, max: 200, name: 'Secret key' }),
  };
  if (!/^PK_/i.test(k.pub)) throw bad('The public key starts with PK_. Check you pasted the right one.');
  if (!/^SK_/i.test(k.sec)) throw bad('The secret key starts with SK_. Check you pasted the right one.');
  const sandbox = b.sandbox ? '1' : '0';
  // Check the keys work before keeping them.
  const test = env.DEV_AUTH_BYPASS === 'true' && env.VTPASS_API_URL;
  const base = test ? env.VTPASS_API_URL : sandbox === '1' ? 'https://sandbox.vtpass.com/api' : 'https://vtpass.com/api';
  const j = await vtpass({ ...k, base }, '/balance').catch(() => null);
  const bal = Number(j?.contents?.balance ?? j?.content?.balance);
  if (!isFinite(bal)) throw bad('VTpass did not accept these keys. Check them on your VTpass profile (API Keys tab) and try again.');
  await env.DB.batch([
    env.DB.prepare("INSERT INTO settings (key, value) VALUES ('vtpass_keys', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(await encryptText(env, JSON.stringify(k))),
    env.DB.prepare("INSERT INTO settings (key, value) VALUES ('vtpass_sandbox', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(sandbox),
  ]);
  await audit(env, ctx, 'airtime.connect', 'settings', null, { sandbox });
  return json({ ok: true, balance_kobo: Math.round(bal * 100) });
}
export async function removeVtpassKeys(request, env, ctx) {
  if (ctx.user.role !== 'super_admin') throw forbidden('Only the Owner can disconnect VTpass.');
  await requirePin(env, ctx, request);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM settings WHERE key IN ('vtpass_keys','vtpass_sandbox')"),
    env.DB.prepare("INSERT INTO settings (key, value) VALUES ('airtime_enabled', '0') ON CONFLICT(key) DO UPDATE SET value = excluded.value"),
  ]);
  await audit(env, ctx, 'airtime.disconnect', 'settings', null, {});
  return json({ ok: true });
}

// POST /api/admin/airtime/:id/check — ask VTpass now about one purchase.
export async function checkAirtime(request, env, ctx) {
  if (!MANAGERS.includes(ctx.user.role) && !(await canApproveMoney(env, ctx.user))) throw forbidden('Only Management can do this.');
  const a = await env.DB.prepare('SELECT * FROM airtime WHERE id = ?').bind(Number(ctx.params.id) || 0).first();
  if (!a) throw bad('Purchase not found.');
  if (!['pending', 'sending'].includes(a.status)) return json({ ok: true, status: a.status });
  const cfg = await vtConfig(env, await getSettings(env));
  if (!cfg) throw bad('VTpass is not connected.');
  const status = await settle(env, a, await vtpass(cfg, '/requery', { request_id: a.request_id }));
  return json({ ok: true, status });
}
