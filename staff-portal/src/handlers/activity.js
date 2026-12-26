// Staff activity for Management: time in the portal, pages used, device, approximate place, messages.
// The portal records this quietly in the background; only senior Management can see it.
import { json, readJson, str, int, dateStr, forbidden, notFound, getSettings, lagosToday, addDays } from '../lib.js';
import { onlineIds } from './comms.js';

const VIEWERS = ['super_admin', 'admin', 'hr'];
const GAP_MINUTES = 15; // a longer gap starts a new session
const MAX_STEP = 90;    // seconds credited per heartbeat at most (the page pings about once a minute)
const LAGOS = '+1 hour'; // Nigeria time, for "today"

// Approximate place from the internet connection (no permission needed; city level only).
export function placeOf(request) {
  const cf = request.cf || {};
  return [cf.city, cf.region, cf.country].filter(Boolean).join(', ').slice(0, 120);
}

export function deviceOf(ua = '') {
  const os = /iPhone|iPad/.test(ua) ? (/iPad/.test(ua) ? 'iPad' : 'iPhone') : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Other';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /FxiOS|Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return `${os} · ${br}`;
}

// Heartbeat from the open portal: about once a minute while it is on screen, and on every page change.
export async function ping(request, env, ctx) {
  const b = await readJson(request).catch(() => ({}));
  const route = str(b.route, { max: 80 }).replace(/[^\w\-/:#?=&.]/g, '').slice(0, 80);
  const isApp = b.app ? 1 : 0;
  const now = Math.floor(Date.now() / 1000);
  const last = await env.DB.prepare(
    `SELECT id, CAST(strftime('%s', last_active_at) AS INTEGER) AS t FROM staff_sessions WHERE staff_id = ? ORDER BY id DESC LIMIT 1`
  ).bind(ctx.user.id).first();
  let sessionId;
  if (last && now - last.t <= GAP_MINUTES * 60) {
    sessionId = last.id;
    await env.DB.prepare(
      `UPDATE staff_sessions SET last_active_at = datetime('now'), seconds = seconds + ?, pages = pages + ?, is_app = MAX(is_app, ?) WHERE id = ?`
    ).bind(Math.max(0, Math.min(MAX_STEP, now - last.t)), route ? 1 : 0, isApp, sessionId).run();
  } else {
    const cf = request.cf || {};
    const r = await env.DB.prepare(
      `INSERT INTO staff_sessions (staff_id, ip, city, region, country, device, is_app, pages) VALUES (?,?,?,?,?,?,?,?)`
    ).bind(ctx.user.id, (request.headers.get('cf-connecting-ip') || '').slice(0, 64), String(cf.city || '').slice(0, 60), String(cf.region || '').slice(0, 60),
      String(cf.country || '').slice(0, 8), deviceOf(request.headers.get('user-agent') || ''), isApp, route ? 1 : 0).run();
    sessionId = r.meta.last_row_id;
  }
  if (route) await env.DB.prepare("INSERT INTO staff_activity (staff_id, session_id, kind, detail) VALUES (?, ?, 'page', ?)").bind(ctx.user.id, sessionId, route).run();
  return json({ ok: true });
}

function viewer(ctx) {
  if (!VIEWERS.includes(ctx.user.role)) throw forbidden();
}
// Only the Super Admin sees the Super Admin's own activity.
const hideOwner = (ctx) => (ctx.user.role === 'super_admin' ? '' : " AND s.role != 'super_admin'");

export async function overview(request, env, ctx) {
  viewer(ctx);
  const day = ctx.query.get('date') ? dateStr(ctx.query.get('date'), { name: 'Date' }) : lagosToday();
  const settings = await getSettings(env);
  const { results: people } = await env.DB.prepare(
    `SELECT s.id, s.full_name, s.staff_no, s.role, s.position_title, s.photo_file_id, s.last_seen_at, d.name AS department_name,
       (SELECT MIN(datetime(started_at, '${LAGOS}')) FROM staff_sessions WHERE staff_id = s.id AND date(started_at, '${LAGOS}') = ?1) AS first_seen,
       (SELECT MAX(datetime(last_active_at, '${LAGOS}')) FROM staff_sessions WHERE staff_id = s.id AND date(started_at, '${LAGOS}') = ?1) AS last_active,
       (SELECT COALESCE(SUM(seconds), 0) FROM staff_sessions WHERE staff_id = s.id AND date(started_at, '${LAGOS}') = ?1) AS seconds,
       (SELECT COALESCE(SUM(pages), 0) FROM staff_sessions WHERE staff_id = s.id AND date(started_at, '${LAGOS}') = ?1) AS pages,
       (SELECT COUNT(*) FROM staff_sessions WHERE staff_id = s.id AND date(started_at, '${LAGOS}') = ?1) AS sessions,
       (SELECT COUNT(*) FROM messages WHERE sender_id = s.id AND date(created_at, '${LAGOS}') = ?1) AS messages_sent,
       (SELECT TRIM(city || CASE WHEN country != '' THEN ', ' || country ELSE '' END, ', ') FROM staff_sessions WHERE staff_id = s.id ORDER BY id DESC LIMIT 1) AS place,
       (SELECT device FROM staff_sessions WHERE staff_id = s.id ORDER BY id DESC LIMIT 1) AS device,
       (SELECT is_app FROM staff_sessions WHERE staff_id = s.id ORDER BY id DESC LIMIT 1) AS is_app,
       a.clock_in, a.clock_out, a.late
     FROM staff s LEFT JOIN departments d ON d.id = s.department_id LEFT JOIN attendance a ON a.staff_id = s.id AND a.day = ?1
     WHERE s.status IN ('active','restricted')${hideOwner(ctx)} ORDER BY s.full_name LIMIT 1000`
  ).bind(day).all();
  const online = await onlineIds(env, people.map((p) => p.id));
  // Who read a direct message and has not replied (oldest first).
  const { results: unanswered } = await env.DB.prepare(
    `SELECT m.id, m.conversation_id, m.created_at, m.body, m.file_id, snd.id AS from_id, snd.full_name AS from_name, rd.id AS reader_id, rd.full_name AS reader_name
     FROM conversations c
     JOIN messages m ON m.id = (SELECT MAX(id) FROM messages WHERE conversation_id = c.id AND deleted_at IS NULL)
     JOIN staff snd ON snd.id = m.sender_id
     JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.staff_id != m.sender_id
     JOIN staff rd ON rd.id = cm.staff_id
     WHERE c.kind = 'direct' AND cm.last_read_id >= m.id AND m.created_at < datetime('now', '-30 minutes') AND m.created_at > datetime('now', '-14 days')
       ${ctx.user.role === 'super_admin' ? '' : "AND rd.role != 'super_admin' AND snd.role != 'super_admin'"}
     ORDER BY m.id ASC LIMIT 100`
  ).all();
  // Active people per hour (Nigeria time) on the chosen day.
  const { results: hours } = await env.DB.prepare(
    `SELECT CAST(strftime('%H', datetime(created_at, '${LAGOS}')) AS INTEGER) AS h, COUNT(DISTINCT staff_id) AS people
     FROM staff_activity WHERE date(created_at, '${LAGOS}') = ? GROUP BY h ORDER BY h`
  ).bind(day).all();
  // The last 14 days: people active and hours spent.
  const from = addDays(day, -13);
  const { results: days } = await env.DB.prepare(
    `SELECT date(started_at, '${LAGOS}') AS day, COUNT(DISTINCT staff_id) AS people, ROUND(SUM(seconds) / 3600.0, 1) AS hours
     FROM staff_sessions WHERE date(started_at, '${LAGOS}') BETWEEN ? AND ? GROUP BY day ORDER BY day`
  ).bind(from, day).all();
  const { results: topPages } = await env.DB.prepare(
    `SELECT detail AS route, COUNT(*) AS n FROM staff_activity WHERE kind = 'page' AND date(created_at, '${LAGOS}') = ? GROUP BY detail ORDER BY n DESC LIMIT 40`
  ).bind(day).all();
  const items = people.map((p) => ({ ...p, online: online.has(p.id) }));
  return json({
    day, today: lagosToday(), work_start_time: settings.work_start_time,
    totals: {
      staff: items.length,
      online: items.filter((p) => p.online).length,
      active: items.filter((p) => p.first_seen).length,
      hours: Math.round(items.reduce((a, p) => a + p.seconds, 0) / 360) / 10,
      messages: items.reduce((a, p) => a + p.messages_sent, 0),
      unanswered: unanswered.length,
    },
    items, unanswered, hours, days, top_pages: topPages,
  });
}

export async function person(request, env, ctx) {
  viewer(ctx);
  const id = int(ctx.params.id, { min: 1 });
  const s = await env.DB.prepare(
    'SELECT s.id, s.full_name, s.staff_no, s.role, s.position_title, s.photo_file_id, s.last_seen_at, d.name AS department_name FROM staff s LEFT JOIN departments d ON d.id = s.department_id WHERE s.id = ?'
  ).bind(id).first();
  if (!s || (s.role === 'super_admin' && ctx.user.role !== 'super_admin')) throw notFound();
  const [sessions, pages, perDay, msgs, unread, att, online] = await Promise.all([
    env.DB.prepare(`SELECT id, datetime(started_at, '${LAGOS}') AS started_at, datetime(last_active_at, '${LAGOS}') AS last_active_at, seconds, pages, ip, city, region, country, device, is_app
       FROM staff_sessions WHERE staff_id = ? ORDER BY id DESC LIMIT 60`).bind(id).all(),
    env.DB.prepare(`SELECT detail AS route, datetime(created_at, '${LAGOS}') AS at FROM staff_activity WHERE staff_id = ? AND kind = 'page' ORDER BY id DESC LIMIT 150`).bind(id).all(),
    env.DB.prepare(`SELECT date(started_at, '${LAGOS}') AS day, ROUND(SUM(seconds) / 3600.0, 2) AS hours, SUM(pages) AS pages, MIN(time(started_at, '${LAGOS}')) AS first_seen
       FROM staff_sessions WHERE staff_id = ? AND started_at > datetime('now', '-30 days') GROUP BY day ORDER BY day`).bind(id).all(),
    env.DB.prepare(`SELECT date(created_at, '${LAGOS}') AS day, COUNT(*) AS n FROM messages WHERE sender_id = ? AND created_at > datetime('now', '-30 days') GROUP BY day ORDER BY day`).bind(id).all(),
    // Direct messages this person has read but not answered.
    env.DB.prepare(`SELECT m.id, m.created_at, m.body, m.file_id, snd.full_name AS from_name
       FROM conversation_members cm JOIN conversations c ON c.id = cm.conversation_id AND c.kind = 'direct'
       JOIN messages m ON m.id = (SELECT MAX(id) FROM messages WHERE conversation_id = c.id AND deleted_at IS NULL)
       JOIN staff snd ON snd.id = m.sender_id
       WHERE cm.staff_id = ? AND m.sender_id != ? AND cm.last_read_id >= m.id ORDER BY m.id DESC LIMIT 30`).bind(id, id).all(),
    env.DB.prepare('SELECT day, clock_in, clock_out, late, clock_in_place FROM attendance WHERE staff_id = ? ORDER BY day DESC LIMIT 30').bind(id).all(),
    onlineIds(env, [id]),
  ]);
  // Average time to reply in direct chats over the last 30 days (minutes).
  const reply = await env.DB.prepare(
    `SELECT AVG((julianday(r.created_at) - julianday(m.created_at)) * 1440) AS minutes, COUNT(*) AS n
     FROM messages r
     JOIN conversations c ON c.id = r.conversation_id AND c.kind = 'direct'
     JOIN messages m ON m.id = (SELECT MAX(id) FROM messages WHERE conversation_id = r.conversation_id AND id < r.id)
     WHERE r.sender_id = ? AND m.sender_id != ? AND r.created_at > datetime('now', '-30 days')`
  ).bind(id, id).first();
  return json({
    staff: { ...s, online: online.has(id) },
    sessions: sessions.results, pages: pages.results, per_day: perDay.results, messages_per_day: msgs.results,
    unanswered: unread.results, attendance: att.results,
    reply_minutes: reply?.n ? Math.round(reply.minutes) : null, replies: reply?.n || 0,
  });
}

// Keep 120 days of page activity and a year of sessions.
export async function prune(env) {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM staff_activity WHERE created_at < datetime('now', '-120 days')"),
    env.DB.prepare("DELETE FROM staff_sessions WHERE started_at < datetime('now', '-365 days')"),
  ]);
}
