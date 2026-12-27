#!/usr/bin/env bash
# Manual/local-only deploy path — NOT what production hosting actually
# uses. Production hosting is a Git-connected Cloudflare Pages project
# (auto-builds and deploys on every push to this branch/main, using
# scripts/build-site.sh as its build command and .site-build/ as its
# output directory — see wrangler.site.toml's comment for why). This
# script is kept only for a one-off manual preview deploy from this
# sandbox if ever needed; direct-upload deploys from here have been
# unreliable (see commit history), so prefer letting Cloudflare's own
# Git integration handle real deploys.
#
# Usage: ./scripts/deploy-site.sh
set -euo pipefail
cd "$(dirname "$0")/.."

./scripts/build-site.sh
npx wrangler deploy -c wrangler.site.toml
