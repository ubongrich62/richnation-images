// Staff of the month. The portal suggests the strongest people from their performance score (reports, tasks,
// attendance and KPI targets); Management choose one, write why, and may add a bonus (through normal payment approval).
import { json, readJson, str, int, bad, forbidden, notFound, need, can, lagosToday, nairaToKobo, audit, notify } from '../lib.js';
import { computePerformance } from './people.js';
import { enterWorkPayment } from './wallet.js';

const monthName = (m) => new Date(m + '-15T12:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const prevMonth = (m) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo - 2, 1)).toISOString().slice(0, 7); };
const checkMonth = (m) => { if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(m))) throw bad('Choose a month.'); return m; };

// Everyone can see the winners (newest first) and the current one for the dashboard.
export async function listAwards(request, env, ctx) {
  const { results } = await env.DB.prepare(`SELECT a.id, a.month, a.citation, a.score, a.created_at, s.id AS staff_id, s.full_name, s.position_title, s.photo_file_id, d.name AS department_name
    FROM staff_awards a JOIN staff s ON s.id = a.staff_id LEFT JOIN departments d ON d.id = s.department_id ORDER BY a.month DESC LIMIT 24`).all();
  for (const r of results) r.month_name = monthName(r.month);
  // Shown on the dashboard for the month after the award (and a few days into the next).
  const latest = results[0] && results[0].month >= prevMonth(prevMonth(lagosToday().slice(0, 7))) && results[0].created_at >= new Date(Date.now() - 40 * 864e5).toISOString().slice(0, 10) ? results[0] : null;
  return json({ items: results, latest, me: ctx.user.id });
}

// Management: the suggested people for a month.
export async function awardCandidates(request, env, ctx) {
  need(ctx.user, 'announce');
  const month = checkMonth(ctx.query.get('month') || prevMonth(lagosToday().slice(0, 7)));
  if (month > lagosToday().slice(0, 7)) throw bad('That month has not started yet.');
  const award = await env.DB.prepare(`SELECT a.*, s.full_name, b.full_name AS chosen_by_name FROM staff_awards a JOIN staff s ON s.id = a.staff_id LEFT JOIN staff b ON b.id = a.chosen_by WHERE a.month = ?`).bind(month).first();
  // A quick first sort (reports and days worked) keeps the full score to the 25 most active people.
  const { results: pool } = await env.DB.prepare(`SELECT s.id, s.full_name, s.staff_no, s.position_title, s.photo_file_id, d.name AS department_name,
      (SELECT COUNT(*) FROM reports r WHERE r.staff_id = s.id AND r.status = 'approved' AND substr(r.period, 1, 7) = ?) +
      (SELECT COUNT(*) FROM attendance t WHERE t.staff_id = s.id AND substr(t.day, 1, 7) = ?) AS activity
    FROM staff s LEFT JOIN departments d ON d.id = s.department_id
    WHERE s.status = 'active' AND s.role NOT IN ('super_admin') AND s.id != ? ORDER BY activity DESC, s.full_name LIMIT 25`).bind(month, month, ctx.user.id).all();
  const scored = [];
  for (const p of pool) {
    const perf = await computePerformance(env, p.id, month);
    if (perf) scored.push({ ...p, score: perf.score, grade: perf.grade, parts: perf.parts });
  }
  scored.sort((a, b) => b.score - a.score);
  return json({ month, month_name: monthName(month), award, candidates: scored.slice(0, 8), can_pay: can(ctx.user, 'createPayments') });
}

export async function giveAward(request, env, ctx) {
  need(ctx.user, 'announce');
  const b = await readJson(request);
  const month = checkMonth(b.month);
  const now = lagosToday().slice(0, 7);
  if (month > now || month < prevMonth(prevMonth(now))) throw bad('Choose this month or one of the last two months.');
  const sid = int(b.staff_id, { min: 1, name: 'Staff member' });
  if (sid === ctx.user.id) throw forbidden('You cannot choose yourself.');
  const s = await env.DB.prepare("SELECT id, full_name, status FROM staff WHERE id = ? AND status = 'active'").bind(sid).first();
  if (!s) throw bad('Choose a current staff member.');
  const citation = str(b.citation, { min: 20, max: 600, name: 'Why they were chosen' });
  const bonus = b.bonus ? nairaToKobo(b.bonus, 'Bonus') : 0;
  if (bonus && !can(ctx.user, 'createPayments')) throw forbidden('Only Finance or an admin can add a bonus.');
  const perf = await computePerformance(env, sid, month);
  const r = await env.DB.prepare('INSERT OR IGNORE INTO staff_awards (month, staff_id, citation, score, bonus_kobo, chosen_by) VALUES (?,?,?,?,?,?)')
    .bind(month, sid, citation, perf?.score ?? null, bonus, ctx.user.id).run();
  if (r.meta.changes !== 1) throw bad(`Staff of the month for ${monthName(month)} has already been chosen.`);
  const id = r.meta.last_row_id;
  if (bonus) {
    const pid = await enterWorkPayment(env, ctx, sid, bonus, 'bonus', monthName(month), `Staff of the month, ${monthName(month)}`, 'award:' + id);
    await env.DB.prepare('UPDATE staff_awards SET payment_id = ? WHERE id = ?').bind(pid, id).run();
  }
  await audit(env, ctx, 'award.give', 'staff', sid, { month, bonus });
  await notify(env, [sid], `You are Staff of the month! 🏆`, `Congratulations! You are RichNation's Staff of the month for ${monthName(month)}. ${citation}`, '#/awards');
  const { results: everyone } = await env.DB.prepare("SELECT id FROM staff WHERE status IN ('active','restricted') AND id NOT IN (?, ?)").bind(sid, ctx.user.id).all();
  await notify(env, everyone.map((x) => x.id), `Staff of the month: ${s.full_name}`, `${s.full_name} is Staff of the month for ${monthName(month)}. ${citation}`, '#/awards');
  return json({ ok: true, id });
}

// A mistake can be undone the same month, as long as no bonus was added.
export async function removeAward(request, env, ctx) {
  need(ctx.user, 'announce');
  const a = await env.DB.prepare('SELECT * FROM staff_awards WHERE id = ?').bind(int(ctx.params.id, { min: 1 })).first();
  if (!a) throw notFound();
  if (a.bonus_kobo) throw bad('This award came with a bonus, so it cannot be removed. Decline the bonus payment instead if it is still waiting.');
  await env.DB.prepare('DELETE FROM staff_awards WHERE id = ?').bind(a.id).run();
  await audit(env, ctx, 'award.remove', 'staff', a.staff_id, a.month);
  return json({ ok: true });
}
