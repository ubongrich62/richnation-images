// Salary advances and loans, expense claims, training documents, and KPI targets (staff and Management).
import { h, fmtDate, cap, pill, toast, modal, confirmBox, form, table, tabs, pageHead } from './ui.js';
import { icon } from './icons.js';
import { get, post, put, del, act, uploadFile, pickFile, openFile } from './api.js';
import { money, myCurrency, canSeeNaira, fmt, currencyName } from './money.js';
import { createEditor } from './editor.js';
import { state, rerender, hasRole } from './app.js';

const me = () => state.me.user;
const monthNow = () => new Date(Date.now() + 3600e3).toISOString().slice(0, 7);
const monthName = (m) => new Date(m + '-15T12:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
// Amounts are typed in the person's own currency when they may not see Naira.
const cur = () => (canSeeNaira() ? 'NGN' : myCurrency());
const curLabel = () => (cur() === 'NGN' ? '₦' : `${cur()} · ${currencyName(cur())}`);
const progress = (pct) => h('div', { class: 'meter', title: pct + '%' }, h('span', { style: { width: Math.min(100, Math.max(0, pct)) + '%' } }));
const LOAN_STATUS = { pending: ['pending', 'Waiting for approval'], active: ['approved', 'Paying back'], repaid: ['approved', 'Paid back'], rejected: ['rejected', 'Not approved'], cancelled: ['', 'Cancelled'] , written_off: ['', 'Written off']};
const loanPill = (s) => pill(LOAN_STATUS[s]?.[0] ?? s, LOAN_STATUS[s]?.[1] ?? cap(s));
const EXP_CAT = { transport: 'Transport', fuel: 'Fuel', data_airtime: 'Data / airtime', meals: 'Meals', supplies: 'Office supplies', delivery: 'Delivery', accommodation: 'Accommodation', other: 'Other' };

// ======================= staff: advances & loans =======================
const niceDate = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const HOW = { card: 'Card', bank: 'Bank', bank_transfer: 'Bank transfer', ussd: 'USSD' };

export async function loansPage({ query } = {}) {
  // Back from Paystack: check the payment before showing the page.
  const ref = query?.get?.('reference') || query?.get?.('trxref');
  if (ref) {
    const v = await act(() => post('/api/me/loans/verify-card', { reference: ref }));
    if (v?.status === 'paid') toast('Thank you. Your repayment has been received.', 'success');
    else if (v?.status === 'failed') toast('The payment did not go through. No money was taken for the loan. Please try again.', 'error');
    else if (v) toast('Your payment is still being confirmed. We will tell you as soon as it is received.');
    history.replaceState(null, '', location.pathname + location.search + '#/loans');
  }
  const r = await get('/api/me/loans');
  const active = r.items.find((l) => l.status === 'active');
  const pending = r.items.find((l) => l.status === 'pending');
  const ru = r.rules;
  const head = pageHead('Salary advance & loans');
  const blocks = [head];
  if (ru.eligible) {
    const notOpen = h('div', { class: 'value', style: { fontSize: '1rem' } }, 'Not open yet');
    blocks.push(h('div', { class: 'card loan-limit' },
      h('div', { class: 'grid grid-3' },
        h('div', { class: 'stat' + (ru.advance ? ' accent' : '') }, h('div', { class: 'label' }, 'Salary advance up to'), ru.advance ? h('div', { class: 'value' }, money(ru.advance_limit_kobo)) : notOpen,
          ru.advance ? h('div', { class: 'sub' }, 'Paid back from your next salary') : null),
        h('div', { class: 'stat' + (ru.loan && !ru.advance ? ' accent' : '') }, h('div', { class: 'label' }, 'Staff loan up to'), ru.loan ? h('div', { class: 'value' }, money(ru.limit_kobo)) : notOpen,
          ru.loan ? h('div', { class: 'sub' }, `Paid back over up to ${ru.max_months} months`) : null),
        h('div', { class: 'stat' }, h('div', { class: 'label' }, 'Paid back on time'), h('div', { class: 'value' }, `${ru.on_time} time${ru.on_time === 1 ? '' : 's'}`))),
      h('p', { class: 'small muted' }, `There is no interest. Repayments are due on the ${ru.due_day}${['th', 'st', 'nd', 'rd'][(ru.due_day % 10 > 3 || [11, 12, 13].includes(ru.due_day)) ? 0 : ru.due_day % 10]} of each month (payday).`,
        ru.growth_pct ? ` Pay back on time and your limit goes up by ${ru.growth_pct}% each time.` : '',
        ` A repayment still unpaid ${ru.grace_days} days after its due date counts as late, and late repayments stop your limit from growing.`)));
  }
  if (active) {
    const pct = Math.round((active.repaid_kobo / active.amount_kobo) * 100);
    blocks.push(h('div', { class: 'card loan-card' },
      h('div', { class: 'card-head' }, h('h3', null, active.kind === 'advance' ? 'Your salary advance' : 'Your staff loan'), loanPill(active.status)),
      active.overdue_kobo > 0 ? h('div', { class: 'alert error' }, icon('alert'), h('span', null, h('strong', null, 'Payment overdue: '), money(active.overdue_kobo), ' — please pay now so it does not count against you.')) : null,
      h('div', { class: 'grid grid-3' },
        h('div', { class: 'stat' }, h('div', { class: 'label' }, 'Borrowed'), h('div', { class: 'value' }, money(active.amount_kobo))),
        h('div', { class: 'stat' }, h('div', { class: 'label' }, 'Paid back'), h('div', { class: 'value' }, money(active.repaid_kobo))),
        h('div', { class: 'stat accent' }, h('div', { class: 'label' }, 'Left to pay'), h('div', { class: 'value' }, money(active.remaining_kobo)))),
      progress(pct),
      active.next_due ? h('p', null, h('strong', null, 'Next payment: '), money(active.next_due.amount_kobo), ` by ${niceDate(active.next_due.date)}.`) : null,
      h('p', { class: 'small muted' }, active.months === 1 ? `Paid back from your pay in ${active.first_month_name}.` : '', active.months > 1 ? h('span', null, money(active.monthly_kobo), ` a month from ${active.first_month_name} to ${active.last_month_name}.`) : null,
        ' If you do not pay it yourself, it is taken from your salary on payday, or from your Wallet.'),
      h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => repayModal(active, r.card_pay) }, icon('cash'), 'Pay now'))));
  } else if (pending) {
    blocks.push(h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Your request'), loanPill('pending')),
      h('p', null, money(pending.amount_kobo), ` ${pending.kind === 'advance' ? 'salary advance' : `loan over ${pending.months} months`}, asked on ${fmtDate(pending.created_at)}.`),
      h('p', { class: 'small muted' }, 'Reason: ', pending.reason),
      h('button', { class: 'btn sm secondary', onclick: async () => { if (await confirmBox('Cancel this request?', 'You can ask again later.', { okText: 'Cancel request', danger: true }) && (await act(() => post(`/api/me/loans/${pending.id}/cancel`), 'Request cancelled.'))) rerender(); } }, 'Cancel request')));
  } else if (r.not_eligible) {
    blocks.push(h('div', { class: 'alert info' }, icon('alert'), r.not_eligible));
  } else {
    blocks.push(h('div', { class: 'card' }, h('h3', null, 'Ask for money'), loanForm(ru)));
  }
  const past = r.items.filter((l) => l !== active && l !== pending);
  if (past.length) {
    blocks.push(h('h3', { style: { marginTop: '20px' } }, 'History'), table([
      { label: 'Asked', render: (l) => fmtDate(l.created_at), nowrap: true },
      { label: 'Type', render: (l) => (l.kind === 'advance' ? 'Salary advance' : `Loan (${l.months} months)`) },
      { label: 'Amount', right: true, render: (l) => money(l.amount_kobo) },
      { label: 'Status', render: (l) => h('div', null, loanPill(l.status), l.status === 'repaid' ? h('div', { class: 'small muted' }, l.late_months ? 'Some repayments were late' : 'Paid on time') : null) },
      { label: 'Note', render: (l) => l.decision_note || '—' },
    ], past));
  }
  if (r.card_payments?.length) {
    blocks.push(h('h3', { style: { marginTop: '20px' } }, 'Payments by card or bank'), table([
      { label: 'Date', render: (x) => fmtDate(x.paid_at, true), nowrap: true },
      { label: 'Amount', right: true, render: (x) => money(x.paid_kobo) },
      { label: 'Paid by', render: (x) => HOW[x.channel] || 'Paystack' },
      { label: 'Reference', render: (x) => h('span', { class: 'small' }, x.reference) },
    ], r.card_payments));
  }
  return h('div', null, ...blocks);
}

