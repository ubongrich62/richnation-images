# UbongRich Foundation website: security assessment and hardening report

Date: 14 December 2026. Health check version after this update: `security1`.

This report covers the code in this package: the public site (`public/index.html`), the admin portal (`public/admin/`), the Cloudflare Worker API (`worker/`), the Firebase rules (`firestore.rules`, `database.rules.json`) and the deployment settings. Testing was done on copies of the site in an isolated test environment. Nothing was run against the live website, and no live data was read, changed or deleted.

**Status labels**

- **Implemented and tested**: the control is in the code and an automated test proves it works.
- **Implemented**: the control is in the code but could only be checked by reading it.
- **Needs your setup**: the control needs a setting in Cloudflare, Firebase or GitHub that only you can change. The steps are in section 4.
- **Risk remains**: the problem is reduced but not fully removed. Section 5 explains why.

No website can honestly be called "100% secure". This report says what is protected, how it was tested, and what is still open.

---

## 1. What the inspection found

### Already strong before this update (kept as is)

- **Admin actions are checked on the server.** Every one of the 15 admin API actions verifies the Firebase sign-in token (signature, project, issuer and expiry) and then reads the person's role from the database. Editing the page, the URL, local storage or the request cannot give anyone extra access.
- **Database rules deny by default.**
  - Firestore and the Realtime Database refuse everything that is not explicitly allowed.
  - Nobody can give themselves a role, and roles can't be changed from the browser at all, not even by the owner.
  - Donations, the audit log and payment records can be written only by the server.
- **Payments are verified on the server.**
  - Every payment is confirmed with Paystack's API before it counts.
  - The Paystack webhook is checked with an HMAC signature, compared in constant time.
  - Amounts are recalculated on the server, never trusted from the browser.
  - The Paystack secret key lives only in Cloudflare.
- **No secrets were found in the code or anywhere in git history.** The only matches were placeholders in `.env.example`. `.gitignore` already excludes `.env`, `.dev.vars`, `*.pem` and service-account files.
- **Input checks and output escaping.**
  - Every API endpoint validates field types, lengths and allowed values, and has request size limits.
  - Bot honeypot fields are in place.
  - Text from visitors (messages, chats, reviews, orders) is escaped before it is shown in the admin portal.
  - Firestore is accessed through structured API calls, so there is no query-language injection.
- **Errors are generic.** Error messages never include stack traces or internals.
- **E-book downloads are protected.** They use random 32-character tokens compared in constant time, are limited to 25 downloads, and are blocked until payment.
- **Rate limits already existed** on donations, chat, reviews, orders, contact pings and downloads.
- **CORS is closed.** Other websites get no cross-origin permission unless listed in `ALLOWED_ORIGINS`.
- **CSRF does not apply to the admin.** The admin API uses `Authorization: Bearer` tokens, not cookies, so another website cannot make a signed-in admin's browser perform actions.

### Problems found and fixed in this update

