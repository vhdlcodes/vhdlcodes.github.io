/**
 * The breadboard as it really is: 63 columns of five joined holes on each
 * side of the channel, and two joined rails along each edge. Parts sit in
 * holes, parts that share a column are connected, and every other
 * connection is a jumper. Pure: no DOM.
 */
import type { UiComp } from './examples';

export type XY = [number, number];
/** Column 0..62; row 0..9 is a..j, 10 and 13 are the + rails, 11 and 12 the - rails. */
export type Hole = [number, number];

export const VIEW = { w: 1060, h: 548 };
export const PITCH = 16;
const COLS = 63, X0 = 34;
const ROW_Y = [86, 102, 118, 134, 150, 206, 222, 238, 254, 270, 32, 48, 308, 324];
export const ROWS = ROW_Y;
export const BOARD_BOX = [12, 14, 1036, 328] as const;
export const holeXY = ([c, r]: Hole): XY => [X0 + c * PITCH, ROW_Y[r]];

/** Everything joined to this hole inside the board. */
export function groupOf([c, r]: Hole): string {
  if (r >= 10) return r === 10 || r === 13 ? 'rail' : 'gnd';
  return `${r < 5 ? 't' : 'b'}${c}`;
}
export const special = (node: string): boolean => node === 'gnd' || node === 'rail' || node.startsWith('pin:');

interface Foot { pins: Hole[]; mid: XY; half: XY }
/** Where the legs go, relative to the first, and the body around them. */
function footprint(c: UiComp): Foot {
  const n = c.pins.length; let pins: Hole[];
  let mid: XY, half: XY = [32, 30];
  if (n <= 2) { pins = [[0, 0], [4, 0]]; mid = [2 * PITCH, 0]; }
  else if (n === 3) { pins = [[0, 0], [2, 0], [4, 0]]; mid = [2 * PITCH, -24]; half = [32, 34]; }
  else {
    const m = Math.ceil(n / 2), step = m > 3 ? 1 : 2;
    pins = c.pins.map((_, k): Hole => (k < m ? [k * step, 1] : [(n - 1 - k) * step, 0]));
    mid = [((m - 1) * step * PITCH) / 2, 28]; half = [Math.max(30, mid[0] + 8), 44];
  }
  if (c.rot === 180) pins = [...pins].reverse();
  return { pins, mid, half };
}
export function holesOf(c: UiComp): Hole[] {
  const at = c.at ?? [0, 2];
  return footprint(c).pins.map(([dc, dr]): Hole => [at[0] + dc, at[1] + dr]);
}
export function centreOf(c: UiComp): XY {
  const at = c.at ?? [0, 2], { mid } = footprint(c), [x, y] = holeXY(at);
  return [x + mid[0], y + mid[1]];
}
const bodyOf = (c: UiComp): [number, number, number, number] => { const [x, y] = centreOf(c), { half } = footprint(c); return [x - half[0], y - half[1] + 12, x + half[0], y + half[1]]; };
const clash = (a: number[], b: number[]) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
export const parts = (comps: UiComp[]): UiComp[] => comps.filter((c) => c.type !== 'wire');
const key = (h: Hole) => h.join();
/** Rows a part of this size may start on, best first. */
const startRows = (n: number): number[] => (n <= 2 ? [2, 7, 1, 8, 3, 6] : n === 3 ? [4, 9, 3, 8] : [4]);

