// Scripted tests for the RISC-V Linux lane (Wave 2).
// Serves dist/ as plain static files (GitHub Pages conditions: no
// COOP/COEP, no server logic), drives headless Chromium over CDP, and
// asserts: boot to shell prompt (timed), echo/uname/ls/cpuinfo/hello/
// primes round-trips, keyboard typing, pause freezes the guest, reset
// reboots, power off, Lab panel integration, no horizontal overflow
// desktop + mobile, tool names only inside Advanced credits.
// Usage: npm run build && node scripts/test-riscv.mjs
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { homedir } from 'node:os';

const ROOT = new URL('..', import.meta.url).pathname;
const DIST = join(ROOT, 'dist');
const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.wasm': 'application/wasm', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.txt': 'text/plain',
  '.xml': 'application/xml', '.css': 'text/css', '.md': 'text/plain',
  '.gz': 'application/gzip', '.bin': 'application/octet-stream',
};
const server = createServer(async (req, res) => {
  try {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const data = await readFile(normalize(join(DIST, p)));
    res.writeHead(200, { 'content-type': MIME[extname(p)] ?? 'application/octet-stream' });
    res.end(data);
  } catch { res.writeHead(404); res.end('nf'); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const CH = join(homedir(), '.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell');
const chrome = spawn(CH, ['--disable-gpu', '--no-sandbox', '--remote-debugging-port=0',
  '--window-size=1440,1100', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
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
const dbgPort = new URL(wsUrl).port;
const targets = await (await fetch(
  `http://127.0.0.1:${dbgPort}/json/new?http://127.0.0.1:${port}/processors/`,
  { method: 'PUT' })).json();
const ws = new WebSocket(targets.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let seq = 0;
const pending = new Map();
ws.addEventListener('message', (e) => {
  const msg = JSON.parse(e.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  if (msg.method === 'Runtime.exceptionThrown')
    console.log('[page-exception]', JSON.stringify(msg.params.exceptionDetails).slice(0, 400));
});
const cdp = (method, params = {}) => new Promise((resolve) => {
  const id = ++seq; pending.set(id, resolve);
  ws.send(JSON.stringify({ id, method, params }));
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = async (expr) => {
  const r = await Promise.race([
    cdp('Runtime.evaluate',
      { expression: expr, awaitPromise: true, returnByValue: true }),
    sleep(15000).then(() => { throw new Error('ev timeout: ' + expr.slice(0, 120)); }),
  ]);
  if (r.result?.exceptionDetails)
    throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 500));
  return r.result?.result?.value;
};
const termText = () => ev(`document.querySelector('[data-rv="term"]').textContent`);
async function waitTerm(needle, label, timeout = 120000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if ((await termText()).includes(needle)) return Date.now() - t0;
    await sleep(300);
  }
  throw new Error('timeout: ' + label + '\nterm tail: ' +
    (await termText()).slice(-1500));
}
async function waitState(state, label, timeout = 120000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await ev(`document.querySelector('[data-riscv-linux]').dataset.state`) === state)
      return;
    await sleep(300);
  }
  throw new Error('timeout waiting state ' + state + ': ' + label +
    ' status=' + await ev(`document.querySelector('[data-rv="status"]').textContent`));
}
async function typeCmd(cmd) {
  await ev(`(()=>{const t=document.querySelector('[data-rv="term"]');t.focus();
    for (const ch of ${JSON.stringify(cmd)})
      t.dispatchEvent(new KeyboardEvent('keydown',{key:ch,bubbles:true}));
    t.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
    return true})()`);
}
let pass = 0, fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra); }
};

try {
  await cdp('Page.enable'); await cdp('Runtime.enable');
  await ev(`new Promise(r=>{const i=setInterval(()=>{if(document.querySelector('[data-rv="boot"]')){clearInterval(i);r(true)}},100)})`);
  await sleep(800); // manifest fetch for size label
  const sizeLabel = await ev(`document.querySelector('[data-rv="size"]').textContent`);
  check('download size shown before boot', /Boot download 2\.\d MB/.test(sizeLabel), sizeLabel);
  check('honest speed/storage/network labels',
    await ev(`document.querySelector('[data-riscv-linux]').textContent.includes('not cycle-true RTL') &&
              document.querySelector('[data-riscv-linux]').textContent.includes('no snapshot yet') &&
              document.querySelector('[data-riscv-linux]').textContent.includes('loopback only')`));

  // Boot
  const bootClickAt = Date.now();
  await ev(`document.querySelector('[data-rv="boot"]').click()`);
  await waitState('running', 'boot to shell');
  const bootMs = await ev(`Number(document.querySelector('[data-riscv-linux]').dataset.bootMs)`);
  console.log(`boot: click->shell ${Date.now() - bootClickAt} ms (machine start->prompt ${bootMs} ms)`);
  check('booted to shell prompt', (await termText()).includes('vhdlcodes:~#'));
  check('kernel boot log visible (tail; early lines via dmesg)',
    /EXT4-fs|VFS: Mounted root/.test(await termText()),
    (await termText()).slice(0, 300));

  // Commands via keyboard typing
  console.log('typing echo…');
  await typeCmd('echo hello-riscv-42');
  console.log('typed, term tail:', (await termText()).slice(-200));
  await waitTerm('hello-riscv-42', 'echo round trip', 30000);
  check('echo round-trip (typed)', true);
  await typeCmd('uname -a');
  await waitTerm('riscv64 GNU/Linux', 'uname', 30000);
  check('uname shows riscv64 Linux', true);
  await typeCmd('ls /');
  await waitTerm('usr', 'ls', 30000);
  check('ls / lists rootfs', true);
  await typeCmd('cat /proc/cpuinfo');
  await waitTerm('rv64', 'cpuinfo', 30000);
  check('/proc/cpuinfo shows rv64 isa', /isa\s*:\s*rv64/.test(await termText()));
  await typeCmd('hello');
  await waitTerm('Hello from a RISC-V program', 'hello demo', 30000);
  check('hello demo program runs', true);
  await typeCmd('primes 1000000');
  await waitTerm('primes up to 1000000: 78498', 'primes', 60000);
  const primesLine = (await termText()).match(/primes up to[^\n]*/)?.[0];
  console.log('primes:', primesLine);
  check('primes benchmark correct', !!primesLine);

  // Chip click sends command
  await ev(`document.querySelector('[data-rv-cmd="uname -a"]').click()`);
  await sleep(1200);
  check('try-it chip sends command',
    ((await termText()).match(/riscv64 GNU\/Linux/g) || []).length >= 2);

  // Pause freezes guest
  await ev(`document.querySelector('[data-rv="pause"]').click()`);
  await waitState('paused', 'pause', 10000);
  await typeCmd('echo during-pause-99');
  await sleep(1800);
  check('pause freezes guest output', !(await termText()).includes('during-pause-99\n') &&
    ((await termText()).match(/during-pause-99/g) || []).length <= 1,
    (await termText()).slice(-300));
  await ev(`document.querySelector('[data-rv="pause"]').click()`);
  await waitState('running', 'resume', 10000);
  await waitTerm('during-pause-99', 'queued input runs after resume', 30000);
  check('resume runs queued input', true);

  // Desktop overflow + screenshot
  const overflowDesktop = await ev(
    `document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  check('no horizontal overflow (desktop)', overflowDesktop <= 1, String(overflowDesktop));
  await mkdir(join(ROOT, 'shots'), { recursive: true });
  await ev(`document.querySelector('[data-riscv-linux]').scrollIntoView()`);
  await sleep(600);
  let shot = await cdp('Page.captureScreenshot', { format: 'png' });
  await writeFile(join(ROOT, 'shots/build13-riscv-desktop.png'),
    Buffer.from(shot.result.data, 'base64'));
  console.log('screenshot desktop saved');

  // Mobile viewport: overflow + screenshot (machine still running)
  await cdp('Emulation.setDeviceMetricsOverride',
    { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await sleep(600);
  const overflowMobile = await ev(
    `document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  check('no horizontal overflow (mobile)', overflowMobile <= 1, String(overflowMobile));
  await ev(`document.querySelector('[data-riscv-linux]').scrollIntoView()`);
  await sleep(600);
  shot = await cdp('Page.captureScreenshot', { format: 'png' });
  await writeFile(join(ROOT, 'shots/build13-riscv-mobile.png'),
    Buffer.from(shot.result.data, 'base64'));
  console.log('screenshot mobile saved');
  await cdp('Emulation.clearDeviceMetricsOverride');

  // Reset reboots to a clean shell
  await ev(`document.querySelector('[data-rv="reset"]').click()`);
  await waitState('running', 'reset reboot');
  await typeCmd('echo after-reset-7');
  await waitTerm('after-reset-7', 'echo after reset', 30000);
  check('reset reboots to working shell', true);

  // Power off
  await ev(`document.querySelector('[data-rv="power"]').click()`);
  await waitState('off', 'power off', 10000);
  check('power off stops machine',
    await ev(`!document.querySelector('[data-rv="boot"]').disabled`));

  // Tool-name hygiene: primary UI clean, credits in Advanced only
  const primary = await ev(`(()=>{const c=document.body.cloneNode(true);
    c.querySelectorAll('details').forEach(n=>n.remove());return c.textContent})()`);
  check('no tool names in primary UI',
    !/\b(TinyEMU|Icarus|GHDL|Yosys|nextpnr|Verilator)\b/.test(primary));
  check('credits present in Advanced',
    await ev(`document.querySelector('.rv-advanced-body').textContent.includes('TinyEMU')`));

  // Lab panel integration boots too (warm cache)
  await cdp('Page.navigate', { url: `http://127.0.0.1:${port}/lab/` });
  await ev(`new Promise(r=>{const i=setInterval(()=>{if(document.querySelector('[data-panel-id="processors"] [data-rv="boot"]')){clearInterval(i);r(true)}},100)})`);
  await sleep(800);
  await ev(`document.querySelector('[data-panel-id="processors"] [data-rv="boot"]').click()`);
  const t0 = Date.now();
  while (Date.now() - t0 < 120000) {
    const st = await ev(
      `document.querySelector('[data-panel-id="processors"] [data-riscv-linux]').dataset.state`);
    if (st === 'running') break;
    await sleep(300);
  }
  check('Lab panel 12 boots Linux',
    await ev(`document.querySelector('[data-panel-id="processors"] [data-rv="term"]').textContent.includes('vhdlcodes:~#')`));
  const labPrimary = await ev(`(()=>{const c=document.body.cloneNode(true);
    c.querySelectorAll('details').forEach(n=>n.remove());return c.textContent})()`);
  check('no tool names in Lab primary UI',
    !/\b(TinyEMU|Icarus|GHDL|Yosys|nextpnr|Verilator)\b/.test(labPrimary));
} finally {
  console.log(`\n${pass} passed, ${fail} failed`);
  ws.close(); chrome.kill('SIGTERM'); server.close();
  process.exit(fail ? 1 : 0);
}
