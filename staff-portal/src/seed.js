// Default company content, loaded once on the first Super Admin login.
// Everything here can be edited later from the admin area.

export const DEFAULT_DEPARTMENTS = [
  {
    name: 'Management',
    positions: [
      ['Chief Executive Officer', 'Sets the vision and strategy of RichNation Global Limited, leads the management team, approves major spending and makes final decisions on discipline cases.'],
      ['General Manager', 'Runs day-to-day operations across all departments, reviews department reports, and makes sure targets are met on time.'],
    ],
  },
  {
    name: 'Human Resources & Administration',
    positions: [
      ['HR Manager', 'Recruits and onboards staff, keeps staff records, manages leave, handles discipline and welfare, and keeps the company handbook up to date.'],
      ['Admin Officer', 'Manages office supplies, documents, visitors and general administration; supports HR with records.'],
    ],
  },
  {
    name: 'Finance & Accounts',
    positions: [
      ['Finance Manager', 'Manages company money, approves staff payments and withdrawals, prepares financial reports and controls spending.'],
      ['Accountant', 'Records all income and expenses, reconciles bank accounts, prepares payout lists and supports audits.'],
    ],
  },
  {
    name: 'Sales & Marketing',
    positions: [
      ['Sales Manager', 'Leads the sales team, sets sales targets, tracks results and builds relationships with key customers.'],
      ['Sales Executive', 'Finds new customers, follows up leads, closes sales and reports daily results.'],
      ['Digital Marketer', 'Plans and runs online campaigns, manages social media pages and reports on engagement and leads.'],
    ],
  },
  {
    name: 'Customer Service',
    positions: [
      ['Customer Service Lead', 'Supervises customer support, handles escalated complaints and reports on customer satisfaction.'],
      ['Customer Care Officer', 'Answers customer calls, chats and emails politely and quickly, solves problems and records every case.'],
    ],
  },
  {
    name: 'Operations & Logistics',
    positions: [
      ['Operations Manager', 'Plans and controls daily operations, stock, deliveries and vendors so customers are served on time.'],
      ['Logistics Officer', 'Arranges pickups and deliveries, tracks orders and riders, and reports delivery status daily.'],
    ],
  },
  {
    name: 'IT & Digital',
    positions: [
      ['IT Officer', 'Maintains computers, websites, apps and accounts; keeps systems secure and supports staff with technical problems.'],
    ],
  },
  {
    name: 'Media & Content',
    positions: [
      ['Content Creator', 'Produces photos, videos and written content for the brand, following the content calendar.'],
      ['Graphic Designer', 'Designs the publicity for every RichNation brand: flyers, billboards, social media posts, YouTube thumbnails, banners, posters and book covers for RichNation Music, RichNation Mall, RichNation Academy, RichNation WBPT Podcast, RichNation Animation, RichNation Stories, UbongRich Foundation and the Founder’s books. Uploads each finished design in the portal for Management to approve.'],
    ],
  },
];

