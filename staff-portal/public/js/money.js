// Currencies in the browser. Money is always held and paid in Naira; another currency is only a way of
// showing it, at the rate Management entered. Changing the currency repaints every amount on screen at once.
import { h, naira, toast } from './ui.js';
import { get, put } from './api.js';

const st = { currencies: {}, rates: {}, info: {}, mine: 'NGN' };

export function setFx(fx) {
  if (!fx) return;
  st.currencies = fx.currencies || st.currencies;
  st.rates = fx.rates || st.rates;
  st.info = fx.info || st.info;
  if (fx.mine) st.mine = fx.mine;
  if (st.mine !== 'NGN' && !st.rates[st.mine]) st.mine = 'NGN';
}
export const fxState = () => st;
export const myCurrency = () => st.mine;
export const currencyName = (c) => (c === 'NGN' ? 'Nigerian naira' : st.currencies[c]?.name || c);
// Currencies that can be used now: Naira plus every currency Management has given a rate.
export const availableCurrencies = () => ['NGN', ...Object.keys(st.currencies).filter((c) => st.rates[c])];
export const symbol = (c) => (c === 'NGN' ? '₦' : st.currencies[c]?.symbol || c + ' ');

export function fmt(amount, c) {
  if (c === 'NGN') return naira(Math.round(Number(amount) * 100));
  return symbol(c) + Number(amount || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
export const fromKobo = (kobo, c) => (c === 'NGN' ? kobo / 100 : kobo / 100 / st.rates[c]);
export const toNairaKobo = (amount, c) => Math.round(Number(amount || 0) * (c === 'NGN' ? 1 : st.rates[c] || 0) * 100);
export const moneyText = (kobo, c = st.mine) => (c === 'NGN' || !st.rates[c] ? naira(kobo) : fmt(fromKobo(kobo, c), c));

function paint(el) {
  const kobo = Number(el.dataset.kobo);
  const c = st.mine;
  el.textContent = moneyText(kobo, c);
  if (c !== 'NGN' && st.rates[c] && el.dataset.naira !== 'no') el.append(h('small', { class: 'money-ngn' }, naira(kobo)));
}

// An amount that follows the person's chosen currency, with the Naira amount underneath.
export function money(kobo, { naira: showNaira = true } = {}) {
  const el = h('span', { class: 'money', 'data-kobo': String(kobo || 0), 'data-naira': showNaira ? 'yes' : 'no' });
  paint(el);
  return el;
}

export function repaintMoney() {
  document.querySelectorAll('.money[data-kobo]').forEach(paint);
  document.querySelectorAll('select.cur-pick').forEach((s) => { s.value = st.mine; });
  document.querySelectorAll('[data-fx-note]').forEach((n) => { n.textContent = rateNote(); });
}

export function rateNote(c = st.mine) {
  if (c === 'NGN' || !st.rates[c]) return 'Showing Naira, the currency you are paid in.';
  const i = st.info[c];
  return `1 ${c} = ${naira(st.rates[c] * 100)}${i ? `, rate set by Management on ${new Date(i.at.replace(' ', 'T') + 'Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}. You are always paid in Naira.`;
}

export async function chooseCurrency(c) {
  const prev = st.mine;
  st.mine = c;
  repaintMoney();
  try { await put('/api/me/currency', { currency: c }); }
  catch (e) { st.mine = prev; repaintMoney(); toast(e.message, 'error'); }
}

// Get the latest rates in the background and repaint, without reloading the page.
export async function refreshFx() {
  try { setFx(await get('/api/fx')); repaintMoney(); } catch { /* keep the rates we have */ }
}

export function currencyPicker() {
  const s = h('select', { class: 'cur-pick', 'aria-label': 'Show amounts in' },
    availableCurrencies().map((c) => h('option', { value: c, selected: c === st.mine }, `${c} · ${currencyName(c)}`)));
  s.addEventListener('change', () => chooseCurrency(s.value));
  return h('label', { class: 'cur-pick-wrap' }, h('span', null, 'Show in'), s);
}

// Converter: type an amount in any currency and see it in Naira and in the others.
export function converterCard({ title = 'Currency converter' } = {}) {
  const list = availableCurrencies();
  const amt = h('input', { type: 'number', min: '0', step: '0.01', value: '100', inputmode: 'decimal', 'aria-label': 'Amount' });
  const from = h('select', { 'aria-label': 'Currency' }, list.map((c) => h('option', { value: c, selected: c === (st.mine === 'NGN' ? (list[1] || 'NGN') : st.mine) }, c)));
  const out = h('div', { class: 'conv-out' });
  const draw = () => {
    const kobo = toNairaKobo(amt.value, from.value);
    out.replaceChildren(
      h('div', { class: 'conv-main' }, h('span', { class: 'small muted' }, 'In Naira'), h('strong', null, naira(kobo))),
      h('div', { class: 'conv-others' }, list.filter((c) => c !== 'NGN' && c !== from.value).map((c) => h('div', null, h('span', { class: 'small muted' }, c), h('span', null, fmt(fromKobo(kobo, c), c))))));
  };
  amt.addEventListener('input', draw); from.addEventListener('change', draw); draw();
  return h('div', { class: 'card converter' }, h('h3', null, title),
    list.length < 2 ? h('p', { class: 'muted' }, 'Management has not entered any exchange rates yet.') : [
      h('div', { class: 'conv-in' }, amt, from), out,
      h('p', { class: 'small muted' }, 'Rates are the parallel-market rates Management enters. Your money is always paid into your Naira bank account.')]);
}
