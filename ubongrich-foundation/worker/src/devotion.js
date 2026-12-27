// ================= Daily Word (release 2026.12.27.1, D1 like the other new features) =================
// Automatic messages from the UbongRich Foundation: a Bible verse every morning (Good News Translation), Wednesday
// prayer and fasting, Friday weekend greeting, Saturday evening Sunday preparation, Christmas, New Year, Easter and
// other special days, plus personal birthday and "time with us" messages. Sent from the every-minute cron in Nigeria
// time (UTC+1) to: the app notification topic, the read-only Community room "Daily Word", the website card
// (GET /api/devotion/today) and email (the Monday "Word for the week" and special days, to email-update subscribers).
// The admin controls everything in Admin > Website > Daily Word.
import { GNT_CREDIT, VERSES, SLOTS, MORNING, REMINDERS, SPECIALS } from './devotion-lib.js';
import { bdayOf } from './community.js';

const TZ_MS = 3600e3; // Nigeria: UTC+1 all year
const LATE_MS = 3 * 3600e3; // a slot more than 3 hours late is skipped for the day (for example after a long outage)
const BATCH = 20; // personal messages per minute (the free plan allows 50 outside calls per cron run)
const TOK_RE = /^[A-Za-z0-9_:.-]{20,4096}$/;
const REGULAR = ['morning', 'wed', 'weekend', 'satEve'];

export const lagos = (ms) => { const d = new Date(ms + TZ_MS); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), wd: d.getUTCDay(), min: d.getUTCHours() * 60 + d.getUTCMinutes() }; };
const pad = (n) => String(n).padStart(2, '0');
export const dayKey = (t) => t.y + '-' + pad(t.m) + '-' + pad(t.d);
const mdOf = (t) => pad(t.m) + '-' + pad(t.d);
const dayNo = (t) => Math.floor(Date.UTC(t.y, t.m - 1, t.d) / 864e5);
const hm = (s) => { const x = /^(\d{2}):(\d{2})$/.exec(s || ''); return x && +x[1] < 24 && +x[2] < 60 ? +x[1] * 60 + +x[2] : null; };
// Easter Sunday (Gregorian, anonymous algorithm) as MM-DD
export function easterMd(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mo = Math.floor((h + l - 7 * m + 114) / 31), da = ((h + l - 7 * m + 114) % 31) + 1;
  return pad(mo) + '-' + pad(da);
}
const goodFridayMd = (y) => { const [mo, da] = easterMd(y).split('-').map(Number); const t = new Date(Date.UTC(y, mo - 1, da - 2)); return pad(t.getUTCMonth() + 1) + '-' + pad(t.getUTCDate()); };
const specialMd = (s, y) => (s.md === 'easter' ? easterMd(y) : s.md === 'goodfriday' ? goodFridayMd(y) : s.md);
const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : s; };
const oneLine = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const texty = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').replace(/[ \t]+/g, ' ').trim().slice(0, n);

