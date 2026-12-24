/** The five live lessons on /learn/, their goals, and what the reader has finished. */
import { mountMini } from '../circuit/mini';
import { addPart, connect, emptyDoc, formatSI, type Doc } from '../circuit/model';
import { encode } from '../circuit/store';
import { Controller } from '../maker/controller';
import { trackOhms, trackRise } from '../pcb/board';
import { qamPoints, qamSymbolErrorRate, type QamOrder } from '../wireless/rf';
import { TRACKS } from '../data/lessons';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const slider = (id: string) => $<HTMLInputElement>(id);
const INK = { bg: '#0e1215', line: '#2a3439', text: '#cfd8db', muted: '#a3b0b6', teal: '#2de0c4', amber: '#ffc24d', red: '#ff5d4d' };
const SANS = '"IBM Plex Sans Variable","IBM Plex Sans",system-ui,sans-serif';
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- finished lessons ---------- */
const KEY = 'vhdlcodes.learn.v1';
let done = new Set<string>();
try { const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]'); if (Array.isArray(raw)) done = new Set(raw.filter((x): x is string => typeof x === 'string')); } catch { /* storage is off or damaged: start empty */ }
function showDone() {
  for (const t of TRACKS) {
    const ids = [t.live.id, ...t.lessons.map((l) => l.id)], n = ids.filter((id) => done.has(id)).length;
    document.querySelector(`[data-count="${t.id}"]`)!.textContent = n ? `${n} of ${ids.length} done` : `${ids.length} lessons`;
  }
  document.querySelectorAll<HTMLInputElement>('[data-lesson]').forEach((box) => { box.checked = done.has(box.dataset.lesson!); });
}
function mark(id: string, on: boolean) {
  if (done.has(id) === on) return;
  if (on) done.add(id); else done.delete(id);
  try { localStorage.setItem(KEY, JSON.stringify([...done])); } catch { /* the page still works without storage */ }
  showDone();
}
document.querySelectorAll<HTMLInputElement>('[data-lesson]').forEach((box) => box.addEventListener('change', () => mark(box.dataset.lesson!, box.checked)));
showDone();

/** Goals start counting once the reader has touched the lesson. */
const touched = new Set<string>();
for (const t of TRACKS) $(t.live.id).addEventListener('input', () => touched.add(t.live.id));
$('live-qam').addEventListener('click', () => touched.add('live-qam'));
function goal(id: string, met: boolean) {
  const p = document.querySelector<HTMLElement>(`[data-goal="${id}"]`)!;
  const ok = met && touched.has(id);
  if (p.classList.contains('met') === ok) return;
  p.classList.toggle('met', ok); p.querySelector('b')!.textContent = ok ? 'Done' : 'Goal';
  if (ok) mark(id, true);
}

/* ---------- canvases ---------- */
/** Keeps a canvas sharp and calls `draw` about sixty times a second while it is on screen. */
function stage(canvas: HTMLCanvasElement, draw: (c: CanvasRenderingContext2D, w: number, h: number, dt: number) => void) {
  const c = canvas.getContext('2d')!;
  let seen = false, last = 0;
  const paint = (dt: number) => {
    const r = canvas.getBoundingClientRect(), dpr = Math.min(3, devicePixelRatio || 1), w = Math.round(r.width * dpr), h = Math.round(r.height * dpr);
    if (!w || !h) return;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.fillStyle = INK.bg; c.fillRect(0, 0, r.width, r.height);
    draw(c, r.width, r.height, dt);
  };
  const frame = (now: number) => { const dt = Math.min(0.05, (now - last) / 1000 || 0.016); last = now; if (seen && !document.hidden) paint(dt); requestAnimationFrame(frame); };
  new IntersectionObserver((e) => { seen = e[0].isIntersecting; }).observe(canvas);
  requestAnimationFrame(frame);
}

