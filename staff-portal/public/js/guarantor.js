// The guarantor's page. Opened from the private link (the key is after # so it is never sent in web logs).
import { signaturePad } from './sign.js';
import { fingerprintPopup } from './fingerprint.js';

const app = document.getElementById('g-app');
const token = new URLSearchParams(location.hash.slice(1)).get('t') || '';
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
  return e;
};
async function call(method, path, body) {
  const headers = { 'x-guarantor-token': token };
  if (body && !(body instanceof FormData)) headers['content-type'] = 'application/json';
  const res = await fetch(path, { method, headers, body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || 'Something went wrong. Please try again.');
  return j;
}
const logo = () => el('img', { class: 'g-logo', src: `/img/logo-full-${document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'}.webp`, alt: 'RichNation Global Ltd', width: 200, height: 110 });
const message = (title, text) => app.replaceChildren(logo(), el('div', { class: 'card' }, el('h2', null, title), el('p', null, text)));

async function upload(kind, blob, name) {
  const fd = new FormData();
  fd.append('file', new File([blob], name, { type: blob.type || 'image/jpeg' }));
  fd.append('kind', kind);
  await call('POST', '/api/g/file', fd);
}

// Photos from the phone camera can be very large: shrink them before sending.
async function shrink(file, max = 1600) {
  if (!file.type.startsWith('image/')) return file;
  const img = await createImageBitmap(file).catch(() => null);
  if (!img) return file;
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = img.width * k; c.height = img.height * k;
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
}

function filePick(kind, label, accept, done, help) {
  const status = el('span', { class: 'small muted' }, done ? 'Added ✔' : 'Not added yet');
  const input = el('input', { type: 'file', accept, hidden: true });
  input.addEventListener('change', async () => {
    const f = input.files[0]; input.value = '';
    if (!f) return;
    status.textContent = 'Uploading…';
    try { const b = await shrink(f); await upload(kind, b, f.name || kind + '.jpg'); status.textContent = 'Added ✔'; picked[kind] = true; }
    catch (e) { status.textContent = e.message; }
  });
  return el('div', { class: 'g-file' }, el('div', null, el('strong', null, label), help ? el('div', { class: 'small muted' }, help) : null), el('div', null, el('button', { type: 'button', class: 'btn sm secondary', onclick: () => input.click() }, 'Choose'), ' ', status, input));
}
const picked = {};

async function start() {
  if (!token) return message('Link not complete', 'Please open the full link you were sent.');
  let d;
  try { d = await call('GET', '/api/g'); } catch (e) { return message('This link cannot be used', e.message); }
  if (d.status === 'approved') return message('Thank you', `Your guarantor form for ${d.staff_name} has been approved by ${d.company}. There is nothing more to do.`);
  Object.assign(picked, d.files);
  const inputs = {};
  const field = (f) => {
    let input;
    if (f.key === 'id_type') input = el('select', { name: f.key, required: true }, el('option', { value: '' }, '— Choose —'), d.id_types.map((t) => el('option', { value: t, selected: t === f.value }, t)));
    else if (f.key === 'address' || f.key === 'workplace') { input = el('textarea', { name: f.key, rows: 2, required: f.required }); input.value = f.value; }
    else input = el('input', { name: f.key, value: f.value, required: f.required, type: f.key === 'email' ? 'email' : f.key === 'phone' ? 'tel' : f.key === 'years_known' ? 'number' : 'text', min: f.key === 'years_known' ? 0 : null, max: f.key === 'years_known' ? 99 : null });
    inputs[f.key] = input;
    return el('label', { class: 'field' }, el('span', null, f.label, f.required ? ' *' : ' (optional)'), input);
  };
  const pad = signaturePad({ label: 'Sign here with your finger' });
  const agree = el('input', { type: 'checkbox' });
  const err = el('div', { class: 'alert danger small', hidden: true });
  const btn = el('button', { class: 'btn block', type: 'button' }, 'Sign and send');
  btn.addEventListener('click', async () => {
    err.hidden = true;
    const fail = (m) => { err.textContent = m; err.hidden = false; err.scrollIntoView({ behavior: 'smooth', block: 'center' }); };
    const values = Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.value.trim()]));
    const empty = d.details.find((f) => f.required && !values[f.key]);
    if (empty) return fail(`Please fill in: ${empty.label}.`);
    if (!picked.photo) return fail('Please add your passport photo.');
    if (!picked.id) return fail('Please add a copy of your ID.');
    if (!pad.isSigned()) return fail('Please sign in the box with your finger.');
    if (!agree.checked) return fail('Please tick that you agree to the undertaking.');
    // Second signature: the phone's own fingerprint (or face) check. The fingerprint never leaves the phone.
    const fp = await fingerprintPopup({ getChallenge: () => call('GET', '/api/g/fp'), sendResult: (r) => call('POST', '/api/g/fp', r) });
    if (!fp) return;
    btn.disabled = true; btn.textContent = 'Sending…';
    try {
      await upload('signature', await pad.blob(), 'signature.png');
      await call('PUT', '/api/g', { values, agree: true, no_fingerprint: fp === 'unavailable' });
      message('Thank you', `Your guarantor form for ${d.staff_name} has been sent to ${d.company}. HR will check it, and may call you to confirm.`);
    } catch (e) { btn.disabled = false; btn.textContent = 'Sign and send'; fail(e.message); }
  });
  app.replaceChildren(logo(),
    el('div', { class: 'card' },
      el('h2', null, 'Guarantor form'),
      el('p', null, `${d.staff_name} (${d.position}) has named you as a guarantor at ${d.company}. Please read the undertaking, fill in your details, and sign. It takes about 5 minutes.`),
      d.status === 'submitted' ? el('div', { class: 'alert info small' }, 'You have already sent this form. You can correct it and send it again until HR approves it.') : null,
      d.note ? el('div', { class: 'alert warn small' }, d.note) : null),
    el('div', { class: 'card' },
      el('h3', null, 'Why we ask for guarantors'),
      el('p', { class: 'small' }, `RichNation staff look after the company’s and investors’ money, our YouTube channels and social media accounts, customers’ money and goods, and other company property. So every staff member needs ${d.required || 2} guarantor${d.required === 1 ? '' : 's'}: respected adults outside the company who know them well (for example a civil servant, business owner, lawyer or religious leader). As a guarantor, you confirm that ${d.staff_name} is honest, and you agree to help the company if anything goes wrong.`),
      el('p', { class: 'small' }, 'How it works: fill in your details, add your photo and ID, read the undertaking, sign with your finger, then confirm with your phone’s fingerprint (or face unlock). Your fingerprint stays on your phone; we only receive a “confirmed”. A guarantor cannot be a member of RichNation staff.')),
    el('div', { class: 'card' }, el('h3', null, '1. Your details'), d.details.map(field)),
    el('div', { class: 'card' }, el('h3', null, '2. Photo and ID'),
      filePick('photo', 'Passport photo of you', 'image/*', d.files.photo, 'A clear, recent photo of your face.'),
      filePick('id', 'Copy of your ID', 'image/*,application/pdf', d.files.id, 'National ID (NIN), international passport, driver’s licence or voter’s card.')),
    el('div', { class: 'card' }, el('h3', null, '3. The undertaking'), el('pre', { class: 'agreement' }, d.agreement),
      el('label', { class: 'check' }, agree, ' I have read and agree to this undertaking.')),
    el('div', { class: 'card' }, el('h3', null, '4. Sign with your finger'), pad.node, el('p', { class: 'small muted' }, 'After you tap “Sign and send”, your phone will ask for your fingerprint as your second signature.')),
    err, btn,
    el('p', { class: 'small muted', style: 'text-align:center' }, `Your details are private and only seen by ${d.company} HR. Nobody from the company will ever ask you for a password or bank PIN.`));
}
start();
