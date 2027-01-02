// Airtime and data from the Wallet (VTpass). Staff: a "Buy airtime or data" window on the Wallet page and their
// recent purchases. Management: the Airtime & data page (connect VTpass, switch it on, daily limit, all purchases).
import { h, modal, toast, confirmBox, pageHead, form, fmtDate, pill, naira } from './ui.js';
import { icon } from './icons.js';
import { get, post, put, del, act } from './api.js';
import { money, moneyText } from './money.js';
import { rerender } from './app.js';

const NET_COLOR = { mtn: '#ffcc00', airtel: '#e40000', glo: '#00a651', '9mobile': '#006b3f' };
const STATUS = { delivered: ['approved', 'Sent'], pending: ['pending', 'On its way'], sending: ['pending', 'On its way'], refunded: ['', 'Refunded'] };
const statusPill = (s) => pill(STATUS[s]?.[0] ?? '', STATUS[s]?.[1] || s);
const what = (a, nets) => `${nets[a.network] || a.network} ${a.kind === 'data' ? 'data' + (a.plan_name ? ' · ' + a.plan_name : '') : 'airtime'}`;

// ---------- staff ----------
export function airtimeWindow(info, onDone) {
  const nets = info.networks;
  const st = { kind: 'airtime', network: null, plan: null, plans: [] };
  const netRow = h('div', { class: 'air-nets', role: 'radiogroup', 'aria-label': 'Network' });
  const kindRow = h('div', { class: 'air-kind', role: 'tablist' });
  const phoneIn = h('input', { type: 'tel', inputmode: 'numeric', autocomplete: 'tel', maxlength: 14, placeholder: '08031234567', value: info.my_phone || '' });
  const amountIn = h('input', { type: 'number', inputmode: 'numeric', min: info.min_kobo / 100, max: info.max_kobo / 100, step: 1, placeholder: 'Amount in ₦' });
  const quick = h('div', { class: 'air-quick' }, [100, 200, 500, 1000, 2000].map((n) => h('button', { type: 'button', class: 'btn sm secondary', onclick: () => { amountIn.value = n; draw(); } }, '₦' + n.toLocaleString('en-GB'))));
  const planSel = h('select', { 'aria-label': 'Data bundle', onchange: () => { st.plan = st.plans.find((p) => p.code === planSel.value) || null; draw(); } });
  const amountBox = h('label', { class: 'field' }, h('span', null, 'Amount'), amountIn, quick);
  const planBox = h('label', { class: 'field' }, h('span', null, 'Data bundle'), planSel);
  const summary = h('div', { class: 'wd-receive' });
  const btn = h('button', { class: 'btn', type: 'submit' }, icon('phone'), 'Buy now');
  const cost = () => (st.kind === 'airtime' ? Math.round(Number(amountIn.value || 0)) * 100 : st.plan?.amount_kobo || 0);

  const loadPlans = async () => {
    planSel.replaceChildren(h('option', { value: '' }, 'Loading bundles…'));
    st.plan = null; draw();
    const r = await act(() => get('/api/airtime/plans?network=' + st.network));
    st.plans = r?.plans || [];
    planSel.replaceChildren(h('option', { value: '' }, st.plans.length ? 'Choose a bundle' : 'No bundles right now'),
      ...st.plans.map((p) => h('option', { value: p.code }, p.name)));
  };
  const drawNets = () => netRow.replaceChildren(...Object.entries(nets).map(([k, label]) => h('button', {
    type: 'button', role: 'radio', 'aria-checked': String(st.network === k), class: 'air-net' + (st.network === k ? ' on' : ''),
    onclick: () => { st.network = k; drawNets(); if (st.kind === 'data') loadPlans(); draw(); },
  }, h('span', { class: 'air-dot', style: { background: NET_COLOR[k] } }), label)));
  const drawKind = () => kindRow.replaceChildren(...[['airtime', 'Airtime'], ['data', 'Data']].map(([k, label]) => h('button', {
    type: 'button', role: 'tab', 'aria-selected': String(st.kind === k), class: 'air-tab' + (st.kind === k ? ' on' : ''),
    onclick: () => { st.kind = k; drawKind(); amountBox.hidden = k !== 'airtime'; planBox.hidden = k !== 'data'; if (k === 'data' && st.network) loadPlans(); draw(); },
  }, label)));
  function draw() {
    const c = cost();
    const over = c > info.balance_kobo, overDay = info.left_today_kobo != null && c > info.left_today_kobo;
    summary.replaceChildren(...[
      h('div', { class: 'wd-receive-label' }, 'From your Wallet'),
      h('div', { class: 'wd-receive-amount' }, c > 0 ? money(c) : '—'),
      h('div', { class: 'small muted' }, `Wallet: ${moneyPlain(info.balance_kobo)}${info.left_today_kobo != null ? ` · You can spend ${moneyPlain(info.left_today_kobo)} more today` : ''}`),
      over ? h('div', { class: 'small', style: { color: 'var(--red)' } }, 'Your Wallet does not have enough for this.') : null,
      !over && overDay ? h('div', { class: 'small', style: { color: 'var(--red)' } }, 'This is more than you can spend today.') : null].filter(Boolean));
    btn.disabled = !st.network || c <= 0 || over || overDay;
  }
  const moneyPlain = (k) => moneyText(k);
  amountIn.addEventListener('input', draw);
  planBox.hidden = true;
  drawNets(); drawKind(); draw();

  const f = h('form', { class: 'air-form', onsubmit: async (e) => {
    e.preventDefault();
    if (btn.disabled) return;
    const body = { kind: st.kind, network: st.network, phone: phoneIn.value, ...(st.kind === 'airtime' ? { amount: amountIn.value } : { plan: st.plan?.code }) };
    btn.disabled = true; btn.textContent = 'Sending…';
    const r = await act(() => post('/api/airtime/buy', body));
    if (r) { toast(r.message, r.ok ? 'success' : 'error', 7000); m.close(); onDone?.(); }
    else { btn.replaceChildren(icon('phone'), 'Buy now'); draw(); }
  } },
    kindRow,
    h('div', { class: 'field' }, h('span', null, 'Network'), netRow),
    h('label', { class: 'field' }, h('span', null, 'Phone number'), phoneIn, h('small', { class: 'muted' }, 'Your number is filled in. You can type any Nigerian number.')),
    amountBox, planBox, summary,
    h('p', { class: 'small muted' }, 'Check the network and number before you buy. Airtime sent to a wrong number cannot be taken back.'),
    h('div', { class: 'actions', style: { justifyContent: 'flex-end' } }, btn));
  const m = modal('Buy airtime or data', f);
}

