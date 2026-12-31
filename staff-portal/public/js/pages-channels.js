// Channels & company worth (Owner and Admin only): each channel's followers, views and revenue, the totals,
// and the company's estimated worth. Management types and updates the figures; every change is kept.
import { h, modal, toast, confirmBox, pageHead, form, fmtDate } from './ui.js';
import { icon } from './icons.js';
import { get, post, put, del, act } from './api.js';

const PLATFORM = {
  youtube: { label: 'YouTube', color: '#ff0000', unit: 'subscribers', posts: 'videos' },
  facebook: { label: 'Facebook', color: '#1877f2', unit: 'followers', posts: 'posts' },
  tiktok: { label: 'TikTok', color: '#111111', unit: 'followers', posts: 'videos' },
  instagram: { label: 'Instagram', color: '#e1306c', unit: 'followers', posts: 'posts' },
  x: { label: 'X (Twitter)', color: '#111111', unit: 'followers', posts: 'posts' },
  podcast: { label: 'Podcast', color: '#7c3aed', unit: 'listeners', posts: 'episodes' },
  website: { label: 'Website', color: '#fd5a02', unit: 'visitors', posts: 'pages' },
  other: { label: 'Other', color: '#6b6b6b', unit: 'followers', posts: 'posts' },
};
const full = (n) => Number(n || 0).toLocaleString('en-GB');
const short = (n) => (Math.abs(n) < 10000 ? full(n) : Number(n).toLocaleString('en-GB', { notation: 'compact', maximumFractionDigits: 1 }));
let CUR = { NGN: { symbol: '₦' } };
const money = (minor, cur = 'NGN') => {
  if (minor == null) return '—';
  const v = minor / 100;
  return (CUR[cur]?.symbol || cur + ' ') + v.toLocaleString('en-GB', { maximumFractionDigits: cur === 'NGN' && Number.isInteger(v) ? 0 : 2, minimumFractionDigits: cur === 'NGN' && Number.isInteger(v) ? 0 : 2 });
};
const naira = (kobo) => money(kobo, 'NGN');
const shortNaira = (kobo) => (kobo == null ? '—' : Math.abs(kobo) < 1e9 ? naira(kobo) : '₦' + (kobo / 100).toLocaleString('en-GB', { notation: 'compact', maximumFractionDigits: 2 }));
const plain = (minor) => (minor ? String(minor / 100) : '');

function delta(now, before, at) {
  if (before == null || now === before) return null;
  const d = now - before;
  return h('span', { class: 'ch-delta ' + (d > 0 ? 'up' : 'down'), title: at ? `Since the update of ${fmtDate(at)}` : '' }, (d > 0 ? '▲ +' : '▼ −') + short(Math.abs(d)));
}

function channelCard(c, again) {
  const p = PLATFORM[c.platform] || PLATFORM.other;
  const prev = c.previous;
  const figure = (label, value, before, note) => h('div', { class: 'ch-fig' },
    h('div', { class: 'ch-fig-v', title: full(value) }, short(value), delta(value, before, prev?.at)),
    h('div', { class: 'ch-fig-l' }, label, note ? h('span', { class: 'muted' }, note) : null));
  return h('article', { class: 'card ch-card' },
    h('div', { class: 'ch-top' },
      h('span', { class: 'ch-badge', style: { background: p.color } }, p.label),
      c.url ? h('a', { class: 'ch-name', href: c.url, target: '_blank', rel: 'noopener noreferrer', title: c.name }, h('span', { class: 'ch-name-t' }, c.name), icon('external')) : h('span', { class: 'ch-name', title: c.name }, h('span', { class: 'ch-name-t' }, c.name))),
    h('div', { class: 'ch-figs' },
      figure(p.unit[0].toUpperCase() + p.unit.slice(1), c.followers, prev?.followers),
      figure('Views', c.views, prev?.views),
      figure(p.posts[0].toUpperCase() + p.posts.slice(1), c.posts, prev?.posts)),
    h('div', { class: 'ch-money' },
      h('div', null,
        h('div', { class: 'ch-fig-l' }, 'Revenue this month'),
        h('div', { class: 'ch-rev' }, money(c.revenue_month_minor, c.currency)),
        c.currency !== 'NGN' ? h('div', { class: 'small muted' }, c.revenue_month_kobo == null ? `No ${c.currency} rate entered yet` : '≈ ' + naira(c.revenue_month_kobo)) : null),
      h('div', null,
        h('div', { class: 'ch-fig-l' }, 'Revenue so far'),
        h('div', { class: 'ch-rev sm' }, money(c.revenue_total_minor, c.currency)),
        c.currency !== 'NGN' && c.revenue_total_kobo != null ? h('div', { class: 'small muted' }, '≈ ' + naira(c.revenue_total_kobo)) : null)),
    h('div', { class: 'ch-share', title: `${c.share}% of this month's revenue from all channels` },
      h('div', { class: 'ch-bar' }, h('i', { style: { width: Math.min(100, c.share) + '%' } })),
      h('span', { class: 'small muted' }, `${c.share}% of this month's revenue`)),
    c.notes ? h('p', { class: 'ch-notes' }, c.notes) : null,
    h('div', { class: 'small muted' }, `Updated ${fmtDate(c.updated_at, true)}${c.updated_by_name ? ' by ' + c.updated_by_name : ''}`),
    h('div', { class: 'actions' },
      h('button', { class: 'btn sm', onclick: () => channelModal(c, again) }, icon('pencil'), 'Update figures'),
      h('button', { class: 'btn sm secondary', onclick: () => historyModal(c) }, icon('chart'), 'History'),
      h('button', { class: 'btn sm secondary', 'aria-label': `Remove ${c.name}`, onclick: async () => {
        if (!(await confirmBox(`Remove ${c.name}?`, 'The channel and its history will be removed from this page. This cannot be undone.', { okText: 'Remove', danger: true }))) return;
        if (await act(() => del(`/api/admin/channels/${c.id}`))) { toast('Channel removed.', 'success'); again(); }
      } }, icon('trash'))));
}