/** Could this part sit here without two legs in one hole or bodies overlapping? */
export function fits(c: UiComp, at: Hole, others: UiComp[]): boolean {
  if (!startRows(c.pins.length).includes(at[1])) return false;
  const moved = { ...c, at }, holes = holesOf(moved);
  if (holes.some(([col]) => col < 0 || col >= COLS)) return false;
  const used = new Set(others.flatMap(holesOf).map(key)), body = bodyOf(moved);
  return !holes.some((h) => used.has(key(h))) && !others.some((o) => clash(body, bodyOf(o)));
}
/** The node living in each group of holes. */
export function nodesByGroup(comps: UiComp[]): Map<string, string> {
  const m = new Map([['rail', 'rail'], ['gnd', 'gnd']]);
  for (const c of parts(comps)) if (c.at) holesOf(c).forEach((h, k) => m.set(groupOf(h), c.pins[k]));
  return m;
}
/** Half the width a part needs, its name included. */
const labelHalf = (c: UiComp): number => Math.max(28, Math.min(18, c.label.length) * 3.1 + 5);
/** Give every part without a place one, sharing columns where parts are joined. */
export function placeAll(comps: UiComp[]): void {
  const done = parts(comps).filter((c) => c.at), fresh = !done.length;
  for (const c of parts(comps)) {
    if (c.at) continue;
    const groups = nodesByGroup(done); let best: Hole | null = null, score = -Infinity;
    for (const row of startRows(c.pins.length)) for (let col = 0; col < COLS; col++) {
      const at: Hole = [col, row]; if (!fits(c, at, done)) continue;
      let s = -col * 0.07 - startRows(c.pins.length).indexOf(row) * 0.5;
      holesOf({ ...c, at }).forEach((h, k) => { const g = groups.get(groupOf(h)); if (g === undefined) return; s += g === c.pins[k] ? (special(g) ? 2 : 10) : -1e6; });
      // Leave a free column either side of unrelated neighbours, and room for the first jumpers.
      if (col < 4) s -= 1;
      const [cx, cy] = centreOf({ ...c, at }), w = labelHalf(c);
      for (const o of done) { const [ox, oy] = centreOf(o), gap = Math.abs(cx - ox) - w - labelHalf(o); if (Math.abs(cy - oy) < 50 && gap < 12) s -= Math.min(4, (12 - gap) * 0.12); }
      if (s > score) { score = s; best = at; }
    }
    if (!best || score < -1e5) continue; // board is full: the part stays unplaced
    c.at = best; done.push(c);
  }
  // A small circuit sits in the middle of the board, near the controller.
  if (fresh && done.length) {
    const cols = done.flatMap(holesOf).map(([c]) => c), shift = Math.floor((COLS - 1 - Math.max(...cols) - Math.min(...cols)) / 2);
    for (const c of done) c.at = [c.at![0] + shift, c.at![1]];
  }
}

export interface Link {
  /** The same node at both ends, or the two sides of a wire part. */
  node: string; wire?: string;
  a: XY; b: XY;
  /** Groups joined: a column, 'rail', 'gnd' or 'pin:X'. */
  ga: string; gb: string;
}
/** Every jumper needed so the holes carry exactly the circuit's nodes. */
export function links(comps: UiComp[], header: (pin: string) => XY | null): Link[] {
  const placed = parts(comps).filter((c) => c.at);
  const used = new Set(placed.flatMap(holesOf).map(key)), bodies = placed.map(bodyOf);
  const byNode = new Map<string, Set<string>>();
  const add = (node: string, g: string) => { (byNode.get(node) ?? byNode.set(node, new Set()).get(node)!).add(g); };
  for (const c of placed) holesOf(c).forEach((h, k) => add(c.pins[k], groupOf(h)));
  for (const c of comps) for (const n of c.pins) if (special(n)) add(n, n);
  // A wire to a node with no part on it still needs somewhere to land.
  const taken = new Set([...byNode.values()].flatMap((s) => [...s])); let spare = COLS - 1;
  for (const c of comps) if (c.type === 'wire') for (const n of c.pins) if (!byNode.has(n)) { while (taken.has(`t${spare}`) && spare > 0) spare--; taken.add(`t${spare}`); add(n, `t${spare}`); }

  /** Rough position, for choosing the shortest jumpers. */
  const near = (g: string, other: string): XY => {
    if (g.startsWith('pin:')) return header(g.slice(4)) ?? [0, VIEW.h];
    if (g === 'rail' || g === 'gnd') { const [x, y] = other === 'rail' || other === 'gnd' ? [X0, 0] : near(other, ''); return [x, y < 180 ? ROW_Y[g === 'rail' ? 10 : 11] : ROW_Y[g === 'rail' ? 13 : 12]]; }
    return holeXY([Number(g.slice(1)), g[0] === 't' ? 2 : 7]);
  };
  const dist = (a: string, b: string) => { const p = near(a, b), q = near(b, a); return Math.hypot(p[0] - q[0], p[1] - q[1]); };
  /** Take the free hole of a group that is closest to a point and not under a part. */
  const take = (g: string, to: XY): XY => {
    if (g.startsWith('pin:')) return header(g.slice(4)) ?? [0, VIEW.h];
    const holes: Hole[] = [];
    if (g === 'rail' || g === 'gnd') { for (let c = 0; c < COLS; c++) if (c % 6 !== 5) for (const r of g === 'rail' ? [10, 13] : [11, 12]) holes.push([c, r]); }
    else for (let r = 0; r < 5; r++) holes.push([Number(g.slice(1)), g[0] === 't' ? r : r + 5]);
    let best: Hole | null = null, low = Infinity;
    for (const h of holes) { if (used.has(key(h))) continue; const [x, y] = holeXY(h); const s = Math.hypot(x - to[0], y - to[1]) + (bodies.some((b) => x > b[0] && x < b[2] && y > b[1] && y < b[3]) ? 60 : 0); if (s < low) { low = s; best = h; } }
    if (!best) return near(g, '');
    used.add(key(best)); return holeXY(best);
  };
  const out: Link[] = [];
  const join = (node: string, ga: string, gb: string, wire?: string) => { const a = take(ga, near(gb, ga)); out.push({ node, wire, a, b: take(gb, a), ga, gb }); };
  for (const [node, set] of byNode) {
    const rest = [...set]; const tree = [rest.shift()!];
    while (rest.length) {
      let low = Infinity, i = 0, from = '';
      rest.forEach((r, k) => tree.forEach((t) => { const d = dist(r, t); if (d < low) { low = d; i = k; from = t; } }));
      const g = rest.splice(i, 1)[0]; join(node, from, g); tree.push(g);
    }
  }
  for (const c of comps) if (c.type === 'wire') {
    let low = Infinity, ga = '', gb = '';
    for (const p of byNode.get(c.pins[0]) ?? []) for (const q of byNode.get(c.pins[1]) ?? []) { const d = dist(p, q); if (d < low) { low = d; ga = p; gb = q; } }
    if (ga && gb) join(c.pins[0], ga, gb, c.id);
  }
  return out;
}