// Rulebook: breaking any rule can lead to a strike. 3 active strikes = management takes over.
export const DEFAULT_RULES = [
  ['R01', 'Reporting', 'Daily report', 'Every staff member must submit a daily report before the deadline (11:59 pm) on each working day, unless on approved leave.'],
  ['R02', 'Reporting', 'Weekly and monthly reports', 'Weekly reports are due by Sunday 11:59 pm. Monthly reports are due by the 3rd day of the next month.'],
  ['R03', 'Reporting', 'Honest reporting', 'Reports must be true and accurate. Inventing work, copying another person’s report or changing figures is serious misconduct.'],
  ['R04', 'Attendance', 'Punctuality', 'Staff must resume work on time. Being late three times in one month without a good reason breaks this rule.'],
  ['R05', 'Attendance', 'Absence without permission', 'Missing work without approved leave or sick permission is not allowed. Inform your supervisor and request permission in the portal first.'],
  ['R06', 'Conduct', 'Respect and professional behaviour', 'Treat customers, colleagues and management with respect. Insults, threats, harassment, bullying or discrimination of any kind are not allowed.'],
  ['R07', 'Conduct', 'Following instructions', 'Carry out reasonable instructions from your supervisor and management on time. Refusing a lawful instruction is insubordination.'],
  ['R08', 'Confidentiality', 'Company information', 'Do not share company information, customer data, prices, passwords, staff data or internal chats with anyone outside the company.'],
  ['R09', 'Integrity', 'Fraud and dishonesty', 'Theft, bribery, fake receipts, diverting customers or money, or any attempt to cheat the company or the wallet system is gross misconduct.'],
  ['R10', 'Integrity', 'Conflict of interest', 'Do not run a competing business or work for a competitor while employed, and declare any personal interest in a deal.'],
  ['R11', 'Conduct', 'Social media', 'Do not post anything that damages the image of RichNation Global Limited, its staff or customers. Do not speak for the company online without approval.'],
  ['R12', 'Conduct', 'Company property', 'Take care of company devices, accounts and property. Do not use them for personal business or illegal activity.'],
  ['R13', 'Security', 'Account security', 'Never share your portal login. Do not log in to another person’s account. Report any suspicious activity immediately.'],
  ['R14', 'Conduct', 'Dress code and appearance', 'Dress neatly and professionally during working hours and at company events.'],
  ['R15', 'Conduct', 'Substance abuse', 'Coming to work under the influence of alcohol or drugs is not allowed.'],
  ['R16', 'Customers', 'Customer service standard', 'Respond to customers quickly and politely. Rudeness, ignoring customers or making false promises is not allowed.'],
];

export const LEAVE_TYPES = [
  ['annual', 'Annual leave', 'leave_annual_days'],
  ['sick', 'Sick leave / permission', 'leave_sick_days'],
  ['casual', 'Casual / emergency leave', 'leave_casual_days'],
  ['maternity', 'Maternity leave', 'leave_maternity_days'],
  ['paternity', 'Paternity leave', 'leave_paternity_days'],
  ['compassionate', 'Compassionate leave', 'leave_compassionate_days'],
  ['study', 'Study / exam leave', 'leave_study_days'],
];

export const DEFAULT_HANDBOOK_TITLE = 'RichNation Global Limited — Staff Handbook & Company Policy';

