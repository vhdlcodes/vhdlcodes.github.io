/** The circuit grid: an editor whose circuit is always live. */
import { Engine, type Kind } from './engine.js';
import {
  PARTS, addPart, boxOf, connect, disconnect, emptyDoc, formatSI, joinTouching, netOf, parseSI, pinAt, pinRef, readDoc,
  removePart, specOf, splitRef, suggestSpeed, tidy, toDevices, transform, LEDS, type Doc, type ParamSpec, type Part, type Pt,
} from './model.js';
import { cut, pieceCurrents, route, type Layout, type Piece, type RoutedNet } from './router.js';
import { INK, SANS, TRACE, dotPaths, drawSymbol, innerText, voltageCss, type Live } from './draw.js';
import { EXAMPLES } from './examples.js';
import { History, drawScope, measure } from './scope.js';
import { makeKnob } from './knob.js';
import * as store from './store.js';

const $ = <T extends Element = HTMLElement>(s: string): T => document.querySelector(s) as unknown as T;
const h = (tag: string, cls = '', text = ''): HTMLElement => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
const U = 20; // pixels per grid square at 100%
const still = matchMedia('(prefers-reduced-motion: reduce)');

/* ---- state ---- */
let doc: Doc = emptyDoc();
let slot: string | null = null;
let layout: Layout = { nets: [] };
const engine = new Engine();
let playing = true, simTarget = 0, pace = 1;
let view = { x: 0, y: 0, z: 1 };
let size = { w: 0, h: 0 };
let picked = new Set<string>();
let wire: { net: RoutedNet; piece: Piece } | null = null;
let hot: Hit = null;
let undo: string[] = [], redo: string[] = [];
let param = 0;
let placing: { kind: Kind; at: Pt | null } | null = null;
let wiring: { from: string; to: Pt; moved: boolean } | null = null;
let box: { a: Pt; b: Pt } | null = null;
let waves = new History(1, 0), traces = new History(1, 0);
let scopePick = 0, scopeHover: number | null = null;
let vmax = 1; const peaks = new Map<string, number>(); const phases = new Map<string, number>();
let waveNext = 0, traceNext = 0;
const WAVE_S = 0.9, SCOPE_S = 4;

type Hit = { type: 'pin'; ref: string } | { type: 'part'; part: Part } | { type: 'wire'; net: RoutedNet; piece: Piece } | null;
const byId = (id: string): Part | undefined => doc.parts.find((p) => p.id === id);
const where = (ref: string): Pt => { const [id, k] = splitRef(ref); return pinAt(byId(id)!, k); };
const current = (ref: string): number => { const [id, k] = splitRef(ref); return engine.currents(id)[k] ?? 0; };
const say = (text: string): void => { const t = $('#ckt-toast'); t.textContent = text; t.classList.add('on'); clearTimeout(toastTimer); toastTimer = window.setTimeout(() => t.classList.remove('on'), 2600); };
let toastTimer = 0;

/* ---- document changes ---- */
function remember(): void { undo.push(JSON.stringify(doc)); if (undo.length > 100) undo.shift(); redo = []; }
function edit(change: () => void): void { remember(); change(); changed(); }
function changed(keep = true): void {
  engine.load(toDevices(doc), keep);
  if (!keep) simTarget = 0;
  relayout(); freshHistory(); keepSaved(); renderPanel(); renderBar();
}
let saveTimer = 0;
function keepSaved(): void {
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    if (!undo.length && !slot) return; // an untouched example is not yours yet
    slot ??= `c${Date.now().toString(36)}`;
    if (!store.save(slot, doc)) say('This browser is not letting the page save. Use Share to keep a copy.');
    if (tab === 'circuits') renderCircuits();
  }, 400);
}
function step(from: string[], to: string[]): void {
  const s = from.pop(); if (!s) return;
  to.push(JSON.stringify(doc)); doc = readDoc(JSON.parse(s))!; picked = new Set([...picked].filter(byId)); wire = null; changed();
}
function open(next: Doc, id: string | null): void {
  clearTimeout(saveTimer);
  doc = next; slot = id; undo = []; redo = []; picked.clear(); wire = null; param = 0; scopePick = 0; peaks.clear(); vmax = 1; playing = true;
  store.setCurrent(id); changed(false); fit();
  document.title = `${doc.name} · Circuit grid · vhdlcodes`;
}
const speed = (): number => (doc.autoSpeed ? suggestSpeed(doc) : doc.speed);
function freshHistory(): void {
  waves = new History(260, layout.nets.length);
  traces = new History(1800, doc.watch.length);
  // The first instants are the circuit finding its resting point, not a signal.
  waveNext = engine.time + (WAVE_S * speed()) / 240; traceNext = engine.time + (SCOPE_S * speed()) / 1700;
  $('#ckt').classList.toggle('has-scope', doc.watch.length > 0); renderMeasures(true);
}
function toggleWatch(type: 'v' | 'i', ref: string): void {
  const same = doc.watch.findIndex((t) => t.type === type && (t.ref === ref || (type === 'v' && netOf(doc, t.ref)?.includes(ref))));
  if (same < 0 && doc.watch.length >= 4) { say('The scope holds four traces. Remove one first.'); return; }
  edit(() => { if (same >= 0) doc.watch.splice(same, 1); else { doc.watch.push({ type, ref }); scopePick = doc.watch.length - 1; } });
}

/* ---- layout: wires, labels and readouts ---- */
interface Label { x: number; y: number; align: CanvasTextAlign; lines: { name: string; value: string }[]; rect: Rect }
type Rect = [number, number, number, number];
let labels = new Map<string, Label>();
let chips: (Pt | null)[] = [];
const hits = (a: Rect, b: Rect) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

