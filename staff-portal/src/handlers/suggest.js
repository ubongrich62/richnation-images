// Writing suggestions for management: job descriptions from a job title, and drafts / ideas for
// messages, instructions and announcements. Uses Workers AI when available, otherwise built-in templates.
import { json, readJson, str, oneOf, forbidden, can, getSettings } from '../lib.js';

// Built-in duties for common roles (used when AI is off, and as a guide for the AI).
// Each role: a pattern for the job title, one sentence on what the person does, and their main duties.
const ROLE_LIBRARY = [
  [/youtube|content creat|creator|vlog|influenc/i, 'creates and edits the company’s video content, manages the RichNation YouTube channel and grows its subscribers and views', ['Plan, film and edit videos and Shorts for the RichNation YouTube channel', 'Write titles, descriptions, thumbnails and tags that help videos get found', 'Post on a regular schedule and reply to comments', 'Study YouTube Analytics and use it to grow views, watch time and subscribers', 'Share clips of the videos on other social media pages', 'Report channel growth every week']],
  [/sales|business develop|marketer|marketing exec/i, 'finds new customers, sells the company’s products and services, and helps the business grow', ['Find and contact new customers every day', 'Present products and services and close sales', 'Follow up leads and keep the customer list up to date', 'Meet monthly sales targets and report results', 'Build long-term relationships with customers']],
  [/market|brand|social media|content|digital/i, 'plans and runs the company’s marketing, creates content for social media and grows the RichNation brand online', ['Plan and run marketing campaigns', 'Create posts, captions and content for social media', 'Grow followers, engagement and enquiries', 'Track results (reach, leads, sales) and report weekly', 'Keep the brand look and voice consistent']],
  [/account|finance|book ?keep|audit|cashier/i, 'keeps the company’s money records accurate, processes payments and prepares the monthly accounts', ['Record all income and expenses accurately', 'Prepare monthly financial reports and reconciliations', 'Process payments, staff wallet payouts and receipts', 'Keep invoices, receipts and records filed and safe', 'Send the accountant the monthly Excel file from the portal']],
  [/human resource|\bhr\b|recruit|people|admin officer|administrator/i, 'looks after the team: hiring, staff records, leave, training and staff welfare', ['Recruit, onboard and keep staff records up to date', 'Manage leave, attendance and staff welfare', 'Explain and enforce company policy and rules', 'Organise training and appraisals', 'Handle staff questions and complaints fairly']],
  [/customer|support|service|front desk|reception/i, 'is the friendly first contact for our customers, answering questions and solving problems quickly', ['Welcome customers and answer calls, chats and emails politely', 'Solve customer problems quickly or pass them to the right person', 'Record every enquiry and complaint', 'Follow up to make sure customers are satisfied', 'Share customer feedback with management']],
  [/develop|engineer|programm|software|\bit\b|tech|web/i, 'builds and looks after the company’s websites, apps and computer systems', ['Build, test and maintain the company’s websites and apps', 'Fix bugs and keep systems secure and backed up', 'Support staff with computers, accounts and devices', 'Document work and report progress', 'Suggest technology that saves time and money']],
  [/driver|dispatch|rider|logistic|delivery/i, 'delivers the company’s goods and documents safely and on time', ['Deliver goods and documents safely and on time', 'Keep the vehicle clean, fuelled and serviced', 'Record every trip, delivery and expense', 'Follow traffic laws and company safety rules', 'Report any damage, delay or incident immediately']],
  [/secur|guard/i, 'keeps our people, premises and goods safe', ['Control who enters and leaves the premises', 'Patrol and protect people, property and goods', 'Keep the visitor and incident log', 'Report anything suspicious immediately', 'Respond calmly to emergencies']],
  [/clean|janitor|housekeep/i, 'keeps our offices clean, tidy and pleasant for everyone', ['Keep offices, toilets and shared areas clean every day', 'Manage cleaning supplies and report when low', 'Dispose of waste properly', 'Report damage or repairs needed', 'Follow health and safety rules']],
  [/manager|supervisor|lead|head|director|coordinator/i, 'leads the team, sets clear targets and makes sure the work gets done well', ['Plan the team’s work and set clear weekly targets', 'Review reports and give feedback to the team', 'Solve problems and remove blockers', 'Train, motivate and appraise team members', 'Report results and risks to management']],
  [/design|graphic|creative|video|photo/i, 'creates the designs, photos and videos that make the RichNation brand look great', ['Create designs, videos and photos for the brand', 'Follow the brand colours, logo and style', 'Deliver work on time and in the right formats', 'Keep the design files organised', 'Suggest new creative ideas']],
  [/store|inventory|warehouse|procure|purchas/i, 'receives, records and looks after the company’s goods and stock', ['Receive, check and record all goods', 'Keep stock levels and the inventory list accurate', 'Raise purchase requests before stock runs out', 'Keep the store clean, safe and organised', 'Report damaged or missing items']],
];
const GENERAL = ['Submit a daily report before the deadline', 'Follow the company policy, rules and dress code', 'Work well with colleagues and communicate clearly', 'Treat customers and colleagues with respect', 'Keep company information private'];

const shortCompany = (c) => String(c || 'RichNation Global Ltd').replace(/\bLimited\b/i, 'Ltd');
const article = (w) => (/^[aeiou]/i.test(w) ? 'an' : 'a');

