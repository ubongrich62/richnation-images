// App shell: login flow, layout, menu, router, notifications, idle logout, assistant.
import { CONFIG } from './config.js';
import { h, mount, toast, spinner, initials, ROLE_LABEL, timeAgo, brandLogo, modal } from './ui.js';
import { icon } from './icons.js';
import qrcode from './vendor/qrcode.js';
import { profileForm } from './pages-profileform.js';
import { guarantorsPage, adminGuarantorsPage } from './pages-guarantors.js';
import {
  initAuth, login, activate, logout, resetPassword, resendVerification, reloadUser, authError, strongPassword, changePassword,
  api, get, post, act, setGateHandler, connectLive, onLive, DEV_MODE, fileUrl, getPortal, otherSite, setMfaToken,
  syncPassword, setBeforeLogout,
} from './api.js';
import { watchForUpdates } from './update.js';
import { initNetStatus } from './netstatus.js';
import { appGate, registerServiceWorker, unsubscribePush, setSwHandler, crystals, setupNeeded, setupPopup, refreshPush } from './pwa.js';
import { commsRoutes, inboxPopup, refreshInboxCount } from './pages-comms.js';
import { chatRoutes, applyChatLook } from './pages-chat.js';
import { staffRoutes, policyGate } from './pages-staff.js';
import { adminRoutes } from './pages-admin.js';
import { monitorRoutes } from './pages-monitor.js';
import { designRoutes } from './pages-designs.js';
import { meetingRoutes, meetingBanner } from './pages-meetings.js';
import { channelRoutes } from './pages-channels.js';
import { airtimeRoutes } from './pages-airtime.js';
import { investorRoutes } from './pages-investors.js';
import { wordRoutes } from './pages-word.js';
import { funRoutes } from './pages-fun.js';
import { activityRoutes } from './pages-activity.js';
import { lookRoutes } from './pages-look.js';
import { fxRoutes } from './pages-fx.js';
import { setFx, askCurrencyIfNeeded, fxState } from './money.js';
import { welcomeBurst, splashMs, keepSplashCopy, loadLook, getLook, motionOff } from './look.js';

export const state = { me: null, unread: { messages: 0, notifications: 0 } };
const app = document.getElementById('app');
const MGMT = ['super_admin', 'admin', 'hr', 'finance', 'supervisor'];
export const isMgmt = () => MGMT.includes(state.me?.user?.role);
export const hasRole = (...roles) => roles.includes(state.me?.user?.role);
// The Management site shows Management pages; the Staff site shows staff pages. They are never mixed.
const getView = () => (getPortal() === 'admin' ? 'admin' : 'staff');

// ---------------- login screens ----------------
function authShell(title, ...content) {
  return h('div', { class: 'auth-wrap' }, crystals(),
    h('div', { class: 'auth-card glass' },
      h('div', { class: 'auth-logo' }, brandLogo({ width: 280 }), h('div', null, getPortal() === 'admin' ? 'Management Portal' : 'Staff Portal')),
      h('h1', null, title),
      content,
      DEV_MODE ? h('div', { class: 'alert warn small', style: { marginTop: '14px' } }, 'Local test mode: Firebase is not connected. Any email logs in; the server decides who is staff.') : null));
}

// Password box with a show / hide (eye) button.
export function passwordField(attrs = {}) {
  const input = h('input', { type: 'password', ...attrs });
  const btn = h('button', { type: 'button', class: 'eye', 'aria-label': 'Show password', title: 'Show password' }, icon('eye'));
  btn.addEventListener('click', () => {
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    btn.replaceChildren(icon(show ? 'eyeOff' : 'eye'));
    btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    btn.title = btn.getAttribute('aria-label');
    input.focus();
  });
  const wrap = h('div', { class: 'pw' }, input, btn);
  wrap.input = input;
  return wrap;
}

// Shown only until the owner has set up their account.
function ownerSetupLink(onclick) {
  const a = h('a', { href: '#', onclick, style: { display: 'none' } }, 'Owner first-time setup');
  fetch('/api/look', { cache: 'no-store' }).then((r) => r.json()).then((j) => { if (j && j.owner_set === false) a.style.display = ''; }).catch(() => {});
  return a;
}

function loginPage(mode = 'login', message = '') {
  const err = h('div', { class: 'alert danger' + (message ? '' : ' hidden') }, message);
  const info = h('div', { class: 'alert success hidden' });
  const show = (el, msg) => { el.textContent = msg; el.classList.remove('hidden'); };
  const admin = getPortal() === 'admin';
  const email = h('input', { type: 'email', autocomplete: 'username', required: true, placeholder: 'you@company.com' });
  const pass = passwordField({ autocomplete: mode === 'activate' ? 'new-password' : 'current-password', required: mode !== 'reset' });
  const pass2 = passwordField({ autocomplete: 'new-password' });
  const btn = h('button', { class: 'btn block', type: 'submit' }, mode === 'login' ? (admin ? 'Log in to Management' : 'Log in') : mode === 'activate' ? 'Create my login' : 'Send reset link');
  const go = (m) => (e) => { e.preventDefault(); mount(app, loginPage(m)); };

  const f = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      err.classList.add('hidden'); info.classList.add('hidden');
      btn.disabled = true;
      try {
        if (mode === 'login') await login(email.value.trim(), pass.input.value);
        else if (mode === 'activate') {
          if (!strongPassword(pass.input.value)) throw { message: 'Use at least 10 characters with letters and numbers.' };
          if (pass.input.value !== pass2.input.value) throw { message: 'The two passwords do not match.' };
          await activate(email.value.trim(), pass.input.value);
          show(info, 'Login created. We sent a verification link to your email. Open it, then come back and log in.');
        } else {
          await resetPassword(email.value.trim());
          show(info, 'If this email is registered, a password reset link has been sent. Check your inbox and spam folder.');
        }
      } catch (ex) { show(err, authError(ex)); }
      btn.disabled = false;
    },
  },
    err, info,
    h('label', { class: 'field' }, h('span', null, 'Work email'), email),
    mode !== 'reset' ? h('label', { class: 'field' }, h('span', null, mode === 'activate' ? 'Create a password' : 'Password'), pass, mode === 'activate' ? h('small', null, 'At least 10 characters, with letters and numbers.') : null) : null,
    mode === 'activate' ? h('label', { class: 'field' }, h('span', null, 'Repeat password'), pass2) : null,
    btn);

  const links = h('div', { class: 'actions small', style: { justifyContent: 'space-between', marginTop: '14px' } },
    mode !== 'login'
      ? h('a', { href: '#', onclick: go('login') }, icon('back'), 'Back to log in')
      : h('a', { href: '#', onclick: go('reset') }, 'Forgot password?'),
    mode === 'login' && admin ? ownerSetupLink(go('activate')) : null);

  const sub = {
    login: admin ? 'For Management, HR, Finance and Supervisors. You will also need your authenticator app.' : 'Use the work email and password HR gave you.',
    activate: 'Only for the company owner’s very first login. Staff get their login from HR.',
    reset: 'We will email you a link to set a new password.',
  }[mode];
  const title = mode === 'login' ? (admin ? 'Management login' : 'Staff login') : mode === 'activate' ? 'First-time setup' : 'Reset password';
  return authShell(title,
    h('p', { class: 'muted', style: { textAlign: 'center' } }, sub), f, links);
}

