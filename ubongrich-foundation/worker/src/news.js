// ================= Email updates (newsletter) =================
// People tick "Send me updates" on the donation, book, contact or volunteer forms, or sign up in the footer.
// Stored in Cloudflare D1 (new feature, requested by the owner Dec 2026). Nothing here touches Firestore per visitor.
//
// Sign-up:   pending -> active after they press the button in the confirmation email (double opt-in), or after a
//            successful online payment with the same email address (wait = 1: no confirmation email is sent).
// Sending:   the admin writes an update (one of four designs), sends a test, then sends now or at a set time. Each
//            person gets a row in news_sends; a pump sends 100 at a time through Resend's batch API, right away and
//            then every minute from the cron trigger until done.
// Tracking:  opens (a tiny picture), clicks (links go through /api/news/c/...), one-tap reactions, written replies,
//            delivered / bounced / spam complaints from Resend's webhook (secret RESEND_WEBHOOK_SECRET), and "online now"
//            (someone who came to the site from an email, seen in the last 5 minutes).
// Every email has an unsubscribe link and the one-click List-Unsubscribe header that Gmail and Yahoo require.

export const NEWS_TOPICS = [['stories', 'Stories, outreach and impact'], ['books', 'New books and audiobooks'], ['volunteer', 'Volunteer events'], ['appeals', 'Urgent appeals']];
export const NEWS_SOURCES = ['footer', 'donation', 'pledge', 'book', 'contact', 'volunteer', 'admin', 'import'];
const TOPIC_IDS = NEWS_TOPICS.map((t) => t[0]);
const ALL_TOPICS = ',' + TOPIC_IDS.join(',') + ',';
const ID = /^[0-9A-Z]{12}$/, KEY = /^[0-9a-f]{16}$/, CID = /^c[0-9A-Z]{10}$/;
const EMAIL = /^[^@\s<>"',;()]+@[^@\s<>"',;()]+\.[A-Za-z]{2,}$/;
const ONLINE_MS = 5 * 60e3, BATCH = 100;
const DESIGNS = ['letter', 'photo', 'appeal', 'book'];
const INBOX_TIP = 'If this email went to your Promotions or Spam folder, please move it to your main inbox and add info@ubongrichfoundation.com to your contacts, so you never miss our updates.';
const enc = new TextEncoder();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hexKey = () => [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('');

export function makeNews(H) {
  const { who, json, headers, siteUrl, EDIT_ROLES, emailKey, place, rnd, notifyFoundation, audit, listWhere, rateLimit, readJson, HttpError, esc, sendEmail, timingEq } = H;
  const VIEW_ROLES = [...EDIT_ROLES, 'viewer'];
  const site = (env) => (env.SITE_URL || '').replace(/\/$/, '') || 'https://ubongrichfoundation.com';
  const newId = () => rnd(12).slice(0, 12).toUpperCase();
  const campId = () => 'c' + rnd(10).slice(0, 10).toUpperCase();

  let schemaOk = false;
  async function schema(env) {
    if (schemaOk) return;
    await env.DB.batch([
      env.DB.prepare('CREATE TABLE IF NOT EXISTS news_subs (id TEXT PRIMARY KEY, ekey TEXT NOT NULL UNIQUE, email TEXT NOT NULL, name TEXT, status TEXT NOT NULL, wait INTEGER NOT NULL DEFAULT 0, source TEXT, topics TEXT, lang TEXT, k TEXT NOT NULL, country TEXT, created INTEGER NOT NULL, confirmed INTEGER, unsub INTEGER, unsub_why TEXT, confirm_sent INTEGER, sent INTEGER NOT NULL DEFAULT 0, opens INTEGER NOT NULL DEFAULT 0, clicks INTEGER NOT NULL DEFAULT 0, last_open INTEGER, last_click INTEGER, last_seen INTEGER)'),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS news_subs_status ON news_subs (status, created)'),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS news_subs_seen ON news_subs (last_seen)'),
      env.DB.prepare('CREATE TABLE IF NOT EXISTS news_camps (id TEXT PRIMARY KEY, subject TEXT, preheader TEXT, design TEXT, audience TEXT, status TEXT NOT NULL, html TEXT, links TEXT, by TEXT, created INTEGER NOT NULL, updated INTEGER, sched INTEGER, started INTEGER, finished INTEGER, total INTEGER NOT NULL DEFAULT 0, err TEXT, wait_until INTEGER)'),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS news_camps_status ON news_camps (status, sched)'),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS news_camps_created ON news_camps (created)'),
      env.DB.prepare('CREATE TABLE IF NOT EXISTS news_sends (cid TEXT NOT NULL, sid TEXT NOT NULL, k TEXT NOT NULL, status TEXT NOT NULL, claim TEXT, claim_at INTEGER, rid TEXT, err TEXT, sent_at INTEGER, delivered_at INTEGER, bounced INTEGER, complained INTEGER, opened_at INTEGER, opens INTEGER NOT NULL DEFAULT 0, clicked_at INTEGER, clicks INTEGER NOT NULL DEFAULT 0, reaction TEXT, reacted_at INTEGER, replied INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (cid, sid))'),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS news_sends_status ON news_sends (cid, status)'),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS news_sends_claim ON news_sends (claim)'),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS news_sends_rid ON news_sends (rid)'),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS news_sends_sid ON news_sends (sid)'),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS news_sends_sent ON news_sends (sent_at)'),
      env.DB.prepare('CREATE TABLE IF NOT EXISTS news_links (cid TEXT NOT NULL, i INTEGER NOT NULL, clicks INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (cid, i))'),
      env.DB.prepare('CREATE TABLE IF NOT EXISTS news_replies (id INTEGER PRIMARY KEY AUTOINCREMENT, cid TEXT, sid TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL, seen INTEGER NOT NULL DEFAULT 0)'),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS news_replies_at ON news_replies (at)'),
      env.DB.prepare('CREATE TABLE IF NOT EXISTS news_kv (k TEXT PRIMARY KEY, v TEXT)'),
    ]);
    schemaOk = true;
  }
  const need = async (env) => { if (!env.DB) throw new HttpError(503, 'Email updates need the Cloudflare D1 database, which is not connected.'); await schema(env); };

  // ---------- settings (welcome email, sender name)
  const SET_DEF = { welcomeOn: true, welcomeSubject: 'Welcome to the UbongRich Foundation family', welcomeBody: 'Dear {{name}},\n\nThank you for joining us. You will now hear first about our outreach, the people your support reaches, new books and ways to help.\n\nWe send a few emails a month at most, and you can change what you get or stop at any time with the links at the bottom of every email.', fromName: 'UbongRich Foundation', inbox: true, dayCap: 80 };
  async function getSet(env) {
    const r = await env.DB.prepare("SELECT v FROM news_kv WHERE k = 'settings'").first();
    let s = {}; try { s = r ? JSON.parse(r.v) : {}; } catch { s = {}; }
    return { ...SET_DEF, ...s };
  }
  // The last email that could not be sent (shown on the admin Overview so the team knows why).
  async function noteMailErr(env, st) {
    const why = st === 'not_configured' ? 'Email sending is not set up (RESEND_API_KEY and EMAIL_FROM).' : String(H.lastEmailError() || 'Resend did not accept the email.').slice(0, 300);
    try { await env.DB.prepare("INSERT INTO news_kv (k, v) VALUES ('mailerr', ?1) ON CONFLICT(k) DO UPDATE SET v = ?1").bind(JSON.stringify({ at: Date.now(), why })).run(); } catch (e) { console.error('news mailerr', e.message); }
  }
  function fromAddr(env, name) {
    const m = /<([^>]+)>/.exec(env.EMAIL_FROM || ''), addr = m ? m[1] : String(env.EMAIL_FROM || '').trim();
    const n = String(name || '').replace(/[<>"\r\n]/g, '').trim().slice(0, 60);
    return n && addr ? `${n} <${addr}>` : env.EMAIL_FROM;
  }

  // ---------- email design (one renderer for preview, test and real sends)
  const IMG_OK = /^(media:[A-Za-z0-9_-]{1,40}|https:\/\/[^\s"'<>]{4,500})$/;
  const imgUrl = (env, v) => { v = String(v || ''); if (!IMG_OK.test(v)) return ''; return v.startsWith('media:') ? site(env) + '/api/media/' + v.slice(6) + '?w=1280' : v; };
  const URL_OK = (u) => /^(https:\/\/|http:\/\/|mailto:|tel:)[^\s"'<>]{1,1000}$/i.test(u);
  // Text the team types: blank line = new paragraph, "- " = bullet, **bold**, [words](https://link), bare links.
  function textHtml(s) {
    const out = [];
    for (const block of String(s || '').replace(/\r/g, '').split(/\n{2,}/)) {
      const lines = block.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim());
      if (!lines.length) continue;
      const fmt = (t) => esc(t)
        .replace(/\*\*([^*]{1,300})\*\*/g, '<b>$1</b>')
        .replace(/\[([^\]]{1,200})\]\(((?:https?:\/\/|mailto:|tel:)[^\s)]{1,1000})\)/g, (m, a, u) => `<a href="${u}" style="color:#E07010;font-weight:700">${a}</a>`)
        .replace(/(^|[\s(])(https:\/\/[^\s<)]{3,1000})/g, (m, pre, u) => `${pre}<a href="${u}" style="color:#E07010">${u.replace(/^https:\/\//, '')}</a>`);
      if (lines.every((l) => /^[-*] /.test(l.trim()))) out.push('<ul style="margin:0 0 16px;padding-left:22px">' + lines.map((l) => '<li style="margin:0 0 6px">' + fmt(l.trim().slice(2)) + '</li>').join('') + '</ul>');
      else out.push('<p style="margin:0 0 16px">' + lines.map(fmt).join('<br>') + '</p>');
    }
    return out.join('');
  }
  const btn = (txt, href, dark) => `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 18px"><tr><td style="border-radius:30px;background:${dark ? '#111111' : '#F58220'}"><a href="${href}" style="display:inline-block;padding:14px 26px;font-weight:700;font-size:16px;color:${dark ? '#ffffff' : '#111111'};text-decoration:none;border-radius:30px">${esc(txt)}</a></td></tr></table>`;
  // Placeholders filled per person: {{name}}, {{OPEN}}, {{R:love|more|meh}}, {{REPLY}}, {{PREFS}}, {{UNSUB}}, {{L:n}} links
  function renderBody(env, d) {
    const tpl = DESIGNS.includes(d.tpl) ? d.tpl : 'letter';
    const img = imgUrl(env, d.image), head = esc(String(d.heading || '').slice(0, 160)), body = textHtml(String(d.body || '').slice(0, 20000));
    const bUrl = URL_OK(String(d.btnUrl || '')) ? esc(d.btnUrl) : '', bTxt = String(d.btnText || '').slice(0, 60);
    const button = bTxt && bUrl ? btn(bTxt, bUrl, false) : '';
    const sign = d.sign === false ? '' : `<p style="margin:10px 0 0">With love and gratitude,<br><b>${esc(String(d.signName || 'The UbongRich Foundation team').slice(0, 80))}</b></p>`;
    const ps = d.ps ? `<p style="margin:18px 0 0;color:#555"><b>P.S.</b> ${esc(String(d.ps).slice(0, 600))}</p>` : '';
    if (tpl === 'photo') return (img ? `<img src="${esc(img)}" alt="" width="600" style="display:block;width:100%;max-width:600px;height:auto;border:0">` : '') + `<div style="padding:28px 30px">${head ? `<h1 style="margin:0 0 14px;font-size:26px;line-height:1.25;color:#111">${head}</h1>` : ''}${body}${button}${sign}${ps}</div>`;
    if (tpl === 'appeal') return `<div style="background:#111111;padding:34px 30px;color:#ffffff">${img ? `<img src="${esc(img)}" alt="" width="540" style="display:block;width:100%;max-width:540px;height:auto;border:0;border-radius:12px;margin:0 0 20px">` : ''}<p style="margin:0 0 8px;color:#F58220;font-weight:700;letter-spacing:2px;font-size:12px">URGENT APPEAL</p>${head ? `<h1 style="margin:0 0 6px;font-size:28px;line-height:1.2;color:#ffffff">${head}</h1>` : ''}</div><div style="padding:26px 30px">${body}${button}${sign}${ps}</div>`;
    if (tpl === 'book') return `<div style="padding:30px 30px 6px;text-align:center;background:#FFF6EE">${img ? `<img src="${esc(img)}" alt="" width="190" style="display:inline-block;width:190px;max-width:60%;height:auto;border:0;border-radius:4px 10px 10px 4px;box-shadow:0 10px 24px rgba(0,0,0,.25)">` : ''}${head ? `<h1 style="margin:20px 0 6px;font-size:26px;line-height:1.25;color:#111">${head}</h1>` : ''}</div><div style="padding:22px 30px">${body}<div style="text-align:center">${button}</div>${sign}${ps}</div>`;
    return `<div style="padding:30px">${head ? `<h1 style="margin:0 0 16px;font-size:26px;line-height:1.25;color:#111">${head}</h1>` : ''}${img ? `<img src="${esc(img)}" alt="" width="540" style="display:block;width:100%;max-width:540px;height:auto;border:0;border-radius:12px;margin:0 0 18px">` : ''}${body}${button}${sign}${ps}</div>`;
  }
  // Inbox-friendly branded email (Dec 2026): keeps the logo, brand colours and the chosen design, but leaves out what
  // pushes Gmail towards Promotions most: the hidden open-tracking picture, the row of reaction buttons and heavy dark
  // banners. A "just reply" line invites replies, which teach Gmail that people want these emails.
  function renderPlain(env, d, preheader, opts = {}) {
    const S = site(env), host = S.replace(/^https:\/\//, '');
    const reply = opts.reactions !== false ? `<tr><td style="padding:0 30px 26px"><p style="margin:0;padding:14px 16px;background:#FFF6EE;border-left:4px solid #F58220;border-radius:8px;font-size:15px;color:#333333">Just reply to this email if you have a question or a word for us. We read every message.</p></td></tr>` : '';
    return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><title>UbongRich Foundation</title></head>`
      + `<body style="margin:0;padding:0;background:#F4F4F4"><span style="display:none!important;visibility:hidden;opacity:0;height:0;width:0;overflow:hidden;mso-hide:all">${esc(String(preheader || '').slice(0, 200))}</span>`
      + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F4F4"><tr><td align="center" style="padding:22px 10px">`
      + `<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#ffffff;border-radius:16px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.6;color:#222222">`
      + `<tr><td style="height:5px;background:#F58220;font-size:0;line-height:0">&nbsp;</td></tr>`
      + `<tr><td style="padding:20px 30px 16px;border-bottom:1px solid #F0F0F0"><img src="${S}/img/app-icon-192-df8ede50.png" alt="" width="40" height="40" style="vertical-align:middle;border:0;border-radius:10px"> <span style="vertical-align:middle;font-weight:700;font-size:17px;letter-spacing:1px;color:#111111">UBONGRICH <span style="color:#F58220">FOUNDATION</span></span></td></tr>`
      + `<tr><td>${renderBody(env, d)}</td></tr>` + reply
      + `<tr><td style="background:#FAFAFA;border-top:1px solid #F0F0F0;padding:20px 30px;color:#777777;font-size:12px;line-height:1.6;text-align:center"><p style="margin:0 0 6px;color:#111111;font-weight:700;font-size:13px">Seeing the Invisible. Hearing the Unheard. Restoring Hope.</p><p style="margin:0 0 6px">UbongRich Foundation &middot; <a href="${S}" style="color:#E07010">${host}</a> &middot; <a href="mailto:info@ubongrichfoundation.com" style="color:#E07010">info@ubongrichfoundation.com</a></p><p style="margin:0">You get this email because you asked for updates from UbongRich Foundation.<br><a href="{{PREFS}}" style="color:#777777">Choose what you get</a> &middot; <a href="{{UNSUB}}" style="color:#777777">Unsubscribe</a></p></td></tr>`
      + `</table></td></tr></table></body></html>`;
  }
  function renderEmail(env, d, preheader, opts = {}) {
    if (opts.plain) return renderPlain(env, d, preheader, opts);
    const S = site(env), react = opts.reactions !== false;
    const r = (v, t) => `<a href="{{R:${v}}}" style="display:inline-block;margin:4px;padding:9px 16px;border:2px solid #F58220;border-radius:30px;color:#111111;text-decoration:none;font-weight:700;font-size:14px">${t}</a>`;
    return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><title>UbongRich Foundation</title></head>`
      + `<body style="margin:0;padding:0;background:#F2F2F2"><span style="display:none!important;visibility:hidden;opacity:0;height:0;width:0;overflow:hidden;mso-hide:all">${esc(String(preheader || '').slice(0, 200))}&#8204;&nbsp;&#8204;&nbsp;&#8204;&nbsp;</span>`
      + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F2F2F2"><tr><td align="center" style="padding:20px 10px">`
      + `<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#ffffff;border-radius:16px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.6;color:#222222">`
      + `<tr><td style="background:#111111;padding:16px 24px"><a href="${S}" style="text-decoration:none"><img src="${S}/img/app-icon-192-df8ede50.png" alt="" width="38" height="38" style="vertical-align:middle;border:0;border-radius:9px"> <span style="vertical-align:middle;color:#ffffff;font-weight:700;font-size:17px;letter-spacing:1px">UBONGRICH <span style="color:#F58220">FOUNDATION</span></span></a></td></tr>`
      + `<tr><td>${renderBody(env, d)}</td></tr>`
      + (react ? `<tr><td style="padding:6px 24px 22px;text-align:center;border-top:1px solid #F2F2F2"><p style="margin:16px 0 8px;font-weight:700;color:#111">How did you find this update?</p>${r('love', 'Loved it')}${r('more', 'Tell me more')}${r('meh', 'Not for me')}<p style="margin:12px 0 0"><a href="{{REPLY}}" style="color:#E07010;font-weight:700">Write back to us</a></p></td></tr>` : '')
      + `<tr><td style="background:#111111;padding:20px 24px;color:#bbbbbb;font-size:12px;line-height:1.6;text-align:center"><p style="margin:0 0 6px;color:#ffffff;font-weight:700">Seeing the Invisible. Hearing the Unheard. Restoring Hope.</p><p style="margin:0 0 6px">UbongRich Foundation &middot; <a href="${S}" style="color:#F58220">${S.replace(/^https:\/\//, '')}</a> &middot; <a href="mailto:info@ubongrichfoundation.com" style="color:#F58220">info@ubongrichfoundation.com</a></p><p style="margin:0">You get this email because you asked for updates from UbongRich Foundation.<br><a href="{{PREFS}}" style="color:#ffffff">Choose what you get</a> &middot; <a href="{{UNSUB}}" style="color:#ffffff">Unsubscribe</a></p></td></tr>`
      + `</table></td></tr></table><img src="{{OPEN}}" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0"></body></html>`;
  }
  // Links in the campaign become {{L:n}} so each person's click can be counted; the real address stays on the server.
  function linkify(html) {
    const links = [];
    const out = html.replace(/href="((?:https?:\/\/)[^"]+)"/g, (m, u) => {
      const real = u.replace(/&amp;/g, '&');
      let i = links.indexOf(real); if (i < 0) { i = links.length; links.push(real); }
      return `href="{{L:${i}}}"`;
    });
    return { html: out, links };
  }
  const firstName = (n) => String(n || '').trim().split(/\s+/)[0] || 'friend';
  function personalize(env, html, p) {
    const S = site(env), base = `${S}/api/news`;
    return html
      .replace(/\{\{name\}\}/gi, esc(firstName(p.name)))
      .replace(/\{\{full_name\}\}/gi, esc(String(p.name || 'friend')))
      .replace(/\{\{L:(\d+)\}\}/g, (m, i) => p.cid ? `${base}/c/${p.cid}/${p.sid}/${p.k}?i=${i}` : (p.links && p.links[i] ? esc(p.links[i]) : S))
      .replace(/\{\{R:(love|more|meh)\}\}/g, (m, v) => p.cid ? `${base}/r/${p.cid}/${p.sid}/${p.k}?v=${v}` : `${S}/?news=thanks&v=${v}`)
      .replace(/\{\{REPLY\}\}/g, p.cid ? `${S}/?news=reply&c=${p.cid}&s=${p.sid}&k=${p.k}` : `${S}/#contact`)
      .replace(/\{\{PREFS\}\}/g, p.sk ? `${S}/?news=prefs&s=${p.sid}&k=${p.sk}` : `${S}/?news=prefs`)
      .replace(/\{\{UNSUB\}\}/g, p.sk ? `${S}/?news=unsub&s=${p.sid}&k=${p.sk}` : `${S}/?news=unsub`)
      .replace(/\{\{OPEN\}\}/g, p.cid ? `${base}/o/${p.cid}/${p.sid}/${p.k}` : `${S}/img/app-icon-192-df8ede50.png`);
  }
  const plainText = (d, p, env) => [String(d.heading || ''), String(d.body || '').replace(/\*\*/g, '').replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)').replace(/\{\{name\}\}/gi, firstName(p.name)), d.btnText && d.btnUrl ? d.btnText + ': ' + d.btnUrl : '', d.ps ? 'P.S. ' + d.ps : '', 'Unsubscribe: ' + (p.sk ? `${site(env)}/?news=unsub&s=${p.sid}&k=${p.sk}` : site(env))].filter((x) => x !== undefined).join('\n\n');
  function cleanDesign(d) {
    d = d && typeof d === 'object' ? d : {};
    return { tpl: DESIGNS.includes(d.tpl) ? d.tpl : 'letter', heading: String(d.heading || '').slice(0, 160), image: IMG_OK.test(String(d.image || '')) ? String(d.image) : '', body: String(d.body || '').slice(0, 20000), btnText: String(d.btnText || '').slice(0, 60), btnUrl: URL_OK(String(d.btnUrl || '')) ? String(d.btnUrl) : '', ps: String(d.ps || '').slice(0, 600), signName: String(d.signName || '').slice(0, 80), sign: d.sign !== false };
  }
  function cleanAudience(a) {
    a = a && typeof a === 'object' ? a : {};
    const kind = ['all', 'topic', 'source', 'nonopeners', 'engaged', 'new'].includes(a.kind) ? a.kind : 'all';
    return { kind, topic: TOPIC_IDS.includes(a.topic) ? a.topic : '', source: NEWS_SOURCES.includes(a.source) ? a.source : '', of: CID.test(String(a.of || '')) ? a.of : '' };
  }
  function audienceSql(a) {
    const w = ["s.status = 'active'"], p = [];
    if (a.kind === 'topic' && a.topic) { w.push('s.topics LIKE ?'); p.push('%,' + a.topic + ',%'); }
    if (a.kind === 'source' && a.source) { w.push('s.source = ?'); p.push(a.source); }
    if (a.kind === 'nonopeners') { w.push("s.id IN (SELECT sid FROM news_sends WHERE cid = ? AND status = 'sent' AND opened_at IS NULL AND clicks = 0)"); p.push(a.of || '-'); }
    if (a.kind === 'engaged') { w.push('(s.last_open > ? OR s.last_click > ?)'); const t = Date.now() - 90 * 864e5; p.push(t, t); }
    if (a.kind === 'new') { w.push('s.confirmed > ?'); p.push(Date.now() - 30 * 864e5); }
    return { w: w.join(' AND '), p };
  }

  // ---------- adding people
  // confirm: 'email' sends the confirmation email; 'wait' waits for a successful payment with this email.
  async function add(env, req, { email, name, source, topics, lang, confirm }) {
    if (!env.DB) return { ok: false };
    await schema(env);
    email = String(email || '').trim().toLowerCase();
    if (!EMAIL.test(email) || email.length > 254) throw new HttpError(422, 'Please check the highlighted fields.', { email: 'Please enter a valid email address.' });
    const ekey = emailKey(email); if (!ekey) throw new HttpError(422, 'Please enter a valid email address.', { email: 'Please enter a valid email address.' });
    const tp = Array.isArray(topics) ? topics.filter((t) => TOPIC_IDS.includes(t)) : [];
    const topicStr = tp.length ? ',' + tp.join(',') + ',' : ALL_TOPICS;
    const src = NEWS_SOURCES.includes(source) ? source : 'footer', now = Date.now(), L = req ? place(req) : { country: '' };
    const nm = String(name || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 100), lg = String(lang || '').replace(/[^a-z-]/g, '').slice(0, 8);
    const cur = await env.DB.prepare('SELECT id, status, k, confirm_sent, name FROM news_subs WHERE ekey = ?1').bind(ekey).first();
    if (cur && cur.status === 'active') return { ok: true, status: 'active' };
    if (cur && (cur.status === 'bounced' || cur.status === 'complained')) return { ok: true, status: 'blocked' };
    let id = cur ? cur.id : newId(), k = cur ? cur.k : hexKey();
    const wait = confirm === 'wait' ? 1 : 0;
    if (cur) await env.DB.prepare("UPDATE news_subs SET status = 'pending', wait = CASE WHEN ?2 = 1 THEN 1 ELSE wait END, name = COALESCE(NULLIF(?3, ''), name), source = ?4, topics = ?5, lang = COALESCE(NULLIF(?6, ''), lang), unsub = NULL, unsub_why = NULL WHERE id = ?1").bind(id, wait, nm, src, topicStr, lg).run();
    else await env.DB.prepare("INSERT INTO news_subs (id, ekey, email, name, status, wait, source, topics, lang, k, country, created) VALUES (?1, ?2, ?3, ?4, 'pending', ?5, ?6, ?7, ?8, ?9, ?10, ?11)").bind(id, ekey, email, nm, wait, src, topicStr, lg, k, L.country || '', now).run();
    if (confirm === 'wait') return { ok: true, status: 'pending' };
    if (cur && cur.confirm_sent && now - cur.confirm_sent < 10 * 60e3) return { ok: true, status: 'pending' };
    const link = `${site(env)}/?news=confirm&s=${id}&k=${k}`;
    const html = renderEmail(env, { tpl: 'letter', heading: 'Please confirm your email', body: `Dear ${nm ? firstName(nm) : 'friend'},\n\nThank you for asking to hear from UbongRich Foundation. Please press the button below to confirm that this is your email address. If you did not ask for this, you can ignore this email and you will not hear from us again.`, btnText: 'Yes, send me updates', btnUrl: link, sign: true, ps: INBOX_TIP }, 'One tap to confirm your updates from UbongRich Foundation.', { reactions: false, plain: true });
    const lk = linkify(html);
    const st = await sendEmail(env, { to: email, subject: 'Please confirm: updates from UbongRich Foundation', html: personalize(env, lk.html, { links: lk.links, sid: id, sk: k, name: nm }), text: `Please confirm your email address: ${link}\n\nIf you did not ask for this, ignore this email.\n\nP.S. ${INBOX_TIP}` });
    if (st === 'sent') await env.DB.prepare('UPDATE news_subs SET confirm_sent = ?2 WHERE id = ?1').bind(id, now).run();
    else await noteMailErr(env, st);
    return { ok: true, status: 'pending', email: st };
  }
  // After a verified payment: anyone who ticked the box with this email and is waiting becomes active.
  async function activate(env, email) {
    if (!env.DB || !email) return;
    try { await schema(env); const ekey = emailKey(email); const r = await env.DB.prepare("UPDATE news_subs SET status = 'active', confirmed = ?2 WHERE ekey = ?1 AND status = 'pending' AND wait = 1").bind(ekey, Date.now()).run(); if (r.meta && r.meta.changes) await welcome(env, ekey).catch((e) => console.error('news welcome', e.message)); }
    catch (e) { console.error('news activate', e.message); }
  }
  async function welcome(env, ekey) {
    const s = await getSet(env); if (!s.welcomeOn) return;
    const p = await env.DB.prepare("SELECT id, email, name, k FROM news_subs WHERE ekey = ?1 AND status = 'active'").bind(ekey).first(); if (!p) return;
    const d = { tpl: 'letter', heading: 'Welcome to the family', body: s.welcomeBody, btnText: 'See our latest stories', btnUrl: site(env) + '/#stories', sign: true, ps: INBOX_TIP };
    const raw = linkify(renderEmail(env, d, 'Thank you for joining UbongRich Foundation.', { reactions: false, plain: true }));
    await sendEmail(env, { to: p.email, subject: String(s.welcomeSubject || SET_DEF.welcomeSubject).slice(0, 150), html: personalize(env, raw.html, { links: raw.links, sid: p.id, sk: p.k, name: p.name }), text: plainText(d, { name: p.name, sid: p.id, sk: p.k }, env) });
  }

  // ---------- public endpoints
  const subBy = async (env, s, k) => (ID.test(String(s || '')) && KEY.test(String(k || '')) ? env.DB.prepare('SELECT * FROM news_subs WHERE id = ?1 AND k = ?2').bind(s, k).first() : null);
  const mask = (e) => { const [a, d] = String(e || '').split('@'); return a && d ? a.slice(0, 2) + '***@' + d : ''; };
  async function subscribe(req, env) {
    await rateLimit(env, req, 'newssub', 6, 600);
    const b = await readJson(req, 3000);
    if (b.website) throw new HttpError(400, 'Invalid request.');
    if (!env.DB) throw new HttpError(503, 'Sign-up is not available right now. Please try again later.');
    const r = await add(env, req, { email: b.email, name: b.name, source: b.source, topics: b.topics, lang: b.lang, confirm: 'email' });
    return { ok: true, status: r.status === 'active' ? 'active' : r.email && r.email !== 'sent' ? 'email_failed' : 'check_email' };
  }
  async function confirm(req, env) {
    await rateLimit(env, req, 'newsconf', 20, 600);
    const b = await readJson(req, 500); await need(env);
    const p = await subBy(env, b.s, b.k); if (!p) throw new HttpError(404, 'This link is not valid any more. Please sign up again.');
    if (p.status === 'bounced' || p.status === 'complained') throw new HttpError(409, 'We cannot send emails to this address. Please contact us.');
    const was = p.status;
    if (was !== 'active') { await env.DB.prepare("UPDATE news_subs SET status = 'active', confirmed = ?2, unsub = NULL, last_seen = ?2 WHERE id = ?1").bind(p.id, Date.now()).run(); await welcome(env, p.ekey).catch((e) => console.error('news welcome', e.message)); }
    return { ok: true, already: was === 'active', ...publicSub({ ...p, status: 'active' }) };
  }
  const publicSub = (p) => ({ email: mask(p.email), name: p.name || '', status: p.status, topics: TOPIC_IDS.filter((t) => String(p.topics || ALL_TOPICS).split(',').includes(t)), allTopics: NEWS_TOPICS });
  async function prefs(req, env) {
    await rateLimit(env, req, 'newspref', 30, 600);
    const b = await readJson(req, 3000); await need(env);
    const p = await subBy(env, b.s, b.k); if (!p) throw new HttpError(404, 'This link is not valid any more.');
    if (b.save) {
      const tp = Array.isArray(b.topics) ? b.topics.filter((t) => TOPIC_IDS.includes(t)) : [];
      if (!tp.length) throw new HttpError(422, 'Please choose at least one kind of update, or press Unsubscribe.');
      const nm = String(b.name || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 100);
      await env.DB.prepare("UPDATE news_subs SET topics = ?2, name = COALESCE(NULLIF(?3, ''), name), status = CASE WHEN status IN ('unsub', 'pending') THEN 'active' ELSE status END, confirmed = COALESCE(confirmed, ?4), unsub = NULL WHERE id = ?1 AND status NOT IN ('bounced', 'complained')").bind(p.id, ',' + tp.join(',') + ',', nm, Date.now()).run();
      const q = await env.DB.prepare('SELECT * FROM news_subs WHERE id = ?1').bind(p.id).first();
      return { ok: true, saved: true, ...publicSub(q) };
    }
    return { ok: true, ...publicSub(p) };
  }
  async function unsub(env, p, why) {
    await env.DB.prepare("UPDATE news_subs SET status = 'unsub', unsub = ?2, unsub_why = ?3 WHERE id = ?1 AND status IN ('active', 'pending')").bind(p.id, Date.now(), String(why || '').slice(0, 200)).run();
  }
  async function unsubApi(req, env) {
    await rateLimit(env, req, 'newsun', 20, 600);
    const b = await readJson(req, 1000); await need(env);
    const p = await subBy(env, b.s, b.k); if (!p) throw new HttpError(404, 'This link is not valid any more.');
    await unsub(env, p, ['too_many', 'not_relevant', 'never_asked', 'other'].includes(b.why) ? b.why : '');
    return { ok: true, email: mask(p.email) };
  }
  // List-Unsubscribe one-click (RFC 8058): mail apps POST here without opening the site.
  async function oneClick(req, env, sid, k) {
    await need(env);
    const p = await subBy(env, sid, k);
    if (req.method === 'POST') { if (p) await unsub(env, p, 'one_click'); return new Response('Unsubscribed', { status: 200, headers: headers(req, env, { 'content-type': 'text/plain; charset=utf-8' }) }); }
    return Response.redirect(`${site(env)}/?news=unsub&s=${encodeURIComponent(sid)}&k=${encodeURIComponent(k)}`, 302);
  }
  const GIF = Uint8Array.from(atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'), (c) => c.charCodeAt(0));
  const okSend = (cid, sid, k) => CID.test(cid) && ID.test(sid) && KEY.test(k);
  function markOpen(env, cid, sid, k, now) {
    return env.DB.batch([
      env.DB.prepare('UPDATE news_subs SET opens = opens + 1, last_open = ?1 WHERE id = ?2 AND EXISTS (SELECT 1 FROM news_sends WHERE cid = ?3 AND sid = ?2 AND k = ?4 AND opened_at IS NULL)').bind(now, sid, cid, k),
      env.DB.prepare('UPDATE news_sends SET opens = opens + 1, opened_at = COALESCE(opened_at, ?1) WHERE cid = ?2 AND sid = ?3 AND k = ?4').bind(now, cid, sid, k),
    ]);
  }
  async function open(req, env, ctx, cid, sid, k) {
    if (env.DB && okSend(cid, sid, k)) ctx.waitUntil(schema(env).then(() => markOpen(env, cid, sid, k, Date.now())).catch((e) => console.error('news open', e.message)));
    return new Response(GIF, { headers: { 'content-type': 'image/gif', 'cache-control': 'no-store, private', 'x-content-type-options': 'nosniff' } });
  }
  let CAMP_LINKS = new Map();
  async function campLinks(env, cid) {
    const c = CAMP_LINKS.get(cid); if (c) return c;
    const r = await env.DB.prepare('SELECT links FROM news_camps WHERE id = ?1').bind(cid).first();
    let l = []; try { l = r && r.links ? JSON.parse(r.links) : []; } catch { l = []; }
    if (CAMP_LINKS.size > 200) CAMP_LINKS = new Map();
    CAMP_LINKS.set(cid, l); return l;
  }
  async function click(req, env, ctx, cid, sid, k) {
    const S = site(env), i = Math.floor(Number(new URL(req.url).searchParams.get('i')));
    if (!env.DB || !okSend(cid, sid, k)) return Response.redirect(S + '/', 302);
    await schema(env);
    const links = await campLinks(env, cid), target = Number.isInteger(i) && i >= 0 && i < links.length ? links[i] : '';
    const row = await env.DB.prepare('SELECT s.k AS sk FROM news_sends n JOIN news_subs s ON s.id = n.sid WHERE n.cid = ?1 AND n.sid = ?2 AND n.k = ?3').bind(cid, sid, k).first();
    if (row && target) {
      const now = Date.now();
      ctx.waitUntil(env.DB.batch([
        env.DB.prepare('UPDATE news_subs SET clicks = clicks + 1, last_click = ?1, last_seen = ?1 WHERE id = ?2').bind(now, sid),
        env.DB.prepare('UPDATE news_subs SET opens = opens + 1, last_open = ?1 WHERE id = ?2 AND EXISTS (SELECT 1 FROM news_sends WHERE cid = ?3 AND sid = ?2 AND opened_at IS NULL)').bind(now, sid, cid),
        env.DB.prepare('UPDATE news_sends SET clicks = clicks + 1, clicked_at = COALESCE(clicked_at, ?1), opened_at = COALESCE(opened_at, ?1) WHERE cid = ?2 AND sid = ?3').bind(now, cid, sid),
        env.DB.prepare('INSERT INTO news_links (cid, i, clicks) VALUES (?1, ?2, 1) ON CONFLICT(cid, i) DO UPDATE SET clicks = clicks + 1').bind(cid, i),
      ]).catch((e) => console.error('news click', e.message)));
    }
    if (!target) return Response.redirect(S + '/', 302);
    let to = target;
    // On our own website, carry a small marker so the team can see who is on the site right now.
    try { const u = new URL(target); if (row && u.origin === new URL(S).origin) { u.searchParams.set('ubn', sid + '.' + row.sk); to = u.toString(); } } catch { /* mailto: or tel: */ }
    return new Response(null, { status: 302, headers: { location: to, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
  }
  async function react(req, env, ctx, cid, sid, k) {
    const S = site(env), v = new URL(req.url).searchParams.get('v');
    const val = ['love', 'more', 'meh'].includes(v) ? v : '';
    if (env.DB && okSend(cid, sid, k) && val) {
      await schema(env); const now = Date.now();
      await env.DB.batch([
        env.DB.prepare('UPDATE news_subs SET opens = opens + 1, last_open = ?1, last_seen = ?1 WHERE id = ?2 AND EXISTS (SELECT 1 FROM news_sends WHERE cid = ?3 AND sid = ?2 AND k = ?5 AND opened_at IS NULL)').bind(now, sid, cid, val, k),
        env.DB.prepare('UPDATE news_sends SET reaction = ?4, reacted_at = ?1, opened_at = COALESCE(opened_at, ?1) WHERE cid = ?2 AND sid = ?3 AND k = ?5').bind(now, cid, sid, val, k),
      ]).catch((e) => console.error('news react', e.message));
    }
    return Response.redirect(`${S}/?news=thanks&v=${val}&c=${encodeURIComponent(cid)}&s=${encodeURIComponent(sid)}&k=${encodeURIComponent(k)}`, 302);
  }
  async function reply(req, env) {
    await rateLimit(env, req, 'newsrep', 5, 600);
    const b = await readJson(req, 6000); await need(env);
    const cid = String(b.c || ''), sid = String(b.s || ''), k = String(b.k || ''), text = String(b.text || '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, 3000);
    if (!okSend(cid, sid, k)) throw new HttpError(404, 'This link is not valid any more.');
    if (text.length < 2) throw new HttpError(422, 'Please write your message.', { text: 'Please write your message.' });
    const row = await env.DB.prepare('SELECT s.name, s.email FROM news_sends n JOIN news_subs s ON s.id = n.sid WHERE n.cid = ?1 AND n.sid = ?2 AND n.k = ?3').bind(cid, sid, k).first();
    if (!row) throw new HttpError(404, 'This link is not valid any more.');
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare('INSERT INTO news_replies (cid, sid, text, at) VALUES (?1, ?2, ?3, ?4)').bind(cid, sid, text, now),
      env.DB.prepare('UPDATE news_sends SET replied = replied + 1, opened_at = COALESCE(opened_at, ?3) WHERE cid = ?1 AND sid = ?2').bind(cid, sid, now),
      env.DB.prepare('UPDATE news_subs SET last_seen = ?2 WHERE id = ?1').bind(sid, now),
    ]);
    await notifyFoundation(env, 'New reply to an email update', `<p>${esc(row.name || 'A subscriber')} (${esc(row.email)}) wrote:</p><p>${esc(text).replace(/\n/g, '<br>')}</p><p>See all replies in the admin portal, Email updates.</p>`).catch(() => {});
    return { ok: true };
  }
  async function seen(req, env) {
    await rateLimit(env, req, 'newsseen', 30, 600);
    const b = await readJson(req, 300);
    if (!env.DB || !ID.test(String(b.s || '')) || !KEY.test(String(b.k || ''))) return { ok: true };
    await schema(env);
    await env.DB.prepare("UPDATE news_subs SET last_seen = ?3 WHERE id = ?1 AND k = ?2 AND status = 'active'").bind(b.s, b.k, Date.now()).run();
    return { ok: true };
  }
  // Resend webhook (Svix signature). Set RESEND_WEBHOOK_SECRET (starts with whsec_) as a Worker secret.
  async function svixOk(secret, id, ts, body, sigs) {
    if (!secret || !id || !ts || !sigs || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
    let key; try { key = Uint8Array.from(atob(String(secret).replace(/^whsec_/, '')), (c) => c.charCodeAt(0)); } catch { return false; }
    const ck = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const mac = new Uint8Array(await crypto.subtle.sign('HMAC', ck, enc.encode(id + '.' + ts + '.' + body)));
    let bin = ''; for (const x of mac) bin += String.fromCharCode(x);
    const want = btoa(bin);
    return String(sigs).split(' ').some((p) => { const [v, s] = p.split(','); return v === 'v1' && s && timingEq(s, want); });
  }
  async function hook(req, env) {
    const raw = await req.text();
    if (raw.length > 100000) throw new HttpError(413, 'Request too large.');
    if (!(await svixOk(env.RESEND_WEBHOOK_SECRET, req.headers.get('svix-id'), req.headers.get('svix-timestamp'), raw, req.headers.get('svix-signature')))) throw new HttpError(401, 'Invalid signature.');
    let e; try { e = JSON.parse(raw); } catch { throw new HttpError(400, 'Invalid request.'); }
    const rid = String((e.data && e.data.email_id) || ''), now = Date.now();
    if (!env.DB || !/^[0-9a-f-]{8,64}$/i.test(rid)) return { ok: true };
    await schema(env);
    const t = String(e.type || '');
    if (t === 'email.delivered') await env.DB.prepare('UPDATE news_sends SET delivered_at = COALESCE(delivered_at, ?2) WHERE rid = ?1').bind(rid, now).run();
    else if (t === 'email.bounced') {
      const hard = !e.data.bounce || String(e.data.bounce.type || '').toLowerCase() !== 'transient';
      await env.DB.prepare('UPDATE news_sends SET bounced = ?2 WHERE rid = ?1').bind(rid, now).run();
      if (hard) await env.DB.prepare("UPDATE news_subs SET status = 'bounced' WHERE id = (SELECT sid FROM news_sends WHERE rid = ?1 LIMIT 1) AND status = 'active'").bind(rid).run();
    } else if (t === 'email.complained') {
      await env.DB.batch([
        env.DB.prepare('UPDATE news_sends SET complained = ?2 WHERE rid = ?1').bind(rid, now),
        env.DB.prepare("UPDATE news_subs SET status = 'complained', unsub = ?2, unsub_why = 'spam_report' WHERE id = (SELECT sid FROM news_sends WHERE rid = ?1 LIMIT 1)").bind(rid, now),
      ]);
    } else if (t === 'email.opened') {
      const r = await env.DB.prepare('SELECT cid, sid, k FROM news_sends WHERE rid = ?1').bind(rid).first();
      if (r) await markOpen(env, r.cid, r.sid, r.k, now);
    }
    return { ok: true };
  }

  // ---------- sending
  async function enqueue(env, cid) {
    const c = await env.DB.prepare('SELECT * FROM news_camps WHERE id = ?1').bind(cid).first();
    if (!c || !['draft', 'scheduled'].includes(c.status)) return 0;
    let d = {}, a = {}; try { d = JSON.parse(c.design || '{}'); a = JSON.parse(c.audience || '{}'); } catch { /* bad JSON: defaults */ }
    const set = await getSet(env);
    const r = linkify(renderEmail(env, cleanDesign(d), c.preheader, { plain: set.inbox !== false }));
    const q = audienceSql(cleanAudience(a)), now = Date.now();
    await env.DB.prepare("UPDATE news_camps SET status = 'sending', html = ?2, links = ?3, started = ?4, err = NULL, wait_until = NULL WHERE id = ?1").bind(cid, r.html, JSON.stringify(r.links), now).run();
    CAMP_LINKS.delete(cid);
    await env.DB.prepare(`INSERT OR IGNORE INTO news_sends (cid, sid, k, status) SELECT ?, s.id, lower(hex(randomblob(8))), 'queued' FROM news_subs s WHERE ${q.w}`).bind(cid, ...q.p).run();
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM news_sends WHERE cid = ?1').bind(cid).first();
    await env.DB.prepare('UPDATE news_camps SET total = ?2 WHERE id = ?1').bind(cid, (n && n.n) || 0).run();
    return (n && n.n) || 0;
  }
  async function resendBatch(env, emails, idem) {
    const r = await fetch('https://api.resend.com/emails/batch', { method: 'POST', headers: { authorization: 'Bearer ' + env.RESEND_API_KEY, 'content-type': 'application/json', 'idempotency-key': idem }, body: JSON.stringify(emails) });
    let j = null; try { j = await r.json(); } catch { /* not JSON */ }
    return { ok: r.ok, status: r.status, j };
  }
  let PUMPING = false;
  async function pump(env, rounds = 4) {
    if (!env.DB || PUMPING) return;
    PUMPING = true;
    try {
      await schema(env);
      const now = Date.now();
      const due = (await env.DB.prepare("SELECT id FROM news_camps WHERE status = 'scheduled' AND sched <= ?1 LIMIT 3").bind(now).all()).results || [];
      for (const c of due) await enqueue(env, c.id);
      await env.DB.prepare("UPDATE news_sends SET status = 'queued', claim = NULL WHERE status = 'claim' AND claim_at < ?1").bind(now - 10 * 60e3).run();
      const set = await getSet(env);
      for (let r = 0; r < rounds; r++) {
        const c = await env.DB.prepare("SELECT id, subject, html, links, design FROM news_camps WHERE status = 'sending' AND (wait_until IS NULL OR wait_until < ?1) ORDER BY started LIMIT 1").bind(Date.now()).first();
        if (!c) return;
        if (!env.RESEND_API_KEY || !env.EMAIL_FROM) { await env.DB.prepare('UPDATE news_camps SET err = ?2, wait_until = ?3 WHERE id = ?1').bind(c.id, 'Email sending is not set up (RESEND_API_KEY and EMAIL_FROM).', Date.now() + 15 * 60e3).run(); return; }
        // Daily limit for updates: the email plan allows only so many emails a day (Resend free plan: 100), and book
        // and donation emails must always have room, so updates stop at dayCap a day and carry on the next day.
        let room = BATCH;
        const cap = Math.max(0, Math.floor(Number(set.dayCap) || 0));
        if (cap > 0) {
          const day0 = new Date(); day0.setUTCHours(0, 0, 0, 0);
          const today = await env.DB.prepare('SELECT COUNT(*) AS n FROM news_sends WHERE sent_at >= ?1').bind(day0.getTime()).first();
          room = Math.min(BATCH, cap - ((today && today.n) || 0));
          if (room <= 0) {
            await env.DB.prepare('UPDATE news_camps SET err = ?2, wait_until = ?3 WHERE id = ?1').bind(c.id, 'Today\'s limit of ' + cap + ' update emails is reached, so book and donation emails still have room. Sending carries on by itself tomorrow.', day0.getTime() + 864e5 + 2 * 60e3).run();
            return;
          }
        }
        const tok = rnd(10);
        await env.DB.prepare("UPDATE news_sends SET status = 'claim', claim = ?1, claim_at = ?2 WHERE rowid IN (SELECT rowid FROM news_sends WHERE cid = ?3 AND status = 'queued' LIMIT ?4)").bind(tok, Date.now(), c.id, room).run();
        const rows = (await env.DB.prepare('SELECT n.sid, n.k, s.email, s.name, s.k AS sk, s.status AS st FROM news_sends n JOIN news_subs s ON s.id = n.sid WHERE n.cid = ?1 AND n.claim = ?2').bind(c.id, tok).all()).results || [];
        if (!rows.length) {
          const left = await env.DB.prepare("SELECT COUNT(*) AS n FROM news_sends WHERE cid = ?1 AND status IN ('queued', 'claim')").bind(c.id).first();
          if (!left || !left.n) await env.DB.prepare("UPDATE news_camps SET status = 'sent', finished = ?2, err = NULL WHERE id = ?1 AND status = 'sending'").bind(c.id, Date.now()).run();
          continue;
        }
        const live = rows.filter((x) => x.st === 'active'), gone = rows.filter((x) => x.st !== 'active');
        if (gone.length) await env.DB.batch(gone.map((x) => env.DB.prepare("UPDATE news_sends SET status = 'skipped', claim = NULL WHERE cid = ?1 AND sid = ?2").bind(c.id, x.sid)));
        if (!live.length) continue;
        let links = []; try { links = JSON.parse(c.links || '[]'); } catch { links = []; }
        let d0 = {}; try { d0 = cleanDesign(JSON.parse(c.design || '{}')); } catch { d0 = cleanDesign({}); }
        const S = site(env), from = fromAddr(env, set.fromName);
        const emails = live.map((x) => {
          const p = { cid: c.id, sid: x.sid, k: x.k, sk: x.sk, name: x.name, links };
          const un = `${S}/api/news/u/${x.sid}/${x.sk}`;
          return { from, to: [x.email], subject: String(c.subject || '').replace(/\{\{name\}\}/gi, firstName(x.name)), html: personalize(env, c.html, p), text: plainText(d0, p, env).trim() || 'UbongRich Foundation update', reply_to: env.REPLY_TO || undefined, headers: { 'List-Unsubscribe': `<${un}>, <mailto:info@ubongrichfoundation.com?subject=unsubscribe>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } };
        });
        let res;
        try { res = await resendBatch(env, emails, 'news/' + c.id + '/' + tok); } catch (e) { res = { ok: false, status: 0, j: { message: 'Could not reach Resend: ' + String(e && e.message || e).slice(0, 150) } }; }
        const now2 = Date.now();
        if (res.ok) {
          const ids = (res.j && Array.isArray(res.j.data) ? res.j.data : []).map((x) => x && x.id);
          await env.DB.batch([
            ...live.map((x, i) => env.DB.prepare("UPDATE news_sends SET status = 'sent', rid = ?3, sent_at = ?4, claim = NULL WHERE cid = ?1 AND sid = ?2").bind(c.id, x.sid, ids[i] || null, now2)),
            ...live.map((x) => env.DB.prepare('UPDATE news_subs SET sent = sent + 1 WHERE id = ?1').bind(x.sid)),
            env.DB.prepare('UPDATE news_camps SET err = NULL WHERE id = ?1').bind(c.id),
          ]);
        } else {
          const why = ('Resend said (' + res.status + '): ' + String((res.j && (res.j.message || res.j.error || res.j.name)) || 'no reason given')).slice(0, 300);
          console.error('news send', why);
          if (res.status === 429 || res.status === 0 || res.status >= 500) {
            // Daily limit or a passing problem: put them back and try again later (every minute from the cron).
            await env.DB.batch([
              env.DB.prepare("UPDATE news_sends SET status = 'queued', claim = NULL WHERE cid = ?1 AND claim = ?2").bind(c.id, tok),
              env.DB.prepare('UPDATE news_camps SET err = ?2, wait_until = ?3 WHERE id = ?1').bind(c.id, why + (res.status === 429 ? ' Sending continues by itself later.' : ''), now2 + (res.status === 429 ? 30 : 3) * 60e3),
            ]);
            return;
          }
          await env.DB.batch([
            env.DB.prepare("UPDATE news_sends SET status = 'failed', err = ?3, claim = NULL WHERE cid = ?1 AND claim = ?2").bind(c.id, tok, why),
            env.DB.prepare('UPDATE news_camps SET err = ?2 WHERE id = ?1').bind(c.id, why),
          ]);
        }
        await sleep(env.NEWS_GAP_MS != null ? Number(env.NEWS_GAP_MS) : 600);
      }
    } finally { PUMPING = false; }
  }

  // ---------- admin
  async function adminOverview(req, env) {
    await who(req, env, VIEW_ROLES); await need(env);
    const now = Date.now();
    const t = await env.DB.prepare("SELECT COUNT(*) AS everyone, SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active, SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending, SUM(CASE WHEN status = 'unsub' THEN 1 ELSE 0 END) AS unsub, SUM(CASE WHEN status IN ('bounced', 'complained') THEN 1 ELSE 0 END) AS blocked, "
      + "SUM(CASE WHEN status = 'active' AND last_seen > ?1 THEN 1 ELSE 0 END) AS online, SUM(CASE WHEN status = 'active' AND (last_open > ?2 OR last_click > ?2) THEN 1 ELSE 0 END) AS hot, SUM(CASE WHEN status = 'active' AND sent >= 3 AND (last_open IS NULL OR last_open < ?3) AND (last_click IS NULL OR last_click < ?3) THEN 1 ELSE 0 END) AS cold, "
      + 'SUM(CASE WHEN confirmed > ?4 THEN 1 ELSE 0 END) AS new30, SUM(CASE WHEN unsub > ?4 THEN 1 ELSE 0 END) AS left30 FROM news_subs')
      .bind(now - ONLINE_MS, now - 30 * 864e5, now - 90 * 864e5, now - 30 * 864e5).first();
    const totals = {}; for (const [k, v] of Object.entries(t || {})) totals[k] = Number(v) || 0;
    const sources = (await env.DB.prepare("SELECT source, COUNT(*) AS n FROM news_subs WHERE status = 'active' GROUP BY source ORDER BY n DESC").all()).results || [];
    const topics = {}; for (const [id] of NEWS_TOPICS) { const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM news_subs WHERE status = 'active' AND topics LIKE ?1").bind('%,' + id + ',%').first(); topics[id] = (r && r.n) || 0; }
    const hours = (await env.DB.prepare("SELECT CAST(strftime('%H', opened_at / 1000, 'unixepoch') AS INTEGER) AS h, COUNT(*) AS n FROM news_sends WHERE opened_at > ?1 GROUP BY h").bind(now - 120 * 864e5).all()).results || [];
    const days = (await env.DB.prepare("SELECT CAST(strftime('%w', opened_at / 1000, 'unixepoch') AS INTEGER) AS d, COUNT(*) AS n FROM news_sends WHERE opened_at > ?1 GROUP BY d").bind(now - 120 * 864e5).all()).results || [];
    const growth = (await env.DB.prepare("SELECT strftime('%Y-%m-%d', confirmed / 1000, 'unixepoch') AS day, COUNT(*) AS n FROM news_subs WHERE confirmed > ?1 GROUP BY day ORDER BY day").bind(now - 30 * 864e5).all()).results || [];
    const unread = await env.DB.prepare('SELECT COUNT(*) AS n FROM news_replies WHERE seen = 0').first();
    const me = await env.DB.prepare("SELECT v FROM news_kv WHERE k = 'mailerr'").first(); let mailErr = null; try { mailErr = me ? JSON.parse(me.v) : null; } catch { mailErr = null; }
    if (mailErr && mailErr.at < now - 7 * 864e5) mailErr = null;
    return { ok: true, now, onlineMs: ONLINE_MS, totals, sources, topics, allTopics: NEWS_TOPICS, hours, days, growth, unreadReplies: (unread && unread.n) || 0, mailErr, sending: { configured: !!(env.RESEND_API_KEY && env.EMAIL_FROM), webhook: !!env.RESEND_WEBHOOK_SECRET } };
  }
  // Each group is [SQL, values] with plain ? placeholders, so the number of values always matches.
  const SUB_SEG = {
    all: () => ['1 = 1', []], active: () => ["status = 'active'", []], pending: () => ["status = 'pending'", []], unsub: () => ["status = 'unsub'", []], blocked: () => ["status IN ('bounced', 'complained')", []],
    online: (n) => ["status = 'active' AND last_seen > ?", [n - ONLINE_MS]],
    hot: (n) => ["status = 'active' AND (last_open > ? OR last_click > ?)", [n - 30 * 864e5, n - 30 * 864e5]],
    cold: (n) => ["status = 'active' AND sent >= 3 AND (last_open IS NULL OR last_open < ?) AND (last_click IS NULL OR last_click < ?)", [n - 90 * 864e5, n - 90 * 864e5]],
  };
  async function adminSubs(req, env) {
    await who(req, env, VIEW_ROLES); await need(env);
    const b = await readJson(req, 1000), now = Date.now(), seg = SUB_SEG[b.seg] ? b.seg : 'active';
    const off = Math.max(0, Math.min(1e6, Math.floor(Number(b.offset) || 0))), src = NEWS_SOURCES.includes(b.source) ? b.source : '';
    const q = String(b.q || '').trim().toLowerCase().replace(/[%_\\]/g, '').slice(0, 60);
    let [w, p] = SUB_SEG[seg](now); p = [...p];
    if (src) { w += ' AND source = ?'; p.push(src); }
    if (q) { w += ' AND (email LIKE ? OR lower(name) LIKE ?)'; p.push(q + '%', '%' + q + '%'); }
    const rows = (await env.DB.prepare(`SELECT id, email, name, status, source, topics, country, created, confirmed, unsub, unsub_why, sent, opens, clicks, last_open, last_click, last_seen FROM news_subs WHERE ${w} ORDER BY created DESC LIMIT 50 OFFSET ?`).bind(...p, off).all()).results || [];
    const n = await env.DB.prepare(`SELECT COUNT(*) AS n FROM news_subs WHERE ${w}`).bind(...p).first();
    return { ok: true, seg, offset: off, count: (n && n.n) || 0, now, subs: rows.map((r) => ({ ...r, topics: String(r.topics || '').split(',').filter(Boolean), online: r.status === 'active' && r.last_seen > now - ONLINE_MS })) };
  }
  async function adminSubSave(req, env) {
    const u = await who(req, env, EDIT_ROLES); await need(env);
    const b = await readJson(req, 3000);
    if (b.remove || b.status) {
      if (!ID.test(String(b.id || ''))) throw new HttpError(400, 'Invalid request.');
      if (b.remove) { await env.DB.batch([env.DB.prepare('DELETE FROM news_sends WHERE sid = ?1').bind(b.id), env.DB.prepare('DELETE FROM news_replies WHERE sid = ?1').bind(b.id), env.DB.prepare('DELETE FROM news_subs WHERE id = ?1').bind(b.id)]); await audit(env, u, 'news_sub_removed', b.id, ''); return { ok: true }; }
      if (b.status === 'unsub') await env.DB.prepare("UPDATE news_subs SET status = 'unsub', unsub = ?2, unsub_why = 'by_team' WHERE id = ?1").bind(b.id, Date.now()).run();
      else if (b.status === 'active') await env.DB.prepare("UPDATE news_subs SET status = 'active', confirmed = COALESCE(confirmed, ?2), unsub = NULL WHERE id = ?1 AND status IN ('unsub', 'pending', 'bounced')").bind(b.id, Date.now()).run();
      await audit(env, u, 'news_sub_status', b.id, String(b.status));
      return { ok: true };
    }
    if (b.agreed !== true) throw new HttpError(422, 'Please confirm that this person agreed to get emails from us.');
    const email = String(b.email || '').trim().toLowerCase();
    if (!EMAIL.test(email)) throw new HttpError(422, 'Please check the highlighted fields.', { email: 'Please enter a valid email address.' });
    const ekey = emailKey(email), nm = String(b.name || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 100), now = Date.now();
    const tp = Array.isArray(b.topics) && b.topics.length ? ',' + b.topics.filter((t) => TOPIC_IDS.includes(t)).join(',') + ',' : ALL_TOPICS;
    await env.DB.prepare("INSERT INTO news_subs (id, ekey, email, name, status, source, topics, k, created, confirmed) VALUES (?1, ?2, ?3, ?4, 'active', 'admin', ?5, ?6, ?7, ?7) ON CONFLICT(ekey) DO UPDATE SET status = CASE WHEN status IN ('bounced', 'complained') THEN status ELSE 'active' END, name = COALESCE(NULLIF(?4, ''), name), topics = ?5, confirmed = COALESCE(confirmed, ?7), unsub = NULL")
      .bind(newId(), ekey, email, nm, tp, hexKey(), now).run();
    await audit(env, u, 'news_sub_added', maskEmail(email), '');
    return { ok: true };
  }
  const maskEmail = (e) => mask(e);
  // People who ticked "updates" on donation forms before this feature existed (Firestore donationSupporters).
  async function adminImport(req, env) {
    const u = await who(req, env, ['owner', 'admin', 'manager']); await need(env);
    const list = await listWhere(env, 'donationSupporters', 'communicationPreferences.foundationUpdates.consent', true, 1000);
    let added = 0; const now = Date.now();
    for (const d of list) {
      const s = d.data || {}, email = String(s.email || '').trim().toLowerCase();
      if (!EMAIL.test(email)) continue;
      const r = await env.DB.prepare("INSERT INTO news_subs (id, ekey, email, name, status, source, topics, k, created, confirmed) VALUES (?1, ?2, ?3, ?4, 'active', 'import', ?5, ?6, ?7, ?7) ON CONFLICT(ekey) DO NOTHING").bind(newId(), emailKey(email), email, String(s.fullName || '').slice(0, 100), ALL_TOPICS, hexKey(), now).run();
      if (r.meta && r.meta.changes) added++;
    }
    await audit(env, u, 'news_import', 'donationSupporters', added + ' added');
    return { ok: true, found: list.length, added };
  }
  async function adminExport(req, env) {
    const u = await who(req, env, ['owner', 'admin', 'manager']); await need(env);
    const rows = (await env.DB.prepare("SELECT email, name, source, topics, created, confirmed, opens, clicks FROM news_subs WHERE status = 'active' ORDER BY created LIMIT 50000").all()).results || [];
    const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"', d = (t) => (t ? new Date(t).toISOString().slice(0, 10) : '');
    const csv = ['Email,Name,Signed up from,Topics,Signed up,Confirmed,Opens,Clicks', ...rows.map((r) => [r.email, r.name, r.source, String(r.topics || '').split(',').filter(Boolean).join(' '), d(r.created), d(r.confirmed), r.opens, r.clicks].map(q).join(','))].join('\n');
    await audit(env, u, 'news_export', 'subscribers', rows.length + ' rows');
    return { ok: true, csv, rows: rows.length };
  }
  async function campStats(env, ids) {
    if (!ids.length) return {};
    const out = {};
    const rs = (await env.DB.prepare(`SELECT cid, COUNT(*) AS total, SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) AS sent, SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed, SUM(CASE WHEN status IN ('queued', 'claim') THEN 1 ELSE 0 END) AS waiting, SUM(CASE WHEN delivered_at IS NOT NULL THEN 1 ELSE 0 END) AS delivered, SUM(CASE WHEN bounced IS NOT NULL THEN 1 ELSE 0 END) AS bounced, SUM(CASE WHEN complained IS NOT NULL THEN 1 ELSE 0 END) AS complained, SUM(CASE WHEN opened_at IS NOT NULL THEN 1 ELSE 0 END) AS opened, SUM(CASE WHEN clicks > 0 THEN 1 ELSE 0 END) AS clicked, SUM(CASE WHEN reaction IS NOT NULL THEN 1 ELSE 0 END) AS reacted, SUM(CASE WHEN replied > 0 THEN 1 ELSE 0 END) AS replied, SUM(CASE WHEN reaction = 'love' THEN 1 ELSE 0 END) AS love, SUM(CASE WHEN reaction = 'more' THEN 1 ELSE 0 END) AS more, SUM(CASE WHEN reaction = 'meh' THEN 1 ELSE 0 END) AS meh FROM news_sends WHERE cid IN (${ids.map(() => '?').join(',')}) GROUP BY cid`).bind(...ids).all()).results || [];
    for (const r of rs) { const o = {}; for (const [k, v] of Object.entries(r)) if (k !== 'cid') o[k] = Number(v) || 0; out[r.cid] = o; }
    return out;
  }
  async function adminCamps(req, env) {
    await who(req, env, VIEW_ROLES); await need(env);
    const b = await readJson(req, 500), off = Math.max(0, Math.min(10000, Math.floor(Number(b.offset) || 0)));
    const rows = (await env.DB.prepare('SELECT id, subject, status, audience, by, created, sched, started, finished, total, err FROM news_camps ORDER BY created DESC LIMIT 30 OFFSET ?1').bind(off).all()).results || [];
    const st = await campStats(env, rows.map((r) => r.id));
    for (const r of rows) {
      const unsubs = r.started ? await env.DB.prepare("SELECT COUNT(*) AS n FROM news_subs WHERE unsub >= ?1 AND unsub <= ?2 AND id IN (SELECT sid FROM news_sends WHERE cid = ?3)").bind(r.started, (r.finished || Date.now()) + 7 * 864e5, r.id).first() : null;
      r.stats = { ...(st[r.id] || {}), unsubs: (unsubs && unsubs.n) || 0 };
      try { r.audience = JSON.parse(r.audience || '{}'); } catch { r.audience = {}; }
    }
    return { ok: true, camps: rows, offset: off };
  }
  async function adminCamp(req, env) {
    await who(req, env, VIEW_ROLES); await need(env);
    const b = await readJson(req, 500), id = String(b.id || '');
    if (!CID.test(id)) throw new HttpError(400, 'Invalid request.');
    const c = await env.DB.prepare('SELECT id, subject, preheader, design, audience, status, links, by, created, sched, started, finished, total, err FROM news_camps WHERE id = ?1').bind(id).first();
    if (!c) throw new HttpError(404, 'This email update was not found.');
    try { c.design = JSON.parse(c.design || '{}'); c.audience = JSON.parse(c.audience || '{}'); c.links = JSON.parse(c.links || '[]'); } catch { /* keep raw */ }
    const st = (await campStats(env, [id]))[id] || {};
    const F = { all: '1 = 1', opened: 'n.opened_at IS NOT NULL', notopened: "n.status = 'sent' AND n.opened_at IS NULL", clicked: 'n.clicks > 0', reacted: 'n.reaction IS NOT NULL', replied: 'n.replied > 0', bounced: '(n.bounced IS NOT NULL OR n.complained IS NOT NULL)', failed: "n.status = 'failed'", waiting: "n.status IN ('queued', 'claim')", online: 's.last_seen > ?2' };
    const f = F[b.filter] ? b.filter : 'all', off = Math.max(0, Math.min(1e6, Math.floor(Number(b.offset) || 0))), now = Date.now();
    const people = (await env.DB.prepare(`SELECT s.id, s.email, s.name, s.status AS sub, s.last_seen, n.status, n.err, n.sent_at, n.delivered_at, n.bounced, n.complained, n.opened_at, n.opens, n.clicked_at, n.clicks, n.reaction, n.replied FROM news_sends n JOIN news_subs s ON s.id = n.sid WHERE n.cid = ?1 AND ${F[f]} ORDER BY COALESCE(n.opened_at, 0) DESC, s.email LIMIT 100 OFFSET ?3`).bind(id, now - ONLINE_MS, off).all()).results || [];
    const links = (await env.DB.prepare('SELECT i, clicks FROM news_links WHERE cid = ?1 ORDER BY clicks DESC LIMIT 20').bind(id).all()).results || [];
    const replies = (await env.DB.prepare('SELECT r.id, r.text, r.at, r.seen, s.email, s.name FROM news_replies r JOIN news_subs s ON s.id = r.sid WHERE r.cid = ?1 ORDER BY r.at DESC LIMIT 50').bind(id).all()).results || [];
    const unsubs = c.started ? await env.DB.prepare('SELECT COUNT(*) AS n FROM news_subs WHERE unsub >= ?1 AND id IN (SELECT sid FROM news_sends WHERE cid = ?2)').bind(c.started, id).first() : null;
    return { ok: true, camp: c, stats: { ...st, unsubs: (unsubs && unsubs.n) || 0 }, filter: f, offset: off, now, onlineMs: ONLINE_MS, people: people.map((p) => ({ ...p, online: p.last_seen > now - ONLINE_MS })), links: links.map((l) => ({ url: Array.isArray(c.links) ? c.links[l.i] || '' : '', clicks: l.clicks })), replies };
  }
  async function adminCampSave(req, env) {
    const u = await who(req, env, EDIT_ROLES); await need(env);
    const b = await readJson(req, 60000), now = Date.now();
    const subject = String(b.subject || '').replace(/[\r\n]/g, ' ').trim().slice(0, 150), pre = String(b.preheader || '').replace(/[\r\n]/g, ' ').trim().slice(0, 200);
    const design = JSON.stringify(cleanDesign(b.design)), aud = JSON.stringify(cleanAudience(b.audience));
    let id = String(b.id || '');
    if (id) {
      if (!CID.test(id)) throw new HttpError(400, 'Invalid request.');
      const c = await env.DB.prepare('SELECT status FROM news_camps WHERE id = ?1').bind(id).first();
      if (!c) throw new HttpError(404, 'This email update was not found.');
      if (!['draft', 'scheduled'].includes(c.status)) throw new HttpError(409, 'This email update has already been sent. Use "Use again" to make a copy.');
      await env.DB.prepare("UPDATE news_camps SET subject = ?2, preheader = ?3, design = ?4, audience = ?5, updated = ?6, status = 'draft', sched = NULL WHERE id = ?1").bind(id, subject, pre, design, aud, now).run();
    } else {
      id = campId();
      await env.DB.prepare("INSERT INTO news_camps (id, subject, preheader, design, audience, status, by, created, updated) VALUES (?1, ?2, ?3, ?4, ?5, 'draft', ?6, ?7, ?7)").bind(id, subject, pre, design, aud, String(u.email || '').slice(0, 120), now).run();
    }
    return { ok: true, id };
  }
  async function adminCount(req, env) {
    await who(req, env, VIEW_ROLES); await need(env);
    const b = await readJson(req, 2000), q = audienceSql(cleanAudience(b.audience));
    const n = await env.DB.prepare(`SELECT COUNT(*) AS n FROM news_subs s WHERE ${q.w}`).bind(...q.p).first();
    return { ok: true, n: (n && n.n) || 0 };
  }
  async function adminPreview(req, env) {
    await who(req, env, VIEW_ROLES);
    const b = await readJson(req, 60000), d = cleanDesign(b.design);
    const set = env.DB ? await (schema(env).then(() => getSet(env))) : SET_DEF;
    const r = linkify(renderEmail(env, d, b.preheader, { plain: set.inbox !== false }));
    return { ok: true, html: personalize(env, r.html, { links: r.links, name: 'Grace Okon' }) };
  }
  async function adminTest(req, env) {
    const u = await who(req, env, EDIT_ROLES);
    await rateLimit(env, req, 'newstest', 10, 600);
    const b = await readJson(req, 60000), d = cleanDesign(b.design);
    const to = String(b.to || u.email || '').trim().toLowerCase();
    if (!EMAIL.test(to)) throw new HttpError(422, 'Please enter a valid email address for the test.', { to: 'Please enter a valid email address.' });
    const set = env.DB ? await (schema(env).then(() => getSet(env))) : SET_DEF;
    const r = linkify(renderEmail(env, d, b.preheader, { plain: set.inbox !== false }));
    const st = await sendEmail(env, { to, subject: '[Test] ' + String(b.subject || 'Email update').replace(/\{\{name\}\}/gi, firstName(u.email && u.email.split('@')[0])).slice(0, 150), html: personalize(env, r.html, { links: r.links, name: 'friend' }), text: plainText(d, { name: 'friend' }, env), from: fromAddr(env, set.fromName) });
    if (st !== 'sent') throw new HttpError(502, st === 'not_configured' ? 'Email sending is not set up (RESEND_API_KEY and EMAIL_FROM).' : 'The test email could not be sent. ' + (H.lastEmailError() || ''));
    if (env.DB) await env.DB.prepare("DELETE FROM news_kv WHERE k = 'mailerr'").run().catch(() => {});
    return { ok: true, to };
  }
  async function adminSend(req, env, ctx) {
    const u = await who(req, env, ['owner', 'admin', 'manager', 'editor']); await need(env);
    const b = await readJson(req, 1000), id = String(b.id || '');
    if (!CID.test(id)) throw new HttpError(400, 'Invalid request.');
    const c = await env.DB.prepare('SELECT status, subject, design FROM news_camps WHERE id = ?1').bind(id).first();
    if (!c) throw new HttpError(404, 'This email update was not found.');
    if (!['draft', 'scheduled'].includes(c.status)) throw new HttpError(409, 'This email update has already been sent.');
    let d = {}; try { d = JSON.parse(c.design || '{}'); } catch { d = {}; }
    if (String(c.subject || '').trim().length < 3) throw new HttpError(422, 'Please write a subject line.', { subject: 'Please write a subject line.' });
    if (String(d.body || '').trim().length < 10 && String(d.heading || '').trim().length < 3) throw new HttpError(422, 'Please write your message first.');
    if (!env.RESEND_API_KEY || !env.EMAIL_FROM) throw new HttpError(503, 'Email sending is not set up (RESEND_API_KEY and EMAIL_FROM).');
    const at = Number(b.at) || 0;
    if (at) {
      if (at < Date.now() + 60e3 || at > Date.now() + 90 * 864e5) throw new HttpError(422, 'Please choose a time at least 2 minutes from now and within 90 days.');
      await env.DB.prepare("UPDATE news_camps SET status = 'scheduled', sched = ?2, by = ?3 WHERE id = ?1").bind(id, at, String(u.email || '').slice(0, 120)).run();
      await audit(env, u, 'news_scheduled', id, String(c.subject).slice(0, 80));
      return { ok: true, scheduled: at };
    }
    await env.DB.prepare('UPDATE news_camps SET by = ?2 WHERE id = ?1').bind(id, String(u.email || '').slice(0, 120)).run();
    const n = await enqueue(env, id);
    if (!n) { await env.DB.prepare("UPDATE news_camps SET status = 'sent', finished = ?2 WHERE id = ?1").bind(id, Date.now()).run(); throw new HttpError(422, 'Nobody matches the chosen group, so nothing was sent.'); }
    ctx.waitUntil(pump(env, 3).catch((e) => console.error('news pump', e.message)));
    await audit(env, u, 'news_sent', id, n + ' people: ' + String(c.subject).slice(0, 80));
    return { ok: true, total: n };
  }
  async function adminCancel(req, env) {
    const u = await who(req, env, ['owner', 'admin', 'manager', 'editor']); await need(env);
    const b = await readJson(req, 500), id = String(b.id || '');
    if (!CID.test(id)) throw new HttpError(400, 'Invalid request.');
    const c = await env.DB.prepare('SELECT status FROM news_camps WHERE id = ?1').bind(id).first();
    if (!c) throw new HttpError(404, 'This email update was not found.');
    if (c.status === 'draft' && b.remove) { await env.DB.prepare("DELETE FROM news_camps WHERE id = ?1 AND status = 'draft'").bind(id).run(); return { ok: true, removed: true }; }
    if (c.status === 'scheduled') await env.DB.prepare("UPDATE news_camps SET status = 'draft', sched = NULL WHERE id = ?1").bind(id).run();
    else if (c.status === 'sending') await env.DB.batch([env.DB.prepare("UPDATE news_sends SET status = 'cancelled', claim = NULL WHERE cid = ?1 AND status = 'queued'").bind(id), env.DB.prepare("UPDATE news_camps SET status = 'stopped', finished = ?2 WHERE id = ?1").bind(id, Date.now())]);
    else throw new HttpError(409, 'This email update cannot be stopped now.');
    await audit(env, u, 'news_stopped', id, c.status);
    return { ok: true };
  }
  async function adminReplies(req, env) {
    await who(req, env, VIEW_ROLES); await need(env);
    const b = await readJson(req, 500);
    if (b.seen) await env.DB.prepare('UPDATE news_replies SET seen = 1 WHERE seen = 0').run();
    const rows = (await env.DB.prepare('SELECT r.id, r.cid, r.text, r.at, r.seen, s.email, s.name, c.subject FROM news_replies r JOIN news_subs s ON s.id = r.sid LEFT JOIN news_camps c ON c.id = r.cid ORDER BY r.at DESC LIMIT 100').all()).results || [];
    return { ok: true, replies: rows };
  }
  async function adminSettings(req, env) {
    const b = await readJson(req, 10000);
    const u = await who(req, env, b.save ? ['owner', 'admin', 'manager'] : VIEW_ROLES); await need(env);
    if (b.save) {
      const s = { welcomeOn: b.welcomeOn !== false, welcomeSubject: String(b.welcomeSubject || SET_DEF.welcomeSubject).replace(/[\r\n]/g, ' ').slice(0, 150), welcomeBody: String(b.welcomeBody || SET_DEF.welcomeBody).slice(0, 5000), fromName: String(b.fromName || SET_DEF.fromName).replace(/[<>"\r\n]/g, '').slice(0, 60), inbox: b.inbox !== false, dayCap: b.dayCap == null ? SET_DEF.dayCap : Math.max(0, Math.min(100000, Math.floor(Number(b.dayCap) || 0))) };
      await env.DB.prepare("INSERT INTO news_kv (k, v) VALUES ('settings', ?1) ON CONFLICT(k) DO UPDATE SET v = ?1").bind(JSON.stringify(s)).run();
      await audit(env, u, 'news_settings', 'settings', '');
    }
    return { ok: true, settings: await getSet(env) };
  }

  // ---------- router
  async function route(req, env, ctx, url, json2) {
    const p = url.pathname, m = req.method;
    let x;
    if (m === 'GET' && (x = /^\/api\/news\/o\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(p))) return open(req, env, ctx, x[1], x[2], x[3]);
    if (m === 'GET' && (x = /^\/api\/news\/c\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(p))) return click(req, env, ctx, x[1], x[2], x[3]);
    if (m === 'GET' && (x = /^\/api\/news\/r\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(p))) return react(req, env, ctx, x[1], x[2], x[3]);
    if ((m === 'GET' || m === 'POST') && (x = /^\/api\/news\/u\/([^/]+)\/([^/]+)$/.exec(p))) return oneClick(req, env, x[1], x[2]);
    const map = {
      'POST /api/news/subscribe': () => subscribe(req, env), 'POST /api/news/confirm': () => confirm(req, env), 'POST /api/news/prefs': () => prefs(req, env), 'POST /api/news/unsubscribe': () => unsubApi(req, env),
      'POST /api/news/reply': () => reply(req, env), 'POST /api/news/seen': () => seen(req, env), 'POST /api/news/resend-webhook': () => hook(req, env),
      'POST /api/admin/news/overview': () => adminOverview(req, env), 'POST /api/admin/news/subs': () => adminSubs(req, env), 'POST /api/admin/news/sub': () => adminSubSave(req, env),
      'POST /api/admin/news/import': () => adminImport(req, env), 'POST /api/admin/news/export': () => adminExport(req, env), 'POST /api/admin/news/camps': () => adminCamps(req, env),
      'POST /api/admin/news/camp': () => adminCamp(req, env), 'POST /api/admin/news/save': () => adminCampSave(req, env), 'POST /api/admin/news/count': () => adminCount(req, env),
      'POST /api/admin/news/preview': () => adminPreview(req, env), 'POST /api/admin/news/test': () => adminTest(req, env), 'POST /api/admin/news/send': () => adminSend(req, env, ctx),
      'POST /api/admin/news/cancel': () => adminCancel(req, env), 'POST /api/admin/news/replies': () => adminReplies(req, env), 'POST /api/admin/news/settings': () => adminSettings(req, env),
    };
    const f = map[m + ' ' + p];
    if (!f) return null;
    return json2(await f(), p.startsWith('/api/admin/') ? { 'cache-control': 'no-store' } : undefined);
  }
  // Daily Word (release 2026.12.27.1): the weekly "Word for the week" email goes to every active subscriber like any
  // email update, with its unsubscribe link, made and queued here by the scheduler instead of by a person.
  async function autoSend(env, subject, preheader, design) {
    if (!env.DB || !env.RESEND_API_KEY || !env.EMAIL_FROM) return 0;
    await schema(env);
    const id = campId(), now = Date.now();
    await env.DB.prepare("INSERT INTO news_camps (id, subject, preheader, design, audience, status, by, created, updated) VALUES (?1, ?2, ?3, ?4, ?5, 'draft', 'Daily Word (automatic)', ?6, ?6)").bind(id, String(subject).slice(0, 150), String(preheader || '').slice(0, 200), JSON.stringify(cleanDesign(design)), JSON.stringify(cleanAudience({})), now).run();
    const n = await enqueue(env, id);
    if (!n) await env.DB.prepare("UPDATE news_camps SET status = 'sent', finished = ?2 WHERE id = ?1").bind(id, now).run();
    return n;
  }
  return { route, pump, add, activate, renderEmail, schema, autoSend };
}
