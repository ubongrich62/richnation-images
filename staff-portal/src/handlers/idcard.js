// Digital staff ID card. The QR code opens /verify.html#t=<key>; anyone who scans it sees whether the card is valid.
import { json, notFound, int, need, audit, randomId, sign, signingSecret, getSettings } from '../lib.js';

const ACTIVE = ['active', 'restricted']; // still employed (restricted = under a strike limit, still staff)

async function tokenFor(env, u) {
  if (u.id_token) return u.id_token;
  const t = randomId(18);
  await env.DB.prepare('UPDATE staff SET id_token = ? WHERE id = ? AND id_token IS NULL').bind(t, u.id).run();
  return (await env.DB.prepare('SELECT id_token FROM staff WHERE id = ?').bind(u.id).first()).id_token;
}
async function photoLink(env, fileId) {
  if (!fileId) return null;
  const exp = Math.floor(Date.now() / 1000) + 600;
  return `/api/f/${fileId}?exp=${exp}&sig=${await sign(signingSecret(env), `file:${fileId}:${exp}`)}`;
}
const cardRow = (env, where, v) => env.DB.prepare(`SELECT s.id, s.full_name, s.staff_no, s.position_title, s.status, s.date_joined, s.photo_file_id, s.id_token, s.deleted_at, s.role,
  d.name AS department_name FROM staff s LEFT JOIN departments d ON d.id = s.department_id WHERE ${where}`).bind(v).first();

export async function myIdCard(request, env, ctx) {
  const u = await cardRow(env, 's.id = ?', ctx.user.id);
  const token = await tokenFor(env, u);
  const s = await getSettings(env);
  return json({
    company: s.company_name || 'RichNation Global Ltd', full_name: u.full_name, staff_no: u.staff_no, position_title: u.position_title,
    department_name: u.department_name, date_joined: u.date_joined, photo_url: await photoLink(env, u.photo_file_id),
    verify_path: `/verify.html#t=${token}`, valid: ACTIVE.includes(u.status),
  });
}

// Public: what a person scanning the QR code sees. Only what an ID card already shows, nothing more.
export async function verifyCard(request, env, ctx) {
  const t = String(ctx.query.get('t') || '');
  const u = /^[\w-]{20,40}$/.test(t) ? await cardRow(env, 's.id_token = ?', t) : null;
  const s = await getSettings(env);
  const company = s.company_name || 'RichNation Global Ltd';
  if (!u || u.deleted_at) return json({ valid: false, company, reason: 'This card is not recognised. It may be fake or replaced by a newer card.' });
  const valid = ACTIVE.includes(u.status);
  return json({
    valid, company, checked_at: new Date().toISOString(),
    full_name: u.full_name, staff_no: u.staff_no, position_title: valid ? u.position_title : '', department_name: valid ? u.department_name : '',
    photo_url: valid ? await photoLink(env, u.photo_file_id) : null,
    reason: valid ? '' : u.status === 'exited' ? 'This person no longer works at the company.' : 'This staff account is not active at the moment.',
  });
}

// HR/admin: a new card. The old QR code stops working at once (for a lost or stolen card).
export async function reissueIdCard(request, env, ctx) {
  need(ctx.user, 'manageStaff');
  const id = int(ctx.params.id, { min: 1 });
  const u = await cardRow(env, 's.id = ?', id);
  if (!u || u.deleted_at) throw notFound('Staff member not found.');
  await env.DB.prepare('UPDATE staff SET id_token = ? WHERE id = ?').bind(randomId(18), id).run();
  await audit(env, ctx, 'idcard.reissued', 'staff', id, null);
  return json({ ok: true });
}
