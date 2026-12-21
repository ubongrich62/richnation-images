// AI assistant (Cloudflare Workers AI). Falls back to the built-in FAQ if AI is not available.
// RULE: whenever a portal feature is added or changed, update the FAQ below.
import { json, readJson, str, bad, getSettings, balanceOf, koboToNaira, lagosToday, HttpError } from '../lib.js';

export const FAQ = [
  { q: 'How do I submit my daily report?', k: ['daily report', 'submit report', 'write report', 'how report'], a: 'Go to Reports › New report, choose "Daily", fill in the template (tasks done, results, challenges, plan for tomorrow, support needed), then press Submit. It saves as a draft automatically every 30 seconds. Daily reports are due by 11:59 pm.' },
  { q: 'When are reports due?', k: ['deadline', 'due', 'when report', 'weekly report', 'monthly report', 'yearly report'], a: 'Daily: 11:59 pm the same day. Weekly: Sunday 11:59 pm. Monthly: by the 3rd of the next month. Yearly: at the end of the year and before taking annual leave.' },
  { q: 'Can I edit a report after submitting?', k: ['edit report', 'change report', 'locked'], a: 'No. A submitted report is locked. If management returns it for correction you can edit it and submit again.' },
  { q: 'What do report statuses mean?', k: ['pending', 'approved', 'rejected', 'returned', 'status'], a: 'Pending = waiting for management review. Approved = accepted (with a 1–5 star rating). Rejected = not accepted (reason shown). Returned = fix it and submit again.' },
  { q: 'How does my wallet work?', k: ['wallet', 'balance', 'money', 'salary', 'paid'], a: 'All your pay (salary, bonus, commission, allowances) goes into your wallet. Management enters a payment, a second person approves it, then it appears in your balance. Payments waiting for approval are shown on your dashboard.' },
  { q: 'How do I withdraw?', k: ['withdraw', 'withdrawal', 'cash out', 'payout', 'minimum'], a: 'Open Wallet › Withdraw. You can withdraw at any time once your balance reaches the minimum (₦80,000 unless management changes it — your Wallet page shows the current minimum). You will confirm your password, then Finance reviews and approves it and pays it to the bank account on your profile.' },
  { q: 'How do I change my bank details?', k: ['bank', 'account number', 'change bank'], a: 'Go to Profile › Bank details › Request change. HR or management must approve the change before it is used, to protect you from fraud.' },
  { q: 'How is my performance score calculated?', k: ['performance', 'score', 'grade', 'bonus multiplier'], a: 'Out of 100: reports on time (25), report quality ratings (30), tasks done on time (25) and attendance (20). Each active strike removes 10 points (max 30). 90+ Excellent, 75+ Very good, 60+ Good, 40+ Needs improvement.' },
  { q: 'What is a strike?', k: ['strike', 'warning', 'punish', 'discipline', 'three strikes', '3 strikes'], a: 'A strike is given when you break a company rule. Strike 1 = written warning, Strike 2 = final warning, Strike 3 = management takeover: your account is restricted and wallet frozen until management decides. You can appeal once within 72 hours. Strikes expire after 90 days.' },
  { q: 'How do I appeal a strike?', k: ['appeal'], a: 'Open Strikes, choose the strike and press Appeal. Explain clearly what happened. You have 72 hours and one appeal per strike.' },
  { q: 'Where are the company rules?', k: ['rules', 'rulebook', 'policy', 'handbook'], a: 'Open Rules to see every rule, and Company Policy for the full handbook. You accepted the handbook when you first logged in.' },
  { q: 'How do I request leave or sick permission?', k: ['leave', 'permission', 'sick', 'off', 'holiday', 'vacation'], a: 'Go to Leave & Permission › New request. Choose the type, dates and reason, and name a colleague to cover. Sick leave over 2 days needs a doctor’s note. Annual leave needs your yearly report first.' },
  { q: 'How many leave days do I have?', k: ['leave days', 'leave balance'], a: 'Defaults: annual 20, sick 10, casual 5, maternity 84, paternity 10, compassionate 5, study 10 working days a year. Your exact balance is on the Leave page.' },
  { q: 'How do I chat with colleagues?', k: ['chat', 'message', 'talk', 'communicate'], a: 'Open Messages. You can chat with any staff member, your department group, and read the company channel. Be professional: chats are company records.' },
  { q: 'How do I contact management or get help?', k: ['support', 'help', 'ticket', 'complaint', 'contact management'], a: 'Open Support › New ticket, or send a direct message to a manager in Messages. For anonymous reports use the Suggestion Box.' },
  { q: 'Is the suggestion box really anonymous?', k: ['anonymous', 'suggestion', 'whistle'], a: 'Yes. Your name is not saved with suggestion box messages.' },
  { q: 'How do I clock in?', k: ['clock', 'attendance', 'late'], a: 'Press Clock in on your dashboard when you start work and Clock out when you finish. Clocking in more than 15 minutes after resumption time counts as late.' },
  { q: 'How do I upload a file?', k: ['upload', 'attach', 'file', 'document'], a: 'Use the Attach button in a report, chat, leave request or ticket. Allowed: PDF, Word, Excel, PowerPoint, JPG, PNG, WebP, up to 10 MB.' },
  { q: 'I forgot my password', k: ['password', 'forgot', 'reset'], a: 'On the login page press "Forgot password?" and follow the email link, or ask HR to send you a reset link. Tap the eye button in the password box to see what you typed. Never share your password with anyone.' },
  { q: 'How do I log in?', k: ['login', 'log in', 'sign in', 'staff button', 'management button', 'switch'], a: 'Open the portal and choose your login with the switch at the top: "Staff" for staff, "Management" for Management, HR, Finance and Supervisors. A staff account only works on the Staff login, and a Management account only works on the Management login. Then type your work email and password.' },
  { q: 'What is the temporary password?', k: ['temporary', 'first login', 'first time', 'new password', 'change password', 'activate'], a: 'When HR registers you, they give you a temporary password. The first time you log in, the portal asks you to choose your own private password. After that, nobody (not even HR) can see your password. To change it later, go to Settings & security.' },
  { q: 'What is the authenticator code?', k: ['authenticator', 'code', '6-digit', 'two-step', '2fa', 'google authenticator', 'lost phone'], a: 'Management accounts need a second step: a 6-digit code from Google Authenticator or Microsoft Authenticator on your phone. The first time, the portal shows a QR code to scan. After that, type the newest code when asked (about once every 12 hours). If you lose your phone, ask the Super Admin to reset your authenticator.' },
  { q: 'How do managers see their own staff pages?', k: ['staff view', 'my reports manager', 'switch view', 'management view'], a: 'Managers use the "Switch to my staff view" button at the top of the menu to see their own reports, wallet, leave and so on. Press "Back to Management view" to return.' },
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

async function userSnapshot(env, u) {
  const [bal, strikes, pendingReports] = await Promise.all([
    balanceOf(env, u.id),
    env.DB.prepare("SELECT COUNT(*) AS n FROM strikes WHERE staff_id = ? AND status IN ('active','appealed')").bind(u.id).first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM reports WHERE staff_id = ? AND status = 'pending'").bind(u.id).first(),
  ]);
  const today = lagosToday();
  const daily = await env.DB.prepare("SELECT status FROM reports WHERE staff_id = ? AND type = 'daily' AND period = ? AND status != 'rejected'").bind(u.id, today).first();
  return `Staff member: ${u.full_name}, position: ${u.position_title || 'not set'}, role: ${u.role}. Today: ${today}. Wallet balance: ${koboToNaira(bal)}. Active strikes: ${strikes.n}. Reports waiting for review: ${pendingReports.n}. Today's daily report: ${daily?.status || 'not started'}.`;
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

  if (!env.AI) {
    if (mode === 'draft') throw bad('The AI writing helper is not switched on yet. Use the report template instead.');
    return json({ reply: faqAnswer(message), source: 'faq' });
  }

  const faqText = FAQ.map((f) => `Q: ${f.q}\nA: ${f.a}`).join('\n');
  const snapshot = await userSnapshot(env, ctx.user);
  const system = mode === 'draft'
    ? `You help a staff member of ${settings.company_name} turn rough notes into a clear, professional report. Use these sections with short headings: Tasks completed, Results achieved, Challenges, Plan for next period, Support needed. Use simple English and bullet points. Do NOT invent facts, numbers or tasks that are not in the notes; if a section has no information write "None". Output plain text only.`
    : `You are the RichNation Staff Assistant inside the staff portal of ${settings.company_name}. Be friendly, brief and clear, in simple English. Only answer using the portal FAQ and the staff member's own information below. Never reveal other staff members' information, never make promises about money, strikes or decisions (those belong to management), and never ask for passwords. If you do not know, suggest opening a Support ticket.\n\nPORTAL FAQ:\n${faqText}\n\nTHIS STAFF MEMBER:\n${snapshot}`;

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
    return json({ reply, source: 'ai' });
  } catch (e) {
    console.log('AI error', e?.message);
    if (mode === 'draft') throw new HttpError(503, 'The writing helper is busy. Please try again in a minute.', 'ai_unavailable');
    return json({ reply: faqAnswer(message), source: 'faq' });
  }
}
