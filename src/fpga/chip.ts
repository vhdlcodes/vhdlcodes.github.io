/**
 * A small FPGA, and the tools that put a design on it: technology mapping
 * into 4-input tables, annealed placement, negotiated routing on real
 * tracks, and timing. The chip is ours, laid out like the textbook island
 * FPGA; the algorithms are the standard ones, just at a size you can see.
 */
import { gateCount, synthesise, SynthError, type Netlist } from './synth.js';

export const COLS = 10, ROWS = 7, TRACKS = 6, K = 4;
export const SITES = COLS * ROWS;
/** Nanoseconds. Round numbers of the right size for a small, slow, older chip. */
export const DELAY = { pad: 0.6, lut: 0.4, segment: 0.3, pin: 0.1, clockToQ: 0.3, setup: 0.1 };

/* ---------- mapping ---------- */
export interface Block {
  id: number;
  /** The net this block drives. */
  net: string;
  /** Nets feeding the table, in table order: the first is the lowest index bit. */
  inputs: string[];
  /** 16 configuration bits. */
  table: number[];
  ff: boolean;
  init: number;
}
export interface Mapped {
  net: Netlist;
  gates: number;
  blocks: Block[];
  pads: { name: string; dir: 'in' | 'out'; net: string }[];
}

interface Cut { leaves: number[]; depth: number; flow: number }

