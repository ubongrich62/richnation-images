// Messages and instructions from management (Inbox), the Send message pages,
// and the writing suggestions that are always available to management.
import { h, fmtDate, timeAgo, pill, modal, table, tabs, pageHead, toast, confirmBox, brandLogo } from './ui.js';
import { icon } from './icons.js';
import { get, post, put, act } from './api.js';
import { state, rerender } from './app.js';

const go = (hash) => (location.hash = hash);
const DELIVERY = { portal: 'Portal + phone', email: 'Email only', both: 'Portal + phone + email' };

// ---------------- staff: Inbox ----------------
function statusPill(m) {
  if (m.kind === 'instruction') return m.done_at ? pill('approved', 'Done') : pill('pending', 'To do');
  return m.read_at ? pill('approved', 'Read') : pill('pending', 'New');
}

async function inboxPage({ params, query }) {
  if (params.id) return inboxItem(params.id);
  const tab = query.get('tab') || 'all';
  const r = await get('/api/inbox');
  const items = tab === 'todo' ? r.items.filter((m) => m.kind === 'instruction' && !m.done_at) : r.items;
  const todo = r.items.filter((m) => m.kind === 'instruction' && !m.done_at).length;
  return h('div', null,
    pageHead('Inbox from management'),
    h('p', { class: 'muted' }, 'Messages and instructions sent to you by management. Instructions must be marked as done when you finish them.'),
    tabs([['#/inbox', 'All'], ['#/inbox?tab=todo', `To do (${todo})`]], tab === 'todo' ? '#/inbox?tab=todo' : '#/inbox'),
    items.length ? h('div', { class: 'inbox-list' }, items.map((m) => h('a', { class: 'inbox-item card' + (m.read_at ? '' : ' unread'), href: '#/inbox/' + m.id },
      h('span', { class: 'inbox-ico ' + m.kind }, icon(m.kind === 'instruction' ? 'tasks' : 'envelope')),
      h('span', { class: 'inbox-main' },
        h('strong', null, m.title),
        h('span', { class: 'small muted' }, `${m.kind === 'instruction' ? 'Instruction' : 'Message'} from ${m.author} · ${timeAgo(m.created_at)}${m.due_date ? ' · due ' + fmtDate(m.due_date) : ''}`),
        h('span', { class: 'small preview' }, m.body.replace(/\*\*/g, '').slice(0, 140))),
      statusPill(m))))
      : h('div', { class: 'card empty' }, tab === 'todo' ? 'Nothing to do. Well done!' : 'No messages from management yet.'));
}

async function inboxItem(id) {
  const r = await get('/api/inbox');
  const m = r.items.find((x) => String(x.id) === String(id));
  if (!m) return h('div', { class: 'card empty' }, 'This message was not found. ', h('a', { href: '#/inbox' }, 'Back to Inbox'));
  if (!m.read_at) post(`/api/inbox/${m.id}/read`).then(() => refreshInboxCount()).catch(() => {});
  const overdue = m.kind === 'instruction' && !m.done_at && m.due_date && m.due_date < new Date().toISOString().slice(0, 10);
  return h('div', null,
    pageHead(m.title, h('a', { class: 'btn ghost', href: '#/inbox' }, icon('back'), 'Inbox')),
    h('div', { class: 'card letter' },
      h('div', { class: 'letter-head' },
        brandLogo({ alt: '', width: 92, cls: 'letter-logo' }),
        h('div', null,
          h('div', { class: 'kicker' }, m.kind === 'instruction' ? 'Instruction from management' : 'Message from management'),
          h('div', { class: 'small muted' }, `${m.author}${m.author_title ? ', ' + m.author_title : ''} · ${fmtDate(m.created_at, true)}${m.edited_at ? ` · edited ${fmtDate(m.edited_at, true)}` : ''}`)),
        h('div', { class: 'spacer' }), statusPill(m)),
      m.due_date ? h('div', { class: 'alert ' + (overdue ? 'danger' : 'warn') }, icon('calendar'), ` Due by ${fmtDate(m.due_date)}${overdue ? ' (overdue)' : ''}`) : null,
      h('div', { class: 'letter-body' }, richText(m.body)),
      m.kind === 'instruction'
        ? (m.done_at
          ? h('div', { class: 'alert success' }, icon('check'), ` You marked this as done on ${fmtDate(m.done_at, true)}.`, m.note ? h('div', { class: 'small' }, 'Your note: ' + m.note) : null)
          : h('div', { class: 'actions' }, h('button', { class: 'btn success', onclick: () => doneModal(m) }, icon('check'), 'Mark as done')))
        : null));
}

