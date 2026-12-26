// "Did you know?" and fun cards: company facts, clean jokes and curiosity questions that Management send to every
// staff member, to make them smile and to show them what the portal can do. Staff see the cards on their
// dashboard and under "Did you know?", reveal the answer and react with an emoji.
import { json, readJson, str, int, oneOf, bad, forbidden, notFound, notify, lagosToday, getSettings, audit, pushLive } from '../lib.js';
import { sendPushEach } from '../push.js';
import { runAI } from './assistant.js';
import { COMPANY, JOKES, CURIOSITY, KIND_LABEL, STYLE_FOR } from '../fun-content.js';

const MANAGERS = ['super_admin', 'admin', 'hr'];
const KINDS = ['company', 'joke', 'curiosity'];
const STYLES = ['', 'night', 'orange', 'purple', 'green'];
export const REACTIONS = ['😂', '❤️', '🤯', '👍', '🙏'];
const SETTING_KEYS = ['enabled', 'auto', 'ai'];
const DEFAULTS = { enabled: true, auto: true, ai: true };
// Which kind of card goes out automatically at 12 noon (Nigeria time), by day of the week (0 = Sunday).
const BY_DAY = { 1: 'company', 2: 'curiosity', 3: 'company', 4: 'curiosity', 5: 'joke' };
const TITLE = { company: '🤔 Did you know?', joke: '😂 Joke time!', curiosity: '🌍 Here is a curious one…' };

const need = (ctx) => { if (!MANAGERS.includes(ctx.user.role)) throw forbidden('Only the Owner, Admins and HR manage the fun cards.'); };

export async function funSettings(env) {
  const s = await getSettings(env);
  let v = {};
  try { v = JSON.parse(s.fun_settings || '{}'); } catch {}
  return { ...DEFAULTS, ...v };
}

// Copies the ready-made cards into the table once (a settings row remembers it, so deleted cards stay deleted).
export async function ensureFunSeed(env) {
  const r = await env.DB.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('fun_seeded', '1')").run();
  if (!r.meta.changes) return;
  const rows = [
    ...COMPANY.map(([e, t, q, a, l]) => ['company', t, e, q, a, l]),
    ...JOKES.map(([e, t, q, a]) => ['joke', t, e, q, a, '']),
    ...CURIOSITY.map(([e, t, q, a]) => ['curiosity', t, e, q, a, '']),
  ];
  for (let i = 0; i < rows.length; i += 40) {
    await env.DB.batch(rows.slice(i, i + 40).map((x) => env.DB.prepare("INSERT INTO fun_cards (kind, topic, emoji, question, answer, link, status, source) VALUES (?,?,?,?,?,?, 'ready', 'default')").bind(...x)));
  }
}

const people = async (env) => (await env.DB.prepare("SELECT id FROM staff WHERE status IN ('active','restricted') AND deleted_at IS NULL").all()).results.map((x) => x.id);

// Sends one card to everyone, once per slot. Returns what was sent, or null if this slot was already used.
export async function sendCard(env, card, slot, by = null) {
  const claim = await env.DB.prepare('INSERT OR IGNORE INTO fun_sends (card_id, slot, sent_by) VALUES (?,?,?)').bind(card.id, slot, by).run();
  if (!claim.meta.changes) return null;
  const sendId = claim.meta.last_row_id;
  const ids = await people(env);
  const title = TITLE[card.kind];
  const body = `${card.emoji ? card.emoji + ' ' : ''}${card.question} Tap to see the answer.`;
  for (let i = 0; i < ids.length; i += 50) {
    await env.DB.batch(ids.slice(i, i + 50).map((id) => env.DB.prepare("INSERT INTO notifications (staff_id, title, body, link) VALUES (?,?,?, '#/fun')").bind(id, title, body)));
  }
  await pushLive(env, ids, { type: 'notification', title, body, link: '#/fun' }).catch(() => {});
  const push = await sendPushEach(env, ids.map((id) => ({ id, title, body, link: '#/fun', tag: 'fun' }))).catch(() => ({ sent: 0 }));
  await env.DB.batch([
    env.DB.prepare('UPDATE fun_sends SET recipients = ?, pushed = ? WHERE id = ?').bind(ids.length, push.sent || 0, sendId),
    env.DB.prepare("UPDATE fun_cards SET sent_count = sent_count + 1, last_sent_at = datetime('now') WHERE id = ?").bind(card.id),
  ]);
  return { send_id: sendId, card_id: card.id, recipients: ids.length, phones: push.sent || 0 };
}

