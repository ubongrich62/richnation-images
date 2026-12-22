// Installable app + phone notifications (Web Push).
// Staff must install the app and allow notifications (Management can switch this rule off in System settings).
import { h, toast, brandLogo } from './ui.js';
import { icon } from './icons.js';
import { api, post, DEV_MODE } from './api.js';

const ua = navigator.userAgent;
export const platform = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ? 'ios'
  : /Android/i.test(ua) ? 'android' : 'desktop';
export const isStandalone = () => matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: window-controls-overlay)').matches || navigator.standalone === true;
export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

// The Management site installs as its own app.
const MGMT_SITE = location.pathname.startsWith('/manage');
const APP_NAME = MGMT_SITE ? 'RichNation Mgmt' : 'RichNation Staff';
let installEvent = null;
const installListeners = new Set();
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; installListeners.forEach((fn) => fn()); });
addEventListener('appinstalled', () => { installEvent = null; installListeners.forEach((fn) => fn('installed')); });

let reg = null;
export async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return null;
  try {
    reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    navigator.serviceWorker.addEventListener('message', (e) => onSwMessage(e.data || {}));
  } catch { reg = null; }
  return reg;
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
  const r = reg || (await navigator.serviceWorker.ready);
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
    const r = reg || (await navigator.serviceWorker.getRegistration());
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
  const r = reg || (await navigator.serviceWorker.getRegistration());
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
        h('li', null, 'Tap the button above. If nothing happens, open the ', h('b', null, 'Chrome menu (⋮)'), ' and choose ', h('b', null, 'Install app'), ' or ', h('b', null, 'Add to Home screen'), '.'),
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
  return gateShell(1, MGMT_SITE ? 'Install the Management app' : 'Install the staff app',
    h('div', null,
      h('p', { class: 'muted', style: { textAlign: 'center' } }, MGMT_SITE ? 'Management use their own RichNation Management app, separate from the staff app, so approvals and messages reach you straight away. It is free and takes less than a minute.' : 'Everyone at RichNation uses the portal as an app on their phone or computer, so that messages and instructions from management reach you straight away. It is free and takes less than a minute.'),
      status, btn, steps), onLogout);
}

function notifyStep(publicKey, onDone, onLogout) {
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
  return gateShell(2, 'Turn on notifications',
    h('div', null,
      h('p', { class: 'muted', style: { textAlign: 'center' } }, MGMT_SITE ? 'You will get approvals, reports, messages and reminders even when the app is closed.' : 'You will get instructions, messages, approvals and reminders even when the app is closed. This is required for all staff.'),
      err, blocked ? h('div', { class: 'alert warn' }, 'Notifications are blocked on this device. ', help) : null,
      btn,
      blocked ? null : h('p', { class: 'small muted', style: { textAlign: 'center', marginTop: '10px' } }, 'When your phone asks, choose ', h('b', null, 'Allow'), '.'),
      blocked ? null : h('p', { class: 'small muted', style: { textAlign: 'center' } }, 'If it does not ask: ', help)), onLogout);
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
