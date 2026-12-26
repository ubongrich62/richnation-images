// "Did you know?" and fun cards: the staff feed, the dashboard card with the "?" bubble, and the Management page.
import { h, pageHead, tabs, fmtDate, timeAgo, pill, modal, confirmBox, toast } from './ui.js';
import { icon } from './icons.js';
import { get, post, put, del, act } from './api.js';

const reload = () => window.dispatchEvent(new HashChangeEvent('hashchange'));
const TAG = { company: 'Did you know? · RichNation', joke: 'Joke time', curiosity: 'Curiosity' };
const REVEAL = { company: 'Show me', joke: 'Tap for the answer', curiosity: 'Tell me' };
const STYLE_FOR = { company: 'night', joke: 'orange', curiosity: 'purple' };
const STYLE_NAME = { '': 'Automatic (by type)', night: 'Black & orange', orange: 'Orange', purple: 'Purple', green: 'Green' };
const STICKERS = ['🤔', '😂', '🤯', '💡', '🌍', '🐒', '🦒', '🐘', '🦁', '🐝', '👑', '🚀', '❤️', '🙏', '🎉', '⭐', '💸', '📚', '🧠', '🍕', '☀️', '🌈'];
// Pages a company card can open with "Show me how".
const PAGES = [['', 'No button'], ['#/loans', 'Advance & loans'], ['#/wallet', 'Wallet'], ['#/payslips', 'Payslips'], ['#/revenue', 'Revenue'], ['#/expenses', 'Expense claims'],
  ['#/performance', 'Performance'], ['#/kpis', 'My targets'], ['#/leave', 'Leave & permission'], ['#/attendance', 'Attendance'], ['#/rota', 'My shifts'], ['#/reports', 'My reports'],
  ['#/tasks', 'Tasks'], ['#/messages', 'Messages'], ['#/inbox', 'Inbox'], ['#/support', 'Support'], ['#/suggestion', 'Suggestion box'], ['#/surveys', 'Surveys'], ['#/awards', 'Staff of the month'],
  ['#/training', 'Training'], ['#/id-card', 'My ID card'], ['#/profile', 'My profile'], ['#/settings', 'Settings & security']];

// One card. x: { kind, topic, emoji, style, question, answer, link, send_id?, counts?, mine? }
export function funCard(x, { reactions = null, open = false, preview = false } = {}) {
  const style = x.style || STYLE_FOR[x.kind];
  const tag = x.kind === 'company' ? TAG.company : `${TAG[x.kind]}${x.topic ? ' · ' + x.topic : ''}`;
  const answer = h('div', { class: 'fun-answer', hidden: !open }, x.answer,
    x.kind === 'company' && x.link ? h('div', null, h('a', { class: 'fun-btn solid', href: x.link }, 'Show me how')) : null);
  const reveal = h('button', { type: 'button', class: 'fun-btn', hidden: open, onclick: () => { answer.hidden = false; reveal.hidden = true; } }, REVEAL[x.kind]);
  let row = null;
  if (reactions && x.send_id) {
    const draw = (counts, mine) => row.replaceChildren(...reactions.map((e) => h('button', { type: 'button', class: 'fun-react' + (mine === e ? ' on' : ''), 'aria-pressed': String(mine === e), 'aria-label': `React ${e}`, onclick: async () => {
      try { const r = await post(`/api/fun/${x.send_id}/react`, { emoji: e }); draw(r.counts, r.mine); } catch (err) { toast(err.message, 'error'); }
    } }, e, counts[e] ? h('span', null, String(counts[e])) : null)));
    row = h('div', { class: 'fun-reacts' });
    draw(x.counts || {}, x.mine);
  }
  return h('article', { class: `fun-card fun-${style}${preview ? ' preview' : ''}` },
    x.kind === 'company' ? h('div', { class: 'fun-mark', 'aria-hidden': 'true' }, '?') : null,
    x.emoji ? h('div', { class: 'fun-emoji', 'aria-hidden': 'true' }, x.emoji) : null,
    h('span', { class: 'fun-tag' }, tag, x.is_new ? h('b', null, ' · New') : null),
    h('h3', { class: 'fun-q' }, x.question),
    reveal, answer, row,
    x.created_at && !preview ? h('div', { class: 'fun-when' }, timeAgo(x.created_at)) : null);
}

