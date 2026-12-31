# CLAUDE.md

Our traffic target is up to 2 million visits per week, so we need low cost and no crashes.
Brand colours: black, white and orange.

## Hosting and infrastructure rules (always follow these)

| Job | Use this | Do NOT use |
|---|---|---|
| Website and app front end (HTML/CSS/JS, React, etc.) | Cloudflare Pages | Netlify, Firebase Hosting, shared hosting |
| Backend / API logic (payments, forms, admin actions) | Cloudflare Workers / Pages Functions | Firebase Cloud Functions (unless a Firebase-only feature needs it) |
| Database | Keep the existing Firestore database (do not migrate data). Use Cloudflare D1 only for NEW features, and only if I approve. | Reading the database on every page view |
| User login / sign-up | Firebase Authentication (email + Google sign-in) | Building our own password system |
| Images, videos, PDFs, uploads | Cloudflare R2 | Storing big files in the database or the Git repo |
| Mobile push notifications / crash reports | Firebase (FCM, Crashlytics) | — |

## This project already uses Firebase: what stays and what moves

**Keep on Firebase (do not rebuild):**
- Firebase Authentication (all user accounts stay as they are)
- Cloud Firestore (all existing data stays; no data migration)
- Firebase Cloud Messaging / Crashlytics, if used

**Move to Cloudflare (one step at a time, with my approval):**
- Firebase Hosting → Cloudflare Pages (the biggest saving: free, unlimited bandwidth). The Firebase SDK keeps working from the Cloudflare-hosted site; just add the new domain to Firebase Auth → Authorized domains.
- Firebase Storage files (images, videos, PDFs) → Cloudflare R2, with new uploads going to R2. Update the saved file links in Firestore.
- Cloud Functions → Cloudflare Workers, only where it is simple and saves money. Functions that use Firebase triggers (onCreate, onWrite, Auth triggers) stay on Firebase.

**Firestore cost fixes to apply:**
- Find every place that reads Firestore on page load; add limit(), pagination and caching.
- Remove real-time listeners (onSnapshot) from public pages; use one-time reads instead.
- Move public, rarely changing data (product and course lists) into cached JSON served from Cloudflare.
- Set a Google Cloud budget alert (e.g. $20, $50, $100) on the Firebase project.

## Cost-control rules

- Make pages static wherever possible (static files are free and unlimited on Cloudflare Pages).
- Only call the database for real actions: login, orders, saving data, admin.
- Cache data that rarely changes (product lists, course lists, blog posts), e.g. with the Cache API or by building it into static JSON at deploy time.
- Always add indexes to D1 tables for columns used in WHERE / ORDER BY. No full-table scans.
- With Firestore: never load whole collections; always use limit() and pagination; avoid real-time listeners on public pages.
- Compress and resize images before upload (WebP, max ~1600 px wide).

## Security rules

- Never put API keys, Firebase admin keys, Paystack/Flutterwave secret keys or passwords in code or Git.
- Use `wrangler secret put NAME` for Worker secrets, and `.dev.vars` (git-ignored) for local development.
- The Firebase web config (apiKey etc.) is allowed in front-end code, but lock it down with Firestore Security Rules and Authorized Domains.
- Verify Firebase ID tokens inside Workers before trusting any logged-in request.

## Migration rules (moving things to Cloudflare)

- Work on one site at a time. Never break the live site.
- Keep the old host (Netlify / HostBeak) running until the new Cloudflare version is tested.
- Steps for each site:
  1. Audit: list what the site uses (static pages, forms, functions, database, file uploads, environment variables).
  2. Write a migration plan and show it to me before changing anything.
  3. Deploy to a Cloudflare Pages preview URL (`*.pages.dev`).
  4. Test: pages load, forms work, login works, payments work, mobile view is OK.
  5. Only after I approve: point the custom domain/DNS to Cloudflare.
  6. Keep the old deployment for 2 weeks as a backup, then remove it.
- Replace Netlify Forms with a Worker that saves to D1 (and optionally emails us).
- Replace Netlify Functions with Pages Functions in the `/functions` folder.

## Tools

- Cloudflare CLI: `npx wrangler` (log in with `npx wrangler login`)
- Firebase CLI: `npx firebase-tools` (log in with `npx firebase-tools login`)
- Always tell me which command needs my login or approval before running it.

## How to work with me

- Explain in simple, plain English what you are about to do and why.
- Ask before deleting files, changing DNS, or anything that could take a site offline.
- After each step, tell me what was done and what is next.
- Proofread all user-facing text for spelling and grammar.

## Notes on this site (UbongRich Foundation)

- **Code folders:** the website and admin pages are edited in `src/website/` and `src/admin/` (one folder per page, section and feature; guide in `src/README.md`). `node build.mjs` joins them into `public/index.html` and `public/admin/index.html` by replacing each `<!-- @include path -->` line in the page map (`src/*/index.html`) with that file. Cloudflare runs it before every deploy (`wrangler.jsonc` > `build`). Never edit the two built files by hand: `src/build-lock.json` makes the build stop if they were changed directly. Keep the built files committed (`node build.mjs`, then `node worker/test.mjs` checks they match `src/`).

