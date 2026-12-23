// Stage 4: shift rota and swaps, company items, staff of the month, suggestion box, staff surveys,
// leaving the company (exit checklist, final pay, clearance letter) and the accountant's Excel file.
import { h, fmtDate, cap, pill, toast, modal, confirmBox, form, table, tabs, pageHead } from './ui.js';
import { icon } from './icons.js';
import { get, post, put, del, act, download, fileUrl } from './api.js';
import { money, fmt } from './money.js';
import { state, rerender, hasRole } from './app.js';

const me = () => state.me.user;
const lagosToday = () => new Date(Date.now() + 3600e3).toISOString().slice(0, 10);
const monthNow = () => lagosToday().slice(0, 7);
const prevMonth = (m) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo - 2, 1)).toISOString().slice(0, 7); };
const monthName = (m) => new Date(m + '-15T12:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const addDays = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const dayShort = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const dayLong = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const naira = (k) => fmt((k || 0) / 100, 'NGN');
const initials = (n) => String(n || '?').split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase();
function avatar(name, photoId, cls = '') {
  const el = h('div', { class: 'avatar ' + cls }, initials(name));
  if (photoId) fileUrl(photoId).then((u) => el.replaceChildren(h('img', { src: u, alt: '' }))).catch(() => {});
  return el;
}
const shiftChip = (s, extra = '') => (s ? h('span', { class: 'shift-chip ' + extra, style: { '--c': s.color } }, h('b', null, s.name), ` ${s.start_time}–${s.end_time}`) : null);
const weekNav = (base, week) => h('div', { class: 'week-nav' },
  h('a', { class: 'btn sm secondary', href: `${base}week=${addDays(week, -7)}`, 'aria-label': 'Previous week' }, icon('back')),
  h('b', null, `Week of ${dayShort(week)}`),
  h('a', { class: 'btn sm secondary', href: `${base}week=${addDays(week, 7)}`, 'aria-label': 'Next week' }, icon('next')));

// ======================= staff: dashboard extras =======================
// Small notices for the dashboard: items to confirm, a survey to answer, and the current Staff of the month.
export async function stage4Dashboard() {
  const [items, surveys, awards, rota] = await Promise.all([
    get('/api/me/items').catch(() => null), get('/api/voice/surveys').catch(() => null), get('/api/awards').catch(() => null), get('/api/rota').catch(() => null)]);
  const out = [];
  if (awards?.latest) {
    const a = awards.latest;
    out.push(h('a', { class: 'card award-card', href: '#/awards' },
      avatar(a.full_name, a.photo_file_id, 'lg'),
      h('div', null, h('div', { class: 'award-label' }, icon('trophy'), ` Staff of the month · ${a.month_name}`),
        h('h3', null, a.staff_id === me().id ? 'Congratulations, it’s you!' : a.full_name),
        h('p', { class: 'small muted' }, [a.position_title, a.department_name].filter(Boolean).join(' · ')))));
  }
  if (items?.to_confirm) out.push(h('a', { class: 'alert warn', href: '#/items' }, icon('key'), h('span', null, h('b', null, `${items.to_confirm} company item${items.to_confirm === 1 ? '' : 's'} given to you.`), ' Please confirm you received them.')));
  if (surveys?.to_answer) out.push(h('a', { class: 'alert info', href: '#/surveys' }, icon('clipboard'), h('span', null, h('b', null, `${surveys.to_answer} staff survey${surveys.to_answer === 1 ? '' : 's'} to answer.`), ' It only takes a minute.')));
  if (rota?.waiting_for_me) out.push(h('a', { class: 'alert warn', href: '#/rota' }, icon('swap'), h('span', null, h('b', null, 'A colleague wants to swap shifts with you.'), ' Open My shifts to answer.')));
  if (rota?.next) out.push(h('a', { class: 'alert info', href: '#/rota' }, icon('clock'), h('span', null, 'Your next shift: ', h('b', null, `${rota.next.day === lagosToday() ? 'today' : dayLong(rota.next.day)}, ${rota.next.name} ${rota.next.start_time}–${rota.next.end_time}`))));
  return out.length ? h('div', { class: 'stage4-dash' }, out) : null;
}

// ======================= staff: my shifts =======================
export async function rotaPage({ query }) {
  const r = await get('/api/rota' + (query.get('week') ? '?week=' + query.get('week') : ''));
  const shift = (id) => r.shifts.find((s) => s.id === id);
  const mine = Object.fromEntries(r.mine.map((c) => [c.day, c]));
  const swapFor = (cell) => r.swaps.find((w) => ['colleague', 'manager'].includes(w.status) && (w.from_rota_id === cell.id || w.to_rota_id === cell.id));
  const grid = h('div', { class: 'card' }, h('ul', { class: 'list rota-mine' }, r.days.map((d) => {
    const c = mine[d];
    const past = d < r.today;
    const pending = c && swapFor(c);
    return h('li', { class: d === r.today ? 'today' : '' },
      h('div', { class: 'rota-day' }, h('b', null, dayShort(d)), d === r.today ? pill('active', 'Today') : null),
      c ? h('div', { class: 'rota-cell' }, shiftChip(shift(c.shift_id)), c.note ? h('div', { class: 'small muted' }, c.note) : null) : h('span', { class: 'muted' }, 'Day off'),
      c && !past && !pending && r.team.length ? h('button', { class: 'btn sm secondary', onclick: () => swapModal(r, c) }, icon('swap'), 'Swap') : pending ? pill('pending', 'Swap waiting') : null);
  })));
  const swapRows = r.swaps.length ? h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Swap requests')),
    h('ul', { class: 'list' }, r.swaps.map((w) => {
      const mineFrom = w.from_staff_id === r.me;
      const text = mineFrom ? `You asked ${w.to_name}: you take their ${dayShort(w.to_day)} ${shift(w.to_shift)?.name || ''} shift, they take your ${dayShort(w.from_day)} ${shift(w.from_shift)?.name || ''} shift.`
        : `${w.from_name} asks: you take their ${dayShort(w.from_day)} ${shift(w.from_shift)?.name || ''} shift, they take your ${dayShort(w.to_day)} ${shift(w.to_shift)?.name || ''} shift.`;
      const st = { colleague: ['pending', mineFrom ? 'Waiting for colleague' : 'Waiting for you'], manager: ['pending', 'Waiting for manager'], approved: ['approved', 'Approved'], declined: ['rejected', 'Not approved'], cancelled: ['', 'Cancelled'] }[w.status];
      return h('li', { class: 'swap-row' }, h('div', null, h('div', null, text), w.reason ? h('div', { class: 'small muted' }, 'Reason: ', w.reason) : null, w.decision_note ? h('div', { class: 'small muted' }, 'Manager: ', w.decision_note) : null),
        h('div', { class: 'actions' }, pill(st[0], st[1]),
          w.status === 'colleague' && !mineFrom ? [
            h('button', { class: 'btn sm success', onclick: async () => { if (await act(() => post(`/api/rota/swaps/${w.id}/answer`, { accept: true }), 'Agreed. A manager will now approve it.')) rerender(); } }, 'Agree'),
            h('button', { class: 'btn sm secondary', onclick: async () => { if (await act(() => post(`/api/rota/swaps/${w.id}/answer`, { accept: false }), 'Declined.')) rerender(); } }, 'Decline')] : null,
          ['colleague', 'manager'].includes(w.status) && mineFrom ? h('button', { class: 'btn sm ghost', onclick: async () => { if (await act(() => post(`/api/rota/swaps/${w.id}/cancel`), 'Request cancelled.')) rerender(); } }, 'Cancel') : null));
    }))) : null;
  return h('div', null, pageHead('My shifts', weekNav('#/rota?', r.week)),
    h('p', { class: 'muted' }, 'Your shifts for the week. To swap a shift, ask a colleague; once they agree, a manager approves it. If you clock in after your shift starts, it counts as late.'),
    grid, swapRows);
}

