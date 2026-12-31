// App updates. Every deploy gets a new APP_VERSION (made by scripts/build-static.mjs). An open app that is
// older shows "Update now". Change RELEASE.id when a release is worth announcing: the first sign-in after
// the deploy then sends one phone notification to everyone, and the notes appear in the update pop-up.
import { json } from './lib.js';
import { APP_VERSION } from './static-files.js';
import { sendPush } from './push.js';

export const RELEASE = {
  id: '2026-12-31',
  notes: [
    'New in chat: send up to 10 photos or files in one message, see them before sending, and swipe through pictures full screen.',
    'New for the Owner: an Investors & clients register in the Management app, with agreements, an Excel download and a history of every change.',
    'New in chat: a message you did not finish is kept as a draft, and you can edit a message you sent within 24 hours.',
    'New: the owner can give one person extra work, such as the Accountant: payments, approving money, the accounts file, tasks or reports. They log in to the Management app with their usual email and password and see only that work.',
    'New: Management can keep the Staff app and the Management app on one phone, each signed in to its own account. The Management Portal now asks you to install its own app after you log in.',
    'Fixed: the 6-digit code is no longer asked for again and again. A new phone or computer asks for it once, on that device only, and your other devices keep working.',
    'New: a network signal. A red bar means you are offline, orange means your network is slow, and green means you are back online. Stay on the page and the portal reconnects by itself.',
  ],
};

export { APP_VERSION };

export function version() {
  return json({ version: APP_VERSION, notes: RELEASE.notes });
}

// Sends the "update available" notification once per release (the settings row makes it happen once,
// even if many people sign in at the same moment).
export async function announceRelease(env) {
  const r = await env.DB.prepare(
    "INSERT INTO settings (key, value) VALUES ('release_announced', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE settings.value != excluded.value"
  ).bind(RELEASE.id).run();
  if (r.meta.changes !== 1) return;
  const { results } = await env.DB.prepare("SELECT id FROM staff WHERE status IN ('active','restricted')").all();
  await sendPush(env, results.map((x) => x.id), {
    title: 'RichNation app update',
    body: 'We have improved the RichNation app. Open it and tap Update now to get the latest features and fixes.',
    link: '#/', tag: 'app-update',
  });
}