function loanForm(rules) {
  const months = rules.loan ? Array.from({ length: Math.max(0, rules.max_months - 1) }, (_, i) => [i + 2, `${i + 2} months`]) : [];
  const kind = [...(rules.advance ? [['advance', 'Salary advance (paid back from your next salary)']] : []), ...(rules.loan ? [['loan', 'Staff loan (paid back over several months)']] : [])];
  const f = form([
    { name: 'kind', label: 'What do you need?', type: 'select', options: kind, value: kind[0][0] },
    { type: 'row', fields: [
      { name: 'amount', label: `Amount (${curLabel()})`, type: 'number', required: true, inputmode: 'decimal', step: '0.01' },
      { name: 'months', label: 'Pay back over', type: 'select', options: months.length ? months : [[1, '1 month']] }] },
    { name: 'reason', label: 'Why do you need it?', type: 'textarea', rows: 3, required: true, max: 1000, help: 'Only Management who approve money see this.' },
  ], { submitText: 'Send request', onSubmit: async (v) => {
    if (await act(() => post('/api/me/loans', { kind: v.kind, amount: v.amount, currency: cur(), months: v.kind === 'loan' ? Number(v.months) : 1, reason: v.reason }), 'Request sent. You will get a message when it is decided.')) rerender();
  } });
  const sel = f.querySelector('select[name=kind]'), monthsField = f.querySelector('select[name=months]').closest('label');
  const sync = () => { monthsField.style.display = sel.value === 'loan' ? '' : 'none'; };
  sel.addEventListener('change', sync); sync();
  return f;
}

function repayModal(loan, cardPay) {
  let how = cardPay ? 'card' : 'wallet';
  const note = h('p', { class: 'small muted' });
  const setNote = () => { note.textContent = how === 'wallet' ? 'The money comes out of your Wallet straight away.' : 'You will go to Paystack to pay by card, bank transfer or USSD. The money goes into the RichNation company account, and your loan is updated as soon as Paystack confirms it.'; };
  const seg = h('div', { class: 'seg' }, ...[['card', 'Card, transfer or USSD'], ['wallet', 'From my Wallet']].filter(([k]) => cardPay || k === 'wallet').map(([k, label]) =>
    h('button', { type: 'button', class: k === how ? 'on' : '', onclick: (e) => { how = k; seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === e.currentTarget)); setNote(); } }, label)));
  setNote();
  const m = modal('Pay back', h('div', null,
    h('p', null, 'Left to pay: ', money(loan.remaining_kobo), loan.next_due ? h('span', null, '. Next payment: ', money(loan.next_due.amount_kobo), ` by ${niceDate(loan.next_due.date)}`) : null, '.'),
    seg, note,
    form([{ name: 'amount', label: `Amount (${curLabel()})`, type: 'number', inputmode: 'decimal', step: '0.01', help: 'Leave empty to pay back everything that is left.' }], { submitText: 'Continue', onSubmit: async (v) => {
      const body = String(v.amount ?? '').trim() ? { amount: v.amount, currency: cur() } : { all: true };
      if (how === 'card') {
        const r = await act(() => post(`/api/me/loans/${loan.id}/card`, body));
        if (r?.url) location.href = r.url;
        return;
      }
      if (await act(() => post(`/api/me/loans/${loan.id}/repay`, body), 'Thank you. Your repayment has been taken.')) { m.close(); rerender(); }
    } })));
}

