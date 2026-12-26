// Designs: graphic designers upload finished work (flyers, billboards, thumbnails, book covers…) for a RichNation
// brand. The Owner and Admins approve it, ask for changes (the designer uploads a new version) or reject it.
// Every version is kept. Approved designs form the brand library.
import { json, readJson, str, int, oneOf, bad, forbidden, notFound, auditStmt, notify, getSettings, staffIdsWithRoles } from '../lib.js';

export const DESIGN_REVIEWERS = ['super_admin', 'admin'];
export const DEFAULT_BRANDS = ['RichNation Global Ltd', 'RichNation Music', 'RichNation Mall', 'RichNation Academy', 'RichNation WBPT Podcast',
  'RichNation Animation', 'RichNation Stories', 'UbongRich Foundation', 'Founder’s books'];
export const KINDS = ['Flyer', 'Billboard', 'Social media post', 'YouTube thumbnail', 'Banner', 'Poster', 'Book cover', 'Logo', 'Other'];
const STATUSES = ['pending', 'changes', 'approved', 'rejected'];
const isReviewer = (u) => DESIGN_REVIEWERS.includes(u.role);

async function brandList(env) {
  const s = await getSettings(env);
  try { const b = JSON.parse(s.design_brands || 'null'); if (Array.isArray(b) && b.length) return b; } catch { /* use defaults */ }
  return DEFAULT_BRANDS;
}

// The uploaded file must be the person's own design upload, not used by another design.
async function checkFile(env, staffId, fileId) {
  const f = await env.DB.prepare("SELECT id FROM files WHERE id = ? AND owner_id = ? AND purpose = 'design'").bind(fileId, staffId).first();
  if (!f) throw bad('Upload the design file first.');
  if (await env.DB.prepare('SELECT 1 FROM design_versions WHERE file_id = ?').bind(fileId).first()) throw bad('This file was already sent. Upload the new file.');
}

const LIST_COLS = `d.id, d.staff_id, s.full_name AS designer_name, s.photo_file_id AS designer_photo, d.brand, d.kind, d.title, d.note, d.status, d.version,
  d.file_id, f.mime, f.filename, f.size, d.review_note, d.reviewed_at, r.full_name AS reviewed_by_name, d.created_at, d.updated_at`;
const LIST_FROM = 'FROM designs d JOIN staff s ON s.id = d.staff_id LEFT JOIN files f ON f.id = d.file_id LEFT JOIN staff r ON r.id = d.reviewed_by';

export async function myDesigns(request, env, ctx) {
  const { results } = await env.DB.prepare(`SELECT ${LIST_COLS} ${LIST_FROM} WHERE d.staff_id = ? ORDER BY d.updated_at DESC, d.id DESC LIMIT 300`).bind(ctx.user.id).all();
  const count = (st) => results.filter((d) => d.status === st).length;
  return json({ brands: await brandList(env), kinds: KINDS, items: results,
    counts: { pending: count('pending'), changes: count('changes'), approved: count('approved'), rejected: count('rejected') } });
}

export async function getDesign(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const d = await env.DB.prepare(`SELECT ${LIST_COLS} ${LIST_FROM} WHERE d.id = ?`).bind(id).first();
  if (!d || (d.staff_id !== ctx.user.id && !isReviewer(ctx.user))) throw notFound('Design not found.');
  const { results } = await env.DB.prepare(
    `SELECT v.version, v.file_id, f.mime, f.filename, f.size, v.note, v.status, v.review_note, v.reviewed_at, r.full_name AS reviewed_by_name, v.created_at
     FROM design_versions v LEFT JOIN files f ON f.id = v.file_id LEFT JOIN staff r ON r.id = v.reviewed_by WHERE v.design_id = ? ORDER BY v.version DESC`).bind(id).all();
  return json({ design: d, versions: results, can_review: isReviewer(ctx.user) && d.staff_id !== ctx.user.id && d.status === 'pending' });
}

