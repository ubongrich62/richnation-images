// Management (admin) pages. The server checks every permission again; hiding buttons here is only for convenience.
import {
  h, mount, naira, fmtDate, timeAgo, todayLagos, cap, pill, stars, ROLE_LABEL, toast, modal, confirmBox, form, table, tabs, starInput, pageHead, spinner, askPayMessage, initials,
} from './ui.js';
import { profileAnswersCard, profileFieldsEditor } from './pages-profileform.js';
import { guarantorsCard, guarantorFormEditor } from './pages-guarantors.js';
import { icon } from './icons.js';
import { mainAccountsPage } from './pages-main.js';
import { api, get, post, put, del, act, uploadFile, pickFile, openFile, fileUrl } from './api.js';
import { fxState, availableCurrencies, fmt, toNairaKobo, currencyName, money, nairaPeek, hideMoneyButton } from './money.js';
import { createEditor, docView, downloadWord } from './editor.js';
import { state, rerender, hasRole } from './app.js';
import { ticketPage, placeChip, distText } from './pages-staff.js';
import { suggestPanel, attachJobHelper } from './pages-comms.js';
import { staffPayslipsModal, reissueCard, celebrationsBlock } from './pages-extra.js';
import { startExitModal, exitsAdmin, exitView, assetsAdmin, rotaAdmin, awardsAdmin, suggestionsAdmin, surveysAdmin, surveyResultsPage, exportPage } from './pages-stage4.js';
import { loansAdmin, expensesAdmin, trainingAdmin, kpisAdmin } from './pages-stage3.js';

const go = (hash) => (location.hash = hash);
const me = () => state.me.user;
const ROLES = [['staff', 'Staff'], ['supervisor', 'Supervisor / Team lead'], ['hr', 'HR'], ['finance', 'Finance'], ['admin', 'Management'], ['super_admin', 'Super Admin']];

let cache = { depts: null, staff: null };
async function depts() { return (cache.depts ||= await get('/api/departments')); }
async function directory() { return (cache.staff ||= (await get('/api/directory')).items); }
const staffOptions = (list, blank = '— Choose staff —') => [['', blank], ...list.map((s) => [s.id, `${s.full_name}${s.department_name ? ' · ' + s.department_name : ''}`])];

// ---------------- overview ----------------
// Home page for a staff member who was given extra access (for example the Accountant).
const ACCESS_ITEMS = [
  ['payments', 'Payments', 'Prepare salary, top-ups and bonuses. They wait for approval.'],
  ['approve', 'Approve money', 'Approve payments, withdrawals, advances & loans and expense claims.'],
  ['accounts', 'Accounts (Excel)', 'Download the monthly accounts file.'],
  ['tasks', 'Give tasks', 'Give tasks to staff and check them.'],
  ['reports', 'Review reports', 'Read and approve staff daily reports.'],
  ['investors', 'Investors & clients', 'See, add and edit investors and clients. Only the Owner can give this.'],
];
function myWork() {
  const acc = state.me.access || [];
  const links = [];
  const card = (href, ic, title, text) => links.push(h('a', { href, class: 'stat', style: { color: 'inherit', textDecoration: 'none' } },
    h('div', { class: 'label' }, icon(ic), ' ', title), h('div', { class: 'sub' }, text)));
  if (acc.includes('payments') || state.me.can_approve_money) card('#/admin/payments', 'cash', 'Payments', acc.includes('approve') ? 'Prepare and approve payments into staff accounts.' : 'Prepare salary, top-ups and bonuses for approval.');
  if (state.me.can_approve_money) {
    card('#/admin/withdrawals', 'bank', 'Withdrawals', 'Approve withdrawal requests and mark them as paid.');
    card('#/admin/main', 'lock', 'Main accounts', 'Salaries held until payday, and deductions.');
    card('#/admin/loans', 'cash', 'Advances & loans', 'Review requests and repayments.');
    card('#/admin/expenses', 'clip', 'Expense claims', 'Check receipts and approve claims.');
  }
  if (acc.includes('accounts')) card('#/admin/export', 'download', 'Accounts (Excel)', 'Download the accounts file for any month.');
  if (acc.includes('tasks')) card('#/admin/tasks', 'pin', 'Team tasks', 'Give tasks to staff and check progress.');
  if (acc.includes('reports')) card('#/admin/reports', 'folder', 'Review reports', 'Approve or return staff reports.');
  if (acc.includes('investors')) card('#/admin/investors', 'users', 'Investors & clients', 'The investors and clients register.');
  return h('div', null, pageHead('My work'),
    h('p', { class: 'muted' }, 'Management gave you access to the work below. Everything you do here is recorded. Your own salary, tasks and messages are in the Staff app.'),
    links.length ? h('div', { class: 'grid grid-2' }, links) : h('div', { class: 'card' }, h('p', { class: 'muted' }, 'You have no Management work at the moment.')));
}

async function overview() {
  if (!MGMT_ROLES.includes(state.me.user.role)) return myWork();
  const [o, party, wait] = await Promise.all([get('/api/admin/overview'), celebrationsBlock(), get('/api/admin/pending').catch(() => null)]);
  const card = (label, value, sub, href, accent) => h('a', { href, class: 'stat' + (accent ? ' accent' : ''), style: { color: 'inherit', textDecoration: 'none' } },
    h('div', { class: 'label' }, label), h('div', { class: 'value' }, value), h('div', { class: 'sub' }, sub));
  return h('div', null, pageHead('Management overview', h('span', { class: 'muted' }, fmtDate(o.today)), nairaPeek(), hideMoneyButton()),
    party,
    waitingCard(wait),
    h('div', { class: 'grid grid-4' },
      card('Active staff', o.staff, `${o.clocked_in_today} clocked in · ${o.on_leave_today} on leave`, '#/admin/staff', true),
      card('Reports to review', o.pending_reports, 'Waiting for your decision', '#/admin/reports'),
      card('Daily reports today', `${o.submitted_today} / ${o.staff}`, h('span', null, 'See who is missing', icon('next')), '#/admin/reports?tab=missing'),
      card('Leave requests', o.open_leave, 'Waiting for a decision', '#/admin/leave'),
      o.withdrawals ? card('Withdrawals open', o.withdrawals.n, money(o.withdrawals.s, { naira: false }), '#/admin/withdrawals') : null,
      o.payments ? card('Payments to approve', o.payments.n, money(o.payments.s, { naira: false }), '#/admin/payments') : null,
      o.liability_kobo !== null ? card('Total in staff wallets', money(o.liability_kobo), 'Money owed to staff', '#/admin/payments?tab=balances') : null,
      o.open_cases !== null ? card('3-strike cases', o.open_cases, `${o.open_appeals} appeal(s) waiting`, '#/admin/discipline?tab=cases') : null,
      o.open_tickets !== null ? card('Support tickets', o.open_tickets, 'Not yet resolved', '#/admin/tickets') : null),
    topEarnersCard(o.top_earners));
}

// Everything waiting for a decision, in one place at the top, so nothing is missed.
const WAITING = [
  ['reports', 'report', 'Reports to review', '#/admin/reports'],
  ['designs', 'image', 'Designs to approve', '#/admin/designs'],
  ['payments', 'cash', 'Payments to approve', '#/admin/payments'],
  ['withdrawals', 'bank', 'Withdrawals', '#/admin/withdrawals'],
  ['loans', 'cash', 'Advance & loan requests', '#/admin/loans'],
  ['expenses', 'clip', 'Expense claims', '#/admin/expenses'],
  ['main', 'lock', 'Deduction appeals', '#/admin/main'],
  ['leave', 'calendar', 'Leave requests', '#/admin/leave'],
  ['guarantors', 'shield', 'Guarantor forms to check', '#/admin/guarantors'],
  ['discipline', 'scale', 'Strike appeals', '#/admin/discipline'],
  ['tickets', 'support', 'Support tickets', '#/admin/tickets'],
  ['suggestions', 'inbox', 'New suggestions', '#/admin/suggestions'],
];
function waitingCard(w) {
  if (!w) return null;
  const items = WAITING.filter(([k]) => w.counts[k] > 0);
  return h('section', { class: 'card waiting' + (items.length ? '' : ' clear') },
    h('div', { class: 'card-head' }, h('h2', null, items.length ? `Waiting for you (${w.total})` : 'Nothing waiting for you'), items.length ? null : icon('check')),
    items.length ? h('div', { class: 'wait-list' }, items.map(([k, ic, label, href]) =>
      h('a', { href, class: 'wait-item' }, h('span', { class: 'ico' }, icon(ic)), h('span', { class: 'wl' }, label), h('span', { class: 'wn' }, w.counts[k] > 99 ? '99+' : String(w.counts[k])))))
      : h('p', { class: 'muted small', style: { margin: 0 } }, 'Every report, payment, request and design has been handled.'));
}

// Top earning staff this month, with each person's estimate for the whole month.
function topEarnersCard(t) {
  if (!t) return null;
  const max = Math.max(1, ...t.items.map((x) => x.earned_kobo));
  const av = (x) => { const el = h('div', { class: 'avatar' }, initials(x.full_name)); if (x.photo_file_id) fileUrl(x.photo_file_id).then((u) => el.replaceChildren(h('img', { src: u, alt: '' }))).catch(() => {}); return el; };
  return h('section', { class: 'card top-earn' },
    h('div', { class: 'card-head' }, h('h2', null, `Top earning staff · ${t.month_name}`), h('a', { href: '#/admin/main' }, 'Main accounts')),
    h('p', { class: 'muted small' }, 'Pay received this month (salary, performance pay, bonuses and task pay), highest first. The estimate is what each person is likely to earn by the end of the month. Only Management can see this.'),
    t.items.length ? h('ol', null, t.items.map((x, i) => h('li', null,
      h('span', { class: 'rank' }, String(i + 1)),
      av(x),
      h('div', { class: 'who' }, h('b', null, x.full_name), h('small', null, [x.position_title, x.pay_type === 'performance' ? 'Performance pay' : 'Fixed salary'].filter(Boolean).join(' · ')),
        h('div', { class: 'te-bar' }, h('div', { style: { width: Math.round((x.earned_kobo / max) * 100) + '%' } }))),
      h('div', { class: 'amt' }, h('strong', null, money(x.earned_kobo, { naira: false })), h('small', null, 'Est. ', money(x.estimate_kobo, { naira: false })))))) 
      : h('p', { class: 'muted' }, 'Nobody has been paid this month yet.'),
    t.items.length ? h('div', { class: 'te-total muted small' }, 'All staff this month: ', money(t.total_earned_kobo, { naira: false }), ' so far · estimated ', money(t.total_estimate_kobo, { naira: false }), ' by the end of the month.') : null);
}

// ---------------- staff ----------------
// A random temporary password (letters and numbers, easy to read out: no 0/O or 1/l).
function suggestTempPassword() {
  const L = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz', D = '23456789';
  const pick = (set, n) => Array.from(crypto.getRandomValues(new Uint32Array(n)), (x) => set[x % set.length]).join('');
  return 'Rn' + pick(L, 4) + '-' + pick(D, 4) + pick(L, 2);
}
const MGMT_ROLES = ['super_admin', 'admin', 'hr', 'finance', 'supervisor'];

function loginMessage(name, email, staffNo, tempPassword, role) {
  const mgmt = MGMT_ROLES.includes(role);
  return `Hello ${name},

You have been registered on the RichNation Global ${mgmt ? 'Management' : 'Staff'} Portal (Staff ID ${staffNo}).

1. Open ${location.origin}
2. On the login page, choose "${mgmt ? 'Management' : 'Staff'}".
3. Email: ${email}
4. Temporary password: ${tempPassword}
5. You will be asked to choose your own private password straight away.
6. Install Google Authenticator or Microsoft Authenticator on your phone. The portal will show you a code to scan (only once).${mgmt ? '' : '\n7. Complete your staff profile: a clear photo of yourself, your personal details, next of kin and your bank account.'}

Do not share your password with anyone. Welcome to the team!`;
}

async function staffList({ query }) {
  const q = query.get('q') || '';
  const status = query.get('status') || '';
  const [r, d] = await Promise.all([get(`/api/admin/staff?q=${encodeURIComponent(q)}&status=${status}`), depts()]);
  const search = h('input', { placeholder: 'Search name, email or staff ID…', value: q, style: { maxWidth: '320px' }, onkeydown: (e) => e.key === 'Enter' && go(`#/admin/staff?q=${encodeURIComponent(e.target.value)}&status=${status}`) });
  const add = () => {
    const m = modal('Invite new staff', form([
      { type: 'row', fields: [{ name: 'full_name', label: 'Full name', required: true }, { name: 'email', label: 'Work email', type: 'email', required: true }] },
      { type: 'row', fields: [{ name: 'department_id', label: 'Department', type: 'select', options: [['', '— Choose —'], ...d.departments.map((x) => [x.id, x.name])] },
        { name: 'position_title', label: 'Position (type it, or pick a suggestion)', required: true, max: 100 }] },
      { name: 'job_description', label: 'Job description (duties, targets, who they report to)', type: 'textarea', rows: 7, help: 'Pick a saved position to fill this in, then edit it for this person. The staff member sees it when they first sign in.' },
      { name: 'save_position', label: 'Also save this position and job description to the department list, for next time', type: 'checkbox', value: false },
      { type: 'row', fields: [{ name: 'role', label: 'Portal role', type: 'select', options: ROLES.filter(([k]) => k !== 'super_admin' || hasRole('super_admin')), value: 'staff' }, { name: 'phone', label: 'Phone' }] },
      { type: 'row', fields: [
        { name: 'pay_type', label: 'How they are paid', type: 'select', options: [['fixed', 'Fixed salary'], ['performance', 'Performance-based']], value: 'fixed' },
        { name: 'salary_amount', label: `Monthly salary (at least ₦${(Number(state.me.settings?.min_fixed_salary_kobo ?? 8000000) / 100).toLocaleString('en-NG')})`, type: 'number', step: '0.01', inputmode: 'decimal' },
        { name: 'salary_currency', label: 'Salary currency', type: 'select', options: availableCurrencies().map((c) => [c, c === 'NGN' ? 'NGN · Naira' : `${c} · ${currencyName(c)}`]), value: 'NGN' }] },
      { type: 'row', fields: [
        { name: 'date_joined', label: 'Date joined', type: 'date', value: todayLagos() },
        { name: 'temp_password', label: 'Temporary password', value: suggestTempPassword(), required: true, help: 'They must change it on first login. Super Admin and Management can still view their current password later (company policy).' }] },
    ], { submitText: 'Create staff account', onSubmit: async (v) => {
      if (v.pay_type === 'fixed' && !String(v.salary_amount).trim()) { toast('Enter their monthly salary, or choose performance-based pay.', 'error'); return; }
      if (v.pay_type === 'performance') { delete v.salary_amount; delete v.salary_currency; }
      if (!/^(?=.*[A-Za-z])(?=.*\d).{10,}$/.test(v.temp_password)) { toast('Temporary password: at least 10 characters, with letters and numbers.', 'error'); return; }
      const known = d.positions.find((p) => p.title.toLowerCase() === String(v.position_title).trim().toLowerCase());
      const r2 = await act(() => post('/api/admin/staff', { ...v, department_id: v.department_id || null, position_id: known?.id || null }));
      if (r2) {
        m.close(); cache.staff = null;
        modal('Staff account created', h('div', null,
          h('p', null, `${v.full_name} is registered as ${r2.staff_no}.`),
          h('p', null, 'Temporary password: ', h('span', { class: 'temp-pass' }, r2.temp_password)),
          h('div', { class: 'alert info' }, 'Send them this message privately (for example on WhatsApp or by phone):'),
          h('textarea', { rows: 11, readonly: true }, loginMessage(v.full_name, v.email, r2.staff_no, r2.temp_password, v.role))));
        rerender();
      }
    } }), { wide: true });
    // Salary boxes are only for fixed-salary staff.
    const ptSel = m.box.querySelector('select[name=pay_type]');
    const salBoxes = ['salary_amount', 'salary_currency'].map((n) => m.box.querySelector(`[name=${n}]`).closest('label'));
    const syncPay = () => salBoxes.forEach((el) => { el.style.visibility = ptSel.value === 'fixed' ? '' : 'hidden'; });
    ptSel.addEventListener('change', syncPay); syncPay();
    // Suggestions: saved positions (those of the chosen department first). Picking one fills the job description.
    const f = m.box.querySelector('form');
    const title = f.querySelector('[name=position_title]'), jd = f.querySelector('[name=job_description]'), dep = f.querySelector('[name=department_id]');
    const list = h('datalist', { id: 'pos-suggest' });
    title.setAttribute('list', 'pos-suggest'); title.setAttribute('autocomplete', 'off'); title.after(list);
    const fill = () => {
      const mine = d.positions.filter((p) => !dep.value || String(p.department_id) === dep.value);
      list.replaceChildren(...[...mine, ...d.positions.filter((p) => !mine.includes(p))].map((p) => h('option', { value: p.title })));
    };
    let autoJd = '';
    title.addEventListener('change', () => {
      const p = d.positions.find((x) => x.title.toLowerCase() === title.value.trim().toLowerCase());
      if (p && (!jd.value.trim() || jd.value === autoJd)) { jd.value = autoJd = p.job_description || ''; if (p.department_id && !dep.value) dep.value = p.department_id; }
    });
    dep.addEventListener('change', fill); fill();
    attachJobHelper(title, jd);
  };
  return h('div', null,
    pageHead('Staff', hasRole('super_admin', 'admin', 'hr') ? h('button', { class: 'btn', onclick: add }, icon('plus'), 'Invite staff') : null),
    h('div', { class: 'actions', style: { marginBottom: '12px' } }, search,
      h('select', { style: { width: 'auto' }, onchange: (e) => go(`#/admin/staff?q=${encodeURIComponent(q)}&status=${e.target.value}`) },
        [['', 'All statuses'], ['active', 'Active'], ['invited', 'Invited (not activated)'], ['restricted', 'Restricted'], ['suspended', 'Suspended'], ['exited', 'Exited']].map(([v, l]) => h('option', { value: v, selected: v === status }, l)))),
    table([
      { label: 'Staff ID', key: 'staff_no', nowrap: true },
      { label: 'Name', render: (s) => h('div', null, h('strong', null, s.full_name), h('div', { class: 'small muted' }, s.email)) },
      { label: 'Department', render: (s) => s.department_name || '—' },
      { label: 'Position', render: (s) => s.position_title || '—' },
      { label: 'Role', render: (s) => ROLE_LABEL[s.role] },
      { label: 'Status', render: (s) => h('div', { class: 'actions' }, pill(s.status), s.bank_change_pending ? pill('pending', 'Bank change') : null) },
      { label: 'Strikes', render: (s) => (s.strikes ? h('strong', { style: { color: 'var(--red)' } }, s.strikes) : '0') },
      { label: 'Last login', render: (s) => (s.last_login_at ? timeAgo(s.last_login_at) : 'Never') },
    ], r.items, { onRow: (s) => go('#/admin/staff/' + s.id), empty: 'No staff found.' }));
}