function doneModal(m) {
  const note = h('textarea', { rows: 3, maxlength: 1000, placeholder: 'Optional: what did you do? (management will see this)' });
  const md = modal('Mark as done', h('div', null,
    h('p', null, `Confirm that you have finished: “${m.title}”.`),
    h('label', { class: 'field' }, h('span', null, 'Note to management'), note),
    h('div', { class: 'actions', style: { justifyContent: 'flex-end' } },
      h('button', { class: 'btn success', onclick: async () => { if (await act(() => post(`/api/inbox/${m.id}/done`, { note: note.value }), 'Marked as done. Management has been told.')) { md.close(); refreshInboxCount(); rerender(); } } }, 'Yes, it is done'))));
}

export async function refreshInboxCount() {
  const r = await get('/api/inbox?unread=1').catch(() => null);
  if (!r) return [];
  document.querySelectorAll('[data-count="inbox"]').forEach((el) => { el.textContent = r.items.length; el.classList.toggle('hidden', !r.items.length); });
  return r.items;
}

// Pop-up when someone opens the portal and has unread messages from management.
let popupOpen = false;
export async function inboxPopup() {
  if (popupOpen) return;
  popupOpen = true;
  const items = await refreshInboxCount();
  if (!items.length || location.hash.startsWith('#/inbox') || !state.me) { popupOpen = false; return; }
  const first = items[0];
  const md = modal(items.length > 1 ? `You have ${items.length} new messages from management` : 'New from management', h('div', { class: 'popup-msg' },
    h('div', { class: 'letter-head' }, h('span', { class: 'inbox-ico ' + first.kind }, icon(first.kind === 'instruction' ? 'tasks' : 'envelope')),
      h('div', null, h('div', { class: 'kicker' }, first.kind === 'instruction' ? 'Instruction' : 'Message'), h('strong', null, first.title),
        h('div', { class: 'small muted' }, `${first.author} · ${timeAgo(first.created_at)}`))),
    h('p', { class: 'preview' }, (first.body.length > 280 ? first.body.slice(0, 280) + '…' : first.body).replace(/\*\*/g, '')),
    h('div', { class: 'actions', style: { justifyContent: 'flex-end' } },
      items.length > 1 ? h('button', { class: 'btn secondary', onclick: () => { md.close(); go('#/inbox'); } }, 'See all') : null,
      h('button', { class: 'btn', onclick: () => { md.close(); go('#/inbox/' + first.id); } }, 'Open', icon('next')))),
  { onClose: () => (popupOpen = false) });
}

// ---------------- management: writing suggestions ----------------
// Always-visible panel: ready ideas to start from, and "Write it for me / Improve my draft".
export function suggestPanel(kind, { getDraft, apply }) {
  const list = h('div', { class: 'ideas' }, h('div', { class: 'spinner' }));
  const out = h('div', { class: 'ai-out hidden' });
  const btn = h('button', { type: 'button', class: 'btn sm shine' }, icon('sparkle'), 'Write it for me');
  const ask = async () => {
    const d = getDraft();
    btn.disabled = true;
    out.classList.remove('hidden');
    out.replaceChildren(h('div', { class: 'typing' }, h('i'), h('i'), h('i')));
    const r = await act(() => post('/api/admin/suggest', { kind, title: d.title, draft: d.body, ai: true }));
    btn.disabled = false;
    if (!r?.text) { out.replaceChildren(h('p', { class: 'small muted' }, 'The writing assistant is not available right now. Use one of the ideas above.')); return; }
    out.replaceChildren(h('div', { class: 'small muted' }, 'Suggestion'), h('div', { class: 'ai-text' }, r.text),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn sm', onclick: () => { apply({ body: r.text }); toast('Suggestion added. Check and edit it before sending.', 'success'); } }, 'Use this'),
        h('button', { type: 'button', class: 'btn sm ghost', onclick: ask }, icon('refresh'), 'Try again')));
  };
  btn.addEventListener('click', ask);
  post('/api/admin/suggest', { kind }).then((r) => list.replaceChildren(...r.ideas.map((i) => h('button', { type: 'button', class: 'idea', onclick: () => apply(i) },
    h('strong', null, i.title), h('span', { class: 'small muted' }, i.body.slice(0, 90) + (i.body.length > 90 ? '…' : '')))))).catch(() => list.replaceChildren());
  return h('aside', { class: 'card suggest-panel' },
    h('h3', null, icon('bulb'), 'Ideas & writing help'),
    h('p', { class: 'small muted' }, 'Tap an idea to start from it, or write your own and let the assistant improve it.'),
    list,
    h('div', { class: 'actions', style: { marginTop: '10px' } }, btn, h('span', { class: 'small muted' }, 'Uses your subject and draft.')),
    out);
}

