# RichNation Global Limited — Staff Portal

## Full build plan (for approval — nothing has been built yet)

Prepared: 21 December 2026
Status: **Waiting for approval**

---

## 1. What we are building (in one paragraph)

A private, secure staff website for RichNation Global Limited. Every staff member logs in to see their profile, role, job description, tasks, wallet and performance. They submit daily, weekly, monthly and yearly reports in a clean, Word-style editor. Management reviews each report, approves or rejects it, and good work earns performance points that turn into money in the staff wallet. Staff can withdraw once their balance reaches **₦80,000** (like YouTube's minimum payout), and every withdrawal must be approved by management first. Rules are strict: breaking a rule or missing a report gives a **strike**; after **3 strikes**, the account is restricted and management takes over the case. Staff can chat with each other and with management, ask for leave or sick permission, read company policy, raise support tickets, and get help from a built-in AI assistant.

---

## 2. How it is hosted (same way as our other apps)

| Part | Where it lives | Why |
|---|---|---|
| Website (all pages) | **Cloudflare Pages** | Fast, free, global |
| Login (email + password only) | **Firebase Authentication** (new project, **free Spark plan**) | Firebase does only this: stores email + password, checks login |
| All business logic (reports, wallet, strikes, leave, chat, admin actions) | **Cloudflare Workers** (API) | Every request is checked on the server |
| Database (profiles, reports, wallet, strikes, leave, messages, logs) | **Cloudflare D1** | You said "every other thing move to Cloudflare" — **please confirm this approves D1 for this app** |
| Files (report attachments, profile photos, ID documents, policy PDFs) | **Cloudflare R2** (private bucket) | Never stored in the database or Git; images compressed to WebP |
| Live chat | **Cloudflare Durable Objects** (free tier) | Real-time messages without a paid server |
| AI chatbot | **Cloudflare Workers AI** (free daily allowance) | Answers questions using our own policy and how-to documents |
| Scheduled jobs (missed-report checks, monthly payouts, backups) | **Worker Cron Triggers** | Replaces Firebase Cloud Functions (not available on the free plan) |
| Extra protection | **Cloudflare Turnstile**, **WAF / rate limiting**, optional **Cloudflare Access** for the admin area | Blocks bots and attackers |

**We will NOT use:** Firestore, Firebase Hosting, Firebase Cloud Functions, or any paid Firebase feature. This keeps Firebase at ₦0.

**Free-plan limits (checked against our size):** Workers 100,000 requests/day, D1 5 million reads and 100,000 writes/day, R2 10 GB storage. A company of a few hundred staff stays far below these.

---

## 3. Who uses the portal (roles)

| Role | Who | What they can do |
|---|---|---|
| **Super Admin** | CEO / Owner | Everything. Creates admins, changes settings (payout minimum, point values, strike rules). Final decision on 3-strike cases. |
| **Management (Admin)** | Directors / Managers | Review reports, give strikes, approve leave, view all staff, send announcements. |
| **HR** | HR officer | Onboard staff, edit profiles and job descriptions, manage leave, policies, disciplinary letters. |
| **Finance** | Accounts officer | Approve / reject withdrawals, mark payouts as paid, view wallet ledger. |
| **Supervisor / Team Lead** | Head of a department | Review reports for their own team only, recommend strikes (management confirms). |
| **Staff** | Every employee | Own profile, reports, wallet, leave, chat, tickets, chatbot. |

**Separation of duties (professional standard):** the person who approves a report cannot approve the same staff member's withdrawal; nobody can approve their own report, leave or withdrawal. Withdrawals above a set amount (e.g. ₦500,000) need **two** approvals.

There is **no public sign-up**. Only HR / Super Admin can create staff accounts. The staff member gets an invite email, sets their own password and must accept the company policy before using the portal.

---

## 4. Features — staff side

### 4.1 Dashboard (home)
- Greeting, today's date, report due today (with countdown).
- Wallet balance, pending earnings, progress bar to ₦80,000.
- Performance score this month, strike count (0/3) shown clearly.
- Latest announcements, unread messages, pending leave status.

### 4.2 My Profile
- Photo, full name, staff ID (e.g. RNG-0012), department, role/position, job description, line manager, date joined, phone, address, next of kin, bank details (for payout).
- Staff can edit only safe fields (photo, phone, address, next of kin). Bank details and role changes need HR approval (prevents fraud).
- ID documents and signed contract stored privately in R2.

### 4.3 Job Description & Tasks
- Clear job description written by HR for each position: duties, targets (KPIs), working hours, who to report to.
- **Tasks board**: management assigns tasks with due dates; staff mark progress (To do → In progress → Done → Approved).

### 4.4 Reports (Word-style, simple)
- **Types:** Daily, Weekly, Monthly, Yearly (Yearly is required before taking annual leave).
- **Editor looks like a Word page:** headings, bold, bullet lists, numbered lists, tables, image insert. No complicated buttons.
- **Ready-made template for each type**, for example Daily:
  1. Date & hours worked
  2. Tasks completed today
  3. Results / numbers achieved
  4. Challenges faced
  5. Plan for tomorrow
  6. Support needed from management
- Attach files (PDF, Word, images, max 10 MB each) — stored in R2.
- **Save as draft** (auto-saves every 30 seconds) → **Submit**.
- After submit the report is **locked** (cannot be edited) and shows **Pending**.
- Status flow: `Draft → Pending → Approved` or `Rejected (with reason)` or `Returned for correction`.
- Download any report as **PDF or Word (.docx)**, with company letterhead.
- Deadlines (adjustable by Super Admin): Daily by 11:59 pm same day; Weekly by Sunday 11:59 pm; Monthly by the 3rd of the next month.

### 4.5 Wallet & Earnings (YouTube-style)
- **Balance:** money already earned and approved.
- **Pending:** points from reports still waiting for review.
- **Minimum withdrawal: ₦80,000.** The Withdraw button stays locked until the balance reaches it.
- Withdrawal flow: `Request → Pending (Finance review) → Approved → Paid` or `Rejected (reason)`.
- Full history (statement) of every credit, bonus, deduction and withdrawal; downloadable as PDF.
- Payout to the bank account saved on the profile only (cannot type a new account at withdrawal time — stops fraud).
- Optional monthly payout day (e.g. the 25th), like YouTube's payout cycle.

### 4.6 Performance & Bonus
- **Monthly performance score (0–100)** made up of (weights adjustable by Super Admin):

| Part | Weight | How it is measured |
|---|---|---|
| Report submission on time | 25% | Reports submitted before deadline |
| Report quality | 30% | Management rating 1–5 stars on each approved report |
| Task completion | 25% | Tasks finished on time |
| Attendance & conduct | 20% | Clock-in record, no strikes |

- **Score → bonus** (example, adjustable):

| Score | Grade | Bonus multiplier |
|---|---|---|
| 90–100 | Excellent | 1.5× |
| 75–89 | Very good | 1.2× |
| 60–74 | Good | 1.0× |
| 40–59 | Needs improvement | 0.5× |
| Below 40 | Poor | No bonus |

- Each approved report earns a base amount (e.g. Daily ₦500, Weekly ₦3,000, Monthly ₦15,000 — **you decide the real numbers**). At month end the system multiplies by the grade and credits the wallet.
- Any active strike reduces that month's bonus (e.g. 1 strike −25%, 2 strikes −50%, 3 strikes = bonus frozen).
- **Leaderboard** and **Staff of the Month** badge (optional, can be hidden).

### 4.7 Leave & Permission
- Types: Annual leave, Sick leave, Casual / emergency, Maternity / paternity, Compassionate, Study.
- Staff choose dates, reason, attach a doctor's note (sick leave), name a colleague who covers their work.
- Annual leave requires the yearly report to be submitted first.
- Flow: `Request → Supervisor → HR/Management → Approved / Rejected`.
- Leave balance shown (e.g. 20 annual days per year, adjustable).
- While on approved leave, missed reports do **not** give strikes.

### 4.8 Communication
- **Direct chat** with any staff member or with management.
- **Group chats** by department, plus a company-wide channel (only management can post announcements there).
- Send text, images and files; read receipts; online status.
- Messages are private, but kept for company records (staff are told this in the policy). No deleting messages after 5 minutes.
- **Announcements board** from management (staff must tap "I have read").

### 4.9 Support / Help Desk
- Staff open a **ticket** (IT problem, salary question, complaint, request).
- Tracked: `Open → In progress → Resolved`, with replies.
- **Anonymous suggestion / whistle-blower box** — staff can report wrongdoing without their name.

### 4.10 Reviews & Feedback
- Staff leave a review / feedback on the company, management or a process.
- **Quarterly appraisal**: staff self-review + manager review, both saved to the profile.

### 4.11 Company Policy & Rules
- Full company handbook: code of conduct, working hours, dress code, reporting rules, confidentiality, use of company property, social media policy, anti-fraud, strike policy, leave policy, payout policy.
- Staff must **read and accept** (digital signature with date and time) before first use, and again whenever a policy changes.
- Searchable, downloadable as PDF.

### 4.12 AI Assistant (chatbot)
- Floating help button on every page.
- Answers: "How do I submit my weekly report?", "How many leave days do I have?", "What is the payout minimum?", "Help me write today's report from these notes."
- Can **help draft a report** from the staff member's bullet points (staff must still review and submit it themselves).
- Uses only our own policy and how-to documents; never shows another staff member's private data.
- If it cannot answer, it offers to open a support ticket.
- Its questions and answers are updated every time a feature changes (our standing rule).

### 4.13 Attendance (recommended extra)
- Clock in / clock out button with time recorded.
- Late arrival and absence counted in the performance score.
- Optional location check for field staff.

### 4.14 Notifications
- In-portal bell (report approved, withdrawal paid, strike issued, new message, leave decision).
- Email for important events (strike, withdrawal, leave decision) using a free email service.
- Optional browser push notifications.

---

## 5. Features — management (admin) side

- **Overview dashboard:** total staff, reports pending review, reports missed today, withdrawals waiting, leave requests, staff on strike 2 or 3, total wallet liability (money owed to staff).
- **Staff management:** create / suspend / reactivate / exit staff, set roles, departments, job descriptions, salaries/base rates.
- **Report review queue:** read report in the Word view, rate 1–5 stars, approve, reject with reason or return for correction. Filter by department, type, date, status.
- **Wallet & withdrawals (Finance):** approve / reject, mark as paid with bank reference, export payout list (Excel) for the bank, full ledger.
- **Strikes & discipline:** issue strike with rule broken and evidence, see strike history, handle 3-strike cases, issue query letters and disciplinary letters (templates).
- **Leave management:** approve / reject, leave calendar (who is away when).
- **Policies:** edit handbook, publish new version, see who has / has not accepted.
- **Announcements:** post to all or one department.
- **Reports & analytics:** performance by staff and department, report submission rates, monthly payout totals, export to Excel / PDF.
- **Settings (Super Admin only):** payout minimum (₦80,000), base amounts, score weights, strike rules, deadlines, leave days, public holidays.
- **Audit log:** every important action (who approved what, when, from which device) is recorded and cannot be edited or deleted — not even by the Super Admin.

---

## 6. The strike system (non-negotiable rules)

| Strike | What happens |
|---|---|
| **Strike 1 — Written warning** | Staff gets a formal warning notice by email and in the portal. Bonus for that month reduced 25%. |
| **Strike 2 — Final warning** | Formal final warning; meeting with manager required; bonus reduced 50%. |
| **Strike 3 — Management takeover** | Account is **restricted** automatically: wallet frozen (no withdrawals), cannot submit new requests. Case goes to Management / Super Admin, who decide: suspension, salary/bonus deduction, final review, or termination. |

**Automatic strikes** (system issues them, management can cancel if there was a good reason):
- Missing a daily report deadline (e.g. 2 missed daily reports in one week = 1 strike — **you decide the exact rule**).
- Missing a weekly or monthly report.

**Manual strikes** (management issues them): breaking any policy rule — misconduct, lateness pattern, fraud attempt, disrespect, leaking company information, etc.

**Fairness rules:**
- Staff can **appeal** a strike once, within 72 hours, with an explanation.
- Strikes **expire** after a set period of good conduct (suggested: 90 days) — **you decide**.
- No strike for missed reports during approved leave or approved sick permission.
- Every strike shows the rule broken, date, evidence and who issued it.

---

## 7. Security plan (how we keep it safe)

**Login & accounts**
1. Firebase Authentication with email + password; strong password rule (min 10 characters, letters + numbers).
2. Email must be verified before first login.
3. Invite-only accounts — no public sign-up page.
4. Cloudflare **Turnstile** on the login page to block bots; account locked for 15 minutes after 5 wrong passwords.
5. **Second step for admins & finance**: one-time code sent by email before approving withdrawals or changing settings (done in our Worker, because Firebase's built-in 2-factor needs a paid plan).
6. Auto log-out after 30 minutes of no activity; staff can see their login history and log out other devices.
7. Optional: put the whole admin area behind **Cloudflare Access** (free for up to 50 people) — a second, separate lock.

**Server checks**
8. Every API request is checked inside the Worker: the Firebase login token is verified, then the person's role is read from **our own database** — never trusted from the browser.
9. Staff can only ever see their own data; supervisors only their team.
10. Money is stored as whole kobo numbers in an **append-only ledger** (entries are never edited, only added), so the balance can always be re-checked.
11. Rate limiting on all API routes; input checked and cleaned on the server.

**Files**
12. R2 bucket is **private**. Files are only shown through the Worker after checking the person is allowed to see them, using short-lived links (expire in 5 minutes).
13. Only allowed file types (PDF, DOCX, JPG, PNG, WebP); max size enforced; images re-compressed to WebP (this also strips hidden location data from photos).
14. Profile photos and documents protected from hot-linking and public download.

**Website**
15. HTTPS only, strict security headers (Content-Security-Policy, HSTS, no framing).
16. No secret keys in code or Git — all stored with `wrangler secret put`.
17. Firebase web settings locked to our domain only (authorized domains).

**Records & backup**
18. Tamper-proof audit log of all admin actions.
19. Nightly automatic database backup to R2 (kept 30 days), plus D1's own restore feature.
20. Data protection: follows Nigeria Data Protection Act basics — staff consent in policy, only needed data collected, exited staff data archived.

---

## 8. Look & feel

- Clean, professional, simple — staff should understand every page without training.
- **Dark and light mode** with a switch (follows the phone setting by default, choice remembered).
- Brand colours: black **#0B0B0B**, white **#FFFFFF**, orange **#FD5A02** (same as RichNation Mall) — **please confirm, or send the RichNation Global logo**.
- Works well on phone, tablet and computer. Can be installed on the phone home screen like an app (PWA).

---

## 9. Pages list (site map)

**Public:** Login · Forgot password · Accept invite

**Staff:** Dashboard · Profile · Job description · Tasks · Reports (new / drafts / history) · Wallet · Withdraw · Performance · Leave · Messages · Announcements · Support tickets · Suggestion box · Appraisal · Company policy · Notifications · Settings (password, theme, devices)

**Management:** Admin dashboard · Staff list / staff detail · Report review · Withdrawals · Wallet ledger · Strikes & discipline · Leave calendar · Tasks · Policies · Announcements · Analytics & exports · Audit log · System settings

---

## 10. Build order (phases)

Each phase ends with a preview link (`*.pages.dev`) for you to test and approve before we move on.

| Phase | What is built | Rough time |
|---|---|---|
| **0. Setup** | New GitHub repo, new Firebase project (free), Cloudflare Pages + Worker + D1 + R2, security headers, design system (dark/light) | 1–2 days |
| **1. Accounts** | Login, invites, roles, profiles, job descriptions, policy acceptance, audit log | 3–4 days |
| **2. Reports** | Word-style editor, templates, attachments, drafts, submit, review queue, PDF/Word download | 4–5 days |
| **3. Wallet & performance** | Ledger, earnings, scoring, monthly bonus job, ₦80,000 withdrawal flow, finance approval, statements | 4–5 days |
| **4. Strikes & discipline** | Auto/manual strikes, appeals, 3-strike restriction, letters | 2–3 days |
| **5. Leave & attendance** | Leave types, balances, approval chain, calendar, clock in/out | 2–3 days |
| **6. Communication** | Direct & group chat, announcements, tickets, suggestion box, notifications | 4–5 days |
| **7. AI assistant** | Chatbot with policy knowledge, report-drafting help | 2 days |
| **8. Testing & launch** | Security test, phone testing, load test, your full test, connect domain (only after your approval) | 3–4 days |

---

## 11. Questions I need you to answer before building

1. **Database:** Do you approve using **Cloudflare D1** for all portal data (profiles, reports, wallet, chat, etc.)?
2. **Currency & money:** Naira (₦)? What should each approved report earn (Daily / Weekly / Monthly)? Or is the wallet for bonuses only, with salary paid separately?
3. **Payouts:** Will Finance pay manually by bank transfer and mark "Paid", or should we connect **Paystack Transfers** to pay automatically after approval?
4. **Strike rules:** How many missed daily reports = 1 strike? Should strikes expire (e.g. after 90 days)?
5. **Leave:** How many annual leave days per year? Any other leave types?
6. **Domain:** What web address? (e.g. `staff.richnationglobal.com`)
7. **Brand:** Same black / white / orange as RichNation Mall? Please share the RichNation Global Limited logo.
8. **Departments:** List of departments and job positions to set up at the start.
9. **Repo:** OK to create a new private GitHub repo called `richnation-staff-portal`? (The current repo only holds images.)
10. **Extras:** Keep or drop — attendance clock-in, leaderboard / Staff of the Month, anonymous suggestion box, Cloudflare Access for admin?

---

## 12. What happens after you approve

1. You answer the questions above (short answers are fine).
2. I set up Phase 0 and tell you which steps need your login (Firebase and Cloudflare) before I run them.
3. After each phase: I explain in plain English what was built, send the preview link, and wait for your OK.
4. Nothing goes live on your real domain until you have tested and approved it.
