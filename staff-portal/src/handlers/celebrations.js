// Birthday and work-anniversary greetings. Shown when the person opens the portal that day (so nobody is woken by a
// 2 a.m. notification), plus a "Celebrations today" box for the team that Management can switch off.
import { json, notify, lagosToday, getSettings } from '../lib.js';
import { emailEnabled, brandedEmail, sendEmails } from '../email.js';

const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
// Is a date (YYYY-MM-DD) celebrated today? 29 February is celebrated on 28 February in other years.
function onDay(date, today) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) return false;
  const md = date.slice(5), [y] = today.split('-').map(Number);
  if (md === '02-29' && !isLeap(y)) return today.slice(5) === '02-28';
  return md === today.slice(5);
}
const yearsSince = (date, today) => Number(today.slice(0, 4)) - Number(date.slice(0, 4));
const first = (name) => String(name || '').split(' ')[0];

async function todaysEvents(env, today = lagosToday()) {
  const { results } = await env.DB.prepare(`SELECT id, full_name, position_title, photo_file_id, date_joined, email, role,
    json_extract(profile_data, '$.date_of_birth') AS dob FROM staff WHERE status IN ('active','restricted') AND deleted_at IS NULL`).all();
  const out = [];
  for (const s of results) {
    if (onDay(s.dob, today)) out.push({ staff: s, kind: 'birthday', years: null });
    if (onDay(s.date_joined, today) && yearsSince(s.date_joined, today) >= 1) out.push({ staff: s, kind: 'anniversary', years: yearsSince(s.date_joined, today) });
  }
  return out;
}

export function greeting(kind, name, years, company = 'RichNation') {
  if (kind === 'birthday') return { title: `Happy birthday, ${first(name)}! 🎉`, body: `Everyone at ${company} wishes you a wonderful birthday and a great year ahead. Enjoy your day!` };
  return { title: `Happy ${years}-year work anniversary, ${first(name)}! 🎉`, body: `Today you have been with ${company} for ${years} year${years === 1 ? '' : 's'}. Thank you for your hard work and loyalty. Here's to many more!` };
}

// GET /api/celebrations — for the dashboards. Sends the person's own greeting once (on their first visit that day).
export async function celebrations(request, env, ctx) {
  const today = lagosToday();
  const [events, s] = await Promise.all([todaysEvents(env, today), getSettings(env)]);
  const company = s.company_name || 'RichNation Global Limited';
  const mine = events.filter((e) => e.staff.id === ctx.user.id);
  for (const e of mine) {
    const r = await env.DB.prepare('INSERT OR IGNORE INTO celebrations (staff_id, kind, year) VALUES (?, ?, ?)').bind(ctx.user.id, e.kind, Number(today.slice(0, 4))).run();
    if (r.meta?.changes) { const g = greeting(e.kind, ctx.user.full_name, e.years, company); await notify(env, [ctx.user.id], g.title, g.body, '#/').catch(() => {}); }
  }
  const showTeam = s.celebrate_team !== '0';
  return json({
    mine: mine.map((e) => ({ kind: e.kind, years: e.years, ...greeting(e.kind, ctx.user.full_name, e.years, company) })),
    team: showTeam ? events.filter((e) => e.staff.id !== ctx.user.id).map((e) => ({ id: e.staff.id, name: e.staff.full_name, position_title: e.staff.position_title, photo_file_id: e.staff.photo_file_id, kind: e.kind, years: e.years })) : [],
  });
}

// Cron (early morning): a greeting email to each person celebrating today, when email is switched on.
export async function celebrationEmails(env) {
  if (!emailEnabled(env)) return 0;
  const today = lagosToday();
  const done = await env.DB.prepare("SELECT value FROM settings WHERE key = 'celebration_emails_sent'").first();
  if (done?.value === today) return 0;
  await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('celebration_emails_sent', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(today).run();
  const s = await getSettings(env);
  const company = s.company_name || 'RichNation Global Limited';
  let sent = 0;
  for (const e of await todaysEvents(env, today)) {
    const g = greeting(e.kind, e.staff.full_name, e.years, company);
    sent += await sendEmails(env, [e.staff], (p) => ({ subject: g.title.replace(' 🎉', ''), ...brandedEmail(env, {
      kicker: e.kind === 'birthday' ? 'Happy birthday' : 'Work anniversary', title: g.title.replace(' 🎉', ''), body: g.body,
      recipientName: first(p.full_name), recipientRole: p.role, link: '#/', buttonText: 'Open the portal',
    }) })).catch(() => 0);
  }
  return sent;
}
