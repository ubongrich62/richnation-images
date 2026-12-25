// Management: Daily Word & Greetings. Automatic Bible verses and greetings for every staff member.
import { h, pageHead, tabs, fmtDate, pill, modal, confirmBox, toast } from './ui.js';
import { icon } from './icons.js';
import { get, post, put, del, act } from './api.js';
import { state } from './app.js';

const TABS = [['messages', 'Messages'], ['suggested', 'Suggestions'], ['settings', 'Settings'], ['history', 'Sent']];
const SOURCE = { default: 'Ready-made', custom: 'Written by Management', ai: 'Written by AI' };
const BROADCAST = ['daily', 'monday', 'wednesday', 'friday', 'saturday', 'sunday', 'christmas', 'newyear_eve', 'newyear', 'good_friday', 'easter', 'workers_day', 'independence'];
const AI_KINDS = ['daily', 'monday', 'wednesday', 'friday', 'saturday', 'sunday'];
const reload = () => window.dispatchEvent(new HashChangeEvent('hashchange'));

function itemForm(d, x, done) {
  const f = h('form', { class: 'stack', onsubmit: async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(f));
    const ok = await act(() => (x?.id ? put(`/api/admin/word/items/${x.id}`, v) : post('/api/admin/word/items', v)), x?.id ? (x.status === 'suggested' ? 'Approved and saved.' : 'Saved.') : 'Message added.');
    if (ok) { m.close(); done(); }
  } },
    h('label', { class: 'field' }, h('span', null, 'When it is sent'), h('select', { name: 'kind' }, Object.entries(d.kinds).map(([k, l]) => h('option', { value: k, selected: (x?.kind || 'daily') === k }, l)))),
    h('label', { class: 'field' }, h('span', null, 'Title'), h('input', { name: 'title', required: true, minlength: 3, maxlength: 120, value: x?.title || '' })),
    h('label', { class: 'field' }, h('span', null, 'Message'), h('textarea', { name: 'body', rows: 6, required: true, minlength: 10, maxlength: 2000 }, x?.body || ''),
      h('small', { class: 'muted' }, 'You can use {name} for the staff member’s first name, {company} for the company name and {years} for years at the company.')),
    h('label', { class: 'field' }, h('span', null, 'Bible reference (optional)'), h('input', { name: 'ref', maxlength: 60, value: x?.ref || '', placeholder: 'For example: Colossians 3:23' })),
    h('label', { class: 'field' }, h('span', null, 'Verse, Good News Bible (optional)'), h('textarea', { name: 'verse', rows: 3, maxlength: 800 }, x?.verse || ''),
      h('small', { class: 'muted' }, 'Copy the verse exactly from the Good News Bible.')),
    h('div', { class: 'actions', style: { justifyContent: 'flex-end' } }, h('button', { class: 'btn', type: 'submit' }, icon('check'), x?.status === 'suggested' ? 'Approve and save' : 'Save')));
  const m = modal(x?.id ? (x.status === 'suggested' ? 'Check this suggestion' : 'Edit message') : 'Add a message', f, { wide: true });
}

function itemRow(d, x) {
  return h('div', { class: 'word-item' },
    h('div', { class: 'ds-row' }, h('strong', null, x.title),
      x.status === 'active' ? pill('approved', 'On') : x.status === 'suggested' ? pill('pending', 'Suggestion') : pill('rejected', 'Off'),
      h('span', { class: 'small muted' }, `${d.kinds[x.kind] || x.kind} · ${SOURCE[x.source] || x.source}`)),
    h('p', { class: 'word-body' }, x.body),
    x.verse ? h('blockquote', { class: 'word-verse' }, `“${x.verse}”`, h('cite', null, `${x.ref} (GNB)`)) : null,
    h('div', { class: 'small muted' }, x.last_sent_at ? `Last sent ${fmtDate(x.last_sent_at, true)}` : 'Not sent yet'),
    h('div', { class: 'actions' },
      x.status === 'suggested' ? h('button', { class: 'btn sm success', onclick: async () => { if (await act(() => put(`/api/admin/word/items/${x.id}`, { status: 'active' }), 'Approved. It will be used in turn.')) reload(); } }, icon('check'), 'Approve') : null,
      h('button', { class: 'btn sm secondary', onclick: () => itemForm(d, x, reload) }, icon('pencil'), x.status === 'suggested' ? 'Edit, then approve' : 'Edit'),
      x.status !== 'suggested' ? h('button', { class: 'btn sm ghost', onclick: async () => { if (await act(() => put(`/api/admin/word/items/${x.id}`, { status: x.status === 'active' ? 'off' : 'active' }), x.status === 'active' ? 'Switched off.' : 'Switched on.')) reload(); } }, x.status === 'active' ? 'Switch off' : 'Switch on') : null,
      h('button', { class: 'btn sm ghost danger', onclick: async () => { if (await confirmBox('Delete this message?', 'It will not be sent again.', { danger: true, okText: 'Delete' }) && (await act(() => del(`/api/admin/word/items/${x.id}`), 'Deleted.'))) reload(); } }, icon('trash'), 'Delete')));
}

