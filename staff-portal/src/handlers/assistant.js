// AI assistant (Cloudflare Workers AI). Falls back to the built-in FAQ if AI is not available.
// RULE: whenever a portal feature is added or changed, update the FAQ below.
import { json, readJson, str, bad, getSettings, balanceOf, koboToNaira, lagosToday, HttpError } from '../lib.js';

export const FAQ = [
  { q: 'How do I submit my daily report?', k: ['daily report', 'submit report', 'write report', 'how report'], a: 'Go to Reports › New report, choose "Daily", fill in the template (tasks done, results, challenges, plan for tomorrow, support needed), then press Submit. It saves as a draft automatically every 30 seconds. Daily reports are due by 11:59 pm.' },
  { q: 'When are reports due?', k: ['deadline', 'due', 'when report', 'weekly report', 'monthly report', 'yearly report'], a: 'Daily: 11:59 pm the same day. Weekly: Sunday 11:59 pm. Monthly: by the 3rd of the next month. Yearly: at the end of the year and before taking annual leave.' },
  { q: 'Can I edit a report after submitting?', k: ['edit report', 'change report', 'locked'], a: 'No. A submitted report is locked. If management returns it for correction you can edit it and submit again.' },
  { q: 'What do report statuses mean?', k: ['pending', 'approved', 'rejected', 'returned', 'status'], a: 'Pending = waiting for management review. Approved = accepted (with a 1–5 star rating). Rejected = not accepted (reason shown). Returned = fix it and submit again.' },
  { q: 'How does my wallet work?', k: ['wallet', 'balance', 'money', 'salary', 'paid'], a: 'All your pay (salary, bonus, commission, allowances) goes into your wallet. Management enters a payment, the approvers chosen by the Super Admin approve it, then it appears in your balance. Payments waiting for approval are shown on your dashboard.' },
  { q: 'How do I withdraw?', k: ['withdraw', 'withdrawal', 'cash out', 'payout', 'minimum'], a: 'Money is paid out on the monthly payday (the 20th unless Management changes it). On payday, everything you earned in earlier months is sent to your bank, as long as it has reached your minimum: ₦100 on a fixed salary, ₦80,000 if you are performance-based. Below the minimum, it carries over to the next month. You can also withdraw money in your wallet on any day from Wallet › Withdraw (unless Management turns this off). Type the amount in the currency you see, or tick Withdraw my whole balance. You will be asked for your 6-digit PIN. Every payout is approved by Finance and paid to your bank.' },
  { q: 'When is my next payment?', k: ['next payment', 'next payout', 'payday', 'when will i be paid', 'when do i get paid', 'carry over', 'headed your way'], a: 'Look at the Earnings panel on your main page. It shows your next payday, how much will be paid and to which bank, or how much more you need to reach the minimum. Money earned this month is paid on the payday of the following month.' },
  { q: 'How do I hide my balance?', k: ['hide', 'hide amount', 'hide balance', 'show amount', 'privacy', 'see in naira', 'naira switch'], a: 'Tap Hide amounts on the Earnings panel or My wallet; every amount turns to dots until you tap Show amounts. Your money is shown in the currency you chose. Naira is shown only if Management has allowed it for you; then you can switch to Naira in My profile or My wallet.' },
  { q: 'How does performance pay work?', k: ['performance pay', 'performance based', 'paid per task', 'task pay', 'commission', 'top up', 'fixed salary', 'pay type'], a: 'Some staff are on a fixed salary and some are performance-based. If you are performance-based, your earnings are added to your Wallet automatically each time a report is approved. You will see your balance go up and a "Performance earnings" line in your statement. You can withdraw once it reaches the performance minimum (₦80,000 unless Management changes it).' },
  { q: 'Why can I not change my currency?', k: ['cannot change currency', 'currency locked', 'currency set by management', 'choose currency'], a: 'Management can either let everyone choose their own currency (you pick it the first time you open the app) or set one currency for everyone. If they set one, you see that currency, unless they have given you permission to choose. You are always paid in naira.' },
  { q: 'How do I change my bank details?', k: ['bank', 'account number', 'change bank'], a: 'Go to Profile › Bank details › Request change. HR or management must approve the change before it is used, to protect you from fraud.' },
  { q: 'How is my performance score calculated?', k: ['performance', 'score', 'grade', 'bonus multiplier'], a: 'Out of 100: reports on time (25), report quality ratings (30), tasks done on time (25) and attendance (20). Each active strike removes 10 points (max 30). 90+ Excellent, 75+ Very good, 60+ Good, 40+ Needs improvement.' },
  { q: 'What is a strike?', k: ['strike', 'warning', 'punish', 'discipline', 'three strikes', '3 strikes'], a: 'A strike is given when you break a company rule. Strike 1 = written warning, Strike 2 = final warning, Strike 3 = management takeover: your account is restricted and wallet frozen until management decides. You can appeal once within 72 hours. Strikes expire after 90 days.' },
  { q: 'How do I appeal a strike?', k: ['appeal'], a: 'Open Strikes, choose the strike and press Appeal. Explain clearly what happened. You have 72 hours and one appeal per strike.' },
  { q: 'Where are the company rules?', k: ['rules', 'rulebook', 'policy', 'handbook'], a: 'Open Rules to see every rule, and Company Policy for the full handbook. You accepted the handbook when you first logged in.' },
  { q: 'How do I request leave or sick permission?', k: ['leave', 'permission', 'sick', 'off', 'holiday', 'vacation'], a: 'Go to Leave & Permission › New request. Choose the type, dates and reason, and name a colleague to cover. Sick leave over 2 days needs a doctor’s note. Annual leave needs your yearly report first.' },
  { q: 'How many leave days do I have?', k: ['leave days', 'leave balance'], a: 'Defaults: annual 20, sick 10, casual 5, maternity 84, paternity 10, compassionate 5, study 10 working days a year. Your exact balance is on the Leave page.' },
  { q: 'How do I chat with colleagues?', k: ['chat', 'message', 'talk', 'communicate'], a: 'Open Messages. You can chat with any staff member, your department group, and read the company channel. Press and hold a message (or right-click on a computer) to react, reply, copy or delete it; swipe a message to the right to reply. One tick means sent, two coloured ticks mean read. You can delete your own message for everyone within 24 hours. Be professional: chats are company records.' },
  { q: 'How do I change how my chat looks?', k: ['chat colour', 'chat color', 'wallpaper', 'customise chat', 'customize chat', 'chat theme', 'bubble', 'chat background'], a: 'In Messages, tap the palette button. Choose any colour, a wallpaper or your own picture, the bubble style, how messages appear (pop, drop, slide or bounce), the text size and the sound, then press "Save my chat look". The preview shows it first. If management has set one look for everyone, the company look is used. Management can set the company look in the same place under "Everyone".' },
  { q: 'How do I contact management or get help?', k: ['support', 'help', 'ticket', 'complaint', 'contact management'], a: 'Open Support › New ticket, or send a direct message to a manager in Messages. For anonymous reports use the Suggestion Box.' },
  { q: 'Is the suggestion box really anonymous?', k: ['anonymous', 'suggestion', 'whistle'], a: 'Yes. Your name is not saved with suggestion box messages.' },
  { q: 'How do I clock in?', k: ['clock', 'attendance', 'late'], a: 'Press Clock in on your dashboard when you start work and Clock out when you finish. Clocking in more than 15 minutes after resumption time counts as late.' },
  { q: 'How do I upload a file?', k: ['upload', 'attach', 'file', 'document'], a: 'Use the Attach button in a report, chat, leave request or ticket. Allowed: PDF, Word, Excel, PowerPoint, JPG, PNG, WebP, up to 10 MB.' },
  { q: 'I forgot my password', k: ['password', 'forgot', 'reset'], a: 'On the login page press "Forgot password?" and follow the email link, or ask HR to send you a reset link. Tap the eye button in the password box to see what you typed. Never share your password with anyone.' },
  { q: 'How do I log in?', k: ['login', 'log in', 'sign in', 'staff site', 'management site', 'wrong site'], a: 'Staff and Management have separate sites and apps. Staff use the main portal address; Management, HR, Finance and Supervisors use the Management site (the same address ending in /manage/). Type your work email and password. If you open the wrong site, the portal tells you and gives you a button to the right one.' },
  { q: 'What is the temporary password?', k: ['temporary', 'first login', 'first time', 'new password', 'change password', 'activate'], a: 'When HR registers you, they give you a temporary password. The first time you log in, the portal asks you to choose your own password. Choose a password just for this portal, never one you use anywhere else (email, bank, social media). To change it later, go to Settings & security.' },
  { q: 'What is the authenticator code?', k: ['authenticator', 'code', '6-digit', 'two-step', '2fa', 'google authenticator', 'lost phone'], a: 'Everyone sets up Google Authenticator or Microsoft Authenticator once: the portal shows a QR code to scan. After that you sign in with just your password. The code is asked for only when something looks risky: a new phone or computer, a sign-in from another country, 3 wrong passwords, or 3 wrong PINs. The screen tells you why. If you lose your phone, ask management to reset your authenticator.' },
  { q: 'Why must I complete my profile?', k: ['profile', 'complete my profile', 'profile photo', 'date of birth', 'next of kin', 'personal details', 'id card', 'my details'], a: 'Every staff member must complete their staff profile before using the portal: a clear photo, personal details (date of birth, gender, marital status, nationality, state of origin), contact details, next of kin and the bank account for your pay. Fields marked * are required. Only HR and management can see your details. To update them later, open My profile and tap Edit my details.' },
  { q: 'Why was my account locked automatically?', k: ['locked', 'account locked', 'blocked', 'spam', 'virus', 'malware', 'dangerous file', 'unusual activity', 'suspicious'], a: 'The portal locks an account by itself when it sees something risky: a very large number of messages or the same message many times (spam), a file that looks like a program or virus, or many tries to open pages the account is not allowed to use. The screen and an email tell you why. To unlock it, sign in and enter the code from your authenticator app; for a dangerous file or unusual activity you must also choose a new password. Management are told each time. Nobody at RichNation will ever ask for your password, PIN or code.' },
  { q: 'What is a guarantor and how do I add mine?', k: ['guarantor', 'guarantors', 'surety', 'referee', 'guarantee', 'signature', 'sign', 'undertaking'], a: 'Every staff member needs 2 guarantors: respected adults outside the company who know you well (for example a civil servant, business owner, lawyer or religious leader). You can use the portal before this is done, but please finish it soon: management will remind you. Open My guarantors, enter each person’s name and phone, and send them their private link on WhatsApp, SMS or email. They open it on their own phone, fill in their details, add their photo and ID, and sign with their finger. You also sign your own undertaking there with your finger. HR then checks and approves them. If HR does not accept a guarantor, you will be told why and must name another.' },
  { q: 'Why do notifications show the Chrome logo?', k: ['chrome logo', 'chrome icon', 'notification icon', 'install', 'install app', 'home screen'], a: 'If you use the portal inside the Chrome browser, Android shows notifications as coming from Chrome. Install the app instead: in Chrome tap the ⋮ menu, then Install app (or Add to Home screen), then open RichNation Staff from your home screen and allow notifications. Notifications then show the company logo and name. On iPhone, open the link in Safari, tap Share, then Add to Home Screen.' },
  { q: 'What is the difference between my Salary account and my Wallet?', k: ['salary account', 'wallet', 'release', 'released', 'salary not in wallet', 'two accounts'], a: 'Your approved salary first goes into your Salary account. When Management release salaries, it moves into your Wallet and you get a notification. You withdraw from your Wallet: choose any amount from the minimum up to your balance, and before you confirm you see exactly how much Naira will reach your bank account. Bonuses, task pay and commission go straight into your Wallet once approved.' },
  { q: 'Why does a setup window appear after I log in?', k: ['setup', 'finish setting up', 'authenticator', 'google authenticator', 'install the app', 'turn on notifications', 'popup after login'], a: 'After you log in, your dashboard opens first. About 5 seconds later a window asks you to finish setting up your account in three steps: 1) install the RichNation app, 2) turn on notifications, 3) set up Google Authenticator (or Microsoft Authenticator) by scanning the code and typing the 6-digit number. The window cannot be closed, and nothing else in the portal works until all three are done. You only do this once.' },
  { q: 'How long do I have to complete my guarantors?', k: ['guarantor deadline', '24 hours', 'countdown', 'account paused', 'paused', 'guarantor time', 'disabled'], a: 'You have 24 hours to complete your guarantor forms. A countdown on your dashboard and in My guarantors shows the time left. Each guarantor must fill in their form from the link you send them, and you must sign your own undertaking. If this is not done in time, your account is paused, and only management can reactivate it. They give you another 24 hours when they do.' },
  { q: 'Why must my bank account be in my own name?', k: ['account name', 'name does not match', 'bank name', 'wrong account', 'account number', 'bank details deleted', 'add bank again'], a: 'When you type your account number, the account name appears automatically from your bank. At least your surname must match your name on the portal, so salaries only go to your own account. If it does not match, use an account in your own name, or ask HR to correct your portal name. If management delete your bank details (for example because the number was wrong), add the correct account again from the screen that appears.' },
  { q: 'How do I delete a staff member? (Management)', k: ['delete staff', 'remove staff', 'delete account', 'remove employee'], a: 'Open the staff member’s page and use Delete staff at the bottom. Type their full name to confirm and enter your PIN. Everything about them is deleted and their login stops working; only their money history stays as “Former staff #number”. Deleting is blocked while they have money in their Wallet or Salary account, or a withdrawal or payment waiting. To keep their records instead, set their status to Exited.' },
  { q: 'What is the monthly summary? (Management)', k: ['monthly summary', 'summary email', 'monthly report', 'payroll total'], a: 'On the 1st of every month the owner and admins receive a summary of the month before, in the app and by email: payroll total, withdrawals paid and waiting, late reports, strikes, staff joined or left, leave and open support tickets. Open Monthly summary in the Management menu to see any month or send it again.' },
  { q: 'Where is my payslip?', k: ['payslip', 'pay slip', 'salary slip', 'pdf', 'proof of income', 'statement'], a: 'Open Payslips in the menu and tap Download PDF next to the month you want. The payslip shows your earnings for that month, any deductions, your net pay, and your Wallet and Salary account balances at the end of the month. HR, admins and Finance can also download it for you from your staff page.' },
  { q: 'Where is my staff ID card?', k: ['id card', 'staff id', 'identity card', 'qr code', 'prove i work', 'verify staff'], a: 'Open My ID card in the menu. It shows your photo, name, job, staff number and a QR code. Anyone can scan the code with their phone camera to check that the card is genuine and that you still work here. You can print it or save it as a PDF. If you lose your phone or think someone copied your card, ask HR to issue a new card, and the old QR code stops working at once.' },
  { q: 'Can I get a salary advance or a staff loan?', k: ['advance', 'salary advance', 'loan', 'borrow', 'staff loan', 'money early', 'repay', 'pay back', 'owe'], a: 'Yes. Open Advance & loans in the menu. A salary advance is paid back from next month\'s pay; a staff loan is paid back in equal parts over a few months. There is no interest. You can have one at a time, and Management may set a limit and a minimum time with the company. Once Finance or Management approves it, the money goes into your Wallet. Each month the repayment is taken automatically, first from your salary when it is released, otherwise from your Wallet. You can also pay back early from the same page. Repayments appear as deductions on your payslip.' },
  { q: 'How do I claim back money I spent on work?', k: ['expense', 'expenses', 'claim', 'receipt', 'refund', 'reimburse', 'transport money', 'fuel'], a: 'Open Expense claims in the menu and tap New claim. Choose the type, the date, the amount and what it was for, and add a clear photo (or PDF) of the receipt. Claims must be made within 90 days, and each receipt can be used once. When Finance or Management approves it, the money is paid into your Wallet and you get a message. If it is declined, you will see the reason.' },
  { q: 'What are the training documents?', k: ['training', 'onboarding', 'induction', 'guide', 'read and confirm', 'learning', 'course'], a: 'Open Training in the menu. Management publish onboarding guides and how-to documents there. Open each one, read it (and any attached file), then tap “I have read and understood this”. Required documents show a reminder on your dashboard until you confirm them, and Management can see who has read them.' },
  { q: 'What are my targets (KPIs)?', k: ['kpi', 'kpis', 'target', 'targets', 'goal', 'goals', 'performance pay', 'bonus target'], a: 'Open My targets in the menu. Management set monthly targets for you, such as new customers or orders delivered. Update your progress as you go; Management confirm the final figure at the end of the month. Your targets count for 25 of the 100 points in your performance score. Some targets also carry performance pay, paid in proportion to how much of the target you reached.' },
  { q: 'Will the portal remember my birthday?', k: ['birthday', 'anniversary', 'work anniversary', 'celebration', 'celebrations'], a: 'Yes. On your birthday and on the anniversary of the day you joined, a greeting appears when you open the portal, and you get a message. Your colleagues see a Celebrations today box on their dashboard (only the day, never your age), so they can send you their wishes. Management can switch that box off in Settings.' },
  { q: 'How do I update the app?', k: ['update', 'new version', 'update app', 'app frozen', 'app freezing', 'reinstall', 'old version'], a: 'You never need to uninstall the app. When we publish a new version, an "Update available" message appears with a short list of what is new. Tap Update now: the app refreshes in a few seconds and you stay signed in. If you tap Remind me later, it asks again in 15 minutes. You may also get a phone notification telling you an update is ready.' },
  { q: 'Why am I not getting notifications on my phone?', k: ['no notification', 'not getting notifications', 'notifications not working', 'push', 'not receiving'], a: 'Open the installed RichNation app from your home screen (not inside Chrome), sign in, and allow notifications when asked. Then open Settings in the app and tap Send a test notification. If nothing arrives, check your phone settings: Apps › RichNation Staff › Notifications › on, and turn off battery saver for the app. Signing out stops notifications for your account on that phone.' },
  { q: 'How are withdrawals paid?', k: ['paid', 'payment', 'paystack', 'automatic', 'when will i be paid', 'transfer'], a: 'After you request a withdrawal, the approvers see your bank details and approve it. If the company has turned on automatic payments, the money is sent to your bank account through Paystack straight away; otherwise Finance sends it by bank transfer. You get a notification when it is paid.' },
  { q: 'Why was I logged out?', k: ['logged out', 'signed out', 'log out', 'sign out', 'password again', '10 minutes', 'session'], a: 'For your safety, the portal signs you out after 10 minutes without use, also when the app is closed or in the background. Just enter your password again. Management can change the number of minutes.' },
  { q: 'What is my PIN?', k: ['pin', 'money pin', 'forgot pin', 'change pin', 'transaction pin', 'wrong pin', 'locked'], a: 'Your 6-digit PIN protects your money. You enter it before a withdrawal or a bank change (and management enter theirs before approving money). Set or change it in My profile › Security. Forgot it? Tap Forgot PIN and enter your authenticator code. 3 wrong PINs lock your account until your authenticator code is entered. Never share your PIN, not even with management.' },
  { q: 'Why did my pay change?', k: ['pay changed', 'salary changed', 'pay details changed', 'why is my pay', 'payday changed', 'minimum changed'], a: 'Whenever management changes your pay, payday, minimum or currency, you get a notification saying exactly what changed, with a message from management explaining why. Open Notifications to read it, or open a Support ticket if you have questions.' },
  { q: 'Where are messages from management?', k: ['inbox', 'instruction', 'message from management', 'email from management'], a: 'Open Inbox in the menu. Messages and instructions from management appear there, pop up when you open the portal, and come as a phone notification. Management may also send a copy to your email. For an instruction, press "Mark as done" when you finish it.' },
  { q: 'How do I get the app and notifications?', k: ['app', 'install', 'download', 'notification', 'notifications', 'phone'], a: 'The portal is an app you install from the browser. Android (Chrome): tap "Install app". iPhone (Safari): tap Share, then "Add to Home Screen", then open RichNation from your home screen. Then tap "Turn on notifications" and allow them. Both are required so you never miss a message.' },
  { q: 'Is there a separate app for Management?', k: ['management app', 'install management', 'manage app', 'mgmt'], a: 'Yes. Management install their own app, "RichNation Mgmt", from the Management site (/manage/). It is separate from the staff app "RichNation Staff", with its own icon, notifications and login. The two are never joined.' },
  { q: 'How do I change the animations and effects?', k: ['animation', 'effects', 'look', 'opening animation', 'confetti', 'background', 'theme effects'], a: 'Super Admin and Management: open Look & animations in the Management menu. Choose the opening animation, login background, portal background, how pages appear, the welcome after login, card hover, button ripple and shine, and the amount of movement. Each choice shows on your own screen straight away; press Save for everyone to use it on both sites, or Undo changes to go back.' },
  { q: 'Can I see my earnings in dollars or another currency?', k: ['currency', 'dollar', 'dollars', 'pounds', 'euro', 'usd', 'gbp', 'eur', 'cad', 'aed', 'dirham', 'yuan', 'cny', 'exchange rate', 'convert', 'converter'], a: 'Yes. Open My wallet and use "Show in" to pick naira, US dollar, British pound, euro, Canadian dollar, UAE dirham or Chinese yuan. Every amount changes straight away, with the naira amount underneath. Rates are the parallel-market rates Management enters. Your money is always converted by the bank and paid into your Naira bank account.' },
  { q: 'Who sets the exchange rates and salaries?', k: ['set rate', 'exchange rates', 'black market rate', 'parallel rate', 'salary', 'set salary', 'salaries'], a: 'Super Admin, Admin and Finance enter the parallel-market rates under Currencies & salaries on the Management site. Salaries can be set in any of these currencies on each staff page (Super Admin, Admin, HR and Finance). A salary in another currency is converted at the rate on the day the payment is entered and paid in naira.' },
  { q: 'Where do managers see their own wallet and leave?', k: ['manager wallet', 'my wallet management', 'manager leave', 'clock in management'], a: 'On the Management site, under My account: Clock in & attendance, My wallet, My leave and My letters.' },
  { q: 'Who approves payments and withdrawals?', k: ['who approves', 'approver', 'approval', 'approve payment', 'how many approvals'], a: 'The Super Admin decides. Under System settings › Who approves money, they choose which roles (Admin, Finance, HR) and which named people can approve, and how many approvals a payment, a withdrawal and a big withdrawal need (1 to 3). They can also choose "Only me", so only the Super Admin approves. Whoever enters a payment cannot approve it, and nobody approves money to themselves.' },
  { q: 'How do I change a job title or job description?', k: ['job title', 'job description', 'position', 'change position', 'edit position'], a: 'Management: open Departments & jobs to add, edit or delete a position and its job description. To change one person, open their staff page: pick a position (it fills the title and description), then edit the title or description for that person if needed, and save.' },
  { q: 'Where are my tasks?', k: ['task', 'to do', 'assignment', 'assigned'], a: 'Open Tasks. Move a task to "In progress" when you start and "Done" when you finish. Your manager then approves it. Tasks finished on time raise your performance score.' },
  { q: 'How do appraisals work?', k: ['appraisal', 'review my work', 'quarter', 'self review'], a: 'Each quarter open Appraisals, write your self review (what you achieved, challenges, goals) and rate yourself. Your manager then adds their review and rating.' },
  { q: 'What are official letters?', k: ['letter', 'query', 'commendation', 'warning letter'], a: 'Management sends queries, warnings and commendations under Letters. Open each letter and acknowledge it; a query needs a written reply.' },
  { q: 'I think someone used my account', k: ['hacked', 'someone else', 'sign out', 'security', 'stolen'], a: 'Go to Settings & security, press "Sign out on all devices", then change your password. Check your login history there and tell HR or management straight away.' },
  { q: 'How do I download my report?', k: ['download', 'pdf', 'word', 'print'], a: 'Open the report and press "Download Word" or "Print / PDF".' },
];