export const DEFAULT_SETTINGS = {
  on: true,
  chan: { push: true, community: true, site: true, email: true },
  slots: Object.fromEntries(Object.entries(SLOTS).map(([k, s]) => [k, { on: true, time: s.time }])),
  weekly: true, // Monday morning word also goes out by email as "Word for the week"
};
function cleanSettings(v) {
  const o = JSON.parse(JSON.stringify(DEFAULT_SETTINGS)), b = v && typeof v === 'object' ? v : {};
  if (typeof b.on === 'boolean') o.on = b.on;
  if (typeof b.weekly === 'boolean') o.weekly = b.weekly;
  for (const c of Object.keys(o.chan)) if (b.chan && typeof b.chan[c] === 'boolean') o.chan[c] = b.chan[c];
  for (const k of Object.keys(o.slots)) {
    const s = b.slots && b.slots[k];
    if (!s) continue;
    if (typeof s.on === 'boolean') o.slots[k].on = s.on;
    if (SLOTS[k].time && hm(s.time) != null) o.slots[k].time = s.time;
  }
  return o;
}
// the words: defaults from devotion-lib.js, with the admin's edits on top
export function defaultWords() {
  return {
    morning: Object.fromEntries(Object.entries(MORNING).map(([d, x]) => [d, { title: x.title, theme: x.theme, texts: x.texts.slice() }])),
    ...Object.fromEntries(Object.entries(REMINDERS).map(([k, x]) => [k, { title: x.title, theme: x.theme, texts: x.texts.slice() }])),
    specials: SPECIALS.map((s) => ({ ...s, replaces: s.replaces.slice(), on: true })),
  };
}
function cleanWords(v) {
  const o = defaultWords(), b = v && typeof v === 'object' ? v : {};
  const fix = (dst, src) => {
    if (!src || typeof src !== 'object') return;
    if (typeof src.title === 'string' && oneLine(src.title, 65).length >= 2) dst.title = oneLine(src.title, 65);
    if (Array.isArray(src.texts)) { const t = src.texts.map((x) => texty(x, 600)).filter((x) => x.length >= 5).slice(0, 12); if (t.length) dst.texts = t; }
  };
  if (b.morning) for (const d of Object.keys(o.morning)) fix(o.morning[d], b.morning[d]);
  for (const k of Object.keys(REMINDERS)) fix(o[k], b[k]);
  if (Array.isArray(b.specials)) for (const s of o.specials) {
    const x = b.specials.find((y) => y && y.id === s.id);
    if (!x) continue;
    if (typeof x.title === 'string' && oneLine(x.title, 65).length >= 2) s.title = oneLine(x.title, 65);
    if (typeof x.text === 'string' && texty(x.text, 600).length >= 5) s.text = texty(x.text, 600);
    if (typeof x.on === 'boolean') s.on = x.on;
    if (hm(x.time) != null) s.time = x.time;
  }
  return o;
}
export function defaultVerses() { return VERSES.map(([ref, text, themes]) => ({ ref, text, themes, on: true })); }
function cleanVerses(v) {
  if (!Array.isArray(v)) return defaultVerses();
  const out = [];
  for (const x of v.slice(0, 500)) {
    if (!x || typeof x !== 'object') continue;
    const ref = oneLine(x.ref, 60), text = texty(x.text, 700), themes = oneLine(x.themes, 120).toLowerCase().replace(/[^a-z ]/g, '');
    if (ref.length >= 3 && text.length >= 5) out.push({ ref, text, themes, on: x.on !== false });
  }
  return out.length ? out : defaultVerses();
}

// which verse and words go out for a slot on a day: each theme takes turns week by week, so nothing repeats soon
export function pickVerse(verses, theme, n) {
  const want = String(theme || '').split(' ').filter(Boolean), on = verses.filter((v) => v.on !== false);
  let list = on.filter((v) => v.themes.split(' ').some((t) => want.includes(t)));
  if (!list.length) list = on;
  return list.length ? list[((n % list.length) + list.length) % list.length] : null;
}
export function compose(kind, t, words, verses, extra) {
  const n = dayNo(t), wk = Math.floor(n / 7);
  let base;
  if (kind === 'morning') base = words.morning[t.wd];
  else if (kind.startsWith('sp:')) { const s = words.specials.find((x) => x.id === kind.slice(3)); if (!s) return null; base = { title: s.title, theme: s.theme, texts: [s.text] }; }
  else base = words[kind];
  if (!base) return null;
  const x = extra || {};
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const fill = (s) => cap(String(s).replace(/\{name\}/g, x.name || 'friend').replace(/\{n\}/g, x.n || ''));
  const text = fill(base.texts[wk % base.texts.length]);
  const title = fill(base.title).replace(/,\s*friend!/, '!');
  // daily slots step through their verse list by week; a person's message picks by the day so two people differ little
  const v = pickVerse(verses, base.theme, kind === 'morning' || REGULAR.includes(kind) ? wk : n);
  return { kind, title, text, verse: v ? { ref: v.ref, text: v.text } : null, credit: GNT_CREDIT, date: dayKey(t) };
}

