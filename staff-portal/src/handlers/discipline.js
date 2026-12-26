// Rulebook, strikes (3 = management takeover), appeals, cases and official letters.
import {
  json, readJson, str, int, oneOf, bad, forbidden, notFound, need, can, auditStmt, audit, notify,
  getSettings, addDays, lagosToday, staffIdsWithRoles,
} from '../lib.js';

export async function listRules(request, env) {
  const { results } = await env.DB.prepare('SELECT id, code, title, description, category, active FROM rules ORDER BY code').all();
  return json({ items: results });
}

export async function saveRule(request, env, ctx) {
  need(ctx.user, 'issueStrikes');
  const b = await readJson(request);
  const id = int(b.id, { min: 1, optional: true });
  const code = str(b.code, { min: 2, max: 10, name: 'Code' }).toUpperCase();
  const title = str(b.title, { min: 3, max: 120, name: 'Title' });
  const description = str(b.description, { min: 10, max: 2000, name: 'Description' });
  const category = str(b.category || 'General', { max: 50 });
  const active = b.active === false ? 0 : 1;
  if (id) await env.DB.prepare('UPDATE rules SET code=?, title=?, description=?, category=?, active=? WHERE id=?').bind(code, title, description, category, active, id).run();
  else await env.DB.prepare('INSERT INTO rules (code, title, description, category, active) VALUES (?,?,?,?,?)').bind(code, title, description, category, active).run();
  await audit(env, ctx, id ? 'rule.update' : 'rule.create', 'rule', id, `${code} ${title}`);
  return listRules(request, env);
}

async function activeStrikeCount(env, staffId) {
  const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM strikes WHERE staff_id = ? AND status IN ('active','appealed')").bind(staffId).first();
  return r.n;
}

export async function myStrikes(request, env, ctx) {
  const { results } = await env.DB.prepare(
    `SELECT k.*, s.full_name AS issued_by_name FROM strikes k JOIN staff s ON s.id = k.issued_by WHERE k.staff_id = ? ORDER BY k.id DESC`
  ).bind(ctx.user.id).all();
  const settings = await getSettings(env);
  return json({ items: results, limit: Number(settings.strike_limit), active: results.filter((k) => ['active', 'appealed'].includes(k.status)).length });
}

export async function issueStrike(request, env, ctx) {
  need(ctx.user, 'issueStrikes');
  const b = await readJson(request);
  const staffId = int(b.staff_id, { min: 1, name: 'Staff' });
  if (staffId === ctx.user.id) throw forbidden('You cannot give yourself a strike.');
  const s = await env.DB.prepare('SELECT id, full_name, role, status FROM staff WHERE id = ?').bind(staffId).first();
  if (!s || s.status === 'exited') throw notFound('Staff not found.');
  if (s.role === 'super_admin') throw forbidden('The Super Admin cannot receive strikes.');
  if (['admin', 'hr'].includes(s.role) && ctx.user.role !== 'super_admin') throw forbidden('Only the Super Admin can give a strike to management.');
  const rule = await env.DB.prepare('SELECT * FROM rules WHERE id = ? AND active = 1').bind(int(b.rule_id, { min: 1, name: 'Rule' })).first();
  if (!rule) throw bad('Choose a rule from the rulebook.');
  const details = str(b.details, { min: 10, max: 2000, name: 'Details' });
  const evidence = int(b.evidence_file_id, { min: 1, optional: true });
  const settings = await getSettings(env);
  const expires = addDays(lagosToday(), Number(settings.strike_expiry_days) || 90);
  const r = await env.DB.prepare(
    'INSERT INTO strikes (staff_id, rule_id, rule_text, details, evidence_file_id, issued_by, expires_at) VALUES (?,?,?,?,?,?,?)'
  ).bind(staffId, rule.id, `${rule.code} — ${rule.title}`, details, evidence, ctx.user.id, expires).run();
  const strikeId = r.meta.last_row_id;
  const count = await activeStrikeCount(env, staffId);
  const limit = Number(settings.strike_limit) || 3;
  await audit(env, ctx, 'strike.issue', 'strike', strikeId, { staff: staffId, rule: rule.code, count });

  const label = count === 1 ? 'Strike 1 — Written warning' : count === 2 ? 'Strike 2 — Final warning' : `Strike ${count}`;
  await notify(env, staffId, label, `Rule broken: ${rule.code} — ${rule.title}. ${details} You may appeal within 72 hours.`, '#/strikes');

  if (count >= limit) {
    const open = await env.DB.prepare("SELECT id FROM cases WHERE staff_id = ? AND status = 'open'").bind(staffId).first();
    const stmts = [env.DB.prepare("UPDATE staff SET status = 'restricted' WHERE id = ? AND status = 'active'").bind(staffId)];
    if (!open) stmts.push(env.DB.prepare('INSERT INTO cases (staff_id, notes) VALUES (?, ?)').bind(staffId, `Opened automatically: ${count} active strikes.`));
    stmts.push(auditStmt(env, ctx, 'staff.restricted', 'staff', staffId, `${count} strikes — management takeover`));
    await env.DB.batch(stmts);
    await notify(env, staffId, 'Account restricted — management takeover', 'You have reached 3 strikes. Your wallet is frozen and management will decide your case.', '#/strikes');
    await notify(env, await staffIdsWithRoles(env, ['super_admin', 'admin']), '3-strike case opened', `${s.full_name} has reached ${count} strikes. Management decision needed.`, '#/admin/discipline');
  }
  return json({ ok: true, id: strikeId, active_strikes: count, restricted: count >= limit });
}