// Job title box: saved titles to pick from, and a suggested job description as you type.
export function attachJobHelper(titleInput, descInput, nameInput = titleInput?.form?.querySelector('[name=full_name]')) {
  if (!titleInput || !descInput) return;
  const listId = 'job-titles-' + Math.random().toString(36).slice(2, 8);
  const dl = h('datalist', { id: listId });
  titleInput.setAttribute('list', listId);
  titleInput.setAttribute('autocomplete', 'off');
  titleInput.after(dl);
  get('/api/admin/job-titles').then((r) => dl.replaceChildren(...r.items.map((t) => h('option', { value: t })))).catch(() => {});
  const box = h('div', { class: 'jd-suggest hidden' });
  descInput.closest('label')?.after(box) || descInput.after(box);
  let timer = null;
  let lastTitle = '';
  const show = async (useAi = false) => {
    const title = titleInput.value.trim();
    if (title.length < 2) { box.classList.add('hidden'); return; }
    lastTitle = title;
    box.classList.remove('hidden');
    box.replaceChildren(h('div', { class: 'typing' }, h('i'), h('i'), h('i')));
    const r = await post('/api/admin/suggest', { kind: 'job_description', title, name: nameInput?.value?.trim() || '', ai: useAi }).catch(() => null);
    if (!r?.text || titleInput.value.trim() !== lastTitle) { if (!r?.text) box.classList.add('hidden'); return; }
    box.replaceChildren(
      h('div', { class: 'jd-head' }, icon('bulb'), h('strong', null, `Suggested job description for “${title}”`)),
      h('div', { class: 'ai-text' }, r.text),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn sm', onclick: async () => {
          if (descInput.value.trim() && !(await confirmBox('Replace the job description?', 'The text already in the box will be replaced with this suggestion.', { okText: 'Replace' }))) return;
          descInput.value = r.text; descInput.dispatchEvent(new Event('input')); box.classList.add('hidden');
        } }, 'Use this'),
        useAi ? null : h('button', { type: 'button', class: 'btn sm ghost', onclick: () => show(true) }, icon('sparkle'), 'Write a fuller one'),
        h('button', { type: 'button', class: 'btn sm ghost', onclick: () => box.classList.add('hidden') }, 'Hide')));
  };
  titleInput.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => show(false), 650); });
  nameInput?.addEventListener('change', () => { if (titleInput.value.trim()) show(false); });
  titleInput.addEventListener('focus', () => { if (titleInput.value.trim() && box.classList.contains('hidden') && !descInput.value.trim()) show(false); });
}