- Live: Cloudflare Workers Builds from the `ubongrich-foundation` repo. `wrangler.jsonc` serves `public/` as static assets and runs the Worker (`worker/src/index.js`) only for `/api/*`. This is Cloudflare's static-assets hosting (the successor to Pages), so static files are already free and unlimited.
- Site content (pages, books, shipping fees) is stored in the Firebase Realtime Database under `site/`, but visitors get it from Cloudflare: `GET /api/content` (cached 30 seconds, re-read from Firebase only when the `pubver` stamp changes) and `GET /api/media/<id>` (uploaded pictures as real image files, cached for a year). If Cloudflare fails, the page falls back to reading Firebase directly. Admin (`?admin`) still reads Firebase directly.
- Admin uploads go to Cloudflare R2 (binding `MEDIA`, bucket `ubongrich-media`) through `POST /api/admin/media` when the binding exists; otherwise they are saved in the Realtime Database as before. `/api/media/<id>` reads memory → edge cache → R2 → Realtime Database, and copies older Firebase pictures into R2 on first view (Firebase copies are never deleted).
- Visitor analytics (`POST /api/track`) are added up in Worker memory and saved about every 20 seconds (`TRACK_FLUSH_MS`): to Cloudflare D1 (binding `DB`, table `analytics_batches`, finished days rolled up into `analytics_days` when an admin opens analytics via `GET /api/admin/analytics`) when D1 is connected, otherwise to Firestore `analytics/DAY`, `DAY_1`..`DAY_3`. The admin adds D1 and Firestore days together. Public giving figures (`/api/stats/giving`) are cached for 5 minutes (`GIVING_CACHE_MS`).
- The owner chose to stay on the free Firebase Spark plan: donations, book orders, login and website editing stay in Firebase (well inside Spark limits); visitor-facing load goes to Cloudflare. Never go back to one Firestore write or read per visitor.
- Built-in pictures live in `public/img/` as WebP files with the content hash in the name; never embed base64 pictures in the HTML.
- Orders, donations and admin data are in Firestore, read through the Worker or by the admin with limit().
- Big screens: `public/index.html` scales the whole page with CSS `zoom` steps from 1800px wide, so wide monitors look like a laptop view. Screen-height sizes divide by `--vz` (set by a small script) because zoom also enlarges vh units. The only Dark/Light switch is the header button. The donation currency menu is a branded picker over the real `<select name=currency>`, which stays the value the form reads.
- Keep the security rules in `SECURITY-REPORT.md` and run `node worker/test.mjs` plus `security-tests/` before shipping.

## Payments, sold counts and phone alerts
- A book copy counts as sold only when it is paid (online, free, or paid on delivery). Pay-on-delivery orders hold stock but count as sold only once delivered. Cancelled or refunded orders give the sold number and stock back (`bookCount` in the Worker, flags `soldCounted` and `stockTaken` on each order).
- Paystack sends a buyer who presses Cancel to `/?book=cancel` or `/?donation=cancel`; the page calls `/api/payments/cancel`, which asks Paystack first and marks the payment "cancelled by customer". Payments waiting over an hour are checked when an admin opens the portal (`/api/admin/payments/sweep`) and marked "not completed".
- Customers can turn on pop-up alerts (bell on the order screen, tracking page and chat). The token is stored on that order or chat only (`pushToken`); `firebase-messaging-sw.js` serves both admin and customer alerts.

## Team roles, chat look and the admin phone app
- Roles in Firestore `admins/<uid>`: owner, admin, manager, finance (shown as "Accountant"), editor, viewer. Optional `sections` limits a person to chosen admin areas (owner/admin are never limited). Enforced in the Worker (`who()` + `areaOf()`) and in `firestore.rules` (`can()`, `area()`), not only in the page.
- The owner/admin adds people in Admin > Team and roles (`/api/admin/team/save`, `/api/admin/team/remove`). The Worker creates the Firebase Auth account (Identity Toolkit, `identitytoolkit` scope), sets the RTDB `admins/<uid>` website-editing flag only for owner/admin/manager/editor, and removing someone disables the sign-in (never deletes it). Only the owner grants owner/admin; nobody changes their own access; the last owner cannot be removed. Passwords are never stored or logged.
- Chat look (`site/chat/theme`): presets live between `/*CHATTHEMES*/` markers in both `src/website/features/live-chat/live-chat.js` and `src/admin/messages/messages.js` (built into the two public pages); `worker/test.mjs` checks the two copies match.
- The admin portal is an installable app (`public/admin/manifest.webmanifest`, icons in `public/admin/`), using `firebase-messaging-sw.js` for alerts.
- Opening animation: when the site or admin runs as an installed app, `#asp` (styles `#aspcss`) shows a branded welcome screen for at least 2.4 seconds, then fades. Preview it in a normal browser with `?splash=1`. Android always shows its own logo screen first (from the manifest icon and `background_color`), which cannot be turned off, so `#asp` starts with the logo already visible at the exact screen centre to continue it seamlessly. Google Fonts load without blocking the first paint (`media="print"` swap) so the animation appears sooner.
- The website is installable too (`public/manifest.webmanifest`, icons `public/img/app-icon-*`). It registers `/firebase-messaging-sw.js` after load; "Get our app" sits in the footer and a one-time card is offered after the cookie choice (Android prompt, iPhone steps).
- Cookies: notice `#ckb`, choice in `localStorage.ubong_consent` (`all` or `essential`), Cookie Policy page `#cookies`, "Cookie settings" link in the footer. The returning-visitor ID (`ubong_vid`, `ubong_day`) is kept only after "Accept all". Site pop-ups wait until the cookie notice and opening screen are gone.
- App notifications: in the installed website app a card (`#ntc`) asks once to turn on notifications (again after 14 days if "Not now"); the footer link "Notifications" opens it any time. Turning on joins the FCM topic `updates` (`POST /api/push/subscribe` with `updates: true`, via the Instance ID API, no token list kept) and also links an open chat so admin replies arrive. `appPushSubs/<hash>` only keeps the "phones signed up" number in `appPush/info` right; neither is readable by the browser. Admin > Website > App notifications (`POST /api/admin/push/info`, `/api/admin/push/send`, owner/admin/manager/editor, area `appnotify`) sends one message to the topic and keeps the last 15 sent.
- App updates: pages are never stored on the phone (HTML is `no-cache`/`no-store`), so a fresh open always loads the newest site; an app left open in the background is caught by the update check. Each page carries `<meta name="ub-build">`; it compares that with `public/version.json` (`no-store`) when the app comes back to the screen and every 30 minutes, and shows an "Update ready" card with that release's notes. The website also updates by itself when the app returns after 30+ minutes away and nothing is being typed (never in `?admin`/`?edit`, never in the admin portal). **With every release that users should get, raise `v` in `public/version.json` AND the matching `ub-build` meta, and write short plain-English notes**; `worker/test.mjs` fails if they do not match. Icon or app-name changes reach installed apps by the phone's own update (Android within about a day; iPhone needs a reinstall).