export function mapDesign(net: Netlist): Mapped {
  const G = net.gates;
  const isLeaf = (n: number) => G[n].op === 'in' || G[n].op === 'ff';
  const roots = [...net.outputs.map((o) => o.gate), ...net.ffs.map((f) => f.d)];
  const order: number[] = [], fan = new Map<number, number>(), seen = new Set<number>();
  const visit = (n: number) => { if (seen.has(n)) return; seen.add(n); for (const f of G[n].f) { fan.set(f, (fan.get(f) ?? 0) + 1); visit(f); } order.push(n); };
  roots.forEach((n) => { fan.set(n, (fan.get(n) ?? 0) + 1); visit(n); });

  // Every way to cover a gate with one 4-input table, best few kept
  const cuts = new Map<number, Cut[]>();
  const best = (n: number) => cuts.get(n)![0];
  for (const n of order) {
    if (n < 2) continue;
    if (isLeaf(n)) { cuts.set(n, [{ leaves: [n], depth: 0, flow: 0 }]); continue; }
    let sets: number[][] = [[]];
    for (const f of G[n].f) {
      if (f < 2) continue;
      const next = new Map<string, number[]>();
      const options = [[f], ...cuts.get(f)!.map((c) => c.leaves)];
      for (const a of sets) for (const b of options) {
        const u = [...new Set([...a, ...b])].sort((x, y) => x - y);
        if (u.length <= K) next.set(u.join(), u);
      }
      sets = [...next.values()];
    }
    const mine = sets.map((leaves): Cut => ({
      leaves,
      depth: 1 + Math.max(0, ...leaves.map((l) => best(l).depth)),
      flow: (1 + leaves.reduce((s, l) => s + best(l).flow, 0)) / Math.max(1, fan.get(n) ?? 1),
    }));
    mine.sort((a, b) => a.depth - b.depth || a.flow - b.flow || a.leaves.length - b.leaves.length);
    cuts.set(n, mine.slice(0, 24));
  }

  // Choose tables from the outputs back: smallest one that does not slow the design down
  const depth = Math.max(0, ...roots.filter((n) => n > 1).map((n) => best(n).depth));
  const need = new Map<number, number>();
  roots.forEach((n) => need.set(n, depth));
  const chosen = new Map<number, number[]>();
  for (const n of [...order].reverse()) {
    if (n < 2 || isLeaf(n) || !need.has(n)) continue;
    const limit = need.get(n)!;
    const pick = cuts.get(n)!.filter((c) => c.depth <= limit).sort((a, b) => a.flow - b.flow || a.leaves.length - b.leaves.length)[0];
    chosen.set(n, pick.leaves);
    for (const l of pick.leaves) need.set(l, Math.min(need.get(l) ?? Infinity, limit - 1));
  }

  const truth = (n: number, leaves: number[]): number[] => Array.from({ length: 1 << K }, (_, row) => {
    const memo = new Map<number, number>([[0, 0], [1, 1]]);
    leaves.forEach((l, i) => memo.set(l, (row >> i) & 1));
    const at = (x: number): number => {
      const k = memo.get(x);
      if (k !== undefined) return k;
      const { op, f } = G[x];
      const v = op === 'not' ? 1 - at(f[0]) : op === 'and' ? at(f[0]) & at(f[1]) : op === 'or' ? at(f[0]) | at(f[1]) : op === 'xor' ? at(f[0]) ^ at(f[1]) : at(f[0]) ? at(f[1]) : at(f[2]);
      memo.set(x, v);
      return v;
    };
    return at(n);
  });

  // Names: a flip-flop or port keeps its own, the rest take the wire's name or a number
  const used = new Set<string>([...net.inputs.map((i) => i.name), ...net.ffs.map((f) => f.name)]);
  const unique = (want: string | undefined) => {
    let name = want ?? 'n1';
    for (let i = 1; used.has(name); i++) name = want ? `${want}_${i}` : `n${i}`;
    used.add(name);
    return name;
  };
  const netOf = new Map<number, string>();
  for (const n of order) if (isLeaf(n)) netOf.set(n, G[n].name!);
  const blocks: Block[] = [];
  const push = (b: Omit<Block, 'id'>) => blocks.push({ id: blocks.length, ...b });
  const same = new Array<number>(16).fill(0).map((_, i) => i & 1);
  const outputsOf = (n: number) => net.outputs.filter((o) => o.gate === n);
  const uses = new Map<number, number>();
  for (const leaves of chosen.values()) for (const l of leaves) uses.set(l, (uses.get(l) ?? 0) + 1);
  for (const r of roots) uses.set(r, (uses.get(r) ?? 0) + 1);
  const packed = new Map<number, (typeof net.ffs)[number]>();
  for (const f of net.ffs) if (chosen.has(f.d) && uses.get(f.d) === 1) packed.set(f.d, f);
  for (const n of order) if (chosen.has(n) && !packed.has(n)) netOf.set(n, unique(G[n].name ?? outputsOf(n)[0]?.name));
  for (const n of order) {
    if (!chosen.has(n)) continue;
    const f = packed.get(n), leaves = chosen.get(n)!;
    push({ net: f ? f.name : netOf.get(n)!, inputs: leaves.map((l) => netOf.get(l)!), table: truth(n, leaves), ff: !!f, init: f?.init ?? 0 });
  }
  const fixed = new Map<number, string>();
  const constant = (v: number, want?: string) => {
    if (!fixed.has(v)) { const name = unique(want ?? `always_${v}`); push({ net: name, inputs: [], table: new Array<number>(16).fill(v), ff: false, init: 0 }); fixed.set(v, name); }
    return fixed.get(v)!;
  };
  for (const f of net.ffs) {
    if (packed.get(f.d) === f) continue;
    push({ net: f.name, inputs: f.d < 2 ? [] : [netOf.get(f.d)!], table: f.d < 2 ? new Array<number>(16).fill(f.d) : [...same], ff: true, init: f.init });
  }
  const pads: Mapped['pads'] = net.inputs.map((i) => ({ name: i.name, dir: 'in', net: i.name }));
  for (const o of net.outputs) pads.push({ name: o.name, dir: 'out', net: o.gate < 2 ? constant(o.gate) : netOf.get(o.gate)! });
  return { net, gates: gateCount(net), blocks, pads };
}

/* ---------- placing ---------- */
export interface Spot { x: number; y: number }
/** Pads sit just outside the grid: x or y is -1, or one past the end. */
export const PAD_SPOTS: Spot[] = [
  ...Array.from({ length: COLS }, (_, x) => ({ x, y: -1 })), ...Array.from({ length: ROWS }, (_, y) => ({ x: COLS, y })),
  ...Array.from({ length: COLS }, (_, k) => ({ x: COLS - 1 - k, y: ROWS })), ...Array.from({ length: ROWS }, (_, k) => ({ x: -1, y: ROWS - 1 - k })),
];
export interface Placement { blocks: Spot[]; pads: Spot[]; wire: number }

