// App updates. Every deploy gets a new APP_VERSION (made by scripts/build-static.mjs). An open app that is
// older updates itself.
// - Management see "Update now" with the list of what changed (MANAGEMENT_NOTES), and only signed-in
//   Management can read that list.
// - Staff never see what changed. When STAFF_NOTICE is true they see a short, friendly "new features"
//   message; when it is false (a Management-only change) their app updates quietly in the background.
// Change RELEASE.id when a release is worth announcing: the first sign-in after the deploy then sends one
// phone notification (to Management always, to staff only when STAFF_NOTICE is true).
import { json, MANAGEMENT, accessOf } from './lib.js';
import { APP_VERSION } from './static-files.js';
import { sendPush } from './push.js';

export const RELEASE = {
  id: '2027-01-02b',
  staffNotice: false,
  managementNotes: [
    'New: airtime and data. Staff can buy MTN, Airtel, Glo and 9mobile airtime or data bundles with money in their Wallet (PIN needed). Connect VTpass under Airtime & data (Owner only), then switch it on and set a daily limit per person. If a purchase fails, the money goes straight back to the Wallet.',
    'Fixed: Paystack payments. The “Enter Paystack OTP” button now shows only when Paystack is really waiting for a code. Use “Check with Paystack” to see if a payment arrived; the portal also checks every 5 minutes and marks it paid, or sends it back to you if Paystack could not send it.',
    'New: clock-in with office location. Set the office under Attendance › Office location and turn the check on. Staff then show as At office or Away (with the distance and their note) when they clock in and out. The location is checked only at that moment, never tracked, and only the distance is kept.',
    'New: Channels & company worth (Owner and Admin only). Add each YouTube, Facebook, TikTok and other channel with its followers, views and revenue, update the figures whenever you like (every update is kept), and set the estimated company worth. The page adds up all channels and shows how much each one brings in.',
    'New: video meetings (Meetings in the menu). Book a meeting for everyone, one department, a one-on-one with one staff member, or chosen staff. Invited staff get a notification, a reminder 10 minutes before and a "Join meeting" alert when you start it. In the meeting the host can share their screen, mute everyone and remove someone; afterwards, Attendance shows who came, when and for how long, and who missed it.',
    'New: "Waiting for you" at the top of the Overview, with a number beside every menu item (reports, designs, payments, leave and more), the total on the menu button and on the app icon.',
    'New in chat: voice notes. Hold the microphone to record up to 5 minutes, slide left to cancel, and play at 1× or 1.5×.',
    'Fixed: phone notifications. The notification key had stopped matching, so no phone received anything. Each phone signs up again by itself the next time the app is opened.',
    'New: clients now have their YouTube channel, the amount they agreed to pay, what they have paid and what they still owe, with "Record a payment".',
    'New: Investors & clients register (Owner only), with agreements, an Excel download and a history of every change.',
    'New in chat: send up to 10 photos or files at once, drafts, and edit a sent message within 24 hours. Management can see the original wording.',
    'New: Management can edit a message or instruction after sending it.',
    'Update notes: staff now see only a short "new features" message, never this list.',
  ],
};
export { APP_VERSION };

// Public: only the version and whether staff should be told (never what changed).
export function version() {
  return json({ version: APP_VERSION, staff_notice: RELEASE.staffNotice, notes: [] });
}

// Signed in: Management (and people given Management work) get the list of changes; everyone else gets none.
export function versionNotes(request, env, ctx) {
  const u = ctx.user;
  const mgmt = MANAGEMENT.includes(u.role) || accessOf(u).length > 0;
  return json({ version: APP_VERSION, notes: mgmt ? RELEASE.managementNotes : [] });
}

// Sends the "update available" notification once per release (the settings row makes it happen once,
// even if many people sign in at the same moment).
export async function announceRelease(env) {
  const r = await env.DB.prepare(
    "INSERT INTO settings (key, value) VALUES ('release_announced', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE settings.value != excluded.value"
  ).bind(RELEASE.id).run();
  if (r.meta.changes !== 1) return;
  const { results } = await env.DB.prepare("SELECT id, role, access FROM staff WHERE status IN ('active','restricted')").all();
  const isMgmt = (x) => MANAGEMENT.includes(x.role) || accessOf(x).length > 0;
  await sendPush(env, results.filter(isMgmt).map((x) => x.id), {
    title: 'Management app updated',
    body: 'New features and fixes are ready. Open the Management app and tap Update now to see what is new.',
    link: '#/', tag: 'app-update',
  });
  if (RELEASE.staffNotice) {
    await sendPush(env, results.filter((x) => !isMgmt(x)).map((x) => x.id), {
      title: 'Something new is here ✨',
      body: 'Your RichNation app has fresh new features. Open it and tap Update now to enjoy the latest experience.',
      link: '#/', tag: 'app-update',
    });
  }
}