| # | Problem | Severity | Fix | Status |
|---|---|---|---|---|
| 1 | No security headers on the site: no CSP, HSTS, framing protection or Permissions-Policy. This left clickjacking open and made any injected script harder to contain. | High | Strict headers in `public/_headers` for every page, and on every API response. | Implemented and tested |
| 2 | Admin sessions never expired. A signed-in laptop stayed signed in for good. | High | Sign-out after 30 minutes without activity, with a warning 2 minutes before. A 12-hour maximum session, enforced in the browser **and on the server**. | Implemented and tested |
| 3 | No two-step sign-in (MFA). | High | TOTP two-step sign-in (authenticator app): set it up on the new Account security page, and the sign-in page asks for the code. The server can require it with `REQUIRE_MFA=true`. | Implemented and tested; needs your setup |
| 4 | No alerts for admin sign-ins or failed sign-ins. | Medium | Every sign-in goes to the Audit log. A sign-in from a new device or country, and 5 failed attempts in 15 minutes, send an alert (email, Telegram, push). Emails in alerts are masked (`bo***@domain`). | Implemented and tested |
| 5 | Unlimited password guessing on the sign-in page. | Medium | After 3 failures the page pauses for 30 s, then 60 s, 120 s and so on, up to 15 minutes. Firebase also blocks repeated guessing on its own servers. | Implemented and tested |
| 6 | E-book uploads trusted the file type the browser claimed, so a renamed program could be stored as a "PDF". | Medium | The server checks the file's first bytes (`%PDF-` for PDF, a ZIP header for EPUB). | Implemented and tested |
| 7 | Any admin could save any kind of data as a "picture" in `media`, including HTML or SVG, which can carry scripts. | Medium | The database rule now accepts only JPEG, PNG, WebP or GIF image data. | Implemented and tested (emulator) |
| 8 | The root `wrangler.jsonc` still had empty `ALLOWED_ORIGINS`, `EMAIL_FROM` and `TELEGRAM_CHAT_IDS` and no `keep_vars`. A build from the repository root would wipe your saved Cloudflare settings. | Medium | Synced with the package copy: empty values removed, `keep_vars: true` added. | Implemented |
| 9 | The public `/api/health` check showed internal database error text. | Low | Now says only `failed`; the details go to the private Worker log. | Implemented and tested |
| 10 | Two admin actions had no rate limit (recompute totals, test alert). | Low | Limits added. | Implemented and tested |
| 11 | The contact form accepted any text as an email address. | Low | The database rule now requires a valid email format. | Implemented and tested (emulator) |
| 12 | No lockfile: each build installed whatever tool versions were newest that day. | Low | `package-lock.json` added; `npm audit` reports 0 known vulnerabilities. | Implemented and tested |
| 13 | No easy way to back up website content. | Medium | "Download website backup" on the Account security page saves pages, stories, impact numbers, settings and pictures as one JSON file. | Implemented and tested |

The rules testing also caught a mistake of my own before it shipped: the first version of the new email rule used `\s`, which Realtime Database rules do not support. That rules file would have been refused at deploy. It was fixed and re-tested on the emulator.

---

## 2. Status by area

### Admin protection

| Control | Status |
|---|---|
| Server-side check of every admin action (token plus role) | Implemented and tested (already present; new attack tests added) |
| Role-based access (owner, admin, finance, editor) with least privilege | Implemented and tested |
| Roles cannot be changed from the browser or by editing requests | Implemented and tested |
| Two-step sign-in with an authenticator app | Implemented and tested; needs your setup (section 4.1) |
| Server can require two-step sign-in (`REQUIRE_MFA`) | Implemented and tested; switch on after every admin has enrolled |
| Inactivity sign-out after 30 minutes, with warning; works across tabs | Implemented and tested |
| Maximum session of 12 hours, enforced on the server (`ADMIN_SESSION_HOURS`) | Implemented and tested |
| Failed sign-in pause (3 failures, then increasing waits up to 15 minutes) | Implemented and tested (browser); Firebase also throttles on its servers |
| Failed sign-in alerts and audit entries | Implemented and tested |
| Sign-in notifications: audit log for all, alert for a new device or country | Implemented and tested |
| Strong password rules (12 or more characters, mixed case, number, symbol, no email name, no common words) on the new Change password form | Implemented and tested; also set Firebase's password policy (section 4.2) so it applies everywhere |
| Password change needs the current password (and the code, if two-step is on) | Implemented and tested |
| Secure password reset | Firebase emails a one-time link; the page does not reveal whether an account exists |
| Secure sign-out: clears the screen, session storage and the Firebase session | Implemented and tested |
| Session hijack protection | Tokens last 1 hour and are re-checked on every request; HTTPS only (HSTS); no cookies to steal; CSP limits where scripts can load from |

### AI-assisted and automated attacks