function swapModal(r, cell) {
  const shift = (id) => r.shifts.find((s) => s.id === id);
  const options = r.team.filter((t) => t.day >= r.today && !(t.day === cell.day && t.shift_id === cell.shift_id));
  if (!options.length) return toast('No colleague has a shift you can swap with this week.', 'error');
  const m = modal('Swap a shift', h('div', null,
    h('p', null, 'Your shift: ', h('b', null, dayLong(cell.day)), ' · ', shiftChip(shift(cell.shift_id))),
    form([
      { name: 'to_rota_id', label: 'Swap with', type: 'select', required: true, options: options.map((t) => [t.id, `${t.full_name} · ${dayShort(t.day)} · ${shift(t.shift_id)?.name || ''} ${shift(t.shift_id)?.start_time || ''}`]) },
      { name: 'reason', label: 'Reason (optional)', max: 300, placeholder: 'e.g. Hospital appointment on Tuesday morning' },
    ], { submitText: 'Ask colleague', onSubmit: async (v) => { if (await act(() => post('/api/rota/swaps', { from_rota_id: cell.id, ...v }), 'Request sent to your colleague.')) { m.close(); rerender(); } } })));
}

// ======================= staff: my company items =======================
export async function itemsPage() {
  const r = await get('/api/me/items');
  return h('div', null, pageHead('My company items'),
    h('p', { class: 'muted' }, 'Things the company has given you to use for work. Please confirm each one when you receive it, look after it, and return everything when you leave.'),
    r.items.length ? h('div', { class: 'card' }, h('ul', { class: 'list' }, r.items.map((a) => h('li', { class: 'item-row' },
      h('span', { class: 'training-ico' + (a.confirmed_at ? ' done' : '') }, icon(a.confirmed_at ? 'check' : 'key')),
      h('div', null, h('b', null, a.name), h('div', { class: 'small muted' }, [r.kinds[a.kind], a.tag && `Serial/tag: ${a.tag}`, `Given ${fmtDate(a.assigned_at)}`].filter(Boolean).join(' · ')), a.notes ? h('div', { class: 'small muted' }, a.notes) : null),
      a.confirmed_at ? pill('approved', 'Received') : h('button', { class: 'btn sm', onclick: async () => { if (await act(() => post(`/api/me/items/${a.id}/confirm`), 'Thank you. Marked as received.')) rerender(); } }, icon('check'), 'I received it'))))) : h('div', { class: 'card empty' }, 'No company items are recorded as given to you.'));
}

// ======================= staff: staff of the month =======================
export async function awardsPage() {
  const r = await get('/api/awards');
  return h('div', null, pageHead('Staff of the month'),
    h('p', { class: 'muted' }, 'Each month Management choose one person who stood out. The portal suggests people from their reports, tasks, attendance and targets, and Management make the final choice.'),
    r.items.length ? h('div', { class: 'award-list' }, r.items.map((a, i) => h('div', { class: 'card award-item' + (i === 0 ? ' latest' : '') },
      avatar(a.full_name, a.photo_file_id, i === 0 ? 'lg' : ''),
      h('div', null, h('div', { class: 'award-label' }, icon('trophy'), ' ', a.month_name),
        h('h3', null, a.full_name, a.staff_id === r.me ? ' (you)' : ''),
        h('div', { class: 'small muted' }, [a.position_title, a.department_name].filter(Boolean).join(' · ')),
        h('p', { class: 'award-citation' }, a.citation))))) : h('div', { class: 'card empty' }, 'No one has been chosen yet. It could be you!'));
}

// ======================= staff: suggestion box =======================
export async function suggestionPage() {
  const r = await get('/api/suggestions').catch(() => ({ items: [] }));
  const STATUS = { new: ['', 'Received'], reviewed: ['pending', 'Being looked at'], actioned: ['approved', 'Done'], declined: ['rejected', 'Not going ahead'] };
  return h('div', null, pageHead('Anonymous suggestion box'),
    h('div', { class: 'card' },
      h('div', { class: 'alert info' }, icon('lock'), 'Your name is NOT saved with this message unless you choose to add it. Use it for ideas, complaints or to report wrongdoing safely.'),
      form([
        { name: 'category', label: 'Type', type: 'select', options: ['Suggestion', 'Complaint', 'Report wrongdoing', 'Other'] },
        { name: 'body', label: 'Your message', type: 'textarea', required: true, rows: 7, max: 5000, placeholder: 'Write clearly what happened or what you suggest. Do not include your name if you want to stay anonymous.' },
        { name: 'sign', label: 'Add my name to this message (leave it unticked to stay anonymous)', type: 'checkbox' },
      ], { submitText: 'Send', onSubmit: async (v, f) => { if (await act(() => post('/api/suggestions', v), v.sign ? 'Sent with your name. Thank you.' : 'Sent anonymously. Thank you for speaking up.')) { f.reset(); } } })),
    r.items.length ? h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Answers from Management')),
      h('ul', { class: 'list' }, r.items.map((s) => h('li', { class: 'sugg-shared' },
        h('div', { class: 'small muted' }, `${s.category} · ${fmtDate(s.created_at)}`, s.signed_name ? ` · from ${s.signed_name}` : ''),
        h('p', { class: 'sugg-body' }, s.body),
        h('div', { class: 'sugg-reply' }, h('b', null, 'Management: '), s.reply, ' ', pill(...(STATUS[s.status] || ['', cap(s.status)]))))))) : null);
}