// ---------------- management: Send message ----------------
async function messagesAdmin({ params }) {
  if (params.id === 'new') return composePage();
  if (params.id) return messageDetail(params.id);
  const r = await get('/api/admin/messages');
  return h('div', null,
    pageHead('Messages & instructions', h('a', { class: 'btn', href: '#/admin/messages/new' }, icon('send'), 'New message')),
    h('p', { class: 'muted' }, 'Send a message or an instruction to everyone, one department or chosen staff. They get it in their Inbox, as a phone notification and (if you choose) by email.'),
    table([
      { label: 'Subject', render: (d) => h('div', null, h('strong', null, d.title), h('div', { class: 'small muted' }, d.kind === 'instruction' ? 'Instruction' : 'Message')) },
      { label: 'Sent to', render: (d) => (d.audience === 'all' ? 'Everyone' : d.audience === 'department' ? d.department_name || 'Department' : 'Chosen staff') },
      { label: 'Delivery', render: (d) => DELIVERY[d.delivery] || d.delivery },
      { label: 'Sent', render: (d) => h('div', null, fmtDate(d.created_at, true), h('div', { class: 'small muted' }, d.author)) },
      { label: 'Read', render: (d) => `${d.read_count} of ${d.total}` },
      { label: 'Done', render: (d) => (d.kind === 'instruction' ? h('strong', { style: { color: d.done_count === d.total ? 'var(--green)' : 'var(--amber)' } }, `${d.done_count} of ${d.total}`) : '—') },
    ], r.items, { onRow: (d) => go('#/admin/messages/' + d.id), empty: 'No messages sent yet. Press “New message” to send your first one.' }));
}

async function messageDetail(id) {
  const r = await get('/api/admin/messages/' + id);
  const d = r.directive;
  const read = r.recipients.filter((x) => x.read_at).length;
  const done = r.recipients.filter((x) => x.done_at).length;
  return h('div', null,
    pageHead(d.title, h('a', { class: 'btn ghost', href: '#/admin/messages' }, icon('back'), 'All messages'),
      d.created_by === state.me.user.id || ['super_admin', 'admin'].includes(state.me.user.role) ? h('button', { class: 'btn secondary', onclick: () => editDirectiveModal(d) }, icon('pencil'), 'Edit') : null),
    h('div', { class: 'grid grid-4' },
      h('div', { class: 'stat' }, h('div', { class: 'label' }, 'Sent to'), h('div', { class: 'value' }, r.recipients.length), h('div', { class: 'sub' }, 'staff')),
      h('div', { class: 'stat' }, h('div', { class: 'label' }, 'Read'), h('div', { class: 'value' }, read)),
      d.kind === 'instruction' ? h('div', { class: 'stat accent' }, h('div', { class: 'label' }, 'Done'), h('div', { class: 'value' }, done), h('div', { class: 'sub' }, d.due_date ? 'Due ' + fmtDate(d.due_date) : 'No due date')) : null,
      h('div', { class: 'stat' }, h('div', { class: 'label' }, 'Emails sent'), h('div', { class: 'value' }, d.delivery === 'portal' ? '—' : d.emailed))),
    h('div', { class: 'card letter' }, h('div', { class: 'small muted' }, `${d.kind === 'instruction' ? 'Instruction' : 'Message'} · ${DELIVERY[d.delivery]} · sent by ${d.author}, ${fmtDate(d.created_at, true)}${d.edited_at ? ` · edited ${fmtDate(d.edited_at, true)}` : ''}`), h('div', { class: 'letter-body' }, richText(d.body)),
      d.edited_at ? h('details', { class: 'original' }, h('summary', null, 'See the original (Management only)'), h('div', { class: 'small muted' }, h('strong', null, d.original_title || d.title)), h('div', { class: 'letter-body' }, richText(d.original_body || ''))) : null),
    table([
      { label: 'Staff', render: (x) => h('div', null, h('strong', null, x.full_name), h('div', { class: 'small muted' }, `${x.staff_no}${x.position_title ? ' · ' + x.position_title : ''}`)) },
      { label: 'Read', render: (x) => (x.read_at ? fmtDate(x.read_at, true) : pill('pending', 'Not yet')) },
      d.kind === 'instruction' ? { label: 'Done', render: (x) => (x.done_at ? h('div', null, pill('approved', fmtDate(x.done_at, true)), x.note ? h('div', { class: 'small' }, x.note) : null) : pill('pending', 'Not yet')) } : null,
    ].filter(Boolean), r.recipients));
}

