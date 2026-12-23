// build21 part C: per-tab evidence audit + fresh screenshots every tab.
// Headless CDP against dist/ (GitHub Pages conditions). Writes
// shots/build21-tab-*.png + shots/build21-audit.json with verbatim
// evidence strings for the report table. Honest limits: real
// BLE/Serial/camera and Chrome built-in AI cannot run headless;
// capability states are recorded instead.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { homedir } from 'node:os';
const ROOT = '/home/jarvis/work/vhdlcodes-astro', DIST = join(ROOT, 'dist'), SHOTS = join(ROOT, 'shots');
await mkdir(SHOTS, { recursive: true });
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.txt': 'text/plain', '.xml': 'application/xml', '.css': 'text/css', '.md': 'text/plain', '.gz': 'application/gzip', '.bin': 'application/octet-stream', '.pf_meta': 'application/octet-stream', '.pf_index': 'application/octet-stream', '.pf_fragment': 'application/octet-stream' };
const server = createServer(async (req, res) => {
  try {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const d = await readFile(normalize(join(DIST, p)));
    res.writeHead(200, { 'content-type': MIME[extname(p)] ?? 'application/octet-stream' }); res.end(d);
  } catch {
    try { const d = await readFile(join(DIST, '404.html')); res.writeHead(404, { 'content-type': 'text/html' }); res.end(d); }
    catch { res.writeHead(404); res.end('nf'); }
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const CH = join(homedir(), '.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell');
const chrome = spawn(CH, ['--disable-gpu', '--no-sandbox', '--remote-debugging-port=0', '--window-size=1440,1100', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
let wsUrl = null;
await new Promise((resolve, reject) => {
  let buf = '';
  chrome.stderr.on('data', (d) => { buf += d; const m = buf.match(/DevTools listening on (ws:\/\/\S+)/); if (m) { wsUrl = m[1]; resolve(); } });
  setTimeout(() => reject(new Error('chrome timeout')), 20000);
});
const dbg = new URL(wsUrl).port;
const target = await (await fetch(`http://127.0.0.1:${dbg}/json/new?about:blank`, { method: 'PUT' })).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let seq = 0; const pending = new Map(); let errors = [];
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params?.exceptionDetails?.exception?.description ?? 'exception');
  if (m.method === 'Runtime.consoleAPICalled' && m.params?.type === 'error') errors.push('console: ' + (m.params.args ?? []).map((a) => a.value ?? a.description ?? '').join(' '));
});
const send = (method, params = {}) => new Promise((res) => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1100, deviceScaleFactor: 1, mobile: false });
const ev = async (expr) => {
  const r = await Promise.race([
    send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }),
    sleep(20000).then(() => { throw new Error('ev timeout: ' + expr.slice(0, 120)); }),
  ]);
  if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 500));
  return r.result?.result?.value;
};
const goto = async (path, wait = 1500) => { errors = []; await send('Page.navigate', { url: `http://127.0.0.1:${port}${path}` }); await sleep(wait); };
const shot = async (name) => {
  const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  await writeFile(join(SHOTS, name), Buffer.from(r.result.data, 'base64'));
  console.log('shot', name, 'errors', errors.length);
};
const scrollTo = async (sel) => { await ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)}); if(e) window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - 84);})()`); await sleep(700); };
const waitFor = async (expr, timeout = 30000, step = 500) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) { if (await ev(expr)) return true; await sleep(step); }
  return false;
};
const E = {};
const section = async (name, fn) => {
  try { E[name] = await fn(); } catch (e) { E[name] = { FAILED: String(e).slice(0, 400) }; }
  E[name].consoleErrors = [...errors];
  console.log(name, JSON.stringify(E[name]).slice(0, 600));
};

/* ---------- Home + AI panel ---------- */
await section('home', async () => {
  await goto('/', 1600);
  const info = await ev(`({title:document.title,h1:document.querySelector('h1')?.textContent.trim().slice(0,80),
    nav:[...document.querySelectorAll('nav a')].map(a=>a.textContent.trim()).filter(Boolean),
    overflow:document.documentElement.scrollWidth>innerWidth+2})`);
  await shot('build21-tab-home.png');
  return info;
});
await section('ai-panel', async () => {
  await goto('/', 1400);
  await ev(`document.getElementById('ai-toggle').click()`);
  await sleep(1200);
  const info = await ev(`({panelHidden:document.getElementById('ai-panel').hidden,
    chatBlockHidden:document.getElementById('ai-chat-block')?.hidden ?? 'absent',
    deepLinks:document.querySelectorAll('.ai-deep-link').length,
    panelText:document.getElementById('ai-panel').innerText.slice(0,500)})`);
  await shot('build21-tab-ai-panel.png');
  await ev(`document.getElementById('ai-close').click()`);
  return info;
});

/* ---------- Maker: ESP32 edit-run, boards smoke, bad sketch ---------- */
const setSketchAndRun = async (code, waitMs = 2600) => {
  await ev(`(()=>{const ed=document.getElementById('code-editor');ed.value=${JSON.stringify(code)};
    ed.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await ev(`document.getElementById('run-btn').click()`);
  await sleep(waitMs);
  return await ev(`document.getElementById('serial').innerText`);
};
const stopSketch = async () => {
  await ev(`(()=>{const b=document.getElementById('run-btn'); if(/Stop/.test(b.textContent)) b.click();})()`);
  await sleep(400);
};
await section('maker-esp32', async () => {
  await goto('/maker/', 2600);
  const catalog = await ev(`({exampleCards:document.querySelectorAll('.example-card').length,
    paletteItems:document.querySelectorAll('#palette > *').length,
    honesty:document.querySelector('.maker-honesty')?.textContent.trim().slice(0,200)})`);
  await shot('build21-tab-maker.png');
  await ev(`document.querySelector('[data-board="esp32"]').click()`);
  await sleep(800);
  const board = await ev(`({name:document.getElementById('board-name').textContent,
    notes:document.getElementById('board-notes').textContent})`);
  // Arduino-style HTTPClient declaration first (defect probe)
  const arduinoStyle = `void setup(){Serial.begin(115200);HTTPClient http;http.begin("http://board.local/sensor");Serial.println(http.GET());}
void loop(){delay(500);}`;
  const arduinoSerial = await setSketchAndRun(arduinoStyle, 1800);
  await stopSketch();
  // Edited sketch: changed pin (GPIO5), delay (300), Serial text, SSID (home-router), HTTP /sensor
  const edited = `// EDITED by audit: pin 5, 300 ms, home-router, /sensor
void setup() {
  Serial.begin(115200);
  pinMode(5, OUTPUT);
  WiFi.begin("home-router", "hunter2");
  Serial.println("EDITED-ESP32 boot");
  Serial.print("IP="); Serial.println(WiFi.localIP());
  Serial.print("RSSI="); Serial.println(WiFi.RSSI());
  let http = new HTTPClient();
  http.begin("http://board.local/sensor");
  Serial.print("HTTP="); Serial.println(http.GET());
  Serial.println(http.getString());
}
void loop() {
  digitalWrite(5, HIGH);
  Serial.println("GPIO5 HIGH edited");
  delay(300);
  digitalWrite(5, LOW);
  delay(300);
}`;
  const serial = await setSketchAndRun(edited, 2400);
  let glow = null;
  for (let i = 0; i < 20; i++) {
    glow = await ev(`(()=>{const g=document.querySelector('.hdr-pin[data-pin="GPIO5"] .hdr-glow');
      return g?{fill:g.getAttribute('fill'),r:g.getAttribute('r')}:'no GPIO5 pin art';})()`);
    if (glow && glow.fill === '#fbbf24') break;
    await sleep(150);
  }
  // Wi-Fi panel reflects the same virtual radio
  await ev(`document.querySelector('#wireless-tabs [data-tab="wifi"]').click()`);
  await sleep(700);
  const wifiPanel = await ev(`document.getElementById('wireless-body').innerText.slice(0,600)`);
  await scrollTo('#code-editor');
  await shot('build21-tab-maker-esp32-edit.png');
  await stopSketch();
  return { catalog, board, arduinoStyleSerial: arduinoSerial.slice(-300), serial: serial.slice(-700), glow, wifiPanel };
});
await section('maker-boards-smoke', async () => {
  const out = {};
  const pins = { uno: [12, 'D12'], giga: [12, 'D12'], nano: [12, 'D12'], pico: [14, 'GP14'] };
  for (const [board, [pin, pinName]] of Object.entries(pins)) {
    console.log('board smoke', board);
    await ev(`document.querySelector('[data-board="${board}"]').click()`);
    await sleep(700);
    const code = `void setup(){Serial.begin(9600);pinMode(${pin},OUTPUT);Serial.println("EDITED-${board} pin${pin}");}
void loop(){digitalWrite(${pin},HIGH);delay(2000);digitalWrite(${pin},LOW);delay(2000);}`;
    const serial = await setSketchAndRun(code, 1500);
    const glow = await ev(`(()=>{const g=document.querySelector('.hdr-pin[data-pin="${pinName}"] .hdr-glow');
      return g?g.getAttribute('fill'):'no pin art';})()`);
    out[board] = { serialTail: serial.slice(-200), glowFill: glow, boardName: await ev(`document.getElementById('board-name').textContent`) };
    await stopSketch();
  }
  return out;
});
await section('maker-bad-sketch', async () => {
  await ev(`document.querySelector('[data-board="esp32"]').click()`);
  await sleep(600);
  const syntax = await setSketchAndRun(`void setup(){pinMode(5,OUTPUT) Serial.println("missing semicolon");}
void loop(){}`, 1500);
  await stopSketch();
  const unknown = await setSketchAndRun(`void setup(){Serial.begin(9600);frobnicate(5);Serial.println("never");}
void loop(){delay(500);}`, 1500);
  await scrollTo('#serial');
  await shot('build21-tab-maker-bad-sketch.png');
  const alive = await ev(`!!document.getElementById('run-btn')`);
  await stopSketch();
  return { syntaxTail: syntax.slice(-400), unknownTail: unknown.slice(-500), pageAlive: alive };
});

/* ---------- PCB studio ---------- */
await section('pcb', async () => {
  await goto('/pcb/', 1700);
  await shot('build21-tab-pcb.png');
  const click = (x, y, type = 'pointerdown') => `(()=>{const c=document.getElementById('pcb-canvas');const r=c.getBoundingClientRect();
    c.dispatchEvent(new PointerEvent('${type}',{clientX:r.left+${x}/c.width*r.width,clientY:r.top+${y}/c.height*r.height,bubbles:true,pointerId:1}));})()`;
  // Move R1 footprint (500,210) -> drag to (520,250), then back-ish (500,210) so routing coords stay known
  await ev(click(500, 210)); await ev(click(540, 260, 'pointermove')); await ev(click(540, 260, 'pointerup'));
  await sleep(300);
  const afterMove = await ev(`document.getElementById('pcb-status').textContent`);
  await ev(`document.getElementById('pcb-reset').click()`);
  await sleep(300);
  // Route D13: U1.D13 (265,210) -> waypoint (360,210) -> R1.1 (440,210)
  await ev(`document.querySelector('[data-tool="route"]').click()`);
  await ev(click(265, 210)); await ev(click(360, 210)); await ev(click(440, 210));
  await sleep(300);
  const routed = await ev(`document.getElementById('pcb-status').textContent + ' | ' + document.getElementById('pcb-nets').innerText`);
  // Via + wrong-net short attempt evidence
  await ev(`document.querySelector('[data-tool="via"]').click()`);
  await ev(click(600, 320));
  const via = await ev(`document.getElementById('pcb-status').textContent`);
  await ev(`document.getElementById('pcb-drc').click()`);
  await sleep(300);
  const drc = await ev(`document.getElementById('pcb-status').textContent`);
  const impBefore = await ev(`document.getElementById('imp-out').innerText`);
  const impAfter = await ev(`(()=>{const w=document.getElementById('imp-w');w.value=1;w.dispatchEvent(new Event('input'));
    const h=document.getElementById('imp-h');h.value=0.6;h.dispatchEvent(new Event('input'));
    return document.getElementById('imp-out').innerText;})()`);
  await ev(`document.querySelector('.gerber-tab[data-layer="silk"]').click()`);
  await sleep(300);
  const gerberActive = await ev(`document.querySelector('.gerber-tab.active').dataset.layer`);
  await ev(`document.getElementById('pcb-layer').click()`);
  const layerBtn = await ev(`document.getElementById('pcb-layer').textContent`);
  await scrollTo('#pcb-canvas');
  await shot('build21-tab-pcb-routed-drc.png');
  return { afterMove, routed, via, drc, impBefore, impAfter, gerberActive, layerBtn };
});

/* ---------- Lab: edit Verilog, VHDL refusal ---------- */
await section('lab', async () => {
  await goto('/lab/', 2600);
  await shot('build21-tab-lab.png');
  await ev(`[...document.querySelectorAll('#examples .ex')].find(b=>b.dataset.id==='led-counter').click()`);
  await sleep(600);
  await ev(`document.getElementById('btn-build').click()`);
  const built1 = await waitFor(`document.getElementById('console').innerText.length>20 && !/Press Build/.test(document.getElementById('console').innerText)`, 45000);
  const console1 = await ev(`document.getElementById('console').innerText.slice(0,300)`);
  await sleep(2000);
  const cycles1 = await ev(`document.getElementById('stat-cycles').textContent`);
  // Edit: faster LED tap count[17:14] -> count[10:7], rebuild
  const edited = await ev(`(()=>{const ed=document.getElementById('editor');
    const before=ed.value.includes('count[17:14]');
    ed.value=ed.value.replace('count[17:14]','count[10:7]')+'\\n// EDITED by audit: faster LED tap\\n';
    ed.dispatchEvent(new Event('input',{bubbles:true}));
    return before && ed.value.includes('count[10:7]');})()`);
  await sleep(500);
  const editBanner = await ev(`document.getElementById('console').innerText.slice(0,200)`);
  await ev(`document.getElementById('btn-build').click()`);
  await sleep(6000);
  const console2 = await ev(`document.getElementById('console').innerText.slice(0,300)`);
  await sleep(2000);
  const cycles2 = await ev(`document.getElementById('stat-cycles').textContent`);
  const waveRows = await ev(`document.getElementById('wave-rows').children.length`);
  await scrollTo('#editor');
  await shot('build21-tab-lab-edited.png');
  // VHDL translated + edited refusal
  await ev(`window.scrollTo(0,0)`);
  await ev(`[...document.querySelectorAll('#examples .ex')].find(b=>b.dataset.id==='clock-divider').click()`);
  await sleep(700);
  const vhdlLabel = await ev(`document.getElementById('console').innerText.slice(0,300)`);
  await ev(`(()=>{const ed=document.getElementById('editor');
    ed.value=ed.value.replace('count <= count + 1;','count <= count + 7;');
    ed.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await sleep(400);
  await ev(`document.getElementById('btn-build').click()`);
  await sleep(2500);
  const vhdlRefusal = await ev(`document.getElementById('console').innerText.slice(0,500)`);
  await scrollTo('#console');
  await shot('build21-tab-lab-vhdl-refusal.png');
  return { built1, console1, cycles1, edited, editBanner, console2, cycles2, waveRows, vhdlLabel, vhdlRefusal };
});

/* ---------- Processors: edit asm, step, Linux boot ---------- */
await section('processors', async () => {
  await goto('/processors/#execution', 1800);
  await scrollTo('#rv-exec');
  await shot('build21-tab-processors.png');
  const hasEditor = await ev(`!!document.getElementById('rv-asm')`);
  await ev(`document.getElementById('rv-edit').open=true`);
  await ev(`(()=>{const t=document.getElementById('rv-asm');
    t.value='addi x5, x0, 40\\naddi x6, x0, 2\\nadd x7, x5, x6\\naddi x7, x7, 100\\necall\\n';
    t.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await ev(`document.getElementById('rv-assemble').click()`);
  await sleep(400);
  const asmStatus = await ev(`document.getElementById('rv-asm-status').textContent`);
  const listing = await ev(`document.querySelectorAll('#rv-listing li').length`);
  for (let i = 0; i < 4; i++) { await ev(`document.querySelector('#rv-step').click()`); await sleep(250); }
  const regs = await ev(`document.querySelector('#rv-regs').innerText.replace(/\\n/g,' ').slice(0,400)`);
  const ir = await ev(`document.querySelector('#rv-ir').textContent`);
  const counters = await ev(`document.querySelector('#rv-counters').textContent`);
  // bad asm diagnostic
  await ev(`(()=>{document.getElementById('rv-asm').value='frobnicate x1, x2\\n';})()`);
  await ev(`document.getElementById('rv-assemble').click()`);
  await sleep(300);
  const badAsm = await ev(`document.getElementById('rv-asm-status').textContent`);
  await scrollTo('#rv-edit');
  await shot('build21-tab-processors-asm-edit.png');
  // Linux boot
  await ev(`document.querySelector('[data-rv="boot"]').scrollIntoView()`);
  await sleep(400);
  await ev(`document.querySelector('[data-rv="boot"]').click()`);
  const booted = await waitFor(`/shell|login|#|\\$/.test(document.querySelector('[data-rv="term"]').innerText) && document.querySelector('[data-rv="term"]').innerText.length>200`, 60000, 1000);
  const termTail = await ev(`document.querySelector('[data-rv="term"]').innerText.slice(-300)`);
  await shot('build21-tab-processors-linux.png');
  return { hasEditor, asmStatus, listing, regs, ir, counters, badAsm, booted, termTail };
});

/* ---------- Learn / IPs / Projects / About / Read / Search ---------- */
await section('learn', async () => {
  await goto('/learn/', 1500);
  const before = await ev(`document.getElementById('ohm-out').textContent`);
  const after = await ev(`(()=>{const r=document.getElementById('ohm-r');r.value=100;r.dispatchEvent(new Event('input'));
    return document.getElementById('ohm-out').textContent;})()`);
  await scrollTo('#ohm-led');
  await shot('build21-tab-learn.png');
  return { before, after, sections: await ev(`document.querySelectorAll('section[id]').length`) };
});
await section('ips', async () => {
  await goto('/ips/', 1500);
  const out = {};
  for (const kind of ['uart', 'spi', 'i2c']) {
    out[kind] = await ev(`(()=>{const k=document.getElementById('proto-kind');k.value='${kind}';
      k.dispatchEvent(new Event('input'));
      const b=document.getElementById('proto-byte'); if(b){b.value='0xA5';b.dispatchEvent(new Event('input'));}
      return document.getElementById('proto-out').textContent.slice(0,220);})()`);
    await sleep(300);
  }
  await scrollTo('#proto-canvas');
  await shot('build21-tab-ips.png');
  return out;
});
await section('projects-about-read', async () => {
  await goto('/projects/', 1400);
  const projects = await ev(`({h1:document.querySelector('h1')?.textContent.trim().slice(0,60),
    anchors:document.querySelectorAll('section[id],article[id]').length})`);
  await shot('build21-tab-projects.png');
  await goto('/about/', 1400);
  const about = await ev(`({hasPrasad:/Prasad/.test(document.body.innerText),
    h1:document.querySelector('h1')?.textContent.trim().slice(0,60)})`);
  await shot('build21-tab-about.png');
  await goto('/blog/', 1400);
  const read = await ev(`({posts:document.querySelectorAll('a[href^="/post/"]').length,
    h1:document.querySelector('h1')?.textContent.trim().slice(0,60)})`);
  await shot('build21-tab-read.png');
  return { projects, about, read };
});
await section('search', async () => {
  await goto('/search/', 2000);
  const ready = await waitFor(`!!document.querySelector('#search input')`, 10000);
  let results = 0, first = '';
  if (ready) {
    await ev(`document.querySelector('#search input').focus()`);
    await send('Input.insertText', { text: 'uart' });
    await waitFor(`document.querySelectorAll('#search a').length>0`, 12000);
    results = await ev(`document.querySelectorAll('#search a').length`);
    first = await ev(`document.querySelector('#search a')?.textContent.trim().slice(0,120) ?? ''`);
  }
  await shot('build21-tab-search.png');
  return { ready, results, first };
});

/* ---------- FPGA / Wireless: screenshot only (parallel agents) ---------- */
await section('fpga-shot', async () => {
  await goto('/fpga/', 2000);
  await shot('build21-tab-fpga.png');
  return { h1: await ev(`document.querySelector('h1')?.textContent.trim().slice(0,60)`) };
});
await section('wireless-shot', async () => {
  await goto('/wireless/', 2000);
  await shot('build21-tab-wireless.png');
  return { h1: await ev(`document.querySelector('h1')?.textContent.trim().slice(0,60)`) };
});

await writeFile(join(SHOTS, 'build21-audit.json'), JSON.stringify(E, null, 2));
console.log('AUDIT DONE');
ws.close(); chrome.kill(); server.close();
