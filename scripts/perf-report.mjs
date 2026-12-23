// Performance / lazy-loading report (build18).
// For every dist page: initial transfer = HTML + referenced CSS/JS
// (gzip, as GitHub Pages serves compressed), vs lazy packs that must
// NOT be referenced initially (engine WASM, RISC-V images, pagefind).
// Fails if any page's initial gzip exceeds the budget or a heavy pack
// is referenced from initial HTML. Usage: npm run build && npm run perf
import { readFile, readdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const ROOT = new URL('..', import.meta.url).pathname;
const DIST = join(ROOT, 'dist');
const BUDGET_KB = 500;

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await walk(p));
    else if (entry.name.endsWith('.html')) out.push(p);
  }
  return out;
}
const gz = async (p) => gzipSync(await readFile(p), { level: 9 }).length;
const kb = (n) => (n / 1024).toFixed(1);

const pages = (await walk(DIST)).sort();
const rows = [];
let failures = 0;
for (const page of pages) {
  const html = await readFile(page, 'utf8');
  const route = '/' + page.slice(DIST.length + 1).replace(/index\.html$/, '');
  // Initial assets: stylesheet links + script srcs in the HTML.
  const refs = new Set();
  for (const m of html.matchAll(/(?:href|src)="(\/_astro\/[^"]+\.(?:css|js))"/g)) refs.add(m[1]);
  let initial = gzipSync(Buffer.from(html), { level: 9 }).length;
  const assetDetail = [];
  for (const ref of refs) {
    const p = join(DIST, ref);
    if (!existsSync(p)) { console.log(`  ✗ ${route} references missing ${ref}`); failures++; continue; }
    const size = await gz(p);
    initial += size;
    assetDetail.push(`${ref.split('/').pop()} ${kb(size)}KB`);
  }
  // Heavy packs must be lazy: never referenced from initial HTML
  // (links in prose/credits are fine; src/href to pack files is not,
  // except manifest/LICENSE/SOURCE documentation links).
  const heavyRefs = [...html.matchAll(/(?:src|href)="(\/(?:engine|riscv|pagefind)\/[^"]+)"/g)]
    .map((m) => m[1])
    .filter((u) => !/(manifest\.json|LICENSE|SOURCE\.md)$/.test(u));
  const isSearch = route === '/search/';
  const badHeavy = heavyRefs.filter((u) => !(isSearch && u.startsWith('/pagefind/')));
  if (badHeavy.length) {
    console.log(`  ✗ ${route} eagerly references heavy pack: ${badHeavy.join(', ')}`);
    failures++;
  }
  if (initial / 1024 > BUDGET_KB) {
    console.log(`  ✗ ${route} initial ${kb(initial)}KB gz exceeds ${BUDGET_KB}KB budget`);
    failures++;
  }
  rows.push({ route, initial, assets: assetDetail.join(' + ') });
}

rows.sort((a, b) => b.initial - a.initial);
console.log('\npage -> initial transfer (gzip: HTML+CSS+JS)');
for (const r of rows) console.log(`  ${r.route.padEnd(28)} ${kb(r.initial).padStart(7)} KB gz   ${r.assets}`);

async function dirSize(dir) {
  let total = 0;
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    total += entry.isDirectory() ? await dirSize(p) : (await stat(p)).size;
  }
  return total;
}
console.log('\nlazy packs (loaded only on user action / route need):');
for (const [name, when] of [
  ['engine', 'Lab first Build click'],
  ['riscv', 'Processors/Lab RISC-V boot click'],
  ['pagefind', 'Search page only'],
]) {
  const p = join(DIST, name);
  if (existsSync(p)) console.log(`  /${name}/  ${(await dirSize(p) / 1048576).toFixed(2)} MB raw — ${when}`);
}
const aiChunks = (await readdir(join(DIST, '_astro'))).filter((f) => /panel|assistant/i.test(f));
console.log(`  AI panel chunk(s): ${aiChunks.join(', ') || '(bundled?)'} — loaded on first Ask-AI intent`);
console.log(`\ndist total: ${(await dirSize(DIST) / 1048576).toFixed(2)} MB across ${pages.length} pages (total site, not per-page)`);
console.log('cache note: GitHub Pages serves hashed /_astro/* assets with its own cache headers; HTML is revalidated. No custom headers possible on Pages — content-hashed names make that safe.');
console.log(failures ? `\nperf: ${failures} FAILURES` : `\nperf: all pages under ${BUDGET_KB}KB initial gz, heavy packs lazy ✓`);
process.exit(failures ? 1 : 0);