export async function submitDesign(request, env, ctx) {
  const b = await readJson(request);
  const brands = await brandList(env);
  const brand = oneOf(b.brand, brands, 'Brand');
  const kind = oneOf(b.kind, KINDS, 'Type of design');
  const title = str(b.title, { min: 3, max: 120, name: 'Title' });
  const note = str(b.note, { max: 1000, name: 'Note' });
  const fileId = int(b.file_id, { min: 1, name: 'Design file' });
  await checkFile(env, ctx.user.id, fileId);
  const r = await env.DB.prepare('INSERT INTO designs (staff_id, brand, kind, title, note, file_id) VALUES (?,?,?,?,?,?)').bind(ctx.user.id, brand, kind, title, note, fileId).run();
  const id = r.meta.last_row_id;
  await env.DB.batch([
    env.DB.prepare('INSERT INTO design_versions (design_id, version, file_id, note) VALUES (?, 1, ?, ?)').bind(id, fileId, note),
    auditStmt(env, ctx, 'design.submit', 'design', id, `${brand} · ${kind} · ${title}`),
  ]);
  const ids = (await staffIdsWithRoles(env, DESIGN_REVIEWERS)).filter((x) => x !== ctx.user.id);
  await notify(env, ids, 'New design to approve', `${ctx.user.full_name} sent “${title}” (${kind}, ${brand}).`, '#/admin/designs/' + id);
  return json({ ok: true, id });
}

// A new version after "changes needed" (or while it is still waiting, to replace the file).
export async function newVersion(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const d = await env.DB.prepare('SELECT * FROM designs WHERE id = ? AND staff_id = ?').bind(id, ctx.user.id).first();
  if (!d) throw notFound('Design not found.');
  if (d.status === 'approved') throw bad('This design is already approved. Upload a new design instead.');
  if (d.status === 'rejected') throw bad('This design was rejected. Upload a new design instead.');
  const b = await readJson(request);
  const fileId = int(b.file_id, { min: 1, name: 'Design file' });
  const note = str(b.note, { max: 1000, name: 'Note' });
  await checkFile(env, ctx.user.id, fileId);
  const v = d.version + 1;
  const res = await env.DB.batch([
    env.DB.prepare("UPDATE designs SET version = ?, file_id = ?, status = 'pending', updated_at = datetime('now') WHERE id = ? AND version = ?").bind(v, fileId, id, d.version),
    env.DB.prepare('INSERT INTO design_versions (design_id, version, file_id, note) SELECT ?, ?, ?, ? WHERE changes() = 1').bind(id, v, fileId, note),
    auditStmt(env, ctx, 'design.version', 'design', id, `version ${v}`),
  ]);
  if (res[0].meta.changes !== 1) throw bad('This design changed while you were uploading. Open it again.');
  const ids = (await staffIdsWithRoles(env, DESIGN_REVIEWERS)).filter((x) => x !== ctx.user.id);
  await notify(env, ids, 'Design updated', `${ctx.user.full_name} sent version ${v} of “${d.title}” (${d.brand}).`, '#/admin/designs/' + id);
  return json({ ok: true, version: v });
}

