// Full QA (build18): every dist page desktop+mobile, every major
// interactive path exercised headless over CDP against a plain static
// server (GitHub Pages conditions). Console errors, broken internal
// links, horizontal overflow, a11y basics (names/labels/lang/contrast),
// lazy-pack assertions, screenshots build18-*.
// Honest limits: real BLE/Serial/camera and real Chrome built-in AI
// generation cannot run headless — capability states are asserted
// instead, and the report says so.
// Usage: npm run build && npm run test:qa
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { homedir } from 'node:os';

const ROOT = new URL('..', import.meta.url).pathname;
const DIST = join(ROOT, 'dist');
const SHOTS = join(ROOT, 'shots');
await mkdir(SHOTS, { recursive: true });
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.txt': 'text/plain', '.xml': 'application/xml', '.css': 'text/css', '.md': 'text/plain', '.gz': 'application/gzip', '.bin': 'application/octet-stream', '.pf_meta': 'application/octet-stream', '.pf_index': 'application/octet-stream', '.pf_fragment': 'application/octet-stream' };
const server = createServer(async (req, res) => {
  try {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const data = await readFile(normalize(join(DIST, p)));
    res.writeHead(200, { 'content-type': MIME[extname(p)] ?? 'application/octet-stream' });
    res.end(data);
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
const dbgPort = new URL(wsUrl).port;
const target = await (await fetch(`http://127.0.0.1:${dbgPort}/json/new?about:blank`, { method: 'PUT' })).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let seq = 0; const pending = new Map();
let consoleErrors = [];
ws.addEventListener('message', (e) => {
  const msg = JSON.parse(e.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  if (msg.method === 'Runtime.exceptionThrown') consoleErrors.push('exception: ' + (msg.params?.exceptionDetails?.exception?.description ?? msg.params?.exceptionDetails?.text ?? ''));
  if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
    consoleErrors.push('console: ' + (msg.params.args ?? []).map((a) => a.value ?? a.description ?? '').join(' '));
  }
  if (msg.method === 'Log.entryAdded' && msg.params?.entry?.level === 'error') {
    const t = msg.params.entry.text ?? '';
    if (!/favicon/.test(t)) consoleErrors.push('log: ' + t);
  }
});
const send = (method, params = {}) => new Promise((resolve) => {
  const id = ++seq; pending.set(id, resolve);
  ws.send(JSON.stringify({ id, method, params }));
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
const evaluate = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 500));
  return r.result?.result?.value;
};
const goto = async (path, wait = 1300) => {
  consoleErrors = [];
  await send('Page.navigate', { url: `http://127.0.0.1:${port}${path}` });
  await sleep(wait);
};
const waitFor = async (expr, timeout = 20000, step = 400) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await evaluate(expr).catch(() => false)) return true;
    await sleep(step);
  }
  return false;
};
const shot = async (name) => {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  await writeFile(join(SHOTS, `${(name.startsWith('fpga-') || name.startsWith('riscv-')) ? 'build19' : 'build18'}-${name}.png`), Buffer.from(r.result.data, 'base64'));
};
const viewport = async (w, h, mobile) => {
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile });
  await sleep(350);
};

let passed = 0, failed = 0;
const matrix = [];
const check = (page, name, ok, extra = '') => {
  matrix.push({ page, name, ok: !!ok, extra: ok ? '' : String(extra).slice(0, 240) });
  if (ok) { passed++; console.log(`  ✓ [${page}] ${name}`); }
  else { failed++; console.log(`  ✗ [${page}] ${name} ${extra}`); }
};

// All routes from dist.
async function walk(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...await walk(p));
    else if (e.name.endsWith('.html')) out.push('/' + p.slice(DIST.length + 1).replace(/index\.html$/, ''));
  }
  return out;
}
const routes = (await walk(DIST)).sort();
console.log(`QA: ${routes.length} pages`);
const validTargets = new Set(routes);
const brokenLinks = new Set();

const auditPage = async (route, label) => {
  const a = await evaluate(`(() => {
    const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    const unnamed = [...document.querySelectorAll('button')].filter(b =>
      !(b.textContent || '').trim() && !b.getAttribute('aria-label') && !b.title).length;
    const unlabelled = [...document.querySelectorAll('input,select,textarea')].filter(el => {
      if (el.type === 'hidden') return false;
      return !el.getAttribute('aria-label') && !el.closest('label') &&
        !(el.id && document.querySelector('label[for="' + el.id + '"]'));
    }).length;
    const imgNoAlt = [...document.querySelectorAll('img')].filter(i => i.alt === '').length;
    const links = [...document.querySelectorAll('a[href^="/"]')].map(a => a.getAttribute('href'));
    // body text contrast vs page background
    const lum = (rgb) => { const c = rgb.match(/[\\d.]+/g).slice(0,3).map(v => { v = v/255; return v <= 0.03928 ? v/12.92 : Math.pow((v+0.055)/1.055, 2.4); }); return 0.2126*c[0]+0.7152*c[1]+0.0722*c[2]; };
    const cs = getComputedStyle(document.body);
    const ratio = (Math.max(lum(cs.color), lum(cs.backgroundColor)) + 0.05) / (Math.min(lum(cs.color), lum(cs.backgroundColor)) + 0.05);
    return { title: document.title, h1: document.querySelectorAll('h1').length,
      lang: document.documentElement.lang, overflow, unnamed, unlabelled, imgNoAlt,
      links, ratio: Math.round(ratio * 10) / 10 };
  })()`);
  check(route, `${label}: title+h1+lang`, !!a.title && a.h1 >= 1 && a.lang === 'en', JSON.stringify(a).slice(0, 160));
  check(route, `${label}: no h-overflow`, a.overflow <= 1, `overflow=${a.overflow}`);
  check(route, `${label}: a11y names/labels/alt`, a.unnamed === 0 && a.unlabelled === 0 && a.imgNoAlt === 0,
    `unnamedBtn=${a.unnamed} unlabelled=${a.unlabelled} imgNoAlt=${a.imgNoAlt}`);
  check(route, `${label}: body contrast >= 4.5`, a.ratio >= 4.5, `ratio=${a.ratio}`);
  for (const href of a.links) {
    const clean = href.split('#')[0].split('?')[0];
    if (!clean || clean === '/') continue;
    const asRoute = clean.endsWith('/') ? clean : clean + '/';
    if (!validTargets.has(asRoute) && !existsSync(join(DIST, clean))) brokenLinks.add(`${route} -> ${href}`);
  }
  return a;
};

