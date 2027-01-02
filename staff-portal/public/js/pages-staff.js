// Staff pages.
import {
  h, mount, naira, fmtDate, timeAgo, todayLagos, isoWeek, cap, pill, stars, initials, ROLE_LABEL,
  toast, modal, confirmBox, form, table, tabs, starInput, spinner, pageHead,
} from './ui.js';
import { icon } from './icons.js';
import { get, post, put, del, api, act, askPin, uploadFile, pickFile, openFile, fileUrl, onLive, changePassword, strongPassword, authError, logout, syncPassword } from './api.js';
import { profileForm } from './pages-profileform.js';
import { money, countUp, moneyText, moneyLine, hideMoneyButton, nairaPeek, currencyPicker, refreshFx, rateNote, fmt, myCurrency, canSeeNaira, cleanDesc, fromKobo, toNairaKobo } from './money.js';
import { createEditor, docView, downloadWord, TEMPLATES } from './editor.js';
import { state, setCounts, rerender, passwordNotice } from './app.js';
import { guarantorBox } from './countdown.js';
import { payslipsPage, idCardPage, celebrationsBlock } from './pages-extra.js';
import { loansPage, expensesPage, trainingList, trainingView, kpisPage, trainingReminder } from './pages-stage3.js';
import { stage4Dashboard, rotaPage, itemsPage, awardsPage, suggestionPage, surveysPage, surveyView } from './pages-stage4.js';
import { bankFormModal } from './bankform.js';
import { funBlock } from './pages-fun.js';
import { airtimeWindow, airtimeHistory } from './pages-airtime.js';
import { notificationStatus, subscribePush, sendTestPush, isStandalone } from './pwa.js';

const go = (hash) => (location.hash = hash);
const user = () => state.me.user;

// ---------------- policy gate (must accept before using the portal) ----------------
export async function policyGate(onAccepted) {
  const { policy } = await get('/api/policy');
  const agree = h('input', { type: 'checkbox' });
  const btn = h('button', { class: 'btn', disabled: true }, 'I have read and I accept');
  const content = h('div', { class: 'doc-view policy-content', html: policy.content_html });
  let scrolled = false;
  const check = () => (btn.disabled = !(agree.checked && scrolled));
  content.addEventListener('scroll', () => { if (content.scrollTop + content.clientHeight >= content.scrollHeight - 40) { scrolled = true; check(); } });
  agree.addEventListener('change', check);
  setTimeout(() => { if (content.scrollHeight <= content.clientHeight + 40) { scrolled = true; check(); } }, 300);
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    if (await act(() => post('/api/policy/accept', { version: policy.version, agree: true }), 'Thank you. Welcome to the portal.')) onAccepted();
    else btn.disabled = false;
  });
  return h('div', { style: { maxWidth: '900px', margin: '30px auto', padding: '0 16px' } },
    h('div', { class: 'card' },
      h('h1', null, policy.title),
      h('p', { class: 'muted' }, `Version ${policy.version} · ${fmtDate(policy.published_at)}. Please read to the end, then accept to continue.`),
      content,
      h('label', { class: 'check', style: { margin: '16px 0' } }, agree, h('span', null, 'I have read, understood and agree to follow the company policy and rules.')),
      h('div', { class: 'actions' }, btn, h('button', { class: 'btn secondary', onclick: logout }, 'Log out'))));
}