export function makeDevotion(H) {
  const { who, EDIT_ROLES, readJson, HttpError, rateLimit, gToken, PUSH_ICON, PUSH_BADGE, rnd, appSchema, audit, DEV_ID, sendEmail, emailShell, esc, getNews, getCommunity } = H;
  const VIEW = [...EDIT_ROLES, 'viewer'];
  const site = (env) => (env.SITE_URL || '').replace(/\/$/, '') || 'https://ubongrichfoundation.com';

  let schemaOk = false;
  async function schema(env) {
    if (schemaOk) return;
    await env.DB.batch([
      env.DB.prepare('CREATE TABLE IF NOT EXISTS dv_kv (k TEXT PRIMARY KEY, v TEXT NOT NULL, at INTEGER NOT NULL)'),
      env.DB.prepare('CREATE TABLE IF NOT EXISTS dv_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, kind TEXT NOT NULL, title TEXT, body TEXT, chan TEXT, n INTEGER NOT NULL DEFAULT 0, by TEXT)'),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS dv_log_at ON dv_log (at)'),
      // phones that turned on notifications: the token is only for personal messages; birthday is MM-DD (no year)
      env.DB.prepare('CREATE TABLE IF NOT EXISTS dv_people (id TEXT PRIMARY KEY, tok TEXT, bday TEXT, first_day TEXT, mile TEXT, at INTEGER NOT NULL)'),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS dv_people_bday ON dv_people (bday, id)'),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS dv_people_first ON dv_people (first_day, id)'),
    ]);
    schemaOk = true;
  }
  const kvGet = async (env, k) => { const r = await env.DB.prepare('SELECT v FROM dv_kv WHERE k = ?1').bind(k).first(); if (!r) return null; try { return JSON.parse(r.v); } catch { return null; } };
  const kvSet = (env, k, v) => env.DB.prepare('INSERT INTO dv_kv (k, v, at) VALUES (?1, ?2, ?3) ON CONFLICT(k) DO UPDATE SET v = ?2, at = ?3').bind(k, JSON.stringify(v), Date.now()).run();

  let cache = null; // { at, settings, words, verses }
  async function config(env, fresh) {
    if (!fresh && cache && Date.now() - cache.at < 60e3) return cache;
    await schema(env);
    const [s, w, v] = await Promise.all([kvGet(env, 'settings'), kvGet(env, 'words'), kvGet(env, 'verses')]);
    cache = { at: Date.now(), settings: cleanSettings(s), words: cleanWords(w), verses: cleanVerses(v) };
    return cache;
  }

  // today's plan: which slots go out and when (minutes after midnight, Nigeria time)
  function plan(t, cfg) {
    const { settings: S, words: W } = cfg, out = [];
    const sp = S.slots.seasons.on ? W.specials.filter((s) => s.on !== false && specialMd(s, t.y) === mdOf(t)) : [];
    const replaced = new Set(sp.flatMap((s) => s.replaces));
    for (const s of sp) out.push({ kind: 'sp:' + s.id, at: hm(s.time) ?? 420, label: s.title });
    for (const k of REGULAR) {
      const slot = S.slots[k];
      if (!slot.on || !SLOTS[k].days.includes(t.wd) || replaced.has(k)) continue;
      if (k === 'morning' && t.wd === 3 && S.slots.wed.on) continue; // Wednesday: the prayer reminder is the morning word
      out.push({ kind: k, at: hm(slot.time), label: SLOTS[k].label });
    }
    for (const k of ['bday', 'mile']) if (S.slots[k].on) out.push({ kind: k, at: hm(S.slots[k].time), label: SLOTS[k].label, personal: true });
    return out.sort((a, b) => a.at - b.at);
  }

  // ---------- sending
  async function fcm(env, message) {
    if (!env.FIREBASE_PROJECT_ID) return { ok: false, gone: false };
    const r = await fetch(`https://fcm.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/messages:send`, { method: 'POST', headers: { authorization: 'Bearer ' + (await gToken(env)), 'content-type': 'application/json' }, body: JSON.stringify({ message }) });
    if (r.ok) return { ok: true };
    const j = await r.json().catch(() => ({})), s = JSON.stringify(j);
    return { ok: false, gone: r.status === 404 || /UNREGISTERED|registration-token-not-registered|INVALID_ARGUMENT/.test(s) && /token/i.test(s) };
  }
  const pushMsg = (env, target, title, body, mid) => {
    const link = site(env) + '/?source=push&word=1';
    return { ...target, notification: { title, body }, data: { link, tag: 'ubong-word', mid: mid || '' }, webpush: { headers: { Urgency: 'normal', TTL: '86400' }, notification: { tag: 'ubong-word', renotify: true, icon: PUSH_ICON, badge: PUSH_BADGE }, fcm_options: { link } } };
  };
  const pushBody = (m) => clip(m.text.startsWith(m.title) ? m.text.slice(m.title.length).trim() || m.text : m.text, 150) + (m.verse ? ' · ' + m.verse.ref : '');
  const postText = (m) => m.title + '\n\n' + m.text + (m.verse ? '\n\n"' + m.verse.text + '"\n' + m.verse.ref + ' (GNT)' : '');
  function emailDesign(env, m, heading) {
    const body = m.text + (m.verse ? '\n\n"' + m.verse.text + '"\n— ' + m.verse.ref + ' (Good News Translation)' : '') + '\n\nWith love and prayers,\nThe UbongRich Foundation\n\n' + GNT_CREDIT;
    return { tpl: 'letter', heading: heading || m.title, image: '', body, btnText: 'Visit our website', btnUrl: site(env) + '/?word=1' };
  }
  async function logIt(env, kind, m, chan, n, by) {
    await env.DB.prepare('INSERT INTO dv_log (at, kind, title, body, chan, n, by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)').bind(Date.now(), kind, m ? m.title : '', m ? clip(m.text, 300) : '', chan.join(','), n || 0, by || 'automatic').run();
  }

  // a message for everyone, on every channel that is switched on
  async function broadcast(env, ctx, m, kind, S, by, t) {
    const sent = [];
    if (S.chan.push) {
      const mid = rnd(10), r = await fcm(env, pushMsg(env, { topic: 'updates' }, m.title, pushBody(m), mid));
      if (r.ok) {
        sent.push('push');
        try { await appSchema(env); const n = Number((await env.DB.prepare("SELECT COUNT(*) AS n FROM app_devices WHERE perm = 'granted' AND news = 1").first() || {}).n) || 0; await env.DB.prepare('INSERT OR IGNORE INTO app_push_msgs (mid, title, at, sent_to) VALUES (?1, ?2, ?3, ?4)').bind(mid, 'Daily Word: ' + m.title, Date.now(), n).run(); } catch (e) { console.error('dv push count', e.message); }
      }
    }
    if (S.chan.community) { try { if (await getCommunity().autoPost(env, ctx, postText(m))) sent.push('community'); } catch (e) { console.error('dv community', e.message); } }
    const special = kind.startsWith('sp:'), weekly = kind === 'morning' && t && t.wd === 1 && S.weekly;
    if (S.chan.email && (special || weekly)) {
      try {
        const heading = weekly ? 'Word for the week' : m.title;
        const n = await getNews().autoSend(env, weekly ? 'Word for the week: ' + (m.verse ? m.verse.ref : m.title) : m.title + ' from the UbongRich Foundation', clip(m.text, 120), emailDesign(env, m, heading));
        if (n) sent.push('email');
      } catch (e) { console.error('dv email', e.message); }
    }
    if (S.chan.site) sent.push('website');
    await logIt(env, kind, m, sent, 0, by);
    return sent;
  }

  // personal messages, BATCH a minute; returns true when everyone due today has been reached
  async function personal(env, kind, t, cfg) {
    const md = mdOf(t), key = 'cur:' + kind + ':' + dayKey(t), cur = (await kvGet(env, key)) || { dev: '', mem: '', n: 0, done: false };
    if (cur.done) return true;
    let budget = BATCH;
    const send = async (tok, m) => fcm(env, pushMsg(env, { token: tok }, m.title, pushBody(m)));
    if (kind === 'bday') {
      const mds = md === '02-28' && !((t.y % 4 === 0 && t.y % 100 !== 0) || t.y % 400 === 0) ? ['02-28', '02-29'] : [md];
      const inList = mds.map((_, i) => '?' + (i + 2)).join(',');
      // phones with the app
      if (cur.dev !== '~') {
        const rows = (await env.DB.prepare(`SELECT id, tok FROM dv_people WHERE id > ?1 AND bday IN (${inList}) AND tok IS NOT NULL ORDER BY id LIMIT ${budget}`).bind(cur.dev, ...mds).all()).results || [];
        for (const r of rows) {
          const m = compose('bday', t, cfg.words, cfg.verses, {}), x = await send(r.tok, m);
          if (x.gone) await env.DB.prepare('UPDATE dv_people SET tok = NULL WHERE id = ?1').bind(r.id).run();
          if (x.ok) cur.n++;
          cur.dev = r.id;
        }
        budget -= rows.length;
        if (rows.length < BATCH) cur.dev = '~';
      }
      // Community members: their phones (Community notifications) and one email
      if (cur.dev === '~' && budget > 0 && cur.mem !== '~') {
        const lim = Math.max(1, Math.floor(budget / 3));
        let rows = [];
        try { rows = (await env.DB.prepare(`SELECT id, name, email FROM comm_members WHERE id > ?1 AND bday IN (${inList}) AND status = 'active' AND id <> 'ubf-daily' ORDER BY id LIMIT ${lim}`).bind(cur.mem, ...mds).all()).results || []; } catch { rows = []; }
        for (const r of rows) {
          const first = String(r.name || '').trim().split(/\s+/)[0] || 'friend', m = compose('bday', t, cfg.words, cfg.verses, { name: first });
          const toks = (await env.DB.prepare('SELECT token FROM comm_tokens WHERE member = ?1 LIMIT 2').bind(r.id).all()).results || [];
          for (const k of toks) { const x = await send(k.token, m); if (x.gone) await env.DB.prepare('DELETE FROM comm_tokens WHERE token = ?1').bind(k.token).run(); }
          if (cfg.settings.chan.email && r.email && env.RESEND_API_KEY && env.EMAIL_FROM) {
            const html = emailShell(m.title, '<p>' + esc(m.text) + '</p>' + (m.verse ? '<p style="border-left:3px solid #F58220;padding-left:12px;color:#333"><em>"' + esc(m.verse.text) + '"</em><br><strong>' + esc(m.verse.ref) + '</strong> (Good News Translation)</p>' : '') + '<p>With love and prayers,<br>The UbongRich Foundation</p><p style="color:#808080;font-size:11px">' + esc(GNT_CREDIT) + '</p>');
            await sendEmail(env, { to: r.email, subject: m.title, html, text: postText(m) }).catch(() => {});
          }
          cur.n++;
          cur.mem = r.id;
        }
        if (rows.length < lim) cur.mem = '~';
      }
      cur.done = cur.dev === '~' && cur.mem === '~';
    } else if (kind === 'mile') {
      // 1 week, 1 to 11 months, then every year, counted from the first day the phone used the website
      const targets = [];
      const back = (days, months, years) => { const d = new Date(Date.UTC(t.y - years, t.m - 1 - months, t.d - days)); if (!days && d.getUTCDate() !== t.d) return; targets.push([d.toISOString().slice(0, 10), days ? 'w1' : months ? 'm' + months : 'y' + years]); };
      back(7, 0, 0);
      for (let i = 1; i <= 11; i++) back(0, i, 0);
      for (let i = 1; i <= 20; i++) back(0, 0, i);
      const map = new Map(targets);
      const rows = (await env.DB.prepare(`SELECT id, tok, first_day, mile FROM dv_people WHERE id > ?1 AND tok IS NOT NULL AND first_day IN (${targets.map((_, i) => '?' + (i + 2)).join(',')}) ORDER BY id LIMIT ${budget}`).bind(cur.dev, ...targets.map((x) => x[0])).all()).results || [];
      for (const r of rows) {
        const tag = map.get(r.first_day), stamp = tag + ':' + dayKey(t);
        cur.dev = r.id;
        if (!tag || r.mile === stamp) continue;
        const n = +tag.slice(1), kindW = tag === 'w1' ? 'week1' : tag[0] === 'm' ? 'months' : 'years';
        const label = tag === 'w1' ? 'one week' : tag[0] === 'm' ? (n === 1 ? 'one month' : n + ' months') : n === 1 ? 'one year' : n + ' years';
        const m = compose(kindW, t, cfg.words, cfg.verses, { n: label });
        const x = await send(r.tok, m);
        if (x.gone) await env.DB.prepare('UPDATE dv_people SET tok = NULL WHERE id = ?1').bind(r.id).run();
        if (x.ok) { cur.n++; await env.DB.prepare('UPDATE dv_people SET mile = ?2 WHERE id = ?1').bind(r.id, stamp).run(); }
      }
      cur.done = rows.length < budget;
    }
    await kvSet(env, key, cur);
    if (cur.done) await logIt(env, kind, { title: kind === 'bday' ? 'Birthday wishes' : 'Time with us', text: cur.n + ' personal message' + (cur.n === 1 ? '' : 's') + ' sent' }, ['push'].concat(kind === 'bday' && cfg.settings.chan.email ? ['email'] : []), cur.n);
    return cur.done;
  }

  // ---------- the cron: called every minute
  async function tick(env, ctx, nowMs) {
    if (!env.DB) return;
    const now = nowMs || Date.now(), cfg = await config(env, true);
    if (!cfg.settings.on) return;
    const t = lagos(now), dk = dayKey(t), done = (await kvGet(env, 'done:' + dk)) || {};
    let changed = false;
    for (const p of plan(t, cfg)) {
      if (done[p.kind] || p.at == null || t.min < p.at) continue;
      if (!p.personal && (t.min - p.at) * 60e3 > LATE_MS) { done[p.kind] = 'late'; changed = true; continue; }
      // claim the slot first, so two cron runs at the same minute cannot both send it
      const claim = await env.DB.prepare('INSERT OR IGNORE INTO dv_kv (k, v, at) VALUES (?1, ?2, ?3)').bind('claim:' + dk + ':' + p.kind, '1', now).run();
      if (!p.personal && !(claim.meta && claim.meta.changes)) { done[p.kind] = 'other'; changed = true; continue; }
      if (p.personal) { if (await personal(env, p.kind, t, cfg)) { done[p.kind] = 'sent'; changed = true; } break; }
      const m = compose(p.kind, t, cfg.words, cfg.verses);
      if (m) await broadcast(env, ctx, m, p.kind, cfg.settings, 'automatic', t);
      done[p.kind] = 'sent'; changed = true;
      break; // one broadcast a minute keeps each run small
    }
    if (changed) await kvSet(env, 'done:' + dk, done);
    // tidy up once a day: keys older than 10 days and history older than 400 days
    if (t.min === 3 * 60 + 17) {
      const old = Date.now() - 10 * 864e5;
      await env.DB.batch([
        env.DB.prepare("DELETE FROM dv_kv WHERE (k LIKE 'done:%' OR k LIKE 'cur:%' OR k LIKE 'claim:%') AND at < ?1").bind(old),
        env.DB.prepare('DELETE FROM dv_log WHERE at < ?1').bind(Date.now() - 400 * 864e5),
      ]);
    }
  }

  // ---------- website
  // the word for right now: the latest regular or special message whose time has come today, else today's morning word
  function current(t, cfg) {
    const p = plan(t, cfg).filter((x) => !x.personal);
    const past = p.filter((x) => x.at != null && x.at <= t.min);
    const pick = past.length ? past[past.length - 1] : p.find((x) => x.kind.startsWith('sp:')) || { kind: t.wd === 3 && cfg.settings.slots.wed.on ? 'wed' : 'morning' };
    return compose(pick.kind, t, cfg.words, cfg.verses);
  }
  let todayCache = null;
  async function today(req, env) {
    if (!env.DB) return { on: false };
    const t = lagos(Date.now()), slotKey = dayKey(t) + ':' + Math.floor(t.min / 5);
    if (todayCache && todayCache.k === slotKey) return todayCache.v;
    const cfg = await config(env);
    const S = cfg.settings;
    const v = !S.on || !S.chan.site ? { on: false } : {
      on: true, word: current(t, cfg), credit: GNT_CREDIT,
      // words the website uses for a person's own birthday and "time with us" messages, worked out on the phone itself
      personal: { bday: S.slots.bday.on ? cfg.words.bday : null, week1: S.slots.mile.on ? cfg.words.week1 : null, months: S.slots.mile.on ? cfg.words.months : null, years: S.slots.mile.on ? cfg.words.years : null, verses: ['birthday', 'thanks'].map((th) => pickVerse(cfg.verses, th, dayNo(t))).filter(Boolean).map((x) => ({ ref: x.ref, text: x.text })) },
    };
    todayCache = { k: slotKey, v };
    return v;
  }
  // a phone tells us its notification token, birthday (optional) and first visit, for personal messages
  async function meSave(req, env) {
    await rateLimit(env, req, 'dvme', 20, 600);
    const b = await readJson(req, 5000), id = String(b.d || '');
    if (!DEV_ID.test(id)) throw new HttpError(400, 'Invalid request.');
    if (!env.DB) return { ok: true, stored: false };
    await schema(env);
    const tok = b.t === undefined ? undefined : TOK_RE.test(String(b.t || '')) ? String(b.t) : null;
    const bd = b.b === undefined ? undefined : bdayOf(b.b);
    if (bd === false) throw new HttpError(422, 'Please choose a real day and month for your birthday.');
    let first = Number(b.f) || 0;
    if (first < Date.UTC(2024, 0, 1) || first > Date.now() + 864e5) first = Date.now();
    const fd = dayKey(lagos(first)), now = Date.now();
    const row = await env.DB.prepare('SELECT * FROM dv_people WHERE id = ?1').bind(id).first();
    if (!row) await env.DB.prepare('INSERT INTO dv_people (id, tok, bday, first_day, at) VALUES (?1, ?2, ?3, ?4, ?5)').bind(id, tok || null, bd || null, fd, now).run();
    else await env.DB.prepare('UPDATE dv_people SET tok = ?2, bday = ?3, first_day = ?4, at = ?5 WHERE id = ?1').bind(id, tok === undefined ? row.tok : tok, bd === undefined ? row.bday : bd, row.first_day && row.first_day < fd ? row.first_day : fd, now).run();
    return { ok: true };
  }

  // ---------- admin
  async function aInfo(req, env) {
    await who(req, env, VIEW);
    if (!env.DB) return { d1: false };
    const cfg = await config(env, true), t = lagos(Date.now());
    const week = [];
    for (let i = 0; i < 8; i++) {
      const d = lagos(Date.now() + i * 864e5);
      week.push({ date: dayKey(d), wd: d.wd, items: plan(d, cfg).map((p) => ({ kind: p.kind, at: p.at, label: p.label, personal: !!p.personal, title: p.personal ? '' : (compose(p.kind, d, cfg.words, cfg.verses) || {}).title })) });
    }
    const log = (await env.DB.prepare('SELECT id, at, kind, title, body, chan, n, by FROM dv_log ORDER BY at DESC LIMIT 40').all()).results || [];
    const c = await env.DB.prepare('SELECT COUNT(*) AS phones, SUM(CASE WHEN bday IS NOT NULL THEN 1 ELSE 0 END) AS bdays, SUM(CASE WHEN tok IS NOT NULL THEN 1 ELSE 0 END) AS reach FROM dv_people').first() || {};
    let mem = {};
    try { mem = await env.DB.prepare("SELECT COUNT(*) AS bdays, SUM(CASE WHEN bday = ?1 THEN 1 ELSE 0 END) AS today FROM comm_members WHERE bday IS NOT NULL AND status = 'active'").bind(mdOf(t)).first() || {}; } catch { mem = {}; }
    const tp = await env.DB.prepare('SELECT COUNT(*) AS n FROM dv_people WHERE bday = ?1 AND tok IS NOT NULL').bind(mdOf(t)).first() || {};
    return {
      d1: true, settings: cfg.settings, words: cfg.words, verses: cfg.verses, slots: SLOTS, credit: GNT_CREDIT, now: current(t, cfg), week, log,
      stats: { phones: c.phones || 0, phoneBdays: c.bdays || 0, reach: c.reach || 0, memberBdays: mem.bdays || 0, bdaysToday: (mem.today || 0) + (tp.n || 0) },
      easter: easterMd(t.y), today: dayKey(t),
    };
  }
  async function aSave(req, env) {
    const u = await who(req, env, EDIT_ROLES);
    if (!env.DB) throw new HttpError(503, 'The database is not connected.');
    await schema(env);
    const b = await readJson(req, 400000), what = [];
    if (b.settings) { await kvSet(env, 'settings', cleanSettings(b.settings)); what.push('settings'); }
    if (b.words) { await kvSet(env, 'words', cleanWords(b.words)); what.push('messages'); }
    if (b.verses) { await kvSet(env, 'verses', cleanVerses(b.verses)); what.push('verses'); }
    if (b.reset === 'words' || b.reset === 'verses') { await env.DB.prepare('DELETE FROM dv_kv WHERE k = ?1').bind(b.reset).run(); what.push('reset ' + b.reset); }
    if (!what.length) throw new HttpError(400, 'Nothing to save.');
    cache = null; todayCache = null;
    await audit(env, u, 'daily_word_saved', what.join(', '));
    return { ok: true, ...(await aInfo(req, env)) };
  }
  async function aPreview(req, env) {
    await who(req, env, VIEW);
    const b = await readJson(req, 2000), cfg = await config(env, true);
    let ms = Date.now();
    if (/^\d{4}-\d{2}-\d{2}$/.test(b.date || '')) ms = Date.parse(b.date + 'T08:00:00Z');
    const t = lagos(ms), kind = String(b.kind || 'morning');
    const allowed = ['morning', ...Object.keys(REMINDERS)].includes(kind) || (kind.startsWith('sp:') && cfg.words.specials.some((s) => 'sp:' + s.id === kind));
    if (!allowed) throw new HttpError(400, 'Unknown message.');
    const m = compose(kind, t, cfg.words, cfg.verses, { name: 'Grace', n: kind === 'years' ? '2 years' : '3 months' });
    return { ok: true, msg: m, push: { title: m.title, body: pushBody(m) }, post: postText(m) };
  }
  async function aSend(req, env, ctx) {
    const u = await who(req, env, EDIT_ROLES);
    await rateLimit(env, req, 'dvsend', 4, 600);
    const b = await readJson(req, 2000), cfg = await config(env, true), t = lagos(Date.now()), kind = String(b.kind || '');
    const ok = ['morning', 'wed', 'weekend', 'satEve'].includes(kind) || (kind.startsWith('sp:') && cfg.words.specials.some((s) => 'sp:' + s.id === kind));
    if (!ok) throw new HttpError(400, 'Please choose a message to send.');
    const m = compose(kind, t, cfg.words, cfg.verses);
    // a send from the admin never emails (email updates have their own page), so a test cannot fill everyone's inbox
    const S = { ...cfg.settings, chan: { ...cfg.settings.chan, email: false } };
    if (b.push === false) S.chan.push = false;
    if (b.community === false) S.chan.community = false;
    const sent = await broadcast(env, ctx, m, kind, S, u.email || u.uid, t);
    await audit(env, u, 'daily_word_sent', m.title);
    return { ok: true, sent };
  }

  async function route(req, env, ctx, url, out) {
    const k = req.method + ' ' + url.pathname;
    const map = {
      'GET /api/devotion/today': async () => out(await today(req, env), { 'cache-control': 'public, max-age=120' }),
      'POST /api/devotion/me': async () => out(await meSave(req, env)),
      'POST /api/admin/devotion/info': async () => out(await aInfo(req, env)),
      'POST /api/admin/devotion/save': async () => out(await aSave(req, env)),
      'POST /api/admin/devotion/preview': async () => out(await aPreview(req, env)),
      'POST /api/admin/devotion/send': async () => out(await aSend(req, env, ctx)),
    };
    const f = map[k];
    return f ? f() : null;
  }
  return { route, tick, schema, plan, config };
}
