// Designs. Staff app: graphic designers upload finished designs for a RichNation brand and follow their approval.
// Management app (Owner and Admins): approve, ask for changes or reject, and keep the approved brand library.
import { h, mount, pageHead, tabs, fmtDate, pill, modal, toast } from './ui.js';
import { icon } from './icons.js';
import { get, post, put, act, uploadFile, pickFile, pickFiles, fileUrl, openFile } from './api.js';
import { rerender } from './app.js';

const STATUS = { pending: ['pending', 'Waiting for approval'], changes: ['returned', 'Changes needed'], approved: ['approved', 'Approved'], rejected: ['rejected', 'Not approved'] };
const statusPill = (s) => pill(...(STATUS[s] || ['', s]));
const sizeText = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');

// A picture preview, or a PDF tile that opens the file.
function preview(fileId, mime, { big = false } = {}) {
  if (!fileId) return h('div', { class: 'ds-thumb empty' }, icon('image'));
  if (mime && mime.startsWith('image/')) {
    const img = h('img', { alt: 'Design preview', loading: 'lazy' });
    fileUrl(fileId).then((u) => { img.src = u; }).catch(() => {});
    return h('div', { class: 'ds-thumb' + (big ? ' big' : ''), onclick: big ? () => openFile(fileId) : null, title: big ? 'Open full size' : '' }, img);
  }
  return h('button', { type: 'button', class: 'ds-thumb pdf' + (big ? ' big' : ''), onclick: (e) => { e.preventDefault(); openFile(fileId); } }, icon('file'), h('span', null, 'PDF · tap to open'));
}

function card(d, href, showDesigner = false) {
  return h('a', { class: 'ds-card', href },
    preview(d.file_id, d.mime),
    h('div', { class: 'ds-meta' },
      h('strong', null, d.title),
      h('span', { class: 'small muted' }, `${d.brand} · ${d.kind}`),
      showDesigner ? h('span', { class: 'small muted' }, `By ${d.designer_name}`) : null,
      h('div', { class: 'ds-row' }, statusPill(d.status), d.version > 1 ? h('span', { class: 'small muted' }, `Version ${d.version}`) : null),
      d.status === 'changes' && d.review_note ? h('p', { class: 'ds-note' }, icon('message'), ' ', d.review_note) : null));
}

// Pick a file and show what will be sent. Resolves to the uploaded file, or null.
async function chooseDesignFile(slot) {
  const f = await pickFile('image/jpeg,image/png,image/webp,.pdf');
  if (!f) return null;
  if (f.size > 25 * 1024 * 1024) { toast('Design file is too large (max 25 MB). Export it as a JPG or a smaller PDF.', 'error'); return null; }
  mount(slot, h('div', { class: 'ds-picked' }, icon('upload'), h('span', null, `Uploading ${f.name} (${sizeText(f.size)})…`)));
  const up = await act(() => uploadFile(f, 'design'));
  if (!up) { mount(slot, h('span', { class: 'small muted' }, 'No file chosen.')); return null; }
  mount(slot, h('div', { class: 'ds-picked ok' }, preview(up.id, up.mime), h('span', null, `${up.filename} · ${sizeText(up.size)}`)));
  return up;
}