// ---- office location: asked once when clocking in or out, only when Management has turned the check on ----
export const distText = (m) => (m == null ? '' : m < 1000 ? `${m} m` : `${(m / 1000).toLocaleString('en-GB', { maximumFractionDigits: m < 10000 ? 1 : 0 })} km`);
function findMe() {
  return new Promise((done) => {
    if (!navigator.geolocation) return done({ loc_error: 'unsupported' });
    navigator.geolocation.getCurrentPosition(
      (p) => done({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      (e) => done({ loc_error: e.code === 1 ? 'denied' : e.code === 3 ? 'timeout' : 'unavailable' }),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
  });
}
// After clocking in or out: say where the person was, and let them add a short note when away.
function afterPlace(which, r) {
  const p = r.place;
  if (!p || !p.checked) return;
  if (p.error) {
    const m = modal('Location not shared', h('div', null,
      h('p', null, `You are clocked ${which} at ${r.time}. ${p.error}, so your clock-${which} is marked “No location” for Management.`),
      h('p', { class: 'small muted' }, 'To allow it next time: open your phone Settings › Apps (or Safari/Chrome) › Location, and allow it for this site. Your location is only checked when you press Clock in or Clock out. It is never tracked.'),
      noteForm(which, () => m.close(), 'Add a note for Management (optional)')));
    return;
  }
  if (p.at_office) { toast(`At the office (${distText(p.distance_m)} from ${p.office}).`, 'success'); return; }
  const m = modal('You are away from the office', h('div', null,
    h('p', null, `You are clocked ${which} at ${r.time}, about ${distText(p.distance_m)} from ${p.office}. Management sees this as “Away”.`),
    noteForm(which, () => m.close(), 'Why are you away? (optional, for example: client visit)')));
}
function noteForm(which, close, label) {
  return form([{ name: 'note', label, type: 'textarea', rows: 2, max: 300 }], {
    submitText: 'Save note',
    onSubmit: async (v) => { if (!v.note.trim()) return close(); if (await act(() => post('/api/attendance/note', { which, note: v.note }))) { toast('Note saved.', 'success'); close(); } },
  });
}
async function clockAction(action, officeOn, btn) {
  let spot = {};
  if (officeOn) {
    const label = btn.lastChild.textContent;
    btn.disabled = true; btn.lastChild.textContent = 'Checking your location…';
    spot = await findMe();
    btn.disabled = false; btn.lastChild.textContent = label;
  }
  return act(() => post('/api/attendance', { action, ...spot }));
}

// Clock in / clock out button (dashboard and attendance page).
function clockControl(today, officeOn) {
  const wrap = h('div');
  const draw = (att) => mount(wrap,
    !att ? h('div', null,
      h('button', { class: 'btn', onclick: async (e) => { const r = await clockAction('in', officeOn, e.currentTarget); if (r) { toast(r.late ? `Clocked in at ${r.time} (late).` : `Clocked in at ${r.time}. Have a great day!`, r.late ? 'info' : 'success'); draw({ clock_in: r.time }); afterPlace('in', r); } } }, icon('clock'), h('span', null, 'Clock in')),
      officeOn ? h('p', { class: 'small muted clock-hint' }, 'Your location is checked once when you clock in and out, to see if you are at the office. It is never tracked.') : null)
      : !att.clock_out ? h('div', { class: 'actions' }, h('span', null, `Clocked in at ${att.clock_in}`), h('button', { class: 'btn secondary', onclick: async (e) => { const r = await clockAction('out', officeOn, e.currentTarget); if (r) { draw({ ...att, clock_out: r.time }); afterPlace('out', r); } } }, h('span', null, 'Clock out')))
        : h('span', { class: 'muted' }, `Today: ${att.clock_in} – ${att.clock_out}`));
  draw(today && today.clock_in ? today : null);
  return wrap;
}

// "At office · 40 m", "Away · 2.3 km", "No location" for one clock-in or clock-out.
export function placeChip(a, which) {
  const at = a[`clock_${which}_at_office`], d = a[`clock_${which}_distance_m`], err = a[`clock_${which}_loc_error`], note = a[`clock_${which}_note`];
  if (at == null && !err) return null;
  const chip = err ? pill('draft', 'No location') : at ? pill('approved', `At office · ${distText(d)}`) : pill('rejected', `Away · ${distText(d)}`);
  return h('div', { class: 'place-cell', title: err || '' }, chip, note ? h('div', { class: 'small muted place-note' }, `“${note}”`) : null);
}

// ---------------- dashboard ----------------
const MONTH = (ym) => new Date(ym + '-01T12:00:00Z').toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' });
const SHORT_MONTH = (ym) => new Date(ym + '-01T12:00:00Z').toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' });
const dayRange = (a, b) => {
  const da = new Date(a + 'T12:00:00Z'), db = new Date(b + 'T12:00:00Z');
  const m = (d) => d.toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' });
  return m(da) === m(db) ? `${da.getUTCDate()}–${db.getUTCDate()} ${m(da)}` : `${da.getUTCDate()} ${m(da)} – ${db.getUTCDate()} ${m(db)}`;
};
const KIND = { payment: 'Payment received', withdrawal: 'Withdrawal', withdrawal_reversal: 'Withdrawal returned', airtime: 'Airtime / data', airtime_refund: 'Airtime refund', adjustment: 'Adjustment', deduction: 'Deduction', deduction_refund: 'Deduction given back', salary_release: 'Moved to Wallet' };

// Earnings, laid out like a creator payout page:
// 1. "A payment is headed your way" when money is due to move to the Wallet (with when to expect it),
// 2. this month's earnings with a thin bar (progress to the payment minimum, or to payday for a salary),
// 3. "View payment activity".
const fullDate = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
function payoutHero(mn, nextPay) {
  if (mn.type === 'performance') {
    if (!mn.reached) return null;
    return h('div', { class: 'payout-card yt-hero' },
      h('div', { class: 'yt-hero-title' }, 'A payment is headed your way.'),
      h('div', { class: 'yt-hero-sub' }, nextPay ? `Expect it in your Wallet by ${fullDate(nextPay)}` : 'Management will move it to your Wallet soon', ' ',
        h('button', { type: 'button', class: 'yt-info', 'aria-label': 'About this payment', onclick: () => modal('About this payment', h('p', null, 'Your Main account has reached the payment minimum. Management have been told and will move it to your Wallet, usually before payday. Once it is in your Wallet you can withdraw it to your bank.')) }, icon('info'))),
      h('div', { class: 'payout-amount' }, money(mn.main_kobo), h('span', { class: 'payout-unit' }, 'paid in Naira')));
  }
  if (!mn.salary_kobo) return null;
  const moved = !mn.main_kobo && mn.release_date && mn.release_date.slice(0, 7) !== mn.month;
  if (moved) return h('div', { class: 'payout-card yt-hero done' },
    h('div', { class: 'yt-hero-title' }, icon('check'), ` Your ${mn.month_name} salary is in your Wallet.`),
    mn.deducted_kobo ? moneyLine(`Full salary {${mn.salary_kobo}}, less {${mn.deducted_kobo}} deducted.`, 'div', { class: 'yt-hero-sub' }) : moneyLine(`Full salary {${mn.salary_kobo}}.`, 'div', { class: 'yt-hero-sub' }));
  return h('div', { class: 'payout-card yt-hero' },
    h('div', { class: 'yt-hero-title' }, `Your ${mn.month_name} salary is headed your way.`),
    h('div', { class: 'yt-hero-sub' }, mn.release_date ? `Expect it in your Wallet on ${fullDate(mn.release_date)}` : 'Locked in your Main account', ' ',
      h('button', { type: 'button', class: 'yt-info', 'aria-label': 'About your salary', onclick: () => modal('About your salary', h('p', null, 'Your full salary is put in your Main account on the 1st and stays locked there until payday. On payday what is left moves to your Wallet, where you can withdraw it.')) }, icon('info'))),
    h('div', { class: 'payout-amount' }, money(mn.main_kobo), h('span', { class: 'payout-unit' }, h('span', { class: 'lock-ico' }, icon('lock')), 'locked until payday')),
    mn.deducted_kobo ? moneyLine(`{${mn.deducted_kobo}} deducted this month. See My wallet for why.`, 'div', { class: 'payout-note warn' })
      : moneyLine(`Full salary {${mn.salary_kobo}}. No deductions this month.`, 'div', { class: 'payout-note' }));
}

// When a payment notification arrives while earnings are on screen, redraw them so the new money moves the bar.
let earnLiveOn = false;
function watchEarnings() {
  if (earnLiveOn) return; earnLiveOn = true;
  onLive((d) => {
    if (d.type !== 'notification' || !/payment|salary|wallet|earning|minimum|bonus|pay /i.test(`${d.title} ${d.body || ''}`)) return;
    if (!/^#?\/?(wallet|revenue)?$/.test(location.hash.replace(/\?.*$/, '')) || document.querySelector('.modal-back')) return;
    setTimeout(() => rerender(), 600);
  });
}

// What the bar and the earnings figure showed last time on this phone, so a top-up is seen to move them.
const seenKey = () => `rng-earn-seen-${state.me?.user?.id || 0}`;
const lastSeen = () => { try { return JSON.parse(localStorage.getItem(seenKey()) || '{}'); } catch { return {}; } };

function earningsProgress(mn, monthKobo, monthKey, nextPay, { link = true } = {}) {
  watchEarnings();
  let pct, caption;
  const perf = mn.type === 'performance';
  if (perf) {
    pct = mn.main_kobo > 0 ? Math.max(1, Math.min(100, (mn.main_kobo / Math.max(1, mn.target_kobo)) * 100)) : 0;
    caption = h('div', { class: 'yt-min' }, moneyLine(`{${mn.main_kobo}} of the {${mn.target_kobo}} payment minimum`, 'span'),
      h('button', { type: 'button', class: 'yt-info', 'aria-label': 'About the payment minimum', onclick: () => modal('Payment minimum', h('div', null,
        h('p', null, 'Each time Management add pay for your approved work, it goes into your Main account and the bar moves forward. When the bar is full, you have reached the payment minimum: Management are told and move the money to your Wallet, and the bar starts again from zero.'),
        moneyLine(mn.reached ? `In your Main account now: {${mn.main_kobo}}. You have reached the minimum.` : `In your Main account now: {${mn.main_kobo}}. Still to go: {${mn.short_kobo}}.`, 'p'))) }, icon('info')));
  } else {
    pct = 0;
    if (nextPay) { // time gone since the last payday, out of the gap to the next one
      const next = Date.parse(nextPay + 'T00:00:00Z'), nd = new Date(next);
      const prev = Date.UTC(nd.getUTCFullYear(), nd.getUTCMonth() - 1, nd.getUTCDate());
      const now = Date.parse(new Date(Date.now() + 3600e3).toISOString().slice(0, 10) + 'T00:00:00Z');
      pct = Math.max(0, Math.min(100, ((now - prev) / (next - prev)) * 100));
    }
    caption = h('div', { class: 'yt-min' }, h('span', null, nextPay ? `Next payday: ${fullDate(nextPay)}` : 'No payday set'));
  }
  // Start from what was shown last time (same month), then move to today's figures.
  const seen = lastSeen();
  const sameMonth = seen.month === monthKey && seen.type === mn.type;
  const fromPct = sameMonth && Number.isFinite(seen.pct) ? seen.pct : 0;
  const fromKobo = sameMonth && Number.isFinite(seen.kobo) ? seen.kobo : 0;
  try { localStorage.setItem(seenKey(), JSON.stringify({ month: monthKey, type: mn.type, pct, kobo: monthKobo })); } catch { /* private mode */ }
  const reached = perf && mn.reached;
  const fill = h('div', { class: 'yt-fill', style: { width: fromPct + '%' } });
  setTimeout(() => requestAnimationFrame(() => { fill.style.width = pct + '%'; }), 350);
  const value = countUp(money(monthKobo), fromKobo);
  return h('div', { class: 'yt-earn' },
    h('div', { class: 'yt-earn-label' }, `${MONTH(monthKey)} earnings`),
    h('div', { class: 'yt-earn-value' }, value),
    monthKobo > fromKobo && sameMonth ? moneyLine(`+{${monthKobo - fromKobo}} since you last looked`, 'div', { class: 'yt-new' }) : null,
    h('div', { class: 'yt-bar' + (reached ? ' full' : ''), role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(pct)),
      'aria-label': perf ? 'Main account towards the payment minimum' : 'Time until payday' }, fill),
    caption,
    reached ? h('div', { class: 'main-reached' }, icon('check'), 'Payment minimum reached') : null,
    link ? h('a', { class: 'btn secondary block yt-activity', href: '#/wallet' }, 'View payment activity') : null);
}

// "Your estimated revenue": last 28 days, an estimate for this month, and last month.
function revenueCard(rv, perf) {
  if (!rv) return null;
  const tile = (label, k, note) => h('div', { class: 'rev-tile' }, h('span', null, label), h('strong', null, money(k, { naira: false })), note ? h('small', null, note) : null);
  return h('div', { class: 'rev-card' },
    h('div', { class: 'rev-head' }, h('h3', null, 'Your estimated revenue'),
      h('button', { type: 'button', class: 'yt-info', 'aria-label': 'How the estimate works', onclick: () => modal('How the estimate works', h('p', null, perf
        ? 'The estimate for this month follows your pace so far: what you have earned divided by the days gone, times the days in the month. Approved reports and tasks raise it. It is a guide, not a promise.'
        : 'The estimate for this month is your monthly salary plus any bonuses or other pay already approved this month. Deductions are not included. It is a guide, not a promise.')) }, icon('info'))),
    h('div', { class: 'rev-grid' },
      tile('Last 28 days', rv.last28_kobo),
      tile('This month (estimate)', rv.estimate_kobo, rv.month_kobo !== rv.estimate_kobo ? moneyLine(`{${rv.month_kobo}} so far`, 'span') : null),
      tile('Last month', rv.last_month_kobo)));
}

// The earnings panel: what is on its way, this month's earnings against the payout minimum, totals and activity.
function earningsPanel(d) {
  const e = d.earnings, mn = e.main || d.main;
  const bank = e.bank ? `${e.bank.name} ••${e.bank.last4}` : null;
  let headline;
  if (e.open_withdrawal) {
    const w = e.open_withdrawal;
    headline = h('div', { class: 'payout-card on-way' },
      h('div', { class: 'payout-title' }, 'A payment is headed your way!'),
      h('div', { class: 'payout-sub' }, { pending: 'Waiting for approval', approved: 'Approved, being sent', processing: 'Being sent to your bank' }[w.status] || cap(w.status), bank ? ` · to ${bank}` : ''),
      h('div', { class: 'payout-amount' }, money(w.amount_kobo), h('span', { class: 'payout-unit' }, 'paid in Naira')));
  } else headline = payoutHero(mn, e.next_payday);
  const canWithdraw = !e.open_withdrawal && d.balance_kobo >= d.min_withdrawal_kobo && d.status !== 'restricted';
  const max = Math.max(1, ...e.by_month.map((x) => x.kobo));
  const chart = h('div', { class: 'earn-chart', role: 'img', 'aria-label': 'Earnings in the last six months: ' + e.by_month.map((x) => `${MONTH(x.month)} ${moneyText(x.kobo)}`).join(', ') },
    e.by_month.map((x, i) => h('div', { class: 'earn-col' + (i === e.by_month.length - 1 ? ' now' : ''), tabindex: '0' },
      h('div', { class: 'earn-tip' }, h('strong', null, MONTH(x.month)), money(x.kobo, { naira: false })),
      h('div', { class: 'earn-bar-wrap' }, h('div', { class: 'earn-bar', style: { height: (x.kobo ? Math.max(4, (x.kobo / max) * 100) : 0) + '%' } })),
      h('span', { class: 'earn-m' }, SHORT_MONTH(x.month)))));
  return h('section', { class: 'card earnings' },
    h('div', { class: 'earn-head' }, h('h2', null, 'Earnings'), h('div', { class: 'earn-tools' }, nairaPeek(), hideMoneyButton())),
    headline,
    earningsProgress(mn, e.month_kobo, d.today.slice(0, 7), e.next_payday, { link: false }),
    d.pay_type === 'performance' ? h('div', { class: 'perf-note' }, icon('sparkle'), 'Performance pay: your earnings are added automatically when your reports are approved.') : null,
    h('div', { class: 'earn-actions' },
      h('a', { class: 'btn secondary block yt-activity', href: '#/wallet' }, 'View payment activity'),
      canWithdraw ? h('a', { class: 'btn block', href: '#/wallet?withdraw=1' }, icon('bank'), 'Withdraw now') : null),
    revenueCard(e.revenue, d.pay_type === 'performance'),
    h('div', { class: 'earn-stats' },
      [['Main account', mn.main_kobo], ['Wallet', d.balance_kobo], ['Waiting for approval', d.pending_payments_kobo], ['Withdrawn this month', e.withdrawn_month_kobo], ['Withdrawn in total', e.withdrawn_total_kobo]]
        .map(([l, k]) => h('div', { class: 'earn-stat' }, h('span', null, l), h('strong', null, money(k, { naira: false }))))),
    h('div', { class: 'earn-grid' },
      h('div', null, h('h3', null, 'Last six months'), chart),
      h('div', null, h('div', { class: 'card-head' }, h('h3', null, 'Recent activity'), h('a', { href: '#/wallet' }, 'All')),
        e.activity.length || e.pending.length ? h('ul', { class: 'activity-list' },
          e.pending.map((x) => h('li', null, h('span', { class: 'act-dot wait' }), h('div', null, h('div', null, `${cap(x.category)} waiting for approval`), h('small', null, [x.period, x.note].filter(Boolean).join(' · ') || timeAgo(x.created_at))), h('span', { class: 'act-amt' }, money(x.amount_kobo, { naira: false })))),
          e.activity.map((x) => h('li', null, h('span', { class: 'act-dot ' + (x.amount_kobo < 0 ? 'out' : 'in') }), h('div', null, h('div', null, KIND[x.kind] || cap(x.kind)), h('small', null, `${cleanDesc(x.description)} · ${timeAgo(x.created_at)}`)), h('span', { class: 'act-amt ' + (x.amount_kobo < 0 ? 'out' : 'in') }, x.amount_kobo < 0 ? '−' : '+', money(Math.abs(x.amount_kobo), { naira: false }))))) : h('p', { class: 'muted' }, 'No payments yet. Approved reports, tasks and salary will show here.'))));
}
const ordinal = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');

async function dashboard() {
  const u = user();
  const [d, gu, party, learn, extras, fun] = await Promise.all([get('/api/dashboard'), u.role === 'super_admin' ? null : get('/api/me/guarantors').catch(() => null), celebrationsBlock(), trainingReminder(), stage4Dashboard(), funBlock(), refreshFx()]);
  const reportBox = {
    missing: ['warn', 'You have not submitted today’s daily report yet. It is due by 11:59 pm.', 'Write today’s report', '#/reports/new?type=daily'],
    draft: ['warn', 'Your daily report is still a draft. Remember to submit it.', 'Open my reports', '#/reports'],
    returned: ['warn', 'Your daily report was returned for correction.', 'Fix it now', '#/reports'],
    pending: ['info', 'Today’s daily report is submitted and waiting for review.', null],
    approved: ['success', 'Today’s daily report has been approved. Well done!', null],
  }[d.daily_report_status] || ['info', '', null];

  const clockWrap = clockControl(d.attendance, d.office_check);

  return h('div', null,
    h('div', { class: 'page-head' },
      h('div', null, h('h1', null, `Good ${new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 17 ? 'afternoon' : 'evening'}, ${u.full_name.split(' ')[0]}`),
        h('div', { class: 'muted' }, `${fmtDate(d.today)} · ${u.position_title || ROLE_LABEL[u.role]}${u.department_name ? ' · ' + u.department_name : ''}`)),
      clockWrap),
    d.status === 'restricted' ? h('div', { class: 'alert danger' }, h('strong', null, 'Your account is restricted. '), 'You have reached 3 strikes and management has taken over your case. Your wallet is frozen until a decision is made.') : null,
    party,
    fun,
    extras,
    learn,
    guarantorBox(gu),
    reportBox[1] ? h('div', { class: 'alert ' + reportBox[0], style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' } }, reportBox[1], reportBox[2] ? h('a', { class: 'btn sm', href: reportBox[3] }, reportBox[2]) : null) : null,
    /design|graphic/i.test(u.position_title || '') ? h('div', { class: 'card design-cta' },
      h('div', null, h('h3', null, icon('image'), ' My designs'), h('p', { class: 'muted small' }, 'Upload your finished flyers, thumbnails, posters and other designs for approval. You can see every version and what Management said.')),
      h('div', { class: 'actions' }, h('a', { class: 'btn', href: '#/designs?new=1' }, icon('upload'), 'Upload a design'), h('a', { class: 'btn secondary', href: '#/designs' }, 'See my designs'))) : null,
    earningsPanel(d),
    h('div', { class: 'grid grid-2', style: { marginTop: '16px' } },
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'My tasks'), h('a', { href: '#/tasks' }, 'All tasks')),
        d.tasks.length ? h('ul', { class: 'list' }, d.tasks.map((t) => h('li', null, h('span', null, t.title), h('span', { class: 'actions' }, t.due_date ? h('span', { class: 'small muted' }, 'Due ' + fmtDate(t.due_date)) : null, pill(t.status))))) : h('p', { class: 'muted' }, 'No open tasks.')),
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Strikes'), d.strikes ? h('a', { href: '#/strikes' }, 'View details') : null),
        h('div', { class: 'strikes-meter', style: { marginTop: '8px' } }, Array.from({ length: d.strike_limit }, (_, i) => h('span', { class: i < d.strikes ? 'on' : '' }, i + 1))),
        h('p', { class: 'small muted' }, d.strikes ? `${d.strikes} of ${d.strike_limit} strikes.` : 'Clean record. Keep it up!')),
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Announcements'), h('a', { href: '#/announcements' }, 'All')),
        d.announcements.length ? h('ul', { class: 'list' }, d.announcements.map((a) => h('li', null, h('a', { href: '#/announcements' }, a.title), a.is_read ? h('span', { class: 'small muted' }, timeAgo(a.created_at)) : pill('open', 'New')))) : h('p', { class: 'muted' }, 'No announcements.')),
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Leave'), h('a', { href: '#/leave' }, 'Request leave')),
        d.leave.length ? h('ul', { class: 'list' }, d.leave.map((l) => h('li', null, h('span', null, `${cap(l.type)}: ${fmtDate(l.start_date)} – ${fmtDate(l.end_date)}`), pill(l.status)))) : h('p', { class: 'muted' }, 'No upcoming leave.')),
      h('div', { class: 'card' }, h('h3', null, 'Quick actions'),
        h('div', { class: 'actions' },
          h('a', { class: 'btn', href: '#/reports/new?type=daily' }, icon('report'), 'Daily report'),
          h('a', { class: 'btn secondary', href: '#/reports/new?type=weekly' }, 'Weekly report'),
          h('a', { class: 'btn secondary', href: '#/reports/new?type=monthly' }, 'Monthly report'),
          /design|graphic/i.test(u.position_title || '') ? h('a', { class: 'btn secondary', href: '#/designs?new=1' }, icon('upload'), 'Upload a design') : null,
          h('a', { class: 'btn secondary', href: '#/messages' }, icon('message'), 'Messages'),
          h('a', { class: 'btn secondary', href: '#/support' }, icon('support'), 'Get help')))));
}

