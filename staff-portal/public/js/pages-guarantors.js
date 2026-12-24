// Guarantors: staff name them and sign their own undertaking; Management review, approve or reject.
import { h, toast, modal, confirmBox, pill, fmtDate, pageHead, table, tabs } from './ui.js';
import { icon } from './icons.js';
import { get, post, put, act, uploadFile, fileUrl } from './api.js';
import { signaturePad } from './sign.js';
import { guarantorBox } from './countdown.js';
import { fingerprintPopup } from './fingerprint.js';

const STATUS = { invited: 'Link sent, waiting for them to sign', submitted: 'Signed, waiting for HR to check', approved: 'Approved by HR', rejected: 'Not accepted' };
// One line saying whether the phone fingerprint check was done.
function fpNote(fp) {
  if (fp?.verified_at) return h('div', { class: 'fp-note ok' }, icon('check'), `Fingerprint confirmed on their phone, ${fmtDate(fp.verified_at, true)}`);
  if (fp?.method === 'Not available') return h('div', { class: 'fp-note no' }, icon('info'), 'No fingerprint: their phone has no fingerprint or face lock, or it could not be used.');
  return h('div', { class: 'fp-note no' }, icon('info'), 'Fingerprint not confirmed (signed before the fingerprint step was added).');
}
const asFile = (blob, name) => new File([blob], name, { type: blob.type || 'image/png' });

function shareLinks(url, name, staffName = '') {
  const msg = staffName
    ? `Hello ${name.split(' ')[0]}, ${staffName} has named you as their guarantor at RichNation Global Ltd. Please open this link on your phone to read the guarantor form and sign it with your finger (about 5 minutes): ${url}`
    : `Hello ${name.split(' ')[0]}, I have named you as my guarantor at RichNation Global Ltd. Please open this link on your phone to read the guarantor form and sign it (about 5 minutes): ${url}`;
  return h('div', { class: 'actions', style: { flexWrap: 'wrap' } },
    h('button', { class: 'btn sm secondary', type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(url); toast('Link copied.', 'success', 1500); } catch { toast('Could not copy on this device.'); } } }, icon('copy'), 'Copy link'),
    h('a', { class: 'btn sm secondary', href: 'https://wa.me/?text=' + encodeURIComponent(msg), target: '_blank', rel: 'noopener' }, icon('send'), 'Send on WhatsApp'),
    h('a', { class: 'btn sm secondary', href: 'sms:?&body=' + encodeURIComponent(msg) }, icon('message'), 'Send by SMS'),
    h('button', { class: 'btn sm ghost', type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(msg); toast('Message copied.', 'success', 1500); } catch { toast('Could not copy on this device.'); } } }, icon('copy'), 'Copy message'),
    navigator.share ? h('button', { class: 'btn sm secondary', type: 'button', onclick: () => navigator.share({ title: 'Guarantor form', text: msg }).catch(() => {}) }, icon('share'), 'Share') : null);
}

// "Get the link to send": makes a fresh link for a guarantor who has not signed, and shows the ways to send it.
function linkBox(endpoint, g, staffName = '') {
  const box = h('div', { class: 'g-linkbox' });
  const show = () => box.replaceChildren(
    h('p', { class: 'small' }, `${g.full_name} has not opened the form yet. Send them their private link, then they sign on their own phone.`),
    h('button', { class: 'btn sm', type: 'button', onclick: async () => {
      if (box.dataset.issued && !(await confirmBox('Make a new link?', 'The link sent before will stop working. Send the new one.', { okText: 'Make a new link' }))) return;
      const r = await act(() => post(endpoint));
      if (!r) return;
      box.dataset.issued = '1';
      const url = location.origin + r.path;
      box.replaceChildren(
        h('div', { class: 'alert info small' }, `Send this link to ${g.full_name}${g.phone ? ` (${g.phone})` : ''}. It works for 14 days. Any link sent before no longer works.`),
        h('input', { class: 'g-url', readonly: true, value: url, onclick: (e) => e.target.select() }),
        shareLinks(url, g.full_name, staffName));
    } }, icon('send'), 'Get the link to send'));
  show();
  return box;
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
    h('label', { class: 'field' }, h('span', null, 'Email address'), h('input', { name: 'email', type: 'email', required: true, value: g?.email || '' }))),
  h('button', { class: 'btn', type: 'submit' }, icon('send'), g?.status === 'invited' ? 'Send a new link' : 'Create their link'));
  box.append(...[head,
    g?.status === 'rejected' && g.note ? h('div', { class: 'alert warn small' }, 'HR did not accept this guarantor: ', g.note, ' Please name a guarantor again.') : null,
    g && g.status !== 'rejected' ? h('p', { class: 'small' }, h('strong', null, g.full_name), ` · ${g.phone} · ${STATUS[g.status]}`) : null,
    g?.status === 'invited' ? linkBox(`/api/me/guarantors/${slot}/link`, g) : null,
    g?.status === 'invited' ? h('details', { class: 'g-change' }, h('summary', null, 'Change this guarantor'), form)
      : canChange ? form : h('p', { class: 'small muted' }, g.status === 'approved' ? 'Approved. To change this guarantor, ask HR.' : 'They have signed. HR will check it.')].filter(Boolean)); // native append prints null as text
  return box;
}

