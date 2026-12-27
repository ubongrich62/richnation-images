#!/usr/bin/env bash
# Builds a clean, isolated copy of just the real public site files (the
# same list .cpanel.yml already copies to the live cPanel host) into
# .site-build/, then deploys THAT directory to Cloudflare Workers Static
# Assets. Deliberately a physical copy into its own folder rather than
# pointing Wrangler at the repo root with an ignore-pattern filter — for
# something this security-sensitive (keeping .git, CLAUDE.md,
# cloudflare-worker/, etc. off a public URL), a folder that can only ever
# contain what we put in it is safer than trusting a pattern matcher.
#
# Usage: ./scripts/deploy-site.sh
set -euo pipefail
cd "$(dirname "$0")/.."

rm -rf .site-build
mkdir -p .site-build/images
cp index.html admin.html vendor.html staff.html rider.html investor.html \
   manifest.json sw.js robots.txt sitemap.xml 404.html privacy.html terms.html \
   .site-build/
cp -r images/* .site-build/images/

npx wrangler deploy -c wrangler.site.toml