// Correct a sent message. Staff see "edited" and get a notification; Management can still read the first version.
function editDirectiveModal(d) {
  const title = h('input', { maxlength: 150, required: true, value: d.title });
  const body = h('textarea', { rows: 12, maxlength: 20000, required: true }, d.body);
  const m = modal('Edit message', h('div', null,
    h('p', { class: 'small muted' }, 'Everyone who received it sees the new wording marked “edited” and gets a notification. Emails already sent do not change. Management can still see the original.'),
    h('label', { class: 'field' }, h('span', null, 'Subject'), title),
    h('label', { class: 'field' }, h('span', null, 'Message'), body),
    h('div', { class: 'actions', style: { justifyContent: 'flex-end' } },
      h('button', { class: 'btn secondary', onclick: () => m.close() }, 'Cancel'),
      h('button', { class: 'btn', onclick: async () => { if (await act(() => put('/api/admin/messages/' + d.id, { title: title.value, body: body.value }), 'Message updated. Staff have been told.')) { m.close(); rerender(); } } }, icon('check'), 'Save changes'))), { wide: true });
}

// Shows **text** as bold (without the stars), for messages pasted from documents.
function richText(t) {
  return String(t || '').split(/\*\*([^*\n][^*]*?)\*\*/g).map((part, i) => (i % 2 ? h('strong', null, part) : part.replace(/\*\*/g, '')));
}

