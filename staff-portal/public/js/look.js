// The company look (animations and effects), chosen by Management on the "Look & animations" page.
// It is kept on each device so the opening animation can use it before login, and refreshed from the server.
import { h, brandLogo } from './ui.js';

export const DEFAULT_LOOK = {
  splash: 'full', login_bg: 'crystals', app_bg: 'plain', page: 'rise', welcome: 'burst', cards: 'lift', motion: 'full',
  ripple: true, shine: true, glass: true,
};
const ATTR = { splash: 'splash', login_bg: 'login', app_bg: 'app', page: 'page', welcome: 'welcome', cards: 'cards', motion: 'motion', ripple: 'ripple', shine: 'shine', glass: 'glass' };

let current = { ...DEFAULT_LOOK, ...readCache() };
function readCache() { try { return JSON.parse(localStorage.getItem('rng-look') || '{}'); } catch { return {}; } }

export const getLook = () => ({ ...current });
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
export const motionOff = () => current.motion === 'off' || reduced();

// Puts the look on the page. With save = false it is only a preview on this screen.
export function applyLook(look, { save = true } = {}) {
  current = { ...DEFAULT_LOOK, ...look };
  const root = document.documentElement;
  for (const [k, a] of Object.entries(ATTR)) {
    const v = current[k];
    root.setAttribute('data-fx-' + a, typeof v === 'boolean' ? (v ? 'on' : 'off') : v);
  }
  if (save) try { localStorage.setItem('rng-look', JSON.stringify(current)); } catch {}
}

// Fetches the company look (no login needed) and applies it.
export async function loadLook() {
  try {
    const r = await fetch('/api/look', { cache: 'no-store' });
    if (r.ok) applyLook((await r.json()).look);
  } catch {}
}

// How long the opening animation stays on screen.
export function splashMs() {
  if (motionOff() || current.splash === 'off') return 0;
  return current.splash === 'short' ? 1800 : 3600;
}

// ---------------- welcome after logging in ----------------
export function welcomeBurst(name) {
  if (motionOff() || current.welcome === 'none') return;
  const kind = current.welcome;
  const core = h('div', { class: 'welcome-core' }, brandLogo({ on: 'dark', alt: '', width: 240 }), h('div', { class: 'welcome-text' }, `Welcome, ${name}`));
  const parts = [];
  if (kind === 'burst') {
    parts.push(h('div', { class: 'ring r1' }), h('div', { class: 'ring r2' }),
      ...Array.from({ length: 14 }, (_, i) => h('i', { class: 'spark', style: { '--a': `${(360 / 14) * i}deg`, '--d': `${120 + (i % 3) * 50}px` } })));
  }
  if (kind === 'confetti') {
    const colours = ['#fd5a02', '#ffb37f', '#ffffff', '#f5c542', '#ff7a2f'];
    for (let i = 0; i < 70; i++) {
      parts.push(h('i', { class: 'confetti', style: {
        left: Math.random() * 100 + 'vw', background: colours[i % colours.length],
        '--dx': (Math.random() * 160 - 80) + 'px', '--r': (Math.random() * 720 - 360) + 'deg',
        animationDelay: Math.random() * 0.5 + 's', animationDuration: 1.6 + Math.random() * 1.2 + 's',
        width: 6 + Math.random() * 6 + 'px', height: 10 + Math.random() * 8 + 'px',
      } }));
    }
  }
  const el = h('div', { class: 'welcome-burst ' + kind, 'aria-hidden': 'true' }, ...parts, core);
  document.body.append(el);
  const stay = kind === 'confetti' ? 2300 : kind === 'simple' ? 1300 : 1500;
  setTimeout(() => el.classList.add('out'), stay);
  setTimeout(() => el.remove(), stay + 700);
}

// ---------------- opening animation ----------------
let splashCopy = null;
export function keepSplashCopy(el) { if (el && !splashCopy) splashCopy = el.cloneNode(true); }
// Plays the opening animation again (used by the preview).
export function playSplash() {
  if (!splashCopy) return false;
  document.querySelectorAll('.splash.replay').forEach((x) => x.remove());
  const el = splashCopy.cloneNode(true);
  el.id = ''; el.classList.add('replay');
  document.body.append(el);
  const go = () => { el.classList.add('out'); setTimeout(() => el.remove(), 700); };
  el.addEventListener('click', go, { once: true });
  setTimeout(go, Math.max(splashMs(), 900));
  return true;
}

applyLook(current, { save: false });