// Up to 10 files at once. Each file becomes its own design (same brand, type and note), so Management can
// approve each one separately. With several files the titles are numbered: "Concert flyer (1 of 3)".
const MAX_DESIGN_FILES = 10;
function uploadForm(brands, kinds, done) {
  const files = []; // uploaded: { id, mime, filename, size }
  let busy = 0;
  const grid = h('div', { class: 'ds-multi' });
  const countLine = h('small', { class: 'muted', style: { display: 'block', marginTop: '6px' } });
  const addBtn = h('button', { type: 'button', class: 'btn secondary sm', onclick: () => addFiles() }, icon('upload'), 'Choose files');
  const sendBtn = h('button', { class: 'btn', type: 'submit' }, icon('send'), 'Send for approval');
  const refresh = () => {
    if (!files.length && !busy) mount(grid, h('span', { class: 'small muted' }, 'No file chosen.'));
    countLine.textContent = `${files.length} of ${MAX_DESIGN_FILES} files. JPG, PNG, WebP or PDF, up to 25 MB each. Each file is sent as its own design, exactly as you made it.`;
    addBtn.disabled = files.length + busy >= MAX_DESIGN_FILES;
    sendBtn.replaceChildren(icon('send'), files.length > 1 ? `Send ${files.length} designs for approval` : 'Send for approval');
  };
  const tile = (up) => h('div', { class: 'ds-tile' }, preview(up.id, up.mime),
    h('span', { class: 'small ds-tile-name' }, up.filename),
    h('button', { type: 'button', class: 'ds-tile-x', 'aria-label': 'Remove ' + up.filename, onclick: (e) => { e.preventDefault(); const i = files.indexOf(up); if (i >= 0) files.splice(i, 1); e.currentTarget.parentElement.remove(); refresh(); } }, icon('x')));
  async function addFiles() {
    const picked = await pickFiles('image/jpeg,image/png,image/webp,.pdf');
    if (!picked?.length) return;
    if (!files.length && !busy) grid.replaceChildren();
    const room = MAX_DESIGN_FILES - files.length - busy;
    if (picked.length > room) toast(`You can send up to ${MAX_DESIGN_FILES} files at once. The first ${room} were added.`, 'error');
    for (const f of picked.slice(0, Math.max(0, room))) {
      if (f.size > 25 * 1024 * 1024) { toast(`${f.name} is too large (max 25 MB). Export it as a JPG or a smaller PDF.`, 'error'); continue; }
      const wait = h('div', { class: 'ds-tile loading' }, h('div', { class: 'ds-thumb empty' }, icon('upload')), h('span', { class: 'small ds-tile-name' }, `Uploading ${f.name}…`));
      grid.append(wait); busy++; refresh();
      const up = await act(() => uploadFile(f, 'design'));
      busy--;
      if (up) { files.push(up); wait.replaceWith(tile(up)); } else wait.remove();
      refresh();
    }
  }
  const sel = (name, list, label) => h('label', { class: 'field' }, h('span', null, label),
    h('select', { name, required: true }, h('option', { value: '' }, 'Choose…'), list.map((x) => h('option', { value: x }, x))));
  const f = h('form', { class: 'stack', onsubmit: async (e) => {
    e.preventDefault();
    if (busy) { toast('Wait for the files to finish uploading.', 'error'); return; }
    if (!files.length) { toast('Choose the design files first.', 'error'); return; }
    const v = Object.fromEntries(new FormData(f));
    const n = files.length, ids = [];
    sendBtn.disabled = true;
    for (let i = 0; i < n; i++) {
      const title = n > 1 ? `${v.title.slice(0, 108)} (${i + 1} of ${n})` : v.title;
      const r = await act(() => post('/api/designs', { ...v, title, file_id: files[i].id }));
      if (!r) break;
      ids.push(r.id);
    }
    sendBtn.disabled = false;
    if (ids.length === n) {
      toast(n > 1 ? `${n} designs sent to Management for approval.` : 'Sent to Management for approval.');
      m.close(); done(n > 1 ? null : ids[0]);
    } else if (ids.length) {
      files.splice(0, ids.length); grid.replaceChildren(...files.map(tile)); refresh();
      toast(`${ids.length} of ${n} designs were sent. The rest are still here: try again.`, 'error');
    }
  } },
    sel('brand', brands, 'Brand'), sel('kind', kinds, 'Type of design'),
    h('label', { class: 'field' }, h('span', null, 'Title'), h('input', { name: 'title', required: true, minlength: 3, maxlength: 120, placeholder: 'For example: December concert flyer' })),
    h('label', { class: 'field' }, h('span', null, 'Note for Management (optional)'), h('textarea', { name: 'note', rows: 3, maxlength: 1000, placeholder: 'Size, where it will be used, the deadline…' })),
    h('div', { class: 'field' }, h('span', null, 'Design files (up to 10)'), grid, addBtn, countLine),
    h('div', { class: 'actions', style: { justifyContent: 'flex-end' } }, sendBtn));
  const m = modal('Upload designs', f, { wide: true });
  refresh();
}

// ---------- staff ----------
async function myDesignsPage({ query } = {}) {
  const d = await get('/api/designs');
  const c = d.counts;
  // "Upload a design" on the dashboard opens the form straight away.
  if (query?.get?.('new')) setTimeout(() => { history.replaceState(null, '', '#/designs'); uploadForm(d.brands, d.kinds, (id) => { if (id) location.hash = '#/designs/' + id; else rerender(); }); }, 50);
  return h('div', null,
    pageHead('My designs', h('button', { class: 'btn', onclick: () => uploadForm(d.brands, d.kinds, (id) => { if (id) location.hash = '#/designs/' + id; else rerender(); }) }, icon('upload'), 'Upload design')),
    h('p', { class: 'muted' }, 'Upload every finished design here. Management approve it, or tell you what to change.'),
    h('div', { class: 'ds-counts' },
      [['Waiting', c.pending, 'amber'], ['Changes needed', c.changes, 'orange'], ['Approved', c.approved, 'green'], ['Not approved', c.rejected, 'red']]
        .map(([l, n, col]) => h('div', { class: 'ds-count ' + col }, h('strong', null, String(n)), h('span', null, l)))),
    d.items.length ? h('div', { class: 'ds-grid' }, d.items.map((x) => card(x, '#/designs/' + x.id)))
      : h('div', { class: 'card empty-state' }, icon('image'), h('p', null, 'No designs yet. Tap “Upload design” when your first design is ready.')));
}

