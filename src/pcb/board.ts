/**
 * A two-layer board in millimetres: parts, tracks, vias and a ground pour,
 * with connectivity, design rules and an autorouter worked out from the
 * real copper shapes. Pure module, tested in tests/correctness-tests.ts.
 */
export type Pt = [number, number];
export type Layer = 0 | 1; // 0 top, 1 bottom

export interface PadShape { x: number; y: number; name: string }
export interface Footprint { label: string; prefix: string; w: number; h: number; pads: PadShape[]; value: string }
export interface Part { ref: string; kind: string; value: string; x: number; y: number; rot: 0 | 1 | 2 | 3; nets: string[] }
export interface Track { net: string; layer: Layer; w: number; pts: Pt[] }
export interface Via { x: number; y: number; net: string }
export interface Board { w: number; h: number; parts: Part[]; tracks: Track[]; vias: Via[]; pour: boolean }

export const PAD_R = 0.9, PAD_DRILL = 0.45, VIA_R = 0.45, VIA_DRILL = 0.2;
export const RULES = { clearance: 0.25, edge: 0.5, pour: 0.3 };

const dip8: PadShape[] = ['RESET', 'PB3', 'PB4', 'GND', 'PB0', 'PB1', 'PB2', 'VCC']
  .map((name, i) => i < 4 ? { name, x: -3.81, y: -3.81 + i * 2.54 } : { name, x: 3.81, y: 3.81 - (i - 4) * 2.54 });
const row = (names: string[], pitch: number): PadShape[] => names.map((name, i) => ({ name, x: (i - (names.length - 1) / 2) * pitch, y: 0 }));
export const FOOTPRINTS: Record<string, Footprint> = {
  mcu: { label: 'ATtiny85', prefix: 'U', w: 10.2, h: 10.2, pads: dip8, value: 'ATtiny85' },
  resistor: { label: 'Resistor', prefix: 'R', w: 12.4, h: 2.8, pads: row(['1', '2'], 10.16), value: '330 Ω' },
  capacitor: { label: 'Capacitor', prefix: 'C', w: 7.2, h: 2.8, pads: row(['1', '2'], 5.08), value: '100 nF' },
  led: { label: 'LED', prefix: 'D', w: 6, h: 6, pads: row(['A', 'K'], 2.54), value: 'Red' },
  button: { label: 'Button', prefix: 'SW', w: 8.6, h: 6.6, pads: [{ name: '1', x: -3.25, y: -2.25 }, { name: '1', x: 3.25, y: -2.25 }, { name: '2', x: -3.25, y: 2.25 }, { name: '2', x: 3.25, y: 2.25 }], value: 'Push' },
  header2: { label: 'Header, 2 pins', prefix: 'J', w: 5.2, h: 2.7, pads: row(['1', '2'], 2.54), value: 'Power' },
  header4: { label: 'Header, 4 pins', prefix: 'J', w: 10.3, h: 2.7, pads: row(['1', '2', '3', '4'], 2.54), value: 'Sensor' },
};

export const turn = ([x, y]: Pt, rot: number): Pt => rot === 0 ? [x, y] : rot === 1 ? [-y, x] : rot === 2 ? [-x, -y] : [y, -x];
export const padAt = (p: Part, i: number): Pt => { const s = FOOTPRINTS[p.kind].pads[i], [x, y] = turn([s.x, s.y], p.rot); return [p.x + x, p.y + y]; };
export const sizeOf = (p: Part): Pt => { const f = FOOTPRINTS[p.kind]; return p.rot % 2 ? [f.h, f.w] : [f.w, f.h]; };

export function pointSeg(p: Pt, a: Pt, b: Pt): number {
  const vx = b[0] - a[0], vy = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / (vx * vx + vy * vy || 1)));
  return Math.hypot(p[0] - a[0] - t * vx, p[1] - a[1] - t * vy);
}
const side = (a: Pt, b: Pt, c: Pt) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
/** Shortest distance between two segments; 0 when they cross. */
export function segSeg(a: Pt, b: Pt, c: Pt, d: Pt): number {
  if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return 0;
  return Math.min(pointSeg(a, c, d), pointSeg(b, c, d), pointSeg(c, a, b), pointSeg(d, a, b));
}

