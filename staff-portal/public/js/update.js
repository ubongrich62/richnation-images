// "Update now": when a newer version of the app is published, the open app notices (every server answer
// carries the version) and offers a one-tap update. No need to uninstall and install again.
import { h, brandLogo } from './ui.js';
import { icon } from './icons.js';

const MINE = document.querySelector('meta[name="app-version"]')?.content || '';
let shown = false;
let snoozeUntil = 0;

// Called with the version the server reported.
export function seenVersion(v) {
  if (v && MINE && v !== MINE) offerUpdate();
}

export async function checkForUpdate() {
  try {
    const j = await (await fetch('/api/version', { cache: 'no-store', credentials: 'omit' })).json();
    if (j.version && MINE && j.version !== MINE) offerUpdate(j.notes);
  } catch { /* offline: try again later */ }
}

async function offerUpdate(notes) {
  if (shown || Date.now() < snoozeUntil) return;
  shown = true;
  if (!notes) notes = await fetch('/api/version', { cache: 'no-store' }).then((r) => r.json()).then((j) => j.notes).catch(() => []);
  const btn = h('button', { class: 'btn block shine', type: 'button' }, icon('refresh'), 'Update now');
  const later = h('button', { class: 'btn block ghost', type: 'button' }, 'Remind me later');
  const back = h('div', { class: 'update-back', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'upd-title' },
    h('div', { class: 'update-card glass' },
      h('div', { class: 'update-logo' }, brandLogo({ width: 170 })),
      h('div', { class: 'update-badge' }, icon('sparkle'), 'New version'),
      h('h2', { id: 'upd-title' }, 'Update available'),
      h('p', { class: 'muted' }, 'We have updated the RichNation app with improvements and new features. Please update now so everything keeps working smoothly.'),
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
    const reg = await navigator.serviceWorker?.getRegistration();
    await Promise.race([reg?.update(), wait(4000)]); // never get stuck on "Updating…"
  } catch { /* carry on */ }
  try { for (const k of await caches.keys()) await caches.delete(k); } catch { /* carry on */ }
  location.reload();
}

// Check when the app is opened again from the background, and every 10 minutes while it is open.
export function watchForUpdates() {
  checkForUpdate();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkForUpdate(); });
  setInterval(checkForUpdate, 10 * 60e3);
}
