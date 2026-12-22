// The staff profile form: every staff member completes it before using the portal, and can update it later.
// Management choose the fields (System settings › Staff profile form).
import { h, toast, initials, modal, confirmBox } from './ui.js';
import { icon } from './icons.js';
import { get, put, post, act, uploadFile, pickFile, fileUrl } from './api.js';

const TYPE_LABEL = { text: 'Text', textarea: 'Long text', date: 'Date (calendar)', select: 'Choice list', email: 'Email', tel: 'Phone number', file: 'File upload' };

function input(f, value) {
  const attrs = { name: f.key, id: 'pf-' + f.key, required: f.required };
  if (f.type === 'textarea') return h('textarea', { ...attrs, rows: 2 }, value || '');
  if (f.type === 'select') return h('select', attrs, h('option', { value: '' }, '— Choose —'), (f.options || []).map((o) => h('option', { value: o, selected: o === value }, o)));
  if (f.type === 'date') return h('input', { ...attrs, type: 'date', value: value || '', max: new Date().toISOString().slice(0, 10) });
  if (f.type === 'file') {
    const hidden = h('input', { type: 'hidden', name: f.key, value: value || '' });
    const label = h('span', { class: 'small muted' }, value ? 'File uploaded.' : 'No file yet.');
    const btn = h('button', { type: 'button', class: 'btn sm secondary', onclick: async () => {
      const file = await pickFile('image/*,.pdf'); if (!file) return;
      btn.disabled = true;
      const up = await act(() => uploadFile(file, 'idcard'));
      btn.disabled = false;
      if (up) { hidden.value = up.id; label.textContent = `Uploaded: ${file.name}`; }
    } }, icon('upload'), value ? 'Replace file' : 'Upload file');
    return h('div', { class: 'actions' }, hidden, btn, label);
  }
  return h('input', { ...attrs, type: f.type === 'tel' ? 'tel' : f.type === 'email' ? 'email' : 'text', value: value || '', autocomplete: 'off' });
}