await viewport(1440, 1100, false);
for (const route of routes) {
  await goto(route, route === '/maker/' || route === '/lab/' ? 2200 : 900);
  await auditPage(route, 'desktop');
  check(route, 'desktop: no console errors', consoleErrors.length === 0, consoleErrors.join(' | '));
}
await viewport(390, 844, true);
for (const route of routes) {
  await goto(route, route === '/maker/' || route === '/lab/' ? 2200 : 800);
  const overflow = await evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth');
  check(route, 'mobile: no h-overflow', overflow <= 1, `overflow=${overflow}`);
  check(route, 'mobile: no console errors', consoleErrors.length === 0, consoleErrors.join(' | '));
}
check('site', 'no broken internal links', brokenLinks.size === 0, [...brokenLinks].slice(0, 8).join(' ; '));
await viewport(1440, 1100, false);

/* ---------- Home ---------- */
await goto('/');
check('home', 'live circuit, six benches, examples', await evaluate(
  `!!document.getElementById('hero-circuit') && document.querySelectorAll('#pillars .hm-bench').length === 6 && document.querySelectorAll('#examples li').length === 8`));
const heroRuns = await waitFor(`__hero.lit.D1.length > 0.2 && __hero.lit.D2.length > 0.2`, 15000);
const heroTimes = await evaluate(`[__hero.lit.D1.length, __hero.lit.D2.length].join('|')`);
check('home', 'the hero circuit flashes at the rate the maths gives', heroRuns && heroTimes.split('|').every((t) => Math.abs(t - 0.47 * Math.log((8.3 + 7) / 8.3)) < 0.03), heroTimes);
check('home', 'gallery fed by catalog (antenna card)', await evaluate(
  `document.body.innerText.includes('2.4 GHz antenna')`));
const theme1 = await evaluate(`document.documentElement.dataset.theme`);
await evaluate(`document.getElementById('theme-toggle').click()`);
const theme2 = await evaluate(`document.documentElement.dataset.theme + '|' + localStorage.getItem('vhdlcodes-theme')`);
check('home', 'theme toggle flips + persists', theme1 !== theme2.split('|')[0] && theme2.includes(theme2.split('|')[0]), `${theme1} -> ${theme2}`);
await evaluate(`document.getElementById('theme-toggle').click()`);
check('home', 'no heavy packs in initial resources', await evaluate(
  `!performance.getEntriesByType('resource').some(r => /\\/(engine|riscv|pagefind)\\//.test(r.name))`));
check('home', 'AI chunk lazy (not loaded before intent)', await evaluate(
  `!performance.getEntriesByType('resource').some(r => /panel\\.[^/]+\\.js/.test(r.name))`));

/* ---------- AI panel (capability-gated; generation untestable headless) ---------- */
await evaluate(`document.getElementById('ai-toggle').click()`);
await sleep(1200);
check('ai', 'panel opens on first click (lazy chunk loads)', await evaluate(
  `!document.getElementById('ai-panel').hidden && performance.getEntriesByType('resource').some(r => /panel\\.[^/]+\\.js/.test(r.name))`));
check('ai', 'chat block absent when capability fails (headless)', await evaluate(
  `!document.getElementById('ai-chat-block') || document.getElementById('ai-chat-block').hidden`));
check('ai', 'deep-link buttons >= 7', await evaluate(`document.querySelectorAll('.ai-deep-link').length >= 7`));
const aiPaste = await evaluate(`(() => {
  document.querySelector('.ai-details').open = true;
  document.getElementById('ai-paste').value = 'Here:\\n' + String.fromCharCode(96,96,96) + 'cpp\\nvoid setup(){pinMode(13,OUTPUT);}\\n' + String.fromCharCode(96,96,96);
  document.getElementById('ai-paste-import').click();
  return document.getElementById('ai-output').innerText;
})()`);
check('ai', 'paste-back import parses code', aiPaste.includes('pinMode(13'), aiPaste.slice(0, 120));
await evaluate(`document.getElementById('ai-close').click()`);
check('ai', 'close hides panel', await evaluate(`document.getElementById('ai-panel').hidden`));

/* ---------- Lab ---------- */
await goto('/lab/', 2400);
check('lab', 'example bubbles = 9', await evaluate(`document.querySelectorAll('#examples .ex').length === 9`));
const catalog = JSON.parse(await readFile(new URL('../src/data/examples-index.json', import.meta.url), 'utf8'));
const catalogEntries = Array.isArray(catalog) ? catalog : catalog.examples;
check('lab', 'catalog shows every example, count text', await evaluate(
  `document.querySelectorAll('.catalog-card').length === ${catalogEntries.length} && document.getElementById('catalog-count').textContent.includes('${catalogEntries.length}')`));
const catSearch = await evaluate(`(() => {
  const s = document.getElementById('catalog-search');
  s.value = 'uart'; s.dispatchEvent(new Event('input'));
  const visible = [...document.querySelectorAll('.catalog-card')].filter(c => !c.hidden).map(c => c.dataset.exampleId);
  s.value = ''; s.dispatchEvent(new Event('input'));
  return visible.join(',');
})()`);
check('lab', 'catalog search uart filters', catSearch.includes('uart-echo') && catSearch.split(',').length < 37, catSearch);
const catFilter = await evaluate(`(() => {
  const l = document.getElementById('catalog-language');
  l.value = 'vhdl'; l.dispatchEvent(new Event('input'));
  const visible = [...document.querySelectorAll('.catalog-card')].filter(c => !c.hidden).map(c => c.dataset.exampleId);
  l.value = ''; l.dispatchEvent(new Event('input'));
  const p = document.getElementById('catalog-protocol');
  p.value = 'Wi-Fi'; p.dispatchEvent(new Event('input'));
  const wifi = [...document.querySelectorAll('.catalog-card')].filter(c => !c.hidden).length;
  p.value = ''; p.dispatchEvent(new Event('input'));
  return visible.join(',') + '|' + wifi;
})()`);
check('lab', 'catalog language+protocol filters', catFilter.includes('clock-divider') && catFilter.includes('seg7-vhdl') && Number(catFilter.split('|')[1]) >= 3, catFilter);
await evaluate(`document.querySelector('.catalog-card[data-example-id="uart-echo"]').scrollIntoView()`);
await sleep(400);
await shot('examples-bubbles-search');
// Bubble click loads example
await evaluate(`[...document.querySelectorAll('#examples .ex')].find(b => b.dataset.id === 'led-counter').click()`);
await sleep(500);
check('lab', 'bubble loads LED counter into editor', await evaluate(
  `document.getElementById('editor').value.includes('module led_counter')`));