// A welcome write-up: "Welcome to RichNation Global Ltd, Mary! Mary is a Content Creator at RichNation Global Ltd. Mary creates…"
// Management can edit it before saving.
function templateJobDescription(title, name, company) {
  const co = shortCompany(company);
  const first = String(name || '').trim().split(/\s+/)[0] || '';
  const hit = ROLE_LIBRARY.find(([re]) => re.test(title));
  const what = hit ? hit[1] : `carries out the day-to-day work of the ${title} role and helps ${co} grow`;
  const duties = hit ? hit[2] : [`Carry out the day-to-day work of the ${title} role to a high standard`, 'Plan your work and meet agreed targets and deadlines', 'Solve problems and suggest improvements', 'Keep accurate records of your work'];
  const intro = first
    ? `Welcome to ${co}, ${first}!\n\n${first} is ${article(title)} ${title} at ${co}. ${first} ${what}.`
    : `Welcome to ${co}!\n\nAs ${article(title)} ${title} at ${co}, this person ${what}.`;
  return `${intro}

Main duties:
${duties.map((d) => `• ${d}`).join('\n')}

Like everyone at ${co}:
${GENERAL.map((d) => `• ${d}`).join('\n')}

Success looks like: targets met, reports on time, happy customers and a clean discipline record.`;
}

const IDEAS = {
  message: [
    ['Monthly targets', 'Hello team,\n\nThis month our focus is to grow sales and serve every customer quickly and politely. Please check your targets on the portal and send your daily report before the deadline.\n\nThank you for your hard work.'],
    ['Thank you', 'Hello team,\n\nThank you for your hard work this week. Your effort is making a real difference to RichNation Global. Keep it up!'],
    ['Reminder: daily reports', 'Hello,\n\nThis is a reminder to submit your daily report before the deadline today. Reports help us see your progress and support you better.'],
  ],
  instruction: [
    ['Update your profile', 'Please complete every section of your profile on the portal (contact details, next of kin, bank details and documents) by the due date, then mark this instruction as done.'],
    ['Customer follow-up', 'Please call or message every customer you served this week to check they are satisfied. Write a short summary in your next daily report, then mark this as done.'],
    ['Read the policy update', 'Please read the updated company policy on the portal carefully. Mark this instruction as done once you have read and understood it.'],
  ],
  announcement: [
    ['Public holiday', 'The office will be closed on [date] for the public holiday. Work resumes on [date]. Enjoy the break and stay safe.'],
    ['Staff of the Month', 'Congratulations to [name], our Staff of the Month, for outstanding results and teamwork. Thank you for setting a great example!'],
    ['Team meeting', 'There will be a general staff meeting on [date] at [time] in [place / online link]. Attendance is compulsory. Please come with your updates.'],
  ],
};

async function ai(env, system, user, maxTokens = 500) {
  if (!env.AI) return null;
  try {
    const out = await env.AI.run(env.AI_MODEL || '@cf/meta/llama-3.1-8b-instruct', { messages: [{ role: 'system', content: system }, { role: 'user', content: user }], max_tokens: maxTokens });
    return (out?.response || '').trim() || null;
  } catch (e) {
    console.log('suggest AI error', e?.message);
    return null;
  }
}

export async function suggest(request, env, ctx) {
  if (!can(ctx.user, 'announce') && !can(ctx.user, 'manageStaff')) throw forbidden();
  const b = await readJson(request, 20_000);
  const kind = oneOf(b.kind, ['job_description', 'message', 'instruction', 'announcement'], 'Kind');
  const title = str(b.title, { max: 150, name: 'Title' });
  const draft = str(b.draft, { max: 5000, name: 'Draft', trim: false });
  const { company_name: company } = await getSettings(env);

  if (kind === 'job_description') {
    if (title.length < 2) return json({ text: '', ideas: [] });
    const name = str(b.name, { max: 120, name: 'Name' });
    const first = name.split(/\s+/)[0] || '';
    const co = shortCompany(company);
    const base = templateJobDescription(title, name, company);
    const text = b.ai ? await ai(env,
      `You write warm, clear job descriptions for ${co}, a Nigerian company. Use simple English. Start with "Welcome to ${co}${first ? ', ' + first : ''}!" on its own line, then a short paragraph: "${first || 'This person'} is ${article(title)} ${title} at ${co}." followed by one or two sentences on what they do and why it matters. Refer to the person by name, never as he or she. Then "Main duties:" (6-8 bullets starting with "• "), "Skills needed:" (4-5 bullets), "Success looks like:" (one sentence). Plain text only, no markdown symbols other than "• ". Never mention tax, PAYE or pension.`,
      `Job title: ${title}${first ? `\nFirst name: ${first}` : ''}`, 650) : null;
    return json({ text: text || base, source: text ? 'ai' : 'template' });
  }

  const ideas = IDEAS[kind].map(([t, body]) => ({ title: t, body }));
  if (!b.ai) return json({ ideas });
  const what = kind === 'instruction' ? 'an instruction (a task staff must do and then mark as done)' : kind === 'announcement' ? 'a company announcement' : 'a message to staff';
  const text = await ai(env,
    `You help the management of ${company} write ${what}. Write in warm, professional, simple English, short paragraphs, under 150 words. Start with a greeting if it is a message. Output only the text of the message (no subject line, no markdown).`,
    draft.trim() ? `Subject: ${title || '(none)'}\nImprove and complete this draft:\n${draft}` : `Subject: ${title || 'general update'}\nWrite it.`, 400);
  return json({ ideas, text: text || '', source: text ? 'ai' : 'none' });
}

// Job titles already used in the company, for suggestions while typing a new one.
export async function jobTitles(request, env, ctx) {
  if (!can(ctx.user, 'manageStaff') && !can(ctx.user, 'announce')) throw forbidden();
  const { results } = await env.DB.prepare(
    `SELECT title FROM positions UNION SELECT position_title AS title FROM staff WHERE position_title IS NOT NULL AND position_title != '' ORDER BY title LIMIT 300`
  ).all();
  return json({ items: results.map((r) => r.title) });
}
