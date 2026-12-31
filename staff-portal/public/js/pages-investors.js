// Investors & clients: the Owner's private register (and anyone the Owner gives "investors" access).
import { h, mount, fmtDate, naira, pill, modal, table, tabs, pageHead, toast, confirmBox, cap } from './ui.js';
import { icon } from './icons.js';
import { get, post, put, del, act, uploadFile, pickFile, pickFiles, openFile, download } from './api.js';
import { rerender } from './app.js';

const STATUS_PILL = { active: 'approved', prospect: 'pending', paused: 'pending', ended: 'rejected' };
const field = (label, input, hint) => h('label', { class: 'field' }, h('span', null, label), input, hint ? h('small', { class: 'muted' }, hint) : null);
const inp = (value, attrs = {}) => h('input', { value: value ?? '', ...attrs });
const owing = (c) => Math.max(0, (c.fee_kobo || 0) - (c.paid_kobo || 0));
const play = () => h('span', { class: 'yt-mark', 'aria-hidden': 'true' }, '▶');
const ytLink = (c) => (c.channel_url ? h('a', { class: 'yt-link', href: c.channel_url, target: '_blank', rel: 'noopener noreferrer', onclick: (e) => e.stopPropagation() }, play(), c.channel_name || 'YouTube channel') : c.channel_name ? h('span', { class: 'yt-link' }, play(), c.channel_name) : null);
function moneyLine(c) {
  if (!c.fee_kobo && !c.paid_kobo) return null;
  const o = owing(c);
  return h('span', { class: 'small' }, `Paid ${naira(c.paid_kobo)} of ${naira(c.fee_kobo)} · `, o ? h('strong', { class: 'owing' }, `Owing ${naira(o)}`) : h('strong', { class: 'paid-up' }, 'Paid in full'));
}
const match = (q, ...vals) => !q || vals.some((v) => String(v || '').toLowerCase().includes(q));