// Management removes wrong bank details; the staff member is asked to add them again.
function deleteBankModal(s) {
  const m = modal('Delete bank details', h('form', { onsubmit: async (e) => {
    e.preventDefault();
    const reason = new FormData(e.target).get('reason');
    if (await act(() => api('DELETE', `/api/admin/staff/${s.id}/bank`, { reason }), `Bank details deleted. ${s.full_name} has been asked to add them again.`)) { m.close(); rerender(); }
  } },
  h('p', null, `This removes ${s.full_name}’s bank details. They will be asked to add the correct account straight away, and they cannot use the portal until they do.`),
  h('label', { class: 'field' }, h('span', null, 'Reason (they will see it)'), h('textarea', { name: 'reason', rows: 3, placeholder: 'For example: the account number is wrong.' })),
  h('button', { class: 'btn danger block' }, icon('trash'), 'Delete bank details')));
}

// Permanently deletes a staff member. Only the money records stay, as "Former staff #id".
function deleteStaffModal(s) {
  const typed = h('input', { name: 'confirm_name', required: true, autocomplete: 'off', placeholder: s.full_name });
  const btn = h('button', { class: 'btn danger block', disabled: true }, icon('trash'), 'Delete permanently');
  typed.addEventListener('input', () => { btn.disabled = typed.value.trim().toLowerCase() !== s.full_name.trim().toLowerCase(); });
  const m = modal('Delete staff member', h('form', { onsubmit: async (e) => {
    e.preventDefault();
    if (await act(() => api('DELETE', `/api/admin/staff/${s.id}`, { confirm_name: typed.value }), `${s.full_name} has been deleted.`)) { m.close(); location.hash = '#/admin/staff'; }
  } },
  h('div', { class: 'alert danger' }, h('strong', null, 'This cannot be undone. '),
    `Everything about ${s.full_name} is deleted: profile, photo, documents, guarantors, chats, reports, tasks, leave, strikes and notifications. Their login stops working.`),
  h('p', { class: 'small' }, `Only their money history stays (labelled “Former staff #${s.id}”), so your payment records still add up. Deleting is blocked while they have money in their Wallet or Salary account, or a withdrawal or payment waiting.`),
  h('label', { class: 'field' }, h('span', null, `Type their full name to confirm: ${s.full_name}`), typed),
  btn));
  setTimeout(() => typed.focus(), 50);
}

// Remove money from a staff member's Wallet and/or Main account (Owner and Admins), down to ₦0 if needed.
// The server asks for the password again before it goes through. Afterwards: terminate or delete.
const REMOVE_REASONS = [
  'Theft or loss of company money or goods.',
  'Fraud: fake reports, receipts or figures.',
  'Money paid by mistake (overpayment) is being taken back.',
  'Damage to or loss of company property.',
  'Left the job without notice (abandoned the job).',
  'Gross misconduct: dismissed from the company.',
  'Unpaid salary advance or loan.',
  'Breach of contract or confidentiality.',
];
async function removeMoneyModal(s) {
  const info = await act(() => get(`/api/admin/staff/${s.id}/money`));
  if (!info) return;
  const bal = h('div', { class: 'rm-bal' });
  const drawBal = (x) => mount(bal,
    h('div', null, h('span', { class: 'small muted' }, 'Wallet'), h('strong', null, naira(x.wallet_kobo))),
    h('div', null, h('span', { class: 'small muted' }, 'Main account'), h('strong', null, naira(x.salary_kobo))));
  drawBal(info);
  const account = h('select', { name: 'account' },
    h('option', { value: 'both' }, 'Both: Wallet and Main account (everything, to ₦0)'),
    h('option', { value: 'wallet' }, 'Wallet only'),
    h('option', { value: 'salary' }, 'Main account only'));
  const allBox = h('input', { type: 'checkbox', checked: true });
  const amount = h('input', { type: 'number', min: '1', step: '0.01', inputmode: 'decimal', placeholder: 'Amount in Naira (₦)', disabled: true });
  const amountRow = h('div', { class: 'field rm-amount', hidden: true },
    h('label', { class: 'check' }, allBox, h('span', null, 'Remove everything (leave ₦0)')), amount);
  const sync = () => { const both = account.value === 'both'; amountRow.hidden = both; amount.disabled = both || allBox.checked; };
  account.addEventListener('change', sync); allBox.addEventListener('change', sync); sync();
  const reason = h('textarea', { rows: 3, maxlength: 1000, required: true, placeholder: 'Why is this money being removed? The staff member will see this.' });
  const chips = h('div', { class: 'rm-chips' }, REMOVE_REASONS.map((t) => h('button', { type: 'button', class: 'chip', onclick: () => { reason.value = reason.value.trim() ? reason.value.trim() + ' ' + t : t; reason.focus(); } }, t)));
  const warn = [...info.open_withdrawals.map((w) => `Withdrawal #${w.id} (${naira(w.amount_kobo)}) is still ${w.status}. Reject it in Withdrawals${w.status === 'processing' ? ' if the bank has not paid it yet' : ''}.`),
    ...info.pending_payments.map((p) => `Payment #${p.id} (${naira(p.amount_kobo)}) is waiting for approval. Reject it in Payments so it does not land later.`)];
  const m = modal(`Remove money · ${s.full_name}`, h('form', { class: 'stack', onsubmit: async (e) => {
    e.preventDefault();
    if (reason.value.trim().length < 10) { toast('Write the reason (at least 10 characters).', 'error'); return; }
    const all = account.value === 'both' || allBox.checked;
    if (!all && !(Number(amount.value) > 0)) { toast('Enter the amount to remove.', 'error'); return; }
    if (!(await confirmBox('Remove this money?', `${all ? 'All the money' : naira(Math.round(Number(amount.value) * 100))} will be removed from ${s.full_name}'s ${account.value === 'both' ? 'Wallet and Main account' : account.value === 'wallet' ? 'Wallet' : 'Main account'}. They will be told the reason. You will be asked for your password.`, { okText: 'Remove money', danger: true }))) return;
    const r = await act(() => post(`/api/admin/staff/${s.id}/remove-money`, { account: account.value, all, amount: all ? undefined : amount.value, reason: reason.value.trim() }), 'Money removed.');
    if (!r) return;
    m.close();
    const left = r.wallet_kobo + r.salary_kobo;
    const blockers = r.open_withdrawals.length + r.pending_payments.length;
    const next = modal('Money removed', h('div', { class: 'stack' },
      h('p', null, r.removed.map((x) => `${naira(x.amount_kobo)} from the ${x.account === 'wallet' ? 'Wallet' : 'Main account'}`).join(' and ') + ` was removed. ${s.full_name} has been told the reason.`),
      h('div', { class: 'rm-bal' }, h('div', null, h('span', { class: 'small muted' }, 'Wallet now'), h('strong', null, naira(r.wallet_kobo))), h('div', null, h('span', { class: 'small muted' }, 'Main account now'), h('strong', null, naira(r.salary_kobo)))),
      blockers ? h('div', { class: 'alert warn small' }, 'Before deleting: ', ...warn) : null,
      h('p', { class: 'small muted' }, 'What next?'),
      h('div', { class: 'actions rm-next' },
        !['exited', 'invited'].includes(s.status) ? h('button', { class: 'btn secondary', onclick: () => { next.close(); startExitModal(s); } }, icon('logout'), 'Terminate (start exit)') : null,
        hasRole('super_admin', 'admin') && (s.role === 'staff' || hasRole('super_admin')) ? h('button', { class: 'btn danger', disabled: left !== 0 || blockers > 0, title: left !== 0 ? 'There is still money in an account' : '', onclick: () => { next.close(); deleteStaffModal(s); } }, icon('trash'), 'Delete account') : null,
        h('button', { class: 'btn ghost', onclick: () => { next.close(); rerender(); } }, 'Done'))));
  } },
  h('div', { class: 'alert danger small' }, h('strong', null, 'Use this only with a clear reason. '), 'The money leaves their account and cannot be withdrawn. They are told why, and it is written in the audit log.'),
  bal,
  warn.length ? h('div', { class: 'alert warn small' }, warn.map((t) => h('div', null, t))) : null,
  h('label', { class: 'field' }, h('span', null, 'From'), account),
  amountRow,
  h('div', { class: 'field' }, h('span', null, 'Reason (the staff member will see it)'), chips, reason),
  h('button', { class: 'btn danger block', type: 'submit' }, icon('lock'), 'Remove money')), { wide: true });
}

// Access & permissions: extra work the owner or an admin lets this person do in the Management app.
function accessCard(s) {
  if (!hasRole('super_admin', 'admin') || s.role === 'super_admin' || s.id === state.me.user.id) return null;
  const owner = hasRole('super_admin');
  const have = new Set(s.access || []);
  // The Investors & clients page is not built yet, so its box stays hidden until then.
  const boxes = ACCESS_ITEMS.map(([k, title, text]) => {
    const locked = !owner && ['approve', 'investors'].includes(k);
    const box = h('input', { type: 'checkbox', value: k, checked: have.has(k), disabled: locked });
    return { k, box, row: h('label', { class: 'check-row', style: { display: 'flex', gap: '10px', alignItems: 'flex-start', margin: '8px 0', opacity: locked ? 0.6 : 1 } },
      box, h('span', null, h('strong', null, title), h('br'), h('span', { class: 'small muted' }, text, locked ? ' (only the owner can change this)' : ''))) };
  });
  const finance = () => boxes.forEach(({ k, box }) => { if (['payments', 'accounts'].includes(k) || (owner && k === 'approve')) box.checked = true; });
  const save = async () => {
    const access = boxes.filter((b) => b.box.checked).map((b) => b.k);
    if (await act(() => put(`/api/admin/staff/${s.id}/access`, { access }), access.length ? 'Access saved. They have been told.' : 'Access removed.')) rerender();
  };
  const mgmt = MGMT_ROLES.includes(s.role);
  return h('div', { class: 'card' }, h('h3', null, icon('key'), 'Access & permissions'),
    h('p', { class: 'small muted' }, mgmt
      ? 'Extra work on top of what their role already allows.'
      : `Tick the work ${s.full_name.split(' ')[0]} may do. With any box ticked they can also log in to the Management app (with their usual email and password) and see only these pages. Everything they do is recorded, and money still needs their PIN.`),
    h('button', { class: 'btn sm secondary', type: 'button', onclick: finance }, icon('cash'), 'Finance set'),
    h('span', { class: 'small muted', style: { marginLeft: '8px' } }, owner ? 'Ticks Payments, Approve money and Accounts.' : 'Ticks Payments and Accounts.'),
    boxes.map((b) => b.row),
    h('div', { class: 'actions' }, h('button', { class: 'btn sm', type: 'button', onclick: save }, icon('check'), 'Save access')));
}