/** One piece of copper: a segment with round ends. */
export interface Copper { net: string; layer: Layer | 2; a: Pt; b: Pt; r: number; name: string; pad?: string }
export function copperOf(board: Board): Copper[] {
  const out: Copper[] = [];
  for (const p of board.parts) FOOTPRINTS[p.kind].pads.forEach((s, i) => {
    const at = padAt(p, i), id = `${p.ref}.${i + 1}`;
    out.push({ net: p.nets[i] || `unused ${id}`, layer: 2, a: at, b: at, r: PAD_R, name: `${p.ref} pin ${s.name}`, pad: id });
  });
  for (const v of board.vias) out.push({ net: v.net, layer: 2, a: [v.x, v.y], b: [v.x, v.y], r: VIA_R, name: `a ${v.net} via` });
  for (const t of board.tracks) for (let i = 1; i < t.pts.length; i++) out.push({ net: t.net, layer: t.layer, a: t.pts[i - 1], b: t.pts[i], r: t.w / 2, name: `the ${t.net} track` });
  return out;
}
const meets = (p: Copper, q: Copper) => p.layer === 2 || q.layer === 2 || p.layer === q.layer;
const gapOf = (p: Copper, q: Copper) => segSeg(p.a, p.b, q.a, q.b) - p.r - q.r;

/* ---------------- ground pour, on the bottom ---------------- */
const CELL = 0.25;
export interface Pour { nx: number; ny: number; region: Int16Array; count: number }
/** Paints every cell closer than `reach` to a segment. */
function paint(map: Uint8Array, nx: number, ny: number, a: Pt, b: Pt, reach: number): void {
  const i0 = Math.max(0, Math.floor((Math.min(a[0], b[0]) - reach) / CELL)), i1 = Math.min(nx - 1, Math.ceil((Math.max(a[0], b[0]) + reach) / CELL));
  const j0 = Math.max(0, Math.floor((Math.min(a[1], b[1]) - reach) / CELL)), j1 = Math.min(ny - 1, Math.ceil((Math.max(a[1], b[1]) + reach) / CELL));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (pointSeg([i * CELL, j * CELL], a, b) < reach) map[j * nx + i] = 1;
}
export function pourOf(board: Board, copper = copperOf(board)): Pour {
  const nx = Math.round(board.w / CELL) + 1, ny = Math.round(board.h / CELL) + 1, blocked = new Uint8Array(nx * ny), region = new Int16Array(nx * ny).fill(-1);
  for (const c of copper) if (c.net !== 'GND' && c.layer !== 0) paint(blocked, nx, ny, c.a, c.b, c.r + RULES.pour);
  const inset = Math.ceil(RULES.edge / CELL);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (i < inset || j < inset || i >= nx - inset || j >= ny - inset) blocked[j * nx + i] = 1;
  let count = 0;
  for (let s = 0; s < region.length; s++) {
    if (blocked[s] || region[s] >= 0) continue;
    const stack = [s]; region[s] = count;
    while (stack.length) {
      const at = stack.pop()!, i = at % nx;
      for (const n of [i > 0 ? at - 1 : -1, i < nx - 1 ? at + 1 : -1, at - nx, at + nx]) if (n >= 0 && n < region.length && !blocked[n] && region[n] < 0) { region[n] = count; stack.push(n); }
    }
    count++;
  }
  return { nx, ny, region, count };
}

/* ---------------- what is joined to what ---------------- */
export interface Missing { net: string; from: Pt; to: Pt }
export interface Issue { kind: 'short' | 'close' | 'edge' | 'overlap' | 'outside'; text: string; at: Pt }
export interface Report { missing: Missing[]; issues: Issue[]; links: number; nets: { name: string; joined: boolean }[]; pour: Pour | null }