const rename = (comps: UiComp[], from: string, to: string) => { for (const c of comps) c.pins = c.pins.map((p) => (p === from ? to : p)); };
/** Join two nodes. Two supplies or board pins are joined by a wire part, so a short is a real short. */
export function connect(comps: UiComp[], a: string, b: string, id: string): boolean {
  if (a === b) return false;
  if (!special(b)) rename(comps, b, a);
  else if (!special(a)) rename(comps, a, b);
  else comps.push({ id, type: 'wire', x: 0, y: 0, value: 0.05, label: 'jumper', color: '#ffc24d', pins: [a, b], params: {} });
  return true;
}
/** After a part lands: whatever shares a column with it is now connected. */
export function plugIn(comps: UiComp[], c: UiComp, id: () => string): void {
  const others = comps.filter((o) => o !== c);
  holesOf(c).forEach((h, k) => { const node = nodesByGroup(others).get(groupOf(h)); if (node && node !== c.pins[k]) connect(comps, node, c.pins[k], id()); });
}
/** Pull a jumper out: the parts on its far side get a node of their own. */
export function pull(comps: UiComp[], all: Link[], link: Link, fresh: string): void {
  if (link.wire) { comps.splice(comps.findIndex((c) => c.id === link.wire), 1); return; }
  const edges = all.filter((l) => l.node === link.node && !l.wire && l !== link);
  const side = new Set([link.gb]); for (let grew = true; grew;) { grew = false; for (const e of edges) if (side.has(e.ga) !== side.has(e.gb)) { side.add(e.ga); side.add(e.gb); grew = true; } }
  // The named end (a rail or a board pin) keeps its name.
  const far = side.has(link.node) ? (g: string) => !side.has(g) : (g: string) => side.has(g);
  for (const c of parts(comps)) if (c.at) holesOf(c).forEach((h, k) => { if (c.pins[k] === link.node && far(groupOf(h))) c.pins[k] = fresh; });
}
/** Legs on each side of a jumper, for working out the current in it. */
export function sidesOf(comps: UiComp[], all: Link[], link: Link): { c: UiComp; k: number }[][] {
  const edges = all.filter((l) => l.node === link.node && !l.wire && l !== link);
  return [link.ga, link.gb].map((start) => {
    const side = new Set([start]); for (let grew = true; grew;) { grew = false; for (const e of edges) if (side.has(e.ga) !== side.has(e.gb)) { side.add(e.ga); side.add(e.gb); grew = true; } }
    const legs: { c: UiComp; k: number }[] = [];
    for (const c of parts(comps)) if (c.at) holesOf(c).forEach((h, k) => { if (c.pins[k] === link.node && side.has(groupOf(h))) legs.push({ c, k }); });
    for (const w of all) if (w.wire) { const c = comps.find((q) => q.id === w.wire)!; if (c.pins[0] === link.node && side.has(w.ga)) legs.push({ c, k: 0 }); if (c.pins[1] === link.node && side.has(w.gb)) legs.push({ c, k: 1 }); }
    if (side.has('gnd') || side.has('rail') || [...side].some((g) => g.startsWith('pin:'))) legs.push({ c: { id: '', type: 'battery', x: 0, y: 0, value: 0, label: '', pins: ['', '', ''] }, k: 0 });
    return legs;
  });
}