// ======================= staff: expense claims =======================
export async function expensesPage() {
  const r = await get('/api/me/expenses');
  const head = pageHead('Expense claims', r.enabled ? h('button', { class: 'btn', onclick: () => claimModal(r.categories) }, icon('plus'), 'New claim') : null);
  return h('div', null, head,
    h('p', { class: 'muted' }, 'Spent your own money on work, for example transport, fuel or data? Claim it back with a photo of the receipt. Once approved, the money goes into your Wallet.'),
    r.enabled ? null : h('div', { class: 'alert info' }, 'Expense claims are switched off at the moment.'),
    table([
      { label: 'Spent on', render: (e) => fmtDate(e.spent_on), nowrap: true },
      { label: 'Type', render: (e) => EXP_CAT[e.category] || cap(e.category) },
      { label: 'What for', key: 'description' },
      { label: 'Amount', right: true, render: (e) => money(e.amount_kobo) },
      { label: 'Status', render: (e) => h('div', null, pill(e.status === 'approved' ? 'approved' : e.status === 'pending' ? 'pending' : e.status === 'rejected' ? 'rejected' : '', e.status === 'approved' ? 'Paid back' : e.status === 'pending' ? 'Waiting' : cap(e.status)), e.decision_note ? h('div', { class: 'small muted' }, e.decision_note) : null) },
      { label: '', render: (e) => h('div', { class: 'actions' },
        h('button', { class: 'btn sm secondary', onclick: () => openFile(e.receipt_file_id) }, icon('eye'), 'Receipt'),
        e.status === 'pending' ? h('button', { class: 'btn sm secondary', onclick: async () => { if (await confirmBox('Cancel this claim?', 'You can claim again later.', { okText: 'Cancel claim', danger: true }) && (await act(() => post(`/api/me/expenses/${e.id}/cancel`), 'Claim cancelled.'))) rerender(); } }, 'Cancel') : null) },
    ], r.items, { empty: 'You have not made any claims yet.' }));
}

function claimModal(categories) {
  let receipt = null;
  const recBtn = h('button', { class: 'btn secondary', type: 'button', onclick: async () => {
    const f = await pickFile('image/*,.pdf'); if (!f) return;
    recBtn.disabled = true; recBtn.textContent = 'Uploading…';
    const up = await act(() => uploadFile(f, 'receipt'));
    recBtn.disabled = false;
    if (up) { receipt = up.id; recBtn.replaceChildren(icon('check'), ' ', up.filename); } else recBtn.replaceChildren(icon('upload'), ' Add receipt photo');
  } }, icon('upload'), ' Add receipt photo');
  const m = modal('New expense claim', form([
    { type: 'row', fields: [
      { name: 'category', label: 'Type', type: 'select', options: categories.map((c) => [c, EXP_CAT[c] || cap(c)]) },
      { name: 'spent_on', label: 'Date spent', type: 'date', required: true, value: new Date(Date.now() + 3600e3).toISOString().slice(0, 10) }] },
    { name: 'amount', label: `Amount (${curLabel()})`, type: 'number', required: true, inputmode: 'decimal', step: '0.01' },
    { name: 'description', label: 'What was it for?', type: 'textarea', rows: 2, required: true, max: 1000, placeholder: 'e.g. Taxi to deliver orders to Lekki' },
  ], { submitText: 'Send claim', extra: h('div', { class: 'field' }, h('span', null, 'Receipt (required)'), h('div', null, recBtn), h('small', null, 'A clear photo or a PDF. Claims must be made within 90 days.')), onSubmit: async (v) => {
    if (!receipt) return toast('Please add a photo of the receipt.', 'error');
    if (await act(() => post('/api/me/expenses', { ...v, currency: cur(), receipt_file_id: receipt }), 'Claim sent. You will get a message when it is decided.')) { m.close(); rerender(); }
  } }));
}

// ======================= staff: training =======================
export async function trainingReminder() {
  let r;
  try { r = await get('/api/me/trainings'); } catch { return null; }
  if (!r.to_read) return null;
  return h('a', { class: 'alert warn training-alert', href: '#/training' }, icon('book'), h('span', null, h('b', null, `You have ${r.to_read} training document${r.to_read === 1 ? '' : 's'} to read.`), ' Read and confirm them.'));
}

export async function trainingList() {
  const r = await get('/api/me/trainings');
  return h('div', null, pageHead('Training & onboarding'),
    h('p', { class: 'muted' }, 'Read each document and confirm that you have understood it. Management can see who has read them.'),
    r.items.length ? h('div', { class: 'card' }, h('ul', { class: 'list training-list' }, r.items.map((t) => h('li', null,
      h('a', { href: '#/training/' + t.id, class: 'training-row' },
        h('span', { class: 'training-ico' + (t.read_at ? ' done' : '') }, icon(t.read_at ? 'check' : 'book')),
        h('span', null, h('b', null, t.title), t.summary ? h('div', { class: 'small muted' }, t.summary) : null),
        t.read_at ? pill('approved', 'Read') : t.required ? pill('pending', 'To read') : pill('', 'Optional')))))) : h('div', { class: 'card empty' }, 'There are no training documents yet.'));
}

export async function trainingView({ params }) {
  const { training: t } = await get('/api/me/trainings/' + params.id);
  const confirmBtn = t.read_at ? h('div', { class: 'alert success' }, icon('check'), `You confirmed that you read this on ${fmtDate(t.read_at, true)}.`)
    : h('div', { class: 'card training-confirm' }, h('p', null, 'When you have read everything above (and any attached file), confirm it here.'),
      h('button', { class: 'btn', onclick: async () => { if (await act(() => post(`/api/me/trainings/${t.id}/read`), 'Thank you. Marked as read.')) rerender(); } }, icon('check'), 'I have read and understood this'));
  return h('div', null, pageHead(t.title, h('a', { class: 'btn secondary', href: '#/training' }, icon('back'), 'All training')),
    t.summary ? h('p', { class: 'muted' }, t.summary) : null,
    t.file_id ? h('div', { class: 'card' }, h('button', { class: 'btn secondary', onclick: () => openFile(t.file_id) }, icon('file'), 'Open the attached document')) : null,
    t.content_html ? h('div', { class: 'doc-view', html: t.content_html }) : null,
    confirmBtn);
}

