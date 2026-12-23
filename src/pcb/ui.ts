import { microstripZ0 } from './model';
import {
  FOOTPRINTS, STARTERS, PAD_R, PAD_DRILL, VIA_R, VIA_DRILL, RULES,
  autoroute, check, clear, copperOf, dogleg, padAt, pointSeg, sizeOf, tidy, trackAmps, trackLength, trackOhms, turn,
} from './board';
import type { Board, Copper, Layer, Part, Pt, Report } from './board';

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const input = (id: string) => document.getElementById(id) as HTMLInputElement;
const canvas = $('pcb-canvas') as HTMLCanvasElement, ctx = canvas.getContext('2d')!;
const FONT = '"IBM Plex Sans Variable", sans-serif', KEY = 'vhdlcodes-pcb';
const TOP = '#ff8a70', BOTTOM = '#63b7ff', GOLD = '#e3b65a';
type View = 'layout' | 'finished' | 'top' | 'bottom' | 'silk' | 'drill';
type Pick = { type: 'part' | 'track' | 'via'; i: number } | { type: 'pad'; i: number; pad: number } | null;

let board: Board = STARTERS[0].make(), report: Report = check(board), starter = 'blink';
let view: View = 'layout', layer: Layer = 0, width = 0.4, pick: Pick = null, lit = true;
let cursor: Pt = [0, 0], hoverNet = '', focusAt: Pt | null = null;
let run: { net: string; pts: Pt[]; before: string } | null = null;
let drag: { i: number; dx: number; dy: number; before: string; moved: boolean } | null = null;
const past: string[] = [];

/* ---------------- state ---------------- */
const freeze = () => JSON.stringify(board);
function remember(before = freeze()): void { past.push(before); if (past.length > 100) past.shift(); }
function changed(message?: string): void {
  report = check(board); if (message) say(message);
  try { localStorage.setItem(KEY, JSON.stringify({ starter, board })); } catch { /* private window: the board simply is not kept */ }
  panel(); draw();
}
const say = (text: string) => { $('pcb-status').textContent = text; };

/** Accepts only a board this page could have made. */
function readBoard(raw: unknown): Board | null {
  const b = raw as Board, num = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && v >= lo && v <= hi;
  const pt = (p: unknown): p is Pt => Array.isArray(p) && p.length === 2 && num(p[0], -50, 200) && num(p[1], -50, 200), net = (s: unknown): s is string => typeof s === 'string' && s.length <= 24;
  if (!b || !num(b.w, 15, 100) || !num(b.h, 15, 80) || ![b.parts, b.tracks, b.vias].every(Array.isArray) || b.parts.length > 60 || b.tracks.length > 600 || b.vias.length > 200) return null;
  const good = b.parts.every((p) => Object.hasOwn(FOOTPRINTS, p.kind) && net(p.ref) && net(p.value) && pt([p.x, p.y]) && [0, 1, 2, 3].includes(p.rot) && Array.isArray(p.nets) && p.nets.length === FOOTPRINTS[p.kind].pads.length && p.nets.every(net))
    && b.tracks.every((t) => net(t.net) && [0, 1].includes(t.layer) && num(t.w, 0.1, 5) && Array.isArray(t.pts) && t.pts.length > 1 && t.pts.length < 400 && t.pts.every(pt)) && b.vias.every((v) => net(v.net) && pt([v.x, v.y]));
  return good ? { w: b.w, h: b.h, parts: b.parts, tracks: b.tracks, vias: b.vias, pour: !!b.pour } : null;
}

/* ---------------- drawing ---------------- */
let scale = 10, ox = 0, oy = 0, cssW = 0, cssH = 0;
const X = (mm: number) => ox + mm * scale, Y = (mm: number) => oy + mm * scale;
const toMm = (e: PointerEvent | MouseEvent): Pt => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left - ox) / scale, (e.clientY - r.top - oy) / scale]; };

function fit(): void {
  cssW = canvas.clientWidth || 900; cssH = Math.round(Math.max(260, Math.min(560, cssW * 0.68)));
  const k = Math.min(3, window.devicePixelRatio || 1), w = Math.round(cssW * k), h = Math.round(cssH * k);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  ctx.setTransform(k, 0, 0, k, 0, 0);
  scale = Math.min((cssW - 48) / board.w, (cssH - 48) / board.h); ox = (cssW - board.w * scale) / 2; oy = (cssH - board.h * scale) / 2;
}
const line = (c: CanvasRenderingContext2D, pts: Pt[], w: number, color: string) => {
  c.strokeStyle = color; c.lineWidth = w * scale; c.lineCap = 'round'; c.lineJoin = 'round';
  c.beginPath(); pts.forEach(([x, y], i) => i ? c.lineTo(X(x), Y(y)) : c.moveTo(X(x), Y(y))); c.stroke();
};
const dot = (c: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) => { c.fillStyle = color; c.beginPath(); c.arc(X(x), Y(y), r * scale, 0, Math.PI * 2); c.fill(); };
const text = (t: string, x: number, y: number, color: string, size = 12.5, align: CanvasTextAlign = 'center') => { ctx.font = `500 ${size}px ${FONT}`; ctx.fillStyle = color; ctx.textAlign = align; ctx.fillText(t, x, y); ctx.textAlign = 'left'; };
const outline = () => { ctx.beginPath(); ctx.roundRect(X(0), Y(0), board.w * scale, board.h * scale, 1.6 * scale); };