async function composePage() {
  const [d, all, cfg] = await Promise.all([get('/api/departments'), get('/api/admin/staff?q=&status='), get('/api/push/config')]);
  const dir = { items: all.items.filter((s) => ['active', 'restricted', 'invited'].includes(s.status) && s.id !== state.me.user.id) };
  let kind = 'message';
  const title = h('input', { maxlength: 150, required: true, placeholder: 'e.g. Team meeting on Friday' });
  const body = h('textarea', { rows: 14, maxlength: 20000, required: true, class: 'grow-box', placeholder: 'Write your message. Be clear about what you want staff to do.' });
  const counter = h('div', { class: 'small muted', style: { textAlign: 'right' } }, '0 / 20,000');
  const grow = () => { body.style.height = 'auto'; body.style.height = Math.min(body.scrollHeight + 4, window.innerHeight * 0.7) + 'px'; counter.textContent = `${body.value.length.toLocaleString('en-GB')} / 20,000`; };
  body.addEventListener('input', grow);
  const due = h('input', { type: 'date' });
  const dueField = h('label', { class: 'field hidden' }, h('span', null, 'Due date (optional)'), due);
  const kindSwitch = h('div', { class: 'seg' },
    ['message', 'instruction'].map((k) => h('button', { type: 'button', class: k === kind ? 'on' : '', onclick: (e) => {
      kind = k;
      kindSwitch.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === e.currentTarget));
      dueField.classList.toggle('hidden', k !== 'instruction');
      panelSlot.replaceChildren(makePanel());
    } }, icon(k === 'instruction' ? 'tasks' : 'envelope'), k === 'instruction' ? 'Instruction (a task to do)' : 'Message')));

  const audience = h('select', null, h('option', { value: 'all' }, 'Everyone'), h('option', { value: 'department' }, 'One department'), h('option', { value: 'staff' }, 'Chosen staff'));
  const dept = h('select', null, d.departments.map((x) => h('option', { value: x.id }, x.name)));
  const deptField = h('label', { class: 'field hidden' }, h('span', null, 'Department'), dept);
  const picked = new Set();
  const search = h('input', { placeholder: 'Search staff…' });
  const people = h('div', { class: 'pick-list' });
  const pickedCount = h('span', { class: 'small muted' }, '0 chosen');
  const drawPeople = () => {
    const q = search.value.trim().toLowerCase();
    people.replaceChildren(...dir.items.filter((s) => !q || `${s.full_name} ${s.department_name || ''} ${s.position_title || ''}`.toLowerCase().includes(q)).map((s) => {
      const cb = h('input', { type: 'checkbox', checked: picked.has(s.id), onchange: () => { cb.checked ? picked.add(s.id) : picked.delete(s.id); pickedCount.textContent = `${picked.size} chosen`; } });
      return h('label', { class: 'check' }, cb, h('span', null, s.full_name, h('span', { class: 'small muted' }, ` ${s.department_name ? '· ' + s.department_name : ''}${s.status === 'invited' ? ' · not logged in yet' : ''}`)));
    }));
  };
  search.addEventListener('input', drawPeople);
  drawPeople();
  const staffField = h('div', { class: 'field hidden' }, h('span', null, 'Choose staff ', pickedCount), search, people);
  audience.addEventListener('change', () => { deptField.classList.toggle('hidden', audience.value !== 'department'); staffField.classList.toggle('hidden', audience.value !== 'staff'); });

  const deliveries = [['both', 'Portal + phone + email', 'Inbox, phone notification and a branded email to their registered address.'],
    ['portal', 'Portal + phone only', 'Inbox and phone notification. No email.'],
    ['email', 'Email only', 'Branded email only. It is also kept in their Inbox for the record.']];
  let delivery = cfg.email_enabled ? 'both' : 'portal';
  const delBox = h('div', { class: 'radio-cards' }, deliveries.map(([v, l, help]) => {
    const off = v !== 'portal' && !cfg.email_enabled;
    const r = h('input', { type: 'radio', name: 'delivery', value: v, checked: v === delivery, disabled: off, onchange: () => (delivery = v) });
    return h('label', { class: 'radio-card' + (off ? ' off' : '') }, r, h('span', null, h('strong', null, l), h('span', { class: 'small muted' }, off ? 'Email is not set up yet (see README: Resend).' : help)));
  }));

  const sendBtn = h('button', { class: 'btn shine', type: 'submit' }, icon('send'), 'Send now');
  const f = h('form', { class: 'card', onsubmit: async (e) => {
    e.preventDefault();
    if (title.value.trim().length < 3) return toast('Please write a subject (at least 3 characters).', 'error');
    if (body.value.trim().length < 2) return toast('Please write the message.', 'error');
    if (audience.value === 'staff' && !picked.size) return toast('Choose at least one staff member.', 'error');
    const who = audience.value === 'all' ? 'everyone' : audience.value === 'department' ? dept.selectedOptions[0]?.textContent : `${picked.size} staff`;
    if (!(await confirmBox('Send this now?', `Your ${kind} “${title.value.trim()}” will go to ${who} (${DELIVERY[delivery].toLowerCase()}).`, { okText: 'Send' }))) return;
    sendBtn.disabled = true;
    const r = await act(() => post('/api/admin/messages', {
      kind, title: title.value, body: body.value, audience: audience.value, delivery,
      department_id: audience.value === 'department' ? Number(dept.value) : null,
      staff_ids: audience.value === 'staff' ? [...picked] : [], due_date: kind === 'instruction' && due.value ? due.value : null,
    }), 'Sent.');
    sendBtn.disabled = false;
    if (r) { toast(`Delivered to ${r.recipients} staff${r.emailing ? '. Emails are on their way.' : '.'}`, 'success', 6000); go('#/admin/messages/' + r.id); }
  } },
    h('label', { class: 'field' }, h('span', null, 'Type'), kindSwitch),
    h('div', { class: 'form-row' }, h('label', { class: 'field' }, h('span', null, 'Send to'), audience), deptField),
    staffField,
    h('label', { class: 'field' }, h('span', null, 'Subject'), title),
    h('label', { class: 'field' }, h('span', null, 'Message'), body, counter),
    dueField,
    h('div', { class: 'field' }, h('span', null, 'How should it reach them?'), delBox),
    h('div', { class: 'actions', style: { justifyContent: 'flex-end' } }, h('a', { class: 'btn ghost', href: '#/admin/messages' }, 'Cancel'), sendBtn));

  const makePanel = () => suggestPanel(kind, {
    getDraft: () => ({ title: title.value, body: body.value }),
    apply: (i) => { if (i.title) title.value = i.title; if (i.body) body.value = i.body; grow(); body.focus(); },
  });
  const panelSlot = h('div', null, makePanel());
  return h('div', null, pageHead('New message', h('a', { class: 'btn ghost', href: '#/admin/messages' }, icon('back'), 'All messages')),
    h('div', { class: 'compose-grid' }, f, panelSlot));
}

export const commsRoutes = [
  ['/inbox', inboxPage],
  ['/inbox/:id', inboxPage],
  ['/admin/messages', messagesAdmin],
  ['/admin/messages/:id', messagesAdmin],
];