// ---------------- reports ----------------
function periodFor(type, date = todayLagos()) {
  return { daily: date, weekly: isoWeek(date), monthly: date.slice(0, 7), yearly: date.slice(0, 4) }[type];
}

async function reportsList({ query }) {
  const type = query.get('type') || '';
  const r = await get('/api/reports' + (type ? '?type=' + type : ''));
  return h('div', null,
    pageHead('My reports',
      h('a', { class: 'btn', href: '#/reports/new?type=daily' }, '+ Daily'),
      h('a', { class: 'btn secondary', href: '#/reports/new?type=weekly' }, '+ Weekly'),
      h('a', { class: 'btn secondary', href: '#/reports/new?type=monthly' }, '+ Monthly'),
      h('a', { class: 'btn secondary', href: '#/reports/new?type=yearly' }, '+ Yearly')),
    tabs([['#/reports', 'All'], ['#/reports?type=daily', 'Daily'], ['#/reports?type=weekly', 'Weekly'], ['#/reports?type=monthly', 'Monthly'], ['#/reports?type=yearly', 'Yearly']], '#/reports' + (type ? '?type=' + type : '')),
    table([
      { label: 'Type', render: (x) => cap(x.type) },
      { label: 'Period', key: 'period', nowrap: true },
      { label: 'Title', render: (x) => x.title || '—' },
      { label: 'Status', render: (x) => pill(x.status) },
      { label: 'On time', render: (x) => (x.on_time === null ? '—' : x.on_time ? icon('check') : h('span', { style: { color: 'var(--red)' } }, 'Late')) },
      { label: 'Rating', render: (x) => (x.rating ? stars(x.rating) : '—') },
      { label: 'Submitted', render: (x) => fmtDate(x.submitted_at, true), nowrap: true },
    ], r.items, { onRow: (x) => go('#/reports/' + x.id), empty: 'No reports yet. Start with today’s daily report.' }));
}

