import { nextPayday } from '../src/handlers/mainaccount.js';
let fails = 0;
const t = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fails++; console.log(`${ok ? '✓' : '✘'} ${name}${ok ? '' : ` (got ${JSON.stringify(got)}, want ${JSON.stringify(want)})`}`); };
const S = { payout_day: '20' };
t('before payday: this month', nextPayday(S, '2026-07-10'), '2026-07-20');
t('on payday: today', nextPayday(S, '2026-07-20'), '2026-07-20');
t('after payday: next month', nextPayday(S, '2026-07-25'), '2026-08-20');
t('December rolls into January', nextPayday(S, '2026-12-23'), '2027-01-20');
t('payday off', nextPayday({ payout_day: '0' }, '2026-07-01'), null);
if (fails) process.exit(1);

// The single 5-minute schedule runs each daily job once, in the first 5 minutes of its hour (UTC).
{
  const { dailyJobAt } = await import('../src/cron.js').catch(() => ({}));
  if (dailyJobAt) {
    const at = (h, m) => dailyJobAt(new Date(Date.UTC(2027, 0, 4, h, m)));
    const cases = [[1, 0, '0 1 * * *'], [1, 4, '0 1 * * *'], [1, 5, null], [5, 0, '0 5 * * *'], [11, 0, '0 11 * * *'], [17, 0, '0 17 * * *'], [13, 0, null], [0, 0, null], [17, 55, null]];
    for (const [h, m, want] of cases) if (at(h, m) !== want) { console.error(`✘ daily job at ${h}:${m} should be ${want}, got ${at(h, m)}`); process.exit(1); }
    console.log('✔ daily jobs run at 01:00, 05:00, 11:00 and 17:00 UTC from the 5-minute schedule');
  }
}
