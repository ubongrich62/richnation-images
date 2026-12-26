// Management: Main accounts (fixed salary locked until payday; performance pay building up to the payment
// minimum) and salary deductions with staff replies.
import { h, fmtDate, pill, toast, modal, confirmBox, form, table, tabs, pageHead } from './ui.js';
import { icon } from './icons.js';
import { get, post, act } from './api.js';
import { money, moneyText } from './money.js';
import { rerender } from './app.js';

const DSTATUS = { applied: ['rejected', 'Deducted'], appealed: ['pending', 'Staff replied'], kept: ['draft', 'Kept'], refunded: ['approved', 'Given back'] };

function deductModal(x) {
  const m = modal(`Deduct from ${x.full_name}'s salary`, form([
    { name: 'amount', label: 'Amount (₦)', type: 'number', step: '0.01', min: 1, required: true, help: 'At most half of this month’s salary can be deducted (Management can change this limit in Settings).' },
    { name: 'reason', label: 'Why (shown to the staff member)', type: 'textarea', required: true, minlength: 10, maxlength: 1000, placeholder: 'For example: the weekly sales target of 20 orders was not met (12 orders).' },
    { name: 'advice', label: 'How they can do better (optional)', type: 'textarea', maxlength: 1000, placeholder: 'For example: follow up every customer enquiry the same day.' },
  ], { submitText: 'Deduct', onSubmit: async (v) => {
    if (await act(() => post('/api/admin/deductions', { staff_id: x.id, ...v }), 'Deducted. They have been told why.')) { m.close(); rerender(); }
  } }));
}

async function mainAccounts(head, tabRow) {
  const r = await get('/api/admin/salary');
  const move = async (body, what) => {
    if (!(await confirmBox('Move to Wallet', `Move ${what} into the Wallet? Staff can then withdraw it.`))) return;
    const x = await act(() => post('/api/admin/salary/release', body));
    if (x) { toast(`Moved for ${x.released.length} staff member${x.released.length === 1 ? '' : 's'}.${x.skipped_self ? ' Your own must be moved by another approver.' : ''}`, 'success'); rerender(); }
  };
  const addSalaries = async () => {
    if (!(await confirmBox('Add this month’s salaries', 'Add this month’s salary to the Main account of every fixed-salary staff member who has not had it yet? Salaries are normally added automatically on the 1st; this only adds any that are missing. Someone who joined this month gets nothing until the 1st, unless you add theirs from their row.'))) return;
    const x = await act(() => post('/api/admin/salary/credit', {}));
    if (x) { toast(`${x.credited.length} salary(ies) added.${x.skipped.length ? ` ${x.skipped.length} need an exchange rate first.` : ''}`, 'success'); rerender(); }
  };
  const ready = r.items.filter((x) => x.pay_type === 'performance' && x.reached && x.id !== r.me);
  return h('div', null,
    head(h('button', { class: 'btn secondary', onclick: addSalaries }, icon('cash'), 'Add missing salaries'),
      ready.length ? h('button', { class: 'btn', onclick: () => move({ staff_ids: ready.map((x) => x.id) }, `performance pay for ${ready.length} staff member${ready.length === 1 ? '' : 's'}`) }, icon('send'), `Move all ready (${ready.length})`) : null),
    tabRow,
    h('div', { class: 'alert info' }, `Fixed salaries are added here, locked, on the 1st of each month and move to the Wallet automatically on payday${r.payday ? ` (next: ${fmtDate(r.payday)})` : ''}. Performance pay builds up here; once it reaches `, money(r.target_kobo), ' you are notified and can move it to the Wallet. Total in Main accounts: ', money(r.total_kobo), '.'),
    table([
      { label: 'Staff', render: (x) => h('div', null, h('strong', null, x.full_name), h('div', { class: 'small muted' }, x.staff_no)) },
      { label: 'Pay type', render: (x) => (x.pay_type === 'performance' ? 'Performance' : 'Fixed salary') },
      { label: 'Main account', right: true, render: (x) => h('div', null, h('strong', null, money(x.salary_kobo)),
        x.pay_type === 'performance' ? h('div', { class: 'target-bar' + (x.reached ? ' done' : '') }, h('div', { style: { width: Math.min(100, (x.salary_kobo / x.target_kobo) * 100) + '%' } })) : null) },
      { label: 'Status', render: (x) => (x.pay_type === 'performance' ? (x.reached ? pill('approved', 'Minimum reached') : pill('draft', `${Math.floor((x.salary_kobo / x.target_kobo) * 100)}%`)) : pill('pending', 'Locked until payday')) },
      { label: '', render: (x) => {
        if (x.id === r.me) return h('span', { class: 'small muted' }, 'Your own account');
        return h('div', { class: 'actions' },
          x.pay_type === 'fixed' ? h('button', { class: 'btn sm secondary', onclick: (e) => { e.stopPropagation(); deductModal(x); } }, 'Deduct') : null,
          h('button', { class: 'btn sm', disabled: x.pay_type === 'performance' && !x.reached, onclick: (e) => { e.stopPropagation(); move({ staff_ids: [x.id] }, `${moneyText(x.salary_kobo)} for ${x.full_name}`); } }, x.pay_type === 'fixed' ? 'Release early' : 'Move to Wallet'));
      } },
    ], r.items, { empty: 'No money is waiting in Main accounts.' }));
}