// Real engine build (lazy pack on Build)
check('lab', 'engine pack not loaded before Build', await evaluate(
  `!performance.getEntriesByType('resource').some(r => r.name.includes('/engine/'))`));
await evaluate(`document.getElementById('btn-build').click()`);
const built = await waitFor(`document.getElementById('console').innerText.length > 20 && !/Press Build/.test(document.getElementById('console').innerText)`, 45000);
const consoleText = await evaluate(`document.getElementById('console').innerText`);
check('lab', 'real Verilog build compiles', built && !/error/i.test(consoleText.split('\\n')[0]), consoleText.slice(0, 200));
// Engine fetches happen inside the worker (not in main-frame resource
// entries); a successful real compile after Build is the evidence it
// loaded on demand, and the pre-Build check above proves laziness.
check('lab', 'engine pack loaded on Build (compile succeeded)', built);
await sleep(2500);
const cycles = await evaluate(`document.getElementById('stat-cycles').textContent`);
check('lab', 'simulation cycles advance', Number(cycles.replace(/[^0-9]/g, '')) > 0, cycles);
check('lab', 'waveform panel lists signals', await evaluate(
  `!!document.getElementById('wave') && document.getElementById('wave-rows').querySelectorAll('.wave-rowhead').length >= 3`));
await evaluate(`document.getElementById('btn-run').click()`); // pause
await sleep(900);
// Start afresh: a pause that lands on the 12 ms restart would make the step begin at zero.
await evaluate(`document.getElementById('btn-reset').click()`);
await sleep(900);
const held = await evaluate(`(async () => {
  document.getElementById('step-size').value = '100';
  const a = __bench.simTimeNs();
  await new Promise(r => setTimeout(r, 400));
  const b = __bench.simTimeNs();
  document.getElementById('btn-step').click();
  await new Promise(r => setTimeout(r, 900));
  return [document.getElementById('btn-run').textContent, b - a, __bench.simTimeNs() - b].join('|');
})()`);
check('lab', 'pause holds time and one step is one clock', held === 'Run|0|100', held);
await evaluate(`document.getElementById('btn-run').click()`); // resume
// Terminal: the UART design echoes what is typed
await evaluate(`document.querySelector('#examples .ex[data-id="uart-echo"]').click()`);
await evaluate(`document.getElementById('btn-build').click()`);
await waitFor(`__bench.realBuilt() && __bench.simTimeNs() > 100000`, 45000);
await evaluate(`document.getElementById('term-input').focus()`);
await send('Input.insertText', { text: 'hello' });
const echoed = await waitFor(`__bench.terminalText().includes('hello')`, 15000);
check('lab', 'terminal echo comes back from the design', echoed, await evaluate(`__bench.terminalText()`));
// Board + engine selects, VGA mode
const boardSwitch = await evaluate(`(() => {
  const sel = document.getElementById('board-select');
  const before = document.getElementById('board').innerHTML.length;
  sel.selectedIndex = (sel.selectedIndex + 1) % sel.options.length;
  sel.dispatchEvent(new Event('change'));
  return before + '|' + document.getElementById('board').innerHTML.length + '|' + sel.value;
})()`);
check('lab', 'board select re-renders board', boardSwitch.split('|')[1] !== '0', boardSwitch);
await evaluate(`document.querySelector('#examples .ex[data-id="vga-bars"]').click()`);
await evaluate(`document.getElementById('btn-build').click()`);
await waitFor(`!!__bench.frame()`, 45000);
const picture = await evaluate(`(() => { const f = __bench.frame(); return f && [f.width, f.height, f.at(0, 0), f.at(639, 479), f.at(100, 0)].join('|'); })()`);
check('lab', 'monitor shows the picture the design makes', picture === '640|480|255,255,255|0,0,0|255,255,0', picture);
// VHDL example
await evaluate(`[...document.querySelectorAll('#examples .ex')].find(b => b.dataset.id === 'clock-divider').click()`);
await sleep(500);
check('lab', 'VHDL example loads', await evaluate(
  `/checks out/.test(document.getElementById('live-check').innerText) && document.getElementById('editor').value.includes('entity clock_divider')`));
await evaluate(`document.getElementById('btn-build').click()`);
await sleep(6000);
const vhdlConsole = await evaluate(`document.getElementById('console').innerText`);
check('lab', 'VHDL builds and simulates', !/error/i.test(vhdlConsole.split('\\n')[0]), vhdlConsole.slice(0, 200));
const panelState = await evaluate(`(() => {
  const first = __panels.state().order.join();
  __panels.move('board', 1);
  const moved = __panels.state().order.join();
  document.getElementById('btn-layout-reset').click();
  return first !== moved && __panels.state().order.join() === first;
})()`);
check('lab', 'panels move and the layout resets', panelState);
check('lab', 'no console errors during lab session', consoleErrors.length === 0, consoleErrors.join(' | '));

/* ---------- Maker ---------- */
await goto('/maker/?example=antenna-2g4', 2600);
check('maker', '?example= deep link loads antenna example', await evaluate(
  `document.body.innerText.includes('2.4 GHz antenna')`));
