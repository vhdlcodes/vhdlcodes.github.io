// Controls inventory + ⓘ tooltip coverage (build22).
// Every slider / select / checkbox / radio / toggle button
// (aria-pressed) outside Maker must carry authored data-info="…"
// plain-language text (see pattern in src/styles/global.css).
// Maker is excluded here: its worker authors data-info in maker
// files; the shared engine in BaseLayout renders the ⓘ tips.
// Template buttons inside .map() count once (they render many).
// Usage: node scripts/test-controls-info.mjs
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
async function astroFiles(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...await astroFiles(p));
    else if (e.name.endsWith('.astro')) out.push(p);
  }
  return out;
}
const files = [
  ...await astroFiles(join(ROOT, 'src/pages')),
  ...await astroFiles(join(ROOT, 'src/components')),
  ...await astroFiles(join(ROOT, 'src/layouts')),
].filter((f) => !f.endsWith('maker.astro'));

let must = 0, mustCovered = 0, buttons = 0, buttonsCovered = 0;
const missing = [], stubs = [];
for (const file of files) {
  const src = await readFile(file, 'utf8');
  const rel = file.slice(ROOT.length);
  let fMust = 0, fCov = 0;
  for (const m of src.matchAll(/<(input|select|button)\b([^>]*)>/g)) {
    const [, tag, attrs] = m;
    const type = /type="([^"]+)"/.exec(attrs)?.[1] ?? '';
    const isMust =
      tag === 'select' ||
      (tag === 'input' && ['range', 'checkbox', 'radio', 'number'].includes(type)) ||
      (tag === 'button' && /aria-pressed/.test(attrs));
    // Text filled in from data, data-info={item.note}, counts; its length is not visible here.
    const info = /data-info="([^"]*)"/.exec(attrs)?.[1] ?? (/data-info=\{\S/.test(attrs) ? 'x'.repeat(40) : '');
    if (tag === 'button') { buttons++; if (info) buttonsCovered++; }
    if (!isMust) continue;
    must++; fMust++;
    const id = /id="([^"]+)"/.exec(attrs)?.[1] ?? attrs.trim().slice(0, 60);
    if (info) {
      mustCovered++; fCov++;
      if (info.length < 40) stubs.push(`${rel} #${id}: data-info too short (${info.length} chars)`);
    } else missing.push(`${rel} <${tag}${type ? ' type=' + type : ''}> #${id}`);
  }
  if (fMust) console.log(`${rel}: ${fCov}/${fMust} must-cover controls have data-info`);
}
// Dynamic controls created in JS: dataset.info / title explanations.
let dynamic = 0;
for (const file of files) {
  const src = await readFile(file, 'utf8');
  dynamic += (src.match(/dataset\.info\s*=/g) ?? []).length;
}
const pct = must ? (100 * mustCovered / must).toFixed(1) : '100.0';
console.log(`\ncontrols inventory: ${must} must-cover (range/select/checkbox/radio/number/aria-pressed), ` +
  `${mustCovered} with authored data-info = ${pct}% coverage`);
console.log(`all buttons: ${buttonsCovered}/${buttons} carry data-info; dynamic JS controls with dataset.info: ${dynamic}`);
if (missing.length) console.log('MISSING:\n  ' + missing.join('\n  '));
if (stubs.length) console.log('STUBS:\n  ' + stubs.join('\n  '));
const failed = missing.length + stubs.length;
console.log(failed ? `controls-info: FAILED (${failed})` : 'controls-info: all must-cover controls explained');
process.exit(failed ? 1 : 0);