function verifyPage(email) {
  return authShell('Verify your email',
    h('p', null, `We sent a verification link to ${email}. Open it, then press the button below.`),
    h('div', { class: 'actions', style: { flexDirection: 'column', alignItems: 'stretch' } },
      h('button', { class: 'btn', onclick: async () => { const u = await reloadUser(); if (u?.emailVerified) { await u.getIdToken(true); start(u); } else toast('Not verified yet. Check your inbox and spam folder.', 'error'); } }, 'I have verified my email'),
      h('button', { class: 'btn secondary', onclick: () => act(resendVerification, 'Verification email sent again.') }, 'Send the email again'),
      h('button', { class: 'btn ghost', onclick: logout }, 'Log out')));
}

// A Management account on the Staff site (or the other way round): send them to the right site.
function wrongSitePage(message) {
  const toMgmt = getPortal() !== 'admin';
  return authShell(toMgmt ? 'Please use the Management site' : 'Please use the Staff site',
    h('div', { class: 'alert info' }, message),
    h('a', { class: 'btn block', href: otherSite() }, toMgmt ? 'Go to the Management site' : 'Go to the Staff site', icon('next')),
    h('button', { class: 'btn block ghost', style: { marginTop: '8px' }, onclick: () => mount(app, loginPage()) }, icon('back'), 'Back to log in'));
}

function blockedPage(message) {
  return authShell('Access not available', h('div', { class: 'alert danger' }, message), h('button', { class: 'btn block secondary', onclick: logout }, 'Log out'));
}

export function qrSvg(text) {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `-4 -4 ${n + 8} ${n + 8}`);
  svg.setAttribute('class', 'qr');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'QR code for your authenticator app');
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
  const bg = document.createElementNS(NS, 'rect');
  Object.entries({ x: -4, y: -4, width: n + 8, height: n + 8, fill: '#fff' }).forEach(([k, v]) => bg.setAttribute(k, v));
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', d);
  path.setAttribute('fill', '#0b0b0b');
  svg.append(bg, path);
  return svg;
}

function codeInput() {
  return h('input', { inputmode: 'numeric', autocomplete: 'one-time-code', pattern: '[0-9 ]{6,7}', maxlength: 7, required: true, class: 'otp', placeholder: '000000', 'aria-label': '6-digit code' });
}

// Management: enter (or set up) the 6-digit authenticator code.
async function mfaPage(setupNeeded, reason = '') {
  return authShell(setupNeeded ? 'Set up your authenticator app' : 'Enter your code',
    h('p', { class: 'muted', style: { textAlign: 'center' } }, setupNeeded
      ? 'Set this up once. After that you sign in with your password, and the code is only asked for on a new phone or computer, after 3 wrong passwords or PINs, or if a sign-in looks unusual.'
      : (reason || 'Open your authenticator app and type the 6-digit code for RichNation Global.')),
    await mfaForm(setupNeeded, restart),
    h('div', { class: 'actions small', style: { justifyContent: 'space-between', marginTop: '14px' } },
      h('a', { href: '#', onclick: (e) => { e.preventDefault(); logout(); } }, icon('back'), 'Log out'),
      setupNeeded ? null : h('span', { class: 'muted' }, 'Lost your phone? Ask management to reset it.')));
}

// The authenticator form: used on its own page and inside the staff setup popup.
async function mfaForm(setupNeeded, onSuccess) {
  const err = h('div', { class: 'alert danger hidden' });
  const code = codeInput();
  const btn = h('button', { class: 'btn block', type: 'submit' }, setupNeeded ? 'Finish setup' : 'Continue');
  let setup = null;
  let setupBox = null;
  if (setupNeeded) {
    const r = await api('POST', '/api/mfa/setup', {}, { gate: false });
    setup = r.setup;
    setupBox = h('div', null,
      h('ol', { class: 'steps' },
        h('li', null, 'Install ', h('b', null, 'Google Authenticator'), ' or ', h('b', null, 'Microsoft Authenticator'), ' on your phone (free).'),
        h('li', null, 'In the app, tap ', h('b', null, '+'), ' and scan this code:'),
      ),
      h('div', { class: 'qr-wrap' }, qrSvg(r.uri)),
      h('p', { class: 'small muted', style: { textAlign: 'center' } }, 'Cannot scan? Choose “Enter a setup key” and type:'),
      h('div', { class: 'secret' }, r.secret),
      h('p', { class: 'small', style: { textAlign: 'center' } }, h('a', { href: r.uri }, 'On this phone? Open in authenticator app')),
      h('ol', { class: 'steps', start: 3 }, h('li', null, 'Type the 6-digit code the app shows:')));
  }
  const f = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      err.classList.add('hidden');
      btn.disabled = true;
      try {
        const r = await api('POST', '/api/mfa/verify', { code: code.value, setup }, { gate: false });
        setMfaToken(r.mfa_token);
        toast(setupNeeded ? 'Authenticator app set up. Keep that phone safe.' : 'Code accepted.', 'success');
        onSuccess();
      } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); code.value = ''; code.focus(); btn.disabled = false; }
    },
  }, err, setupBox, h('label', { class: 'field' }, h('span', null, '6-digit code'), code), btn);
  return f;
}