// Dashboard: the newest card, and a "?" bubble showing how many are new.
export async function funBlock() {
  let d;
  try { d = await get('/api/fun'); } catch { return null; }
  if (!d.items.length) return null;
  // The bubble lives on the page itself (a moving page would carry it away) and goes when the page changes.
  document.querySelectorAll('.fun-bubble').forEach((b) => b.remove());
  if (d.unseen) {
    const bubble = h('a', { class: 'fun-bubble', href: '#/fun', 'aria-label': `${d.unseen} new fun card${d.unseen === 1 ? '' : 's'}` }, '?', h('i', null, String(d.unseen)));
    document.body.append(bubble);
    window.addEventListener('hashchange', () => bubble.remove(), { once: true });
  }
  return h('div', { class: 'fun-block' },
    h('div', { class: 'card-head' }, h('h3', null, '🤔 Did you know?'), h('a', { href: '#/fun' }, d.unseen > 1 ? `See all (${d.unseen} new)` : 'See all')),
    funCard(d.items[0], { reactions: d.reactions }));
}

async function funPage() {
  const d = await get('/api/fun?seen=1');
  return h('div', null,
    pageHead('Did you know?'),
    h('p', { class: 'muted' }, 'Fun facts about RichNation, clean jokes and curious questions from Management. Tap a card to see the answer, and react with an emoji.'),
    d.items.length ? h('div', { class: 'fun-grid' }, d.items.map((x) => funCard(x, { reactions: d.reactions }))) : h('div', { class: 'card' }, h('p', { class: 'muted' }, 'No cards yet. The first one is coming soon! 🤔')));
}

// ---------- Management ----------
const TABS = [['library', 'Library'], ['suggested', 'Suggested by AI'], ['schedule', 'Schedule'], ['sent', 'Sent & reactions']];
const SOURCE = { default: 'Ready-made', custom: 'Written by Management', ai: 'Written by AI' };

function cardForm(d, x) {
  const v = { kind: x?.kind || 'company', topic: x?.topic ?? 'RichNation', emoji: x?.emoji || '🤔', style: x?.style || '', question: x?.question || '', answer: x?.answer || '', link: x?.link || '' };
  const preview = h('div', { class: 'fun-preview' });
  const draw = () => preview.replaceChildren(funCard({ ...v, question: v.question || 'Your question appears here', answer: v.answer || 'And the answer here.' }, { open: true, preview: true }));
  const field = (label, el, help) => h('label', { class: 'field' }, h('span', null, label), el, help ? h('small', { class: 'muted' }, help) : null);
  const bind = (el, k) => { el.addEventListener('input', () => { v[k] = el.value; draw(); }); el.addEventListener('change', () => { v[k] = el.value; draw(); if (k === 'kind') syncKind(); }); return el; };
  const kind = bind(h('select', null, Object.entries(d.kinds).map(([k, l]) => h('option', { value: k, selected: v.kind === k }, l))), 'kind');
  const topic = bind(h('input', { value: v.topic, maxlength: 40, placeholder: 'For example: Animals, Office, Leadership, Business, Love & life' }), 'topic');
  const emoji = bind(h('input', { value: v.emoji, maxlength: 16, style: { maxWidth: '110px', fontSize: '1.4rem' } }), 'emoji');
  const stickers = h('div', { class: 'fun-stickers' }, STICKERS.map((s) => h('button', { type: 'button', onclick: () => { emoji.value = s; v.emoji = s; draw(); } }, s)));
  const style = bind(h('select', null, ['', ...d.styles].map((s) => h('option', { value: s, selected: v.style === s }, STYLE_NAME[s] || s))), 'style');
  const question = bind(h('textarea', { rows: 2, maxlength: 300, required: true }, v.question), 'question');
  const answer = bind(h('textarea', { rows: 3, maxlength: 600, required: true }, v.answer), 'answer');
  const link = bind(h('select', null, PAGES.map(([p, l]) => h('option', { value: p, selected: v.link === p }, l))), 'link');
  const linkField = field('“Show me how” button opens', link);
  const companyHelp = h('small', { class: 'muted' }, 'Company facts must be true for every staff member. Do not mention amounts or limits.');
  const syncKind = () => {
    const co = v.kind === 'company';
    linkField.hidden = !co; companyHelp.hidden = !co;
    if (!co) { v.link = ''; link.value = ''; if (v.topic === 'RichNation') { v.topic = ''; topic.value = ''; } } else if (!v.topic) { v.topic = 'RichNation'; topic.value = 'RichNation'; }
    draw();
  };
  const f = h('form', { class: 'stack', onsubmit: async (e) => {
    e.preventDefault();
    const ok = await act(() => (x?.id ? put(`/api/admin/fun/cards/${x.id}`, v) : post('/api/admin/fun/cards', v)), x?.status === 'suggested' ? 'Approved and saved.' : 'Saved.');
    if (ok) { m.close(); reload(); }
  } },
    h('div', { class: 'fun-form' },
      h('div', { class: 'stack' },
        h('div', { class: 'form-row' }, field('Type', kind), field('Topic', topic)),
        field('Emoji or sticker', h('div', null, emoji, stickers)),
        field('Colour', style),
        h('label', { class: 'field' }, h('span', null, 'Question'), question, companyHelp),
        field('Answer (hidden until they tap)', answer),
        linkField),
      h('div', null, h('div', { class: 'small muted', style: { marginBottom: '6px' } }, 'Preview'), preview)),
    h('div', { class: 'actions', style: { justifyContent: 'flex-end' } }, h('button', { class: 'btn', type: 'submit' }, icon('check'), x?.status === 'suggested' ? 'Approve and save' : 'Save')));
  syncKind();
  const m = modal(x?.id ? (x.status === 'suggested' ? 'Check this suggestion' : 'Edit card') : 'New card', f, { wide: true });
}

