// Examples catalog tests (build18): folders <-> index <-> Maker TS
// examples cannot drift; Lab code files exist and look like HDL;
// every catalog href is a well-formed deep link.
// Prereq (npm run test:catalog handles it): index built + maker
// examples compiled to .catalog-build/.
import { readFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { buildExamples } from '../.catalog-build/maker/examples.js';

const ROOT = new URL('..', import.meta.url).pathname;
let passed = 0, failed = 0;
const check = (name, ok, extra = '') => {
  if (ok) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name} ${extra}`); }
};

const index = JSON.parse(await readFile(join(ROOT, 'src/data/examples-index.json'), 'utf8'));
const catalog = index.examples;
check('catalog has >= 37 examples', catalog.length >= 42, String(catalog.length));
check('index count matches entries', index.count === catalog.length);

const folders = (await readdir(join(ROOT, 'examples'))).filter((f) =>
  existsSync(join(ROOT, 'examples', f, 'metadata.json')));
check('every folder is in the index', folders.every((f) => catalog.some((e) => e.id === f)),
  folders.filter((f) => !catalog.some((e) => e.id === f)).join(','));
check('every index entry has a folder', catalog.every((e) => folders.includes(e.id)));
check('ids unique', new Set(catalog.map((e) => e.id)).size === catalog.length);
check('all metadata complete', catalog.every((e) =>
  e.title && e.description && e.expectedOutput && e.board && e.difficulty && e.tags.length && e.href));
check('hrefs are deep links', catalog.every((e) =>
  e.surface === 'lab' ? e.href === `/lab/?example=${e.id}`
  : e.surface === 'fpga' ? e.href === `/fpga/?example=${e.id}`
  : e.surface === 'riscv' ? e.href === `/processors/?example=${e.id}#execution`
  : e.href === `/maker/#example=${e.id}`));

// Lab code files: real HDL, top module present.
for (const e of catalog.filter((x) => x.surface === 'lab' && x.files.length)) {
  const code = await readFile(join(ROOT, 'examples', e.id, e.files[0]), 'utf8');
  check(`lab ${e.id}: code file has top ${e.topModule}`,
    code.includes(e.topModule) && code.length > 200);
  if (e.engine === 'translated') {
    const t = await readFile(join(ROOT, 'examples', e.id, e.translatedFile), 'utf8');
    check(`lab ${e.id}: translated file is Verilog module`, t.includes(`module ${e.topModule}`));
  }
}
check('lab roadmap examples labelled demo', catalog
  .filter((e) => ['audio-tone', 'camera-edge', 'pong'].includes(e.id))
  .every((e) => e.engine === 'demo'));

// Maker drift guard: TS examples <-> catalog folders, sketch exact.
const maker = buildExamples();
const makerCatalog = catalog.filter((e) => e.surface === 'maker');
check('maker count matches catalog', maker.length === makerCatalog.length,
  `${maker.length} vs ${makerCatalog.length}`);
for (const ex of maker) {
  const meta = makerCatalog.find((e) => e.id === ex.id);
  check(`maker ${ex.id}: catalogued`, !!meta);
  if (!meta) continue;
  const sketch = await readFile(join(ROOT, 'examples', ex.id, 'sketch.ino'), 'utf8');
  check(`maker ${ex.id}: sketch.ino mirrors TS sketch`, sketch.trim() === ex.code.trim());
  check(`maker ${ex.id}: board matches`, meta.board === ex.board);
}
check('antenna-2g4 catalogued with rf tags',
  catalog.some((e) => e.id === 'antenna-2g4' && e.tags.includes('antenna') && e.tags.includes('matching')));

console.log(`catalog tests: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