// Security advice, shown wherever a password is chosen.
export const passwordNotice = () => h('div', { class: 'alert warn small' }, icon('shield'),
  ' Choose a new password just for this portal. Do not use a password you use anywhere else (email, bank, social media).');

// First login: replace the temporary password from HR with your own.
function passwordChangePage() {
  const err = h('div', { class: 'alert danger hidden' });
  const cur = passwordField({ autocomplete: 'current-password', required: true });
  const next = passwordField({ autocomplete: 'new-password', required: true });
  const next2 = passwordField({ autocomplete: 'new-password', required: true });
  const btn = h('button', { class: 'btn block', type: 'submit' }, 'Save my new password');
  const f = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      err.classList.add('hidden');
      try {
        if (!strongPassword(next.input.value)) throw { message: 'Use at least 10 characters with letters and numbers.' };
        if (next.input.value !== next2.input.value) throw { message: 'The two new passwords do not match.' };
        if (next.input.value === cur.input.value) throw { message: 'Your new password must be different from the temporary one.' };
        btn.disabled = true;
        await changePassword(cur.input.value, next.input.value);
        await api('POST', '/api/me/password-changed', {}, { gate: false });
        toast('Password changed.', 'success');
        restart();
      } catch (ex) { err.textContent = authError(ex); err.classList.remove('hidden'); btn.disabled = false; }
    },
  },
    err,
    h('label', { class: 'field' }, h('span', null, 'Temporary password (from HR)'), cur),
    h('label', { class: 'field' }, h('span', null, 'New password'), next, h('small', null, 'At least 10 characters, with letters and numbers. Do not share it with anyone.')),
    h('label', { class: 'field' }, h('span', null, 'Repeat new password'), next2),
    btn);
  return authShell('Change your password',
    h('div', { class: 'alert info' }, icon('key'), ' HR gave you a temporary password. Please choose your own password now.'),
    passwordNotice(),
    f,
    h('div', { class: 'actions small', style: { marginTop: '14px' } }, h('a', { href: '#', onclick: (e) => { e.preventDefault(); logout(); } }, icon('back'), 'Log out')));
}

// ---------------- layout ----------------
let sidebar, mainEl, notifBtn;

function navLink(href, ic, label, countKey) {
  const a = h('a', { href, 'data-href': href }, h('span', { class: 'ico' }, icon(ic)), label);
  if (countKey) a.append(h('span', { class: 'count hidden', 'data-count': countKey }));
  return a;
}
const sec = (t) => h('div', { class: 'nav-section' }, t);

function staffNav() {
  return [
    sec('My work'),
    navLink('#/', 'home', 'Dashboard'),
    navLink('#/reports', 'report', 'My reports'),
    navLink('#/tasks', 'tasks', 'Tasks'),
    /design|graphic/i.test(state.me.user?.position_title || '') ? navLink('#/designs', 'image', 'My designs') : null,
    navLink('#/wallet', 'wallet', 'Wallet'),
    navLink('#/revenue', 'chart', 'Revenue'),
    navLink('#/payslips', 'file', 'Payslips'),
    navLink('#/loans', 'cash', 'Advance & loans'),
    navLink('#/expenses', 'clip', 'Expense claims'),
    navLink('#/performance', 'chart', 'Performance'),
    navLink('#/kpis', 'target', 'My targets'),
    navLink('#/leave', 'leave', 'Leave & permission'),
    navLink('#/attendance', 'clock', 'Attendance'),
    navLink('#/rota', 'calendar', 'My shifts'),
    sec('Communication'),
    navLink('#/inbox', 'envelope', 'Inbox from management', 'inbox'),
    navLink('#/messages', 'message', 'Messages', 'messages'),
    navLink('#/meetings', 'video', 'Meetings'),
    navLink('#/announcements', 'megaphone', 'Announcements'), navLink('#/fun', 'sparkle', 'Did you know?'),
    navLink('#/support', 'support', 'Support'),
    navLink('#/suggestion', 'inbox', 'Suggestion box'),
    navLink('#/surveys', 'clipboard', 'Surveys'),
    navLink('#/awards', 'trophy', 'Staff of the month'),
    navLink('#/feedback', 'star', 'Leave a review'),
    sec('Company'),
    navLink('#/profile', 'user', 'My profile'),
    navLink('#/id-card', 'key', 'My ID card'),
    navLink('#/guarantors', 'users', 'My guarantors'),
    navLink('#/items', 'key', 'My company items'),
    navLink('#/job', 'clipboard', 'Job description'),
    navLink('#/training', 'book', 'Training'),
    navLink('#/policy', 'book', 'Company policy'),
    navLink('#/rules', 'scale', 'Rules'),
    navLink('#/strikes', 'alert', 'My strikes'),
    navLink('#/letters', 'mail', 'Letters'),
    navLink('#/appraisals', 'target', 'Appraisals'),
    navLink('#/settings', 'settings', 'Settings & security'),
  ];
}