function versionsList(vs) {
  return h('div', { class: 'card' }, h('h3', null, 'Versions'),
    h('ul', { class: 'list ds-versions' }, vs.map((v) => h('li', null,
      h('div', { class: 'ds-row' }, h('strong', null, `Version ${v.version}`), statusPill(v.status), h('span', { class: 'small muted' }, fmtDate(v.created_at, true))),
      v.note ? h('p', { class: 'small' }, v.note) : null,
      v.review_note ? h('p', { class: 'ds-note' }, icon('message'), ` ${v.reviewed_by_name || 'Management'}: ${v.review_note}`) : null,
      h('button', { class: 'btn ghost sm', type: 'button', onclick: () => openFile(v.file_id) }, icon('download'), `Open ${v.mime === 'application/pdf' ? 'PDF' : 'picture'}`)))));
}

function infoBlock(d, showDesigner) {
  return h('div', { class: 'card ds-info' },
    h('div', { class: 'ds-row' }, statusPill(d.status), h('span', { class: 'small muted' }, `Version ${d.version}`)),
    h('dl', { class: 'ds-dl' },
      h('dt', null, 'Brand'), h('dd', null, d.brand),
      h('dt', null, 'Type'), h('dd', null, d.kind),
      showDesigner ? [h('dt', null, 'Designer'), h('dd', null, d.designer_name)] : null,
      h('dt', null, 'Sent'), h('dd', null, fmtDate(d.created_at, true)),
      d.reviewed_at ? [h('dt', null, 'Reviewed'), h('dd', null, `${fmtDate(d.reviewed_at, true)} by ${d.reviewed_by_name || 'Management'}`)] : null),
    d.note ? h('p', { class: 'small' }, d.note) : null,
    d.review_note ? h('p', { class: 'ds-note big' }, icon('message'), ' ', d.review_note) : null);
}

async function myDesignPage({ params }) {
  const r = await get('/api/designs/' + params.id);
  const d = r.design;
  let file = null;
  const slot = h('div', { class: 'ds-slot' }, h('span', { class: 'small muted' }, 'No file chosen.'));
  const note = h('textarea', { rows: 2, maxlength: 1000, placeholder: 'What did you change?' });
  const canResend = d.status === 'changes' || d.status === 'pending';
  return h('div', null,
    pageHead(d.title, h('a', { class: 'btn secondary sm', href: '#/designs' }, 'Back')),
    h('div', { class: 'ds-detail' },
      preview(d.file_id, d.mime, { big: true }),
      h('div', null,
        infoBlock(d, false),
        canResend ? h('div', { class: 'card' },
          h('h3', null, d.status === 'changes' ? 'Upload the corrected design' : 'Replace the file'),
          d.status === 'changes' ? h('p', { class: 'small muted' }, 'Make the changes Management asked for, then send the new version.') : h('p', { class: 'small muted' }, 'Still waiting for approval. You can send a better version in its place.'),
          slot,
          h('div', { class: 'actions' }, h('button', { class: 'btn secondary sm', type: 'button', onclick: async () => { file = (await chooseDesignFile(slot)) || file; } }, icon('upload'), 'Choose file')),
          h('label', { class: 'field' }, h('span', null, 'Note (optional)'), note),
          h('button', { class: 'btn', type: 'button', onclick: async () => {
            if (!file) { toast('Choose the new design file first.', 'error'); return; }
            if (await act(() => post(`/api/designs/${d.id}/versions`, { file_id: file.id, note: note.value }), 'New version sent for approval.')) location.reload();
          } }, icon('send'), 'Send new version')) : null)),
    versionsList(r.versions));
}

// ---------- Management ----------
const ADMIN_TABS = [['pending', 'Waiting'], ['changes', 'Changes needed'], ['approved', 'Approved library'], ['rejected', 'Not approved'], ['all', 'All']];

