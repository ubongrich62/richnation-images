// Company items register: laptops, phones, uniforms, keys and other things given to staff.
// HR records each item and who has it; the staff member confirms they received it; returns are recorded on the way back.
import { json, readJson, str, int, oneOf, bad, forbidden, notFound, need, nairaToKobo, auditStmt, notify } from '../lib.js';

export const KINDS = { laptop: 'Laptop', phone: 'Phone', tablet: 'Tablet', uniform: 'Uniform', key: 'Key', vehicle: 'Vehicle', tool: 'Tool or equipment', other: 'Other' };
const label = (a) => a.name + (a.tag ? ` (${a.tag})` : '');

async function loadAsset(env, id) {
  const a = await env.DB.prepare('SELECT * FROM assets WHERE id = ?').bind(id).first();
  if (!a) throw notFound('Item not found.');
  return a;
}
const event = (env, assetId, staffId, action, note, by) =>
  env.DB.prepare('INSERT INTO asset_events (asset_id, staff_id, action, note, by_id) VALUES (?,?,?,?,?)').bind(assetId, staffId, action, note.slice(0, 500), by);

// ---------- staff ----------
export async function myItems(request, env, ctx) {
  const { results } = await env.DB.prepare("SELECT id, name, kind, tag, assigned_at, confirmed_at, notes FROM assets WHERE assigned_to = ? AND status = 'assigned' ORDER BY assigned_at DESC").bind(ctx.user.id).all();
  return json({ items: results, kinds: KINDS, to_confirm: results.filter((a) => !a.confirmed_at).length });
}
export async function confirmItem(request, env, ctx) {
  const a = await loadAsset(env, int(ctx.params.id, { min: 1 }));
  if (a.assigned_to !== ctx.user.id || a.status !== 'assigned') throw forbidden('This item is not given to you.');
  if (a.confirmed_at) return json({ ok: true });
  await env.DB.batch([
    env.DB.prepare("UPDATE assets SET confirmed_at = datetime('now') WHERE id = ? AND assigned_to = ?").bind(a.id, ctx.user.id),
    event(env, a.id, ctx.user.id, 'confirmed', '', ctx.user.id),
    auditStmt(env, ctx, 'asset.confirm', 'asset', a.id, label(a)),
  ]);
  return json({ ok: true });
}

// ---------- management ----------
export async function listAssets(request, env, ctx) {
  need(ctx.user, 'manageStaff');
  const status = ctx.query.get('status') || '';
  const q = `%${(ctx.query.get('q') || '').trim()}%`;
  const { results } = await env.DB.prepare(`SELECT a.*, s.full_name AS holder_name, s.staff_no AS holder_no, s.status AS holder_status
    FROM assets a LEFT JOIN staff s ON s.id = a.assigned_to
    WHERE (? = '' OR a.status = ?) AND (a.name LIKE ? OR a.tag LIKE ? OR COALESCE(s.full_name,'') LIKE ?)
    ORDER BY CASE a.status WHEN 'assigned' THEN 0 WHEN 'available' THEN 1 ELSE 2 END, a.name LIMIT 1000`).bind(status, status, q, q, q).all();
  const totals = { assigned: 0, available: 0, lost: 0, retired: 0, value_out_kobo: 0 };
  for (const a of results) { totals[a.status] = (totals[a.status] || 0) + 1; if (a.status === 'assigned') totals.value_out_kobo += a.value_kobo; }
  return json({ items: results, kinds: KINDS, totals });
}

export async function assetHistory(request, env, ctx) {
  need(ctx.user, 'manageStaff');
  const a = await loadAsset(env, int(ctx.params.id, { min: 1 }));
  const { results } = await env.DB.prepare(`SELECT ev.*, s.full_name AS staff_name, b.full_name AS by_name FROM asset_events ev
    LEFT JOIN staff s ON s.id = ev.staff_id LEFT JOIN staff b ON b.id = ev.by_id WHERE ev.asset_id = ? ORDER BY ev.id DESC LIMIT 200`).bind(a.id).all();
  return json({ asset: a, events: results });
}

function readFields(b, a = {}) {
  return {
    name: str(b.name ?? a.name, { min: 2, max: 120, name: 'Item name' }),
    kind: oneOf(b.kind ?? a.kind ?? 'other', Object.keys(KINDS), 'Type'),
    tag: str(b.tag ?? a.tag, { max: 80 }),
    value_kobo: b.value === undefined || b.value === '' || b.value === null ? (a.value_kobo ?? 0) : nairaToKobo(b.value, 'Value'),
    notes: str(b.notes ?? a.notes, { max: 1000 }),
  };
}

export async function createAsset(request, env, ctx) {
  need(ctx.user, 'manageStaff');
  const b = await readJson(request);
  const f = readFields(b);
  if (f.tag && (await env.DB.prepare('SELECT 1 FROM assets WHERE tag = ? AND status != ?').bind(f.tag, 'retired').first())) throw bad('Another item already has this serial number or tag.');
  const r = await env.DB.prepare('INSERT INTO assets (name, kind, tag, value_kobo, notes, created_by) VALUES (?,?,?,?,?,?)').bind(f.name, f.kind, f.tag, f.value_kobo, f.notes, ctx.user.id).run();
  const id = r.meta.last_row_id;
  await env.DB.batch([event(env, id, null, 'added', '', ctx.user.id), auditStmt(env, ctx, 'asset.create', 'asset', id, f.name)]);
  if (b.staff_id) return assignTo(env, ctx, await loadAsset(env, id), int(b.staff_id, { min: 1 }), str(b.note, { max: 500 }));
  return json({ ok: true, id });
}

