// Staff voice: an anonymous suggestion box and short staff surveys.
// Suggestions are stored without the writer's id (only a name they choose to add) and with the day, not the time.
// Anonymous survey answers are stored without the person's id; a separate list only records who has answered.
import { json, readJson, str, int, oneOf, bad, forbidden, notFound, need, lagosToday, dateStr, audit, notify } from '../lib.js';

// The existing anonymous suggestion box. Categories stay as they were, so "Report wrongdoing" is still there.
export const CATS = ['Suggestion', 'Complaint', 'Report wrongdoing', 'Other'];
const STATUS = ['new', 'reviewed', 'actioned', 'declined'];
const MIN_SHOWN = 3; // results of an anonymous survey appear only once at least this many people have answered
const canReadBox = (u) => ['super_admin', 'admin'].includes(u.role); // as before: only the owner and admins read the box

// ---------- suggestion box ----------
export async function sendSuggestion(request, env, ctx) {
  const b = await readJson(request, 20_000);
  const category = oneOf(b.category || 'Suggestion', CATS, 'Type');
  const body = str(b.body, { min: 10, max: 5000, name: 'Your message' });
  const day = lagosToday();
  const r = await env.DB.batch([
    env.DB.prepare('INSERT INTO suggestion_limits (staff_id, day, n) VALUES (?, ?, 1) ON CONFLICT(staff_id, day) DO UPDATE SET n = n + 1 WHERE n < 5').bind(ctx.user.id, day),
    env.DB.prepare('INSERT INTO suggestions (category, body, signed_name, created_at) SELECT ?, ?, ?, ? WHERE changes() = 1').bind(category, body, b.sign ? ctx.user.full_name : null, day),
  ]);
  if (r[1].meta.changes !== 1) throw bad('You can send up to 5 messages a day. Please try again tomorrow.');
  // Deliberately NOT written to the audit log, to protect anonymity.
  const { results } = await env.DB.prepare("SELECT id FROM staff WHERE status = 'active' AND role IN ('super_admin','admin') AND id != ?").bind(ctx.user.id).all();
  await notify(env, results.map((x) => x.id), 'New message in the suggestion box', `${category}: ${body.slice(0, 100)}${body.length > 100 ? '…' : ''}`, '#/admin/suggestions');
  return json({ ok: true });
}

// Staff see the messages Management chose to answer in public.
export async function sharedSuggestions(request, env, ctx) {
  const { results } = await env.DB.prepare("SELECT id, category, body, signed_name, status, reply, created_at, replied_at FROM suggestions WHERE shared = 1 ORDER BY COALESCE(replied_at, created_at) DESC LIMIT 100").all();
  return json({ items: results });
}

export async function listSuggestions(request, env, ctx) {
  if (!canReadBox(ctx.user)) throw forbidden();
  const { results } = await env.DB.prepare('SELECT g.*, s.full_name AS replied_by_name FROM suggestions g LEFT JOIN staff s ON s.id = g.replied_by ORDER BY g.id DESC LIMIT 300').all();
  return json({ items: results, statuses: STATUS });
}

export async function replySuggestion(request, env, ctx) {
  if (!canReadBox(ctx.user)) throw forbidden();
  const g = await env.DB.prepare('SELECT * FROM suggestions WHERE id = ?').bind(int(ctx.params.id, { min: 1 })).first();
  if (!g) throw notFound();
  const b = await readJson(request);
  const status = oneOf(b.status || g.status, STATUS, 'Status');
  const reply = str(b.reply ?? g.reply, { max: 2000 });
  const shared = b.shared === undefined ? g.shared : b.shared ? 1 : 0;
  if (shared && reply.length < 5) throw bad('Write a reply before sharing it with staff.');
  await env.DB.prepare("UPDATE suggestions SET status = ?, reply = ?, shared = ?, replied_by = CASE WHEN ? != reply THEN ? ELSE replied_by END, replied_at = CASE WHEN ? != reply THEN datetime('now') ELSE replied_at END WHERE id = ?")
    .bind(status, reply, shared, reply, ctx.user.id, reply, g.id).run();
  await audit(env, ctx, 'suggestion.reply', 'suggestion', g.id, { status, shared });
  if (shared && !g.shared) {
    const { results } = await env.DB.prepare("SELECT id FROM staff WHERE status IN ('active','restricted') AND id != ?").bind(ctx.user.id).all();
    await notify(env, results.map((x) => x.id), 'Management answered a suggestion', `“${g.body.slice(0, 80)}${g.body.length > 80 ? '…' : ''}”: ${reply.slice(0, 120)}`, '#/suggestion');
  }
  return json({ ok: true });
}

