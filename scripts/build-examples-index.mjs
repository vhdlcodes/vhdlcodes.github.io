// Generates src/data/examples-index.json from examples/*/metadata.json.
// Runs as part of `npm run build`; the generated file is also committed
// so `astro check`/dev work without a pre-step. Validates the catalog:
// every folder needs complete metadata and its code files on disk.
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const DIR = join(ROOT, 'examples');
const REQUIRED = ['id', 'title', 'surface', 'language', 'board', 'difficulty', 'tags', 'description', 'expectedOutput', 'engine', 'files', 'href'];
const DIFFICULTIES = ['beginner', 'intermediate', 'advanced'];

const entries = [];
const errors = [];
for (const name of (await readdir(DIR)).sort()) {
  const metaPath = join(DIR, name, 'metadata.json');
  if (!existsSync(metaPath)) continue; // README.md etc.
  const meta = JSON.parse(await readFile(metaPath, 'utf8'));
  for (const field of REQUIRED) {
    if (meta[field] === undefined || meta[field] === '') errors.push(`${name}: missing ${field}`);
  }
  if (meta.id !== name) errors.push(`${name}: metadata id "${meta.id}" != folder name`);
  if (!DIFFICULTIES.includes(meta.difficulty)) errors.push(`${name}: bad difficulty "${meta.difficulty}"`);
  if (!['lab', 'maker', 'fpga', 'riscv'].includes(meta.surface)) errors.push(`${name}: bad surface "${meta.surface}"`);
  for (const f of meta.files ?? []) {
    if (!existsSync(join(DIR, name, f))) errors.push(`${name}: listed file ${f} not on disk`);
  }
  if (meta.translatedFile && !existsSync(join(DIR, name, meta.translatedFile))) {
    errors.push(`${name}: translatedFile ${meta.translatedFile} not on disk`);
  }
  entries.push(meta);
}
if (errors.length) {
  console.error('examples catalog invalid:\n' + errors.map((e) => '  - ' + e).join('\n'));
  process.exit(1);
}
entries.sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
await writeFile(
  join(ROOT, 'src/data/examples-index.json'),
  JSON.stringify({ generated: 'scripts/build-examples-index.mjs', count: entries.length, examples: entries }, null, 2) + '\n',
);
console.log(`examples index: ${entries.length} examples (${entries.filter((e) => e.surface === 'lab').length} lab, ${entries.filter((e) => e.surface === 'maker').length} maker, ${entries.filter((e) => e.surface === 'fpga').length} fpga, ${entries.filter((e) => e.surface === 'riscv').length} riscv)`);
