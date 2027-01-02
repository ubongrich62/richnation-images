# RichNation Global Limited — Staff Portal

A private website for RichNation staff and management. It covers reports, wallet and withdrawals, the 3-strike system, leave and sick permission, chat, support, the policy handbook and an AI assistant.

**How it is built (plain English)**

| Part | What it does | Where it lives |
|---|---|---|
| Firebase (free Spark plan) | Email and password login only | Your new Firebase project |
| Cloudflare Worker | The website and all the rules (who can see and approve what) | `src/` and `public/` |
| Cloudflare D1 | The database: staff, reports, wallet ledger, strikes, leave, chat | `schema.sql` |
| Cloudflare R2 | Private file store: uploaded reports, ID cards, doctor's notes | Bucket `richnation-staff-files` |
| Workers AI | The staff assistant chatbot | Built into Cloudflare |
| Durable Object | Live chat and instant notifications | `src/hub.js` |

Nobody can create their own account. HR adds a staff member first, then that person "activates" with the same email.

---

## 1. Create the Firebase project (login only) — about 5 minutes

1. Go to <https://console.firebase.google.com> and click **Add project**. Name it, for example, `richnation-staff`. Google Analytics is not needed.
2. Open **Build → Authentication → Get started**, then enable **Email/Password**. Leave "Email link" off.
3. Open **Authentication → Settings → Authorized domains** and add the web address the portal will use (for example `staff.richnationglobal.com`). Remove any domain you don't use.
4. Open **Project settings (⚙) → General → Your apps → Web app (</>)** and register an app. Copy the `apiKey`, `authDomain`, `projectId` and `appId`.
5. Optional but recommended: **Authentication → Settings → User actions**: turn off "Enable create (sign-up)" **only after** every staff member has activated. Until then leave it on, because activation uses it.

These Firebase values are not secret. They are protected by the authorized domains and by the server checking every login.

## 2. Fill in the settings

**`public/js/config.js`**: paste the four Firebase values.

**`wrangler.toml`** → `[vars]`:
- `FIREBASE_PROJECT_ID`: the Firebase project ID.
- `ALLOWED_ORIGINS`: leave empty unless the website is uploaded separately (see step 6).

## 3. Create the Cloudflare parts (one time)

Run these in the `staff-portal` folder. `npx wrangler login` opens your browser so **you** can sign in to Cloudflare.

```bash
npm install
```

```bash
npx wrangler login
```

```bash
npx wrangler d1 create richnation-staff
```

Copy the `database_id` it prints into `wrangler.toml` (replace `REPLACE_WITH_D1_DATABASE_ID`).

```bash
npx wrangler r2 bucket create richnation-staff-files
```

```bash
npm run db:remote
```

## 4. Add the secrets (never put these in files or Git)

```bash
npx wrangler secret put APP_SECRET
```

When asked, paste a long random password (at least 32 characters). It signs file links and chat tickets. One way to make one:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

The owner's email (the first login with this email becomes Super Admin, and the handbook, rules and departments load automatically). It is kept as a secret so it never appears in Git:

```bash
npx wrangler secret put SUPER_ADMIN_EMAIL
```

Paystack (optional, for one-click payouts):

```bash
npx wrangler secret put PAYSTACK_SECRET_KEY
```

Then in the Paystack dashboard:
- **Settings → API Keys & Webhooks → Webhook URL**: `https://<your-portal-address>/api/webhooks/paystack`
- **Settings → Preferences → Transfers**: turn **off** "Confirm transfers before sending" (OTP). The portal already requires management approval and a fresh password before any payout.

Without Paystack, Finance pays by normal bank transfer and clicks **Mark paid** with the bank reference.

**Phone notifications (required for the app).** The public key is already in `wrangler.toml` (`VAPID_PUBLIC_KEY`). Add the matching private key as a secret. To make a new pair (for example if the private key was ever exposed), run `node scripts/vapid-keys.mjs --env`, put the public key in `wrangler.toml` and the private key here. Everyone then turns notifications on again automatically at their next login.

```bash
npx wrangler secret put VAPID_PRIVATE_KEY
```

**Email to staff (optional, free up to 100 emails a day).** Management messages, instructions and announcements can also go to each person's registered email, in a branded RichNation template.

1. Create a free account at resend.com.
2. **Domains → Add domain** (for example `richnationglobal.com`) and add the DNS records it shows at your domain provider. Wait until it says "Verified".
3. **API Keys → Create API key** (permission: "Sending access").
4. Add it here, and set who the email comes from (it must use the verified domain):

```bash
npx wrangler secret put RESEND_API_KEY
npx wrangler secret put EMAIL_FROM
```

For `EMAIL_FROM`, type for example: `RichNation Global <hr@richnationglobal.com>`. Optional: `EMAIL_REPLY_TO` (where replies go). Until email is set up, the "email" choices are greyed out and messages go to the portal and phones only.

## 5. Publish

```bash
npm run deploy
```

The portal is then live at `https://richnation-staff-portal.<your-account>.workers.dev`. Log in with the owner email first, then add staff under **Management → Staff → Invite staff**.

To use your own address (for example `staff.richnationglobal.com`), open Cloudflare → **Workers & Pages → richnation-staff-portal → Settings → Domains & Routes → Add custom domain**. Then add that address to Firebase's authorized domains (step 1.3).

## 6. (Optional) Upload the website separately