// ======================= staff: surveys =======================
export async function surveysPage() {
  const r = await get('/api/voice/surveys');
  return h('div', null, pageHead('Staff surveys'),
    h('p', { class: 'muted' }, 'Short surveys from Management. Anonymous surveys never save your name with your answers.'),
    r.items.length ? h('div', { class: 'card' }, h('ul', { class: 'list training-list' }, r.items.map((s) => h('li', null,
      h('a', { class: 'training-row', href: '#/surveys/' + s.id },
        h('span', { class: 'training-ico' + (s.done ? ' done' : '') }, icon(s.done ? 'check' : 'clipboard')),
        h('span', null, h('b', null, s.title), h('div', { class: 'small muted' }, s.anonymous ? 'Anonymous' : 'Your name is shown with your answers', s.closes_on ? ` · closes ${fmtDate(s.closes_on)}` : '')),
        s.done ? pill('approved', 'Answered') : s.open ? pill('pending', 'To answer') : pill('', 'Closed')))))) : h('div', { class: 'card empty' }, 'There are no surveys at the moment.'));
}

export async function surveyView({ params }) {
  const { survey: s } = await get('/api/voice/surveys/' + params.id);
  const head = pageHead(s.title, h('a', { class: 'btn secondary', href: '#/surveys' }, icon('back'), 'All surveys'));
  if (s.done) return h('div', null, head, h('div', { class: 'alert success' }, icon('check'), 'Thank you. You have answered this survey.'));
  if (!s.open) return h('div', null, head, h('div', { class: 'alert info' }, 'This survey is closed.'));
  const answers = {};
  const qs = s.questions.map((q, i) => {
    let input;
    if (q.type === 'rating') {
      const row = h('div', { class: 'rate-row', role: 'radiogroup', 'aria-label': q.text });
      for (let n = 1; n <= 5; n++) row.append(h('button', { type: 'button', class: 'rate-btn', 'aria-pressed': 'false', onclick: (e) => { answers[q.id] = n; row.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget))); } }, String(n)));
      input = h('div', null, row, h('div', { class: 'rate-scale small muted' }, h('span', null, '1 = very poor'), h('span', null, '5 = excellent')));
    } else if (q.type === 'choice') {
      input = h('div', { class: 'choice-list' }, q.options.map((o) => h('label', { class: 'check' }, h('input', { type: 'radio', name: q.id, value: o, onchange: () => (answers[q.id] = o) }), h('span', null, o))));
    } else {
      input = h('textarea', { rows: 3, maxlength: 2000, oninput: (e) => (answers[q.id] = e.target.value) });
    }
    return h('div', { class: 'card survey-q' }, h('div', { class: 'survey-q-title' }, h('b', null, `${i + 1}. ${q.text}`), q.required ? null : h('span', { class: 'small muted' }, ' (optional)')), input);
  });
  const send = h('button', { class: 'btn', onclick: async () => {
    send.disabled = true;
    try { if (await act(() => post('/api/voice/surveys/' + s.id, { answers }), 'Thank you for your answers.')) location.hash = '#/surveys'; } finally { send.disabled = false; }
  } }, icon('send'), 'Send my answers');
  return h('div', null, head,
    s.intro ? h('p', null, s.intro) : null,
    h('div', { class: 'alert info' }, icon(s.anonymous ? 'lock' : 'user'), s.anonymous ? 'This survey is anonymous: your name is not saved with your answers.' : 'This survey is not anonymous: Management will see your name with your answers.'),
    qs, h('div', { class: 'actions', style: { justifyContent: 'flex-end' } }, send));
}

// ======================= Management: leaving the company =======================
const REASONS = { resigned: 'Resigned', contract_end: 'End of contract', dismissed: 'Dismissed', retired: 'Retired', other: 'Other' };
const EXIT_STATUS = { open: ['pending', 'In progress'], completed: ['approved', 'Completed'], cancelled: ['', 'Cancelled'] };

export async function startExitModal(s) {
  let people = s ? [s] : (await get('/api/admin/staff')).items.filter((p) => !['exited', 'invited'].includes(p.status) && p.role !== 'super_admin' && p.id !== me().id);
  if (!people.length) return toast('There is no one to start an exit for.', 'error');
  const m = modal('Start an exit', h('div', null,
    h('p', { class: 'muted' }, 'The staff member is told their last day and asked to return company items and hand over their work. They keep using the portal until you complete the exit.'),
    form([
      s ? null : { name: 'staff_id', label: 'Staff member', type: 'select', required: true, options: people.map((p) => [p.id, `${p.full_name} · ${p.staff_no}`]) },
      { type: 'row', fields: [
        { name: 'last_day', label: 'Last working day', type: 'date', required: true, value: lagosToday() },
        { name: 'reason', label: 'Reason', type: 'select', options: Object.entries(REASONS) }] },
      { name: 'note', label: 'Private note (optional)', type: 'textarea', rows: 2, max: 1000, help: 'Only Management can see this.' },
    ].filter(Boolean), { submitText: 'Start exit', onSubmit: async (v) => {
      const r = await act(() => post('/api/admin/exits', { ...v, staff_id: s ? s.id : v.staff_id }), 'Exit started. The staff member has been told.');
      if (r) { m.close(); location.hash = '#/admin/exits/' + r.id; }
    } })));
}

export async function exitsAdmin() {
  const r = await get('/api/admin/exits');
  return h('div', null, pageHead('Leaving the company', h('button', { class: 'btn', onclick: () => startExitModal() }, icon('plus'), 'Start an exit')),
    h('p', { class: 'muted' }, 'A checklist for each person who leaves: company items back, nothing waiting, advance or loan settled, final pay sent, handover done. When everything is ticked you complete the exit and download a clearance letter.'),
    table([
      { label: 'Staff', render: (e) => h('div', null, h('strong', null, e.full_name), h('div', { class: 'small muted' }, [e.staff_no, e.department_name].filter(Boolean).join(' · '))) },
      { label: 'Last day', render: (e) => fmtDate(e.last_day) },
      { label: 'Reason', render: (e) => REASONS[e.reason] || cap(e.reason) },
      { label: 'Status', render: (e) => h('div', null, pill(...EXIT_STATUS[e.status]), e.status === 'open' && e.ready ? h('div', { class: 'small', style: { color: 'var(--green)' } }, 'Ready to complete') : null) },
      { label: 'Final pay', right: true, render: (e) => (e.final_pay_kobo !== null ? naira(e.final_pay_kobo) : '—') },
    ], r.items, { onRow: (e) => (location.hash = '#/admin/exits/' + e.id), empty: 'No one is leaving.' }));
}