async function sendCard(x) {
  if (!(await confirmBox('Send this card to everyone now?', `“${x.question}” goes to every staff member as a notification and on their dashboard.`, { okText: 'Send now' }))) return;
  const r = await act(() => post(`/api/admin/fun/cards/${x.id}/send`, {}));
  if (r) { toast(`Sent to ${r.recipients} staff (${r.phones} phone${r.phones === 1 ? '' : 's'}).`, 'success'); reload(); }
}

function cardRow(d, x) {
  return h('div', { class: 'fun-row' },
    h('div', { class: 'fun-row-emoji', 'aria-hidden': 'true' }, x.emoji || '✨'),
    h('div', { class: 'fun-row-text' },
      h('strong', null, x.question),
      h('div', { class: 'small' }, x.answer),
      h('div', { class: 'small muted' }, [d.kinds[x.kind], x.topic && x.kind !== 'company' ? x.topic : '', SOURCE[x.source] || x.source, x.last_sent_at ? `sent ${x.sent_count} time${x.sent_count === 1 ? '' : 's'}, last ${fmtDate(x.last_sent_at)}` : 'not sent yet'].filter(Boolean).join(' · '))),
    h('div', { class: 'actions' },
      x.status === 'off' ? pill('rejected', 'Off') : null,
      x.status === 'suggested'
        ? h('button', { class: 'btn sm success', onclick: async () => { if (await act(() => put(`/api/admin/fun/cards/${x.id}`, { status: 'ready' }), 'Approved. It is now in the library.')) reload(); } }, icon('check'), 'Approve')
        : h('button', { class: 'btn sm', onclick: () => sendCard(x) }, icon('send'), 'Send now'),
      h('button', { class: 'btn sm secondary', onclick: () => cardForm(d, x) }, icon('pencil'), x.status === 'suggested' ? 'Edit, then approve' : 'Edit'),
      x.status !== 'suggested' ? h('button', { class: 'btn sm ghost', onclick: async () => { if (await act(() => put(`/api/admin/fun/cards/${x.id}`, { status: x.status === 'off' ? 'ready' : 'off' }), x.status === 'off' ? 'Switched on.' : 'Switched off. It will not be sent automatically.')) reload(); } }, x.status === 'off' ? 'Switch on' : 'Switch off') : null,
      h('button', { class: 'btn sm ghost danger', 'aria-label': 'Delete', onclick: async () => { if (await confirmBox('Delete this card?', 'It disappears from the library and from the staff feed.', { danger: true, okText: 'Delete' }) && (await act(() => del(`/api/admin/fun/cards/${x.id}`), 'Deleted.'))) reload(); } }, icon('trash'))));
}

function aiModal(d) {
  const kind = h('select', null, Object.entries(d.kinds).map(([k, l]) => h('option', { value: k }, l)));
  const topic = h('input', { maxlength: 40, placeholder: 'Optional, for example: animals, football, leadership' });
  const out = h('div');
  modal('Write a card with AI', h('div', { class: 'stack' },
    h('p', { class: 'small muted' }, 'The AI writes a new card and saves it under “Suggested by AI”. Nothing is sent until you approve it. Company facts are only reworded from true facts about the portal.'),
    h('div', { class: 'form-row' }, h('label', { class: 'field' }, h('span', null, 'Type'), kind), h('label', { class: 'field' }, h('span', null, 'Topic'), topic)), out,
    h('div', { class: 'actions', style: { justifyContent: 'flex-end' } }, h('button', { class: 'btn', onclick: async (e) => {
      const b = e.currentTarget; b.disabled = true; out.replaceChildren(h('p', { class: 'small muted' }, 'Writing…'));
      const r = await act(() => post('/api/admin/fun/suggest', { kind: kind.value, topic: topic.value }));
      b.disabled = false;
      out.replaceChildren(r ? h('div', null, funCard({ ...r, kind: r.kind }, { open: true, preview: true }), h('p', { class: 'small muted' }, 'Saved under “Suggested by AI”. Approve it there when you are happy with it.')) : '');
    } }, icon('sparkle'), 'Write a suggestion'))), { wide: true });
}