// The full form. onDone runs after a successful save that completes the profile.
export async function profileForm({ onDone, first = false } = {}) {
  const d = await get('/api/me/profile-form');
  let photoId = d.photo_file_id;
  const avatar = h('div', { class: 'avatar lg' }, initials(d.full_name));
  if (photoId) fileUrl(photoId).then((src) => avatar.replaceChildren(h('img', { src, alt: '' }))).catch(() => {});
  const photoBtn = h('button', { type: 'button', class: 'btn sm secondary', onclick: async () => {
    const f = await pickFile('image/*'); if (!f) return;
    const up = await act(() => uploadFile(f, 'profile')); if (!up) return;
    photoId = up.id;
    avatar.replaceChildren(h('img', { src: URL.createObjectURL(f), alt: '' }));
    photoBtn.replaceChildren(icon('upload'), 'Change photo');
  } }, icon('upload'), photoId ? 'Change photo' : 'Upload photo');

  const sections = {};
  for (const f of d.fields) (sections[f.section || 'Other details'] ||= []).push(f);
  const err = h('div', { class: 'alert danger hidden' });
  const bankBox = d.bank.last4 || d.bank.pending
    ? h('p', null, d.bank.pending ? 'Your bank details are waiting for HR approval.' : `${d.bank.bank_name}, account ending ${d.bank.last4}. To change it, use Request change on My profile.`)
    : h('div', null, h('p', { class: 'small muted' }, 'Withdrawals are paid only to this account. You will be asked to choose a 6-digit PIN to protect it. HR approves it.'),
      h('button', { type: 'button', class: 'btn sm secondary', onclick: () => bankForm(() => { bankBox.replaceChildren(h('p', null, 'Sent to HR for approval. You can continue.')); d.bank.pending = true; }) }, icon('plus'), 'Add bank details'));

  const formEl = h('form', { class: 'profile-form', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    err.classList.add('hidden');
    const values = {};
    for (const f of d.fields) values[f.key] = formEl.elements[f.key]?.value ?? '';
    const missing = [];
    if (!photoId) missing.push('Profile photo');
    for (const f of d.fields) if (f.required && !String(values[f.key]).trim()) missing.push(f.label);
    if (!d.bank.last4 && !d.bank.pending) missing.push('Bank details');
    if (missing.length) { err.textContent = 'Please complete: ' + missing.join(', ') + '.'; err.classList.remove('hidden'); err.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    const r = await act(() => put('/api/me/profile-form', { values, photo_file_id: photoId }));
    if (!r) return;
    if (r.complete) { toast(first ? 'Thank you. Your profile is complete.' : 'Profile saved.', 'success'); onDone?.(); }
    else { err.textContent = 'Still missing: ' + r.missing.join(', ') + '.'; err.classList.remove('hidden'); }
  } },
  h('section', { class: 'pf-section' }, h('h3', null, '1. Your photo'),
    h('div', { class: 'actions' }, avatar, h('div', null, h('p', { class: 'small muted', style: { margin: '0 0 8px' } }, 'A clear photo of your face. Your colleagues will see it.'), photoBtn))),
  Object.entries(sections).map(([name, fs], i) => h('section', { class: 'pf-section' }, h('h3', null, `${i + 2}. ${name}`),
    h('div', { class: 'grid grid-2' }, fs.map((f) => h('label', { class: 'field' + (f.type === 'textarea' || f.type === 'file' ? ' wide' : '') },
      h('span', null, f.label, f.required ? h('b', { class: 'req', 'aria-hidden': 'true' }, ' *') : h('span', { class: 'muted small' }, ' (optional)')), input(f, d.values[f.key])))))),
  h('section', { class: 'pf-section' }, h('h3', null, `${Object.keys(sections).length + 2}. Bank account for your pay`), bankBox),
  err,
  h('button', { class: 'btn block', type: 'submit' }, first ? 'Finish my profile' : 'Save my details'));

  return h('div', { class: 'card profile-form-card' },
    first ? h('div', null,
      h('h2', null, `Welcome, ${d.full_name.split(' ')[0]}`),
      h('p', { class: 'muted' }, 'Before you start, complete your staff profile. Fields marked * are required. Your details are private: only HR and management can see them.'),
      d.position_title ? h('div', { class: 'alert info' }, h('strong', null, `Your position: ${d.position_title}`), d.job_description ? h('p', { style: { whiteSpace: 'pre-wrap', margin: '6px 0 0' } }, d.job_description) : null) : null) : null,
    formEl);
}

async function bankForm(done) {
  // With Paystack connected, staff pick their bank from the list, so payments can later be sent automatically.
  const banks = (await get('/api/banks').catch(() => ({ items: [] }))).items || [];
  const bankField = banks.length
    ? h('label', { class: 'field' }, h('span', null, 'Bank'), h('select', { name: 'bank_code', required: true }, h('option', { value: '' }, '— Choose bank —'), banks.map((b) => h('option', { value: b.code }, b.name))))
    : h('label', { class: 'field' }, h('span', null, 'Bank name'), h('input', { name: 'bank_name', required: true }));
  const m = modal('Add bank details', h('form', { onsubmit: async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.target));
    if (banks.length) v.bank_name = banks.find((b) => b.code === v.bank_code)?.name || '';
    if (!/^\d{10}$/.test(v.bank_account_no)) { toast('Account number must be 10 digits.', 'error'); return; }
    if (await act(() => post('/api/me/bank', v))) { m.close(); done(); }
  } },
  bankField,
  h('label', { class: 'field' }, h('span', null, 'Account number (10 digits)'), h('input', { name: 'bank_account_no', required: true, inputmode: 'numeric', maxlength: '10' })),
  h('label', { class: 'field' }, h('span', null, 'Account name'), h('input', { name: 'bank_account_name', required: true })),
  h('p', { class: 'small muted' }, 'The account name must match your name.'),
  h('button', { class: 'btn block', type: 'submit' }, 'Send to HR for approval')));
}

