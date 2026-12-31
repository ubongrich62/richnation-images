// Deleting a staff member (Management).
// Everything personal is removed: profile, photo, files, guarantors, chats, reports, tasks, leave, notifications
// and sign-in. Only the money lines stay, under "Former staff #id", so the books and payment history still add up.
import { json, bad, notFound, forbidden, int, readJson, need, audit, balanceOf, salaryBalanceOf } from '../lib.js';
import { requirePin } from './security.js';

const clean = (t) => String(t || '').trim().replace(/\s+/g, ' ').toLowerCase();

export async function deleteStaff(request, env, ctx) {
  need(ctx.user, 'manageStaff');
  const id = int(ctx.params.id, { min: 1 });
  const b = await readJson(request);
  await requirePin(env, ctx, request);
  const s = await env.DB.prepare('SELECT * FROM staff WHERE id = ?').bind(id).first();
  if (!s || s.deleted_at) throw notFound('Staff not found.');
  if (id === ctx.user.id) throw forbidden('You cannot delete your own account.');
  if (s.role === 'super_admin') throw forbidden('The owner account cannot be deleted.');
  if (s.role !== 'staff' && ctx.user.role !== 'super_admin') throw forbidden('Only the owner can delete a Management account.');
  if (clean(b.confirm_name) !== clean(s.full_name)) throw bad(`Type the staff member’s full name exactly (${s.full_name}) to confirm.`);

  // Nobody loses money by mistake.
  const [wallet, salary] = await Promise.all([balanceOf(env, id), salaryBalanceOf(env, id)]);
  if (wallet !== 0 || salary !== 0) throw bad('This staff member still has money in their Wallet or Main account. Pay it out (or correct it) first, then delete.');
  const open = await env.DB.prepare("SELECT id, status FROM withdrawals WHERE staff_id = ? AND status IN ('pending','approved','processing') LIMIT 1").bind(id).first();
  if (open) throw bad(`Withdrawal #${open.id} is still ${open.status}. Finish or reject it first.`);
  const pay = await env.DB.prepare("SELECT id FROM payments WHERE staff_id = ? AND status = 'pending' LIMIT 1").bind(id).first();
  if (pay) throw bad(`Payment #${pay.id} for this staff member is waiting for approval. Approve or reject it first.`);

  // Investor agreements and client files belong to the company, not the person who uploaded them: hand them to the Owner.
  await env.DB.batch([
    env.DB.prepare("UPDATE files SET owner_id = (SELECT id FROM staff WHERE role = 'super_admin' AND id != ? ORDER BY id LIMIT 1) WHERE owner_id = ? AND purpose IN ('investor', 'client') AND EXISTS (SELECT 1 FROM staff WHERE role = 'super_admin' AND id != ?)").bind(id, id, id),
    env.DB.prepare('UPDATE investors SET created_by = NULL WHERE created_by = ?').bind(id),
    env.DB.prepare('UPDATE clients SET created_by = NULL WHERE created_by = ?').bind(id),
  ]);
  // Files in storage.
  const { results: files } = await env.DB.prepare('SELECT r2_key FROM files WHERE owner_id = ?').bind(id).all();
  for (let i = 0; i < files.length; i += 500) await env.FILES.delete(files.slice(i, i + 500).map((f) => f.r2_key)).catch(() => {});

  // Direct chats with this person go completely; in group chats only their own messages go.
  const { results: directs } = await env.DB.prepare("SELECT c.id FROM conversations c JOIN conversation_members m ON m.conversation_id = c.id WHERE c.kind = 'direct' AND m.staff_id = ?").bind(id).all();
  const D = env.DB;
  const run = (sql, ...v) => D.prepare(sql).bind(...v);
  const stmts = [];
  for (const c of directs) {
    stmts.push(run('DELETE FROM message_reactions WHERE message_id IN (SELECT id FROM messages WHERE conversation_id = ?)', c.id),
      run('DELETE FROM message_files WHERE message_id IN (SELECT id FROM messages WHERE conversation_id = ?)', c.id),
      run('DELETE FROM messages WHERE conversation_id = ?', c.id),
      run('DELETE FROM conversation_members WHERE conversation_id = ?', c.id),
      run('DELETE FROM conversations WHERE id = ?', c.id));
  }
  stmts.push(
    run('DELETE FROM message_reactions WHERE staff_id = ? OR message_id IN (SELECT id FROM messages WHERE sender_id = ?)', id, id),
    run('DELETE FROM message_files WHERE message_id IN (SELECT id FROM messages WHERE sender_id = ?) OR file_id IN (SELECT id FROM files WHERE owner_id = ?)', id, id),
    run('DELETE FROM messages WHERE sender_id = ?', id),
    run('DELETE FROM conversation_members WHERE staff_id = ?', id),
    run('DELETE FROM ticket_replies WHERE staff_id = ? OR ticket_id IN (SELECT id FROM tickets WHERE staff_id = ?)', id, id),
    run('DELETE FROM tickets WHERE staff_id = ?', id),
    run('DELETE FROM directive_recipients WHERE staff_id = ?', id),
    run('DELETE FROM announcement_reads WHERE staff_id = ?', id),
    run('DELETE FROM reports WHERE staff_id = ?', id),
    run('DELETE FROM tasks WHERE assigned_to = ?', id),
    run('DELETE FROM strikes WHERE staff_id = ?', id),
    run('DELETE FROM cases WHERE staff_id = ?', id),
    run('DELETE FROM letters WHERE staff_id = ?', id),
    run('DELETE FROM leave_requests WHERE staff_id = ?', id),
    run('UPDATE leave_requests SET cover_staff_id = NULL WHERE cover_staff_id = ?', id),
    run('DELETE FROM attendance WHERE staff_id = ?', id),
    run('DELETE FROM feedback WHERE staff_id = ?', id),
    run('DELETE FROM appraisals WHERE staff_id = ?', id),
    run('DELETE FROM policy_acceptances WHERE staff_id = ?', id),
    run('DELETE FROM notifications WHERE staff_id = ?', id),
    run('DELETE FROM ai_usage WHERE staff_id = ?', id),
    run('DELETE FROM push_subscriptions WHERE staff_id = ?', id),
    run('DELETE FROM staff_activity WHERE staff_id = ?', id),
    run('DELETE FROM staff_sessions WHERE staff_id = ?', id),
    run('DELETE FROM device_seen WHERE staff_id = ?', id),
    run('DELETE FROM guarantors WHERE staff_id = ?', id),
    run('DELETE FROM files WHERE owner_id = ?', id),
    run('DELETE FROM celebrations WHERE staff_id = ?', id),
    run('DELETE FROM training_reads WHERE staff_id = ?', id),
    run("DELETE FROM kpis WHERE staff_id = ? AND status = 'open'", id),
    run('UPDATE staff SET line_manager_id = NULL WHERE line_manager_id = ?', id),
    // The row stays only for the money records. Nothing personal is kept, and the login no longer matches it.
    run(`UPDATE staff SET full_name = ?, email = ?, uid = NULL, status = 'exited', deleted_at = datetime('now'),
      phone = '', address = '', next_of_kin = '', photo_file_id = NULL, position_title = '', job_description = '',
      bank_name = '', bank_code = '', bank_account_no = '', bank_account_name = '', bank_change_pending = NULL, paystack_recipient = NULL,
      totp_secret = NULL, temp_password = NULL, password_enc = NULL, chat_prefs = NULL, pin_hash = NULL,
      known_devices = '[]', known_countries = '[]', profile_data = '{}', staff_sign_data = NULL,
      guarantor_due_at = NULL, guarantor_locked_at = NULL, id_token = NULL, sessions_valid_after = ? WHERE id = ?`,
    `Former staff #${id}`, `removed-${id}@deleted.invalid`, Math.floor(Date.now() / 1000) + 1, id),
  );
  await D.batch(stmts);
  // The audit keeps who deleted whom (staff number only, no personal details).
  await audit(env, ctx, 'staff.deleted', 'staff', id, { staff_no: s.staff_no, role: s.role, files: files.length });
  return json({ ok: true });
}
