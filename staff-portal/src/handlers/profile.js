// The staff profile every staff member must complete before using the portal.
// Management (Super Admin and Admin) can add, rename, remove or make optional any field. Answers are kept
// as JSON on the staff record, except phone and address, which stay in their own columns.
import { guarantorMissing } from './guarantors.js';
import { json, readJson, bad, forbidden, notFound, int, auditStmt, notify } from '../lib.js';

export const FIELD_EDITORS = ['super_admin', 'admin'];
const TYPES = ['text', 'date', 'select', 'email', 'tel', 'textarea', 'file'];
const COLUMN_FIELDS = { phone: 'phone', address: 'address' }; // stored in their own columns

export const DEFAULT_FIELDS = [
  { key: 'date_of_birth', label: 'Date of birth', type: 'date', required: true, section: 'Personal details' },
  { key: 'gender', label: 'Gender', type: 'select', options: ['Male', 'Female'], required: true, section: 'Personal details' },
  { key: 'marital_status', label: 'Marital status', type: 'select', options: ['Single', 'Married', 'Divorced', 'Widowed'], required: true, section: 'Personal details' },
  { key: 'nationality', label: 'Nationality', type: 'text', required: true, section: 'Personal details' },
  { key: 'state_of_origin', label: 'State of origin', type: 'text', required: true, section: 'Personal details' },
  { key: 'phone', label: 'Phone number', type: 'tel', required: true, section: 'Contact' },
  { key: 'phone2', label: 'Second phone number', type: 'tel', required: false, section: 'Contact' },
  { key: 'personal_email', label: 'Personal email', type: 'email', required: true, section: 'Contact' },
  { key: 'address', label: 'Home address', type: 'textarea', required: true, section: 'Contact' },
  { key: 'nok_name', label: 'Next of kin: full name', type: 'text', required: true, section: 'Next of kin' },
  { key: 'nok_relationship', label: 'Next of kin: relationship', type: 'text', required: true, section: 'Next of kin' },
  { key: 'nok_phone', label: 'Next of kin: phone number', type: 'tel', required: true, section: 'Next of kin' },
  { key: 'nok_address', label: 'Next of kin: address', type: 'textarea', required: true, section: 'Next of kin' },
  { key: 'id_type', label: 'ID type', type: 'select', options: ['National ID (NIN)', 'International passport', "Driver's licence", "Voter's card"], required: false, section: 'Identification' },
  { key: 'id_number', label: 'ID number', type: 'text', required: false, section: 'Identification' },
  { key: 'id_file', label: 'Copy of your ID (photo or PDF)', type: 'file', required: false, section: 'Identification' },
];

export async function getFields(env) {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'profile_fields'").first();
  try { const f = JSON.parse(row?.value || ''); if (Array.isArray(f) && f.length) return f; } catch { /* use the defaults */ }
  return DEFAULT_FIELDS;
}

const parseData = (u) => { try { const d = JSON.parse(u.profile_data || '{}'); return d && typeof d === 'object' ? d : {}; } catch { return {}; } };
const valueOf = (u, data, key) => (COLUMN_FIELDS[key] ? u[COLUMN_FIELDS[key]] : data[key]) ?? '';

// What is still missing. The photo and bank details are always required.
export function missingFor(u, fields) {
  const data = parseData(u);
  const out = [];
  if (!u.photo_file_id) out.push('Profile photo');
  for (const f of fields) if (f.required && !String(valueOf(u, data, f.key)).trim()) out.push(f.label);
  if (!u.bank_account_no && !u.bank_change_pending) out.push('Bank details');
  return out;
}

// Staff (not Management) must finish their profile; the gate in auth.js calls this.
export async function profileIncomplete(env, u) {
  if (u.role !== 'staff') return false;
  return missingFor(u, await getFields(env)).length > 0 || (await guarantorMissing(env, u)).length > 0;
}

export async function myProfileForm(request, env, ctx) {
  const u = ctx.user;
  const fields = await getFields(env);
  const data = parseData(u);
  const values = Object.fromEntries(fields.map((f) => [f.key, valueOf(u, data, f.key)]));
  return json({ fields, values, photo_file_id: u.photo_file_id || null, bank: { bank_name: u.bank_name, last4: (u.bank_account_no || '').slice(-4), pending: !!u.bank_change_pending },
    missing: missingFor(u, fields), guarantor_missing: await guarantorMissing(env, u), full_name: u.full_name, position_title: u.position_title, job_description: u.job_description });
}

function checkValue(f, v) {
  v = String(v ?? '').trim();
  if (!v) { if (f.required) throw bad(`Please fill in: ${f.label}.`); return ''; }
  if (v.length > (f.type === 'textarea' ? 500 : 150)) throw bad(`${f.label} is too long.`);
  if (f.type === 'date') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(Date.parse(v))) throw bad(`${f.label}: choose a date from the calendar.`);
    if (f.key === 'date_of_birth') {
      const age = (Date.now() - Date.parse(v)) / (365.25 * 864e5);
      if (age < 16 || age > 90) throw bad('Please check your date of birth.');
    }
  }
  if (f.type === 'email' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) throw bad(`${f.label}: enter a valid email address.`);
  if (f.type === 'tel' && !/^\+?[\d\s()-]{7,20}$/.test(v)) throw bad(`${f.label}: enter a valid phone number.`);
  if (f.type === 'select' && Array.isArray(f.options) && f.options.length && !f.options.includes(v)) throw bad(`${f.label}: choose one of the options.`);
  return v;
}