/* ---------- 1. LED ---------- */
const E24 = [10, 11, 12, 13, 15, 16, 18, 20, 22, 24, 27, 30, 33, 36, 39, 43, 47, 51, 56, 62, 68, 75, 82, 91];
/** Resistors you can buy, 47 Ω to 10 kΩ. */
const OHMS = [1, 10, 100, 1000].flatMap((m) => E24.map((e) => e * m)).filter((r) => r >= 47 && r <= 10000);
{
  const doc = emptyDoc(); doc.name = 'Feed an LED';
  addPart(doc, 'vdc', 0, 4, 0, false, { v: 9 }); addPart(doc, 'resistor', 8, 0, 0, false, { r: 470 }); addPart(doc, 'led', 15, 4, 1); addPart(doc, 'ground', 7, 8);
  connect(doc, 'V1.0', 'R1.0'); connect(doc, 'R1.1', 'D1.0'); connect(doc, 'D1.1', 'V1.1'); connect(doc, 'V1.1', 'GND1.0');
  const r = slider('ohm-r'); r.max = String(OHMS.length - 1); r.value = String(OHMS.indexOf(470));
  const mini = mountMini($<HTMLCanvasElement>('led-canvas'), doc, { labels: ['V1', 'R1'], margin: Math.min(64, innerWidth * 0.1) });
  const update = () => {
    const v = slider('ohm-v').valueAsNumber, ohms = OHMS[r.valueAsNumber];
    mini.set('V1', 'v', v); mini.set('R1', 'r', ohms); mini.settle();
    $('ohm-v-read').textContent = `${v.toFixed(1)} V`; $('ohm-r-read').textContent = formatSI(ohms, 'Ω');
    const amps = mini.engine.currents('D1')[0], vr = amps * ohms, ma = amps * 1000;
    $('ohm-out').textContent = ma < 0.05 ? 'Almost nothing flows. The battery cannot push past the LED.'
      : `${vr.toFixed(2)} V across ${formatSI(ohms, 'Ω')} makes ${ma.toFixed(1)} mA.${ma > 20.5 ? ' Most small LEDs are rated for 20 mA, so this one would not last.' : ''}`;
    goal('live-led', Math.abs(v - 5) < 0.05 && ma > 9.5 && ma < 10.5);
  };
  slider('ohm-v').addEventListener('input', update); r.addEventListener('input', update); update();
  carry('live-led', doc); if (calm) mini.playing = false;
}

