// Investors & clients: a private register for the Owner (and anyone the Owner gives "investors" access).
// Every change is recorded in the audit log; deleting needs the password again. Files stay in R2 and are
// only opened by people with this access.
import { json, bad, forbidden, notFound, readJson, str, dateStr, oneOf, nairaToKobo, hasAccess, audit, getSettings } from '../lib.js';
import { requireRecentLogin } from '../auth.js';
import { buildXlsx } from '../xlsx.js';

const WORDS = { full_name: 'name', amount_kobo: 'amount', joined_on: 'date joined', start_date: 'start date', channel_name: 'channel', channel_url: 'channel link', fee_kobo: 'amount to pay', paid_kobo: 'amount paid' };
const money = (v, name) => (v === '' || v == null || Number(String(v).replace(/[,\s₦]/g, '')) === 0 ? 0 : nairaToKobo(v, name));
const ngn = (k) => '₦' + (k / 100).toLocaleString('en-GB', { maximumFractionDigits: 2 });
// A YouTube link only (or nothing), so the button can never open some other site.
function channelUrl(v) {
  const s = str(v, { max: 300, name: 'Channel link' });
  if (!s) return '';
  let u; try { u = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s); } catch { throw bad('Enter the channel’s YouTube link, or leave it empty.'); }
  if (!/(^|\.)youtube\.com$|^youtu\.be$/i.test(u.hostname)) throw bad('The channel link must be a YouTube link (youtube.com).');
  u.protocol = 'https:';
  return u.toString();
}
const words = (keys) => keys.map((k) => WORDS[k] || k).join(', ');
export const STATUSES = ['active', 'prospect', 'paused', 'ended'];
export const canSeeInvestors = (u) => u.role === 'super_admin' || hasAccess(u, 'investors');
const guard = (ctx) => { if (!canSeeInvestors(ctx.user)) throw forbidden('Only the Owner, or someone the Owner allows, can open Investors & clients.'); };
const optDate = (v, name) => (v ? dateStr(v, name) : null);
const email = (v) => { const e = str(v, { max: 160, name: 'Email' }).toLowerCase(); if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw bad('Enter a valid email address, or leave it empty.'); return e; };
const phone = (v) => { const p = str(v, { max: 30, name: 'Phone' }); if (p && !/^[+\d][\d\s()-]{5,}$/.test(p)) throw bad('Enter a valid phone number, or leave it empty.'); return p; };

// A file may be attached only if the person uploaded it for this register.
async function checkFile(env, ctx, id, purpose) {
  const f = await env.DB.prepare('SELECT id, owner_id, purpose FROM files WHERE id = ?').bind(id).first();
  if (!f || f.purpose !== purpose || f.owner_id !== ctx.user.id) throw bad('That file cannot be attached. Upload it again.');
  return f.id;
}

async function removeFiles(env, ids) {
  for (const id of ids.filter(Boolean)) {
    const f = await env.DB.prepare('SELECT r2_key FROM files WHERE id = ?').bind(id).first();
    if (!f) continue;
    await env.DB.prepare('DELETE FROM files WHERE id = ?').bind(id).run();
    await env.FILES.delete(f.r2_key).catch(() => {});
  }
}

async function loadAll(env) {
  const [inv, cli, cf] = await env.DB.batch([
    env.DB.prepare(`SELECT i.*, f.filename AS agreement_name, s.full_name AS added_by FROM investors i LEFT JOIN files f ON f.id = i.agreement_file_id
      LEFT JOIN staff s ON s.id = i.created_by ORDER BY i.full_name COLLATE NOCASE`),
    env.DB.prepare('SELECT c.*, s.full_name AS added_by FROM clients c LEFT JOIN staff s ON s.id = c.created_by ORDER BY c.name COLLATE NOCASE'),
    env.DB.prepare('SELECT x.client_id, f.id, f.filename, f.mime FROM client_files x JOIN files f ON f.id = x.file_id ORDER BY f.id'),
  ]);
  const files = {};
  for (const f of cf.results) (files[f.client_id] ||= []).push({ id: f.id, filename: f.filename, mime: f.mime });
  return { investors: inv.results, clients: cli.results.map((c) => ({ ...c, files: files[c.id] || [] })) };
}