async function staffDetail({ params }) {
  const [r, d, dir, answers, gcard] = await Promise.all([get('/api/admin/staff/' + params.id), depts(), directory(), hasRole('super_admin', 'admin', 'hr') ? profileAnswersCard(params.id) : null, hasRole('super_admin', 'admin', 'hr') ? guarantorsCard(params.id) : null]);
  const s = r.staff;
  const canEdit = hasRole('super_admin', 'admin', 'hr');
  const bankReq = r.staff.bank_change_request;
  const edit = canEdit ? form([
    { type: 'row', fields: [{ name: 'full_name', label: 'Full name', value: s.full_name, required: true }, { name: 'phone', label: 'Phone', value: s.phone }] },
    { type: 'row', fields: [
      { name: 'department_id', label: 'Department', type: 'select', value: s.department_id, options: [['', '— None —'], ...d.departments.map((x) => [x.id, x.name])] },
      { name: 'line_manager_id', label: 'Line manager', type: 'select', value: s.line_manager_id, options: staffOptions(dir.filter((x) => x.id !== s.id), '— None —') }] },
    { type: 'row', fields: [
      { name: 'role', label: 'Portal role', type: 'select', value: s.role, options: ROLES.filter(([k]) => k !== 'super_admin' || hasRole('super_admin') || s.role === 'super_admin') },
      { name: 'status', label: 'Account status', type: 'select', value: s.status, options: [['invited', 'Invited'], ['active', 'Active'], ['restricted', 'Restricted (3 strikes)'], ['suspended', 'Suspended (no access)'], ['exited', 'Exited (left company)']] }] },
    { name: 'position_id', label: 'Position (fills the title and job description; you can still edit both)', type: 'select', value: s.position_id || '', options: [['', '— Not linked —'], ...d.positions.map((p) => [p.id, `${p.title} (${d.departments.find((x) => x.id === p.department_id)?.name || ''})`])] },
    { type: 'row', fields: [{ name: 'position_title', label: 'Job title', value: s.position_title }, { name: 'date_joined', label: 'Date joined', type: 'date', value: s.date_joined || '' }] },
    { name: 'job_description', label: 'Job description', type: 'textarea', rows: 6, value: s.job_description },
  ], { submitText: 'Save changes', onSubmit: async (v) => { if (await act(() => put('/api/admin/staff/' + s.id, { ...v, position_id: v.position_id || null, department_id: v.department_id || null, line_manager_id: v.line_manager_id || null, date_joined: v.date_joined || null }), 'Staff updated.')) { cache.staff = null; rerender(); } } }) : null;
  if (edit) {
    attachJobHelper(edit.querySelector('[name=position_title]'), edit.querySelector('[name=job_description]'));
    edit.querySelector('[name=position_id]').addEventListener('change', async (e) => {
      const p = d.positions.find((x) => String(x.id) === e.target.value);
      if (!p) return;
      const jd = edit.querySelector('[name=job_description]');
      edit.querySelector('[name=position_title]').value = p.title;
      if (p.job_description && (!jd.value.trim() || await confirmBox('Use this position’s job description?', 'The job description box will be replaced with the one saved for this position. You can still edit it before saving.', { okText: 'Replace' }))) jd.value = p.job_description;
      if (p.department_id) edit.querySelector('[name=department_id]').value = p.department_id;
    });
  }

  const docs = h('div', null,
    r.documents.length ? h('ul', { class: 'list' }, r.documents.map((f) => h('li', null, h('a', { href: '#', onclick: (e) => { e.preventDefault(); openFile(f.id); } }, icon('file'), f.filename), h('span', { class: 'small muted' }, fmtDate(f.created_at))))) : h('p', { class: 'muted' }, 'No documents uploaded.'),
    canEdit ? h('button', { class: 'btn sm secondary', onclick: async () => { const f = await pickFile('.pdf,.doc,.docx,image/*'); if (!f) return; if (await act(() => uploadFile(f, 'document', { staff_id: s.id }), 'Document saved.')) rerender(); } }, icon('upload'), 'Upload ID / contract / certificate') : null);

  const isMgmtAcct = MGMT_ROLES.includes(s.role);
  const security = canEdit ? h('div', { class: 'card' }, h('h3', null, icon('lock'), 'Login & security'),
    s.must_change_password && s.temp_password
      ? h('div', null,
        h('p', null, 'Temporary password: ', h('span', { class: 'temp-pass' }, s.temp_password)),
        h('p', { class: 'small muted' }, 'They have not changed it yet. They will be asked to choose their own password at their first login.'),
        h('button', { class: 'btn sm secondary', onclick: () => modal('Login message', h('textarea', { rows: 11, readonly: true }, loginMessage(s.full_name, s.email, s.staff_no, s.temp_password, s.role))) }, icon('mail'), 'Show login message'))
      : h('p', { class: 'small muted' }, 'They have set their own password. If they forget it, send a reset link to their email.'),
    h('div', { class: 'actions', style: { marginTop: '10px' } },
      state.me.can_view_passwords && s.role !== 'super_admin' ? h('button', { class: 'btn sm secondary', onclick: () => viewPassword(s) }, icon('eye'), 'View password') : null,
      h('button', { class: 'btn sm secondary', onclick: async () => { if (await confirmBox('Send password reset?', `A link to set a new password will be emailed to ${s.email}.`, { okText: 'Send link' })) act(() => post(`/api/admin/staff/${s.id}/reset-password`), 'Reset link sent.'); } }, icon('key'), 'Send password reset link'),
      hasRole('super_admin', 'admin') && s.id !== state.me.user.id && s.pin_set ? h('button', { class: 'btn sm secondary', onclick: async () => { if (await confirmBox('Clear PIN?', `Use this only if ${s.full_name} forgot their PIN and cannot use their authenticator app. They will choose a new PIN the next time money moves.`, { okText: 'Clear PIN' }) && (await act(() => post(`/api/admin/staff/${s.id}/reset-pin`), 'PIN cleared.'))) rerender(); } }, icon('lock'), 'Clear PIN') : null,
      hasRole('super_admin', 'admin') && s.id !== state.me.user.id ? h('button', { class: 'btn sm danger', onclick: async () => { if (await confirmBox('Reset authenticator?', `Use this only if ${s.full_name} lost or changed their phone. They will be logged out and must scan a new code at their next login.`, { danger: true, okText: 'Reset authenticator' }) && (await act(() => post(`/api/admin/staff/${s.id}/reset-mfa`), 'Authenticator reset.'))) rerender(); } }, icon('phone'), 'Reset authenticator') : null),
    h('p', { class: 'small muted', style: { marginTop: '8px' } }, 'Authenticator app: ', s.mfa_enabled ? pill('active', 'Set up') : pill('pending', 'Not set up yet'), ' · Money PIN: ', s.pin_set ? pill('active', 'Set') : pill('pending', 'Not set'))) : null;

  return h('div', null,
    pageHead(`${s.full_name} · ${s.staff_no}`, h('a', { class: 'btn ghost', href: '#/admin/staff' }, icon('back'), 'All staff'),
      h('a', { class: 'btn secondary', href: `#/admin/reports?tab=approved&staff_id=${s.id}` }, 'Reports'),
      hasRole('super_admin', 'admin', 'finance') ? h('button', { class: 'btn secondary', onclick: () => ledgerModal(s) }, 'Wallet ledger') : null,
      hasRole('super_admin', 'admin', 'hr', 'finance') ? h('button', { class: 'btn secondary', onclick: () => staffPayslipsModal(s) }, icon('file'), 'Payslips') : null,
      canEdit && s.status !== 'invited' ? h('button', { class: 'btn secondary', onclick: () => reissueCard(s) }, icon('key'), 'New ID card') : null,
      hasRole('super_admin', 'admin', 'hr') ? h('button', { class: 'btn danger', onclick: () => strikeModal(s) }, 'Issue strike') : null,
      hasRole('super_admin', 'admin', 'hr') && s.role !== 'super_admin' && s.id !== state.me.user.id && !['exited', 'invited'].includes(s.status) ? h('button', { class: 'btn secondary', onclick: () => startExitModal(s) }, icon('logout'), 'Start exit') : null),
    bankReq && canEdit ? h('div', { class: 'alert warn' },
      h('strong', null, 'Bank details change request: '), `${bankReq.bank_name} · ${bankReq.bank_account_no} · ${bankReq.bank_account_name}. `,
      bankReq.verified ? h('span', { class: 'pill active' }, icon('check'), ' Name confirmed by the bank and matches the portal name') : 'Check it with the staff member before approving.',
      h('div', { class: 'actions', style: { marginTop: '8px' } },
        h('button', { class: 'btn sm success', onclick: async () => { if (await act(() => post(`/api/admin/staff/${s.id}/bank`, { approve: true }), 'Bank details approved.')) rerender(); } }, 'Approve'),
        h('button', { class: 'btn sm secondary', onclick: async () => { if (await act(() => post(`/api/admin/staff/${s.id}/bank`, { approve: false }), 'Request rejected.')) rerender(); } }, 'Reject'))) : null,
    h('div', { class: 'grid grid-2' },
      h('div', null,
        h('div', { class: 'card' }, h('h3', null, 'Details'),
          h('div', { class: 'doc-meta', style: { gridTemplateColumns: '130px 1fr' } },
            h('div', null, 'Email'), h('div', null, s.email), h('div', null, 'Status'), h('div', null, pill(s.status)),
            h('div', null, 'Role'), h('div', null, ROLE_LABEL[s.role]), h('div', null, 'Bank'), h('div', null, s.bank_name ? `${s.bank_name} · ${s.bank_account_no} · ${s.bank_account_name}` : '—',
              canEdit && (s.bank_name || bankReq) ? h('div', null, h('button', { class: 'btn sm ghost danger', style: { paddingLeft: 0 }, onclick: () => deleteBankModal(s) }, icon('trash'), 'Delete bank details')) : null),
            r.balance_kobo !== null ? [h('div', null, 'Wallet'), h('div', null, money(r.balance_kobo))] : null,
            state.me.can_view_passwords && s.role !== 'super_admin' ? [h('div', null, 'Current password'), passwordRow(s)] : null,
            h('div', null, 'Address'), h('div', null, s.address || '—'),
            h('div', null, 'Last login'), h('div', null, s.last_login_at ? fmtDate(s.last_login_at, true) : 'Never'))),
        answers,
        gcard,
        salaryCard(s),
        security,
        accessCard(s),
        h('div', { class: 'card' }, h('h3', null, 'Documents (private)'), docs),
        h('div', { class: 'card' }, h('h3', null, 'Strike history'),
          r.strikes.length ? h('ul', { class: 'list' }, r.strikes.map((k) => h('li', null, h('span', null, h('strong', null, k.rule_text), h('div', { class: 'small muted' }, `${fmtDate(k.created_at)} · ${k.details}`)), pill(k.status)))) : h('p', { class: 'muted' }, 'No strikes.'))),
      h('div', null,
        canEdit ? h('div', { class: 'card' }, h('h3', null, 'Edit staff'), edit) : null,
        hasRole('super_admin', 'admin') && s.id !== state.me.user.id && s.role !== 'super_admin' && (s.role === 'staff' || hasRole('super_admin'))
          ? h('div', { class: 'card danger-zone' }, h('h3', null, icon('cash'), ' Remove money'),
            h('p', { class: 'small muted' }, 'Take money out of their Wallet or Main account, down to ₦0 if needed (for example after theft, fraud or an overpayment). You must give a reason and confirm with your password. Then you can terminate or delete the account.'),
            h('button', { class: 'btn danger', onclick: () => removeMoneyModal(s) }, icon('cash'), 'Remove money'))
          : null,
        canEdit && s.id !== state.me.user.id && s.role !== 'super_admin' && (s.role === 'staff' || hasRole('super_admin'))
          ? h('div', { class: 'card danger-zone' }, h('h3', null, icon('trash'), ' Delete staff member'),
            h('p', { class: 'small muted' }, 'Removes this person and everything about them from the portal. Use it when someone leaves for good. To keep their records instead, set the account status to Exited.'),
            h('button', { class: 'btn danger', onclick: () => deleteStaffModal(s) }, icon('trash'), 'Delete staff'))
          : null)));
}

// Monthly salary, in any currency. It is converted at the rate of the day and paid in Naira.
function salaryCard(s) {
  if (s.salary_currency === undefined) return null;
  const fx = fxState();
  const codes = availableCurrencies();
  if (s.salary_currency && !codes.includes(s.salary_currency)) codes.push(s.salary_currency);
  const amt = h('input', { type: 'number', min: '0', step: '0.01', inputmode: 'decimal', value: s.salary_amount ?? '', placeholder: 'Monthly amount', disabled: !s.can_edit_salary });
  const cur = h('select', { disabled: !s.can_edit_salary }, codes.map((c) => h('option', { value: c, selected: c === (s.salary_currency || 'NGN') }, c)));
  const out = h('div', { class: 'small muted salary-conv' });
  const draw = () => {
    const c = cur.value, v = Number(amt.value);
    if (!v) { out.textContent = 'No salary set.'; return; }
    if (c !== 'NGN' && !fx.rates[c]) { out.textContent = `No rate for ${c} yet.`; return; }
    const kobo = toNairaKobo(v, c);
    out.textContent = [naira(kobo), ...codes.filter((x) => x !== 'NGN' && x !== c && fx.rates[x]).map((x) => fmt(kobo / 100 / fx.rates[x], x))].join(' · ') + ' a month at today’s rates. Paid in Naira.';
  };
  amt.addEventListener('input', draw); cur.addEventListener('change', draw); draw();
  const payType = h('select', { disabled: !s.can_edit_salary, 'aria-label': 'How they are paid' },
    [['fixed', 'Fixed salary'], ['performance', 'Performance-based']].map(([v, l]) => h('option', { value: v, selected: v === (s.pay_type || 'fixed') }, l)));
  const payHelp = h('p', { class: 'small muted' });
  const drawPay = () => { payHelp.textContent = payType.value === 'performance' ? 'Paid for each approved report or task. Money builds up on their dashboard until it reaches the performance minimum, then they can withdraw.' : 'Paid a salary. They can withdraw any amount from the fixed-salary minimum.'; };
  payType.addEventListener('change', drawPay); drawPay();
  const canAccess = hasRole('super_admin', 'admin') && s.role === 'staff';
  const access = h('input', { type: 'checkbox', checked: !!s.can_pick_currency });
  access.addEventListener('change', async () => { const message = await askPayMessage('Currency choice', s.full_name); if (!message || !(await act(() => put(`/api/admin/staff/${s.id}/currency-access`, { allowed: access.checked, message }), access.checked ? 'They can now choose their own currency.' : 'They now see the currency Management chose.'))) access.checked = !access.checked; });
  const nairaBox = h('input', { type: 'checkbox', checked: !!s.can_see_naira });
  nairaBox.addEventListener('change', async () => { const message = await askPayMessage('Naira view', s.full_name); if (!message || !(await act(() => put(`/api/admin/staff/${s.id}/naira-access`, { allowed: nairaBox.checked, message }), nairaBox.checked ? 'They can now see Naira too.' : 'They now see only their own currency.'))) nairaBox.checked = !nairaBox.checked; });
  return h('div', { class: 'card' }, h('h3', null, 'Pay'),
    h('label', { class: 'field' }, h('span', null, 'How they are paid'), payType), payHelp,
    h('div', { class: 'field-label' }, 'Monthly salary'),
    h('div', { class: 'salary-edit' }, amt, cur,
      s.can_edit_salary ? h('button', { class: 'btn sm', onclick: async () => { const message = await askPayMessage('Pay change', s.full_name); if (message && (await act(() => put(`/api/admin/staff/${s.id}/salary`, { amount: amt.value || null, currency: cur.value, pay_type: payType.value, message }), `Pay details saved. ${s.full_name} has been notified.`))) rerender(); } }, 'Save') : null),
    out,
    canAccess ? h('label', { class: 'check', style: { marginTop: '12px' } }, access, h('span', null, 'Let them choose their own currency, even when Management has set one currency for everyone')) : null,
    canAccess ? h('label', { class: 'check', style: { marginTop: '8px' } }, nairaBox, h('span', null, 'Let them see Naira too (by default staff see only their own currency)')) : null);
}

// Company policy: Super Admin and Management can view a staff member's current portal password.
// Every view is written to the audit log. Nobody can view the Super Admin's password.
// Current password, hidden until Show is pressed (each view is recorded in the audit log).
function passwordRow(s) {
  const cell = h('div', { class: 'pw-row' });
  const hidden = () => cell.replaceChildren(h('span', { class: 'muted' }, '••••••••'), h('button', { class: 'btn sm ghost', onclick: show }, icon('eye'), 'Show'));
  const show = async () => {
    const r = await act(() => get(`/api/admin/staff/${s.id}/password`));
    if (!r) return;
    if (!r.password) { cell.replaceChildren(h('span', { class: 'small muted' }, 'Not saved yet. It is saved the next time they log in.')); return; }
    cell.replaceChildren(h('span', { class: 'temp-pass' }, r.password),
      h('button', { class: 'btn sm ghost', onclick: async () => { await navigator.clipboard?.writeText(r.password).catch(() => {}); toast('Copied.', 'success'); } }, icon('copy'), 'Copy'),
      h('button', { class: 'btn sm ghost', onclick: hidden }, 'Hide'),
      r.updated_at ? h('div', { class: 'small muted', style: { width: '100%' } }, `Last changed ${fmtDate(r.updated_at, true)}`) : null);
  };
  hidden();
  return cell;
}

