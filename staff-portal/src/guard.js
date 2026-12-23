// Automatic protection. When the portal sees spam, a dangerous file or suspicious activity on an account,
// it locks that account on every device until the owner enters their authenticator code (and, when the
// password may be stolen, chooses a new password). The person is told why on screen, by notification and
// by email; management are alerted. The Super Admin's own account is never locked (only alerted).
import { notify, audit, HttpError } from './lib.js';
import { emailEnabled, brandedEmail, sendEmails } from './email.js';

export const LOCK_TEXT = {
  spam: {
    title: 'Account locked: too many messages',
    why: 'Your account sent a very large number of messages, or the same message many times, in a short time. This looks like spam or someone else using your account.',
    todo: 'Sign in, enter the code from your authenticator app, and if you did not send those messages, change your password. Contact management if you need help.',
    newPassword: false,
  },
  malware: {
    title: 'Account locked: dangerous file',
    why: 'A file uploaded from your account looked like a program or virus (for example an .exe file, or a file disguised as a photo). It was blocked and deleted.',
    todo: 'Sign in, enter the code from your authenticator app and choose a new password. Run a virus check on your phone or computer before uploading again.',
    newPassword: true,
  },
  suspicious: {
    title: 'Account locked: unusual activity',
    why: 'Your account tried many times to open pages or actions it is not allowed to use. This can mean someone else is using your account.',
    todo: 'Sign in, enter the code from your authenticator app and choose a new password. If you did not do this, tell management straight away.',
    newPassword: true,
  },
};

export async function autoLock(env, ctx, user, reason, details = '') {
  const t = LOCK_TEXT[reason];
  if (!t || !user) return;
  const mgmt = (await env.DB.prepare("SELECT id, email, full_name FROM staff WHERE role IN ('super_admin','admin') AND status = 'active' AND id != ?").bind(user.id).all()).results;
  if (user.role === 'super_admin') {
    await audit(env, ctx, 'security.alert', 'staff', user.id, { reason, details });
    await notify(env, [user.id], 'Security alert on your account', `${t.why} Your account was not locked because you are the Super Admin. ${t.todo}`, '#/profile');
    return;
  }
  await env.DB.prepare(`UPDATE staff SET step_up = 1, step_up_reason = ?, known_devices = '[]'${t.newPassword ? ', must_change_password = 1' : ''} WHERE id = ?`).bind(reason, user.id).run();
  await audit(env, ctx, 'security.auto_lock', 'staff', user.id, { reason, details: String(details).slice(0, 300) });
  await notify(env, [user.id], t.title, `${t.why}\n\nWhat to do: ${t.todo}`, '#/');
  await notify(env, mgmt.map((m) => m.id), 'Account locked automatically', `${user.full_name} (${user.staff_no || user.email}) was locked: ${t.title.replace('Account locked: ', '')}. ${details ? 'Details: ' + String(details).slice(0, 160) : ''}`, `#/admin/staff/${user.id}`);
  if (emailEnabled(env)) {
    const send = sendEmails(env, [{ email: user.email, full_name: user.full_name }], (p) => ({ subject: `Security notice: ${t.title}`, ...brandedEmail(env, {
      kicker: 'Security notice', title: t.title,
      body: `${t.why}\n\nTo protect you and the company, your portal account has been locked on every phone and computer.\n\nWhat to do: ${t.todo}\n\nIf this was not you, nobody can use your account without your authenticator code, and nobody at RichNation will ever ask you for your password, PIN or code.`,
      link: '#/', buttonText: 'Open the portal', recipientName: p.full_name.split(' ')[0],
    }) })).catch(() => {});
    if (env.waitUntil) env.waitUntil(send); else await send;
  }
  return new HttpError(401, `${t.why} ${t.todo}`, 'mfa_required');
}

const recent = (env, sql, ...args) => env.DB.prepare(sql).bind(...args).first().then((r) => r?.n || 0);

// Spam: 20 messages in one minute, or the same text 6 times in five minutes.
export async function checkSpam(env, ctx, body) {
  const u = ctx.user;
  const perMinute = await recent(env, "SELECT COUNT(*) AS n FROM messages WHERE sender_id = ? AND created_at > datetime('now', '-1 minute')", u.id);
  const same = body && body.length > 3 ? await recent(env, "SELECT COUNT(*) AS n FROM messages WHERE sender_id = ? AND body = ? AND created_at > datetime('now', '-5 minutes')", u.id, body) : 0;
  if (perMinute >= 20 || same >= 6) {
    const err = await autoLock(env, ctx, u, 'spam', perMinute >= 20 ? `${perMinute} messages in one minute` : `same message sent ${same} times`);
    if (err) throw err;
  }
}

// Dangerous files: programs and scripts are blocked at once and lock the account;
// files pretending to be something else are blocked, and 3 of them in an hour lock the account.
export function looksDangerous(buf, name = '') {
  const b = buf.subarray(0, 4);
  const head = new TextDecoder('latin1').decode(buf.subarray(0, 2048)).toLowerCase();
  if (b[0] === 0x4d && b[1] === 0x5a) return 'Windows program (.exe)';
  if (b[0] === 0x7f && b[1] === 0x45 && b[2] === 0x4c && b[3] === 0x46) return 'Linux program';
  if (b[0] === 0xcf && b[1] === 0xfa && b[2] === 0xed && b[3] === 0xfe) return 'Mac program';
  if (head.startsWith('#!')) return 'script';
  if (/<\?php|<script[\s>]|powershell|wscript\.|cmd\.exe/.test(head)) return 'hidden script';
  if (/\.(exe|scr|bat|cmd|com|msi|apk|jar|js|vbs|ps1|sh|dll|hta|lnk)$/i.test(name)) return 'program file name';
  return null;
}

export async function dangerousUpload(env, ctx, what, name) {
  await audit(env, ctx, 'upload.dangerous', 'file', null, { what, name: String(name).slice(0, 120) });
  const err = await autoLock(env, ctx, ctx.user, 'malware', `${what}: ${String(name).slice(0, 80)}`);
  throw err || new HttpError(400, 'This file looks dangerous and was blocked.', 'blocked_file');
}

export async function rejectedUpload(env, ctx, name) {
  await audit(env, ctx, 'upload.rejected', 'file', null, { name: String(name).slice(0, 120) });
  const n = await recent(env, "SELECT COUNT(*) AS n FROM audit_log WHERE actor_id = ? AND action = 'upload.rejected' AND created_at > datetime('now', '-1 hour')", ctx.user.id);
  if (n >= 3) {
    const err = await autoLock(env, ctx, ctx.user, 'malware', `${n} disguised or unknown files in one hour`);
    if (err) throw err;
  }
}

// Suspicious: 15 refused actions (pages or buttons the account is not allowed to use) in 10 minutes.
export async function noteForbidden(env, ctx, path) {
  const u = ctx.user;
  if (!u) return;
  await audit(env, ctx, 'security.forbidden', 'route', null, String(path).slice(0, 120));
  const n = await recent(env, "SELECT COUNT(*) AS n FROM audit_log WHERE actor_id = ? AND action = 'security.forbidden' AND created_at > datetime('now', '-10 minutes')", u.id);
  if (n >= 15) await autoLock(env, ctx, u, 'suspicious', `${n} refused actions in 10 minutes`);
}
