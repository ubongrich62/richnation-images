const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path');
const PUB = path.join(__dirname, '../../public'), STUB = __dirname + '/fbstub';
const hdr = fs.readFileSync(PUB + '/_headers', 'utf8'); const CSP = /Content-Security-Policy(?:-Report-Only)?: (.*)/.exec(hdr)[1];
let pass = 0, fail = 0; const ok = (n, c, x) => { if (c) { pass++; console.log('PASS', n) } else { fail++; console.log('FAIL', n, x === undefined ? '' : x) } };
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  const calls = []; let sessionReply = { status: 200, body: { ok: true, sessionHours: 12 } };
  await ctx.route('**/*', async (r) => {
    const u = new URL(r.request().url());
    if (u.hostname === 'www.gstatic.com' && u.pathname.includes('/firebasejs/')) return r.fulfill({ status: 200, contentType: 'application/javascript', body: (fs.existsSync(STUB + '/' + path.basename(u.pathname)) ? fs.readFileSync(STUB + '/' + path.basename(u.pathname)) : '') });
    if (u.hostname !== 'site.test') return r.abort();
    if (u.pathname === '/api/admin/session' || u.pathname === '/api/auth/failed') { calls.push({ p: u.pathname, auth: r.request().headers().authorization || '', body: r.request().postData() }); const rep = u.pathname === '/api/admin/session' ? sessionReply : { status: 200, body: { ok: true } }; return r.fulfill({ status: rep.status, contentType: 'application/json', body: JSON.stringify(rep.body) }); }
    if (u.pathname.startsWith('/api/')) return r.fulfill({ status: 404, contentType: 'text/plain', body: 'Not found' });
    let f = PUB + decodeURIComponent(u.pathname); if (f.endsWith('/')) f += 'index.html'; if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: '' });
    const ext = path.extname(f), ct = { '.html': 'text/html', '.js': 'application/javascript', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.json': 'application/json', '.css': 'text/css', '.svg': 'image/svg+xml' }[ext] || 'application/octet-stream';
    return r.fulfill({ status: 200, contentType: ct, headers: ext === '.html' ? { 'content-security-policy': CSP.replace(' upgrade-insecure-requests', '') } : {}, body: fs.readFileSync(f) });
  });
  const page = await ctx.newPage(); const errs = [], csp = [];
  page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (/Content Security Policy|Refused to/.test(m.text())) csp.push(m.text()) });
  await page.clock.install();
  await page.goto('https://site.test/admin/'); await page.waitForSelector('#lf');
  const login = async (em, pw) => { await page.fill('#le', em); await page.fill('#lp', pw); await page.click('#lf button[type=submit]'); await page.waitForTimeout(400); };
  // 1. failed attempts, reporting and pause
  for (let i = 0; i < 3; i++) await login('boss@f.org', 'wrong');
  const fails = calls.filter((c) => c.p === '/api/auth/failed');
  ok('failed sign-ins are reported to the server (no password sent)', fails.length === 3 && fails.every((c) => !/wrong/.test(c.body) && /boss@f.org/.test(c.body)), fails.length);
  await login('boss@f.org', 'Right-Pass-123!');
  ok('after 3 failures the sign-in form pauses', /Please wait \d+ seconds/.test(await page.textContent('#lm')) && !(await page.evaluate(() => __FB.log.includes('signin:boss@f.org') && __FB.log.filter((x) => x === 'signin:boss@f.org').length > 3)));
  await page.clock.fastForward(31000);
  await login('boss@f.org', 'Right-Pass-123!'); await page.waitForSelector('#app:not([hidden])', { timeout: 5000 }).catch(() => {});
  ok('correct password signs in once the pause ends', await page.isVisible('#app'));
  const ses = calls.filter((c) => c.p === '/api/admin/session');
  ok('sign-in is recorded with the server using the sign-in token', ses.length === 1 && ses[0].auth === 'Bearer tok-U1');
  ok('failure counter is cleared after success', await page.evaluate(() => !localStorage.getItem('ubong_lf')));
  // 2. account security page: enrol two-step, password rules
  await page.evaluate(() => { location.hash = 'security' }); await page.waitForSelector('#mfon');
  ok('Account security page is in the menu and opens', await page.isVisible('a.nav[data-k=security]'));
  await page.click('#mfon'); await page.waitForSelector('#mfe');
  ok('setup key and authenticator link are shown', /JBSW Y3DP/.test(await page.textContent('#mfbox')) && (await page.getAttribute('#mfbox a', 'href')).startsWith('otpauth://'));
  await page.fill('#mfc', '000000'); await page.click('#mfe button'); await page.waitForTimeout(200);
  ok('wrong code does not turn on two-step sign in', /did not work/.test(await page.textContent('#mfm')));
  await page.fill('#mfc', '123456'); await page.click('#mfe button'); await page.waitForSelector('[data-un]');
  ok('right code turns on two-step sign in', /On\./.test(await page.textContent('#main')));
  await page.fill('#pw0', 'Right-Pass-123!'); await page.fill('#pw1', 'short'); await page.fill('#pw2', 'short'); await page.click('#pwf button');
  ok('weak new password is refused with a clear reason', /at least 12 characters/.test(await page.textContent('#pwm')));
  await page.fill('#pw0', 'nope'); await page.fill('#pw1', 'Much-Stronger-Pass-9'); await page.fill('#pw2', 'Much-Stronger-Pass-9'); await page.click('#pwf button'); await page.waitForTimeout(200);
  ok('password change needs the correct current password', /not correct/.test(await page.textContent('#pwm')));
  await page.fill('#pw0', 'Right-Pass-123!'); await page.fill('#pw1', 'Much-Stronger-Pass-9'); await page.fill('#pw2', 'Much-Stronger-Pass-9'); await page.click('#pwf button'); await page.waitForTimeout(200);
  ok('strong password is accepted', /Password changed/.test(await page.textContent('#pwm')) && await page.evaluate(() => __FB.log.includes('pwchanged')));
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#bkd')]);
  ok('site admin can download a website backup file', /ubongrich-website-backup-\d{4}-\d{2}-\d{2}\.json/.test(dl.suggestedFilename()) && /Backup downloaded/.test(await page.textContent('#bkmsg')));
  // 3. inactivity sign-out
  await page.clock.fastForward(28.5 * 60e3); await page.waitForTimeout(300);
  ok('warning shown 2 minutes before inactivity sign-out', await page.isVisible('#idlew'));
  await page.clock.fastForward(2 * 60e3); await page.waitForTimeout(400);
  ok('signed out after 30 minutes without activity', await page.isVisible('#lf') && /without activity/.test(await page.textContent('#lm')) && (await page.textContent('#main')) === '');
  // 4. two-step sign in
  await login('mfa@f.org', 'Right-Pass-123!'); await page.waitForSelector('#mf');
  ok('account with two-step asks for the code', await page.isVisible('#mc'));
  await page.fill('#mc', '111111'); await page.click('#mf button[type=submit]'); await page.waitForTimeout(300);
  ok('wrong two-step code is refused', /did not work/.test(await page.textContent('#lm')) && !(await page.isVisible('#app')));
  await page.fill('#mc', '123456'); await page.click('#mf button[type=submit]'); await page.waitForSelector('#app:not([hidden])');
  ok('right two-step code signs in', await page.isVisible('#app'));
  await page.click('#out'); await page.waitForSelector('#lf');
  ok('Sign out returns to the sign-in page and clears the screen', (await page.textContent('#main')) === '' && await page.evaluate(() => __FB.log.at(-1) === 'signout'));
  // 5. server says two-step is required: the browser obeys
  sessionReply = { status: 403, body: { error: 'Two-step sign-in is required. Sign out, then sign in with your authenticator code.' } };
  await page.evaluate(() => sessionStorage.clear());
  await page.evaluate(() => { __FB.users['boss@f.org'].pw = 'Much-Stronger-Pass-9'; __FB.users['boss@f.org'].factors = [] });
  await login('boss@f.org', 'Much-Stronger-Pass-9'); await page.waitForTimeout(500);
  ok('when the server requires two-step, a password-only sign-in is turned away', !(await page.isVisible('#app')) && /Two-step sign-in is required/.test(await page.textContent('#lm')));
  ok('no CSP violations in the admin portal', csp.length === 0, csp.slice(0, 3));
  ok('no page errors in the admin portal', errs.length === 0, errs.slice(0, 3));
  // 6. public site under the CSP
  const p2 = await ctx.newPage(); const e2 = [], c2 = []; p2.on('pageerror', (e) => e2.push(e.message)); p2.on('console', (m) => { if (/Content Security Policy|Refused to/.test(m.text())) c2.push(m.text()) });
  await p2.goto('https://site.test/'); await p2.waitForTimeout(2500);
  for (const h of ['#about', '#books', '#impact', '#involved', '#home']) { await p2.evaluate((x) => { location.hash = x }, h); await p2.waitForTimeout(600); }
  await p2.evaluate(() => window.scrollTo(0, document.body.scrollHeight)); await p2.waitForTimeout(800);
  ok('public site runs under the new CSP with no violations', c2.length === 0, c2.slice(0, 4));
  ok('public site has no page errors under the CSP', e2.length === 0, e2.slice(0, 3));
  ok('homepage sections still render (hero, photo story, showroom)', await p2.evaluate(() => !!document.querySelector('[data-sec="hope"]') && document.body.innerText.length > 2000));
  await b.close(); console.log(fail ? fail + ' FAILED' : 'ALL PASSED', pass + ' passed'); process.exitCode = fail ? 1 : 0;
})().catch((e) => { console.error(e); process.exit(1); });