function channelModal(c, done) {
  const currencies = Object.entries(CUR).map(([k, v]) => [k, `${k} · ${v.name}`]);
  const m = modal(c ? `Update ${c.name}` : 'Add a channel', form([
    { type: 'row', fields: [
      { name: 'platform', label: 'Platform', type: 'select', value: c?.platform || 'youtube', options: Object.entries(PLATFORM).map(([k, v]) => [k, v.label]) },
      { name: 'name', label: 'Channel name', value: c?.name || '', required: true, placeholder: 'For example: RichNation WBPT Podcast' },
    ] },
    { name: 'url', label: 'Link (optional)', value: c?.url || '', placeholder: 'https://youtube.com/@yourchannel' },
    { type: 'row', fields: [
      { name: 'followers', label: 'Followers / subscribers', value: c ? String(c.followers) : '', placeholder: 'e.g. 12,500' },
      { name: 'views', label: 'Total views', value: c ? String(c.views) : '', placeholder: 'e.g. 1,200,000' },
      { name: 'posts', label: 'Videos / posts', value: c ? String(c.posts) : '', placeholder: 'e.g. 310' },
    ] },
    { type: 'row', fields: [
      { name: 'currency', label: 'Revenue currency', type: 'select', value: c?.currency || 'NGN', options: currencies },
      { name: 'revenue_month', label: 'Revenue this month', value: plain(c?.revenue_month_minor), placeholder: 'e.g. 850.50' },
      { name: 'revenue_total', label: 'Revenue so far (all time)', value: plain(c?.revenue_total_minor), placeholder: 'e.g. 9,400' },
    ] },
    { name: 'notes', label: 'Notes (optional)', type: 'textarea', rows: 2, max: 1000, value: c?.notes || '', placeholder: 'For example: monetised since March; sponsorship deals' },
  ], {
    submitText: c ? 'Save figures' : 'Add channel',
    onSubmit: async (v) => {
      const r = await act(() => (c ? put(`/api/admin/channels/${c.id}`, v) : post('/api/admin/channels', v)));
      if (r) { m.close(); toast(c ? 'Figures saved.' : 'Channel added.', 'success'); done(); }
    },
  }), { wide: true });
}

async function historyModal(c) {
  const r = await act(() => get(`/api/admin/channels/${c.id}/history`));
  if (!r) return;
  const p = PLATFORM[c.platform] || PLATFORM.other;
  modal(`History: ${c.name}`, h('div', null,
    h('p', { class: 'muted small' }, 'Every time the figures are updated, they are kept here.'),
    h('div', { class: 'table-wrap' }, h('table', { class: 'table ch-hist' },
      h('thead', null, h('tr', null, ['Date', p.unit[0].toUpperCase() + p.unit.slice(1), 'Views', 'Revenue (month)', 'By'].map((t) => h('th', null, t)))),
      h('tbody', null, r.items.map((x) => h('tr', null,
        h('td', null, fmtDate(x.created_at)), h('td', null, full(x.followers)), h('td', null, full(x.views)),
        h('td', null, money(x.revenue_month_minor, x.currency)), h('td', null, x.set_by_name || '—'))))))), { wide: true });
}