export async function appealStrike(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const k = await env.DB.prepare('SELECT * FROM strikes WHERE id = ? AND staff_id = ?').bind(id, ctx.user.id).first();
  if (!k) throw notFound();
  if (k.status !== 'active' || k.appeal_text) throw bad('This strike cannot be appealed (you can appeal once).');
  const issued = Date.parse(k.created_at.replace(' ', 'T') + 'Z');
  if (Date.now() - issued > 72 * 3600 * 1000) throw bad('The 72-hour appeal window has closed.');
  const b = await readJson(request);
  const text = str(b.text, { min: 20, max: 3000, name: 'Appeal' });
  await env.DB.batch([
    env.DB.prepare("UPDATE strikes SET status = 'appealed', appeal_text = ? WHERE id = ?").bind(text, id),
    auditStmt(env, ctx, 'strike.appeal', 'strike', id, ''),
  ]);
  await notify(env, await staffIdsWithRoles(env, ['super_admin', 'admin', 'hr']), 'Strike appeal', `${ctx.user.full_name} appealed a strike.`, '#/admin/discipline');
  return json({ ok: true });
}

export async function listStrikes(request, env, ctx) {
  need(ctx.user, 'issueStrikes');
  const status = ctx.query.get('status');
  const binds = [];
  let where = '1=1';
  if (status) { where = 'k.status = ?'; binds.push(status); }
  const { results } = await env.DB.prepare(
    `SELECT k.*, s.full_name, s.staff_no, i.full_name AS issued_by_name FROM strikes k JOIN staff s ON s.id = k.staff_id JOIN staff i ON i.id = k.issued_by
     WHERE ${where} ORDER BY k.status = 'appealed' DESC, k.id DESC LIMIT 300`
  ).bind(...binds).all();
  return json({ items: results });
}

export async function decideAppeal(request, env, ctx) {
  need(ctx.user, 'decideCases');
  const id = int(ctx.params.id, { min: 1 });
  const k = await env.DB.prepare('SELECT * FROM strikes WHERE id = ?').bind(id).first();
  if (!k || k.status !== 'appealed') throw bad('No appeal waiting for this strike.');
  if (k.issued_by === ctx.user.id && ctx.user.role !== 'super_admin') throw forbidden('Someone other than the issuer must decide this appeal.');
  if (k.staff_id === ctx.user.id) throw forbidden();
  const b = await readJson(request);
  const uphold = b.uphold === true;
  const note = str(b.note, { min: 5, max: 1000, name: 'Decision note' });
  await env.DB.batch([
    env.DB.prepare('UPDATE strikes SET status = ?, appeal_decision = ?, appeal_decided_by = ? WHERE id = ?').bind(uphold ? 'active' : 'cancelled', note, ctx.user.id, id),
    auditStmt(env, ctx, uphold ? 'strike.appeal_rejected' : 'strike.appeal_accepted', 'strike', id, note),
  ]);
  await notify(env, k.staff_id, uphold ? 'Appeal not successful' : 'Appeal successful — strike removed', note, '#/strikes');
  return json({ ok: true });
}

export async function cancelStrike(request, env, ctx) {
  need(ctx.user, 'decideCases');
  const id = int(ctx.params.id, { min: 1 });
  const b = await readJson(request);
  const note = str(b.note, { min: 5, max: 1000, name: 'Reason' });
  const k = await env.DB.prepare('SELECT * FROM strikes WHERE id = ?').bind(id).first();
  if (!k || !['active', 'appealed'].includes(k.status)) throw bad('This strike is not active.');
  await env.DB.batch([
    env.DB.prepare("UPDATE strikes SET status = 'cancelled', appeal_decision = COALESCE(appeal_decision, ?), appeal_decided_by = ? WHERE id = ?").bind(note, ctx.user.id, id),
    auditStmt(env, ctx, 'strike.cancel', 'strike', id, note),
  ]);
  await notify(env, k.staff_id, 'Strike removed', note, '#/strikes');
  return json({ ok: true });
}

export async function listCases(request, env, ctx) {
  need(ctx.user, 'issueStrikes');
  const { results } = await env.DB.prepare(
    `SELECT c.*, s.full_name, s.staff_no, s.status AS staff_status, d.full_name AS decided_by_name,
       (SELECT COUNT(*) FROM strikes k WHERE k.staff_id = c.staff_id AND k.status IN ('active','appealed')) AS active_strikes
     FROM cases c JOIN staff s ON s.id = c.staff_id LEFT JOIN staff d ON d.id = c.decided_by ORDER BY c.status = 'open' DESC, c.id DESC LIMIT 200`
  ).all();
  return json({ items: results });
}