// ---------- Management ----------
export async function listDesigns(request, env, ctx) {
  if (!isReviewer(ctx.user)) throw forbidden();
  const status = ctx.query.get('status') || 'pending';
  const brand = ctx.query.get('brand') || '';
  const where = []; const binds = [];
  if (status !== 'all') { where.push('d.status = ?'); binds.push(oneOf(status, STATUSES, 'Status')); }
  if (brand) { where.push('d.brand = ?'); binds.push(str(brand, { max: 80 })); }
  const { results } = await env.DB.prepare(`SELECT ${LIST_COLS} ${LIST_FROM} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY ${status === 'pending' ? 'd.updated_at ASC' : 'd.updated_at DESC'}, d.id DESC LIMIT 300`).bind(...binds).all();
  const { results: counts } = await env.DB.prepare('SELECT status, COUNT(*) AS n FROM designs GROUP BY status').all();
  const { results: designers } = await env.DB.prepare(
    `SELECT s.id, s.full_name, SUM(d.status = 'approved') AS approved, SUM(d.status = 'pending') AS pending, SUM(d.status = 'changes') AS changes,
       SUM(d.status = 'approved' AND d.reviewed_at >= datetime('now', 'start of month')) AS approved_this_month
     FROM designs d JOIN staff s ON s.id = d.staff_id GROUP BY s.id ORDER BY approved DESC, s.full_name LIMIT 100`).all();
  return json({ brands: await brandList(env), kinds: KINDS, items: results, counts: Object.fromEntries(counts.map((c) => [c.status, c.n])), designers });
}

export async function reviewDesign(request, env, ctx) {
  if (!isReviewer(ctx.user)) throw forbidden('Only the Owner and Admins can approve designs.');
  const id = int(ctx.params.id, { min: 1 });
  const b = await readJson(request);
  const decision = oneOf(b.decision, ['approve', 'changes', 'reject'], 'Decision');
  const note = str(b.note, { max: 1000, name: 'Comment' });
  if (decision !== 'approve' && note.length < 5) throw bad(decision === 'changes' ? 'Write what the designer should change.' : 'Write why the design is rejected.');
  const d = await env.DB.prepare('SELECT * FROM designs WHERE id = ?').bind(id).first();
  if (!d) throw notFound('Design not found.');
  if (d.staff_id === ctx.user.id) throw forbidden('You cannot approve your own design.');
  if (d.status !== 'pending') throw bad('This design is not waiting for approval.');
  const status = { approve: 'approved', changes: 'changes', reject: 'rejected' }[decision];
  const res = await env.DB.batch([
    env.DB.prepare("UPDATE designs SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = datetime('now'), updated_at = datetime('now') WHERE id = ? AND status = 'pending' AND version = ?")
      .bind(status, note, ctx.user.id, id, d.version),
    env.DB.prepare("UPDATE design_versions SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = datetime('now') WHERE design_id = ? AND version = ? AND changes() = 1")
      .bind(status, note, ctx.user.id, id, d.version),
    auditStmt(env, ctx, 'design.' + decision, 'design', id, { version: d.version, note: note.slice(0, 200) }),
  ]);
  if (res[0].meta.changes !== 1) throw bad('This design changed. Open it again.');
  const msg = {
    approve: ['Design approved', `“${d.title}” (${d.brand}) was approved.${note ? ' Comment: ' + note : ''}`],
    changes: ['Changes needed on your design', `“${d.title}” (${d.brand}): ${note} Upload the corrected version.`],
    reject: ['Design not approved', `“${d.title}” (${d.brand}) was rejected: ${note}`],
  }[decision];
  await notify(env, [d.staff_id], msg[0], msg[1], '#/designs/' + id);
  return json({ ok: true, status });
}

export async function getBrands(request, env, ctx) {
  if (!isReviewer(ctx.user)) throw forbidden();
  return json({ brands: await brandList(env), defaults: DEFAULT_BRANDS });
}

export async function saveBrands(request, env, ctx) {
  if (!isReviewer(ctx.user)) throw forbidden();
  const b = await readJson(request);
  if (!Array.isArray(b.brands)) throw bad('Send the list of brands.');
  const brands = [...new Set(b.brands.map((x) => str(x, { max: 60, name: 'Brand' })).filter(Boolean))];
  if (!brands.length) throw bad('Keep at least one brand.');
  if (brands.length > 40) throw bad('At most 40 brands.');
  await env.DB.batch([
    env.DB.prepare("INSERT INTO settings (key, value) VALUES ('design_brands', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(brands)),
    auditStmt(env, ctx, 'design.brands', 'settings', null, brands.join(', ')),
  ]);
  return json({ ok: true, brands });
}
