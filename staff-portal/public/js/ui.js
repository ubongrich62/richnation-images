// Small UI toolkit. Text is always inserted as text (never as HTML) to stop script injection.
// The only HTML inserted is report/policy content that the server has already cleaned.

import { icon } from './icons.js';

export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') for (const [sk, sv] of Object.entries(v)) { if (sk.startsWith('--')) el.style.setProperty(sk, sv); else el.style[sk] = sv; }
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'html') el.innerHTML = v; // only for server-sanitised content
      else if (k === 'value') el.value = v;
      else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'required' || k === 'multiple') el[k] = !!v;
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function mount(target, ...children) {
  target.replaceChildren();
  append(target, children);
}

export const $ = (sel, root = document) => root.querySelector(sel);

// ---------- formatting ----------
export const naira = (kobo) =>
  '₦' + (Number(kobo || 0) / 100).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function fmtDate(s, withTime = false) {
  if (!s) return '—';
  const d = new Date(s.length <= 10 ? s + 'T00:00:00' : s.replace(' ', 'T') + (s.includes('Z') || s.length <= 10 ? '' : 'Z'));
  if (isNaN(d)) return s;
  const opts = { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' };
  if (withTime) Object.assign(opts, { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleString('en-GB', opts);
}

export function timeAgo(s) {
  if (!s) return '';
  const d = new Date(s.replace(' ', 'T') + (s.includes('Z') ? '' : 'Z'));
  const sec = (Date.now() - d) / 1000;
  if (sec < 60) return 'just now';
  if (sec < 3600) return Math.floor(sec / 60) + ' min ago';
  if (sec < 86400) return Math.floor(sec / 3600) + ' h ago';
  if (sec < 604800) return Math.floor(sec / 86400) + ' d ago';
  return fmtDate(s);
}

export function todayLagos() {
  return new Date(Date.now() + 3600e3).toISOString().slice(0, 10);
}

export function isoWeek(dateString) {
  const d = new Date(dateString + 'T00:00:00Z');
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return `${d.getUTCFullYear()}-W${String(Math.ceil(((d - yearStart) / 86400000 + 1) / 7)).padStart(2, '0')}`;
}

export const cap = (s) => String(s || '').replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

const PILL = {
  approved: 'green', paid: 'green', active: 'green', resolved: 'green', completed: 'green', done: 'green', accepted: 'green', reinstated: 'green',
  pending: 'amber', submitted: 'amber', recommended: 'blue', in_progress: 'blue', processing: 'blue', open: 'blue', returned: 'orange', appealed: 'orange', invited: 'blue', todo: 'amber', draft: '',
  rejected: 'red', failed: 'red', restricted: 'red', suspended: 'red', exited: '', cancelled: '', expired: '', closed: '', terminated: 'red',
};
export const pill = (status, label) => h('span', { class: 'pill ' + (PILL[status] ?? '') }, label || cap(status));

export const stars = (n) => h('span', { class: 'stars', title: `${n || 0} of 5`, 'aria-label': `${n || 0} of 5` }, [1, 2, 3, 4, 5].map((i) => icon(i <= (n || 0) ? 'starFill' : 'star')));

export function initials(name) {
  return String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('');
}

export const ROLE_LABEL = { super_admin: 'Super Admin', admin: 'Management', hr: 'HR', finance: 'Finance', supervisor: 'Supervisor', staff: 'Staff' };

// ---------- feedback ----------
export function toast(message, type = 'info', ms = 4000) {
  const t = h('div', { class: 'toast ' + type, role: 'status' }, message);
  document.getElementById('toasts').append(t);
  setTimeout(() => t.remove(), ms);
}

export function modal(title, body, { wide = false, onClose } = {}) {
  const close = () => { back.remove(); document.removeEventListener('keydown', esc); onClose?.(); };
  const esc = (e) => e.key === 'Escape' && close();
  const box = h('div', { class: 'modal' + (wide ? ' wide' : ''), role: 'dialog', 'aria-modal': 'true' },
    h('div', { class: 'card-head' }, h('h2', null, title), h('button', { class: 'icon-btn', style: { color: 'var(--text)' }, 'aria-label': 'Close', onclick: close }, icon('x'))),
    body);
  const back = h('div', { class: 'modal-back', onclick: (e) => e.target === back && close() }, box);
  document.body.append(back);
  document.addEventListener('keydown', esc);
  setTimeout(() => box.querySelector('input, textarea, select')?.focus(), 50);
  return { close, box };
}

export function confirmBox(title, message, { okText = 'Confirm', danger = false } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const m = modal(title, h('div', null,
      h('p', null, message),
      h('div', { class: 'actions', style: { justifyContent: 'flex-end' } },
        h('button', { class: 'btn secondary', onclick: () => { done = true; m.close(); resolve(false); } }, 'Cancel'),
        h('button', { class: 'btn ' + (danger ? 'danger' : ''), onclick: () => { done = true; m.close(); resolve(true); } }, okText))),
    { onClose: () => !done && resolve(false) });
  });
}

// Simple form builder: fields = [{ name, label, type, options, required, help, value, rows }]
export function form(fields, { submitText = 'Save', onSubmit, extra } = {}) {
  const inputs = {};
  const f = h('form', { novalidate: true });
  for (const fd of fields) {
    if (fd.type === 'row') {
      const row = h('div', { class: 'form-row' });
      for (const sub of fd.fields) row.append(field(sub, inputs));
      f.append(row);
    } else f.append(field(fd, inputs));
  }
  if (extra) f.append(extra);
  const btn = h('button', { class: 'btn', type: 'submit' }, submitText);
  f.append(h('div', { class: 'actions', style: { justifyContent: 'flex-end', marginTop: '6px' } }, btn));
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const values = {};
    for (const [k, el] of Object.entries(inputs)) values[k] = el.type === 'checkbox' ? el.checked : el.value;
    btn.disabled = true;
    try { await onSubmit(values, f); } finally { btn.disabled = false; }
  });
  return f;
}

