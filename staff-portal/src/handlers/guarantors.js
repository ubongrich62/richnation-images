// Guarantors. Each staff member names guarantors (2 by default; Management can change it). Each guarantor gets a
// private link, opens it on their own phone, fills in their details, uploads a photo and ID, and signs with their
// finger on the screen. The staff member signs their own undertaking the same way. Management review and approve
// or reject, and can remind staff who have not finished. Guarantors never block a staff member from the portal.
import { json, bad, notFound, forbidden, int, str, readJson, audit, notify, randomId, sign, verifySig, signingSecret, HttpError, MANAGEMENT, staffIdsWithRoles } from '../lib.js';
import { requirePin } from './security.js';
import { emailEnabled, brandedEmail, sendEmails } from '../email.js';
import { looksDangerous } from '../guard.js';
import { fpChallenge, fpVerify, fpLatest } from '../fingerprint.js';

const LINK_DAYS = 14;
const MAX_UPLOADS = 40;
export const GUARANTOR_EDITORS = ['super_admin', 'admin', 'hr'];
const KINDS = { photo: 'Passport photo', id: 'Copy of ID', signature: 'Signature' };
const DETAILS = [
  ['full_name', 'Full name', 3], ['phone', 'Phone number', 7], ['email', 'Email address', 6], ['address', 'Home address', 8],
  ['occupation', 'Occupation', 2], ['workplace', 'Place of work or business address', 3], ['relationship', 'Relationship to the staff member', 2],
  ['years_known', 'How many years you have known them', 1], ['id_type', 'Type of ID', 2], ['id_number', 'ID number', 4],
];

export const DEFAULT_AGREEMENT = `GUARANTOR'S UNDERTAKING

I, {guarantor}, guarantee that {staff} ({position}) is known to me as an honest and trustworthy person, and I recommend them for employment with {company}.

1. I confirm that the details I have given are true and that I have known {staff} for the number of years stated.
2. I undertake to help the company to locate {staff} if they leave without notice, and to tell the company of any change in my address or phone number.
3. If {staff} steals, damages or misuses money, goods or property of the company or its customers, or causes the company a loss through dishonesty, I will help the company to recover it and may be held responsible for it, as the law allows.
4. This guarantee lasts for as long as {staff} works for the company, unless I withdraw it in writing and the company accepts a new guarantor.
5. I understand that the company may contact me and check the information and documents I have provided.

By signing with my hand below, I agree to this undertaking.`;

export const STAFF_DECLARATION = `STAFF UNDERTAKING

I, {staff}, confirm that the information in my staff profile is true, that I have read the company's policies, and that I will handle the money, goods and property of {company} and its customers honestly. I understand that my guarantors are contacted if I break this trust.

By signing with my hand below, I agree to this undertaking.`;

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s) => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(s).length + 3) % 4)), (c) => c.charCodeAt(0));
const sha256 = async (data) => new Uint8Array(await crypto.subtle.digest('SHA-256', typeof data === 'string' ? new TextEncoder().encode(data) : data));
const hex = (u8) => [...u8].map((b) => b.toString(16).padStart(2, '0')).join('');
const parse = (t, d = {}) => { try { const v = JSON.parse(t || ''); return v && typeof v === 'object' ? v : d; } catch { return d; } };

async function settingsOf(env) {
  const rows = (await env.DB.prepare("SELECT key, value FROM settings WHERE key IN ('guarantors_required','guarantor_agreement','company_name')").all()).results;
  const m = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return { required: m.guarantors_required === undefined ? 2 : Math.max(0, Math.min(3, Number(m.guarantors_required) || 0)), agreement: m.guarantor_agreement || DEFAULT_AGREEMENT, company: m.company_name || 'RichNation Global Limited' };
}
const fill = (text, v) => text.replace(/\{(\w+)\}/g, (all, k) => (v[k] ?? all));


