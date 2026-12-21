// App shell: login flow, layout, menu, router, notifications, idle logout, assistant.
import { CONFIG } from './config.js';
import { h, mount, toast, modal, spinner, initials, ROLE_LABEL, timeAgo } from './ui.js';
import {
  initAuth, login, activate, logout, resetPassword, resendVerification, reloadUser, authError, strongPassword,
  api, get, post, act, setPolicyHandler, connectLive, onLive, DEV_MODE, fileUrl,
} from './api.js';
import { staffRoutes, policyGate } from './pages-staff.js';
import { adminRoutes } from './pages-admin.js';

export const state = { me: null, unread: { messages: 0, notifications: 0 } };
const app = document.getElementById('app');
const MGMT = ['super_admin', 'admin', 'hr', 'finance', 'supervisor'];
export const isMgmt = () => MGMT.includes(state.me?.user?.role);
export const hasRole = (...roles) => roles.includes(state.me?.user?.role);

// ---------------- login screens ----------------
function authShell(title, ...content) {
  return h('div', { class: 'auth-wrap' },
    h('div', { class: 'auth-card' },
      h('div', { class: 'brand' }, h('img', { src: '/img/logo.svg', alt: '' }), h('span', null, 'Rich', h('b', null, 'Nation'), h('small', null, 'Global Limited · Staff Portal'))),
      h('h1', null, title),
      content,
      DEV_MODE ? h('div', { class: 'alert warn small', style: { marginTop: '14px' } }, 'Local test mode: Firebase is not connected. Any email logs in; the server decides who is staff.') : null));
}