export async function exitView({ params }) {
  const r = await get('/api/admin/exits/' + params.id);
  const e = r.exit, c = r.checklist;
  const open = e.status === 'open';
  const mark = (done) => h('span', { class: 'check-mark' + (done ? ' done' : '') }, icon(done ? 'check' : 'x'));
  const autoList = h('ul', { class: 'list checklist' }, c.auto.map((x) => h('li', null, mark(x.done), h('div', null, h('b', null, x.label), h('div', { class: 'small muted' }, x.detail)))));
  const manualList = h('ul', { class: 'list checklist' }, c.manual.map((x) => h('li', null,
    open ? h('input', { type: 'checkbox', checked: x.done, 'aria-label': x.label, onchange: async (ev) => { if (await act(() => post(`/api/admin/exits/${e.id}/tick`, { key: x.key, done: ev.target.checked }))) rerender(); else ev.target.checked = !ev.target.checked; } }) : mark(x.done),
    h('div', null, h('b', null, x.label), x.at ? h('div', { class: 'small muted' }, 'Ticked ', x.at) : null))));
  const settle = async () => {
    const mo = c.money;
    const lines = [`Salary account: ${naira(mo.salary)}`, `Wallet: ${naira(mo.wallet)}`, mo.loan_owed ? `Still owed on an advance or loan: ${naira(mo.loan_owed)} (taken first)` : null].filter(Boolean).join('. ');
    if (!(await confirmBox('Settle final pay?', `${lines}. Their salary is moved to their Wallet, anything owed is taken, and the rest is sent to their bank as a normal withdrawal (another approver may need to approve it).`, { okText: 'Settle final pay' }))) return;
    let res = await act(() => post(`/api/admin/exits/${e.id}/settle`, {}));
    if (res && res.ok === false && res.owed_kobo) {
      if (!(await confirmBox('Pay did not cover the loan', `${naira(res.owed_kobo)} is still owed after their pay was used. Do you want to stop collecting it? It will be recorded as written off.`, { okText: 'Do not collect it', danger: true }))) return rerender();
      res = await act(() => post(`/api/admin/exits/${e.id}/settle`, { write_off: true }));
    }
    if (res?.ok) { toast(res.final_pay_kobo ? `Final pay of ${naira(res.final_pay_kobo)} is waiting in Withdrawals.` : 'Done. There was nothing left to pay.', 'success', 6000); rerender(); }
  };
  const moneyOpen = c.money.salary || c.money.wallet || c.money.loan_owed;
  return h('div', null,
    pageHead(`Exit: ${e.full_name}`, h('a', { class: 'btn ghost', href: '#/admin/exits' }, icon('back'), 'All exits'),
      e.status === 'completed' ? h('button', { class: 'btn', onclick: () => act(() => download(`/api/admin/exits/${e.id}/letter`, `RichNation-clearance-${e.staff_no}.pdf`)) }, icon('download'), 'Clearance letter') : null),
    h('div', { class: 'grid grid-4', style: { marginBottom: '14px' } },
      h('div', { class: 'stat' }, h('div', { class: 'label' }, 'Last day'), h('div', { class: 'value', style: { fontSize: '1.15rem' } }, fmtDate(e.last_day))),
      h('div', { class: 'stat' }, h('div', { class: 'label' }, 'Reason'), h('div', { class: 'value', style: { fontSize: '1.15rem' } }, REASONS[e.reason])),
      h('div', { class: 'stat' }, h('div', { class: 'label' }, 'Status'), h('div', { class: 'value', style: { fontSize: '1.15rem' } }, pill(...EXIT_STATUS[e.status]))),
      h('div', { class: 'stat accent' }, h('div', { class: 'label' }, 'Final pay'), h('div', { class: 'value', style: { fontSize: '1.15rem' } }, e.final_pay_kobo !== null ? naira(e.final_pay_kobo) : 'Not settled'))),
    e.note ? h('div', { class: 'alert info' }, h('b', null, 'Note: '), e.note) : null,
    e.status === 'completed' ? h('div', { class: 'alert success' }, icon('check'), `Completed ${fmtDate(e.completed_at, true)}${e.completed_by_name ? ' by ' + e.completed_by_name : ''}. Reference ${e.ref}. Their portal access has ended.`) : null,
    h('div', { class: 'grid grid-2' },
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Checked by the portal')), autoList,
        open && moneyOpen && state.me.can_approve_money ? h('button', { class: 'btn', onclick: settle }, icon('cash'), 'Settle final pay') : null,
        open && moneyOpen && !state.me.can_approve_money ? h('p', { class: 'small muted' }, 'A payment approver settles the final pay.') : null,
        r.items.length && open ? h('p', { class: 'small' }, h('a', { href: '#/admin/items?q=' + encodeURIComponent(e.full_name) }, 'Record returned items in the Company items register →')) : null),
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Ticked by HR')), manualList)),
    open ? h('div', { class: 'actions', style: { justifyContent: 'space-between', marginTop: '14px' } },
      h('button', { class: 'btn ghost', onclick: async () => { if (await confirmBox('Cancel this exit?', `${e.full_name} stays with the company and is told the exit was cancelled.`, { okText: 'Cancel exit' })) { if (await act(() => post(`/api/admin/exits/${e.id}/cancel`), 'Exit cancelled.')) rerender(); } } }, 'Cancel exit'),
      h('button', { class: 'btn danger', disabled: !c.ready, title: c.ready ? '' : 'Finish every step first', onclick: async () => {
        if (!(await confirmBox('Complete the exit?', `${e.full_name} is signed off: their portal access ends now, future shifts are removed and a clearance letter is made. This cannot be undone.`, { okText: 'Complete exit', danger: true }))) return;
        if (await act(() => post(`/api/admin/exits/${e.id}/complete`), 'Exit completed. The clearance letter is ready.')) rerender();
      } }, icon('check'), 'Complete exit')) : null);
}

// ======================= Management: company items =======================
const KINDS = { laptop: 'Laptop', phone: 'Phone', tablet: 'Tablet', uniform: 'Uniform', key: 'Key', vehicle: 'Vehicle', tool: 'Tool or equipment', other: 'Other' };
const ASSET_STATUS = { available: ['active', 'In store'], assigned: ['pending', 'With staff'], lost: ['rejected', 'Lost'], retired: ['', 'Retired'] };
let staffCache = null;
const currentStaff = async () => (staffCache ||= (await get('/api/admin/staff')).items.filter((p) => !['exited', 'invited'].includes(p.status)));