async function viewPassword(s) {
  if (!(await confirmBox('View password?', `You are about to view ${s.full_name}’s current portal password. This view is recorded in the audit log with your name.`, { okText: 'View password' }))) return;
  const r = await act(() => get(`/api/admin/staff/${s.id}/password`));
  if (!r) return;
  const box = h('span', { class: 'temp-pass' }, r.password || '—');
  modal('Current password', h('div', null,
    r.password ? h('p', null, `${s.full_name}: `, box) : h('p', { class: 'muted' }, 'No password has been saved yet. It is saved the next time they log in.'),
    r.updated_at ? h('p', { class: 'small muted' }, `Last changed ${fmtDate(r.updated_at, true)}.`) : null,
    r.password ? h('button', { class: 'btn sm secondary', onclick: async () => { await navigator.clipboard?.writeText(r.password).catch(() => {}); toast('Copied.', 'success'); } }, 'Copy') : null,
    h('div', { class: 'alert info small', style: { marginTop: '12px' } }, 'Keep it private. Never send it in a group chat. If you think it has been seen by someone else, press “Send password reset link”.')));
}

async function ledgerModal(s) {
  const r = await act(() => get(`/api/admin/staff/${s.id}/ledger`));
  if (!r) return;
  modal(`Wallet ledger — ${s.full_name} (${naira(r.balance_kobo)})`, table([
    { label: 'Date', render: (x) => fmtDate(x.created_at, true), nowrap: true },
    { label: 'Description', key: 'description' },
    { label: 'Amount', right: true, render: (x) => h('span', { style: { color: x.amount_kobo < 0 ? 'var(--red)' : 'var(--green)' } }, money(x.amount_kobo)) },
    { label: 'By', render: (x) => x.created_by_name || '—' },
  ], r.items, { empty: 'No movements.' }), { wide: true });
}

async function strikeModal(s) {
  const rules = (await get('/api/rules')).items.filter((x) => x.active);
  let evidence = null;
  const evBtn = h('button', { class: 'btn sm secondary', type: 'button', onclick: async () => { const f = await pickFile(); if (!f) return; const up = await act(() => uploadFile(f, 'evidence'), 'Evidence attached.'); if (up) { evidence = up.id; evBtn.replaceChildren(icon('clip'), up.filename); } } }, icon('clip'), 'Attach evidence (optional)');
  const m = modal(`Issue strike to ${s.full_name}`, form([
    { name: 'rule_id', label: 'Rule broken', type: 'select', required: true, options: [['', '— Choose rule —'], ...rules.map((x) => [x.id, `${x.code} — ${x.title}`])] },
    { name: 'details', label: 'What happened (date, facts)', type: 'textarea', rows: 5, required: true },
  ], { submitText: 'Issue strike', extra: h('div', null, evBtn, h('div', { class: 'alert warn small', style: { marginTop: '10px' } }, 'The staff member is notified and can appeal within 72 hours. At 3 active strikes their account is restricted and a management case opens automatically.')),
    onSubmit: async (v) => { const r = await act(() => post('/api/admin/strikes', { staff_id: s.id, rule_id: v.rule_id, details: v.details, evidence_file_id: evidence })); if (r) { toast(r.restricted ? `Strike issued. ${s.full_name} reached ${r.active_strikes} strikes: account restricted and case opened.` : `Strike issued (${r.active_strikes} active).`, 'success', 7000); m.close(); rerender(); } } }));
}

// ---------------- reports ----------------
async function reportsQueue({ query }) {
  const tab = query.get('tab') || 'pending';
  if (tab === 'missing') {
    const date = query.get('date') || todayLagos();
    const r = await get('/api/admin/reports/missing?date=' + date);
    return h('div', null, pageHead('Review reports'), reportTabs(tab),
      h('div', { class: 'actions', style: { marginBottom: '12px' } }, h('span', null, 'Daily reports missing on'), h('input', { type: 'date', value: date, style: { width: 'auto' }, onchange: (e) => go('#/admin/reports?tab=missing&date=' + e.target.value) })),
      table([{ label: 'Staff ID', key: 'staff_no' }, { label: 'Name', key: 'full_name' }, { label: 'Department', render: (s) => s.department_name || '—' },
        { label: '', render: (s) => h('a', { class: 'btn sm secondary', href: '#/admin/staff/' + s.id }, 'Open') }], r.items, { empty: 'Everyone has submitted their daily report (or is on leave).' }));
  }
  const staffId = query.get('staff_id');
  const r = await get(`/api/admin/reports?status=${tab}${staffId ? '&staff_id=' + staffId : ''}`);
  return h('div', null, pageHead('Review reports'), reportTabs(tab),
    table([
      { label: 'Staff', render: (x) => h('div', null, h('strong', null, x.full_name), h('div', { class: 'small muted' }, `${x.staff_no} · ${x.department_name || ''}`)) },
      { label: 'Type', render: (x) => cap(x.type) },
      { label: 'Period', key: 'period', nowrap: true },
      { label: 'On time', render: (x) => (x.on_time ? icon('check') : h('span', { style: { color: 'var(--red)' } }, 'Late')) },
      { label: 'Submitted', render: (x) => fmtDate(x.submitted_at, true), nowrap: true },
      { label: 'Status', render: (x) => h('div', { class: 'actions' }, pill(x.status), x.rating ? stars(x.rating) : null) },
    ], r.items, { onRow: (x) => go('#/admin/reports/' + x.id), empty: tab === 'pending' ? 'No reports waiting for review.' : 'Nothing here.' }));
}
const reportTabs = (t) => tabs([['#/admin/reports', 'Pending'], ['#/admin/reports?tab=missing', 'Missing today'], ['#/admin/reports?tab=approved', 'Approved'], ['#/admin/reports?tab=returned', 'Returned'], ['#/admin/reports?tab=rejected', 'Rejected']], t === 'pending' ? '#/admin/reports' : '#/admin/reports?tab=' + t);

async function reviewPage({ params }) {
  const { report } = await get('/api/reports/' + params.id);
  const rating = starInput(0);
  const note = h('textarea', { rows: 3, placeholder: 'Comment for the staff member (required when returning or rejecting)' });
  const canPay = hasRole('super_admin', 'admin', 'finance');
  const pay = h('input', { type: 'number', min: '0', step: '0.01', inputmode: 'decimal', placeholder: '₦ amount (optional)', title: 'Performance pay. Added to their Wallet silently once the payment is approved.' });
  const decide = async (decision) => {
    if (decision === 'approve' && !rating.getValue()) return toast('Please give a 1–5 star rating.', 'error');
    const amount = decision === 'approve' && canPay ? pay.value : '';
    if (amount && !(await confirmBox('Approve and pay', `Approve this report and add ${naira(Math.round(Number(amount) * 100))} to ${report.full_name}’s wallet? Once the payment is approved it is added silently: they only see their earnings go up, with no message.`, { okText: 'Approve and pay' }))) return;
    const x = await act(() => post(`/api/admin/reports/${report.id}/review`, { decision, rating: rating.getValue(), note: note.value, pay_amount: amount || null }));
    if (x) { toast(x.payment_id ? 'Report approved. The payment is waiting for approval.' : 'Decision saved.', 'success'); go('#/admin/reports'); }
  };
  const own = report.staff_id === me().id;
  return h('div', null,
    pageHead(`${report.full_name} — ${cap(report.type)} report ${report.period}`, h('a', { class: 'btn ghost', href: '#/admin/reports' }, icon('back'), 'Queue'),
      h('button', { class: 'btn secondary', onclick: () => downloadWord(report) }, icon('download'), 'Word'), h('button', { class: 'btn secondary', onclick: () => print() }, icon('print'), 'Print')),
    report.status === 'pending' && !own ? h('div', { class: 'card no-print' },
      h('div', { class: 'grid grid-2' },
        h('div', null, h('div', { style: { fontWeight: 600, marginBottom: '6px' } }, 'Quality rating'), rating, h('div', { class: 'small muted' }, report.on_time ? [icon('check'), 'Submitted on time'] : [icon('alert'), 'Submitted after the deadline'])),
        note),
      canPay ? h('label', { class: 'field pay-for-work' }, h('span', null, 'Pay for this report (performance pay)'), pay,
        h('small', { class: 'muted' }, 'Optional. Added to the staff wallet when you approve, after the usual payment approval.')) : null,
      h('div', { class: 'actions', style: { justifyContent: 'flex-end', marginTop: '12px' } },
        h('button', { class: 'btn secondary', onclick: () => decide('return') }, icon('undo'), 'Return for correction'),
        h('button', { class: 'btn danger', onclick: () => decide('reject') }, icon('x'), 'Reject'),
        h('button', { class: 'btn success', onclick: () => decide('approve') }, icon('check'), 'Approve'))) :
      h('div', { class: 'card no-print' }, h('div', { class: 'actions' }, pill(report.status), report.rating ? stars(report.rating) : null, report.review_note ? h('span', null, '— ' + report.review_note) : null, report.reviewer_name ? h('span', { class: 'small muted' }, `by ${report.reviewer_name}`) : null)),
    report.files?.length ? h('div', { class: 'actions no-print', style: { marginBottom: '12px' } }, report.files.map((f) => h('button', { class: 'btn sm secondary', onclick: () => openFile(f.id) }, icon('clip'), f.filename))) : null,
    docView(report));
}

// ---------------- payments & wallets ----------------
async function paymentsPage({ query }) {
  const tab = query.get('tab') || 'pending';
  const head = pageHead('Payments to staff wallets', hasRole('super_admin', 'admin', 'finance') ? h('button', { class: 'btn', onclick: () => newPayment() }, '+ New payment') : null);
  const t = tabs([['#/admin/payments', 'Waiting for approval'], ['#/admin/payments?tab=approved', 'Approved'], ['#/admin/payments?tab=rejected', 'Rejected'], ['#/admin/payments?tab=balances', 'Wallet balances']], tab === 'pending' ? '#/admin/payments' : '#/admin/payments?tab=' + tab);
  if (tab === 'balances') {
    const r = await get('/api/admin/wallets');
    return h('div', null, head, t, h('div', { class: 'stat accent', style: { marginBottom: '14px' } }, h('div', { class: 'label' }, 'Total money in staff wallets'), h('div', { class: 'value' }, money(r.total_liability_kobo))),
      table([{ label: 'Staff ID', key: 'staff_no' }, { label: 'Name', key: 'full_name' }, { label: 'Balance', right: true, render: (x) => money(x.balance_kobo) }], r.items, { onRow: (x) => ledgerModal(x) }));
  }
  const r = await get('/api/admin/payments?status=' + tab);
  const canApprove = r.can_approve;
  const need = r.needed || 1;
  return h('div', null, head, t,
    tab === 'pending' ? h('div', { class: 'alert info' }, `Each payment needs ${need === 1 ? 'one approval' : need + ' approvals from different people'}. The person who enters a payment cannot approve it. Approving asks for your password again.${hasRole('super_admin') ? ' You can change who approves in System settings.' : ''}`) : null,
    table([
      { label: 'Staff', render: (p) => h('div', null, h('strong', null, p.full_name), h('div', { class: 'small muted' }, p.staff_no)) },
      { label: 'Type', render: (p) => cap(p.category) },
      { label: 'Period', key: 'period' },
      { label: 'Amount', right: true, render: (p) => h('div', null, h('strong', null, money(p.amount_kobo)), p.fx_currency ? h('div', { class: 'small muted' }, `${fmt(p.fx_amount, p.fx_currency)} at ${naira(p.fx_rate * 100)}`) : null) },
      { label: 'Note', render: (p) => p.note || '—' },
      { label: 'Entered by', render: (p) => h('div', null, p.created_by_name, h('div', { class: 'small muted' }, fmtDate(p.created_at, true))) },
      tab === 'pending' && need > 1 ? { label: 'Approvals', render: (p) => `${p.approvals.length} of ${need}` } : null,
      tab === 'pending' ? { label: '', render: (p) => canApprove && p.staff_id !== me().id && (p.created_by !== me().id || hasRole('super_admin')) ? h('div', { class: 'actions' },
        p.approvals.includes(me().id) ? h('span', { class: 'small muted' }, 'Approved by you') : h('button', { class: 'btn sm success', onclick: async () => { const x = await act(() => post(`/api/admin/payments/${p.id}/decide`, { approve: true })); if (x) { toast(x.status === 'approved' ? 'Approved — money added to wallet.' : `Approval ${x.approvals} of ${x.needed} recorded. Another approver is needed.`, 'success'); rerender(); } } }, 'Approve'),
        h('button', { class: 'btn sm secondary', onclick: async () => { const n = prompt('Reason for rejecting (optional):') ?? null; if (n === null) return; if (await act(() => post(`/api/admin/payments/${p.id}/decide`, { approve: false, note: n }), 'Payment rejected.')) rerender(); } }, 'Reject'))
        : h('span', { class: 'small muted' }, p.created_by === me().id ? 'Needs another approver' : '') } : { label: 'Decided by', render: (p) => `${p.approved_by_name || '—'} · ${fmtDate(p.decided_at)}` },
    ].filter(Boolean), r.items, { empty: tab === 'pending' ? 'No payments waiting.' : 'Nothing here.' }));
}

async function newPayment() {
  const [dir, d] = await Promise.all([directory(), depts()]);
  const cat = h('select', null, [['salary', 'Salary'], ['bonus', 'Bonus'], ['commission', 'Commission'], ['allowance', 'Allowance'], ['refund', 'Refund / reimbursement'], ['other', 'Other']].map(([v, l]) => h('option', { value: v }, l)));
  const period = h('input', { placeholder: 'e.g. December 2026', value: new Date().toLocaleString('en-GB', { month: 'long', year: 'numeric' }) });
  const note = h('input', { placeholder: 'Optional note shown to staff' });
  const curList = availableCurrencies();
  const cur = h('select', null, curList.map((c) => h('option', { value: c }, `${c} · ${currencyName(c)}`)));
  const amtHead = h('th', null, 'Amount (₦)');
  const totalLine = h('div', { class: 'small muted pay-total' });
  const rows = h('tbody');
  const items = () => [...rows.children].map((tr) => ({ staff_id: tr.querySelector('select').value, amount: tr.querySelector('input').value })).filter((i) => i.staff_id && i.amount);
  const sumNaira = () => items().reduce((a, i) => a + toNairaKobo(i.amount, cur.value), 0);
  const drawTotal = () => {
    const c = cur.value, n = items().length;
    amtHead.textContent = `Amount (${c === 'NGN' ? '₦' : c})`;
    rows.querySelectorAll('input').forEach((i) => { i.placeholder = `${c === 'NGN' ? '₦' : c} amount`; });
    totalLine.textContent = n ? `Total ${naira(sumNaira())}${c !== 'NGN' ? ` (${fmt(items().reduce((a, i) => a + Number(i.amount), 0), c)} at ${naira(fxState().rates[c] * 100)} per ${c})` : ''} for ${n} staff. Staff are paid in Naira.` : '';
  };
  cur.addEventListener('change', drawTotal);
  rows.addEventListener('input', drawTotal);
  const addRow = (staffId = '', amount = '') => {
    const sel = h('select', null, staffOptions(dir).map(([v, l]) => h('option', { value: v, selected: String(v) === String(staffId) }, l)));
    const amt = h('input', { type: 'number', min: '1', step: '0.01', placeholder: '₦ amount', value: amount });
    const tr = h('tr', null, h('td', null, sel), h('td', { style: { width: '170px' } }, amt), h('td', { style: { width: '40px' } }, h('button', { class: 'btn sm ghost', type: 'button', onclick: () => tr.remove() }, icon('x'))));
    rows.append(tr);
    drawTotal();
  };
  addRow();
  const deptSel = h('select', { style: { width: 'auto' } }, h('option', { value: '' }, 'Add a whole department…'), d.departments.map((x) => h('option', { value: x.name }, x.name)));
  deptSel.addEventListener('change', () => { dir.filter((s) => s.department_name === deptSel.value).forEach((s) => addRow(s.id)); deptSel.value = ''; });
  const m = modal('New payment', h('div', null,
    h('div', { class: 'form-row' }, h('label', { class: 'field' }, h('span', null, 'Type'), cat), h('label', { class: 'field' }, h('span', null, 'Period'), period)),
    h('div', { class: 'form-row' }, h('label', { class: 'field' }, h('span', null, 'Note'), note),
      curList.length > 1 ? h('label', { class: 'field' }, h('span', null, 'Currency of the amounts'), cur) : null),
    h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Staff'), amtHead, h('th', null, ''))), rows)),
    totalLine,
    h('div', { class: 'actions', style: { margin: '10px 0' } }, h('button', { class: 'btn sm secondary', type: 'button', onclick: () => addRow() }, '+ Add staff'), deptSel),
    h('div', { class: 'alert info small' }, 'Payments go to "waiting for approval". A different authorised person (Finance or Super Admin) must approve before the money appears in the wallet.'),
    h('div', { class: 'actions', style: { justifyContent: 'flex-end' } }, h('button', { class: 'btn', onclick: async (e) => {
      const list = items();
      if (!list.length) return toast('Add at least one staff member and amount.', 'error');
      const c = cur.value;
      if (!(await confirmBox('Confirm payments', `Enter ${list.length} ${cat.value} payment(s), total ${naira(sumNaira())}${c !== 'NGN' ? ` (converted from ${c} at today’s rate)` : ''}, for approval?`))) return;
      e.target.disabled = true;
      if (await act(() => post('/api/admin/payments', { category: cat.value, period: period.value, note: note.value, currency: c, items: list }), 'Payments entered and sent for approval.')) { m.close(); go('#/admin/payments'); rerender(); }
      e.target.disabled = false;
    } }, 'Send for approval'))), { wide: true });
}