## Phone alerts and brand details (Dec 2026)
- `public/firebase-messaging-sw.js` registers its own `push` handler BEFORE the Firebase SDK loads, so every message shows a system notification even when the page is open (Firebase alone hides it then). It also tells open pages (`ub-push` message). Icon `/img/app-icon-192-…png`, white badge `/img/badge-96-…png` (also set by the Worker, `PUSH_ICON`/`PUSH_BADGE`).
- Tokens heal themselves: the site's `ubPushHeal()` (list `ub_push_subs` in localStorage) and the admin's `pushHeal()` re-register when the phone's token changes or every 7 days. The Worker deletes dead tokens (Firestore and RTDB) when FCM says they are unregistered. The notifications card is offered in the browser too, not only in the installed app.
- Brand: no emoji icons. The website uses `ubIc()` (book shop), the admin uses `aIc()` (`src/admin/core/helpers.js`); both draw orange line icons. `src/website/styles/brand-polish.css` removes number-box arrows and styles the delivery box. Keep greens/purples out of customer screens (red stays for errors).
- Admin live chat (`src/admin/live-chat/live-chat.js`, `vChat`) has the same structure as the website chat: list of chats with avatars, then a chat window (header with logo and Email/Call/WhatsApp/Close, bubbles, round send button) coloured by the saved chat theme (`achLook()`).

