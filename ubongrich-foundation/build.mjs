// Builds the two web pages from the small section files in src/.
//
//   src/website/index.html  ->  public/index.html        (the website)
//   src/admin/index.html    ->  public/admin/index.html  (the admin portal)
//
// Each src/.../index.html is a "page map": a line such as
//   <!-- @include pages/about/about.html -->
// is replaced by the contents of that file (path relative to the page map).
// Nothing else is changed, so the finished page is exactly the section files joined together.
//
// Cloudflare runs this automatically before every deploy (wrangler.jsonc > build).
// You can also run it yourself:   node build.mjs          (build)
//                                 node build.mjs --check  (only check that public/ is up to date)
//
// Safety: src/build-lock.json remembers what the last build wrote. If someone edits
// public/index.html or public/admin/index.html by hand, the build stops instead of
// overwriting that work, and the live site stays as it is until the change is moved into src/.
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const PAGES = [
  ['src/website/index.html', 'public/index.html'],
  ['src/admin/index.html', 'public/admin/index.html'],
];
const LOCK = 'src/build-lock.json';
const INCLUDE = /<!-- @include ([^\s]+) -->/g;

const sha = (s) => createHash('sha256').update(s).digest('hex');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

function listFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...listFiles(p));
    else out.push(p);
  }
  return out;
}

export function render(mapPath) {
  const base = dirname(join(ROOT, mapPath));
  const used = new Set();
  const html = read(mapPath).replace(INCLUDE, (_, rel) => {
    if (rel.includes('..')) throw new Error(`${mapPath}: "${rel}" must stay inside its own folder`);
    const file = join(base, rel);
    if (!existsSync(file)) throw new Error(`${mapPath}: the file "${rel}" is missing`);
    used.add(file);
    const text = readFileSync(file, 'utf8');
    return text.endsWith('\n') ? text.slice(0, -1) : text;
  });
  // Section files that no page map uses are probably a typo in a file name: say so.
  const unused = listFiles(base).filter((f) => f !== join(ROOT, mapPath) && !used.has(f) && !/\.md$/i.test(f));
  return { html, unused: unused.map((f) => relative(ROOT, f)) };
}

function main() {
  const check = process.argv.includes('--check');
  const lock = existsSync(join(ROOT, LOCK)) ? JSON.parse(read(LOCK)) : {};
  const newLock = {};
  let problems = 0;
  for (const [map, out] of PAGES) {
    const { html, unused } = render(map);
    for (const u of unused) console.warn(`Note: ${u} is not used by ${map}`);
    const outPath = join(ROOT, out);
    const current = existsSync(outPath) ? readFileSync(outPath, 'utf8') : null;
    newLock[out] = sha(html);
    if (current === html) { console.log(`${out}: up to date`); continue; }
    if (check) { console.error(`${out}: NOT up to date with ${dirname(map)}/ (run: node build.mjs)`); problems++; continue; }
    if (current !== null && lock[out] && sha(current) !== lock[out]) {
      console.error(
        `\nSTOPPED: ${out} was edited directly.\n` +
        `The website is now built from the files in ${dirname(map)}/, so a change made straight in ${out}\n` +
        `would be lost. Make the same change in the matching file in ${dirname(map)}/ (see src/README.md),\n` +
        `then upload again. Nothing was overwritten and the live site has not changed.\n`
      );
      problems++;
      continue;
    }
    writeFileSync(outPath, html);
    console.log(`${out}: built from ${dirname(map)}/`);
  }
  if (problems) process.exit(1);
  if (!check) writeFileSync(join(ROOT, LOCK), JSON.stringify(newLock, null, 2) + '\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
