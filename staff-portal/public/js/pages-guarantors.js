// Guarantors: staff name them and sign their own undertaking; Management review, approve or reject.
import { h, toast, modal, confirmBox, pill, fmtDate, pageHead, table, tabs } from './ui.js';
import { icon } from './icons.js';
import { get, post, put, act, uploadFile, fileUrl } from './api.js';
import { signaturePad, thumbCapture, fingerprintStep } from './sign.js';

const STATUS = { invited: 'Link sent, waiting for them to sign', submitted: 'Signed, waiting for HR to check', approved: 'Approved by HR', rejected: 'Not accepted' };
const asFile = (blob, name) => new File([blob], name, { type: blob.type || 'image/png' });

function shareLinks(url, name) {
  const msg = `Hello ${name.split(' ')[0]}, I have named you as my guarantor at RichNation Global Ltd. Please open this link on your phone to read the guarantor form and sign it (about 5 minutes): ${url}`;
  return h('div', { class: 'actions', style: { flexWrap: 'wrap' } },
    h('button', { class: 'btn sm secondary', type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(url); toast('Link copied.', 'success', 1500); } catch { toast('Could not copy on this device.'); } } }, icon('copy'), 'Copy link'),
    h('a', { class: 'btn sm secondary', href: 'https://wa.me/?text=' + encodeURIComponent(msg), target: '_blank', rel: 'noopener' }, icon('send'), 'Send on WhatsApp'),
    h('a', { class: 'btn sm secondary', href: 'sms:?&body=' + encodeURIComponent(msg) }, icon('message'), 'Send by SMS'),
    navigator.share ? h('button', { class: 'btn sm secondary', type: 'button', onclick: () => navigator.share({ title: 'Guarantor form', text: msg }).catch(() => {}) }, icon('share'), 'Share') : null);
}

function guarantorSlot(slot, g, onChange) {
  const box = h('div', { class: 'card g-card' });
  const head = h('div', { class: 'card-head' }, h('h3', null, `Guarantor ${slot}`), g ? pill(g.status === 'invited' ? 'pending' : g.status === 'submitted' ? 'submitted' : g.status) : h('span', { class: 'small muted' }, 'Not named yet'));
  const canChange = !g || ['invited', 'rejected'].includes(g.status);
  const form = h('form', { class: 'g-form', onsubmit: async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.target));
    const r = await act(() => post('/api/me/guarantors/' + slot, v));
    if (!r) return;
    const url = location.origin + r.path;
    toast(r.emailed ? 'Link sent by email. You can also send it on WhatsApp.' : 'Link ready. Send it to your guarantor.', 'success');
    box.replaceChildren(head, h('div', { class: 'alert info small' }, `Send this private link to ${v.full_name}. It works for 14 days and only for them.`), shareLinks(url, v.full_name));
    onChange?.();
  } },
  h('label', { class: 'field' }, h('span', null, 'Guarantor’s full name'), h('input', { name: 'full_name', required: true, value: g?.full_name || '', autocomplete: 'off' })),
  h('div', { class: 'form-row' },
    h('label', { class: 'field' }, h('span', null, 'Phone number'), h('input', { name: 'phone', type: 'tel', required: true, value: g?.phone || '' })),
    h('label', { class: 'field' }, h('span', null, 'Email (optional)'), h('input', { name: 'email', type: 'email', value: g?.email || '' }))),
  h('button', { class: 'btn', type: 'submit' }, icon('send'), g?.status === 'invited' ? 'Send a new link' : 'Create their link'));
  box.append(head,
    g?.status === 'rejected' && g.note ? h('div', { class: 'alert warn small' }, 'HR did not accept this guarantor: ', g.note, ' Please name a guarantor again.') : null,
    g && g.status !== 'rejected' ? h('p', { class: 'small' }, h('strong', null, g.full_name), ` · ${g.phone} · ${STATUS[g.status]}`) : null,
    canChange ? form : h('p', { class: 'small muted' }, g.status === 'approved' ? 'Approved. To change this guarantor, ask HR.' : 'They have signed. HR will check it.'));
  return box;
}