// ======================= staff: KPI targets =======================
export async function kpisPage({ query }) {
  const month = query.get('month') || monthNow();
  const r = await get('/api/me/kpis?month=' + month);
  const months = [...new Set([monthNow(), ...r.months])].sort().reverse();
  const pick = h('select', { onchange: (e) => (location.hash = '#/kpis?month=' + e.target.value) }, months.map((m) => h('option', { value: m, selected: m === month }, monthName(m))));
  return h('div', null, pageHead('My targets (KPIs)', pick),
    h('p', { class: 'muted' }, 'These are the targets Management set for you. Update your progress as you go; Management confirm the final figure at the end of the month. Reaching your targets raises your performance score, and some targets also earn performance pay.'),
    r.score !== null ? h('div', { class: 'stat accent', style: { marginBottom: '14px' } }, h('div', { class: 'label' }, 'Reached overall'), h('div', { class: 'value' }, r.score + '%')) : null,
    r.items.length ? h('div', { class: 'kpi-grid' }, r.items.map((k) => h('div', { class: 'card kpi-card' },
      h('div', { class: 'card-head' }, h('h3', null, k.title), k.status === 'closed' ? pill('approved', 'Confirmed') : pill('pending', 'Open')),
      h('div', { class: 'kpi-figure' }, h('b', null, (k.actual ?? 0).toLocaleString('en-US')), ` of ${k.target.toLocaleString('en-US')}${k.unit ? ' ' + k.unit : ''}`),
      progress(k.achievement),
      h('div', { class: 'small muted' }, `${k.achievement}% reached`, k.weight > 1 ? ` · importance ×${k.weight}` : ''),
      k.reward_kobo ? h('div', { class: 'small' }, 'Performance pay: up to ', money(k.reward_kobo), k.status === 'open' ? ['. So far: ', money(k.reward_now_kobo)] : '') : null,
      k.staff_note ? h('p', { class: 'small muted' }, 'Your note: ', k.staff_note) : null,
      k.status === 'open' ? h('button', { class: 'btn sm secondary', onclick: () => progressModal(k) }, icon('pencil'), 'Update progress') : null))) : h('div', { class: 'card empty' }, 'No targets for this month.'));
}

function progressModal(k) {
  const m = modal('Update progress', form([
    { name: 'actual', label: `How many so far?${k.unit ? ' (' + k.unit + ')' : ''}`, type: 'number', step: 'any', value: k.actual ?? '', required: true },
    { name: 'note', label: 'Note for Management (optional)', type: 'textarea', rows: 2, value: k.staff_note || '' },
  ], { submitText: 'Save', onSubmit: async (v) => { if (await act(() => put('/api/me/kpis/' + k.id, v), 'Progress saved.')) { m.close(); rerender(); } } }));
}

// ======================= Management: advances & loans =======================
export async function loansAdmin({ query }) {
  const tab = query.get('tab') || 'pending';
  const t = tabs([['#/admin/loans', 'Waiting'], ['#/admin/loans?tab=active', 'Loan book'], ['#/admin/loans?tab=people', 'Who can borrow'], ['#/admin/loans?tab=closed', 'Finished']], tab === 'pending' ? '#/admin/loans' : '#/admin/loans?tab=' + tab);
  if (tab === 'people') return h('div', null, pageHead('Salary advances & loans'), t, await loanPeopleView());
  const r = await get('/api/admin/loans?status=' + tab);
  const decide = async (l, approve) => {
    let note = '';
    if (!approve) { note = prompt('Reason (the staff member will see it):') ?? null; if (note === null) return; }
    else if (!(await confirmBox('Approve and pay?', `${l.full_name} gets ${fmt(l.amount_kobo / 100, 'NGN')} in their Wallet now. It is paid back automatically${l.months > 1 ? ` over ${l.months} months` : ' next month'}.`, { okText: 'Approve and pay' }))) return;
    if (await act(() => post(`/api/admin/loans/${l.id}/decide`, { approve, note }), approve ? 'Approved. The money is in their Wallet.' : 'Request declined.')) rerender();
  };
  const stat = (label, v, cls = '') => h('div', { class: 'stat ' + cls }, h('div', { class: 'label' }, label), h('div', { class: 'value' }, v));
  const record = (l) => h('div', { class: 'small muted' }, `Limit ${fmt(l.loan_limit_kobo / 100, 'NGN')} · ${l.loan_on_time} on time · ${l.loan_late} late`);
  return h('div', null, pageHead('Salary advances & loans'), t,
    tab === 'active' ? h('div', { class: 'grid grid-3', style: { marginBottom: '14px' } },
      stat('Still owed by staff', money(r.owed_kobo), 'accent'),
      stat('Due this month', money(r.due_this_month_kobo)),
      stat(`Overdue (${r.overdue_count} ${r.overdue_count === 1 ? 'person' : 'people'})`, money(r.overdue_kobo), r.overdue_kobo ? 'danger' : '')) : null,
    tab === 'pending' ? h('div', { class: 'alert info' }, 'Approving pays the money into the staff member’s Wallet straight away and asks for your PIN. Repayments are due on payday each month. Staff can pay from their Wallet or by card or bank transfer into the company account; anything unpaid is taken from salary on payday.') : null,
    table([
      { label: 'Staff', render: (l) => h('div', null, h('strong', null, l.full_name), h('div', { class: 'small muted' }, l.staff_no), tab !== 'closed' ? record(l) : null) },
      { label: 'Type', render: (l) => (l.kind === 'advance' ? 'Salary advance' : `Loan · ${l.months} months`) },
      { label: 'Amount', right: true, render: (l) => h('div', null, h('strong', null, money(l.amount_kobo)), l.months > 1 ? h('div', { class: 'small muted' }, money(l.monthly_kobo), ' a month') : null) },
      tab === 'pending' ? { label: 'Reason', key: 'reason' } : { label: 'Paid back', render: (l) => h('div', null, money(l.repaid_kobo), ' of ', money(l.amount_kobo), progress(Math.round((l.repaid_kobo / l.amount_kobo) * 100))) },
      tab === 'active' ? { label: 'Next payment', render: (l) => h('div', null,
        l.next_due ? h('div', null, money(l.next_due.amount_kobo), h('div', { class: 'small muted' }, 'by ', niceDate(l.next_due.date))) : '—',
        l.overdue_kobo > 0 ? pill('rejected', 'Overdue ' + fmt(l.overdue_kobo / 100, 'NGN')) : null,
        l.late_months ? h('div', { class: 'small muted' }, `Late ${l.late_months} time${l.late_months === 1 ? '' : 's'}`) : null) } : null,
      tab === 'pending' ? { label: 'Asked', render: (l) => fmtDate(l.created_at, true) } : { label: 'Status', render: (l) => h('div', null, loanPill(l.status), l.status === 'repaid' ? h('div', { class: 'small muted' }, l.late_months ? 'Some late' : 'On time') : null, l.decided_by_name ? h('div', { class: 'small muted' }, 'By ', l.decided_by_name) : null) },
      tab === 'pending' ? { label: '', render: (l) => (l.staff_id === r.me ? h('span', { class: 'small muted' }, 'Your own request') : h('div', { class: 'actions' },
        h('button', { class: 'btn sm success', onclick: () => decide(l, true) }, 'Approve'),
        h('button', { class: 'btn sm secondary', onclick: () => decide(l, false) }, 'Decline'))) } : null,
    ].filter(Boolean), r.items, { empty: tab === 'pending' ? 'No requests waiting.' : 'Nothing here.' }));
}