function adminNav(r) {
  const any = (...roles) => roles.includes(r);
  // A staff member with extra access (for example the Accountant) sees only the pages they were given.
  const has = (k) => (state.me.access || []).includes(k);
  const only = !MGMT.includes(r);
  return [
    sec('Management'),
    navLink('#/admin', 'overview', only ? 'My work' : 'Overview'),
    only ? null : navLink('#/admin/staff', 'users', 'Staff'),
    any('super_admin', 'admin', 'hr') ? navLink('#/admin/guarantors', 'shield', 'Guarantors', 'p-guarantors') : null,
    any('super_admin', 'admin', 'hr') ? navLink('#/admin/activity', 'chart', 'Staff activity') : null,
    any('super_admin', 'admin') ? navLink('#/admin/summary', 'clipboard', 'Monthly summary') : null,
    any('super_admin', 'admin', 'supervisor') || has('reports') ? navLink('#/admin/reports', 'folder', 'Review reports', 'p-reports') : null,
    any('super_admin', 'admin', 'finance') || has('payments') || state.me.can_approve_money ? navLink('#/admin/payments', 'cash', 'Payments', 'p-payments') : null,
    state.me.can_approve_money ? [
      navLink('#/admin/main', 'lock', 'Main accounts', 'p-main'),
      navLink('#/admin/withdrawals', 'bank', 'Withdrawals', 'p-withdrawals'),
      navLink('#/admin/airtime', 'phone', 'Airtime & data'),
      navLink('#/admin/loans', 'cash', 'Advances & loans', 'p-loans'),
      navLink('#/admin/expenses', 'clip', 'Expense claims', 'p-expenses'),
    ] : null,
    any('super_admin', 'admin', 'finance') || has('accounts') ? navLink('#/admin/export', 'download', 'Accounts (Excel)') : null,
    any('super_admin') || has('investors') ? navLink('#/admin/investors', 'users', 'Investors & clients') : null,
    any('super_admin', 'admin') ? navLink('#/admin/channels', 'chart', 'Channels & company worth') : null,
    any('super_admin', 'admin', 'hr') ? navLink('#/admin/discipline', 'scale', 'Discipline', 'p-discipline') : null,
    any('super_admin', 'admin', 'hr', 'supervisor') ? navLink('#/admin/leave', 'calendar', 'Leave requests', 'p-leave') : null,
    only ? null : navLink('#/admin/attendance', 'timer', 'Attendance'),
    any('super_admin', 'admin', 'hr', 'supervisor') || has('tasks') ? navLink('#/admin/tasks', 'pin', 'Team tasks') : null,
    any('super_admin', 'admin', 'hr', 'supervisor') ? navLink('#/admin/rota', 'calendar', 'Shift rota') : null,
    only ? null : navLink('#/admin/performance', 'trophy', 'Performance'),
    any('super_admin', 'admin', 'hr') ? navLink('#/admin/awards', 'star', 'Staff of the month') : null,
    any('super_admin', 'admin', 'hr', 'supervisor') ? navLink('#/admin/kpis', 'target', 'Targets (KPIs)') : null,
    any('super_admin', 'admin', 'supervisor') ? navLink('#/admin/appraisals', 'target', 'Appraisals') : null,
    any('super_admin', 'admin', 'hr') ? [
      navLink('#/admin/messages', 'send', 'Send message'),
      navLink('#/admin/announce', 'megaphone', 'Announce'),
      navLink('#/admin/policy', 'book', 'Policy & acceptance'),
      navLink('#/admin/training', 'book', 'Training'),
      navLink('#/admin/surveys', 'clipboard', 'Staff surveys'),
      navLink('#/admin/items', 'key', 'Company items'),
      navLink('#/admin/exits', 'logout', 'Leaving the company'),
      navLink('#/admin/departments', 'building', 'Departments & jobs'),
    ] : null,
    any('super_admin', 'admin', 'hr', 'finance') ? navLink('#/admin/tickets', 'support', 'Support tickets', 'p-tickets') : null,
    any('super_admin', 'admin') ? navLink('#/admin/designs', 'image', 'Design approvals', 'p-designs') : null,
    any('super_admin', 'admin', 'hr') ? navLink('#/admin/word', 'book', 'Daily Word & Greetings') : null,
    any('super_admin', 'admin', 'hr') ? navLink('#/admin/fun', 'sparkle', 'Did You Know? & Fun cards') : null,
    r === 'super_admin' ? navLink('#/admin/chats', 'eye', 'Chat monitor') : null,
    any('super_admin', 'admin') ? [navLink('#/admin/suggestions', 'inbox', 'Suggestion box', 'p-suggestions'), navLink('#/admin/audit', 'lock', 'Audit log')] : null,
    any('super_admin', 'admin', 'hr', 'finance') ? navLink('#/admin/feedback', 'star', 'Staff reviews') : null,
    any('super_admin', 'admin', 'finance', 'hr') ? navLink('#/admin/fx', 'swap', 'Currencies & salaries') : null,
    any('super_admin', 'admin') ? navLink('#/admin/look', 'sparkle', 'Look & animations') : null,
    r === 'super_admin' ? navLink('#/admin/settings', 'tools', 'System settings') : null,
    sec('Communication'),
    navLink('#/inbox', 'envelope', 'My inbox', 'inbox'),
    navLink('#/messages', 'message', 'Messages', 'messages'),
    navLink('#/meetings', 'video', 'Meetings'),
    navLink('#/announcements', 'megaphone', 'Announcements'),
    sec('My account'),
    navLink('#/attendance', 'clock', 'Clock in & attendance'),
    navLink('#/wallet', 'wallet', 'My wallet'),
    navLink('#/expenses', 'clip', 'My expense claims'),
    navLink('#/training', 'book', 'My training'),
    navLink('#/leave', 'leave', 'My leave'),
    navLink('#/letters', 'file', 'My letters'),
    navLink('#/profile', 'user', 'My profile'),
    navLink('#/settings', 'settings', 'Settings & security'),
  ];
}

function buildNav() {
  return h('nav', { class: 'nav' }, getView() === 'admin' ? adminNav(state.me.user.role) : staffNav());
}