| Attack | Protection | Status |
|---|---|---|
| Credential stuffing, brute force | Firebase server throttling, the page pause, failure alerts, two-step sign-in | Implemented; tested |
| SQL or NoSQL injection | Typed REST calls with validated values, and strict id patterns (for example `UBK-` plus 16 characters) | Implemented and tested |
| XSS (cross-site scripting) | Escaping on output, CSP (`object-src 'none'`, script hosts allowlisted, `base-uri 'self'`), image-only media rule | Implemented and tested; see section 5 on `'unsafe-inline'` |
| CSRF | Bearer-token admin API, so CSRF does not apply; `form-action 'self'` | Implemented |
| SSRF | The Worker only calls fixed hosts (Paystack, Google, Resend, Telegram, your database). Visitor input never chooses a URL the server fetches. | Implemented (checked by reading the code) |
| RCE, directory traversal | No `eval`, no server file system; ids checked against strict patterns (traversal test refused) | Implemented and tested |
| Privilege escalation, auth bypass | Forged, expired, other-project and future-dated tokens, and fake role claims, are all refused | Implemented and tested |
| API abuse, bots | Per-address rate limits, honeypots, size limits, bot user-agents ignored by analytics | Implemented and tested; add Cloudflare WAF and Bot Fight Mode (section 4.4) |
| Unauthorised uploads | Admin-only, file signature checks, size caps (20 MB e-books, 1 MB images) | Implemented and tested |
| Scraping | `robots.txt` blocks AI-training crawlers; the Terms forbid bulk copying; the admin and API are not indexed | Implemented; robots rules are voluntary, so a WAF is needed for real enforcement |

### Firebase and the database

- Firestore and Realtime Database rules deny by default. Users cannot change their own roles, and every collection was tested with 50 authorised and unauthorised cases on the official emulator. **Implemented and tested.**
- The Admin SDK and service-account key are used only inside the Worker (a Cloudflare Secret). Nothing secret is in the website code. **Implemented.**
- The Firebase web settings (`apiKey` and so on) in the page are public identifiers by design, not secrets. Protection comes from the rules, plus App Check once you enable it (section 4.3). **Needs your setup.**
- Firebase Storage is not used, so no Storage rules are needed.

### Intellectual property

- **Copyright and legal notices:** the footer copyright and the Terms "Our content" section already existed. The Terms now also forbid security testing without permission and automated bulk copying or AI training. **Implemented.**
- **Paid e-books:** delivered only through private, token-protected, count-limited server downloads. The file parts are not readable from the browser (emulator test). **Implemented and tested.**
- **Business logic** (payments, totals, verification, receipts) runs on the server.
- **What cannot be protected:** a page's HTML, CSS and JavaScript must be sent to the browser to work, so they can always be viewed. That is how the web works, not a gap in this site.

### API and server

All of these are **implemented and tested**:

- Authentication on admin endpoints.
- Validation and size limits.
- Rate limits.
- Closed CORS.
- Generic errors.
- Audit logging.
- Secrets kept only in Cloudflare.
- Security headers on every response: HSTS, `X-Frame-Options: DENY`, `frame-ancestors 'none'`, nosniff, Referrer-Policy, Permissions-Policy, COOP.

### Infrastructure

| Control | Status |
|---|---|
| TLS / HTTPS | Cloudflare provides it automatically |
| HSTS (1 year, subdomains) | Implemented and tested |
| CSP, nosniff, clickjacking protection, Permissions-Policy, COOP | Implemented and tested (`wrangler dev` confirmed the headers; the browser test found no CSP violations). **The CSP is currently in report-only mode** (`Content-Security-Policy-Report-Only`): the owner reported that admin requests to `/api` were failing after deployment, so it now only reports and does not block while that is diagnosed. Switch it back to `Content-Security-Policy` in `public/_headers` once the browser console shows no "[Report Only]" lines. All other headers stay enforced. |
| Secure cookies | The site sets no cookies; Firebase keeps its session in browser storage |
| DDoS protection | Cloudflare provides it automatically on Workers |
| WAF, bot detection, rate-limiting rules | Needs your setup (section 4.4) |
| DNS security (DNSSEC) | Only needed if you move to your own domain (section 4.8) |
| Monitoring | Worker logs are on (`observability`); audit log; email, Telegram and push alerts |

