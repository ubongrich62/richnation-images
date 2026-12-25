// AI assistant (Cloudflare Workers AI). Falls back to the built-in FAQ if AI is not available.
// RULE: whenever a portal feature is added or changed, update the FAQ below.
import { json, readJson, str, bad, getSettings, balanceOf, koboToNaira, lagosToday, HttpError } from '../lib.js';

export const FAQ = [
  { q: 'How do I submit my daily report?', k: ['daily report', 'submit report', 'write report', 'how report'], a: 'Go to Reports › New report, choose "Daily", fill in the template (tasks done, results, challenges, plan for tomorrow, support needed), then press Submit. It saves as a draft automatically every 30 seconds. Daily reports are due by 11:59 pm.' },
  { q: 'When are reports due?', k: ['deadline', 'due', 'when report', 'weekly report', 'monthly report', 'yearly report'], a: 'Daily: 11:59 pm the same day. Weekly: Sunday 11:59 pm. Monthly: by the 3rd of the next month. Yearly: at the end of the year and before taking annual leave.' },
  { q: 'Can I edit a report after submitting?', k: ['edit report', 'change report', 'locked'], a: 'No. A submitted report is locked. If management returns it for correction you can edit it and submit again.' },
  { q: 'What do report statuses mean?', k: ['pending', 'approved', 'rejected', 'returned', 'status'], a: 'Pending = waiting for management review. Approved = accepted (with a 1–5 star rating). Rejected = not accepted (reason shown). Returned = fix it and submit again.' },
  { q: 'How does my wallet work?', k: ['wallet', 'balance', 'money', 'salary', 'paid'], a: 'Your pay first lands in your Main account, then moves to your Wallet: on payday for a fixed salary, or when your performance pay reaches the payment minimum. Payments Management enter (bonus, commission, allowances) must be approved by the approvers the Super Admin chose before they appear. Payments waiting for approval are shown on your dashboard. You withdraw from your Wallet.' },
  { q: 'How do I withdraw?', k: ['withdraw', 'withdrawal', 'cash out', 'payout', 'minimum'], a: 'Open My wallet and tap Withdraw. You can withdraw any amount from ₦100 (unless Management change it) up to what is in your Wallet, on any day (unless Management limit withdrawals to payday and the five days after it). Type the amount in the currency you see, or tick Withdraw my whole balance, and enter your 6-digit PIN. Before you confirm, you see how much Naira will reach your bank. Every withdrawal is approved by Management and paid to your bank. When it is approved you get a message that your payment has been sent. Expect it in your account within 2 to 3 working days (weekends and public holidays are not counted). If it has not arrived after 3 working days, contact your bank first, then your admin through Support. Money in your Main account cannot be withdrawn until it moves to your Wallet.' },
  { q: 'When is my next payment?', k: ['next payment', 'next payout', 'payday', 'when will i be paid', 'when do i get paid', 'headed your way', 'progress', 'payment minimum'], a: 'Look at the Earnings panel on your main page. On a fixed salary it shows this month’s salary in your Main account, any deductions, and the payday when it moves to your Wallet. If you are performance-based it shows your progress to the payment minimum, like a progress bar, and says “Payment minimum reached” once you get there; Management then move it to your Wallet.' },
  { q: 'How do I hide my balance?', k: ['hide', 'hide amount', 'hide balance', 'show amount', 'privacy', 'see in naira', 'naira switch'], a: 'Tap Hide amounts on the Earnings panel or My wallet; every amount turns to dots until you tap Show amounts. Your money is shown in the currency you chose. Naira is shown only if Management has allowed it for you; then you can switch to Naira in My profile or My wallet.' },
  { q: 'How does performance pay work?', k: ['performance pay', 'performance based', 'paid per task', 'task pay', 'commission', 'top up', 'fixed salary', 'pay type'], a: 'Some staff are on a fixed salary and some are performance-based. If you are performance-based, everything Management pay you (approved reports, tasks, bonuses) builds up in your Main account, and you watch a progress bar fill towards the payment minimum (₦80,000 unless Management change it). When it is reached, you and Management are told, and Management move it to your Wallet. If you are on a fixed salary (at least ₦80,000 a month), your monthly salary appears locked in your Main account on the 1st and moves to your Wallet on payday. Everyone withdraws from the Wallet from ₦100. Management choose your pay type when they register you, and can change it or the amounts at any time; you get a message when they do.' },
  { q: 'Where can I see everything I have earned?', k: ['revenue page', 'total earned', 'since i joined', 'portfolio', 'all my earnings', 'how much have i earned', 'bonus total'], a: 'Open Revenue in the menu. It shows the total you have earned since you joined, your average a month, an estimate for this month and for the whole year, a breakdown by type (salary, performance pay, bonuses, task pay, commission, allowances and other pay) and a chart of every month. Deductions are shown separately. Salary advances, loans and expense refunds are not earnings, so they are not counted. Only you can see your own figures.' },
  { q: 'Why does the green bar on my earnings move?', k: ['bar', 'progress bar', 'green bar', 'orange bar', 'bar not moving', 'earnings not moving'], a: 'For performance pay, the bar shows how much of the payment minimum is in your Main account. It is orange while it fills up and moves forward each time Management add pay for your approved work; the amount counts up too. It turns green only when you reach the minimum. Then Management move the money to your Wallet and the bar starts again. For a fixed salary, the bar shows how close payday is.' },
  { q: 'What is my estimated revenue?', k: ['estimated revenue', 'estimate', 'revenue', 'how much will i earn', 'last 28 days', 'projected'], a: 'On your dashboard, under Earnings, "Your estimated revenue" shows three figures: what you were paid in the last 28 days, an estimate for this whole month, and last month. On a fixed salary the estimate is your monthly salary plus any bonuses or task pay already approved this month. On performance pay it follows your pace so far (what you have earned, divided by the days gone, times the days in the month). Deductions are not included. It is a guide, not a promise. Tap the (i) next to it for details.' },
  { q: 'What does "A payment is headed your way" mean?', k: ['headed your way', 'payment is coming', 'expect payment', 'when will i get paid', 'payment minimum'], a: 'It means money in your Main account is due to move to your Wallet. On a fixed salary, your salary moves on payday (the date is shown). On performance pay, it appears once you reach the payment minimum; Management are told and move it to your Wallet, usually before payday. Below it you see this month’s earnings and a bar: for performance pay the bar shows how close you are to the payment minimum, for a salary it shows how close payday is. "View payment activity" opens My wallet with every payment.' },
  { q: 'Why do I get a Bible verse and a message in the morning?', k: ['bible', 'verse', 'word for today', 'daily word', 'devotion', 'morning message', 'prayer', 'fasting', 'sunday', 'church', 'gnb'], a: 'RichNation is built on faith in God, so the portal sends everyone an encouraging message with a Bible verse from the Good News Bible. At 6 am: a new-week message on Monday, a prayer and fasting reminder on Wednesday, a Word for today on Tuesday, Thursday and Friday, and a Sunday greeting. At 6 pm: a weekend greeting on Friday and a reminder about church on Saturday evening. Special days like Christmas, New Year and Easter have their own message. You see it in your notifications, at the top of your dashboard and in the RichNation General group.' },
  { q: 'Will the company remember my birthday and my time here?', k: ['birthday', 'anniversary', 'milestone', 'months', 'one year', 'one week', 'work anniversary'], a: 'Yes. On your birthday the portal sends you a birthday message with a blessing at 6 am, and tells your colleagues so they can celebrate you. It also celebrates your time with us: one week, every month up to 11 months, and every full year. Make sure your date of birth is correct on your profile.' },
  { q: 'How do I send my design for approval?', k: ['design', 'designer', 'graphic', 'flyer', 'billboard', 'upload design', 'approve design', 'thumbnail', 'poster', 'book cover'], a: 'Graphic designers: open My designs and tap Upload design. Choose the brand (for example RichNation Music, RichNation Mall, RichNation Academy, RichNation WBPT Podcast, RichNation Animation, RichNation Stories, UbongRich Foundation or the Founder’s books), the type (flyer, billboard, social media post and so on), a title and the file (JPG, PNG, WebP or PDF, up to 25 MB). Management approve it, ask for changes or reject it, and you get a notification. If they ask for changes, open the design and send the corrected version. Every version is kept, and your approved designs count towards your performance.' },
  { q: 'Why was money removed from my Wallet or Main account?', k: ['money removed', 'removed by management', 'balance zero', 'wallet empty', 'main account empty', 'money taken'], a: 'Management can remove money from your Wallet or Main account for a serious reason, such as theft, fraud, damage to company property or money paid to you by mistake. When they do, you get a notification with the reason, and it shows in your Wallet history. If you think it is wrong, speak to Management or use Support.' },
  { q: 'Why was money deducted from my salary?', k: ['deduction', 'deducted', 'salary cut', 'money removed', 'appeal deduction', 'reply deduction', 'target not met'], a: 'If you are on a fixed salary, Management can deduct part of your monthly salary when work is not done well or a task or target they set is not met. Only payment approvers can do it, at most half of the month’s salary (unless Management change the limit), and always with a written reason and, often, advice on how to do better. You get a message straight away. If you think it is wrong, open My wallet, find the deduction and tap Reply, once. Management then keep it or give the money back, and you are told either way. Deductions also appear on your payslip.' },
  { q: 'Why can I not change my currency?', k: ['cannot change currency', 'currency locked', 'currency set by management', 'choose currency'], a: 'Management can either let everyone choose their own currency (you pick it the first time you open the app) or set one currency for everyone. If they set one, you see that currency, unless they have given you permission to choose. You are always paid in naira.' },
  { q: 'How do I change my bank details?', k: ['bank', 'account number', 'change bank'], a: 'Go to Profile › Bank details › Request change. HR or management must approve the change before it is used, to protect you from fraud.' },
  { q: 'How is my performance score calculated?', k: ['performance', 'score', 'grade', 'bonus multiplier'], a: 'Out of 100: reports on time (25), report quality ratings (30), tasks done on time (25) and attendance (20). Each active strike removes 10 points (max 30). 90+ Excellent, 75+ Very good, 60+ Good, 40+ Needs improvement.' },
  { q: 'What is a strike?', k: ['strike', 'warning', 'punish', 'discipline', 'three strikes', '3 strikes'], a: 'A strike is given when you break a company rule. Strike 1 = written warning, Strike 2 = final warning, Strike 3 = management takeover: your account is restricted and wallet frozen until management decides. You can appeal once within 72 hours. Strikes expire after 90 days.' },
  { q: 'How do I appeal a strike?', k: ['appeal'], a: 'Open Strikes, choose the strike and press Appeal. Explain clearly what happened. You have 72 hours and one appeal per strike.' },
  { q: 'Where are the company rules?', k: ['rules', 'rulebook', 'policy', 'handbook'], a: 'Open Rules to see every rule, and Company Policy for the full handbook. You accepted the handbook when you first logged in.' },
  { q: 'How do I request leave or sick permission?', k: ['leave', 'permission', 'sick', 'off', 'holiday', 'vacation'], a: 'Go to Leave & Permission › New request. Choose the type, dates and reason, and name a colleague to cover. Sick leave over 2 days needs a doctor’s note. Annual leave needs your yearly report first.' },
  { q: 'How many leave days do I have?', k: ['leave days', 'leave balance'], a: 'Defaults: annual 20, sick 10, casual 5, maternity 84, paternity 10, compassionate 5, study 10 working days a year. Your exact balance is on the Leave page.' },
  { q: 'How do I chat with colleagues?', k: ['chat', 'message', 'talk', 'communicate', 'general group', 'group chat', 'all staff'], a: 'Open Messages. You can chat with any staff member, your department group and the RichNation General group (every staff member is in it and anyone can post), and read the company channel (announcements from Management). Press and hold a message (or right-click on a computer) to react, reply, copy or delete it; swipe a message to the right to reply. One tick means sent, two coloured ticks mean read. You can delete your own message for everyone within 24 hours. Be professional: chats are company records.' },
  { q: 'How do I change how my chat looks?', k: ['chat colour', 'chat color', 'wallpaper', 'customise chat', 'customize chat', 'chat theme', 'bubble', 'chat background'], a: 'In Messages, tap the palette button. Choose any colour, a wallpaper or your own picture, the bubble style, how messages appear (pop, drop, slide or bounce), the text size and the sound, then press "Save my chat look". The preview shows it first. If management has set one look for everyone, the company look is used. Management can set the company look in the same place under "Everyone".' },
  { q: 'How do I contact management or get help?', k: ['support', 'help', 'ticket', 'complaint', 'contact management'], a: 'Open Support › New ticket, or send a direct message to a manager in Messages. For anonymous reports use the Suggestion Box.' },
  { q: 'Is the suggestion box really anonymous?', k: ['anonymous', 'suggestion', 'whistle'], a: 'Yes. Your name is not saved with suggestion box messages unless you tick “Add my name”. Management can reply, and some answers are shared with everyone at the bottom of the Suggestion box page.' },
  { q: 'How do I clock in?', k: ['clock', 'attendance', 'late'], a: 'Press Clock in on your dashboard when you start work and Clock out when you finish. Clocking in more than 15 minutes after resumption time counts as late.' },
  { q: 'How do I upload a file?', k: ['upload', 'attach', 'file', 'document'], a: 'Use the Attach button in a report, chat, leave request or ticket. Allowed: PDF, Word, Excel, PowerPoint, JPG, PNG, WebP, up to 10 MB.' },
  { q: 'I forgot my password', k: ['password', 'forgot', 'reset'], a: 'On the login page press "Forgot password?" and follow the email link, or ask HR to send you a reset link. Tap the eye button in the password box to see what you typed. Never share your password with anyone.' },
  { q: 'How do I log in?', k: ['login', 'log in', 'sign in', 'staff site', 'management site', 'wrong site'], a: 'Staff and Management have separate sites and apps. Staff use the main portal address; Management, HR, Finance and Supervisors use the Management site (the same address ending in /manage/). Type your work email and password. If you open the wrong site, the portal tells you and gives you a button to the right one.' },
  { q: 'What is the temporary password?', k: ['temporary', 'first login', 'first time', 'new password', 'change password', 'activate'], a: 'When HR registers you, they give you a temporary password. The first time you log in, the portal asks you to choose your own password. Choose a password just for this portal, never one you use anywhere else (email, bank, social media). To change it later, go to Settings & security.' },
  { q: 'What is the authenticator code?', k: ['authenticator', 'code', '6-digit', 'two-step', '2fa', 'google authenticator', 'lost phone'], a: 'Everyone sets up Google Authenticator or Microsoft Authenticator once: the portal shows a QR code to scan. After that you sign in with just your password. The code is asked for only when something looks risky: a new phone or computer, a sign-in from another country, 3 wrong passwords, or 3 wrong PINs. The screen tells you why. If you lose your phone, ask management to reset your authenticator.' },
  { q: 'Why must I complete my profile?', k: ['profile', 'complete my profile', 'profile photo', 'date of birth', 'next of kin', 'personal details', 'id card', 'my details'], a: 'Every staff member must complete their staff profile before using the portal: a clear photo, personal details (date of birth, gender, marital status, nationality, state of origin), contact details, next of kin and the bank account for your pay. Fields marked * are required. Only HR and management can see your details. To update them later, open My profile and tap Edit my details.' },
  { q: 'Why was my account locked automatically?', k: ['locked', 'account locked', 'blocked', 'spam', 'virus', 'malware', 'dangerous file', 'unusual activity', 'suspicious'], a: 'The portal locks an account by itself when it sees something risky: a very large number of messages or the same message many times (spam), a file that looks like a program or virus, or many tries to open pages the account is not allowed to use. The screen and an email tell you why. To unlock it, sign in and enter the code from your authenticator app; for a dangerous file or unusual activity you must also choose a new password. Management are told each time. Nobody at RichNation will ever ask for your password, PIN or code.' },
  { q: 'What is a guarantor and how do I add mine?', k: ['guarantor', 'guarantors', 'surety', 'referee', 'guarantee', 'signature', 'sign', 'undertaking'], a: 'Every staff member needs 2 guarantors: respected adults outside the company who know you well (for example a civil servant, business owner, lawyer or religious leader). You can use the portal before this is done, but please finish it soon: management will remind you. Open My guarantors, enter each person’s name, phone and email address, and send them their private link on WhatsApp, SMS or email. They open it on their own phone, fill in their details, add their photo and ID, sign with their finger and confirm with their phone’s fingerprint. You also sign your own undertaking there with your finger and fingerprint. HR then checks and approves them. If HR does not accept a guarantor, you will be told why and must name another.' },
  { q: 'Where is my guarantor’s link? How do they sign?', k: ['guarantor link', 'no link', 'send link', 'link to guarantor', 'how do they sign', 'how does my guarantor sign', 'guarantor pending', 'second guarantor'], a: 'Open My guarantors. For a guarantor who has not signed, tap "Get the link to send", then Send on WhatsApp, Send by SMS or Copy link (making a new link stops the old one working). If Guarantor 2 is empty, type their name, phone and email address and tap "Create their link". Your guarantor then opens the link on their own phone, with no account or password: 1) they fill in their details (address, job, how long they have known you, ID number), 2) add a passport photo and a photo of their ID, 3) read the undertaking and tick that they agree, 4) sign with their finger, 5) confirm with their phone’s fingerprint (or face unlock) and send. HR then checks and approves it. The link works for 14 days.' },
  { q: 'Why does it ask for my fingerprint after I sign?', k: ['fingerprint', 'thumbprint', 'thumb', 'face unlock', 'face id', 'second signature', 'passkey', 'verify fingerprint'], a: 'After you sign with your finger, a pop-up asks you to confirm with your fingerprint. This is your second signature. Tap "Use my fingerprint" and put your thumb on your phone’s fingerprint sensor (or look at the phone if it uses face unlock). Your fingerprint stays on your phone: the portal only receives a "confirmed", with the date and time, which Management see beside your signature. Your phone may save this as a passkey for RichNation; that is normal. If your phone has no fingerprint or face lock, tap "My phone has no fingerprint or face lock" and you can still send; Management will see that the step was not possible.' },
  { q: 'Why do notifications show the Chrome logo?', k: ['chrome logo', 'chrome icon', 'notification icon', 'install', 'install app', 'home screen'], a: 'If you use the portal inside the Chrome browser, Android shows notifications as coming from Chrome. Install the app instead: in Chrome tap the ⋮ menu, then Install app (or Add to Home screen), then open RichNation Staff from your home screen and allow notifications. Notifications then show the company logo and name. On iPhone, open the link in Safari, tap Share, then Add to Home Screen.' },
  { q: 'What is the difference between my Main account and my Wallet?', k: ['main account', 'salary account', 'wallet', 'release', 'released', 'locked', 'salary not in wallet', 'two accounts', 'move to wallet'], a: 'Everyone has two accounts. Your Main account is where your pay waits; you cannot withdraw from it. Your Wallet is the money you can withdraw to your bank. On a fixed salary, your whole monthly salary appears in your Main account on the 1st, locked, and what is left moves to your Wallet on payday (the 20th unless Management change it). If you are performance-based, your approved earnings build up in your Main account with a progress bar; once they reach the payment minimum (₦80,000 unless Management change it), Management are told and move it to your Wallet. Expense refunds, loans and, for fixed-salary staff, bonuses go straight into your Wallet.' },
  { q: 'Why does a setup window appear after I log in?', k: ['setup', 'finish setting up', 'authenticator', 'google authenticator', 'install the app', 'turn on notifications', 'popup after login'], a: 'After you log in, your dashboard opens first. About 5 seconds later a window asks you to finish setting up your account in three steps: 1) install the RichNation app, 2) turn on notifications, 3) set up Google Authenticator (or Microsoft Authenticator) by scanning the code and typing the 6-digit number. The window cannot be closed, and nothing else in the portal works until all three are done. You only do this once.' },
  { q: 'How long do I have to complete my guarantors?', k: ['guarantor deadline', '24 hours', 'countdown', 'account paused', 'paused', 'guarantor time', 'disabled'], a: 'You have 24 hours to complete your guarantor forms. A countdown on your dashboard and in My guarantors shows the time left. Each guarantor must fill in their form from the link you send them, and you must sign your own undertaking. If this is not done in time, your account is paused, and only management can reactivate it. They give you another 24 hours when they do.' },
  { q: 'Why must my bank account be in my own name?', k: ['account name', 'name does not match', 'bank name', 'wrong account', 'account number', 'bank details deleted', 'add bank again'], a: 'When you type your account number, the account name appears automatically from your bank. At least your surname must match your name on the portal, so salaries only go to your own account. If it does not match, use an account in your own name, or ask HR to correct your portal name. If management delete your bank details (for example because the number was wrong), add the correct account again from the screen that appears.' },
  { q: 'How do I delete a staff member? (Management)', k: ['delete staff', 'remove staff', 'delete account', 'remove employee'], a: 'Open the staff member’s page and use Delete staff at the bottom. Type their full name to confirm and enter your PIN. Everything about them is deleted and their login stops working; only their money history stays as “Former staff #number”. Deleting is blocked while they have money in their Wallet or Salary account, or a withdrawal or payment waiting. To keep their records instead, set their status to Exited.' },
  { q: 'What is the monthly summary? (Management)', k: ['monthly summary', 'summary email', 'monthly report', 'payroll total'], a: 'On the 1st of every month the owner and admins receive a summary of the month before, in the app and by email: payroll total, withdrawals paid and waiting, late reports, strikes, staff joined or left, leave and open support tickets. Open Monthly summary in the Management menu to see any month or send it again.' },
  { q: 'Where is my payslip?', k: ['payslip', 'pay slip', 'salary slip', 'pdf', 'proof of income', 'statement'], a: 'Open Payslips in the menu and tap Download PDF next to the month you want. The payslip shows your earnings for that month, any deductions, your net pay, and your Wallet and Salary account balances at the end of the month. HR, admins and Finance can also download it for you from your staff page.' },
  { q: 'Where is my staff ID card?', k: ['id card', 'staff id', 'identity card', 'qr code', 'prove i work', 'verify staff'], a: 'Open My ID card in the menu. It shows your photo, name, job, staff number and a QR code. Anyone can scan the code with their phone camera to check that the card is genuine and that you still work here. You can print it or save it as a PDF. If you lose your phone or think someone copied your card, ask HR to issue a new card, and the old QR code stops working at once.' },
  { q: 'Can I get a salary advance or a staff loan?', k: ['advance', 'salary advance', 'loan', 'borrow', 'staff loan', 'money early', 'owe', 'eligible', 'qualify'], a: 'Open Advance & loans in the menu. Management decides, person by person, who can borrow, how much (your loan limit) and for how long, so not everyone has the same limit. If borrowing is open for you, the page shows your limit and longest repayment time. A salary advance is paid back from next month\'s pay; a staff loan is paid back in equal parts over a few months. There is no interest, and you can have one at a time. Once Finance or Management approves it, the money goes into your Wallet. Staff loans are a reward for consistent excellence: Management reviews each person\'s performance, commitment and conduct. If borrowing is not open for you yet, keep giving your best. Management will send you a message as soon as you are eligible.' },
  { q: 'How do I pay back my loan?', k: ['repay', 'pay back', 'repayment', 'pay my loan', 'pay loan', 'card', 'bank transfer', 'ussd', 'due date', 'overdue', 'late repayment'], a: 'Open Advance & loans and tap Pay now. You can pay from your Wallet, or by card, bank transfer or USSD through Paystack, straight into the RichNation company account. Your loan updates as soon as the payment is confirmed, and you get a receipt in your notifications. Repayments are due on payday (the 20th) each month. You get a reminder 3 days before and on the day. Anything not paid is taken from your salary on payday, or from your Wallet. A repayment still unpaid 3 days after its due date counts as late.' },
  { q: 'How does my loan limit go up?', k: ['loan limit', 'limit increase', 'increase my limit', 'borrow more', 'credit limit', 'limit go up', 'limit reduced'], a: 'Like a loan company: each time you pay back a loan fully and on time, your limit goes up automatically (by the percentage Management sets, up to the highest limit set for you). If some repayments are late, your limit stays the same. Two late loans in a row lower it, and more late loans in a row pause your borrowing until Management opens it again. Your page shows how many loans you have paid back on time.' },
  { q: 'How do I claim back money I spent on work?', k: ['expense', 'expenses', 'claim', 'receipt', 'refund', 'reimburse', 'transport money', 'fuel'], a: 'Open Expense claims in the menu and tap New claim. Choose the type, the date, the amount and what it was for, and add a clear photo (or PDF) of the receipt. Claims must be made within 90 days, and each receipt can be used once. When Finance or Management approves it, the money is paid into your Wallet and you get a message. If it is declined, you will see the reason.' },
  { q: 'What are the training documents?', k: ['training', 'onboarding', 'induction', 'guide', 'read and confirm', 'learning', 'course'], a: 'Open Training in the menu. Management publish onboarding guides and how-to documents there. Open each one, read it (and any attached file), then tap “I have read and understood this”. Required documents show a reminder on your dashboard until you confirm them, and Management can see who has read them.' },
  { q: 'What are my targets (KPIs)?', k: ['kpi', 'kpis', 'target', 'targets', 'goal', 'goals', 'performance pay', 'bonus target'], a: 'Open My targets in the menu. Management set monthly targets for you, such as new customers or orders delivered. Update your progress as you go; Management confirm the final figure at the end of the month. Your targets count for 25 of the 100 points in your performance score. Some targets also carry performance pay, paid in proportion to how much of the target you reached.' },
  { q: 'Where can I see my shifts?', k: ['shift', 'shifts', 'rota', 'roster', 'schedule', 'swap', 'swap shift', 'day off', 'working days'], a: 'Open My shifts in the menu. It shows your shifts for this week; use the arrows for other weeks. To swap, press Swap next to your shift and choose a colleague’s shift. Once they agree, a manager approves it and the rota updates. If you clock in after your shift starts, it counts as late.' },
  { q: 'What are my company items?', k: ['company items', 'laptop', 'phone', 'uniform', 'key', 'asset', 'assets', 'equipment', 'return items'], a: 'Open My company items in the menu. It lists what the company has given you, such as a laptop, phone, uniform or keys. Press “I received it” for each one. Look after them and return everything when you leave.' },
  { q: 'What is Staff of the month?', k: ['staff of the month', 'award', 'winner', 'best staff', 'employee of the month'], a: 'Each month Management choose one person who stood out. The portal suggests people from their reports, tasks, attendance and targets, and Management make the final choice. Everyone sees the winner on their dashboard and on the Staff of the month page. A bonus may come with it.' },
  { q: 'How do staff surveys work?', k: ['survey', 'surveys', 'questionnaire', 'poll', 'feedback form'], a: 'Open Surveys in the menu to answer short surveys from Management. Each survey says whether it is anonymous. Anonymous surveys never save your name with your answers, and results are only shown once at least 3 people have answered.' },
  { q: 'What happens when I leave the company?', k: ['leave the company', 'resign', 'resignation', 'quit', 'last day', 'final pay', 'clearance', 'exit'], a: 'HR sets your last working day and you get a message. Before you go: return every company item, hand over your work and company logins, and make sure nothing is waiting for approval. Your salary account and Wallet are then paid to your bank as your final pay (minus anything still owed on an advance or loan). Once everything is done, HR completes your exit and you receive a clearance letter.' },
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

// The few FAQ entries that best match a question. The AI model can only read about 8,000 tokens at once, so it gets
// these instead of the whole FAQ (which is far bigger and made every AI call fail).
function relevantFaq(message, n = 6) {
  const m = String(message || '').toLowerCase();
  const words = m.split(/[^a-z0-9₦]+/).filter((w) => w.length > 3);
  const scored = FAQ.map((f) => {
    const kw = f.k.reduce((s, k) => s + (m.includes(k) ? k.length * 3 : 0), 0);
    const q = f.q.toLowerCase();
    return { f, score: kw + words.reduce((s, w) => s + (q.includes(w) ? w.length : 0), 0) };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
  return scored.slice(0, n).map((x) => x.f);
}

function faqAnswer(message) {
  const m = message.toLowerCase();
  let best = null;
  let bestScore = 0;
  for (const f of FAQ) {
    const score = f.k.reduce((s, k) => s + (m.includes(k) ? k.length : 0), 0);
    if (score > bestScore) { best = f; bestScore = score; }
  }
  if (best && bestScore < 4) best = null;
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

// ---------- built-in answers (used when the AI writer cannot answer) ----------
const first = (n) => String(n || '').split(' ')[0] || 'there';
async function planMyDay(env, u) {
  const today = lagosToday();
  const [att, daily, todo, kpis] = await Promise.all([
    env.DB.prepare('SELECT clock_in FROM attendance WHERE staff_id = ? AND day = ?').bind(u.id, today).first(),
    env.DB.prepare("SELECT status FROM reports WHERE staff_id = ? AND type = 'daily' AND period = ? AND status != 'rejected'").bind(u.id, today).first(),
    env.DB.prepare(`SELECT d.title, d.due_date FROM directive_recipients r JOIN directives d ON d.id = r.directive_id
      WHERE r.staff_id = ? AND d.kind = 'instruction' AND r.done_at IS NULL ORDER BY d.due_date IS NULL, d.due_date, d.id DESC LIMIT 3`).bind(u.id).all(),
    env.DB.prepare("SELECT title, target, actual, unit FROM kpis WHERE staff_id = ? AND month = ? AND status = 'open' LIMIT 3").bind(u.id, today.slice(0, 7)).all(),
  ]);
  const steps = [];
  steps.push(att?.clock_in ? 'You have clocked in. Well done.' : 'Clock in first (Attendance on your dashboard).');
  steps.push('Take 5 minutes to pray and commit your day to God. Read today’s Daily Word on your dashboard.');
  if (todo.results.length) steps.push('Finish the instructions from management first: ' + todo.results.map((t) => `“${t.title}”${t.due_date ? ` (due ${t.due_date})` : ''}`).join(', ') + '.');
  if (kpis.results.length) steps.push('Work on your targets for this month: ' + kpis.results.map((k) => `${k.title} (${k.actual ?? 0} of ${k.target}${k.unit ? ' ' + k.unit : ''})`).join(', ') + '.');
  steps.push(`Write down your 3 most important tasks for today as ${u.position_title || 'a member of the team'}, and do the hardest one first, before noon.`);
  steps.push('Work in focused blocks of about 90 minutes, with a short break in between. Keep your phone away while you focus.');
  steps.push('Reply to customers and colleagues quickly and politely. Ask for help early if you are stuck.');
  steps.push(daily ? 'Your daily report for today is already in. Thank you.' : 'Before you close, submit your daily report: what you did, your results, any challenge, and your plan for tomorrow.');
  return `Here is a simple plan for your day, ${first(u.full_name)}:\n\n` + steps.map((x, i) => `${i + 1}. ${x}`).join('\n');
}
function improveWork(u) {
  return `Good question, ${first(u.full_name)}! Here are practical ways to grow in your work${u.position_title ? ' as ' + u.position_title : ''}:\n\n` + [
    'Know your targets: check your KPIs and job description, and ask your manager what “excellent” looks like.',
    'Plan every morning: list your 3 most important tasks and do them first.',
    'Do every task with excellence, as if for God (Colossians 3:23). Check your work before you send it.',
    'Write clear daily reports with results (numbers), not only activities.',
    'Learn one new skill each week: watch a short training, read, or learn from a colleague.',
    'Take good care of customers: be polite, quick and follow up until the problem is solved.',
    'Be on time, keep your promises and communicate early when something goes wrong.',
    'Ask for feedback from your manager every month and act on it.',
  ].map((x, i) => `${i + 1}. ${x}`).join('\n');
}
function builtin(message, u) {
  if (/plan (my|the|today|for)|my day|plan.*day|schedule my|to-?do/i.test(message)) return 'plan';
  if (/improve|better at|grow|productiv|perform better|tips?/i.test(message)) return 'improve';
  return null;
}
const MODELS = ['@cf/meta/llama-3.1-8b-instruct', '@cf/meta/llama-3.1-8b-instruct-fast', '@cf/meta/llama-3.2-3b-instruct', '@cf/mistral/mistral-7b-instruct-v0.2'];
// Runs the AI writer, trying back-up models in turn. Records the last error (no personal data) so it can be checked.
export async function runAI(env, messages, max_tokens) {
  const models = [...new Set([env.AI_MODEL, ...MODELS].filter(Boolean))];
  let lastErr = '';
  for (const model of models) {
    try {
      const out = await env.AI.run(model, { messages, max_tokens });
      const text = String(out?.response ?? out?.result?.response ?? '').trim();
      if (text) return text;
      lastErr = `${model}: empty reply`;
    } catch (e) { lastErr = `${model}: ${String(e?.message || e).slice(0, 200)}`; }
  }
  try { await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('ai_last_error', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(`${new Date().toISOString()} ${lastErr}`).run(); } catch {}
  console.log('AI error', lastErr);
  return null;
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
  const fallback = async () => {
    const kind = builtin(message, ctx.user);
    if (kind === 'plan') return json({ reply: withFollowUp(await planMyDay(env, ctx.user)), source: 'builtin' });
    if (kind === 'improve') return json({ reply: withFollowUp(improveWork(ctx.user)), source: 'builtin' });
    return json({ reply: withFollowUp(faqAnswer(message)), source: 'faq' });
  };
  if (!env.AI) {
    if (mode === 'draft') throw bad('The AI writing helper is not switched on yet. Use the report template instead.');
    return fallback();
  }

  const recent = mode === 'chat' ? history.filter((h) => h.role === 'user').slice(-2).map((h) => String(h.content || '')).join(' ') : '';
  const picked = relevantFaq(`${message} ${recent}`);
  const faqText = (picked.length ? picked : FAQ.slice(0, 4)).map((f) => `Q: ${f.q}\nA: ${f.a}`).join('\n');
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

PORTAL FAQ (the entries that match this question; if the answer is not here, suggest a Support ticket):
${faqText}

THIS STAFF MEMBER:
${snapshot}`;

  const messages = [{ role: 'system', content: system }];
  if (mode === 'chat') {
    for (const h of history.slice(-8)) {
      if ((h.role === 'user' || h.role === 'assistant') && typeof h.content === 'string') messages.push({ role: h.role, content: h.content.slice(0, 1500) });
    }
  }
  messages.push({ role: 'user', content: mode === 'draft' ? `Report type: ${str(b.report_type, { max: 20 }) || 'daily'}\nMy notes:\n${message}` : message });

  const reply = await runAI(env, messages, mode === 'draft' ? 700 : 400);
  if (reply) return json({ reply: mode === 'chat' ? withFollowUp(reply) : reply, source: 'ai' });
  if (mode === 'draft') throw new HttpError(503, 'The writing helper is busy. Please try again in a minute.', 'ai_unavailable');
  return fallback();
}