function layout() {
  const u = state.me.user;
  const view = getView();
  sidebar = h('aside', { class: 'sidebar' }, buildNav());
  mainEl = h('main', { id: 'main', tabindex: '-1' });
  notifBtn = h('button', { class: 'icon-btn', 'aria-label': 'Notifications', onclick: toggleNotifications }, icon('bell'), h('span', { class: 'badge-dot hidden' }));
  const themeBtn = h('button', { class: 'icon-btn', 'aria-label': 'Switch dark / light mode', title: 'Dark / light mode', onclick: toggleTheme }, icon(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon'));
  const avatar = h('a', { href: '#/profile', class: 'avatar', title: u.full_name, style: { width: '34px', height: '34px' } }, initials(u.full_name));
  if (u.photo_file_id) fileUrl(u.photo_file_id).then((src) => avatar.replaceChildren(h('img', { src, alt: '' }))).catch(() => {});
  const top = h('header', { class: 'topbar' },
    h('button', { class: 'icon-btn menu-toggle', 'aria-label': 'Menu', 'aria-expanded': 'false', onclick: (e) => { e.stopPropagation(); setMenu(!sidebar.classList.contains('open')); } }, icon('menu'), h('span', { class: 'badge-dot hidden', 'data-count': 'menu-total' })),
    h('a', { href: view === 'admin' ? '#/admin' : '#/', class: 'brand' },
      brandLogo({ on: 'dark', cls: 'brand-logo', width: 90 }),
      h('span', { class: 'brand-label' + (view === 'admin' ? ' mgmt' : '') }, view === 'admin' ? 'Management' : 'Staff Portal')),
    h('div', { class: 'spacer' }),
    h('span', { class: 'small role-label' }, ROLE_LABEL[u.role]),
    themeBtn, notifBtn, avatar,
    h('button', { class: 'icon-btn', 'aria-label': 'Log out', title: 'Log out', onclick: logout }, icon('logout')));
  const backdrop = h('div', { class: 'menu-backdrop', 'aria-hidden': 'true', onclick: () => setMenu(false) });
  mount(app, h('div', { class: 'route-progress', 'aria-hidden': 'true' }), top, h('div', { class: 'layout' }, sidebar, backdrop, mainEl), assistantWidget());
  refreshInboxCount();
  sidebar.addEventListener('click', (e) => e.target.closest('a') && setMenu(false));
}

// The phone menu and the notifications list close when you tap anywhere else, or press Escape.
function setMenu(open) {
  if (!sidebar) return;
  sidebar.classList.toggle('open', open);
  document.body.classList.toggle('menu-open', open);
  document.querySelector('.menu-toggle')?.setAttribute('aria-expanded', String(open));
}
function closePanel() { panel?.remove(); panel = null; }
document.addEventListener('pointerdown', (e) => {
  if (sidebar?.classList.contains('open') && !sidebar.contains(e.target) && !e.target.closest('.menu-toggle')) setMenu(false);
  if (panel && !panel.contains(e.target) && !notifBtn?.contains(e.target)) closePanel();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { setMenu(false); closePanel(); } });
window.addEventListener('hashchange', () => setMenu(false));

function toggleTheme(e) {
  const dark = document.documentElement.dataset.theme !== 'dark';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  localStorage.setItem('rng-theme', dark ? 'dark' : 'light');
  e.currentTarget.replaceChildren(icon(dark ? 'sun' : 'moon'));
}

// ---------------- notifications ----------------
let panel = null;
async function toggleNotifications() {
  if (panel) { closePanel(); return; }
  panel = h('div', { class: 'notif-panel' }, spinner());
  document.querySelector('.topbar').append(panel);
  const r = await act(() => get('/api/notifications'));
  if (!r || !panel) return;
  panel.replaceChildren(
    h('div', { class: 'card-head', style: { padding: '10px 14px', margin: 0, borderBottom: '1px solid var(--border)' } }, h('strong', null, 'Notifications')),
    h('div', { class: 'notif-list' }, r.items.length ? r.items.map((n) => h('button', { type: 'button', class: 'n' + (n.is_read ? '' : ' unread'), onclick: () => { if (n.link) location.hash = n.link; closePanel(); } },
      h('div', { class: 'n-title' }, n.title), n.body ? h('div', { class: 'n-body' }, n.body) : null, h('div', { class: 'n-time' }, timeAgo(n.created_at))))
      : h('div', { class: 'empty' }, 'No notifications yet.')));
  await post('/api/notifications/read').catch(() => {});
  setCounts({ notifications: 0 });
}

export function setCounts(c) {
  Object.assign(state.unread, c);
  const dot = notifBtn?.querySelector('.badge-dot');
  if (dot) { dot.textContent = state.unread.notifications > 99 ? '99+' : state.unread.notifications; dot.classList.toggle('hidden', !state.unread.notifications); }
  document.querySelectorAll('[data-count="messages"]').forEach((el) => { el.textContent = state.unread.messages; el.classList.toggle('hidden', !state.unread.messages); });
  showTotals();
}

// Things waiting for Management (reports to review, payments, leave, designs and more): a number beside each menu item,
// the total on the phone's menu button, and on the app icon where the phone supports it.
let pending = { counts: {}, total: 0 };
const numText = (n) => (n > 99 ? '99+' : String(n));
function showTotals() {
  for (const [k, n] of Object.entries(pending.counts)) {
    document.querySelectorAll(`[data-count="p-${k}"]`).forEach((el) => { el.textContent = numText(n); el.classList.toggle('hidden', !n); el.title = `${n} waiting for you`; });
  }
  const total = pending.total + (state.unread.messages || 0) + (state.unread.inbox || 0);
  document.querySelectorAll('[data-count="menu-total"]').forEach((el) => { el.textContent = numText(total); el.classList.toggle('hidden', !total); });
  const icon = total + (state.unread.notifications || 0);
  try { if (navigator.setAppBadge) (icon ? navigator.setAppBadge(icon) : navigator.clearAppBadge()).catch(() => {}); } catch { /* not supported */ }
}
let pendingTimer = null;
export function refreshPending() {
  clearTimeout(pendingTimer);
  pendingTimer = setTimeout(async () => {
    if (getView() !== 'admin') return showTotals();
    const r = await get('/api/admin/pending').catch(() => null);
    if (r?.counts) { pending = r; showTotals(); }
  }, 400);
}

async function refreshCounts() {
  const r = await get('/api/unread').catch(() => null);
  if (r) setCounts(r);
}

// ---------------- meetings: "in progress" banner and the "Join now" popup ----------------
const meetSlot = h('div', { class: 'meet-slot hidden' });
let meetAt = 0;
function refreshMeetBanner(force = false) {
  if (!state.me || (!force && Date.now() - meetAt < 20000)) return;
  meetAt = Date.now();
  meetingBanner(meetSlot).then((ok) => { if (ok === false) meetAt = 0; }).catch(() => { meetAt = 0; });
}
function joinPopup(d) {
  if (location.hash.startsWith(d.link)) return;
  const m = modal(d.title, h('div', null,
    h('p', null, d.body || 'The meeting has started.'),
    h('div', { class: 'actions' },
      h('a', { class: 'btn shine', href: d.link, onclick: () => m.close() }, icon('video'), 'Join meeting'),
      h('button', { class: 'btn secondary', onclick: () => m.close() }, 'Later'))));
}

// ---------------- router ----------------
const routes = [['/guarantors', () => guarantorsPage()], ['/admin/guarantors', adminGuarantorsPage], ...chatRoutes, ...activityRoutes, ...lookRoutes, ...fxRoutes, ...staffRoutes, ...monitorRoutes, ...investorRoutes, ...designRoutes, ...meetingRoutes, ...channelRoutes, ...airtimeRoutes, ...wordRoutes, ...funRoutes, ...adminRoutes, ...commsRoutes].map(([path, fn]) => {
  const keys = [];
  const re = new RegExp('^' + path.replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '$');
  return { re, keys, fn };
});

let lastPath = '';
async function route() {
  if (!state.me) return;
  const raw = location.hash.slice(1) || '/';
  const [path, qs] = raw.split('?');
  if (path === '/' && getView() === 'admin') { location.replace('#/admin'); return; }
  // Each site shows only its own pages.
  const MGMT_PAGES = ['/admin', '/messages', '/inbox', '/announcements', '/profile', '/settings', '/policy', '/wallet', '/leave', '/attendance', '/letters', '/meetings'];
  if (getView() === 'staff' && path.startsWith('/admin')) { location.replace('#/'); return; }
  if (getView() === 'admin' && !MGMT_PAGES.some((p) => path === p || path.startsWith(p + '/'))) { location.replace('#/admin'); return; }
  const query = new URLSearchParams(qs || '');
  if (!mainEl) layout();
  refreshPending();
  sidebar.querySelectorAll('a[data-href]').forEach((a) => {
    const href = a.dataset.href.slice(1);
    a.classList.toggle('active', href === path || (href !== '/' && href !== '/admin' && path.startsWith(href + '/')));
  });
  for (const r of routes) {
    const m = path.match(r.re);
    if (!m) continue;
    const params = {};
    r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
    const target = mainEl;
    const stale = () => target !== mainEl || !target.isConnected || (location.hash.slice(1) || '/').split('?')[0] !== raw.split('?')[0];
    // Moving between chats keeps the Messages page on screen (no blank loading screen) until the next chat is ready.
    const inChat = path.startsWith('/messages') && lastPath.startsWith('/messages');
    lastPath = path;
    if (!inChat) mount(target, spinner());
    document.body.classList.add('loading');
    try {
      const node = await r.fn({ params, query, state });
      if (node && !stale()) { if (!inChat) node.classList?.add('page-enter'); mount(target, node); if (!inChat) { target.prepend(meetSlot); refreshMeetBanner(); } }
    } catch (e) {
      if (stale()) return;
      mount(target, h('div', { class: 'card' }, h('h2', null, 'Could not load this page'), h('p', { class: 'muted' }, e.message || String(e)), h('button', { class: 'btn secondary', onclick: route }, 'Try again')));
    }
    finally { if (!stale()) document.body.classList.remove('loading'); }
    if (!inChat) window.scrollTo(0, 0);
    return;
  }
  mount(mainEl, h('div', { class: 'card empty' }, 'Page not found. ', h('a', { href: '#/' }, 'Go to dashboard')));
}
export const rerender = route;

// ---------------- idle logout ----------------
function idleWatch() {
  // Signed out after a few minutes without use (10 unless Management changes it), also when the app was
  // closed or in the background. The server checks the same rule, so this only makes it happen sooner.
  const mins = Number(state.me?.settings?.idle_logout_minutes) || 10;
  const bump = () => localStorage.setItem('rng-last-active', String(Date.now()));
  bump();
  let t = 0;
  const throttled = () => { if (Date.now() - t > 5000) { t = Date.now(); bump(); } };
  ['click', 'keydown', 'mousemove', 'touchstart', 'scroll'].forEach((ev) => addEventListener(ev, throttled, { passive: true }));
  const check = () => {
    const last = Number(localStorage.getItem('rng-last-active')) || Date.now();
    if (Date.now() - last > mins * 60000) {
      sessionStorage.setItem('rng-logout-msg', `You were signed out after ${mins} minutes without using the portal. Please enter your password again.`);
      logout();
    }
  };
  setInterval(check, 20000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); else bump(); });
}