function worthModal(w, done) {
  const currencies = Object.entries(CUR).map(([k, v]) => [k, `${k} · ${v.name}`]);
  const m = modal('Company worth (estimate)', form([
    { type: 'row', fields: [
      { name: 'currency', label: 'Currency', type: 'select', value: w?.currency || 'NGN', options: currencies },
      { name: 'amount', label: 'Estimated worth', value: plain(w?.amount_minor), required: true, placeholder: 'e.g. 250,000,000' },
    ] },
    { name: 'note', label: 'How it was worked out (optional)', type: 'textarea', rows: 3, max: 1000, value: '', placeholder: 'For example: channels, equipment, contracts and cash, from the accountant\'s review' },
  ], {
    submitText: 'Save worth',
    onSubmit: async (v) => {
      const r = await act(() => post('/api/admin/company-worth', v));
      if (r) { m.close(); toast('Company worth saved.', 'success'); done(); }
    },
  }));
}

async function channelsPage() {
  const d = await get('/api/admin/channels');
  CUR = d.currencies;
  const again = () => (location.hash = '#/admin/channels?t=' + Date.now());
  const t = d.totals, w = d.worth;
  const prevW = d.worth_history[1];
  const usd = d.rates.USD;
  const worthCard = h('section', { class: 'stat accent ch-worth' },
    h('div', { class: 'label' }, 'Company worth (estimate)'),
    w ? [
      h('div', { class: 'value' }, w.currency === 'NGN' ? shortNaira(w.kobo) : money(w.amount_minor, w.currency)),
      h('div', { class: 'sub' },
        w.currency !== 'NGN' && w.kobo != null ? '≈ ' + shortNaira(w.kobo) + ' · ' : '',
        w.currency === 'NGN' && usd ? `≈ ${money(Math.round(w.amount_minor / usd), 'USD')} · ` : '',
        `set ${fmtDate(w.created_at)}${w.set_by_name ? ' by ' + w.set_by_name : ''}`),
      prevW && prevW.kobo != null && w.kobo != null && prevW.kobo !== w.kobo ? h('div', { class: 'sub' }, `${w.kobo > prevW.kobo ? 'Up' : 'Down'} ${shortNaira(Math.abs(w.kobo - prevW.kobo))} since ${fmtDate(prevW.created_at)}`) : null,
      w.note ? h('p', { class: 'ch-worth-note' }, w.note) : null,
    ] : h('div', { class: 'sub' }, 'Not entered yet. Press "Update worth" to enter it.'),
    h('div', { class: 'actions' }, h('button', { class: 'btn sm', onclick: () => worthModal(w, again) }, icon('pencil'), 'Update worth')));
  const stat = (label, value, sub, title) => h('div', { class: 'stat', title: title || '' }, h('div', { class: 'label' }, label), h('div', { class: 'value' }, value), sub ? h('div', { class: 'sub' }, sub) : null);
  return h('div', null,
    pageHead('Channels & company worth', h('button', { class: 'btn', onclick: () => channelModal(null, again) }, icon('plus'), 'Add channel')),
    h('p', { class: 'muted' }, 'Private to the Owner and Admin. Type the figures from each platform and update them as often as you like; every update is kept, so you can see the growth. Money in other currencies is converted to Naira at the rates under Currencies & rates.'),
    d.missing_rates.length ? h('div', { class: 'alert warn' }, `No exchange rate has been entered for ${d.missing_rates.join(', ')}, so that revenue is not in the Naira totals. Add the rate under Currencies & rates.`) : null,
    worthCard,
    h('div', { class: 'grid grid-4 ch-stats' },
      stat('Channels', full(t.channels)),
      stat('Followers & subscribers', short(t.followers), 'all channels together', full(t.followers)),
      stat('Total views', short(t.views), `${short(t.posts)} videos and posts`, full(t.views)),
      stat('Revenue this month', shortNaira(t.revenue_month_kobo), `≈ ${shortNaira(t.revenue_month_kobo * 12)} a year at this rate`),
      stat('Revenue so far', shortNaira(t.revenue_total_kobo), 'all channels, all time')),
    h('h2', { class: 'ch-h2' }, 'Each channel'),
    d.channels.length ? h('div', { class: 'ch-grid' }, d.channels.map((c) => channelCard(c, again)))
      : h('div', { class: 'card empty' }, 'No channels yet. Press "Add channel" to add the YouTube, Facebook, TikTok and other channels.'));
}

export const channelRoutes = [['/admin/channels', channelsPage]];