export async function listAll(request, env, ctx) {
  guard(ctx);
  const d = await loadAll(env);
  const totalPct = Math.round(d.investors.reduce((a, i) => a + Number(i.percentage || 0), 0) * 100) / 100;
  const totalKobo = d.investors.reduce((a, i) => a + i.amount_kobo, 0);
  const owing = d.clients.reduce((a, c) => a + Math.max(0, c.fee_kobo - c.paid_kobo), 0);
  return json({ ...d, total_percentage: totalPct, total_amount_kobo: totalKobo, total_owing_kobo: owing, statuses: STATUSES });
}

async function investorInput(env, ctx, request) {
  const b = await readJson(request);
  const pct = Number(b.percentage ?? 0);
  if (!isFinite(pct) || pct < 0 || pct > 100) throw bad('The percentage must be between 0 and 100.');
  return {
    full_name: str(b.full_name, { min: 2, max: 120, name: 'Name' }),
    phone: phone(b.phone), email: email(b.email),
    amount_kobo: b.amount === '' || b.amount == null ? 0 : nairaToKobo(b.amount, 'Amount'),
    percentage: Math.round(pct * 100) / 100,
    joined_on: optDate(b.joined_on, 'Date joined'),
    notes: str(b.notes, { max: 4000, name: 'Notes' }),
    agreement_file_id: b.agreement_file_id ? await checkFile(env, ctx, Number(b.agreement_file_id), 'investor') : null,
    keep_agreement: b.agreement_file_id === undefined,
  };
}

export async function createInvestor(request, env, ctx) {
  guard(ctx);
  const v = await investorInput(env, ctx, request);
  const r = await env.DB.prepare('INSERT INTO investors (full_name, phone, email, amount_kobo, percentage, joined_on, notes, agreement_file_id, created_by) VALUES (?,?,?,?,?,?,?,?,?)')
    .bind(v.full_name, v.phone, v.email, v.amount_kobo, v.percentage, v.joined_on, v.notes, v.agreement_file_id, ctx.user.id).run();
  await audit(env, ctx, 'investor.add', 'investor', r.meta.last_row_id, `${v.full_name}: ${v.percentage}%`);
  return json({ ok: true, id: r.meta.last_row_id });
}

export async function updateInvestor(request, env, ctx) {
  guard(ctx);
  const id = Number(ctx.params.id);
  const old = await env.DB.prepare('SELECT * FROM investors WHERE id = ?').bind(id).first();
  if (!old) throw notFound('This investor was not found.');
  const v = await investorInput(env, ctx, request);
  const fileId = v.keep_agreement ? old.agreement_file_id : v.agreement_file_id;
  await env.DB.prepare("UPDATE investors SET full_name=?, phone=?, email=?, amount_kobo=?, percentage=?, joined_on=?, notes=?, agreement_file_id=?, updated_at=datetime('now') WHERE id=?")
    .bind(v.full_name, v.phone, v.email, v.amount_kobo, v.percentage, v.joined_on, v.notes, fileId, id).run();
  if (old.agreement_file_id && old.agreement_file_id !== fileId) await removeFiles(env, [old.agreement_file_id]);
  const changed = ['full_name', 'phone', 'email', 'amount_kobo', 'percentage', 'joined_on', 'notes'].filter((k) => String(old[k] ?? '') !== String(v[k] ?? ''));
  if (old.agreement_file_id !== fileId) changed.push('agreement');
  await audit(env, ctx, 'investor.edit', 'investor', id, `${v.full_name}: changed ${words(changed) || 'nothing'}`);
  return json({ ok: true });
}

export async function deleteInvestor(request, env, ctx) {
  guard(ctx);
  requireRecentLogin(ctx, 300);
  const id = Number(ctx.params.id);
  const old = await env.DB.prepare('SELECT * FROM investors WHERE id = ?').bind(id).first();
  if (!old) throw notFound('This investor was not found.');
  await env.DB.prepare('DELETE FROM investors WHERE id = ?').bind(id).run();
  await removeFiles(env, [old.agreement_file_id]);
  await audit(env, ctx, 'investor.delete', 'investor', id, `${old.full_name}: ${old.percentage}%, ₦${(old.amount_kobo / 100).toLocaleString('en-GB')}`);
  return json({ ok: true });
}