export async function closeCase(request, env, ctx) {
  need(ctx.user, 'decideCases');
  const id = int(ctx.params.id, { min: 1 });
  const c = await env.DB.prepare("SELECT * FROM cases WHERE id = ? AND status = 'open'").bind(id).first();
  if (!c) throw notFound('Open case not found.');
  if (c.staff_id === ctx.user.id) throw forbidden();
  const b = await readJson(request);
  const outcome = oneOf(b.outcome, ['reinstated', 'suspended', 'deduction', 'terminated', 'other'], 'Outcome');
  const notes = str(b.notes, { min: 10, max: 3000, name: 'Decision notes' });
  const newStatus = { reinstated: 'active', deduction: 'active', other: 'active', suspended: 'suspended', terminated: 'exited' }[outcome];
  const stmts = [
    env.DB.prepare("UPDATE cases SET status = 'closed', outcome = ?, notes = notes || char(10) || ?, decided_by = ?, closed_at = datetime('now') WHERE id = ?").bind(outcome, notes, ctx.user.id, id),
    env.DB.prepare('UPDATE staff SET status = ? WHERE id = ?').bind(newStatus, c.staff_id),
    auditStmt(env, ctx, 'case.close', 'case', id, { outcome, staff: c.staff_id }),
  ];
  if (newStatus === 'active') {
    // Reinstated staff start fresh: current strikes are closed as part of the decision.
    stmts.push(env.DB.prepare("UPDATE strikes SET status = 'expired' WHERE staff_id = ? AND status IN ('active','appealed')").bind(c.staff_id));
  } else {
    stmts.push(env.DB.prepare('UPDATE staff SET sessions_valid_after = ? WHERE id = ?').bind(Math.floor(Date.now() / 1000), c.staff_id));
  }
  await env.DB.batch(stmts);
  if (newStatus === 'active') await notify(env, c.staff_id, 'Management decision', `Your case is closed (${outcome}). ${notes}`, '#/strikes');
  return json({ ok: true });
}

// ---------- letters ----------
const LETTER_KINDS = ['query', 'warning', 'final_warning', 'suspension', 'commendation', 'other'];

export async function issueLetter(request, env, ctx) {
  need(ctx.user, 'issueStrikes');
  const b = await readJson(request);
  const staffId = int(b.staff_id, { min: 1, name: 'Staff' });
  if (staffId === ctx.user.id) throw forbidden();
  const kind = oneOf(b.kind, LETTER_KINDS, 'Letter type');
  const subject = str(b.subject, { min: 3, max: 200, name: 'Subject' });
  const body = str(b.body, { min: 20, max: 10000, name: 'Letter' });
  const r = await env.DB.prepare('INSERT INTO letters (staff_id, kind, subject, body, issued_by) VALUES (?,?,?,?,?)').bind(staffId, kind, subject, body, ctx.user.id).run();
  await audit(env, ctx, 'letter.issue', 'letter', r.meta.last_row_id, { staff: staffId, kind });
  await notify(env, staffId, 'You have a new official letter', subject, '#/letters');
  return json({ ok: true, id: r.meta.last_row_id });
}

export async function myLetters(request, env, ctx) {
  const { results } = await env.DB.prepare(
    'SELECT l.*, s.full_name AS issued_by_name FROM letters l JOIN staff s ON s.id = l.issued_by WHERE l.staff_id = ? ORDER BY l.id DESC'
  ).bind(ctx.user.id).all();
  return json({ items: results });
}

export async function respondLetter(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const l = await env.DB.prepare('SELECT * FROM letters WHERE id = ? AND staff_id = ?').bind(id, ctx.user.id).first();
  if (!l) throw notFound();
  if (l.acknowledged_at) throw bad('You have already responded to this letter.');
  const b = await readJson(request);
  const response = str(b.response, { max: 5000, name: 'Response', min: l.kind === 'query' ? 20 : 0 });
  await env.DB.batch([
    env.DB.prepare("UPDATE letters SET response = ?, acknowledged_at = datetime('now') WHERE id = ?").bind(response, id),
    auditStmt(env, ctx, 'letter.respond', 'letter', id, ''),
  ]);
  await notify(env, l.issued_by, 'Letter response', `${ctx.user.full_name} responded to "${l.subject}".`, '#/admin/discipline');
  return json({ ok: true });
}

export async function listLetters(request, env, ctx) {
  need(ctx.user, 'issueStrikes');
  const { results } = await env.DB.prepare(
    'SELECT l.*, s.full_name, i.full_name AS issued_by_name FROM letters l JOIN staff s ON s.id = l.staff_id JOIN staff i ON i.id = l.issued_by ORDER BY l.id DESC LIMIT 200'
  ).all();
  return json({ items: results });
}
