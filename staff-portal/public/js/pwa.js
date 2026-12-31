// Installable app + phone notifications (Web Push).
// Staff must install the app and allow notifications (Management can switch this rule off in System settings).
import { h, toast, brandLogo } from './ui.js';
import { icon } from './icons.js';
import { api, post, DEV_MODE } from './api.js';

const ua = navigator.userAgent;
export const platform = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ? 'ios'
  : /Android/i.test(ua) ? 'android' : 'desktop';
const standaloneMode = () => matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: window-controls-overlay)').matches || navigator.standalone === true;
// Each app opens at its own start page with ?source=app. Remember which app this window belongs to, so the
// Management site opened inside the Staff app (or the other way round) is not mistaken for its own installed app.
const THIS_APP = location.pathname.startsWith('/manage') ? 'manage' : 'staff';
try { if (new URLSearchParams(location.search).get('source') === 'app' && standaloneMode()) sessionStorage.setItem('rng-app', THIS_APP); } catch {}
export const isStandalone = () => { if (!standaloneMode()) return false; try { const a = sessionStorage.getItem('rng-app'); return !a || a === THIS_APP; } catch { return true; } };
export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

// The Management site installs as its own app.
const MGMT_SITE = location.pathname.startsWith('/manage');
const APP_NAME = MGMT_SITE ? 'RichNation Mgmt' : 'RichNation Staff';
let installEvent = null;
const installListeners = new Set();
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; installListeners.forEach((fn) => fn()); });
addEventListener('appinstalled', () => { installEvent = null; installListeners.forEach((fn) => fn('installed')); });

// Each app has its own background worker, registered for that app's own address (/staff/ or /manage/), the
// same as the installed app's scope. Android matches a notification to an installed app by this address: if
// they differ (as with the old worker for the whole site, "/"), it shows the notification as Chrome, with the
// Chrome logo instead of ours.
const SW_SCOPE = THIS_APP === 'manage' ? '/manage/' : '/staff/';
let reg = null;
export async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return null;
  try {
    reg = await navigator.serviceWorker.register('/sw.js', { scope: SW_SCOPE });
    navigator.serviceWorker.addEventListener('message', (e) => onSwMessage(e.data || {}));
    retireSiteWideWorker();
  } catch { reg = null; }
  return reg;
}
const swReg = async () => reg || (await navigator.serviceWorker.getRegistration(SW_SCOPE));

// Remove the old worker for the whole site: drop its notification connection (the server forgets it; if that
// fails, the push service reports it gone and the server forgets it then), then unregister it. Each app then
// signs up again on its own worker.
let retired = false;
async function retireSiteWideWorker() {
  if (retired) return;
  retired = true;
  try {
    for (const r of await navigator.serviceWorker.getRegistrations()) {
      if (new URL(r.scope).pathname !== '/') continue;
      const s = await r.pushManager?.getSubscription().catch(() => null);
      if (s) {
        await api('POST', '/api/push/unsubscribe', { endpoint: s.endpoint }, { gate: false }).catch(() => {});
        await s.unsubscribe().catch(() => {});
      }
      await r.unregister().catch(() => {});
    }
  } catch { /* try again next time the app opens */ }
}

let swHandler = () => {};
export const setSwHandler = (fn) => (swHandler = fn);
function onSwMessage(d) {
  if (d.type === 'open' && typeof d.link === 'string' && d.link.startsWith('#/')) location.hash = d.link;
  else if (d.type === 'push') swHandler(d);
}

function keyBytes(b64) {
  const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}
const sameKey = (a, b) => a && b && a.byteLength === b.byteLength && new Uint8Array(a).every((v, i) => v === b[i]);

function deviceName() {
  const os = platform === 'ios' ? 'iPhone / iPad' : platform === 'android' ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : 'Computer';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return `${os} · ${br}${isStandalone() ? ' (app)' : ''}`;
}

// Connects this device to the portal so it receives notifications. Returns true when done.
export async function subscribePush(publicKey) {
  if (!pushSupported() || !publicKey || Notification.permission !== 'granted') return false;
  const r = await swReg();
  if (!r) return false;
  const key = keyBytes(publicKey);
  let sub = await r.pushManager.getSubscription();
  if (sub && !sameKey(sub.options?.applicationServerKey, key)) { await sub.unsubscribe().catch(() => {}); sub = null; }
  if (!sub) sub = await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const j = sub.toJSON();
  await api('POST', '/api/push/subscribe', { endpoint: j.endpoint, keys: j.keys, device: deviceName() }, { gate: false });
  return true;
}