function brandsEditor(list) {
  const area = h('textarea', { rows: 10 }, list.join('\n'));
  const m = modal('Brands for designs', h('div', { class: 'stack' },
    h('p', { class: 'small muted' }, 'One brand per line. Designers choose from this list when they upload.'), area,
    h('div', { class: 'actions', style: { justifyContent: 'flex-end' } },
      h('button', { class: 'btn', onclick: async () => {
        const brands = area.value.split('\n').map((x) => x.trim()).filter(Boolean);
        if (await act(() => put('/api/admin/design-brands', { brands }), 'Brand list saved.')) { m.close(); location.reload(); }
      } }, 'Save'))));
}

async function adminDesignsPage({ query }) {
  const status = ADMIN_TABS.some(([k]) => k === query.get('status')) ? query.get('status') : 'pending';
  const brand = query.get('brand') || '';
  const d = await get(`/api/admin/designs?status=${status}&brand=${encodeURIComponent(brand)}`);
  const link = (st, br = brand) => `#/admin/designs?status=${st}${br ? '&brand=' + encodeURIComponent(br) : ''}`;
  const c = d.counts || {};
  const brandSel = h('select', { 'aria-label': 'Filter by brand', onchange: (e) => { location.hash = link(status, e.target.value); } },
    h('option', { value: '' }, 'All brands'), d.brands.map((b) => h('option', { value: b, selected: b === brand }, b)));
  return h('div', null,
    pageHead('Design approvals', h('button', { class: 'btn secondary sm', onclick: () => brandsEditor(d.brands) }, icon('tools'), 'Brands')),
    h('div', { class: 'ds-counts' },
      [['Waiting', c.pending || 0, 'amber', 'pending'], ['Changes needed', c.changes || 0, 'orange', 'changes'], ['Approved', c.approved || 0, 'green', 'approved'], ['Not approved', c.rejected || 0, 'red', 'rejected']]
        .map(([l, n, col, st]) => h('a', { class: 'ds-count ' + col, href: link(st) }, h('strong', null, String(n)), h('span', null, l)))),
    tabs(ADMIN_TABS.map(([k, l]) => [link(k), l]), link(status)),
    h('div', { class: 'ds-filter' }, brandSel),
    d.items.length ? h('div', { class: 'ds-grid' }, d.items.map((x) => card(x, '#/admin/designs/' + x.id, true)))
      : h('div', { class: 'card empty-state' }, icon('image'), h('p', null, status === 'pending' ? 'No designs waiting for approval.' : 'Nothing here yet.')),
    d.designers.length ? h('div', { class: 'card' }, h('h3', null, 'Designers'),
      h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
        h('thead', null, h('tr', null, ['Designer', 'Approved this month', 'Approved in total', 'Waiting', 'Changes needed'].map((t) => h('th', null, t)))),
        h('tbody', null, d.designers.map((s) => h('tr', null, h('td', null, s.full_name), h('td', null, String(s.approved_this_month || 0)), h('td', null, String(s.approved || 0)),
          h('td', null, String(s.pending || 0)), h('td', null, String(s.changes || 0)))))))) : null);
}

async function adminDesignPage({ params }) {
  const r = await get('/api/designs/' + params.id);
  const d = r.design;
  const note = h('textarea', { rows: 3, maxlength: 1000, placeholder: 'Comment for the designer (required to ask for changes or reject)' });
  const decide = async (decision, okText) => {
    if (await act(() => post(`/api/admin/designs/${d.id}/review`, { decision, note: note.value }), okText)) location.reload();
  };
  return h('div', null,
    pageHead(d.title, h('a', { class: 'btn secondary sm', href: '#/admin/designs' }, 'Back')),
    h('div', { class: 'ds-detail' },
      preview(d.file_id, d.mime, { big: true }),
      h('div', null,
        infoBlock(d, true),
        r.can_review ? h('div', { class: 'card' }, h('h3', null, 'Your decision'), note,
          h('div', { class: 'actions ds-decide' },
            h('button', { class: 'btn success', type: 'button', onclick: () => decide('approve', 'Design approved.') }, icon('check'), 'Approve'),
            h('button', { class: 'btn secondary', type: 'button', onclick: () => decide('changes', 'Sent back for changes.') }, icon('pencil'), 'Ask for changes'),
            h('button', { class: 'btn ghost danger', type: 'button', onclick: () => decide('reject', 'Design rejected.') }, icon('x'), 'Reject'))) : null,
        h('button', { class: 'btn secondary block', type: 'button', onclick: () => openFile(d.file_id) }, icon('download'), 'Download full file'))),
    versionsList(r.versions));
}

export const designRoutes = [['/designs', myDesignsPage], ['/designs/:id', myDesignPage], ['/admin/designs', adminDesignsPage], ['/admin/designs/:id', adminDesignPage]];
