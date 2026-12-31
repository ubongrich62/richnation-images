// Company channels (YouTube, Facebook, TikTok, ...) and the company's estimated worth. Owner and Admin only.
// Management types the figures; each change is kept as a snapshot, so the page can show growth since the last update.
// Money is kept in the channel's own currency (in cents/kobo); totals are converted to Naira at the rates entered
// under Currencies & rates.
import { json, readJson, str, int, oneOf, bad, forbidden, notFound, audit } from '../lib.js';
import { currentRates, currencyCode, CURRENCIES } from './fx.js';

export const PLATFORMS = ['youtube', 'facebook', 'tiktok', 'instagram', 'x', 'podcast', 'website', 'other'];
const VIEWERS = ['super_admin', 'admin'];
const guard = (ctx) => { if (!VIEWERS.includes(ctx.user.role)) throw forbidden('Only the Owner and Admin can open Channels & company worth.'); };

// A whole number typed with or without commas ("12,500"), 0 when empty.
function count(v, name) {
  if (v === '' || v == null) return 0;
  const n = Number(String(v).replace(/[,\s]/g, ''));
  if (!Number.isInteger(n) || n < 0 || n > 100_000_000_000) throw bad(`${name} must be a whole number of 0 or more.`);
  return n;
}
// An amount of money ("1,250.50") → cents/kobo, 0 when empty.
function money(v, name) {
  if (v === '' || v == null) return 0;
  const n = Number(String(v).replace(/[,\s₦$£€¥]/g, ''));
  if (!isFinite(n) || n < 0 || n > 10_000_000_000_000) throw bad(`${name} must be an amount of 0 or more.`);
  return Math.round(n * 100);
}
function link(v) {
  const u = str(v || '', { max: 300, name: 'Link' });
  if (!u) return null;
  try { const x = new URL(/^https?:\/\//i.test(u) ? u : 'https://' + u); if (!/^https?:$/.test(x.protocol)) throw 0; return x.href; }
  catch { throw bad('Enter a valid link, for example https://youtube.com/@yourchannel'); }
}
const toNairaKobo = (minor, currency, rates) => (currency === 'NGN' ? minor : rates[currency] ? Math.round(minor * rates[currency]) : null);

function readChannel(b) {
  return {
    platform: oneOf(b.platform, PLATFORMS, 'Platform'),
    name: str(b.name, { min: 2, max: 100, name: 'Channel name' }),
    url: link(b.url),
    followers: count(b.followers, 'Followers / subscribers'),
    views: count(b.views, 'Views'),
    posts: count(b.posts, 'Videos / posts'),
    currency: currencyCode(b.currency),
    revenue_month_minor: money(b.revenue_month, 'Revenue this month'),
    revenue_total_minor: money(b.revenue_total, 'Revenue so far'),
    notes: str(b.notes || '', { max: 1000, name: 'Notes' }) || null,
  };
}
const snapshot = (env, id, c, by) => env.DB.prepare('INSERT INTO channel_history (channel_id, followers, views, posts, currency, revenue_month_minor, revenue_total_minor, set_by) VALUES (?,?,?,?,?,?,?,?)')
  .bind(id, c.followers, c.views, c.posts, c.currency, c.revenue_month_minor, c.revenue_total_minor, by);

export async function listChannels(request, env, ctx) {
  guard(ctx);
  const { rates } = await currentRates(env);
  const { results } = await env.DB.prepare(
    `SELECT c.*, s.full_name AS updated_by_name,
       (SELECT json_object('followers', h.followers, 'views', h.views, 'posts', h.posts, 'revenue_month_minor', h.revenue_month_minor, 'currency', h.currency, 'at', h.created_at)
          FROM channel_history h WHERE h.channel_id = c.id ORDER BY h.id DESC LIMIT 1 OFFSET 1) AS previous
     FROM channels c LEFT JOIN staff s ON s.id = c.updated_by ORDER BY c.revenue_month_minor DESC, c.followers DESC, c.id`
  ).all();
  const missing = new Set();
  const totals = { channels: results.length, followers: 0, views: 0, posts: 0, revenue_month_kobo: 0, revenue_total_kobo: 0 };
  const channels = results.map((c) => {
    totals.followers += c.followers; totals.views += c.views; totals.posts += c.posts;
    const m = toNairaKobo(c.revenue_month_minor, c.currency, rates), t = toNairaKobo(c.revenue_total_minor, c.currency, rates);
    if ((c.revenue_month_minor || c.revenue_total_minor) && (m == null || t == null)) missing.add(c.currency);
    totals.revenue_month_kobo += m || 0; totals.revenue_total_kobo += t || 0;
    return { ...c, previous: c.previous ? JSON.parse(c.previous) : null, revenue_month_kobo: m, revenue_total_kobo: t };
  });
  for (const c of channels) c.share = totals.revenue_month_kobo && c.revenue_month_kobo ? Math.round((c.revenue_month_kobo / totals.revenue_month_kobo) * 1000) / 10 : 0;
  const worthRows = (await env.DB.prepare('SELECT w.*, s.full_name AS set_by_name FROM company_worth w LEFT JOIN staff s ON s.id = w.set_by ORDER BY w.id DESC LIMIT 12').all()).results;
  const worth = worthRows.map((w) => ({ ...w, kobo: toNairaKobo(w.amount_minor, w.currency, rates) }));
  return json({ channels, totals, missing_rates: [...missing], worth: worth[0] || null, worth_history: worth, rates, currencies: { NGN: { name: 'Naira', symbol: '₦' }, ...CURRENCIES }, platforms: PLATFORMS });
}

export async function createChannel(request, env, ctx) {
  guard(ctx);
  const c = readChannel(await readJson(request, 10_000));
  const dup = await env.DB.prepare('SELECT 1 FROM channels WHERE platform = ? AND lower(name) = lower(?)').bind(c.platform, c.name).first();
  if (dup) throw bad('This channel is already on the list. Update it instead.');
  const r = await env.DB.prepare('INSERT INTO channels (platform, name, url, followers, views, posts, currency, revenue_month_minor, revenue_total_minor, notes, updated_by) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .bind(c.platform, c.name, c.url, c.followers, c.views, c.posts, c.currency, c.revenue_month_minor, c.revenue_total_minor, c.notes, ctx.user.id).run();
  const id = r.meta.last_row_id;
  await snapshot(env, id, c, ctx.user.id).run();
  await audit(env, ctx, 'channel.create', 'channel', id, { platform: c.platform, name: c.name });
  return json({ ok: true, id });
}

export async function updateChannel(request, env, ctx) {
  guard(ctx);
  const id = int(ctx.params.id, { min: 1 });
  const old = await env.DB.prepare('SELECT * FROM channels WHERE id = ?').bind(id).first();
  if (!old) throw notFound();
  const c = readChannel(await readJson(request, 10_000));
  const dup = await env.DB.prepare('SELECT 1 FROM channels WHERE platform = ? AND lower(name) = lower(?) AND id != ?').bind(c.platform, c.name, id).first();
  if (dup) throw bad('Another channel already has this name on the same platform.');
  const figures = ['followers', 'views', 'posts', 'currency', 'revenue_month_minor', 'revenue_total_minor'];
  const changed = figures.some((k) => old[k] !== c[k]);
  const stmts = [env.DB.prepare("UPDATE channels SET platform = ?, name = ?, url = ?, followers = ?, views = ?, posts = ?, currency = ?, revenue_month_minor = ?, revenue_total_minor = ?, notes = ?, updated_by = ?, updated_at = datetime('now') WHERE id = ?")
    .bind(c.platform, c.name, c.url, c.followers, c.views, c.posts, c.currency, c.revenue_month_minor, c.revenue_total_minor, c.notes, ctx.user.id, id)];
  if (changed) stmts.push(snapshot(env, id, c, ctx.user.id));
  await env.DB.batch(stmts);
  await audit(env, ctx, 'channel.update', 'channel', id, { name: c.name, followers: [old.followers, c.followers], views: [old.views, c.views], revenue_month: [old.revenue_month_minor, c.revenue_month_minor] });
  return json({ ok: true });
}

export async function deleteChannel(request, env, ctx) {
  guard(ctx);
  const id = int(ctx.params.id, { min: 1 });
  const old = await env.DB.prepare('SELECT platform, name FROM channels WHERE id = ?').bind(id).first();
  if (!old) throw notFound();
  await env.DB.batch([env.DB.prepare('DELETE FROM channel_history WHERE channel_id = ?').bind(id), env.DB.prepare('DELETE FROM channels WHERE id = ?').bind(id)]);
  await audit(env, ctx, 'channel.delete', 'channel', id, old);
  return json({ ok: true });
}

export async function channelHistory(request, env, ctx) {
  guard(ctx);
  const id = int(ctx.params.id, { min: 1 });
  const ch = await env.DB.prepare('SELECT id, platform, name FROM channels WHERE id = ?').bind(id).first();
  if (!ch) throw notFound();
  const { results } = await env.DB.prepare('SELECT h.*, s.full_name AS set_by_name FROM channel_history h LEFT JOIN staff s ON s.id = h.set_by WHERE h.channel_id = ? ORDER BY h.id DESC LIMIT 60').bind(id).all();
  return json({ channel: ch, items: results });
}

export async function setWorth(request, env, ctx) {
  guard(ctx);
  const b = await readJson(request, 5000);
  const currency = currencyCode(b.currency);
  const amount = money(b.amount, 'Company worth');
  if (!amount) throw bad('Enter the estimated worth of the company.');
  const note = str(b.note || '', { max: 1000, name: 'How it was worked out' }) || null;
  const r = await env.DB.prepare('INSERT INTO company_worth (amount_minor, currency, note, set_by) VALUES (?,?,?,?)').bind(amount, currency, note, ctx.user.id).run();
  await audit(env, ctx, 'company_worth.set', 'company_worth', r.meta.last_row_id, { amount_minor: amount, currency });
  return json({ ok: true });
}