async function clientInput(env, ctx, request) {
  const b = await readJson(request);
  const ids = Array.isArray(b.file_ids) ? [...new Set(b.file_ids.map(Number))] : null;
  if (ids && ids.length > 10) throw bad('You can attach up to 10 files to a client.');
  const v = {
    name: str(b.name, { min: 2, max: 120, name: 'Name' }),
    company: str(b.company, { max: 160, name: 'Company' }),
    contact: str(b.contact, { max: 200, name: 'Contact' }),
    service: str(b.service, { max: 200, name: 'Service' }),
    start_date: optDate(b.start_date, 'Start date'),
    status: oneOf(b.status || 'active', STATUSES, 'Status'),
    notes: str(b.notes, { max: 4000, name: 'Notes' }),
    channel_name: str(b.channel_name, { max: 120, name: 'Channel name' }),
    channel_url: channelUrl(b.channel_url),
    fee_kobo: money(b.fee, 'Amount to pay'),
    paid_kobo: money(b.paid, 'Amount paid'),
    file_ids: ids,
  };
  if (v.paid_kobo > v.fee_kobo && v.fee_kobo > 0) throw bad('The amount paid is more than the amount they agreed to pay. Check both amounts.');
  return v;
}

async function setClientFiles(env, ctx, clientId, ids) {
  if (!ids) return;
  const { results } = await env.DB.prepare('SELECT file_id FROM client_files WHERE client_id = ?').bind(clientId).all();
  const have = results.map((r) => r.file_id);
  for (const id of ids.filter((x) => !have.includes(x))) {
    await checkFile(env, ctx, id, 'client');
    await env.DB.prepare('INSERT INTO client_files (client_id, file_id) VALUES (?, ?)').bind(clientId, id).run();
  }
  const gone = have.filter((x) => !ids.includes(x));
  for (const id of gone) await env.DB.prepare('DELETE FROM client_files WHERE client_id = ? AND file_id = ?').bind(clientId, id).run();
  await removeFiles(env, gone);
}

export async function createClient(request, env, ctx) {
  guard(ctx);
  const v = await clientInput(env, ctx, request);
  for (const id of v.file_ids || []) await checkFile(env, ctx, id, 'client');
  const r = await env.DB.prepare('INSERT INTO clients (name, company, contact, service, start_date, status, notes, channel_name, channel_url, fee_kobo, paid_kobo, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
    .bind(v.name, v.company, v.contact, v.service, v.start_date, v.status, v.notes, v.channel_name, v.channel_url, v.fee_kobo, v.paid_kobo, ctx.user.id).run();
  const id = r.meta.last_row_id;
  await setClientFiles(env, ctx, id, v.file_ids);
  await audit(env, ctx, 'client.add', 'client', id, `${v.name}${v.company ? ' (' + v.company + ')' : ''}`);
  return json({ ok: true, id });
}

export async function updateClient(request, env, ctx) {
  guard(ctx);
  const id = Number(ctx.params.id);
  const old = await env.DB.prepare('SELECT * FROM clients WHERE id = ?').bind(id).first();
  if (!old) throw notFound('This client was not found.');
  const v = await clientInput(env, ctx, request);
  await env.DB.prepare("UPDATE clients SET name=?, company=?, contact=?, service=?, start_date=?, status=?, notes=?, channel_name=?, channel_url=?, fee_kobo=?, paid_kobo=?, updated_at=datetime('now') WHERE id=?")
    .bind(v.name, v.company, v.contact, v.service, v.start_date, v.status, v.notes, v.channel_name, v.channel_url, v.fee_kobo, v.paid_kobo, id).run();
  await setClientFiles(env, ctx, id, v.file_ids);
  const changed = ['name', 'company', 'contact', 'service', 'start_date', 'status', 'notes', 'channel_name', 'channel_url', 'fee_kobo', 'paid_kobo'].filter((k) => String(old[k] ?? '') !== String(v[k] ?? ''));
  const moneyNote = old.paid_kobo !== v.paid_kobo ? ` (paid ${ngn(old.paid_kobo)} → ${ngn(v.paid_kobo)}, owing ${ngn(Math.max(0, v.fee_kobo - v.paid_kobo))})` : '';
  await audit(env, ctx, 'client.edit', 'client', id, `${v.name}: changed ${words(changed) || 'details or files'}${moneyNote}`);
  return json({ ok: true });
}

// Adds a payment the client made to what they have paid so far. Recorded in the history.
export async function clientPayment(request, env, ctx) {
  guard(ctx);
  const id = Number(ctx.params.id);
  const c = await env.DB.prepare('SELECT * FROM clients WHERE id = ?').bind(id).first();
  if (!c) throw notFound('This client was not found.');
  const b = await readJson(request);
  const k = nairaToKobo(b.amount, 'Amount');
  if (c.fee_kobo > 0 && c.paid_kobo + k > c.fee_kobo) throw bad(`That is more than they still owe (${ngn(c.fee_kobo - c.paid_kobo)}).`);
  const note = str(b.note, { max: 200, name: 'Note' });
  await env.DB.prepare("UPDATE clients SET paid_kobo = paid_kobo + ?, updated_at = datetime('now') WHERE id = ?").bind(k, id).run();
  const paid = c.paid_kobo + k;
  await audit(env, ctx, 'client.payment', 'client', id, `${c.name}: paid ${ngn(k)}${note ? ' (' + note + ')' : ''}. Paid ${ngn(paid)} of ${ngn(c.fee_kobo)}, owing ${ngn(Math.max(0, c.fee_kobo - paid))}`);
  return json({ ok: true, paid_kobo: paid, owing_kobo: Math.max(0, c.fee_kobo - paid) });
}

export async function deleteClient(request, env, ctx) {
  guard(ctx);
  requireRecentLogin(ctx, 300);
  const id = Number(ctx.params.id);
  const old = await env.DB.prepare('SELECT * FROM clients WHERE id = ?').bind(id).first();
  if (!old) throw notFound('This client was not found.');
  const { results } = await env.DB.prepare('SELECT file_id FROM client_files WHERE client_id = ?').bind(id).all();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM client_files WHERE client_id = ?').bind(id),
    env.DB.prepare('DELETE FROM clients WHERE id = ?').bind(id),
  ]);
  await removeFiles(env, results.map((r) => r.file_id));
  await audit(env, ctx, 'client.delete', 'client', id, `${old.name}${old.company ? ' (' + old.company + ')' : ''}`);
  return json({ ok: true });
}