function loginPage(mode = 'login') {
  const err = h('div', { class: 'alert danger hidden' });
  const info = h('div', { class: 'alert success hidden' });
  const show = (el, msg) => { el.textContent = msg; el.classList.remove('hidden'); };
  const email = h('input', { type: 'email', autocomplete: 'username', required: true, placeholder: 'you@company.com' });
  const pass = h('input', { type: 'password', autocomplete: mode === 'activate' ? 'new-password' : 'current-password', required: true });
  const pass2 = h('input', { type: 'password', autocomplete: 'new-password' });
  const btn = h('button', { class: 'btn block', type: 'submit' }, mode === 'login' ? 'Log in' : mode === 'activate' ? 'Activate my account' : 'Send reset link');

  const f = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      err.classList.add('hidden'); info.classList.add('hidden');
      btn.disabled = true;
      try {
        if (mode === 'login') await login(email.value.trim(), pass.value);
        else if (mode === 'activate') {
          if (!strongPassword(pass.value)) throw { message: 'Use at least 10 characters with letters and numbers.' };
          if (pass.value !== pass2.value) throw { message: 'The two passwords do not match.' };
          await activate(email.value.trim(), pass.value);
          show(info, 'Account created. We sent a verification link to your email. Open it, then come back and log in.');
        } else {
          await resetPassword(email.value.trim());
          show(info, 'If this email is registered, a password reset link has been sent.');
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
  if (mode === 'reset') pass.required = false;

  const links = h('div', { class: 'actions small', style: { justifyContent: 'space-between', marginTop: '14px' } },
    mode !== 'login' ? h('a', { href: '#', onclick: (e) => { e.preventDefault(); mount(app, loginPage('login')); } }, '← Back to log in') : h('a', { href: '#', onclick: (e) => { e.preventDefault(); mount(app, loginPage('reset')); } }, 'Forgot password?'),
    mode === 'login' ? h('a', { href: '#', onclick: (e) => { e.preventDefault(); mount(app, loginPage('activate')); } }, 'First time? Activate account') : null);

  const sub = { login: 'Log in with your work email.', activate: 'HR has invited you. Use the same email HR registered.', reset: 'We will email you a reset link.' }[mode];
  return authShell(mode === 'login' ? 'Welcome back' : mode === 'activate' ? 'Activate your account' : 'Reset password', h('p', { class: 'muted', style: { textAlign: 'center' } }, sub), f, links);
}

function verifyPage(user) {
  return authShell('Verify your email',
    h('p', null, `We sent a verification link to ${user.email}. Open it, then press the button below.`),
    h('div', { class: 'actions', style: { flexDirection: 'column', alignItems: 'stretch' } },
      h('button', { class: 'btn', onclick: async () => { const u = await reloadUser(); if (u?.emailVerified) { await u.getIdToken(true); start(u); } else toast('Not verified yet. Check your inbox and spam folder.', 'error'); } }, 'I have verified my email'),
      h('button', { class: 'btn secondary', onclick: () => act(resendVerification, 'Verification email sent again.') }, 'Send the email again'),
      h('button', { class: 'btn ghost', onclick: logout }, 'Log out')));
}

function blockedPage(message) {
  return authShell('Access not available', h('div', { class: 'alert danger' }, message), h('button', { class: 'btn block secondary', onclick: logout }, 'Log out'));
}

// ---------------- layout ----------------
let sidebar, mainEl, notifBtn, msgCount;

function navLink(href, icon, label, countKey) {
  const a = h('a', { href, 'data-href': href }, h('span', { class: 'ico', 'aria-hidden': 'true' }, icon), label);
  if (countKey) a.append(h('span', { class: 'count hidden', 'data-count': countKey }));
  return a;
}

function buildNav() {
  const r = state.me.user.role;
  const nav = h('nav', { class: 'nav' },
    h('div', { class: 'nav-section' }, 'My work'),
    navLink('#/', '🏠', 'Dashboard'),
    navLink('#/reports', '📝', 'My reports'),
    navLink('#/tasks', '✅', 'Tasks'),
    navLink('#/wallet', '💰', 'Wallet'),
    navLink('#/performance', '📈', 'Performance'),
    navLink('#/leave', '🌴', 'Leave & permission'),
    navLink('#/attendance', '⏰', 'Attendance'),
    h('div', { class: 'nav-section' }, 'Communication'),
    navLink('#/messages', '💬', 'Messages', 'messages'),
    navLink('#/announcements', '📣', 'Announcements'),
    navLink('#/support', '🛟', 'Support'),
    navLink('#/suggestion', '📮', 'Suggestion box'),
    navLink('#/feedback', '⭐', 'Leave a review'),
    h('div', { class: 'nav-section' }, 'Company'),
    navLink('#/profile', '👤', 'My profile'),
    navLink('#/job', '📋', 'Job description'),
    navLink('#/policy', '📘', 'Company policy'),
    navLink('#/rules', '⚖️', 'Rules'),
    navLink('#/strikes', '⚠️', 'My strikes'),
    navLink('#/letters', '✉️', 'Letters'),
    navLink('#/appraisals', '🎯', 'Appraisals'),
    navLink('#/settings', '⚙️', 'Settings & security'));
  if (MGMT.includes(r)) {
    nav.append(h('div', { class: 'nav-section' }, 'Management'));
    nav.append(navLink('#/admin', '📊', 'Overview'));
    if (['super_admin', 'admin', 'hr', 'finance', 'supervisor'].includes(r)) nav.append(navLink('#/admin/staff', '👥', 'Staff'));
    if (['super_admin', 'admin', 'supervisor'].includes(r)) nav.append(navLink('#/admin/reports', '🗂️', 'Review reports'));
    if (['super_admin', 'admin', 'finance'].includes(r)) nav.append(navLink('#/admin/payments', '💵', 'Payments'));
    if (['super_admin', 'finance'].includes(r)) nav.append(navLink('#/admin/withdrawals', '🏦', 'Withdrawals'));
    if (['super_admin', 'admin', 'hr'].includes(r)) nav.append(navLink('#/admin/discipline', '⚖️', 'Discipline'));
    if (['super_admin', 'admin', 'hr', 'supervisor'].includes(r)) nav.append(navLink('#/admin/leave', '🗓️', 'Leave requests'));
    nav.append(navLink('#/admin/attendance', '⏱️', 'Attendance'));
    if (['super_admin', 'admin', 'hr', 'supervisor'].includes(r)) nav.append(navLink('#/admin/tasks', '📌', 'Team tasks'));
    nav.append(navLink('#/admin/performance', '🏆', 'Performance'));
    if (['super_admin', 'admin', 'supervisor'].includes(r)) nav.append(navLink('#/admin/appraisals', '🎯', 'Appraisals'));
    if (['super_admin', 'admin', 'hr'].includes(r)) {
      nav.append(navLink('#/admin/announce', '📣', 'Announce'));
      nav.append(navLink('#/admin/policy', '📘', 'Policy & acceptance'));
      nav.append(navLink('#/admin/departments', '🏢', 'Departments & jobs'));
    }
    if (['super_admin', 'admin', 'hr', 'finance'].includes(r)) nav.append(navLink('#/admin/tickets', '🛟', 'Support tickets'));
    if (['super_admin', 'admin'].includes(r)) {
      nav.append(navLink('#/admin/suggestions', '📮', 'Suggestions'));
      nav.append(navLink('#/admin/audit', '🔒', 'Audit log'));
    }
    if (['super_admin', 'admin', 'hr', 'finance'].includes(r)) nav.append(navLink('#/admin/feedback', '⭐', 'Staff reviews'));
    if (r === 'super_admin') nav.append(navLink('#/admin/settings', '🛠️', 'System settings'));
  }
  return nav;
}

function layout() {
  const u = state.me.user;
  sidebar = h('aside', { class: 'sidebar' }, buildNav());
  mainEl = h('main', { id: 'main', tabindex: '-1' });
  notifBtn = h('button', { class: 'icon-btn', 'aria-label': 'Notifications', onclick: toggleNotifications }, '🔔', h('span', { class: 'badge-dot hidden' }));
  const themeBtn = h('button', { class: 'icon-btn', 'aria-label': 'Switch dark / light mode', title: 'Dark / light mode', onclick: toggleTheme }, document.documentElement.dataset.theme === 'dark' ? '☀️' : '🌙');
  const avatar = h('a', { href: '#/profile', class: 'avatar', title: u.full_name, style: { width: '34px', height: '34px' } }, initials(u.full_name));
  if (u.photo_file_id) fileUrl(u.photo_file_id).then((src) => avatar.replaceChildren(h('img', { src, alt: '' }))).catch(() => {});
  const top = h('header', { class: 'topbar' },
    h('button', { class: 'icon-btn menu-toggle', 'aria-label': 'Menu', onclick: () => sidebar.classList.toggle('open') }, '☰'),
    h('a', { href: '#/', class: 'brand' }, h('img', { src: '/img/logo.svg', alt: '' }), h('span', null, 'Rich', h('b', null, 'Nation'), h('small', null, 'Staff Portal'))),
    h('div', { class: 'spacer' }),
    h('span', { class: 'small', style: { color: '#bbb', marginRight: '6px' } }, ROLE_LABEL[u.role]),
    themeBtn, notifBtn, avatar,
    h('button', { class: 'icon-btn', 'aria-label': 'Log out', title: 'Log out', onclick: logout }, '⎋'));
  mount(app, top, h('div', { class: 'layout' }, sidebar, mainEl), assistantWidget());
  sidebar.addEventListener('click', (e) => e.target.closest('a') && sidebar.classList.remove('open'));
}

function toggleTheme(e) {
  const dark = document.documentElement.dataset.theme !== 'dark';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  localStorage.setItem('rng-theme', dark ? 'dark' : 'light');
  e.currentTarget.textContent = dark ? '☀️' : '🌙';
}

// ---------------- notifications ----------------
let panel = null;
async function toggleNotifications() {
  if (panel) { panel.remove(); panel = null; return; }
  panel = h('div', { class: 'notif-panel' }, spinner());
  document.querySelector('.topbar').append(panel);
  const r = await act(() => get('/api/notifications'));
  if (!r || !panel) return;
  panel.replaceChildren(
    h('div', { class: 'card-head', style: { padding: '10px 14px', margin: 0, borderBottom: '1px solid var(--border)' } }, h('strong', null, 'Notifications')),
    r.items.length ? r.items.map((n) => h('div', { class: 'n' + (n.is_read ? '' : ' unread'), onclick: () => { if (n.link) location.hash = n.link; panel?.remove(); panel = null; } },
      h('div', { style: { fontWeight: 600 } }, n.title), n.body ? h('div', { class: 'small muted' }, n.body) : null, h('div', { class: 'small muted' }, timeAgo(n.created_at))))
      : h('div', { class: 'empty' }, 'No notifications yet.'));
  await post('/api/notifications/read').catch(() => {});
  setCounts({ notifications: 0 });
}

export function setCounts(c) {
  Object.assign(state.unread, c);
  const dot = notifBtn?.querySelector('.badge-dot');
  if (dot) { dot.textContent = state.unread.notifications > 99 ? '99+' : state.unread.notifications; dot.classList.toggle('hidden', !state.unread.notifications); }
  document.querySelectorAll('[data-count="messages"]').forEach((el) => { el.textContent = state.unread.messages; el.classList.toggle('hidden', !state.unread.messages); });
}

async function refreshCounts() {
  const r = await get('/api/unread').catch(() => null);
  if (r) setCounts(r);
}

// ---------------- router ----------------
const routes = [...staffRoutes, ...adminRoutes].map(([path, fn]) => {
  const keys = [];
  const re = new RegExp('^' + path.replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '$');
  return { re, keys, fn };
});

async function route() {
  if (!state.me) return;
  const raw = location.hash.slice(1) || '/';
  const [path, qs] = raw.split('?');
  const query = new URLSearchParams(qs || '');
  if (!mainEl) layout();
  sidebar.querySelectorAll('a[data-href]').forEach((a) => {
    const href = a.dataset.href.slice(1);
    a.classList.toggle('active', href === path || (href !== '/' && href !== '/admin' && path.startsWith(href + '/')));
  });
  for (const r of routes) {
    const m = path.match(r.re);
    if (!m) continue;
    const params = {};
    r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
    mount(mainEl, spinner());
    try {
      const node = await r.fn({ params, query, state });
      if (node) mount(mainEl, node);
    } catch (e) {
      mount(mainEl, h('div', { class: 'card' }, h('h2', null, 'Could not load this page'), h('p', { class: 'muted' }, e.message || String(e)), h('button', { class: 'btn secondary', onclick: route }, 'Try again')));
    }
    window.scrollTo(0, 0);
    return;
  }
  mount(mainEl, h('div', { class: 'card empty' }, 'Page not found. ', h('a', { href: '#/' }, 'Go to dashboard')));
}
export const rerender = route;

// ---------------- idle logout ----------------
function idleWatch() {
  let last = Date.now();
  const bump = () => (last = Date.now());
  ['click', 'keydown', 'mousemove', 'touchstart', 'scroll'].forEach((ev) => addEventListener(ev, bump, { passive: true }));
  setInterval(() => {
    if (Date.now() - last > CONFIG.IDLE_LOGOUT_MINUTES * 60000) {
      toast('You were logged out after 30 minutes without activity.', 'info', 8000);
      logout();
    }
  }, 30000);
}

// ---------------- assistant widget ----------------
function assistantWidget() {
  const history = [];
  const body = h('div', { class: 'body' });
  const input = h('textarea', { placeholder: 'Ask me anything about the portal…', rows: 1, style: { minHeight: '42px', height: '42px', resize: 'none' } });
  const addMsg = (role, text) => { body.append(h('div', { class: 'msg' + (role === 'user' ? ' me' : '') }, text)); body.scrollTop = body.scrollHeight; };
  const ask = async (text) => {
    if (!text.trim()) return;
    addMsg('user', text);
    input.value = '';
    const typing = h('div', { class: 'msg muted' }, 'Typing…');
    body.append(typing);
    const r = await api('POST', '/api/assistant', { message: text, history }).catch((e) => ({ reply: e.message }));
    typing.remove();
    addMsg('assistant', r.reply);
    history.push({ role: 'user', content: text }, { role: 'assistant', content: r.reply });
    if (history.length > 12) history.splice(0, 2);
  };
  const box = h('div', { class: 'assistant hidden', role: 'dialog', 'aria-label': 'RichNation assistant' },
    h('header', null, h('strong', null, '🤖 RichNation Assistant'), h('button', { class: 'icon-btn', 'aria-label': 'Close', onclick: () => box.classList.add('hidden') }, '✕')),
    body,
    h('form', { class: 'chat-input', onsubmit: (e) => { e.preventDefault(); ask(input.value); } }, input, h('button', { class: 'btn', type: 'submit' }, 'Send')));
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(input.value); } });
  addMsg('assistant', `Hello ${state.me.user.full_name.split(' ')[0]}! I can help with reports, your wallet, leave, rules and how to use the portal. I can also help you write a report.`);
  body.append(h('div', { class: 'chips' }, ['How do I submit my daily report?', 'How do I withdraw?', 'How many leave days do I have?', 'What is a strike?'].map((q) => h('button', { type: 'button', onclick: () => ask(q) }, q))));
  const fab = h('button', { class: 'fab', 'aria-label': 'Open assistant', title: 'Need help? Ask the assistant', onclick: () => { box.classList.toggle('hidden'); input.focus(); } }, '💬');
  return [box, fab];
}

