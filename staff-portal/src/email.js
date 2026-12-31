import { MANAGEMENT } from './lib.js';
// Branded emails to staff (messages, instructions, announcements).
// Uses Resend (free plan: 3,000 emails a month, 100 a day). Settings:
//   RESEND_API_KEY  — secret (wrangler secret put RESEND_API_KEY), never in Git
//   EMAIL_FROM      — e.g. "RichNation Global <hr@richnationglobal.com>" (the domain must be verified in Resend)
//   PORTAL_URL      — the portal address used for links and the logo
export const emailEnabled = (env) => !!(env.RESEND_API_KEY && env.EMAIL_FROM);

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const portalUrl = (env) => (env.PORTAL_URL || 'https://richnation-staff-portal.richnationmall-rng.workers.dev').replace(/\/$/, '');

// Table-based layout so it looks right in Gmail, Outlook and phone mail apps.
export function brandedEmail(env, { kicker, title, body, sender, senderTitle, due, link, url: fullUrl, footer, buttonText = 'Open in the portal', recipientName, recipientRole }) {
  const url = portalUrl(env);
  // Management have their own site; staff use the main one.
  const site = url + (MANAGEMENT.includes(recipientRole) ? '/manage' : '/staff');
  const paragraphs = esc(body).split(/\n{2,}/).map((p) => `<p style="margin:0 0 14px;line-height:1.6">${p.replace(/\n/g, '<br>')}</p>`).join('');
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:#f2f2f2;font-family:Segoe UI,Helvetica,Arial,sans-serif;color:#1a1a1a">
<div style="display:none;max-height:0;overflow:hidden">${esc(body.slice(0, 120))}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f2f2f2;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:14px;overflow:hidden;box-shadow:0 4px 18px rgba(0,0,0,.08)">
<tr><td align="center" style="background:#0b0b0b;padding:22px 20px;border-bottom:4px solid #fd5a02">
<img src="${url}/img/logo-email.png" width="200" alt="RichNation Global Ltd" style="display:block;width:200px;max-width:60%;height:auto;border:0"></td></tr>
<tr><td style="padding:28px 30px 8px">
<div style="font-size:12px;letter-spacing:1.5px;text-transform:uppercase;color:#fd5a02;font-weight:700;margin-bottom:8px">${esc(kicker)}</div>
<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;color:#0b0b0b">${esc(title)}</h1>
${recipientName ? `<p style="margin:0 0 14px;line-height:1.6">Dear ${esc(recipientName)},</p>` : ''}
${paragraphs}
${due ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 18px"><tr><td style="background:#fff3ec;border-left:4px solid #fd5a02;padding:10px 14px;border-radius:6px;font-weight:600">Please complete by ${esc(due)}</td></tr></table>` : ''}
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 22px"><tr><td style="border-radius:10px;background:#fd5a02">
<a href="${esc(fullUrl || `${site}/${link || '#/'}`)}" style="display:inline-block;padding:12px 24px;color:#ffffff;text-decoration:none;font-weight:700;border-radius:10px">${esc(buttonText)}</a></td></tr></table>
${sender ? `<p style="margin:0 0 4px;line-height:1.5">Regards,</p><p style="margin:0 0 20px;line-height:1.5"><strong>${esc(sender)}</strong>${senderTitle ? `<br><span style="color:#666">${esc(senderTitle)}</span>` : ''}<br><span style="color:#666">RichNation Global Limited</span></p>` : ''}
</td></tr>
<tr><td style="background:#0b0b0b;color:#bdbdbd;padding:16px 30px;font-size:12px;line-height:1.6">
${esc(footer || 'This message was sent to you as a member of staff of RichNation Global Limited through the Staff Portal. It is private: please do not forward it outside the company.')}
</td></tr></table></td></tr></table></body></html>`;
  const text = `${kicker}\n\n${title}\n\n${recipientName ? `Dear ${recipientName},\n\n` : ''}${body}\n\n${due ? `Please complete by ${due}\n\n` : ''}Open: ${fullUrl || `${site}/${link || '#/'}`}\n\n${sender ? `Regards,\n${sender}\n` : ''}RichNation Global Limited`;
  return { html, text };
}

// Sends one email per person (so nobody sees the others' addresses), in batches of 100.
// people: [{ email, full_name }]. Returns how many were accepted.
export async function sendEmails(env, people, build) {
  if (!emailEnabled(env) || !people.length) return 0;
  const api = env.DEV_AUTH_BYPASS === 'true' && env.EMAIL_API_URL ? env.EMAIL_API_URL : 'https://api.resend.com';
  let ok = 0;
  for (let i = 0; i < people.length; i += 100) {
    const batch = people.slice(i, i + 100).map((p) => {
      const { subject, html, text } = build(p);
      return { from: env.EMAIL_FROM, to: [p.email], subject, html, text, reply_to: env.EMAIL_REPLY_TO || undefined };
    });
    try {
      const res = await fetch(`${api}/emails/batch`, {
        method: 'POST',
        headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
        body: JSON.stringify(batch),
      });
      if (res.ok) ok += batch.length;
      else console.log('email refused', res.status, (await res.text()).slice(0, 200));
    } catch (e) {
      console.log('email failed', e?.message);
    }
  }
  return ok;
}