async function loanPeopleView() {
  const r = await get('/api/admin/loan-people');
  const naira = (k) => fmt(k / 100, 'NGN');
  return h('div', null,
    r.loans_enabled ? null : h('div', { class: 'alert info' }, icon('alert'), 'Advances and loans are switched off for everyone in Settings.'),
    h('p', { class: 'muted' }, `You decide, person by person, who can take a salary advance and who can take a staff loan, and how much. Turning either off sends the person a polite message that they are not eligible any more. When someone pays back on time, their limit goes up by ${r.growth_pct}% automatically (up to the highest limit you set). Late repayments stop it going up; two late in a row lower it, and ${r.late_pause} in a row pause their borrowing.`),
    h('div', { class: 'actions', style: { marginBottom: '12px' } }, h('button', { class: 'btn secondary', onclick: openAllModal }, icon('users'), 'Open salary advances for everyone')),
    table([
      { label: 'Staff', render: (x) => h('div', null, h('strong', null, x.full_name), h('div', { class: 'small muted' }, [x.staff_no, x.position_title].filter(Boolean).join(' · ')), x.date_joined ? h('div', { class: 'small muted' }, 'Joined ', fmtDate(x.date_joined)) : null) },
      { label: 'Salary advance', render: (x) => (x.advance_eligible ? h('div', null, pill('approved', 'Open'), h('div', { class: 'small' }, 'Up to ', naira(x.advance_limit_kobo))) : pill('', 'Not open')) },
      { label: 'Staff loan', render: (x) => (x.loan_eligible ? h('div', null, pill('approved', 'Open'), h('div', { class: 'small' }, 'Up to ', naira(x.loan_limit_kobo), ` · ${x.loan_max_months} months`)) : pill('', 'Not open')) },
      { label: 'Record', render: (x) => h('div', { class: 'small' }, `${x.loan_on_time} on time · ${x.loan_late} late`, x.open ? h('div', { class: 'muted' }, x.open.status === 'pending' ? 'Request waiting' : `Owes ${naira(x.open.remaining_kobo)}`) : null) },
      { label: '', render: (x) => (x.id === r.me ? h('span', { class: 'small muted' }, 'You') : h('button', { class: 'btn sm secondary', onclick: () => loanPersonModal(x) }, icon('pencil'), 'Set')) },
    ], r.items, { empty: 'No staff yet.' }));
}

// Suggested messages Management can send (and edit): when borrowing is opened, raised or closed.
// w = what is offered, e.g. "a salary advance of up to ₦20,000 (paid back from your next salary)".
const OPEN_MSGS = [
  (n, w) => `Congratulations, ${n}! Because of your hard work and commitment, Management has opened ${w.kinds} for you. You can now ${w.what}, with no interest. Open Advance & loans in the portal to apply. Pay back on time and your limit will grow. Thank you for your excellence.`,
  (n, w) => `Dear ${n}, your dedication has not gone unnoticed. You are now eligible for ${w.kinds}: you can ${w.what}. There is no interest. Borrow wisely, pay back on time, and your limit will increase. Keep up the excellent work.`,
  (n, w) => `Good news, ${n}! Management has reviewed your performance and approved you for ${w.kinds}. You can ${w.what}, interest-free. You can apply at any time under Advance & loans. We are proud to have you on the team.`,
];
const RAISE_MSGS = [
  (n, w) => `Well done, ${n}! Because of your excellent work and your good repayment record, Management has increased your borrowing. You can now ${w.what}, with no interest. Thank you, and keep it up.`,
  (n, w) => `Dear ${n}, Management has reviewed your performance and raised your limit. You can now ${w.what}. There is no interest. Thank you for your commitment to excellence.`,
];
const CLOSE_MSGS = [
  (n, w) => `Dear ${n}, after reviewing recent performance and conduct, Management has paused your access to ${w.closed} for now. This is not permanent. Keep improving and giving your best, and Management will review it again. If you have questions, please speak with your manager.`,
  (n, w) => `Dear ${n}, you no longer qualify for ${w.closed} at the moment. Management reviews eligibility regularly, based on performance, commitment and conduct. Keep working hard, and we will let you know as soon as it is open for you again.`,
  (n, w) => `Dear ${n}, this is to let you know that ${w.closed} are no longer open for you for now. We believe in you. Focus on excellence in your work, and Management will be glad to review this again soon.`,
];

