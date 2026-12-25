// Payslips, the digital staff ID card, and birthday / work-anniversary greetings.
import { h, fmtDate, initials, toast, pageHead, modal, confirmBox } from './ui.js';
import { icon } from './icons.js';
import { get, post, act, download, fileUrl } from './api.js';
import { money } from './money.js';
import { qrSvg } from './app.js';

// ---------- payslips ----------
export async function payslipsPage() {
  const { items } = await get('/api/me/payslips');
  const row = (p) => h('li', { class: 'payslip-row' },
    h('div', null, h('div', { class: 'payslip-month' }, p.name, p.current ? h('span', { class: 'pill' }, 'So far') : null),
      h('div', { class: 'small muted' }, 'Earned: ', money(p.earned_kobo))),
    h('button', { class: 'btn sm secondary', onclick: (e) => getPayslip(e.currentTarget, `/api/me/payslip?month=${p.month}`, `RichNation-payslip-${p.month}.pdf`) }, icon('download'), 'Download PDF'));
  return h('div', null,
    pageHead('My payslips'),
    h('p', { class: 'muted' }, 'Download a payslip for any month as a PDF file. It shows what you earned, any deductions, your net pay and your account balances.'),
    h('div', { class: 'card' }, h('ul', { class: 'list payslip-list' }, items.map(row))));
}
export async function getPayslip(btn, path, name) {
  const old = btn.textContent; btn.disabled = true; btn.textContent = 'Preparing…';
  try { await download(path, name); toast('Payslip downloaded.', 'success'); } catch (e) { toast(e.message || 'Could not download the payslip.', 'error', 6000); } finally { btn.disabled = false; btn.textContent = ''; btn.append(icon('download'), old); }
}

// ---------- ID card ----------
export async function idCardPage() {
  const c = await get('/api/me/id-card');
  const url = location.origin + c.verify_path;
  const photo = c.photo_url ? h('img', { class: 'idc-photo', src: c.photo_url, alt: '' }) : h('div', { class: 'idc-photo idc-initials' }, initials(c.full_name));
  const card = h('div', { class: 'idcard' + (c.valid ? '' : ' invalid') },
    h('div', { class: 'idc-top' }, h('img', { src: '/img/logo-full-dark.webp', alt: c.company, class: 'idc-logo' }), h('div', { class: 'idc-kicker' }, 'STAFF ID CARD')),
    h('div', { class: 'idc-body' }, photo,
      h('div', { class: 'idc-name' }, c.full_name),
      h('div', { class: 'idc-role' }, c.position_title || 'Staff'),
      c.department_name ? h('div', { class: 'idc-dept' }, c.department_name) : null,
      h('div', { class: 'idc-facts' },
        h('div', null, h('span', null, 'Staff number'), h('b', null, c.staff_no || '—')),
        h('div', null, h('span', null, 'Joined'), h('b', null, c.date_joined ? fmtDate(c.date_joined) : '—'))),
      h('div', { class: 'idc-qr' }, qrSvg(url)),
      h('div', { class: 'idc-scan' }, c.valid ? 'Scan to check this card is valid' : 'This card is not valid')),
    h('div', { class: 'idc-foot' }, c.company));
  return h('div', null,
    pageHead('My staff ID card'),
    h('p', { class: 'muted' }, 'Show this card when someone asks you to prove you work for RichNation. Anyone can scan the QR code to check that the card is genuine and that you still work here.'),
    card,
    h('div', { class: 'idc-actions' },
      h('button', { class: 'btn secondary', onclick: () => window.print() }, icon('print'), 'Print or save as PDF'),
      h('button', { class: 'btn secondary', onclick: async () => { try { await navigator.clipboard.writeText(url); toast('Check link copied.', 'success'); } catch { toast(url, 'info', 8000); } } }, icon('copy'), 'Copy check link')),
    h('p', { class: 'small muted' }, 'Lost your phone or think someone copied your card? Ask HR to issue a new card. The old QR code then stops working.'));
}