### File uploads

| Control | Status |
|---|---|
| Type allowlist: e-books PDF or EPUB, pictures JPEG, PNG, WebP or GIF | Implemented and tested |
| File-signature check | Implemented and tested (e-books on the server; pictures are re-drawn through a canvas in the browser, which removes anything hidden, and the database rule enforces the image type) |
| Size limits | Implemented and tested |
| No executables | Implemented and tested (a renamed program is refused) |
| Private storage, downloads only with permission | Implemented and tested |
| Malware scanning | Not built in. Files can only be uploaded by your own staff after signing in, and are checked by type and signature. A virus scanner needs a paid external service, so it is noted as remaining risk. |

### Monitoring and intrusion detection

These are **implemented and tested**, and they appear in the Audit log, with alerts for the serious ones:

- Admin sign-ins, with country and a new-device flag.
- Failed sign-ins (after 3, 5 and 10 failures).
- Admin actions (gifts, statuses, uploads, expenses, settings, recompute).
- Refused requests return 401 or 403 and are visible in the Cloudflare Worker logs.

The audit log never stores passwords, card data or full email addresses for failed sign-ins.

### Backup and disaster recovery

| Control | Status |
|---|---|
| Manual website backup (one click, JSON) | Implemented and tested |
| Export of donations, supporters and orders to CSV | Already present |
| Automated daily backups of Firestore and the Realtime Database | Needs your setup (section 4.5) |
| Protection against deleting backups | Needs your setup (section 4.5) |
| Restore procedure | Section 4.5 |

### Development security

| Control | Status |
|---|---|
| Dependency scanning (`npm audit`: 0 vulnerabilities), lockfile, Dependabot file | Implemented; needs your setup to switch on in GitHub |
| Secret scanning (gitleaks in CI, plus GitHub secret scanning) | Workflow provided; needs your setup |
| Pre-deploy checks (all three test suites) | Implemented: `security-tests/security-checks.yml` |
| Protected deployment credentials, branch protection, review before merge | Needs your setup (section 4.6) |
| Separate test and live environments | Needs your setup (section 4.7) |

---

## 3. Test results

All results below are from this update, run in an isolated test environment.

| Suite | Result |
|---|---|
| Worker API: payments, books, chat, admin roles and the new security tests | **152 passed, 0 failed** (`node worker/test.mjs`) |
| Firestore and Realtime Database rules on the official Firebase emulator | **50 passed, 0 failed** |
| Admin portal and CSP in a real browser (Chromium) | **25 passed, 0 failed** |
| Earlier site checks re-run (video showroom, photo story, partners band) | All behave as before; no page errors |
| `npm audit` | 0 vulnerabilities |
| `wrangler deploy --dry-run` | Builds successfully |
| Headers served by `wrangler dev` | CSP, HSTS, X-Frame-Options, Permissions-Policy, COOP, nosniff and Referrer-Policy confirmed on `/`, `/admin/` and `/api/*` |

Not tested here, because this test environment cannot reach your live services:

- Real Firebase sign-in with two-step codes against Google's servers. The browser test uses stand-ins with the same API, checked against Firebase's documentation.
- Real email and Telegram delivery.
- The live site.

After you deploy, do the checks in section 6.

---

## 4. What you need to set up (only you can do these)

Never paste a secret key into a chat, an email or the code. Secrets belong only in Cloudflare, under **Settings > Variables and Secrets**, with the type set to **Secret**.

### 4.1 Turn on two-step sign-in (strongly recommended)