export function check(board: Board): Report {
  const copper = copperOf(board), n = copper.length, pour = board.pour ? pourOf(board, copper) : null;
  const parent = Array.from({ length: n + (pour?.count ?? 0) }, (_, i) => i);
  const root = (i: number): number => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  const issues: Issue[] = [], seen = new Set<string>();
  const report = (kind: Issue['kind'], text: string, at: Pt) => { if (!seen.has(text)) { seen.add(text); issues.push({ kind, text, at }); } };
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const p = copper[i], q = copper[j]; if (!meets(p, q)) continue;
    const gap = gapOf(p, q);
    if (p.net === q.net) { if (gap <= 1e-6) parent[root(i)] = root(j); continue; }
    if (gap >= RULES.clearance - 1e-6) continue;
    const at = nearest(p, q);
    if (gap <= 1e-6) report('short', `${cap(p.name)} touches ${q.name}. That is a short circuit.`, at);
    else report('close', `${cap(p.name)} is ${gap.toFixed(2)} mm from ${q.name}. The factory needs ${RULES.clearance} mm.`, at);
  }
  if (pour) copper.forEach((c, i) => {
    if (c.net !== 'GND' || c.layer === 0) return;
    const cell = Math.round(c.a[1] / CELL) * pour.nx + Math.round(c.a[0] / CELL), r = pour.region[cell] ?? -1;
    if (r >= 0) parent[root(i)] = root(n + r);
  });
  for (const c of copper) {
    const room = Math.min(c.a[0], c.b[0], c.a[1], c.b[1], board.w - Math.max(c.a[0], c.b[0]), board.h - Math.max(c.a[1], c.b[1])) - c.r;
    if (room < RULES.edge - 1e-6 && !c.pad) report('edge', `${cap(c.name)} runs too close to the edge of the board.`, c.a);
  }
  board.parts.forEach((p, i) => {
    const [w, h] = sizeOf(p);
    if (p.x - w / 2 < -1e-6 || p.y - h / 2 < -1e-6 || p.x + w / 2 > board.w + 1e-6 || p.y + h / 2 > board.h + 1e-6) report('outside', `${p.ref} hangs over the edge of the board.`, [p.x, p.y]);
    for (const q of board.parts.slice(i + 1)) { const [v, u] = sizeOf(q); if (Math.abs(p.x - q.x) < (w + v) / 2 - 1e-6 && Math.abs(p.y - q.y) < (h + u) / 2 - 1e-6) report('overlap', `${p.ref} and ${q.ref} are on top of each other.`, [(p.x + q.x) / 2, (p.y + q.y) / 2]); }
  });
  // Shortest missing links, joining the groups of each net one at a time.
  const missing: Missing[] = [], nets: Report['nets'] = []; let links = 0;
  for (const name of [...new Set(board.parts.flatMap((p) => p.nets).filter(Boolean))].sort()) {
    const pads = copper.map((c, i) => ({ c, i })).filter(({ c }) => c.pad && c.net === name); if (pads.length < 2) continue;
    links += pads.length - 1; const before = missing.length;
    const pairs = pads.flatMap((p, k) => pads.slice(k + 1).map((q) => ({ p, q, d: Math.hypot(p.c.a[0] - q.c.a[0], p.c.a[1] - q.c.a[1]) }))).sort((x, y) => x.d - y.d);
    for (const { p, q } of pairs) if (root(p.i) !== root(q.i)) { parent[root(p.i)] = root(q.i); missing.push({ net: name, from: p.c.a, to: q.c.a }); }
    nets.push({ name, joined: missing.length === before });
  }
  return { missing, issues, links, nets, pour };
}
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
function nearest(p: Copper, q: Copper): Pt {
  let best: Pt = p.a, d = Infinity;
  for (let i = 0; i <= 24; i++) { const at: Pt = [p.a[0] + (p.b[0] - p.a[0]) * i / 24, p.a[1] + (p.b[1] - p.a[1]) * i / 24], e = pointSeg(at, q.a, q.b); if (e < d) { d = e; best = at; } }
  return best;
}
/** True when a new piece of copper would keep its distance from every other net. */
export function clear(copper: Copper[], c: Copper): boolean { return copper.every((q) => q.net === c.net || !meets(c, q) || gapOf(c, q) >= RULES.clearance - 1e-6); }

/** A straight run and a 45 degree run from a to b, straight part first. */
export function dogleg(a: Pt, b: Pt): Pt[] {
  const dx = b[0] - a[0], dy = b[1] - a[1], diag = Math.min(Math.abs(dx), Math.abs(dy));
  const corner: Pt = Math.abs(dx) > Math.abs(dy) ? [b[0] - Math.sign(dx) * diag, a[1]] : [a[0], b[1] - Math.sign(dy) * diag];
  return tidy([a, corner, b]);
}
/** Drops repeated points and points in the middle of a straight run. */
export function tidy(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    const q = out[out.length - 1]; if (q && Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-6) continue;
    const o = out[out.length - 2]; if (o && Math.abs(side(o, q, p)) < 1e-6 && (p[0] - q[0]) * (q[0] - o[0]) + (p[1] - q[1]) * (q[1] - o[1]) > 0) out.pop();
    out.push(p);
  }
  return out;
}