The Worker already serves the website. If you would rather upload the `public/` folder yourself (for example to Cloudflare Pages):
1. In `public/js/config.js`, set `API_BASE` to the Worker address.
2. In `wrangler.toml`, set `ALLOWED_ORIGINS` to the website address, then run `npm run deploy` again.
3. In `public/_headers`, add the Worker address to `connect-src` (for example `connect-src 'self' https://richnation-staff-portal.<account>.workers.dev wss://richnation-staff-portal.<account>.workers.dev …`).

## 7. Extra protection (recommended, free)

- **Rate limiting:** Cloudflare dashboard → your domain → **Security → WAF → Rate limiting rules**. Add a rule: if the URI path starts with `/api/`, allow at most 100 requests per 10 seconds per IP, then block for 1 minute.
- **Cloudflare Access for management (optional):** Zero Trust → Access → Applications. Protect your portal address with a one-time email code for management staff only. This adds a second lock on top of the password.
- **Backups:** every night at 2 am (Lagos time) the whole database is copied to R2 as `backups/YYYY-MM-DD.json`. The last 30 days are kept.

---

## How login works

- **Two separate sites and apps.** Staff use the main address (`/`) and install "RichNation Staff". Management, HR, Finance and Supervisors use **`/manage/`** and install their own app, "RichNation Mgmt". A staff account is refused on the Management site and a Management account is refused on the Staff site; either way the portal shows a button to the right site. Emails and phone notifications open the right site for each person.
- **HR creates the login.** When HR adds a staff member, they set a temporary password (the portal suggests one). At the first login the staff member must choose their own password. If someone forgets it, HR presses "Send password reset link".
- **Management can view staff passwords (company policy).** The Super Admin and Management can press "View password" on a staff page to see that person's current portal password, also after it has been changed. Safeguards:
  - The copy is stored encrypted, and the portal checks it with Firebase before saving it, so it is always the real current password.
  - Every view is written to the Audit log with the viewer's name.
  - Nobody can view the Super Admin's password. HR, Finance and Supervisors cannot view passwords.
  - Staff are asked on every password screen to choose a password used only for this portal. Staff screens do not mention that Management can view it.
- **Authenticator code for Management.** Management accounts also type a 6-digit code from Google Authenticator or Microsoft Authenticator (asked about every 12 hours). The first login shows a QR code to scan. If a manager loses their phone, the Super Admin or Management presses "Reset authenticator" on that person's staff page.
- Every password box has an eye button to show or hide what was typed.

## Currencies & salaries

Staff are always paid in Naira, but anyone can view their wallet in **USD, GBP, EUR, CAD, AED or CNY**. They choose the currency on My wallet; every amount on the screen changes at once (no page reload), with the Naira amount underneath, and the wallet has a converter.

Super Admin, Admin and Finance enter the **parallel-market (black-market) rate** for each currency under **Currencies & salaries** on the Management site. There is no reliable free source that publishes parallel-market rates automatically, so they are typed in by hand; every change is kept in a rate history and the audit log. A currency can only be used once it has a rate.

**Currency rule** (Super Admin and Admin): either **staff choose their own** — each person picks a currency in a pop-up the first time they open the app and can change it on My wallet — or **one currency for everyone**, which staff cannot change. In that mode Management can still tick "Let them choose their own currency" on a person's staff page. Management accounts can always choose.

Payments can be entered in any of these currencies: they are converted to Naira at that day's rate, and the original amount and rate are kept on the payment. Salaries can be set in any currency on each staff page (Super Admin, Admin, HR, Finance), and the **Salaries** tab shows everyone's salary in Naira and in any other currency. The Super Admin's own salary is visible only to the Super Admin.

## Pay types and withdrawals

Each staff member is either on a **fixed salary** or **performance-based** (set in the Pay box on their staff page).

- Fixed salary: they can withdraw any amount from **₦100**.
- Performance-based: Management adds money when approving their report (a "Pay for this report" box) or a finished task (a task can carry a "Pay when approved" amount). Once approved, it builds up in their **Main account** with a progress bar ("Earnings progress"), like a YouTube payment. When it reaches the **payment minimum (₦80,000)**, Management are notified and move it to the Wallet from **Main accounts**; the staff member sees "Payment minimum reached".
- Both minimums are in **System settings**. Every payment, including pay for reports and tasks, still goes through the normal payment approval.

**Monthly payday.** Management sets the payday in System settings (default: the 20th; 0 turns it off). On the 1st, each fixed salary goes into the staff member's Main account and shows as locked until payday. On payday, the nightly job moves what is left into their Wallet. Payday does not move performance pay. Super Admin and Finance can also press **Run payday now** on the Withdrawals page. If "Staff can withdraw on any day" is off, withdrawals open on payday and stay open for five days. Payday no longer sends money to the bank automatically: staff withdraw from their Wallet (from ₦100).

**Earnings panel.** The staff main page shows what is headed their way (or how far they are from the minimum), this month's earnings with a progress bar to the minimum, totals, a six-month chart and recent activity. **Hide amounts** masks every amount on the device, and the **₦ Naira** switch shows everything in Naira without changing the saved currency.

## Look & animations

Super Admin and Management open **Look & animations** in the Management menu to choose the opening animation (full, short or off), the login background (crystals, glow, stars, waves or plain), the portal background, how pages appear (rise, fade, slide, zoom, flip or none), the welcome after login (sparks, confetti, simple or off), card hover, button ripple and shine, glass, and the amount of movement (full, gentle or off). Every choice previews live on your own screen, with buttons to replay the opening, the welcome and a page change. **Save for everyone** applies it to both sites; **Undo changes** and **Original look** go back. Phones set to "reduce motion" always get no animation.

## Managers' own pages