export async function assetsAdmin({ query }) {
  staffCache = null;
  const status = query.get('status') || '';
  const q = query.get('q') || '';
  const r = await get(`/api/admin/assets?status=${status}&q=${encodeURIComponent(q)}`);
  const search = h('input', { type: 'search', placeholder: 'Search item, serial or person', value: q, style: { maxWidth: '260px' }, onchange: (e) => (location.hash = `#/admin/items?status=${status}&q=${encodeURIComponent(e.target.value)}`) });
  const t = tabs([['#/admin/items', 'All'], ['#/admin/items?status=assigned', 'With staff'], ['#/admin/items?status=available', 'In store'], ['#/admin/items?status=lost', 'Lost'], ['#/admin/items?status=retired', 'Retired']], status ? '#/admin/items?status=' + status : '#/admin/items');
  return h('div', null, pageHead('Company items', search, h('button', { class: 'btn', onclick: () => assetModal() }, icon('plus'), 'Add item')),
    h('div', { class: 'grid grid-3', style: { marginBottom: '14px' } },
      h('div', { class: 'stat' }, h('div', { class: 'label' }, 'With staff'), h('div', { class: 'value' }, r.totals.assigned || 0)),
      h('div', { class: 'stat' }, h('div', { class: 'label' }, 'In store'), h('div', { class: 'value' }, r.totals.available || 0)),
      h('div', { class: 'stat accent' }, h('div', { class: 'label' }, 'Value with staff'), h('div', { class: 'value' }, naira(r.totals.value_out_kobo)))),
    t,
    table([
      { label: 'Item', render: (a) => h('div', null, h('strong', null, a.name), h('div', { class: 'small muted' }, [KINDS[a.kind], a.tag].filter(Boolean).join(' · '))) },
      { label: 'Status', render: (a) => pill(...ASSET_STATUS[a.status]) },
      { label: 'With', render: (a) => (a.holder_name ? h('div', null, a.holder_name, h('div', { class: 'small muted' }, a.confirmed_at ? 'Confirmed received' : 'Not confirmed yet')) : '—') },
      { label: 'Value', right: true, render: (a) => (a.value_kobo ? naira(a.value_kobo) : '—') },
      { label: '', render: (a) => h('div', { class: 'actions' },
        a.status === 'available' ? h('button', { class: 'btn sm', onclick: (ev) => { ev.stopPropagation(); giveModal(a); } }, 'Give') : null,
        a.status === 'assigned' ? h('button', { class: 'btn sm secondary', onclick: (ev) => { ev.stopPropagation(); moveAsset(a, 'return'); } }, 'Returned') : null,
        h('button', { class: 'btn sm ghost', onclick: (ev) => { ev.stopPropagation(); assetDetail(a); } }, 'More')) },
    ], r.items, { empty: 'No items recorded yet. Add laptops, phones, uniforms and keys you give to staff.' }));
}

function assetModal(a = null) {
  const m = modal(a ? 'Edit item' : 'Add a company item', form([
    { type: 'row', fields: [{ name: 'name', label: 'Item', required: true, max: 120, value: a?.name, placeholder: 'e.g. HP laptop' }, { name: 'kind', label: 'Type', type: 'select', value: a?.kind, options: Object.entries(KINDS) }] },
    { type: 'row', fields: [{ name: 'tag', label: 'Serial number or tag (optional)', max: 80, value: a?.tag }, { name: 'value', label: 'Value in ₦ (optional)', type: 'number', inputmode: 'decimal', step: '0.01', value: a ? (a.value_kobo / 100 || '') : '' }] },
    { name: 'notes', label: 'Notes (optional)', type: 'textarea', rows: 2, max: 1000, value: a?.notes, placeholder: 'Condition, accessories, colour…' },
  ], { submitText: a ? 'Save' : 'Add item', onSubmit: async (v) => { if (await act(() => (a ? put('/api/admin/assets/' + a.id, v) : post('/api/admin/assets', v)), a ? 'Saved.' : 'Item added.')) { m.close(); rerender(); } } }));
}

async function giveModal(a) {
  const people = await currentStaff();
  const m = modal(`Give: ${a.name}`, form([
    { name: 'staff_id', label: 'Give to', type: 'select', required: true, options: people.map((p) => [p.id, `${p.full_name} · ${p.staff_no}`]) },
    { name: 'note', label: 'Note (optional)', max: 500, placeholder: 'e.g. With charger and bag' },
  ], { submitText: 'Give item', onSubmit: async (v) => { if (await act(() => post(`/api/admin/assets/${a.id}/move`, { action: 'assign', ...v }), 'Given. They will be asked to confirm they received it.')) { m.close(); rerender(); } } }));
}

async function moveAsset(a, action) {
  const words = { return: ['Record return?', `${a.name} is back from ${a.holder_name}.`, 'Returned'], retire: ['Retire item?', `${a.name} is no longer used (broken or sold).`, 'Retire'], restore: ['Put back in store?', `${a.name} becomes available again.`, 'Put back'] }[action];
  let note = '';
  if (action === 'lost') { note = prompt('What happened? (required)') ?? null; if (note === null) return; }
  else if (!(await confirmBox(words[0], words[1], { okText: words[2] }))) return;
  if (await act(() => post(`/api/admin/assets/${a.id}/move`, { action, note }), 'Updated.')) rerender();
}

async function assetDetail(a) {
  const r = await get(`/api/admin/assets/${a.id}/history`);
  const ACT = { added: 'Added', assigned: 'Given to', confirmed: 'Receipt confirmed by', returned: 'Returned by', lost: 'Marked lost', retired: 'Retired', restored: 'Put back in store' };
  modal(a.name, h('div', null,
    h('p', { class: 'muted' }, [KINDS[a.kind], a.tag, a.value_kobo ? naira(a.value_kobo) : null].filter(Boolean).join(' · ')),
    a.notes ? h('p', null, a.notes) : null,
    h('div', { class: 'actions', style: { marginBottom: '12px' } },
      h('button', { class: 'btn sm secondary', onclick: () => assetModal(a) }, icon('pencil'), 'Edit'),
      ['available', 'assigned'].includes(a.status) ? h('button', { class: 'btn sm secondary', onclick: () => moveAsset(a, 'lost') }, 'Mark lost') : null,
      ['available', 'assigned'].includes(a.status) ? h('button', { class: 'btn sm secondary', onclick: () => moveAsset(a, 'retire') }, 'Retire') : null,
      ['lost', 'retired'].includes(a.status) ? h('button', { class: 'btn sm secondary', onclick: () => moveAsset(a, 'restore') }, 'Put back in store') : null),
    h('h3', null, 'History'),
    h('ul', { class: 'list' }, r.events.map((ev) => h('li', null, h('div', null, h('b', null, ACT[ev.action] || cap(ev.action)), ev.staff_name && ev.action !== 'added' ? ' ' + ev.staff_name : '', ev.note ? h('div', { class: 'small muted' }, ev.note) : null),
      h('div', { class: 'small muted' }, fmtDate(ev.created_at, true), ev.by_name ? ' · by ' + ev.by_name : ''))))), { wide: true });
}