function valueText(p: Part): string {
  const q = p.params;
  switch (p.kind) {
    case 'vdc': return formatSI(q.v, 'V'); case 'vsin': return `${formatSI(q.v, 'V')} ${formatSI(q.freq, 'Hz')}`;
    case 'vsquare': return formatSI(q.freq, 'Hz'); case 'idc': return formatSI(q.i, 'A');
    case 'resistor': case 'pot': return formatSI(q.r, 'Ω'); case 'capacitor': return formatSI(q.c, 'F'); case 'inductor': return formatSI(q.l, 'H');
    case 'transformer': return `1 : ${q.ratio}`; case 'zener': return formatSI(q.vz, 'V'); default: return '';
  }
}
function relayout(): void {
  layout = route(doc);
  if (wire) { const { piece } = wire; wire = null; for (const net of layout.nets) for (const p of net.pieces) if (String(p.pts) === String(piece.pts)) wire = { net, piece: p }; }
  labels = new Map(); const taken: Rect[] = [];
  const segs: Rect[] = [];
  for (const n of layout.nets) for (const p of n.pieces) for (let k = 1; k < p.pts.length; k++) { const a = p.pts[k - 1], b = p.pts[k]; segs.push([Math.min(a[0], b[0]) - 0.12, Math.min(a[1], b[1]) - 0.12, Math.max(a[0], b[0]) + 0.12, Math.max(a[1], b[1]) + 0.12]); }
  for (const p of doc.parts) {
    const b = boxOf(p); taken.push([b[0] - 0.1, b[1] - 0.1, b[2] + 0.1, b[3] + 0.1]);
    for (let k = 0; k < specOf(p.kind).pins.length; k++) { const [x, y] = pinAt(p, k); taken.push([Math.min(x, Math.max(b[0], Math.min(x, b[2]))) - 0.1, Math.min(y, Math.max(b[1], Math.min(y, b[3]))) - 0.1, Math.max(x, Math.max(b[0], Math.min(x, b[2]))) + 0.1, Math.max(y, Math.max(b[1], Math.min(y, b[3]))) + 0.1]); }
  }
  for (const p of doc.parts) {
    if (p.kind === 'ground') continue;
    const b = boxOf(p), value = valueText(p), pins = specOf(p.kind).pins.map((_, k) => pinAt(p, k));
    const wide = Math.max(p.id.length, value.length) * 0.34, line = (p.id.length + (value ? value.length + 1 : 0)) * 0.34, tall = value ? 0.75 : 0.4;
    const beside = (right: boolean): Label => { const x = right ? b[2] + 0.4 : b[0] - 0.4; return { x, y: p.y, align: right ? 'left' : 'right', lines: [{ name: p.id, value: '' }, ...(value ? [{ name: '', value }] : [])], rect: [right ? x : x - wide, p.y - tall, right ? x + wide : x, p.y + tall] }; };
    const over = (up: boolean, shift = 0): Label => { const gap = p.kind === 'inductor' ? 0.85 : 0.55, y = up ? b[1] - gap : b[3] + gap, x = p.x + shift; return { x, y, align: shift ? 'left' : 'center', lines: [{ name: p.id, value }], rect: shift ? [x, y - 0.4, x + line, y + 0.4] : [x - line / 2, y - 0.4, x + line / 2, y + 0.4] }; };
    const stacked = (up: boolean): Label => { const y = up ? b[1] - 1.05 : b[3] + 1.05; return { x: p.x, y, align: 'center', lines: [{ name: p.id, value: '' }, { name: '', value }], rect: [p.x - wide / 2, y - 0.75, p.x + wide / 2, y + 0.75] }; };
    const upright = pins.every(([x]) => x === p.x) || pins.every(([x, y]) => x < b[0] || y < b[1] || y > b[3]) && b[2] - b[0] < 3;
    const tries = upright ? [beside(true), beside(false), over(true, 0.5), over(false, 0.5)] : [over(true), over(false), ...(value ? [stacked(true), stacked(false)] : []), over(true, 0.5), over(false, 0.5), beside(true), beside(false)];
    let best = tries[0], score = Infinity;
    tries.forEach((l, k) => { const s = k * 0.5 + 4 * taken.filter((t) => hits(t, l.rect)).length + 3 * segs.filter((t) => hits(t, l.rect)).length; if (s < score) { score = s; best = l; } });
    labels.set(p.id, best); taken.push(best.rect);
  }
  chips = layout.nets.map((net) => {
    if (net.pins.some((r) => byId(splitRef(r)[0])?.kind === 'ground')) return null;
    let best: { c: Pt; s: number } | null = null;
    for (const p of net.pieces) p.pts.slice(1).forEach((b, k) => {
      const a = p.pts[k], flat = a[1] === b[1], len = Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
      for (const f of [0.5, 0.25, 0.75]) for (const side of [-1, 1]) {
        const x = a[0] + (b[0] - a[0]) * f, y = a[1] + (b[1] - a[1]) * f;
        const c: Pt = flat ? [x, y + side * 0.85] : [x - side * 1.6, y];
        const r: Rect = [c[0] - 1.25, c[1] - 0.6, c[0] + 1.25, c[1] + 0.6];
        const s = taken.filter((t) => hits(r, t)).length * 10 + segs.filter((t) => hits(r, t)).length * 6 - Math.min(len, 6) * 0.3 + Math.abs(f - 0.5) + (side > 0 ? 0.4 : 0);
        if (!best || s < best.s) best = { c, s };
      }
    });
    const found = best as { c: Pt; s: number } | null;
    if (!found || found.s > 5) return null;
    taken.push([found.c[0] - 1.25, found.c[1] - 0.6, found.c[0] + 1.25, found.c[1] + 0.6]);
    return found.c;
  });
}

/* ---- view ---- */
const canvas = $<HTMLCanvasElement>('#ckt-canvas'), c = canvas.getContext('2d')!;
const scopeCanvas = $<HTMLCanvasElement>('#ckt-scope-canvas'), sc = scopeCanvas.getContext('2d')!;
let dpr = 1;
const toScreen = ([x, y]: Pt): Pt => [x * U * view.z + view.x, y * U * view.z + view.y];
const toGrid = ([x, y]: Pt): Pt => [(x - view.x) / (U * view.z), (y - view.y) / (U * view.z)];
function resize(): void {
  dpr = Math.min(3, devicePixelRatio || 1);
  const old = size; const r = canvas.getBoundingClientRect(); size = { w: r.width, h: r.height };
  canvas.width = Math.round(size.w * dpr); canvas.height = Math.round(size.h * dpr);
  const s = scopeCanvas.getBoundingClientRect(); scopeCanvas.width = Math.round(s.width * dpr); scopeCanvas.height = Math.round(s.height * dpr);
  if (old.w && !userMoved) fit(); else if (old.w) { view.x += (size.w - old.w) / 2; view.y += (size.h - old.h) / 2; if (size.h < old.h && !inView()) fit(); }
}
const inView = (): boolean => doc.parts.every((p) => { const b = boxOf(p), [x0, y0] = toScreen([b[0], b[1]]), [x1, y1] = toScreen([b[2], b[3]]); return x0 > 0 && y0 > 0 && x1 < size.w && y1 < size.h; });
let userMoved = false;
function fit(): void {
  userMoved = false;
  if (!doc.parts.length) { view = { x: size.w / 2, y: size.h / 2, z: 1.2 }; return; }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (r: Rect) => { x0 = Math.min(x0, r[0]); y0 = Math.min(y0, r[1]); x1 = Math.max(x1, r[2]); y1 = Math.max(y1, r[3]); };
  for (const p of doc.parts) { add(boxOf(p)); specOf(p.kind).pins.forEach((_, k) => { const [x, y] = pinAt(p, k); add([x, y, x, y]); }); const l = labels.get(p.id); if (l) add(l.rect); }
  for (const n of layout.nets) for (const p of n.pieces) for (const [x, y] of p.pts) add([x, y, x, y]);
  const top = 44, foot = 68, side = 36;
  const z = Math.min(2, Math.max(0.35, Math.min((size.w - side * 2) / ((x1 - x0) * U), (size.h - top - foot) / ((y1 - y0) * U))));
  view = { z, x: size.w / 2 - ((x0 + x1) / 2) * U * z, y: top + (size.h - top - foot) / 2 - ((y0 + y1) / 2) * U * z };
}
function zoom(f: number, [x, y]: Pt = [size.w / 2, size.h / 2]): void {
  const z = Math.min(4, Math.max(0.25, view.z * f)), k = z / view.z;
  view = { z, x: x - (x - view.x) * k, y: y - (y - view.y) * k }; userMoved = true;
}

