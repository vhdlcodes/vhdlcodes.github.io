// Site-wide QA (build17): serves dist/ as plain static files (GitHub
// Pages conditions), drives headless Chromium over CDP, screenshots
// every page desktop + mobile, asserts pop-up knob, PCB routing/DRC,
// beamforming, Ohm demo, protocol playground, 404, no h-overflow.
// Usage: npm run build && node scripts/test-site.mjs
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { homedir } from 'node:os';

const ROOT = new URL('..', import.meta.url).pathname;
const DIST = join(ROOT, 'dist');
const SHOTS = join(ROOT, 'shots');
await mkdir(SHOTS, { recursive: true });
const MIME = { '.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.txt':'text/plain','.xml':'application/xml','.css':'text/css','.md':'text/plain','.gz':'application/gzip','.bin':'application/octet-stream' };
const server = createServer(async (req, res) => {
  try {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const data = await readFile(normalize(join(DIST, p)));
    res.writeHead(200, { 'content-type': MIME[extname(p)] ?? 'application/octet-stream' });
    res.end(data);
  } catch {
    try { const d = await readFile(join(DIST, '404.html')); res.writeHead(404, {'content-type':'text/html'}); res.end(d); }
    catch { res.writeHead(404); res.end('nf'); }
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const CH = join(homedir(), '.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell');
const chrome = spawn(CH, ['--disable-gpu','--no-sandbox','--remote-debugging-port=0','--window-size=1440,1100','about:blank'], { stdio: ['ignore','pipe','pipe'] });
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
let seq = 0; const pending = new Map(); const exceptions = [];
ws.addEventListener('message', (e) => {
  const msg = JSON.parse(e.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  if (msg.method === 'Runtime.exceptionThrown') exceptions.push(msg.params?.exceptionDetails?.text ?? 'exception');
});
const send = (method, params = {}) => new Promise((resolve) => {
  const id = ++seq; pending.set(id, resolve);
  ws.send(JSON.stringify({ id, method, params }));
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await send('Page.enable'); await send('Runtime.enable');
const evaluate = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400));
  return r.result?.result?.value;
};
const goto = async (path) => {
  await send('Page.navigate', { url: `http://127.0.0.1:${port}${path}` });
  await sleep(1600);
};
const shot = async (name) => {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  await writeFile(join(SHOTS, `build17-${name}.png`), Buffer.from(r.result.data, 'base64'));
};
const viewport = async (w, h, mobile) => {
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile });
  await sleep(500);
};
let passed = 0, failed = 0;
const check = (name, ok, extra = '') => {
  if (ok) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name} ${extra}`); }
};

const pages = [
  ['/', 'home'], ['/lab/', 'lab'], ['/maker/', 'maker'], ['/learn/', 'learn'],
  ['/blog/', 'read'], ['/pcb/', 'pcb'], ['/wireless/', 'wireless'],
  ['/projects/', 'projects'], ['/ips/', 'ips'], ['/processors/', 'processors'],
  ['/about/', 'about'], ['/search/', 'search'],
];
await viewport(1440, 1100, false);
for (const [path, name] of pages) {
  await goto(path);
  const title = await evaluate('document.title');
  const overflow = await evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth');
  check(`${name} loads (${title.slice(0, 42)})`, !!title);
  check(`${name} no h-overflow desktop`, overflow <= 1, `overflow=${overflow}`);
  await shot(`${name}-desktop`);
}
// Home pillars/gallery
await goto('/');
check('home pillars', await evaluate(`!!document.querySelector('#pillars') && document.body.innerText.includes('Pick a bench')`));
check('home examples gallery', await evaluate(`!!document.querySelector('#examples')`));
// Learn Ohm demo
await goto('/learn/');
const ohm = await evaluate(`(() => { const r=document.getElementById('ohm-r'); r.value=0; r.dispatchEvent(new Event('input')); return document.getElementById('ohm-out').textContent; })()`);
check('learn ohm demo computes + warns', /mA.*rated for 20 mA/.test(ohm), ohm);
check('learn 5 tracks', await evaluate(`document.querySelectorAll('.ln-track').length === 5`));
// Wireless beamforming
await goto('/wireless/');
const beam = await evaluate(`(() => { const p=document.getElementById('beam-p'); p.value=-60; p.dispatchEvent(new Event('input')); return document.getElementById('beam-out').textContent; })()`);
check('beamforming steers', /main beam at/.test(beam), beam);
// PCB routing + DRC
await goto('/pcb/');
const pcbResult = await evaluate(`(() => {
  const c = document.getElementById('pcb-canvas'), b = window.__pcb;
  const click = ([x, y]) => c.dispatchEvent(new PointerEvent('pointerdown', { clientX: x, clientY: y, bubbles: true }));
  click(b.pad('R1', 1)); click(b.at(43, 17)); click(b.pad('D1', 0)); // LED_A
  return document.getElementById('pcb-verdict').textContent + ' | ' + document.getElementById('pcb-nets').innerText;
})()`);
check('pcb track completes the LED_A wire', /✓ LED_A/.test(pcbResult), pcbResult);
check('pcb counts the missing connections', /3 connections to go/.test(pcbResult), pcbResult);
await shot('pcb-routed');
// IPs protocol playground
await goto('/ips/');
const proto = await evaluate(`(() => { const k=document.getElementById('proto-kind'); k.value='i2c'; k.dispatchEvent(new Event('input')); return document.getElementById('proto-out').textContent; })()`);
check('protocol playground I2C decode', /I2C write: START/.test(proto), proto);
// Maker pop-up knob: click around canvas until a component is selected
await goto('/maker/');
await sleep(1200);
const popup = await evaluate(`(async () => {
  const c = document.getElementById('bench-canvas'); const r = c.getBoundingClientRect();
  for (let gy = 60; gy < 560 && !document.querySelector('#knob-popup .dial-readout'); gy += 24) {
    for (let gx = 180; gx < 940 && !document.querySelector('#knob-popup .dial-readout'); gx += 24) {
      c.dispatchEvent(new PointerEvent('pointerdown', {
        clientX: r.left + gx / c.width * r.width, clientY: r.top + gy / c.height * r.height, bubbles: true }));
    }
  }
  const card = document.getElementById('knob-popup');
  if (!card) return 'no popup';
  const chips = [...card.querySelectorAll('.knob-chip')].map(b => b.textContent);
  const chip = card.querySelector('.knob-chip');
  if (chip) chip.click();
  const readout = card.querySelector('.dial-readout')?.textContent ?? '';
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  const gone = !document.getElementById('knob-popup');
  return JSON.stringify({ chips, readout, escDismisses: gone });
})()`);
check('maker pop-up knob appears with chips', popup !== 'no popup' && JSON.parse(popup).chips.length >= 3, popup);
if (popup !== 'no popup') {
  const p = JSON.parse(popup);
  check('pop-up chip applies + readout syncs', !!p.readout, popup);
  check('pop-up Esc dismisses', p.escDismisses === true, popup);
}
// re-open popup for screenshot
await evaluate(`(() => {
  const c = document.getElementById('bench-canvas'); const r = c.getBoundingClientRect();
  for (let gy = 60; gy < 560 && !document.getElementById('knob-popup'); gy += 24)
    for (let gx = 180; gx < 940 && !document.getElementById('knob-popup'); gx += 24)
      c.dispatchEvent(new PointerEvent('pointerdown', { clientX: r.left + gx / c.width * r.width, clientY: r.top + gy / c.height * r.height, bubbles: true }));
  document.getElementById('knob-popup')?.scrollIntoView({ block: 'center' });
})()`);
await sleep(600);
await shot('maker-popup-knob');

// AI panel: template fallback + paste-back + opt-in disclosure (no download)
await goto('/maker/');
await sleep(800);
await evaluate(`document.getElementById('ai-toggle').click()`);
await sleep(600);
const aiStatus = await evaluate(`document.getElementById('ai-status').textContent`);
check('ai panel opens with tier status', /AI|template|prompt/i.test(aiStatus), aiStatus);
await shot('ai-chat');
const aiChat = await evaluate(`!!document.getElementById('ai-chat-block') && !document.getElementById('ai-chat-block').hidden`);
check('ai chat populated only if capability passes (absent headless)', aiChat === false, String(aiChat));
const aiLinks = await evaluate(`document.querySelectorAll('.ai-deep-link').length`);
check('deep-link account buttons present separately', aiLinks >= 7, String(aiLinks));
await shot('ai-generate-arduino');
const aiPaste = await evaluate(`(() => {
  document.querySelector('.ai-details').open = true;
  document.getElementById('ai-paste').value = 'Here:' + String.fromCharCode(10) + String.fromCharCode(96,96,96)+'cpp' + String.fromCharCode(10) + 'void setup(){pinMode(13,OUTPUT);}' + String.fromCharCode(10) + String.fromCharCode(96,96,96);
  document.getElementById('ai-paste-import').click();
  return document.getElementById('ai-output').innerText;
})()`);
check('ai paste-back import parses code', aiPaste.includes('pinMode(13'), aiPaste.slice(0, 160));
check('no local-model/Pollinations fallback shipped', await evaluate(`!document.getElementById('ai-download-model') && !document.getElementById('ai-pollinations')`));
await shot('ai-deep-link');
await evaluate(`document.getElementById('ai-close').click()`);

// 404
await goto('/no-such-page/');
check('404 page', await evaluate(`document.body.innerText.includes('Page not found') && !!document.querySelector('.fd-links a')`));
await shot('404-desktop');
// Old addresses forward
for (const [from, to] of [['/2010/08/vhdl-code-for-clock-divider.html', '/post/clockdivider/'], ['/2012/09/pong-game-in-vhdl.html', '/lab/?example=pong'], ['/categories/vhdl/', '/blog/']]) {
  await goto(from); await sleep(1200);
  check(`old address ${from} forwards`, (await evaluate(`location.pathname + location.search`)) === to);
}
// Mobile pass
await viewport(390, 844, true);
for (const [path, name] of pages) {
  await goto(path);
  const overflow = await evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth');
  check(`${name} no h-overflow mobile`, overflow <= 1, `overflow=${overflow}`);
  await shot(`${name}-mobile`);
}
check('no page exceptions', exceptions.length === 0, exceptions.join(' | ').slice(0, 300));
console.log(`site tests: ${passed} passed, ${failed} failed`);
chrome.kill(); server.close();
process.exit(failed ? 1 : 0);
