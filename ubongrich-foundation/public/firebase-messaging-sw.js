/* Google push notifications (Firebase Cloud Messaging) for the UbongRich Foundation admin portal. */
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
const messaging = firebase.messaging();
// Messages with a "notification" part are shown by the browser automatically.
// Data-only messages are shown here.
messaging.onBackgroundMessage(p => {
  if (p.notification) return;
  const d = p.data || {};
  self.registration.showNotification(d.title || 'UbongRich Foundation', { body: d.body || 'New activity in the admin portal', tag: 'ubong-admin', renotify: true, data: { link: d.link || '/admin/' } });
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const link = (e.notification.data && (e.notification.data.link || (e.notification.data.FCM_MSG && e.notification.data.FCM_MSG.fcmOptions && e.notification.data.FCM_MSG.fcmOptions.link))) || '/admin/';
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) if (c.url.includes('/admin') && 'focus' in c) return c.focus();
    return clients.openWindow(link);
  }));
});