// ---------- surveys ----------
function readQuestions(raw) {
  if (!Array.isArray(raw) || !raw.length) throw bad('Add at least one question.');
  if (raw.length > 20) throw bad('A survey can have up to 20 questions.');
  return raw.map((q, i) => {
    const type = oneOf(q.type, ['rating', 'choice', 'text'], 'Question type');
    const text = str(q.text, { min: 3, max: 300, name: `Question ${i + 1}` });
    const out = { id: 'q' + (i + 1), type, text, required: q.required !== false };
    if (type === 'choice') {
      const options = (Array.isArray(q.options) ? q.options : String(q.options || '').split('\n')).map((o) => String(o).trim()).filter(Boolean).slice(0, 10);
      if (options.length < 2) throw bad(`Question ${i + 1}: give at least two choices.`);
      out.options = options.map((o) => o.slice(0, 120));
    }
    return out;
  });
}
const audienceOk = (s, u) => !s.department_id || s.department_id === u.department_id;
const isOpen = (s) => s.status === 'open' && (!s.closes_on || s.closes_on >= lagosToday());

export async function mySurveys(request, env, ctx) {
  const { results } = await env.DB.prepare(`SELECT v.id, v.title, v.intro, v.anonymous, v.status, v.closes_on, v.department_id, v.created_at,
      EXISTS (SELECT 1 FROM survey_done d WHERE d.survey_id = v.id AND d.staff_id = ?) AS done
    FROM surveys v WHERE v.created_at > datetime('now','-120 days') ORDER BY v.id DESC LIMIT 50`).bind(ctx.user.id).all();
  const items = results.filter((s) => audienceOk(s, ctx.user)).map((s) => ({ ...s, open: isOpen(s) }));
  return json({ items, to_answer: items.filter((s) => s.open && !s.done).length });
}

export async function getSurvey(request, env, ctx) {
  const s = await env.DB.prepare('SELECT * FROM surveys WHERE id = ?').bind(int(ctx.params.id, { min: 1 })).first();
  if (!s || !audienceOk(s, ctx.user)) throw notFound('Survey not found.');
  const done = await env.DB.prepare('SELECT 1 FROM survey_done WHERE survey_id = ? AND staff_id = ?').bind(s.id, ctx.user.id).first();
  return json({ survey: { ...s, questions: JSON.parse(s.questions), open: isOpen(s), done: !!done } });
}

export async function answerSurvey(request, env, ctx) {
  const s = await env.DB.prepare('SELECT * FROM surveys WHERE id = ?').bind(int(ctx.params.id, { min: 1 })).first();
  if (!s || !audienceOk(s, ctx.user)) throw notFound('Survey not found.');
  if (!isOpen(s)) throw bad('This survey is closed.');
  const b = await readJson(request);
  const answers = {};
  for (const q of JSON.parse(s.questions)) {
    const v = b.answers?.[q.id];
    const empty = v === undefined || v === null || String(v).trim() === '';
    if (empty) { if (q.required) throw bad(`Please answer: ${q.text}`); continue; }
    if (q.type === 'rating') { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > 5) throw bad(`Choose 1 to 5 for: ${q.text}`); answers[q.id] = n; }
    else if (q.type === 'choice') { if (!q.options.includes(String(v))) throw bad(`Choose one of the options for: ${q.text}`); answers[q.id] = String(v); }
    else answers[q.id] = String(v).trim().slice(0, 2000);
  }
  const r = await env.DB.batch([
    env.DB.prepare('INSERT OR IGNORE INTO survey_done (survey_id, staff_id) VALUES (?, ?)').bind(s.id, ctx.user.id),
    env.DB.prepare('INSERT INTO survey_responses (survey_id, staff_id, answers) SELECT ?, ?, ? WHERE changes() = 1').bind(s.id, s.anonymous ? null : ctx.user.id, JSON.stringify(answers)),
  ]);
  if (r[1].meta.changes !== 1) throw bad('You have already answered this survey.');
  return json({ ok: true });
}

