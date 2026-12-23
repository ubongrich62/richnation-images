// Currencies in the browser. Money is always held and paid in Naira; another currency is only a way of
// showing it, at the rate Management entered. Changing the currency repaints every amount on screen at once.
import { h, naira, toast, modal } from './ui.js';
import { icon } from './icons.js';
import { get, put } from './api.js';

const st = { currencies: {}, rates: {}, info: {}, mine: 'NGN', canChoose: true, mustChoose: false, canSeeNaira: true,
  // Two view switches kept on this device only: hide every amount, and peek at everything in Naira.
  hidden: localStorage.getItem('rng-hide-money') === '1', peekNaira: sessionStorage.getItem('rng-peek-ngn') === '1' };
// The currency amounts are shown in right now (the person's choice, unless they are peeking at Naira).
const shown = () => (!st.rates[st.mine] || (st.peekNaira && st.canSeeNaira) ? 'NGN' : st.mine);
// Staff see only their own currency unless Management lets them see Naira.
export const canSeeNaira = () => st.canSeeNaira || !st.rates[st.mine];
export const amountsHidden = () => st.hidden;

export function setFx(fx) {
  if (!fx) return;
  st.currencies = fx.currencies || st.currencies;
  st.rates = fx.rates || st.rates;
  st.info = fx.info || st.info;
  if (fx.mine) st.mine = fx.mine;
  if ('can_choose' in fx) st.canChoose = !!fx.can_choose;
  if ('must_choose' in fx) st.mustChoose = !!fx.must_choose;
  if ('can_see_naira' in fx) st.canSeeNaira = !!fx.can_see_naira;
  if (st.mine !== 'NGN' && !st.rates[st.mine]) st.mine = 'NGN';
}
export const fxState = () => st;
export const myCurrency = () => st.mine;
export const currencyName = (c) => (c === 'NGN' ? 'Nigerian naira' : st.currencies[c]?.name || c);
// Currencies that can be used now: Naira plus every currency Management has given a rate.
export const availableCurrencies = () => {
  const others = Object.keys(st.currencies).filter((c) => st.rates[c]);
  return st.canSeeNaira || !others.length ? ['NGN', ...others] : others;
};
export const symbol = (c) => (c === 'NGN' ? '₦' : st.currencies[c]?.symbol || c + ' ');