function undertakingCard(data, onDone) {
  const done = data.my_sign;
  const box = h('div', { class: 'card' });
  const show = () => {
    const pad = signaturePad({ label: 'Sign here with your finger' });
    const thumb = thumbCapture();
    const fp = fingerprintStep(() => post('/api/me/fingerprint/challenge'));
    box.replaceChildren(
      h('div', { class: 'card-head' }, h('h3', null, icon('pencil'), ' Your undertaking')),
      h('pre', { class: 'agreement' }, data.declaration),
      h('h4', null, '1. Your signature'), pad.node,
      h('h4', null, '2. Your thumbprint'), thumb.node,
      h('h4', null, '3. Confirm with your phone’s fingerprint'), fp.node,
      h('button', { class: 'btn block', style: { marginTop: '14px' }, onclick: async (e) => {
        if (!pad.isSigned()) return toast('Please sign in the box with your finger.', 'error');
        if (!thumb.has()) return toast('Please take a picture of your right thumb.', 'error');
        if (!fp.done()) return toast('Please confirm with your fingerprint, or tap “My phone has no fingerprint check”.', 'error');
        e.target.disabled = true;
        const ok = await act(async () => {
          const s = await uploadFile(asFile(await pad.blob(), 'signature.png'), 'signature');
          const t = await uploadFile(asFile(thumb.blob(), 'thumbprint.jpg'), 'thumbprint');
          return post('/api/me/undertaking', { signature_file_id: s.id, thumb_file_id: t.id, fingerprint: fp.proof(), no_fingerprint_reason: fp.reason() });
        }, 'Signed. Thank you.');
        e.target.disabled = false;
        if (ok) onDone?.();
      } }, 'Sign my undertaking'));
  };
  if (done) {
    box.append(h('div', { class: 'card-head' }, h('h3', null, icon('check'), ' Your undertaking')),
      h('p', null, `Signed ${fmtDate(done.signed_at, true)}${done.fingerprint ? ', confirmed with your fingerprint' : ''}.`),
      h('button', { class: 'btn sm ghost', onclick: show }, 'Sign again'));
  } else show();
  return box;
}

// The page (also used as the last step of the first-time setup).
export async function guarantorsPage({ gate = false, onDone } = {}) {
  const wrap = h('div', { class: 'guarantors-page' });
  const load = async () => {
    const d = await get('/api/me/guarantors');
    const slots = [];
    for (let i = 1; i <= d.required; i++) slots.push(guarantorSlot(i, d.items.find((g) => g.slot === i), load));
    wrap.replaceChildren(
      gate ? null : pageHead('My guarantors'),
      h('div', { class: 'card' },
        h('h3', { style: { marginTop: 0 } }, gate ? 'Last step: your guarantors' : 'Why we need guarantors'),
        h('p', { class: 'small' }, `RichNation staff handle company and customer money and goods, so every staff member needs ${d.required} guarantor${d.required === 1 ? '' : 's'}: respected adults outside the company who know you well (for example a civil servant, business owner, lawyer or religious leader). A guarantor confirms you are honest and helps the company if anything goes wrong.`),
        h('p', { class: 'small' }, 'Create a private link for each one and send it to them. They open it on their own phone, fill in their details, add their photo and ID, sign with their finger and thumbprint, and confirm with their phone’s fingerprint. A guarantor cannot be a member of staff, and they must be two different people.'),
        d.missing.length ? h('div', { class: 'alert warn small' }, 'Still to do: ', d.missing.join(', '), '.') : h('div', { class: 'alert success small' }, 'All done. HR will check your guarantors.')),
      slots,
      undertakingCard(d, load),
      gate ? h('button', { class: 'btn block', disabled: d.missing.length > 0, onclick: () => onDone?.() }, d.missing.length ? 'Complete the steps above to continue' : 'Continue to the portal') : null);
  };
  await load();
  return wrap;
}

// ---------- Management ----------
async function img(id, alt) {
  if (!id) return h('div', { class: 'g-img empty' }, '—');
  const node = h('div', { class: 'g-img' }, h('span', { class: 'small muted' }, 'Loading…'));
  fileUrl(id).then((src) => node.replaceChildren(h('a', { href: src, target: '_blank', rel: 'noopener' }, h('img', { src, alt })))).catch(() => node.replaceChildren('Could not load.'));
  return node;
}