// On log out: this device stops receiving the person's notifications.
export async function unsubscribePush() {
  try {
    if (!pushSupported()) return;
    const r = await swReg();
    const sub = await r?.pushManager.getSubscription();
    if (!sub) return;
    // Only this account stops getting notifications here: the phone's connection is shared with any other
    // account signed in on it (for example the Management app), so it is kept.
    await api('POST', '/api/push/unsubscribe', { endpoint: sub.endpoint }, { gate: false }).catch(() => {});
  } catch { /* not important */ }
}

export const sendTestPush = () => post('/api/push/test');

export async function notificationStatus(publicKey) {
  if (!pushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  if (Notification.permission !== 'granted') return 'off';
  const r = await swReg();
  const sub = await r?.pushManager.getSubscription();
  return sub && publicKey ? 'on' : 'off';
}

// ---------------- the two required steps ----------------
function gateShell(step, title, body, onLogout) {
  return h('div', { class: 'auth-wrap' }, crystals(),
    h('div', { class: 'auth-card glass gate-card' },
      h('div', { class: 'auth-logo' }, brandLogo({ width: 280 }), h('div', null, MGMT_SITE ? 'Management app' : 'Staff app')),
      h('div', { class: 'gate-steps' },
        h('span', { class: step === 1 ? 'on' : 'done' }, step > 1 ? icon('check') : '1', ' Install the app'),
        h('span', { class: step === 2 ? 'on' : '' }, '2 Turn on notifications')),
      h('h1', null, title),
      body,
      h('div', { class: 'actions small', style: { justifyContent: 'center', marginTop: '16px' } },
        h('a', { href: '#', onclick: (e) => { e.preventDefault(); onLogout(); } }, icon('back'), 'Log out'))));
}

export function crystals() {
  return h('div', { class: 'aurora', 'aria-hidden': 'true' },
    h('i', { class: 'blob b1' }), h('i', { class: 'blob b2' }), h('i', { class: 'blob b3' }),
    Array.from({ length: 9 }, (_, i) => h('i', { class: `shard s${i + 1}` })));
}

function installStep(onLogout) {
  return gateShell(1, MGMT_SITE ? 'Install the Management app' : 'Install the staff app', installBody(), onLogout);
}
function installBody() {
  const status = h('div', { class: 'alert success hidden' });
  const btn = h('button', { class: 'btn block shine', type: 'button' }, icon('download'), 'Install the RichNation app');
  const steps = platform === 'ios'
    ? h('ol', { class: 'steps' },
      h('li', null, 'Open this page in ', h('b', null, 'Safari'), ' (iPhone or iPad, iOS 16.4 or newer).'),
      h('li', null, 'Tap the ', h('b', null, 'Share'), ' button ', icon('share'), ' at the bottom of the screen.'),
      h('li', null, 'Choose ', h('b', null, 'Add to Home Screen'), ', then tap ', h('b', null, 'Add'), '.'),
      h('li', null, 'Open ', h('b', null, APP_NAME), ' from your Home Screen and log in there.'))
    : platform === 'android'
      ? h('ol', { class: 'steps' },
        h('li', null, 'Tap the button above. If nothing happens, open the ', h('b', null, 'Chrome menu (⋮)'), ' and choose ', h('b', null, 'Install app'), '.'),
        h('li', null, 'Choose ', h('b', null, 'Install app'), ', not “Add to Home screen” or “Create shortcut”: a shortcut is only a Chrome link, so its notifications show the Chrome logo instead of ours.'),
        h('li', null, 'Open ', h('b', null, APP_NAME), ' from your home screen and log in there.'))
      : h('ol', { class: 'steps' },
        h('li', null, 'Use ', h('b', null, 'Google Chrome'), ' or ', h('b', null, 'Microsoft Edge'), '.'),
        h('li', null, 'Click the button above, or the install icon ', icon('download'), ' at the right end of the address bar.'),
        h('li', null, 'The app opens in its own window. Log in there.'));
  const refresh = (ev) => {
    btn.classList.toggle('hidden', !installEvent);
    if (ev === 'installed') { status.textContent = `Installed! Now open ${APP_NAME} from your home screen (or app list) and log in there.`; status.classList.remove('hidden'); }
  };
  btn.addEventListener('click', async () => {
    if (!installEvent) return;
    installEvent.prompt();
    const choice = await installEvent.userChoice.catch(() => ({}));
    if (choice.outcome === 'accepted') refresh('installed');
  });
  installListeners.add(refresh);
  refresh();
  return (
    h('div', null,
      h('p', { class: 'muted', style: { textAlign: 'center' } }, MGMT_SITE ? 'Management use their own RichNation Management app, separate from the staff app, so approvals and messages reach you straight away. It is free and takes less than a minute.' : 'Everyone at RichNation uses the portal as an app on their phone or computer, so that messages and instructions from management reach you straight away. It is free and takes less than a minute.'),
      status, btn, steps));
}

function notifyStep(publicKey, onDone, onLogout) {
  return gateShell(2, 'Turn on notifications', notifyBody(publicKey, onDone), onLogout);
}
function notifyBody(publicKey, onDone) {
  const err = h('div', { class: 'alert danger hidden' });
  const blocked = Notification.permission === 'denied';
  const btn = h('button', { class: 'btn block shine', type: 'button' }, icon('bell'), 'Turn on notifications');
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    err.classList.add('hidden');
    try {
      const p = await Notification.requestPermission();
      if (p !== 'granted') throw new Error(p === 'denied'
        ? 'Notifications are blocked. Follow the steps below to allow them, then reopen the app.'
        : 'Please choose “Allow” when your phone asks.');
      await subscribePush(publicKey);
      toast('Notifications are on.', 'success');
      onDone();
    } catch (e) { err.textContent = e.message || 'Could not turn on notifications.'; err.classList.remove('hidden'); btn.disabled = false; }
  });
  const help = platform === 'ios'
    ? `iPhone: open Settings › Notifications › ${APP_NAME} and turn on Allow Notifications.`
    : platform === 'android'
      ? `Android: press and hold the ${APP_NAME} icon › App info › Notifications › turn on.`
      : 'Computer: click the icon on the left of the address bar › Site settings › Notifications › Allow. Also allow notifications for your browser in your computer settings.';
  return (
    h('div', null,
      h('p', { class: 'muted', style: { textAlign: 'center' } }, MGMT_SITE ? 'You will get approvals, reports, messages and reminders even when the app is closed.' : 'You will get instructions, messages, approvals and reminders even when the app is closed. This is required for all staff.'),
      err, blocked ? h('div', { class: 'alert warn' }, 'Notifications are blocked on this device. ', help) : null,
      btn,
      blocked ? null : h('p', { class: 'small muted', style: { textAlign: 'center', marginTop: '10px' } }, 'When your phone asks, choose ', h('b', null, 'Allow'), '.'),
      blocked ? null : h('p', { class: 'small muted', style: { textAlign: 'center' } }, 'If it does not ask: ', help)));
}