// ---------------- assistant widget ----------------
const logoMark = (cls = '', on = 'auto') => brandLogo({ on, cls: 'logo-mark ' + cls, alt: '', width: 64 });

function assistantWidget() {
  const history = [];
  const body = h('div', { class: 'body' });
  const input = h('textarea', { placeholder: 'Ask about your work, the business or the portal…', rows: 1, 'aria-label': 'Your question' });
  const addMsg = (role, text) => {
    const bubble = h('div', { class: 'msg' + (role === 'user' ? ' me' : '') }, text);
    body.append(role === 'user' ? bubble : h('div', { class: 'bot-row' }, logoMark('sm'), bubble));
    body.scrollTop = body.scrollHeight;
  };
  const ask = async (text) => {
    if (!text.trim()) return;
    addMsg('user', text);
    input.value = '';
    const typing = h('div', { class: 'bot-row' }, logoMark('sm'), h('div', { class: 'msg typing' }, h('i'), h('i'), h('i')));
    body.append(typing);
    body.scrollTop = body.scrollHeight;
    const r = await api('POST', '/api/assistant', { message: text, history }).catch((e) => ({ reply: e.message }));
    typing.remove();
    addMsg('assistant', r.reply);
    history.push({ role: 'user', content: text }, { role: 'assistant', content: r.reply });
    if (history.length > 12) history.splice(0, 2);
  };
  const close = () => { box.classList.remove('open'); fab.classList.remove('active'); };
  const box = h('div', { class: 'assistant', role: 'dialog', 'aria-label': 'RichNation assistant' },
    h('header', null,
      h('div', { class: 'who' }, h('span', { class: 'assistant-logo' }, logoMark('head', 'dark')),
        h('div', null, h('strong', null, 'RichNation Assistant'), h('div', { class: 'online' }, h('i'), 'Online · work & business help'))),
      h('button', { class: 'icon-btn', 'aria-label': 'Close', onclick: close }, icon('x'))),
    body,
    h('form', { class: 'chat-input', onsubmit: (e) => { e.preventDefault(); ask(input.value); } }, input, h('button', { class: 'btn', type: 'submit', 'aria-label': 'Send' }, icon('send'))));
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(input.value); } });
  addMsg('assistant', `Hello ${state.me.user.full_name.split(' ')[0]}! I am the RichNation assistant. Ask me about your work, how to improve it, the business, or how to use the portal.`);
  body.append(h('div', { class: 'chips' }, ['How can I improve my work?', 'Help me plan my day', 'Any messages from management?', 'How do I submit my daily report?', 'How do I withdraw?'].map((q) => h('button', { type: 'button', onclick: () => ask(q) }, q))));
  const fab = h('button', { class: 'fab', 'aria-label': 'Open assistant', title: 'Need help? Ask the RichNation assistant', onclick: () => {
    const open = !box.classList.contains('open');
    box.classList.toggle('open', open); fab.classList.toggle('active', open);
    if (open) setTimeout(() => input.focus(), 150);
  } }, h('span', { class: 'pulse' }), logoMark('fab-logo', 'dark'), h('span', { class: 'fab-label' }, 'Ask'));
  return [box, fab];
}

