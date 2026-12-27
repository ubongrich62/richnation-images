#!/usr/bin/env bash
# Run by Cloudflare's own Git-connected build pipeline for the rnm-web
# project (Workers & Pages → rnm-web → Settings → Builds) as its build
# command, with "npx wrangler deploy -c wrangler.site.toml" as the deploy
# command — see wrangler.site.toml's comment for why hosting works this
# way. Assembles a clean copy of just the real public site files (the
# same list .cpanel.yml already copies to the live cPanel host) into
# .site-build/, which wrangler.site.toml points Wrangler's static-assets
# deploy at. Nothing else in the repo (.git, CLAUDE.md, cloudflare-worker/
# source, etc.) ever ends up in that folder, so nothing else can go out
# under the public URL.
set -euo pipefail
cd "$(dirname "$0")/.."

rm -rf .site-build
mkdir -p .site-build/images
cp index.html admin.html vendor.html staff.html rider.html investor.html \
   manifest.json sw.js robots.txt sitemap.xml 404.html privacy.html terms.html \
   .site-build/
cp -r images/* .site-build/images/
echo "Built .site-build/ ($(find .site-build -type f | wc -l) files)"
