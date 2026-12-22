// Company "look": the animations and effects used across both sites. Chosen by the Super Admin or Management.
// Read without login, because the opening animation and the login page use it before anyone signs in.
import { json, readJson, bad, forbidden, auditStmt } from '../lib.js';

export const LOOK_OPTIONS = {
  splash: ['full', 'short', 'off'],                         // opening animation
  login_bg: ['crystals', 'glow', 'stars', 'waves', 'plain'], // login page background
  app_bg: ['plain', 'glow', 'aurora'],                       // background inside the portal
  page: ['rise', 'fade', 'slide', 'zoom', 'flip', 'none'],   // how a page appears
  welcome: ['burst', 'confetti', 'simple', 'none'],          // after logging in
  cards: ['lift', 'glow', 'none'],                           // card hover
  motion: ['full', 'gentle', 'off'],                         // overall amount of movement
};
export const LOOK_SWITCHES = ['ripple', 'shine', 'glass'];
export const DEFAULT_LOOK = {
  splash: 'full', login_bg: 'crystals', app_bg: 'plain', page: 'rise', welcome: 'burst', cards: 'lift', motion: 'full',
  ripple: true, shine: true, glass: true,
};
const EDITORS = ['super_admin', 'admin'];

export async function readLook(env) {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'look'").first();
  let saved = {};
  try { saved = row ? JSON.parse(row.value) : {}; } catch {}
  const look = { ...DEFAULT_LOOK };
  for (const [k, opts] of Object.entries(LOOK_OPTIONS)) if (opts.includes(saved[k])) look[k] = saved[k];
  for (const k of LOOK_SWITCHES) if (typeof saved[k] === 'boolean') look[k] = saved[k];
  return look;
}

export async function getLook(request, env) {
  // owner_set: the owner's account exists, so the login page hides "Owner first-time setup".
  const owner = await env.DB.prepare("SELECT 1 AS x FROM staff WHERE role = 'super_admin' AND uid IS NOT NULL LIMIT 1").first();
  const res = json({ look: await readLook(env), options: LOOK_OPTIONS, switches: LOOK_SWITCHES, owner_set: !!owner });
  res.headers.set('cache-control', 'no-store');
  return res;
}

export async function saveLook(request, env, ctx) {
  if (!EDITORS.includes(ctx.user.role)) throw forbidden();
  const b = await readJson(request);
  if (b.reset) {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM settings WHERE key = 'look'"),
      auditStmt(env, ctx, 'settings.look', 'settings', null, { reset: true }),
    ]);
    return getLook(request, env);
  }
  const look = await readLook(env);
  for (const [k, opts] of Object.entries(LOOK_OPTIONS)) {
    if (!(k in b)) continue;
    if (!opts.includes(b[k])) throw bad(`“${b[k]}” is not a choice for ${k.replace('_', ' ')}.`);
    look[k] = b[k];
  }
  for (const k of LOOK_SWITCHES) {
    if (!(k in b)) continue;
    if (typeof b[k] !== 'boolean') throw bad(`${k} must be on or off.`);
    look[k] = b[k];
  }
  await env.DB.batch([
    env.DB.prepare("INSERT INTO settings (key, value) VALUES ('look', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(look)),
    auditStmt(env, ctx, 'settings.look', 'settings', null, look),
  ]);
  return getLook(request, env);
}
