// Messages: Telegram-style chat with animated bubbles, replies, reactions, read ticks,
// "typing…", online / last seen, pictures, and a chat look that Management and staff can customise.
import { h, mount, modal, toast, initials, ROLE_LABEL, confirmBox, pageHead } from './ui.js';
import { icon } from './icons.js';
import { get, post, put, del, act, uploadFile, pickFile, pickFiles, openFile, fileUrl, onLive } from './api.js';
import { state, setCounts } from './app.js';
import { voicePlayer, holdToRecord, voiceSupported } from './voice.js';

const go = (hash) => (location.hash = hash);
const user = () => state.me.user;
const isMgmt = () => ['super_admin', 'admin', 'hr'].includes(user().role);
const MGMT_ROLES = ['super_admin', 'admin', 'hr', 'finance', 'supervisor'];

// Drafts: what someone typed but did not send stays on this phone (per account and per chat) until sent or logged out.
const draftKey = (cid) => `rng-draft:${location.pathname.startsWith('/manage') ? 'm' : 's'}:${user().id}:${cid}`;
const getDraft = (cid) => { try { return localStorage.getItem(draftKey(cid)) || ''; } catch { return ''; } };
const setDraft = (cid, t) => { try { if (String(t || '').trim()) localStorage.setItem(draftKey(cid), t); else localStorage.removeItem(draftKey(cid)); } catch {} };
const filesOf = (m) => m.files || (m.file_id ? [{ id: m.file_id, filename: m.filename, mime: m.mime }] : []);
const isPic = (f) => /^image\//.test(f.mime || '');
const MAX_FILES = 10;

// ---------------- chat look (colour, wallpaper, bubbles, animation) ----------------
export const WALLPAPERS = [
  ['richnation', 'RichNation'], ['night', 'Night'], ['sunrise', 'Sunrise'], ['doodle', 'Doodle'],
  ['ocean', 'Ocean'], ['forest', 'Forest'], ['rose', 'Rose'], ['plain', 'Plain'],
];
const SWATCHES = ['#FD5A02', '#E11D48', '#DB2777', '#9333EA', '#4F46E5', '#2563EB', '#0891B2', '#059669', '#16A34A', '#CA8A04', '#0B0B0B', '#475569'];
const ANIMS = [['pop', 'Pop'], ['drop', 'Drop'], ['slide', 'Slide'], ['bounce', 'Bounce'], ['none', 'None']];
const BUBBLES = [['round', 'Round'], ['sharp', 'Sharp'], ['glass', 'Glass']];
const SIZES = [['sm', 'Small'], ['md', 'Normal'], ['lg', 'Large']];

export function effectiveLook(cl = state.me?.chat_look) {
  if (!cl) return null;
  return cl.company.allow_personal && cl.mine ? { ...cl.company, ...cl.mine } : { ...cl.company };
}

function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const c = (v) => Math.max(0, Math.min(255, Math.round(v + (amt > 0 ? (255 - v) * amt : v * amt))));
  return '#' + [c(n >> 16), c((n >> 8) & 255), c(n & 255)].map((v) => v.toString(16).padStart(2, '0')).join('');
}
const readable = (hex) => { const n = parseInt(hex.slice(1), 16); const l = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255; return l > 0.68 ? '#111111' : '#ffffff'; };

// Sets the colour everywhere (chat and the assistant) and returns the CSS variables for a chat area.
export function applyChatLook(look = effectiveLook(), target = document.documentElement) {
  if (!look) return;
  target.style.setProperty('--chat-accent', look.accent);
  target.style.setProperty('--chat-accent-2', shade(look.accent, 0.25));
  target.style.setProperty('--chat-accent-dark', shade(look.accent, -0.25));
  target.style.setProperty('--chat-on-accent', readable(look.accent));
}

async function paintWall(el, look) {
  el.dataset.bubble = look.bubble;
  el.dataset.anim = look.anim;
  el.dataset.text = look.text;
  applyChatLook(look, el);
  el.classList.forEach((c) => c.startsWith('wp-') && el.classList.remove(c));
  el.style.removeProperty('--wall-img');
  if (look.wallpaper.startsWith('file:')) {
    el.classList.add('wp-photo');
    try { el.style.setProperty('--wall-img', `url("${await fileUrl(look.wallpaper.slice(5))}")`); } catch { el.classList.add('wp-richnation'); }
  } else el.classList.add('wp-' + look.wallpaper);
}

// Soft "pop" sounds made in the browser (no sound files needed).
let audio = null;
function blip(kind) {
  const look = effectiveLook();
  if (!look?.sound) return;
  try {
    audio ||= new (window.AudioContext || window.webkitAudioContext)();
    const o = audio.createOscillator(); const g = audio.createGain();
    const t = audio.currentTime;
    o.type = 'sine';
    o.frequency.setValueAtTime(kind === 'send' ? 520 : 880, t);
    o.frequency.exponentialRampToValueAtTime(kind === 'send' ? 980 : 620, t + 0.12);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    o.connect(g); g.connect(audio.destination); o.start(t); o.stop(t + 0.2);
  } catch {}
}

// ---------------- reactions (brand-coloured icons, not emoji) ----------------
const R = {
  like: ['Like', '<path fill="#FD5A02" d="M7 10v11H3V10zm2 11h8.6a2 2 0 0 0 2-1.6l1.3-6.6A2 2 0 0 0 19 10.4h-5.3l.8-3.9a2 2 0 0 0-3.6-1.5L9 9.2z"/>'],
  love: ['Love', '<path fill="#E11D48" d="M12 21s-7.5-4.6-9.4-9.3C1.2 8.3 3.4 4.5 7.2 4.5c2 0 3.4 1.1 4.8 2.8 1.4-1.7 2.8-2.8 4.8-2.8 3.8 0 6 3.8 4.6 7.2C19.5 16.4 12 21 12 21z"/>'],
  laugh: ['Funny', '<circle cx="12" cy="12" r="10" fill="#FBBF24"/><path fill="#7C2D12" d="M6.5 12.5h11a5.5 5.5 0 0 1-11 0z"/><path stroke="#7C2D12" stroke-width="1.6" stroke-linecap="round" fill="none" d="M7.5 9l2 .8-2 .8M16.5 9l-2 .8 2 .8"/>'],
  wow: ['Wow', '<circle cx="12" cy="12" r="10" fill="#FBBF24"/><circle cx="8.6" cy="9.5" r="1.3" fill="#7C2D12"/><circle cx="15.4" cy="9.5" r="1.3" fill="#7C2D12"/><ellipse cx="12" cy="15.5" rx="2.4" ry="3" fill="#7C2D12"/>'],
  fire: ['Fire', '<path fill="#F97316" d="M12 2s5 4.5 5 9.5a5 5 0 0 1-10 0c0-2 1-3.5 1-3.5s.4 2.3 2 2.8C10 7 12 2 12 2z"/><path fill="#FDE047" d="M12 21a4 4 0 0 1-4-4c0-2.4 2.3-4.2 2.3-4.2S10.6 15 12 15s1.7-1.6 1.7-1.6S16 15 16 17a4 4 0 0 1-4 4z"/>'],
  clap: ['Well done', '<path fill="#F59E0B" d="M7.4 11.3l4.1-4.1a1.4 1.4 0 0 1 2 2l-1.6 1.6 4.3-4.3a1.4 1.4 0 0 1 2 2l-4.3 4.3 3.3-3.3a1.4 1.4 0 0 1 2 2l-4.9 4.9a6 6 0 0 1-8.5-8.5l1.4-1.4a1.4 1.4 0 0 1 2 2z"/><path stroke="#FD5A02" stroke-width="1.6" stroke-linecap="round" d="M15 3l.6-1.5M18.5 4.5l1.2-1M20.5 8h1.5"/>'],
  done: ['Done', '<circle cx="12" cy="12" r="10" fill="#16A34A"/><path stroke="#fff" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round" d="M7 12.5l3.2 3.2L17 9"/>'],
  star: ['Star', '<path fill="#FBBF24" stroke="#F59E0B" stroke-width="1" d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5-4.8-4.6 6.6-.9z"/>'],
};
const REACTION_KEYS = Object.keys(R);
function reactIcon(key, cls = '') {
  const s = document.createElement('span');
  s.className = 'rx ' + cls;
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = `<svg viewBox="0 0 24 24">${R[key]?.[1] || R.like[1]}</svg>`; // fixed drawings above, no user input
  return s;
}