// Small "ripple" when a button is pressed.
function ripples() {
  addEventListener('pointerdown', (e) => {
    const b = e.target.closest?.('.btn, .icon-btn, .nav a, .portal-switch button');
    if (!b || motionOff() || !getLook().ripple) return;
    const r = b.getBoundingClientRect();
    const size = Math.max(r.width, r.height) * 1.6;
    const dot = h('span', { class: 'ripple', style: { width: size + 'px', height: size + 'px', left: e.clientX - r.left - size / 2 + 'px', top: e.clientY - r.top - size / 2 + 'px' } });
    b.append(dot);
    setTimeout(() => dot.remove(), 650);
  }, { passive: true });
}

// ---------------- start ----------------
let started = false;
let currentUser = null;
const restart = () => start(currentUser);

// ---------------- opening animation ----------------
let splashGone = false;
function hideSplash() {
  if (splashGone) return;
  splashGone = true;
  const el = document.getElementById('splash');
  if (!el) return;
  keepSplashCopy(el);
  const wait = document.documentElement.classList.contains('splash-seen') ? 0 : Math.max(0, splashMs() - performance.now());
  try { sessionStorage.setItem('rng-splash', '1'); } catch {}
  const go = () => { el.classList.add('out'); setTimeout(() => el.remove(), 700); };
  el.addEventListener('click', go, { once: true });
  setTimeout(go, wait);
}