export async function listSurveysAdmin(request, env, ctx) {
  need(ctx.user, 'announce');
  const { results } = await env.DB.prepare(`SELECT v.*, d.name AS department_name, c.full_name AS created_by_name,
      (SELECT COUNT(*) FROM survey_done x WHERE x.survey_id = v.id) AS answered,
      (SELECT COUNT(*) FROM staff s WHERE s.status IN ('active','restricted') AND s.role != 'super_admin' AND (v.department_id IS NULL OR s.department_id = v.department_id)) AS audience
    FROM surveys v LEFT JOIN departments d ON d.id = v.department_id LEFT JOIN staff c ON c.id = v.created_by ORDER BY v.id DESC LIMIT 100`).all();
  return json({ items: results.map((s) => ({ ...s, questions: JSON.parse(s.questions), open: isOpen(s) })) });
}

export async function createSurvey(request, env, ctx) {
  need(ctx.user, 'announce');
  const b = await readJson(request);
  const title = str(b.title, { min: 3, max: 150, name: 'Title' });
  const intro = str(b.intro, { max: 1000 });
  const questions = readQuestions(b.questions);
  const dept = int(b.department_id || null, { min: 1, optional: true });
  const closes = b.closes_on ? dateStr(b.closes_on, 'Closing date') : null;
  if (closes && closes < lagosToday()) throw bad('The closing date has passed.');
  const r = await env.DB.prepare('INSERT INTO surveys (title, intro, questions, anonymous, department_id, closes_on, created_by) VALUES (?,?,?,?,?,?,?)')
    .bind(title, intro, JSON.stringify(questions), b.anonymous === false ? 0 : 1, dept, closes, ctx.user.id).run();
  const id = r.meta.last_row_id;
  await audit(env, ctx, 'survey.create', 'survey', id, title);
  const { results } = await env.DB.prepare("SELECT id FROM staff WHERE status IN ('active','restricted') AND id != ? AND (? IS NULL OR department_id = ?)").bind(ctx.user.id, dept, dept).all();
  await notify(env, results.map((x) => x.id), 'New staff survey', `${title}. It takes a minute${b.anonymous === false ? '' : ', and your answers are anonymous'}.`, '#/surveys/' + id);
  return json({ ok: true, id });
}

export async function closeSurvey(request, env, ctx) {
  need(ctx.user, 'announce');
  const id = int(ctx.params.id, { min: 1 });
  const b = await readJson(request);
  await env.DB.prepare("UPDATE surveys SET status = ?, closed_at = CASE WHEN ? = 'closed' THEN datetime('now') END WHERE id = ?").bind(b.reopen ? 'open' : 'closed', b.reopen ? 'open' : 'closed', id).run();
  await audit(env, ctx, b.reopen ? 'survey.reopen' : 'survey.close', 'survey', id, '');
  return json({ ok: true });
}

export async function surveyResults(request, env, ctx) {
  need(ctx.user, 'announce');
  const s = await env.DB.prepare('SELECT * FROM surveys WHERE id = ?').bind(int(ctx.params.id, { min: 1 })).first();
  if (!s) throw notFound();
  const questions = JSON.parse(s.questions);
  const { results } = await env.DB.prepare(`SELECT r.answers, st.full_name FROM survey_responses r LEFT JOIN staff st ON st.id = r.staff_id WHERE r.survey_id = ?`).bind(s.id).all();
  const n = results.length;
  if (s.anonymous && n < MIN_SHOWN) return json({ survey: { ...s, questions }, count: n, hidden: true, min: MIN_SHOWN });
  const rows = results.map((r) => ({ a: JSON.parse(r.answers), name: r.full_name }));
  const out = questions.map((q) => {
    const vals = rows.filter((r) => r.a[q.id] !== undefined);
    if (q.type === 'rating') {
      const dist = [1, 2, 3, 4, 5].map((k) => vals.filter((r) => r.a[q.id] === k).length);
      return { ...q, count: vals.length, average: vals.length ? Math.round((vals.reduce((a, r) => a + r.a[q.id], 0) / vals.length) * 10) / 10 : null, dist };
    }
    if (q.type === 'choice') return { ...q, count: vals.length, tally: q.options.map((o) => ({ option: o, n: vals.filter((r) => r.a[q.id] === o).length })) };
    // Written answers are shuffled for anonymous surveys, so their order does not hint at who wrote them.
    const texts = vals.map((r) => ({ text: r.a[q.id], name: s.anonymous ? null : r.name }));
    if (s.anonymous) texts.sort(() => Math.random() - 0.5);
    return { ...q, count: vals.length, texts };
  });
  return json({ survey: { ...s, questions }, count: n, results: out });
}