// ---------------- small helpers ----------------
const toDate = (s) => new Date(String(s).replace(' ', 'T') + (String(s).endsWith('Z') ? '' : 'Z'));
const hhmm = (s) => toDate(s).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos' });
const dayKey = (s) => toDate(s).toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
function dayLabel(s) {
  const k = dayKey(s);
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
  const y = new Date(Date.now() - 864e5).toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
  if (k === today) return 'Today';
  if (k === y) return 'Yesterday';
  return toDate(s).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: k.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric', timeZone: 'Africa/Lagos' });
}
function listTime(s) {
  if (!s) return '';
  const l = dayLabel(s);
  return l === 'Today' ? hhmm(s) : l === 'Yesterday' ? 'Yesterday' : toDate(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Africa/Lagos' });
}
export function lastSeen(s) {
  if (!s) return 'not seen yet';
  const m = Math.round((Date.now() - toDate(s)) / 60000);
  if (m < 2) return 'last seen just now';
  if (m < 60) return `last seen ${m} min ago`;
  const l = dayLabel(s);
  if (l === 'Today') return `last seen today at ${hhmm(s)}`;
  if (l === 'Yesterday') return `last seen yesterday at ${hhmm(s)}`;
  return `last seen ${l}`;
}
// Text with web links made clickable (inserted as text, never as HTML).
function richText(text) {
  const parts = String(text).split(/(https?:\/\/[^\s<>"]+)/g);
  return parts.map((p, i) => (i % 2 ? h('a', { href: p, target: '_blank', rel: 'noopener noreferrer' }, p) : p));
}
const photoCache = new Map();
function avatar(name, photoId, cls = '') {
  const el = h('span', { class: 'cavatar ' + cls, style: { '--hue': String([...name].reduce((a, c) => a + c.charCodeAt(0), 0) % 360) } }, initials(name));
  el.style.setProperty('--hue', String([...String(name)].reduce((a, c) => a + c.charCodeAt(0), 0) % 360));
  if (photoId) {
    const p = photoCache.get(photoId) || fileUrl(photoId).catch(() => null);
    photoCache.set(photoId, p);
    p.then((src) => src && el.replaceChildren(h('img', { src, alt: '' })));
  }
  return el;
}

// ---------------- page ----------------
let liveOff = null;
let pollTimer = null;

// Opening a chat feels instant: the chat starts loading as soon as a finger touches it,
// the list and the chat load together, and the staff directory is reused (refreshed quietly).
let dirCache = null;
const early = new Map(); // conversation id -> { at, p }
function loadChat(id) {
  const e = early.get(id);
  early.delete(id);
  if (e && Date.now() - e.at < 8000) return e.p;
  return get(`/api/chat/${id}/messages`);
}
function prefetchChat(id) {
  if (early.has(id) && Date.now() - early.get(id).at < 8000) return;
  const p = get(`/api/chat/${id}/messages`);
  p.catch(() => early.delete(id));
  early.set(id, { at: Date.now(), p });
}

async function messagesPage({ params }) {
  liveOff?.(); clearInterval(pollTimer);
  const activeId = params.id ? Number(params.id) : null;
  const dirP = get('/api/directory').then((d) => (dirCache = d));
  const [convs, dir, firstData] = await Promise.all([get('/api/chat'), dirCache || dirP, activeId ? loadChat(activeId) : null]);
  const look = effectiveLook();
  const listEl = h('div', { class: 'chat-list' });
  const mainEl = h('div', { class: 'chat-main' });
  const wrap = h('div', { class: 'chat tg' + (activeId ? ' has-active' : '') }, listEl, mainEl);
  const online = new Map(); // staff id -> { online, last_seen_at }

  // ----- conversation list -----
  const search = h('input', { type: 'search', placeholder: 'Search chats', 'aria-label': 'Search chats' });
  const itemsEl = h('div', { class: 'chat-items' });
  const drawList = () => {
    const q = search.value.trim().toLowerCase();
    const items = convs.items.filter((c) => !q || c.title.toLowerCase().includes(q));
    mount(itemsEl, items.length ? items.map((c, i) => {
      const dot = c.kind === 'direct' && online.get(c.other_id)?.online;
      return h('button', { class: 'item' + (c.id === activeId ? ' active' : ''), style: { animationDelay: `${Math.min(i, 12) * 30}ms` }, onpointerdown: () => { if (c.id !== activeId) prefetchChat(c.id); },
        onclick: (e) => { if (c.id === activeId) return; itemsEl.querySelectorAll('.item.active').forEach((x) => x.classList.remove('active')); e.currentTarget.classList.add('active'); e.currentTarget.querySelector('.badge')?.remove(); go('#/messages/' + c.id); } },
        h('span', { class: 'av-wrap' }, c.kind === 'direct' ? avatar(c.title, c.other_photo) : h('span', { class: 'cavatar group' }, icon(c.kind === 'company' ? 'megaphone' : 'users')), dot ? h('i', { class: 'online-dot' }) : null),
        h('span', { class: 'meta' },
          h('span', { class: 'row1' }, h('strong', null, c.title), h('span', { class: 'when' }, listTime(c.last_message_at))),
          h('span', { class: 'row2' }, (() => {
            const dr = c.id !== activeId ? getDraft(c.id) : '';
            return dr ? h('span', { class: 'preview' }, h('b', { class: 'draft-tag' }, 'Draft: '), dr.replace(/\s+/g, ' '))
              : h('span', { class: 'preview' }, c.last_sender_id === user().id ? h('b', null, 'You: ') : null, c.last_body || 'No messages yet');
          })(),
            c.unread ? h('span', { class: 'badge' }, c.unread > 99 ? '99+' : c.unread) : null)));
    }) : h('div', { class: 'empty small' }, q ? 'No chats match your search.' : 'No chats yet. Start one!'));
  };
  search.addEventListener('input', drawList);
  mount(listEl,
    h('div', { class: 'list-head' }, h('strong', null, 'Chats'),
      h('button', { class: 'icon-btn', title: 'Chat colours and wallpaper', 'aria-label': 'Customise chat', onclick: () => customiseChat(() => go(location.hash)) }, icon('palette')),
      h('button', { class: 'btn sm', onclick: newChat }, icon('plus'), 'New')),
    h('div', { class: 'list-search' }, icon('search'), search),
    itemsEl);
  drawList();

  const directIds = [...new Set(convs.items.filter((c) => c.kind === 'direct').map((c) => c.other_id).filter(Boolean))];
  const refreshPresence = async (extra = []) => {
    const ids = [...new Set([...directIds, ...extra])];
    if (!ids.length) return;
    const r = await get('/api/chat/presence?ids=' + ids.join(',')).catch(() => null);
    if (!r) return;
    r.items.forEach((p) => online.set(p.id, p));
    drawList();
    headSub?.();
  };
  let headSub = null;

  function newChat() {
    const q = h('input', { placeholder: 'Search staff by name…', type: 'search' });
    const results = h('div', { class: 'people-pick' });
    const draw = () => mount(results, dir.items.filter((s) => s.id !== user().id && s.full_name.toLowerCase().includes(q.value.toLowerCase())).slice(0, 40).map((s) =>
      h('button', { class: 'person', onclick: async () => { const r = await act(() => post('/api/chat/direct', { staff_id: s.id })); if (r) { m.close(); go('#/messages/' + r.id); } } },
        avatar(s.full_name, s.photo_file_id), h('span', null, h('strong', null, s.full_name), h('small', { class: 'muted' }, `${s.position_title || ROLE_LABEL[s.role]}${s.department_name ? ' · ' + s.department_name : ''}`)))));
    q.addEventListener('input', draw);
    draw();
    const m = modal('Start a chat', h('div', null, q, results));
    setTimeout(() => q.focus(), 100);
  }

  if (!activeId) {
    mount(mainEl, h('div', { class: 'chat-welcome' }, h('div', { class: 'bubble-art' }, h('i'), h('i'), h('i')), h('h3', null, 'Your messages'), h('p', { class: 'muted' }, 'Choose a chat on the left, or start a new one.'), h('button', { class: 'btn', onclick: newChat }, icon('plus'), 'New chat')));
    refreshPresence();
    pollTimer = setInterval(() => document.body.contains(wrap) ? refreshPresence() : clearInterval(pollTimer), 30000);
    return h('div', null, pageHead('Messages'), wrap);
  }

  // ----- one conversation -----
  const data = firstData;
  const conv = convs.items.find((c) => c.id === activeId) || { title: data.conversation.name, kind: data.conversation.kind };
  const kind = data.conversation.kind;
  const me = user().id;
  const members = new Map(data.members.map((m) => [m.id, m]));
  const others = data.members.filter((m) => m.id !== me);
  const msgs = new Map(); // id -> message
  const nodes = new Map(); // id -> bubble row element
  let replyTo = null;
  let hasMore = data.has_more;
  const typingNow = new Map(); // staff id -> { name, until }

  const wall = h('div', { class: 'chat-wall' });
  const scroller = h('div', { class: 'chat-msgs', role: 'log', 'aria-live': 'polite' });
  const typingRow = h('div', { class: 'typing-row hidden' }, h('div', { class: 'bubble typing' }, h('i'), h('i'), h('i')));
  const downBtn = h('button', { class: 'to-bottom hidden', 'aria-label': 'Go to newest message', onclick: () => toBottom(true) }, icon('down'), h('span', { class: 'n hidden' }));
  wall.append(scroller, downBtn);
  paintWall(wall, look);

  const atBottom = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;
  const toBottom = (smooth) => scroller.scrollTo({ top: scroller.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  let unseen = 0;
  scroller.addEventListener('scroll', () => {
    const b = atBottom();
    downBtn.classList.toggle('hidden', b);
    if (b && unseen) { unseen = 0; downBtn.querySelector('.n').classList.add('hidden'); markRead(); }
    if (scroller.scrollTop < 60 && hasMore && !loadingOlder) loadOlder();
  }, { passive: true });

  // Read receipts: ✓ sent, ✓✓ read (in the chat colour).
  const readBy = (id) => others.filter((m) => (m.last_read_id || 0) >= id);
  const tick = (m) => {
    if (m.sender_id !== me || m.deleted_at) return null;
    if (m.pending) return h('span', { class: 'tick pending', title: 'Sending' }, icon('clock'));
    if (m.failed) return h('span', { class: 'tick failed', title: 'Not sent' }, icon('alert'));
    const n = readBy(m.id).length;
    const all = others.length && n >= others.length;
    return h('span', { class: 'tick' + (n ? ' read' : ''), title: all ? 'Read' : n ? `Read by ${n}` : 'Sent' }, icon(n ? 'checks' : 'check'));
  };

  function bubbleFor(m) {
    const mine = m.sender_id === me && !m.as_company;
    const files = m.deleted_at ? [] : filesOf(m);
    const voice = !!m.voice_ms && files.length > 0;
    const pics = voice ? [] : files.filter(isPic), docs = voice ? [] : files.filter((f) => !isPic(f));
    const isImg = pics.length > 0;
    const body = [];
    if (m.deleted_at) body.push(h('div', { class: 'deleted' }, icon('trash'), mine ? 'You deleted this message' : 'This message was deleted'));
    else {
      if (kind !== 'direct' && !mine) body.push(h('div', { class: 'who', style: { color: `hsl(${[...m.sender_name].reduce((a, c) => a + c.charCodeAt(0), 0) % 360} 70% 45%)` } }, m.sender_name));
      if (m.reply_to_id) body.push(h('button', { class: 'quote', onclick: () => jumpTo(m.reply_to_id) }, h('strong', null, m.reply_sender_id === me ? 'You' : m.reply_sender_name || 'Message'), h('span', null, m.reply_body || '')));
      if (voice) body.push(voicePlayer({ fileId: files[0].id, local: files[0].local, ms: m.voice_ms }));
      if (pics.length) {
        // One picture shows large; several show as a grid (up to 4 tiles, the last one says "+3" when there are more).
        const imgs = pics.map((f) => {
          const img = h('img', { alt: f.filename || 'Picture', class: 'pic', loading: 'lazy' });
          if (f.local) img.src = f.local; else fileUrl(f.id).then((src) => { img.src = src; }).catch(() => {});
          return img;
        });
        const open = (i) => gallery(pics.map((f, k) => ({ img: imgs[k], name: f.filename })), i);
        if (pics.length === 1) body.push(h('button', { class: 'pic-btn', onclick: () => open(0) }, imgs[0]));
        else {
          const shown = Math.min(4, pics.length);
          body.push(h('div', { class: `pic-grid n${shown}` }, imgs.slice(0, shown).map((img, i) =>
            h('button', { class: 'pic-btn', 'aria-label': `Open picture ${i + 1} of ${pics.length}`, onclick: () => open(i) }, img,
              i === shown - 1 && pics.length > shown ? h('span', { class: 'more' }, '+' + (pics.length - shown)) : null))));
        }
      }
      docs.forEach((f) => body.push(h('button', { class: 'file-chip', onclick: () => (f.local ? null : openFile(f.id)) }, icon('file'), h('span', null, f.filename || 'Attachment'))));
      if (m.body && !(files.length === 1 && m.body === files[0].filename)) body.push(h('div', { class: 'text' }, richText(m.body)));
    }
    body.push(h('span', { class: 'meta' }, m.edited_at && !m.deleted_at ? h('span', { class: 'edited' }, 'edited') : null, hhmm(m.created_at), tick(m)));
    const bubble = h('div', { class: 'bubble' + (voice ? ' voice' : '') + (isImg && !m.body && !docs.length ? ' media' : '') + (pics.length > 1 ? ' album' : '') }, body);
    const counts = {};
    (m.reactions || []).forEach((r) => (counts[r.reaction] = (counts[r.reaction] || 0) + 1));
    const myR = (m.reactions || []).find((r) => r.staff_id === me)?.reaction;
    const rxRow = Object.keys(counts).length ? h('div', { class: 'reactions' }, Object.entries(counts).map(([k, n]) =>
      h('button', { class: 'rchip' + (k === myR ? ' mine' : ''), title: R[k]?.[0], onclick: () => sendReaction(m, k === myR ? null : k) }, reactIcon(k), n > 1 ? n : null))) : null;
    const showAvatar = kind !== 'direct' && !mine;
    const row = h('div', { class: 'mrow' + (mine ? ' me' : '') + (m.deleted_at ? ' is-deleted' : ''), 'data-id': m.id },
      showAvatar ? avatar(m.sender_name, m.sender_photo, 'sm') : null,
      h('div', { class: 'stack' }, bubble, rxRow),
      m.deleted_at || m.pending ? null : h('div', { class: 'hover-acts' },
        h('button', { title: 'React', 'aria-label': 'React', onclick: (e) => openActions(m, e.currentTarget) }, icon('smile')),
        h('button', { title: 'Reply', 'aria-label': 'Reply', onclick: () => startReply(m) }, icon('reply'))));
    if (!m.deleted_at && !m.pending) gestures(row, m);
    return row;
  }

  // Group bubbles from the same person close together (one tail, one name), with day chips between days.
  function regroup() {
    let prev = null;
    for (const row of scroller.querySelectorAll('.mrow')) {
      const m = msgs.get(Number(row.dataset.id));
      if (!m) continue;
      const cont = prev && prev.sender_id === m.sender_id && !prev.as_company === !m.as_company && dayKey(prev.created_at) === dayKey(m.created_at) && toDate(m.created_at) - toDate(prev.created_at) < 5 * 60000;
      row.classList.toggle('cont', !!cont);
      prev = m;
    }
    for (const row of scroller.querySelectorAll('.mrow')) {
      const next = row.nextElementSibling;
      row.classList.toggle('last', !next || !next.classList.contains('cont') || !next.classList.contains('mrow'));
    }
  }

  function placeDay(row, m, before = null) {
    const k = dayKey(m.created_at);
    const prevRow = before ? before.previousElementSibling : scroller.lastElementChild;
    const prevMsg = prevRow?.classList.contains('mrow') ? msgs.get(Number(prevRow.dataset.id)) : null;
    if (!prevMsg || dayKey(prevMsg.created_at) !== k) {
      if (!(prevRow?.classList.contains('day') && prevRow.dataset.day === k)) scroller.insertBefore(h('div', { class: 'day', 'data-day': k }, h('span', null, dayLabel(m.created_at))), before);
    }
    scroller.insertBefore(row, before);
  }

  function addMessage(m, { anim = null } = {}) {
    if (msgs.has(m.id) && !m.pending) { updateMessage(m); return; }
    msgs.set(m.id, m);
    const row = bubbleFor(m);
    nodes.set(m.id, row);
    placeDay(row, m, typingRow.parentNode === scroller ? typingRow : null);
    if (anim && look.anim !== 'none') { row.classList.add('anim-' + anim, 'fx-' + look.anim); row.addEventListener('animationend', () => row.classList.remove('anim-' + anim, 'fx-' + look.anim), { once: true }); }
  }

  // Older messages: put them in and redraw the list in order.
  function redrawAll(extra) {
    extra.forEach((m) => msgs.set(m.id, m));
    const all = [...msgs.values()].sort((a, b) => (a.pending ? 1e15 : a.id) - (b.pending ? 1e15 : b.id));
    msgs.clear(); nodes.clear();
    scroller.replaceChildren(typingRow);
    all.forEach((m) => addMessage(m));
  }

  function updateMessage(m) {
    const old = nodes.get(m.id);
    msgs.set(m.id, { ...msgs.get(m.id), ...m });
    if (!old) return;
    const row = bubbleFor(msgs.get(m.id));
    row.className = old.className.replace(/\banim-\S+|\bfx-\S+/g, '');
    old.replaceWith(row);
    nodes.set(m.id, row);
  }
  const refreshTicks = () => [...msgs.values()].filter((m) => m.sender_id === me && !m.pending).forEach((m) => {
    const t = nodes.get(m.id)?.querySelector('.tick');
    const nt = tick(m);
    if (t && nt && t.className !== nt.className) { nt.classList.add('pop-in'); t.replaceWith(nt); }
  });

  data.items.forEach((m) => addMessage(m));
  scroller.append(typingRow);
  regroup();

  let loadingOlder = false;
  async function loadOlder() {
    loadingOlder = true;
    const first = [...msgs.keys()].filter((k) => k > 0).sort((a, b) => a - b)[0];
    const r = await get(`/api/chat/${activeId}/messages?before=${first}`).catch(() => null);
    if (r) {
      const h0 = scroller.scrollHeight;
      redrawAll(r.items);
      hasMore = r.has_more;
      regroup();
      scroller.scrollTop += scroller.scrollHeight - h0;
    }
    loadingOlder = false;
  }

  function jumpTo(id) {
    const row = nodes.get(id);
    if (!row) { toast('That message is further back. Scroll up to load older messages.'); return; }
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    row.classList.remove('flash'); void row.offsetWidth; row.classList.add('flash');
  }

  // Full-screen pictures. With several, arrows (or a swipe) move between them.
  function gallery(items, start = 0) {
    let i = start;
    const img = h('img', { alt: '' });
    const cap = h('div', { class: 'cap' });
    const close = () => { box.classList.add('out'); document.removeEventListener('keydown', key); setTimeout(() => box.remove(), 250); };
    const show = (k) => { i = (k + items.length) % items.length; img.src = items[i].img.src || ''; img.alt = items[i].name || ''; cap.textContent = items.length > 1 ? `${items[i].name || 'Picture'} · ${i + 1} of ${items.length}` : items[i].name || ''; };
    const nav = (d) => (e) => { e.stopPropagation(); show(i + d); };
    const key = (e) => { if (e.key === 'Escape') close(); if (e.key === 'ArrowRight') show(i + 1); if (e.key === 'ArrowLeft') show(i - 1); };
    const box = h('div', { class: 'lightbox', role: 'dialog', 'aria-label': 'Pictures', onclick: close }, img, cap,
      items.length > 1 ? h('button', { class: 'lb-nav prev', 'aria-label': 'Previous picture', onclick: nav(-1) }, icon('back')) : null,
      items.length > 1 ? h('button', { class: 'lb-nav next', 'aria-label': 'Next picture', onclick: nav(1) }, icon('next')) : null);
    let sx = null;
    box.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; }, { passive: true });
    box.addEventListener('touchend', (e) => { if (sx === null) return; const dx = e.changedTouches[0].clientX - sx; sx = null; if (Math.abs(dx) > 50 && items.length > 1) { e.preventDefault(); show(i + (dx < 0 ? 1 : -1)); } });
    document.addEventListener('keydown', key);
    show(i);
    document.body.append(box);
  }

  // ----- reactions and the action menu -----
  async function sendReaction(m, reaction) {
    const before = m.reactions || [];
    const mineGone = before.filter((r) => r.staff_id !== me);
    updateMessage({ id: m.id, reactions: reaction ? [...mineGone, { reaction, staff_id: me }] : mineGone });
    const row = nodes.get(m.id);
    if (reaction) row?.querySelector('.rchip.mine')?.classList.add('burst');
    const r = await act(() => post(`/api/chat/${activeId}/messages/${m.id}/react`, { reaction }));
    if (!r) updateMessage({ id: m.id, reactions: before });
  }

  let sheet = null;
  function closeSheet() { if (!sheet) return; const s = sheet; sheet = null; s.classList.add('out'); setTimeout(() => s.remove(), 200); }
  function openActions(m, anchor) {
    closeSheet();
    const mine = m.sender_id === me && !m.as_company;
    const recent = Date.now() - toDate(m.created_at) < 864e5;
    const canDelete = (mine && recent) || isMgmt();
    const myR = (m.reactions || []).find((r) => r.staff_id === me)?.reaction;
    sheet = h('div', { class: 'msg-sheet' + (mine ? ' me' : ''), role: 'menu' },
      h('div', { class: 'rx-bar' }, REACTION_KEYS.map((k, i) => h('button', { class: 'rx-pick' + (k === myR ? ' on' : ''), style: { animationDelay: `${i * 35}ms` }, title: R[k][0], 'aria-label': R[k][0], onclick: () => { closeSheet(); sendReaction(m, k === myR ? null : k); } }, reactIcon(k)))),
      h('div', { class: 'acts' },
        h('button', { onclick: () => { closeSheet(); startReply(m); } }, icon('reply'), 'Reply'),
        mine && recent && !m.deleted_at && !m.voice_ms ? h('button', { onclick: () => { closeSheet(); startEdit(m); } }, icon('pencil'), 'Edit') : null,
        m.original_body != null && MGMT_ROLES.includes(user().role) ? h('button', { onclick: () => { closeSheet(); modal('Before it was edited', h('div', null, h('p', { class: 'small muted' }, `Edited ${dayLabel(m.edited_at)} at ${hhmm(m.edited_at)}. Only the Owner and Management can see this.`), h('div', { class: 'card', style: { whiteSpace: 'pre-wrap' } }, m.original_body || '(no text)'))); } }, icon('eye'), 'See original') : null,
        m.body ? h('button', { onclick: async () => { closeSheet(); try { await navigator.clipboard.writeText(m.body); toast('Copied.', 'success', 1500); } catch { toast('Could not copy on this device.'); } } }, icon('copy'), 'Copy') : null,
        kind !== 'direct' ? h('button', { onclick: () => { closeSheet(); seenBy(m); } }, icon('eye'), 'Seen by') : null,
        canDelete ? h('button', { class: 'danger', onclick: async () => {
          closeSheet();
          if (!(await confirmBox('Delete for everyone?', 'This message will be removed for everyone in this chat.', { okText: 'Delete', danger: true }))) return;
          const r = await act(() => del(`/api/chat/${activeId}/messages/${m.id}`));
          if (r) { nodes.get(m.id)?.classList.add('vanish'); setTimeout(() => updateMessage({ id: m.id, deleted_at: 'now', body: '', file_id: null, reactions: [] }), 350); }
        } }, icon('trash'), 'Delete for everyone') : null));
    document.body.append(sheet);
    const r = (anchor || nodes.get(m.id)).getBoundingClientRect();
    const w = Math.min(330, innerWidth - 16);
    sheet.style.width = w + 'px';
    sheet.style.left = Math.max(8, Math.min(innerWidth - w - 8, mine ? r.right - w : r.left)) + 'px';
    const top = r.top - sheet.offsetHeight - 8;
    sheet.style.top = (top > 70 ? top : Math.min(innerHeight - sheet.offsetHeight - 8, r.bottom + 8)) + 'px';
    setTimeout(() => document.addEventListener('pointerdown', (e) => { if (sheet && !sheet.contains(e.target)) closeSheet(); }, { once: true }), 0);
  }

  function seenBy(m) {
    const seen = readBy(m.id);
    modal('Seen by', seen.length ? h('div', { class: 'people-pick' }, seen.map((p) => h('div', { class: 'person' }, avatar(p.full_name, p.photo_file_id), h('span', null, h('strong', null, p.full_name), h('small', { class: 'muted' }, p.position_title || '')))))
      : h('p', { class: 'muted' }, 'Nobody has read this yet.'));
  }

  // Touch: hold a message for the menu, swipe it right to reply. Desktop: double-click to like.
  function gestures(row, m) {
    const bubble = row.querySelector('.bubble');
    let timer = null, sx = 0, sy = 0, dx = 0, swiping = false;
    bubble.addEventListener('pointerdown', (e) => {
      if (e.target.closest('a, .quote, .pic-btn, .file-chip')) return;
      sx = e.clientX; sy = e.clientY; dx = 0; swiping = false;
      timer = setTimeout(() => { timer = null; navigator.vibrate?.(15); openActions(m, bubble); }, 480);
    });
    bubble.addEventListener('pointermove', (e) => {
      const mx = e.clientX - sx, my = e.clientY - sy;
      if (Math.abs(mx) > 8 || Math.abs(my) > 8) { clearTimeout(timer); timer = null; }
      if (e.pointerType === 'touch' && mx > 10 && Math.abs(my) < 30) { swiping = true; dx = Math.min(70, mx); row.style.transform = `translateX(${dx}px)`; row.classList.toggle('will-reply', dx > 50); }
    });
    const end = () => {
      clearTimeout(timer); timer = null;
      if (swiping) { row.style.transform = ''; row.classList.remove('will-reply'); if (dx > 50) startReply(m); }
      swiping = false;
    };
    bubble.addEventListener('pointerup', end); bubble.addEventListener('pointercancel', end); bubble.addEventListener('pointerleave', end);
    bubble.addEventListener('contextmenu', (e) => { e.preventDefault(); openActions(m, bubble); });
    bubble.addEventListener('dblclick', (e) => { if (e.target.closest('a')) return; const myR = (m.reactions || []).find((r) => r.staff_id === me)?.reaction; sendReaction(msgs.get(m.id) || m, myR === 'love' ? null : 'love'); });
  }

  // ----- composer -----
  const canPost = !data.conversation.admin_only_post || isMgmt();
  const input = h('textarea', { rows: 1, placeholder: canPost ? 'Message' : 'Only management can post here.', disabled: !canPost, maxlength: 4000, 'aria-label': 'Message' });
  const replyBar = h('div', { class: 'reply-bar hidden' });
  const sendBtn = h('button', { class: 'send-btn', 'aria-label': 'Send', title: 'Send', onclick: () => send() }, icon('send'));
  // Voice notes: the microphone shows while the message box is empty; hold it to record.
  const canVoice = canPost && voiceSupported();
  const micBtn = h('button', { type: 'button', class: 'send-btn ready mic-btn' + (canVoice ? '' : ' hidden'), 'aria-label': 'Hold to record a voice message', title: 'Hold to record a voice message' }, icon('mic'));
  const recPanel = h('div', { class: 'rec-panel', role: 'status', 'aria-live': 'polite' });
  const recorder = canVoice ? holdToRecord({ micBtn, panel: recPanel, onDone: (blob, ms, type) => sendVoice(blob, ms, type) }) : null;
  const swapMic = () => { if (!canVoice) return; const showMic = !input.value.trim() && !editing; micBtn.classList.toggle('hidden', !showMic); sendBtn.classList.toggle('hidden', showMic); };
  const attachBtn = h('button', { class: 'icon-btn attach', 'aria-label': 'Send a picture or file', title: 'Send a picture or file', onclick: attach }, icon('clip'));
  const grow = () => { input.style.height = 'auto'; input.style.height = Math.min(140, input.scrollHeight) + 'px'; sendBtn.classList.toggle('ready', !!input.value.trim()); swapMic(); };
  let lastTyping = 0;
  let editing = null; // the message being edited, if any
  let draftTimer = null;
  if (canPost) { input.value = getDraft(activeId); setTimeout(grow, 0); }
  if (recorder) document.addEventListener('visibilitychange', () => { if (document.hidden && recorder.active) recorder.cancel(); });
  input.addEventListener('input', () => {
    grow();
    if (!editing) { clearTimeout(draftTimer); const cid = activeId, t = input.value; draftTimer = setTimeout(() => setDraft(cid, t), 300); }
    if (input.value.trim() && Date.now() - lastTyping > 3000) { lastTyping = Date.now(); post(`/api/chat/${activeId}/typing`).catch(() => {}); }
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !matchMedia('(pointer: coarse)').matches) { e.preventDefault(); send(); }
    if (e.key === 'Escape' && replyTo) cancelReply();
    if (e.key === 'Escape' && editing) cancelEdit();
  });

  // Editing: the text goes back in the box with an "Editing message" bar; Send saves the change.
  function startEdit(m) {
    cancelReply();
    clearTimeout(draftTimer); setDraft(activeId, input.value);
    editing = m;
    input.value = m.body || ''; grow();
    mount(replyBar, icon('pencil'), h('div', { class: 'rb' }, h('strong', null, 'Editing message'), h('span', null, m.body || (filesOf(m).length > 1 ? `${filesOf(m).length} photos or files` : 'Photo or file'))),
      h('button', { class: 'icon-btn', 'aria-label': 'Cancel editing', onclick: cancelEdit }, icon('x')));
    replyBar.classList.remove('hidden'); replyBar.classList.add('editing');
    input.focus();
  }
  function cancelEdit() {
    editing = null;
    replyBar.classList.add('hidden'); replyBar.classList.remove('editing');
    input.value = getDraft(activeId); grow();
  }
  async function saveEdit() {
    const m = editing, body = input.value.trim();
    if (!body && !filesOf(m).length) return toast('The message cannot be empty. Delete it instead.');
    const r = await act(() => put(`/api/chat/${activeId}/messages/${m.id}`, { body }));
    if (!r) return;
    if (r.message) updateMessage(r.message);
    cancelEdit();
  }

  function startReply(m) {
    if (editing) cancelEdit();
    replyTo = m;
    mount(replyBar, icon('reply'), h('div', { class: 'rb' }, h('strong', null, m.sender_id === me ? 'Replying to yourself' : `Replying to ${m.sender_name}`), h('span', null, m.body || (m.voice_ms ? 'Voice message' : m.filename || 'Photo or file'))),
      h('button', { class: 'icon-btn', 'aria-label': 'Cancel reply', onclick: cancelReply }, icon('x')));
    replyBar.classList.remove('hidden');
    input.focus();
  }
  function cancelReply() { replyTo = null; replyBar.classList.add('hidden'); }

  let tempId = -1;
  // A voice note shows at once (from the phone's own copy), uploads, then is sent.
  async function sendVoice(blob, ms, type) {
    const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
    const local = URL.createObjectURL(blob);
    const rt = replyTo; cancelReply();
    const temp = { id: tempId--, pending: true, sender_id: me, sender_name: user().full_name, body: '', voice_ms: ms, file_id: null, files: [{ local, mime: type, filename: 'Voice message' }], reply_to_id: rt?.id || null, reply_sender_id: rt?.sender_id, reply_sender_name: rt?.sender_name, reply_body: rt?.body || (rt ? (rt.voice_ms ? 'Voice message' : 'Photo or file') : null), created_at: new Date().toISOString().slice(0, 19).replace('T', ' '), reactions: [] };
    addMessage(temp, { anim: 'send' });
    regroup(); toBottom(true);
    blip('send');
    try {
      const up = await uploadFile(new File([blob], `voice-${Date.now()}.${ext}`, { type }), 'chat');
      const r = await post(`/api/chat/${activeId}/messages`, { body: '', file_ids: [up.id], voice_ms: ms, reply_to_id: rt?.id || null });
      const row = nodes.get(temp.id);
      msgs.delete(temp.id); nodes.delete(temp.id);
      if (msgs.has(r.message.id)) row?.remove();
      else {
        msgs.set(r.message.id, r.message);
        const nr = bubbleFor(r.message);
        nr.className = row.className.replace(/\banim-\S+|\bfx-\S+/g, '');
        row.replaceWith(nr); nodes.set(r.message.id, nr);
      }
      regroup();
    } catch (e) {
      toast(e.message || 'Voice message not sent. Check your internet and try again.', 'error');
      updateMessage({ id: temp.id, pending: false, failed: true });
    }
  }

  async function send(fileIds = [], files = [], caption = null) {
    if (editing && !fileIds.length) return saveEdit();
    const body = (caption ?? input.value).trim();
    if (!body && !fileIds.length) return;
    if (caption === null) { input.value = ''; grow(); clearTimeout(draftTimer); setDraft(activeId, ''); }
    const rt = replyTo; cancelReply();
    const temp = { id: tempId--, pending: true, sender_id: me, sender_name: user().full_name, body, file_id: fileIds[0] || null, files, reply_to_id: rt?.id || null, reply_sender_id: rt?.sender_id, reply_sender_name: rt?.sender_name, reply_body: rt?.body || (rt ? 'Photo or file' : null), created_at: new Date().toISOString().slice(0, 19).replace('T', ' '), reactions: [] };
    addMessage(temp, { anim: 'send' });
    regroup(); toBottom(true);
    sendBtn.classList.remove('fly'); void sendBtn.offsetWidth; sendBtn.classList.add('fly');
    blip('send');
    try {
      const r = await post(`/api/chat/${activeId}/messages`, { body, file_ids: fileIds, reply_to_id: rt?.id || null });
      const row = nodes.get(temp.id);
      msgs.delete(temp.id); nodes.delete(temp.id);
      if (msgs.has(r.message.id)) row?.remove();
      else {
        msgs.set(r.message.id, r.message);
        const nr = bubbleFor(r.message);
        nr.className = row.className.replace(/\banim-\S+|\bfx-\S+/g, '');
        row.replaceWith(nr); nodes.set(r.message.id, nr);
      }
      regroup();
    } catch (e) {
      toast(e.message || 'Message not sent.', 'error');
      updateMessage({ id: temp.id, pending: false, failed: true });
      if (!input.value) { input.value = body; grow(); setDraft(activeId, body); }
    }
  }

  // Choose up to 10 pictures or files, see them, remove any, add a message, then send them as one message.
  async function attach() {
    if (editing) cancelEdit();
    const ACCEPT = 'image/*,.pdf,.doc,.docx,.xlsx,.pptx';
    let list = [];
    const tooBig = (f) => f.size > 10 * 1024 * 1024;
    const add = (picked) => {
      const big = picked.filter(tooBig);
      if (big.length) toast(`${big.map((f) => f.name).join(', ')}: too large (max 10 MB each).`, 'error', 5000);
      const ok = picked.filter((f) => !tooBig(f));
      const room = MAX_FILES - list.length;
      if (ok.length > room) toast(`You can send up to ${MAX_FILES} files at a time. The first ${MAX_FILES} were kept.`, 'error', 4000);
      list.push(...ok.slice(0, room).map((f) => ({ f, url: f.type.startsWith('image/') ? URL.createObjectURL(f) : null })));
    };
    add(await pickFiles(ACCEPT));
    if (!list.length) return;
    const grid = h('div', { class: 'att-grid' });
    const caption = h('textarea', { rows: 2, maxlength: 4000, placeholder: 'Add a message (optional)', 'aria-label': 'Message' });
    caption.value = input.value;
    const status = h('div', { class: 'att-status small muted', role: 'status' });
    const bar = h('div', { class: 'att-bar hidden' }, h('i'));
    const sendB = h('button', { class: 'btn', onclick: () => go() }, icon('send'), 'Send');
    const title = () => (list.length === 1 ? 'Send 1 file' : `Send ${list.length} files`);
    let busy = false;
    const m = modal(title(), h('div', { class: 'att-pick' }, grid, caption, status, bar,
      h('div', { class: 'actions', style: { justifyContent: 'flex-end' } }, h('button', { class: 'btn secondary', onclick: () => m.close() }, 'Cancel'), sendB)),
    { onClose: () => { if (!busy) list.forEach((x) => x.url && URL.revokeObjectURL(x.url)); } });
    const draw = () => {
      m.box.querySelector('h2').textContent = title();
      mount(grid, list.map((x, i) => h('div', { class: 'att-item' },
        x.url ? h('img', { src: x.url, alt: x.f.name }) : h('div', { class: 'att-doc' }, icon('file'), h('span', { class: 'att-name' }, x.f.name)),
        h('button', { class: 'att-x', 'aria-label': 'Remove ' + x.f.name, onclick: () => { if (x.url) URL.revokeObjectURL(x.url); list.splice(i, 1); if (!list.length) m.close(); else draw(); } }, icon('x')))),
        list.length < MAX_FILES ? h('button', { class: 'att-add', 'aria-label': 'Add more', onclick: async () => { add(await pickFiles(ACCEPT)); draw(); } }, icon('plus'), h('span', null, 'Add more')) : null);
      status.textContent = `${list.length} of ${MAX_FILES} · pictures, PDF, Word, Excel and PowerPoint, up to 10 MB each`;
    };
    draw();
    async function go() {
      if (busy) return;
      busy = true; sendB.disabled = true; caption.disabled = true; bar.classList.remove('hidden');
      m.box.querySelectorAll('.att-x, .att-add').forEach((b) => (b.disabled = true));
      const ids = [], files = [];
      for (let i = 0; i < list.length; i++) {
        status.textContent = `Uploading ${i + 1} of ${list.length}…`;
        bar.firstChild.style.width = `${Math.round((i / list.length) * 100)}%`;
        try {
          const up = await uploadFile(list[i].f, 'chat');
          ids.push(up.id); files.push({ id: up.id, filename: up.filename || list[i].f.name, mime: up.mime || list[i].f.type, local: list[i].url });
        } catch (e) {
          toast(`${list[i].f.name}: ${e.message || 'upload failed'}`, 'error', 6000);
          busy = false; sendB.disabled = false; caption.disabled = false; bar.classList.add('hidden');
          // The ones already uploaded are sent now; the rest stay here to try again or remove.
          if (ids.length) { send(ids, files, ''); toast(`${ids.length} sent. The others are still here.`, 'info', 4000); }
          list = list.slice(i); draw();
          m.box.querySelectorAll('.att-x, .att-add').forEach((b) => (b.disabled = false));
          return;
        }
      }
      bar.firstChild.style.width = '100%';
      const text = caption.value;
      m.close();
      if (text.trim() === input.value.trim()) { input.value = ''; grow(); setDraft(activeId, ''); }
      send(ids, files, text);
    }
  }

  // ----- header: online / last seen / typing -----
  const subEl = h('div', { class: 'sub' });
  const other = kind === 'direct' ? others[0] : null;
  headSub = () => {
    const t = [...typingNow.entries()].filter(([, v]) => v.until > Date.now());
    if (t.length) {
      mount(subEl, h('span', { class: 'typing-txt' }, kind === 'direct' ? 'typing' : `${t.map(([, v]) => v.name).join(', ')} ${t.length > 1 ? 'are' : 'is'} typing`, h('i'), h('i'), h('i')));
      typingRow.classList.remove('hidden');
      if (atBottom()) toBottom(true);
      return;
    }
    typingRow.classList.add('hidden');
    if (other) {
      const p = online.get(other.id) || { last_seen_at: other.last_seen_at };
      mount(subEl, p.online ? h('span', { class: 'on' }, 'online') : lastSeen(p.last_seen_at));
    } else {
      const n = others.filter((m) => online.get(m.id)?.online).length + 1;
      mount(subEl, `${data.members.length} members${n > 1 ? ` · ${n} online` : ''}`);
    }
  };
  headSub();
  refreshPresence(others.map((m) => m.id).slice(0, 200));
  pollTimer = setInterval(() => (document.body.contains(wrap) ? refreshPresence(others.map((m) => m.id).slice(0, 200)) : clearInterval(pollTimer)), 30000);

  // ----- live updates -----
  let readTimer = null;
  function markRead() {
    clearTimeout(readTimer);
    readTimer = setTimeout(() => {
      const last = Math.max(0, ...[...msgs.keys()]);
      if (last > 0 && document.visibilityState === 'visible') post(`/api/chat/${activeId}/read`, { last_id: last }).catch(() => {});
    }, 400);
  }
  liveOff = onLive((d) => {
    if (!document.body.contains(wrap)) { liveOff?.(); return; }
    if (d.type === 'message') {
      const c = convs.items.find((x) => x.id === d.message.conversation_id);
      if (c) { c.last_body = d.message.body || (d.message.voice_ms ? 'Voice message' : 'Photo or file'); c.last_sender_id = d.message.sender_id; c.last_message_at = d.message.created_at; if (d.message.conversation_id !== activeId && d.message.sender_id !== me) c.unread = (c.unread || 0) + 1; convs.items.sort((a, b) => (b.kind === 'company') - (a.kind === 'company') || String(b.last_message_at || '').localeCompare(String(a.last_message_at || ''))); drawList(); }
      if (d.message.conversation_id !== activeId || msgs.has(d.message.id)) return;
      if (d.message.sender_id === me && [...msgs.values()].some((m) => m.pending)) return; // our own message: the send() reply puts it in place
      typingNow.delete(d.message.sender_id); headSub();
      const stick = atBottom();
      addMessage(d.message, { anim: 'recv' });
      regroup();
      if (d.message.sender_id !== me) blip('recv');
      if (stick) { toBottom(true); markRead(); }
      else { unseen++; const n = downBtn.querySelector('.n'); n.textContent = unseen; n.classList.remove('hidden'); downBtn.classList.remove('hidden'); }
    } else if (d.type === 'read' && d.conversation_id === activeId) {
      const m = members.get(d.staff_id); if (m) m.last_read_id = Math.max(m.last_read_id || 0, d.last_read_id);
      refreshTicks();
    } else if (d.type === 'typing' && d.conversation_id === activeId && d.staff_id !== me) {
      typingNow.set(d.staff_id, { name: d.name, until: Date.now() + 4500 });
      headSub(); setTimeout(headSub, 4600);
    } else if (d.type === 'reaction' && d.conversation_id === activeId) {
      updateMessage({ id: d.message_id, reactions: d.reactions });
    } else if (d.type === 'edited' && d.conversation_id === activeId) {
      updateMessage(d.message);
    } else if (d.type === 'deleted' && d.conversation_id === activeId) {
      updateMessage({ id: d.message_id, deleted_at: 'now', body: '', file_id: null, reactions: [] });
    }
  });
  const vis = () => { if (!document.body.contains(wrap)) return document.removeEventListener('visibilitychange', vis); if (document.visibilityState === 'visible' && atBottom()) markRead(); };
  document.addEventListener('visibilitychange', vis);
  setCounts({ messages: Math.max(0, state.unread.messages - (conv.unread || 0)) });
  conv.unread = 0; drawList();

  mount(mainEl,
    h('div', { class: 'chat-head' },
      h('a', { href: '#/messages', class: 'icon-btn back', 'aria-label': 'Back to chats' }, icon('back')),
      kind === 'direct' ? avatar(conv.title, other?.photo_file_id) : h('span', { class: 'cavatar group' }, icon(kind === 'company' ? 'megaphone' : 'users')),
      h('div', { class: 'who' }, h('strong', null, conv.title), subEl),
      h('button', { class: 'icon-btn', title: 'Chat colours and wallpaper', 'aria-label': 'Customise chat', onclick: () => customiseChat(() => go(location.hash)) }, icon('palette'))),
    wall,
    canPost ? h('div', { class: 'composer' }, replyBar, h('div', { class: 'cbar' }, attachBtn, h('div', { class: 'cfield' }, input), recPanel, sendBtn, micBtn))
      : h('div', { class: 'composer muted small', style: { padding: '12px', textAlign: 'center' } }, 'Company channel: announcements from management only.'));
  requestAnimationFrame(() => toBottom(false));
  setTimeout(() => toBottom(false), 300);
  return h('div', { class: 'chat-page' }, wrap);
}

// ---------------- "Customise chat" panel with live preview ----------------
export function customiseChat(onSaved) {
  const cl = state.me.chat_look;
  const mgmt = isMgmt();
  let mode = !cl.company.allow_personal && mgmt ? 'company' : 'mine';
  let draft;
  const resetDraft = () => { draft = mode === 'company' ? { ...cl.company } : { ...effectiveLook(cl) }; };
  resetDraft();
  // The last picture chosen stays on offer even after another wallpaper is picked.
  let myPic = draft.wallpaper.startsWith('file:') ? draft.wallpaper : null;

  const preview = h('div', { class: 'chat-wall look-preview' });
  const body = h('div', { class: 'look-grid' });
  const controls = h('div', { class: 'look-controls' });
  body.append(controls, h('div', { class: 'look-side' }, h('div', { class: 'small muted', style: { marginBottom: '6px' } }, 'Preview'), preview,
    h('button', { class: 'btn secondary sm block', style: { marginTop: '8px' }, onclick: () => drawPreview(true) }, icon('refresh'), 'Play the animation')));

  function drawPreview(play = false) {
    const mk = (me, text, extra = '') => h('div', { class: 'mrow ' + (me ? 'me ' : '') + 'last ' + extra }, h('div', { class: 'stack' }, h('div', { class: 'bubble' }, h('div', { class: 'text' }, text), h('span', { class: 'meta' }, '09:41', me ? h('span', { class: 'tick read' }, icon('checks')) : null))));
    const rows = [
      h('div', { class: 'day' }, h('span', null, 'Today')),
      mk(false, 'Good morning! Is the report ready?'),
      mk(true, 'Yes, sending it now.'),
      mk(false, 'Excellent work, thank you.', play ? `anim-recv fx-${draft.anim}` : ''),
      mk(true, 'Excellence is our standard.', play ? `anim-send fx-${draft.anim}` : ''),
    ];
    const sc = h('div', { class: 'chat-msgs' }, rows);
    mount(preview, sc);
    paintWall(preview, draft);
    if (play && draft.anim === 'none') toast('Animations are switched off.', 'info', 1500);
  }

  const seg = (items, key) => h('div', { class: 'seg' }, items.map(([v, label]) => h('button', { type: 'button', class: draft[key] === v ? 'on' : '', onclick: () => { draft[key] = v; draw(); drawPreview(key === 'anim'); } }, label)));
  const wpTile = ([id, label]) => h('button', { type: 'button', class: 'wp-tile wp-' + id + (draft.wallpaper === id ? ' on' : ''), onclick: () => { draft.wallpaper = id; draw(); drawPreview(); } }, h('span', null, label));

  function draw() {
    const locked = mode === 'mine' && !cl.company.allow_personal;
    const custom = h('input', { type: 'color', value: draft.accent, 'aria-label': 'Any colour', oninput: (e) => { draft.accent = e.target.value.toUpperCase(); drawPreview(); }, onchange: draw });
    mount(controls,
      mgmt ? h('div', { class: 'seg', style: { marginBottom: '14px' } },
        h('button', { type: 'button', class: mode === 'mine' ? 'on' : '', onclick: () => { mode = 'mine'; resetDraft(); draw(); drawPreview(); } }, 'My chat'),
        h('button', { type: 'button', class: mode === 'company' ? 'on' : '', onclick: () => { mode = 'company'; resetDraft(); draw(); drawPreview(); } }, 'Everyone (company default)')) : null,
      locked ? h('div', { class: 'notice' }, icon('lock'), 'Management has set one chat look for everyone.') : null,
      h('fieldset', { disabled: locked, class: 'look-fields' },
        h('label', null, 'Colour'),
        h('div', { class: 'swatches' }, SWATCHES.map((c) => h('button', { type: 'button', class: 'sw' + (draft.accent === c ? ' on' : ''), style: { background: c }, title: c, 'aria-label': 'Colour ' + c, onclick: () => { draft.accent = c; draw(); drawPreview(); } })),
          h('label', { class: 'sw any', title: 'Pick any colour' }, icon('palette'), custom)),
        h('label', null, 'Wallpaper'),
        h('div', { class: 'wp-grid' }, WALLPAPERS.map(wpTile),
          myPic ? (() => {
            const t = h('button', { type: 'button', class: 'wp-tile wp-photo' + (draft.wallpaper === myPic ? ' on' : ''), onclick: () => { draft.wallpaper = myPic; draw(); drawPreview(); } }, h('span', null, 'Your picture'));
            fileUrl(myPic.slice(5)).then((u) => t.style.setProperty('--wall-img', `url("${u}")`)).catch(() => {});
            return t;
          })() : null,
          h('button', { type: 'button', class: 'wp-tile upload', onclick: async () => {
            const f = await pickFile('image/*');
            if (!f) return;
            const up = await act(() => uploadFile(f, 'wallpaper'));
            if (up) { myPic = draft.wallpaper = 'file:' + up.id; draw(); drawPreview(); }
          } }, icon('upload'), h('span', null, 'Upload a picture'))),
        h('label', null, 'Bubbles'), seg(BUBBLES, 'bubble'),
        h('label', null, 'Message animation'), seg(ANIMS, 'anim'),
        h('label', null, 'Text size'), seg(SIZES, 'text'),
        h('label', { class: 'check', style: { marginTop: '12px' } }, h('input', { type: 'checkbox', checked: draft.sound, onchange: (e) => { draft.sound = e.target.checked; } }), 'Play a soft sound when messages are sent and received'),
        mode === 'company' ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: draft.allow_personal, onchange: (e) => { draft.allow_personal = e.target.checked; } }), 'Let staff choose their own chat look') : null),
      h('div', { class: 'actions', style: { marginTop: '16px' } },
        h('button', { class: 'btn', disabled: locked, onclick: save }, icon('check'), mode === 'company' ? 'Save for everyone' : 'Save my chat look'),
        mode === 'mine' && cl.mine ? h('button', { class: 'btn ghost', onclick: resetMine }, 'Use the company look') : null));
  }

  async function save() {
    const { allow_personal, ...mine } = draft;
    const r = await act(() => (mode === 'company' ? put('/api/admin/chat-look', draft) : put('/api/chat/look', mine)), mode === 'company' ? 'Chat look saved for everyone.' : 'Your chat look is saved.');
    if (!r) return;
    if (mode === 'company') cl.company = r.company; else cl.mine = r.mine;
    applyChatLook();
    m.close();
    onSaved?.();
  }
  async function resetMine() {
    const r = await act(() => put('/api/chat/look', { reset: true }), 'Back to the company chat look.');
    if (!r) return;
    cl.mine = null; applyChatLook(); m.close(); onSaved?.();
  }

  draw();
  const m = modal('Customise chat', body, { wide: true });
  drawPreview(true);
}

export const chatRoutes = [
  ['/messages', messagesPage],
  ['/messages/:id', messagesPage],
];