/** The pour as the factory would etch it: gaps round other wires, four spokes to each ground pad. */
const pourCanvas = document.createElement('canvas');
function drawPour(color: string, copper: Copper[], alpha: number): void {
  pourCanvas.width = canvas.width; pourCanvas.height = canvas.height;
  const c = pourCanvas.getContext('2d')!; c.setTransform(ctx.getTransform());
  c.fillStyle = color; c.beginPath(); c.roundRect(X(RULES.edge), Y(RULES.edge), (board.w - 2 * RULES.edge) * scale, (board.h - 2 * RULES.edge) * scale, 1.2 * scale); c.fill();
  c.globalCompositeOperation = 'destination-out';
  for (const q of copper) if (q.layer !== 0 && (q.net !== 'GND' || q.pad)) line(c, [q.a, [q.b[0] + 1e-4, q.b[1]]], 2 * (q.r + RULES.pour), '#000');
  c.globalCompositeOperation = 'source-over';
  for (const q of copper) if (q.net === 'GND' && q.pad) { const r = q.r + RULES.pour + 0.1, [x, y] = q.a; line(c, [[x - r, y], [x + r, y]], 0.45, color); line(c, [[x, y - r], [x, y + r]], 0.45, color); }
  // Spokes must not reach across into another wire's gap.
  c.globalCompositeOperation = 'destination-out';
  for (const q of copper) if (q.layer !== 0 && q.net !== 'GND') line(c, [q.a, [q.b[0] + 1e-4, q.b[1]]], 2 * (q.r + RULES.pour), '#000');
  ctx.save(); ctx.globalAlpha = alpha; ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(pourCanvas, 0, 0); ctx.restore();
}

function silk(p: Part, color: string): void {
  const [w, h] = sizeOf(p), x = X(p.x - w / 2), y = Y(p.y - h / 2);
  ctx.strokeStyle = color; ctx.lineWidth = Math.max(1, 0.15 * scale); ctx.beginPath();
  if (p.kind === 'led') ctx.arc(X(p.x), Y(p.y), 2.9 * scale, 0, Math.PI * 2); else ctx.roundRect(x, y, w * scale, h * scale, 0.4 * scale);
  ctx.stroke();
  if (p.kind === 'mcu') { const [nx, ny] = turn([-2.4, -4.4], p.rot); dot(ctx, p.x + nx, p.y + ny, 0.35, color); }
  if (p.kind === 'led') { const [nx, ny] = turn([3.5, -1.9], p.rot); text('K', X(p.x + nx), Y(p.y + ny) + 4, color, Math.max(9, 1.2 * scale)); }
  text(p.ref, X(p.x), y - 5 > 8 ? y - 5 : y + h * scale + 14, color, Math.max(10, Math.min(14, 1.5 * scale)));
 
}

/** Parts as they look once soldered. */
function body(p: Part): void {
  ctx.save(); ctx.translate(X(p.x), Y(p.y)); ctx.rotate((p.rot * Math.PI) / 2); ctx.scale(scale, scale);
  const box = (x: number, y: number, w: number, h: number, r: number, fill: string) => { ctx.fillStyle = fill; ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fill(); };
  // Lettering is set at screen size: browsers space 1 px type badly.
  const print = (s: string, size: number, color: string, y: number) => { ctx.save(); ctx.scale(1 / scale, 1 / scale); ctx.fillStyle = color; ctx.font = `500 ${size * scale}px ${FONT}`; ctx.textAlign = 'center'; ctx.fillText(s, 0, y * scale); ctx.restore(); };
  if (p.kind === 'mcu') {
    for (let i = 0; i < 4; i++) for (const s of [-1, 1]) box(s * 3.6 - 0.65, -4.06 + i * 2.54, 1.3, 0.5, 0.1, '#c9d0d3');
    box(-3.1, -4.8, 6.2, 9.6, 0.3, '#1c2023'); ctx.fillStyle = '#33393d'; ctx.beginPath(); ctx.arc(0, -4.8, 0.8, 0, Math.PI); ctx.fill();
    ctx.rotate(-Math.PI / 2); print(p.value.slice(0, 10), 1.35, '#aab4b8', 0.45);
  } else if (p.kind === 'resistor') {
    ctx.strokeStyle = '#c9d0d3'; ctx.lineWidth = 0.55; ctx.beginPath(); ctx.moveTo(-5.08, 0); ctx.lineTo(5.08, 0); ctx.stroke();
    box(-3.2, -1.2, 6.4, 2.4, 1, '#d9bd8b'); bands(p.value).forEach((c, i) => { ctx.fillStyle = c; ctx.fillRect([-2.1, -1, 0.1, 1.8][i], -1.2, 0.5, 2.4); });
  } else if (p.kind === 'capacitor') { box(-2.9, -1.15, 5.8, 2.3, 1.1, '#d98a35'); if (/^100 ?nF$/i.test(p.value)) print('104', 1.3, '#5a3410', 0.45); }
  else if (p.kind === 'led') {
    const on = lit && glows(p), hue = /green/i.test(p.value) ? [70, 225, 120] : /blue/i.test(p.value) ? [90, 150, 255] : /amber|yellow/i.test(p.value) ? [255, 200, 70] : [255, 80, 65];
    if (on) { const g = ctx.createRadialGradient(0, 0, 1, 0, 0, 9); g.addColorStop(0, `rgba(${hue},.75)`); g.addColorStop(1, `rgba(${hue},0)`); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, 9, 0, Math.PI * 2); ctx.fill(); }
    const g = ctx.createRadialGradient(-0.8, -0.9, 0.2, 0, 0, 2.8); g.addColorStop(0, on ? '#fff' : `rgb(${hue.map((v) => Math.round(v * 0.8 + 40))})`); g.addColorStop(1, `rgb(${hue.map((v) => Math.round(v * (on ? 0.95 : 0.45)))})`);
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, 2.7, -0.75, 0.75, true); ctx.closePath(); ctx.fill();
  } else if (p.kind === 'button') { box(-3.05, -3.05, 6.1, 6.1, 0.3, '#2a2f32'); box(-2.7, -2.7, 5.4, 5.4, 0.3, '#b9c1c5'); ctx.fillStyle = '#1c2023'; ctx.beginPath(); ctx.arc(0, 0, 1.75, 0, Math.PI * 2); ctx.fill(); }
  else { const n = FOOTPRINTS[p.kind].pads.length; box(-n * 1.27, -1.27, n * 2.54, 2.54, 0.2, '#1c2023'); for (let i = 0; i < n; i++) box((i - (n - 1) / 2) * 2.54 - 0.32, -0.32, 0.64, 0.64, 0.05, GOLD); }
  ctx.restore();
}
/** Four-band colour code of a value such as 330 Ω or 4.7 kΩ. */
function bands(value: string): string[] {
  const m = /([\d.]+)\s*([kM]?)/.exec(value), ohms = m ? Number(m[1]) * (m[2] === 'k' ? 1e3 : m[2] === 'M' ? 1e6 : 1) : 0;
  if (!(ohms >= 1)) return ['#1c2023'];
  const power = Math.floor(Math.log10(ohms) + 1e-9) - 1, digits = Math.round(ohms / 10 ** power), colours = ['#1c2023', '#7a4a24', '#d23b30', '#e8862e', '#ecc93a', '#3f9a56', '#3b74c4', '#8d5cb8', '#8b9296', '#f2f2ee'];
  return [colours[Math.floor(digits / 10)], colours[digits % 10], power < 0 ? '#c9a13b' : colours[power] ?? '#1c2023', '#c9a13b'];
}
/** An LED shows light when its wiring makes sense: finished board, cathode to ground, resistor on the anode. */
const glows = (p: Part) => complete() && p.kind === 'led' && p.nets[1] === 'GND' && board.parts.some((q) => q.kind === 'resistor' && !!p.nets[0] && q.nets.includes(p.nets[0]));
const complete = () => report.links > 0 && !report.missing.length && !report.issues.length;

