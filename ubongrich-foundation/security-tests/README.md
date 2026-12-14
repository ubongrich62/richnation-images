# Security tests

Run these before every deploy. All three must say `ALL PASSED`.

| Suite | What it proves | Command (from the package folder) |
|---|---|---|
| Worker | Payments, admin permissions, sign-in token checks, session limits, two-step enforcement, login alerts, failed-login alerts, upload file checks, size limits, security headers | `node worker/test.mjs` |
| Database rules | Firestore and Realtime Database rules, tested on the real Firebase emulator with visitors, signed-in strangers, editors, finance staff and owners | `cd security-tests/rules && npm install && npm test` (needs Java 11+) |
| Admin portal | Sign-in pauses, two-step sign-in, password rules, inactivity sign-out, backup download, and no Content-Security-Policy violations on the admin portal or the public site | `npm install --no-save playwright && npx playwright install chromium && node security-tests/admin/admin-security.test.cjs` |
| Admin server calls | The admin still reaches the server when a browser extension breaks fetch(), and shows what the browser said when nothing gets through | `node security-tests/admin/fetchfallback.test.cjs` |

The admin test swaps the real Firebase scripts for small stand-ins (`admin/fbstub/`), so it runs without the internet and never touches live data.

`security-checks.yml` runs all of this on GitHub, plus a secret scan (gitleaks) and `npm audit`. Copy it to `.github/workflows/` at the top of your GitHub repository. `dependabot.yml` goes to `.github/dependabot.yml`.