On the Management site, **My account** has Clock in & attendance, My wallet, My leave and My letters, so managers handle their own pay and time without using the Staff site.

## Staff activity (Management only)

Super Admin, Management and HR see **Staff activity** in the Management menu: who is online now, first and last time seen each day, time in the portal, pages opened, messages sent, clock-in times, approximate city (from the internet connection), device and whether the app was used, plus a "read but not replied" list and charts by hour and by day. Open a person for their sessions, pages, average reply time and clock-in places. Only the Super Admin sees the Super Admin's own activity. Page history is kept 120 days and sessions one year. Nothing about this is shown to staff.

**Legal note:** Nigeria's Data Protection Act 2023 expects employees to be told, in general terms, that work systems are logged. A short line in the staff handbook or contract (for example "use of company systems is logged for security and attendance") covers this without showing details in the portal.

## Designs (Graphic Designers)

- Designers open **My designs** (shown to staff whose job title contains "Design" or "Graphic") and upload a finished design: brand, type (flyer, billboard, social media post, YouTube thumbnail, banner, poster, book cover, logo, other), title, note and the file (JPG, PNG, WebP or PDF, up to 25 MB, not compressed).
- Brands by default: RichNation Global Ltd, RichNation Music, RichNation Mall, RichNation Academy, RichNation WBPT Podcast, RichNation Animation, RichNation Stories, UbongRich Foundation, Founder’s books. Management change the list with **Brands** on the Design approvals page.
- **Design approvals** (Management app, Owner and Admins): Approve, Ask for changes or Reject (a comment is needed for the last two). Nobody can approve their own design. The designer is notified either way.
- When changes are asked for, the designer sends a new version. Every version and comment is kept. Approved designs form the brand library (filter by brand), and the Designers table shows how many each person had approved this month and in total.

## Remove money (Owner and Admins)

- On a staff member's page, **Remove money** takes money out of their Wallet, Main account or both, down to ₦0 if needed (for example after theft, fraud or an overpayment).
- A written reason is required (suggested reasons can be tapped in). The person removing it must type their password again. Nothing can go below ₦0.
- The staff member is notified with the reason, and every removal is written in the audit log (`money.remove`).
- Only the Owner can remove money from another Management account. Nobody can remove money from their own account or the Owner's.
- Afterwards the window offers **Terminate (start exit)** or **Delete account**. Delete works once both balances are ₦0 and no withdrawal or payment is still open. It warns about any open withdrawal or payment, which should be rejected first.

## Daily Word & Greetings

Automatic Christian messages for every staff member, with verses from the Good News Bible (GNB).