async function reportEditor({ params, query }) {
  let report;
  if (params.id) {
    report = (await get('/api/reports/' + params.id)).report;
    if (!['draft', 'returned'].includes(report.status) || report.staff_id !== user().id) return reportView(report);
  } else {
    const type = ['daily', 'weekly', 'monthly', 'yearly'].includes(query.get('type')) ? query.get('type') : 'daily';
    report = { type, period: periodFor(type), title: '', content_html: TEMPLATES[type], attachments: [], files: [], status: 'new' };
  }
  let id = report.id || null;
  let dirty = false;
  const status = h('span', { class: 'small muted' }, id ? 'Saved' : 'Not saved yet');
  const title = h('input', { value: report.title, placeholder: `${cap(report.type)} report title (optional)`, maxlength: 200 });
  const periodInput = report.status === 'new'
    ? h('input', { type: report.type === 'daily' ? 'date' : report.type === 'monthly' ? 'month' : report.type === 'weekly' ? 'week' : 'number', value: report.period, max: report.type === 'yearly' ? report.period : periodFor(report.type), onchange: () => { dirty = true; } })
    : h('input', { value: report.period, disabled: true });
  let files = [...(report.files || [])];
  const filesBox = h('div', { class: 'actions' });
  const drawFiles = () => mount(filesBox, files.map((f) => h('span', { class: 'pill' }, h('a', { href: '#', onclick: (e) => { e.preventDefault(); openFile(f.id); } }, icon('clip'), f.filename), ' ',
    h('a', { href: '#', 'aria-label': 'Remove', onclick: (e) => { e.preventDefault(); files = files.filter((x) => x.id !== f.id); dirty = true; drawFiles(); } }, icon('x')))),
    h('button', { class: 'btn sm secondary', type: 'button', onclick: async () => {
      if (files.length >= 10) return toast('Maximum 10 attachments.', 'error');
      const file = await pickFile(); if (!file) return;
      const up = await act(() => uploadFile(file, 'report'), 'File attached.'); if (up) { files.push(up); dirty = true; drawFiles(); }
    } }, icon('clip'), 'Attach file'));
  drawFiles();
  const editor = createEditor(report.content_html, { onChange: () => { dirty = true; status.textContent = 'Unsaved changes'; } });

  async function save(quiet = false) {
    const body = { type: report.type, period: periodInput.value, title: title.value, content_html: editor.getHtml(), attachments: files.map((f) => f.id) };
    const r = await act(() => (id ? put('/api/reports/' + id, body) : post('/api/reports', body)), quiet ? null : 'Draft saved.');
    if (r) { id = r.id; dirty = false; status.textContent = 'Saved ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); periodInput.disabled = true; }
    return r;
  }
  const timer = setInterval(() => { if (!document.body.contains(editor.paper)) return clearInterval(timer); if (dirty && id) save(true); }, 30000);

  const aiBtn = state.me.ai_enabled ? h('button', { class: 'btn secondary', type: 'button', onclick: () => aiDraft(report.type, editor) }, icon('bot'), 'Help me write') : null;

  return h('div', null,
    pageHead(`${cap(report.type)} report`, status, aiBtn,
      h('button', { class: 'btn secondary', onclick: () => save() }, 'Save draft'),
      h('button', { class: 'btn', onclick: async () => {
        if (!(await confirmBox('Submit report?', 'After you submit, the report is locked and sent to management for review.', { okText: 'Submit' }))) return;
        const s = await save(true); if (!s) return;
        const r = await act(() => post(`/api/reports/${id}/submit`));
        if (r) { toast(r.on_time ? 'Report submitted on time. Thank you!' : 'Report submitted (after the deadline).', r.on_time ? 'success' : 'info'); go('#/reports/' + id); }
      } }, 'Submit report')),
    report.status === 'returned' ? h('div', { class: 'alert warn' }, h('strong', null, 'Returned for correction: '), report.review_note) : null,
    h('div', { class: 'card' },
      h('div', { class: 'form-row' }, h('label', { class: 'field' }, h('span', null, 'Period'), periodInput), h('label', { class: 'field' }, h('span', null, 'Title'), title)),
      h('div', { class: 'field' }, h('span', { style: { fontWeight: 600, fontSize: '0.88rem' } }, 'Attachments'), filesBox)),
    editor.el,
    id && report.status === 'draft' ? h('div', { style: { marginTop: '12px' } }, h('button', { class: 'btn ghost', onclick: async () => { if (await confirmBox('Delete draft?', 'This draft will be deleted.', { danger: true, okText: 'Delete' }) && (await act(() => del('/api/reports/' + id), 'Draft deleted.'))) go('#/reports'); } }, 'Delete draft')) : null);
}

function aiDraft(type, editor) {
  const notes = h('textarea', { rows: 8, placeholder: 'Write your rough notes here, e.g.\n- called 25 customers, 6 placed orders\n- delivery van broke down at noon\n- tomorrow: follow up 10 leads' });
  const out = h('div');
  const m = modal('Help me write my report', h('div', null,
    h('p', { class: 'muted' }, 'Write quick notes. The assistant arranges them into a clear report. Always check it before submitting — you are responsible for what you submit.'),
    notes, out,
    h('div', { class: 'actions', style: { justifyContent: 'flex-end', marginTop: '10px' } },
      h('button', { class: 'btn', onclick: async (e) => {
        e.target.disabled = true; mount(out, spinner());
        const r = await act(() => api('POST', '/api/assistant', { mode: 'draft', message: notes.value, report_type: type }));
        e.target.disabled = false;
        if (!r) return mount(out);
        const html = r.reply.split('\n').map((line) => {
          const t = line.trim(); if (!t) return '';
          const esc = t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\*\*/g, '');
          if (/^#+\s|^[A-Z][A-Za-z /]+:$/.test(t)) return `<h2>${esc.replace(/^#+\s*/, '').replace(/:$/, '')}</h2>`;
          if (/^[-*•]\s/.test(t)) return `<ul><li>${esc.replace(/^[-*•]\s*/, '')}</li></ul>`;
          return `<p>${esc}</p>`;
        }).join('').replace(/<\/ul><ul>/g, '');
        mount(out, h('div', { class: 'doc-view', style: { minHeight: 'auto', padding: '20px', margin: '12px 0' }, html }),
          h('div', { class: 'actions', style: { justifyContent: 'flex-end' } }, h('button', { class: 'btn', onclick: () => { editor.setHtml(html); m.close(); toast('Draft inserted. Please check it carefully.', 'success'); } }, 'Use this text')));
      } }, 'Arrange my notes'))), { wide: true });
}

function reportView(report) {
  const isOwner = report.staff_id === user().id;
  return h('div', null,
    pageHead(`${cap(report.type)} report · ${report.period}`,
      h('button', { class: 'btn secondary', onclick: () => downloadWord(report) }, icon('download'), 'Download Word'),
      h('button', { class: 'btn secondary', onclick: () => print() }, icon('print'), 'Print / PDF'),
      isOwner ? h('a', { class: 'btn ghost', href: '#/reports' }, icon('back'), 'My reports') : null),
    h('div', { class: 'card no-print' },
      h('div', { class: 'actions', style: { justifyContent: 'space-between' } },
        h('div', { class: 'actions' }, pill(report.status), report.on_time === 0 ? pill('rejected', 'Submitted late') : report.on_time === 1 ? pill('approved', 'On time') : null, report.rating ? stars(report.rating) : null),
        report.reviewer_name ? h('span', { class: 'small muted' }, `Reviewed by ${report.reviewer_name} · ${fmtDate(report.reviewed_at, true)}`) : null),
      report.review_note ? h('div', { class: 'alert ' + (report.status === 'approved' ? 'success' : 'warn'), style: { marginTop: '12px', marginBottom: 0 } }, h('strong', null, 'Management note: '), report.review_note) : null,
      report.files?.length ? h('div', { class: 'actions', style: { marginTop: '12px' } }, report.files.map((f) => h('button', { class: 'btn sm secondary', onclick: () => openFile(f.id) }, icon('clip'), f.filename))) : null),
    docView(report));
}

// ---------------- tasks ----------------
async function tasksPage() {
  const r = await get('/api/tasks');
  const next = { todo: 'in_progress', in_progress: 'done' };
  return h('div', null, pageHead('My tasks'),
    table([
      { label: 'Task', render: (t) => h('div', null, h('strong', null, t.title), t.description ? h('div', { class: 'small muted' }, t.description) : null) },
      { label: 'Priority', render: (t) => pill(t.priority === 'urgent' || t.priority === 'high' ? 'rejected' : 'draft', cap(t.priority)) },
      { label: 'Due', render: (t) => fmtDate(t.due_date), nowrap: true },
      { label: 'From', key: 'assigned_by_name' },
      { label: 'Status', render: (t) => pill(t.status) },
      { label: '', render: (t) => next[t.status] ? h('button', { class: 'btn sm', onclick: async (e) => { e.stopPropagation(); if (await act(() => post(`/api/tasks/${t.id}/status`, { status: next[t.status] }), 'Task updated.')) rerender(); } }, t.status === 'todo' ? 'Start' : 'Mark done') : null },
    ], r.items, { empty: 'No tasks assigned to you.' }));
}

// ---------------- revenue ----------------
// Everything the person has earned since they joined: the total, a breakdown by type, estimates and every month.
const TYPE_ICON = { salary: 'cash', performance: 'sparkle', bonus: 'star', task: 'tasks', commission: 'target', allowance: 'wallet', other: 'plus' };
async function revenuePage() {
  const [r] = await Promise.all([get('/api/revenue'), refreshFx()]);
  const max = Math.max(1, ...r.by_type.map((t) => t.kobo));
  const mmax = Math.max(1, ...r.by_month.map((x) => x.kobo));
  const sinceLabel = new Date(r.since + '-01T12:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const SHORT_Y = (ym) => new Date(ym + '-01T12:00:00Z').toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' });
  const info = (title, text) => h('button', { type: 'button', class: 'yt-info', 'aria-label': title, onclick: () => modal(title, h('p', null, text)) }, icon('info'));
  return h('div', null,
    pageHead('Revenue', nairaPeek(), hideMoneyButton(), currencyPicker()),
    h('p', { class: 'small muted fx-note', 'data-fx-note': '' }, rateNote()),
    h('section', { class: 'card rev-hero' },
      h('div', { class: 'yt-earn-label' }, `Total earned since ${sinceLabel}`),
      h('div', { class: 'rev-total' }, countUp(money(r.total_kobo), 0, 1400)),
      h('div', { class: 'rev-sub' },
        moneyLine(`Average {${r.average_month_kobo}} a month`, 'span'),
        r.deductions_kobo > 0 ? moneyLine(`Deductions {${r.deductions_kobo}} · after deductions {${r.net_kobo}}`, 'span') : null)),
    h('div', { class: 'grid grid-2 rev-est', style: { marginTop: '16px' } },
      h('div', { class: 'stat' }, h('div', { class: 'label' }, `Estimate for ${MONTH(r.estimate.month)} `, info('How the estimate works', r.pay_type === 'performance'
          ? 'It follows your pace this month: what you have earned so far, divided by the days gone, times the days in the month. It is a guide, not a promise.'
          : 'Your monthly salary plus any bonuses or other pay already approved this month. Deductions are not included. It is a guide, not a promise.')),
        h('div', { class: 'value' }, money(r.estimate.month_kobo)), moneyLine(`{${r.estimate.month_earned_kobo}} earned so far`, 'div', { class: 'sub' })),
      h('div', { class: 'stat' }, h('div', { class: 'label' }, `Estimate for ${r.estimate.year} `, info('The year estimate', r.pay_type === 'performance'
          ? 'What you have earned this year, plus this month’s estimate, plus the rest of the year at your average of the last three months. It is a guide, not a promise.'
          : 'What you have earned this year, plus this month’s estimate for each month left in the year. It is a guide, not a promise.')),
        h('div', { class: 'value' }, money(r.estimate.year_kobo)), moneyLine(`{${r.estimate.year_earned_kobo}} earned so far this year`, 'div', { class: 'sub' }))),
    h('section', { class: 'card', style: { marginTop: '16px' } },
      h('h2', null, 'What you have earned, by type'),
      h('ul', { class: 'rev-types' }, r.by_type.map((t) => h('li', null,
        h('span', { class: 'rev-ico' }, icon(TYPE_ICON[t.key] || 'cash')),
        h('div', { class: 'rev-type-main' },
          h('div', { class: 'rev-type-top' }, h('b', null, t.label), h('strong', null, money(t.kobo, { naira: false }))),
          h('div', { class: 'yt-bar' }, h('div', { class: 'yt-fill', style: { width: (t.kobo ? Math.max(2, (t.kobo / max) * 100) : 0) + '%' } })),
          h('small', { class: 'muted' }, t.count ? `${t.count} payment${t.count === 1 ? '' : 's'} · ${r.total_kobo ? Math.round((t.kobo / r.total_kobo) * 100) : 0}% of your total` : 'Nothing yet'))))),
      h('p', { class: 'small muted' }, 'Salary advances, loans and expense refunds are not earnings, so they are not counted here.')),
    h('section', { class: 'card', style: { marginTop: '16px' } },
      h('h2', null, 'Month by month'),
      ((el) => { setTimeout(() => { el.scrollLeft = el.scrollWidth; }, 50); return el; })(h('div', { class: 'earn-chart rev-chart', role: 'img', 'aria-label': 'Earnings each month: ' + r.by_month.map((x) => `${MONTH(x.month)} ${moneyText(x.kobo)}`).join(', ') },
        r.by_month.map((x, i) => h('div', { class: 'earn-col' + (i === r.by_month.length - 1 ? ' now' : ''), tabindex: '0' },
          h('div', { class: 'earn-tip' }, h('strong', null, MONTH(x.month) + ' ' + x.month.slice(0, 4)), money(x.kobo, { naira: false })),
          h('div', { class: 'earn-bar-wrap' }, h('div', { class: 'earn-bar', style: { height: (x.kobo ? Math.max(4, (x.kobo / mmax) * 100) : 0) + '%' } })),
          h('span', { class: 'earn-m' }, SHORT_Y(x.month)))))),
      h('a', { class: 'btn secondary block yt-activity', href: '#/wallet' }, 'View payment activity')));
}