function draw(): void {
  fit(); ctx.fillStyle = '#0e1215'; ctx.fillRect(0, 0, cssW, cssH);
  const copper = copperOf(board), holes = () => { for (const q of copper) if (q.pad) dot(ctx, ...q.a, PAD_DRILL, '#0e1215'); for (const v of board.vias) dot(ctx, v.x, v.y, VIA_DRILL, '#0e1215'); };
  if (view === 'finished') {
    outline(); ctx.fillStyle = '#0d4a38'; ctx.fill(); ctx.save(); outline(); ctx.clip();
    if (board.pour) drawPour('#13604a', copper, 0.45);
    for (const t of board.tracks) if (t.layer === 1) line(ctx, t.pts, t.w, '#115541'); for (const t of board.tracks) if (t.layer === 0) line(ctx, t.pts, t.w, '#1b7a5e');
    for (const v of board.vias) dot(ctx, v.x, v.y, VIA_R, '#1b7a5e');
    for (const q of copper) if (q.pad) dot(ctx, ...q.a, PAD_R, GOLD); holes(); ctx.restore();
    for (const p of board.parts) silk(p, '#e6ecee'); for (const p of board.parts) body(p); return;
  }
  if (view !== 'layout') {
    outline(); ctx.strokeStyle = '#4a585f'; ctx.lineWidth = 1.2; ctx.stroke(); const ink = '#e6ecee';
    if (view === 'silk') { for (const p of board.parts) silk(p, ink); return; }
    if (view === 'drill') { for (const q of copper) if (q.pad) dot(ctx, ...q.a, PAD_DRILL, ink); for (const v of board.vias) dot(ctx, v.x, v.y, VIA_DRILL, '#ffc24d'); return; }
    const l = view === 'top' ? 0 : 1, color = l ? BOTTOM : TOP; if (l && board.pour) drawPour(color, copper, 1);
    for (const t of board.tracks) if (t.layer === l) line(ctx, t.pts, t.w, color); for (const q of copper) if (q.pad) dot(ctx, ...q.a, PAD_R, color); for (const v of board.vias) dot(ctx, v.x, v.y, VIA_R, color); holes(); return;
  }
  outline(); ctx.fillStyle = '#151c20'; ctx.fill(); ctx.strokeStyle = '#4a585f'; ctx.lineWidth = 1.2; ctx.stroke();
  if (board.pour) drawPour('#234058', copper, layer ? 0.9 : 0.55);
  board.parts.forEach((p, i) => silk(p, pick && 'i' in pick && (pick.type === 'part' || pick.type === 'pad') && pick.i === i ? '#f3f6f7' : '#6d7c84'));
  const active = run?.net ?? hoverNet;
  for (const l of layer ? [0, 1] : [1, 0]) board.tracks.forEach((t, i) => { if (t.layer !== l) return;
    if (pick?.type === 'track' && pick.i === i) line(ctx, t.pts, t.w + 0.35, '#f3f6f7');
    ctx.globalAlpha = active && t.net !== active ? 0.35 : l === layer ? 1 : 0.7; line(ctx, t.pts, t.w, l ? BOTTOM : TOP); ctx.globalAlpha = 1; });
  if (run) preview(copper);
  board.vias.forEach((v, i) => { dot(ctx, v.x, v.y, VIA_R + (pick?.type === 'via' && pick.i === i ? 0.2 : 0), pick?.type === 'via' && pick.i === i ? '#f3f6f7' : GOLD); dot(ctx, v.x, v.y, VIA_DRILL, '#0e1215'); });
  for (const q of copper) if (q.pad) { const unused = q.net.startsWith('unused'); if (active && q.net === active) dot(ctx, ...q.a, PAD_R + 0.35, 'rgba(45,224,196,.55)'); dot(ctx, ...q.a, PAD_R, unused ? '#6b5a35' : GOLD); dot(ctx, ...q.a, PAD_DRILL, '#0e1215'); }
  ctx.setLineDash([4, 4]); for (const m of report.missing) { ctx.strokeStyle = active && m.net === active ? '#2de0c4' : 'rgba(207,216,219,.55)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(X(m.from[0]), Y(m.from[1])); ctx.lineTo(X(m.to[0]), Y(m.to[1])); ctx.stroke(); } ctx.setLineDash([]);
  if (scale > 9) board.parts.forEach((p) => FOOTPRINTS[p.kind].pads.forEach((s, i) => {
    if (!(pick && 'i' in pick && board.parts[pick.i] === p && (pick.type === 'part' || pick.type === 'pad')) && !(active && p.nets[i] === active)) return;
    const [x, y] = padAt(p, i), name = p.nets[i] || 'not used'; ctx.font = `500 12px ${FONT}`; const w = ctx.measureText(name).width + 12, left = x < p.x - 0.1 && p.kind === 'mcu', px = left ? X(x - PAD_R) - 4 - w : X(x + PAD_R) + 4;
    ctx.fillStyle = 'rgba(243,246,247,.95)'; ctx.beginPath(); ctx.roundRect(px, Y(y) - 10, w, 20, 4); ctx.fill(); text(name, px + 6, Y(y) + 4, '#11181b', 12, 'left'); void s; }));
  for (const is of report.issues) { ctx.strokeStyle = is.kind === 'close' ? '#ffc24d' : '#ff5a45'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(X(is.at[0]), Y(is.at[1]), focusAt === is.at ? 18 : 11, 0, Math.PI * 2); ctx.stroke(); }
}

/* ---------------- drawing a track ---------------- */
const snap = (v: number) => Math.round(v / 0.25) * 0.25;
function target(at: Pt): Pt { // jump to a pad of the same wire when close to it
  const near = copperOf(board).find((q) => q.pad && q.net === run?.net && Math.hypot(q.a[0] - at[0], q.a[1] - at[1]) < Math.max(PAD_R, 14 / scale)); return near ? near.a : [snap(at[0]), snap(at[1])];
}
const pieces = (pts: Pt[], net: string, l: Layer, w: number): Copper[] => pts.slice(1).map((p, i) => ({ net, layer: l, a: pts[i], b: p, r: w / 2, name: '' }));
function preview(copper: Copper[]): void {
  if (!run) return; const next = dogleg(run.pts[run.pts.length - 1], target(cursor)), ok = pieces(next, run.net, layer, width).every((c) => clear(copper, c));
  line(ctx, run.pts, width, layer ? BOTTOM : TOP); ctx.globalAlpha = 0.75; line(ctx, next, width, ok ? (layer ? BOTTOM : TOP) : '#ff3b2f'); ctx.globalAlpha = 1;
}
function lay(): void { if (run && run.pts.length > 1) board.tracks.push({ net: run.net, layer, w: width, pts: tidy(run.pts) }); }
function stop(message = ''): void { if (!run) return; const before = run.before; lay(); run = null; if (freeze() !== before) remember(before); changed(message); }
function step(at: Pt): void {
  if (!run) return; const to = target(at), next = dogleg(run.pts[run.pts.length - 1], to), copper = copperOf(board); if (next.length < 2) return;
  if (!pieces(next, run.net, layer, width).every((c) => clear(copper, c))) { say('Too close to other copper. Go round it, or press V to continue on the other side.'); return; }
  run.pts = tidy([...run.pts, ...next.slice(1)]); const net = run.net;
  if (copper.some((q) => q.net === net && (q.pad || q.layer === 2 || q.layer === layer) && !(run!.pts.length === 2 && q.a === run!.pts[0]) && pointSeg(to, q.a, q.b) <= q.r)) stop(`${net} is joined there.`); else draw();
}
function flip(): void {
  if (run) {
    const [x, y] = run.pts[run.pts.length - 1], copper = copperOf(board), onPad = copper.some((q) => q.pad && Math.hypot(q.a[0] - x, q.a[1] - y) < 0.01);
    if (!onPad) { if (!clear(copper, { net: run.net, layer: 2, a: [x, y], b: [x, y], r: VIA_R, name: '' })) { say('No room for a via here. Move a little further away from the other copper.'); return; } }
    lay(); if (!onPad) board.vias.push({ x, y, net: run.net }); run.pts = [[x, y]]; report = check(board);
  }
  layer = layer ? 0 : 1; say(`Working on the ${layer ? 'bottom' : 'top'} side.`); panel(); draw();
}

function hit(at: Pt): Pick {
  const slack = 5 / scale;
  for (let i = board.parts.length - 1; i >= 0; i--) for (let k = 0; k < board.parts[i].nets.length; k++) { const [x, y] = padAt(board.parts[i], k); if (Math.hypot(at[0] - x, at[1] - y) < PAD_R + slack / 2) return { type: 'pad', i, pad: k }; }
  const via = board.vias.findIndex((v) => Math.hypot(at[0] - v.x, at[1] - v.y) < VIA_R + slack); if (via >= 0) return { type: 'via', i: via };
  const track = board.tracks.findIndex((t) => t.pts.slice(1).some((p, i) => pointSeg(at, t.pts[i], p) < t.w / 2 + slack)); if (track >= 0) return { type: 'track', i: track };
  const part = board.parts.findIndex((p) => { const [w, h] = sizeOf(p); return Math.abs(at[0] - p.x) < w / 2 && Math.abs(at[1] - p.y) < h / 2; }); return part >= 0 ? { type: 'part', i: part } : null;
}

let downAt: Pt | null = null;
canvas.addEventListener('pointerdown', (e) => {
  if (view !== 'layout' || e.button > 0) return; const at = toMm(e); cursor = at; downAt = [e.clientX, e.clientY]; focusAt = null; canvas.focus({ preventScroll: true });
  if (run) { step(at); return; }
  pick = hit(at);
  if (pick?.type === 'pad') {
    const net = board.parts[pick.i].nets[pick.pad];
    if (net) { run = { net, pts: [padAt(board.parts[pick.i], pick.pad)], before: freeze() }; say(`Drawing ${net}. Click to turn, V changes side, click a lit pad to finish, Esc stops.`); }
    else say('This pin is not used. Name a wire for it on the right to connect it.');
  } else if (pick?.type === 'part') { const p = board.parts[pick.i]; drag = { i: pick.i, dx: at[0] - p.x, dy: at[1] - p.y, before: freeze(), moved: false }; }
  if (pick) { try { canvas.setPointerCapture(e.pointerId); } catch { /* a synthetic event has no pointer to capture */ } }
  panel(); draw();
});
canvas.addEventListener('pointermove', (e) => {
  if (view !== 'layout') { canvas.style.cursor = ''; return; } const at = toMm(e); cursor = at;
  if (drag) {
    const p = board.parts[drag.i], old = p.nets.map((_, k) => padAt(p, k)), [w, h] = sizeOf(p);
    const x = Math.max(w / 2, Math.min(board.w - w / 2, snap(at[0] - drag.dx))), y = Math.max(h / 2, Math.min(board.h - h / 2, snap(at[1] - drag.dy))); if (x === p.x && y === p.y) return;
    p.x = x; p.y = y; drag.moved = true; follow(p, old); report = check(board); panel(); draw(); return;
  }
  if (run) { draw(); return; }
  const under = hit(at), net = under?.type === 'pad' ? board.parts[under.i].nets[under.pad] : under?.type === 'track' ? board.tracks[under.i].net : under?.type === 'via' ? board.vias[under.i].net : '';
  canvas.style.cursor = under?.type === 'part' ? 'grab' : under?.type === 'pad' ? 'crosshair' : under ? 'pointer' : ''; if (net !== hoverNet) { hoverNet = net; draw(); }
});
canvas.addEventListener('pointerup', (e) => {
  if (drag) { const d = drag; drag = null; if (d.moved) { remember(d.before); changed(`${board.parts[d.i].ref} moved.`); } return; }
  if (run && downAt && Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 12) step(toMm(e)); // drawn by dragging
});
canvas.addEventListener('pointerleave', () => { if (hoverNet && !run) { hoverNet = ''; draw(); } });
canvas.addEventListener('dblclick', () => stop('Track ended.'));
canvas.addEventListener('contextmenu', (e) => { if (run) { e.preventDefault(); stop('Track ended.'); } });

/** Track ends stay on the pads of a part that moves. */
function follow(p: Part, old: Pt[]): void {
  old.forEach((o, k) => { const now = padAt(p, k); for (const t of board.tracks) if (t.net === p.nets[k]) for (const end of [0, t.pts.length - 1]) if (Math.hypot(t.pts[end][0] - o[0], t.pts[end][1] - o[1]) < 0.01) t.pts[end] = now; });
}
function rotate(): void { if (!pick || (pick.type !== 'part' && pick.type !== 'pad')) return; const p = board.parts[pick.i], old = p.nets.map((_, k) => padAt(p, k)); remember(); p.rot = ((p.rot + 1) % 4) as Part['rot']; follow(p, old); pick = { type: 'part', i: pick.i }; changed(`${p.ref} turned.`); }
function remove(): void {
  if (!pick) return; remember(); const name = pick.type === 'track' ? 'Track' : pick.type === 'via' ? 'Via' : board.parts[pick.i].ref;
  if (pick.type === 'track') board.tracks.splice(pick.i, 1); else if (pick.type === 'via') board.vias.splice(pick.i, 1); else board.parts.splice(pick.i, 1);
  pick = null; changed(`${name} removed.`);
}
function undo(): void { if (run) { run = null; say('Track dropped.'); report = check(board); panel(); draw(); return; } const last = past.pop(); if (!last) { say('Nothing to undo.'); return; } board = JSON.parse(last) as Board; pick = null; changed('Undone.'); }
document.addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement).matches('input,textarea,select') || $('board').hidden) return; const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); undo(); return; } if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (k === 'escape' && run) stop('Track ended.'); else if (k === 'v') flip(); else if (k === 'r') rotate(); else if (k === 'delete' || k === 'backspace') { if (pick) { e.preventDefault(); run = null; remove(); } }
});

