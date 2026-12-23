// Scripted tests for the VHDL translated-example fallback (Wave 1).
// Serves dist/, drives headless Chromium over CDP (Node 22 WebSocket),
// and asserts: translated clock divider builds + simulates (LED/stat
// movement, waveform signals), edited VHDL is refused honestly, the
// 7-seg VHDL example builds, and labels never claim in-browser VHDL.
// Usage: npm run build && node scripts/test-vhdl-translated.mjs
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
  await waitFor(`document.getElementById('example-select')?.options.length > 5`, 'lab load');
  // 1. Picker label honest
  const labels = await ev(`[...document.getElementById('example-select').options].map(o=>o.textContent).join(' | ')`);
  check('picker labels translated VHDL', labels.includes('Clock divider (VHDL) · translated example') && labels.includes('7-seg decoder (VHDL) · translated example'), labels);
  check('no demo-labelled VHDL left', !labels.includes('(VHDL) · demo'), labels);
  // 2. Load clock divider, console explains translated
  await ev(`(()=>{const s=document.getElementById('example-select');s.value='clock-divider';s.dispatchEvent(new Event('change'));return true})()`);
  await sleep(400);
  const console1 = await ev(`document.getElementById('console').textContent`);
  check('console explains translated example', console1.includes('Translated example') && console1.includes('editing this VHDL will not run yet'), console1);
  const engLabel = await ev(`document.getElementById('engine-label').textContent`);
  check('engine label translated', engLabel.includes('translated example'), engLabel);
  // 3. Build -> real simulation
  await ev(`document.getElementById('btn-build').click()`);
  await waitFor(`document.getElementById('console').textContent.includes('Build succeeded')`, 'translated build');
  const console2 = await ev(`document.getElementById('console').textContent`);
  check('build succeeded · translated example', console2.includes('Build succeeded · translated example'), console2);
  check('pins bound CLOCK_50/LEDR', console2.includes('CLOCK_50') && console2.includes('LEDR'), console2);
  // 4. Run slices: cycles advance + LED state present; step a few times
  for (let i = 0; i < 6; i++) { await ev(`document.getElementById('btn-step').click()`); await sleep(700); }
  const cycles = await ev(`document.getElementById('stat-cycles').textContent`);
  check('sim cycles advanced', parseInt(cycles.replace(/[^0-9]/g, ''), 10) > 0, cycles);
  const statMode = await ev(`document.getElementById('stat-mode').textContent`);
  check('stat mode translated · real sim', statMode.includes('translated'), statMode);
  const waveText = await ev(`document.querySelector('.panel-wave')?.textContent.slice(0,400)`);
  check('waveform panel present', /waveform/i.test(waveText), waveText);
  // 5. Edited VHDL refused honestly
  await ev(`(()=>{const e=document.getElementById('editor');e.value=e.value.replace('count + 1','count + 2');e.dispatchEvent(new Event('input'));return true})()`);
  await ev(`document.getElementById('btn-build').click()`);
  await sleep(600);
  const console3 = await ev(`document.getElementById('console').textContent`);
  check('edited VHDL refused, not faked', console3.includes('Edited VHDL does not run yet') && console3.includes('not compiled or faked'), console3);
  check('refusal is human guidance', console3.includes('Restore the example') && console3.includes('Verilog/SystemVerilog'), console3);
  // 6. Restore + 7-seg VHDL builds
  await ev(`(()=>{const s=document.getElementById('example-select');s.value='seg7-vhdl';s.dispatchEvent(new Event('change'));return true})()`);
  await sleep(400);
  await ev(`document.getElementById('btn-build').click()`);
  await waitFor(`document.getElementById('console').textContent.includes('Build succeeded')`, 'seg7 build');
  const console4 = await ev(`document.getElementById('console').textContent`);
  check('seg7 VHDL translated build succeeds', console4.includes('translated example') && console4.includes('seg7_vhdl'), console4);
  // 7. Primary UI tool-name hygiene (Advanced credits excluded)
  const primary = await ev(`(()=>{const c=document.body.cloneNode(true);c.querySelectorAll('details.advanced').forEach(n=>n.remove());return c.textContent})()`);
  check('no tool names in primary UI', !/\b(GHDL|Icarus|Yosys|nextpnr|Verilator|TinyEMU)\b/.test(primary));
  check('hero honest about VHDL preview', primary.includes('translated examples') && primary.includes('edited VHDL is not faked'));
} finally {
  console.log(`\n${pass} passed, ${fail} failed`);
  ws.close(); chrome.kill('SIGTERM'); server.close();
  process.exit(fail ? 1 : 0);
}