export async function updateAsset(request, env, ctx) {
  need(ctx.user, 'manageStaff');
  const a = await loadAsset(env, int(ctx.params.id, { min: 1 }));
  const f = readFields(await readJson(request), a);
  await env.DB.batch([
    env.DB.prepare('UPDATE assets SET name = ?, kind = ?, tag = ?, value_kobo = ?, notes = ? WHERE id = ?').bind(f.name, f.kind, f.tag, f.value_kobo, f.notes, a.id),
    auditStmt(env, ctx, 'asset.update', 'asset', a.id, f.name),
  ]);
  return json({ ok: true });
}

async function assignTo(env, ctx, a, staffId, note) {
  if (a.status !== 'available') throw bad(a.status === 'assigned' ? 'Record its return first, then give it to someone else.' : 'This item is marked lost or retired.');
  const s = await env.DB.prepare("SELECT id, full_name, status FROM staff WHERE id = ? AND deleted_at IS NULL").bind(staffId).first();
  if (!s || s.status === 'exited') throw bad('Choose a current staff member.');
  const r = await env.DB.batch([
    env.DB.prepare("UPDATE assets SET status = 'assigned', assigned_to = ?, assigned_at = datetime('now'), confirmed_at = NULL WHERE id = ? AND status = 'available'").bind(s.id, a.id),
    event(env, a.id, s.id, 'assigned', note, ctx.user.id),
    auditStmt(env, ctx, 'asset.assign', 'asset', a.id, { to: s.id }),
  ]);
  if (r[0].meta.changes !== 1) throw bad('This item was just changed by someone else. Reload and try again.');
  await notify(env, [s.id], 'Company item given to you', `${label(a)} has been given to you${note ? ` (${note})` : ''}. Please confirm you received it under My items. You must return it when you leave.`, '#/items');
  return json({ ok: true, id: a.id });
}

// One endpoint for every move: give, return, lost, retire, restore.
export async function moveAsset(request, env, ctx) {
  need(ctx.user, 'manageStaff');
  const a = await loadAsset(env, int(ctx.params.id, { min: 1 }));
  const b = await readJson(request);
  const action = oneOf(b.action, ['assign', 'return', 'lost', 'retire', 'restore'], 'Action');
  const note = str(b.note, { max: 500 });
  if (action === 'assign') return assignTo(env, ctx, a, int(b.staff_id, { min: 1, name: 'Staff member' }), note);
  if (action === 'return') {
    if (a.status !== 'assigned') throw bad('This item is not with anyone.');
    await env.DB.batch([
      env.DB.prepare("UPDATE assets SET status = 'available', assigned_to = NULL, assigned_at = NULL, confirmed_at = NULL, notes = CASE WHEN ? != '' THEN ? ELSE notes END WHERE id = ?").bind(note, note, a.id),
      event(env, a.id, a.assigned_to, 'returned', note, ctx.user.id),
      auditStmt(env, ctx, 'asset.return', 'asset', a.id, { from: a.assigned_to }),
    ]);
    await notify(env, [a.assigned_to], 'Item returned', `Thank you. ${label(a)} is recorded as returned.`, '#/items');
    return json({ ok: true });
  }
  if (action === 'restore') {
    if (!['lost', 'retired'].includes(a.status)) throw bad('Only a lost or retired item can be restored.');
    await env.DB.batch([env.DB.prepare("UPDATE assets SET status = 'available' WHERE id = ?").bind(a.id), event(env, a.id, null, 'restored', note, ctx.user.id), auditStmt(env, ctx, 'asset.restore', 'asset', a.id, '')]);
    return json({ ok: true });
  }
  // lost or retired: if someone held it, the record says so; it no longer counts as held.
  if (action === 'lost' && note.length < 5) throw bad('Write what happened.');
  const status = action === 'lost' ? 'lost' : 'retired';
  if (a.status === status) throw bad(`It is already marked ${status}.`);
  await env.DB.batch([
    env.DB.prepare('UPDATE assets SET status = ?, assigned_to = NULL, assigned_at = NULL, confirmed_at = NULL WHERE id = ?').bind(status, a.id),
    event(env, a.id, a.assigned_to, status, note, ctx.user.id),
    auditStmt(env, ctx, 'asset.' + status, 'asset', a.id, { holder: a.assigned_to, note }),
  ]);
  return json({ ok: true });
}

// Items held by one person (shown on their staff page).
export async function staffItems(request, env, ctx) {
  need(ctx.user, 'manageStaff');
  const { results } = await env.DB.prepare("SELECT id, name, kind, tag, assigned_at, confirmed_at FROM assets WHERE assigned_to = ? AND status = 'assigned' ORDER BY name").bind(int(ctx.params.id, { min: 1 })).all();
  return json({ items: results });
}
