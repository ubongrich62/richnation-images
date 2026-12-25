// App updates. Every deploy gets a new APP_VERSION (made by scripts/build-static.mjs). An open app that is
// older shows "Update now". Change RELEASE.id when a release is worth announcing: the first sign-in after
// the deploy then sends one phone notification to everyone, and the notes appear in the update pop-up.
import { json } from './lib.js';
import { APP_VERSION } from './static-files.js';
import { sendPush } from './push.js';

export const RELEASE = {
  id: '2026-12-25',
  notes: [
    'New: “Did you know?” cards with fun facts, jokes and curious questions. Tap to see the answer and react!',
    'Look for the orange “?” bubble on your dashboard when new cards arrive.',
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