// ---------------- wallet ----------------
async function walletPage({ query } = {}) {
  const [w, air] = await Promise.all([get('/api/wallet'), get('/api/airtime').catch(() => null), refreshFx()]);
  const salary = state.me.salary;
  const pd = w.payday, mn = w.main;
  const openWd = w.withdrawals.some((x) => ['pending', 'approved', 'processing'].includes(x.status));
  const can = !w.frozen && w.has_bank && w.balance_kobo >= w.min_withdrawal_kobo && pd.withdraw_open && !openWd;
  const withdraw = () => {
    // Amounts are typed in the currency the person sees; the server converts to Naira at today's rate.
    const cur = canSeeNaira() ? 'NGN' : myCurrency();
    const toCur = (k) => Math.floor(fromKobo(k, cur) * 100) / 100;
    const recv = h('div', { class: 'wd-receive' });
    const f = form([
      { name: 'amount', label: `Amount (${cur === 'NGN' ? '₦' : cur})`, type: 'number', required: true, min: toCur(w.min_withdrawal_kobo), maxv: toCur(w.balance_kobo), step: '0.01', value: toCur(w.balance_kobo),
        help: `Available: ${moneyText(w.balance_kobo, cur)}. Minimum ${moneyText(w.min_withdrawal_kobo, cur)}.` },
      { name: 'all', label: 'Withdraw my whole balance', type: 'checkbox', value: true },
    ], { submitText: 'Confirm withdrawal', extra: recv, onSubmit: async (v) => {
      const body = v.all ? { all: true } : { amount: v.amount, currency: cur };
      if (await act(() => post('/api/wallet/withdraw', body), 'Withdrawal requested. Finance will review it.')) { m.close(); rerender(); }
    } });
    // What lands in the bank: always shown in Naira, converted at today's rate.
    const amtIn = f.querySelector('[name=amount]'), allIn = f.querySelector('[name=all]');
    const draw = () => {
      const kobo = allIn?.checked ? w.balance_kobo : toNairaKobo(amtIn.value, cur);
      recv.replaceChildren(
        h('div', { class: 'wd-receive-label' }, 'You will receive'),
        h('div', { class: 'wd-receive-amount' }, kobo > 0 ? naira(kobo) : '—'),
        h('div', { class: 'small muted' }, `${state.me.user.bank_name || 'Your bank'} · account ending ${String(state.me.user.bank_account_no || '').slice(-4)}${cur === 'NGN' ? '' : ' · converted at today’s rate'}`));
    };
    amtIn?.addEventListener('input', draw); allIn?.addEventListener('change', draw); draw();
    const m = modal('Withdraw money', f);
  };
  if (query?.get('withdraw') === '1' && can) setTimeout(withdraw, 300);
  const windowNote = !pd.withdraw_open ? h('div', { class: 'alert info' }, `Withdrawals open on payday${pd.withdraw_next ? ', ' + fmtDate(pd.withdraw_next) : ''}, and stay open for five days.`) : null;
  const appeal = (d) => {
    const m = modal('Reply to this deduction', form([{ name: 'text', label: 'Your reply', type: 'textarea', required: true, minlength: 10, maxlength: 1500,
      help: 'Explain why you think this deduction is wrong. You can reply only once; Management will keep it or give the money back.' }],
    { submitText: 'Send reply', onSubmit: async (v) => { if (await act(() => post(`/api/deductions/${d.id}/appeal`, v), 'Reply sent to Management.')) { m.close(); rerender(); } } }));
  };
  const DSTATUS = { applied: ['rejected', 'Deducted'], appealed: ['pending', 'You replied'], kept: ['draft', 'Kept'], refunded: ['approved', 'Given back'] };
  const deductions = w.deductions.length ? h('div', { class: 'card', style: { marginTop: '16px' } }, h('h3', null, 'Deductions from my salary'),
    h('ul', { class: 'list deduction-list' }, w.deductions.map((d) => h('li', { class: 'deduction' },
      h('div', { class: 'ded-top' }, h('strong', null, money(d.amount_kobo)), pill(DSTATUS[d.status][0], DSTATUS[d.status][1]), h('span', { class: 'small muted' }, `${fmtDate(d.created_at)} · by ${d.created_by_name}`)),
      h('div', null, h('b', null, 'Why: '), d.reason),
      d.advice ? h('div', { class: 'ded-advice' }, h('b', null, 'How to do better: '), d.advice) : null,
      d.appeal ? h('div', { class: 'small' }, h('b', null, 'Your reply: '), d.appeal) : null,
      d.decision_note ? h('div', { class: 'small' }, h('b', null, 'Management: '), d.decision_note) : null,
      d.status === 'applied' ? h('button', { class: 'btn sm secondary', onclick: () => appeal(d) }, 'Reply') : null)))) : null;
  return h('div', null,
    pageHead('My wallet', nairaPeek(), hideMoneyButton(), currencyPicker(),
      air?.enabled && !w.frozen ? h('button', { class: 'btn secondary', onclick: () => airtimeWindow(air, rerender) }, icon('phone'), 'Buy airtime or data') : null,
      h('button', { class: 'btn', disabled: !can, onclick: withdraw }, icon('bank'), 'Withdraw')),
    h('p', { class: 'small muted fx-note', 'data-fx-note': '' }, rateNote()),
    w.frozen ? h('div', { class: 'alert danger' }, 'Your wallet is frozen while management reviews your 3-strike case.') : null,
    !w.has_bank ? h('div', { class: 'alert warn' }, 'Add your bank details in ', h('a', { href: '#/profile' }, 'your profile'), ' before you can be paid (HR must approve them).') : null,
    openWd ? h('div', { class: 'alert info' }, 'A payment to your bank is in progress. You can request another once it is finished.') : null,
    windowNote,
    h('div', { class: 'card' }, earningsProgress(mn, w.month_kobo || 0, new Date(Date.now() + 3600e3).toISOString().slice(0, 7), pd.next, { link: false })),
    h('div', { class: 'grid accounts', style: { marginTop: '16px' } },
      h('div', { class: 'stat accent account-card' }, h('div', { class: 'label' }, icon('wallet'), ' Wallet'), h('div', { class: 'value' }, money(w.balance_kobo)),
        moneyLine(`Ready to withdraw to your bank, from {${w.min_withdrawal_kobo}}.`, 'div', { class: 'sub' }))),
    h('div', { class: 'grid grid-2', style: { marginTop: '16px' } },
      h('div', { class: 'stat' }, h('div', { class: 'label' }, 'Waiting for approval'), h('div', { class: 'value' }, money(w.pending_payments.reduce((a, x) => a + x.amount_kobo, 0))), h('div', { class: 'sub' }, 'Entered by management, not yet approved')),
      h('div', { class: 'stat' }, h('div', { class: 'label' }, 'Total withdrawn'), h('div', { class: 'value' }, money(w.withdrawals.filter((x) => x.status === 'paid').reduce((a, x) => a + x.amount_kobo, 0))), h('div', { class: 'sub' }, 'Paid to your bank'))),
    deductions,
    airtimeHistory(air),
    w.pending_payments.length ? h('div', { class: 'card', style: { marginTop: '16px' } }, h('h3', null, 'Payments waiting for approval'),
      table([{ label: 'Type', render: (p) => cap(p.category) }, { label: 'Period', key: 'period' }, { label: 'Note', key: 'note' }, { label: 'Amount', right: true, render: (p) => h('div', null, money(p.amount_kobo), p.fx_currency ? h('div', { class: 'small muted' }, `Set as ${fmt(p.fx_amount, p.fx_currency)} at ${naira(p.fx_rate * 100)} per ${p.fx_currency}`) : null) }, { label: 'Entered', render: (p) => fmtDate(p.created_at) }], w.pending_payments)) : null,
    salary && w.pay_type !== 'performance' ? h('div', { class: 'card', style: { marginTop: '16px' } }, h('h3', null, 'My monthly salary'),
      h('p', { class: 'salary-line' }, h('strong', null, fmt(salary.amount, salary.currency)), salary.currency !== 'NGN' ? h('span', { class: 'muted' }, ` · about ${moneyText(Math.round(salary.amount * (state.me.fx.rates[salary.currency] || 0) * 100), 'NGN')} at today’s rate`) : null),
      h('p', { class: 'small muted' }, salary.currency !== 'NGN' ? 'Your salary is set in ' + salary.currency + '. Each month it is converted at the rate on the 1st, when it is added to your Main account, and paid into your Naira bank account.' : 'Paid into your Naira bank account.')) : null,
    h('div', { class: 'alert info', style: { marginTop: '16px' } }, icon('bank'), 'Your money is always converted by the bank and paid into your Naira bank account.'),
    h('h3', { style: { marginTop: '20px' } }, 'Withdrawals'),
    table([
      { label: 'Date', render: (x) => fmtDate(x.created_at, true), nowrap: true },
      { label: 'Amount', right: true, render: (x) => money(x.amount_kobo) },
      { label: 'Status', render: (x) => pill(x.status) },
      { label: 'Reference / note', render: (x) => x.paid_ref || x.note || '—' },
    ], w.withdrawals, { empty: 'No withdrawals yet.' }),
    h('div', { class: 'card-head', style: { marginTop: '20px' } }, h('h3', null, 'Statement'), h('button', { class: 'btn sm secondary', onclick: () => print() }, icon('print'), 'Print statement')),
    table([
      { label: 'Date', render: (x) => fmtDate(x.created_at, true), nowrap: true },
      { label: 'Description', render: (x) => cleanDesc(x.description) },
      { label: 'Account', render: (x) => (x.account === 'salary' ? 'Main' : x.account === 'paystack' ? 'Card / bank' : 'Wallet') },
      { label: 'Money in', right: true, render: (x) => (x.amount_kobo > 0 ? h('span', { style: { color: 'var(--green)' } }, money(x.amount_kobo)) : '') },
      { label: 'Money out', right: true, render: (x) => (x.amount_kobo < 0 ? h('span', { style: { color: 'var(--red)' } }, money(-x.amount_kobo)) : '') },
    ], w.ledger, { empty: 'No money movements yet.' }));
}

