// How the chat looks: Management sets the company look; staff can choose their own if Management allows it.
import { json, readJson, bad, forbidden, auditStmt } from '../lib.js';

export const WALLPAPERS = ['richnation', 'night', 'sunrise', 'doodle', 'ocean', 'forest', 'rose', 'plain'];
const BUBBLES = ['round', 'sharp', 'glass'];
const ANIMS = ['pop', 'drop', 'slide', 'bounce', 'none'];
const SIZES = ['sm', 'md', 'lg'];

export const DEFAULT_CHAT_LOOK = { accent: '#FD5A02', wallpaper: 'richnation', bubble: 'round', anim: 'pop', text: 'md', sound: true, allow_personal: true };

function clean(input, { company }) {
  const b = input && typeof input === 'object' ? input : {};
  const out = {};
  if (b.accent !== undefined) {
    if (!/^#[0-9a-fA-F]{6}$/.test(String(b.accent))) throw bad('Please choose a valid colour.');
    out.accent = String(b.accent).toUpperCase();
  }
  if (b.wallpaper !== undefined) {
    const w = String(b.wallpaper);
    if (!WALLPAPERS.includes(w) && !/^file:\d{1,10}$/.test(w)) throw bad('Please choose a wallpaper.');
    out.wallpaper = w;
  }
  if (b.bubble !== undefined) { if (!BUBBLES.includes(b.bubble)) throw bad('Please choose a bubble style.'); out.bubble = b.bubble; }
  if (b.anim !== undefined) { if (!ANIMS.includes(b.anim)) throw bad('Please choose an animation.'); out.anim = b.anim; }
  if (b.text !== undefined) { if (!SIZES.includes(b.text)) throw bad('Please choose a text size.'); out.text = b.text; }
  if (b.sound !== undefined) out.sound = !!b.sound;
  if (company && b.allow_personal !== undefined) out.allow_personal = !!b.allow_personal;
  return out;
}

async function checkWallpaper(env, look, ownerId) {
  if (!look.wallpaper?.startsWith('file:')) return;
  const id = Number(look.wallpaper.slice(5));
  const f = await env.DB.prepare("SELECT id, owner_id FROM files WHERE id = ? AND purpose = 'wallpaper'").bind(id).first();
  if (!f || (ownerId && f.owner_id !== ownerId)) throw bad('That picture was not found. Please upload it again.');
}

export async function companyLook(env) {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'chat_look'").first();
  let saved = {};
  try { saved = row ? JSON.parse(row.value) : {}; } catch {}
  return { ...DEFAULT_CHAT_LOOK, ...saved };
}

export function personalLook(u) {
  try { return u.chat_prefs ? JSON.parse(u.chat_prefs) : null; } catch { return null; }
}

export async function getChatLook(request, env, ctx) {
  const u = await env.DB.prepare('SELECT chat_prefs FROM staff WHERE id = ?').bind(ctx.user.id).first();
  return json({ company: await companyLook(env), mine: personalLook(u) });
}

export async function saveMyChatLook(request, env, ctx) {
  const company = await companyLook(env);
  const b = await readJson(request);
  if (b.reset) {
    await env.DB.prepare('UPDATE staff SET chat_prefs = NULL WHERE id = ?').bind(ctx.user.id).run();
    return json({ ok: true, mine: null });
  }
  if (!company.allow_personal) throw forbidden('Management has set one chat look for everyone.');
  // A save changes only what was sent and keeps the rest of the person's choices.
  const changes = clean(b, { company: false });
  const u = await env.DB.prepare('SELECT chat_prefs FROM staff WHERE id = ?').bind(ctx.user.id).first();
  const look = { ...(personalLook(u) || {}), ...changes };
  if (changes.wallpaper) await checkWallpaper(env, changes, ctx.user.id);
  await env.DB.prepare('UPDATE staff SET chat_prefs = ? WHERE id = ?').bind(JSON.stringify(look), ctx.user.id).run();
  return json({ ok: true, mine: look });
}

export async function saveCompanyChatLook(request, env, ctx) {
  if (!['super_admin', 'admin', 'hr'].includes(ctx.user.role)) throw forbidden();
  const look = { ...(await companyLook(env)), ...clean(await readJson(request), { company: true }) };
  await checkWallpaper(env, look, null);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO settings (key, value) VALUES ('chat_look', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(look)),
    auditStmt(env, ctx, 'settings.chat_look', 'settings', null, look),
  ]);
  return json({ ok: true, company: look });
}