// Shows the install / notification screens when needed. Resolves once both are done (or not required).
export async function appGate({ me, show, onLogout }) {
  const forced = new URLSearchParams(location.search).has('appgate');
  const required = me.settings?.require_app && (!DEV_MODE || forced);
  const key = me.push_public_key;
  if (!required) { if (key && pushSupported() && Notification.permission === 'granted') subscribePush(key).catch(() => {}); return; }
  if (!isStandalone() && !(forced && new URLSearchParams(location.search).has('installed'))) {
    show(installStep(onLogout));
    await new Promise(() => {}); // stays here: the app must be opened from the home screen
  }
  if (!key) return; // phone notifications not set up on the server yet
  if (!pushSupported()) {
    show(gateShell(2, 'Update your phone', h('div', { class: 'alert warn' },
      platform === 'ios' ? 'Notifications need iOS 16.4 or newer. Please update your iPhone (Settings › General › Software Update), then open the app again.'
        : 'This browser cannot show notifications. Please use Google Chrome or Microsoft Edge.'), onLogout));
    await new Promise(() => {});
  }
  if (Notification.permission === 'granted') {
    try { await subscribePush(key); return; } catch { /* show the button below */ }
  }
  await new Promise((resolve) => show(notifyStep(key, resolve, onLogout)));
}