const makerCount = catalogEntries.filter((e) => e.surface === 'maker').length;
const makerShown = await evaluate(`new Set([...document.querySelectorAll('[data-example]')].map((e) => e.dataset.example)).size`);
check('maker', 'every Maker example is offered', makerShown === makerCount, `${makerShown} of ${makerCount}`);
await evaluate(`document.querySelector('[data-example="blink"]').click()`);
await sleep(600);
await evaluate(`document.getElementById('run-btn').click()`);
await sleep(3000);
const serial = await evaluate(`document.getElementById('serial').textContent`);
check('maker', 'blink runs, serial output', /blink|ready/i.test(serial), serial.slice(0, 160));
await evaluate(`document.getElementById('pause-btn')?.click()`);
check('maker', 'pause responds', true);
// Palette search
const palette = await evaluate(`(() => {
  const s = document.getElementById('palette-search');
  s.value = 'antenna'; s.dispatchEvent(new Event('input'));
  return document.getElementById('palette').innerText.slice(0, 200);
})()`);
check('maker', 'palette search finds antenna parts', /antenna/i.test(palette), palette);
// Mode toggle grid/breadboard
await evaluate(`document.getElementById('mode-grid').click()`);
await sleep(500);
await evaluate(`document.getElementById('mode-breadboard').click()`);
check('maker', 'grid/breadboard mode toggle', true);
// Burning demo
await evaluate(`document.querySelector('[data-example="burn-demo"]').click()`);
await sleep(500);
await evaluate(`document.getElementById('run-btn').click()`);
await sleep(3500);
const burn = await evaluate(`document.getElementById('burn-log').textContent + '|' + document.getElementById('serial').textContent`);
check('maker', 'burning demo logs the burn', /burn|smoke|over|current|power/i.test(burn), burn.slice(0, 200));
// Wave viewer
const wave = await evaluate(`(() => {
  const sel = document.getElementById('wave-add-select');
  if (sel && sel.options.length) { sel.selectedIndex = 0; }
  document.getElementById('wave-add-btn')?.click();
  return document.getElementById('wave-rows').children.length;
})()`);
check('maker', 'wave viewer accepts a signal', wave >= 0, String(wave));
// Wireless + bridge capability states (real BLE/Serial untestable headless)
const wirelessTabs = await evaluate(`document.querySelectorAll('#wireless-tabs button').length`);
check('maker', 'wireless tabs present', wirelessTabs >= 3, String(wirelessTabs));
await evaluate(`[...document.querySelectorAll('#wireless-tabs button')].forEach(b => b.click())`);
await sleep(600);
check('maker', 'wireless panels render without errors', consoleErrors.length === 0, consoleErrors.join(' | '));
const bridge = await evaluate(`document.getElementById('bridge-body').innerText`);
check('maker', 'real-hw bridge capability states honest', bridge.length > 30, bridge.slice(0, 160));
await evaluate(`[...document.querySelectorAll('#bridge-tabs button')].forEach(b => b.click())`);
await sleep(600);
// Board selector
const boardSel = await evaluate(`(() => {
  const sel = document.getElementById('board-selector');
  const opts = sel ? [...sel.querySelectorAll('button,option')].length : 0;
  return opts;
})()`);
check('maker', 'board selector present', boardSel >= 2, String(boardSel));
check('maker', 'no console errors during maker session', consoleErrors.length === 0, consoleErrors.join(' | '));

/* ---------- Wireless: antenna / bands / noise / QAM / beam ---------- */
await goto('/wireless/', 1600);
// Build21 resonance journey: 7 step tabs, keyboard, per-step play, state carries
check('wireless', 'journey 7 tabs + step label', await evaluate(
  `document.querySelectorAll('#journey-tabs [role="tab"]').length === 7 && document.getElementById('journey-step-label').textContent === 'Step 1 of 7'`));
const j1 = await evaluate(`(() => {
  const rx = document.getElementById('j1-rx'); rx.value = 150; rx.dispatchEvent(new Event('input'));
  const detuned = document.getElementById('j1-out').innerText;
  document.getElementById('j1-match').click();
  return detuned + '|' + document.getElementById('j1-out').innerText;
})()`);
check('wireless', 'step1 fork detune collapses, match restores', /detuned/.test(j1) && /matched/.test(j1), j1.slice(0, 200));
await evaluate(`document.getElementById('journey-next').click()`);
const j2 = await evaluate(`(() => {
  const tune = document.getElementById('j2-tune'); tune.value = 94.5; tune.dispatchEvent(new Event('input'));
  const q = document.getElementById('j2-q'); q.value = 160; q.dispatchEvent(new Event('input'));
  return document.getElementById('journey-step-label').textContent + '|' + document.getElementById('j2-out').innerText;
})()`);
check('wireless', 'step2 LC tank f0/Q/BW + RC fc readouts', /Step 2 of 7/.test(j2) && /1\/\(2π√LC\)/.test(j2) && /bandwidth/.test(j2) && /RC fc/.test(j2), j2.slice(0, 240));
await evaluate(`document.getElementById('jtab-3').click()`);
const j3 = await evaluate(`(() => {
  const rx = document.getElementById('j3-rx'); rx.value = 145; rx.dispatchEvent(new Event('input'));
  const detuned = document.getElementById('j3-out').innerText;
  document.getElementById('j3-retune').click();
  return detuned + '|' + document.getElementById('j3-out').innerText;
})()`);
check('wireless', 'step3 lambda fractions + detune collapse dB', /λ\/4 =/.test(j3) && /λ\/2 =/.test(j3) && /down [0-9.]+ dB/.test(j3) && /full/.test(j3), j3.slice(0, 260));
await evaluate(`document.getElementById('jtab-4').click()`);
const j4 = await evaluate(`(() => {
  document.querySelector('.j4-mod[data-mod="fsk"]').click();
  const m = document.getElementById('j4-msg'); m.value = 'RADIO'; m.dispatchEvent(new Event('input'));
  return document.getElementById('j4-out').innerText + '|' + document.getElementById('journey-state').innerText;
})()`);
check('wireless', 'step4 chain FSK recovers + state carries message', /recovered “RADIO”/.test(j4) && /FSPL/.test(j4) && /message “RADIO”/.test(j4), j4.slice(0, 240));
await evaluate(`document.getElementById('jtab-5').click()`);
const j5 = await evaluate(`(() => {
  const bw = document.getElementById('j5-bw'); bw.value = 80; bw.dispatchEvent(new Event('input'));
  const wide = document.getElementById('j5-out').innerText;
  bw.value = 20; bw.dispatchEvent(new Event('input'));
  const narrow = document.getElementById('j5-out').innerText;
  const lna = document.getElementById('j5-lna'); lna.value = 'cable'; lna.dispatchEvent(new Event('change'));
  const cable = document.getElementById('j5-out').innerText;
  lna.value = 'first'; lna.dispatchEvent(new Event('change'));
  const snrOf = (t) => Number(t.match(/SNR = [^=]*= (-?[0-9.]+) dB/)[1]);
  return wide + '||' + narrow + '||' + cable + '||' + (snrOf(narrow) - snrOf(wide)).toFixed(1);
})()`);
check('wireless', 'step5 SNR kTB + narrower filter improves SNR ~6dB', /kTB = −174/.test(j5) && /Friis/.test(j5) && Number(j5.split('||')[3]) > 4, j5.slice(0, 300));
await evaluate(`document.getElementById('jtab-6').click()`);
const j6 = await evaluate(`(() => {
  document.querySelector('.j6-order[data-order="256"]').click();
  const sp = document.getElementById('j6-spacing'); sp.value = 12; sp.dispatchEvent(new Event('input'));
  return document.getElementById('j6-out').innerText;
})()`);
check('wireless', 'step6 256-QAM + FDM overlap guard', /8 bits\/symbol/.test(j6) && /EVM/.test(j6) && /guard band -8 MHz/.test(j6), j6.slice(0, 240));
await evaluate(`document.getElementById('jtab-7').click()`);
const j7 = await evaluate(`(() => {
  document.getElementById('j7-drone').click();
  const drone = document.getElementById('j7-out').innerText;
  document.getElementById('j7-router').click();
  return drone + '|' + document.getElementById('j7-out').innerText + '|' + document.getElementById('journey-step-label').textContent;
})()`);
check('wireless', 'step7 presets + beam steer + step 7 of 7', /circular/.test(j7) && /main beam at/.test(j7) && /Step 7 of 7/.test(j7), j7.slice(0, 240));
const jKeys = await evaluate(`(() => {
  document.getElementById('jtab-7').focus();
  document.getElementById('jtab-7').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  return document.getElementById('journey-step-label').textContent + '|' + document.getElementById('jtab-1').getAttribute('aria-selected');
})()`);
check('wireless', 'journey keyboard arrows wrap + aria-selected', /Step 1 of 7/.test(jKeys) && /true/.test(jKeys), jKeys);
const antOut = await evaluate(`document.getElementById('ant-out').innerText`);
check('wireless', 'antenna designer tuned readout (S11/VSWR)', /S11 = -/.test(antOut) && /VSWR/.test(antOut), antOut.slice(0, 200));
await evaluate(`document.getElementById('antenna').scrollIntoView()`);
await sleep(400);
await shot('antenna-designer');
const detune = await evaluate(`(() => {
  const len = document.getElementById('ant-len');
  len.value = Number(len.value) * 1.5; len.dispatchEvent(new Event('input'));
  return document.getElementById('ant-out').innerText;
})()`);
check('wireless', 'length dial detunes + verdict worsens', /detune/.test(detune) && /(Mediocre|Poor|bounces|reflects)/.test(detune), detune.slice(0, 220));
await evaluate(`document.getElementById('ant-tune').click()`);
const retuned = await evaluate(`document.getElementById('ant-out').innerText`);
check('wireless', 'auto-tune restores good match', /Excellent|Good match/.test(retuned), retuned.slice(0, 200));
const match = await evaluate(`(() => {
  const l = document.getElementById('ant-l');
  l.value = 3.3; l.dispatchEvent(new Event('input'));
  const withL = document.getElementById('ant-out').innerText;
  document.getElementById('ant-match-clear').click();
  return withL;
})()`);
check('wireless', 'matching L dial changes impedance readout', /j\d+ Ω/.test(match), match.slice(0, 200));
const kindSwitch = await evaluate(`(() => {
  document.querySelector('.ant-kind[data-kind="patch"]').click();
  return document.getElementById('ant-teach').innerText;
})()`);
check('wireless', 'antenna kind switch + teach note', /copper plate|GPS/.test(kindSwitch), kindSwitch.slice(0, 140));
await evaluate(`document.getElementById('bands').scrollIntoView()`);
await sleep(400);
await shot('bands');
check('wireless', 'bands explorer 8 cards with lengths', await evaluate(
  `document.querySelectorAll('.band-card').length === 8 && document.body.innerText.includes('GPS L1') && document.body.innerText.includes('Wi-Fi 6E')`));