// ---------- tokens ----------
async function issueLink(env, gid) {
  const token = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const expires = Math.floor(Date.now() / 1000) + LINK_DAYS * 86400;
  await env.DB.prepare('UPDATE guarantors SET token_hash = ?, token_expires = ? WHERE id = ?').bind(hex(await sha256(token)), expires, gid).run();
  const base = (env.PORTAL_URL || '').replace(/\/$/, '');
  return { token, expires, path: `/guarantor.html#t=${token}`, base };
}

async function byToken(env, request) {
  const token = request.headers.get('x-guarantor-token') || '';
  if (token.length < 30) throw new HttpError(401, 'This guarantor link is not valid.', 'bad_link');
  const g = await env.DB.prepare('SELECT g.*, s.full_name AS staff_name, s.position_title, s.status AS staff_status FROM guarantors g JOIN staff s ON s.id = g.staff_id WHERE g.token_hash = ?').bind(hex(await sha256(token))).first();
  if (!g || g.token_expires < Date.now() / 1000 || g.staff_status === 'exited') throw new HttpError(401, 'This guarantor link has expired or was replaced. Ask the staff member to send you a new one.', 'bad_link');
  return g;
}

// ---------- requirements (used by the profile gate) ----------
export async function guarantorMissing(env, u) {
  const { required } = await settingsOf(env);
  if (!required) return [];
  const out = [];
  const { results } = await env.DB.prepare("SELECT slot, status FROM guarantors WHERE staff_id = ? AND status != 'rejected'").bind(u.id).all();
  for (let i = 1; i <= required; i++) if (!results.some((g) => g.slot === i)) out.push(`Guarantor ${i}`);
  const s = parse(u.staff_sign_data);
  if (!s.signature_file_id) out.push('Your signed undertaking');
  return out;
}

const publicView = (g) => ({ id: g.id, slot: g.slot, full_name: g.full_name, phone: g.phone, email: g.email, status: g.status, note: g.note, submitted_at: g.submitted_at, decided_at: g.decided_at });

// ---------- staff ----------
// ---------- 24-hour deadline ----------
export const GUARANTOR_HOURS = 24;
const nowSec = () => Math.floor(Date.now() / 1000);
// Done = every required guarantor has filled in their form, and the staff member signed their own undertaking.
async function stillToDo(env, u) {
  const missing = await guarantorMissing(env, u);
  const { results } = await env.DB.prepare("SELECT full_name FROM guarantors WHERE staff_id = ? AND status = 'invited'").bind(u.id).all();
  for (const g of results) missing.push(`${g.full_name} has not filled in the form yet`);
  return missing;
}
// Starts the 24 hours the first time a staff member is seen without their guarantors, and stops it once they are done.
async function deadlineFor(env, u, missing) {
  if (MANAGEMENT.includes(u.role)) return null;
  if (!missing.length) {
    if (u.guarantor_due_at || u.guarantor_locked_at) await env.DB.prepare('UPDATE staff SET guarantor_due_at = NULL, guarantor_locked_at = NULL WHERE id = ?').bind(u.id).run();
    return null;
  }
  if (u.guarantor_due_at) return u.guarantor_due_at;
  const due = nowSec() + GUARANTOR_HOURS * 3600;
  await env.DB.prepare('UPDATE staff SET guarantor_due_at = ? WHERE id = ? AND guarantor_due_at IS NULL').bind(due, u.id).run();
  return due;
}
// Called on every request once the deadline has passed.
export async function guarantorLockCheck(env, ctx, u) {
  const missing = await stillToDo(env, u);
  if (!missing.length) { await deadlineFor(env, u, missing); return; }
  if (!u.guarantor_locked_at) {
    const r = await env.DB.prepare("UPDATE staff SET guarantor_locked_at = datetime('now') WHERE id = ? AND guarantor_locked_at IS NULL").bind(u.id).run();
    if (r.meta?.changes) {
      await audit(env, ctx, 'guarantor.account_paused', 'staff', u.id, missing.join('; '));
      await notify(env, await staffIdsWithRoles(env, GUARANTOR_EDITORS), 'Account paused: guarantors missing',
        `${u.full_name}'s account was paused because the guarantor forms were not completed within ${GUARANTOR_HOURS} hours. Open their staff page to reactivate it for another ${GUARANTOR_HOURS} hours.`, '#/admin/staff/' + u.id).catch(() => {});
    }
  }
  throw new HttpError(423, `Your account is paused because your guarantor forms were not completed within ${GUARANTOR_HOURS} hours. Please contact management to reactivate your account. You will then have another ${GUARANTOR_HOURS} hours to finish.`, 'guarantor_locked');
}