function undertakingCard(data, onDone) {
  const done = data.my_sign;
  const box = h('div', { class: 'card' });
  const show = () => {
    const pad = signaturePad({ label: 'Sign here with your finger' });
    box.replaceChildren(
      h('div', { class: 'card-head' }, h('h3', null, icon('pencil'), ' Your undertaking')),
      h('pre', { class: 'agreement' }, data.declaration),
      h('h4', null, 'Your signature'), pad.node,
      h('button', { class: 'btn block', style: { marginTop: '14px' }, onclick: async (e) => {
        if (!pad.isSigned()) return toast('Please sign in the box with your finger.', 'error');
        // Second signature: the phone's own fingerprint (or face) check.
        const fp = await fingerprintPopup({ getChallenge: () => get('/api/me/fp'), sendResult: (r) => post('/api/me/fp', r) });
        if (!fp) return;
        e.target.disabled = true;
        const ok = await act(async () => {
          const s = await uploadFile(asFile(await pad.blob(), 'signature.png'), 'signature');
          return post('/api/me/undertaking', { signature_file_id: s.id, no_fingerprint: fp === 'unavailable' });
        }, 'Signed. Thank you.');
        e.target.disabled = false;
        if (ok) onDone?.();
      } }, 'Sign my undertaking'));
  };
  if (done) {
    box.append(h('div', { class: 'card-head' }, h('h3', null, icon('check'), ' Your undertaking')),
      h('p', null, `Signed ${fmtDate(done.signed_at, true)}.`),
      fpNote(done.fingerprint),
      h('button', { class: 'btn sm ghost', onclick: show }, 'Sign again'));
  } else show();
  return box;
}