/* ---------------- side panel ---------------- */
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
function panel(): void {
  const made = report.links - report.missing.length, bad = report.issues.length;
  $('pcb-verdict').textContent = bad ? `${bad} ${bad === 1 ? 'problem' : 'problems'} to fix` : !report.links ? 'Nothing to connect yet' : report.missing.length ? `${report.missing.length} ${report.missing.length === 1 ? 'connection' : 'connections'} to go` : 'Ready to make';
  $('pcb-verdict').dataset.state = bad ? 'poor' : report.missing.length || !report.links ? 'fair' : 'good';
  ($('pcb-progress').firstElementChild as HTMLElement).style.width = `${report.links ? (made / report.links) * 100 : 0}%`;
  $('pcb-nets').innerHTML = report.nets.map((n) => `<button type="button" data-net="${esc(n.name)}" class="${n.joined ? 'done' : ''}">${n.joined ? '✓' : '○'} ${esc(n.name)}</button>`).join('');
  $('pcb-issues').innerHTML = report.issues.map((q, i) => `<button type="button" data-issue="${i}">${esc(q.text)}</button>`).join('');
  document.querySelectorAll<HTMLElement>('[data-side]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.side) === layer)));
  document.querySelectorAll<HTMLElement>('[data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === view)));
  document.querySelectorAll<HTMLElement>('[data-width]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.width) === width)));
  document.querySelectorAll<HTMLElement>('[data-starter]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.starter === starter)));
  $('pcb-width-note').textContent = `${width} mm carries ${trackAmps(width).toFixed(1)} A before it warms by 10 °C.`;
  input('pcb-pour').checked = board.pour; input('pcb-w').value = String(board.w); input('pcb-h').value = String(board.h);
  const box = $('pcb-pick'); if (box.contains(document.activeElement) && document.activeElement?.matches('input')) return;
  if (!pick) { box.innerHTML = '<p class="note">Drag a part to move it. Click a gold pad to start a track.</p>'; return; }
  const buttons = (turnable: boolean) => `<div class="chip-row">${turnable ? '<button type="button" class="wl-chip" data-do="rotate">Turn</button>' : ''}<button type="button" class="wl-chip" data-do="remove">Remove</button></div>`;
  if (pick.type === 'track') { const t = board.tracks[pick.i], len = trackLength(t.pts); box.innerHTML = `<h3>${esc(t.net)} track</h3><p class="note">${t.layer ? 'Bottom' : 'Top'} side, ${t.w} mm wide, ${len.toFixed(1)} mm long. ${(trackOhms(len, t.w) * 1000).toFixed(1)} mΩ, up to ${trackAmps(t.w).toFixed(1)} A.</p>${buttons(false)}`; }
  else if (pick.type === 'via') box.innerHTML = `<h3>${esc(board.vias[pick.i].net)} via</h3><p class="note">A plated hole that joins the two sides.</p>${buttons(false)}`;
  else { const p = board.parts[pick.i], f = FOOTPRINTS[p.kind], on = pick.type === 'pad' ? pick.pad : -1; box.innerHTML = `<h3>${esc(p.ref)}, ${esc(f.label)}</h3><label>Value<input type="text" data-value value="${esc(p.value)}" maxlength="24"></label><div class="pcb-pins">${f.pads.map((s, i) => `<label class="${i === on ? 'on' : ''}"><span>${esc(s.name)}</span><input type="text" list="pcb-netlist" data-pin="${i}" value="${esc(p.nets[i])}" placeholder="not used" maxlength="24" aria-label="Wire on pin ${esc(s.name)}"></label>`).join('')}</div>${buttons(true)}`; }
  $('pcb-netlist').innerHTML = report.nets.map((n) => `<option value="${esc(n.name)}">`).join('');
}
$('pcb-pick').addEventListener('click', (e) => { const what = (e.target as HTMLElement).closest<HTMLElement>('[data-do]')?.dataset.do; if (what === 'rotate') rotate(); if (what === 'remove') { run = null; remove(); } });
$('pcb-pick').addEventListener('change', (e) => {
  const el = e.target as HTMLInputElement; if (!pick || (pick.type !== 'part' && pick.type !== 'pad')) return; const p = board.parts[pick.i], before = freeze(); run = null;
  if (el.dataset.value !== undefined) p.value = el.value.trim(); else if (el.dataset.pin) { const k = Number(el.dataset.pin); p.nets[k] = el.value.trim().toUpperCase().replace(/\s+/g, '_'); el.value = p.nets[k]; if (p.kind === 'button') p.nets[k ^ 1] = p.nets[k]; }
  if (freeze() !== before) { remember(before); changed(el.dataset.pin ? 'Wire changed. Dashed lines show what still needs a track.' : 'Value changed.'); }
});
$('pcb-issues').addEventListener('click', (e) => { const i = (e.target as HTMLElement).closest<HTMLElement>('[data-issue]')?.dataset.issue; if (i) { view = 'layout'; focusAt = report.issues[Number(i)].at; panel(); draw(); } });
for (const ev of ['pointerover', 'focusin'] as const) $('pcb-nets').addEventListener(ev, (e) => { const n = (e.target as HTMLElement).closest<HTMLElement>('[data-net]')?.dataset.net; if (n) { hoverNet = n; draw(); } });
for (const ev of ['pointerleave', 'focusout'] as const) $('pcb-nets').addEventListener(ev, () => { hoverNet = ''; draw(); });

const each = (sel: string, fn: (b: HTMLElement) => void) => document.querySelectorAll<HTMLElement>(sel).forEach((b) => b.addEventListener('click', () => fn(b)));
each('[data-starter]', (b) => { const s = STARTERS.find((q) => q.id === b.dataset.starter)!; remember(); starter = s.id; board = s.make(); run = null; pick = null; changed(s.text); });
each('[data-view]', (b) => { if (run) stop(); view = b.dataset.view as View; hoverNet = ''; panel(); draw(); if (view === 'finished') say(complete() ? (board.parts.some(glows) ? 'Every wire is joined, so the LED lights.' : 'Every wire is joined.') : 'Finish the wiring and this board comes alive.'); else say(NOTES[view]); });
const NOTES: Record<View, string> = { layout: 'Dashed lines are connections still to draw.', finished: '', top: 'Copper on the side the parts sit on.', bottom: 'Copper underneath. The large area is ground.', silk: 'White print, for the person who solders it.', drill: 'Every hole. Amber ones are vias.' };
each('[data-side]', (b) => { if (Number(b.dataset.side) !== layer) flip(); });
each('[data-width]', (b) => { width = Number(b.dataset.width); if (pick?.type === 'track') { remember(); board.tracks[pick.i].w = width; changed('Track width changed.'); } else { panel(); draw(); } });
each('[data-add]', (b) => {
  const kind = b.dataset.add!, f = FOOTPRINTS[kind]; if (board.parts.length >= 60) { say('This board is full.'); return; } remember();
  let n = 1; while (board.parts.some((p) => p.ref === f.prefix + n)) n++;
  const p: Part = { ref: f.prefix + n, kind, value: f.value, x: snap(board.w / 2), y: snap(board.h / 2), rot: 0, nets: f.pads.map(() => '') };
  free: for (let y = f.h / 2 + 1; y < board.h - f.h / 2; y += 1) for (let x = f.w / 2 + 1; x < board.w - f.w / 2; x += 1) if (board.parts.every((q) => { const [w, h] = sizeOf(q); return Math.abs(q.x - x) > (w + f.w) / 2 + 0.5 || Math.abs(q.y - y) > (h + f.h) / 2 + 0.5; })) { p.x = snap(x); p.y = snap(y); break free; }
  board.parts.push(p); pick = { type: 'part', i: board.parts.length - 1 }; run = null; view = 'layout'; changed(`${p.ref} added. Name the wire on each of its pins.`);
});
$('pcb-undo').addEventListener('click', undo);
$('pcb-clear').addEventListener('click', () => { remember(); run = null; pick = null; board.tracks = []; board.vias = []; changed('All tracks cleared.'); });
$('pcb-auto').addEventListener('click', () => {
  if (run) stop(); if (!report.missing.length) { say('Everything is already connected.'); return; } remember(); const got = autoroute(board, width); board = got.board; pick = null; view = 'layout';
  changed(got.left ? `${got.left} could not be reached. Move parts apart, choose a thinner track, or draw them yourself.` : 'All connected. Look at the finished board, or change a track and make it yours.');
});
input('pcb-pour').addEventListener('change', (e) => { remember(); board.pour = (e.target as HTMLInputElement).checked; changed(board.pour ? 'The bottom is flooded with ground, so ground pins join by themselves.' : 'No ground pour. Every ground pin now needs a track.'); });
for (const [id, side, hi] of [['pcb-w', 'w', 100], ['pcb-h', 'h', 80]] as const) input(id).addEventListener('change', (e) => { const v = Math.round(Number((e.target as HTMLInputElement).value)); remember(); board[side] = Math.max(15, Math.min(hi, v || board[side])); run = null; changed(`Board is ${board.w} × ${board.h} mm.`); });
$('pcb-share').addEventListener('click', async () => {
  const code = btoa(String.fromCharCode(...new TextEncoder().encode(freeze()))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''), url = `${location.origin}${location.pathname}#b=${code}`;
  try { await navigator.clipboard.writeText(url); say('Link copied. The whole board is inside it.'); } catch { history.replaceState(null, '', url); say('The link is in the address bar. The whole board is inside it.'); }
});

/* ---------------- impedance ---------------- */
function impedance(): void {
  const w = Number(input('imp-w').value), h = Number(input('imp-h').value), t = Number(input('imp-t').value) / 1000, z = microstripZ0(w, h, t);
  $('imp-w-read').textContent = `${w.toFixed(2)} mm`; $('imp-h-read').textContent = `${h.toFixed(2)} mm`; $('imp-t-read').textContent = `${Math.round(t * 1000)} µm`;
  const eeff = (4.2 + 1) / 2 + (4.2 - 1) / 2 / Math.sqrt(1 + (12 * h) / w);
  $('imp-verdict').textContent = Math.abs(z - 50) < 2.5 ? 'On target for a 50 Ω signal' : z > 50 ? 'Too high for 50 Ω. Widen the track or bring ground closer.' : 'Too low for 50 Ω. Narrow the track or move ground away.'; $('imp-verdict').dataset.state = Math.abs(z - 50) < 2.5 ? 'good' : Math.abs(z - 50) < 10 ? 'fair' : 'poor';
  const fig = (n: string, v: string, u: string, note: string) => `<div><span>${n}</span><b>${v}<small> ${u}</small></b><i>${note}</i></div>`;
  $('imp-out').innerHTML = fig('Impedance', z.toFixed(1), 'Ω', 'what a fast edge sees') + fig('Delay', ((Math.sqrt(eeff) / 299.792458) * 1e4).toFixed(0), 'ps', 'for every 10 mm') + fig('Current', trackAmps(w, 10, t).toFixed(1), 'A', 'for 10 °C of warming') + fig('Resistance', (trackOhms(100, w, t) * 1000).toFixed(0), 'mΩ', 'for every 100 mm');
  const el = $('imp-canvas') as HTMLCanvasElement, c = el.getContext('2d')!, W = el.clientWidth || 900, H = 320, k = Math.min(3, window.devicePixelRatio || 1);
  if (el.width !== Math.round(W * k)) { el.width = Math.round(W * k); el.height = Math.round(H * k); } c.setTransform(k, 0, 0, k, 0, 0); c.fillStyle = '#0e1215'; c.fillRect(0, 0, W, H);
  const s = Math.min((W * 0.5) / 1, 190 / 0.6), gy = H - 60, ty = gy - h * s, half = (w * s) / 2, cx = W / 2;
  c.fillStyle = '#143a2f'; c.fillRect(24, ty, W - 48, h * s); c.fillStyle = BOTTOM; c.fillRect(24, gy, W - 48, 10);
  c.lineWidth = 1.3; const n = 11; for (let i = 0; i <= n; i++) { const u = (i / n) * 2 - 1, edge = Math.max(0, Math.abs(u) - 0.6) / 0.4, x0 = cx + u * half, x1 = x0 + Math.sign(u) * edge ** 1.4 * h * s * 1.3; c.strokeStyle = `rgba(45,224,196,${0.85 - edge * 0.5})`; c.beginPath(); c.moveTo(x0, ty); c.quadraticCurveTo(x0 + (x1 - x0) * 0.95, ty + h * s * 0.25, x1, gy); c.stroke(); }
  c.fillStyle = TOP; c.fillRect(cx - half, ty - Math.max(3, t * s), w * s, Math.max(3, t * s));
  const lab = (tx: string, x: number, y: number, col = '#a3b0b6', al: CanvasTextAlign = 'left') => { c.font = `500 13px ${FONT}`; c.fillStyle = col; c.textAlign = al; c.fillText(tx, x, y); };
  lab(`Track, ${w.toFixed(2)} mm`, cx, ty - t * s - 12, '#f3f6f7', 'center'); lab('Ground plane', 34, gy + 28); if (h * s > 22) lab(`FR-4 board, ${h.toFixed(2)} mm`, 34, ty + (h * s) / 2 + 5, '#8fb3a5'); lab('Drawn to scale. Green lines: the electric field.', W - 34, gy + 28, '#a3b0b6', 'right');
}
for (const id of ['imp-w', 'imp-h', 'imp-t']) input(id).addEventListener('input', impedance);
$('imp-solve').addEventListener('click', () => { const h = Number(input('imp-h').value), t = Number(input('imp-t').value) / 1000; let lo = 0.05, hi = 3; for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (microstripZ0(m, h, t) > 50) lo = m; else hi = m; } input('imp-w').value = lo.toFixed(2); impedance(); });

/* ---------------- pages and start ---------------- */
function show(): void {
  const hash = location.hash.slice(1), name = ['impedance', 'rules'].includes(hash) ? hash : 'board';
  document.querySelectorAll<HTMLElement>('.rf-bench').forEach((s) => { s.hidden = s.id !== name; });
  document.querySelectorAll<HTMLAnchorElement>('.rf-nav a').forEach((a) => { if (a.hash === `#${name}`) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); });
  if (hash.startsWith('b=')) load(hash.slice(2)); if (name === 'impedance') impedance(); else if (name === 'board') draw(); if (hash) window.scrollTo(0, 0);
}
function load(code: string): void {
  let got: Board | null = null; try { got = readBoard(JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(code.replace(/-/g, '+').replace(/_/g, '/')), (ch) => ch.charCodeAt(0))))); } catch { /* not a board */ }
  history.replaceState(null, '', location.pathname); if (!got) { say('That link does not hold a board this page can read.'); return; } remember(); board = got; starter = ''; run = null; pick = null; changed('Board opened from the link. Undo returns to yours.');
}
try { const kept = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { starter: string; board: unknown } | null, b = kept && readBoard(kept.board); if (kept && b) { board = b; starter = String(kept.starter); report = check(board); say('Your board, as you left it.'); } } catch { /* nothing kept */ }
panel(); show(); window.addEventListener('hashchange', show); window.addEventListener('resize', () => { if (!$('impedance').hidden) impedance(); else draw(); }); void document.fonts?.ready.then(draw);
setInterval(() => { if (view === 'finished' && !document.hidden && complete() && !matchMedia('(prefers-reduced-motion: reduce)').matches) { lit = !lit; draw(); } else lit = true; }, 600);

declare global { interface Window { __pcb?: unknown } }
window.__pcb = { state: () => ({ board, report, layer, run: !!run, view }), pad: (ref: string, i: number) => { const p = board.parts.find((q) => q.ref === ref)!, [x, y] = padAt(p, i), r = canvas.getBoundingClientRect(); return [r.left + X(x), r.top + Y(y)]; }, at: (x: number, y: number) => { const r = canvas.getBoundingClientRect(); return [r.left + X(x), r.top + Y(y)]; } };
