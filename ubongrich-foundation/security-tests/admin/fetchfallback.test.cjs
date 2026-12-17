// The admin still reaches the server when a browser extension breaks fetch(), and says why when nothing gets through.
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path');
const PUB = path.join(__dirname, '../../public'), STUB = __dirname + '/fbstub';
let pass = 0, fail = 0; const ok = (n, c, x) => { if (c) { pass++; console.log('PASS', n) } else { fail++; console.log('FAIL', n, x === undefined ? '' : x) } };
async function run(blockAll) {
  const b = await chromium.launch(); const ctx = await b.newContext();
  await ctx.addInitScript(() => { const f = window.fetch; window.fetch = (u, o) => String(u).includes('/api/') ? Promise.reject(new TypeError('Failed to fetch')) : f(u, o) });
  await ctx.route('**/*', async (r) => {
    const u = new URL(r.request().url());
    if (u.hostname === 'www.gstatic.com' && u.pathname.includes('/firebasejs/')) return r.fulfill({ status: 200, contentType: 'application/javascript', body: (fs.existsSync(STUB + '/' + path.basename(u.pathname)) ? fs.readFileSync(STUB + '/' + path.basename(u.pathname)) : '') });
    if (u.hostname !== 'site.test') return r.abort();
    if (u.pathname.startsWith('/api/')) { if (blockAll) return r.abort(); if (u.pathname === '/api/health') return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, worker: true, firestore: 'ok', payments: 'live', version: 'security1' }) }); return r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true,"sessionHours":12}' }) }
    let f = PUB + decodeURIComponent(u.pathname); if (f.endsWith('/')) f += 'index.html'; if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: '' });
    return r.fulfill({ status: 200, contentType: f.endsWith('.html') ? 'text/html' : 'application/javascript', body: fs.readFileSync(f) });
  });
  const page = await ctx.newPage(); const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.goto('https://site.test/admin/'); await page.waitForSelector('#lf');
  await page.fill('#le', 'boss@f.org'); await page.fill('#lp', 'Right-Pass-123!'); await page.click('#lf button[type=submit]');
  await page.waitForSelector('#app:not([hidden])', { timeout: 5000 }).catch(() => {}); await page.waitForTimeout(1500);
  const t = await page.innerText("body"); await page.screenshot({ path: process.env.SHOT || '/dev/null' }).catch(() => {}); await b.close(); return { t, errs };
}
(async () => {
  let { t, errs } = await run(false);
  ok('server is reached even when fetch() is broken by an extension', !/server is not answering/i.test(t) && !/Not reachable from this address/.test(t), (t.match(/(server is not answering|Not reachable)[^)]*\)/i) || [t.slice(-300)])[0]);
  ok('no page errors', errs.length === 0, errs);
  ({ t } = await run(true));
  ok('when nothing gets through, the warning shows what the browser said', /server is not answering/i.test(t) && /browser said: Failed to fetch \/ XMLHttpRequest failed/.test(t), (t.match(/Server status[^)]*\)/) || [''])[0]);
  console.log(fail ? 'FAILED ' + fail : 'ALL PASSED ' + pass); process.exit(fail ? 1 : 0);
})();