/* ---------------- autorouter: A* on both layers ---------------- */
const STEPS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
function route(board: Board, link: Missing, w: number): { tracks: Track[]; vias: Via[] } | null {
  const nx = Math.round(board.w / CELL) + 1, ny = Math.round(board.h / CELL) + 1, size = nx * ny;
  const wall = [new Uint8Array(size), new Uint8Array(size)], noVia = new Uint8Array(size);
  for (const c of copperOf(board)) {
    if (c.pad) paint(noVia, nx, ny, c.a, c.b, c.r + VIA_R + RULES.clearance); // never drill through a pad
    if (c.net === link.net) continue;
    // Half a cell extra, because pads sit between grid points.
    for (const l of [0, 1] as const) if (c.layer === 2 || c.layer === l) paint(wall[l], nx, ny, c.a, c.b, c.r + w / 2 + RULES.clearance + 0.01);
    paint(noVia, nx, ny, c.a, c.b, c.r + VIA_R + RULES.clearance + 0.01);
  }
  const inset = Math.ceil((RULES.edge + VIA_R) / CELL), open = (i: number, j: number) => i >= inset && j >= inset && i < nx - inset && j < ny - inset;
  const cell = (p: Pt): Pt => [Math.round(p[0] / CELL), Math.round(p[1] / CELL)], [si, sj] = cell(link.from), [ti, tj] = cell(link.to);
  const cost = new Float32Array(size * 2).fill(Infinity), back = new Int32Array(size * 2).fill(-1), heading = new Int8Array(size * 2).fill(-1);
  const guess = (i: number, j: number) => { const x = Math.abs(i - ti), y = Math.abs(j - tj); return Math.max(x, y) + 0.4142 * Math.min(x, y); };
  const heap: [number, number][] = [];
  const push = (f: number, s: number) => { let k = heap.length; heap.push([f, s]); while (k) { const p = (k - 1) >> 1; if (heap[p][0] <= f) break; heap[k] = heap[p]; k = p; } heap[k] = [f, s]; };
  const pop = (): number => {
    const top = heap[0][1], last = heap.pop()!; if (!heap.length) return top;
    let k = 0; for (;;) { let c = 2 * k + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++; if (heap[c][0] >= last[0]) break; heap[k] = heap[c]; k = c; } heap[k] = last; return top;
  };
  for (const l of [0, 1]) { const s = l * size + sj * nx + si; cost[s] = l * 0.5; push(guess(si, sj), s); }
  const done = new Uint8Array(size * 2); let end = -1;
  while (heap.length) {
    const s = pop(); if (done[s]) continue; done[s] = 1;
    const l = s >= size ? 1 : 0, at = s - l * size, i = at % nx, j = (at - i) / nx;
    if (i === ti && j === tj) { end = s; break; }
    const visit = (n: number, c: number, dir: number, ni: number, nj: number) => { if (c < cost[n]) { cost[n] = c; back[n] = s; heading[n] = dir; push(c + guess(ni, nj), n); } };
    STEPS.forEach(([dx, dy], dir) => {
      const ni = i + dx, nj = j + dy; if (!open(ni, nj)) return;
      const n = nj * nx + ni; if (wall[l][n]) return;
      const bend = heading[s] < 0 ? 0 : Math.min((dir - heading[s] + 8) % 8, (heading[s] - dir + 8) % 8); if (bend > 2) return;
      visit(l * size + n, cost[s] + (dx && dy ? 1.4142 : 1) + bend * 1.5 + (l && board.pour ? 0.25 : 0), dir, ni, nj);
    });
    if (!noVia[at]) visit((1 - l) * size + at, cost[s] + 30, -1, i, j);
  }
  if (end < 0) return null;
  const tracks: Track[] = [], vias: Via[] = []; let run: Pt[] = [link.to], layer = (end >= size ? 1 : 0) as Layer;
  for (let s = end; s >= 0; s = back[s]) {
    const l = (s >= size ? 1 : 0) as Layer, at = s - l * size, p: Pt = [(at % nx) * CELL, Math.floor(at / nx) * CELL];
    if (l !== layer) { tracks.push({ net: link.net, layer, w, pts: tidy(run) }); vias.push({ x: p[0], y: p[1], net: link.net }); run = [p]; layer = l; }
    else if (s !== end && back[s] >= 0) run.push(p); // the pad centres stand in for the two end cells
  }
  run.push(link.from); tracks.push({ net: link.net, layer, w, pts: tidy(run) });
  return { tracks: tracks.filter((t) => t.pts.length > 1), vias };
}

/** Routes everything still missing. Tries several orders and keeps the best. */
export function autoroute(board: Board, w = 0.4): { board: Board; left: number } {
  let best = board, left = check(board).missing.length;
  for (let attempt = 0; attempt < 8 && left; attempt++) {
    let b: Board = { ...board, tracks: [...board.tracks], vias: [...board.vias] }, seed = attempt * 7919 + 1; const failed = new Set<string>();
    const weight = new Map<string, number>(), key = (m: Missing) => `${m.net}:${m.from}:${m.to}`;
    for (let guard = 0; guard < 80; guard++) {
      const todo = check(b).missing.filter((m) => !failed.has(key(m))); if (!todo.length) break;
      const rank = (m: Missing) => { if (!weight.has(key(m))) { seed = (seed * 16807) % 2147483647; weight.set(key(m), Math.hypot(m.to[0] - m.from[0], m.to[1] - m.from[1]) * (attempt ? 0.3 + (seed / 2147483647) * 1.7 : 1)); } return weight.get(key(m))!; };
      const next = todo.sort((p, q) => rank(p) - rank(q))[0], got = route(b, next, w);
      if (!got) { failed.add(key(next)); continue; }
      b = { ...b, tracks: [...b.tracks, ...got.tracks], vias: [...b.vias, ...got.vias] };
    }
    const now = check(b).missing.length; if (now < left) { best = b; left = now; }
  }
  return { board: best, left };
}