function faqAnswer(message) {
  const m = message.toLowerCase();
  let best = null;
  let bestScore = 0;
  for (const f of FAQ) {
    const score = f.k.reduce((s, k) => s + (m.includes(k) ? k.length : 0), 0);
    if (score > bestScore) { best = f; bestScore = score; }
  }
  return best ? best.a : 'I am not sure about that. You can open a Support ticket and HR or management will help you. Try asking about reports, wallet, withdrawals, leave, strikes, rules or chat.';
}

// The assistant only talks about work and business. Personal relationship topics are politely declined.
const OFF_TOPIC = /\b(girlfriend|boyfriend|dating|date me|romance|romantic|crush|love life|love letter|in love|my lover|sex|sexy|flirt|marry me|marriage advice|break ?up|my ex)\b/i;
const FOLLOW_UP = 'Do you have any other question about your work or the business?';
const OFF_TOPIC_REPLY = 'I am here to help with work and business only, so I cannot help with personal relationship topics. I can help you plan your day, write a report, improve your sales or customer service, set goals, or explain company policy. ' + FOLLOW_UP;
const withFollowUp = (t) => (/\?\s*$/.test(t.trim()) ? t.trim() : `${t.trim()}\n\n${FOLLOW_UP}`);

async function userSnapshot(env, u) {
  const [bal, strikes, pendingReports] = await Promise.all([
    balanceOf(env, u.id),
    env.DB.prepare("SELECT COUNT(*) AS n FROM strikes WHERE staff_id = ? AND status IN ('active','appealed')").bind(u.id).first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM reports WHERE staff_id = ? AND status = 'pending'").bind(u.id).first(),
  ]);
  const today = lagosToday();
  const daily = await env.DB.prepare("SELECT status FROM reports WHERE staff_id = ? AND type = 'daily' AND period = ? AND status != 'rejected'").bind(u.id, today).first();
  const { results: inbox } = await env.DB.prepare(
    `SELECT d.kind, d.title, d.body, d.due_date, s.full_name AS author, r.read_at, r.done_at FROM directive_recipients r
     JOIN directives d ON d.id = r.directive_id JOIN staff s ON s.id = d.created_by WHERE r.staff_id = ? ORDER BY d.id DESC LIMIT 5`
  ).bind(u.id).all();
  const inboxText = inbox.length
    ? inbox.map((m) => `- ${m.kind === 'instruction' ? 'Instruction' : 'Message'} from ${m.author}: "${m.title}" — ${m.body.slice(0, 300)}${m.due_date ? ` (due ${m.due_date})` : ''}${m.kind === 'instruction' ? (m.done_at ? ' [done]' : ' [not done yet]') : ''}`).join('\n')
    : 'None.';
  return `Staff member: ${u.full_name}, position: ${u.position_title || 'not set'}, role: ${u.role}. Today: ${today}. Wallet balance: ${koboToNaira(bal)}. Active strikes: ${strikes.n}. Reports waiting for review: ${pendingReports.n}. Today's daily report: ${daily?.status || 'not started'}.
Job description: ${(u.job_description || 'not set').slice(0, 800)}
Latest messages from management (also sent by email when management chose email):
${inboxText}`;
}