/* ---- drawing ---- */
function peak(key: string, now: number, floor: number): number { const p = Math.max(floor, now, (peaks.get(key) ?? 0) * 0.9985); peaks.set(key, p); return p; }
function dots(pts: Pt[], i: number, key: string, dt: number): void {
  const a = Math.abs(i); if (a < 5e-7) return;
  const strength = Math.min(1, Math.log10(1 + a / 2e-5) / 4);
  let ph = phases.get(key) ?? 0;
  if (playing && !still.matches) { ph = (((ph + Math.sign(i) * strength * 7 * dt) % 1) + 1) % 1; phases.set(key, ph); }
  let total = 0; for (let k = 1; k < pts.length; k++) total += Math.abs(pts[k][0] - pts[k - 1][0]) + Math.abs(pts[k][1] - pts[k - 1][1]);
  const s = U * view.z; c.fillStyle = INK.current; c.globalAlpha = 0.3 + 0.7 * strength; c.beginPath();
  for (let d = ph; d < total; d++) {
    let left = d;
    for (let k = 1; k < pts.length; k++) {
      const [ax, ay] = pts[k - 1], [bx, by] = pts[k], len = Math.abs(bx - ax) + Math.abs(by - ay);
      if (left <= len) { const [x, y] = toScreen([ax + ((bx - ax) * left) / len, ay + ((by - ay) * left) / len]); const r = s * (0.09 + 0.05 * strength); c.moveTo(x + r, y); c.arc(x, y, r, 0, 7); break; }
      left -= len;
    }
  }
  c.fill(); c.globalAlpha = 1;
}
function liveOf(p: Part): Live {
  const pins = specOf(p.kind).pins.map((_, k) => pinRef(p.id, k)); const i = Math.abs(engine.currents(p.id)[0] ?? 0); const inner = engine.inner(p.id);
  let level = 0;
  if (p.kind === 'capacitor') level = Math.abs(inner.v) / peak(p.id, Math.abs(inner.v), 0.05);
  if (p.kind === 'inductor') level = i / peak(p.id, i, 1e-6);
  if (p.kind === 'led') level = Math.min(1, Math.sqrt(Math.max(0, engine.currents(p.id)[0]) / 0.02));
  if (p.kind === 'lamp') level = Math.min(1, (i * i * p.params.r) / p.params.w);
  return { pin: (k) => voltageCss(voltageAt(pins[k]), vmax), level, sign: Math.sign(inner.v) || 1, q: inner.q };
}
const voltageAt = (ref: string): number => engine.voltage(netOf(doc, ref)?.[0] ?? ref);
function text(s: string, x: number, y: number, px: number, css: string, align: CanvasTextAlign = 'left', weight = 400): void {
  c.font = `${weight} ${px}px ${SANS}`; c.fillStyle = css; c.textAlign = align; c.textBaseline = 'middle'; c.fillText(s, x, y);
}
function drawPart(p: Part, dt: number): void {
  const s = U * view.z, [x, y] = toScreen([p.x, p.y]); const on = picked.has(p.id);
  if (on) { const b = boxOf(p), [ax, ay] = toScreen([b[0] - 0.35, b[1] - 0.35]), [bx, by] = toScreen([b[2] + 0.35, b[3] + 0.35]); c.beginPath(); c.roundRect(ax, ay, bx - ax, by - ay, s * 0.35); c.fillStyle = 'rgba(255,255,255,.055)'; c.fill(); }
  c.save(); c.translate(x, y); c.scale(s, s); c.rotate((p.rot * Math.PI) / 2); if (p.flip) c.scale(-1, 1);
  const hover = hot?.type === 'part' && hot.part === p;
  drawSymbol(c, p.kind, p.params, liveOf(p), on ? INK.select : hover ? '#e6edef' : INK.body); c.restore();
  if (view.z > 0.4) for (const t of innerText(p.kind)) {
    const [tx, ty] = toScreen(transform(p, t.at)); const turned = p.rot % 2 === 1;
    const side = turned ? 'center' : t.side === 'center' ? 'center' : (t.side === 'left') !== (p.flip !== (p.rot === 2)) ? 'left' : 'right';
    text(t.text, tx, ty, s * (t.text === '555' ? 0.85 : 0.52), t.text === '555' ? INK.body : INK.dim, side, t.text === '555' ? 600 : 500);
  }
  const amps = engine.currents(p.id);
  for (const d of dotPaths(p.kind)) {
    const a = transform(p, [d.path[0], d.path[1]]), b = transform(p, [d.path[2], d.path[3]]);
    dots([a, b], amps[d.pin] ?? 0, `${p.id}.${d.pin}`, dt);
  }
}
let lastFrame = 0;
function draw(dt: number): void {
  c.setTransform(dpr, 0, 0, dpr, 0, 0); c.fillStyle = INK.bg; c.fillRect(0, 0, size.w, size.h);
  const s = U * view.z;
  { // Dot lattice; every fourth point is larger.
    const [gx0, gy0] = toGrid([0, 0]), [gx1, gy1] = toGrid([size.w, size.h]); const r = Math.max(0.7, s * 0.045);
    for (const [step, css, k] of [[1, INK.dot, 1], [4, INK.dotBig, 1.5]] as [number, string, number][]) {
      if (s * step < 9) continue; c.fillStyle = css;
      for (let gx = Math.ceil(gx0 / step) * step; gx <= gx1; gx += step) for (let gy = Math.ceil(gy0 / step) * step; gy <= gy1; gy += step) { const [x, y] = toScreen([gx, gy]); c.fillRect(x - r * k, y - r * k, r * 2 * k, r * 2 * k); }
    }
  }
  const volts = layout.nets.map((n) => engine.voltage(n.name));
  vmax = Math.max(1, vmax * 0.997, ...volts.map(Math.abs));
  c.lineCap = 'round'; c.lineJoin = 'round';
  layout.nets.forEach((net, i) => {
    const watch = doc.watch.findIndex((t) => t.type === 'v' && net.pins.includes(t.ref));
    const lit = hot?.type === 'wire' && hot.net === net;
    for (const p of net.pieces) {
      const sel = wire?.piece === p; c.beginPath(); p.pts.forEach((q, k) => { const [x, y] = toScreen(q); if (k) c.lineTo(x, y); else c.moveTo(x, y); });
      if (watch >= 0) { c.strokeStyle = TRACE[watch] + '30'; c.lineWidth = s * 0.42; c.stroke(); }
      c.strokeStyle = sel ? INK.select : voltageCss(volts[i], vmax); c.lineWidth = Math.max(1, s * (sel || lit ? 0.15 : 0.1)); c.stroke();
    }
    c.fillStyle = voltageCss(volts[i], vmax); for (const d of net.dots) { const [x, y] = toScreen(d); c.beginPath(); c.arc(x, y, s * 0.17, 0, 7); c.fill(); }
  });
  for (const net of layout.nets) { const flow = pieceCurrents(net, current, where); net.pieces.forEach((p, k) => dots(p.pts, flow[k], `${net.name}:${p.pts[0]}:${p.pts[p.pts.length - 1]}`, dt)); }
  for (const p of doc.parts) drawPart(p, dt);
  if (view.z > 0.45) for (const [id, l] of labels) {
    const [x, y] = toScreen([l.x, l.y]); const px = s * 0.6; const weight = picked.has(id) ? 600 : 400;
    if (l.lines.length > 1) { text(l.lines[0].name, x, y - px * 0.62, px, INK.name, l.align, weight); text(l.lines[1].value, x, y + px * 0.62, px, INK.body, l.align, weight); }
    else {
      const { name, value } = l.lines[0]; c.font = `${weight} ${px}px ${SANS}`; const wn = c.measureText(value ? name + ' ' : name).width, wv = c.measureText(value).width;
      const left = l.align === 'left' ? x : l.align === 'right' ? x - wn - wv : x - (wn + wv) / 2; text(name, left, y, px, INK.name, 'left', weight); if (value) text(value, left + wn, y, px, INK.body, 'left', weight);
    }
  }
  if (view.z > 0.45) drawChips(volts, s);
  drawPins(s);
  if (wiring) { const [ax, ay] = toScreen(where(wiring.from)), [bx, by] = toScreen(wiring.to); c.setLineDash([s * 0.3, s * 0.3]); c.strokeStyle = '#fff'; c.lineWidth = Math.max(1.5, s * 0.1); c.beginPath(); c.moveTo(ax, ay); c.lineTo(bx, ay); c.lineTo(bx, by); c.stroke(); c.setLineDash([]); }
  if (box) { const [ax, ay] = toScreen(box.a), [bx, by] = toScreen(box.b); c.fillStyle = 'rgba(255,255,255,.05)'; c.strokeStyle = 'rgba(255,255,255,.4)'; c.lineWidth = 1; c.beginPath(); c.rect(ax, ay, bx - ax, by - ay); c.fill(); c.stroke(); }
  if (placing?.at) { const [x, y] = toScreen(placing.at); c.save(); c.globalAlpha = 0.75; c.translate(x, y); c.scale(s, s); if (tallFirst(placing.kind)) c.rotate(Math.PI / 2); drawSymbol(c, placing.kind, Object.fromEntries(specOf(placing.kind).params.map((q) => [q.key, q.def])), undefined, '#fff'); c.restore(); }
}
/** Live readout beside each net: a number when steady, a wave when not. */
function drawChips(volts: number[], s: number): void {
  const w = s * 2.1, ht = s * 0.95, span = WAVE_S * speed(), now = waves.last;
  layout.nets.forEach((net, i) => {
    const at = chips[i]; if (!at || !waves.n) return;
    const [x, y] = toScreen(at), [lo, hi] = waves.range(i, now - span); const watch = doc.watch.findIndex((t) => t.type === 'v' && net.pins.includes(t.ref));
    if (hi - lo < Math.max(vmax * 0.012, 2e-3)) { text(formatSI(Math.abs(volts[i]) < 5e-4 ? 0 : volts[i], 'V'), x, y, s * 0.6, watch >= 0 ? TRACE[watch] : voltageCss(volts[i], vmax * 0.6), 'center', 500); return; }
    const l = x - w / 2, t = y - ht / 2; c.fillStyle = 'rgba(10,13,15,.86)'; c.strokeStyle = '#27323a'; c.lineWidth = 1; c.beginPath(); c.roundRect(l, t, w, ht, s * 0.14); c.fill(); c.stroke();
    const css = watch >= 0 ? TRACE[watch] : '#9fb0b8', yOf = (v: number) => t + ht * (0.84 - (0.68 * (v - lo)) / (hi - lo)), xOf = (tm: number) => l + w * (0.95 - (0.9 * (now - tm)) / span);
    c.strokeStyle = css; c.lineWidth = Math.max(1, s * 0.075); c.beginPath();
    for (let k = 0; k < waves.n; k++) { const j = waves.back(k); if (waves.t[j] < now - span) break; c.lineTo(xOf(waves.t[j]), yOf(waves.data[i][j])); }
    c.stroke(); c.fillStyle = css; c.beginPath(); c.arc(xOf(now), yOf(volts[i]), s * 0.11, 0, 7); c.fill();
  });
}
function drawPins(s: number): void {
  const joined = new Set(doc.nets.flat());
  for (const p of doc.parts) specOf(p.kind).pins.forEach((_, k) => {
    const ref = pinRef(p.id, k), [x, y] = toScreen(pinAt(p, k)); const near = hot?.type === 'pin' && hot.ref === ref;
    if (near || (wiring && wiring.from !== ref)) { c.beginPath(); c.arc(x, y, s * (near ? 0.42 : 0.26), 0, 7); c.fillStyle = near ? 'rgba(255,255,255,.28)' : 'rgba(255,255,255,.1)'; c.fill(); }
    if (!joined.has(ref) || near) { c.beginPath(); c.arc(x, y, s * 0.16, 0, 7); c.fillStyle = INK.bg; c.fill(); c.strokeStyle = near ? '#fff' : INK.dim; c.lineWidth = Math.max(1, s * 0.08); c.stroke(); }
  });
}