// ---------------- withdrawals ----------------
function copyBtn(text) {
  return h('button', { class: 'btn sm secondary', type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(String(text)); toast('Copied.', 'success', 1500); } catch { toast('Could not copy on this device.'); } } }, icon('copy'), 'Copy');
}

function withdrawalDetails(w, actions) {
  const line = (label, value, copy = true) => h('div', { class: 'wd-line' }, h('div', null, h('div', { class: 'small muted' }, label), h('strong', null, value || '—')), copy && value ? copyBtn(value) : null);
  const m = modal(`Withdrawal #${w.id}`, h('div', null,
    h('div', { class: 'wd-amount' }, money(w.amount_kobo, { naira: false })),
    h('p', { class: 'small muted', style: { textAlign: 'center', marginTop: 0 } }, `${w.full_name} · ${w.staff_no} · ${fmtDate(w.created_at, true)}`),
    h('div', { class: 'wd-lines' },
      line('Account number', w.bank.account_no),
      line('Account name', w.bank.account_name),
      line('Bank', w.bank.bank_name),
      line('Amount in Naira', (w.amount_kobo / 100).toFixed(2))),
    h('div', { style: { margin: '10px 0' } }, pill(w.status), w.status === 'pending' ? h('span', { class: 'small muted' }, ` ${w.approvals.length} of ${w.needed} approval(s)`) : null),
    h('div', { onclick: () => setTimeout(() => m.close(), 0) }, actions(w))));
}

async function withdrawalsPage({ query }) {
  const tab = query.get('tab') || 'open';
  const tabRow = () => tabs([['#/admin/withdrawals', 'Open'], ['#/admin/withdrawals?tab=paid', 'Paid'], ['#/admin/withdrawals?tab=rejected', 'Rejected']], tab === 'open' ? '#/admin/withdrawals' : '#/admin/withdrawals?tab=' + tab);
  if (tab === 'salary') { location.hash = '#/admin/main'; return h('div'); }
  const r = await get('/api/admin/withdrawals?status=' + tab);
  setTimeout(() => { const w = r.items.find((x) => String(x.id) === query.get('open')); if (w) withdrawalDetails(w, actions); }, 0);
  const paystack = state.me.paystack_enabled;
  const actions = (w) => {
    if (w.staff_id === me().id) return h('span', { class: 'small muted' }, 'Your own request');
    const list = [];
    if (w.status === 'pending') {
      const mine = w.approvals.includes(me().id);
      list.push(h('button', { class: 'btn sm success', disabled: mine, onclick: async () => { const x = await act(() => post(`/api/admin/withdrawals/${w.id}/approve`)); if (x) { toast(x.status === 'approved' ? 'Withdrawal approved.' : `Approval ${x.approvals} of ${x.needed} recorded. Another approver is needed.`, 'success'); rerender(); } } }, mine ? 'Approved by you' : 'Approve'));
    }
    if (w.status === 'approved') {
      if (paystack) list.push(h('button', { class: 'btn sm', onclick: async () => { if (!(await confirmBox('Pay with Paystack', `Send ${naira(w.amount_kobo)} to ${w.bank.account_name} (${w.bank.bank_name} ${w.bank.account_no}) from your Paystack balance?`, { okText: 'Send money' }))) return; const x = await act(() => post(`/api/admin/withdrawals/${w.id}/paystack`)); if (x) { toast(`Paystack transfer ${x.paystack_status}. Ref ${x.reference}`, 'success', 7000); rerender(); } } }, 'Pay with Paystack'));
      list.push(h('button', { class: 'btn sm secondary', onclick: () => { const m = modal('Mark as paid (manual bank transfer)', form([{ name: 'reference', label: 'Bank transfer reference / session ID', required: true }], { submitText: 'Mark as paid', onSubmit: async (v) => { if (await act(() => post(`/api/admin/withdrawals/${w.id}/paid`, v), 'Marked as paid.')) { m.close(); rerender(); } } })); } }, 'Mark paid (manual)'));
    }
    if (w.status === 'processing' && w.method === 'paystack') {
      list.push(h('button', { class: 'btn sm', onclick: async () => {
        const x = await act(() => post(`/api/admin/withdrawals/${w.id}/paystack-check`));
        if (!x) return;
        toast(x.status === 'paid' ? 'Paystack confirms the money was sent. Marked as paid.' : x.status === 'approved' ? 'Paystack says this payment did not go through, so nothing was sent. You can pay by bank and use Mark paid, or try Paystack again.' : x.paystack_status === 'otp' ? 'Paystack is waiting for the OTP code.' : `Paystack is still sending it (${x.paystack_status || 'waiting'}). The portal checks again every 5 minutes.`, x.status === 'approved' ? 'error' : 'success');
        rerender();
      } }, icon('refresh'), 'Check with Paystack'));
    }
    if (w.status === 'processing' && w.method === 'paystack' && /OTP/.test(w.note || '')) {
      list.push(h('button', { class: 'btn sm secondary', onclick: () => {
        const m = modal('Enter Paystack OTP', h('div', null,
          h('p', { class: 'small muted' }, `Paystack sent a code (by SMS or email) to confirm sending ${naira(w.amount_kobo)} to ${w.bank.account_name}. Type it below.`),
          form([{ name: 'otp', label: 'Paystack OTP', required: true, inputmode: 'numeric', autocomplete: 'one-time-code', placeholder: 'e.g. 123456' }], { submitText: 'Confirm payment', onSubmit: async (v) => {
            const x = await act(() => post(`/api/admin/withdrawals/${w.id}/paystack-otp`, v));
            if (x) { m.close(); toast(x.status === 'success' ? 'Paid. The money has been sent.' : 'Code accepted. Paystack is sending the money.', 'success'); rerender(); }
          } })));
      } }, icon('key'), 'Enter Paystack OTP'));
      list.push(h('button', { class: 'btn sm ghost', onclick: async () => { if (await act(() => post(`/api/admin/withdrawals/${w.id}/paystack-otp/resend`), 'A new code is on its way from Paystack.')) {} } }, 'Resend OTP'));
    }
    if (['pending', 'approved'].includes(w.status)) list.push(h('button', { class: 'btn sm ghost', onclick: () => { const m = modal('Reject withdrawal', form([{ name: 'note', label: 'Reason (shown to staff)', type: 'textarea', required: true }], { submitText: 'Reject and return money', onSubmit: async (v) => { if (await act(() => post(`/api/admin/withdrawals/${w.id}/reject`, v), 'Rejected. Money returned to wallet.')) { m.close(); rerender(); } } })); } }, 'Reject'));
    return h('div', { class: 'actions' }, list);
  };
  const runPayday = hasRole('super_admin', 'finance') ? h('button', { class: 'btn secondary', onclick: async () => {
    if (!(await confirmBox('Run payday now', 'Move what is left of every fixed salary from the Main account to the Wallet now? This normally happens automatically on payday. Performance pay is not moved; do that from Main accounts once it reaches the minimum.'))) return;
    const x = await act(() => post('/api/admin/payday/run'));
    if (x) { toast(`${x.released.length} salary(ies) moved to Wallets.`, 'success'); rerender(); }
  } }, icon('bank'), 'Run payday now') : null;
  return h('div', null, pageHead('Withdrawals', runPayday),
    tabRow(),
    tab === 'open' ? h('div', { class: 'alert info' }, `${r.owner_only ? 'Only the Super Admin approves withdrawals.' : r.normal_needed === r.big_needed ? `Each withdrawal needs ${r.normal_needed === 1 ? 'one approval' : r.normal_needed + ' approvals from different people'}.` : `Withdrawals need ${r.normal_needed} approval(s); ${naira(r.dual_approval_kobo)} or more need ${r.big_needed} from different people.`} ${paystack ? 'Paystack is connected.' : 'Paystack is not connected — pay by bank transfer and mark as paid.'}`) : null,
    table([
      { label: 'Staff', render: (w) => h('div', null, h('strong', null, w.full_name), h('div', { class: 'small muted' }, w.staff_no)) },
      { label: 'Amount', right: true, render: (w) => h('strong', null, money(w.amount_kobo)) },
      { label: 'Bank', render: (w) => h('div', { class: 'small' }, w.bank.bank_name, h('br'), `${w.bank.account_no} · ${w.bank.account_name}`) },
      { label: 'Requested', render: (w) => fmtDate(w.created_at, true), nowrap: true },
      { label: 'Status', render: (w) => h('div', null, pill(w.status), w.status === 'pending' ? h('div', { class: 'small muted' }, `${w.approvals.length} of ${w.needed} approval(s)`) : null, w.paid_ref ? h('div', { class: 'small muted' }, 'Ref ' + w.paid_ref) : null, w.status === 'processing' && w.method === 'paystack' ? h('div', { class: 'small', style: { color: 'var(--orange)' } }, /OTP/.test(w.note || '') ? 'Waiting for the Paystack OTP' : 'Sending with Paystack. The portal checks every 5 minutes.') : w.note ? h('div', { class: 'small muted' }, w.note) : null) },
      tab === 'open' ? { label: '', render: (w) => h('div', { onclick: (e) => e.stopPropagation() }, actions(w)) } : { label: 'By', render: (w) => w.decided_by_name || '—' },
    ], r.items, { empty: 'Nothing here.', onRow: (w) => withdrawalDetails(w, actions) }));
}

// ---------------- discipline ----------------
async function disciplinePage({ query }) {
  const tab = query.get('tab') || 'strikes';
  const t = tabs([['#/admin/discipline', 'Strikes'], ['#/admin/discipline?tab=appeals', 'Appeals'], ['#/admin/discipline?tab=cases', '3-strike cases'], ['#/admin/discipline?tab=letters', 'Letters'], ['#/admin/discipline?tab=rules', 'Rulebook']], tab === 'strikes' ? '#/admin/discipline' : '#/admin/discipline?tab=' + tab);
  const dir = await directory();
  const head = pageHead('Discipline',
    h('button', { class: 'btn danger', onclick: () => pickStaff('Issue strike to…', strikeModal, dir) }, 'Issue strike'),
    h('button', { class: 'btn secondary', onclick: () => letterModal(dir) }, 'Write letter'));
  const decideCase = hasRole('super_admin', 'admin');
  if (tab === 'strikes' || tab === 'appeals') {
    const r = await get('/api/admin/strikes' + (tab === 'appeals' ? '?status=appealed' : ''));
    return h('div', null, head, t, table([
      { label: 'Staff', render: (k) => h('div', null, h('strong', null, k.full_name), h('div', { class: 'small muted' }, k.staff_no)) },
      { label: 'Rule', key: 'rule_text' },
      { label: 'Details', render: (k) => h('div', null, k.details, k.appeal_text ? h('div', { class: 'alert info small', style: { margin: '6px 0 0' } }, h('strong', null, 'Appeal: '), k.appeal_text) : null, k.evidence_file_id ? h('a', { href: '#', onclick: (e) => { e.preventDefault(); openFile(k.evidence_file_id); } }, icon('clip'), 'Evidence') : null) },
      { label: 'Issued', render: (k) => h('div', { class: 'small' }, fmtDate(k.created_at), h('br'), k.issued_by_name) },
      { label: 'Status', render: (k) => pill(k.status) },
      { label: '', render: (k) => decideCase ? h('div', { class: 'actions' },
        k.status === 'appealed' ? [
          h('button', { class: 'btn sm success', onclick: () => appealDecision(k, false) }, 'Accept appeal'),
          h('button', { class: 'btn sm secondary', onclick: () => appealDecision(k, true) }, 'Keep strike')] : null,
        ['active'].includes(k.status) ? h('button', { class: 'btn sm ghost', onclick: () => { const m = modal('Cancel strike', form([{ name: 'note', label: 'Reason', type: 'textarea', required: true }], { submitText: 'Cancel strike', onSubmit: async (v) => { if (await act(() => post(`/api/admin/strikes/${k.id}/cancel`, v), 'Strike cancelled.')) { m.close(); rerender(); } } })); } }, 'Cancel') : null) : null },
    ], r.items, { empty: tab === 'appeals' ? 'No appeals waiting.' : 'No strikes issued yet.' }));
  }
  if (tab === 'cases') {
    const r = await get('/api/admin/cases');
    return h('div', null, head, t,
      h('div', { class: 'alert warn' }, 'When staff reach 3 active strikes, their account is restricted and a case opens here. Management decides the outcome.'),
      table([
        { label: 'Staff', render: (c) => h('div', null, h('strong', null, c.full_name), h('div', { class: 'small muted' }, c.staff_no)) },
        { label: 'Opened', render: (c) => fmtDate(c.created_at) },
        { label: 'Strikes', key: 'active_strikes' },
        { label: 'Notes', render: (c) => h('div', { style: { whiteSpace: 'pre-wrap' }, class: 'small' }, c.notes) },
        { label: 'Status', render: (c) => h('div', null, pill(c.status), c.outcome ? h('div', { class: 'small muted' }, cap(c.outcome)) : null) },
        { label: '', render: (c) => c.status === 'open' && decideCase ? h('button', { class: 'btn sm', onclick: () => {
          const m = modal(`Decide case — ${c.full_name}`, form([
            { name: 'outcome', label: 'Decision', type: 'select', options: [['reinstated', 'Reinstate (account active, strikes cleared)'], ['deduction', 'Deduction / penalty, then reinstate'], ['suspended', 'Suspend (no portal access)'], ['terminated', 'Terminate employment (exit)'], ['other', 'Other (reinstate with note)']] },
            { name: 'notes', label: 'Decision notes (kept on record)', type: 'textarea', rows: 5, required: true },
          ], { submitText: 'Save decision', onSubmit: async (v) => { if (await act(() => post(`/api/admin/cases/${c.id}/close`, v), 'Case closed.')) { m.close(); rerender(); } } }));
        } }, 'Decide') : null },
      ], r.items, { empty: 'No cases.' }));
  }
  if (tab === 'letters') {
    const r = await get('/api/admin/letters');
    return h('div', null, head, t, table([
      { label: 'Staff', key: 'full_name' }, { label: 'Type', render: (l) => cap(l.kind) }, { label: 'Subject', key: 'subject' },
      { label: 'Issued', render: (l) => `${fmtDate(l.created_at)} · ${l.issued_by_name}` },
      { label: 'Response', render: (l) => (l.acknowledged_at ? h('div', { class: 'small' }, l.response || 'Acknowledged') : pill('pending', 'Waiting')) },
    ], r.items, { empty: 'No letters yet.' }));
  }
  const r = await get('/api/rules');
  const editRule = (x = {}) => { const m = modal(x.id ? 'Edit rule' : 'New rule', form([
    { type: 'row', fields: [{ name: 'code', label: 'Code', value: x.code || 'R' + String(r.items.length + 1).padStart(2, '0'), required: true }, { name: 'category', label: 'Category', value: x.category || 'Conduct' }] },
    { name: 'title', label: 'Title', value: x.title, required: true },
    { name: 'description', label: 'Rule (clear and specific)', type: 'textarea', rows: 4, value: x.description, required: true },
    { name: 'active', label: 'Active', type: 'checkbox', value: x.active !== 0 },
  ], { onSubmit: async (v) => { if (await act(() => post('/api/admin/rules', { ...v, id: x.id }), 'Rule saved.')) { m.close(); rerender(); } } })); };
  return h('div', null, head, t, h('div', { class: 'actions', style: { marginBottom: '12px' } }, h('button', { class: 'btn', onclick: () => editRule() }, '+ Add rule')),
    table([{ label: 'Code', key: 'code' }, { label: 'Category', key: 'category' }, { label: 'Rule', render: (x) => h('div', null, h('strong', null, x.title), h('div', { class: 'small muted' }, x.description)) }, { label: '', render: (x) => (x.active ? pill('active') : pill('cancelled', 'Inactive')) }], r.items, { onRow: editRule }));
}

