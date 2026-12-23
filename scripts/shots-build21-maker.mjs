import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { homedir } from 'node:os';
const ROOT = new URL('.', import.meta.url).pathname;
const DIST = join(ROOT, 'dist');
const SHOTS = join(ROOT, 'shots');
await mkdir(SHOTS, { recursive: true });
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.txt': 'text/plain', '.xml': 'application/xml', '.css': 'text/css' };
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
const chrome = spawn(CH, ['--disable-gpu', '--no-sandbox', '--remote-debugging-port=0', '--window-size=1440,1150', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
let wsUrl = null;
await new Promise((resolve, reject) => {
  let buf = '';
  chrome.stderr.on('data', (d) => { buf += d; const m = buf.match(/DevTools listening on (ws:\/\/\S+)/); if (m) { wsUrl = m[1]; resolve(); } });
  setTimeout(() => reject(new Error('chrome timeout')), 20000);
});
const dbgPort = new URL(wsUrl).port;
const target = await (await fetch(`http://127.0.0.1:${dbgPort}/json/new?about:blank`, { method: 'PUT' })).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let seq = 0; const pending = new Map(); const errors = [];
ws.addEventListener('message', (e) => {
  const msg = JSON.parse(e.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params?.exceptionDetails?.exception?.description ?? 'exception');
});
const send = (method, params = {}) => new Promise((resolve) => { const id = ++seq; pending.set(id, resolve); ws.send(JSON.stringify({ id, method, params })); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await send('Page.enable'); await send('Runtime.enable');
const evaluate = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 600));
  return r.result?.result?.value;
};
const shot = async (name) => {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  await writeFile(join(SHOTS, name), Buffer.from(r.result.data, 'base64'));
  console.log('shot', name);
};
// 1) Op-amp example running, probe A on output, B on input
await send('Page.navigate', { url: `http://127.0.0.1:${port}/maker/#example=opamp-amp&run=1&probeA=nout&probeB=nin` });
await sleep(3500);
console.log('probe-read:', await evaluate(`document.getElementById('probe-read').textContent`));
await evaluate(`document.querySelector('[data-panel="bench"]').scrollIntoView()`);
await sleep(400);
await evaluate(`window.scrollBy(0, 420)`);
await sleep(600);
await shot('build21-maker-opamp.png');
// 2) Tap probe: arm A and tap the LED node on canvas, then B on rail node
await evaluate(`document.getElementById('probe-clear').click()`);
await evaluate(`document.getElementById('probe-arm-a').click()`);
await evaluate(`(() => { const c = document.getElementById('bench-canvas'); const r = c.getBoundingClientRect();
  const x = r.left + (840/980)*r.width, y = r.top + (214/600)*r.height;
  c.dispatchEvent(new PointerEvent('pointerdown', { clientX: x, clientY: y, bubbles: true, pointerType: 'touch' })); })()`);
await sleep(300);
await evaluate(`(() => { const c = document.getElementById('bench-canvas'); const r = c.getBoundingClientRect();
  const x = r.left + (390/980)*r.width, y = r.top + (124/600)*r.height;
  c.dispatchEvent(new PointerEvent('pointerdown', { clientX: x, clientY: y, bubbles: true, pointerType: 'touch' })); })()`);
await sleep(800);
console.log('tap probe-read:', await evaluate(`document.getElementById('probe-read').textContent`));
await evaluate("window.scrollBy(0, document.querySelector('.probe-bar').getBoundingClientRect().top - 880)");
await sleep(500);
await shot('build21-maker-tap-probe.png');
// 3) Components: palette filtered to analog + catalog thumbnails visible via search
await evaluate(`(() => { const i = document.getElementById('palette-search'); i.value = ''; i.dispatchEvent(new Event('input', {bubbles:true})); })()`);
await sleep(400);
console.log('palette cards:', await evaluate(`document.querySelectorAll('.pal-card').length`));
console.log('palette groups:', await evaluate(`[...document.querySelectorAll('#palette h3')].map(h=>h.textContent).join(',')`));
await evaluate(`(() => { const pal = document.getElementById('palette'); const h = [...pal.querySelectorAll('h3')].find(x => x.textContent === 'Analog'); if (h) pal.scrollTop = h.offsetTop - pal.offsetTop - 6; document.querySelector('.palette-wrap').scrollIntoView(); window.scrollBy(0, 40); })()`);
await sleep(500);
await shot('build21-maker-components.png');
// logic example sanity in browser
await send('Page.navigate', { url: 'about:blank' }); await sleep(300); await send('Page.navigate', { url: `http://127.0.0.1:${port}/maker/#example=logic-playground&run=1&probeA=nand&probeB=nxor` });
await sleep(3000);
console.log('logic probe-read:', await evaluate(`document.getElementById('probe-read').textContent`));
console.log('errors:', errors.length ? errors : 'none');
ws.close(); chrome.kill(); server.close();