- **6 am (Nigeria time):** Monday new week, Wednesday prayer and fasting, Tuesday/Thursday/Friday Word for today, Sunday greeting, special days (Christmas, New Year, Good Friday, Easter, Workers' Day, Independence Day), birthdays and work milestones (1 week, every month up to 11 months, every full year).
- **6 pm:** Friday weekend greeting, Saturday Sunday-reminder (meaning of Sunday, how to behave in God's house), New Year's Eve crossover.
- Each message goes to the person's notifications and phone, shows in a "Daily Word" card on the dashboard, and is posted in the RichNation General group (can be switched off). On a birthday, colleagues are told too.
- Management (Owner, Admins, HR) edit everything on **Daily Word & Greetings**: add, edit, switch off or delete messages, switch each type on or off, send one now, and see what was sent. Messages use `{name}`, `{company}` and `{years}`.
- **AI suggestions:** the built-in AI writer drafts new messages once a week (and on request). It never writes Bible verses: each suggestion uses a verse from the library. Suggestions wait for approval; if "use automatically after 3 days" is on, any left unchecked are used.
- Each slot is sent once only (a log stops repeats). Two daily runs: cron `0 5 * * *` and the existing `0 17 * * *`.
- The Currencies & salaries page now shows which currency each staff member chose to see their pay in.

## Clock-in with office location

Management (Owner, Admin or HR) sets the office point, a distance (default 150 m) and turns the check on under
Management › Attendance › Office location ("Use my current location" while standing in the office). When it is
on, Clock in and Clock out ask the phone for its location once; the server works out the distance and records
"At office" or "Away" (the phone's accuracy, up to 100 m, counts in the staff member's favour) or "No
location" if it was not shared. Staff can add a note (for example "client visit"). Only the distance and the
result are stored, never the staff member's coordinates, and there is no tracking between clock-ins.
Clock-in is never blocked. Migration 0034; `Permissions-Policy` allows `geolocation=(self)`.

## Airtime & data

Staff buy MTN, Airtel, Glo or 9mobile airtime or data bundles with money in their Wallet (My wallet › Buy
airtime or data, PIN needed), through VTpass. The Owner connects VTpass once under Management menu › Airtime &
data: the API key, public key and secret key from vtpass.com (profile › API Keys) are checked with VTpass and
kept encrypted in the database (the same protection as authenticator keys), never shown again. Alternatively,
set `VTPASS_API_KEY`, `VTPASS_PUBLIC_KEY` and `VTPASS_SECRET_KEY` as Worker secrets (`wrangler secret put`,
piped); those take priority. The Owner or Admin switches it on and sets a daily limit per person (default
₦5,000; 0 = none). Amounts from ₦50 to ₦50,000; data prices always come from VTpass. The money leaves the Wallet
in the same step as the purchase is recorded; if VTpass says it failed, it goes straight back (an `airtime_refund`
line on the statement) and the staff member is told; if VTpass is still working on it, the 5-minute schedule asks
again (`/requery`) until it is sent or failed. A loan or advance repayment that is due is taken first. A low VTpass
balance refunds the purchase and tells the Owner and Admins to top up. Table: `airtime`.

## Channels & company worth

Owner and Admin only (Management menu › Channels & company worth). Each company channel (YouTube, Facebook,
TikTok, Instagram, X, podcast, website or other) has its followers or subscribers, views, videos or posts,
revenue this month and revenue so far, in Naira or another currency. Management types the figures; every
update is kept (History) and each card shows the change since the previous update and its share of this
month's revenue. The page totals all channels in Naira (other currencies at the rates under Currencies &
rates, with a warning when a rate is missing) and shows the estimated company worth, with who set it, when,
the change since the last estimate and a note on how it was worked out. Tables: `channels`,
`channel_history`, `company_worth` (migration 0033).

## Video meetings

**Meetings** (both menus) runs video meetings inside the portal, through Cloudflare's video service (Realtime SFU) in the company's own Cloudflare account: nothing goes to Zoom or Google.

- **Booking (Management: Owner, Admin, HR):** title, date and time (Nigeria time), length, agenda, and who is invited: everyone, one department, a one-on-one with one staff member, or chosen staff.
- **Telling staff:** a notification and phone push when booked, a reminder 10 minutes before (a 5-minute scheduled job), and a "Join meeting" alert with a button when the host starts it. A banner at the top of every page shows a meeting in progress, or one booked within the next 12 hours.
- **In the meeting:** a check-yourself screen first, then a video grid (the camera of up to 8 people at a time on a phone, everyone's sound), microphone and camera on/off, raise hand, People list. The host can share their screen (computer), mute everyone, remove someone (they cannot rejoin; the Owner cannot be removed) and end the meeting for everyone. Video is kept light (640×360, 15 frames a second) to save data.
- **Attendance:** who was invited, who came, when they joined, how long they stayed, who was removed and who missed it.
- **Security:** only invited, signed-in staff (and the host) can join; the server checks every request to the video service, and a person can only receive video from people in the same meeting. The video service's app id and secret key are the Cloudflare secrets `CALLS_APP_ID` and `CALLS_APP_SECRET`. Until both are set, meetings can be booked but "Start meeting" explains that video is still being set up. A meeting that is live long after its time with nobody in it ends by itself. Recording is not included yet.

## Waiting for you (Management)

The Management Overview starts with **Waiting for you**: every item that needs a decision, with its count, each linking to its page. The same numbers appear beside each menu item, the total on the phone's menu button, and on the app icon where the phone supports it (`/api/admin/pending`). Each count follows the same rules as its page (a supervisor only counts their own department; Finance sees money items only). Counts refresh on every page change, every minute, when the app comes back on screen, and when a notification arrives.

## Chat

Messages works like a modern phone chat app:

- Bubbles grouped by person, day labels, ticks (one = sent, two coloured = read), "typing…", "online" and "last seen".
- Reactions (like, love, laugh, wow, fire, clap, done, star), replies with a quote, copy, and delete for everyone (your own message within 24 hours; Management can remove any message, and it is recorded in the audit log).
- Press and hold, swipe right to reply, or right-click on a computer. Photos open full screen.
- **Several files at once:** the paper clip picks up to 10 pictures or files (10 MB each). They are shown before sending, any can be removed, and more added; a message can go with them. Pictures show as a grid in one message (a "+N" tile when there are more than four) and open full screen with next / previous and swiping.
- **Drafts:** text typed but not sent is kept on that phone. The chat list shows "Draft:" in red, and the text is back when the chat is opened. Drafts are cleared on send and on log out.
- **Edit:** your own message, within 24 hours. Everyone sees the new words marked "edited". Management (Owner, Admin, HR, Finance, Supervisor) can tap "See original" to read what it said first; staff cannot. Management can also edit a message or instruction they sent (Messages & instructions › open it › Edit): staff get a notification, and Management can still read the first version.
- **Voice notes:** with the message box empty, hold the microphone button to record (up to 5 minutes), slide left to cancel, let go to send. Recordings play at 1× or 1.5× (the choice is remembered). Only recordings made in the app are accepted (WebM, Ogg or iPhone MP4 audio, checked by their contents), only in chat, and a voice note cannot carry text or be edited. The site's security headers allow the microphone and recordings for this site only.
- **RichNation General:** one group for all staff. Everyone is added automatically (new staff too) and anyone can post. The company channel stays for Management announcements.
- **Chat monitor** (Management app, Owner only): read any private chat or group, including deleted messages (shown in red with who deleted them and when). Opening it needs the Owner's password again (valid for 10 minutes). Staff are not shown a notice and chats are not marked as read. It also shows every photo or file of a message and, for edited messages, what they said before. **Delete for good** (needs the PIN) wipes a message and all its photos or files permanently; each chat opened and each permanent delete goes in the audit log.
- **Guarantor links:** "Get the link to send" makes a fresh private link (the old one stops working), with WhatsApp, SMS and copy buttons. The guarantor's email is required. After signing with their finger, the guarantor (and the staff member signing their own undertaking) confirms with the phone's fingerprint or face lock; Management see "Fingerprint confirmed on their phone".
- **Customise** (palette button): any colour, eight wallpapers or your own picture, round / sharp / glass bubbles, pop / drop / slide / bounce animations, text size and sound, with a live preview. Management sets the company look under "Everyone" and can stop staff from using their own.

## Messages, instructions and the staff app

- **Install the app + notifications (required).** After logging in, staff must install the portal as an app (Android: "Install app"; iPhone: Safari › Share › "Add to Home Screen"; computer: Chrome or Edge install button) and allow notifications. Notifications arrive even when the app is closed. iPhones need iOS 16.4 or newer. The Super Admin can switch this rule off in **System settings**.
- **Send message** (Management, HR): send a message or an instruction to everyone, one department or chosen staff, by portal + phone, email, or both. Instructions can have a due date; staff press "Mark as done" (with a note) and you see who has read and finished it.
- **Inbox** (everyone): messages from management pop up when the portal opens and stay in the Inbox. The assistant also knows the latest ones.
- **Writing help**: ideas for messages, instructions and announcements are always shown beside the form, plus "Write it for me". Typing a job title suggests a job description that welcomes the person by name, for example "Welcome to RichNation Global Ltd, Mary! Mary is a Content Creator at RichNation Global Ltd. Mary creates and edits the company’s video content…", followed by the main duties. Management can edit it before saving.
- **Assistant**: answers questions about work, the business and the portal, politely declines personal and relationship topics, and always asks if there is another question.

## Security built in

- Every request is checked on the server with Firebase's signing keys. Roles come from the database, never from the browser.
- **Who approves money (set by the Super Admin):** System settings › Who approves money. Choose roles (Admin, Finance, HR) and named people, and how many approvals payments, withdrawals and big withdrawals need (1–3), or "Only me". The portal refuses a rule that asks for more approvals than there are approvers. Whoever enters a payment cannot approve it (except the Super Admin under "Only me"), and nobody can approve money to themselves.
- **Sign-in:** password only, day to day. Everyone sets up an authenticator app (Google or Microsoft Authenticator) once. The 6-digit code is asked for again only on a new phone or computer, a sign-in from another country, after 3 wrong passwords, or after 3 wrong PINs. The screen says why, and the person gets a notification (once, not on every attempt). A new phone, computer or country is asked for the code on that device only, so trusted devices keep working; wrong passwords, wrong PINs and automatic locks still lock every device. Management can reset a lost authenticator or clear a forgotten PIN on the staff page. "Sign out other devices" (My profile › Security) makes every device ask for the code again.
- **Money PIN:** a 6-digit PIN (stored only as a salted hash) is asked for before withdrawals, bank changes and every Management money action (approving payments and withdrawals, marking paid, Paystack, running payday). Easy PINs like 111111 or 123456 are refused. Forgot PIN: the authenticator code clears it.
- **Pay changes are announced:** changing someone's salary or pay type, the payday, the minimums, withdrawals between paydays, the currency rule, or a person's currency or Naira permission requires a message. The staff affected get a notification saying what changed, with that message.
- **Naira hidden by default for staff:** staff see only their own currency (no Naira line, rates or converter) unless the Super Admin or Admin ticks "Let them see Naira too" on their staff page. Withdrawals are typed in their currency and converted at today's rate. Management always see Naira.
- The wallet is a ledger that **cannot be edited or deleted**, not even by the Super Admin. The same is true of the audit log.
- Files are private. They open only through links that expire after 5 minutes. Fake files (for example, a web page renamed `.png`) are refused. Photos are shrunk, and their hidden location data is removed.
- Report and policy text is cleaned on the server, so no scripts can be hidden inside.
- Everyone is signed out after 10 minutes without use (System settings can change it), checked on the server per device, so closing the app does not get around it; the password is needed again.
- **Automatic locks:** an account is locked on every device, with the reason and what to do shown on screen, in the inbox and by email, when it sends 20 messages in a minute or the same message 6 times in 5 minutes (spam), uploads a program or a disguised file (3 disguised files in an hour), or tries Management-only actions 15 times in 10 minutes. Unlocking needs the authenticator code; for files and unusual activity a new password too. Super Admin and Admin are alerted; the Super Admin's own account is only alerted, never locked.
- **Invite form:** the position is typed (saved positions are suggested and fill in the job description, which can then be edited), and can be saved to the department's list. Departments can be renamed or deleted (once empty); positions can be edited or deleted.
- **Guarantors:** each staff member needs 2 guarantors (Super Admin/Admin can set 0 to 3 and edit the undertaking in System settings › Guarantor form). They never block the portal: staff see a reminder on their dashboard, and HR/Admin can send a reminder (in the app and by email) from the staff page, or to everyone from Guarantors › Not finished. Staff create a private link per guarantor (14 days; WhatsApp/SMS/email). The guarantor's page (`/guarantor.html`, no login) collects details, photo, ID and a finger-drawn signature. Staff sign their own undertaking with their finger. HR, Admin and Super Admin approve or reject; staff cannot open their guarantors' files. Next of kin is no longer asked.
- **Main account and Wallet:** every staff member has a Main account and a Wallet. Fixed salaries arrive in the Main account on the 1st (locked until payday); performance pay builds up there until the payment minimum. Payment approvers see everyone on **Management › Main accounts** and can move money to the Wallet early (one person or everyone ready), with their PIN; nobody can move their own. Someone who joins mid-month gets their first salary on the next 1st, unless an approver presses **Add missing salaries**. Expense refunds go straight to the Wallet; bonuses go to the Wallet for fixed staff and to the Main account for performance staff. Everyone withdraws from the Wallet from ₦100 and sees the Naira amount their bank will receive before confirming.
- **Earnings card (like a YouTube payout page):** "A payment is headed your way. Expect it in your Wallet by …" with the amount, then this month's earnings, a thin bar (progress to the payment minimum, or to payday for a salary), "Payment minimum" with an (i) that explains it, and "View payment activity". Below it, **Your estimated revenue**: last 28 days, an estimate for this month, and last month.
- **The progress bar moves:** a grey track with an orange fill for the share of the payment minimum in the Main account. It slides forward from where it was last time when Management add pay, the month's earnings count up ("+₦… since you last looked"), and it turns green only when the minimum is reached. If the app is open on the dashboard, My wallet or Revenue when a payment notification arrives, the figures redraw by themselves. My wallet shows this one block, then the Wallet card.
- **Revenue (staff menu):** everything the person has earned since they joined: the total, the average a month, estimates for this month and the year, a breakdown by type (salary, performance pay, bonuses, task pay, commission, allowances, other pay) and every month on a chart. Deductions are shown separately; advances, loans and expense refunds are not counted. Each person sees only their own.
- **Top earning staff:** the Management overview lists the ten staff paid the most this month (Super Admin, Admin and Finance only), with each person's estimate for the whole month and the total for all staff. Staff never see other people's pay.
- **Deductions:** a payment approver can deduct from a fixed salary while it is still in the Main account, with their PIN and a written reason (and, if they like, advice on how to do better). At most **50%** of the month's salary in total (editable in System settings). Nobody deducts from their own salary. The staff member is told straight away why, and can reply once; the owner or another approver then keeps the deduction (with a note) or gives the money back. Deductions and refunds show on the payslip.
- **Silent performance pay:** money added for a report (the amount box when approving it), or any payment with the category Performance, still goes through payment approval, but the staff member is not told. They get no "payment on the way" or "money added" message, see nothing waiting, and the statement just says "Performance earnings". Performance-paid staff see a note that earnings are added automatically when reports are approved.
- **First login (staff):** the dashboard opens first. After 5 seconds a popup that cannot be closed asks for: install the app → turn on notifications → set up the authenticator. Until the authenticator is set up, the server only allows the dashboard and the profile/policy steps.
- **Guarantor deadline:** staff have 24 hours (countdown on the dashboard) to complete their guarantor forms. After that the account is paused (`guarantor_locked`) until Management press **Reactivate (24 hours)** on the staff page. Management accounts are not affected.
- **Bank account name check:** with Paystack connected, the account name comes from the bank (`/api/banks/resolve`) while the staff member types, and must contain their surname (the last name on their portal name). The server checks it again on save. Management can **Delete bank details**; the staff member must add them again.
- **Delete staff:** staff page › Delete staff (type the full name + PIN). Removes all personal data, files, chats, reports, guarantors and sign-in; money records stay as "Former staff #id". Blocked while money or a withdrawal/payment is waiting. Migration `0013_guarantor_deadline_delete.sql`.
- **Monthly summary:** on the 1st, the owner and admins get last month's summary (payroll, withdrawals, late reports, strikes, staff, leave, tickets) in the app and by email. Management › Monthly summary shows any month and can send it again.
- **Payslips:** Payslips in the staff menu (or Management › staff page › Payslips) downloads a PDF for any month: earnings, deductions, net pay and end-of-month balances. The PDF is made by the Worker itself (`src/pdf.js`), so no outside service sees pay. Staff who may not see Naira get their own currency at the current rate.
- **Staff ID card:** My ID card shows photo, job, staff number and a QR code that opens `/verify.html`, a public page that says whether the card is valid right now. Management › staff page › New ID card makes the old code stop working. Migration `0014_id_card.sql`.
- **Pay type:** chosen when staff are registered: fixed salary (monthly salary required, at least ₦80,000) or performance-based (no salary; pay builds up to the ₦80,000 payment minimum). Fixed-salary staff see their salary locked in the Main account until payday; performance-based staff see their progress to the minimum. Everyone withdraws from the Wallet from ₦100. All three amounts are editable in System settings.
- **Salary advances & loans:** nobody can borrow until a money approver opens it for them under Advances & loans → **Who can borrow**. Salary advances and staff loans are opened separately, each with that person's own limit (loans also have a longest repayment time, 2–12 months), plus an optional highest limit and a private note (nobody sets their own). **Open salary advances for everyone** gives every active staff member who does not have one yet a salary advance with one limit. Opening, raising or closing sends the person a message; Management picks a suggested message (Suggest another) or writes its own. Closing one also declines any request for it that is still waiting. Staff ask in Advance & loans (one at a time, no interest, up to their limit). An approver approves with their PIN and the money goes into the Wallet. Repayments are due on payday each month, starting the next month. Staff can **Pay now** from their Wallet or by card, bank transfer or USSD through Paystack into the company account (checked with Paystack before it counts; anything paid over the amount owed goes to the Wallet). Anything unpaid is taken automatically from salary on release, otherwise from the Wallet. Reminders go out 3 days before and on the due date; a repayment unpaid 3 days after it is due counts as late. A loan paid back fully on time raises the person's limit by the percentage in Settings (20% to start), up to their highest limit; a late loan does not; two late loans in a row lower it, and the number of late loans in a row set in Settings (3 to start) pauses their borrowing and tells the approvers. The **Loan book** tab shows what is owed, due this month and overdue. Repayments show as deductions on the payslip.
- **Expense claims:** staff claim with a receipt photo or PDF (within 90 days, one claim per receipt). A money approver views the receipt and approves; the amount goes straight into the Wallet.
- **Training & onboarding:** Management (HR/admin) publish documents, with text and an optional file, for everyone or one department. Staff confirm “I have read and understood this”; Management see who has read each one, send reminders, and can ask everyone to read it again after a change.
- **KPI targets:** managers set monthly targets per person, with an optional performance pay. Staff update their progress; the manager confirms the final figure. Targets make up 25 of the 100 points in the performance score that month, and the pay (reward × share reached) goes through normal payment approval.
- **Shift rota:** managers plan each week in a grid (staff × days), copy last week and tell staff when it is ready; supervisors plan their own department. Shift types (name, times, colour) are set by HR or admin. Staff see My shifts and can ask a colleague to swap; the colleague agrees, then a manager approves and the rota updates. Clocking in after your shift starts counts as late; without a shift the usual start time applies.
- **Company items:** HR records laptops, phones, uniforms, keys and other items, gives them to staff, and records returns, losses and retirements with a full history. Staff confirm each item under My company items.
- **Staff of the month:** the portal ranks people by their performance score; HR or admin choose one, write why, and may add a bonus (which goes through normal payment approval). Everyone is told and sees the winner on their dashboard.
- **Suggestion box & surveys:** the anonymous suggestion box (types: Suggestion, Complaint, Report wrongdoing, Other) can now be signed if the writer chooses, answered by the owner or an admin, and shared with all staff. Limit: 5 messages per person a day, counted separately so messages stay anonymous. HR or admin send short surveys (1–5 ratings, pick one, written answers) to everyone or one department; anonymous surveys keep no link between people and answers and show results only after 3 answers.
- **Leaving the company:** HR starts an exit with a last day and reason. The checklist checks company items, anything waiting for approval, advances or loans and the final pay by itself; HR ticks handover, ID card and logins. A money approver settles the final pay with their PIN: the Main account moves to the Wallet, anything owed is taken (or written off if pay does not cover it), and the rest goes to the bank as a normal withdrawal. Completing the exit ends their access, removes future shifts and produces a clearance letter (PDF).
- **Accounts for the accountant:** Finance and admins download one month as an Excel file: a summary plus Payments, Withdrawals (bank accounts show the last 4 digits only), Advances and loans, and Expense claims. Made inside the portal; no outside service sees it.
- **Birthdays and work anniversaries:** the person sees a greeting (with confetti) when they open the portal that day and gets a message once; colleagues see a Celebrations today box (switch in Settings). With email on, a greeting email goes out in the early-morning job.
- **Current password:** owner and admins see a Current password line with Show on each staff page (every view is logged).
- **Paystack OTP:** if "Confirm transfers with OTP" is on in Paystack, a payment waits as Processing and approvers are notified. In Management › Withdrawals, tap **Enter Paystack OTP** and type the code Paystack sent (or **Resend OTP**). The money is then sent and the staff member is told.
- **App updates:** every deploy gets a new version number (made by `scripts/build-static.mjs`). The open app compares it with the server and shows an "Update available" pop-up with an **Update now** button; nobody has to reinstall. To announce a release with a phone notification and "What's new" notes, change `RELEASE.id` and `RELEASE.notes` in `src/release.js` before deploying: the first sign-in afterwards sends the notification to everyone, once.
- **Phone notifications:** one phone can receive notifications for several accounts (for example the Staff and Management apps on the same phone). Signing out removes only that account from the phone.
- **Automatic payments:** with the `PAYSTACK_SECRET_KEY` secret set, the Super Admin can turn on automatic payments (System settings), with a daily limit (default ₦2,000,000). A withdrawal is then sent by Paystack as soon as its last approval is given. Approvers see the bank details in the notice and in a popup with Copy buttons. Nobody can approve their own withdrawal.
- **Required staff profile:** staff must complete their profile (photo, date of birth, gender, marital status, nationality, state of origin, contact details, next of kin, bank account, optional ID) before using the portal. Super Admin and Admin can add, rename, delete, reorder or make optional any field in System settings › Staff profile form; HR, Admin and Super Admin see the answers on each staff page.
- "Sign out on all devices" ends every session at once. Suspended or exited staff are locked out immediately.
- Strict browser security headers (no framing, no outside scripts except Firebase), and search engines are told not to index the portal.
- Suggestion box messages store **no** sender information.

## Who can do what

| Role | Main powers |
|---|---|
| Super Admin | Everything, including system settings and choosing who approves money |
| Management (admin) | Staff, reports, discipline decisions, leave, announcements, policy, audit log |
| HR | Staff records, bank-change approval, strikes, letters, leave, announcements, tickets |
| Finance | Enter payments; approve and pay money when the Super Admin allows it; salary/wallet tickets |
| Supervisor | Own department only: review reports, recommend leave, assign tasks, appraisals |
| Staff | Their own work, wallet, leave, chat, support |

## Testing on your own computer (optional)

```bash
npm test
```

This starts a **fresh local copy** (nothing touches the live site), then runs over 200 checks covering logins, the separate Staff and Management sites, approval rules, staff activity, authenticator codes, temporary passwords, reports, the wallet, the two-person rule, the 3 strikes, leave, chat, files and the security rules. To click around locally instead, run `npm run db:local` and then `npm run dev`. Open `http://localhost:8787/?dev=1` and log in with any email: local test mode skips Firebase. It works only on your own computer, and only when `.dev.vars` contains `DEV_AUTH_BYPASS=true`. **Never** set that on the live site.

## Changing things later

- Withdrawal minimum, leave days, strike limit, work start time and more: **Management → System settings** (Super Admin only).
- Departments, positions and job descriptions: **Management → Departments & jobs**.
- Rules: **Management → Discipline → Rulebook**.
- Company handbook: **Management → Policy & acceptance → Publish new version**. Every staff member must accept the new version before continuing.
- Assistant answers: `src/handlers/assistant.js` (the `FAQ` list). Update it whenever a feature changes.


## Did you know? & Fun cards

Management (Owner, Admin, HR) send cards that make staff smile and show them what the portal can do: true facts about RichNation and the portal, clean jokes and curiosity questions (world facts, leadership, business, love & life). About 100 ready-made cards are included.

- **Staff** get a notification (the answer stays hidden), see the newest card on the dashboard with an orange “?” bubble counting new cards, tap to reveal the answer and react with 😂 ❤️ 🤯 👍 🙏. *Did you know?* in the menu lists every card.
- **Management → Did You Know? & Fun cards**: Library (send now, edit, switch off, delete), New card (type, topic, emoji or sticker, colour, question, answer and, for company facts, a “Show me how” page, with a live preview), Write with AI, Suggested by AI, Schedule, and Sent & reactions.
- **Schedule** (12 noon Nigeria time, cron `0 11 * * *`): Monday and Wednesday a company fact, Tuesday and Thursday a curiosity question, Friday a joke. The card sent least often goes next. Every Monday the AI writes 3 suggestions; none is sent until Management approve it. AI company cards only reword the true facts in `src/fun-content.js`.
- Company facts must be true for every staff member: no amounts or per-person limits. Jokes avoid tribe, religion, politics, gender and looks.


## Access & permissions (for example the Accountant)

A staff member can be given extra work without changing their role. The owner or an admin ticks it on the staff page (**Access & permissions** card; `PUT /api/admin/staff/:id/access`, stored as a JSON list in `staff.access`):
- **Payments** – the Payments page (prepare salary, top-ups, bonuses for approval).
- **Approve money** – a money approver: payments, withdrawals and mark paid, advances & loans, expense claims and Main accounts. This works even when the approval rule is "Owner only", because the owner ticks it on purpose. Only the owner can give or remove it.
- **Accounts** – the Excel accounts file.
- **Give tasks** and **Review reports** – Team tasks and Review reports.
- **Investors & clients** – reserved for the Investors page (its box is hidden until that page is built). Only the owner can give it.

A person with any access can log in to the Management app with their usual email and password. Their menu shows only the pages they were given, and the home page becomes **My work**. Staff list, attendance and performance stay hidden, so they never land on a page that refuses them (refused pages count towards the automatic lock). Their own pay and tasks stay in the Staff app. Each change is recorded in the audit log and the person is notified. The **Finance set** button ticks Payments, Accounts and (for the owner) Approve money.

## Investors & clients (Owner only)

In the Management app, **Investors & clients** is a private register for the Owner, and for anyone the Owner ticks "Investors & clients" for in Access & permissions (only the Owner can give this; Admins and HR cannot see it or open its files).

- **Investors:** name, phone, email, amount invested, share (%), date joined, notes and the signed agreement (PDF). A warning shows when the shares do not add up to 100%.
- **Clients:** name, company, YouTube channel (name and link — only youtube.com links are accepted), contact, service, start date, status (active, prospect, paused, ended), amount to pay the company, amount paid so far and what is still owed, notes and up to 10 attachments. **Record a payment** adds to what they have paid and goes in the history; a card shows the total all clients still owe.
- Search, edit, **Excel** download (two sheets), and a **History** tab with every addition, change, deletion and download. Deleting asks for the password again and also removes the record's files. If the person who uploaded a file is later deleted, the file passes to the Owner and is kept.

## App updates and phone notifications

- **Updates:** the Management app shows "Update now" with the list of what changed; only signed-in Management can read that list (`MANAGEMENT_NOTES` in `src/release.js`). Staff never see the list: when `staffNotice` is true they see a short "Something new is here" message; when it is false (a change only for Management) their app updates quietly in the background while it is not on screen.
- **Notifications:** `/api/health` shows `push_ready: true` when the notification keys match. If it ever shows `false`, make a new key pair: put the private half with `wrangler secret put VAPID_PRIVATE_KEY` (piped, never printed) and the public half in `wrangler.toml`, then deploy. Phones sign up again by themselves when the app is opened.
- **Logo on notifications:** notifications use the company globe (`img/icon-notify-192.png`, badge `img/badge-96.png`). On Android, an app added with "Add to Home screen" (a shortcut) is treated as Chrome, so its notifications show the Chrome logo: remove it and use Chrome › ⋮ › **Install app**. The result of the last notification to each phone is kept in `push_subscriptions.last_status` / `last_error`, and **Send me a test notification** (My profile) says what is wrong.

## Two apps on one phone

The Staff app (`/staff/`; `/` still opens the staff site) and the Management app (`/manage/`) can both be installed on the same phone or computer. Their install scopes do not overlap, so the phone never opens Management inside the Staff app. The Management site asks to be installed right after login, and is not fooled when it is opened inside the Staff app window. Each keeps its own sign-in (a separate Firebase app instance for Management), so a manager can stay signed in to their staff account in one and their Management account in the other. Signing out of one leaves the other signed in. Phone notifications already support several accounts on one device and open in the right app.

## Network signal

A bar under the top bar (staff and Management apps) shows the connection:
- **Red – offline.** Staff can still read what is on screen. Anything that sends (withdrawals, repayments, chat messages, forms) is blocked with “You’re offline…”, so nothing is sent twice or lost. The portal checks `/api/health` every 8 seconds until the internet is back.
- **Orange – slow.** Shown when a request takes over 4 seconds or the phone reports a 2G-type connection; a request still waiting after 6 seconds shows “Still working… please wait”. Two quick answers clear it.
- **Green – back online** for 3 seconds; the page then refreshes its information (not while the person is typing or has a pop-up open).

Code: `public/js/netstatus.js`, hooked into `api()` in `public/js/api.js`.