// ======================= Management: shift rota =======================
export async function rotaAdmin({ query }) {
  const tab = query.get('tab') || 'plan';
  const t = tabs([['#/admin/rota', 'Plan the week'], ['#/admin/rota?tab=swaps', 'Swap requests'], ['#/admin/rota?tab=shifts', 'Shift types']], tab === 'plan' ? '#/admin/rota' : '#/admin/rota?tab=' + tab);
  if (tab === 'swaps') return swapsAdmin(t);
  if (tab === 'shifts') return shiftsAdmin(t);
  const dept = query.get('department_id') || '';
  const r = await get(`/api/admin/rota?week=${query.get('week') || ''}&department_id=${dept}`);
  const depts = r.locked_department ? null : (await get('/api/departments')).departments;
  const base = `#/admin/rota?department_id=${dept}&`;
  const live = r.shifts.filter((s) => !s.archived);
  const shift = (id) => r.shifts.find((s) => s.id === id);
  const cells = new Map(r.cells.map((c) => [`${c.staff_id}|${c.day}`, c]));
  const onLeave = (sid, d) => r.leave.some((l) => l.staff_id === sid && l.start_date <= d && l.end_date >= d);
  const today = lagosToday();
  const cellEl = (p, d) => {
    const c = cells.get(`${p.id}|${d}`);
    const past = d < today;
    const sel = h('select', { class: 'rota-select', disabled: past, 'aria-label': `${p.full_name}, ${dayShort(d)}`, style: c ? { '--c': shift(c.shift_id)?.color } : null,
      onchange: async (e) => {
        const res = await act(() => put('/api/admin/rota', { staff_id: p.id, day: d, shift_id: e.target.value ? Number(e.target.value) : null }));
        if (!res) return rerender();
        const s = shift(Number(e.target.value));
        sel.style.setProperty('--c', s ? s.color : 'transparent'); sel.classList.toggle('set', !!s);
      } },
      h('option', { value: '' }, onLeave(p.id, d) ? 'On leave' : 'Off'),
      (c && shift(c.shift_id)?.archived ? [shift(c.shift_id)] : []).concat(live).map((s) => h('option', { value: s.id, selected: c?.shift_id === s.id }, `${s.name} ${s.start_time}`)));
    if (c) sel.classList.add('set');
    return h('td', { class: (d === today ? 'today ' : '') + (onLeave(p.id, d) ? 'leave' : '') }, sel);
  };
  const grid = r.people.length ? h('div', { class: 'table-wrap rota-wrap' }, h('table', { class: 'table rota-table' },
    h('thead', null, h('tr', null, h('th', null, 'Staff'), r.days.map((d) => h('th', { class: d === today ? 'today' : '' }, dayShort(d))))),
    h('tbody', null, r.people.map((p) => h('tr', null, h('td', { class: 'rota-name' }, h('b', null, p.full_name), h('div', { class: 'small muted' }, p.department_name || p.position_title || '')), r.days.map((d) => cellEl(p, d))))))) : h('div', { class: 'card empty' }, 'No staff to plan for.');
  return h('div', null, pageHead('Shift rota', weekNav(base, r.week)), t,
    h('div', { class: 'actions rota-tools' },
      depts ? h('select', { style: { width: 'auto' }, onchange: (e) => (location.hash = `#/admin/rota?department_id=${e.target.value}&week=${r.week}`) },
        h('option', { value: '' }, 'All departments'), depts.map((d) => h('option', { value: d.id, selected: String(d.id) === dept }, d.name))) : null,
      h('button', { class: 'btn sm secondary', onclick: async () => { const x = await act(() => post('/api/admin/rota/copy', { week: r.week, department_id: dept || null })); if (x) { toast(x.added ? `Copied ${x.added} shift(s) from last week.` : 'Nothing to copy: last week is empty or these days are already planned.', x.added ? 'success' : 'info'); rerender(); } } }, icon('copy'), 'Copy last week'),
      h('button', { class: 'btn sm', onclick: async () => { if (!(await confirmBox('Tell staff?', 'Everyone with a shift this week gets a notification that their shifts are ready.', { okText: 'Send' }))) return; const x = await act(() => post('/api/admin/rota/publish', { week: r.week, department_id: dept || null })); if (x) toast(`${x.told} staff member(s) told.`, 'success'); } }, icon('bell'), 'Tell staff'),
      r.swaps_waiting ? h('a', { class: 'btn sm secondary', href: '#/admin/rota?tab=swaps' }, `${r.swaps_waiting} swap(s) to approve`) : null),
    h('p', { class: 'small muted' }, 'Choose a shift in each box; changes save straight away. Staff who clock in after their shift starts are marked late. Days with approved leave are shaded.'),
    h('div', { class: 'rota-legend' }, live.map((s) => shiftChip(s))),
    grid);
}

async function swapsAdmin(t) {
  const r = await get('/api/admin/rota/swaps');
  const shift = (id) => r.shifts.find((s) => s.id === id);
  const decide = async (w, approve) => {
    let note = '';
    if (!approve) { note = prompt('Reason (both staff will see it):') ?? null; if (note === null) return; }
    if (await act(() => post(`/api/admin/rota/swaps/${w.id}/decide`, { approve, note }), approve ? 'Swap approved. The rota is updated.' : 'Swap not approved.')) rerender();
  };
  return h('div', null, pageHead('Shift rota'), t,
    table([
      { label: 'Swap', render: (w) => h('div', null, h('div', null, h('b', null, w.from_name), ` (${dayShort(w.from_day)}, ${shift(w.from_shift)?.name || ''})`), h('div', null, '⇄ ', h('b', null, w.to_name), ` (${dayShort(w.to_day)}, ${shift(w.to_shift)?.name || ''})`)) },
      { label: 'Reason', render: (w) => w.reason || '—' },
      { label: '', render: (w) => ([w.from_staff_id, w.to_staff_id].includes(r.me) ? h('span', { class: 'small muted' }, 'You are part of this swap') : h('div', { class: 'actions' },
        h('button', { class: 'btn sm success', onclick: () => decide(w, true) }, 'Approve'), h('button', { class: 'btn sm secondary', onclick: () => decide(w, false) }, 'Decline'))) },
    ], r.items, { empty: 'No swaps waiting for approval.' }));
}

async function shiftsAdmin(t) {
  const r = await get('/api/admin/shifts');
  const canEdit = hasRole('super_admin', 'admin', 'hr');
  const edit = (s = null) => {
    const m = modal(s ? 'Edit shift' : 'Add a shift type', form([
      { name: 'name', label: 'Name', required: true, max: 40, value: s?.name, placeholder: 'e.g. Morning' },
      { type: 'row', fields: [{ name: 'start_time', label: 'Starts', type: 'time', required: true, value: s?.start_time || '08:00' }, { name: 'end_time', label: 'Ends', type: 'time', required: true, value: s?.end_time || '16:00' }] },
      { name: 'color', label: 'Colour', type: 'color', value: s?.color || '#FD5A02' },
      s ? { name: 'archived', label: 'No longer used (hide it from the planner)', type: 'checkbox', value: !!s.archived } : null,
    ].filter(Boolean), { submitText: 'Save', onSubmit: async (v) => { if (await act(() => (s ? put('/api/admin/shifts/' + s.id, v) : post('/api/admin/shifts', v)), 'Saved.')) { m.close(); rerender(); } } }));
  };
  return h('div', null, pageHead('Shift rota', canEdit ? h('button', { class: 'btn', onclick: () => edit() }, icon('plus'), 'Add shift type') : null), t,
    table([
      { label: 'Shift', render: (s) => shiftChip(s) },
      { label: 'Status', render: (s) => (s.archived ? pill('', 'Not used') : pill('active', 'In use')) },
      canEdit ? { label: '', render: (s) => h('button', { class: 'btn sm secondary', onclick: () => edit(s) }, 'Edit') } : null,
    ].filter(Boolean), r.items));
}