// ---------------- performance ----------------
async function performancePage({ query }) {
  const month = query.get('month') || todayLagos().slice(0, 7);
  const { performance: p } = await get('/api/performance?month=' + month);
  const monthInput = h('input', { type: 'month', value: month, max: todayLagos().slice(0, 7), style: { width: 'auto' }, onchange: (e) => go('#/performance?month=' + e.target.value) });
  if (!p) return h('div', null, pageHead('My performance', monthInput), h('div', { class: 'card empty' }, 'No data for this month.'));
  const bar = (label, part) => h('div', { style: { marginBottom: '14px' } },
    h('div', { class: 'actions', style: { justifyContent: 'space-between' } }, h('strong', null, label), h('span', { class: 'mono' }, `${part.score} / ${part.max}`)),
    h('div', { class: 'progress' }, h('div', { style: { width: (part.score / part.max) * 100 + '%' } })),
    h('div', { class: 'small muted' }, part.detail));
  return h('div', null, pageHead('My performance', monthInput),
    h('div', { class: 'grid grid-3' },
      h('div', { class: 'stat accent' }, h('div', { class: 'label' }, 'Score'), h('div', { class: 'value' }, p.score + ' / 100'), h('div', { class: 'sub' }, p.grade)),
      h('div', { class: 'stat' }, h('div', { class: 'label' }, 'Bonus level'), h('div', { class: 'value' }, p.bonus_multiplier ? p.bonus_multiplier + '×' : 'None'), h('div', { class: 'sub' }, 'Used by management to decide bonuses')),
      h('div', { class: 'stat' }, h('div', { class: 'label' }, 'Strike deduction'), h('div', { class: 'value' }, '−' + p.parts.strikes.penalty), h('div', { class: 'sub' }, p.parts.strikes.detail))),
    h('div', { class: 'card', style: { marginTop: '16px' } }, h('h3', null, 'How your score is made'),
      bar('Reports on time', p.parts.submission), bar('Report quality', p.parts.quality), bar('Tasks done on time', p.parts.tasks), bar('Attendance', p.parts.attendance), p.parts.kpi ? bar('Targets (KPIs)', p.parts.kpi) : null,
      h('p', { class: 'small muted' }, 'Grades: 90+ Excellent (1.5×) · 75+ Very good (1.2×) · 60+ Good (1.0×) · 40+ Needs improvement (0.5×) · below 40 Poor.')));
}

// ---------------- leave ----------------
async function leavePage() {
  const [r, dir] = await Promise.all([get('/api/leave'), get('/api/directory')]);
  const types = state.me.leave_types;
  const newReq = () => {
    let fileId = null;
    const fileBtn = h('button', { class: 'btn sm secondary', type: 'button', onclick: async () => { const f = await pickFile('.pdf,image/*'); if (!f) return; const up = await act(() => uploadFile(f, 'leave'), 'Attached.'); if (up) { fileId = up.id; fileBtn.replaceChildren(icon('clip'), up.filename); } } }, icon('clip'), 'Attach doctor’s note / proof');
    const m = modal('Request leave or permission', form([
      { name: 'type', label: 'Type', type: 'select', options: types.map((t) => [t.key, t.label]), required: true },
      { type: 'row', fields: [{ name: 'start_date', label: 'From', type: 'date', required: true, value: todayLagos() }, { name: 'end_date', label: 'To (last day of leave)', type: 'date', required: true, value: todayLagos() }] },
      { name: 'reason', label: 'Reason', type: 'textarea', required: true, rows: 3 },
      { name: 'cover_staff_id', label: 'Colleague who will cover your work', type: 'select', options: [['', '— Choose —'], ...dir.items.filter((s) => s.id !== user().id).map((s) => [s.id, `${s.full_name} (${s.department_name || '—'})`])] },
    ], { submitText: 'Send request', extra: h('div', { style: { marginBottom: '10px' } }, fileBtn),
      onSubmit: async (v) => { if (await act(() => post('/api/leave', { ...v, cover_staff_id: v.cover_staff_id || null, file_id: fileId }), 'Leave request sent.')) { m.close(); rerender(); } } }));
  };
  return h('div', null,
    pageHead('Leave & permission', h('button', { class: 'btn', onclick: newReq, disabled: user().status === 'restricted' }, '+ New request')),
    h('div', { class: 'grid grid-4' }, r.balances.filter((b) => ['annual', 'sick', 'casual'].includes(b.key) || b.used).map((b) =>
      h('div', { class: 'stat' }, h('div', { class: 'label' }, b.label), h('div', { class: 'value' }, `${b.left}`), h('div', { class: 'sub' }, `of ${b.allowed} days left this year`)))),
    h('h3', { style: { marginTop: '20px' } }, 'My requests'),
    table([
      { label: 'Type', render: (l) => cap(l.type) },
      { label: 'Dates', render: (l) => `${fmtDate(l.start_date)} – ${fmtDate(l.end_date)}`, nowrap: true },
      { label: 'Days', key: 'days' },
      { label: 'Cover', render: (l) => l.cover_name || '—' },
      { label: 'Status', render: (l) => pill(l.status) },
      { label: 'Note', render: (l) => l.decision_note || l.supervisor_note || '—' },
      { label: '', render: (l) => ['pending', 'recommended'].includes(l.status) ? h('button', { class: 'btn sm secondary', onclick: async () => { if (await act(() => post(`/api/leave/${l.id}/cancel`), 'Request cancelled.')) rerender(); } }, 'Cancel') : null },
    ], r.items, { empty: 'No leave requests yet.' }));
}

// ---------------- attendance ----------------
async function attendancePage({ query }) {
  const month = query.get('month') || todayLagos().slice(0, 7);
  const r = await get('/api/attendance?month=' + month);
  const today = r.items.find((a) => a.day === todayLagos());
  return h('div', null, pageHead('My attendance', h('input', { type: 'month', value: month, style: { width: 'auto' }, onchange: (e) => go('#/attendance?month=' + e.target.value) })),
    h('div', { class: 'card' }, h('h3', null, 'Today'), clockControl(today, r.office?.on)),
    table([{ label: 'Day', render: (a) => fmtDate(a.day) },
      { label: 'Clock in', render: (a) => h('div', null, a.clock_in, placeChip(a, 'in')) },
      { label: 'Clock out', render: (a) => (a.clock_out ? h('div', null, a.clock_out, placeChip(a, 'out')) : '—') },
      { label: '', render: (a) => (a.late ? pill('rejected', 'Late') : pill('approved', 'On time')) }], r.items, { empty: 'No attendance records this month yet.' }));
}

// ---------------- announcements ----------------
async function announcementsPage() {
  const r = await get('/api/announcements');
  return h('div', null, pageHead('Announcements'),
    r.items.length ? r.items.map((a) => h('div', { class: 'card' },
      h('div', { class: 'card-head' }, h('h3', null, a.title), a.is_read ? pill('approved', 'Read') : null),
      h('p', { class: 'small muted' }, `${a.author} · ${fmtDate(a.created_at, true)}${a.department_name ? ' · ' + a.department_name : ' · Everyone'}`),
      h('p', { style: { whiteSpace: 'pre-wrap' } }, a.body),
      !a.is_read ? h('button', { class: 'btn sm', onclick: async () => { if (await act(() => post(`/api/announcements/${a.id}/read`), 'Thank you.')) rerender(); } }, icon('check'), 'I have read this') : null))
      : h('div', { class: 'card empty' }, 'No announcements yet.'));
}

// ---------------- support tickets ----------------
async function supportPage({ params }) {
  if (params.id) return ticketPage(params.id);
  const r = await get('/api/tickets');
  const newT = () => { const m = modal('New support ticket', form([
    { name: 'category', label: 'Category', type: 'select', options: r.categories, required: true },
    { name: 'subject', label: 'Subject', required: true, max: 200 },
    { name: 'body', label: 'Explain the problem or request', type: 'textarea', required: true, rows: 6 },
  ], { submitText: 'Send', onSubmit: async (v) => { const x = await act(() => post('/api/tickets', v), 'Ticket sent. You will be notified of replies.'); if (x) { m.close(); go('#/support/' + x.id); } } })); };
  return h('div', null, pageHead('Support', h('button', { class: 'btn', onclick: newT }, '+ New ticket')),
    h('p', { class: 'muted' }, 'Ask HR, Finance or management for help. For anonymous reports use the ', h('a', { href: '#/suggestion' }, 'Suggestion box'), '.'),
    table([{ label: '#', key: 'id' }, { label: 'Subject', key: 'subject' }, { label: 'Category', key: 'category' }, { label: 'Status', render: (t) => pill(t.status) }, { label: 'Updated', render: (t) => timeAgo(t.updated_at) }], r.items, { onRow: (t) => go('#/support/' + t.id), empty: 'No tickets yet.' }));
}

