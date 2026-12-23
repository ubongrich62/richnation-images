// Bank details form. With Paystack connected, staff pick their bank and type their account number;
// the account name comes from the bank as they type, and it must match their name on the portal.
import { h, modal, toast } from './ui.js';
import { icon } from './icons.js';
import { get, post, act } from './api.js';

export async function bankFormModal({ title = 'Add bank details', portalName = '', submitText = 'Send to HR for approval', success = 'Sent. HR will approve it.', onDone }) {
  const banks = (await get('/api/banks').catch(() => ({ items: [] }))).items || [];
  const verify = banks.length > 0;
  const bankSel = verify
    ? h('select', { name: 'bank_code', required: true }, h('option', { value: '' }, '— Choose bank —'), banks.map((b) => h('option', { value: b.code }, b.name)))
    : h('input', { name: 'bank_name', required: true, autocomplete: 'off' });
  const acct = h('input', { name: 'bank_account_no', required: true, inputmode: 'numeric', maxlength: '10', pattern: '\\d{10}', autocomplete: 'off', placeholder: '0123456789' });
  const nameInput = verify ? null : h('input', { name: 'bank_account_name', required: true });
  const check = h('div', { class: 'acct-check', 'aria-live': 'polite' });
  const btn = h('button', { class: 'btn block', type: 'submit', disabled: verify }, submitText);
  let found = null; // { account_name, matches } for the current bank + number
  let seq = 0, timer = null;

  const say = (cls, ...kids) => { check.className = 'acct-check ' + cls; check.replaceChildren(...kids); };
  const lookup = () => {
    found = null; btn.disabled = verify;
    const no = acct.value.replace(/\D/g, '');
    if (acct.value !== no) acct.value = no;
    if (!verify) return;
    clearTimeout(timer);
    if (!bankSel.value) { say('wait', no.length ? 'Choose your bank first.' : ''); return; }
    if (no.length < 10) { say('wait', no.length ? `${10 - no.length} more digit${10 - no.length === 1 ? '' : 's'}…` : ''); return; }
    const mine = ++seq;
    say('wait', h('span', { class: 'spinner sm' }), 'Checking the account name…');
    timer = setTimeout(async () => {
      try {
        const r = await get(`/api/banks/resolve?bank_code=${encodeURIComponent(bankSel.value)}&account_number=${no}`);
        if (mine !== seq) return;
        found = r;
        if (r.matches) { say('ok', icon('check'), `Account name: ${r.account_name}`); btn.disabled = false; }
        else say('bad', icon('alert'), `Account name: ${r.account_name}. Your surname on the portal (${r.surname || ''}) is not in this name. Use a bank account in your own name.`);
      } catch (e) {
        if (mine !== seq) return;
        say('bad', icon('alert'), e.message || 'We could not find this account.');
      }
    }, 350);
  };
  acct.addEventListener('input', lookup);
  bankSel.addEventListener('change', lookup);

  const m = modal(title, h('form', { onsubmit: async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.target));
    if (!/^\d{10}$/.test(v.bank_account_no)) { toast('Account number must be 10 digits.', 'error'); return; }
    if (verify) {
      if (!found?.matches) { toast('Wait for the account name to appear and check it is yours.', 'error'); return; }
      v.bank_name = banks.find((b) => b.code === v.bank_code)?.name || '';
      v.bank_account_name = found.account_name;
    }
    btn.disabled = true;
    if (await act(() => post('/api/me/bank', v), success)) { m.close(); onDone?.(); } else btn.disabled = false;
  } },
  h('label', { class: 'field' }, h('span', null, verify ? 'Bank' : 'Bank name'), bankSel),
  h('label', { class: 'field' }, h('span', null, 'Account number (10 digits)'), acct),
  check,
  nameInput ? h('label', { class: 'field' }, h('span', null, 'Account name'), nameInput) : null,
  h('p', { class: 'small muted' }, verify
    ? 'The account name is filled in by your bank. It must be in your own name, the same as on the portal.'
    : 'The account name must match your name.'),
  btn));
  setTimeout(() => (verify ? bankSel : bankSel).focus(), 50);
  return m;
}