function pickStaff(title, fn, dir) {
  const sel = h('select', null, staffOptions(dir).map(([v, l]) => h('option', { value: v }, l)));
  const m = modal(title, h('div', null, sel, h('div', { class: 'actions', style: { justifyContent: 'flex-end', marginTop: '12px' } }, h('button', { class: 'btn', onclick: () => { const s = dir.find((x) => String(x.id) === sel.value); if (s) { m.close(); fn(s); } } }, 'Continue'))));
}

function appealDecision(k, uphold) {
  const m = modal(uphold ? 'Keep strike (reject appeal)' : 'Accept appeal (remove strike)', form([{ name: 'note', label: 'Decision note for the staff member', type: 'textarea', required: true }],
    { submitText: 'Save decision', onSubmit: async (v) => { if (await act(() => post(`/api/admin/strikes/${k.id}/appeal`, { uphold, note: v.note }), 'Decision saved.')) { m.close(); rerender(); } } }));
}

function letterModal(dir) {
  const TPL = {
    query: 'You are hereby requested to explain in writing, within 48 hours, why disciplinary action should not be taken against you for the following:\n\n[describe the issue]\n\nYour reply should be submitted through the Staff Portal.',
    warning: 'This letter serves as a formal warning regarding:\n\n[describe the issue]\n\nYou are expected to improve immediately. Further breaches may lead to more serious disciplinary action.',
    final_warning: 'This is a FINAL WARNING regarding:\n\n[describe the issue]\n\nAny further breach of company rules may lead to suspension or termination of your employment.',
    suspension: 'Following [describe the issue], you are suspended from duty from [start date] to [end date]. During this period you must not carry out company duties.',
    commendation: 'Management wishes to commend you for [describe the achievement]. Thank you for your excellent work and commitment to RichNation Global Limited.',
    other: '',
  };
  let f;
  const m = modal('Write official letter', f = form([
    { name: 'staff_id', label: 'To', type: 'select', required: true, options: staffOptions(dir) },
    { name: 'kind', label: 'Letter type', type: 'select', options: [['query', 'Query'], ['warning', 'Warning'], ['final_warning', 'Final warning'], ['suspension', 'Suspension'], ['commendation', 'Commendation'], ['other', 'Other']] },
    { name: 'subject', label: 'Subject', required: true },
    { name: 'body', label: 'Letter', type: 'textarea', rows: 10, required: true, value: TPL.query },
  ], { submitText: 'Send letter', onSubmit: async (v) => { if (await act(() => post('/api/admin/letters', v), 'Letter sent.')) { m.close(); rerender(); } } }), { wide: true });
  f.querySelector('[name=kind]').addEventListener('change', (e) => { f.querySelector('[name=body]').value = TPL[e.target.value]; });
}

// ---------------- leave ----------------
async function leaveAdmin({ query }) {
  const tab = query.get('tab') || 'open';
  if (tab === 'calendar') {
    const month = query.get('month') || todayLagos().slice(0, 7);
    const r = await get('/api/admin/leave/calendar?month=' + month);
    return h('div', null, pageHead('Leave requests'), leaveTabs(tab),
      h('input', { type: 'month', value: month, style: { width: 'auto', marginBottom: '12px' }, onchange: (e) => go('#/admin/leave?tab=calendar&month=' + e.target.value) }),
      table([{ label: 'Staff', key: 'full_name' }, { label: 'Type', render: (l) => cap(l.type) }, { label: 'From', render: (l) => fmtDate(l.start_date) }, { label: 'To', render: (l) => fmtDate(l.end_date) }], r.items, { empty: 'Nobody is on approved leave this month.' }));
  }
  const r = await get('/api/admin/leave?status=' + tab);
  const sup = me().role === 'supervisor';
  return h('div', null, pageHead('Leave requests'), leaveTabs(tab),
    table([
      { label: 'Staff', render: (l) => h('div', null, h('strong', null, l.full_name), h('div', { class: 'small muted' }, l.department_name || '')) },
      { label: 'Type', render: (l) => cap(l.type) },
      { label: 'Dates', render: (l) => h('div', { class: 'nowrap' }, `${fmtDate(l.start_date)} – ${fmtDate(l.end_date)}`, h('div', { class: 'small muted' }, `${l.days} working day(s)`)) },
      { label: 'Reason', render: (l) => h('div', null, l.reason, l.cover_name ? h('div', { class: 'small muted' }, 'Cover: ' + l.cover_name) : null, l.file_id ? h('a', { href: '#', onclick: (e) => { e.preventDefault(); openFile(l.file_id); } }, icon('clip'), 'Attachment') : null, l.supervisor_note ? h('div', { class: 'small muted' }, 'Supervisor: ' + l.supervisor_note) : null) },
      { label: 'Status', render: (l) => pill(l.status) },
      tab === 'open' ? { label: '', render: (l) => l.staff_id === me().id ? null : h('div', { class: 'actions' },
        sup ? (l.status === 'pending' ? h('button', { class: 'btn sm', onclick: () => leaveDecision(l, 'recommend') }, 'Recommend') : null)
          : [h('button', { class: 'btn sm success', onclick: () => leaveDecision(l, 'approve') }, 'Approve'), h('button', { class: 'btn sm secondary', onclick: () => leaveDecision(l, 'reject') }, 'Reject')]) } : { label: 'Note', key: 'decision_note' },
    ], r.items, { empty: 'Nothing here.' }));
}
const leaveTabs = (t) => tabs([['#/admin/leave', 'Waiting'], ['#/admin/leave?tab=approved', 'Approved'], ['#/admin/leave?tab=rejected', 'Rejected'], ['#/admin/leave?tab=calendar', 'Calendar']], t === 'open' ? '#/admin/leave' : '#/admin/leave?tab=' + t);
function leaveDecision(l, decision) {
  const m = modal(`${cap(decision)} leave — ${l.full_name}`, form([{ name: 'note', label: decision === 'reject' ? 'Reason (required)' : 'Note (optional)', type: 'textarea', required: decision === 'reject' }],
    { submitText: cap(decision), onSubmit: async (v) => { if (await act(() => post(`/api/admin/leave/${l.id}/decide`, { decision, note: v.note }), 'Saved.')) { m.close(); rerender(); } } }));
}

// ---------------- attendance, tasks, performance, appraisals ----------------
async function attendanceAdmin({ query }) {
  const date = query.get('date') || todayLagos();
  const r = await get('/api/admin/attendance?date=' + date);
  const inn = r.items.filter((x) => x.clock_in);
  const away = inn.filter((x) => x.clock_in_at_office === 0).length, noLoc = inn.filter((x) => x.clock_in_loc_error).length;
  const editor = ['super_admin', 'admin', 'hr'].includes(me().role);
  return h('div', null, pageHead('Attendance', h('input', { type: 'date', value: date, style: { width: 'auto' }, onchange: (e) => go('#/admin/attendance?date=' + e.target.value) })),
    officeCard(r.office, editor),
    h('p', { class: 'muted' }, `${inn.length} of ${r.items.length} staff clocked in.`, r.office.on && inn.length ? ` ${inn.length - away - noLoc} at the office, ${away} away${noLoc ? `, ${noLoc} without location` : ''}.` : ''),
    table([{ label: 'Staff ID', key: 'staff_no' }, { label: 'Name', key: 'full_name' },
      { label: 'In', render: (a) => (a.clock_in ? h('div', null, a.clock_in, placeChip(a, 'in')) : '—') },
      { label: 'Out', render: (a) => (a.clock_out ? h('div', null, a.clock_out, placeChip(a, 'out')) : '—') },
      { label: '', render: (a) => (!a.clock_in ? pill('draft', 'Not in') : a.late ? pill('rejected', 'Late') : pill('approved', 'On time')) }], r.items));
}

// Office location: where "At office" is measured from, and how far counts as at the office.
function officeCard(o, editor) {
  const status = o.on ? `On: staff within ${distText(o.radius_m)} of ${o.name} show as “At office”.` : o.ready ? 'Off: clock-in does not check the location.' : 'Not set yet.';
  if (!editor) return h('div', { class: 'card office-card' }, h('h3', null, icon('pin'), ' Office location'), h('p', { class: 'muted' }, status));
  return h('div', { class: 'card office-card' },
    h('div', { class: 'office-head' }, h('h3', null, icon('pin'), ' Office location'), h('span', { class: 'pill ' + (o.on ? 'approved' : 'draft') }, o.on ? 'Check on' : 'Check off')),
    h('p', { class: 'muted small' }, status, ' The location is checked only when someone presses Clock in or Clock out. It is never tracked, and only the distance from the office is kept.'),
    h('button', { class: 'btn secondary', onclick: () => officeModal(o) }, icon('pencil'), o.ready ? 'Change office location' : 'Set office location'));
}

