/* Google push notifications (Firebase Cloud Messaging) for the UbongRich Foundation.
   The admin portal gets alerts about new orders, chats and payments; customers who tap the bell on the website
   get updates about their book order or replies in the live chat. */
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
  const admin = !d.link || d.link.includes('/admin');
  self.registration.showNotification(d.title || 'UbongRich Foundation', { body: d.body || (admin ? 'New activity in the admin portal' : 'You have an update'), icon: '/img/logo-84305b4a.webp', tag: d.tag || 'ubong-admin', renotify: true, data: { link: d.link || '/admin/' } });
});
// Tapping a notification opens the right page: the admin portal for staff alerts, the order or chat for customers.
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const data = e.notification.data || {};
  const link = data.link || (data.FCM_MSG && data.FCM_MSG.fcmOptions && data.FCM_MSG.fcmOptions.link) || '/admin/';
  const admin = link.includes('/admin');
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    if (admin) { for (const c of list) if (c.url.includes('/admin') && 'focus' in c) return c.focus(); }
    return clients.openWindow(link);
  }));
});