function decideModal(d) {
  const m = modal('Decide on this deduction', h('div', null,
    h('p', null, h('b', null, `${moneyText(d.amount_kobo)} from ${d.full_name}. `), 'Why: ', d.reason),
    d.appeal ? h('div', { class: 'alert info' }, h('b', null, 'Their reply: '), d.appeal) : null,
    form([{ name: 'note', label: 'Message to the staff member', type: 'textarea', maxlength: 1000, help: 'Required if you keep the deduction.' }], {
      submitText: 'Keep the deduction',
      extra: h('button', { type: 'button', class: 'btn secondary', onclick: async () => {
        const note = m.box.querySelector('[name=note]').value;
        if (await act(() => post(`/api/admin/deductions/${d.id}/decide`, { refund: true, note }), 'Money given back.')) { m.close(); rerender(); }
      } }, 'Give the money back'),
      onSubmit: async (v) => { if (await act(() => post(`/api/admin/deductions/${d.id}/decide`, { refund: false, note: v.note }), 'Deduction kept. They have been told.')) { m.close(); rerender(); } },
    })), { wide: true });
}

async function deductionsList(head, tabRow) {
  const r = await get('/api/admin/deductions');
  return h('div', null, head(), tabRow,
    h('div', { class: 'alert info' }, `Deduct from a fixed salary from the Main accounts tab. At most ${r.max_pct}% of a month’s salary can be deducted. Staff are told why straight away and can reply once; you then keep it or give the money back.`),
    table([
      { label: 'Date', render: (d) => fmtDate(d.created_at), nowrap: true },
      { label: 'Staff', render: (d) => h('div', null, h('strong', null, d.full_name), h('div', { class: 'small muted' }, d.staff_no)) },
      { label: 'Amount', right: true, render: (d) => money(d.amount_kobo) },
      { label: 'Why', render: (d) => h('div', null, d.reason, d.appeal ? h('div', { class: 'small' }, h('b', null, 'Reply: '), d.appeal) : null, d.decision_note ? h('div', { class: 'small muted' }, `${d.decided_by_name}: ${d.decision_note}`) : null) },
      { label: 'Status', render: (d) => pill(...DSTATUS[d.status]) },
      { label: 'By', render: (d) => d.created_by_name },
      { label: '', render: (d) => (['applied', 'appealed'].includes(d.status) && d.staff_id !== r.me ? h('button', { class: 'btn sm' + (d.status === 'appealed' ? '' : ' secondary'), onclick: (e) => { e.stopPropagation(); decideModal(d); } }, d.status === 'appealed' ? 'Review reply' : 'Give back') : null) },
    ], r.items, { empty: 'No deductions yet.' }));
}

export async function mainAccountsPage({ query }) {
  const tab = query.get('tab') === 'deductions' ? 'deductions' : 'main';
  const tabRow = tabs([['#/admin/main', 'Main accounts'], ['#/admin/main?tab=deductions', 'Deductions']], tab === 'main' ? '#/admin/main' : '#/admin/main?tab=deductions');
  const head = (...btns) => pageHead('Main accounts', ...btns);
  return tab === 'deductions' ? deductionsList(head, tabRow) : mainAccounts(head, tabRow);
}