/* ---------- 2. sketch ---------- */
{
  const code = $<HTMLTextAreaElement>('blink-code'), original = code.value, SPAN = 4000;
  const board: Controller = new Controller('uno', { serial: (s) => { printed = (printed + s).slice(-400); }, pinVoltage: (p) => { const s = board.pins.get(p); return s ? s.level * 5 : 0; }, servo: () => {}, tone: () => {} });
  let printed = '', problem: string | null = null, wait = 0;
  type Step = { t: number; v: number };
  let lanes = new Map<string, Step[]>();
  let rises: number[] = [];
  const level = (pin: string) => { const s = board.pins.get(pin)!; return s.mode === 'pwm' ? s.duty : s.average ?? s.level; };
  const start = async () => { printed = ''; lanes = new Map(); rises = []; problem = await board.run(code.value); say(); };
  const say = () => {
    const period = rises.length > 2 ? (rises.at(-1)! - rises.at(-3)!) / 2 : 0;
    const out = $('blink-out'), note = problem ?? board.error;
    out.classList.toggle('bad', !!note);
    const text = note ?? ((period ? `Pin 13 flashes ${(1000 / period).toFixed(2)} times a second.` : 'Pin 13 has not flashed yet.') + (printed ? ` Printed: ${printed.trim().split('\n').at(-1)}` : ''));
    if (out.textContent !== text) out.textContent = text;
    goal('live-blink', !note && period > 495 && period < 505);
  };
  code.addEventListener('input', () => { clearTimeout(wait); wait = window.setTimeout(() => void start(), 500); });
  $('blink-reset').addEventListener('click', () => { code.value = original; void start(); });
  stage($<HTMLCanvasElement>('blink-canvas'), (c, w, h, dt) => {
    for (let left = dt * 1000; left > 0 && board.running; left -= 2) {
      board.advance(Math.min(2, left));
      for (const [name, s] of board.pins) {
        if (s.mode !== 'output' && s.mode !== 'pwm') continue;
        const v = level(name), lane = lanes.get(name) ?? []; if (!lanes.has(name)) lanes.set(name, lane);
        const before = lane.at(-1);
        if (before?.v === v) continue;
        if (name === 'D13' && v > 0.5 && before && before.v <= 0.5) rises = [...rises.slice(-4), board.nowMs];
        lane.push({ t: board.nowMs, v }); while (lane.length > 2 && lane[1].t < board.nowMs - SPAN) lane.shift();
      }
    }
    if (rises.length && board.nowMs - rises.at(-1)! > SPAN) rises = [];
    say();
    const names = [...lanes.keys()].sort((a, b) => Number(b.slice(1)) - Number(a.slice(1))).slice(0, 5), rows = Math.max(1, names.length), row = Math.min(96, (h - 24) / rows), top = (h - row * rows) / 2;
    c.textBaseline = 'middle'; c.font = `500 14px ${SANS}`;
    if (!names.length) { c.fillStyle = INK.muted; c.textAlign = 'center'; c.fillText(problem ? 'Waiting for a sketch that compiles' : 'No output pins yet', w / 2, h / 2); return; }
    names.forEach((name, i) => {
      const y = top + row * (i + 0.5), amp = Math.min(20, row * 0.28), v = level(name), x0 = 118, x1 = w - 20, r = Math.min(13, row * 0.24);
      if (v > 0.01) { const g = c.createRadialGradient(34, y, 0, 34, y, r * 2.4); g.addColorStop(0, `rgba(255,75,62,${0.5 * v})`); g.addColorStop(1, 'rgba(255,75,62,0)'); c.fillStyle = g; c.fillRect(34 - r * 2.4, y - r * 2.4, r * 4.8, r * 4.8); }
      c.fillStyle = `rgb(${Math.round(62 + 193 * v)},${Math.round(28 + 47 * v)},${Math.round(28 + 34 * v)})`; c.beginPath(); c.arc(34, y, r, 0, 7); c.fill();
      c.fillStyle = INK.text; c.textAlign = 'left'; c.fillText(`Pin ${name.slice(1)}`, 60, y);
      const px = (t: number) => x1 - ((board.nowMs - t) / SPAN) * (x1 - x0), py = (q: number) => y + amp - 2 * amp * q;
      c.save(); c.beginPath(); c.rect(x0, y - row / 2, x1 - x0, row); c.clip();
      c.strokeStyle = INK.line; c.lineWidth = 1; c.beginPath(); c.moveTo(x0, py(0) + 0.5); c.lineTo(x1, py(0) + 0.5); c.stroke();
      c.strokeStyle = INK.teal; c.lineWidth = 2; c.lineJoin = 'round'; c.beginPath();
      const lane = lanes.get(name)!;
      lane.forEach((s, k) => { if (k) { c.lineTo(px(s.t), py(lane[k - 1].v)); c.lineTo(px(s.t), py(s.v)); } else c.moveTo(px(s.t), py(s.v)); });
      c.lineTo(x1, py(v)); c.stroke(); c.restore();
    });
  });
  void start();
}

