#!/usr/bin/env bash
# Runs the full API test against a fresh LOCAL copy of the portal.
# It never touches the live website or the live database.
set -e
cd "$(dirname "$0")/.."
# Local test config: same as wrangler.toml but without Workers AI (which needs a Cloudflare login).
sed -e '/^\[ai\]$/,/^binding = "AI"$/d' -e '/^FIREBASE_API_KEY/d' wrangler.toml > wrangler.test.toml
node scripts/build-static.mjs
[ -f .dev.vars ] || cp .dev.vars.example .dev.vars
grep -q '^SUPER_ADMIN_EMAIL=owner@test.local' .dev.vars || echo 'SUPER_ADMIN_EMAIL=owner@test.local' >> .dev.vars
# Local-only notification keys (made once, kept in the git-ignored .dev.vars).
grep -q '^VAPID_PRIVATE_KEY=' .dev.vars || node scripts/vapid-keys.mjs --env >> .dev.vars
# Local-only fake email service (the test starts it on port 8790).
grep -q '^EMAIL_API_URL=' .dev.vars || printf 'EMAIL_API_URL=http://127.0.0.1:8790\nRESEND_API_KEY=local-test\nEMAIL_FROM="RichNation Global <test@example.com>"\n' >> .dev.vars
# Local-only fake airtime service (the test starts it on port 8790).
grep -q '^VTPASS_API_URL=' .dev.vars || echo 'VTPASS_API_URL=http://127.0.0.1:8790/vtpass' >> .dev.vars
# Local-only fake video service (the test starts it on port 8790). Not a real key.
grep -q '^CALLS_APP_ID=' .dev.vars || printf 'CALLS_APP_ID=local-test-app\nCALLS_APP_SECRET=local-test-not-a-real-key\nCALLS_API_BASE=http://127.0.0.1:8790/sfu\n' >> .dev.vars
rm -rf .wrangler/state
export WRANGLER_SEND_METRICS=false
npx wrangler d1 execute DB --local -c wrangler.test.toml --file=schema.sql > /dev/null
npx wrangler dev -c wrangler.test.toml --port 8787 --ip 127.0.0.1 --test-scheduled > .wrangler/test-server.log 2>&1 &
SERVER=$!
# Stop the test server and its child processes when done.
trap 'set +e; pkill -f "wrangler dev -c wrangler.test.toml --port 8787"; pkill -f "workerd serve.*wrangler.test.toml|workerd serve.*127.0.0.1:8787"; true' EXIT
for i in $(seq 1 40); do curl -s localhost:8787/api/health > /dev/null && break; sleep 1; done
node scripts/smoke-test.mjs
