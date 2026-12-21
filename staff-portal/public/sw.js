// RichNation Staff app: service worker.
// - Lets the portal be installed as an app and open quickly (the app shell is kept for offline use).
// - Shows phone / computer notifications even when the app is closed.
// Portal data (/api/...) is never stored here.
const CACHE = 'rng-shell-v2';
const SHELL = ['/', '/css/app.css', '/js/app.js', '/js/api.js', '/js/ui.js', '/js/icons.js', '/js/config.js', '/js/theme.js', '/img/logo-full.webp', '/img/icon-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

// Network first, so staff always get the newest version; the saved copy is used only when offline.
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  e.respondWith((async () => {
    try {
      const res = await fetch(req);
      if (res.ok && res.type === 'basic') {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req.mode === 'navigate' ? '/' : req, copy)).catch(() => {});
      }
      return res;
    } catch {
      const hit = await caches.match(req.mode === 'navigate' ? '/' : req);
      return hit || new Response('You are offline. Please check your internet connection.', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }
  })());
});

const safeLink = (l) => (typeof l === 'string' && /^#\/[\w\-/?=&.]*$/.test(l) ? l : '#/');

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data ? e.data.text() : '' }; }
  const title = String(d.title || 'RichNation Global').slice(0, 120);
  const body = String(d.body || '').slice(0, 300);
  const link = safeLink(d.link);
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    // The portal is open and on screen: it shows its own pop-up instead.
    const shown = wins.find((w) => w.focused && w.visibilityState === 'visible');
    if (shown) { shown.postMessage({ type: 'push', title, body, link }); return; }
    await self.registration.showNotification(title, {
      body, icon: '/img/icon-192.png', badge: '/img/badge-96.png', tag: d.tag || undefined, renotify: !!d.tag,
      data: { link }, vibrate: [120, 60, 120],
    });
  })());
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const link = safeLink(e.notification.data?.link);
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const w = wins.find((x) => new URL(x.url).origin === self.location.origin);
    if (w) { await w.focus(); w.postMessage({ type: 'open', link }); return; }
    await self.clients.openWindow('/' + link);
  })());
});