/* ---------------- track facts ---------------- */
export const trackLength = (pts: Pt[]) => pts.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);
/** Resistance of 35 um copper at 20 C, ohms. */
export const trackOhms = (lengthMm: number, widthMm: number, thickMm = 0.035) => (1.724e-5 * lengthMm) / (widthMm * thickMm);
/** IPC-2221 current for an outer track, amps, at the given temperature rise. */
export const trackAmps = (widthMm: number, riseC = 10, thickMm = 0.035) => 0.048 * riseC ** 0.44 * ((widthMm * thickMm) / 0.00064516) ** 0.725;

/* ---------------- starting points ---------------- */
const part = (ref: string, kind: string, x: number, y: number, nets: string[], value = FOOTPRINTS[kind].value, rot: Part['rot'] = 0): Part => ({ ref, kind, value, x, y, rot, nets });
const board = (w: number, h: number, parts: Part[]): Board => ({ w, h, parts, tracks: [], vias: [], pour: true });
export const STARTERS: { id: string; name: string; text: string; make: () => Board }[] = [
  { id: 'blink', name: 'Blinking LED', text: 'A tiny controller, a resistor and an LED. Start here.', make: () => board(50, 32, [
    part('J1', 'header2', 6, 16, ['VCC', 'GND'], 'Power', 1), part('C1', 'capacitor', 14, 25, ['VCC', 'GND']),
    part('U1', 'mcu', 21, 13, ['', '', '', 'GND', 'LED_DRIVE', '', '', 'VCC']), part('R1', 'resistor', 38, 23, ['LED_DRIVE', 'LED_A']), part('D1', 'led', 40, 9, ['LED_A', 'GND'])]) },
  { id: 'button', name: 'Button and two LEDs', text: 'One input, two outputs. Tracks begin to get in each other’s way.', make: () => board(60, 38, [
    part('J1', 'header2', 6, 19, ['VCC', 'GND'], 'Power', 1), part('C1', 'capacitor', 14, 31, ['VCC', 'GND']), part('U1', 'mcu', 24, 17, ['', '', 'BUTTON', 'GND', 'RED_DRIVE', 'GREEN_DRIVE', '', 'VCC']),
    part('SW1', 'button', 14, 6, ['BUTTON', 'BUTTON', 'GND', 'GND']), part('R1', 'resistor', 42, 25, ['RED_DRIVE', 'RED_A']), part('R2', 'resistor', 42, 12, ['GREEN_DRIVE', 'GREEN_A']),
    part('D1', 'led', 53, 31, ['RED_A', 'GND']), part('D2', 'led', 53, 6, ['GREEN_A', 'GND'], 'Green')]) },
  { id: 'sensor', name: 'I²C sensor', text: 'Two shared bus wires, each with a pull-up resistor.', make: () => board(56, 36, [
    part('J1', 'header2', 6, 18, ['VCC', 'GND'], 'Power', 1), part('C1', 'capacitor', 15, 30, ['VCC', 'GND']), part('U1', 'mcu', 22, 16, ['', '', '', 'GND', 'SDA', '', 'SCL', 'VCC']),
    part('R1', 'resistor', 40, 6, ['VCC', 'SCL'], '4.7 kΩ'), part('R2', 'resistor', 38, 29, ['VCC', 'SDA'], '4.7 kΩ'), part('J2', 'header4', 51, 18, ['VCC', 'GND', 'SCL', 'SDA'], 'Sensor', 1)]) },
  { id: 'empty', name: 'Empty board', text: 'Your own circuit. Add parts, then name the wire on each pin.', make: () => board(50, 32, [part('J1', 'header2', 6, 16, ['VCC', 'GND'], 'Power', 1)]) },
];
/** Warming in °C of an outer track carrying this current: IPC-2221 solved for temperature. */
export const trackRise = (amps: number, widthMm: number, thickMm = 0.035) => (amps / (0.048 * ((widthMm * thickMm) / 0.00064516) ** 0.725)) ** (1 / 0.44);
