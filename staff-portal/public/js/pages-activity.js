// Management only: staff activity — who is online, time in the portal, pages, place, device, unanswered messages.
import { h, pageHead, table, timeAgo, initials, ROLE_LABEL, fmtDate } from './ui.js';
import { icon } from './icons.js';
import { get, fileUrl } from './api.js';

const PAGE_NAMES = {
  '/': 'Dashboard', '/reports': 'Reports', '/tasks': 'Tasks', '/wallet': 'Wallet', '/performance': 'Performance', '/leave': 'Leave',
  '/attendance': 'Attendance', '/inbox': 'Inbox', '/messages': 'Messages', '/announcements': 'Announcements', '/support': 'Support',
  '/suggestion': 'Suggestion box', '/feedback': 'Reviews', '/profile': 'Profile', '/job': 'Job description', '/policy': 'Company policy',
  '/rules': 'Rules', '/strikes': 'Strikes', '/letters': 'Letters', '/appraisals': 'Appraisals', '/settings': 'Settings',
};
export function pageName(route = '') {
  const path = route.replace(/^#/, '').split('?')[0] || '/';
  if (path.startsWith('/admin')) return 'Management: ' + (path.split('/')[2] || 'overview');
  const base = '/' + (path.split('/')[1] || '');
  return PAGE_NAMES[base] || path;
}
// The same page opened for different people (e.g. two staff records) counts as one page.
function topPages(list) {
  const m = new Map();
  for (const p of list) { const k = pageName(p.route); m.set(k, (m.get(k) || 0) + p.n); }
  return [...m].sort((a, b) => b[1] - a[1]);
}
const hm = (secs) => { const m = Math.round(secs / 60); if (!m) return '0 min'; return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`; };
const clock = (s) => (s ? s.slice(11, 16) : '—');

function avatar(p, size = 36) {
  const a = h('span', { class: 'avatar', style: { width: size + 'px', height: size + 'px', fontSize: size * 0.38 + 'px' } }, initials(p.full_name));
  if (p.photo_file_id) fileUrl(p.photo_file_id).then((src) => a.replaceChildren(h('img', { src, alt: '' }))).catch(() => {});
  return h('span', { class: 'av-wrap act-av' }, a, p.online ? h('span', { class: 'online-dot', title: 'Online now' }) : null);
}

// One-series bar chart (brand orange), with a tooltip on every bar.
function bars(data, { label, value, fmt = (v) => v, title }) {
  const max = Math.max(1, ...data.map(value));
  return h('div', { class: 'card act-chart' }, h('h3', null, title),
    data.length ? h('div', { class: 'bars', role: 'img', 'aria-label': title },
      data.map((d) => h('div', { class: 'bar-col', tabindex: '0', 'data-tip': `${label(d)}: ${fmt(value(d))}` },
        h('div', { class: 'bar', style: { height: Math.max(value(d) ? 4 : 0, (value(d) / max) * 100) + '%' } }),
        h('span', { class: 'bar-x' }, label(d).split(' ')[0])))) : h('p', { class: 'muted' }, 'No activity yet.'));
}

async function activityPage({ query }) {
  const day = query.get('date') || '';
  const r = await get('/api/admin/activity' + (day ? '?date=' + day : ''));
  const t = r.totals;
  const picker = h('input', { type: 'date', value: r.day, max: r.today, style: { width: 'auto' }, onchange: (e) => { location.hash = '#/admin/activity?date=' + e.target.value; } });
  const stat = (label, value, sub) => h('div', { class: 'stat' }, h('div', { class: 'label' }, label), h('div', { class: 'value' }, value), sub ? h('div', { class: 'sub' }, sub) : null);
  const isToday = r.day === r.today;
  const late = (p) => p.first_seen && r.work_start_time && p.first_seen.slice(11, 16) > r.work_start_time;
  // Working hours (06:00–22:00), widened to include any earlier or later activity.
  const seen = r.hours.filter((x) => x.people).map((x) => x.h);
  const lo = Math.min(6, ...seen), hi = Math.max(22, ...seen);
  const hours = Array.from({ length: hi - lo + 1 }, (_, i) => ({ h: lo + i, people: r.hours.find((x) => x.h === lo + i)?.people || 0 }));
  const search = h('input', { type: 'search', placeholder: 'Search staff', style: { maxWidth: '260px' } });
  const filter = h('select', { style: { width: 'auto' } }, [['all', 'Everyone'], ['online', 'Online now'], ['active', 'Active this day'], ['away', 'Not seen this day']].map(([v, l]) => h('option', { value: v }, l)));
  const list = h('div');
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    const rows = r.items.filter((p) => (!q || p.full_name.toLowerCase().includes(q)) && (filter.value === 'all' || (filter.value === 'online' ? p.online : filter.value === 'active' ? p.first_seen : !p.first_seen)));
    list.replaceChildren(table([
      { label: 'Staff', render: (p) => h('div', { class: 'act-who' }, avatar(p), h('div', null, h('strong', null, p.full_name), h('div', { class: 'small muted' }, p.position_title || ROLE_LABEL[p.role] || ''))) },
      { label: 'Status', render: (p) => p.online ? h('span', { class: 'pill green' }, 'Online') : h('span', { class: 'small muted' }, p.last_seen_at ? 'Last seen ' + timeAgo(p.last_seen_at) : 'Never') },
      { label: 'First seen', render: (p) => h('span', null, clock(p.first_seen), late(p) ? h('span', { class: 'pill amber', style: { marginLeft: '6px' } }, 'Late') : null), nowrap: true },
      { label: 'Last active', render: (p) => clock(p.last_active), nowrap: true },
      { label: 'Time online', right: true, render: (p) => (p.seconds ? hm(p.seconds) : '—'), nowrap: true },
      { label: 'Pages', right: true, render: (p) => p.pages || '—' },
      { label: 'Messages', right: true, render: (p) => p.messages_sent || '—' },
      { label: 'Clock-in', render: (p) => (p.clock_in ? `${p.clock_in.slice(0, 5)}${p.clock_out ? '–' + p.clock_out.slice(0, 5) : ''}` : '—'), nowrap: true },
      { label: 'Place & device', render: (p) => h('div', { class: 'small' }, p.place || '—', h('div', { class: 'muted' }, p.device ? `${p.device}${p.is_app ? ' · app' : ''}` : '')) },
    ], rows, { onRow: (p) => { location.hash = '#/admin/activity/' + p.id; }, empty: 'No one matches.' }));
  };
  search.addEventListener('input', draw); filter.addEventListener('change', draw); draw();
  return h('div', null, pageHead('Staff activity', picker),
    h('div', { class: 'grid grid-4' },
      stat('Online now', t.online, `of ${t.staff} staff`),
      stat(isToday ? 'Active today' : 'Active that day', t.active, `${t.staff - t.active} not seen`),
      stat('Time in the portal', hm(r.items.reduce((a, p) => a + p.seconds, 0)), 'All staff together'),
      stat('Read, no reply', t.unanswered, 'Direct messages')),
    h('div', { class: 'grid grid-2' },
      bars(hours, { title: 'People active by hour', label: (d) => `${String(d.h).padStart(2, '0')}:00`, value: (d) => d.people, fmt: (v) => `${v} ${v === 1 ? 'person' : 'people'}` }),
      bars(r.days, { title: 'Hours in the portal, last 14 days', label: (d) => fmtDate(d.day), value: (d) => d.hours, fmt: (v) => `${v} h` })),
    r.unanswered.length ? h('div', { class: 'card' }, h('h3', null, icon('checks'), ' Read but not replied'),
      h('ul', { class: 'list' }, r.unanswered.map((u) => h('li', null,
        h('span', null, h('strong', null, u.reader_name), ' read ', h('strong', null, u.from_name), '’s message ', h('span', { class: 'muted' }, timeAgo(u.created_at)), ' and has not replied.',
          h('div', { class: 'small muted' }, u.body ? `“${u.body.slice(0, 120)}”` : 'Photo or file')),
        h('a', { href: '#/admin/activity/' + u.reader_id, class: 'small' }, 'Details'))))) : null,
    r.top_pages.length ? h('div', { class: 'card' }, h('h3', null, 'Most used pages'),
      h('div', { class: 'chips' }, topPages(r.top_pages).slice(0, 10).map(([name, n]) => h('span', { class: 'chip' }, `${name} · ${n}`)))) : null,
    h('div', { class: 'card act-table' }, h('div', { class: 'card-head' }, h('h3', null, 'Everyone'), h('div', { class: 'actions' }, search, filter)), list));
}

async function personPage({ params }) {
  const r = await get('/api/admin/activity/' + params.id);
  const s = r.staff;
  const last = r.sessions[0];
  const stat = (label, value, sub) => h('div', { class: 'stat' }, h('div', { class: 'label' }, label), h('div', { class: 'value' }, value), sub ? h('div', { class: 'sub' }, sub) : null);
  const totalH = r.per_day.reduce((a, d) => a + d.hours, 0);
  return h('div', null,
    pageHead(s.full_name, h('a', { class: 'btn secondary', href: '#/admin/activity' }, icon('back'), 'All staff'), h('a', { class: 'btn ghost', href: '#/admin/staff/' + s.id }, 'Staff record')),
    h('div', { class: 'card act-head' }, avatar(s, 56), h('div', null, h('strong', null, s.full_name), h('div', { class: 'muted small' }, [s.position_title, s.department_name].filter(Boolean).join(' · ')),
      h('div', { class: 'small' }, s.online ? h('span', { class: 'pill green' }, 'Online now') : `Last seen ${s.last_seen_at ? timeAgo(s.last_seen_at) : 'never'}`))),
    h('div', { class: 'grid grid-4' },
      stat('Last 30 days', hm(totalH * 3600), `${r.per_day.length} day(s) active`),
      stat('Average reply time', r.reply_minutes === null ? '—' : r.reply_minutes < 60 ? `${r.reply_minutes} min` : `${Math.round(r.reply_minutes / 6) / 10} h`, `${r.replies} replies in direct chats`),
      stat('Read, no reply', r.unanswered.length, 'Direct messages'),
      stat('Last place', last ? [last.city, last.country].filter(Boolean).join(', ') || '—' : '—', last ? `${last.device}${last.is_app ? ' · app' : ''}` : '')),
    h('div', { class: 'grid grid-2' },
      bars(r.per_day, { title: 'Hours in the portal per day', label: (d) => fmtDate(d.day), value: (d) => d.hours, fmt: (v) => `${v} h` }),
      bars(r.messages_per_day, { title: 'Messages sent per day', label: (d) => fmtDate(d.day), value: (d) => d.n, fmt: (v) => `${v} message(s)` })),
    r.unanswered.length ? h('div', { class: 'card' }, h('h3', null, 'Read but not replied'), h('ul', { class: 'list' }, r.unanswered.map((u) => h('li', null,
      h('span', null, h('strong', null, u.from_name), ' · ', h('span', { class: 'muted' }, timeAgo(u.created_at)), h('div', { class: 'small muted' }, u.body ? `“${u.body.slice(0, 140)}”` : 'Photo or file')))))) : null,
    h('div', { class: 'card' }, h('h3', null, 'Sessions'), table([
      { label: 'Started', render: (x) => x.started_at.slice(0, 16), nowrap: true },
      { label: 'Last active', render: (x) => x.last_active_at.slice(11, 16), nowrap: true },
      { label: 'Time', right: true, render: (x) => hm(x.seconds), nowrap: true },
      { label: 'Pages', right: true, key: 'pages' },
      { label: 'Place', render: (x) => [x.city, x.region, x.country].filter(Boolean).join(', ') || '—' },
      { label: 'Device', render: (x) => `${x.device}${x.is_app ? ' · app' : ''}` },
      { label: 'IP', render: (x) => h('span', { class: 'small muted' }, x.ip) },
    ], r.sessions, { empty: 'No sessions yet.' })),
    h('div', { class: 'grid grid-2' },
      h('div', { class: 'card' }, h('h3', null, 'Recent pages'), h('ul', { class: 'list act-feed' }, r.pages.length ? r.pages.map((p) => h('li', null, h('span', null, pageName(p.route)), h('span', { class: 'small muted' }, p.at.slice(5, 16)))) : h('li', { class: 'muted' }, 'Nothing yet.'))),
      h('div', { class: 'card' }, h('h3', null, 'Clock-in'), table([
        { label: 'Day', render: (a) => fmtDate(a.day) },
        { label: 'In', render: (a) => h('span', null, (a.clock_in || '—').slice(0, 5), a.late ? h('span', { class: 'pill amber', style: { marginLeft: '6px' } }, 'Late') : null) },
        { label: 'Out', render: (a) => (a.clock_out || '—').slice(0, 5) },
        { label: 'Place', render: (a) => a.clock_in_place || '—' },
      ], r.attendance, { empty: 'No clock-ins yet.' }))));
}

export const activityRoutes = [
  ['/admin/activity', activityPage],
  ['/admin/activity/:id', personPage],
];