// Management: the answers on a staff page.
export async function profileAnswersCard(staffId) {
  const d = await get(`/api/admin/staff/${staffId}/profile`).catch(() => null);
  if (!d) return null;
  const rows = d.fields.map((f) => {
    const v = d.values[f.key];
    const shown = f.type === 'file' && v ? h('a', { href: '#', onclick: async (e) => { e.preventDefault(); window.open(await fileUrl(v), '_blank', 'noopener'); } }, 'Open file') : v || '—';
    return [h('div', { class: 'muted small' }, f.label), h('div', { style: { whiteSpace: 'pre-wrap' } }, shown)];
  });
  return h('div', { class: 'card' }, h('h3', null, 'Staff profile'),
    d.missing.length ? h('div', { class: 'alert warn' }, 'Not complete yet. Missing: ' + d.missing.join(', ') + '.') : h('p', { class: 'small muted' }, `Completed ${d.completed_at ? new Date(d.completed_at.replace(' ', 'T') + 'Z').toLocaleDateString('en-GB') : ''}.`),
    h('div', { class: 'doc-meta', style: { gridTemplateColumns: '170px 1fr' } }, rows.flat()));
}

// Management: change the form.
export async function profileFieldsEditor() {
  const d = await get('/api/admin/profile-fields');
  let fields = d.fields.map((f) => ({ ...f }));
  const list = h('div', { class: 'pf-editor' });
  const draw = () => list.replaceChildren(...fields.map((f, i) => {
    const opts = h('input', { value: (f.options || []).join(', '), placeholder: 'Options, separated by commas', disabled: !d.can_edit, oninput: (e) => { f.options = e.target.value.split(','); } });
    opts.style.display = f.type === 'select' ? '' : 'none';
    return h('div', { class: 'pf-row' },
      h('input', { value: f.label, 'aria-label': 'Field name', disabled: !d.can_edit, oninput: (e) => { f.label = e.target.value; } }),
      h('input', { value: f.section, 'aria-label': 'Section', disabled: !d.can_edit, oninput: (e) => { f.section = e.target.value; } }),
      h('select', { 'aria-label': 'Type', disabled: !d.can_edit, onchange: (e) => { f.type = e.target.value; opts.style.display = f.type === 'select' ? '' : 'none'; } },
        Object.entries(TYPE_LABEL).map(([k, l]) => h('option', { value: k, selected: k === f.type }, l))),
      opts,
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: f.required, disabled: !d.can_edit, onchange: (e) => { f.required = e.target.checked; } }), h('span', null, 'Required')),
      d.can_edit ? h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn sm ghost', title: 'Move up', disabled: i === 0, onclick: () => { [fields[i - 1], fields[i]] = [fields[i], fields[i - 1]]; draw(); } }, '↑'),
        h('button', { type: 'button', class: 'btn sm danger', onclick: async () => { if (await confirmBox('Delete field?', `"${f.label}" will be removed from the form. Answers already given are kept.`, { danger: true, okText: 'Delete' })) { fields.splice(i, 1); draw(); } } }, icon('trash'), 'Delete')) : null);
  }));
  draw();
  return h('div', { class: 'card' }, h('h3', null, 'Staff profile form'),
    h('p', { class: 'small muted' }, 'Every staff member must fill this in before using the portal. The profile photo and bank details are always required. Changing a field to required asks staff who have not filled it in to do so at their next sign-in.'),
    list,
    d.can_edit ? h('div', { class: 'actions', style: { marginTop: '12px', justifyContent: 'space-between' } },
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn sm secondary', onclick: () => { fields.push({ label: 'New field', type: 'text', required: false, section: 'Other details' }); draw(); } }, icon('plus'), 'Add field'),
        h('button', { type: 'button', class: 'btn sm ghost', onclick: async () => { if (await confirmBox('Restore the original form?', 'Your changes to the form will be replaced by the original list of fields.', { okText: 'Restore' })) { const r = await act(() => put('/api/admin/profile-fields', { reset: true }), 'Original form restored.'); if (r) { fields = r.fields.map((f) => ({ ...f })); draw(); } } } }, 'Restore original')),
      h('button', { type: 'button', class: 'btn', onclick: async () => { const r = await act(() => put('/api/admin/profile-fields', { fields }), 'Profile form saved.'); if (r) { fields = r.fields.map((f) => ({ ...f })); draw(); } } }, 'Save form')) : h('p', { class: 'small muted' }, 'Only the Super Admin and Admin can change the form.'));
}