// ---------------- staff: the three setup steps after the dashboard opens ----------------
// Staff see their dashboard first. After a few seconds this popup asks them to install the app, turn on
// notifications and set up the authenticator. It cannot be closed; nothing else works until all three are done.
const appRequired = (me) => {
  const forced = new URLSearchParams(location.search).has('appgate');
  return !!me.settings?.require_app && (!DEV_MODE || forced);
};
const installedHere = () => isStandalone() || new URLSearchParams(location.search).has('installed');
export function setupNeeded(me) {
  if (appRequired(me) && !installedHere()) return true;
  if (!me.mfa_enabled) return true;
  if (appRequired(me) && me.push_public_key && (!pushSupported() || Notification.permission !== 'granted')) return true;
  return false;
}
// Everything is done: keep this phone's notification subscription fresh.
export function refreshPush(me) {
  if (me.push_public_key && pushSupported() && Notification.permission === 'granted') subscribePush(me.push_public_key).catch(() => {});
}
let setupOpen = null;
export function setupPopup({ me, mfaForm, onLogout, onDone }) {
  if (setupOpen) return setupOpen;
  const key = me.push_public_key;
  const body = h('div', { class: 'setup-body' });
  const marks = [h('span', null, '1 Install the app'), h('span', null, '2 Turn on notifications'), h('span', null, '3 Authenticator')];
  const card = h('div', { class: 'setup-card glass', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'setup-title' },
    h('div', { class: 'setup-head' }, brandLogo({ width: 150 }),
      h('h2', { id: 'setup-title' }, 'Finish setting up your account'),
      h('p', { class: 'muted small' }, 'Three quick steps keep your account safe and make sure messages from management reach you. You can use the portal as soon as they are done.')),
    h('div', { class: 'gate-steps setup-steps' }, marks),
    body,
    h('div', { class: 'actions small', style: { justifyContent: 'center', marginTop: '14px' } },
      h('a', { href: '#', onclick: (e) => { e.preventDefault(); onLogout(); } }, icon('back'), 'Log out')));
  const el = h('div', { class: 'setup-overlay' }, card);
  document.body.append(el);
  document.body.classList.add('setup-lock');
  const mark = (i, state) => { marks[i].className = state; if (state === 'done') marks[i].replaceChildren(icon('check'), ' ', marks[i].textContent.slice(2)); };
  const show = (i, title, node) => { marks.forEach((m, j) => j >= i || m.className === 'done' || mark(j, 'done')); mark(i, 'on'); body.replaceChildren(h('h3', null, title), node); };
  setupOpen = (async () => {
    const need = appRequired(me);
    // 1. The installed app.
    if (need && !installedHere()) { show(0, MGMT_SITE ? 'Install the Management app' : 'Install the staff app', installBody()); await new Promise(() => {}); }
    mark(0, 'done');
    // 2. Notifications.
    if (need && key) {
      if (!pushSupported()) {
        show(1, 'Update your phone', h('div', { class: 'alert warn' }, platform === 'ios'
          ? 'Notifications need iOS 16.4 or newer. Please update your iPhone (Settings › General › Software Update), then open the app again.'
          : 'This browser cannot show notifications. Please use Google Chrome or Microsoft Edge.'));
        await new Promise(() => {});
      }
      let on = false;
      if (Notification.permission === 'granted') { try { await subscribePush(key); on = true; } catch { /* ask below */ } }
      if (!on) await new Promise((resolve) => show(1, 'Turn on notifications', notifyBody(key, resolve)));
    } else if (key && pushSupported() && Notification.permission === 'granted') subscribePush(key).catch(() => {});
    mark(1, 'done');
    // 3. Authenticator.
    if (!me.mfa_enabled) await new Promise(async (resolve) => show(2, 'Set up your authenticator app', await mfaForm(resolve)));
    mark(2, 'done');
    el.classList.add('out');
    document.body.classList.remove('setup-lock');
    setTimeout(() => el.remove(), 400);
    setupOpen = null;
    onDone?.();
  })();
  return setupOpen;
}