function officeModal(o) {
  let lat = o.lat, lng = o.lng;
  const where = h('p', { class: 'small' });
  const showWhere = () => mount(where, lat != null
    ? [`Office point: ${lat.toFixed(5)}, ${lng.toFixed(5)} · `, h('a', { href: `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=18/${lat}/${lng}`, target: '_blank', rel: 'noopener noreferrer' }, 'check it on the map')]
    : h('span', { class: 'muted' }, 'No office point yet. Stand inside the office and press the button below.'));
  showWhere();
  const here = h('button', { type: 'button', class: 'btn secondary', onclick: () => {
    if (!navigator.geolocation) return toast('This device cannot share its location.', 'error');
    here.disabled = true; here.textContent = 'Finding your location…';
    navigator.geolocation.getCurrentPosition((p) => {
      lat = Math.round(p.coords.latitude * 1e6) / 1e6; lng = Math.round(p.coords.longitude * 1e6) / 1e6;
      here.disabled = false; here.textContent = 'Use my current location';
      showWhere(); toast(`Location found (within about ${Math.round(p.coords.accuracy)} m). Press Save to keep it.`, 'success');
    }, (e) => { here.disabled = false; here.textContent = 'Use my current location'; toast(e.code === 1 ? 'Location permission was not given. Allow location for this site in your phone or browser settings.' : 'Could not find your location. Try again near a window.', 'error'); },
    { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
  } }, 'Use my current location');
  const f = form([
    { name: 'name', label: 'Office name', value: o.name === 'the office' ? '' : o.name, placeholder: 'For example: RichNation office, Lekki' },
    { name: 'radius_m', label: 'Counts as “At office” within (metres)', type: 'number', min: 30, maxv: 5000, value: o.radius_m || 150, help: 'About 150 m covers a building and its car park. Phone locations can be off by 20–50 m indoors.' },
    { name: 'on', label: 'Check the location when staff clock in and out', type: 'checkbox', value: o.on },
  ], { submitText: 'Save office location', onSubmit: async (v) => {
    if (await act(() => put('/api/admin/office', { ...v, lat, lng }))) { m.close(); toast('Office location saved.', 'success'); rerender(); }
  } });
  const m = modal('Office location', h('div', null, where, h('div', { class: 'actions', style: { marginBottom: '12px' } }, here), f));
}

async function tasksAdmin() {
  const [r, dir] = await Promise.all([get('/api/admin/tasks'), directory()]);
  const add = () => { const m = modal('Assign task', form([
    { name: 'assigned_to', label: 'Assign to', type: 'select', required: true, options: staffOptions(dir.filter((s) => s.id !== me().id)) },
    { name: 'title', label: 'Task', required: true },
    { name: 'description', label: 'Details', type: 'textarea', rows: 3 },
    { type: 'row', fields: [{ name: 'due_date', label: 'Due date', type: 'date' }, { name: 'priority', label: 'Priority', type: 'select', options: [['normal', 'Normal'], ['low', 'Low'], ['high', 'High'], ['urgent', 'Urgent']] }] },
    hasRole('super_admin', 'admin', 'finance') ? { name: 'reward', label: 'Pay when approved (₦, optional)', type: 'number', help: 'Added to their wallet when you approve the finished task, after the usual payment approval.' } : null,
  ].filter(Boolean), { submitText: 'Assign', onSubmit: async (v) => { if (await act(() => post('/api/admin/tasks', { ...v, due_date: v.due_date || null, reward: v.reward || null }), 'Task assigned.')) { m.close(); rerender(); } } })); };
  const approveTask = async (t) => {
    let reward = t.reward_kobo ? t.reward_kobo / 100 : '';
    if (hasRole('super_admin', 'admin', 'finance')) {
      const v = prompt(`Approve “${t.title}”. Amount to pay into ${t.assignee_name}’s wallet in ₦ (leave empty for none):`, reward);
      if (v === null) return;
      reward = v.trim();
    }
    const x = await act(() => post(`/api/tasks/${t.id}/status`, { status: 'approved', ...(hasRole('super_admin', 'admin', 'finance') ? { reward: reward || null } : {}) }));
    if (x) { toast(x.payment_id ? 'Task approved. The payment is waiting for approval.' : 'Task approved.', 'success'); rerender(); }
  };
  return h('div', null, pageHead('Team tasks', h('button', { class: 'btn', onclick: add }, '+ Assign task')),
    table([{ label: 'Task', key: 'title' }, { label: 'Assigned to', key: 'assignee_name' }, { label: 'Due', render: (t) => fmtDate(t.due_date) }, { label: 'Priority', render: (t) => cap(t.priority) }, { label: 'Pay', right: true, render: (t) => (t.reward_kobo ? naira(t.reward_kobo) : '—') }, { label: 'Status', render: (t) => pill(t.status) },
      { label: '', render: (t) => t.status === 'done' && t.assigned_to !== me().id ? h('button', { class: 'btn sm success', onclick: () => approveTask(t) }, 'Approve') : null }], r.items, { empty: 'No tasks yet.' }));
}

async function performanceAdmin({ query }) {
  const month = query.get('month') || todayLagos().slice(0, 7);
  const r = await get('/api/admin/performance?month=' + month);
  return h('div', null, pageHead('Team performance', h('input', { type: 'month', value: month, style: { width: 'auto' }, onchange: (e) => go('#/admin/performance?month=' + e.target.value) })),
    r.items[0] ? h('div', { class: 'stat accent', style: { marginBottom: '14px' } }, h('div', { class: 'label' }, icon('trophy'), 'Top performer (Staff of the Month candidate)'), h('div', { class: 'value' }, r.items[0].full_name), h('div', { class: 'sub' }, `${r.items[0].score}/100 · ${r.items[0].grade}`)) : null,
    table([{ label: '#', render: (x) => r.items.indexOf(x) + 1 }, { label: 'Staff', render: (x) => `${x.full_name} (${x.staff_no})` }, { label: 'Score', render: (x) => h('strong', null, x.score) },
      { label: 'Grade', render: (x) => pill(x.score >= 75 ? 'approved' : x.score >= 60 ? 'in_progress' : x.score >= 40 ? 'pending' : 'rejected', x.grade) }, { label: 'Bonus level', render: (x) => (x.bonus_multiplier ? x.bonus_multiplier + '×' : '—') }], r.items),
    h('p', { class: 'small muted', style: { marginTop: '10px' } }, 'Use the bonus level as a guide when entering bonus payments (Payments › New payment › Bonus).'));
}

async function appraisalsAdmin() {
  const r = await get('/api/admin/appraisals');
  return h('div', null, pageHead('Appraisals'),
    table([{ label: 'Staff', key: 'full_name' }, { label: 'Period', key: 'period' }, { label: 'Self rating', render: (a) => (a.self_rating ? stars(a.self_rating) : '—') }, { label: 'Status', render: (a) => pill(a.status) },
      { label: '', render: (a) => a.status === 'submitted' && a.staff_id !== me().id ? h('button', { class: 'btn sm', onclick: () => {
        const rating = starInput(0);
        const m = modal(`Appraisal — ${a.full_name} (${a.period})`, h('div', null,
          h('h3', null, 'Self review'), h('p', { style: { whiteSpace: 'pre-wrap' } }, a.self_review),
          form([{ name: 'manager_review', label: 'Your review (strengths, areas to improve, goals)', type: 'textarea', rows: 6, required: true }],
            { submitText: 'Complete appraisal', extra: h('label', { class: 'field' }, h('span', null, 'Overall rating'), rating),
              onSubmit: async (v) => { if (!rating.getValue()) return toast('Choose a rating.', 'error'); if (await act(() => post('/api/admin/appraisals/' + a.id, { ...v, manager_rating: rating.getValue() }), 'Appraisal completed.')) { m.close(); rerender(); } } })), { wide: true });
      } }, 'Review') : null }], r.items, { empty: 'No appraisals submitted yet.' }));
}

// ---------------- announcements, policy, departments ----------------
async function announceAdmin() {
  const [r, d, cfg] = await Promise.all([get('/api/announcements'), depts(), get('/api/push/config')]);
  const f = form([
    { name: 'title', label: 'Title', required: true },
    { name: 'department_id', label: 'Send to', type: 'select', options: [['', 'Everyone'], ...d.departments.map((x) => [x.id, x.name + ' only'])] },
    { name: 'body', label: 'Message', type: 'textarea', rows: 7, required: true },
    { name: 'send_email', label: cfg.email_enabled ? 'Also send it by email (branded email to each person’s registered address)' : 'Also send by email (email is not set up yet)', type: 'checkbox', value: cfg.email_enabled },
  ], { submitText: 'Publish announcement', onSubmit: async (v, form2) => {
    if (await act(() => post('/api/admin/announcements', { ...v, send_email: cfg.email_enabled && v.send_email, department_id: v.department_id || null }), v.send_email && cfg.email_enabled ? 'Announcement published and emailed.' : 'Announcement published.')) { form2.reset(); rerender(); }
  } });
  if (!cfg.email_enabled) f.querySelector('[name=send_email]').disabled = true;
  const panel = suggestPanel('announcement', {
    getDraft: () => ({ title: f.querySelector('[name=title]').value, body: f.querySelector('[name=body]').value }),
    apply: (i) => { if (i.title) f.querySelector('[name=title]').value = i.title; if (i.body) f.querySelector('[name=body]').value = i.body; },
  });
  return h('div', null, pageHead('Announcements', h('a', { class: 'btn secondary', href: '#/admin/messages/new' }, icon('send'), 'Send a message or instruction')),
    h('div', { class: 'compose-grid' }, h('div', { class: 'card' }, h('h3', null, 'New announcement'), h('p', { class: 'small muted' }, 'Everyone gets a phone notification. Announcements appear on the Announcements page.'), f), panel),
    table([{ label: 'Title', key: 'title' }, { label: 'To', render: (a) => a.department_name || 'Everyone' }, { label: 'Posted', render: (a) => fmtDate(a.created_at, true) }, { label: 'Read by', render: (a) => `${a.read_count ?? 0} staff` }], r.items));
}

async function policyAdmin({ query }) {
  const tab = query.get('tab') || 'edit';
  const t = tabs([['#/admin/policy', 'Edit & publish'], ['#/admin/policy?tab=acceptance', 'Who has accepted']], tab === 'edit' ? '#/admin/policy' : '#/admin/policy?tab=acceptance');
  if (tab === 'acceptance') {
    const r = await get('/api/admin/policy/acceptance');
    const done = r.items.filter((x) => x.accepted_at).length;
    return h('div', null, pageHead('Company policy'), t, h('p', null, `Version ${r.version}: ${done} of ${r.items.length} staff have accepted.`),
      table([{ label: 'Staff ID', key: 'staff_no' }, { label: 'Name', key: 'full_name' }, { label: 'Accepted', render: (x) => (x.accepted_at ? pill('approved', fmtDate(x.accepted_at, true)) : pill('pending', 'Not yet')) }], r.items));
  }
  const { policy } = await get('/api/policy');
  const title = h('input', { value: policy.title });
  const note = h('input', { placeholder: 'What changed? (shown to staff)' });
  const editor = createEditor(policy.content_html);
  return h('div', null, pageHead('Company policy', h('button', { class: 'btn', onclick: async () => {
    if (!(await confirmBox('Publish new version?', `This becomes version ${policy.version + 1}. Every staff member must read and accept it before continuing to use the portal.`, { okText: 'Publish' }))) return;
    if (await act(() => post('/api/admin/policy', { title: title.value, content_html: editor.getHtml(), change_note: note.value }), 'New policy version published.')) rerender();
  } }, 'Publish new version')), t,
    h('div', { class: 'card' }, h('div', { class: 'form-row' }, h('label', { class: 'field' }, h('span', null, 'Title'), title), h('label', { class: 'field' }, h('span', null, 'Change note'), note)),
      h('p', { class: 'small muted', style: { margin: 0 } }, `Current version ${policy.version}, published ${fmtDate(policy.published_at)}.`)),
    editor.el);
}

async function departmentsAdmin() {
  cache.depts = null;
  const d = await depts();
  const editDept = (x = {}) => { const m = modal(x.id ? 'Rename department' : 'New department', form([{ name: 'name', label: 'Department name', value: x.name, required: true }], { onSubmit: async (v) => { if (await act(() => post('/api/admin/departments', { ...v, id: x.id }), 'Saved.')) { m.close(); rerender(); } } })); };
  const editPos = (x = {}) => { const m = modal(x.id ? 'Edit position' : 'New position', form([
    { name: 'title', label: 'Position title', value: x.title, required: true },
    { name: 'department_id', label: 'Department', type: 'select', value: x.department_id, options: d.departments.map((y) => [y.id, y.name]) },
    { name: 'job_description', label: 'Job description (duties, targets, reporting line)', type: 'textarea', rows: 8, value: x.job_description },
  ], { onSubmit: async (v) => { if (await act(() => post('/api/admin/positions', { ...v, id: x.id }), 'Saved.')) { cache.depts = null; m.close(); rerender(); } } }), { wide: true });
    attachJobHelper(m.box.querySelector('[name=title]'), m.box.querySelector('[name=job_description]'));
    if (x.id) m.box.querySelector('form').append(h('button', { type: 'button', class: 'btn ghost danger', style: { marginTop: '10px' }, onclick: async () => {
      if (!(await confirmBox('Delete this position?', `“${x.title}” will be removed from the list. Staff who hold it keep their job title and job description.`, { okText: 'Delete', danger: true }))) return;
      if (await act(() => del('/api/admin/positions/' + x.id), 'Position deleted.')) { cache.depts = null; m.close(); rerender(); }
    } }, icon('trash'), 'Delete position')); };
  return h('div', null, pageHead('Departments & job descriptions', h('button', { class: 'btn secondary', onclick: () => editDept() }, '+ Department'), h('button', { class: 'btn', onclick: () => editPos() }, '+ Position')),
    d.departments.map((dep) => h('div', { class: 'card' },
      h('div', { class: 'card-head' }, h('h3', null, `${dep.name} `, h('span', { class: 'muted small' }, `(${dep.staff_count} staff)`)), h('div', { class: 'actions' }, h('button', { class: 'btn sm ghost', onclick: () => editDept(dep) }, icon('pencil'), 'Rename'),
        h('button', { class: 'btn sm ghost danger', onclick: async () => {
          if (!(await confirmBox(`Delete ${dep.name}?`, dep.staff_count ? `${dep.name} has ${dep.staff_count} staff. Move them to another department first (open each person and change their department).` : `The department and its saved positions will be deleted. Past reports and messages are kept.`, { okText: 'Delete', danger: true }))) return;
          if (await act(() => del('/api/admin/departments/' + dep.id), 'Department deleted.')) { cache.depts = null; rerender(); }
        } }, icon('trash'), 'Delete'))),
      h('ul', { class: 'list' }, d.positions.filter((p) => p.department_id === dep.id).map((p) => h('li', { style: { cursor: 'pointer' }, onclick: () => editPos(p) },
        h('span', null, h('strong', null, p.title), h('div', { class: 'small muted' }, (p.job_description || '').slice(0, 140))), icon('pencil'))))
    )));
}

// ---------------- tickets, suggestions, feedback, audit, settings ----------------
async function ticketsAdmin({ params }) {
  if (params.id) return ticketPage(params.id, '#/admin/tickets');
  const r = await get('/api/tickets?all=1');
  return h('div', null, pageHead('Support tickets'),
    table([{ label: '#', key: 'id' }, { label: 'From', key: 'full_name' }, { label: 'Category', key: 'category' }, { label: 'Subject', key: 'subject' }, { label: 'Replies', key: 'replies' }, { label: 'Status', render: (t) => pill(t.status) }, { label: 'Updated', render: (t) => timeAgo(t.updated_at) }],
      r.items, { onRow: (t) => go('#/admin/tickets/' + t.id), empty: 'No tickets.' }));
}

async function feedbackAdmin() {
  const r = await get('/api/admin/feedback');
  const avg = r.items.length ? (r.items.reduce((a, f) => a + f.rating, 0) / r.items.length).toFixed(1) : '—';
  return h('div', null, pageHead('Staff reviews'), h('p', null, `Average rating: ${avg} out of 5 from ${r.items.length} review(s).`),
    table([{ label: 'Date', render: (f) => fmtDate(f.created_at) }, { label: 'Staff', key: 'full_name' }, { label: 'About', render: (f) => cap(f.topic) }, { label: 'Rating', render: (f) => stars(f.rating) }, { label: 'Review', key: 'body' }], r.items));
}

async function auditAdmin({ query }) {
  const action = query.get('action') || '';
  const r = await get('/api/admin/audit' + (action ? '?action=' + encodeURIComponent(action) : ''));
  return h('div', null, pageHead('Audit log',
    h('select', { style: { width: 'auto' }, onchange: (e) => go('#/admin/audit' + (e.target.value ? '?action=' + e.target.value : '')) },
      [['', 'All actions'], ['auth', 'Logins'], ['payment', 'Payments'], ['withdrawal', 'Withdrawals'], ['strike', 'Strikes'], ['staff', 'Staff changes'], ['report', 'Reports'], ['settings', 'Settings'], ['policy', 'Policy'], ['bank', 'Bank changes']].map(([v, l]) => h('option', { value: v, selected: v === action }, l)))),
    h('div', { class: 'alert info' }, icon('lock'), 'This record cannot be edited or deleted by anyone, including the Super Admin.'),
    table([{ label: 'When', render: (a) => fmtDate(a.created_at, true), nowrap: true }, { label: 'Who', render: (a) => a.actor_name || 'System' }, { label: 'Action', key: 'action' }, { label: 'Item', render: (a) => (a.entity ? `${a.entity} #${a.entity_id ?? ''}` : '') }, { label: 'Details', render: (a) => h('span', { class: 'small' }, (a.details || '').slice(0, 160)) }, { label: 'IP', key: 'ip' }], r.items));
}

// The owner chooses who approves money and how many approvals are needed.
function approvalRulesCard(a) {
  const R = a.rules;
  const ROLE_NAMES = { super_admin: 'Super Admin (CEO / owner)', admin: 'Admin', finance: 'Finance', hr: 'HR' };
  const who = h('div', { class: 'seg' });
  const body = h('div');
  const people = new Set(R.people);
  const countSel = (name, value) => h('select', { name }, [1, 2, 3].map((n) => h('option', { value: n, selected: n === value }, n === 1 ? '1 approval' : `${n} approvals`)));
  const roleBoxes = a.roles.map((r) => h('label', { class: 'check' }, h('input', { type: 'checkbox', value: r, checked: R.roles.includes(r), disabled: r === 'super_admin' }), ROLE_NAMES[r] || r));
  const search = h('input', { type: 'search', placeholder: 'Search people', 'aria-label': 'Search people' });
  const plist = h('div', { class: 'people-pick', style: { maxHeight: '220px', overflow: 'auto' } });
  const drawPeople = () => {
    const q = search.value.trim().toLowerCase();
    plist.replaceChildren(...a.people.filter((p) => !q || p.full_name.toLowerCase().includes(q)).map((p) => h('label', { class: 'check' },
      h('input', { type: 'checkbox', checked: people.has(p.id), onchange: (e) => { e.target.checked ? people.add(p.id) : people.delete(p.id); } }),
      `${p.full_name}`, h('span', { class: 'small muted' }, ` · ${ROLE_LABEL[p.role] || p.role}${p.position_title ? ' · ' + p.position_title : ''}`))));
  };
  search.addEventListener('input', drawPeople);
  const pay = countSel('payment_approvals', R.payment_approvals);
  const wd = countSel('withdrawal_approvals', R.withdrawal_approvals);
  const big = countSel('big_withdrawal_approvals', R.big_withdrawal_approvals);
  const rolesPart = h('div', null,
    h('h4', { style: { margin: '16px 0 6px' } }, 'Roles that can approve'), h('div', { class: 'stack' }, roleBoxes),
    h('h4', { style: { margin: '16px 0 6px' } }, 'Named people who can also approve'), search, plist,
    h('div', { class: 'form-row' },
      h('label', { class: 'field' }, h('span', null, 'Payments into wallets need'), pay),
      h('label', { class: 'field' }, h('span', null, 'Withdrawals need'), wd),
      h('label', { class: 'field' }, h('span', null, 'Big withdrawals need'), big)),
    h('p', { class: 'small muted' }, 'With more than one approval, each must come from a different person. The person who entered a payment cannot approve it.'));
  let mode = R.who;
  const draw = () => {
    who.replaceChildren(
      h('button', { type: 'button', class: mode === 'roles' ? 'on' : '', onclick: () => { mode = 'roles'; draw(); } }, 'Chosen roles and people'),
      h('button', { type: 'button', class: mode === 'owner_only' ? 'on' : '', onclick: () => { mode = 'owner_only'; draw(); } }, 'Only me (Super Admin)'));
    body.replaceChildren(mode === 'owner_only' ? h('div', { class: 'alert info' }, 'Only the Super Admin can approve payments and withdrawals. One approval is enough, and you can approve payments you entered yourself.') : rolesPart);
  };
  draw(); drawPeople();
  return h('div', { class: 'card' }, h('h3', null, 'Who approves money'),
    h('p', { class: 'muted small' }, 'Choose who can approve payments into staff wallets and withdrawals, and how many approvals each needs.'),
    who, body,
    h('button', { class: 'btn', style: { marginTop: '12px' }, onclick: async () => {
      const body = { who: mode, roles: roleBoxes.map((l) => l.querySelector('input')).filter((i) => i.checked).map((i) => i.value), people: [...people], payment_approvals: Number(pay.value), withdrawal_approvals: Number(wd.value), big_withdrawal_approvals: Number(big.value) };
      if (await act(() => put('/api/admin/approval-rules', body), 'Approval rules saved.')) rerender();
    } }, icon('check'), 'Save approval rules'));
}

async function settingsAdmin() {
  const [{ settings: s }, a] = await Promise.all([get('/api/admin/settings'), get('/api/admin/approval-rules')]);
  const k = (key) => Number(s[key]) / 100;
  const pf = hasRole('super_admin', 'admin', 'hr') ? await profileFieldsEditor() : null;
  const gf = hasRole('super_admin', 'admin', 'hr') ? await guarantorFormEditor() : null;
  const autoPayCard = hasRole('super_admin') ? h('div', { class: 'card' },
    h('div', { class: 'card-head' }, h('h3', null, icon('bank'), ' Automatic payments (Paystack)')),
    state.me.paystack_enabled
      ? h('p', { class: 'small muted' }, 'When this is on, a withdrawal is sent to the staff member’s bank account by Paystack the moment its last approval is given. Approvals and PINs are still needed. Keep enough money in your Paystack balance.')
      : h('div', { class: 'alert warn small' }, 'Paystack is not connected yet. Open a Paystack business account, turn on Transfers, and give the secret key to your developer to add as the PAYSTACK_SECRET_KEY secret. Until then, Finance pays by bank transfer and taps “Mark as paid”.'),
    form([
      { name: 'auto_pay', label: 'Pay approved withdrawals automatically', type: 'checkbox', value: s.auto_pay === '1' },
      { name: 'limit', label: 'Most that can be sent automatically in one day (₦)', type: 'number', value: k('auto_pay_daily_limit_kobo'), help: 'Above this, approvers are told to pay by hand. This limits the damage if anything goes wrong.' },
    ], { submitText: 'Save automatic payments', onSubmit: async (v) => {
      if (await act(() => put('/api/admin/settings', { auto_pay: v.auto_pay ? '1' : '0', auto_pay_daily_limit_kobo: Math.round(Number(v.limit) * 100) }), 'Saved.')) rerender();
    } })) : null;
  return h('div', null, pageHead('System settings'), approvalRulesCard(a), autoPayCard, pf, gf,
    h('div', { class: 'card' }, form([
      { name: 'company_name', label: 'Company name', value: s.company_name },
      { type: 'row', fields: [
        { name: 'min_withdrawal_fixed', label: 'Smallest withdrawal from the Wallet (₦)', type: 'number', value: k('min_withdrawal_fixed_kobo'), help: 'Everyone can withdraw any amount from this, up to what is in their Wallet.' },
        { name: 'min_withdrawal', label: 'Performance payment minimum (₦)', type: 'number', value: k('min_withdrawal_kobo'), help: 'Performance pay builds up in the Main account with a progress bar. Once it reaches this, you are notified and move it to the Wallet.' },
        { name: 'min_fixed_salary', label: 'Lowest fixed salary a month (₦)', type: 'number', value: k('min_fixed_salary_kobo'), help: 'A fixed salary cannot be set below this.' },
        { name: 'dual_approval', label: 'Big withdrawal from (₦)', type: 'number', value: k('dual_approval_kobo'), help: 'Withdrawals this big need the number of approvals set under “Who approves money”.' }] },
      { type: 'row', fields: [
        { name: 'payout_day', label: 'Monthly payday (day of the month)', type: 'number', min: 0, max: 28, value: s.payout_day, help: 'On this day, what is left of each fixed salary moves from the Main account to the Wallet. Salaries are added to Main accounts on the 1st. 0 = no payday.' },
        { name: 'max_deduction_pct', label: 'Most that can be deducted from a month’s salary (%)', type: 'number', min: 0, max: 100, value: s.max_deduction_pct ?? '50', help: 'Payment approvers can deduct from a fixed salary, with a written reason, up to this share of the month’s salary.' },
        { name: 'withdraw_anytime', label: 'Staff can withdraw on any day', type: 'checkbox', value: s.withdraw_anytime !== '0', help: 'If off, withdrawals open on payday and stay open for five days.' }] },
      { type: 'row', fields: [
        { name: 'strike_limit', label: 'Strikes before management takeover', type: 'number', value: s.strike_limit },
        { name: 'strike_expiry_days', label: 'Strike expires after (days)', type: 'number', value: s.strike_expiry_days }] },
      { type: 'row', fields: [
        { name: 'work_start_time', label: 'Work starts at (HH:MM)', value: s.work_start_time },
        { name: 'late_after_minutes', label: 'Late after (minutes)', type: 'number', value: s.late_after_minutes }] },
      { name: 'idle_logout_minutes', label: 'Sign everyone out after this many minutes without use (password needed again)', type: 'number', value: s.idle_logout_minutes },
      { type: 'row', fields: [
        { name: 'monthly_report_due_day', label: 'Monthly report due (day of next month)', type: 'number', value: s.monthly_report_due_day },
        { name: 'ai_daily_limit', label: 'Assistant questions per staff per day', type: 'number', value: s.ai_daily_limit }] },
      { type: 'row', fields: [
        { name: 'leave_annual_days', label: 'Annual leave days', type: 'number', value: s.leave_annual_days },
        { name: 'leave_sick_days', label: 'Sick leave days', type: 'number', value: s.leave_sick_days }] },
      { type: 'row', fields: [
        { name: 'leave_casual_days', label: 'Casual leave days', type: 'number', value: s.leave_casual_days },
        { name: 'leave_compassionate_days', label: 'Compassionate leave days', type: 'number', value: s.leave_compassionate_days }] },
      { type: 'row', fields: [
        { name: 'leave_maternity_days', label: 'Maternity leave days', type: 'number', value: s.leave_maternity_days },
        { name: 'leave_paternity_days', label: 'Paternity leave days', type: 'number', value: s.leave_paternity_days }] },
      { name: 'leave_study_days', label: 'Study leave days', type: 'number', value: s.leave_study_days },
      { name: 'celebrate_team', label: 'Show everyone today’s birthdays and work anniversaries on their dashboard', type: 'checkbox', value: s.celebrate_team !== '0' },
      { name: 'loans_enabled', label: 'Staff can ask for a salary advance or a loan', type: 'checkbox', value: s.loans_enabled !== '0' },
      { type: 'row', fields: [
        { name: 'loan_growth_pct', label: 'Loan limit goes up after an on-time loan by (%)', type: 'number', value: s.loan_growth_pct ?? 20, help: 'Each person’s own limit is set under Advances & loans → Who can borrow.' },
        { name: 'loan_late_pause', label: 'Late loans in a row before borrowing is paused', type: 'number', value: s.loan_late_pause ?? 3 }] },
      { name: 'expenses_enabled', label: 'Staff can claim back money they spent for work (with a receipt photo)', type: 'checkbox', value: s.expenses_enabled !== '0' },
      { name: 'require_app', label: 'Everyone must install the staff app and turn on notifications (recommended)', type: 'checkbox', value: s.require_app === '1' },
      { name: 'single_approver_mode', label: 'Small-team mode: allow the Super Admin to approve payments they entered themselves (turn OFF once Finance is set up)', type: 'checkbox', value: s.single_approver_mode === '1' },
    ], { submitText: 'Save settings', onSubmit: async (v) => {
      const body = { ...v, min_withdrawal_kobo: Math.round(Number(v.min_withdrawal) * 100), min_withdrawal_fixed_kobo: Math.round(Number(v.min_withdrawal_fixed) * 100), min_fixed_salary_kobo: Math.round(Number(v.min_fixed_salary) * 100), dual_approval_kobo: Math.round(Number(v.dual_approval) * 100), single_approver_mode: v.single_approver_mode ? '1' : '0', require_app: v.require_app ? '1' : '0', celebrate_team: v.celebrate_team ? '1' : '0', loans_enabled: v.loans_enabled ? '1' : '0', expenses_enabled: v.expenses_enabled ? '1' : '0', loan_max_kobo: Math.round(Number(v.loan_max) * 100), withdraw_anytime: v.withdraw_anytime ? '1' : '0' };
      delete body.min_withdrawal; delete body.min_withdrawal_fixed; delete body.min_fixed_salary; delete body.dual_approval; delete body.loan_max;
      const payChanged = String(body.payout_day) !== String(s.payout_day) || (body.withdraw_anytime ? '1' : '0') !== String(s.withdraw_anytime)
        || String(body.min_withdrawal_kobo) !== String(s.min_withdrawal_kobo) || String(body.min_withdrawal_fixed_kobo) !== String(s.min_withdrawal_fixed_kobo) || String(body.max_deduction_pct) !== String(s.max_deduction_pct ?? '50');
      if (payChanged) { body.message = await askPayMessage('You changed pay rules', 'all staff'); if (!body.message) return; }
      if (await act(() => put('/api/admin/settings', body), payChanged ? 'Settings saved. Staff have been notified.' : 'Settings saved.')) rerender();
    } })));
}

// Monthly summary for the owner and admins (also emailed on the 1st of each month).
async function summaryPage({ query }) {
  const months = [];
  const d = new Date();
  for (let i = 0; i < 12; i++) { const x = new Date(d.getFullYear(), d.getMonth() - i, 15); months.push(`${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`); }
  const month = query.get('month') || months[1];
  const s = await get('/api/admin/summary?month=' + month);
  const naira = (k) => '₦' + (Number(k || 0) / 100).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const pick = h('select', { onchange: (e) => { location.hash = '#/admin/summary?month=' + e.target.value; } },
    months.map((m) => h('option', { value: m, selected: m === month }, new Date(m + '-15').toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) + (m === months[0] ? ' (so far)' : ''))));
  const tile = (label, value, sub) => h('div', { class: 'stat' }, h('div', { class: 'label' }, label), h('div', { class: 'value' }, value), sub ? h('div', { class: 'sub' }, sub) : null);
  const who = (arr, unit) => arr.length ? h('ul', { class: 'list' }, arr.map((x) => h('li', null, h('span', null, x.name), h('span', { class: 'small muted' }, `${x.n} ${unit}${x.n === 1 ? '' : 's'}`)))) : h('p', { class: 'small muted' }, 'None.');
  const send = h('button', { class: 'btn secondary', onclick: async () => {
    const r = await act(() => post('/api/admin/summary/send?month=' + month));
    if (r) toast(r.email_enabled ? `Sent to ${r.recipients} people by email and in the app.` : `Sent in the app to ${r.recipients} people. Email is not switched on yet, so no emails went out.`, 'success', 6000);
  } }, icon('mail'), 'Send to owner and admins');
  return h('div', null,
    pageHead(`Monthly summary · ${s.month_name}`, pick, send),
    h('p', { class: 'small muted' }, 'This summary is sent automatically to the owner and admins on the 1st of every month, in the app and by email.'),
    h('div', { class: 'grid grid-4 summary-tiles' },
      tile('Payroll approved', naira(s.payroll.total_kobo), `${s.payroll.count} payments`),
      tile('Withdrawals paid', naira(s.withdrawals.paid_kobo), `${s.withdrawals.paid} paid · ${s.withdrawals.waiting} waiting now`),
      tile('Late reports', String(s.reports.late), `${s.reports.submitted} reports submitted`),
      tile('Strikes issued', String(s.strikes.issued), `${s.strikes.restricted_staff} staff restricted`)),
    h('div', { class: 'grid grid-2', style: { marginTop: '16px' } },
      h('div', { class: 'card' }, h('h3', null, 'Payroll'),
        s.payroll.by_category.length ? h('ul', { class: 'list' }, s.payroll.by_category.map((c) => h('li', null, h('span', null, c.category[0].toUpperCase() + c.category.slice(1)), h('span', null, `${naira(c.k)} · ${c.n}`)))) : h('p', { class: 'small muted' }, 'No payments approved.'),
        h('p', { class: 'small' }, `Salary released to wallets: ${naira(s.payroll.salary_released_kobo)} (${s.payroll.salary_releases}).`)),
      h('div', { class: 'card' }, h('h3', null, 'Withdrawals'),
        h('p', null, `Paid: ${naira(s.withdrawals.paid_kobo)} in ${s.withdrawals.paid} withdrawals.`),
        h('p', null, `Waiting now: ${s.withdrawals.waiting} (${naira(s.withdrawals.waiting_kobo)}).`),
        h('p', null, `Failed or rejected: ${s.withdrawals.failed_or_rejected}.`)),
      h('div', { class: 'card' }, h('h3', null, 'Reports'),
        h('p', null, `Submitted ${s.reports.submitted} · Approved ${s.reports.approved} · Returned ${s.reports.returned} · Waiting ${s.reports.waiting}`),
        h('h4', null, 'Most late reports'), who(s.reports.most_late, 'late report')),
      h('div', { class: 'card' }, h('h3', null, 'Strikes'), who(s.strikes.most, 'strike')),
      h('div', { class: 'card' }, h('h3', null, 'Staff'),
        h('p', null, `Active: ${s.staff.active} · Joined: ${s.staff.joined} · Left: ${s.staff.left}`),
        h('p', null, `Paused for missing guarantors: ${s.staff.paused_for_guarantors}`),
        h('p', null, `Leave approved: ${s.leave_approved} · Open support tickets: ${s.open_support_tickets}`))));
}

export const adminRoutes = [
  ['/admin', overview],
  ['/admin/summary', summaryPage],
  ['/admin/staff', staffList],
  ['/admin/staff/:id', staffDetail],
  ['/admin/reports', reportsQueue],
  ['/admin/reports/:id', reviewPage],
  ['/admin/payments', paymentsPage],
  ['/admin/loans', loansAdmin],
  ['/admin/expenses', expensesAdmin],
  ['/admin/training', trainingAdmin],
  ['/admin/kpis', kpisAdmin],
  ['/admin/exits', exitsAdmin],
  ['/admin/exits/:id', exitView],
  ['/admin/items', assetsAdmin],
  ['/admin/rota', rotaAdmin],
  ['/admin/awards', awardsAdmin],
  ['/admin/surveys', surveysAdmin],
  ['/admin/surveys/:id', surveyResultsPage],
  ['/admin/export', exportPage],
  ['/admin/withdrawals', withdrawalsPage],
  ['/admin/main', mainAccountsPage],
  ['/admin/discipline', disciplinePage],
  ['/admin/leave', leaveAdmin],
  ['/admin/attendance', attendanceAdmin],
  ['/admin/tasks', tasksAdmin],
  ['/admin/performance', performanceAdmin],
  ['/admin/appraisals', appraisalsAdmin],
  ['/admin/announce', announceAdmin],
  ['/admin/policy', policyAdmin],
  ['/admin/departments', departmentsAdmin],
  ['/admin/tickets', ticketsAdmin],
  ['/admin/tickets/:id', ticketsAdmin],
  ['/admin/suggestions', suggestionsAdmin],
  ['/admin/feedback', feedbackAdmin],
  ['/admin/audit', auditAdmin],
  ['/admin/settings', settingsAdmin],
];