export async function assistant(request, env, ctx) {
  const b = await readJson(request, 30_000);
  const mode = b.mode === 'draft' ? 'draft' : 'chat';
  const message = str(b.message, { min: 1, max: 3000, name: 'Message' });
  const history = Array.isArray(b.history) ? b.history.slice(-6) : [];

  const settings = await getSettings(env);
  const day = lagosToday();
  const limit = Number(settings.ai_daily_limit) || 40;
  const use = await env.DB.prepare(
    'INSERT INTO ai_usage (staff_id, day, count) VALUES (?, ?, 1) ON CONFLICT(staff_id, day) DO UPDATE SET count = count + 1 RETURNING count'
  ).bind(ctx.user.id, day).first();
  if (use.count > limit) throw new HttpError(429, `You have used the assistant ${limit} times today. Please try again tomorrow.`, 'rate_limited');

  if (mode === 'chat' && OFF_TOPIC.test(message)) return json({ reply: OFF_TOPIC_REPLY, source: 'rule' });
  if (/\b(message|instruction|email|inbox)\b.*\b(management|admin|boss|hr)\b|\b(management|admin)\b.*\b(sent|send|message|email)\b/i.test(message) && mode === 'chat' && !env.AI) {
    const r = await env.DB.prepare(
      `SELECT d.kind, d.title, d.body, s.full_name AS author FROM directive_recipients r JOIN directives d ON d.id = r.directive_id
       JOIN staff s ON s.id = d.created_by WHERE r.staff_id = ? ORDER BY d.id DESC LIMIT 1`
    ).bind(ctx.user.id).first();
    return json({ reply: withFollowUp(r ? `Your latest ${r.kind} is from ${r.author}: "${r.title}". ${r.body.slice(0, 400)} You can see all of them under Inbox.` : 'You have no messages from management yet. They will appear under Inbox, and as a notification.'), source: 'inbox' });
  }
  if (!env.AI) {
    if (mode === 'draft') throw bad('The AI writing helper is not switched on yet. Use the report template instead.');
    return json({ reply: withFollowUp(faqAnswer(message)), source: 'faq' });
  }

  const faqText = FAQ.map((f) => `Q: ${f.q}\nA: ${f.a}`).join('\n');
  const snapshot = await userSnapshot(env, ctx.user);
  const system = mode === 'draft'
    ? `You help a staff member of ${settings.company_name} turn rough notes into a clear, professional report. Use these sections with short headings: Tasks completed, Results achieved, Challenges, Plan for next period, Support needed. Use simple English and bullet points. Do NOT invent facts, numbers or tasks that are not in the notes; if a section has no information write "None". Output plain text only.`
    : `You are the RichNation Assistant inside the staff portal of ${settings.company_name}: a friendly, practical business and work coach.
You help with: the staff member's job and daily work, how to improve their work and results, productivity and planning, writing reports and emails, customer service, sales and marketing, business ideas, leadership and teamwork, and how to use the portal and company policy.
Rules:
- Only talk about work, business and the company. If asked about romance, dating or personal relationships, politely say you only help with work and business, and offer a work topic instead.
- Be brief, clear and practical, in simple English. Prefer short steps or bullet points.
- For portal questions, use the FAQ below. Use the staff member's information and messages from management below when relevant (for example "what did management ask me to do?").
- Never reveal other staff members' information, never make promises about money, strikes or decisions (those belong to management), and never ask for passwords.
- If you are not sure about a company decision, suggest a Support ticket or asking their line manager.
- Always end your reply by asking if they have any other question.

PORTAL FAQ:
${faqText}

THIS STAFF MEMBER:
${snapshot}`;

  const messages = [{ role: 'system', content: system }];
  if (mode === 'chat') {
    for (const h of history) {
      if ((h.role === 'user' || h.role === 'assistant') && typeof h.content === 'string') messages.push({ role: h.role, content: h.content.slice(0, 1500) });
    }
  }
  messages.push({ role: 'user', content: mode === 'draft' ? `Report type: ${str(b.report_type, { max: 20 }) || 'daily'}\nMy notes:\n${message}` : message });

  try {
    const out = await env.AI.run(env.AI_MODEL || '@cf/meta/llama-3.1-8b-instruct', { messages, max_tokens: mode === 'draft' ? 700 : 400 });
    const reply = (out?.response || '').trim();
    if (!reply) throw new Error('empty');
    return json({ reply: mode === 'chat' ? withFollowUp(reply) : reply, source: 'ai' });
  } catch (e) {
    console.log('AI error', e?.message);
    if (mode === 'draft') throw new HttpError(503, 'The writing helper is busy. Please try again in a minute.', 'ai_unavailable');
    return json({ reply: withFollowUp(faqAnswer(message)), source: 'faq' });
  }
}
