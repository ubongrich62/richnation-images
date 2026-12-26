// Management: Currencies & rates (Super Admin, Admin, Finance) and Salaries (also HR).
import { h, naira, fmtDate, tabs, table, pageHead, toast, confirmBox, ROLE_LABEL, askPayMessage } from './ui.js';
import { get, put, act } from './api.js';
import { state, rerender } from './app.js';
import { setFx, repaintMoney, fmt, converterCard } from './money.js';

const RATE_ROLES = ['super_admin', 'admin', 'finance'];
const canRates = () => RATE_ROLES.includes(state.me.user.role);
const fxTabs = (t) => tabs([
  ...(canRates() ? [['#/admin/fx', 'Exchange rates']] : []),
  ['#/admin/fx?tab=salaries', 'Salaries'],
], t === 'salaries' ? '#/admin/fx?tab=salaries' : '#/admin/fx');

async function fxPage({ query }) {
  const tab = query.get('tab') === 'salaries' || !canRates() ? 'salaries' : 'rates';
  return tab === 'salaries' ? salariesTab() : ratesTab();
}

async function ratesTab() {
  const r = await get('/api/admin/fx');
  const inputs = {};
  const rows = Object.entries(r.currencies).map(([code, c]) => {
    const inp = h('input', { type: 'number', min: '0.01', step: '0.01', inputmode: 'decimal', value: r.rates[code] ?? '', placeholder: 'Not set', 'aria-label': `Naira for 1 ${code}` });
    inputs[code] = inp;
    const info = r.info[code];
    return h('div', { class: 'rate-row' },
      h('div', { class: 'rate-cur' }, h('strong', null, code), h('span', { class: 'small muted' }, c.name)),
      h('div', { class: 'rate-in' }, h('span', { class: 'muted' }, `1 ${code} =`), h('span', { class: 'naira-sign' }, '₦'), inp),
      h('div', { class: 'small muted rate-when' }, info ? `Last set ${fmtDate(info.at, true)} by ${info.by}` : 'No rate yet'));
  });
  const save = async (e) => {
    const rates = Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.value]));
    const changes = Object.entries(rates).filter(([k, v]) => v !== '' && Number(v) !== r.rates[k]);
    if (!changes.length) return toast('No rate was changed.', 'info');
    const big = changes.filter(([k, v]) => r.rates[k] && Math.abs(Number(v) - r.rates[k]) / r.rates[k] > 0.2);
    if (big.length && !(await confirmBox('Big change', `${big.map(([k]) => k).join(', ')} changed by more than 20%. Please check the figure before saving.`, { okText: 'Save anyway' }))) return;
    e.target.disabled = true;
    const x = await act(() => put('/api/admin/fx', { rates }), 'Rates saved. Everyone sees the new rates straight away.');
    e.target.disabled = false;
    if (x) { setFx({ ...x, mine: state.me.fx?.mine }); state.me.fx = { ...state.me.fx, rates: x.rates, info: x.info }; repaintMoney(); rerender(); }
  };
  return h('div', null,
    pageHead('Currencies & salaries'), fxTabs('rates'),
    policyCard(r),
    h('div', { class: 'alert info' },
      'Enter how many Naira buy 1 unit of each currency on the parallel (black) market. There is no reliable free source that publishes parallel-market rates automatically, so Management types them here. ',
      'Staff can then see their earnings in these currencies, and payments and salaries can be set in them. Money is always paid into staff Naira bank accounts.'),
    h('div', { class: 'grid grid-2' },
      h('div', { class: 'card' }, h('h3', null, 'Today’s rates'), h('div', { class: 'rate-list' }, rows),
        h('div', { class: 'actions', style: { justifyContent: 'flex-end', marginTop: '12px' } }, h('button', { class: 'btn', onclick: save }, 'Save rates'))),
      converterCard({ title: 'Check a conversion' })),
    h('h3', { style: { marginTop: '20px' } }, 'Rate history'),
    table([
      { label: 'Date', render: (x) => fmtDate(x.created_at, true), nowrap: true },
      { label: 'Currency', key: 'currency' },
      { label: 'Rate', right: true, render: (x) => `1 ${x.currency} = ${naira(x.naira_per_unit * 100)}` },
      { label: 'Set by', key: 'set_by_name' },
    ], r.history, { empty: 'No rates entered yet.' }));
}

// Which currency staff see: their own choice, or one currency Management sets for everyone.
function policyCard(r) {
  const p = r.policy || { mode: 'choose', currency: 'NGN' };
  const edit = r.can_set_policy;
  const codes = ['NGN', ...Object.keys(r.currencies).filter((c) => r.rates[c])];
  const cur = h('select', { disabled: !edit, 'aria-label': 'Currency for everyone' }, codes.map((c) => h('option', { value: c, selected: c === p.currency }, c === 'NGN' ? 'NGN · Naira' : `${c} · ${r.currencies[c].name}`)));
  const radio = (v, title, text) => h('label', { class: 'policy-opt' }, h('input', { type: 'radio', name: 'cur-mode', value: v, checked: p.mode === v, disabled: !edit }), h('span', null, h('strong', null, title), h('small', null, text)));
  const box = h('div', { class: 'policy-opts' },
    radio('choose', 'Staff choose their own', 'Each person picks a currency the first time they open the app, and can change it on My wallet.'),
    radio('fixed', 'One currency for everyone', 'Everyone sees the currency you choose and cannot change it, unless you allow a person on their staff page.'));
  const curRow = h('label', { class: 'field policy-cur' }, h('span', null, 'Currency everyone sees'), cur);
  const sync = () => { curRow.style.display = box.querySelector('input:checked')?.value === 'fixed' ? '' : 'none'; };
  box.addEventListener('change', sync); sync();
  return h('div', { class: 'card' }, h('h3', null, 'Currency staff see'),
    box, curRow,
    h('p', { class: 'small muted' }, 'Management accounts can always choose their own currency. Everyone is paid in Naira whatever is shown.'),
    edit ? h('div', { class: 'actions', style: { justifyContent: 'flex-end' } }, h('button', { class: 'btn', onclick: async () => {
      const mode = box.querySelector('input:checked')?.value;
      const message = await askPayMessage('Currency rule change', 'all staff'); if (!message) return;
      if (await act(() => put('/api/admin/currency-policy', { mode, currency: cur.value, message }), mode === 'fixed' ? `Everyone now sees ${cur.value === 'NGN' ? 'Naira' : cur.value}.` : 'Staff can now choose their own currency.')) rerender();
    } }, 'Save currency rule')) : h('p', { class: 'small muted' }, 'Only the Super Admin and Admin can change this.'));
}