/* ---- the loop ---- */
let panelNext = 0;
function sample(): void {
  const sp = speed(), t = engine.time;
  if (t >= waveNext) { waveNext = t + (WAVE_S * sp) / 240; waves.push(t, (k) => engine.voltage(layout.nets[k].name)); }
  if (doc.watch.length && t >= traceNext) { traceNext = t + (SCOPE_S * sp) / 1700; traces.push(t, (k) => { const w = doc.watch[k]; return w.type === 'v' ? voltageAt(w.ref) : engine.currents(w.ref)[0] ?? 0; }); }
}
function frame(now: number): void {
  const dt = Math.min(0.034, (now - lastFrame) / 1000 || 0.016); lastFrame = now;
  if (playing && doc.parts.length && !document.hidden) {
    const sp = speed(), want = dt * sp; simTarget = engine.time + want; const from = engine.time;
    if (waveNext > simTarget + sp) waveNext = traceNext = 0;
    const stop = performance.now() + 9;
    engine.advance(simTarget, sp / 60 / 30, sample, () => performance.now() > stop);
    pace += ((engine.time - from) / want - pace) * 0.08;
  }
  draw(dt);
  if (doc.watch.length && size.w) { sc.setTransform(dpr, 0, 0, dpr, 0, 0); drawScope(sc, scopeCanvas.width / dpr, scopeCanvas.height / dpr, traces, doc.watch.map((t) => ({ unit: t.type === 'v' ? 'V' : 'A', label: t.ref })), SCOPE_S * speed(), scopePick, scopeHover); }
  if (now > panelNext) { panelNext = now + 160; renderReadings(); renderMeasures(false); }
  requestAnimationFrame(frame);
}

/* ---- pointer ---- */
function hit(at: Pt, touch: boolean): Hit {
  const reach = Math.min(1.2, (touch ? 20 : 11) / (U * view.z)); let best: { ref: string; d: number } | null = null;
  for (const p of doc.parts) specOf(p.kind).pins.forEach((_, k) => { const [x, y] = pinAt(p, k); const d = Math.hypot(x - at[0], y - at[1]); if (d < Math.max(0.45, reach) && (!best || d < best.d)) best = { ref: pinRef(p.id, k), d }; });
  if (best) return { type: 'pin', ref: (best as { ref: string }).ref };
  for (const p of [...doc.parts].reverse()) { const b = boxOf(p); if (at[0] > b[0] - 0.15 && at[0] < b[2] + 0.15 && at[1] > b[1] - 0.15 && at[1] < b[3] + 0.15) return { type: 'part', part: p }; }
  for (const net of layout.nets) for (const piece of net.pieces) for (let k = 1; k < piece.pts.length; k++) {
    const [ax, ay] = piece.pts[k - 1], [bx, by] = piece.pts[k];
    const dx = Math.max(Math.min(ax, bx) - at[0], 0, at[0] - Math.max(ax, bx)), dy = Math.max(Math.min(ay, by) - at[1], 0, at[1] - Math.max(ay, by));
    if (Math.hypot(dx, dy) < Math.max(0.3, reach * 0.8)) return { type: 'wire', net, piece };
  }
  return null;
}
type Drag = { type: 'pan'; from: Pt; view: Pt; moved: boolean } | { type: 'parts'; from: Pt; start: Map<string, Pt>; moved: boolean; before: string; press: Part } | { type: 'box' } | null;
let drag: Drag = null;
const pointers = new Map<number, Pt>(); let pinch: { d: number; mid: Pt } | null = null;
const local = (e: { clientX: number; clientY: number }): Pt => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
const tallFirst = (kind: Kind) => kind === 'capacitor' || kind === 'led';
const snapTo = ([x, y]: Pt): Pt => [Math.round(x), Math.round(y)];

