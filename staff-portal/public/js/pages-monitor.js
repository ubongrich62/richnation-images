// Chat monitor (Management app, Owner and Admins only): read any chat, including private chats and deleted
// messages, and delete a message for good (needs the PIN). Staff are told about this at the top of Messages.
import { h, pageHead, tabs, fmtDate, confirmBox, initials } from './ui.js';
import { icon } from './icons.js';
import { voicePlayer } from './voice.js';
import { get, post, act, fileUrl } from './api.js';

const TABS = [['#/admin/chats?kind=direct', 'Private chats'], ['#/admin/chats?kind=groups', 'Groups'], ['#/admin/chats?kind=deleted', 'Deleted messages']];
const notice = () => h('div', { class: 'alert info small' }, icon('lock'), ' Only you (the Owner) can open this page, after confirming your password. Staff are not told when you open a chat, and it is not marked as read. Each chat you open is noted in the audit log, which only Owners and Admins can see.');

async function chatList({ query }) {
  const kind = ['direct', 'groups', 'deleted'].includes(query.get('kind')) ? query.get('kind') : 'direct';
  const q = query.get('q') || '';
  const d = await get(`/api/admin/chats?kind=${kind}&q=${encodeURIComponent(q)}`);
  const search = h('form', { class: 'monitor-search', onsubmit: (e) => { e.preventDefault(); location.hash = `#/admin/chats?kind=${kind}&q=${encodeURIComponent(e.target.q.value.trim())}`; } },
    h('input', { name: 'q', type: 'search', value: q, placeholder: 'Search by staff name or group', 'aria-label': 'Search chats' }),
    h('button', { class: 'btn sm secondary', type: 'submit' }, 'Search'));
  return h('div', null,
    pageHead('Chat monitor'),
    notice(),
    tabs(TABS, `#/admin/chats?kind=${kind}`),
    search,
    d.items.length ? h('ul', { class: 'list monitor-list' }, d.items.map((c) => h('li', null,
      h('a', { class: 'monitor-row', href: `#/admin/chats/${c.id}` },
        h('span', { class: 'monitor-ico' }, icon(c.kind === 'direct' ? 'message' : 'users')),
        h('span', { class: 'monitor-main' },
          h('strong', null, c.title),
          h('span', { class: 'small muted' }, c.last_body || ''),
          h('span', { class: 'small muted' }, `${c.messages} message${c.messages === 1 ? '' : 's'}${c.kind !== 'direct' ? ` · ${c.members} members` : ''} · last ${fmtDate(c.last_message_at, true)}`)),
        c.deleted ? h('span', { class: 'pill red' }, `${c.deleted} deleted`) : null)))) 
      : h('div', { class: 'card' }, h('p', { class: 'muted' }, kind === 'deleted' ? 'No deleted messages waiting.' : q ? 'No chats match that search.' : 'No chats yet.')));
}

async function chatView({ params }) {
  const id = params.id;
  const d = await get(`/api/admin/chats/${id}`);
  const list = h('div', { class: 'monitor-msgs' });
  const bubble = (m) => {
    // Every photo and file of the message (one message can hold up to 10).
    const list = m.files || (m.file_id ? [{ id: m.file_id, filename: m.filename, mime: m.mime }] : []);
    const file = m.voice_ms && list.length ? h('div', { class: 'monitor-files' }, voicePlayer({ fileId: list[0].id, ms: m.voice_ms }))
      : list.length ? h('div', { class: 'monitor-files' }, list.map((f) => f.mime?.startsWith('image/')
      ? (() => { const img = h('img', { alt: f.filename || 'Photo', loading: 'lazy' }); fileUrl(f.id).then((u) => { img.src = u; }).catch(() => {}); return h('div', { class: 'monitor-photo' }, img); })()
      : h('button', { class: 'btn sm secondary', type: 'button', onclick: async () => window.open(await fileUrl(f.id), '_blank', 'noopener') }, icon('file'), f.filename || 'File'))) : null;
    const edited = m.edited_at && !m.purged_at ? h('div', { class: 'monitor-flag' }, icon('pencil'), ` Edited ${fmtDate(m.edited_at, true)}. Before: “${m.original_body || ''}”`) : null;
    const row = h('div', { class: 'monitor-msg' + (m.deleted_at ? ' deleted' : '') + (m.purged_at ? ' purged' : '') },
      h('div', { class: 'monitor-head' },
        h('span', { class: 'avatar xs' }, initials(m.sender_name)),
        h('strong', null, m.sender_name), h('span', { class: 'small muted' }, fmtDate(m.created_at, true))),
      m.purged_at ? h('p', { class: 'small muted' }, `Deleted for good by ${m.purged_by_name || 'Management'}, ${fmtDate(m.purged_at, true)}.`)
        : [m.body ? h('p', { class: 'monitor-body' }, m.body) : null, file, edited],
      m.deleted_at && !m.purged_at ? h('div', { class: 'monitor-flag' }, icon('trash'), ` Deleted ${m.deleted_by_sender ? 'by the sender' : `by ${m.deleted_by_name || 'Management'}`}, ${fmtDate(m.deleted_at, true)}. Staff see only “Message deleted”.`) : null,
      !m.purged_at ? h('button', { class: 'btn sm ghost danger monitor-purge', type: 'button', onclick: async () => {
        if (!(await confirmBox('Delete for good?', 'The message' + (list.length > 1 ? ` and its ${list.length} photos or files` : list.length ? ' and its photo or file' : '') + ' will be wiped completely. Nobody, including Management, can bring it back. You will be asked for your PIN.', { okText: 'Delete for good', danger: true }))) return;
        if (await act(() => post(`/api/admin/chats/${id}/messages/${m.id}/purge`), 'Deleted for good.')) {
          row.replaceWith(bubble({ ...m, body: '', file_id: null, files: [], purged_at: new Date().toISOString(), purged_by_name: 'you' }));
        }
      } }, icon('trash'), 'Delete for good') : null);
    return row;
  };
  let oldest = d.items[0]?.id;
  const more = h('button', { class: 'btn sm secondary block', type: 'button', hidden: !d.has_more, onclick: async () => {
    const r = await get(`/api/admin/chats/${id}?before=${oldest}`);
    list.prepend(...r.items.map(bubble)); oldest = r.items[0]?.id || oldest; more.hidden = !r.has_more;
  } }, 'Show older messages');
  list.append(...d.items.map(bubble));
  const deleted = d.items.filter((m) => m.deleted_at && !m.purged_at).length;
  return h('div', null,
    pageHead(d.conversation.title, h('a', { class: 'btn sm secondary', href: '#/admin/chats?kind=' + (d.conversation.kind === 'direct' ? 'direct' : 'groups') }, 'Back')),
    h('p', { class: 'small muted' }, d.conversation.kind === 'direct' ? 'Private chat between ' + d.people.map((p) => p.full_name).join(' and ') + '.' : `Group with ${d.people} members.`,
      deleted ? ` ${deleted} deleted message${deleted === 1 ? '' : 's'} shown in red.` : ''),
    notice(),
    more,
    d.items.length ? list : h('div', { class: 'card' }, h('p', { class: 'muted' }, 'No messages.')));
}

export const monitorRoutes = [['/admin/chats', chatList], ['/admin/chats/:id', chatView]];