// ======================= Management: staff of the month =======================
export async function awardsAdmin({ query }) {
  const month = query.get('month') || prevMonth(monthNow());
  const [r, all] = await Promise.all([get('/api/admin/awards/candidates?month=' + month), get('/api/awards')]);
  const months = [monthNow(), prevMonth(monthNow()), prevMonth(prevMonth(monthNow()))];
  const pick = h('select', { onchange: (e) => (location.hash = '#/admin/awards?month=' + e.target.value) }, months.map((m) => h('option', { value: m, selected: m === month }, monthName(m))));
  const choose = (c) => {
    const m = modal(`Staff of the month: ${c.full_name}`, form([
      { name: 'citation', label: 'Why they were chosen (everyone will see this)', type: 'textarea', rows: 4, required: true, max: 600, placeholder: 'e.g. Ada sent every report on time, closed 14 orders above target and helped train two new colleagues.' },
      r.can_pay ? { name: 'bonus', label: 'Bonus in ₦ (optional)', type: 'number', inputmode: 'decimal', step: '0.01', help: 'Goes through the normal payment approval before it reaches their Wallet.' } : null,
    ].filter(Boolean), { submitText: 'Announce', onSubmit: async (v) => { if (await act(() => post('/api/admin/awards', { month, staff_id: c.id, ...v }), 'Announced to everyone. Congratulations to them!')) { m.close(); rerender(); } } }));
  };
  const chosen = r.award;
  return h('div', null, pageHead('Staff of the month', pick),
    chosen ? h('div', { class: 'card award-item latest' }, h('div', null, h('div', { class: 'award-label' }, icon('trophy'), ' ', r.month_name),
      h('h3', null, chosen.full_name), h('p', { class: 'award-citation' }, chosen.citation),
      h('div', { class: 'small muted' }, `Chosen by ${chosen.chosen_by_name || 'Management'}`, chosen.score !== null ? ` · score ${chosen.score}` : '', chosen.bonus_kobo ? ` · bonus ${naira(chosen.bonus_kobo)}` : ''),
      !chosen.bonus_kobo ? h('button', { class: 'btn sm ghost', style: { marginTop: '8px' }, onclick: async () => { if (await confirmBox('Remove this award?', 'Use this only to correct a mistake. Staff already received the announcement.', { okText: 'Remove', danger: true })) { if (await act(() => del('/api/admin/awards/' + chosen.id), 'Removed.')) rerender(); } } }, 'Remove') : null))
      : h('div', null,
        h('p', { class: 'muted' }, `Suggested for ${r.month_name}, best first. The score comes from reports, tasks, attendance and targets; you make the final choice.`),
        r.candidates.length ? h('div', { class: 'cand-grid' }, r.candidates.map((c, i) => h('div', { class: 'card cand' },
          h('div', { class: 'cand-top' }, avatar(c.full_name, c.photo_file_id), h('div', null, h('b', null, c.full_name), h('div', { class: 'small muted' }, [c.position_title, c.department_name].filter(Boolean).join(' · '))),
            h('div', { class: 'cand-score' + (i === 0 ? ' top' : '') }, c.score)),
          h('ul', { class: 'small muted cand-parts' }, Object.entries(c.parts).filter(([k]) => k !== 'strikes').map(([, p]) => h('li', null, p.detail)), c.parts.strikes.penalty ? h('li', null, c.parts.strikes.detail) : null),
          h('button', { class: 'btn sm', onclick: () => choose(c) }, icon('trophy'), 'Choose')))) : h('div', { class: 'card empty' }, 'No scores for this month yet.')),
    all.items.length ? h('div', { class: 'card', style: { marginTop: '16px' } }, h('div', { class: 'card-head' }, h('h3', null, 'Past winners')),
      h('ul', { class: 'list' }, all.items.map((a) => h('li', null, h('span', null, h('b', null, a.month_name), ' · ', a.full_name))))) : null);
}

// ======================= Management: suggestion box =======================
export async function suggestionsAdmin() {
  const r = await get('/api/admin/suggestions');
  const LABEL = { new: 'New', reviewed: 'Being looked at', actioned: 'Done', declined: 'Not going ahead' };
  const reply = (s) => {
    const m = modal('Reply', h('div', null, h('p', { class: 'sugg-body' }, s.body),
      form([
        { name: 'status', label: 'Status', type: 'select', value: s.status, options: r.statuses.map((x) => [x, LABEL[x]]) },
        { name: 'reply', label: 'Your reply', type: 'textarea', rows: 4, max: 2000, value: s.reply },
        { name: 'shared', label: 'Show this message and the reply to all staff', type: 'checkbox', value: !!s.shared },
      ], { submitText: 'Save', onSubmit: async (v) => { if (await act(() => post('/api/admin/suggestions/' + s.id, v), v.shared && !s.shared ? 'Saved and shared with staff.' : 'Saved.')) { m.close(); rerender(); } } })));
  };
  return h('div', null, pageHead('Suggestion box'),
    h('div', { class: 'alert info' }, icon('lock'), 'Messages are anonymous unless the writer chose to add their name. The portal does not store who sent them. Only the owner and admins can read this box.'),
    r.items.length ? r.items.map((s) => h('div', { class: 'card' },
      h('div', { class: 'card-head' }, h('strong', null, `${s.category} · ${fmtDate(s.created_at)}`, s.signed_name ? ` · from ${s.signed_name}` : ' · anonymous'),
        h('div', { class: 'actions' }, pill(s.status === 'actioned' ? 'approved' : s.status === 'declined' ? 'rejected' : s.status === 'new' ? 'pending' : '', LABEL[s.status] || cap(s.status)), s.shared ? pill('active', 'Shared') : null,
          h('button', { class: 'btn sm secondary', onclick: () => reply(s) }, icon('reply'), s.reply ? 'Edit reply' : 'Reply'))),
      h('p', { class: 'sugg-body' }, s.body),
      s.reply ? h('div', { class: 'sugg-reply' }, h('b', null, `Reply${s.replied_by_name ? ' by ' + s.replied_by_name : ''}: `), s.reply) : null)) : h('div', { class: 'card empty' }, 'No messages yet.'));
}