// ---------- celebrations ----------
function confetti(host) {
  const colours = ['#FD5A02', '#FFFFFF', '#FFB37A', '#0B0B0B', '#FFD166'];
  const layer = h('div', { class: 'confetti', 'aria-hidden': 'true' });
  for (let i = 0; i < 40; i++) {
    layer.append(h('i', { style: { left: Math.random() * 100 + '%', background: colours[i % colours.length], animationDelay: (Math.random() * 1.2).toFixed(2) + 's', animationDuration: (2.2 + Math.random() * 1.6).toFixed(2) + 's' } }));
  }
  host.append(layer);
  setTimeout(() => layer.remove(), 5000);
}
const label = (e) => (e.kind === 'birthday' ? 'Birthday' : `${e.years} year${e.years === 1 ? '' : 's'} at RichNation`);

// The person's own greeting (with confetti) and, below it, who else is celebrating today.
export async function celebrationsBlock() {
  let d;
  try { d = await get('/api/celebrations'); } catch { return null; }
  if (!d.mine.length && !d.team.length && !d.word) return null;
  const wrap = h('div', { class: 'celebrations' });
  if (d.word) {
    const w = d.word;
    wrap.append(h('div', { class: 'card word-card' },
      h('div', { class: 'word-kicker' }, '📖 Daily Word'),
      h('h3', null, w.title),
      h('p', { class: 'word-body' }, w.body),
      w.verse ? h('blockquote', { class: 'word-verse' }, `“${w.verse}”`, h('cite', null, `${w.ref} (GNB)`)) : null,
      w.verse && d.word_notice ? h('p', { class: 'word-notice' }, d.word_notice) : null));
  }
  for (const g of d.mine) {
    const banner = h('div', { class: 'celebrate-banner' }, h('div', { class: 'celebrate-emoji' }, g.kind === 'birthday' ? '🎂' : '🏆'), h('div', null, h('h3', null, g.title), h('p', null, g.body)));
    wrap.append(banner);
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) requestAnimationFrame(() => confetti(banner));
  }
  if (d.team.length) {
    wrap.append(h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, '🎉 Celebrations today')),
      h('ul', { class: 'list' }, d.team.map((e) => {
        const av = h('div', { class: 'avatar sm' }, initials(e.name));
        if (e.photo_file_id) fileUrl(e.photo_file_id).then((u) => { av.replaceChildren(h('img', { src: u, alt: '' })); }).catch(() => {});
        return h('li', { class: 'celebrate-row' }, av, h('div', null, h('div', null, h('b', null, e.name)), h('div', { class: 'small muted' }, label(e), e.position_title ? ' · ' + e.position_title : '')));
      })),
      h('p', { class: 'small muted' }, 'Send them your wishes in Messages.')));
  }
  return wrap;
}

// Management: payslips for one staff member, from their staff page.
export function staffPayslipsModal(s) {
  const body = h('div', null, h('p', { class: 'muted' }, 'Loading…'));
  modal(`Payslips: ${s.full_name}`, body);
  get(`/api/admin/staff/${s.id}/payslips`).then(({ items }) => {
    body.replaceChildren(h('ul', { class: 'list payslip-list' }, items.map((p) => h('li', { class: 'payslip-row' },
      h('div', null, h('div', { class: 'payslip-month' }, p.name), h('div', { class: 'small muted' }, 'Earned: ', money(p.earned_kobo))),
      h('button', { class: 'btn sm secondary', onclick: (e) => getPayslip(e.currentTarget, `/api/admin/staff/${s.id}/payslip?month=${p.month}`, `RichNation-payslip-${p.month}-${s.staff_no || s.id}.pdf`) }, icon('download'), 'PDF')))));
  }).catch((e) => body.replaceChildren(h('p', { class: 'alert danger' }, e.message)));
}
export async function reissueCard(s, done) {
  if (!(await confirmBox('Issue a new ID card?', `${s.full_name} gets a new QR code, and the old card stops working straight away. Use this for a lost or copied card.`, { okText: 'Issue new card' }))) return;
  if (await act(() => post(`/api/admin/staff/${s.id}/id-card`), 'New ID card issued. The old QR code no longer works.')) done?.();
}