// Management: reactivate a paused account and give another 24 hours.
export async function extendGuarantorDeadline(request, env, ctx) {
  needEditor(ctx.user);
  const id = int(ctx.params.id, { min: 1 });
  await requirePin(env, ctx, request);
  const s = await env.DB.prepare('SELECT id, full_name, role, deleted_at FROM staff WHERE id = ?').bind(id).first();
  if (!s || s.deleted_at) throw notFound();
  if (MANAGEMENT.includes(s.role)) throw bad('The guarantor deadline only applies to staff accounts.');
  const due = nowSec() + GUARANTOR_HOURS * 3600;
  await env.DB.prepare('UPDATE staff SET guarantor_due_at = ?, guarantor_locked_at = NULL WHERE id = ?').bind(due, id).run();
  await audit(env, ctx, 'guarantor.deadline_extended', 'staff', id, '');
  await notify(env, [id], 'Your account is active again', `Management reactivated your account. You have ${GUARANTOR_HOURS} hours to complete your guarantor forms in My guarantors.`, '#/guarantors');
  return json({ ok: true, due_at: due });
}

export async function myGuarantors(request, env, ctx) {
  const u = ctx.user;
  const st = await settingsOf(env);
  const todo = await stillToDo(env, u);
  const due = await deadlineFor(env, u, todo);
  const { results } = await env.DB.prepare('SELECT * FROM guarantors WHERE staff_id = ? ORDER BY slot').bind(u.id).all();
  const s = parse(u.staff_sign_data);
  return json({ required: st.required, items: results.map(publicView), missing: await guarantorMissing(env, u), to_do: todo,
    due_at: due, seconds_left: due ? Math.max(0, due - nowSec()) : null, hours: GUARANTOR_HOURS,
    declaration: fill(STAFF_DECLARATION, { staff: u.full_name, company: st.company }),
    my_sign: s.signed_at ? { signed_at: s.signed_at, signature_file_id: s.signature_file_id } : null });
}

export async function inviteGuarantor(request, env, ctx) {
  return nameGuarantor(env, ctx, ctx.user, ctx.params.slot, await readJson(request), false);
}

// Management name a guarantor for a staff member (for example when the staff member is stuck).
export async function adminInviteGuarantor(request, env, ctx) {
  needEditor(ctx.user);
  const u = await env.DB.prepare('SELECT id, full_name, email FROM staff WHERE id = ?').bind(int(ctx.params.id, { min: 1 })).first();
  if (!u) throw notFound();
  return nameGuarantor(env, ctx, u, ctx.params.slot, await readJson(request), true);
}

// A fresh link for a guarantor who has not signed yet (the old link stops working).
export async function guarantorLink(request, env, ctx) {
  const mine = !ctx.params.id;
  if (!mine) needEditor(ctx.user);
  const g = mine
    ? await env.DB.prepare('SELECT g.*, s.full_name AS staff_name FROM guarantors g JOIN staff s ON s.id = g.staff_id WHERE g.staff_id = ? AND g.slot = ?').bind(ctx.user.id, int(ctx.params.slot, { min: 1, max: 3 })).first()
    : await env.DB.prepare('SELECT g.*, s.full_name AS staff_name FROM guarantors g JOIN staff s ON s.id = g.staff_id WHERE g.id = ?').bind(int(ctx.params.id, { min: 1 })).first();
  if (!g) throw notFound();
  if (g.status !== 'invited') throw bad('This guarantor has already signed, so no new link is needed.');
  const link = await issueLink(env, g.id);
  await audit(env, ctx, 'guarantor.link', 'guarantor', g.id, { slot: g.slot, by_management: !mine });
  return json({ ok: true, path: link.path, expires: link.expires, full_name: g.full_name, phone: g.phone, staff_name: g.staff_name });
}