function drop(kind: Kind, at: Pt): void {
  let id = ''; edit(() => { id = addPart(doc, kind, at[0], at[1], tallFirst(kind) ? 1 : 0).id; }); picked = new Set([id]); wire = null; param = 0; renderPanel(); renderBar();
}
function join(from: string, to: Hit): boolean {
  const ref = to?.type === 'pin' ? to.ref : to?.type === 'wire' ? to.net.pins[0] : null; if (!ref || ref === from) return false;
  if (netOf(doc, from)?.includes(ref)) { say('Those are already connected.'); return true; }
  edit(() => connect(doc, from, ref)); return true;
}
canvas.addEventListener('pointerdown', (e) => {
  canvas.focus({ preventScroll: true }); const at = local(e); pointers.set(e.pointerId, at); canvas.setPointerCapture(e.pointerId);
  if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; drag = null; wiring = null; return; }
  const g = toGrid(at); const target = hit(g, e.pointerType === 'touch');
  if (placing) { drop(placing.kind, snapTo(g)); if (!e.shiftKey) stopPlacing(); return; }
  if (e.button === 1) { drag = { type: 'pan', from: at, view: [view.x, view.y], moved: false }; return; }
  if (wiring) { if (join(wiring.from, target) || !target) wiring = null; return; }
  if (target?.type === 'pin') { wiring = { from: target.ref, to: g, moved: false }; hot = target; return; }
  if (target?.type === 'part') {
    const p = target.part;
    if (e.shiftKey) { if (picked.has(p.id)) picked.delete(p.id); else picked.add(p.id); } else if (!picked.has(p.id)) { picked = new Set([p.id]); param = 0; }
    wire = null; renderPanel(); renderBar();
    drag = { type: 'parts', from: g, start: new Map([...picked].map((id) => { const q = byId(id)!; return [id, [q.x, q.y] as Pt]; })), moved: false, before: JSON.stringify(doc), press: p };
    if (p.kind === 'button') setLive(p, 'on', 1);
    return;
  }
  if (target?.type === 'wire') { wire = { net: target.net, piece: target.piece }; picked.clear(); renderPanel(); renderBar(); drag = { type: 'pan', from: at, view: [view.x, view.y], moved: false }; return; }
  if (e.shiftKey) { box = { a: g, b: g }; drag = { type: 'box' }; return; }
  drag = { type: 'pan', from: at, view: [view.x, view.y], moved: false };
});
canvas.addEventListener('pointermove', (e) => {
  const at = local(e), g = toGrid(at); if (pointers.has(e.pointerId)) pointers.set(e.pointerId, at);
  if (pinch && pointers.size === 2) { const [a, b] = [...pointers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), mid: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; zoom(d / pinch.d, mid); view.x += mid[0] - pinch.mid[0]; view.y += mid[1] - pinch.mid[1]; pinch = { d, mid }; return; }
  if (placing) { placing.at = snapTo(g); return; }
  hot = hit(g, e.pointerType === 'touch');
  if (wiring) { if (Math.hypot(g[0] - where(wiring.from)[0], g[1] - where(wiring.from)[1]) > 0.7) wiring.moved = true; wiring.to = hot?.type === 'pin' ? where(hot.ref) : g; canvas.style.cursor = 'crosshair'; return; }
  canvas.style.cursor = drag?.type === 'pan' && drag.moved ? 'grabbing' : hot?.type === 'pin' ? 'crosshair' : hot ? 'pointer' : 'default';
  if (!drag) return;
  if (drag.type === 'pan') { const dx = at[0] - drag.from[0], dy = at[1] - drag.from[1]; if (drag.moved || Math.hypot(dx, dy) > 4) { drag.moved = userMoved = true; view.x = drag.view[0] + dx; view.y = drag.view[1] + dy; } return; }
  if (drag.type === 'box') { box!.b = g; return; }
  const dx = Math.round(g[0] - drag.from[0]), dy = Math.round(g[1] - drag.from[1]);
  if (!drag.moved && !dx && !dy) return;
  let any = false; for (const [id, [x, y]] of drag.start) { const p = byId(id); if (p && (p.x !== x + dx || p.y !== y + dy)) { p.x = x + dx; p.y = y + dy; any = true; } }
  if (any) { if (!drag.moved && drag.press.kind === 'button') setLive(drag.press, 'on', 0); drag.moved = true; userMoved = true; relayout(); waves = new History(260, layout.nets.length); }
});
function release(e: PointerEvent): void {
  pointers.delete(e.pointerId); if (pointers.size < 2) pinch = null;
  const g = toGrid(local(e));
  if (wiring) { if (wiring.moved) { const from = wiring.from; if (!join(from, hit(g, e.pointerType === 'touch')) && e.type === 'pointerup') say('Drop the wire on a pin or another wire to connect it.'); wiring = null; } return; }
  const d = drag; drag = null; if (!d) return;
  if (d.type === 'pan') { if (!d.moved && !hit(g, false)) { picked.clear(); wire = null; renderPanel(); renderBar(); } return; }
  if (d.type === 'box') { const { a, b } = box!; box = null; const r: Rect = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])]; picked = new Set(doc.parts.filter((p) => hits(r, boxOf(p))).map((p) => p.id)); wire = null; renderPanel(); renderBar(); return; }
  if (d.press.kind === 'button') setLive(d.press, 'on', 0);
  if (d.moved) { undo.push(d.before); redo = []; for (const id of d.start.keys()) joinTouching(doc, byId(id)!); changed(); }
  else if (['switch', 'spdt', 'toggle'].includes(d.press.kind) && !e.shiftKey) { setLive(d.press, 'on', d.press.params.on ? 0 : 1); keepSaved(); renderPanel(); }
}
canvas.addEventListener('pointerup', release); canvas.addEventListener('pointercancel', release);
canvas.addEventListener('pointerleave', () => { if (!drag && !wiring) hot = null; if (placing) placing.at = null; });
canvas.addEventListener('wheel', (e) => { e.preventDefault(); zoom(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016)), local(e)); }, { passive: false });

function setLive(p: Part, key: string, v: number): void {
  p.params[key] = v; engine.set(p.id, p.kind === 'led' ? { vf: LEDS[p.params.color].vf } : { [key]: v });
}