function loanPersonModal(x) {
  const first = x.full_name.split(' ')[0];
  let pick = 0, edited = false;
  const msg = h('textarea', { rows: 5, maxlength: 1500 });
  msg.addEventListener('input', () => { edited = true; });
  const msgTitle = h('span', null, `Message to ${first}`);
  const msgField = h('div', { class: 'field' }, msgTitle, msg,
    h('div', { class: 'small muted' }, 'Sent to them when you save. Edit it as you like.'),
    h('button', { type: 'button', class: 'btn sm secondary', style: { marginTop: '6px' }, onclick: (e) => { e.preventDefault(); pick++; edited = false; fill(); } }, icon('bot'), 'Suggest another'));
  const f = form([
    { name: 'advance', label: `${first} can take a salary advance (paid back from the next salary)`, type: 'checkbox', value: !!x.advance_eligible },
    { name: 'advance_limit', label: 'Salary advance limit (₦)', type: 'number', inputmode: 'decimal', value: x.advance_limit_kobo ? x.advance_limit_kobo / 100 : '' },
    { name: 'loan', label: `${first} can take a staff loan (paid back over several months)`, type: 'checkbox', value: !!x.loan_eligible },
    { type: 'row', fields: [
      { name: 'loan_limit', label: 'Loan limit (₦)', type: 'number', inputmode: 'decimal', value: x.loan_limit_kobo ? x.loan_limit_kobo / 100 : '' },
      { name: 'max_months', label: 'Longest repayment time', type: 'select', value: String(Math.max(2, x.loan_max_months || 2)), options: Array.from({ length: 11 }, (_, i) => [String(i + 2), `${i + 2} months`]) }] },
    { name: 'cap', label: 'Highest a limit can grow to (₦, optional)', type: 'number', inputmode: 'decimal', value: x.loan_cap_kobo ? x.loan_cap_kobo / 100 : '', help: 'Limits grow when they pay back on time. Leave empty for no ceiling.' },
    { name: 'note', label: 'Private note (staff do not see it)', type: 'textarea', rows: 2, max: 500, value: x.loan_note || '' },
  ], { submitText: 'Save', onSubmit: async (v) => {
    const body = { advance: !!v.advance, advance_limit: v.advance_limit, loan: !!v.loan, loan_limit: v.loan_limit, max_months: Number(v.max_months), cap: v.cap, note: v.note };
    if (!msgField.hidden) body.message = msg.value.trim();
    if (await act(() => put(`/api/admin/loan-people/${x.id}`, body), 'Saved.')) { m.close(); rerender(); }
  } });
  const el = (n) => f.querySelector(`[name=${n}]`);
  const kob = (n) => Math.round(Number(el(n).value || 0) * 100);
  const showIf = (n, on) => { (el(n).closest('.form-row') || el(n).closest('label, .field'))?.toggleAttribute('hidden', !on); };
  // Pick the right kind of message for what this save changes, and fill in the details.
  function fill() {
    const adv = el('advance').checked, loan = el('loan').checked, al = kob('advance_limit'), ll = kob('loan_limit'), months = Number(el('max_months').value);
    showIf('advance_limit', adv); showIf('loan_limit', loan);
    const opened = [adv && !x.advance_eligible && al >= 100000 ? 'salary advances' : null, loan && !x.loan_eligible && ll >= 100000 ? 'staff loans' : null].filter(Boolean);
    const raised = (adv && x.advance_eligible && al > x.advance_limit_kobo) || (loan && x.loan_eligible && (ll > x.loan_limit_kobo || months > x.loan_max_months));
    const closed = [!adv && x.advance_eligible ? 'salary advances' : null, !loan && x.loan_eligible ? 'staff loans' : null].filter(Boolean);
    const list = opened.length ? OPEN_MSGS : raised ? RAISE_MSGS : closed.length ? CLOSE_MSGS : null;
    msgField.hidden = !list;
    if (!list || edited) return;
    const what = [adv && al >= 100000 ? `take a salary advance of up to ${fmt(al / 100, 'NGN')} (paid back from your next salary)` : null,
      loan && ll >= 100000 ? `borrow a staff loan of up to ${fmt(ll / 100, 'NGN')}, paid back over up to ${months} months` : null].filter(Boolean).join(', and ');
    msgTitle.textContent = list === CLOSE_MSGS ? `Message to ${first} (not eligible any more)` : `Message to ${first}`;
    msg.value = list[pick % list.length](first, { what, kinds: opened.join(' and ') || 'borrowing', closed: closed.join(' and ') });
  }
  ['advance', 'loan', 'advance_limit', 'loan_limit', 'max_months'].forEach((n) => { el(n).addEventListener('input', fill); el(n).addEventListener('change', fill); });
  f.querySelector('button[type=submit]').parentElement.before(msgField);
  fill();
  const m = modal(`Borrowing for ${x.full_name}`, h('div', null,
    h('p', { class: 'small muted' }, `Record: paid back on time ${x.loan_on_time} time${x.loan_on_time === 1 ? '' : 's'}, late ${x.loan_late} time${x.loan_late === 1 ? '' : 's'}.`), f));
}

// Open salary advances for everyone who does not have them yet, with one limit and one message.
function openAllModal() {
  const msg = h('textarea', { rows: 4, maxlength: 1500, placeholder: 'Leave empty to send the standard message (each person sees the amount in their own currency).' });
  const m = modal('Open salary advances for everyone', h('div', null,
    h('p', { class: 'small muted' }, 'Every active staff member who cannot take a salary advance yet gets one with this limit, and a message. You can change or close it for anyone later.'),
    form([{ name: 'limit', label: 'Salary advance limit for each person (₦)', type: 'number', inputmode: 'decimal', required: true }],
      { submitText: 'Open for everyone', extra: h('label', { class: 'field' }, h('span', null, 'Message (optional)'), msg), onSubmit: async (v) => {
        const r = await act(() => post('/api/admin/loan-people/open-advances', { limit: v.limit, message: msg.value.trim() }));
        if (r) { toast(r.opened ? `Salary advances opened for ${r.opened} ${r.opened === 1 ? 'person' : 'people'}. They have been told.` : 'Everyone can already take a salary advance.', 'success'); m.close(); rerender(); }
      } })));
}

// ======================= Management: expenses =======================
export async function expensesAdmin({ query }) {
  const tab = query.get('tab') || 'pending';
  const r = await get('/api/admin/expenses?status=' + tab);
  const t = tabs([['#/admin/expenses', 'Waiting'], ['#/admin/expenses?tab=approved', 'Paid back'], ['#/admin/expenses?tab=rejected', 'Declined']], tab === 'pending' ? '#/admin/expenses' : '#/admin/expenses?tab=' + tab);
  const decide = async (e, approve) => {
    let note = '';
    if (!approve) { note = prompt('Reason (the staff member will see it):') ?? null; if (note === null) return; }
    if (await act(() => post(`/api/admin/expenses/${e.id}/decide`, { approve, note }), approve ? 'Approved. The money is in their Wallet.' : 'Claim declined.')) rerender();
  };
  return h('div', null, pageHead('Expense claims'), t,
    tab === 'pending' ? h('div', { class: 'alert info' }, 'Open the receipt before you approve. Approving pays the amount into the staff member’s Wallet and asks for your PIN.') : null,
    table([
      { label: 'Staff', render: (e) => h('div', null, h('strong', null, e.full_name), h('div', { class: 'small muted' }, e.staff_no)) },
      { label: 'Spent on', render: (e) => fmtDate(e.spent_on), nowrap: true },
      { label: 'Type', render: (e) => EXP_CAT[e.category] || cap(e.category) },
      { label: 'What for', key: 'description' },
      { label: 'Amount', right: true, render: (e) => h('strong', null, money(e.amount_kobo)) },
      { label: '', render: (e) => h('div', { class: 'actions' },
        h('button', { class: 'btn sm secondary', onclick: () => openFile(e.receipt_file_id) }, icon('eye'), 'Receipt'),
        tab === 'pending' && e.staff_id !== r.me ? [h('button', { class: 'btn sm success', onclick: () => decide(e, true) }, 'Approve'), h('button', { class: 'btn sm secondary', onclick: () => decide(e, false) }, 'Decline')] : null,
        tab !== 'pending' ? h('span', { class: 'small muted' }, `${e.decided_by_name || ''} · ${fmtDate(e.decided_at)}${e.decision_note ? ' · ' + e.decision_note : ''}`) : null) },
    ], r.items, { empty: tab === 'pending' ? 'No claims waiting.' : 'Nothing here.' }));
}