1. In the Firebase console, open **Authentication > Settings** and upgrade to **Firebase Authentication with Identity Platform**. It is free for small numbers of users.
2. Enable TOTP. There is no switch for it in the console, so it is done once with Google Cloud Shell (the `>_` button at console.cloud.google.com):

   ```bash
   curl -X PATCH "https://identitytoolkit.googleapis.com/admin/v2/projects/ubongrich-foundation/config?updateMask=mfa" -H "Authorization: Bearer $(gcloud auth print-access-token)" -H "Content-Type: application/json" -H "X-Goog-User-Project: ubongrich-foundation" -d '{"mfa":{"providerConfigs":[{"state":"ENABLED","totpProviderConfig":{"adjacentIntervals":5}}]}}'
   ```

3. Each admin signs in, opens **Account security > Turn on two-step sign in**, scans or types the key in an authenticator app, and confirms with a code.
4. When **every** admin has done step 3, go to Cloudflare, open the Worker's **Settings > Variables**, and add `REQUIRE_MFA` = `true` (Text). From then on the server refuses any admin request from a password-only sign-in.

### 4.2 Firebase Authentication settings

- **Authentication > Settings > Password policy:** require at least 12 characters with upper case, lower case, a number and a symbol, and turn on "Require enforcement".
- **Authentication > Settings > User actions:** untick **Enable create (sign-up)**. By default anyone can create an account in your Firebase project with your public web key. Such accounts can't do anything (the rules block them), but there is no reason to allow them. Add new staff yourself under **Authentication > Users > Add user**.
- **Authentication > Settings > Authorised domains:** keep only your real site addresses (workers.dev, your Netlify address if you use it, and your own domain later). Remove anything you don't recognise.

### 4.3 Firebase App Check

This stops scripts that are not your website from writing contact messages and page counters.

1. **App Check > Register** your web app with **reCAPTCHA Enterprise**.
2. Watch the metrics for a week before turning on **Enforce** for the Realtime Database and Firestore.

The site's code needs a small addition to send App Check tokens. Ask me for it once the reCAPTCHA key exists, and we can test it together before enforcing.

### 4.4 Cloudflare protection (dashboard)

- **Important:** Bot Fight Mode and WAF rate-limiting rules are settings of a *domain you own* in Cloudflare. They do **not** apply to a `workers.dev` address, which runs on Cloudflare's shared zone. (Cloudflare still checks every `workers.dev` request with its Browser Integrity Check, which blocks many crude bots, and DDoS protection is always on.)
- Once you connect your own domain (Workers > your Worker > Settings > Domains & Routes > Add > Custom domain):
  - **Security > WAF > Rate limiting rules:** one rule for paths starting with `/api/` (for example 60 requests per 10 seconds per IP, block for 10 minutes). The Free plan allows one rule.
  - **Security > Bots > Bot Fight Mode:** test it with a Paystack test payment afterwards. It cannot be switched off for single paths, so if Paystack's payment confirmations stop arriving, turn it off again.
- Until then, the Worker's own rate limits are the protection. A stronger version of them, Cloudflare's rate-limiting binding (it works on `workers.dev`), can be added to `wrangler.jsonc`.
- **Account > Members:** turn on two-factor sign-in for your Cloudflare account and for anyone with access.
- **Workers > your Worker > Settings:** check that `PAYSTACK_SECRET_KEY`, `FIREBASE_SERVICE_ACCOUNT`, `RESEND_API_KEY` and `TELEGRAM_BOT_TOKEN` all show as **Secret**, not Text.

### 4.5 Backups and recovery

1. Firebase needs the **Blaze** (pay-as-you-go) plan for automatic backups. The cost for a site of this size is usually cents per month.
2. **Firestore:** open **Firestore > Disaster recovery** (or `gcloud firestore backups schedules create --database='(default)' --recurrence=daily --retention=14w`) to keep daily backups for 14 weeks.
3. **Realtime Database:** open **Realtime Database > Backups** and turn on daily backups.
4. **Protect the backups:** only the owner's Google account should have the Owner role in **Google Cloud > IAM**. Remove anyone who no longer needs access.
5. **Monthly:** click **Download website backup** in Account security, and export Donations, Supporters and Orders to CSV. Keep the files on an encrypted drive.
6. **Restore test (every 3 months):**
   1. Create a second, empty Firebase project.
   2. Import the latest Realtime Database JSON (**Realtime Database > ⋮ > Import JSON**) and restore a Firestore backup into it.
   3. Point a test copy of the site at it and check that the pages and data appear.