/* ---- actions ---- */
const actions: Record<string, () => void> = {
  play: () => { playing = !playing; renderBar(); }, restart: () => { engine.load(toDevices(doc)); simTarget = 0; freshHistory(); playing = true; renderBar(); },
  undo: () => step(undo, redo), redo: () => step(redo, undo), fit, 'zoom-in': () => zoom(1.25), 'zoom-out': () => zoom(0.8),
  rotate: () => { if (picked.size) edit(() => turn(false)); }, flip: () => { if (picked.size) edit(() => turn(true)); },
  delete: () => {
    if (wire) { const { net, piece } = wire; const [a, b] = cut(net, piece, where); edit(() => { doc.nets = doc.nets.filter((n) => n[0] !== net.name); for (const s of [a, b]) if (s.length > 1) doc.nets.push(s); wire = null; }); }
    else if (picked.size) edit(() => { for (const id of picked) removePart(doc, id); picked.clear(); });
  },
  detach: () => { if (picked.size) edit(() => { for (const id of picked) disconnect(doc, id); }); },
  copy: () => { if (picked.size) duplicate(); },
  watch: () => { if (wire) toggleWatch('v', wire.net.pins[0]); else if (picked.size === 1) toggleWatch('i', [...picked][0]); else say('Select a wire to watch its voltage, or a part to watch its current.'); },
  new: () => { open(emptyDoc(), null); setTab('parts'); }, share, slower: () => pickSpeed(-1), faster: () => pickSpeed(1),
  auto: () => { doc.speed = suggestSpeed(doc); doc.autoSpeed = !doc.autoSpeed; afterSpeed(); },
  parts: () => $('#ckt').classList.toggle('show-drawer'), escape: () => { if (placing) stopPlacing(); else if (wiring) wiring = null; else { picked.clear(); wire = null; renderPanel(); renderBar(); } },
  'close-panel': () => { picked.clear(); wire = null; renderPanel(); renderBar(); },
};
function turn(mirror: boolean): void {
  const parts = [...picked].map((id) => byId(id)!); const cx = Math.round(parts.reduce((s, p) => s + p.x, 0) / parts.length), cy = Math.round(parts.reduce((s, p) => s + p.y, 0) / parts.length);
  for (const p of parts) {
    if (mirror) { p.x = 2 * cx - p.x; p.flip = !p.flip; p.rot = (4 - p.rot) % 4; } else { [p.x, p.y] = [cx - (p.y - cy), cy + (p.x - cx)]; p.rot = (p.rot + 1) % 4; }
  }
}
function duplicate(): void {
  edit(() => {
    const map = new Map<string, string>();
    for (const id of picked) { const p = byId(id)!; const n: Part = { ...p, params: { ...p.params }, id: '', x: p.x + 4, y: p.y + 4 }; const made = addPart(doc, n.kind, 9999, 9999, n.rot, n.flip, n.params); made.x = n.x; made.y = n.y; map.set(id, made.id); }
    for (const net of [...doc.nets]) { const inside = net.map(splitRef).filter(([id]) => map.has(id)).map(([id, k]) => pinRef(map.get(id)!, k)); for (let k = 1; k < inside.length; k++) connect(doc, inside[0], inside[k]); }
    picked = new Set(map.values());
  });
}
function pickSpeed(dir: number): void {
  const s = speed(), p = 10 ** Math.floor(Math.log10(s) + 1e-9), m = Math.round(s / p); const seq = [1, 2, 5]; let i = seq.findIndex((x) => x >= m); if (i < 0) i = 2; if (dir < 0 && seq[i] > m) i = Math.max(0, i);
  i += dir; const next = i < 0 ? (p / 10) * 5 : i > 2 ? p * 10 : p * seq[i]; doc.speed = Math.min(1, Math.max(1e-9, Number(next.toPrecision(1)))); doc.autoSpeed = false; afterSpeed();
}
function afterSpeed(): void { freshHistory(); renderBar(); keepSaved(); }
async function share(): Promise<void> {
  const url = `${location.origin}${location.pathname}#c=${await store.encode(doc)}`;
  try { await navigator.clipboard.writeText(url); say('Link copied. The whole circuit travels inside it.'); } catch { prompt('Copy this link:', url); }
}
document.addEventListener('click', (e) => { const b = (e.target as Element).closest<HTMLElement>('[data-act]'); if (b && b.closest('#ckt')) actions[b.dataset.act!]?.(); });
document.addEventListener('keydown', (e) => {
  const t = e.target as HTMLElement; if (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) { if (e.key === 'Escape') t.blur(); return; }
  const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  let act = '';
  if (mod) act = k === 'z' ? (e.shiftKey ? 'redo' : 'undo') : k === 'y' ? 'redo' : k === 'd' ? 'copy' : '';
  else if (!e.altKey) act = ({ r: 'rotate', f: 'flip', delete: 'delete', backspace: 'delete', w: 'watch', x: 'detach', escape: 'escape', '0': 'fit', '+': 'zoom-in', '=': 'zoom-in', '-': 'zoom-out' } as Record<string, string>)[k] ?? '';
  if (k === ' ' && !mod && t.tagName !== 'BUTTON' && t.tagName !== 'SUMMARY') act = 'play';
  if (mod && k === 'a' && t === canvas) { picked = new Set(doc.parts.map((p) => p.id)); renderPanel(); renderBar(); e.preventDefault(); return; }
  const arrow = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[k];
  if (arrow && picked.size && t === canvas) { edit(() => { for (const id of picked) { const p = byId(id)!; p.x += arrow[0]; p.y += arrow[1]; } }); e.preventDefault(); return; }
  if (act) { actions[act](); e.preventDefault(); }
});

/* ---- drawer ---- */
let tab: 'parts' | 'circuits' = 'parts';
function setTab(t: typeof tab): void { tab = t; for (const b of document.querySelectorAll<HTMLElement>('[data-tab]')) b.setAttribute('aria-selected', String(b.dataset.tab === t)); $('#ckt-parts').hidden = t !== 'parts'; $('#ckt-circuits').hidden = t !== 'circuits'; if (t === 'circuits') renderCircuits(); }
document.querySelectorAll<HTMLElement>('[data-tab]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab as typeof tab)));
function stopPlacing(): void { placing = null; document.querySelectorAll('.tile.on').forEach((t) => t.classList.remove('on')); $('#ckt').classList.remove('placing'); }
function renderTiles(query = ''): void {
  const host = $('#ckt-tiles'); host.replaceChildren(); const q = query.trim().toLowerCase();
  for (const group of [...new Set(PARTS.map((p) => p.group))]) {
    const items = PARTS.filter((p) => p.group === group && (!q || `${p.name} ${p.words} ${group}`.toLowerCase().includes(q))); if (!items.length) continue;
    host.append(h('h3', '', group)); const grid = h('div', 'tiles'); host.append(grid);
    for (const p of items) {
      const b = h('button', 'tile') as HTMLButtonElement; b.type = 'button'; b.title = p.about; const cv = document.createElement('canvas'); cv.width = 168; cv.height = 108;
      const k = cv.getContext('2d')!; const xs = [...p.pins.map((n) => n[0]), p.box[0], p.box[2]], ys = [...p.pins.map((n) => n[1]), p.box[1], p.box[3]]; const wd = Math.max(...xs) - Math.min(...xs), hd = Math.max(...ys) - Math.min(...ys); const s = Math.min(150 / wd, 92 / hd, 26);
      k.translate(84 - ((Math.max(...xs) + Math.min(...xs)) / 2) * s, 54 - ((Math.max(...ys) + Math.min(...ys)) / 2) * s); k.scale(s, s); const preview = { ...Object.fromEntries(p.params.map((x) => [x.key, x.def])) }; drawSymbol(k, p.kind, preview, { pin: () => '#7f8d94', level: 0, sign: 1, q: 0 });
      b.append(cv, h('span', '', p.name)); grid.append(b);
      b.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'touch') return; stopPlacing(); placing = { kind: p.kind, at: null }; b.classList.add('on'); $('#ckt').classList.add('placing');
        const up = (u: PointerEvent) => { removeEventListener('pointerup', up); removeEventListener('pointermove', mv); const r = canvas.getBoundingClientRect(); if (placing && u.clientX > r.left && u.clientX < r.right && u.clientY > r.top && u.clientY < r.bottom) { drop(p.kind, snapTo(toGrid(local(u)))); stopPlacing(); } };
        const mv = (m: PointerEvent) => { if (placing) { const r = canvas.getBoundingClientRect(); placing.at = m.clientX > r.left && m.clientX < r.right ? snapTo(toGrid(local(m))) : null; } };
        addEventListener('pointerup', up); addEventListener('pointermove', mv); e.preventDefault(); b.focus();
      });
      b.addEventListener('click', (e) => { if (e.detail !== 0 && matchMedia('(pointer: fine)').matches) return; drop(p.kind, freeSpot(p.kind)); $('#ckt').classList.remove('show-drawer'); });
    }
  }
  if (!host.children.length) host.append(h('p', 'none', `No part matches “${query}”.`));
}
function freeSpot(kind: Kind): Pt {
  const [cx, cy] = snapTo(toGrid([size.w / 2, size.h / 2])); const b = specOf(kind).box;
  for (let r = 0; r < 14; r++) for (let dx = -r; dx <= r; dx++) for (const dy of [-r, r]) { const q: Rect = [cx + dx * 3 + b[0] - 1.5, cy + dy * 3 + b[1] - 1.5, cx + dx * 3 + b[2] + 1.5, cy + dy * 3 + b[3] + 1.5]; if (!doc.parts.some((p) => hits(q, boxOf(p)))) return [cx + dx * 3, cy + dy * 3]; }
  return [cx, cy];
}
$<HTMLInputElement>('#ckt-search').addEventListener('input', (e) => renderTiles((e.target as HTMLInputElement).value));
function renderCircuits(): void {
  const host = $('#ckt-circuits'); host.replaceChildren(); const mine = store.listSaved();
  const section = (title: string) => { host.append(h('h3', '', title)); const l = h('div', 'rows'); host.append(l); return l; };
  const blank = h('button', 'row new') as HTMLButtonElement; blank.type = 'button'; blank.dataset.act = 'new'; blank.append(h('b', '', 'New empty circuit')); host.append(blank);
  if (mine.length) {
    const l = section('Yours, saved in this browser');
    for (const s of mine) {
      const r = h('div', `row${s.id === slot ? ' on' : ''}`); const b = h('button', '') as HTMLButtonElement; b.type = 'button'; b.append(h('b', '', s.doc.name), h('span', '', `${s.doc.parts.length} ${s.doc.parts.length === 1 ? 'part' : 'parts'}`)); b.addEventListener('click', () => { open(s.doc, s.id); renderCircuits(); });
      const x = h('button', 'x', '×') as HTMLButtonElement; x.type = 'button'; x.setAttribute('aria-label', `Delete ${s.doc.name}`); x.addEventListener('click', () => { if (!confirm(`Delete “${s.doc.name}”? This cannot be undone.`)) return; clearTimeout(saveTimer); store.remove(s.id); if (s.id === slot) { open(emptyDoc(), null); } renderCircuits(); });
      r.append(b, x); l.append(r);
    }
  }
  for (const topic of [...new Set(EXAMPLES.map((x) => x.topic))]) { const l = section(topic); for (const x of EXAMPLES.filter((q) => q.topic === topic)) { const b = h('button', 'row') as HTMLButtonElement; b.type = 'button'; b.append(h('b', '', x.title)); b.addEventListener('click', () => { open(x.build(), null); $('#ckt').classList.remove('show-drawer'); renderCircuits(); }); l.append(b); } }
}