// ======================= Management: training =======================
export async function trainingAdmin() {
  const [r, d] = await Promise.all([get('/api/admin/trainings'), get('/api/departments')]);
  return h('div', null, pageHead('Training & onboarding', h('button', { class: 'btn', onclick: () => trainingEditor(null, d.departments) }, icon('plus'), 'New document')),
    h('p', { class: 'muted' }, 'Publish onboarding guides, product training and how-to documents. Staff read each one and confirm it. You can see who has not read it yet and remind them.'),
    table([
      { label: 'Title', render: (t) => h('div', null, h('strong', null, t.title), t.archived ? h('span', { class: 'pill' }, 'Archived') : null, t.summary ? h('div', { class: 'small muted' }, t.summary) : null) },
      { label: 'For', render: (t) => t.department_name || 'Everyone' },
      { label: 'Read', render: (t) => h('div', null, `${t.read_count} of ${t.audience_count}`, progress(t.audience_count ? Math.round((t.read_count / t.audience_count) * 100) : 0)) },
      { label: '', render: (t) => h('div', { class: 'actions' },
        h('button', { class: 'btn sm secondary', onclick: () => readersModal(t) }, icon('users'), 'Who read it'),
        h('button', { class: 'btn sm secondary', onclick: () => trainingEditor(t, d.departments) }, icon('pencil'), 'Edit'),
        h('button', { class: 'btn sm secondary', onclick: async () => { if (await act(() => put('/api/admin/trainings/' + t.id, { archived: !t.archived }), t.archived ? 'Document restored.' : 'Document archived.')) rerender(); } }, t.archived ? 'Restore' : 'Archive')) },
    ], r.items, { empty: 'No training documents yet. Add your first one, for example a welcome guide for new staff.' }));
}

async function trainingEditor(t, departments) {
  const full = t ? (await get(`/api/admin/trainings/${t.id}/readers`)).training : null;
  const title = h('input', { value: full?.title || '', placeholder: 'e.g. Welcome to RichNation: your first week' });
  const summary = h('input', { value: full?.summary || '', placeholder: 'One line about what this covers' });
  const dep = h('select', null, h('option', { value: '' }, 'Everyone'), departments.map((x) => h('option', { value: x.id, selected: full?.department_id === x.id }, x.name)));
  const required = h('input', { type: 'checkbox', checked: full ? !!full.required : true });
  const reread = h('input', { type: 'checkbox' });
  let fileId = full?.file_id || null;
  const fileBtn = h('button', { class: 'btn secondary', type: 'button', onclick: async () => {
    const f = await pickFile('.pdf,.doc,.docx,.pptx,image/*'); if (!f) return;
    const up = await act(() => uploadFile(f, 'training'));
    if (up) { fileId = up.id; fileBtn.replaceChildren(icon('check'), ' ', up.filename); }
  } }, icon('upload'), fileId ? ' Replace attached file' : ' Attach a file (optional)');
  const editor = createEditor(full?.content_html || '');
  const m = modal(t ? 'Edit training document' : 'New training document', h('div', null,
    h('div', { class: 'form-row' }, h('label', { class: 'field' }, h('span', null, 'Title'), title), h('label', { class: 'field' }, h('span', null, 'Who must read it'), dep)),
    h('label', { class: 'field' }, h('span', null, 'Short summary'), summary),
    h('div', { class: 'field' }, h('span', null, 'Attached document (PDF, Word, PowerPoint)'), h('div', null, fileBtn)),
    editor.el,
    h('label', { class: 'check field' }, required, h('span', null, 'Required: staff must read and confirm it')),
    t ? h('label', { class: 'check field' }, reread, h('span', null, 'Ask everyone to read it again (use this after a big change)')) : null,
    h('div', { class: 'actions', style: { justifyContent: 'flex-end' } }, h('button', { class: 'btn', onclick: async () => {
      const body = { title: title.value, summary: summary.value, department_id: dep.value || null, required: required.checked, file_id: fileId, content_html: editor.getHtml(), reread: reread.checked };
      if (await act(() => (t ? put('/api/admin/trainings/' + t.id, body) : post('/api/admin/trainings', body)), t ? 'Document saved.' : 'Document published. Staff have been told.')) { m.close(); rerender(); }
    } }, t ? 'Save' : 'Publish'))), { wide: true });
}

async function readersModal(t) {
  const r = await get(`/api/admin/trainings/${t.id}/readers`);
  const notYet = r.items.filter((x) => !x.read_at).length;
  modal(`Who read “${t.title}”`, h('div', null,
    h('p', null, `${r.items.length - notYet} of ${r.items.length} have read it.`),
    notYet && !t.archived ? h('button', { class: 'btn sm', onclick: async () => { const x = await act(() => post(`/api/admin/trainings/${t.id}/remind`)); if (x) toast(`Reminder sent to ${x.reminded} staff.`, 'success'); } }, icon('bell'), `Remind the ${notYet} who have not read it`) : null,
    table([{ label: 'Staff', render: (x) => h('div', null, x.full_name, h('div', { class: 'small muted' }, x.staff_no)) },
      { label: 'Read', render: (x) => (x.read_at ? pill('approved', fmtDate(x.read_at, true)) : pill('pending', 'Not yet')) }], r.items)), { wide: true });
}