async function adminFunPage({ query }) {
  const tab = TABS.some(([k]) => k === query.get('tab')) ? query.get('tab') : 'library';
  const kind = query.get('kind') || '';
  const d = await get('/api/admin/fun');
  const suggested = d.cards.filter((x) => x.status === 'suggested');
  const link = (t) => `#/admin/fun?tab=${t}`;
  const head = pageHead('Did You Know? & Fun cards',
    h('button', { class: 'btn secondary sm', onclick: () => cardForm(d, null) }, icon('plus'), 'New card'),
    d.ai ? h('button', { class: 'btn secondary sm', onclick: () => aiModal(d) }, icon('sparkle'), 'Write with AI') : null);
  const intro = h('p', { class: 'muted' }, 'Send company facts, clean jokes and curious questions that make staff smile and show them what the portal can do. Staff get a notification, see the card on their dashboard with a “?” bubble, tap to reveal the answer and react with an emoji.');
  const t = tabs(TABS.map(([k, l]) => [link(k), k === 'suggested' && suggested.length ? `${l} (${suggested.length})` : l]), link(tab));
  let body;
  if (tab === 'schedule') {
    const rows = [['enabled', 'Fun cards are switched on'], ['auto', 'Send a card automatically every weekday at 12 noon (Nigeria time)'], ['ai', 'Let the AI write 3 new suggestions every Monday for you to check']];
    const boxes = rows.map(([k, l]) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: d.settings[k] !== false, 'data-k': k }), h('span', null, l)));
    body = h('div', { class: 'card' },
      h('ul', { class: 'list small' },
        h('li', null, '📅 Monday and Wednesday: a “Did you know?” fact about RichNation'),
        h('li', null, '🌍 Tuesday and Thursday: a curiosity question'),
        h('li', null, '😂 Friday: a joke to end the week with a smile'),
        h('li', null, '🔁 The card sent least often goes next, so everything gets a turn. Cards you switch off are never sent automatically.')),
      h('div', { class: 'word-toggles', style: { marginTop: '12px' } }, boxes),
      h('div', { class: 'actions', style: { marginTop: '12px' } }, h('button', { class: 'btn', onclick: async () => {
        const v = Object.fromEntries(boxes.map((l) => { const b = l.querySelector('input'); return [b.dataset.k, b.checked]; }));
        await act(() => put('/api/admin/fun/settings', v), 'Schedule saved.');
      } }, 'Save schedule')));
  } else if (tab === 'sent') {
    body = h('div', { class: 'card' }, d.log.length ? h('ul', { class: 'list' }, d.log.map((l) => h('li', null, h('div', null,
      h('strong', null, `${l.emoji || ''} ${l.question}`),
      h('div', { class: 'small muted' }, `${d.kinds[l.kind]} · ${fmtDate(l.created_at, true)} · ${l.recipients} staff · ${l.pushed || 0} phone${l.pushed === 1 ? '' : 's'} · ${l.sent_by_name ? 'sent by ' + l.sent_by_name : 'automatic'}`),
      h('div', { class: 'small' }, l.reactions ? `Reactions: ${l.breakdown}` : 'No reactions yet'))))) : h('p', { class: 'muted' }, 'Nothing sent yet.'));
  } else if (tab === 'suggested') {
    body = h('div', null, h('p', { class: 'small muted' }, 'Cards written by the AI. Check each one: approve it, edit it or delete it. Nothing here is sent until you approve it.'),
      h('div', { class: 'card' }, suggested.length ? suggested.map((x) => cardRow(d, x)) : h('p', { class: 'muted' }, 'No suggestions waiting.')));
  } else {
    const list = d.cards.filter((x) => x.status !== 'suggested' && (!kind || x.kind === kind));
    const filter = h('div', { class: 'ds-filter' }, h('select', { 'aria-label': 'Show', onchange: (e) => { location.hash = `#/admin/fun?tab=library${e.target.value ? '&kind=' + e.target.value : ''}`; } },
      h('option', { value: '' }, `All cards (${d.cards.length - suggested.length})`), Object.entries(d.kinds).map(([k, l]) => h('option', { value: k, selected: k === kind }, `${l} (${d.cards.filter((x) => x.kind === k && x.status !== 'suggested').length})`))));
    body = h('div', null, filter, h('div', { class: 'card' }, list.length ? list.map((x) => cardRow(d, x)) : h('p', { class: 'muted' }, 'No cards of this type yet.')));
  }
  return h('div', null, head, intro, t, body);
}

export const funRoutes = [['/fun', funPage], ['/admin/fun', adminFunPage]];