export async function guarantorsCard(staffId) {
  const d = await get(`/api/admin/staff/${staffId}/guarantors`);
  const card = h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, icon('users'), ' Guarantors and signature')));
  const ms = d.my_sign;
  card.append(h('h4', null, 'Staff member’s own undertaking'),
    ms?.signed_at ? h('div', { class: 'g-sign-row' },
      h('div', null, h('div', { class: 'small muted' }, 'Signature'), await img(ms.signature_file_id, 'Signature')),
      h('div', null, h('div', { class: 'small muted' }, 'Thumbprint'), await img(ms.thumb_file_id, 'Thumbprint')),
      h('div', { class: 'small' }, `Signed ${fmtDate(ms.signed_at, true)}`, h('br'), ms.fingerprint ? `✔ Fingerprint confirmed by their phone (${fmtDate(ms.fingerprint.at, true)})` : `No phone fingerprint: ${ms.no_fingerprint_reason || 'not given'}`))
      : h('p', { class: 'small muted' }, 'Not signed yet.'));
  if (!d.items.length) card.append(h('p', { class: 'small muted' }, 'No guarantors named yet.'));
  for (const g of d.items) {
    const actions = g.status === 'submitted' ? h('div', { class: 'actions' },
      h('button', { class: 'btn sm success', onclick: async () => { if (await act(() => post(`/api/admin/guarantors/${g.id}/decide`, { approve: true }), 'Guarantor approved.')) card.replaceWith(await guarantorsCard(staffId)); } }, 'Approve'),
      h('button', { class: 'btn sm ghost danger', onclick: () => {
        const m = modal('Do not accept this guarantor', h('form', { onsubmit: async (e) => { e.preventDefault(); const note = new FormData(e.target).get('note'); if (await act(() => post(`/api/admin/guarantors/${g.id}/decide`, { approve: false, note }), 'The staff member has been told.')) { m.close(); card.replaceWith(await guarantorsCard(staffId)); } } },
          h('label', { class: 'field' }, h('span', null, 'Reason (the staff member sees it)'), h('textarea', { name: 'note', required: true, rows: 3 })), h('button', { class: 'btn danger block' }, 'Do not accept')));
      } }, 'Do not accept')) : null;
    card.append(h('div', { class: 'g-admin' },
      h('div', { class: 'card-head' }, h('h4', { style: { margin: 0 } }, `Guarantor ${g.slot}: ${g.full_name}`), pill(g.status === 'invited' ? 'pending' : g.status)),
      g.status === 'invited' ? h('p', { class: 'small muted' }, `Link sent. Waiting for ${g.full_name} (${g.phone}) to sign.`) : h('div', null,
        h('dl', { class: 'g-details' }, Object.entries(g.details).map(([k, v]) => [h('dt', null, k), h('dd', null, v || '—')])),
        h('div', { class: 'g-sign-row' },
          h('div', null, h('div', { class: 'small muted' }, 'Photo'), await img(g.files.photo, 'Photo')),
          h('div', null, h('div', { class: 'small muted' }, 'ID'), await img(g.files.id, 'ID')),
          h('div', null, h('div', { class: 'small muted' }, 'Signature'), await img(g.files.signature, 'Signature')),
          h('div', null, h('div', { class: 'small muted' }, 'Thumbprint'), await img(g.files.thumb, 'Thumbprint'))),
        h('p', { class: 'small' }, g.submitted_at ? `Signed ${fmtDate(g.submitted_at, true)}. ` : '', g.fingerprint ? `✔ Fingerprint confirmed by their phone.` : `No phone fingerprint: ${g.no_fingerprint_reason || 'not given'}.`),
        g.note ? h('div', { class: 'alert warn small' }, 'Not accepted: ', g.note) : null,
        g.decided_by_name ? h('p', { class: 'small muted' }, `${g.status === 'approved' ? 'Approved' : 'Decided'} by ${g.decided_by_name}, ${fmtDate(g.decided_at, true)}`) : null),
      actions));
  }
  return card;
}

export async function guarantorFormEditor() {
  const d = await get('/api/admin/guarantor-form');
  const box = h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, icon('users'), ' Guarantor form')));
  const f = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.target));
    if (await act(() => put('/api/admin/guarantor-form', v), 'Guarantor form saved.')) box.replaceWith(await guarantorFormEditor());
  } },
  h('label', { class: 'field' }, h('span', null, 'Guarantors each staff member must have (0 to 3)'), h('input', { name: 'required', type: 'number', min: 0, max: 3, value: d.required })),
  h('label', { class: 'field' }, h('span', null, 'The undertaking guarantors sign'), h('textarea', { name: 'agreement', rows: 14, value: d.agreement }),
    h('small', { class: 'muted' }, 'These words are filled in for you: {guarantor}, {staff}, {position}, {company}. Have a lawyer check the final wording.')),
  h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'submit' }, 'Save'),
    h('button', { class: 'btn ghost', type: 'button', onclick: async () => { if (!(await confirmBox('Restore the original wording?', 'Your changes to the undertaking will be replaced with the original text.'))) return; if (await act(() => put('/api/admin/guarantor-form', { required: d.required, reset: true }), 'Restored.')) box.replaceWith(await guarantorFormEditor()); } }, 'Restore original wording')));
  f.querySelector('textarea').value = d.agreement;
  box.append(f);
  return box;
}

export async function adminGuarantorsPage({ query }) {
  const status = query.get('status') || 'submitted';
  const r = await get('/api/admin/guarantors?status=' + status);
  const u = (s) => '#/admin/guarantors?status=' + s;
  return h('div', null, pageHead('Guarantors'),
    tabs([[u('submitted'), 'To check'], [u('invited'), 'Waiting to sign'], [u('approved'), 'Approved'], [u('rejected'), 'Not accepted']], u(status)),
    table([
      { label: 'Staff', render: (g) => h('div', null, h('strong', null, g.staff_name), h('div', { class: 'small muted' }, g.staff_no)) },
      { label: 'Guarantor', render: (g) => h('div', null, `${g.slot}. ${g.full_name}`, h('div', { class: 'small muted' }, g.phone)) },
      { label: 'Signed', render: (g) => (g.submitted_at ? fmtDate(g.submitted_at, true) : '—') },
      { label: 'Status', render: (g) => pill(g.status === 'invited' ? 'pending' : g.status) },
    ], r.items, { onRow: (g) => { location.hash = `#/admin/staff/${g.staff_id}`; }, empty: 'Nothing here.' }));
}