/* ---- side panel ---- */
let knob: ReturnType<typeof makeKnob> | null = null; let readings: (() => void)[] = [];
function renderReadings(): void { readings.forEach((f) => f()); }
function reading(host: HTMLElement, label: string, get: () => string): void { const r = h('div', 'reading'); const v = h('b'); r.append(h('span', '', label), v); host.append(r); const f = () => { const t = get(); if (v.textContent !== t) v.textContent = t; }; f(); readings.push(f); }
const clean = (v: number, floor: number): number => (Math.abs(v) < floor ? 0 : v);
function renderPanel(): void {
  const host = $('#ckt-panel'); host.replaceChildren(); readings = []; knob = null; const one = picked.size === 1 ? byId([...picked][0]) : undefined;
  $('#ckt').classList.toggle('show-panel', picked.size > 0 || !!wire);
  if (one) partPanel(host, one);
  else if (picked.size > 1) { host.append(h('h2', '', `${picked.size} parts`), h('p', 'about', 'Drag to move them together. Rotate, mirror, copy and delete act on all of them.')); }
  else if (wire) {
    const ref = wire.net.pins[0]; host.append(h('h2', '', 'Wire'), h('p', 'about', 'Every point along a wire is at the same voltage.'));
    const r = h('div', 'readings'); host.append(r); reading(r, 'Voltage', () => formatSI(clean(voltageAt(ref), 1e-6), 'V')); const w = wire; reading(r, 'Current here', () => { const k = w.net.pieces.indexOf(w.piece); return k < 0 ? '—' : formatSI(clean(Math.abs(pieceCurrents(w.net, current, where)[k]), 1e-9), 'A'); }); host.append(watchButton('v', ref));
  } else {
    host.append(h('h2', '', doc.parts.length ? doc.name : 'Start building'));
    host.append(h('p', 'about', doc.note ?? (doc.parts.length ? 'Select a part to change it, or a wire to read it. The circuit keeps running while you edit.' : 'Drag a part onto the grid. Then drag from one pin to another to wire them. It runs as you build.')));
    const keys = h('dl', 'keys'); for (const [k, v] of [['Drag a pin', 'Draw a wire'], ['R', 'Rotate'], ['F', 'Mirror'], ['W', 'Show on the scope'], ['Space', 'Pause'], ['Del', 'Remove'], ['Ctrl Z', 'Undo'], ['Shift drag', 'Select several']]) { keys.append(h('dt', '', k), h('dd', '', v)); } host.append(keys);
  }
}
function watchButton(type: 'v' | 'i', ref: string): HTMLElement {
  const on = doc.watch.some((t) => t.type === type && (t.ref === ref || (type === 'v' && netOf(doc, t.ref)?.includes(ref)))); const b = h('button', `wide${on ? ' on' : ''}`, on ? 'Remove from scope' : type === 'v' ? 'Show voltage on scope' : 'Show current on scope') as HTMLButtonElement; b.type = 'button'; b.addEventListener('click', () => toggleWatch(type, ref)); return b;
}
function partPanel(host: HTMLElement, p: Part): void {
  const spec = specOf(p.kind); const head = h('div', 'panel-title'); const name = h('input', 'label') as HTMLInputElement; name.value = p.id; name.maxLength = 16; name.setAttribute('aria-label', 'Label'); name.spellcheck = false;
  name.addEventListener('change', () => {
    const id = name.value.trim(); if (id === p.id) return; if (!/^[\w-]{1,16}$/.test(id) || byId(id)) { say('Use a label no other part has: letters, digits, - and _.'); name.value = p.id; return; }
    edit(() => { const old = p.id; doc.nets = doc.nets.map((n) => n.map((r) => { const [q, k] = splitRef(r); return q === old ? pinRef(id, k) : r; })); doc.watch = doc.watch.map((t) => (t.type === 'i' ? { ...t, ref: t.ref === old ? id : t.ref } : splitRef(t.ref)[0] === old ? { ...t, ref: pinRef(id, splitRef(t.ref)[1]) } : t)); p.id = id; picked = new Set([id]); });
  });
  head.append(h('h2', '', spec.name), name); host.append(head, h('p', 'about', spec.about));
  const inputs: HTMLInputElement[] = []; const rows = h('div', 'params'); if (spec.params.length) host.append(rows);
  const numeric = spec.params.filter((s) => !s.options); param = Math.min(param, Math.max(0, numeric.length - 1));
  const set = (s: ParamSpec, v: number) => { p.params[s.key] = v; setLive(p, s.key, v); relayout(); keepSaved(); };
  for (const s of spec.params) {
    const row = h('div', 'param'); row.append(h('span', '', s.label)); rows.append(row);
    if (s.options) { const g = h('div', 'choice'); g.setAttribute('role', 'group'); g.setAttribute('aria-label', s.label); s.options.forEach((o, k) => { const b = h('button', '', o) as HTMLButtonElement; b.type = 'button'; b.setAttribute('aria-pressed', String(p.params[s.key] === k)); b.addEventListener('click', () => { remember(); set(s, k); renderPanel(); }); if (p.kind === 'led') { b.style.setProperty('--led', LEDS[k].css); b.classList.add('led'); b.title = o; } g.append(b); }); row.append(g); if (s.options.length > 2) row.classList.add('stack'); continue; }
    const k = numeric.indexOf(s); const input = h('input') as HTMLInputElement; input.value = formatSI(p.params[s.key], s.unit); input.setAttribute('aria-label', s.label); input.spellcheck = false; inputs.push(input); row.append(input); row.classList.toggle('on', k === param);
    input.addEventListener('focus', () => { param = k; rows.querySelectorAll('.param').forEach((r) => r.classList.toggle('on', r === row)); knob?.show(s, p.params[s.key]); input.select(); });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
    input.addEventListener('change', () => { const v = parseSI(input.value); if (v === null) say(`“${input.value}” is not a value. Try 4k7 or 100n.`); else { remember(); set(s, tidy(s, v)); knob?.set(p.params[s.key]); } input.value = formatSI(p.params[s.key], s.unit); renderBar(); });
  }
  if (numeric.length) {
    const area = h('div', 'knob-area'); host.append(area); const show = (v: number) => { set(numeric[param], v); inputs[param].value = formatSI(v, numeric[param].unit); renderBar(); };
    let last = 0; knob = makeKnob(area, () => { const now = performance.now(); if (now - last > 700) remember(); last = now; }, show); knob.show(numeric[param], p.params[numeric[param].key]);
    for (const [d, t, l] of [[-1, '÷10', 'Divide by ten'], [1, '×10', 'Multiply by ten']] as [number, string, string][]) { const b = h('button', `decade ${d < 0 ? 'less' : 'more'}`, t) as HTMLButtonElement; b.type = 'button'; b.setAttribute('aria-label', l); b.addEventListener('click', () => { if (numeric[param].scale === 'log') knob!.decade(d); else knob!.decade(d); }); area.append(b); }
  }
  if (p.kind !== 'ground') {
    const r = h('div', 'readings'); host.append(r); const two = spec.pins.length === 2;
    if (two) { reading(r, 'Voltage', () => formatSI(clean(voltageAt(pinRef(p.id, 0)) - voltageAt(pinRef(p.id, 1)), 1e-6), 'V')); reading(r, 'Current', () => formatSI(clean(engine.currents(p.id)[0] ?? 0, 1e-9), 'A')); reading(r, 'Power', () => formatSI(clean(Math.abs((engine.currents(p.id)[0] ?? 0) * (voltageAt(pinRef(p.id, 0)) - voltageAt(pinRef(p.id, 1)))), 1e-9), 'W')); }
    else spec.pins.forEach((_, k) => reading(r, (spec.pinNames?.[k] ?? `Pin ${k + 1}`).replace(/^./, (x) => x.toUpperCase()), () => `${formatSI(clean(voltageAt(pinRef(p.id, k)), 1e-6), 'V')}  ${formatSI(clean(engine.currents(p.id)[k] ?? 0, 1e-9), 'A')}`));
    if (p.kind === 'led') { const w = h('p', 'warn'); r.after(w); readings.push(() => { const i = engine.currents(p.id)[0] ?? 0; w.textContent = i > 0.03 ? 'A real LED would burn out at this current. Use a larger resistor.' : ''; }); }
    if (two) host.append(watchButton('i', p.id));
  }
}

