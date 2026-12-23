// Public page opened by the QR code on a staff ID card. Shows whether the card is valid right now.
const app = document.getElementById('v-app');
const token = new URLSearchParams(location.hash.slice(1)).get('t') || '';
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null && v !== false) { if (k === 'class') e.className = v; else e.setAttribute(k, v); }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
  return e;
};
const logo = el('img', { class: 'g-logo', src: `/img/logo-full-${document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'}.webp`, alt: 'RichNation Global Ltd', width: 200, height: 110 });

async function run() {
  let d;
  try {
    const res = await fetch('/api/verify?t=' + encodeURIComponent(token), { credentials: 'omit' });
    d = await res.json();
  } catch {
    app.replaceChildren(logo, el('div', { class: 'card' }, el('h2', null, 'No internet connection'), el('p', null, 'Connect to the internet and scan the card again.')));
    return;
  }
  const when = new Date().toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
  if (!d.valid) {
    app.replaceChildren(logo, el('div', { class: 'card verify-result bad' },
      el('div', { class: 'verify-mark' }, '✕'), el('h2', null, 'Not a valid staff card'),
      d.full_name ? el('p', null, el('b', null, d.full_name)) : null,
      el('p', null, d.reason || 'This card could not be confirmed.'),
      el('p', { class: 'small muted' }, `Checked ${when}. If you were shown this card, do not rely on it. Contact ${d.company || 'the company'} to confirm.`)));
    return;
  }
  const photo = d.photo_url ? el('img', { class: 'verify-photo', src: d.photo_url, alt: 'Photo of ' + d.full_name }) : null;
  app.replaceChildren(logo, el('div', { class: 'card verify-result ok' },
    el('div', { class: 'verify-mark' }, '✓'), el('h2', null, 'Valid staff card'),
    photo,
    el('p', { class: 'verify-name' }, d.full_name),
    el('p', null, [d.position_title, d.department_name].filter(Boolean).join(' · ')),
    d.staff_no ? el('p', { class: 'small muted' }, 'Staff number: ' + d.staff_no) : null,
    el('p', { class: 'small muted' }, `${d.full_name} works at ${d.company}. Checked ${when}. Make sure the photo matches the person in front of you.`)));
}
run();