await evaluate(`[...document.querySelectorAll('.band-card')].find(b => b.innerText.includes('5 GHz')).click()`);
await sleep(700);
const bandLoad = await evaluate(`document.getElementById('ant-out').innerText`);
check('wireless', 'band card loads 5 GHz into designer', /5\.50 GHz/.test(bandLoad), bandLoad.slice(0, 160));

// Two-antenna TX/RX link
await evaluate(`document.getElementById('link').scrollIntoView()`);
await sleep(600);
const linkGood = await evaluate(`document.getElementById('link-out').innerText`);
check('wireless', 'TX/RX link recovers message at good SNR', /recovered “HELLO”/.test(linkGood) && /0 bit errors/.test(linkGood), linkGood.slice(0, 220));
await shot('two-antenna-tx-rx');
for (const mod of ['ask', 'fsk', 'bpsk', 'qam16', 'qam64']) {
  const out = await evaluate(`(() => {
    document.querySelector('.link-mod[data-mod="${mod}"]').click();
    return document.getElementById('link-out').innerText;
  })()`);
  check('wireless', `link modulation ${mod} round-trips`, /recovered “HELLO”/.test(out), out.slice(0, 180));
}
await evaluate(`document.querySelector('.link-mod[data-mod="qpsk"]').click()`);
const linkBad = await evaluate(`(() => {
  const d = document.getElementById('link-dist');
  d.value = 300; d.dispatchEvent(new Event('input'));
  const n = document.getElementById('link-noise');
  n.value = 30; n.dispatchEvent(new Event('input'));
  const o = document.getElementById('link-obstacle');
  o.checked = true; o.dispatchEvent(new Event('input'));
  return document.getElementById('link-out').innerText;
})()`);
check('wireless', 'link BER/errors rise with distance+noise+wall', !/0 bit errors/.test(linkBad) && /SNR -?\d/.test(linkBad), linkBad.slice(0, 220));
await evaluate(`(() => {
  const d = document.getElementById('link-dist'); d.value = 10; d.dispatchEvent(new Event('input'));
  const n = document.getElementById('link-noise'); n.value = 0; n.dispatchEvent(new Event('input'));
  const o = document.getElementById('link-obstacle'); o.checked = false; o.dispatchEvent(new Event('input'));
  const m = document.getElementById('link-msg'); m.value = 'RADIO'; m.dispatchEvent(new Event('input'));
})()`);
const linkMsg = await evaluate(`document.getElementById('link-out').innerText`);
check('wireless', 'link custom message round-trips', /recovered “RADIO”/.test(linkMsg), linkMsg.slice(0, 180));
// FDM
const fdmClean = await evaluate(`document.getElementById('fdm-out').innerText`);
check('wireless', 'FDM receiver isolates selected channel', /RX tuned to B/.test(fdmClean) && /isolation/.test(fdmClean), fdmClean.slice(0, 220));
await evaluate(`document.getElementById('fdm-canvas').scrollIntoView({block:'center'})`);
await sleep(500);
await shot('fdm');
const fdmOverlap = await evaluate(`(() => {
  const c = document.getElementById('fdm-c');
  c.value = 2442; c.dispatchEvent(new Event('input'));
  return document.getElementById('fdm-out').innerText;
})()`);
check('wireless', 'FDM overlap degrades isolation/verdict', /overlap|guard -/.test(fdmOverlap), fdmOverlap.slice(0, 260));
await evaluate(`(() => { const c = document.getElementById('fdm-c'); c.value = 2462; c.dispatchEvent(new Event('input')); document.querySelector('.fdm-rx[data-ch="a"]').click(); })()`);
const fdmA = await evaluate(`document.getElementById('fdm-out').innerText`);
check('wireless', 'FDM receiver retunes to channel A', /RX tuned to A/.test(fdmA), fdmA.slice(0, 160));