// The card sent least often of a kind (any kind if none is left), so everything gets a turn.
async function pickCard(env, kind) {
  const q = "SELECT * FROM fun_cards WHERE status = 'ready'";
  const order = ' ORDER BY sent_count, last_sent_at IS NOT NULL, last_sent_at, RANDOM() LIMIT 1';
  return (await env.DB.prepare(q + ' AND kind = ?' + order).bind(kind).first()) || (await env.DB.prepare(q + order).first());
}

// 12 noon job: a company fact on Monday and Wednesday, a curiosity question on Tuesday and Thursday, a joke on
// Friday. On Mondays the AI also writes new suggestions for Management to check.
export async function funJob(env, today = lagosToday()) {
  const settings = await funSettings(env);
  if (!settings.enabled) return { skipped: true };
  await ensureFunSeed(env);
  const out = { sent: null, suggestions: 0 };
  const day = new Date(today + 'T12:00:00Z').getUTCDay();
  if (settings.auto && BY_DAY[day]) {
    const card = await pickCard(env, BY_DAY[day]);
    if (card) out.sent = await sendCard(env, card, `auto:${today}`);
  }
  if (day === 1 && settings.ai && env.AI) out.suggestions = await weeklySuggestions(env, today).catch(() => 0);
  return out;
}