// ---------------- start ----------------
let started = false;
async function start(user) {
  if (!user) { state.me = null; mainEl = null; mount(app, loginPage()); return; }
  if (!user.emailVerified) { mount(app, verifyPage(user)); return; }
  mount(app, h('div', { class: 'auth-wrap' }, spinner()));
  try {
    state.me = await api('POST', '/api/session');
  } catch (e) {
    if (e.status === 428) { await showPolicyGate(); return; }
    mount(app, blockedPage(e.message));
    return;
  }
  mainEl = null;
  layout();
  if (!started) {
    started = true;
    addEventListener('hashchange', route);
    idleWatch();
    onLive((d) => {
      if (d.type === 'notification') { toast(d.title, 'info'); setCounts({ notifications: state.unread.notifications + 1 }); }
      if (d.type === 'message' && d.message.sender_id !== state.me.user.id && !location.hash.startsWith('#/messages')) setCounts({ messages: state.unread.messages + 1 });
    });
    setInterval(refreshCounts, 120000);
  }
  connectLive();
  refreshCounts();
  route();
}

async function showPolicyGate() {
  const me = await api('GET', '/api/me');
  state.me = me;
  mount(app, await policyGate(async () => { state.me = null; start(await reloadUser() || { emailVerified: true, email: me.user.email }); }));
}

setPolicyHandler(() => showPolicyGate());
initAuth((user) => start(user)).catch((e) => mount(app, blockedPage('Could not start the login service: ' + e.message)));