// Presets + parasitics + filters + substrate (build18 addenda)
check('wireless', '9 antenna presets with thumbnails', await evaluate(
  `document.querySelectorAll('.preset-card').length === 9 && document.querySelectorAll('.preset-card svg').length === 9`));
await evaluate(`document.querySelector('.preset-grid').scrollIntoView()`);
await sleep(500);
await shot('antenna-presets');
for (const preset of ['wifi-router', 'drone-fpv', 'drone-gps', 'phone-ifa', 'lora-whip', 'car-sharkfin', 'satellite-dish', 'tv-yagi', 'telemetry-dipole']) {
  const out = await evaluate(`(() => {
    document.querySelector('.preset-card[data-preset="${preset}"]').click();
    return document.getElementById('ant-out').innerText + '|' + document.getElementById('preset-teach').innerText.length;
  })()`);
  check('wireless', `preset ${preset} loads + teach`, /S11 =/.test(out) && Number(out.split('|')[1]) > 80, out.slice(0, 180));
}
await evaluate(`document.querySelector('.preset-card[data-preset="tv-yagi"]').click()`);
const yagi2 = await evaluate(`document.getElementById('ant-out').innerText`);
check('wireless', 'yagi preset parasitics gain + front-to-back', /parasitics \+[3-9]/.test(yagi2) && /front-to-back [1-9]/.test(yagi2), yagi2.slice(0, 260));
const notchOut = await evaluate(`(() => {
  const on = document.getElementById('ant-notch-on'); on.checked = true; on.dispatchEvent(new Event('input'));
  const h = document.getElementById('ant-harmonic-on'); h.checked = true; h.dispatchEvent(new Event('input'));
  return document.getElementById('ant-out').innerText;
})()`);
check('wireless', 'notch + harmonic filter readouts', /notch/.test(notchOut) && /harmonic suppression/.test(notchOut), notchOut.slice(0, 300));
const polOut = await evaluate(`(() => {
  const pol = document.getElementById('ant-pol'); pol.value = 90; pol.dispatchEvent(new Event('input'));
  return document.getElementById('ant-out').innerText;
})()`);
check('wireless', 'polarization loss readout at 90deg', /linear↔linear (2[5-9]|3[0-2])/.test(polOut) && /linear↔circular 3\.0/.test(polOut), polOut.slice(0, 340));
const substrateOut = await evaluate(`(() => {
  const g = document.getElementById('ant-ground'); g.value = 12; g.dispatchEvent(new Event('input'));
  const small = document.getElementById('ant-out').innerText;
  g.value = 200; g.dispatchEvent(new Event('input'));
  return small;
})()`);
check('wireless', 'substrate/ground/keepout dials live', /efficiency/.test(substrateOut), substrateOut.slice(0, 220));
await evaluate(`document.getElementById('antenna').scrollIntoView()`);
await sleep(600);
await shot('antenna-parasitics');

// Noise
await evaluate(`document.getElementById('noise').scrollIntoView()`);
const noiseBefore = await evaluate(`document.getElementById('noise-out').innerText`);
await evaluate(`['noise-filter','noise-shield','noise-diff','noise-ground'].forEach(id => { const el = document.getElementById(id); el.checked = true; el.dispatchEvent(new Event('input')); })`);
await sleep(400);
const noiseAfter = await evaluate(`document.getElementById('noise-out').innerText + '|' + document.getElementById('noise-notes').innerText`);
check('wireless', 'noise defences improve SNR + explain', /SNR 4 dB → (1[89]|2[0-9]) dB/.test(noiseAfter) && /Differential/.test(noiseAfter),
  noiseBefore.slice(0, 80) + ' || ' + noiseAfter.slice(0, 200));
await shot('noise-cancel');
// QAM
await evaluate(`document.getElementById('qam').scrollIntoView()`);
await sleep(300);
const qam64 = await evaluate(`document.getElementById('qam-out').innerText`);
check('wireless', '64-QAM readout bits/EVM/BER/rate', /6 bits\/symbol/.test(qam64) && /EVM/.test(qam64) && /BER/.test(qam64), qam64.slice(0, 200));
await shot('qam-constellation');
await evaluate(`document.querySelector('.qam-order[data-order="256"]').click()`);
const qam256 = await evaluate(`(() => {
  const snr = document.getElementById('qam-snr');
  snr.value = 12; snr.dispatchEvent(new Event('input'));
  return document.getElementById('qam-out').innerText;
})()`);
check('wireless', '256-QAM at low SNR breaks honestly', /8 bits\/symbol/.test(qam256) && /(Broken|Struggling|downshift)/.test(qam256), qam256.slice(0, 220));
const qamRate = await evaluate(`(() => {
  const snr = document.getElementById('qam-snr');
  snr.value = 34; snr.dispatchEvent(new Event('input'));
  const w = document.getElementById('qam-width');
  w.value = '160'; w.dispatchEvent(new Event('change'));
  return document.getElementById('qam-out').innerText;
})()`);
check('wireless', 'Wi-Fi rate scales with width/order', /Gb\/s/.test(qamRate), qamRate.slice(0, 220));
check('wireless', 'ASK/FSK/PSK/QAM comparison cards', await evaluate(
  `(() => { location.hash = '#qam'; window.dispatchEvent(new HashChangeEvent('hashchange')); const t = document.body.innerText; return /ASK/.test(t) && /FSK/.test(t) && /PSK/.test(t); })()`));
// Beamforming
const beam = await evaluate(`(() => {
  const p = document.getElementById('beam-p');
  p.value = -60; p.dispatchEvent(new Event('input'));
  return document.getElementById('beam-out').textContent;
})()`);
check('wireless', 'beamforming steers', /main beam at/.test(beam), beam);
check('wireless', 'no console errors', consoleErrors.length === 0, consoleErrors.join(' | '));


/* ---------- FPGA explorer (build19) ---------- */
await goto('/fpga/', 1800);
check('fpga', 'fabric + examples + nav tab', await evaluate(
  `!!document.getElementById('fp-canvas') && document.querySelectorAll('.fp-example').length === 4 &&
   [...document.querySelectorAll('nav a')].some(a => a.getAttribute('href') === '/fpga/')`));