// ======================= Management: surveys =======================
export async function surveysAdmin() {
  const r = await get('/api/admin/voice/surveys');
  return h('div', null, pageHead('Staff surveys', h('button', { class: 'btn', onclick: () => surveyEditor() }, icon('plus'), 'New survey')),
    h('p', { class: 'muted' }, 'Ask staff a few quick questions. Anonymous surveys never save who answered what, and results appear once at least 3 people have answered.'),
    table([
      { label: 'Survey', render: (s) => h('div', null, h('strong', null, s.title), h('div', { class: 'small muted' }, [s.anonymous ? 'Anonymous' : 'Named', s.department_name || 'Everyone', `${s.questions.length} question(s)`].join(' · '))) },
      { label: 'Answered', render: (s) => h('div', null, `${s.answered} of ${s.audience}`, h('div', { class: 'meter' }, h('span', { style: { width: Math.min(100, s.audience ? (s.answered / s.audience) * 100 : 0) + '%' } }))) },
      { label: 'Status', render: (s) => (s.open ? pill('active', s.closes_on ? 'Open until ' + fmtDate(s.closes_on) : 'Open') : pill('', 'Closed')) },
      { label: '', render: (s) => h('div', { class: 'actions' },
        h('a', { class: 'btn sm secondary', href: '#/admin/surveys/' + s.id, onclick: (e) => e.stopPropagation() }, 'Results'),
        h('button', { class: 'btn sm ghost', onclick: async (e) => { e.stopPropagation(); if (await act(() => post(`/api/admin/voice/surveys/${s.id}/close`, { reopen: !s.open }), s.open ? 'Survey closed.' : 'Survey reopened.')) rerender(); } }, s.open ? 'Close' : 'Reopen')) },
    ], r.items, { onRow: (s) => (location.hash = '#/admin/surveys/' + s.id), empty: 'No surveys yet.' }));
}

async function surveyEditor() {
  const depts = (await get('/api/departments')).departments;
  const qWrap = h('div', { class: 'q-list' });
  const addQ = (type = 'rating') => {
    const text = h('input', { type: 'text', maxlength: 300, placeholder: 'Question', 'aria-label': 'Question' });
    const kind = h('select', { 'aria-label': 'Answer type' }, [['rating', 'Rating 1 to 5'], ['choice', 'Pick one option'], ['text', 'Written answer']].map(([v, l]) => h('option', { value: v, selected: v === type }, l)));
    const opts = h('textarea', { rows: 3, placeholder: 'One option per line', 'aria-label': 'Options', style: { display: type === 'choice' ? '' : 'none' } });
    const req = h('input', { type: 'checkbox', checked: true });
    kind.onchange = () => { opts.style.display = kind.value === 'choice' ? '' : 'none'; };
    const row = h('div', { class: 'card q-edit' }, h('div', { class: 'form-row' }, text, kind), opts,
      h('div', { class: 'actions', style: { justifyContent: 'space-between' } }, h('label', { class: 'check' }, req, h('span', null, 'Answer required')), h('button', { type: 'button', class: 'btn sm ghost', onclick: () => row.remove() }, icon('trash'), 'Remove')));
    row.read = () => ({ text: text.value, type: kind.value, options: opts.value, required: req.checked });
    qWrap.append(row);
  };
  addQ('rating'); addQ('text');
  const m = modal('New survey', h('div', null,
    form([
      { name: 'title', label: 'Title', required: true, max: 150, placeholder: 'e.g. How are we doing this quarter?' },
      { name: 'intro', label: 'Short introduction (optional)', type: 'textarea', rows: 2, max: 1000 },
      { type: 'row', fields: [
        { name: 'department_id', label: 'Who answers', type: 'select', options: [['', 'Everyone'], ...depts.map((d) => [d.id, d.name])] },
        { name: 'closes_on', label: 'Closes on (optional)', type: 'date' }] },
      { name: 'anonymous', label: 'Anonymous (do not save who answered what)', type: 'checkbox', value: true },
    ], { submitText: 'Send to staff', extra: h('div', null, h('h3', null, 'Questions'), qWrap, h('button', { type: 'button', class: 'btn sm secondary', onclick: () => addQ() }, icon('plus'), 'Add question')),
      onSubmit: async (v) => {
        const questions = [...qWrap.children].map((r) => r.read());
        if (await act(() => post('/api/admin/voice/surveys', { ...v, questions }), 'Survey sent to staff.')) { m.close(); rerender(); }
      } })), { wide: true });
}

export async function surveyResultsPage({ params }) {
  const r = await get(`/api/admin/voice/surveys/${params.id}/results`);
  const s = r.survey;
  const head = pageHead(s.title, h('a', { class: 'btn ghost', href: '#/admin/surveys' }, icon('back'), 'All surveys'));
  if (r.hidden) return h('div', null, head, h('div', { class: 'alert info' }, icon('lock'), `${r.count} answer(s) so far. To protect anonymity, results appear once at least ${r.min} people have answered.`));
  const bar = (n, total, label) => h('div', { class: 'res-bar' }, h('span', { class: 'res-label' }, label), h('div', { class: 'meter' }, h('span', { style: { width: (total ? (n / total) * 100 : 0) + '%' } })), h('span', { class: 'res-n' }, String(n)));
  return h('div', null, head,
    h('p', { class: 'muted' }, `${r.count} answer(s) · ${s.anonymous ? 'anonymous' : 'named'}`),
    r.results.map((q, i) => h('div', { class: 'card' },
      h('div', { class: 'card-head' }, h('h3', null, `${i + 1}. ${q.text}`), h('span', { class: 'small muted' }, `${q.count} answer(s)`)),
      q.type === 'rating' ? h('div', null, h('div', { class: 'res-avg' }, q.average ?? '—', h('span', { class: 'small muted' }, ' / 5 average')), [5, 4, 3, 2, 1].map((n) => bar(q.dist[n - 1], q.count, String(n))))
        : q.type === 'choice' ? h('div', null, q.tally.map((t) => bar(t.n, q.count, t.option)))
          : q.texts.length ? h('ul', { class: 'list' }, q.texts.map((t) => h('li', null, h('p', { class: 'sugg-body', style: { margin: 0 } }, t.text), t.name ? h('div', { class: 'small muted' }, t.name) : null))) : h('p', { class: 'muted' }, 'No written answers.'))));
}

// ======================= Management: accountant's Excel file =======================
export async function exportPage() {
  const months = [];
  for (let m = monthNow(), i = 0; i < 18; i++, m = prevMonth(m)) months.push(m);
  const pick = h('select', { 'aria-label': 'Month' }, months.map((m) => h('option', { value: m }, monthName(m))));
  const btn = h('button', { class: 'btn', onclick: async () => { btn.disabled = true; try { await act(() => download('/api/admin/export?month=' + pick.value, `RichNation-accounts-${pick.value}.xlsx`), 'Downloaded.'); } finally { btn.disabled = false; } } }, icon('download'), 'Download Excel file');
  return h('div', null, pageHead('Accounts for the accountant'),
    h('div', { class: 'card' },
      h('p', null, 'An Excel file with everything money-related for one month: payments, withdrawals to banks, advances and loans, and expense claims, with a summary sheet on top.'),
      h('p', { class: 'small muted' }, 'Bank account numbers show only their last 4 digits. The file is made inside the portal; no outside service sees it.'),
      h('div', { class: 'actions' }, pick, btn)));
}