export async function saveMyProfileForm(request, env, ctx) {
  const u = ctx.user;
  const b = await readJson(request);
  const fields = await getFields(env);
  const data = parseData(u);
  const cols = { phone: u.phone, address: u.address };
  for (const f of fields) {
    if (!(f.key in (b.values || {}))) { if (f.required && !String(valueOf(u, data, f.key)).trim()) throw bad(`Please fill in: ${f.label}.`); continue; }
    let v = checkValue(f, b.values[f.key]);
    if (f.type === 'file' && v) {
      const id = int(v, { min: 1, name: f.label });
      const file = await env.DB.prepare("SELECT id FROM files WHERE id = ? AND owner_id = ? AND purpose = 'idcard'").bind(id, u.id).first();
      if (!file) throw bad(`${f.label}: upload the file again.`);
      v = String(id);
    }
    if (COLUMN_FIELDS[f.key]) cols[COLUMN_FIELDS[f.key]] = v; else data[f.key] = v;
  }
  const photo = b.photo_file_id ? int(b.photo_file_id, { min: 1, name: 'Photo' }) : null;
  if (photo && !(await env.DB.prepare("SELECT id FROM files WHERE id = ? AND owner_id = ? AND purpose = 'profile'").bind(photo, u.id).first())) throw bad('Upload your photo again.');
  // Keep the old next-of-kin line filled for older screens and letters.
  const nok = [data.nok_name, data.nok_relationship, data.nok_phone].filter(Boolean).join(', ') || u.next_of_kin;
  const after = { ...u, ...cols, profile_data: JSON.stringify(data), photo_file_id: photo || u.photo_file_id };
  const complete = missingFor(after, fields).length === 0;
  await env.DB.batch([
    env.DB.prepare(`UPDATE staff SET phone = ?, address = ?, next_of_kin = ?, profile_data = ?, photo_file_id = COALESCE(?, photo_file_id),
      profile_completed_at = CASE WHEN ? THEN COALESCE(profile_completed_at, datetime('now')) ELSE profile_completed_at END WHERE id = ?`)
      .bind(cols.phone, cols.address, nok, JSON.stringify(data), photo, complete ? 1 : 0, u.id),
    auditStmt(env, ctx, 'profile.update', 'staff', u.id, complete && !u.profile_completed_at ? 'completed' : ''),
  ]);
  if (complete && !u.profile_completed_at) {
    const { results } = await env.DB.prepare("SELECT id FROM staff WHERE role IN ('super_admin','admin','hr') AND status = 'active'").all();
    await notify(env, results.map((r) => r.id), 'Profile completed', `${u.full_name} completed their staff profile.`, `#/admin/staff/${u.id}`);
  }
  return json({ ok: true, complete, missing: missingFor(after, fields) });
}

// Management: see a staff member's answers.
export async function staffProfileAnswers(request, env, ctx) {
  if (!['super_admin', 'admin', 'hr'].includes(ctx.user.role)) throw forbidden();
  const id = int(ctx.params.id, { min: 1 });
  const u = await env.DB.prepare('SELECT * FROM staff WHERE id = ?').bind(id).first();
  if (!u) throw notFound();
  if (u.role === 'super_admin' && ctx.user.role !== 'super_admin') throw forbidden();
  const fields = await getFields(env);
  const data = parseData(u);
  return json({ fields, values: Object.fromEntries(fields.map((f) => [f.key, valueOf(u, data, f.key)])), missing: missingFor(u, fields), completed_at: u.profile_completed_at });
}

// Management: change the form (add, rename, remove, required or optional).
export async function saveFields(request, env, ctx) {
  if (!FIELD_EDITORS.includes(ctx.user.role)) throw forbidden('Only the Super Admin and Admin can change the profile form.');
  const b = await readJson(request);
  if (b.reset) {
    await env.DB.batch([env.DB.prepare("DELETE FROM settings WHERE key = 'profile_fields'"), auditStmt(env, ctx, 'settings.profile_fields', 'settings', null, { reset: true })]);
    return json({ fields: DEFAULT_FIELDS });
  }
  if (!Array.isArray(b.fields) || !b.fields.length || b.fields.length > 60) throw bad('The form needs between 1 and 60 fields.');
  const seen = new Set();
  const fields = b.fields.map((f, i) => {
    const label = String(f.label || '').trim().slice(0, 80);
    if (label.length < 2) throw bad(`Field ${i + 1} needs a name.`);
    let key = String(f.key || '').trim() || 'f_' + label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30);
    if (!/^[a-z][a-z0-9_]{1,40}$/.test(key)) key = 'f_' + (i + 1);
    while (seen.has(key)) key += '_2';
    seen.add(key);
    const type = TYPES.includes(f.type) ? f.type : 'text';
    const options = type === 'select' ? [...new Set((Array.isArray(f.options) ? f.options : String(f.options || '').split(',')).map((o) => String(o).trim().slice(0, 60)).filter(Boolean))].slice(0, 30) : undefined;
    if (type === 'select' && (!options || options.length < 2)) throw bad(`"${label}" is a choice list: give at least 2 options, separated by commas.`);
    return { key, label, type, ...(options ? { options } : {}), required: !!f.required, section: String(f.section || 'Other details').trim().slice(0, 40) || 'Other details' };
  });
  await env.DB.batch([
    env.DB.prepare("INSERT INTO settings (key, value) VALUES ('profile_fields', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(fields)),
    auditStmt(env, ctx, 'settings.profile_fields', 'settings', null, { count: fields.length }),
  ]);
  return json({ fields });
}

export async function listFields(request, env, ctx) {
  if (!['super_admin', 'admin', 'hr'].includes(ctx.user.role)) throw forbidden();
  return json({ fields: await getFields(env), can_edit: FIELD_EDITORS.includes(ctx.user.role) });
}