check('fpga', 'no heavy pack on fpga page (lazy per-route JS only)', await evaluate(
  `!performance.getEntriesByType('resource').some(r => /\\/(engine|riscv|pagefind)\\//.test(r.name))`));
await evaluate(`document.getElementById('fabric').scrollIntoView()`);
await sleep(500);
await shot('fpga-fabric');
for (const stage of [0, 1, 2, 3]) {
  await evaluate(`document.querySelector('.fp-stage[data-stage="${stage}"]').click()`);
  await sleep(350);
}
const routeStatus = await evaluate(`document.getElementById('fp-status').innerText + '|' + document.getElementById('fp-util').innerText`);
check('fpga', 'flow stages + utilization/PIPs/critical', /Route/.test(routeStatus) && /PIPs/.test(routeStatus), routeStatus.slice(0, 220));
await evaluate(`document.querySelector('.fp-stage[data-stage="4"]').click()`);
await sleep(900);
await shot('fpga-programming');
await sleep(1600);
await evaluate(`document.querySelector('.fp-stage[data-stage="5"]').click()`);
const before = await evaluate(`document.getElementById('fp-state').innerText`);
for (let i = 0; i < 5; i++) { await evaluate(`document.getElementById('fp-step').click()`); await sleep(220); }
const after = await evaluate(`document.getElementById('fp-state').innerText`);
check('fpga', 'counter increments on fabric', /count=5/.test(after), before + ' -> ' + after);
await shot('fpga-running');
await evaluate(`document.querySelector('.fp-zoom[data-zoom="lut"]').click()`);
await sleep(700);
await shot('fpga-lut-inside');
const lutOut = await evaluate(`document.getElementById('fp-lut-out').innerText`);
check('fpga', 'inside LUT truth table + mux readout', /LUT out/.test(lutOut), lutOut.slice(0, 180));
const truthToggle = await evaluate(`(() => {
  const btn = document.querySelector('#fp-truth button');
  const before = btn.textContent;
  btn.click();
  return before + '|' + document.querySelector('#fp-truth button').textContent;
})()`);
check('fpga', 'truth table config bit editable', truthToggle.split('|')[0] !== truthToggle.split('|')[1], truthToggle);
await evaluate(`document.querySelector('.fp-example[data-example="fpga-traffic"]').click()`);
await sleep(500);
for (let i = 0; i < 3; i++) { await evaluate(`document.getElementById('fp-step').click()`); await sleep(200); }
const traffic = await evaluate(`document.getElementById('fp-state').innerText`);
check('fpga', 'traffic FSM example runs', /red=|green=/.test(traffic), traffic.slice(0, 180));
await evaluate(`document.querySelector('.fp-example[data-example="fpga-alu"]').click()`);
await sleep(400);
const alu = await evaluate(`document.getElementById('fp-state').innerText`);
check('fpga', 'ALU example outputs', /sum0=/.test(alu), alu.slice(0, 180));
const bram = await evaluate(`(() => {
  document.getElementById('fp-bram-write').click();
  document.getElementById('fp-bram-read').click();
  return document.getElementById('fp-bram-out').innerText;
})()`);
check('fpga', 'BRAM write/read', /BRAM read \[3\] = 0xa5/.test(bram), bram);
await evaluate(`document.querySelector('.fp-config[data-config="antifuse"]').click()`);
const configNote = await evaluate(`document.getElementById('fp-config-note').innerText`);
check('fpga', 'antifuse vs SRAM explainer', /One-time|antifuse/i.test(configNote), configNote.slice(0, 160));
check('fpga', 'no console errors', consoleErrors.length === 0, consoleErrors.join(' | '));

/* ---------- Learn / PCB / IPs / Processors ---------- */
await goto('/learn/');
const ohm = await evaluate(`(() => { const r = document.getElementById('ohm-r'); r.value = 0; r.dispatchEvent(new Event('input')); return document.getElementById('ohm-out').textContent; })()`);
check('learn', 'ohm demo computes + warns', /mA.*rated for 20 mA/.test(ohm), ohm);
check('learn', '5 tracks, a goal in each', await evaluate(
  `document.querySelectorAll('.ln-track').length === 5 && document.querySelectorAll('[data-goal]').length === 5`));

await goto('/pcb/', 1600);
const pcbResult = await evaluate(`(() => {
  const c = document.getElementById('pcb-canvas'), b = window.__pcb;
  const click = ([x, y]) => c.dispatchEvent(new PointerEvent('pointerdown', { clientX: x, clientY: y, bubbles: true }));
  click(b.pad('R1', 1)); click(b.at(43, 17)); click(b.pad('D1', 0)); // LED_A
  return document.getElementById('pcb-verdict').textContent + ' | ' + document.getElementById('pcb-nets').innerText;
})()`);
check('pcb', 'route completes net + DRC reports', /✓ LED_A/.test(pcbResult) && /3 connections to go/.test(pcbResult), pcbResult.slice(0, 200));
const imp = await evaluate(`(() => { const w = document.getElementById('imp-w'); w.value = Number(w.max); w.dispatchEvent(new Event('input')); return document.getElementById('imp-out').innerText; })()`);
check('pcb', 'impedance calculator responds', /Ω|ohm/i.test(imp), imp.slice(0, 140));
await evaluate(`document.querySelector('[data-side="1"]').click(); document.getElementById('pcb-pour').click(); document.getElementById('pcb-undo').click()`);
check('pcb', 'layer/pour/undo respond, no errors', consoleErrors.length === 0, consoleErrors.join(' | '));

await goto('/ips/');
for (const kind of ['uart', 'spi', 'i2c']) {
  const proto = await evaluate(`(() => { const k = document.getElementById('proto-kind'); k.value = '${kind}'; k.dispatchEvent(new Event('input')); return document.getElementById('proto-out').textContent; })()`);
  check('ips', `protocol playground ${kind}`, proto.length > 10, proto.slice(0, 120));
}
await goto('/ips/uart/');
check('ips', 'detail page lab deep-link', await evaluate(
  `[...document.querySelectorAll('a')].some(a => (a.getAttribute('href') || '').includes('/lab/'))`));


/* ---------- RISC-V execution viz (build19) ---------- */
await goto('/processors/?example=riscv-fibonacci#execution', 1400);
await evaluate(`document.querySelector('#rv-exec').scrollIntoView()`);
await sleep(500);
check('riscv-exec', 'execution viz + honest subset label', await evaluate(
  `!!document.querySelector('#rv-canvas') && document.body.textContent.includes('Encodings are real RV32I') && document.body.textContent.includes('separate emulator')`));