## Receipts, impact pages, languages and audiobook (Dec 2026, release 2026.12.17.2)
- PDF receipts: `worker/src/receipt.js` draws a branded A4 receipt (logo, amount panel, PAID stamp, verify QR). Donations: `/api/payments/receipt?reference=` (`&view=1` to view); books: `/api/books/receipt?ref=`. Payment emails attach the PDF. Anyone can check a receipt at `#verify` (`/api/receipts/check`). Emails only send when the `RESEND_API_KEY` and `EMAIL_FROM` secrets are set.
- New pages (`src/website/pages/`): `#map` Impact Map (`site/impactMap/places`), `#proof` Where Your Gift Goes (`site/proof/items`), `#volunteer` (shifts in `site/volunteer/shifts`, bookings in Firestore via the Worker), `#partner` My Giving (Firebase sign-in with Google or email link; `/api/partner/me` needs a verified email), `#listen` audiobook player. Pages register with `window.ubNewPages`; `core/new-pages-start.js` runs them once.
- Admin > Website: Impact Map, Receipts wall, Volunteers, Story follow-ups (`/api/admin/followup/send`, push to the project's followers plus optional email), Languages.
- Languages: English plus Pidgin, Yoruba, Igbo, Hausa, French, Spanish and Portuguese, each with a starter file `public/data/i18n-<code>-<hash>.json` (the URLs are listed in `SEEDS` in `src/website/features/languages/languages.js` and `I18N_SEEDS` in `src/admin/website/languages.js`; keep both in step). Team edits are saved in `site/i18n/<code>`; a starter language shows unless switched off. Yoruba, Igbo and Hausa starter wording should be checked by fluent speakers. Ibibio stays hidden until a native speaker adds translations and switches it on. Never machine-write Ibibio.
- Admin auto-refresh (`src/admin/core/internet-signal.js`): the open page is redrawn in the background only after 2 minutes without any tap, key, scroll or typing, with nothing open or half-filled, and without the "Loading..." screen (`route(true)`). Live chat checks every 15 seconds but redraws only when a chat changed. Never bring back a timed full reload.
- Audiobook: recordings are private in R2 under `audio/<bookId>/<chapterId>` (needs the `MEDIA` binding); chapter list in Firestore `bookAudio/<bookId>`. A paid audio order gets a listening key (`/?listen=REF&t=KEY`); the Worker remembers a checked key for 10 minutes so seeking costs one Firestore read. The chosen free sample is public and cached.
- Chat ticks: the Worker saves `seenAt` on a chat whenever the team opens it (status read), closes or reopens it, or replies. The website shows one tick for a visitor message sent after `seenAt` and two orange ticks once it is seen. Closing a chat in the admin returns to the chat list; the visitor sees it was closed and writing again reopens it.
- **Chatbot answers:** with every new or changed website feature, also add or update its question in `QA` in `src/website/features/live-chat/live-chat.js` (append new ones at the end so `QRX` numbers stay right; new icons go in the `/*CHATICONS*/` block of both that file and `src/admin/messages/messages.js`).

## App users, notification stats and free books for app users (Dec 2026, release 2026.12.17.5, D1 approved by the owner)
- `src/website/features/app-stats/app-stats.js` gives each phone that installed the app or turned on notifications a random ID (`ub_dev`, also in Cache Storage `ub-dev` for the service worker) and pings `POST /api/app/ping` on open, on return and every 4 minutes while visible. Nothing is sent from other visitors or from `?admin`/`?edit`.
- The Worker keeps them in D1 tables `app_devices`, `app_push_msgs`, `app_push_events`, `app_free_claims` (created with `CREATE TABLE IF NOT EXISTS`). Place = Cloudflare's approximate city/region/country; no IP or GPS is kept. "Online now" = seen in the last 5 minutes.
- Each app notification carries `mid`; `firebase-messaging-sw.js` reports `received` and `opened` to `/api/app/push-event`.
- Admin > Website > App users (`/api/admin/push/devices`, same access as App notifications).
- A book with `freeNeedsApp` gives a free copy only to a phone with the app installed and opened, notifications on, seen in the last 15 minutes, one per phone (`freeBookCheck`). The Privacy and Cookie Policies describe this; keep them in step.

## Audiobook from text with a computer voice (Dec 2026, release 2026.12.18.1)
- Admin > Books and orders > a book's Audiobook button > "Or make audio from the book text": paste a chapter (or open a .txt), pick a voice and speed, "Try the voice" (short sample, not saved), "Make the audio" (saved as a chapter in R2 like an upload). Long text is sent in parts of up to 38,000 characters; the Worker (`adminAudioTts`, `POST /api/admin/books/audio/tts`) reads each part in pieces under 4,500 bytes and joins the MP3s.
- Voice services (keys are Worker secrets only): Microsoft Azure Speech `AZURE_SPEECH_KEY` + `AZURE_SPEECH_REGION` (Nigerian English voices), or Google Cloud Text-to-Speech `GOOGLE_TTS_KEY`. Voices are listed in `TTS_VOICES`; only services with a key are offered.
- Honesty rule: each book has "Who reads the audiobook" (`audioNarrator`: author, ai, clone, person + `audioReader`). The Worker refuses to make AI audio unless it is set to `ai`. `narratorLine()` / `bkNarr()` show it on the book page, the listening page (`narr` on the order) and the email. Never label AI narration as read by the author; `clone` (AI copy of the author's voice) only with his written permission.

## Own domain (Dec 2026)
- The site's address is https://ubongrichfoundation.com (registered at Cloudflare, attached to the Worker as a Custom Domain; www redirects to it). `SITE_URL` in `wrangler.jsonc` makes every email, receipt, push and payment link use it. The old `*.workers.dev` address stays on so apps installed from it keep working.
- Firebase Auth > Authorized domains must list ubongrichfoundation.com and www.ubongrichfoundation.com (admin sign-in, My Giving).

## Announcement times, search logo and speed (Dec 2026, release 2026.12.18.3)
- Announcement bar (`site/announce`): besides the dates, the admin can set start/end times and "Or keep it showing for" N seconds/minutes/hours/days. Saving stores exact moments `startAt`/`endAt` (ms; the earliest end wins; `durFrom` keeps the duration's start when only the wording is edited). The site (`announce()`) uses them when present, else the old date-only fields, and shows or hides the bar on time with a timer.
- Search and tabs: `/favicon.ico`, `/img/favicon-96-*.png`, canonical and og tags, Organization/WebSite structured data with the logo, and `/sitemap.xml` (listed in robots.txt) all use https://ubongrichfoundation.com.
- Speed: smaller picture copies (`logo-256-*`, `mark-520/760-*`, `photos/hope/hNN-800.webp` via srcset); `/api/content` starts downloading from an inline script in the head (`window.__ubCP`); effects pause when off screen or the tab is hidden, the pointer canvas only runs while there is something to draw, CSS animations pause in sections that are off screen (`.ub-offs`), and the slider progress bar animates with transform (no layout every frame). New admin uploads are saved as WebP when the browser supports it. Keep animations on transform/opacity where possible.

## New main address (Dec 2026, release 2026.12.18.4)
- The main address is now https://ubongrichfoundation.com and the email is info@ubongrichfoundation.com (Cloudflare Email Routing to the Gmail). Firebase email domain, Resend domain, DMARC and the www redirect are set up for it.
- The old name richnationfoundation.com is kept and redirects to the new one with a Cloudflare Redirect Rule, so old links, flyers and installed apps keep working. Do not delete it.
- Payment webhooks (POST) must point at the new name or the workers.dev address, never at a redirected address.

## Free books limited per email (Dec 2026, release 2026.12.18.5)
- A free e-book or audiobook is limited per email address: D1 table `free_email_claims` (normalized email `emailKey()`: lower case, "+tag" removed, Gmail dots removed). The same email never gets the same free book twice, and gets at most `site/books/freePerEmail` free books in all (default 1, 0 = no limit). Paid copies are never limited. Claims are counted from this release on.
- `site/books/freeEmailOnly` (default on): the free copy's link goes only by email (the screen says "sent to your email"), so a made-up address gets nothing. If the email could not be sent, the link shows on the screen as before.
- Both are in Admin > Books and orders > Shop settings.
- Email problems: `sendEmail` keeps Resend's reason in `lastEmailError`; book orders save `buyerEmail` (sent/failed/not_configured), `buyerEmailError` and `buyerEmailAt`, shown in the admin order window as "Email to buyer". If a free copy's email fails, the link shows on the screen instead.
- Motion: Style Studio > Motion pack "Off" now stops every animation and transition on the site (they jump to their end; the opening screen is left alone). Phones with data saver or 2 GB memory or less get "Calm" instead of "Lively" automatically.

## Smaller pictures (release 2026.12.18.6)
- `/api/media/<id>?w=160|320|480|640|960|1280` returns a WebP copy no wider than that, made by the Cloudflare Images binding `IMAGES` (wrangler.jsonc). Each copy is made once, stored in R2 at `v/<id>-<w>` and cached for a year. GIFs, unknown sizes, a missing binding or any error send the original picture.
- On the site, `mSrc(img, url)` in `src/website/core/content-manager.js` adds `srcset`/`sizes` for /api/media pictures (used by `setImg`, `mImg` and story images). Set `img.dataset.sz` when the shown width is known (book covers: 190px).
- Cost: the free Images plan covers 5,000 new copies a month; each picture makes at most 6.

## Email updates / newsletter (release 2026.12.19.1, D1 approved by the owner for this feature)
- Worker: `worker/src/news.js` (`makeNews`), D1 tables `news_subs`, `news_camps`, `news_sends`, `news_links`, `news_replies`, `news_kv` (created with `CREATE TABLE IF NOT EXISTS`, indexed). Public routes `/api/news/*`, admin routes `/api/admin/news/*` (area `newsletter`; viewer can look, owner/admin/manager/editor send, owner/admin/manager export, import and settings).
- Sign-up: footer form, "Send me updates" boxes on donate, book order, contact and volunteer forms. Double opt-in by a confirmation email, except a donation or paid book order with the same email, which is activated after the payment succeeds (`activate`). Bounced or spam-reported addresses are never re-added.
- Sending: the admin page `src/admin/notifications/email-updates.js` (`vNews`): four designs, test email, send now or schedule. A pump sends 100 per Resend batch call, right away and then every minute from the cron trigger (`wrangler.jsonc` > `triggers`). On 429/5xx it waits and retries; the reason shows on the update.
- Tracking: open pixel, click redirects (link index only, no open redirect), one-tap reactions, the "Write back to us" page, "online now" (`ub_nv` in sessionStorage, ping to `/api/news/seen`), and Resend's webhook `/api/news/resend-webhook` (secret `RESEND_WEBHOOK_SECRET`, Svix signature) for delivered, bounced and spam reports. Every email has `List-Unsubscribe` one-click headers.
- The site's modal for `?news=confirm|prefs|unsub|reply` is in `src/website/features/email-updates/`. Privacy and Cookie Policies describe all of this; keep them in step.
- Resend free plan: about 100 emails a day, 3,000 a month.

## Greetings, social media logos and free-book seasons (release 2026.12.19.3)
- Greet kit: `src/website/features/greetings/greet-kit.js` + `.css` and identical copies in `src/admin/website/` (the build cannot share files; `worker/test.mjs` checks they match). It holds the social logos (`GK_SOC`), the drawn occasion icons (`GK_IC`, no emoji), the designs (`GK_TH`), the date rules (`gkRange`, `gkLive`, `gkPick`, Easter by `gkEaster`) and the card (`gkCard`, root class `ubgk`; the site already uses `.gk` for something else).
- Greetings live in `site/greetings` (`on`, `items/<id>`: title, eyebrow, theme, msg, accent, image, from/to `YYYY-MM-DD`, repeat once|yearly|monthly|weekly, banner, popup, btnText/btnUrl, sign/signName, active). Dates use the visitor's own time. Easter and Good Friday set to yearly move with Easter. When several are live: once > yearly > monthly > weekly.
- Site: home banner `#gkhome` under the hero, and a pop-up once per visitor per occasion (`ub_gk_<id>_<start>` in localStorage), started from `runPopups` so it never overlaps other pop-ups or the cookie notice; not on donate/thanks/listen/verify/partner/track. Rechecked every minute. Motion Off and reduced motion stop the moving decorations.
- Admin > Website > Greetings and seasons (`vGreet`): ready-made occasions with suggested words, live preview, "App notification" (uses `/api/admin/push/send`) and "Email update" (opens Email updates with the greeting filled in).
- Social media: `site/social/links` (net, url, label, logo `media:<id>`, on), Admin > Website > Social media (`vSocial`). Footer `#social` shows round logos; falls back to the old Site settings links.
- Free-book seasons: book fields `promoOn`, `promoReason`, `promoNote`, `promoFrom`/`promoUntil` (+ `promoFromMs`/`promoUntilMs` computed by the admin), `promoSoft` (default on), `promoAudio`. While live, the Worker (`bookPromoLive` in `bookInfo`) and the site (`bkFreeFix`) treat the e-book (only if the book sells one) and/or audiobook as free. Free-copy limits still apply. The site shows a "Free · reason · ends in" ribbon and redraws when the time starts or ends.

## Inbox-friendly emails and book form fixes (releases 2026.12.20.1 and .2)
- Gmail leans towards Promotions for emails with a hidden open-tracking picture, many buttons/links and heavy banners. `renderPlain` in `worker/src/news.js` (setting `inbox`) keeps the branded look the owner wants (white header with logo, orange top line, the chosen design and its button, light footer) but has no open pixel and no reaction-button row; it adds a "just reply" box. Clicks are still counted (links go through our own domain).
- Setting `inbox` in Email updates > Settings (default on). Off = the old dark-banner layout with the open pixel and reactions. The confirmation and welcome emails always use the inbox-friendly layout and end with a P.S. asking people to move us to the main inbox (`INBOX_TIP`).
- Resend's own open/click tracking (domain settings in the Resend dashboard) should stay off: it adds a tracking picture and rewrites links to another domain.
- Book form: ticking "Give the e-book/audiobook away free" no longer wipes the price; the site (`bkFreeFix`) and Worker (`bookInfo`) already treat a free box as price 0, so unticking brings the old price back. Form problems now show as a toast and scroll to the field with a red outline (`say()` in `bookEdit`), because the message under the long form was off screen.

## Sales features: bundle, gifts, reviews, free-offer tools (release 2026.12.20.3)
- Bundle: book fields `bundleOn` + `bundlePrice` (must be lower than e-book + audiobook). Format `bundle` gives both the download and listening links. Rule lives twice: `bkBundle` (site) and `bookBundleOk` (Worker); keep them the same.
- Gift: order body `gift={on,name,email,msg}`, only for paid e-book, audiobook or bundle (Worker refuses hard copies and free copies). The friend gets the links and message; the buyer gets the receipt. Gift emails are never added to email updates. Status in `giftEmail` / `giftEmailError`.
- Book cards show a best review quote (4+ stars, verified buyers first, first name only) and a trust line (average stars, copies sold).
- Free offers: quick end-time buttons in the book form; "Email this free offer" (books list and Email updates) fills the email with the reason and end time in Nigeria time; greetings can show on the Books page (`books` setting) and the pop-up gets a "Get your free book" button; `/?bk=<id>` opens a book.
- The chatbot list `QA` must stay one array: a test now fails if an answer is placed after the closing `]]` (this broke the chat questions in 2026.12.20.1–.2).

## Book mockups (release 2026.12.20.5)
- Kit: `src/website/features/book-shop/mockup-kit.js` + `.css`, identical copies in `src/admin/book-shop/` (`worker/test.mjs` checks they match). 20 scenes (`MK_SCENES`, `MK_DRAW`), drawn in HTML/CSS at 480×360 and scaled with `--k` by `mkFit()`; `mkFill()` gives each scene the book's own cover picture (no picture = the title shows).
- Admin > Books and orders: "Mockup" on each book, or "Choose a book mockup" in the book form, opens `mockupStudio` (`src/admin/book-shop/mockup-studio.js`). Choice is a draft first: `mockupNext` (scene id or `plain`), `mockupNextCard`, `mockupNextAt`; "Make it live now" or a set time; `mockupDue()` moves it to `mockup`/`mockupCard` and keeps earlier choices in `mockupHistory` (last 8, "Use this again"). "Preview on the website" opens the shop with that book's window (`bk` in the `ubong-books` preview message).
- Website (`book-shop.js`): `bkMockNow` shows a draft once its time has passed (the admin saves it next time the books list opens). The live mockup shows at the top of the book's window; with `mockupCard` it also replaces the 3D book on the shop card. `bookEdit`'s `read()` must keep copying the mockup fields.

## Audiobook on sale checks (release 2026.12.20.6, admin only)
- The site and Worker sell an audiobook only when `audioOn` is true AND it has `audioPrice` > 0 or `audioFree`. In the book form, typing an audiobook price or ticking "free" now ticks "Sell the audiobook" itself; a note shows while a price/free is set but it is unticked; the books list says "audiobook not on sale" for such books; and turning it on with no chapters uploaded (`/api/admin/books/audio/list`) asks for confirmation first.
- Speed (same release): the hero photo is preloaded with `fetchpriority="high"` (head + `hero.html`; keep the srcset in both in step if the photo changes); `/api/donation-settings` is fetched once through `ubDS()` (content-manager.js) for the book shop and the donate form; the report-only CSP no longer lists `upgrade-insecure-requests` (it is ignored there and logged a console error; HSTS already forces https).

## Book emails that always arrive (release 2026.12.20.7)
- Likely cause of missing book emails: the Resend free plan allows about 100 emails a day, and an email update to many subscribers used it up as soon as it reset, so book emails were refused (and never retried).
- Email updates now stop at `dayCap` emails a day (Email updates > Settings, default 80, 0 = no limit; counted from `news_sends.sent_at`, UTC day) and carry on the next day.
- `sendEmail` (lib.js) tries up to 3 times on passing problems (429 rate limit, 5xx, network), never on a used-up daily/monthly quota.
- Book emails that fail go into D1 `mail_retry` (created in `appSchema`); the every-minute cron runs `mailRetryRun` before the news pump: 3 due orders per minute, waits 2 min to 12 h, after 9 tries the team gets an alert. Gift retries skip the part already delivered (`giftEmail`/`buyerEmail` = sent).
- Buyers can ask for the email again: `POST /api/books/resend-email {reference}` (thank-you screen button `bkReHTML`, and the "Lost your listening link?" form on `#listen`). It goes only to the address saved on the order, at most 3 times per order, 2 minutes apart (`selfResends`, `selfResendAt` on the order).
- Audio: M4A is streamed as `audio/mp4` (iPhone Safari refuses `audio/x-m4a`). `/api/health` now shows `storage` (R2 `MEDIA` connected). The player itself was tested with a real MP3 and range requests.

## My books: sign in to play and download (release 2026.12.20.8)
- Buyers do not need emailed links: `#listen` is now "My books" (`?mybooks=1` opens it; footer link and Books page link). They sign in with Firebase Auth (Google or email link, same as My Giving; Authorized domains must list the site) using the email on the order. `GET /api/library/me` (verified email only) lists paid/free e-book, audiobook and bundle orders whose `email` matches, or whose `gift.email` matches for gifts (the buyer of a gift does not see it). Cancelled/refunded and hard copies are left out.
- Audiobook: "Listen" opens the player with the order's key; each chapter has a save button (`/api/books/audio?...&dl=1` sends it as a file named after the book and chapter).
- E-book: `POST /api/library/ebook-link` (owner only, rate limited) gives a one-time key valid 10 minutes (`libDlKey`, `libDlExp`); `GET /api/library/ebook` checks it and sends the file. At most 10 downloads per order (`libDownloads`).
- Book emails no longer carry private links; they have an "Open My books" button and say which email to sign in with. Old emailed links (`/?listen=`, download links) still work.
- Fixed in the same release: `listWhere` returns `{id,data}` wrappers, so My Giving's books/gifts, volunteer shift lists and story follow-up emails now read `.data` (before, they found nothing).

## UbongRich Community group chat (release 2026.12.25.1, D1 approved by the owner for this feature)
- Website page `#community` (`#community/<room>`): `src/website/pages/community/`. Firebase Auth email + password (verified email required, "Forgot password?", sign-up asks for the rules and the 16+ tick). On phones the chat fills the screen under the header (`html.cm-in`, `--cmtop`) and hides the help-chat button. Linked from the footer and the Impact menu.
- Worker: `worker/src/community.js` (`makeCommunity`, routes `/api/community/*` and `/api/admin/community/*`, area `community`; viewer can look, owner/admin/manager/editor act). D1 tables `comm_members`, `comm_rooms`, `comm_room_members`, `comm_msgs`, `comm_reacts`, `comm_reports`, `comm_tokens`, `comm_audit`, `comm_kv` (created with `CREATE TABLE IF NOT EXISTS`, indexed). Photos in R2 `comm/<id>` (magic-byte check, 3 MB), served by `/api/community/img/<id>`.
- Rooms: Announcements (team only posts, everyone in, always notified), General (open), Volunteers (ask to join, team approves); the team can add open/request/invite rooms, slow mode and close rooms. Members edit their own message for 15 minutes and delete it any time; the team sees deleted text. Non-team members: 15 messages a minute, links to other sites blocked (setting), blocked-words list.
- Live updates: Durable Object `CommunityHub` (binding `HUB`, `wrangler.jsonc` > `durable_objects` + `migrations` tag `community-v1`, SQLite class, works on the free plan) with WebSocket hibernation; tickets `uid.exp.sig` valid 2 hours (key from `COMMUNITY_SECRET` or the service account). Without the hub, pages poll `/api/community/sync` every 15 seconds. Online = connected to the hub (or seen in the last 2 minutes); members can hide it, the team always sees it.
- Notifications: FCM topic `cm_<room>` per room (Instance ID API) plus direct sends for @mentions and replies to people set to "only mentions". `firebase-messaging-sw.js` stays quiet for your own messages (uid in Cache Storage `ub-cm`) and for the room open on the screen.
- Admin > Website > Community (`src/admin/community/`, `vCommunity`): overview, members (online, last seen, pause, remove, rooms; since 2026.12.25.5 only owner/admin can pause, anyone who can act can unpause), messages per room (post as the team, pin, delete, bring back), reports, join requests, rooms, rules and settings, activity log.
- Tests: `worker/test-community.mjs` (run by `worker/test.mjs`). Privacy and Cookie Policies have a Community section; keep them in step. Daily email summary is planned for a later step.

## Community extras (release 2026.12.25.2)
- Anonymous messages: a room flag `anon` (team turns it on in Admin > Community > Rooms; never in Announcements). The member taps the mask button; `comm_msgs.anon = 1`. Members, the live broadcast and push notifications see "Anonymous member" (uid `anon`); the writer sees their own message; the team always sees who wrote it. `shape()` does the masking, also in reply quotes and AI summaries.
- Read receipts: `msgs` returns `othersRead` (highest `last_read` of the other members); `markRead` tells only the writers of the newly read messages (`{t:'read'}`), so ticks turn orange live. `GET /api/community/seen?id=` is for the writer or the team only; members who hide their online status are counted but not named for non-team.
- Delete forever: `POST /api/admin/community/purge` (owner/admin/manager only, only messages already deleted; `{id}` or `{room}` for up to 300 at a time). Removes reactions, the row and the R2 photo (if no other message or profile uses it) and sends `{t:'gone'}`.
- Donate: room flag `donate` (NULL = on for General only) shows a Donate button in the room header (links to `#donate`); team posts can carry `cta: 'donate'` (button in the bubble).
- Chat design: `lookOf()` checks every look. Order: member `comm_members.prefs` > room `comm_rooms.look` > settings `look`. Walls: brand, plain, dots, waves, grid, night, sand, paper (+ own photo for members); bubble colours: orange, sunset, charcoal, gold, navy, cocoa. Applied as `data-wall`, `data-accent`, `data-size`, `data-shape` on `.cm-app`.
- Suggestion box: `POST /api/community/suggest` (signed in or not; anonymous keeps no member, name or email), D1 table `comm_suggest`, setting `suggest` (on/off), 5 per 10 minutes per address, 500 a day; Admin > Community > Suggestion box.
- AI helper (`POST /api/admin/community/ai`, owner/admin/manager/editor): uses `@anthropic-ai/sdk` (package.json `dependencies`) with model `claude-opus-5-6`, server-side fallbacks on, effort low (medium for summaries and reports). Needs the Worker secret `ANTHROPIC_API_KEY`; without it the page explains how to switch it on. Daily limit setting `aiDaily` (default 100, counted in `comm_kv` `ai:<date>`). Member text is fenced in tags as material, never instructions; it never writes Ibibio, and Yoruba/Igbo/Hausa output must be checked by fluent speakers. Claude Opus 5.6 needs the Anthropic organisation's data retention set to 30 days (not zero data retention).

## Community: private rooms, applications, invite links (release 2026.12.25.3)
- The Team label (`team` in messages and member lists) shows only in Announcements for members; elsewhere team members look like everyone else. The admin pages always see it. The member's own side panel no longer shows a Team badge.
- Team members (`comm_members.team`) enter every room straight away, also request and invite rooms, without applying.
- Private rooms: `comm_rooms.private` (Volunteers is made private once, with `show_count = 0`). Non-team members get no member list (`members` returns `{private: true, members: [], total}`), `roomsFor` sends `members: null` unless the team ticked "Show the number of members" (`show_count`), and "Seen by" names nobody to non-team members there.
- Request rooms take an application: `POST /api/community/room/join` with `app: {why (10+ chars, required), skills, when, town, phone}`, stored as JSON in `comm_room_members.app`, shown in Admin > Community > Join requests. Approving or adding someone sends them a push notification.
- Invite links: D1 table `comm_invites` (code, room, uses, max_uses, expires, off). Admin > Community > Rooms > "Invite links" (`POST /api/admin/community/invites` with `make`/`off`). The link is `/?cmi=CODE#community`; the site keeps the code in sessionStorage, removes it from the address and calls `POST /api/community/invite` once the person is signed in.


## Community: volunteer ID check, men-only rooms, polls (release 2026.12.25.4)
- Rooms with `comm_rooms.vet` (Volunteers, set once) need an identity check in the application: WhatsApp (required), other phone, date of birth (minAge to 110), address + state + LGA, emergency contact (name, relation, phone that differs from the WhatsApp), ID type (voters, nin, drivers, passport, other) and two photos. The page uploads them first with `POST /api/community/vfile?kind=id|face` (4 MB, JPEG/PNG/WebP, 12 per 10 minutes) to private R2 `vapp/<id>` (never served by `/api/community/img`), table `comm_vfiles`. The join stores the contact part in `comm_room_members.app` and the private part (dob, ID type, file ids, consent time) in `comm_room_members.vid`.
- Who sees what: face photo, phones, address and emergency contact for every Community admin role; ID card and date of birth only for `ID_ROLES` (owner, admin). Pictures are opened with `POST /api/admin/community/vfile {id}` (no-store; ID openings logged `id_viewed`), `del: true` deletes an ID now (owner/admin).
- Keeping: decline deletes the pictures at once; leaving, removal or a ban set `drop_at` = 30 days; approve/add/unban clears it. `sweep()` runs from the every-minute cron (50 a run) and also removes pictures never used in an application after 2 days.
- Men's Outreach (`men`, open room, `comm_rooms.audience = 'men'`; the team can make any room men-only or women-only). Joining asks once to confirm (`confirm: 'm'|'f'`), saved as `comm_members.gender`; a member already saved as the other gender is refused, also through invite links. Only the team changes it (`action: 'gender'`, the person leaves rooms they no longer fit). Team members enter all rooms.
- Polls and programme cards: messages with `comm_msgs.poll` JSON (`{kind:'poll'|'event', q, opts, multi, when, place, note, closed}`), votes in `comm_votes` (indexed). `POST /api/community/vote {id, opts}` or `{id, close}` (writer or team). Members see counts; the admin pages also get `who` (names per answer). Programme cards (Going / Maybe / Can't come) are team only; members and the team make polls. Live update event `{t:'poll'}` (never carries `mine`). Polls cannot be edited.
- Flyer kit: Admin > Community > Rooms > "Flyer link and QR code" (`POST /api/admin/community/flyer`, SVG QR from `worker/src/qr.js`) for `/#community/<room>`.

## Daily Word: automatic verses, greetings, reminders and birthdays (release 2026.12.27.1, D1 like the other new features)
- Worker: `worker/src/devotion.js` (`makeDevotion`), words and the Good News verse library in `worker/src/devotion-lib.js` (under 500 verses, the American Bible Society allowance; the credit line `GNT_CREDIT` must show wherever verses appear: website card, emails). The owner should check verse wording against a printed Good News Bible; the admin can edit every verse.
- The every-minute cron runs `DEVOTION.tick` in Nigeria time (UTC+1): morning word 06:00 (themed by weekday), Wednesday 05:30 prayer and fasting (replaces the morning word), Friday 17:00 weekend, Saturday 18:00 Sunday preparation, special days (New Year, Workers' Day, Children's Day, Independence, Christmas Eve, Christmas, 31 Dec, Good Friday, Easter by `easterMd`) replace the regular message. Birthdays 07:00 and "time with us" 09:00 (1 week, 1–11 months, yearly) are personal, 20 a minute (free-plan subrequest limit). A slot more than 3 hours late is skipped. Each slot is claimed once per day in `dv_kv` (`claim:<day>:<slot>`), so it is never sent twice.
- Channels: FCM topic `updates` (counted in `app_push_msgs`), the read-only Community room `daily` ("Daily Word", posted as member `ubf-daily` "UbongRich Foundation" by `COMMUNITY.autoPost`, no extra Community push), the website (`GET /api/devotion/today`, cached), email (`NEWS.autoSend`: Monday "Word for the week" if `weekly`, and special days; within the email day cap) and birthday emails to Community members.
- D1 tables `dv_kv`, `dv_log`, `dv_people` (device id, push token, birthday `MM-DD`, first day, last milestone). `POST /api/devotion/me {d,t,b,f}` saves them; the site sends it only when notifications are on. `comm_members.bday` (profile, or taken once from a volunteer's date of birth).
- Website: `src/website/features/daily-word/` (card `#dwhome` under the greeting banner; personal birthday and milestone messages worked out on the phone from `ub_bday` and `ub_first`; `ub_first` only after "Accept all" or with notifications on; `?word=1` scrolls to the card). Community profile has a birthday field.
- Admin > Website > Daily Word (`src/admin/website/daily-word.js`, area `dailyword`; viewer looks, owner/admin/manager/editor change): on/off, channels, times, every message (versions take turns week by week; `{name}`, `{n}`), verses, preview, send now (never emails), history. Routes `/api/admin/devotion/info|save|preview|send`.
- Tests: `worker/test-devotion.mjs` (run by `worker/test.mjs`). Privacy and Cookie Policies have a Daily Word section; chatbot QA has two entries.
- Release 2026.12.27.2: smaller card design (head with icon, verse in a quote panel, "Good News Translation" caption); a notice `.dw-toast` under the header once per new word (`ub_dw_seen`), not while the opening screen, cookie notice, notifications card or a pop-up is open, and not when the card is already on screen; "Read" scrolls the card just under the header (`goCard`). Admin phone menu closes on any tap of a page in it, outside it (`#side-bg` shade) or Escape (`internet-signal.js`). Release 2026.12.27.3: `#side-bg` must sit inside `#app` right before `#side` (`#app` has `z-index:1` in admin-motion.css, so a shade on `body` covered the menu and blocked it); `goCard` scrolls, measures the card against the header and corrects (works with the wide-screen zoom and browser zoom).

- 2026.12.31.1: "Who reads the audiobook" is now read live from the book (liveNarr in the Worker, 1-minute cache) for My books (/api/library/me) and the player (/api/books/audio/list). Orders still keep `narr` from the day of purchase, but it is only a fallback. The listen page cover (lsCover) is redrawn when the book list arrives after the player opened.
