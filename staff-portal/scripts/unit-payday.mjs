import { payoutPlan } from '../src/handlers/wallet.js';
const S = { payout_day: '20', min_withdrawal_kobo: '8000000', min_withdrawal_fixed_kobo: '10000', withdraw_anytime: '1' };
const perf = { pay_type: 'performance' }, fixed = { pay_type: 'fixed' };
const t = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); console.log(ok ? '✔' : '✘', name, ok ? '' : JSON.stringify(got)); if (!ok) process.exitCode = 1; };
// 10 July: ₦90k total, ₦30k earned in July -> ₦60k from June, below ₦80k: carries over
let p = payoutPlan(S, perf, 9000000, 3000000, '2026-07-10');
t('before payday, below minimum carries over', [p.date, p.amount_kobo, p.reaches_min, p.short_kobo], ['2026-07-20', 6000000, false, 2000000]);
// 10 July: ₦120k, ₦30k earned in July -> ₦90k paid on 20 July, ₦30k follows on 20 Aug
p = payoutPlan(S, perf, 12000000, 3000000, '2026-07-10');
t('before payday, reached minimum', [p.date, p.window_end, p.amount_kobo, p.reaches_min, p.carry_kobo, p.following_date], ['2026-07-20', '2026-07-25', 9000000, true, 3000000, '2026-08-20']);
// 25 July (after payday): everything now waits for 20 August
p = payoutPlan(S, perf, 3000000, 3000000, '2026-07-25');
t('after payday, next is next month', [p.date, p.amount_kobo, p.reaches_min], ['2026-08-20', 3000000, false]);
// December rolls into January
p = payoutPlan(S, fixed, 50000, 0, '2026-12-22');
t('December to January, fixed minimum ₦100', [p.date, p.reaches_min, p.min_kobo], ['2027-01-20', true, 10000]);
t('payday off', payoutPlan({ ...S, payout_day: '0' }, fixed, 1, 0, '2026-07-01').enabled, false);