export function fmt(amount, c) {
  if (c === 'NGN') return naira(Math.round(Number(amount) * 100));
  return symbol(c) + Number(amount || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
export const fromKobo = (kobo, c) => (c === 'NGN' ? kobo / 100 : kobo / 100 / st.rates[c]);
export const toNairaKobo = (amount, c) => Math.round(Number(amount || 0) * (c === 'NGN' ? 1 : st.rates[c] || 0) * 100);
export const moneyText = (kobo, c = st.mine) => (c === 'NGN' || !st.rates[c] ? naira(kobo) : fmt(fromKobo(kobo, c), c));

const MASK = '••••••';
function paint(el) {
  const kobo = Number(el.dataset.kobo);
  const c = shown();
  el.classList.toggle('masked', st.hidden);
  if (st.hidden) { el.textContent = (c === 'NGN' ? '₦' : symbol(c).trim()) + ' ' + MASK; return; }
  el.textContent = moneyText(kobo, c);
  if (c !== 'NGN' && el.dataset.naira !== 'no' && st.canSeeNaira) el.append(h('small', { class: 'money-ngn' }, naira(kobo)));
}

// An amount that follows the person's chosen currency, with the Naira amount underneath.
export function money(kobo, { naira: showNaira = true } = {}) {
  const el = h('span', { class: 'money', 'data-kobo': String(kobo || 0), 'data-naira': showNaira ? 'yes' : 'no' });
  paint(el);
  return el;
}

export function repaintMoney() {
  document.querySelectorAll('.money[data-kobo]').forEach(paint);
  document.querySelectorAll('[data-money-text]').forEach((n) => { n.textContent = n.dataset.moneyText.replace(/\{(-?\d+)\}/g, (_, k) => (st.hidden ? MASK : moneyText(Number(k), shown()))); });
  document.querySelectorAll('.hide-money').forEach((b) => { b.replaceChildren(icon(st.hidden ? 'eye' : 'eyeOff'), st.hidden ? 'Show amounts' : 'Hide amounts'); b.setAttribute('aria-pressed', String(st.hidden)); });
  document.querySelectorAll('.peek-ngn').forEach(drawPeek);
  document.querySelectorAll('select.cur-pick').forEach((s) => { s.value = st.mine; });
  document.querySelectorAll('[data-fx-note]').forEach((n) => { n.textContent = rateNote(); });
}

// A sentence with amounts in it that follow the currency and the hide switch: write each amount as {kobo}.
export function moneyLine(template, tag = 'span', attrs = {}) {
  const el = h(tag, { ...attrs, 'data-money-text': template });
  el.textContent = template.replace(/\{(-?\d+)\}/g, (_, k) => (st.hidden ? MASK : moneyText(Number(k), shown())));
  return el;
}

export function hideMoneyButton() {
  const b = h('button', { type: 'button', class: 'btn sm secondary hide-money', 'aria-pressed': String(st.hidden), onclick: () => {
    st.hidden = !st.hidden; localStorage.setItem('rng-hide-money', st.hidden ? '1' : '0'); repaintMoney();
  } }, icon(st.hidden ? 'eye' : 'eyeOff'), st.hidden ? 'Show amounts' : 'Hide amounts');
  return b;
}

// One tap between the chosen currency and Naira, everywhere. It does not change the saved choice.
function drawPeek(el) {
  const c = st.mine;
  el.style.display = c === 'NGN' || !st.rates[c] || !st.canSeeNaira ? 'none' : '';
  el.replaceChildren(...[c, 'NGN'].map((x) => h('button', { type: 'button', class: shown() === x ? 'on' : '', 'aria-pressed': String(shown() === x), onclick: () => {
    st.peekNaira = x === 'NGN'; sessionStorage.setItem('rng-peek-ngn', st.peekNaira ? '1' : '0'); repaintMoney();
  } }, x === 'NGN' ? '₦ Naira' : `${symbol(x).trim()} ${x}`)));
}
export function nairaPeek() {
  const el = h('div', { class: 'peek-ngn seg', role: 'group', 'aria-label': 'Show amounts in' });
  drawPeek(el);
  return el;
}

export function rateNote(c = st.mine) {
  if (!st.canSeeNaira && c !== 'NGN' && st.rates[c]) return `Your earnings are shown in ${currencyName(c)} (${c}).`;
  if (c === 'NGN' || !st.rates[c]) return st.canChoose ? 'Showing Naira, the currency you are paid in.' : 'Management shows amounts in Naira, the currency you are paid in.';
  const i = st.info[c];
  return `1 ${c} = ${naira(st.rates[c] * 100)}${i ? `, rate set by Management on ${new Date(i.at.replace(' ', 'T') + 'Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}. You are always paid in Naira.`;
}

export async function chooseCurrency(c) {
  const prev = st.mine;
  st.mine = c;
  st.peekNaira = false; sessionStorage.removeItem('rng-peek-ngn');
  repaintMoney();
  try { await put('/api/me/currency', { currency: c }); st.mustChoose = false; return true; }
  catch (e) { st.mine = prev; repaintMoney(); toast(e.message, 'error'); return false; }
}

// Get the latest rates in the background and repaint, without reloading the page.
export async function refreshFx() {
  try { setFx(await get('/api/fx')); repaintMoney(); } catch { /* keep the rates we have */ }
}

export function currencyPicker() {
  if (!st.canChoose) return h('span', { class: 'cur-fixed', title: 'Management chose this currency for everyone' }, `Shown in ${st.mine === 'NGN' ? 'Naira' : st.mine}`);
  const s = h('select', { class: 'cur-pick', 'aria-label': 'Show amounts in' },
    availableCurrencies().map((c) => h('option', { value: c, selected: c === st.mine }, `${c} · ${currencyName(c)}`)));
  s.addEventListener('change', () => chooseCurrency(s.value));
  return h('label', { class: 'cur-pick-wrap' }, h('span', null, 'Show in'), s);
}

// Converter: type an amount in any currency and see it in Naira and in the others.
export function converterCard({ title = 'Currency converter' } = {}) {
  if (!st.canSeeNaira) return null;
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

// First time the app opens: ask which currency the person wants to see their earnings in.
export function askCurrencyIfNeeded() {
  if (!st.mustChoose || document.querySelector('.cur-ask')) return;
  const list = availableCurrencies();
  if (list.length < 2) return;
  let picked = st.mine;
  const opts = h('div', { class: 'cur-options' }, list.map((c) => {
    const b = h('button', { type: 'button', class: 'cur-opt' + (c === picked ? ' on' : ''), onclick: () => { picked = c; opts.querySelectorAll('.cur-opt').forEach((x) => x.classList.toggle('on', x === b)); } },
      h('strong', null, c === 'NGN' ? '₦' : symbol(c).trim()), h('span', null, currencyName(c)), h('small', null, c === 'NGN' ? 'Naira' : `1 ${c} = ${naira(st.rates[c] * 100)}`));
    return b;
  }));
  const m = modal('Display currency', h('div', { class: 'cur-ask' },
    opts,
    h('div', { class: 'actions', style: { justifyContent: 'flex-end' } },
      h('button', { class: 'btn', onclick: async (e) => { e.target.disabled = true; if (await chooseCurrency(picked)) { m.close(); toast(`Amounts now show in ${currencyName(picked)}.`, 'success'); } e.target.disabled = false; } }, 'Use this currency'))),
  { onClose: () => { if (st.mustChoose) chooseCurrency(picked); } });
}

// Payment descriptions may carry the Naira conversion, e.g. "Bonus [USD 50 at ₦1,600]". Hide it from staff who see only their currency.
export const cleanDesc = (t) => (st.canSeeNaira ? t : String(t || '').replace(/\s*\[[A-Z]{3}[^\]]*₦[^\]]*\]/g, ''));

// Counts an amount up (or down) from an earlier value to the one it shows, so a top-up is seen to arrive.
export function countUp(el, fromKobo, ms = 1200) {
  const to = Number(el.dataset.kobo), from = Number(fromKobo);
  if (!Number.isFinite(from) || from === to || st.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) return el;
  const t0 = performance.now();
  const step = (t) => {
    const p = Math.min(1, (t - t0) / ms), e = 1 - Math.pow(1 - p, 3);
    el.dataset.kobo = String(Math.round(from + (to - from) * e));
    paint(el);
    if (p < 1) requestAnimationFrame(step); else { el.dataset.kobo = String(to); paint(el); }
  };
  el.dataset.kobo = String(from); paint(el);
  setTimeout(() => requestAnimationFrame(step), 250);
  return el;
}