// The page (also used as the last step of the first-time setup).
export async function guarantorsPage() {
  const wrap = h('div', { class: 'guarantors-page' });
  const load = async () => {
    const d = await get('/api/me/guarantors');
    const slots = [];
    for (let i = 1; i <= d.required; i++) slots.push(guarantorSlot(i, d.items.find((g) => g.slot === i), load));
    // Built with h() so empty parts are skipped (replaceChildren would print them as text).
    wrap.replaceChildren(h('div', null,
      pageHead('My guarantors'),
      guarantorBox(d),
      h('div', { class: 'card' },
        h('h3', { style: { marginTop: 0 } }, 'Why we need guarantors'),
        h('p', { class: 'small' }, `RichNation staff look after the company’s and investors’ money, our YouTube channels and social media accounts, customers’ money and goods, and other company property. So every staff member needs ${d.required} guarantor${d.required === 1 ? '' : 's'}: respected adults outside the company who know you well (for example a civil servant, business owner, lawyer or religious leader). A guarantor confirms you are honest and helps the company if anything goes wrong.`),
        h('p', { class: 'small' }, `Create a private link for each one and send it to them. They open it on their own phone, fill in their details, add their photo and ID, sign with their finger, and confirm with their phone’s fingerprint. A guarantor cannot be a member of staff${d.required > 1 ? ', and they must be different people' : ''}. You also sign your own undertaking below the same way.`),
        d.missing.length ? h('div', { class: 'alert warn small' }, 'Still to do: ', d.missing.join(', '), '.') : h('div', { class: 'alert success small' }, 'All done. HR will check your guarantors.')),
      slots,
      undertakingCard(d, load)));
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
  const remind = h('button', { class: 'btn sm secondary', onclick: async () => { const r = await act(() => post(`/api/admin/staff/${staffId}/guarantors/remind`), 'Reminder sent in the app and by email.'); if (r) remind.disabled = true; } }, icon('bell'), 'Send a reminder');
  const card = h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, icon('users'), ' Guarantors and signature'), remind));
  const dl = d.deadline;
  if (dl) {
    const reactivate = h('button', { class: 'btn sm', onclick: async () => {
      if (await confirmBox('Reactivate this account?', `The staff member gets another 24 hours to complete their guarantor forms. If they still do not finish, the account is paused again.`, { okText: 'Reactivate for 24 hours' })
        && (await act(() => post(`/api/admin/staff/${staffId}/guarantor-extend`), 'Account reactivated. They have 24 hours.'))) card.replaceWith(await guarantorsCard(staffId));
    } }, icon('refresh'), dl.paused ? 'Reactivate (24 hours)' : 'Give 24 more hours');
    const hrs = dl.seconds_left != null ? `${Math.floor(dl.seconds_left / 3600)}h ${Math.floor(dl.seconds_left / 60) % 60}m` : '';
    if (dl.paused) card.append(h('div', { class: 'alert danger', style: { display: 'flex', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap', alignItems: 'center' } },
      h('span', null, h('strong', null, 'Account paused. '), 'The guarantor forms were not completed within 24 hours.'), reactivate));
    else if (dl.due_at) card.append(h('div', { class: 'alert warn', style: { display: 'flex', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap', alignItems: 'center' } },
      h('span', null, h('strong', null, `${hrs} left `), 'to complete the guarantor forms before the account is paused.'), reactivate));
  }
  const ms = d.my_sign;
  card.append(h('h4', null, 'Staff member’s own undertaking'),
    ms?.signed_at ? h('div', { class: 'g-sign-row' },
      h('div', null, h('div', { class: 'small muted' }, 'Signature'), await img(ms.signature_file_id, 'Signature')),
      h('div', { class: 'small' }, `Signed ${fmtDate(ms.signed_at, true)}`, fpNote(ms.fingerprint)))
      : h('p', { class: 'small muted' }, 'Not signed yet.'));
  const named = d.items.filter((g) => g.status !== 'rejected').length;
  card.append(h('div', { class: 'alert ' + (named >= d.required ? 'success' : 'warn') + ' small' }, `${Math.min(named, d.required)} of ${d.required} guarantors named · ${d.items.filter((g) => g.status === 'submitted' || g.status === 'approved').length} signed`));
  for (let slot = 1; slot <= d.required; slot++) {
    if (d.items.some((g) => g.slot === slot)) continue;
    const f = h('form', { class: 'g-form', onsubmit: async (e) => {
      e.preventDefault();
      const v = Object.fromEntries(new FormData(e.target));
      const r = await act(() => post(`/api/admin/staff/${staffId}/guarantors/${slot}`, v), 'Guarantor named. Now send them the link.');
      if (!r) return;
      const url = location.origin + r.path;
      f.replaceWith(h('div', null, h('div', { class: 'alert info small' }, `Send this link to ${v.full_name} (${v.phone}). It works for 14 days.`),
        h('input', { class: 'g-url', readonly: true, value: url, onclick: (ev) => ev.target.select() }), shareLinks(url, v.full_name, r.staff_name)));
    } },
      h('p', { class: 'small muted' }, 'The staff member has not named this guarantor. You can enter them here, then send them the link.'),
      h('label', { class: 'field' }, h('span', null, 'Guarantor’s full name'), h('input', { name: 'full_name', required: true, autocomplete: 'off' })),
      h('div', { class: 'form-row' },
        h('label', { class: 'field' }, h('span', null, 'Phone number'), h('input', { name: 'phone', type: 'tel', required: true })),
        h('label', { class: 'field' }, h('span', null, 'Email address'), h('input', { name: 'email', type: 'email', required: true }))),
      h('button', { class: 'btn sm', type: 'submit' }, icon('send'), 'Name guarantor and get link'));
    card.append(h('div', { class: 'g-admin', 'data-slot': String(slot) }, h('div', { class: 'card-head' }, h('h4', { style: { margin: 0 } }, `Guarantor ${slot}`), pill('draft', 'Not named yet')), f));
  }
  for (const g of d.items) {
    const actions = g.status === 'submitted' ? h('div', { class: 'actions' },
      h('button', { class: 'btn sm success', onclick: async () => { if (await act(() => post(`/api/admin/guarantors/${g.id}/decide`, { approve: true }), 'Guarantor approved.')) card.replaceWith(await guarantorsCard(staffId)); } }, 'Approve'),
      h('button', { class: 'btn sm ghost danger', onclick: () => {
        const m = modal('Do not accept this guarantor', h('form', { onsubmit: async (e) => { e.preventDefault(); const note = new FormData(e.target).get('note'); if (await act(() => post(`/api/admin/guarantors/${g.id}/decide`, { approve: false, note }), 'The staff member has been told.')) { m.close(); card.replaceWith(await guarantorsCard(staffId)); } } },
          h('label', { class: 'field' }, h('span', null, 'Reason (the staff member sees it)'), h('textarea', { name: 'note', required: true, rows: 3 })), h('button', { class: 'btn danger block' }, 'Do not accept')));
      } }, 'Do not accept')) : null;
    card.append(h('div', { class: 'g-admin', 'data-slot': String(g.slot) },
      h('div', { class: 'card-head' }, h('h4', { style: { margin: 0 } }, `Guarantor ${g.slot}: ${g.full_name}`), pill(g.status === 'invited' ? 'pending' : g.status)),
      g.status === 'invited' ? linkBox(`/api/admin/guarantors/${g.id}/link`, g, d.staff_name || '') : h('div', null,
        h('dl', { class: 'g-details' }, Object.entries(g.details).map(([k, v]) => [h('dt', null, k), h('dd', null, v || '—')])),
        h('div', { class: 'g-sign-row' },
          h('div', null, h('div', { class: 'small muted' }, 'Photo'), await img(g.files.photo, 'Photo')),
          h('div', null, h('div', { class: 'small muted' }, 'ID'), await img(g.files.id, 'ID')),
          h('div', null, h('div', { class: 'small muted' }, 'Signature'), await img(g.files.signature, 'Signature'))),
        g.submitted_at ? h('p', { class: 'small' }, `Signed ${fmtDate(g.submitted_at, true)}.`) : null,
        g.submitted_at ? fpNote(g.fingerprint) : null,
        g.note ? h('div', { class: 'alert warn small' }, 'Not accepted: ', g.note) : null,
        g.decided_by_name ? h('p', { class: 'small muted' }, `${g.status === 'approved' ? 'Approved' : 'Decided'} by ${g.decided_by_name}, ${fmtDate(g.decided_at, true)}`) : null),
      actions));
  }
  [...card.querySelectorAll(':scope > .g-admin')].sort((a, b) => a.dataset.slot - b.dataset.slot).forEach((n) => card.append(n));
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
  const u = (s) => '#/admin/guarantors?status=' + s;
  const tabRow = tabs([[u('submitted'), 'To check'], [u('unfinished'), 'Not finished'], [u('invited'), 'Waiting to sign'], [u('approved'), 'Approved'], [u('rejected'), 'Not accepted']], u(status));
  if (status === 'unfinished') {
    const r = await get('/api/admin/guarantors/not-finished');
    const all = h('button', { class: 'btn sm', disabled: !r.items.length, onclick: async () => { const x = await act(() => post('/api/admin/guarantors/remind-all')); if (x) { toast(`Reminder sent to ${x.reminded} staff member${x.reminded === 1 ? '' : 's'}.`, 'success'); all.disabled = true; } } }, icon('bell'), 'Remind everyone');
    return h('div', null, pageHead('Guarantors', all), tabRow,
      h('p', { class: 'small muted' }, 'Staff who have not finished their guarantors or signed their undertaking. A reminder appears in their app and is emailed to them.'),
      table([
        { label: 'Staff', render: (g) => h('div', null, h('strong', null, g.staff_name), h('div', { class: 'small muted' }, g.staff_no)) },
        { label: 'Still to do', render: (g) => g.missing.join(', ') },
      ], r.items, { onRow: (g) => { location.hash = `#/admin/staff/${g.staff_id}`; }, empty: 'Everyone has finished.' }));
  }
  const r = await get('/api/admin/guarantors?status=' + status);
  return h('div', null, pageHead('Guarantors'), tabRow,
    table([
      { label: 'Staff', render: (g) => h('div', null, h('strong', null, g.staff_name), h('div', { class: 'small muted' }, g.staff_no)) },
      { label: 'Guarantor', render: (g) => h('div', null, `${g.slot}. ${g.full_name}`, h('div', { class: 'small muted' }, g.phone)) },
      { label: 'Signed', render: (g) => (g.submitted_at ? fmtDate(g.submitted_at, true) : '—') },
      { label: 'Status', render: (g) => pill(g.status === 'invited' ? 'pending' : g.status) },
    ], r.items, { onRow: (g) => { location.hash = `#/admin/staff/${g.staff_id}`; }, empty: 'Nothing here.' }));
}