// ======================= Management: KPI targets =======================
export async function kpisAdmin({ query }) {
  const month = query.get('month') || monthNow();
  const [r, dir] = await Promise.all([get('/api/admin/kpis?month=' + month), get('/api/directory')]);
  const opts = [];
  for (let i = -6; i <= 2; i++) { const d = new Date(Date.UTC(Number(monthNow().slice(0, 4)), Number(monthNow().slice(5)) - 1 + i, 1)); opts.push(d.toISOString().slice(0, 7)); }
  const pick = h('select', { onchange: (e) => (location.hash = '#/admin/kpis?month=' + e.target.value) }, [...new Set([...opts, month])].sort().reverse().map((m) => h('option', { value: m, selected: m === month }, monthName(m))));
  const canAdd = month >= monthNow();
  const byStaff = new Map();
  for (const k of r.items) { if (!byStaff.has(k.staff_id)) byStaff.set(k.staff_id, []); byStaff.get(k.staff_id).push(k); }
  return h('div', null, pageHead('Targets (KPIs)', pick, canAdd ? h('button', { class: 'btn', onclick: () => kpiEditor(null, month, dir.items.filter((s) => s.id !== me().id), r.can_pay) }, icon('plus'), 'Set a target') : null),
    h('p', { class: 'muted' }, 'Set monthly targets for each person. Staff update their progress; you confirm the final figure and close each target. Targets count for 25 of the 100 points in the performance score. A target can carry performance pay, paid in proportion to what was reached, through the normal payment approval.'),
    byStaff.size ? [...byStaff.values()].map((list) => h('div', { class: 'card', style: { marginBottom: '12px' } },
      h('div', { class: 'card-head' }, h('h3', null, list[0].full_name, h('span', { class: 'small muted' }, ' · ', list[0].staff_no))),
      table([
        { label: 'Target', render: (k) => h('div', null, h('strong', null, k.title), k.staff_note ? h('div', { class: 'small muted' }, 'Staff note: ', k.staff_note) : null) },
        { label: 'Progress', render: (k) => h('div', null, `${(k.actual ?? 0).toLocaleString('en-US')} of ${k.target.toLocaleString('en-US')}${k.unit ? ' ' + k.unit : ''}`, progress(k.achievement)) },
        { label: 'Reached', render: (k) => k.achievement + '%' },
        { label: 'Pay', right: true, render: (k) => (k.reward_kobo ? h('div', null, money(k.status === 'closed' ? k.reward_now_kobo : k.reward_kobo), h('div', { class: 'small muted' }, k.status === 'closed' ? 'Sent for approval' : 'At 100%')) : '—') },
        { label: '', render: (k) => (k.status === 'closed' ? h('span', { class: 'small muted' }, 'Closed by ', k.closed_by_name || '—') : k.staff_id === me().id ? h('span', { class: 'small muted' }, 'Your own target') : h('div', { class: 'actions' },
          h('button', { class: 'btn sm success', onclick: () => closeKpi(k, r.can_pay) }, 'Confirm & close'),
          h('button', { class: 'btn sm secondary', onclick: () => kpiEditor(k, month, [], r.can_pay) }, 'Edit'),
          h('button', { class: 'btn sm secondary', onclick: async () => { if (await confirmBox('Delete this target?', `“${k.title}” for ${k.full_name} will be removed.`, { okText: 'Delete', danger: true }) && (await act(() => del('/api/admin/kpis/' + k.id), 'Target deleted.'))) rerender(); } }, icon('trash')))) },
      ], list))) : h('div', { class: 'card empty' }, canAdd ? 'No targets for this month yet. Press “Set a target”.' : 'No targets were set for this month.'));
}

function kpiEditor(k, month, people, canPay) {
  const fields = [
    k ? null : { name: 'staff_ids', label: 'For', type: 'select', options: [['', '— Choose staff —'], ['all', 'Everyone in this list'], ...people.map((s) => [s.id, `${s.full_name}${s.department_name ? ' · ' + s.department_name : ''}`])], required: true },
    { name: 'title', label: 'Target', value: k?.title || '', required: true, placeholder: 'e.g. New customers signed up' },
    { type: 'row', fields: [
      { name: 'target', label: 'Target number', type: 'number', step: 'any', value: k?.target ?? '', required: true },
      { name: 'unit', label: 'Unit (optional)', value: k?.unit || '', placeholder: 'customers, orders, ₦ sales…' }] },
    { type: 'row', fields: [
      { name: 'weight', label: 'Importance', type: 'select', options: [[1, 'Normal'], [2, 'High (counts double)'], [3, 'Very high (counts triple)']], value: k?.weight ?? 1 },
      canPay ? { name: 'reward', label: 'Performance pay at 100% (₦, optional)', type: 'number', step: '0.01', value: k?.reward_kobo ? k.reward_kobo / 100 : '' } : null].filter(Boolean) },
    k ? { name: 'actual', label: 'Progress so far', type: 'number', step: 'any', value: k.actual ?? '' } : null,
  ].filter(Boolean);
  const m = modal(k ? 'Edit target' : `New target for ${monthName(month)}`, form(fields, { submitText: k ? 'Save' : 'Set target', onSubmit: async (v) => {
    const body = { ...v, month, reward: canPay ? v.reward : k ? k.reward_kobo / 100 : '' };
    if (!k) { if (!v.staff_ids) return toast('Choose who the target is for.', 'error'); body.staff_ids = v.staff_ids === 'all' ? people.map((s) => s.id) : [Number(v.staff_ids)]; }
    if (await act(() => (k ? put('/api/admin/kpis/' + k.id, body) : post('/api/admin/kpis', body)), k ? 'Target saved.' : 'Target set. The staff member has been told.')) { m.close(); rerender(); }
  } }));
}

function closeKpi(k, canPay) {
  const m = modal('Confirm the final figure', h('div', null,
    h('p', null, `${k.full_name} · ${k.title}. Target: ${k.target.toLocaleString('en-US')}${k.unit ? ' ' + k.unit : ''}.`),
    k.reward_kobo && !canPay ? h('div', { class: 'alert info' }, 'This target carries performance pay, so Finance or an admin must close it.') : null,
    form([{ name: 'actual', label: 'Final figure', type: 'number', step: 'any', value: k.actual ?? '', required: true, help: k.reward_kobo ? 'The performance pay is worked out from this and sent for payment approval.' : '' }],
      { submitText: 'Confirm & close', onSubmit: async (v) => {
        const x = await act(() => post(`/api/admin/kpis/${k.id}/close`, v));
        if (x) { toast(x.pay_kobo ? `Closed at ${x.achievement}%. Performance pay sent for approval.` : `Closed at ${x.achievement}%.`, 'success'); m.close(); rerender(); }
      } })));
}


