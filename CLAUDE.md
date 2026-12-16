# RichNation Mall — project rules

Traffic target: up to 2,000,000 visits/week. Priorities, in order: **no crashes**, **low cost**, then everything else. Brand colors: black, white, orange.

## ⚠️ Corrections to keep in mind (read this before acting on the rules below)

The rules below were written assuming this project's database is **Cloud Firestore** and that it's hosted on **Firebase Hosting**. Neither is true of this repo as it actually stands:

- **Database: Firebase Realtime Database, not Firestore.** Every read/write in `index.html`, `admin.html`, `vendor.html`, `staff.html`, `rider.html`, `investor.html` goes through the RTDB REST API (`https://richnation-portal-default-rtdb.firebaseio.com/<path>.json`), not the Firestore SDK. There is no Firestore usage anywhere in this repo. So: "keep the existing Firestore database" → read as "keep the existing Realtime Database." `onSnapshot` doesn't apply here (RTDB's equivalent is a persistent listener or polling); `limit()`/pagination syntax is also RTDB's own (`orderBy`, `limitToFirst`, `limitToLast`, `equalTo` as query params), not Firestore's.
- **Hosting: cPanel, not Firebase Hosting.** `.cpanel.yml` deploys the six pages straight to cPanel's `public_html` for `richnationmall.com` on every push. There's no Firebase Hosting bill to eliminate by moving to Cloudflare Pages — but moving hosting to Cloudflare Pages is still worth doing (free unlimited bandwidth beats whatever the cPanel plan costs, and it's the natural front door for the Workers below). A stale comment in `wrangler.toml` claims this is "GitHub Pages" — it isn't; don't trust that comment.
- **Already-existing Cloudflare infrastructure.** This project already has five Cloudflare Workers in `cloudflare-worker/`: `richnation-data-worker.js` (caches product/category reads, backed by Cloudflare D1, falling back to Firebase), `richnation-wallet-worker.js` (the only path allowed to write wallet balance/RichPoints/salary/payout fields — holds a Firebase service-account secret), `richnation-push-worker.js` (sends push via FCM, also holds a service-account secret), `richnation-storage-worker.js` (new file uploads → R2, already live, no secret needed), and `richnation-storage-migration-worker.js` (a one-time, password-gated tool to move old Firebase Storage files to R2 — built, but as of this writing has not been run). `wrangler.toml` currently only deploys the storage worker; the other four are deployed by hand via the Cloudflare dashboard, so there's no single-command redeploy for them yet.
- **Real-time listeners have already been removed from the customer site**, specifically because they were driving the Firebase bill up — see the `watchFirebaseCollection` comment in `index.html`. It used to open a persistent `EventSource` per collection per tab; that's replaced with guarded polling that pauses while the tab is hidden, and products/categories polling is already routed through `richnation-data-worker.js` (the D1-backed cache) instead of hitting Firebase directly. The admin/vendor/staff/rider/investor portals still have a few `setInterval`-based pollers of their own (chat polling, notification polling) that haven't had the same "pause when hidden" treatment applied — worth revisiting if cost is a concern, since those tabs tend to get left open all day.

Keep the spirit of every rule below — it's a good set of rules — just translate "Firestore" to "Realtime Database" and "Firebase Hosting" to "cPanel (moving to Cloudflare Pages)" as you apply them.

## Hosting & infrastructure rules (ALWAYS follow these)

| Job | Use this | Do NOT use |
|---|---|---|
| Website & app front-end (HTML/CSS/JS, React, etc.) | Cloudflare Pages | Netlify, Firebase Hosting, shared hosting |
| Backend / API logic (payments, forms, admin actions) | Cloudflare Workers / Pages Functions | Firebase Cloud Functions (unless a Firebase-only feature needs it) |
| Database | Keep the existing Realtime Database (do not migrate data). Use Cloudflare D1 only for NEW features, and only if the owner approves | Reading the database on every page view |
| User login / sign-up | Firebase Authentication (email + Google sign-in) | Building our own password system |
| Images, videos, PDFs, uploads | Cloudflare R2 | Storing big files in the database or the Git repo |
| Mobile push notifications / crash reports | Firebase (FCM, Crashlytics) | — |

## What stays on Firebase vs. moves to Cloudflare

**KEEP on Firebase (do not rebuild):**
- Firebase Authentication — all user accounts stay as they are, across all six pages.
- The Realtime Database — all existing data stays; no data migration.
- Firebase Cloud Messaging / Crashlytics, where used.

**MOVE to Cloudflare (one step at a time, with the owner's approval):**
- Hosting (all six pages + legal/utility pages) → Cloudflare Pages. Biggest and cheapest win: free unlimited bandwidth, and it's a pure hosting swap — the Firebase SDK keeps working unchanged from the new domain, you just add that domain to Firebase Auth → Authorized domains.
- Old Firebase Storage files (pre-dating `richnation-storage-worker.js`) → Cloudflare R2. The migration worker for this already exists (`richnation-storage-migration-worker.js`) but hasn't been run yet. New uploads already go to R2.
- More backend logic → Cloudflare Workers, only where it's simple and saves money. Anything that relies on a Firebase trigger (onCreate/onWrite/Auth triggers) stays on Firebase.

## Database cost fixes to apply

- Find every place that reads the Realtime Database on page load; add query limits (`limitToFirst`/`limitToLast`/`orderBy`+`equalTo`), pagination, and caching.
- Avoid persistent real-time connections on public pages — prefer one-time reads or guarded, pause-when-hidden polling (see the note above: this is already done on the customer site; the operational portals still poll more aggressively and may be worth revisiting).
- Move public, rarely-changing data (product/course lists) into cached JSON served from Cloudflare, or behind an edge-cached Worker (already partly done via `richnation-data-worker.js`).
- Set a Google Cloud budget alert (e.g. $20, $50, $100) on the Firebase project.

## Cost-control rules

- Make pages static wherever possible (static files are free and unlimited on Cloudflare Pages).
- Only call the database for real actions: login, orders, saving data, admin.
- Cache data that rarely changes (product lists, course lists, blog posts) — e.g. with the Cache API, or by building it into static JSON at deploy time.
- Always add indexes to D1 tables for columns used in `WHERE`/`ORDER BY`. No full-table scans.
- With the Realtime Database: never load a whole collection; always scope reads (`orderBy`+`equalTo`, `limitToFirst`/`limitToLast`); avoid persistent listeners on public pages.
- Compress and resize images before upload (WebP, max ~1600px wide).

## Security rules

- Never put API keys, Firebase admin keys, Paystack/Flutterwave secret keys, or passwords in code or Git.
- Use `wrangler secret put NAME` for Worker secrets, and `.dev.vars` (git-ignored) for local development.
- Firebase web config (`apiKey` etc.) is allowed in front-end code, but lock it down with Realtime Database security rules and Authorized Domains.
- Verify Firebase ID tokens inside Workers before trusting any logged-in request.

## Migration rules (moving things to Cloudflare)

- Work on one site at a time. Never break the live site.
- Keep the old host running until the new Cloudflare version is tested.
- Steps for each site:
  1. Audit: list what the site uses (static pages, forms, functions, database, file uploads, env variables).
  2. Write a migration plan and show it to the owner before changing anything.
  3. Deploy to a Cloudflare Pages preview URL (`*.pages.dev`).
  4. Test: pages load, forms work, login works, payments work, mobile view OK.
  5. Only after the owner approves: point the custom domain/DNS to Cloudflare.
  6. Keep the old deployment for 2 weeks as a backup, then remove it.

## Tools

- Cloudflare CLI: `npx wrangler` (login with `npx wrangler login`).
- Firebase CLI: `npx firebase-tools` (login with `npx firebase-tools login`).
- Always say which command needs the owner's login or approval before running it.

## How to work with the owner

- Explain in simple, plain English what you're about to do and why.
- Ask before deleting files, changing DNS, or anything that could take a site offline.
- After each step, say what was done and what's next.
- Proofread all user-facing text (text visitors actually see on the site) for spelling and grammar.