/** Two-point nets as [driver, sinks]; items are blocks first, then pads. */
function connections(m: Mapped): { net: string; from: number; to: number[] }[] {
  const n = m.blocks.length, driver = new Map<string, number>();
  m.blocks.forEach((b, i) => driver.set(b.net, i));
  m.pads.forEach((p, i) => { if (p.dir === 'in') driver.set(p.net, n + i); });
  const sinks = new Map<string, number[]>();
  m.blocks.forEach((b, i) => b.inputs.forEach((x) => sinks.set(x, [...(sinks.get(x) ?? []), i])));
  m.pads.forEach((p, i) => { if (p.dir === 'out') sinks.set(p.net, [...(sinks.get(p.net) ?? []), n + i]); });
  return [...sinks].map(([net, to]) => ({ net, from: driver.get(net)!, to }));
}

export function placeDesign(m: Mapped, seed = 1): { frames: Placement[]; result: Placement } {
  const nb = m.blocks.length, np = m.pads.length;
  if (nb > SITES) throw new SynthError(`This design needs ${nb} logic blocks and the chip has ${SITES}. Try fewer or narrower signals`);
  if (np > PAD_SPOTS.length) throw new SynthError(`This design needs ${np} pins and the chip has ${PAD_SPOTS.length}`);
  let s = seed >>> 0;
  const rnd = () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
  const sites = Array.from({ length: SITES }, (_, i): Spot => ({ x: i % COLS, y: Math.floor(i / COLS) }));
  const shuffle = <T,>(a: T[]) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const slot = [...shuffle(sites.map((_, i) => i)).slice(0, nb)];
  // Pads start spread out in port order, which reads well and leaves the annealer to improve it
  const padSlot = m.pads.map((_, i) => Math.floor((i * PAD_SPOTS.length) / Math.max(1, np)));
  const atSite = new Array<number>(SITES).fill(-1), atPad = new Array<number>(PAD_SPOTS.length).fill(-1);
  slot.forEach((v, i) => { atSite[v] = i; }); padSlot.forEach((v, i) => { atPad[v] = i; });
  const pos = (i: number): Spot => (i < nb ? sites[slot[i]] : PAD_SPOTS[padSlot[i - nb]]);
  const nets = connections(m), touch: number[][] = Array.from({ length: nb + np }, () => []);
  nets.forEach((n, k) => new Set([n.from, ...n.to]).forEach((i) => touch[i].push(k)));
  const len = (k: number) => {
    let x0 = 99, x1 = -99, y0 = 99, y1 = -99;
    for (const i of [nets[k].from, ...nets[k].to]) { const p = pos(i); x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
    return x1 - x0 + y1 - y0;
  };
  const cost = nets.map((_, k) => len(k));
  let total = cost.reduce((a, b) => a + b, 0);
  const frames: Placement[] = [];
  const snap = () => { const p = { blocks: slot.map((v) => sites[v]), pads: padSlot.map((v) => PAD_SPOTS[v]), wire: total }; frames.push(p); return p; };
  snap();
  let bestWire = total, bestSlots = [...slot], bestPads = [...padSlot];
  const moves = Math.max(200, Math.round(12 * (nb + np) ** 1.33));
  for (let t = 4, stuck = 0; t > 0.02 && stuck < 12; t *= 0.9) {
    const before = total;
    for (let k = 0; k < moves; k++) {
      const i = Math.floor(rnd() * (nb + np)), pad = i >= nb;
      const [mine, at, size] = pad ? [padSlot, atPad, PAD_SPOTS.length] as const : [slot, atSite, SITES] as const;
      const a = pad ? i - nb : i, from = mine[a], to = Math.floor(rnd() * size), other = at[to];
      if (to === from) continue;
      const swap = () => { mine[a] = to; at[to] = a; at[from] = other; if (other >= 0) mine[other] = from; };
      swap();
      const hit = new Set([...touch[i], ...(other >= 0 ? touch[pad ? other + nb : other] : [])]);
      let d = 0;
      const fresh: [number, number][] = [];
      for (const n of hit) { const v = len(n); d += v - cost[n]; fresh.push([n, v]); }
      if (d <= 0 || rnd() < Math.exp(-d / t)) { for (const [n, v] of fresh) cost[n] = v; total += d; if (total < bestWire) { bestWire = total; bestSlots = [...slot]; bestPads = [...padSlot]; } } else { mine[a] = from; at[from] = a; at[to] = other; if (other >= 0) mine[other] = to; }
    }
    snap();
    stuck = total === before ? stuck + 1 : 0;
  }
  bestSlots.forEach((v, i) => { slot[i] = v; }); bestPads.forEach((v, i) => { padSlot[i] = v; }); total = bestWire;
  return { frames, result: snap() };
}

/* ---------- routing ---------- */
export type Side = 'n' | 'e' | 's' | 'w';
export const SIDES: Side[] = ['n', 'e', 's', 'w'];
/** One wire segment: a horizontal one above row y, or a vertical one left of column x. */
export interface Segment { v: boolean; x: number; y: number; t: number }
export interface Branch { segments: number[]; to: number; side: Side; switches: number }
export interface Routed {
  net: string; from: number;
  /** Every segment this net uses, with the one it was reached from (or -1 for the driver's own pin). */
  tree: { seg: number; prev: number }[];
  /** For each sink: which side of the block it enters, and the last segment. */
  sinks: { to: number; side: Side; seg: number; length: number }[];
}
const H_COUNT = COLS * (ROWS + 1) * TRACKS;
export const SEGMENTS = H_COUNT + (COLS + 1) * ROWS * TRACKS;
export const segId = (s: Segment): number => (s.v ? H_COUNT + (s.y * (COLS + 1) + s.x) * TRACKS + s.t : (s.y * COLS + s.x) * TRACKS + s.t);
export function segOf(id: number): Segment {
  if (id < H_COUNT) { const c = Math.floor(id / TRACKS); return { v: false, x: c % COLS, y: Math.floor(c / COLS), t: id % TRACKS }; }
  const c = Math.floor((id - H_COUNT) / TRACKS);
  return { v: true, x: c % (COLS + 1), y: Math.floor(c / (COLS + 1)), t: id % TRACKS };
}
/** Segments that meet at a switch point. A switch joins wires on the same track only. */
const NEIGHBOURS: number[][] = Array.from({ length: SEGMENTS }, (_, id) => {
  const s = segOf(id), out: number[] = [];
  const ends = s.v ? [[s.x, s.y], [s.x, s.y + 1]] : [[s.x, s.y], [s.x + 1, s.y]];
  for (const [cx, cy] of ends) {
    if (cx > 0) out.push(segId({ v: false, x: cx - 1, y: cy, t: s.t }));
    if (cx < COLS) out.push(segId({ v: false, x: cx, y: cy, t: s.t }));
    if (cy > 0) out.push(segId({ v: true, x: cx, y: cy - 1, t: s.t }));
    if (cy < ROWS) out.push(segId({ v: true, x: cx, y: cy, t: s.t }));
  }
  return out.filter((n) => n !== id);
});
/** The channel next to one side of a block or pad. */
export function beside(p: Spot, side: Side): { v: boolean; x: number; y: number } | null {
  if (p.y < 0) return side === 's' ? { v: false, x: p.x, y: 0 } : null;
  if (p.y >= ROWS) return side === 'n' ? { v: false, x: p.x, y: ROWS } : null;
  if (p.x < 0) return side === 'e' ? { v: true, x: 0, y: p.y } : null;
  if (p.x >= COLS) return side === 'w' ? { v: true, x: COLS, y: p.y } : null;
  return side === 'n' ? { v: false, x: p.x, y: p.y } : side === 's' ? { v: false, x: p.x, y: p.y + 1 } : side === 'w' ? { v: true, x: p.x, y: p.y } : { v: true, x: p.x + 1, y: p.y };
}

export function routeDesign(m: Mapped, place: Placement): Routed[] {
  const nb = m.blocks.length;
  const pos = (i: number) => (i < nb ? place.blocks[i] : place.pads[i - nb]);
  const nets = connections(m).sort((a, b) => b.to.length - a.to.length);
  // Nodes: segments, then one input pin per side of every block or pad
  const total = SEGMENTS + (nb + m.pads.length) * 4;
  const pinNode = (i: number, side: number) => SEGMENTS + i * 4 + side;
  const entry = new Map<number, number[]>(); // segment -> input pins it can reach
  const channel = (i: number, side: Side) => { const c = beside(pos(i), side); return c ? Array.from({ length: TRACKS }, (_, t) => segId({ ...c, t })) : []; };
  for (let i = 0; i < nb + m.pads.length; i++) SIDES.forEach((side, k) => channel(i, side).forEach((g) => entry.set(g, [...(entry.get(g) ?? []), pinNode(i, k)])));
  const use = new Int16Array(total), history = new Float64Array(total);
  let routes = new Map<string, { nodes: number[]; routed: Routed }>();

  for (let round = 0; round < 60; round++) {
    const pressure = 0.5 * 1.4 ** Math.min(round, 20);
    for (const n of nets) {
      const old = routes.get(n.net);
      if (old) for (const x of old.nodes) use[x]--;
      const price = (x: number) => (1 + history[x]) * (1 + pressure * use[x]);
      const taken = new Map<number, { prev: number; length: number }>(); // the growing tree, segments only
      const pins: number[] = [], sinks: Routed['sinks'] = [];
      const start = SIDES.flatMap((side) => channel(n.from, side));
      for (const to of [...n.to].sort((a, b) => dist(pos(n.from), pos(a)) - dist(pos(n.from), pos(b)))) {
        const d = new Map<number, number>(), prev = new Map<number, number>(), done = new Set<number>();
        const heap: [number, number][] = [];
        const add = (x: number, v: number, from: number) => { if (v < (d.get(x) ?? Infinity)) { d.set(x, v); prev.set(x, from); up(heap, [v, x]); } };
        for (const x of taken.keys()) add(x, 0, -2);
        if (!taken.size) for (const x of start) add(x, price(x), -1);
        let end = -1;
        while (heap.length) {
          const [v, x] = down(heap);
          if (done.has(x)) continue;
          done.add(x);
          if (x >= SEGMENTS) { end = x; break; }
          for (const y of NEIGHBOURS[x]) if (!taken.has(y)) add(y, v + price(y), x);
          for (const p of entry.get(x) ?? []) if (Math.floor((p - SEGMENTS) / 4) === to) add(p, v + price(p), x);
        }
        pins.push(end);
        const path: number[] = [];
        for (let x = prev.get(end)!; x >= 0 && !taken.has(x); x = prev.get(x)!) path.unshift(x);
        for (const x of path) { const q = prev.get(x)!; taken.set(x, { prev: q, length: q >= 0 ? taken.get(q)!.length + 1 : 1 }); }
        const last = prev.get(end)!;
        sinks.push({ to, side: SIDES[(end - SEGMENTS) % 4], seg: last, length: taken.get(last)!.length });
      }
      const nodes = [...taken.keys(), ...pins];
      for (const x of nodes) use[x]++;
      routes.set(n.net, { nodes, routed: { net: n.net, from: n.from, tree: [...taken].map(([seg, v]) => ({ seg, prev: v.prev })), sinks } });
    }
    let over = 0;
    for (let x = 0; x < total; x++) if (use[x] > 1) { over++; history[x] += use[x] - 1; }
    if (!over) return nets.map((n) => routes.get(n.net)!.routed);
  }
  routes = new Map();
  throw new SynthError('The wires do not all fit. This design is too tangled for a chip this small');
}
const dist = (a: Spot, b: Spot) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
function up(h: [number, number][], v: [number, number]): void {
  h.push(v);
  for (let i = h.length - 1; i > 0;) { const p = (i - 1) >> 1; if (h[p][0] <= h[i][0]) break; [h[p], h[i]] = [h[i], h[p]]; i = p; }
}
function down(h: [number, number][]): [number, number] {
  const top = h[0], last = h.pop()!;
  if (h.length) {
    h[0] = last;
    for (let i = 0; ;) { let c = 2 * i + 1; if (c >= h.length) break; if (c + 1 < h.length && h[c + 1][0] < h[c][0]) c++; if (h[i][0] <= h[c][0]) break; [h[i], h[c]] = [h[c], h[i]]; i = c; }
  }
  return top;
}

/* ---------- timing ---------- */
export interface Path { ns: number; steps: { net: string; to: number }[]; from: string; to: string }
export interface Timing {
  /** Slowest route between two flip-flops, which sets the clock. */
  clock: Path | null;
  /** Slowest route of any kind, pins included. */
  worst: Path;
}
export function timeDesign(m: Mapped, routes: Routed[]): Timing {
  const nb = m.blocks.length;
  const byNet = new Map(m.blocks.map((b) => [b.net, b]));
  const wire = (net: string, to: number) => { const s = routes.find((r) => r.net === net)!.sinks.find((x) => x.to === to)!; return s.length * DELAY.segment + DELAY.pin; };
  type At = { ns: number; steps: Path['steps']; from: string };
  const memo = new Map<string, At | null>();
  /** Latest arrival at the driver of a net. With `regs`, only paths that start at a flip-flop count. */
  const arrive = (net: string, regs: boolean): At | null => {
    const key = `${regs}${net}`;
    if (memo.has(key)) return memo.get(key)!;
    const b = byNet.get(net);
    let v: At | null;
    if (!b) v = regs ? null : { ns: DELAY.pad, steps: [], from: net };
    else if (b.ff) v = { ns: DELAY.clockToQ, steps: [], from: net };
    else { v = into(b, regs); if (!v && !regs) v = { ns: 0, steps: [], from: net }; if (v) v = { ...v, ns: v.ns + DELAY.lut }; }
    memo.set(key, v);
    return v;
  };
  const into = (b: Block, regs: boolean): At | null => {
    let best: At | null = null;
    for (const i of b.inputs) { const a = arrive(i, regs); if (!a) continue; const ns = a.ns + wire(i, b.id); if (!best || ns > best.ns) best = { ns, steps: [...a.steps, { net: i, to: b.id }], from: a.from }; }
    return best;
  };
  let clock: Path | null = null, worst: Path = { ns: 0, steps: [], from: '', to: '' };
  for (const b of m.blocks) if (b.ff) {
    const r = into(b, true), any = into(b, false);
    const end = DELAY.lut + DELAY.setup;
    if (r && (!clock || r.ns + end > clock.ns)) clock = { ...r, ns: r.ns + end, to: b.net };
    if (any && any.ns + end > worst.ns) worst = { ...any, ns: any.ns + end, to: b.net };
  }
  m.pads.forEach((p, i) => {
    if (p.dir !== 'out') return;
    const a = arrive(p.net, false)!, ns = a.ns + wire(p.net, nb + i) + DELAY.pad;
    if (ns > worst.ns) worst = { ns, steps: [...a.steps, { net: p.net, to: nb + i }], from: a.from, to: p.name };
  });
  return { clock, worst };
}

/* ---------- the whole flow, and running it ---------- */
export interface Built { map: Mapped; frames: Placement[]; place: Placement; routes: Routed[]; timing: Timing }
export function build(source: string): Built {
  const map = mapDesign(synthesise(source));
  for (let seed = 1; ; seed++) {
    const { frames, result } = placeDesign(map, seed);
    try {
      const routes = routeDesign(map, result);
      return { map, frames, place: result, routes, timing: timeDesign(map, routes) };
    } catch (e) { if (seed === 4) throw e; }
  }
}

/** The configured chip. Values come from the tables only, so an edited bit really changes the design. */
export class Chip {
  value = new Map<string, number>();
  state = new Map<string, number>();
  inputs = new Map<string, number>();
  cycles = 0;
  readonly map: Mapped;
  private order: Block[] = [];
  constructor(map: Mapped) {
    this.map = map;
    const placed = new Set<Block>(), byNet = new Map(map.blocks.map((b) => [b.net, b]));
    const visit = (b: Block) => { if (placed.has(b)) return; placed.add(b); if (!b.ff) for (const i of b.inputs) { const x = byNet.get(i); if (x && !x.ff) visit(x); } this.order.push(b); };
    map.blocks.filter((b) => !b.ff).forEach(visit);
    map.blocks.filter((b) => b.ff).forEach((b) => this.order.push(b));
    for (const p of map.pads) if (p.dir === 'in') this.inputs.set(p.name, 0);
    this.reset();
  }
  reset(): void { this.cycles = 0; for (const b of this.map.blocks) if (b.ff) this.state.set(b.net, b.init); this.settle(); }
  /** What the block's table gives for its present inputs. */
  row(b: Block): number { return b.inputs.reduce((n, x, i) => n | ((this.value.get(x) ?? 0) << i), 0); }
  settle(): void {
    for (const [k, v] of this.inputs) this.value.set(k, v);
    for (const [k, v] of this.state) this.value.set(k, v);
    for (const b of this.order) if (!b.ff) this.value.set(b.net, b.table[this.row(b)]);
  }
  clock(): void {
    const next = this.map.blocks.filter((b) => b.ff).map((b) => [b.net, b.table[this.row(b)]] as const);
    for (const [k, v] of next) this.state.set(k, v);
    this.cycles++;
    this.settle();
  }
  pad(name: string): number { const p = this.map.pads.find((x) => x.name === name)!; return this.value.get(p.net) ?? 0; }
}
