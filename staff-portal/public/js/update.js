// "Update now": when a newer version of the app is published, the open app notices (every server answer
// carries the version) and offers a one-tap update. No need to uninstall and install again.
import { h, brandLogo } from './ui.js';
import { icon } from './icons.js';

const MINE = document.querySelector('meta[name="app-version"]')?.content || '';
let shown = false;
let snoozeUntil = 0;

const IS_MANAGEMENT = location.pathname.startsWith('/manage');
let quietPending = false;

// Called with the version the server reported.
let lastSeenCheck = 0;
export function seenVersion(v) {
  if (!v || !MINE || v === MINE || shown || quietPending || Date.now() - lastSeenCheck < 60e3) return;
  lastSeenCheck = Date.now();
  checkForUpdate();
}

export async function checkForUpdate() {
  try {
    const j = await (await fetch('/api/version', { cache: 'no-store', credentials: 'omit' })).json();
    if (!j.version || !MINE || j.version === MINE) return;
    if (IS_MANAGEMENT || j.staff_notice) offerUpdate();
    else updateQuietly();
  } catch { /* offline: try again later */ }
}

async function offerUpdate(notes) {
  if (shown || Date.now() < snoozeUntil) return;
  shown = true;
  // Only Management see what changed (the server gives the list to signed-in Management only).
  if (IS_MANAGEMENT && !notes) notes = await import('./api.js').then((a) => a.get('/api/version/notes')).then((j) => j.notes).catch(() => []);
  if (!IS_MANAGEMENT) notes = [];
  const btn = h('button', { class: 'btn block shine', type: 'button' }, icon('refresh'), 'Update now');
  const later = h('button', { class: 'btn block ghost', type: 'button' }, 'Remind me later');
  const back = h('div', { class: 'update-back', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'upd-title' },
    h('div', { class: 'update-card glass' },
      h('div', { class: 'update-logo' }, brandLogo({ width: 170 })),
      h('div', { class: 'update-badge' }, icon('sparkle'), IS_MANAGEMENT ? 'New version' : 'New features'),
      h('h2', { id: 'upd-title' }, IS_MANAGEMENT ? 'Update available' : 'Something new is here'),
      h('p', { class: 'muted' }, IS_MANAGEMENT
        ? 'The Management app has new features and fixes. Update now to start using them.'
        : 'We have been busy making your RichNation app even better. Update now to enjoy fresh new features and a smoother, faster experience.'),
      Array.isArray(notes) && notes.length ? h('div', { class: 'update-notes' }, h('strong', null, 'What’s new'), h('ul', null, notes.slice(0, 6).map((n) => h('li', null, String(n))))) : null,
      btn, later,
      h('p', { class: 'small muted update-foot' }, 'It takes a few seconds. You stay signed in.')));
  btn.addEventListener('click', () => { btn.disabled = true; btn.replaceChildren(icon('refresh'), 'Updating…'); applyUpdate(); });
  later.addEventListener('click', () => { back.remove(); shown = false; snoozeUntil = Date.now() + 15 * 60e3; });
  document.body.append(back);
  btn.focus();
}

// Fetch the new version: refresh the background worker, clear the saved app files, then reload.
export async function applyUpdate() {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    const reg = await navigator.serviceWorker?.getRegistration(location.pathname.startsWith('/manage') ? '/manage/' : '/staff/');
    await Promise.race([reg?.update(), wait(4000)]); // never get stuck on "Updating…"
  } catch { /* carry on */ }
  try { for (const k of await caches.keys()) await caches.delete(k); } catch { /* carry on */ }
  location.reload();
}

// Staff, for a change that is only for Management: update in the background without a pop-up, as soon as the
// app is not on screen (so nothing is interrupted), or straight away if it is already hidden.
function updateQuietly() {
  if (quietPending) return;
  quietPending = true;
  if (document.visibilityState === 'hidden') return applyUpdate();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') applyUpdate(); });
}

// Check when the app is opened again from the background, and every 10 minutes while it is open.
export function watchForUpdates() {
  checkForUpdate();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkForUpdate(); });
  setInterval(checkForUpdate, 10 * 60e3);
}