/* ---------- 3. track ---------- */
{
  let phase = 0;
  const read = () => ({ w: slider('track-w').valueAsNumber, i: slider('track-i').valueAsNumber });
  const update = () => {
    const { w, i } = read(), rise = trackRise(i, w), ohms = trackOhms(100, w), lost = i * ohms;
    $('track-w-read').textContent = `${w.toFixed(2)} mm`; $('track-i-read').textContent = `${i.toFixed(1)} A`;
    $('track-out').textContent = `${rise > 100 ? 'More than 100 °C warmer than the air. The board would scorch.' : `${rise.toFixed(rise < 20 ? 1 : 0)} °C warmer than the air.`} The track loses ${lost < 1 ? `${Math.round(lost * 1000)} mV` : `${lost.toFixed(2)} V`} on the way.`;
    goal('live-track', Math.abs(i - 3) < 0.01 && rise < 10 && w <= 1.42);
  };
  slider('track-w').addEventListener('input', update); slider('track-i').addEventListener('input', update); update();
  stage($<HTMLCanvasElement>('track-canvas'), (c, w, h, dt) => {
    const { w: mm, i } = read(), rise = trackRise(i, mm), hot = Math.min(1, rise / 100);
    // The picture magnifies the width; the length is only a schematic run.
    const m = 28, x0 = m, x1 = w - m, y0 = 34, y1 = h - 34, scale = Math.min(26, (y1 - y0) / 6.5), t = mm * scale, mid = (y0 + y1) / 2, ax = x0 + 58, bx = x1 - 72, dip = Math.min(84, h * 0.17);
    c.fillStyle = '#0f3d33'; c.beginPath(); c.roundRect(x0, y0, x1 - x0, y1 - y0, 10); c.fill();
    c.fillStyle = INK.bg; for (const x of [x0 + 18, x1 - 18]) for (const y of [y0 + 18, y1 - 18]) { c.beginPath(); c.arc(x, y, 6, 0, 7); c.fill(); }
    c.strokeStyle = 'rgba(232,241,238,.55)'; c.lineWidth = 1.5; for (const [x, y] of [[ax, mid - dip], [bx, mid + dip]]) { c.beginPath(); c.roundRect(x - 26, y - 26, 52, 52, 4); c.stroke(); }
    const path = new Path2D(); path.moveTo(ax, mid - dip); path.lineTo(ax + (bx - ax) * 0.34, mid - dip); path.lineTo(ax + (bx - ax) * 0.34 + 2 * dip, mid + dip); path.lineTo(bx, mid + dip);
    c.lineJoin = 'round'; c.lineCap = 'round';
    if (hot > 0.04) { c.save(); c.strokeStyle = `rgba(255,80,50,${0.55 * hot})`; c.shadowColor = `rgba(255,80,50,${hot})`; c.shadowBlur = 34 * hot; c.lineWidth = t + 4; c.stroke(path); c.restore(); }
    const mix = (a: number, b: number) => Math.round(a + (b - a) * hot);
    c.strokeStyle = `rgb(${mix(205, 255)},${mix(140, 84)},${mix(74, 52)})`; c.lineWidth = Math.max(1.5, t); c.stroke(path);
    if (!calm) phase = (phase + dt * i * 34) % 26;
    c.save(); c.strokeStyle = '#ffe9a8'; c.lineWidth = Math.min(5, Math.max(2, t * 0.5)); c.setLineDash([0.1, 26]); c.lineDashOffset = -phase; c.stroke(path); c.restore();
    for (const [x, y, name] of [[ax, mid - dip, 'Supply'], [bx, mid + dip, 'Motor']] as const) {
      c.fillStyle = '#d9a441'; c.beginPath(); c.arc(x, y, 15, 0, 7); c.fill(); c.fillStyle = INK.bg; c.beginPath(); c.arc(x, y, 7, 0, 7); c.fill();
      c.fillStyle = '#e8f1ee'; c.font = `500 14px ${SANS}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(name, x, y + (name === 'Supply' ? -42 : 42) - (t > 54 ? Math.sign(mid - y) * (t / 2 - 27) : 0));
    }
    // A caliper across the first run shows the width.
    const cx = ax + (bx - ax) * 0.2, cy = mid - dip, half = Math.max(0.75, t / 2);
    c.strokeStyle = c.fillStyle = '#e8f1ee'; c.lineWidth = 1.2; c.beginPath();
    for (const d of [-1, 1]) { c.moveTo(cx, cy + d * (half + 26)); c.lineTo(cx, cy + d * (half + 4)); c.moveTo(cx - 4, cy + d * (half + 10)); c.lineTo(cx, cy + d * (half + 4)); c.lineTo(cx + 4, cy + d * (half + 10)); }
    c.stroke(); c.textAlign = 'right'; c.fillText(`${mm.toFixed(2)} mm`, cx - 10, cy + half + 20);
  });
}

/* ---------- 4. constellation ---------- */
{
  type Dot = { x: number; y: number; bad: boolean; age: number };
  let order: QamOrder = 16, dots: Dot[] = [], sent = 0, wrong = 0, owed = 0;
  const gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
  const metres = () => slider('qam-d').valueAsNumber, snr = () => 40 - 20 * Math.log10(metres());
  const nearest = (v: number, side: number, step: number) => Math.max(0, Math.min(side - 1, Math.round(v / step + (side - 1) / 2)));
  const reset = () => {
    dots = []; sent = wrong = 0; $('qam-d-read').textContent = `${metres().toFixed(1)} m`;
    document.querySelectorAll<HTMLElement>('#live-qam [data-order]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.order) === order)));
    say(); goal('live-qam', order === 64 && metres() >= 7.4 && qamSymbolErrorRate(order, snr()) < 0.01);
  };
  const share = (p: number) => p < 1e-6 ? 'fewer than 1 in a million' : p > 0.1 ? `${Math.round(p * 100)} in 100` : `1 in ${Math.round(1 / p).toLocaleString('en')}`;
  const say = () => { $('qam-out').textContent = `${Math.log2(order)} bits per symbol. Expected errors: ${share(qamSymbolErrorRate(order, snr()))}. Counted: ${wrong.toLocaleString('en')} of ${sent.toLocaleString('en')}.`; };
  document.querySelectorAll<HTMLElement>('#live-qam [data-order]').forEach((b) => b.addEventListener('click', () => { touched.add('live-qam'); order = Number(b.dataset.order) as QamOrder; reset(); }));
  slider('qam-d').addEventListener('input', reset); reset();
  let told = 0;
  stage($<HTMLCanvasElement>('qam-canvas'), (c, w, h, dt) => {
    const pts = qamPoints(order), side = Math.sqrt(order), step = Math.sqrt(6 / (order - 1)), sigma = Math.sqrt(0.5 * 10 ** (-snr() / 10));
    for (owed += dt * 700; owed >= 1; owed--) {
      const p = pts[Math.floor(Math.random() * pts.length)], x = p.i + sigma * gauss(), y = p.q + sigma * gauss();
      const bad = nearest(x, side, step) !== nearest(p.i, side, step) || nearest(y, side, step) !== nearest(p.q, side, step);
      sent++; if (bad) wrong++; dots.push({ x, y, bad, age: 0 });
    }
    const s = Math.min(w, h) / 2 / 1.5, X = (v: number) => w / 2 + v * s, Y = (v: number) => h / 2 - v * s, edge = (side / 2) * step;
    c.strokeStyle = INK.line; c.lineWidth = 1; c.beginPath();
    for (let k = 0; k <= side; k++) { const q = (k - side / 2) * step; c.moveTo(X(q), Y(edge)); c.lineTo(X(q), Y(-edge)); c.moveTo(X(-edge), Y(q)); c.lineTo(X(edge), Y(q)); }
    c.stroke();
    for (const bad of [false, true]) { c.fillStyle = bad ? INK.red : INK.teal; for (const d of dots) if (d.bad === bad) { c.globalAlpha = 0.8 * (1 - d.age / 2.2); c.beginPath(); c.arc(X(d.x), Y(d.y), bad ? 2.6 : 1.8, 0, 7); c.fill(); } }
    c.globalAlpha = 1; c.fillStyle = '#f3f6f7'; const r = order > 64 ? 1.4 : 2.4; for (const p of pts) { c.beginPath(); c.arc(X(p.i), Y(p.q), r, 0, 7); c.fill(); }
    for (const d of dots) d.age += dt; dots = dots.filter((d) => d.age < 2.2);
    if ((told += dt) > 0.25) { told = 0; say(); }
  });
}

/* ---------- 5. divider ---------- */
{
  const doc = emptyDoc(), N = 3; doc.name = 'Slow a clock down'; doc.speed = 1; doc.autoSpeed = false;
  addPart(doc, 'vsquare', 0, 5, 0, false, { v: 5, freq: 4 }); addPart(doc, 'ground', 0, 10);
  connect(doc, 'V1.1', 'GND1.0');
  for (let k = 1; k <= N; k++) {
    const x = 8 + (k - 1) * 9;
    addPart(doc, 'dff', x, 4); addPart(doc, 'resistor', x + 5, 0, 3, false, { r: 390 }); addPart(doc, 'led', x + 5, -5, 3, false, { color: k === N ? 0 : 2 }); addPart(doc, 'ground', x + 5, -8, 2);
    connect(doc, k === 1 ? 'V1.0' : `U${k - 1}.3`, `U${k}.1`); connect(doc, `U${k}.3`, `U${k}.0`);
    connect(doc, `U${k}.2`, `R${k}.0`); connect(doc, `R${k}.1`, `D${k}.0`); connect(doc, `D${k}.1`, `GND${k + 1}.0`);
  }
  let was = true, rises: number[] = [];
  const mini = mountMini($<HTMLCanvasElement>('divider-canvas'), doc, {
    labels: ['V1'],
    each: (e) => { const on = e.currents(`D${N}`)[0] > 0.002; if (on && !was) rises = [...rises.slice(-1), e.time]; was = on; },
  });
  const hz = () => slider('div-f').valueAsNumber;
  const say = () => {
    const measured = rises.length === 2 ? 1 / (rises[1] - rises[0]) : 0;
    $('div-out').textContent = `${hz()} Hz halves to ${hz() / 2}, then ${hz() / 4}, then ${hz() / 8} Hz.${measured ? ` Measured at the last light: ${measured.toFixed(2)} a second.` : ''}`;
    goal('live-divider', Math.abs(measured - 1) < 0.01);
  };
  slider('div-f').addEventListener('input', () => { mini.set('V1', 'freq', hz()); rises = []; $('div-f-read').textContent = `${hz()} Hz`; say(); });
  $('div-f-read').textContent = `${hz()} Hz`; say(); setInterval(say, 250);
  carry('live-divider', doc); if (calm) mini.playing = false;
}

/** The link to the grid takes the circuit along as the reader left it. */
function carry(id: string, doc: Doc) {
  const a = document.querySelector<HTMLAnchorElement>(`[data-carry="${id}"]`)!;
  const refresh = () => { void encode(doc).then((code) => { a.href = `/circuits/#c=${code}`; }).catch(() => { /* the plain example link stays */ }); };
  refresh(); $(id).addEventListener('change', refresh);
}

/* ---------- which track is on screen ---------- */
{
  const links = new Map(TRACKS.map((t) => [t.id, document.querySelector<HTMLAnchorElement>(`.ln-nav a[href="#${t.id}"]`)!]));
  const pick = () => {
    const now = TRACKS.filter((t) => $(t.id).getBoundingClientRect().top < innerHeight * 0.4).at(-1) ?? TRACKS[0];
    for (const [id, a] of links) if (id === now.id) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
  };
  addEventListener('scroll', pick, { passive: true }); pick();
}