function sendNowModal(d) {
  const sel = h('select', null, BROADCAST.map((k) => h('option', { value: k }, d.kinds[k])));
  const m = modal('Send a message to everyone now', h('div', { class: 'stack' },
    h('p', { class: 'small muted' }, 'The next message of this type goes to every staff member now, as a notification, on their dashboard and in the RichNation General group (if switched on).'),
    h('label', { class: 'field' }, h('span', null, 'Message type'), sel),
    h('div', { class: 'actions', style: { justifyContent: 'flex-end' } }, h('button', { class: 'btn', onclick: async () => {
      const r = await act(() => post('/api/admin/word/send', { kind: sel.value }));
      if (r) { toast(`Sent to ${r.recipients} staff (${r.phones} phone${r.phones === 1 ? '' : 's'}).`); m.close(); reload(); }
    } }, icon('send'), 'Send now'))));
}

function aiModal(d) {
  const sel = h('select', null, AI_KINDS.map((k) => h('option', { value: k }, d.kinds[k])));
  const out = h('div');
  modal('Write with AI', h('div', { class: 'stack' },
    h('p', { class: 'small muted' }, 'The AI writes a new message and pairs it with a verse from your library (it never writes Bible verses itself). It is saved as a suggestion for you to check.'),
    h('label', { class: 'field' }, h('span', null, 'Message type'), sel), out,
    h('div', { class: 'actions', style: { justifyContent: 'flex-end' } }, h('button', { class: 'btn', onclick: async (e) => {
      e.currentTarget.disabled = true;
      out.replaceChildren(h('p', { class: 'small muted' }, 'Writing…'));
      const r = await act(() => post('/api/admin/word/suggest', { kind: sel.value }));
      e.currentTarget.disabled = false;
      out.replaceChildren(r ? h('div', { class: 'word-item' }, h('strong', null, r.title), h('p', { class: 'word-body' }, r.body), h('blockquote', { class: 'word-verse' }, `“${r.verse}”`, h('cite', null, `${r.ref} (GNB)`)), h('p', { class: 'small muted' }, 'Saved under Suggestions. Approve it there when you are happy with it.')) : '');
    } }, icon('star'), 'Write a suggestion'))), { wide: true });
}

const SETTINGS = [
  ['enabled', 'Send automatic messages (switch everything on or off)'],
  ['daily', 'Word for today (Tuesday, Thursday and Friday, 6 am)'],
  ['monday', 'Monday new week (6 am)'], ['wednesday', 'Wednesday prayer and fasting (6 am)'],
  ['friday', 'Friday weekend greeting (6 pm)'], ['saturday', 'Saturday Sunday-reminder (6 pm)'], ['sunday', 'Sunday morning (6 am)'],
  ['special', 'Special days: Christmas, New Year, Good Friday, Easter, Workers’ Day, Independence Day'],
  ['birthday', 'Birthdays (6 am)'], ['tell_team', 'Tell everyone else when it is someone’s birthday'],
  ['milestones', 'Work milestones: 1 week, every month up to 11 months, every full year'],
  ['post_general', 'Also post in the RichNation General group'],
  ['ai_suggest', 'Let the AI write new suggestions every week'],
  ['ai_auto_use', 'If nobody checks a suggestion within 3 days, use it automatically'],
];

