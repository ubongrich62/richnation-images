# UbongRich Foundation: website, donation page, admin

One Cloudflare Worker serves the website (`public/`) and the secure donation API (`/api/*`). Firebase provides sign-in and databases. Paystack takes payments.

## What is where
- `src/` **edit the website and admin here**: one folder per page, section and feature (guide: `src/README.md`). `build.mjs` joins them into `public/index.html` and `public/admin/index.html`; Cloudflare runs it before every deploy.
- `public/index.html` the whole site, including the donation page (`#donate`, black and orange by default with a Dark/Light display preference saved on the visitor's device), the thank-you page (`#thanks`) and the admin (open `/?admin`).
- `worker/src/` the donation API: `index.js` (routes), `firestore.js` (database client), `lib.js` (validation, Paystack, PDF receipt, email).
- `firestore.rules` donation data is private. `database.rules.json` rules for the website editor (Realtime Database).
- `worker/test.mjs` 30 automated checks against mock Paystack/Firestore/email (`npm test`).

## API
`GET /api/donation-settings` · `GET /api/projects/active` · `POST /api/payments/initialize` · `GET /api/payments/verify` · `POST /api/payments/webhook` · `GET /api/payments/receipt` · `POST /api/donations` (voluntary monthly/Hope Partner pledges, no payment) · `POST /api/in-kind-donations` · `POST /api/corporate-enquiries`

## New in this update
- **Always the latest pages.** The site keeps your last published changes on each visitor's device and shows them straight away behind a short loading screen, so the old built-in text no longer flashes before the updated version. The site and admin pages are served with no-cache headers.
- **Video showroom** sits at the top of each page by default. In *Video showroom* choose the entrance animation, moving colour effects (aurora, sunset, ocean, fire, galaxy, holographic, neon, gold, glitch and more), heading font and colour animation, layout and size. Each video can be placed on any page (or every page) and in any position with the **Move** button. Press **Preview** before saving.
- **Scriptures and verse pop-ups** (new menu item). The home page has a slideshow of the 14 mission scriptures; the donation page shows Isaiah 58:10, 1 John 3:17-18, Proverbs 11:25, Proverbs 22:9 and Galatians 6:2 in bold. Each set can be a slideshow, ticker, cards, pop-up or corner card, on any page and position, with its own design, font, animation, timing, how often it shows and for how long.
- **Positions on every page.** *Pages and layout* now lets you reorder or hide the sections of every page, and place blocks after any section. On the website itself (`/?admin`), **Style / position** changes alignment, size, colour and visibility of any text, and pictures get **Size, position, hide**.
- **Finance** is now an account history like a bank statement: money in (green), money out (red), running balance per currency, filters, search, CSV and print. *Record money in* and *Record money out* work even if the server is not reachable (they are kept in the website database).
- **Notification bell** in the top bar with the number of new gifts, messages, offers and enquiries, a list of the latest items and *Mark all as read*. The browser tab and installed app icon also show the number.
- **Google notifications** (Firebase Cloud Messaging) to phones and computers, even when the portal is closed. Set up once under *Alerts and notifications*.
- **System check** on the dashboard says exactly what is not connected (Worker, database, roles, payments, alerts) and how to fix it. "Request failed" errors are replaced with clear messages.
- **Website analytics** are recorded even when the Worker is not reachable (counts go to the website database), and the analytics page combines both sources.

### Why "Request failed" and empty analytics happened
The admin portal and the website call the Cloudflare Worker at `/api/...`. If the site is opened from an address where the Worker is not deployed (for example Firebase Hosting or a static host), those calls get an HTML 404 page and every action failed with "Request failed", and no visits were counted. Deploy the Worker (`npx wrangler deploy`) and open the site and portal from the Worker's address or the custom domain attached to it. The dashboard's System check confirms it.

### Turning on Google notifications
1. Firebase console > Project settings > Cloud Messaging: make sure **Firebase Cloud Messaging API (V1)** is enabled. Under **Web Push certificates** press **Generate key pair** and copy the key.
2. In the portal: *Alerts and notifications* > 3 > One-time setup: paste the key and press **Save key**.
3. Publish the updated `firestore.rules` and `database.rules.json` (Firebase console or `firebase deploy --only firestore:rules,database`).
4. `npx wrangler deploy` (the Worker sends the notifications with the same service account; `FIREBASE_DATABASE_URL` is set in `wrangler.jsonc`).
5. On each phone or computer: open the portal and press **Turn on Google notifications on this device**, then **Send a test alert**. iPhone/iPad: Safari > Share > Add to Home Screen, then use the portal from that icon.

## New in this version
- **Display Dark / Light on every page.** Header button, footer switch and the donation pages share one preference saved on the visitor's device. Admin > Settings can set the default for new visitors.
- **Any currency.** Donors can pick any currency from the live exchange-rate list. If Paystack cannot charge it directly, the Worker converts it (server-side, using ExchangeRate-API) into a currency you can charge. Set `chargeCurrencies` in Admin > Donations > Donation settings (default `["NGN"]`; add `"USD"`, `"GHS"`, `"KES"`, `"ZAR"` only after Paystack has enabled them on your account). Donors see the converted amount before paying, and the receipt records both amounts.
- **WhatsApp messages written for the donor.** Contact page, bank-transfer gifts and confirmations open WhatsApp with name, email, phone, country and a ready message. The donor only presses Send (WhatsApp does not allow a website to send for them).
- **Supporter profiles** (Admin > Supporters): contact details, optional home address, registration date, support categories, donation history, pledges, communication preferences with timestamps, internal notes and an activity history. Created automatically by the Worker.
- **FAQ, Privacy Policy and Terms and Conditions** pages. The legal pages are plain-language drafts: have a qualified lawyer review them before relying on them.

## Alerts, analytics, pop-ups, finance figures and the style studio
- **Alerts so nothing is missed:** the portal shows a notification bar, menu badges, an optional sound and browser notifications. For your phone, set up the free Telegram bot (Admin > Alerts and notifications explains each step): `npx wrangler secret put TELEGRAM_BOT_TOKEN`, then put your chat ID(s) in `TELEGRAM_CHAT_IDS` in `wrangler.jsonc` and deploy. You get an instant alert for every verified gift, pledge, item offer, corporate enquiry and website message, plus the same by email.
- **Website analytics** (Admin > Website analytics): visitors, visits, page views, average time on site, daily, weekly and monthly traffic, devices (phone, tablet, computer), countries, where visitors came from (Facebook, YouTube, search engines, other sites, direct), most viewed, first and last pages, how far people scroll, busiest hours and key actions. Counters only: no IP addresses or names. Visitors who send Do Not Track are not counted. The Privacy Policy page explains this.
- **Pop-ups and ads:** picture, video or text pop-ups with size, position, entrance effect, delay, how long they stay, how often they appear, dates and which pages.
- **Giving figures:** Admin > Finance and public figures. Record spending, choose categories, and switch the public Donated / Spent / Remaining panel on or off and where it appears (off by default). Totals update by themselves when gifts are verified, refunded or recorded.
- **Pages and layout:** choose what shows on the home page and in what order, and add blocks (heading, text, pictures, video, buttons, cards linking to other pages, gallery, countdown, giving figures, banner) to any page. Existing page text and pictures are edited with the page editor (`/?admin`), including the Privacy Policy.
- **Video showroom, Style studio, Outreach manager, Announcement bar:** a cinema-style video player with size and look controls; colour grading, lighting and motion effects with a live preview; a complete outreach page editor with updates feed, flyers, gallery and programme; and a site-wide announcement bar.

## Admin portal (`/admin`)
Sign in at `https://YOUR-SITE/admin/` with a Firebase email and password. It is not linked from the public site and search engines are told to skip it.
- **Dashboard:** verified gifts (all and last 30 days), awaiting payment, stuck payments, failed attempts, pledges, supporters, new item offers and enquiries, a 12-month chart and the latest gifts.
- **Donations:** search and filter, full record, receipt PDF, CSV export, **Record a gift** (for bank transfers, cash or cheques you confirmed yourself: creates the receipt number and can email the donor) and **Mark cancelled / refunded** with a note. Refunds are record-keeping only: send the real refund from Paystack or your bank.
- **Supporters, Item offers, Corporate enquiries:** profiles, internal notes, status tracking (new, contacted, and so on) with notes, WhatsApp and email shortcuts.
- **Website:** Messages, Stories and updates, Videos, Impact numbers, Site settings, and a link to the visual page editor (`/?admin`).
- **Administration:** Donation settings (currencies, amounts, projects), Team and roles, Audit log of every gift recorded and status changed.
- **Roles** (Firestore `admins/{uid}.role`): `owner` and `admin` everything; `finance` donor data and recording gifts, no content or settings; `editor` website content only. Editors and admins also need Realtime Database `admins/{uid} = true` for website content. Every action that changes money records is checked by the Worker, which verifies the Firebase sign-in token and the role, and is written to the audit log.

## Safety rules built in
- The Paystack secret key lives only in a Worker secret. The browser redirect is never treated as proof of payment.
- A donation becomes "successful" only after the Worker verifies it with Paystack and the amount, currency and reference match. Webhook signatures (HMAC-SHA512) are checked. Duplicate webhooks cannot create a second receipt or email (checked with a record version).
- Receipt numbers look like `URF-REC-2027-000001`. Gaps are possible in rare race conditions; duplicates are not.
- Monthly support does NOT charge automatically. It is a voluntary pledge, or a first payment you choose to make now.
- Item donations and corporate enquiries are saved as submissions, never as paid donations.
- Optional consent boxes are unticked by default, are never required, and are stored with timestamps.
- Visitors cannot read any donor data. Only staff listed in Firestore `admins/{uid}` can read it in the admin.

## Set up (do these in order)
1. **Firebase console**
   - Build > Firestore Database > Create database (production mode). Pick a region near your visitors. It cannot be changed later.
   - Rules tab: paste `firestore.rules` > Publish. Realtime Database > Rules: paste `database.rules.json` > Publish.
   - Authentication > enable Email/Password and turn OFF "Enable create (sign-up)". Add your admin user and copy their UID.
   - Add the admin in BOTH places: Realtime Database `admins/<UID> = true`, and a Firestore document `admins/<UID>` with a field `role` = `admin`.
   - Project settings > Service accounts > Generate new private key. This file is full access to your project: keep it secret, never commit it.
2. **Cloudflare** (`npm install`, then `npx wrangler login`)
   - `npx wrangler secret put PAYSTACK_SECRET_KEY` (use a **test** key `sk_test_...` first)
   - `npx wrangler secret put FIREBASE_SERVICE_ACCOUNT` (paste the whole JSON from step 1)
   - Optional email: create a free Resend account, verify your sending domain, then `npx wrangler secret put RESEND_API_KEY` and set `EMAIL_FROM` in `wrangler.jsonc`.
   - Set `SITE_URL` in `wrangler.jsonc`, then `npx wrangler deploy`. The site appears at your `workers.dev` address. When ubongrichfoundation.com is added to Cloudflare, attach it as a custom domain and update `SITE_URL`.
3. **Paystack dashboard** (test mode): Settings > API Keys & Webhooks > set the webhook URL to `https://YOUR-SITE/api/payments/webhook`.
4. In the admin (`/?admin`) > Donations > Donation settings: set amounts, currencies and active projects.
5. Add a Cloudflare rate-limiting rule for `/api/*` (Security > WAF) for extra protection. The Worker also has a basic limit built in.

## Test before going live (Paystack test mode)
Page loads on a phone; each of the six support types; validation messages; custom amount; project selection; item offer; corporate enquiry; a test payment with a Paystack test card; the thank-you page and PDF receipt; refresh the thank-you page and a replayed webhook (no second receipt); records appear in the admin; a signed-out visitor sees no donor data.

## Going live
Only after you approve the test results: `npx wrangler secret put PAYSTACK_SECRET_KEY` with your live `sk_live_...` key, and switch the Paystack webhook to live mode. The donation page shows a "Test mode" notice automatically until then.

## Pictures in Cloudflare R2 (optional, recommended)
Visitors already get the site text and pictures from Cloudflare (`/api/content` and `/api/media/<id>`). To also store new uploads in Cloudflare R2 instead of Firebase:
1. Cloudflare dashboard → **R2 Object Storage** → **Create bucket**, name it `ubongrich-media` (location: Automatic). R2 is free up to 10 GB stored; Cloudflare may ask you to add a payment card to switch R2 on.
2. Add this line to `wrangler.jsonc` (after the `"assets"` line) and save it to the repo: `"r2_buckets": [{ "binding": "MEDIA", "bucket_name": "ubongrich-media" }],`
3. Cloudflare rebuilds the site. From then on, admin uploads go to R2, and older pictures are copied into R2 the first time someone views them (the Firebase copies are kept).
Do step 2 only after step 1: if the bucket does not exist, the rebuild fails (the live site keeps running the previous version).
Until then, uploads are saved in Firebase exactly as before. Note: the admin backup download does not include pictures stored in R2; they stay in the bucket.

## Visitor analytics in Cloudflare D1
Visitor counts are saved in Cloudflare D1 (free: 100,000 rows written a day) so Firebase stays inside the free Spark plan.
1. Cloudflare dashboard → **Storage & Databases** → **D1 SQL database** → **Create**, name it `ubongrich-db`. Copy its **Database ID**.
2. Add to `wrangler.jsonc` (with your ID): `"d1_databases": [{ "binding": "DB", "database_name": "ubongrich-db", "database_id": "YOUR-ID" }],`
3. The tables are created automatically the first time a visit is counted. Older analytics stay in Firebase and the admin shows both together.
Until then, counts are saved to Firestore in batches (about one write every 20 seconds).

## Costs
Nothing here needs a paid plan to start: Cloudflare Workers Free, Firebase Spark (free) for Firestore/Auth/Realtime Database, Resend free tier for email. Paystack charges its normal per-transaction fees on payments. If traffic grows past free limits you will be told by those services; nothing is switched on automatically.

## Not done / limits
- Automatic recurring card charges (needs Paystack plans and a separate consent flow).
- Receipts are plain PDFs created by the Worker without your logo image.
- R2 file storage is not used because nothing here needs it.
- Live payments, emails and Firestore have not been tested from this build environment.