export function airtimeHistory(info) {
  if (!info?.items?.length) return null;
  // A list, not a table, so it fits a phone screen.
  return h('div', { class: 'card', style: { marginTop: '16px' } }, h('h3', null, 'Airtime & data'),
    h('ul', { class: 'air-list' }, info.items.map((a) => h('li', { class: 'air-item' },
      h('div', { class: 'air-item-top' }, h('strong', null, what(a, info.networks)), h('span', { class: 'air-amt' }, money(a.amount_kobo))),
      h('div', { class: 'air-item-sub small muted' }, h('span', null, `${a.phone} · ${fmtDate(a.created_at, true)}`), statusPill(a.status)),
      a.status === 'refunded' && a.note ? h('div', { class: 'small muted' }, a.note) : null))));
}

// ---------- management ----------
async function adminAirtimePage() {
  const d = await get('/api/admin/airtime');
  const nets = { mtn: 'MTN', airtel: 'Airtel', glo: 'Glo', '9mobile': '9mobile' };
  const rerun = () => rerender();

  const connect = () => {
    const m = modal('Connect VTpass', h('div', null,
      h('ol', { class: 'small air-steps' },
        h('li', null, 'Sign in at vtpass.com and open your profile.'),
        h('li', null, 'Open the API Keys tab. Set API authentication type to "API keys" (or "all").'),
        h('li', null, 'Copy your API key, then tap "click to generate your public and secret key". They are shown only once.'),
        h('li', null, 'Paste all three below. They are checked with VTpass, then kept encrypted and never shown again.')),
      form([
        { name: 'api_key', label: 'API key', required: true, autocomplete: 'off' },
        { name: 'public_key', label: 'Public key (starts with PK_)', required: true, autocomplete: 'off' },
        { name: 'secret_key', label: 'Secret key (starts with SK_)', type: 'password', required: true, autocomplete: 'off' },
        { name: 'sandbox', label: 'These are sandbox (test) keys', type: 'checkbox', value: false },
      ], { submitText: 'Check and connect', onSubmit: async (v) => {
        const r = await act(() => put('/api/admin/airtime/keys', v));
        if (r) { toast(`VTpass connected. Balance: ${naira(r.balance_kobo)}.`, 'success', 6000); m.close(); rerun(); }
      } })));
  };
  const disconnect = async () => {
    if (!(await confirmBox('Disconnect VTpass?', 'Staff will not be able to buy airtime or data until you connect it again.', { okText: 'Disconnect', danger: true }))) return;
    if (await act(() => del('/api/admin/airtime/keys'), 'VTpass disconnected.')) rerun();
  };
  const settings = d.can_manage ? h('div', { class: 'card' }, h('h3', null, 'Settings'),
    form([
      { name: 'enabled', label: 'Staff can buy airtime and data from their Wallet', type: 'checkbox', value: d.enabled },
      { name: 'daily', label: 'Most one person can spend a day (₦)', type: 'number', min: 0, step: 1, value: d.daily_kobo / 100, help: '0 means no daily limit.' },
    ], { submitText: 'Save', onSubmit: async (v) => { if (await act(() => put('/api/admin/airtime/settings', v), 'Saved.')) rerun(); } })) : null;

  const vt = h('div', { class: 'card' }, h('h3', null, 'VTpass'),
    d.connected
      ? h('div', null,
        h('p', null, pill('approved', 'Connected'), d.sandbox ? ' ' : null, d.sandbox ? pill('pending', 'Test keys') : null),
        d.vt_balance_kobo != null ? h('p', null, 'VTpass balance: ', h('strong', null, naira(d.vt_balance_kobo)), d.vt_balance_kobo < 500000 ? h('span', { class: 'small', style: { color: 'var(--red)' } }, ' · low, please top up') : null) : null,
        h('p', { class: 'small muted' }, 'Staff purchases are paid from this VTpass balance. Top it up on vtpass.com (Fund wallet).'),
        d.can_connect && d.keys_from === 'app' ? h('div', { class: 'actions' }, h('button', { class: 'btn sm secondary', onclick: connect }, 'Change keys'), h('button', { class: 'btn sm danger', onclick: disconnect }, 'Disconnect')) : null)
      : h('div', null,
        h('p', null, 'Connect your VTpass account so staff can buy airtime and data from their Wallet.'),
        d.can_connect ? h('button', { class: 'btn', onclick: connect }, icon('key'), 'Connect VTpass') : h('p', { class: 'small muted' }, 'Only the Owner can connect VTpass.')));

  const stats = h('div', { class: 'grid grid-3', style: { marginTop: '16px' } },
    h('div', { class: 'stat accent' }, h('div', { class: 'label' }, 'Sent this month'), h('div', { class: 'value' }, naira(d.month_kobo)), h('div', { class: 'sub' }, `${d.month_count} purchase${d.month_count === 1 ? '' : 's'}`)),
    h('div', { class: 'stat' }, h('div', { class: 'label' }, 'On its way'), h('div', { class: 'value' }, String(d.items.filter((a) => ['pending', 'sending'].includes(a.status)).length)), h('div', { class: 'sub' }, 'Checked every 5 minutes')),
    h('div', { class: 'stat' }, h('div', { class: 'label' }, 'Refunded'), h('div', { class: 'value' }, String(d.items.filter((a) => a.status === 'refunded').length)), h('div', { class: 'sub' }, 'Money returned to the Wallet')));

  return h('div', null,
    pageHead('Airtime & data'),
    h('p', { class: 'small muted' }, 'Staff buy airtime and data with money in their Wallet. It is sent by VTpass within seconds. If it fails, the money goes straight back.'),
    h('div', { class: 'grid grid-2' }, vt, settings),
    stats,
    h('h3', { style: { marginTop: '20px' } }, 'All purchases'),
    d.items.length ? h('div', { class: 'card' }, h('ul', { class: 'air-list' }, d.items.map((a) => h('li', { class: 'air-item' },
      h('div', { class: 'air-item-top' }, h('strong', null, `${a.full_name} · ${what(a, nets)}`), h('span', { class: 'air-amt' }, naira(a.amount_kobo))),
      h('div', { class: 'air-item-sub small muted' }, h('span', null, `${a.staff_no} · ${a.phone} · ${fmtDate(a.created_at, true)}`), statusPill(a.status)),
      a.note ? h('div', { class: 'small muted' }, a.note) : null,
      ['pending', 'sending'].includes(a.status) ? h('div', null, h('button', { class: 'btn sm secondary', onclick: async () => {
        const r = await act(() => post(`/api/admin/airtime/${a.id}/check`));
        if (r) { toast({ delivered: 'VTpass confirms it was sent.', refunded: 'It did not go through. The money is back in their Wallet.' }[r.status] || 'VTpass is still sending it.', 'success'); rerun(); }
      } }, icon('refresh'), 'Check now')) : null)))) : h('div', { class: 'card empty' }, 'No purchases yet.'));
}

export const airtimeRoutes = [['/admin/airtime', adminAirtimePage]];