function field(fd, inputs) {
  let input;
  if (fd.type === 'select') {
    input = h('select', { name: fd.name, required: fd.required },
      (fd.options || []).map((o) => {
        const [v, l] = Array.isArray(o) ? o : [o, o];
        return h('option', { value: v, selected: String(fd.value ?? '') === String(v) }, l);
      }));
  } else if (fd.type === 'textarea') {
    input = h('textarea', { name: fd.name, rows: fd.rows || 4, required: fd.required, maxlength: fd.max || null, placeholder: fd.placeholder || '' });
    input.value = fd.value ?? '';
  } else if (fd.type === 'checkbox') {
    input = h('input', { type: 'checkbox', name: fd.name, checked: fd.value });
    inputs[fd.name] = input;
    return h('label', { class: 'check field' }, input, h('span', null, fd.label));
  } else {
    input = h('input', { type: fd.type || 'text', name: fd.name, required: fd.required, value: fd.value ?? '', placeholder: fd.placeholder || '', min: fd.min ?? null, max: fd.maxv ?? null, step: fd.step ?? null, autocomplete: fd.autocomplete || null, inputmode: fd.inputmode || null, maxlength: fd.max || null });
  }
  inputs[fd.name] = input;
  return h('label', { class: 'field' }, h('span', null, fd.label), input, fd.help ? h('small', null, fd.help) : null);
}

export function table(columns, rows, { onRow, empty = 'Nothing here yet.' } = {}) {
  if (!rows.length) return h('div', { class: 'card empty' }, empty);
  return h('div', { class: 'table-wrap' },
    h('table', { class: 'table' },
      h('thead', null, h('tr', null, columns.map((c) => h('th', { class: c.right ? 'right' : '' }, c.label)))),
      h('tbody', null, rows.map((r) => h('tr', { class: onRow ? 'clickable' : '', onclick: onRow ? () => onRow(r) : null },
        columns.map((c) => h('td', { class: (c.right ? 'right ' : '') + (c.nowrap ? 'nowrap' : '') }, c.render ? c.render(r) : r[c.key] ?? '—')))))));
}

export function tabs(items, active) {
  return h('div', { class: 'tabs' }, items.map(([href, label]) => h('a', { href, class: href === active ? 'active' : '' }, label)));
}

export function starInput(initial = 0) {
  let value = initial;
  const wrap = h('div', { class: 'star-input', role: 'radiogroup', 'aria-label': 'Rating' });
  const draw = () => [...wrap.children].forEach((b, i) => b.classList.toggle('on', i < value));
  for (let i = 1; i <= 5; i++) {
    wrap.append(h('button', { type: 'button', 'aria-label': `${i} star${i > 1 ? 's' : ''}`, onclick: () => { value = i; draw(); } }, icon('starFill')));
  }
  draw();
  wrap.getValue = () => value;
  return wrap;
}

export const spinner = () => h('div', { class: 'spinner' });

// The full RichNation logo on a see-through background.
// on: 'dark' (white letters, for dark places), 'light' (black letters, for light places) or 'auto' (follows dark / light mode).
export function brandLogo({ on = 'auto', cls = '', alt = 'RichNation Global Ltd', width = 180 } = {}) {
  const img = (v, extra = '') => h('img', { src: `/img/logo-full-${v}.webp`, alt, width, height: Math.round(width * 296 / 536), class: ('brand-img ' + extra).trim(), decoding: 'async' });
  if (on !== 'auto') return h('span', { class: 'brand-logo-wrap ' + cls }, img(on));
  return h('span', { class: 'brand-logo-wrap ' + cls }, img('light', 'for-light'), img('dark', 'for-dark'));
}

export function pageHead(title, ...actions) {
  return h('div', { class: 'page-head' }, h('h1', null, title), actions.length ? h('div', { class: 'actions' }, actions) : null);
}

// Pay changes: Management writes what changed and why; staff receive it with the notification.
export function askPayMessage(title = 'Tell staff what changed', who = 'the staff member') {
  return new Promise((resolve) => {
    let done = false;
    const m = modal(title, form([
      { name: 'message', label: `Message to ${who}`, type: 'textarea', rows: 4, required: true, help: 'They get a notification saying exactly what changed, together with this message from you.' },
    ], { submitText: 'Save and notify', onSubmit: (v) => {
      if (String(v.message).trim().length < 5) { toast('Write a short message explaining the change.', 'error'); return; }
      done = true; m.close(); resolve(v.message.trim());
    } }), { onClose: () => { if (!done) { done = true; resolve(null); } } });
  });
}