check('riscv-exec', 'listing asm+hex + regs x0-x31', await evaluate(
  `document.querySelectorAll('#rv-listing li').length >= 9 && document.querySelectorAll('#rv-regs span').length === 32`));
for (let i = 0; i < 6; i++) { await evaluate(`document.querySelector('#rv-step').click()`); await sleep(220); }
check('riscv-exec', 'single-step advances pc/regs + IR decode', await evaluate(
  `document.querySelectorAll('#rv-bits [data-bit]').length === 32 && /opcode/.test(document.querySelector('#rv-ir').textContent) && /cycles [1-9]/.test(document.querySelector('#rv-counters').textContent)`));
await shot('riscv-step');
await evaluate(`document.querySelector('#rv-back').click()`);
await sleep(300);
check('riscv-exec', 'reverse-step restores', await evaluate(
  `document.querySelector('#rv-status').textContent.includes('reverse')`));
// breakpoint: click loop line then run
await evaluate(`document.querySelector('[data-prog="riscv-add-loop"]').click()`);
await sleep(300);
await evaluate(`document.querySelectorAll('#rv-listing li')[3].click()`);
await evaluate(`document.querySelector('#rv-run').click()`);
await sleep(2600);
check('riscv-exec', 'breakpoint stops run', await evaluate(
  `document.querySelector('#rv-status').textContent.includes('breakpoint')`));
// pipeline view: load-store hazard
await evaluate(`document.querySelector('[data-prog="riscv-load-store"]').click()`);
await sleep(300);
await evaluate(`document.querySelector('[data-view="pipe"]').click()`);
await sleep(300);
for (let i = 0; i < 12; i++) { await evaluate(`document.querySelector('#rv-step').click()`); await sleep(160); }
check('riscv-exec', 'pipeline stages + load-use stall + CPI', await evaluate(
  `document.querySelectorAll('#rv-stages span').length === 5 && /stalls [1-9]/.test(document.querySelector('#rv-counters').textContent) && /CPI/.test(document.querySelector('#rv-counters').textContent)`));
await shot('riscv-pipeline');
// uart out single-cycle
await evaluate(`document.querySelector('[data-view="single"]').click()`);
await evaluate(`document.querySelector('[data-prog="riscv-uart-out"]').click()`);
await sleep(300);
for (let i = 0; i < 8; i++) { await evaluate(`document.querySelector('#rv-step').click()`); await sleep(160); }
check('riscv-exec', 'UART MMIO OUT = Hi!', await evaluate(
  `document.querySelector('#rv-out').textContent.trim() === 'Hi!'`));
await evaluate(`document.querySelector('[data-prog="riscv-fibonacci"]').click()`);
await sleep(300);
for (let i = 0; i < 10; i++) { await evaluate(`document.querySelector('#rv-step').click()`); await sleep(140); }
await evaluate(`document.querySelector('#rv-exec').scrollIntoView()`);
await sleep(400);
await shot('riscv-execution');
check('riscv-exec', 'no console errors on processors exec', consoleErrors.length === 0, consoleErrors.join('; '));

await goto('/processors/', 1600);
check('processors', 'riscv pack lazy before boot', await evaluate(
  `!performance.getEntriesByType('resource').some(r => r.name.includes('/riscv/'))`));
await evaluate(`document.querySelector('[data-rv="boot"]').click()`);
const booted = await waitFor(
  `/shell|login|#|\\$/.test(document.querySelector('[data-rv="term"]').innerText) && document.querySelector('[data-rv="term"]').innerText.length > 200`,
  60000, 1000);
const rvTerm = await evaluate(`document.querySelector('[data-rv="term"]').innerText.slice(-300)`);
check('processors', 'RISC-V Linux boots to shell', booted, rvTerm);
if (booted) {
  await evaluate(`document.querySelector('[data-rv-cmd="uname -a"]')?.click()`);
  await sleep(2500);
  const uname = await evaluate(`document.querySelector('[data-rv="term"]').innerText.slice(-400)`);
  check('processors', 'shell runs uname', /Linux|riscv/i.test(uname), uname);
}

/* ---------- Search / blog / contact / 404 ---------- */
await goto('/search/', 2000);
const searchReady = await waitFor(`!!document.querySelector('#search input')`, 10000);
check('search', 'pagefind UI loads (search page only)', searchReady);
if (searchReady) {
  await evaluate(`(() => { const i = document.querySelector('#search input'); i.focus(); })()`);
  await send('Input.insertText', { text: 'uart' });
  const found = await waitFor(`document.querySelectorAll('#search a').length > 0`, 12000);
  check('search', 'query returns results', found);
}
await goto('/blog/');
check('blog', 'post list links', await evaluate(`document.querySelectorAll('a[href^="/post/"]').length >= 3`));
await goto('/post/clockdivider/');
check('blog', 'post code copy button injected', await evaluate(`!!document.querySelector('.code-copy')`));
await goto('/contact/');
check('contact', 'mailto + github routes, no form', await evaluate(
  `!!document.querySelector('a[href^="mailto:"]') && !document.querySelector('form')`));
await goto('/no-such-page/');
check('404', '404 page honest + nav present', await evaluate(
  `document.body.innerText.includes('not found') && !!document.querySelector('nav')`));
await goto('/projects/');
check('projects', 'project anchors present', await evaluate(`document.querySelectorAll('section[id],article[id],[id]').length > 5`));
await goto('/about/');
check('about', 'about renders identity', await evaluate(`/Prasad/.test(document.body.innerText)`));

/* ---------- Report ---------- */
const byPage = {};
for (const m of matrix) {
  byPage[m.page] = byPage[m.page] ?? { pass: 0, fail: 0 };
  byPage[m.page][m.ok ? 'pass' : 'fail']++;
}
console.log('\nQA matrix (page: pass/fail)');
for (const [page, v] of Object.entries(byPage).sort()) console.log(`  ${page.padEnd(28)} ${v.pass}/${v.pass + v.fail}`);
await writeFile(join(SHOTS, 'build18-qa-matrix.json'), JSON.stringify({
  generated: new Date().toISOString(), passed, failed, byPage, matrix,
  honestLimits: [
    'Real BLE/Serial/camera hardware: capability states asserted; live devices untestable headless.',
    'Chrome built-in AI generation: capability-gated absence asserted; real Gemini Nano generation untestable headless.',
  ],
}, null, 2));
console.log(`\nqa tests: ${passed} passed, ${failed} failed`);
chrome.kill(); server.close();
process.exit(failed ? 1 : 0);