async function salariesTab() {
  const r = await get('/api/admin/salaries');
  const codes = ['NGN', ...Object.keys(r.currencies).filter((c) => r.rates[c])];
  let view = sessionStorage.getItem('rng-salary-view') || 'NGN';
  if (!codes.includes(view)) view = 'NGN';
  const toKobo = (s) => (s.salary_amount ? Math.round(s.salary_amount * (s.salary_currency === 'NGN' ? 1 : r.rates[s.salary_currency] || 0) * 100) : 0);
  const inView = (kobo) => (view === 'NGN' ? naira(kobo) : fmt(kobo / 100 / r.rates[view], view));
  const missingRate = r.items.filter((s) => s.salary_amount && s.salary_currency !== 'NGN' && !r.rates[s.salary_currency]);
  const total = r.items.reduce((a, s) => a + toKobo(s), 0);
  const pick = h('select', { 'aria-label': 'Show salaries in' }, codes.map((c) => h('option', { value: c, selected: c === view }, c)));
  pick.addEventListener('change', () => { sessionStorage.setItem('rng-salary-view', pick.value); rerender(); });
  const withSalary = r.items.filter((s) => s.salary_amount).length;
  return h('div', null,
    pageHead('Currencies & salaries', h('label', { class: 'cur-pick-wrap' }, h('span', null, 'Show in'), pick)), fxTabs('salaries'),
    h('div', { class: 'grid grid-3' },
      h('div', { class: 'stat accent' }, h('div', { class: 'label' }, 'Monthly salaries'), h('div', { class: 'value' }, inView(total)), h('div', { class: 'sub' }, view === 'NGN' ? 'In Naira at today’s rates' : `About ${naira(total)}`)),
      h('div', { class: 'stat' }, h('div', { class: 'label' }, 'Staff with a salary set'), h('div', { class: 'value' }, `${withSalary} of ${r.items.length}`), h('div', { class: 'sub' }, 'Set a salary on each staff page')),
      h('div', { class: 'stat' }, h('div', { class: 'label' }, 'Paid in'), h('div', { class: 'value' }, 'Naira'), h('div', { class: 'sub' }, 'Every salary goes to a Naira account'))),
    (() => {
      const count = {}; let notChosen = 0;
      for (const s of r.items) { if (s.currency_chosen) count[s.view_currency || 'NGN'] = (count[s.view_currency || 'NGN'] || 0) + 1; else notChosen++; }
      const parts = Object.entries(count).sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c} (${r.currencies[c]?.name || (c === 'NGN' ? 'Naira' : c)}): ${n}`);
      return h('div', { class: 'card' }, h('h3', null, 'Currencies staff chose'),
        h('p', { class: 'small muted' }, 'The currency each person picked to see their pay in. The full list is in the “Sees pay in” column below.'),
        h('p', null, parts.length ? parts.join(' · ') : 'Nobody has chosen yet.', notChosen ? h('span', { class: 'muted' }, ` · Not chosen yet: ${notChosen}`) : null));
    })(),
    missingRate.length ? h('div', { class: 'alert warn' }, `Some salaries are in a currency with no rate yet (${[...new Set(missingRate.map((s) => s.salary_currency))].join(', ')}). Add the rate under Exchange rates.`) : null,
    table([
      { label: 'Staff', render: (s) => h('div', null, h('strong', null, s.full_name), h('div', { class: 'small muted' }, `${s.staff_no} · ${s.position_title || ROLE_LABEL[s.role]}`)) },
      { label: 'Department', render: (s) => s.department_name || '—' },
      { label: 'Paid by', render: (s) => (s.pay_type === 'performance' ? 'Performance' : 'Fixed salary') },
      { label: 'Sees pay in', render: (s) => (s.currency_chosen ? h('span', null, h('strong', null, s.view_currency || 'NGN'), h('div', { class: 'small muted' }, r.currencies[s.view_currency]?.name || (s.view_currency === 'NGN' ? 'Naira' : ''))) : h('span', { class: 'muted' }, `${s.view_currency || 'NGN'} (not chosen yet)`)) },
      { label: 'Salary as set', right: true, render: (s) => (s.salary_amount ? fmt(s.salary_amount, s.salary_currency) : h('span', { class: 'muted' }, 'Not set')) },
      { label: 'In Naira', right: true, render: (s) => (s.salary_amount ? naira(toKobo(s)) : '—') },
      view !== 'NGN' ? { label: `In ${view}`, right: true, render: (s) => (s.salary_amount ? inView(toKobo(s)) : '—') } : null,
    ].filter(Boolean), r.items, { onRow: (s) => { location.hash = `#/admin/staff/${s.id}`; }, empty: 'No staff yet.' }),
    h('p', { class: 'small muted', style: { marginTop: '8px' } }, 'Tap a name to set or change that person’s salary.'));
}

export const fxRoutes = [['/admin/fx', fxPage]];