### 4.6 GitHub

- Copy `security-tests/security-checks.yml` to `.github/workflows/security-checks.yml` at the top of your repository, and `security-tests/dependabot.yml` to `.github/dependabot.yml`. In `dependabot.yml`, set `directory` to your package folder.
- **Settings > Code security:** turn on **Secret scanning**, **Push protection** and **Dependabot alerts**.
- **Settings > Branches:** add a rule for `main` that requires the "Security checks" workflow to pass, and requires a pull request before merging.
- Turn on two-factor authentication for your GitHub account.

### 4.7 Separate test site (recommended)

Create a second Firebase project (for example `ubongrich-foundation-test`) and a second Worker that uses Paystack **test** keys (`sk_test_...`). Try changes there first, then deploy to the live site.

### 4.8 Your own domain (when you add one)

Turn on **DNSSEC** in Cloudflare DNS, add the new domain to `ALLOWED_ORIGINS` only if another site must call the API, and add it to the Firebase authorised domains.

---

## 5. Remaining risks (honest list)

1. **The contact form and page counters can be written by anyone.** This is how they work without the visitor signing in. The rules limit the size and shape of what can be written, but a determined bot could still send spam messages or inflate visitor counts. App Check (4.3) and the Cloudflare rate limits (4.4) are the fix.
2. **The CSP allows inline scripts (`'unsafe-inline'`).** The site is built as single pages with inline scripts, so removing that would be a large rewrite, which your rules for this work ruled out. The CSP still blocks scripts from unknown websites, plugins, `<base>` hijacking and framing by other sites, and all visitor text is escaped.
3. **The browser-side sign-in pause can be bypassed** by someone who calls Firebase directly. Firebase's own server throttling, the password policy (4.2) and two-step sign-in (4.1) are what really stop password guessing.
4. **The rate limits inside the Worker are per server instance.** Cloudflare runs many instances, so these are a first line only. The Cloudflare WAF rules in 4.4 are the reliable limit.
5. **No virus scanning of e-book uploads.** Only signed-in staff can upload, and file signatures are checked.
6. **Book orders (names and delivery addresses) are visible to editor and finance staff,** because both roles handle book orders today. If you want stricter separation, tell me which role should lose access.
7. **Until 4.1 is done, admin accounts rely on passwords only.**
8. **Automatic backups are not on until 4.5 is done.**
9. **The public health check shows which services are switched on** (for example "payments: live"). It shows no keys or details. It is kept because the admin dashboard uses it.

---

## 6. After you deploy: quick checks

1. Open `/api/health` and confirm `"version":"security1"`.
2. Open the site and press F12. The Console should show no red "Content Security Policy" errors. Play a video in the showroom and make a test donation in Paystack **test** mode if you can.
3. Sign in to the admin portal. A new **Account security** item appears in the menu, and the Audit log shows "admin_login".
4. Leave the admin portal untouched for 30 minutes. It should sign you out, with a warning at 28 minutes.
5. If anything is blocked, send me the exact red Console message, which names the host to allow.

## 7. Files changed in this update

- `worker/src/index.js`, `worker/src/lib.js`: the security controls described above.
- `worker/test.mjs`: 27 new security tests.
- `public/_headers`: security headers.
- `public/admin/index.html`: two-step sign-in, sessions, inactivity sign-out, Account security page, backup, failed-sign-in pause.
- `public/index.html`: one extra sentence in the Terms.
- `public/robots.txt`, `public/.well-known/security.txt`.
- `database.rules.json`: image-only media and valid contact emails.
- `firebase.json`: emulator settings for the rules tests.
- `package-lock.json`.
- `security-tests/` (new): the tests and the GitHub workflow.
- Repository root `wrangler.jsonc`: synced with the package copy.
