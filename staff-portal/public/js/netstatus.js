// Network signal: a small bar under the top bar that tells staff when they are offline,
// when their network is slow, and when they are back online.
// - Red: no internet. Sending is blocked (see api.js) so nothing is sent twice or lost.
// - Orange: slow network (a request took long, or the phone reports a 2G-type connection).
// - Green: back online, shown for 3 seconds, then the page refreshes its information.

import { CONFIG } from './config.js';

const SLOW_MS = 4000;      // a request slower than this means the network is slow
const STILL_MS = 6000;     // after this, a waiting request shows "Still working…"
const FAST_MS = 1500;      // two answers faster than this clear the slow signal

let bar = null;
let state = 'ok';          // ok | slow | offline | back
let fastRuns = 0;
let pending = 0;
let stillTimer = null;
let backTimer = null;
let onBack = () => {};

const TEXT = {
  offline: ['📵', 'You’re offline.', 'Please check your data or Wi-Fi. Stay on this page; we’ll reconnect you automatically.'],
  slow: ['🐢', 'Your network is slow.', 'Please stay on this page and don’t tap twice; things may take a little longer.'],
  still: ['⏳', 'Still working…', 'Your network is slow. Please wait and don’t tap again.'],
  back: ['✅', 'You’re back online.', ''],
};

function el() {
  if (bar) return bar;
  bar = document.createElement('div');
  bar.className = 'net-bar';
  bar.setAttribute('role', 'status');
  bar.setAttribute('aria-live', 'polite');
  bar.hidden = true;
  document.body.appendChild(bar);
  return bar;
}

function show(kind) {
  const b = el();
  const [emoji, title, body] = TEXT[kind];
  b.className = 'net-bar net-' + (kind === 'still' ? 'slow' : kind);
  b.style.top = document.querySelector('.topbar') ? '63px' : '0px';
  b.replaceChildren();
  const e = document.createElement('span'); e.className = 'net-emoji'; e.textContent = emoji;
  const t = document.createElement('span'); t.className = 'net-text';
  const s = document.createElement('strong'); s.textContent = title;
  t.append(s, body ? ' ' + body : '');
  b.append(e, t);
  b.hidden = false;
}

function hide() { if (bar) bar.hidden = true; }

function render() {
  if (state === 'offline') return show('offline');
  if (state === 'back') return show('back');
  if (pending > 0 && stillTimer === 'fired') return show('still');
  if (state === 'slow') return show('slow');
  hide();
}

function set(next) {
  if (state === next) return render();
  const was = state;
  state = next;
  clearTimeout(backTimer);
  if (next === 'ok' && was === 'offline') {
    state = 'back';
    backTimer = setTimeout(() => { state = 'ok'; render(); }, 3000);
    render();
    try { onBack(); } catch { /* ignore */ }
    return;
  }
  render();
}

function weakConnection() {
  const c = navigator.connection;
  return !!(c && (c.saveData || /(^|-)2g$/.test(c.effectiveType || '')));
}

// Ask the server once whether the internet is really back (the phone can say "online" too early).
async function probe() {
  try {
    const r = await fetch(CONFIG.API_BASE + '/api/health', { cache: 'no-store', credentials: 'omit' });
    if (r.ok) { set(weakConnection() ? 'slow' : 'ok'); return true; }
  } catch { /* still offline */ }
  return false;
}

let probeTimer = null;
function startProbing() {
  clearInterval(probeTimer);
  probeTimer = setInterval(async () => { if (await probe()) clearInterval(probeTimer); }, 8000);
}

export const isOffline = () => state === 'offline' || navigator.onLine === false;

// Called by api.js around every request.
export function requestStarted() {
  pending++;
  if (stillTimer === null) {
    stillTimer = setTimeout(() => { stillTimer = 'fired'; render(); }, STILL_MS);
  }
  const t0 = performance.now();
  return function finished(ok) {
    pending = Math.max(0, pending - 1);
    if (pending === 0) { if (stillTimer !== 'fired') clearTimeout(stillTimer); stillTimer = null; }
    const ms = performance.now() - t0;
    if (!ok) {
      if (navigator.onLine === false) set('offline');
      else probe().then((up) => { if (!up) { set('offline'); startProbing(); } });
      return;
    }
    if (state === 'offline') set('ok');
    if (ms > SLOW_MS) { fastRuns = 0; set('slow'); }
    else if (ms < FAST_MS && state === 'slow' && !weakConnection()) { if (++fastRuns >= 2) { fastRuns = 0; set('ok'); } }
    render();
  };
}

export function initNetStatus(whenBack) {
  onBack = whenBack || onBack;
  window.addEventListener('offline', () => { set('offline'); startProbing(); });
  window.addEventListener('online', () => { probe().then((up) => { if (!up) startProbing(); }); });
  navigator.connection?.addEventListener?.('change', () => {
    if (state === 'ok' && weakConnection()) set('slow');
    else if (state === 'slow' && !weakConnection()) set('ok');
  });
  if (navigator.onLine === false) { set('offline'); startProbing(); }
  else if (weakConnection()) set('slow');
}