async function start(user) {
  currentUser = user;
  if (!user || state.me) hideSplash();
  if (!user) {
    state.me = null; mainEl = null;
    const msg = sessionStorage.getItem('rng-logout-msg'); sessionStorage.removeItem('rng-logout-msg');
    mount(app, loginPage('login', msg || '')); return;
  }
  mount(app, h('div', { class: 'auth-wrap' }, spinner()));
  try {
    state.me = await api('POST', '/api/session', {}, { gate: false });
  } catch (e) {
    state.me = null; mainEl = null;
    if (e.code === 'wrong_portal') { await logout(false); hideSplash(); mount(app, wrongSitePage(e.message)); return; }
    if (e.code === 'email_unverified') { mount(app, verifyPage(user.email)); return; }
    hideSplash();
    if (await showGate(e.code, e.message)) return;
    mount(app, blockedPage(e.message));
    return;
  }
  hideSplash();
  setFx(state.me.fx);
  applyChatLook();
  // Management: the installed app with notifications switched on, before anything else.
  // Staff: the dashboard opens first; after 5 seconds a popup asks for the app, notifications and the authenticator.
  const staffSite = getPortal() === 'staff';
  if (!staffSite) await appGate({ me: state.me, show: (node) => mount(app, node), onLogout: logout });
  syncPassword();
  mainEl = null;
  layout();
  const welcome = !!sessionStorage.getItem('rng-welcome');
  if (welcome) { sessionStorage.removeItem('rng-welcome'); welcomeBurst(state.me.user.full_name.split(' ')[0]); }
  if (staffSite) {
    if (setupNeeded(state.me)) { setupAt = Date.now() + SETUP_DELAY_MS; setTimeout(openSetup, SETUP_DELAY_MS); }
    else refreshPush(state.me);
  }
  if (fxState().mustChoose && state.me.user.role === 'staff') {
    // Ask for the currency first; show any new messages once it is answered.
    setTimeout(askCurrencyIfNeeded, welcome ? 2200 : 700);
    const later = () => (document.querySelector('.cur-ask') || fxState().mustChoose ? setTimeout(later, 1000) : inboxPopup());
    setTimeout(later, welcome ? 3400 : 1900);
  } else setTimeout(inboxPopup, welcome ? 2400 : 900);
  if (!started) {
    started = true;
    addEventListener('hashchange', route);
    idleWatch();
    ripples();
    const fromManagement = (link) => typeof link === 'string' && link.startsWith('#/inbox/');
    // The same alert can arrive twice (live connection and phone push): show it once.
    const seen = new Map();
    const once = (title) => { const t = Date.now(); if (t - (seen.get(title) || 0) < 8000) return false; seen.set(title, t); return true; };
    const meetingStart = (link) => typeof link === 'string' && /^#\/meetings\/\d+\/room$/.test(link);
    const alertFor = (d) => { if (meetingStart(d.link)) { joinPopup(d); refreshMeetBanner(true); } else if (fromManagement(d.link)) inboxPopup(); else toast(d.title, 'info'); if (/^Meeting/.test(d.title || '')) refreshMeetBanner(true); };
    setSwHandler((d) => { if (!once(d.title)) return; alertFor(d); });
    onLive((d) => {
      if (d.type === 'notification') {
        setCounts({ notifications: state.unread.notifications + 1 });
        if (!once(d.title)) return;
        alertFor(d);
      }
      if (d.type === 'message' && d.message.sender_id !== state.me.user.id && !location.hash.startsWith('#/messages')) setCounts({ messages: state.unread.messages + 1 });
      if (d.type === 'notification') refreshPending();
    });
    setInterval(refreshCounts, 120000);
    setInterval(refreshPending, 60000);
    setInterval(() => refreshMeetBanner(), 60000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { refreshCounts(); refreshPending(); } });
  }
  connectLive();
  refreshCounts();
  refreshPending();
  route();
  heartbeat();
}

// Quietly tells the server the portal is open (about once a minute while on screen, and on each page change).
let beatTimer = null;
function heartbeat() {
  const send = (route = '') => {
    if (!state.me || document.visibilityState !== 'visible') return;
    api('POST', '/api/presence/ping', { route, app: matchMedia('(display-mode: standalone)').matches || navigator.standalone === true }, { gate: false }).catch(() => {});
  };
  if (beatTimer) return send(location.hash || '#/');
  beatTimer = setInterval(() => send(), 60000);
  addEventListener('hashchange', () => send(location.hash || '#/'));
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && send(location.hash || '#/'));
  send(location.hash || '#/');
}

// Screens that must be completed before the portal opens. Returns true when one was shown.
let gateShowing = false;
// Staff setup popup (install, notifications, authenticator). Opens 5 seconds after the dashboard,
// or straight away if they try to do anything else first.
const SETUP_DELAY_MS = 5000;
let setupAt = 0; // when the popup is due; a refused request before then waits for it
function openSetup() {
  if (!state.me) return;
  setupPopup({ me: state.me, mfaForm: (done) => mfaForm(true, done), onLogout: logout, onDone: () => { state.me = null; restart(); } });
}

async function showGate(code, message = '') {
  if (code === 'mfa_setup_required' && getPortal() === 'staff' && state.me && mainEl) { setTimeout(openSetup, Math.max(0, setupAt - Date.now())); return true; }
  if (code === 'guarantor_locked') {
    mainEl = null;
    mount(app, authShell('Account paused', h('div', { class: 'alert danger' }, message),
      h('p', { class: 'muted small', style: { textAlign: 'center' } }, 'Once management reactivates your account, log in again and complete My guarantors straight away.'),
      h('button', { class: 'btn block secondary', onclick: logout }, 'Log out')));
    return true;
  }
  if (gateShowing && code !== 'policy_required') return true;
  try {
    gateShowing = true;
    mainEl = null;
    if (code === 'mfa_required' || code === 'mfa_setup_required') { mount(app, await mfaPage(code === 'mfa_setup_required', message)); return true; }
    if (code === 'password_change_required') { mount(app, passwordChangePage()); return true; }
    if (code === 'profile_required') {
      mount(app, h('div', { class: 'auth-wrap profile-gate' }, h('div', { class: 'profile-gate-inner' },
        brandLogo({ width: 130, on: 'dark' }),
        // Only the profile blocks the portal; guarantors can be done later (Management send reminders).
        await profileForm({ first: true, onDone: () => { state.me = null; restart(); } }),
        h('p', { class: 'small', style: { textAlign: 'center' } }, h('a', { href: '#', onclick: (e) => { e.preventDefault(); logout(); } }, 'Log out')))));
      return true;
    }
    if (code === 'policy_required') {
      const me = await api('GET', '/api/me', undefined, { gate: false });
      state.me = me;
      mount(app, await policyGate(() => { state.me = null; restart(); }));
      return true;
    }
    return false;
  } catch (e) {
    mount(app, blockedPage(e.message));
    return true;
  } finally {
    gateShowing = false;
  }
}

loadLook();
setGateHandler((code, message) => showGate(code, message));
setBeforeLogout(unsubscribePush);
registerServiceWorker();
watchForUpdates();
// Back online: refresh the page's information, unless the person is typing or has a pop-up open.
initNetStatus(() => {
  const busy = document.querySelector('.modal-back') || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
  if (!busy && document.querySelector('.topbar')) { try { rerender(); } catch { /* ignore */ } }
});
initAuth((user) => start(user)).catch((e) => { hideSplash(); mount(app, blockedPage('Could not start the login service: ' + e.message)); });