export async function ticketPage(id, back = '#/support') {
  const r = await get('/api/tickets/' + id);
  const t = r.ticket;
  const mgmt = ['super_admin', 'admin', 'hr', 'finance'].includes(user().role) && t.staff_id !== user().id;
  const reply = h('textarea', { rows: 3, placeholder: 'Write a reply…' });
  const statusSel = mgmt ? h('select', { style: { width: 'auto' } }, ['open', 'in_progress', 'resolved'].map((s) => h('option', { value: s, selected: s === t.status }, cap(s)))) : null;
  return h('div', null, pageHead(`Ticket #${t.id}: ${t.subject}`, h('a', { class: 'btn ghost', href: back }, icon('back'), 'Back')),
    h('div', { class: 'actions', style: { marginBottom: '12px' } }, pill(t.status), h('span', { class: 'muted small' }, `${t.category} · opened by ${t.full_name} · ${fmtDate(t.created_at, true)}`)),
    r.replies.map((x) => h('div', { class: 'card' }, h('div', { class: 'small muted' }, `${x.full_name}${x.staff_id !== t.staff_id ? ' (' + (ROLE_LABEL[x.role] || '') + ')' : ''} · ${fmtDate(x.created_at, true)}`), h('p', { style: { whiteSpace: 'pre-wrap', margin: '6px 0 0' } }, x.body))),
    h('div', { class: 'card' }, reply, h('div', { class: 'actions', style: { justifyContent: 'flex-end', marginTop: '10px' } },
      statusSel,
      !mgmt && t.status !== 'resolved' ? h('button', { class: 'btn secondary', onclick: async () => { if (await act(() => post(`/api/tickets/${t.id}/reply`, { body: reply.value, status: 'resolved' }), 'Ticket closed.')) rerender(); } }, 'Mark as solved') : null,
      h('button', { class: 'btn', onclick: async () => { if (await act(() => post(`/api/tickets/${t.id}/reply`, { body: reply.value, status: statusSel?.value }), 'Sent.')) rerender(); } }, 'Send reply'))));
}

// ---------------- suggestion box & feedback ----------------
function feedbackPage() {
  const rating = starInput(0);
  return h('div', null, pageHead('Leave a review'),
    h('div', { class: 'card' },
      h('p', { class: 'muted' }, 'Tell management what is working and what should improve. Reviews are signed with your name. For anonymous messages use the Suggestion box.'),
      form([
        { name: 'topic', label: 'About', type: 'select', options: [['company', 'The company'], ['management', 'Management'], ['process', 'A work process'], ['portal', 'This staff portal']] },
        { name: 'body', label: 'Your review', type: 'textarea', required: true, rows: 6 },
      ], { submitText: 'Submit review', extra: h('label', { class: 'field' }, h('span', null, 'Rating'), rating),
        onSubmit: async (v, f) => { if (!rating.getValue()) return toast('Please choose a star rating.', 'error'); if (await act(() => post('/api/feedback', { ...v, rating: rating.getValue() }), 'Thank you for your review.')) f.reset(); } })));
}

// ---------------- profile ----------------
// Security: PIN for money, authenticator for unusual sign-ins, trusted devices.
export function securityCard(info) {
  const changePin = async () => {
    let current = null;
    if (info.pin_set) { current = await askPin('Change PIN', 'Enter your current PIN.'); if (!current) return; }
    const pin = await askPin(info.pin_set ? 'New PIN' : 'Set your PIN', 'Choose a 6-digit PIN. Avoid repeated or running numbers like 111111 or 123456. Never share it with anyone, including management.', { confirm: true });
    if (!pin) return;
    if (await act(() => put('/api/me/pin', { pin, current_pin: current }), 'PIN saved.')) rerender();
  };
  const forgotPin = () => {
    const m = modal('Forgot your PIN?', form([{ name: 'code', label: 'Code from your authenticator app', required: true, max: 6, help: 'The code clears your old PIN. Then you choose a new one.' }],
      { submitText: 'Clear my PIN', onSubmit: async (v) => { if (await act(() => post('/api/me/pin/reset', { code: v.code }), 'Old PIN cleared. Choose a new one.')) { m.close(); info.pin_set = false; changePin(); } } }));
  };
  const forget = async () => {
    if (!(await confirmBox('Sign out other devices', 'Every phone and computer, including this one, will need your authenticator code the next time it is used. Do this if you lost a phone or think someone else used your account.'))) return;
    if (await act(() => post('/api/me/devices/forget'), 'Done. Each device will ask for your authenticator code.')) rerender();
  };
  return h('div', { class: 'card' }, h('h3', null, icon('lock'), ' Security'),
    h('ul', { class: 'list sec-list' },
      h('li', null, h('div', null, h('strong', null, 'Money PIN'), h('div', { class: 'small muted' }, 'Asked for before withdrawals, bank changes and money approvals. 3 wrong PINs lock your account until your authenticator code is entered.')),
        h('div', { class: 'actions' }, info.pin_set ? pill('active', 'Set') : pill('pending', 'Not set'), h('button', { class: 'btn sm secondary', onclick: changePin }, info.pin_set ? 'Change PIN' : 'Set PIN'), info.pin_set && info.mfa_enabled ? h('button', { class: 'btn sm ghost', onclick: forgotPin }, 'Forgot PIN') : null)),
      h('li', null, h('div', null, h('strong', null, 'Authenticator app'), h('div', { class: 'small muted' }, 'Only asked for on a new phone or computer, after 3 wrong passwords or PINs, or if a sign-in looks unusual (for example from another country).')),
        info.mfa_enabled ? pill('active', 'Set up') : pill('pending', 'Not set up')),
      h('li', null, h('div', null, h('strong', null, 'Trusted devices'), h('div', { class: 'small muted' }, `${info.trusted_devices || 0} phone(s) or computer(s) can sign in with just your password.`)),
        h('button', { class: 'btn sm secondary', onclick: forget }, 'Sign out other devices'))));
}

async function profilePage() {
  const meAll = await get('/api/me');
  const me = meAll.user;
  const avatar = h('div', { class: 'avatar lg' }, initials(me.full_name));
  if (me.photo_file_id) fileUrl(me.photo_file_id).then((src) => avatar.replaceChildren(h('img', { src, alt: '' }))).catch(() => {});
  const changePhoto = async () => {
    const f = await pickFile('image/*'); if (!f) return;
    const up = await act(() => uploadFile(f, 'profile')); if (!up) return;
    if (await act(() => put('/api/me', { phone: me.phone, address: me.address, next_of_kin: me.next_of_kin, photo_file_id: up.id }), 'Photo updated.')) rerender();
  };
  const bankForm = () => bankFormModal({ title: 'Request bank details change', portalName: me.full_name, success: 'Request sent. HR will approve it.', onDone: rerender });
  const row = (k, v) => [h('div', { class: 'muted small' }, k), h('div', null, v || '—')];
  const editDetails = async () => { const m = modal('My details', await profileForm({ onDone: () => { m.close(); rerender(); } }), { wide: true }); };
  return h('div', null, pageHead('My profile', h('button', { class: 'btn secondary', onclick: editDetails }, icon('pencil'), 'Edit my details')),
    h('div', { class: 'grid grid-2' },
      h('div', { class: 'card' },
        h('div', { class: 'actions', style: { marginBottom: '14px' } }, avatar, h('div', null, h('h2', { style: { margin: 0 } }, me.full_name), h('div', { class: 'muted' }, `${me.staff_no} · ${ROLE_LABEL[me.role]}`), h('button', { class: 'btn sm ghost', onclick: changePhoto }, 'Change photo'))),
        h('div', { class: 'doc-meta', style: { gridTemplateColumns: '130px 1fr' } },
          row('Email', me.email), row('Position', me.position_title), row('Department', me.department_name), row('Line manager', me.line_manager_name), row('Date joined', fmtDate(me.date_joined)), row('Status', pill(me.status)))),
      h('div', { class: 'card' }, h('h3', null, 'Contact details'),
        form([
          { name: 'phone', label: 'Phone number', value: me.phone, max: 30 },
          { name: 'address', label: 'Home address', type: 'textarea', rows: 2, value: me.address },
        ], { onSubmit: async (v) => { if (await act(() => put('/api/me', v), 'Profile saved.')) rerender(); } })),
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Bank details (for withdrawals)'), h('button', { class: 'btn sm secondary', onclick: bankForm, disabled: me.bank_change_pending }, me.bank_account_no ? 'Request change' : 'Add bank details')),
        me.bank_change_pending ? h('div', { class: 'alert info' }, 'Your bank change request is waiting for HR approval.') : null,
        h('div', { class: 'doc-meta', style: { gridTemplateColumns: '130px 1fr' } }, row('Bank', me.bank_name), row('Account number', me.bank_account_no), row('Account name', me.bank_account_name)),
        h('p', { class: 'small muted' }, 'For your safety, bank changes need your PIN and HR approval, and withdrawals only go to this account.')),
      h('div', { class: 'card' }, h('h3', null, 'How my money is shown'),
        h('div', { class: 'actions' }, currencyPicker(), nairaPeek()),
        h('p', { class: 'small muted', 'data-fx-note': '' }, rateNote())),
      securityCard(meAll)));
}

async function jobPage() {
  const me = (await get('/api/me')).user;
  return h('div', null, pageHead('My job description'),
    h('div', { class: 'card' },
      h('h2', null, me.position_title || 'Position not set'),
      h('p', { class: 'muted' }, `${me.department_name || 'Department not set'} · Reports to ${me.line_manager_name || 'management'}`),
      h('h3', null, 'Duties and responsibilities'),
      h('p', { style: { whiteSpace: 'pre-wrap' } }, me.job_description || 'HR has not added your job description yet. Please contact HR.'),
      h('h3', null, 'Reporting'),
      h('ul', null, h('li', null, 'Daily report by 11:59 pm every working day.'), h('li', null, 'Weekly report by Sunday 11:59 pm.'), h('li', null, 'Monthly report by the 3rd of the next month.'))));
}

async function policyPage() {
  const { policy, accepted_version } = await get('/api/policy');
  return h('div', null, pageHead('Company policy', h('button', { class: 'btn secondary', onclick: () => print() }, icon('print'), 'Print / PDF')),
    h('p', { class: 'muted no-print' }, `Version ${policy.version} · published ${fmtDate(policy.published_at)} · you accepted version ${accepted_version}`),
    h('div', { class: 'doc-view', html: `<h1 style="font-size:16pt">${policy.title.replace(/</g, '&lt;')}</h1>` + policy.content_html }));
}

async function rulesPage() {
  const r = await get('/api/rules');
  const groups = {};
  r.items.filter((x) => x.active).forEach((x) => (groups[x.category] ||= []).push(x));
  return h('div', null, pageHead('Company rules'),
    h('div', { class: 'alert warn' }, 'Breaking any rule can lead to a strike. Strike 1 = written warning · Strike 2 = final warning · Strike 3 = management takeover (account restricted, wallet frozen).'),
    Object.entries(groups).map(([cat, rules]) => h('div', { class: 'card' }, h('h3', null, cat),
      h('ul', { class: 'list' }, rules.map((x) => h('li', { style: { display: 'block' } }, h('strong', null, `${x.code} · ${x.title}`), h('div', { class: 'muted' }, x.description)))))));
}

