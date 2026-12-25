/* Google push notifications (Firebase Cloud Messaging) for the UbongRich Foundation.
   The admin portal gets alerts about new orders, chats and payments; customers who tap the bell on the website
   get updates about their book order or replies in the live chat; app users who turned on news get our updates.

   Our own "push" handler runs first and ALWAYS shows the notification on the phone, also when the app or site is
   open on the screen (Firebase on its own hides it then and passes it to the page instead). It also tells any open
   page, so the admin portal can refresh its bell straight away. */
const ICON = '/img/app-icon-192-df8ede50.png';
const BADGE = '/img/badge-96-df481e8e.png';
// News messages carry an ID (mid). The phone tells the server once that it arrived, and again if it was tapped,
// using the app's anonymous ID (kept in Cache Storage by the website; made here if the app was never opened).
const DEV_RE = /^[0-9A-Z]{22}$/, MID_RE = /^[0-9A-Z]{16}$/;
function devId() {
  return caches.open('ub-dev').then((c) => c.match('/__ub_dev').then((r) => (r ? r.text() : '')).then((t) => {
    if (DEV_RE.test(t || '')) return t;
    const A = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ', a = new Uint8Array(22); crypto.getRandomValues(a);
    let s = ''; for (let i = 0; i < 22; i++) s += A[a[i] % 36];
    return c.put('/__ub_dev', new Response(s)).then(() => s);
  }));
}
function report(mid, kind) {
  if (!MID_RE.test(mid || '')) return Promise.resolve();
  return devId().then((d) => fetch('/api/app/push-event', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ d, m: mid, k: kind }) })).catch(() => {});
}
self.addEventListener('push', (e) => {
  let p = null;
  try { p = e.data ? e.data.json() : null; } catch (_) { p = null; }
  if (!p || (!p.notification && !p.data)) return; // not a Firebase message: leave it to any other handler
  e.stopImmediatePropagation();
  const n = p.notification || {}, d = p.data || {};
  const link = (p.fcmOptions && p.fcmOptions.link) || d.link || '/';
  const admin = link.includes('/admin');
  const title = n.title || d.title || 'UbongRich Foundation';
  const opts = {
    body: n.body || d.body || (admin ? 'New activity in the admin portal' : 'You have an update from UbongRich Foundation'),
    icon: n.icon && !/\.webp$/i.test(n.icon) ? n.icon : ICON,
    badge: BADGE,
    tag: n.tag || d.tag || (admin ? 'ubong-admin' : 'ubong'),
    renotify: true,
    requireInteraction: !!n.requireInteraction,
    vibrate: [200, 100, 200],
    timestamp: Date.now(),
    data: { link, mid: d.mid || '' },
  };
  if (n.image) opts.image = n.image;
  // Community messages: stay quiet for my own message, or when that room is open and on the screen right now.
  // (The browser insists that a push shows something, so a quiet one is shown silently and closed at once.)
  const quiet = d.cm !== '1' ? Promise.resolve(false) : Promise.all([
    caches.open('ub-cm').then((c) => c.match('/__ub_cm_uid')).then((r) => (r ? r.text() : '')).catch(() => ''),
    clients.matchAll({ type: 'window', includeUncontrolled: true }),
  ]).then(([me, list]) => (!!me && me === d.from) || list.some((c) => c.visibilityState === 'visible' && c.focused && new URL(c.url).hash === '#community/' + d.room)).catch(() => false);
  if (d.cm === '1') opts.tag = d.tag || opts.tag;
  e.waitUntil(quiet.then((q) => q
    ? self.registration.showNotification(title, { ...opts, silent: true, renotify: false, vibrate: [], tag: 'cm-quiet' }).then(() => self.registration.getNotifications({ tag: 'cm-quiet' })).then((L) => L.forEach((x) => x.close()))
    : self.registration.showNotification(title, opts))
      .then(() => clients.matchAll({ type: 'window', includeUncontrolled: true }))
      .then((list) => list.forEach((c) => c.postMessage({ type: 'ub-push', title, body: opts.body, link, admin })))
      .catch(() => {})
      .then(() => report(d.mid, 'received'))
  );
});

// Firebase still looks after the phone's push address (it renews it when the browser changes it).
importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js');
firebase.initializeApp({
  apiKey: 'AIzaSyAAL22wc-_wpQC0iZydXhLk4PgVxHnjsNo',
  authDomain: 'ubongrich-foundation.firebaseapp.com',
  databaseURL: 'https://ubongrich-foundation-default-rtdb.firebaseio.com',
  projectId: 'ubongrich-foundation',
  storageBucket: 'ubongrich-foundation.firebasestorage.app',
  messagingSenderId: '597245337677',
  appId: '1:597245337677:web:1ab4aafe2ce6df627a7c04'
});
firebase.messaging();

// A new version of this file takes over straight away, so a fix reaches every phone on its next visit.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(clients.claim()));

// Tapping a notification opens the right page: the admin portal for staff alerts, the order, chat or news for others.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const data = e.notification.data || {};
  const link = data.link || (data.FCM_MSG && data.FCM_MSG.fcmOptions && data.FCM_MSG.fcmOptions.link) || '/admin/';
  const admin = link.includes('/admin');
  if (data.mid) e.waitUntil(report(data.mid, 'opened'));
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) {
      const isAdmin = c.url.includes('/admin');
      if (isAdmin === admin && 'focus' in c) { if (!admin && 'navigate' in c) c.navigate(link).catch(() => {}); return c.focus(); }
    }
    return clients.openWindow(link);
  }));
});