export const DEFAULT_HANDBOOK = `
<h2>1. Welcome</h2>
<p>Welcome to RichNation Global Limited. This handbook explains how we work, what we expect from every staff member and what you can expect from the company. By accepting it in the Staff Portal, you agree to follow it. Management may update it; you will be asked to accept each new version.</p>

<h2>2. Our values</h2>
<ul>
<li><b>Integrity</b> — we are honest in our work, our reports and our money.</li>
<li><b>Excellence</b> — we do every task to a high standard and on time.</li>
<li><b>Respect</b> — we treat customers, colleagues and partners with dignity.</li>
<li><b>Accountability</b> — we own our results and report them truthfully.</li>
<li><b>Growth</b> — we keep learning and help the company grow.</li>
</ul>

<h2>3. Working hours and attendance</h2>
<ul>
<li>Normal working hours are Monday to Friday, 8:00 am to 5:00 pm, unless your role states otherwise.</li>
<li>Clock in and clock out in the Staff Portal every working day.</li>
<li>Arriving more than 15 minutes after resumption time is recorded as late.</li>
<li>If you cannot come to work, request permission in the portal (Leave &amp; Permission) before your resumption time, or as soon as possible in an emergency.</li>
</ul>

<h2>4. Reporting (very important)</h2>
<ul>
<li><b>Daily report:</b> due by 11:59 pm on each working day.</li>
<li><b>Weekly report:</b> due by Sunday 11:59 pm.</li>
<li><b>Monthly report:</b> due by the 3rd day of the next month.</li>
<li><b>Yearly report:</b> required before taking annual leave, and at the end of the year.</li>
<li>Use the templates in the portal. Be clear, short and honest. Include numbers and results where possible.</li>
<li>Once submitted, a report is locked. Management will approve it, reject it with a reason, or return it for correction.</li>
<li>No report is required on days of approved leave.</li>
</ul>

<h2>5. Wallet, payments and withdrawals</h2>
<ul>
<li>All money the company pays you (salary, bonus, commission, allowance and others) is paid into your Staff Wallet.</li>
<li>Every payment is entered by management and approved by a second authorised person before it appears in your wallet. You can see payments waiting for approval on your dashboard.</li>
<li>You may withdraw from your wallet at any time once your balance reaches the minimum withdrawal amount (currently ₦80,000).</li>
<li>Every withdrawal is reviewed and approved by Finance before it is paid to the bank account saved on your profile.</li>
<li>To change your bank details, submit a request in your profile; HR must approve it. This protects your money from fraud.</li>
<li>Any attempt to cheat the wallet system is gross misconduct and will lead to immediate management action.</li>
</ul>

<h2>6. Performance</h2>
<p>Your monthly performance score (0–100) is calculated from reports submitted on time, the quality rating management gives your reports, tasks completed on time, and attendance. Active strikes reduce your score. Management uses the score to decide bonuses, promotions and Staff of the Month.</p>

<h2>7. Leave and permission</h2>
<table>
<thead><tr><th>Type</th><th>Days per year</th><th>Notes</th></tr></thead>
<tbody>
<tr><td>Annual leave</td><td>20 working days</td><td>After 6 months of service. Request at least 2 weeks before. Yearly report required first.</td></tr>
<tr><td>Sick leave / permission</td><td>10 working days</td><td>A doctor’s note is required for more than 2 days.</td></tr>
<tr><td>Casual / emergency</td><td>5 working days</td><td>For urgent personal matters.</td></tr>
<tr><td>Maternity</td><td>12 weeks</td><td>In line with Nigerian labour law.</td></tr>
<tr><td>Paternity</td><td>10 working days</td><td>Within 3 months of the birth.</td></tr>
<tr><td>Compassionate</td><td>5 working days</td><td>Bereavement of close family.</td></tr>
<tr><td>Study / exam</td><td>10 working days</td><td>With proof of the exam.</td></tr>
</tbody>
</table>
<p>Name a colleague who will cover your work. Leave is only taken after it is approved in the portal.</p>

<h2>8. Rules and the strike system</h2>
<p>The company rulebook is listed in the portal under <b>Rules</b>. Breaking a rule can lead to a strike:</p>
<ul>
<li><b>Strike 1 — Written warning.</b></li>
<li><b>Strike 2 — Final warning</b> and a meeting with your manager.</li>
<li><b>Strike 3 — Management takeover.</b> Your account is restricted: your wallet is frozen and you cannot make new requests until management decides your case. The outcome may be reinstatement, suspension, a deduction, or termination of employment.</li>
</ul>
<p>Each strike shows the rule broken, the details and who issued it. You may appeal a strike once, within 72 hours, in the portal. Strikes expire after 90 days of good conduct. Gross misconduct (for example fraud or theft) may lead to immediate suspension or dismissal without going through all three strikes.</p>

<h2>9. Communication</h2>
<ul>
<li>Use the portal chat for work communication with colleagues and management.</li>
<li>Be polite and professional in every message. Chats are company records and may be reviewed by management.</li>
<li>Official announcements are posted on the Announcements page; you must read and confirm them.</li>
</ul>

<h2>10. Confidentiality and data protection</h2>
<p>Company, customer and staff information is confidential. Do not share it outside the company, during or after your employment. The company processes your personal data only for employment purposes, in line with the Nigeria Data Protection Act 2023, and keeps it secure.</p>

<h2>11. Complaints, support and whistle-blowing</h2>
<ul>
<li>Raise problems or requests through <b>Support</b> in the portal.</li>
<li>You can report wrongdoing anonymously through the <b>Suggestion Box</b>. No one will be punished for an honest report.</li>
</ul>

<h2>12. Portal security</h2>
<ul>
<li>Keep your password private and strong. Never share your login.</li>
<li>The portal logs you out after 30 minutes without activity.</li>
<li>All important actions in the portal are recorded in a secure audit log.</li>
</ul>

<h2>13. Acceptance</h2>
<p>By clicking <b>I have read and I accept</b>, you confirm that you have read this handbook, understand it and agree to follow it and the company rules.</p>
`;