async function strikesPage() {
  const r = await get('/api/strikes');
  const appeal = (k) => { const m = modal('Appeal strike', form([{ name: 'text', label: 'Explain what happened and why this strike should be removed', type: 'textarea', rows: 6, required: true }],
    { submitText: 'Send appeal', onSubmit: async (v) => { if (await act(() => post(`/api/strikes/${k.id}/appeal`, v), 'Appeal sent to management.')) { m.close(); rerender(); } } })); };
  return h('div', null, pageHead('My strikes'),
    h('div', { class: 'card' }, h('div', { class: 'actions', style: { justifyContent: 'space-between' } },
      h('div', { class: 'strikes-meter' }, Array.from({ length: r.limit }, (_, i) => h('span', { class: i < r.active ? 'on' : '' }, i + 1))),
      h('div', { class: 'muted' }, `${r.active} active strike(s) of ${r.limit}. Strikes expire after 90 days. You can appeal once within 72 hours.`))),
    r.items.length ? r.items.map((k) => {
      const hoursLeft = 72 - (Date.now() - new Date(k.created_at.replace(' ', 'T') + 'Z')) / 3600e3;
      return h('div', { class: 'card' },
        h('div', { class: 'card-head' }, h('h3', null, k.rule_text), pill(k.status)),
        h('p', null, k.details),
        h('p', { class: 'small muted' }, `Issued by ${k.issued_by_name} · ${fmtDate(k.created_at, true)} · expires ${fmtDate(k.expires_at)}`),
        k.appeal_text ? h('div', { class: 'alert info' }, h('strong', null, 'Your appeal: '), k.appeal_text) : null,
        k.appeal_decision ? h('div', { class: 'alert ' + (k.status === 'cancelled' ? 'success' : 'warn') }, h('strong', null, 'Decision: '), k.appeal_decision) : null,
        k.status === 'active' && !k.appeal_text && hoursLeft > 0 ? h('button', { class: 'btn sm secondary', onclick: () => appeal(k) }, `Appeal (${Math.floor(hoursLeft)} h left)`) : null);
    }) : h('div', { class: 'card empty' }, icon('sparkle'), 'You have no strikes. Keep following the rules!'));
}

async function lettersPage() {
  const r = await get('/api/letters');
  const respond = (l) => { const m = modal(l.kind === 'query' ? 'Reply to query' : 'Acknowledge letter', form([{ name: 'response', label: l.kind === 'query' ? 'Your written reply' : 'Comment (optional)', type: 'textarea', rows: 6, required: l.kind === 'query' }],
    { submitText: l.kind === 'query' ? 'Send reply' : 'I acknowledge', onSubmit: async (v) => { if (await act(() => post(`/api/letters/${l.id}/respond`, v), 'Sent.')) { m.close(); rerender(); } } })); };
  return h('div', null, pageHead('Official letters'),
    r.items.length ? r.items.map((l) => h('div', { class: 'card' },
      h('div', { class: 'card-head' }, h('h3', null, l.subject), pill(l.kind === 'commendation' ? 'approved' : 'pending', cap(l.kind))),
      h('p', { class: 'small muted' }, `From ${l.issued_by_name} · ${fmtDate(l.created_at, true)}`),
      h('p', { style: { whiteSpace: 'pre-wrap' } }, l.body),
      l.acknowledged_at ? h('div', { class: 'alert success' }, `Responded ${fmtDate(l.acknowledged_at, true)}${l.response ? ': ' + l.response : ''}`) : h('button', { class: 'btn sm', onclick: () => respond(l) }, l.kind === 'query' ? 'Reply to query' : 'Acknowledge')))
      : h('div', { class: 'card empty' }, 'No letters.'));
}

async function appraisalsPage() {
  const r = await get('/api/appraisals');
  const d = new Date();
  const period = `${d.getFullYear()}-Q${Math.floor(d.getMonth() / 3) + 1}`;
  const rating = starInput(0);
  const current = r.items.find((a) => a.period === period);
  return h('div', null, pageHead('Appraisals'),
    !current || current.status !== 'completed' ? h('div', { class: 'card' }, h('h3', null, `Self review for ${period}`),
      form([{ name: 'self_review', label: 'What did you achieve this quarter? What can you improve? What support do you need?', type: 'textarea', rows: 7, required: true, value: current?.self_review || '' }],
        { submitText: current ? 'Update self review' : 'Submit self review', extra: h('label', { class: 'field' }, h('span', null, 'Rate your own performance'), rating),
          onSubmit: async (v) => { if (!rating.getValue()) return toast('Please choose a rating.', 'error'); if (await act(() => post('/api/appraisals', { period, self_review: v.self_review, self_rating: rating.getValue() }), 'Self review submitted.')) rerender(); } })) : null,
    r.items.map((a) => h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, a.period), pill(a.status)),
      h('p', null, h('strong', null, 'Your review '), a.self_rating ? stars(a.self_rating) : ''), h('p', { style: { whiteSpace: 'pre-wrap' } }, a.self_review),
      a.manager_review ? [h('p', null, h('strong', null, 'Manager review '), stars(a.manager_rating)), h('p', { style: { whiteSpace: 'pre-wrap' } }, a.manager_review)] : null)));
}

// ---------------- settings & security ----------------
async function notificationsCard() {
  const key = state.me.push_public_key;
  const status = await notificationStatus(key);
  const label = { on: ['approved', 'On for this device'], off: ['pending', 'Off'], blocked: ['rejected', 'Blocked'], unsupported: ['rejected', 'Not supported'] }[status];
  const turnOn = async () => {
    const p = await Notification.requestPermission();
    if (p !== 'granted') return toast('Notifications are not allowed. Allow them in your phone or browser settings.', 'error', 7000);
    if (await act(() => subscribePush(key), 'Notifications are on for this device.')) rerender();
  };
  return h('div', { class: 'card' }, h('h3', null, icon('bell'), 'App & notifications'),
    h('p', null, 'Status: ', pill(label[0], label[1]), isStandalone() ? h('span', { class: 'small muted' }, ' · using the installed app') : null),
    !key ? h('p', { class: 'small muted' }, 'Phone notifications are not set up on the server yet.') : null,
    status === 'blocked' ? h('p', { class: 'small muted' }, 'Notifications are blocked on this device. Allow them in your phone or browser settings, then reopen the app.') : null,
    status === 'unsupported' ? h('p', { class: 'small muted' }, 'This browser cannot show notifications. On iPhone, add the portal to your Home Screen (iOS 16.4 or newer).') : null,
    h('div', { class: 'actions' },
      key && status === 'off' ? h('button', { class: 'btn', onclick: turnOn }, icon('bell'), 'Turn on notifications') : null,
      key && status === 'on' ? h('button', { class: 'btn secondary', onclick: async () => { const r = await act(sendTestPush); if (r) toast(r.problem || 'Test sent. It should appear in a few seconds.', r.problem ? 'error' : 'success', r.problem ? 8000 : 4000); } }, 'Send me a test notification') : null));
}

async function settingsPage() {
  const [logins, notif] = await Promise.all([get('/api/me/logins'), notificationsCard()]);
  return h('div', null, pageHead('Settings & security'),
    h('div', { class: 'grid grid-2' },
      h('div', { class: 'card' }, h('h3', null, 'Change password'),
        passwordNotice(),
        form([
          { name: 'current', label: 'Current password', type: 'password', required: true, autocomplete: 'current-password' },
          { name: 'next', label: 'New password', type: 'password', required: true, autocomplete: 'new-password', help: 'At least 10 characters, with letters and numbers.' },
          { name: 'again', label: 'Repeat new password', type: 'password', required: true, autocomplete: 'new-password' },
        ], { submitText: 'Change password', onSubmit: async (v, f) => {
          if (!strongPassword(v.next)) return toast('Use at least 10 characters with letters and numbers.', 'error');
          if (v.next !== v.again) return toast('The new passwords do not match.', 'error');
          try { await changePassword(v.current, v.next); await syncPassword(); toast('Password changed.', 'success'); f.reset(); } catch (e) { toast(authError(e), 'error'); }
        } })),
      notif,
      h('div', { class: 'card' }, h('h3', null, 'Devices'),
        h('p', { class: 'muted' }, 'If you think someone else has used your account, sign out everywhere and change your password.'),
        h('button', { class: 'btn danger', onclick: async () => { if (await confirmBox('Sign out everywhere?', 'All devices (including this one) will be logged out.', { danger: true, okText: 'Sign out everywhere' }) && (await act(() => post('/api/me/signout-all')))) logout(); } }, 'Sign out from all devices'),
        h('h3', { style: { marginTop: '18px' } }, 'Recent logins'),
        h('ul', { class: 'list small' }, logins.items.map((l) => h('li', null, h('span', null, fmtDate(l.created_at, true)), h('span', { class: 'muted', title: l.user_agent }, l.ip || '')))))));
}

export const staffRoutes = [
  ['/', dashboard],
  ['/reports', reportsList],
  ['/reports/new', reportEditor],
  ['/reports/:id', reportEditor],
  ['/tasks', tasksPage],
  ['/wallet', walletPage],
  ['/revenue', revenuePage],
  ['/payslips', payslipsPage],
  ['/id-card', idCardPage],
  ['/loans', loansPage],
  ['/expenses', expensesPage],
  ['/training', trainingList],
  ['/training/:id', trainingView],
  ['/kpis', kpisPage],
  ['/rota', rotaPage],
  ['/items', itemsPage],
  ['/awards', awardsPage],
  ['/surveys', surveysPage],
  ['/surveys/:id', surveyView],
  ['/performance', performancePage],
  ['/leave', leavePage],
  ['/attendance', attendancePage],
  ['/announcements', announcementsPage],
  ['/support', supportPage],
  ['/support/:id', supportPage],
  ['/suggestion', suggestionPage],
  ['/feedback', feedbackPage],
  ['/profile', profilePage],
  ['/job', jobPage],
  ['/policy', policyPage],
  ['/rules', rulesPage],
  ['/strikes', strikesPage],
  ['/letters', lettersPage],
  ['/appraisals', appraisalsPage],
  ['/settings', settingsPage],
];

export { reportView };