async function wordPage({ query }) {
  const tab = TABS.some(([k]) => k === query.get('tab')) ? query.get('tab') : 'messages';
  const kind = query.get('kind') || '';
  const d = await get(`/api/admin/word?${tab === 'suggested' ? 'status=suggested' : kind ? 'kind=' + kind : ''}`);
  const order = Object.keys(d.kinds);
  d.items.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.id - b.id);
  const link = (t) => `#/admin/word?tab=${t}`;
  const c = d.counts || {};
  const head = pageHead('Daily Word & Greetings',
    h('button', { class: 'btn secondary sm', onclick: () => itemForm(d, null, reload) }, icon('plus'), 'Add message'),
    d.ai ? h('button', { class: 'btn secondary sm', onclick: () => aiModal(d) }, icon('star'), 'Write with AI') : null,
    h('button', { class: 'btn sm', onclick: () => sendNowModal(d) }, icon('send'), 'Send now'));
  const intro = h('p', { class: 'muted' }, 'Bible verses and greetings go to every staff member automatically at 6 am and 6 pm (Nigeria time): as a notification, on their dashboard and in the General group. Birthdays and work milestones are sent at 6 am.');
  const next = h('div', { class: 'alert info small' }, `Today: ${d.next.morning ? d.kinds[d.next.morning] + ' at 6 am' : 'no morning message'}${d.next.evening ? `, ${d.kinds[d.next.evening]} at 6 pm` : ''}. Tomorrow morning: ${d.next.tomorrow ? d.kinds[d.next.tomorrow] : 'none'}.`);
  const t = tabs(TABS.map(([k, l]) => [link(k), k === 'suggested' && c.suggested ? `${l} (${c.suggested})` : l]), link(tab));
  let body;
  if (tab === 'settings') {
    const boxes = SETTINGS.map(([k, l]) => { const b = h('input', { type: 'checkbox', checked: d.settings[k] !== false, 'data-k': k }); return h('label', { class: 'check' }, b, h('span', null, l)); });
    body = h('div', { class: 'card' }, h('div', { class: 'word-toggles' }, boxes),
      h('div', { class: 'actions', style: { marginTop: '12px' } }, h('button', { class: 'btn', onclick: async () => {
        const v = Object.fromEntries(boxes.map((l) => { const b = l.querySelector('input'); return [b.dataset.k, b.checked]; }));
        await act(() => put('/api/admin/word/settings', v), 'Settings saved.');
      } }, 'Save settings')),
      state.me.user.role === 'super_admin' ? h('p', { class: 'small muted', style: { marginTop: '10px' } }, 'Messages are sent once per slot, so pressing nothing twice cannot send them twice.') : null);
  } else if (tab === 'history') {
    body = h('div', { class: 'card' }, d.log.length ? h('ul', { class: 'list' }, d.log.map((l) => h('li', null, h('div', null, h('strong', null, l.title), h('div', { class: 'small muted' },
      `${d.kinds[l.kind] || l.kind} · ${fmtDate(l.created_at, true)} · ${l.recipients} staff · ${l.pushed || 0} phone${l.pushed === 1 ? '' : 's'}${l.sent_by_name ? ` · sent by ${l.sent_by_name}` : ' · automatic'}${l.source === 'ai' ? ' · written by AI' : ''}`), l.push_note ? h('div', { class: 'small', style: { color: 'var(--danger, #c0392b)' } }, l.push_note) : null)))) : h('p', { class: 'muted' }, 'Nothing sent yet.'));
  } else {
    const filter = tab === 'messages' ? h('div', { class: 'ds-filter' }, h('select', { 'aria-label': 'Show', onchange: (e) => { location.hash = `#/admin/word?tab=messages${e.target.value ? '&kind=' + e.target.value : ''}`; } },
      h('option', { value: '' }, 'All message types'), Object.entries(d.kinds).map(([k, l]) => h('option', { value: k, selected: k === kind }, l)))) : null;
    body = h('div', null, filter,
      tab === 'suggested' ? h('p', { class: 'small muted' }, d.settings.ai_auto_use ? 'Suggestions written by the AI. Approve, edit or delete them. Any you have not checked after 3 days are used automatically.' : 'Suggestions written by the AI. They are only used after you approve them.') : null,
      h('div', { class: 'card' }, d.items.length ? d.items.map((x) => itemRow(d, x)) : h('p', { class: 'muted' }, tab === 'suggested' ? 'No suggestions waiting.' : 'No messages of this type yet.')));
  }
  return h('div', null, head, intro, next, t, body, h('p', { class: 'word-notice' }, d.notice));
}

export const wordRoutes = [['/admin/word', wordPage]];
