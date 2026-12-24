// Browser tests for the Lab as a workspace: edited VHDL compiles and runs,
// mistakes are pointed out, own designs and share links work.
// Usage: npm run build && node scripts/test-lab-vhdl.mjs
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { homedir } from 'node:os';

const ROOT = new URL('..', import.meta.url).pathname;
const DIST = join(ROOT, 'dist');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.txt': 'text/plain', '.xml': 'application/xml' };
const server = createServer(async (req, res) => {
  try {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const file = normalize(join(DIST, p));
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
    res.end(data);
  } catch { res.writeHead(404); res.end('nf'); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const CH = join(homedir(), '.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell');
const chrome = spawn(CH, ['--disable-gpu', '--no-sandbox', '--remote-debugging-port=0', '--window-size=1440,2400', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
let wsUrl = null;
await new Promise((resolve, reject) => {
  let buf = '';
  chrome.stderr.on('data', (d) => {
    buf += d;
    const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
    if (m) { wsUrl = m[1]; resolve(); }
  });
  setTimeout(() => reject(new Error('chrome start timeout: ' + buf)), 20000);
});
// Browser-level WS -> create target via HTTP on same port
const dbgPort = new URL(wsUrl).port;
const targets = await (await fetch(`http://127.0.0.1:${dbgPort}/json/new?http://127.0.0.1:${port}/lab/`, { method: 'PUT' })).json();
const ws = new WebSocket(targets.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let seq = 0;
const pending = new Map();
ws.addEventListener('message', (e) => {
  const msg = JSON.parse(e.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
});
const cdp = (method, params = {}) => new Promise((resolve) => {
  const id = ++seq; pending.set(id, resolve);
  ws.send(JSON.stringify({ id, method, params }));
});
const ev = async (expr) => {
  const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 500));
  return r.result?.result?.value;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(expr, label, timeout = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await ev(expr)) return true;
    await sleep(300);
  }
  throw new Error('timeout waiting: ' + label + ' console=' + (await ev(`document.getElementById('console')?.textContent`)));
}

let pass = 0, fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra); }
};

try {
  await cdp('Page.enable'); await cdp('Runtime.enable');
  await waitFor(`document.querySelectorAll('#examples .ex').length > 5 && !!window.__bench`, 'lab load');
  const text = (id) => ev(`document.getElementById('${id}').textContent`);
  const pick = (id) => ev(`(()=>{document.querySelector('#examples .ex[data-id="${id}"]').click();return true})()`);
  const type = (js) => ev(`(()=>{const e=document.getElementById('editor');e.value=(${js})(e.value);e.dispatchEvent(new Event('input'));return true})()`);
  const build = async (label) => {
    await ev(`document.getElementById('btn-build').click()`);
    await waitFor(`/Build (succeeded|failed|stopped)/.test(document.getElementById('console').textContent)`, label);
    return text('console');
  };
  // 1. An untouched VHDL example
  await pick('clock-divider'); await sleep(900);
  check('VHDL is checked while typing', (await text('live-check')).includes('checks out'));
  const c1 = await build('vhdl build');
  check('VHDL example builds', c1.includes('Build succeeded') && c1.includes('CLOCK_50') && c1.includes('LEDR'), c1);
  await waitFor(`window.__bench.simTimeNs() > 3000000`, 'simulating');
  check('LEDs move', (await ev(`window.__bench.leds()`)) > 0);
  const wave = await text('wave-tree');
  check('waveform lists the design signals only', wave.includes('count') && !wave.includes('vhdl_'), wave);
  // 2. Edited VHDL runs, and the edit changes the result
  await type(`(t)=>t.replace('std_logic_vector(count(19 downto 10)) xor SW','"1010101010"')`);
  await sleep(900);
  const c2 = await build('edited build');
  check('edited VHDL builds', c2.includes('Build succeeded'), c2);
  await waitFor(`window.__bench.leds() === 682`, 'edited LEDs');
  check('edited VHDL changes the board', true);
  // 3. A mistake is named with its line and stops the build
  await type(`(t)=>t.replace('count + 1;','count + 1')`);
  await sleep(900);
  check('mistake is named with its line', /line \d+: expected ";"/.test(await text('live-check')), await text('live-check'));
  const c3 = await build('broken build');
  check('broken VHDL does not build', c3.includes('Build stopped') && !(await ev(`window.__bench.realBuilt()`)), c3);
  // 4. Edits survive a reload; the original can be restored
  await ev(`location.href='/lab/?example=clock-divider'`); await sleep(1500);
  await waitFor(`document.querySelectorAll('#examples .ex').length > 5 && !!window.__bench`, 'reload');
  check('edits survive a reload', (await ev(`document.getElementById('editor').value`)).includes('"1010101010"'));
  await ev(`window.confirm=()=>true; window.prompt=(m,v)=>v; document.getElementById('btn-restore').click()`);
  check('original can be restored', (await ev(`document.getElementById('editor').value`)).includes('count(19 downto 10)'));
  // 5. Own designs in all three starters
  for (const s of ['vhdl', 'verilog']) {
    await ev(`document.querySelector('[data-starter="${s}"]').click()`); await sleep(300);
    const c = await build(s + ' starter');
    check(`${s} starter builds with LED and SW bound`, c.includes('Build succeeded') && c.includes('LED') && c.includes('SW'), c);
    await waitFor(`window.__bench.simTimeNs() > 2000000 && window.__bench.leds() > 1`, s + ' starter LEDs');
    check(`${s} starter drives more than one LED`, true);
  }
  await ev(`document.querySelector('[data-starter="testbench"]').click()`); await sleep(300);
  await build('testbench');
  await waitFor(`/testbench has finished/.test(document.getElementById('console').textContent)`, 'testbench end');
  check('testbench report reaches the terminal', (await ev(`window.__bench.terminalText()`)).includes('all 256 sums checked'));
  check('own designs are listed', (await ev(`document.querySelectorAll('#own-designs .ex').length`)) === 3);
  // 6. Two files, one design
  await ev(`window.prompt=()=>'extra.vhd'; document.querySelector('.tab-add').click()`);
  await type(`()=>'entity extra is end; architecture a of extra is begin end;'`); await sleep(900);
  check('second file joins the design', (await ev(`[...document.getElementById('top-select').options].map(o=>o.value).join()`)).includes('extra'));
  // 7. Share link round trip
  await ev(`navigator.clipboard.writeText = async (t) => { window.__link = t; }; document.getElementById('btn-share').click()`);
  await waitFor(`!!window.__link`, 'share link');
  const link = await ev(`window.__link`);
  await ev(`localStorage.clear(); location.href='/lab/'`); await sleep(1500);
  await ev(`location.hash=${JSON.stringify(new URL(link).hash)}`);
  await waitFor(`document.querySelectorAll('#own-designs .ex').length === 1`, 'shared design');
  check('share link brings back every file', (await ev(`document.querySelectorAll('#editor-tabs [role=tab]').length`)) === 2);
  // Deleting right after typing must not bring the design back.
  await type(`(t)=>t+'-- x'`);
  await ev(`window.confirm=()=>true; document.getElementById('btn-delete').click()`); await sleep(700);
  check('deleted design stays deleted', !(await ev(`localStorage.getItem('vhdlcodes.lab.v1')`)).includes('my-'));
  // 8. Two projects that were already runnable
  await pick('seg7-vhdl'); await sleep(700);
  check('7-seg VHDL builds', (await build('seg7')).includes('Build succeeded'));
  // The FPGA page hands its design over as an editable project
  for (const lang of ['sv', 'vhdl']) for (const id of ['fpga-counter', 'fpga-traffic', 'fpga-alu', 'fpga-uart', 'fpga-dice', 'fpga-multiply']) {
    await ev(`location.href='/fpga/?example=${id}&lang=${lang}'`); await sleep(900);
    await waitFor(`document.getElementById('fp-lab')?.href.includes('#code=')`, 'fpga link');
    await ev(`document.getElementById('fp-lab').click()`); await sleep(1200);
    await waitFor(`document.getElementById('editor')?.value.includes('${lang === 'sv' ? 'endmodule' : 'end architecture'}')`, 'design in the Lab');
    const said = await build(`${id} ${lang}`);
    check(`${id} in ${lang} builds in the Lab`, said.includes('Build succeeded'), said.slice(-300));
  }
  // 9. Primary UI tool-name hygiene (Advanced credits excluded)
  const primary = await ev(`(()=>{const c=document.body.cloneNode(true);c.querySelectorAll('details.advanced').forEach(n=>n.remove());return c.textContent})()`);
  check('no tool names in primary UI', !/\b(GHDL|Icarus|Yosys|nextpnr|Verilator|TinyEMU)\b/.test(primary));
  check('page no longer says VHDL is not run', !/translated example|does not run yet/i.test(primary));
} catch (err) {
  check('script ran to the end', false, err.message);
} finally {
  console.log(`\n${pass} passed, ${fail} failed`);
  ws.close(); chrome.kill('SIGTERM'); server.close();
  process.exit(fail ? 1 : 0);
}