async function weeklySuggestions(env, today) {
  const claim = await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('fun_suggested_on', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE settings.value != excluded.value").bind(today).run();
  if (!claim.meta.changes) return 0;
  let made = 0;
  for (const kind of KINDS) {
    const s = await aiWrite(env, kind, '').catch(() => null);
    if (s) { await saveSuggestion(env, kind, s); made++; }
  }
  if (made) {
    const { results } = await env.DB.prepare("SELECT id FROM staff WHERE role IN ('super_admin','admin','hr') AND status = 'active' AND deleted_at IS NULL").all();
    await notify(env, results.map((x) => x.id), 'New fun card suggestions', `The AI wrote ${made} new card suggestion${made === 1 ? '' : 's'}. Please check them before they can be sent.`, '#/admin/fun?tab=suggested').catch(() => {});
  }
  return made;
}

// The AI writes a card. For company cards it only rewords one true fact from the ready-made list, so it can never
// invent a feature or a promise.
async function aiWrite(env, kind, topic) {
  if (!env.AI) return null;
  let fact = null;
  const rules = 'Use simple, clear, friendly English for Nigerian office staff. Keep it clean and kind: nothing about tribe, religion, politics, gender, money worries or anyone’s looks, and nothing rude. No links.';
  let what;
  if (kind === 'company') {
    fact = COMPANY[Math.floor(Math.random() * COMPANY.length)];
    what = `Write a fresh "Did you know?" question and a short answer about this true fact of the staff portal, in new words. Do not add any detail that is not in the fact.\nFact: ${fact[2]} ${fact[3]}`;
  } else if (kind === 'joke') {
    what = `Write one short, clean, original question-and-answer joke${topic ? ` about ${topic}` : ' about animals, the office or everyday life'}. The answer is the punchline.`;
  } else {
    what = `Write one curious question with a short, true and surprising answer${topic ? ` about ${topic}` : ' about nature, the world, leadership, business or life'}. Only use facts you are sure are true.`;
  }
  const system = `You write fun cards for the staff of a company. ${rules}\nReply in exactly this format and nothing else:\nEMOJI: (one emoji)\nQUESTION: (one sentence, at most 140 characters)\nANSWER: (one to three short sentences, may end with one emoji)`;
  const raw = await runAI(env, [{ role: 'system', content: system }, { role: 'user', content: what }], 300);
  if (!raw) return null;
  const clean = raw.replace(/\*\*/g, '').replace(/\r/g, '');
  const emoji = ((clean.match(/EMOJI:\s*(.+)/i) || [])[1] || '').trim().slice(0, 8);
  const question = ((clean.match(/QUESTION:\s*(.+)/i) || [])[1] || '').replace(/^["“]|["”]$/g, '').trim().slice(0, 300);
  const answer = ((clean.match(/ANSWER:\s*([\s\S]+)/i) || [])[1] || '').replace(/^["“]|["”]$/g, '').trim().slice(0, 600);
  if (question.length < 8 || answer.length < 2 || /https?:|www\.|<|>/i.test(question + answer)) return null;
  return { emoji: emoji || (fact ? fact[0] : '✨'), question, answer, link: fact ? fact[4] : '', topic: fact ? 'RichNation' : topic || (kind === 'joke' ? 'Everyday' : 'World') };
}
async function saveSuggestion(env, kind, s) {
  const r = await env.DB.prepare("INSERT INTO fun_cards (kind, topic, emoji, question, answer, link, status, source) VALUES (?,?,?,?,?,?, 'suggested', 'ai')").bind(kind, s.topic, s.emoji, s.question, s.answer, s.link).run();
  return r.meta.last_row_id;
}

// ---------- staff ----------
// GET /api/fun[?seen=1] — the cards sent to everyone (newest first), reactions, and how many are new for me.
export async function feed(request, env, ctx) {
  const me = ctx.user.id;
  const markSeen = new URL(request.url).searchParams.get('seen') === '1';
  const { results } = await env.DB.prepare(`SELECT s.id AS send_id, s.created_at, c.kind, c.topic, c.emoji, c.style, c.question, c.answer, c.link,
      (SELECT emoji FROM fun_reactions r WHERE r.send_id = s.id AND r.staff_id = ?) AS mine
    FROM fun_sends s JOIN fun_cards c ON c.id = s.card_id WHERE s.recipients > 0 ORDER BY s.id DESC LIMIT 30`).bind(me).all();
  const counts = {};
  if (results.length) {
    const ids = results.map((x) => x.send_id);
    const { results: rs } = await env.DB.prepare(`SELECT send_id, emoji, COUNT(*) AS n FROM fun_reactions WHERE send_id IN (${ids.map(() => '?').join(',')}) GROUP BY send_id, emoji`).bind(...ids).all();
    for (const r of rs) (counts[r.send_id] ||= {})[r.emoji] = r.n;
  }
  const seen = (await env.DB.prepare('SELECT last_send_id FROM fun_seen WHERE staff_id = ?').bind(me).first())?.last_send_id || 0;
  const top = results[0]?.send_id || 0;
  const unseen = results.filter((x) => x.send_id > seen).length;
  if (markSeen && top > seen) await env.DB.prepare('INSERT INTO fun_seen (staff_id, last_send_id) VALUES (?, ?) ON CONFLICT(staff_id) DO UPDATE SET last_send_id = excluded.last_send_id').bind(me, top).run();
  return json({
    items: results.map((x) => ({ ...x, style: x.style || STYLE_FOR[x.kind], counts: counts[x.send_id] || {}, is_new: x.send_id > seen })),
    unseen: markSeen ? 0 : unseen, reactions: REACTIONS,
  });
}

// POST /api/fun/:id/react { emoji } — react to a card; the same emoji again takes the reaction back.
export async function react(request, env, ctx) {
  const sendId = int(ctx.params.id, { min: 1 });
  const b = await readJson(request);
  const emoji = oneOf(b.emoji, REACTIONS, 'Reaction');
  if (!(await env.DB.prepare('SELECT id FROM fun_sends WHERE id = ?').bind(sendId).first())) throw notFound('Card not found.');
  const cur = await env.DB.prepare('SELECT emoji FROM fun_reactions WHERE send_id = ? AND staff_id = ?').bind(sendId, ctx.user.id).first();
  if (cur?.emoji === emoji) await env.DB.prepare('DELETE FROM fun_reactions WHERE send_id = ? AND staff_id = ?').bind(sendId, ctx.user.id).run();
  else await env.DB.prepare("INSERT INTO fun_reactions (send_id, staff_id, emoji) VALUES (?,?,?) ON CONFLICT(send_id, staff_id) DO UPDATE SET emoji = excluded.emoji, created_at = datetime('now')").bind(sendId, ctx.user.id, emoji).run();
  const { results } = await env.DB.prepare('SELECT emoji, COUNT(*) AS n FROM fun_reactions WHERE send_id = ? GROUP BY emoji').bind(sendId).all();
  return json({ ok: true, mine: cur?.emoji === emoji ? null : emoji, counts: Object.fromEntries(results.map((r) => [r.emoji, r.n])) });
}

// ---------- Management ----------
export async function adminOverview(request, env, ctx) {
  need(ctx);
  await ensureFunSeed(env);
  const [cards, log, settings] = await Promise.all([
    env.DB.prepare('SELECT * FROM fun_cards ORDER BY (status = \'suggested\') DESC, kind, id').all(),
    env.DB.prepare(`SELECT s.id, s.created_at, s.recipients, s.pushed, c.kind, c.emoji, c.question, st.full_name AS sent_by_name,
        (SELECT COUNT(*) FROM fun_reactions r WHERE r.send_id = s.id) AS reactions,
        (SELECT GROUP_CONCAT(emoji || ' ' || n, '  ') FROM (SELECT emoji, COUNT(*) AS n FROM fun_reactions r WHERE r.send_id = s.id GROUP BY emoji ORDER BY n DESC)) AS breakdown
      FROM fun_sends s JOIN fun_cards c ON c.id = s.card_id LEFT JOIN staff st ON st.id = s.sent_by WHERE s.recipients > 0 ORDER BY s.id DESC LIMIT 60`).all(),
    funSettings(env),
  ]);
  return json({ cards: cards.results, log: log.results, settings, kinds: KIND_LABEL, styles: STYLES.filter(Boolean), ai: !!env.AI, reactions: REACTIONS });
}

function readCard(b, partial = false) {
  const v = {};
  if (!partial || b.kind !== undefined) v.kind = oneOf(b.kind, KINDS, 'Type');
  if (!partial || b.question !== undefined) v.question = str(b.question, { min: 5, max: 300, name: 'Question' });
  if (!partial || b.answer !== undefined) v.answer = str(b.answer, { min: 2, max: 600, name: 'Answer' });
  if (!partial || b.topic !== undefined) v.topic = str(b.topic, { max: 40, name: 'Topic' });
  if (!partial || b.emoji !== undefined) v.emoji = str(b.emoji, { max: 16, name: 'Emoji or sticker' });
  if (!partial || b.style !== undefined) v.style = oneOf(b.style || '', STYLES, 'Colour');
  if (!partial || b.link !== undefined) {
    v.link = str(b.link, { max: 60, name: 'Page' });
    if (v.link && !/^#\/[a-z0-9\-/]*$/.test(v.link)) throw bad('Choose a page from the list.');
  }
  if (b.status !== undefined) v.status = oneOf(b.status, ['ready', 'off'], 'Status');
  return v;
}

export async function addCard(request, env, ctx) {
  need(ctx);
  const v = readCard(await readJson(request));
  const r = await env.DB.prepare("INSERT INTO fun_cards (kind, topic, emoji, style, question, answer, link, status, source, created_by) VALUES (?,?,?,?,?,?,?, 'ready', 'custom', ?)")
    .bind(v.kind, v.topic, v.emoji, v.style, v.question, v.answer, v.link, ctx.user.id).run();
  await audit(env, ctx, 'fun.add', 'fun_card', r.meta.last_row_id, { kind: v.kind });
  return json({ ok: true, id: r.meta.last_row_id });
}

export async function updateCard(request, env, ctx) {
  need(ctx);
  const id = int(ctx.params.id, { min: 1 });
  const card = await env.DB.prepare('SELECT * FROM fun_cards WHERE id = ?').bind(id).first();
  if (!card) throw notFound('Card not found.');
  const v = readCard(await readJson(request), true);
  // Saving a suggestion approves it.
  if (card.status === 'suggested' && !v.status) v.status = 'ready';
  const keys = Object.keys(v);
  if (!keys.length) return json({ ok: true });
  await env.DB.prepare(`UPDATE fun_cards SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).bind(...keys.map((k) => v[k]), id).run();
  await audit(env, ctx, 'fun.update', 'fun_card', id, v.status ? { status: v.status } : '');
  return json({ ok: true });
}

export async function deleteCard(request, env, ctx) {
  need(ctx);
  const id = int(ctx.params.id, { min: 1 });
  await env.DB.batch([
    env.DB.prepare('DELETE FROM fun_reactions WHERE send_id IN (SELECT id FROM fun_sends WHERE card_id = ?)').bind(id),
    env.DB.prepare('DELETE FROM fun_sends WHERE card_id = ?').bind(id),
    env.DB.prepare('DELETE FROM fun_cards WHERE id = ?').bind(id),
  ]);
  await audit(env, ctx, 'fun.delete', 'fun_card', id, '');
  return json({ ok: true });
}

// POST /api/admin/fun/cards/:id/send — send this card to everyone now.
export async function sendNow(request, env, ctx) {
  need(ctx);
  const id = int(ctx.params.id, { min: 1 });
  const card = await env.DB.prepare('SELECT * FROM fun_cards WHERE id = ?').bind(id).first();
  if (!card) throw notFound('Card not found.');
  if (card.status === 'suggested') throw bad('Approve this suggestion before sending it.');
  const r = await sendCard(env, card, `manual:${id}:${Date.now()}`, ctx.user.id);
  await audit(env, ctx, 'fun.send', 'fun_card', id, { recipients: r?.recipients });
  return json({ ok: true, ...r });
}

export async function saveSettings(request, env, ctx) {
  need(ctx);
  const b = await readJson(request);
  const cur = await funSettings(env);
  for (const k of SETTING_KEYS) if (typeof b[k] === 'boolean') cur[k] = b[k];
  await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('fun_settings', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(cur)).run();
  await audit(env, ctx, 'fun.settings', 'settings', 0, cur);
  return json({ ok: true, settings: cur });
}

// POST /api/admin/fun/suggest { kind, topic } — the AI writes a suggestion for Management to check.
export async function suggestNow(request, env, ctx) {
  need(ctx);
  const b = await readJson(request);
  const kind = oneOf(b.kind, KINDS, 'Type');
  const topic = str(b.topic, { max: 40, name: 'Topic' });
  if (!env.AI) throw bad('The AI writer is not available right now. You can still write a card yourself.');
  const s = await aiWrite(env, kind, topic);
  if (!s) throw bad('The AI wrote something unclear. Please press the button again.');
  const id = await saveSuggestion(env, kind, s);
  return json({ ok: true, id, kind, ...s });
}

// POST /api/admin/fun/run — Owner only: run today's 12 noon job now (once a day). Local test servers may give a date.
export async function runNowRoute(request, env, ctx) {
  if (ctx.user.role !== 'super_admin') throw forbidden('Only the Owner can run this.');
  const b = await readJson(request);
  const local = env.DEV_AUTH_BYPASS === 'true' && ['localhost', '127.0.0.1'].includes(new URL(request.url).hostname);
  const date = local && /^\d{4}-\d{2}-\d{2}$/.test(String(b.date || '')) ? b.date : lagosToday();
  return json({ ok: true, date, ...(await funJob(env, date)) });
}