async function nameGuarantor(env, ctx, u, slotParam, b, byManagement) {
  const st = await settingsOf(env);
  const slot = int(slotParam, { min: 1, max: Math.max(1, st.required || 1) });
  const name = str(b.full_name, { min: 3, max: 120, name: 'Guarantor’s full name' });
  const phone = str(b.phone, { min: 7, max: 30, name: 'Guarantor’s phone number' });
  if (!/^[+\d][\d\s-]{6,}$/.test(phone)) throw bad('Enter a valid phone number for the guarantor.');
  const email = str(b.email, { max: 160 }).toLowerCase();
  if (!email) throw bad('Enter the guarantor’s email address.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad('The guarantor’s email address is not valid.');
  if (email && email === String(u.email).toLowerCase()) throw bad(byManagement ? 'The guarantor must be another person, not the staff member.' : 'Your guarantor must be another person.');
  const other = await env.DB.prepare("SELECT 1 FROM guarantors WHERE staff_id = ? AND slot != ? AND status != 'rejected' AND (replace(phone,' ','') = replace(?,' ','') OR lower(full_name) = lower(?))").bind(u.id, slot, phone, name).first();
  if (other) throw bad(byManagement ? 'The two guarantors must be different people.' : 'Your guarantors must be two different people.');
  const colleague = await env.DB.prepare("SELECT 1 FROM staff WHERE status != 'exited' AND id != ? AND (replace(phone,' ','') = replace(?,' ','') OR (? != '' AND lower(email) = ?))").bind(u.id, phone, email, email).first();
  if (colleague) throw bad('A guarantor cannot be a member of staff. Please choose someone outside the company.');
  const cur = await env.DB.prepare('SELECT * FROM guarantors WHERE staff_id = ? AND slot = ?').bind(u.id, slot).first();
  if (cur && ['submitted', 'approved'].includes(cur.status)) throw bad('This guarantor has already signed. Ask HR if they need to be changed.');
  let gid = cur?.id;
  if (cur) await env.DB.prepare("UPDATE guarantors SET full_name = ?, phone = ?, email = ?, status = 'invited', note = NULL, data = '{}', fingerprint = NULL, submitted_at = NULL, decided_by = NULL, decided_at = NULL WHERE id = ?").bind(name, phone, email || null, gid).run();
  else gid = (await env.DB.prepare('INSERT INTO guarantors (staff_id, slot, full_name, phone, email) VALUES (?,?,?,?,?)').bind(u.id, slot, name, phone, email || null).run()).meta.last_row_id;
  const link = await issueLink(env, gid);
  await audit(env, ctx, 'guarantor.invite', 'guarantor', gid, { slot, staff: u.id, by_management: byManagement });
  let emailed = false;
  if (email && emailEnabled(env)) {
    emailed = (await sendEmails(env, [{ email, full_name: name }], () => ({ subject: `${u.full_name} has named you as their guarantor`, ...brandedEmail(env, {
      kicker: 'Guarantor request', title: `${u.full_name} has named you as their guarantor`,
      body: `${u.full_name} works with ${st.company} and has named you as a guarantor.\n\nPlease open the link on your phone, read the guarantor’s undertaking, fill in your details, and sign with your finger. It takes about 5 minutes. The link works for ${LINK_DAYS} days.\n\nIf you do not know ${u.full_name}, please ignore this email.`,
      url: link.base ? link.base + link.path : null, link: link.path.slice(1), buttonText: 'Open the guarantor form', recipientName: name.split(' ')[0],
      footer: `You received this because ${u.full_name} gave your email address as their guarantor at ${st.company}. Nobody from the company will ever ask you for a password or bank PIN.`,
    }) }))) > 0;
  }
  return json({ ok: true, id: gid, path: link.path, expires: link.expires, emailed, staff_name: u.full_name });
}


// What to keep about the phone fingerprint check when a form is signed.
async function fingerprintFor(env, owner, b) {
  const fp = await fpLatest(env, owner);
  if (fp) return fp;
  if (b.no_fingerprint === true) return { method: 'Not available', note: 'Their phone has no fingerprint or face lock, or it could not be used.', verified_at: null };
  throw bad('Please confirm with your fingerprint first.');
}

// ---------- phone fingerprint ----------
export async function myFpChallenge(request, env, ctx) { return fpChallenge(env, 's:' + ctx.user.id, ctx.user.full_name); }
export async function myFpVerify(request, env, ctx) { const data = await fpVerify(request, env, 's:' + ctx.user.id, await readJson(request, 20_000)); return json({ ok: true, verified_at: data.verified_at }); }
export async function guarantorFpChallenge(request, env) { const g = await byToken(env, request); return fpChallenge(env, 'g:' + g.id, g.full_name); }
export async function guarantorFpVerify(request, env) { const g = await byToken(env, request); const data = await fpVerify(request, env, 'g:' + g.id, await readJson(request, 20_000)); return json({ ok: true, verified_at: data.verified_at }); }

export async function signMyUndertaking(request, env, ctx) {
  const u = ctx.user;
  const b = await readJson(request, 20_000);
  const fileOf = async (id, purpose, label) => {
    const f = await env.DB.prepare('SELECT id FROM files WHERE id = ? AND owner_id = ? AND purpose = ?').bind(int(id, { min: 1, name: label }), u.id, purpose).first();
    if (!f) throw bad(`${label} not found. Please do it again.`);
    return f.id;
  };
  const data = {
    signature_file_id: await fileOf(b.signature_file_id, 'signature', 'Your signature'),
    signed_at: new Date().toISOString(),
    fingerprint: await fingerprintFor(env, 's:' + u.id, b),
  };
  await env.DB.prepare('UPDATE staff SET staff_sign_data = ? WHERE id = ?').bind(JSON.stringify(data), u.id).run();
  await audit(env, ctx, 'staff.signed_undertaking', 'staff', u.id, '');
  return json({ ok: true });
}

// ---------- guarantor (public link, no login) ----------
export async function guarantorForm(request, env) {
  const g = await byToken(env, request);
  const st = await settingsOf(env);
  const d = parse(g.data);
  return json({ status: g.status, note: g.note, staff_name: g.staff_name, position: g.position_title || 'Staff', company: st.company, required: st.required,
    agreement: fill(st.agreement, { guarantor: g.full_name, staff: g.staff_name, position: g.position_title || 'staff member', company: st.company }),
    details: DETAILS.map(([key, label, min]) => ({ key, label, required: min > 0, value: key === 'full_name' ? g.full_name : key === 'phone' ? g.phone : key === 'email' ? g.email || '' : d[key] || '' })),
    files: Object.fromEntries(Object.keys(KINDS).map((k) => [k, !!d['file_' + k]])), id_types: ['National ID card (NIN)', 'International passport', "Driver's licence", "Voter's card"] });
}

export async function guarantorUpload(request, env) {
  const g = await byToken(env, request);
  if (g.status === 'approved') throw bad('This guarantor form has been approved and can no longer be changed.');
  const d = parse(g.data);
  if ((d.uploads || 0) >= MAX_UPLOADS) throw bad('Too many uploads on this link. Ask the staff member to send you a new one.');
  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  const kind = String(form?.get('kind') || '');
  if (!KINDS[kind]) throw bad('Unknown upload.');
  if (!file || typeof file === 'string') throw bad('No file was sent.');
  if (file.size > 8 * 1024 * 1024) throw bad('File is too large (max 8 MB).');
  const buf = new Uint8Array(await file.arrayBuffer());
  if (looksDangerous(buf, file.name || '')) throw bad('This file looks dangerous and was blocked.');
  const b = buf;
  const type = b[0] === 0xff && b[1] === 0xd8 ? ['image/jpeg', 'jpg'] : b[0] === 0x89 && b[1] === 0x50 ? ['image/png', 'png']
    : b[0] === 0x52 && b[8] === 0x57 ? ['image/webp', 'webp'] : b[0] === 0x25 && b[1] === 0x50 && kind === 'id' ? ['application/pdf', 'pdf'] : null;
  if (!type) throw bad(kind === 'id' ? 'Upload a photo (JPG, PNG) or PDF of the ID.' : 'Upload a photo (JPG or PNG).');
  const key = `guarantor/${g.staff_id}/${g.id}-${kind}-${Date.now()}-${randomId(6)}.${type[1]}`;
  await env.FILES.put(key, buf, { httpMetadata: { contentType: type[0] }, customMetadata: { guarantor: String(g.id) } });
  const r = await env.DB.prepare("INSERT INTO files (owner_id, r2_key, filename, mime, size, purpose) VALUES (?,?,?,?,?, 'guarantor')").bind(g.staff_id, key, `guarantor${g.slot}-${kind}.${type[1]}`, type[0], buf.length).run();
  d['file_' + kind] = r.meta.last_row_id;
  d.uploads = (d.uploads || 0) + 1;
  await env.DB.prepare('UPDATE guarantors SET data = ? WHERE id = ?').bind(JSON.stringify(d), g.id).run();
  return json({ ok: true });
}

export async function guarantorSubmit(request, env) {
  const g = await byToken(env, request);
  if (g.status === 'approved') throw bad('This guarantor form has already been approved.');
  const b = await readJson(request, 20_000);
  const v = b.values || {};
  const d = parse(g.data);
  for (const [key, label, min] of DETAILS) {
    const val = str(v[key], { max: key === 'address' || key === 'workplace' ? 300 : 120 });
    if (min && val.length < min) throw bad(`Please fill in: ${label}.`);
    d[key] = val;
  }
  if (d.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) throw bad('Your email address is not valid.');
  if (!/^\d{1,2}$/.test(d.years_known)) throw bad('Enter how many years you have known them as a number.');
  for (const [k, label] of Object.entries(KINDS)) if (!d['file_' + k]) throw bad(`Please add: ${label}.`);
  if (!b.agree) throw bad('Please tick that you agree to the undertaking.');
  const fp = await fingerprintFor(env, 'g:' + g.id, b);
  d.signed_ip = request.headers.get('cf-connecting-ip') || '';
  await env.DB.prepare("UPDATE guarantors SET full_name = ?, phone = ?, email = ?, data = ?, fingerprint = ?, status = 'submitted', note = NULL, submitted_at = datetime('now') WHERE id = ?")
    .bind(d.full_name, d.phone, d.email || null, JSON.stringify(d), JSON.stringify(fp), g.id).run();
  await audit(env, { user: null, ip: d.signed_ip, ua: 'guarantor link' }, 'guarantor.submitted', 'guarantor', g.id, { staff: g.staff_id });
  const hr = (await env.DB.prepare("SELECT id FROM staff WHERE role IN ('super_admin','admin','hr') AND status = 'active'").all()).results.map((x) => x.id);
  await notify(env, hr, 'Guarantor form signed', `${d.full_name} signed as guarantor ${g.slot} for ${g.staff_name}. Please check and approve it.`, `#/admin/staff/${g.staff_id}`);
  await notify(env, [g.staff_id], 'Your guarantor has signed', `${d.full_name} has signed your guarantor form. HR will check it.`, '#/guarantors');
  return json({ ok: true });
}

// ---------- management ----------
function needEditor(u) { if (!GUARANTOR_EDITORS.includes(u.role)) throw forbidden(); }

export async function staffGuarantors(request, env, ctx) {
  needEditor(ctx.user);
  const id = int(ctx.params.id, { min: 1 });
  const s = await env.DB.prepare('SELECT id, full_name, role, staff_sign_data, guarantor_due_at, guarantor_locked_at FROM staff WHERE id = ?').bind(id).first();
  if (!s) throw notFound();
  const deadline = MANAGEMENT.includes(s.role) ? null : { due_at: s.guarantor_due_at, seconds_left: s.guarantor_due_at ? Math.max(0, s.guarantor_due_at - nowSec()) : null, paused: !!s.guarantor_locked_at || (!!s.guarantor_due_at && s.guarantor_due_at < nowSec()), paused_at: s.guarantor_locked_at };
  const { results } = await env.DB.prepare('SELECT g.*, d.full_name AS decided_by_name FROM guarantors g LEFT JOIN staff d ON d.id = g.decided_by WHERE g.staff_id = ? ORDER BY g.slot').bind(id).all();
  const st = await settingsOf(env);
  return json({ required: st.required, staff_name: s.full_name, deadline, my_sign: parse(s.staff_sign_data, null), items: results.map((g) => {
    const d = parse(g.data);
    return { ...publicView(g), decided_by_name: g.decided_by_name, details: Object.fromEntries(DETAILS.map(([k, label]) => [label, k === 'full_name' ? g.full_name : k === 'phone' ? g.phone : k === 'email' ? g.email : d[k]])),
      files: Object.fromEntries(Object.keys(KINDS).map((k) => [k, d['file_' + k] || null])), signed_ip: d.signed_ip || null, fingerprint: parse(g.fingerprint, null) };
  }) });
}

export async function listGuarantors(request, env, ctx) {
  needEditor(ctx.user);
  const status = ctx.query.get('status') || 'submitted';
  const { results } = await env.DB.prepare('SELECT g.id, g.slot, g.full_name, g.phone, g.status, g.submitted_at, g.staff_id, s.full_name AS staff_name, s.staff_no FROM guarantors g JOIN staff s ON s.id = g.staff_id WHERE g.status = ? ORDER BY g.id DESC LIMIT 300').bind(status).all();
  return json({ items: results });
}

export async function decideGuarantor(request, env, ctx) {
  needEditor(ctx.user);
  const id = int(ctx.params.id, { min: 1 });
  const g = await env.DB.prepare('SELECT * FROM guarantors WHERE id = ?').bind(id).first();
  if (!g) throw notFound();
  if (g.staff_id === ctx.user.id) throw forbidden('You cannot approve your own guarantor.');
  const b = await readJson(request);
  if (b.approve) {
    if (g.status !== 'submitted') throw bad('Only a signed guarantor form can be approved.');
    await env.DB.prepare("UPDATE guarantors SET status = 'approved', note = NULL, decided_by = ?, decided_at = datetime('now'), token_hash = NULL WHERE id = ?").bind(ctx.user.id, id).run();
    await notify(env, [g.staff_id], 'Guarantor approved', `HR approved ${g.full_name} as your guarantor.`, '#/guarantors');
  } else {
    const note = str(b.note, { min: 5, max: 500, name: 'Reason' });
    await env.DB.prepare("UPDATE guarantors SET status = 'rejected', note = ?, decided_by = ?, decided_at = datetime('now'), token_hash = NULL WHERE id = ?").bind(note, ctx.user.id, id).run();
    await notify(env, [g.staff_id], 'Guarantor not accepted', `HR did not accept ${g.full_name} as your guarantor: ${note}\n\nPlease name a guarantor again in My guarantors.`, '#/guarantors');
  }
  await audit(env, ctx, b.approve ? 'guarantor.approve' : 'guarantor.reject', 'guarantor', id, b.note || '');
  return json({ ok: true });
}

export async function getGuarantorForm(request, env, ctx) {
  needEditor(ctx.user);
  const st = await settingsOf(env);
  return json({ required: st.required, agreement: st.agreement, default_agreement: DEFAULT_AGREEMENT });
}

export async function saveGuarantorForm(request, env, ctx) {
  if (!['super_admin', 'admin'].includes(ctx.user.role)) throw forbidden('Only the Super Admin and Admin can change the guarantor form.');
  const b = await readJson(request, 30_000);
  const required = int(b.required, { min: 0, max: 3, name: 'Number of guarantors' });
  const agreement = b.reset ? DEFAULT_AGREEMENT : str(b.agreement, { min: 50, max: 8000, name: 'Undertaking', trim: false }).trim();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO settings (key, value) VALUES ('guarantors_required', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(String(required)),
    env.DB.prepare("INSERT INTO settings (key, value) VALUES ('guarantor_agreement', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(agreement),
  ]);
  await audit(env, ctx, 'guarantor.form_saved', 'settings', null, { required });
  return getGuarantorForm(request, env, ctx);
}

// ---------- reminders (Management) ----------
// Who has not finished: guarantors not named, refused, or still waiting to sign, or no signed undertaking.
async function outstanding(env, staffId) {
  const u = await env.DB.prepare("SELECT id, full_name, email, role, status, staff_sign_data FROM staff WHERE id = ?").bind(staffId).first();
  if (!u || u.status !== 'active') return null;
  const missing = await guarantorMissing(env, u);
  const { results } = await env.DB.prepare("SELECT full_name FROM guarantors WHERE staff_id = ? AND status = 'invited'").bind(staffId).all();
  for (const g of results) missing.push(`${g.full_name} has not signed yet`);
  return { u, missing };
}

async function sendReminder(env, ctx, o) {
  const text = `Please complete your guarantor setup in My guarantors. Still to do: ${o.missing.join('; ')}.`;
  await notify(env, [o.u.id], 'Reminder: complete your guarantors', text, '#/guarantors');
  if (o.u.email && emailEnabled(env)) {
    await sendEmails(env, [{ email: o.u.email, full_name: o.u.full_name }], () => ({ subject: 'Reminder: complete your guarantors', ...brandedEmail(env, {
      kicker: 'Reminder', title: 'Please complete your guarantors', recipientName: o.u.full_name.split(' ')[0],
      body: `${text}\n\nOpen the portal, go to My guarantors, and send each guarantor their private link. They sign on their own phone in about 5 minutes. You also sign your own undertaking there.`,
      link: '#/guarantors', buttonText: 'Open My guarantors',
    }) })).catch(() => 0);
  }
  await audit(env, ctx, 'guarantor.reminder', 'staff', o.u.id, o.missing.join('; '));
}

export async function remindStaff(request, env, ctx) {
  needEditor(ctx.user);
  const o = await outstanding(env, int(ctx.params.id, { min: 1 }));
  if (!o) throw notFound();
  if (!o.missing.length) throw bad('This staff member has nothing left to do.');
  await sendReminder(env, ctx, o);
  return json({ ok: true, missing: o.missing });
}

// Everyone not finished, with what each still has to do.
export async function notFinished(request, env, ctx) {
  needEditor(ctx.user);
  const { results } = await env.DB.prepare("SELECT id, staff_no FROM staff WHERE status = 'active' AND role != 'super_admin' ORDER BY full_name").all();
  const items = [];
  for (const r of results) { const o = await outstanding(env, r.id); if (o?.missing.length) items.push({ staff_id: r.id, staff_no: r.staff_no, staff_name: o.u.full_name, missing: o.missing }); }
  return json({ items });
}

export async function remindAll(request, env, ctx) {
  needEditor(ctx.user);
  const { results } = await env.DB.prepare("SELECT id FROM staff WHERE status = 'active' AND role != 'super_admin'").all();
  let n = 0;
  for (const r of results) { const o = await outstanding(env, r.id); if (o?.missing.length) { await sendReminder(env, ctx, o); n++; } }
  return json({ ok: true, reminded: n });
}