/* ---- toolbar and measurements ---- */
function renderBar(): void {
  const b = (a: string) => document.querySelectorAll<HTMLButtonElement>(`[data-act="${a}"]`);
  $('#ckt').classList.toggle('paused', !playing); b('play').forEach((x) => x.setAttribute('aria-label', playing ? 'Pause' : 'Play'));
  b('undo').forEach((x) => { x.disabled = !undo.length; }); b('redo').forEach((x) => { x.disabled = !redo.length; });
  $('#ckt-tools').hidden = !picked.size && !wire; for (const a of ['rotate', 'flip', 'copy', 'detach']) b(a).forEach((x) => { x.hidden = !picked.size; });
  const n = $<HTMLInputElement>('#ckt-name'); if (document.activeElement !== n) n.value = doc.name;
  $('#ckt-speed').textContent = speed() === 1 ? 'Real time' : `${formatSI(speed(), 's')} per second`; b('auto').forEach((x) => x.setAttribute('aria-pressed', String(doc.autoSpeed)));
}
$<HTMLInputElement>('#ckt-name').addEventListener('change', (e) => { const v = (e.target as HTMLInputElement).value.trim().slice(0, 60); if (v && v !== doc.name) edit(() => { doc.name = v; }); document.title = `${doc.name} · Circuit grid · vhdlcodes`; });
$<HTMLInputElement>('#ckt-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') (e.target as HTMLElement).blur(); });
function renderMeasures(rebuild: boolean): void {
  const host = $('#ckt-measures'); if (rebuild) {
    host.replaceChildren(); scopePick = Math.min(scopePick, Math.max(0, doc.watch.length - 1));
    doc.watch.forEach((t, k) => { const r = h('div', `measure${k === scopePick ? ' on' : ''}`); r.style.setProperty('--trace', TRACE[k]); const b = h('button', 'pick') as HTMLButtonElement; b.type = 'button'; b.append(h('i'), h('b', '', traceName(t.type, t.ref)), h('span')); b.addEventListener('click', () => { scopePick = k; renderMeasures(true); }); const x = h('button', 'x', '×') as HTMLButtonElement; x.type = 'button'; x.setAttribute('aria-label', 'Remove trace'); x.addEventListener('click', () => toggleWatch(t.type, t.ref)); r.append(b, x); host.append(r); });
  }
  const span = SCOPE_S * speed();
  doc.watch.forEach((t, k) => { const m = measure(traces, k, traces.last - span), out = host.children[k]?.querySelector('span'); if (!out) return; const f = (v: number) => formatSI(clean(v, 1e-9), t.type === 'v' ? 'V' : 'A'); const s = m ? `${f(m.now)}   peak to peak ${f(m.pp)}   RMS ${f(m.rms)}${m.freq ? `   ${formatSI(m.freq, 'Hz')}` : ''}` : ''; if (out.textContent !== s) out.textContent = s; });
  const slow = $('#ckt-slow'); slow.textContent = engine.failed ? 'No solution: check for a short circuit or two sources fighting.' : pace < 0.85 && playing && doc.parts.length ? `Busy circuit: running at ${Math.max(1, Math.round(pace * 100))}% of that speed` : ''; slow.classList.toggle('bad', engine.failed);
}
function traceName(type: 'v' | 'i', ref: string): string {
  if (type === 'i') return `${ref} current`; const net = netOf(doc, ref) ?? [ref]; const nice = net.map(splitRef).map(([id, k]) => { const p = byId(id)!; const nm = specOf(p.kind).pinNames?.[k]; return { id, s: nm ? `${id} ${nm.toLowerCase()}` : id, w: nm && /out|collector|drain|Q$/i.test(nm) ? 0 : p.kind === 'capacitor' ? 1 : p.kind.startsWith('v') ? 0.5 : 2 }; }).sort((a, b) => a.w - b.w); return `${nice[0].s} voltage`;
}
scopeCanvas.addEventListener('pointermove', (e) => { scopeHover = e.clientX - scopeCanvas.getBoundingClientRect().left; }); scopeCanvas.addEventListener('pointerleave', () => { scopeHover = null; });

/* ---- start ---- */
new ResizeObserver(resize).observe($('#ckt-stage'));
new ResizeObserver(resize).observe(scopeCanvas);
renderTiles(); resize();
async function start(): Promise<void> {
  const code = location.hash.match(/^#c=([\w-]+)$/)?.[1], ex = EXAMPLES.find((x) => x.id === location.hash.slice(1));
  if (code) { const d = await store.decode(code); history.replaceState(null, '', location.pathname); if (d) { open(d, null); say('Opened a shared circuit. Changes stay with you.'); return; } say('That link does not hold a circuit this page can read.'); }
  if (ex) { open(ex.build(), null); return; }
  const last = store.lastOpen(); if (last) open(last.doc, last.id); else open(EXAMPLES[0].build(), null);
}
addEventListener('hashchange', () => { if (location.hash.length > 1) void start(); });
void document.fonts?.ready.then(() => relayout());
void start().then(() => { setTab(slot ? 'parts' : 'circuits'); requestAnimationFrame(frame); });
(window as unknown as { __circuit: unknown }).__circuit = { get doc() { return doc; }, engine, screen: (ref: string) => { const r = canvas.getBoundingClientRect(), [x, y] = toScreen(where(ref)); return [x + r.left, y + r.top]; }, open: (id: string) => open(EXAMPLES.find((x) => x.id === id)!.build(), null), ids: EXAMPLES.map((x) => x.id) };