async function investorsPage({ query }) {
  const tab = query.get('tab') || 'investors';
  const d = await get('/api/admin/investors');
  const search = h('input', { type: 'search', placeholder: tab === 'clients' ? 'Search clients by name, company, service…' : 'Search investors by name, phone, email…', 'aria-label': 'Search' });
  const list = h('div');
  const pctOff = d.investors.length && Math.abs(d.total_percentage - 100) > 0.001;
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    const empty = (what) => h('p', { class: 'muted' }, q ? `No ${what} matches your search.` : `No ${what}s yet. Tap “Add ${what}” to add the first one.`);
    if (tab === 'clients') {
      const rows = d.clients.filter((c) => match(q, c.name, c.company, c.service, c.contact, c.notes, c.status, c.channel_name));
      mount(list, rows.length ? rows.map((c) => h('button', { type: 'button', class: 'reg-row', onclick: () => clientModal(c, d.statuses) },
        h('div', { class: 'reg-main' }, h('strong', null, c.name), ytLink(c), h('span', { class: 'small muted' }, [c.company, c.service].filter(Boolean).join(' · ') || '—'), moneyLine(c),
          h('span', { class: 'small muted' }, [c.contact, c.start_date ? 'Since ' + fmtDate(c.start_date) : '', c.files.length ? `${c.files.length} file${c.files.length > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · '))),
        h('div', { class: 'reg-side' }, pill(STATUS_PILL[c.status], cap(c.status))))) : empty('client'));
    } else {
      const rows = d.investors.filter((i) => match(q, i.full_name, i.phone, i.email, i.notes));
      mount(list, rows.length ? rows.map((i) => h('div', { class: 'reg-row', role: 'button', tabindex: 0, onclick: () => investorModal(i), onkeydown: (e) => e.key === 'Enter' && investorModal(i) },
        h('div', { class: 'reg-main' }, h('strong', null, i.full_name), h('span', { class: 'small muted' }, [i.phone, i.email].filter(Boolean).join(' · ') || 'No contact details'),
          h('span', { class: 'small muted' }, i.joined_on ? 'Joined ' + fmtDate(i.joined_on) : 'Date joined not set'),
          i.agreement_file_id ? h('button', { type: 'button', class: 'btn sm secondary', onclick: (e) => { e.stopPropagation(); act(() => openFile(i.agreement_file_id)); } }, icon('file'), 'Agreement') : h('span', { class: 'small muted' }, 'No agreement attached')),
        h('div', { class: 'reg-side' }, h('div', { class: 'reg-pct' }, `${i.percentage}%`), h('div', { class: 'small' }, naira(i.amount_kobo))))) : empty('investor'));
    }
  };
  search.addEventListener('input', draw);
  draw();
  return h('div', null,
    pageHead('Investors & clients',
      h('button', { class: 'btn secondary', onclick: () => act(() => download('/api/admin/investors/export', 'RichNation-investors-and-clients.xlsx'), 'Downloaded.') }, icon('download'), 'Excel'),
      h('button', { class: 'btn', onclick: () => (tab === 'clients' ? clientModal(null, d.statuses) : investorModal(null)) }, icon('plus'), tab === 'clients' ? 'Add client' : 'Add investor')),
    h('p', { class: 'muted' }, 'Private to the Owner and anyone the Owner allows. Every change is recorded, and deleting needs your password.'),
    h('div', { class: 'grid grid-4' },
      h('div', { class: 'stat' }, h('div', { class: 'label' }, 'Investors'), h('div', { class: 'value' }, d.investors.length)),
      h('div', { class: 'stat' }, h('div', { class: 'label' }, 'Total invested'), h('div', { class: 'value' }, naira(d.total_amount_kobo))),
      h('div', { class: 'stat' + (pctOff ? ' warn' : ' accent') }, h('div', { class: 'label' }, 'Shares add up to'), h('div', { class: 'value' }, `${d.total_percentage}%`)),
      h('div', { class: 'stat' }, h('div', { class: 'label' }, 'Active clients'), h('div', { class: 'value' }, d.clients.filter((c) => c.status === 'active').length), h('div', { class: 'sub' }, `of ${d.clients.length}`)),
      h('div', { class: 'stat' + (d.total_owing_kobo ? ' warn' : '') }, h('div', { class: 'label' }, 'Clients still owe'), h('div', { class: 'value' }, naira(d.total_owing_kobo)), h('div', { class: 'sub' }, (() => { const n = d.clients.filter((c) => owing(c)).length; return n ? `${n} client${n > 1 ? 's' : ''}` : 'Nobody owes'; })()))),
    pctOff ? h('div', { class: 'alert warn' }, icon('alert'), ` The investors’ shares add up to ${d.total_percentage}%, not 100%. Check the percentages.`) : null,
    tabs([['#/admin/investors', `Investors (${d.investors.length})`], ['#/admin/investors?tab=clients', `Clients (${d.clients.length})`], ['#/admin/investors?tab=history', 'History']], tab === 'clients' ? '#/admin/investors?tab=clients' : tab === 'history' ? '#/admin/investors?tab=history' : '#/admin/investors'),
    tab === 'history' ? await historyList() : h('div', { class: 'card' }, h('div', { class: 'search-row' }, search), list));
}

async function historyList() {
  const r = await get('/api/admin/investors/history');
  const LABEL = { 'investor.add': 'Investor added', 'investor.edit': 'Investor changed', 'investor.delete': 'Investor deleted', 'investor.export': 'Excel downloaded', 'client.add': 'Client added', 'client.edit': 'Client changed', 'client.delete': 'Client deleted', 'client.payment': 'Client payment' };
  return table([
    { label: 'When', render: (a) => fmtDate(a.created_at, true) },
    { label: 'What', render: (a) => h('strong', null, LABEL[a.action] || a.action) },
    { label: 'Details', render: (a) => a.details || '' },
    { label: 'By', render: (a) => a.actor || '—' },
  ], r.items, { empty: 'Nothing recorded yet.' });
}

function investorModal(i) {
  const name = inp(i?.full_name, { maxlength: 120, required: true, placeholder: 'Full name' });
  const phone = inp(i?.phone, { type: 'tel', maxlength: 30, placeholder: '+234…' });
  const email = inp(i?.email, { type: 'email', maxlength: 160 });
  const amount = inp(i ? i.amount_kobo / 100 : '', { type: 'number', min: 0, step: '0.01', inputmode: 'decimal', placeholder: '0' });
  const pct = inp(i?.percentage ?? '', { type: 'number', min: 0, max: 100, step: '0.01', inputmode: 'decimal', placeholder: 'e.g. 10' });
  const joined = inp(i?.joined_on, { type: 'date' });
  const notes = h('textarea', { rows: 3, maxlength: 4000 }, i?.notes || '');
  let fileId; // undefined = keep, null = remove, number = new file
  const fileBox = h('div', { class: 'actions' });
  const drawFile = (label) => mount(fileBox,
    label ? h('span', { class: 'file-tag' }, icon('file'), label) : h('span', { class: 'muted small' }, 'No agreement attached'),
    h('button', { type: 'button', class: 'btn sm secondary', onclick: async () => {
      const f = await pickFile('.pdf,application/pdf'); if (!f) return;
      if (f.type !== 'application/pdf') return toast('The agreement must be a PDF.', 'error');
      const up = await act(() => uploadFile(f, 'investor')); if (up) { fileId = up.id; drawFile(up.filename); }
    } }, icon('clip'), label ? 'Replace PDF' : 'Attach PDF'),
    label ? h('button', { type: 'button', class: 'btn sm ghost', onclick: () => { fileId = null; drawFile(''); } }, 'Remove') : null);
  drawFile(i?.agreement_name || '');
  const save = async () => {
    const body = { full_name: name.value, phone: phone.value, email: email.value, amount: amount.value, percentage: pct.value || 0, joined_on: joined.value, notes: notes.value };
    if (fileId !== undefined) body.agreement_file_id = fileId;
    const r = await act(() => (i ? put('/api/admin/investors/' + i.id, body) : post('/api/admin/investors', body)), i ? 'Investor updated.' : 'Investor added.');
    if (r) { m.close(); rerender(); }
  };
  const m = modal(i ? 'Edit investor' : 'Add investor', h('div', null,
    field('Name *', name),
    h('div', { class: 'form-row' }, field('Phone', phone), field('Email', email)),
    h('div', { class: 'form-row' }, field('Amount invested (₦)', amount), field('Share (%)', pct)),
    field('Date joined', joined),
    field('Agreement (PDF)', fileBox),
    field('Notes', notes),
    h('div', { class: 'actions', style: { justifyContent: 'space-between' } },
      i ? h('button', { class: 'btn danger ghost', onclick: () => remove('investor', i.id, i.full_name, m) }, icon('trash'), 'Delete') : h('span'),
      h('div', { class: 'actions' }, h('button', { class: 'btn secondary', onclick: () => m.close() }, 'Cancel'), h('button', { class: 'btn', onclick: save }, icon('check'), 'Save')))), { wide: true });
}

function clientModal(c, statuses) {
  const name = inp(c?.name, { maxlength: 120, required: true, placeholder: 'Client name' });
  const company = inp(c?.company, { maxlength: 160 });
  const contact = inp(c?.contact, { maxlength: 200, placeholder: 'Phone, email or contact person' });
  const service = inp(c?.service, { maxlength: 200, placeholder: 'e.g. Brand design, music production' });
  const start = inp(c?.start_date, { type: 'date' });
  const status = h('select', null, statuses.map((s) => h('option', { value: s, selected: (c?.status || 'active') === s }, cap(s))));
  const notes = h('textarea', { rows: 3, maxlength: 4000 }, c?.notes || '');
  const channel = inp(c?.channel_name, { maxlength: 120, placeholder: 'e.g. RichNation Music TV' });
  const channelUrl = inp(c?.channel_url, { type: 'url', maxlength: 300, placeholder: 'https://www.youtube.com/@channel' });
  const fee = inp(c && c.fee_kobo ? c.fee_kobo / 100 : '', { type: 'number', min: 0, step: '0.01', inputmode: 'decimal', placeholder: '0' });
  const paid = inp(c && c.paid_kobo ? c.paid_kobo / 100 : '', { type: 'number', min: 0, step: '0.01', inputmode: 'decimal', placeholder: '0' });
  const balance = h('div', { class: 'balance-box', role: 'status' });
  const showBalance = () => {
    const f = Math.round(Number(fee.value || 0) * 100), p = Math.round(Number(paid.value || 0) * 100);
    if (!f && !p) { balance.textContent = 'Enter what the client agreed to pay and what they have paid so far.'; balance.className = 'balance-box muted'; return; }
    if (p > f) { balance.textContent = 'The amount paid is more than the amount to pay. Check both amounts.'; balance.className = 'balance-box owing'; return; }
    balance.textContent = f - p ? `Still owing: ${naira(f - p)}` : 'Paid in full';
    balance.className = 'balance-box ' + (f - p ? 'owing' : 'paid-up');
  };
  fee.addEventListener('input', showBalance); paid.addEventListener('input', showBalance); showBalance();
  const files = [...(c?.files || [])];
  const fileBox = h('div', { class: 'client-files' });
  const drawFiles = () => mount(fileBox,
    files.map((f, n) => h('div', { class: 'file-row' },
      h('button', { type: 'button', class: 'btn sm secondary', onclick: () => act(() => openFile(f.id)) }, icon('file'), f.filename),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Remove ' + f.filename, onclick: () => { files.splice(n, 1); drawFiles(); } }, icon('x')))),
    files.length < 10 ? h('button', { type: 'button', class: 'btn sm secondary', onclick: async () => {
      const picked = (await pickFiles()).slice(0, 10 - files.length);
      for (const f of picked) { const up = await act(() => uploadFile(f, 'client')); if (up) files.push({ id: up.id, filename: up.filename }); }
      drawFiles();
    } }, icon('clip'), 'Attach files') : null);
  drawFiles();
  const save = async () => {
    const body = { name: name.value, company: company.value, contact: contact.value, service: service.value, start_date: start.value, status: status.value, notes: notes.value, channel_name: channel.value, channel_url: channelUrl.value, fee: fee.value, paid: paid.value, file_ids: files.map((f) => f.id) };
    const r = await act(() => (c ? put('/api/admin/clients/' + c.id, body) : post('/api/admin/clients', body)), c ? 'Client updated.' : 'Client added.');
    if (r) { m.close(); rerender(); }
  };
  const m = modal(c ? 'Edit client' : 'Add client', h('div', null,
    field('Name *', name),
    h('div', { class: 'form-row' }, field('Company', company), field('Contact', contact)),
    field('Service', service),
    h('div', { class: 'form-row' }, field('YouTube channel name', channel), field('Channel link', channelUrl)),
    h('div', { class: 'form-row' }, field('Start date', start), field('Status', status)),
    h('div', { class: 'form-row' }, field('Amount to pay the company (₦)', fee), field('Paid so far (₦)', paid)),
    balance,
    c && owing(c) ? h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn sm secondary', onclick: () => paymentModal(c, m) }, icon('cash'), 'Record a payment')) : null,
    field('Attachments', fileBox, 'Contracts, briefs or invoices: PDF, Word, Excel, PowerPoint or pictures, up to 10 MB each.'),
    field('Notes', notes),
    h('div', { class: 'actions', style: { justifyContent: 'space-between' } },
      c ? h('button', { class: 'btn danger ghost', onclick: () => remove('client', c.id, c.name, m) }, icon('trash'), 'Delete') : h('span'),
      h('div', { class: 'actions' }, h('button', { class: 'btn secondary', onclick: () => m.close() }, 'Cancel'), h('button', { class: 'btn', onclick: save }, icon('check'), 'Save')))), { wide: true });
}

function paymentModal(c, parent) {
  const amount = inp('', { type: 'number', min: 0, step: '0.01', inputmode: 'decimal', placeholder: '0' });
  const note = inp('', { maxlength: 200, placeholder: 'e.g. Bank transfer, December' });
  const p = modal('Record a payment', h('div', null,
    h('p', { class: 'muted' }, `${c.name} has paid ${naira(c.paid_kobo)} of ${naira(c.fee_kobo)} and still owes ${naira(owing(c))}.`),
    field('Amount received (₦)', amount), field('Note (optional)', note),
    h('div', { class: 'actions', style: { justifyContent: 'flex-end' } }, h('button', { class: 'btn secondary', onclick: () => p.close() }, 'Cancel'),
      h('button', { class: 'btn', onclick: async () => { const r = await act(() => post(`/api/admin/clients/${c.id}/payment`, { amount: amount.value, note: note.value }), 'Payment recorded.'); if (r) { p.close(); parent.close(); rerender(); } } }, icon('check'), 'Save payment'))));
}

async function remove(kind, id, label, m) {
  if (!(await confirmBox(`Delete ${label}?`, `This removes the ${kind} and their files for good. You will be asked for your password. The deletion is recorded in the history.`, { okText: 'Delete', danger: true }))) return;
  const r = await act(() => del(`/api/admin/${kind === 'client' ? 'clients' : 'investors'}/${id}`), `${kind === 'client' ? 'Client' : 'Investor'} deleted.`);
  if (r) { m.close(); rerender(); }
}

export const investorRoutes = [['/admin/investors', investorsPage]];
