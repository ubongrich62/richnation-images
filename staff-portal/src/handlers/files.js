// Private file storage in R2. Files are only reachable through short-lived signed links,
// issued after checking that the person is allowed to see the file.
import { looksDangerous, dangerousUpload, rejectedUpload } from '../guard.js';
import { canSeeInvestors } from './investors.js';
import { canApproveMoney } from './approvals.js';
import { json, bad, notFound, forbidden, int, oneOf, can, sign, verifySig, signingSecret, randomId, parseJsonArray } from '../lib.js';

const MAX_BYTES = 10 * 1024 * 1024;
const DESIGN_MAX_BYTES = 25 * 1024 * 1024; // finished designs (billboards, book covers) can be large
const PURPOSES = ['report', 'chat', 'profile', 'document', 'leave', 'ticket', 'evidence', 'wallpaper', 'idcard', 'signature', 'thumbprint', 'receipt', 'training', 'design', 'investor', 'client'];

// Check the real file type from its first bytes (do not trust the browser).
function sniff(bytes) {
  const b = bytes;
  const starts = (...sig) => sig.every((v, i) => b[i] === v);
  if (starts(0x25, 0x50, 0x44, 0x46)) return { mime: 'application/pdf', ext: 'pdf' };
  if (starts(0xff, 0xd8, 0xff)) return { mime: 'image/jpeg', ext: 'jpg' };
  if (starts(0x89, 0x50, 0x4e, 0x47)) return { mime: 'image/png', ext: 'png' };
  if (starts(0x52, 0x49, 0x46, 0x46) && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return { mime: 'image/webp', ext: 'webp' };
  if (starts(0x50, 0x4b, 0x03, 0x04)) return { mime: 'zip', ext: 'zip' }; // docx / xlsx are zip files
  if (starts(0xd0, 0xcf, 0x11, 0xe0)) return { mime: 'application/msword', ext: 'doc' };
  // Voice recordings made by the app: WebM/Opus (Android, computers), Ogg, or MP4 audio (iPhone).
  if (starts(0x1a, 0x45, 0xdf, 0xa3)) return { mime: 'audio/webm', ext: 'webm', audio: true };
  if (starts(0x4f, 0x67, 0x67, 0x53)) return { mime: 'audio/ogg', ext: 'ogg', audio: true };
  if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return { mime: 'audio/mp4', ext: 'm4a', audio: true };
  return null;
}

function officeMime(name) {
  const n = name.toLowerCase();
  if (n.endsWith('.docx')) return { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ext: 'docx' };
  if (n.endsWith('.xlsx')) return { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: 'xlsx' };
  if (n.endsWith('.pptx')) return { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', ext: 'pptx' };
  return null;
}

export async function uploadFile(request, env, ctx) {
  const len = Number(request.headers.get('content-length') || 0);
  if (len > DESIGN_MAX_BYTES + 100_000) throw bad('File is too large (max 25 MB).');
  const form = await request.formData().catch(() => null);
  if (!form) throw bad('Upload failed.');
  const file = form.get('file');
  const purpose = oneOf(form.get('purpose'), PURPOSES, 'Purpose');
  if (!file || typeof file === 'string') throw bad('No file was sent.');
  if (purpose === 'design' ? file.size > DESIGN_MAX_BYTES : file.size > MAX_BYTES) throw bad(purpose === 'design' ? 'Design file is too large (max 25 MB). Export it as a JPG or a smaller PDF.' : 'File is too large (max 10 MB).');
  if (purpose === 'document' && !can(ctx.user, 'manageStaff')) throw forbidden();
  if (purpose === 'training' && !can(ctx.user, 'managePolicies')) throw forbidden();
  if ((purpose === 'investor' || purpose === 'client') && !canSeeInvestors(ctx.user)) throw forbidden();
  const buf = new Uint8Array(await file.arrayBuffer());
  const danger = looksDangerous(buf, file.name || '');
  if (danger) await dangerousUpload(env, ctx, danger, file.name || '');
  let type = sniff(buf);
  if (type?.mime === 'zip') type = officeMime(file.name || '');
  if (!type) await rejectedUpload(env, ctx, file.name || '');
  if (!type) throw bad('Only PDF, Word (.doc/.docx), Excel (.xlsx), PowerPoint (.pptx), JPG, PNG and WebP files are allowed.');
  // Sound files are only accepted as chat voice notes recorded in the app.
  if (type.audio && purpose !== 'chat') throw bad('Only PDF, Word (.doc/.docx), Excel (.xlsx), PowerPoint (.pptx), JPG, PNG and WebP files are allowed.');
  if (purpose === 'profile' && !type.mime.startsWith('image/')) throw bad('Profile photo must be an image.');
  if (purpose === 'design' && !(type.mime.startsWith('image/') || type.mime === 'application/pdf')) throw bad('Upload the design as a JPG, PNG, WebP picture or a PDF.');
  if ((purpose === 'signature' || purpose === 'thumbprint') && !type.mime.startsWith('image/')) throw bad('Signatures and thumbprints must be pictures.');
  if (purpose === 'wallpaper' && !type.mime.startsWith('image/')) throw bad('Chat wallpaper must be a picture (JPG, PNG or WebP).');
  if (purpose === 'receipt' && !type.mime.startsWith('image/') && type.mime !== 'application/pdf') throw bad('A receipt must be a photo (JPG, PNG or WebP) or a PDF.');
  const safeName = String(file.name || 'file').replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'file';
  const key = `${purpose}/${ctx.user.id}/${Date.now()}-${randomId(9)}.${type.ext}`;
  await env.FILES.put(key, buf, { httpMetadata: { contentType: type.mime }, customMetadata: { owner: String(ctx.user.id) } });
  const ownerForDoc = purpose === 'document' ? int(form.get('staff_id'), { min: 1, name: 'Staff' }) : ctx.user.id;
  const r = await env.DB.prepare('INSERT INTO files (owner_id, r2_key, filename, mime, size, purpose) VALUES (?,?,?,?,?,?)')
    .bind(ownerForDoc, key, safeName, type.mime, buf.length, purpose).run();
  return json({ ok: true, file: { id: r.meta.last_row_id, filename: safeName, mime: type.mime, size: buf.length } });
}

async function canView(env, ctx, f) {
  const u = ctx.user;
  // A guarantor's photo, ID, signature and thumbprint are for HR and the owners only, not the staff member.
  if (f.purpose === 'guarantor') return ['super_admin', 'admin', 'hr'].includes(u.role);
  // Investor agreements and client files: only the Owner and people given Investors & clients access.
  if (f.purpose === 'investor' || f.purpose === 'client') return canSeeInvestors(u);
  if (f.owner_id === u.id) return true;
  if (['super_admin', 'admin', 'hr'].includes(u.role)) return true;
  if (f.purpose === 'profile' || f.purpose === 'wallpaper') return true; // photos and chat wallpapers are visible to colleagues
  if (f.purpose === 'chat') {
    const m = await env.DB.prepare(
      `SELECT 1 FROM messages x JOIN conversation_members m ON m.conversation_id = x.conversation_id
       WHERE (x.file_id = ? OR x.id IN (SELECT message_id FROM message_files WHERE file_id = ?)) AND x.deleted_at IS NULL AND m.staff_id = ? LIMIT 1`
    ).bind(f.id, f.id, u.id).first();
    return !!m;
  }
  if (f.purpose === 'report' && can(u, 'reviewReports')) {
    if (u.role !== 'supervisor') return true;
    const owner = await env.DB.prepare('SELECT department_id FROM staff WHERE id = ?').bind(f.owner_id).first();
    return owner?.department_id === u.department_id;
  }
  if (f.purpose === 'leave' && u.role === 'supervisor') {
    const owner = await env.DB.prepare('SELECT department_id FROM staff WHERE id = ?').bind(f.owner_id).first();
    return owner?.department_id === u.department_id;
  }
  // Training files are for everyone; receipts for the people who approve expense claims.
  if (f.purpose === 'training') return !!(await env.DB.prepare('SELECT 1 FROM trainings WHERE file_id = ? AND archived = 0 LIMIT 1').bind(f.id).first());
  if (f.purpose === 'receipt') return (await canApproveMoney(env, u)) && !!(await env.DB.prepare('SELECT 1 FROM expenses WHERE receipt_file_id = ? LIMIT 1').bind(f.id).first());
  if (f.purpose === 'evidence') {
    const k = await env.DB.prepare('SELECT 1 FROM strikes WHERE evidence_file_id = ? AND staff_id = ?').bind(f.id, u.id).first();
    return !!k;
  }
  return false;
}

export async function fileLink(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const f = await env.DB.prepare('SELECT * FROM files WHERE id = ?').bind(id).first();
  if (!f || !(await canView(env, ctx, f))) throw notFound('File not found.');
  const exp = Math.floor(Date.now() / 1000) + 300; // 5 minutes
  const sig = await sign(signingSecret(env), `file:${id}:${exp}`);
  return json({ url: `/api/f/${id}?exp=${exp}&sig=${sig}`, filename: f.filename, mime: f.mime });
}

// Public route, but only works with a valid, unexpired signature.
export async function serveFile(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const exp = Number(ctx.query.get('exp'));
  const sig = ctx.query.get('sig') || '';
  if (!exp || exp < Date.now() / 1000) return new Response('Link expired', { status: 410 });
  if (!(await verifySig(signingSecret(env), `file:${id}:${exp}`, sig))) return new Response('Forbidden', { status: 403 });
  const f = await env.DB.prepare('SELECT * FROM files WHERE id = ?').bind(id).first();
  if (!f) return new Response('Not found', { status: 404 });
  const obj = await env.FILES.get(f.r2_key);
  if (!obj) return new Response('Not found', { status: 404 });
  const inline = f.mime.startsWith('image/') || f.mime === 'application/pdf';
  return new Response(obj.body, {
    headers: {
      'content-type': f.mime,
      'content-disposition': `${inline ? 'inline' : 'attachment'}; filename="${f.filename.replace(/"/g, '')}"`,
      'cache-control': 'private, max-age=300',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
      'cross-origin-resource-policy': 'same-origin',
    },
  });
}

export { parseJsonArray };