export async function history(request, env, ctx) {
  guard(ctx);
  const { results } = await env.DB.prepare(`SELECT a.id, a.action, a.details, a.created_at, s.full_name AS actor FROM audit_log a LEFT JOIN staff s ON s.id = a.actor_id
    WHERE a.action LIKE 'investor.%' OR a.action LIKE 'client.%' ORDER BY a.id DESC LIMIT 200`).all();
  return json({ items: results });
}

export async function exportXlsx(request, env, ctx) {
  guard(ctx);
  const d = await loadAll(env);
  const s = await getSettings(env);
  const cap = (x) => String(x || '').replace(/^./, (c) => c.toUpperCase());
  const inv = d.investors.map((i) => [i.full_name, i.phone, i.email, i.amount_kobo / 100, i.percentage, i.joined_on || '', i.agreement_name ? 'Yes' : 'No', i.notes]);
  const tot = ['Total', '', '', d.investors.reduce((a, i) => a + i.amount_kobo, 0) / 100, Math.round(d.investors.reduce((a, i) => a + i.percentage, 0) * 100) / 100, '', '', ''];
  tot.__bold = true;
  const sheets = [
    { name: 'Investors', columns: [{ label: 'Name', width: 26 }, { label: 'Phone', width: 16 }, { label: 'Email', width: 28 }, { label: 'Amount (NGN)', width: 16, money: true },
      { label: 'Share (%)', width: 10 }, { label: 'Date joined', width: 13 }, { label: 'Agreement', width: 11 }, { label: 'Notes', width: 44 }], rows: [...inv, tot] },
    { name: 'Clients', columns: [{ label: 'Name', width: 24 }, { label: 'Company', width: 24 }, { label: 'YouTube channel', width: 26 }, { label: 'Channel link', width: 36 }, { label: 'Contact', width: 28 }, { label: 'Service', width: 24 },
      { label: 'Start date', width: 12 }, { label: 'Status', width: 11 }, { label: 'To pay (NGN)', width: 15, money: true }, { label: 'Paid (NGN)', width: 15, money: true }, { label: 'Owing (NGN)', width: 15, money: true }, { label: 'Files', width: 8 }, { label: 'Notes', width: 44 }],
      rows: d.clients.map((c) => [c.name, c.company, c.channel_name, c.channel_url, c.contact, c.service, c.start_date || '', cap(c.status), c.fee_kobo / 100, c.paid_kobo / 100, Math.max(0, c.fee_kobo - c.paid_kobo) / 100, c.files.length, c.notes]) },
  ];
  await audit(env, ctx, 'investor.export', 'investor', null, `${inv.length} investors, ${d.clients.length} clients`);
  const name = (s.company_name || 'RichNation').replace(/[^\w]+/g, '-');
  return new Response(buildXlsx(sheets), { headers: {
    'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'content-disposition': `attachment; filename="${name}-investors-and-clients.xlsx"`, 'cache-control': 'no-store' } });
}
