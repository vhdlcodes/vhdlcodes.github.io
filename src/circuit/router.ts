/**
 * Draws the nets. Each net becomes a tree of horizontal and vertical wire
 * on the grid, found by a shortest-path search that prefers few bends, walks
 * around parts, and crosses other nets only at right angles. Pure: no DOM.
 */
import { boxOf, pinAt, specOf, splitRef, type Doc, type Part, type Pt } from './model.js';

export interface Piece {
  net: number;
  /** Corner points, from end a to end b. */
  pts: Pt[];
  len: number;
}
export interface RoutedNet {
  name: string;
  pins: string[];
  pieces: Piece[];
  /** Points where three or more wires meet. */
  dots: Pt[];
}
export interface Layout { nets: RoutedNet[] }

const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];
const BEND = 1.6, ASKEW = 0.9, CROSS = 1.2, BLOCK = 60, OVERLAP = 400;

class Heap {
  private k: number[] = []; private v: number[] = [];
  get size(): number { return this.k.length; }
  push(key: number, val: number): void {
    const { k, v } = this; let i = k.length; k.push(key); v.push(val);
    while (i > 0) { const p = (i - 1) >> 1; if (k[p] <= key) break; k[i] = k[p]; v[i] = v[p]; i = p; }
    k[i] = key; v[i] = val;
  }
  pop(): number {
    const { k, v } = this; const out = v[0]; const key = k.pop()!, val = v.pop()!; const n = k.length;
    if (n) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1; if (c >= n) break;
        if (c + 1 < n && k[c + 1] < k[c]) c++;
        if (k[c] >= key) break;
        k[i] = k[c]; v[i] = v[c]; i = c;
      }
      k[i] = key; v[i] = val;
    }
    return out;
  }
}

export function route(doc: Doc): Layout {
  const byId = new Map(doc.parts.map((p) => [p.id, p]));
  if (!doc.parts.length) return { nets: [] };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of doc.parts) {
    const b = boxOf(p);
    specOf(p.kind).pins.forEach((_, k) => { const [x, y] = pinAt(p, k); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); });
    x0 = Math.min(x0, Math.floor(b[0])); y0 = Math.min(y0, Math.floor(b[1])); x1 = Math.max(x1, Math.ceil(b[2])); y1 = Math.max(y1, Math.ceil(b[3]));
  }
  x0 -= 5; y0 -= 5; x1 += 5; y1 += 5;
  const W = x1 - x0 + 1, HH = y1 - y0 + 1, N = W * HH;
  const at = ([x, y]: Pt): number => (y - y0) * W + (x - x0);

  const extra = new Float32Array(N); // cost of standing on a grid point
  for (const p of doc.parts) soften(p, extra, at);
  const pinNet = new Int32Array(N).fill(-1);
  const loose = new Set<number>();
  const lead = new Map<number, number>(); // the direction a pin points
  for (const p of doc.parts) specOf(p.kind).pins.forEach((_, k) => {
    const [x, y] = pinAt(p, k), b = boxOf(p); loose.add(at([x, y]));
    const out = [x - b[2], y - b[3], b[0] - x, b[1] - y]; lead.set(at([x, y]), out.indexOf(Math.max(...out)));
  });
  doc.nets.forEach((n, i) => n.forEach((r) => { const [id, k] = splitRef(r); const c = at(pinAt(byId.get(id)!, k)); pinNet[c] = i; loose.delete(c); }));

  // Wire already laid: which net owns a point, and the directions it uses there.
  const owner = new Int32Array(N).fill(-1);
  const mask = new Uint8Array(N);
  const laid: Map<number, Set<number>>[] = [];

  // Minimum spanning pairs of every net, shortest first over the whole sheet.
  const pairs: { net: number; a: number; b: number; d: number }[] = [];
  doc.nets.forEach((n, net) => {
    const pts = n.map((r) => { const [id, k] = splitRef(r); return pinAt(byId.get(id)!, k); });
    const inTree = [0], rest = pts.map((_, i) => i).slice(1);
    while (rest.length) {
      let best = { d: Infinity, i: 0, from: 0 };
      rest.forEach((r, i) => inTree.forEach((t) => {
        const dx = Math.abs(pts[r][0] - pts[t][0]), dy = Math.abs(pts[r][1] - pts[t][1]);
        const d = dx + dy + (dx && dy ? 1 : 0);
        if (d < best.d) best = { d, i, from: t };
      }));
      const r = rest.splice(best.i, 1)[0];
      pairs.push({ net, a: at(pts[best.from]), b: at(pts[r]), d: best.d });
      inTree.push(r);
    }
  });
  pairs.sort((p, q) => p.d - q.d);

  // Connected points of each net, as they are joined up.
  const group = new Map<number, Set<number>>();
  const groupOf = (c: number): Set<number> => { let g = group.get(c); if (!g) { g = new Set([c]); group.set(c, g); } return g; };

  const cost = new Float64Array(N * 5), from = new Int32Array(N * 5), stamp = new Int32Array(N * 5);
  let run = 0;
  for (const { net, a, b } of pairs) {
    const ga = groupOf(a), gb = groupOf(b);
    if (ga === gb) continue;
    let gx0 = Infinity, gx1 = -Infinity, gy0 = Infinity, gy1 = -Infinity;
    for (const c of gb) { const x = c % W, y = (c / W) | 0; gx0 = Math.min(gx0, x); gx1 = Math.max(gx1, x); gy0 = Math.min(gy0, y); gy1 = Math.max(gy1, y); }
    const h = (c: number) => { const x = c % W, y = (c / W) | 0; return Math.max(0, gx0 - x, x - gx1) + Math.max(0, gy0 - y, y - gy1); };
    run++;
    const heap = new Heap();
    const seen = (s: number, c: number, f: number) => { if (stamp[s] === run && cost[s] <= c) return; stamp[s] = run; cost[s] = c; from[s] = f; heap.push(c + h((s / 5) | 0), s); };
    for (const c of ga) seen(c * 5 + 4, 0, -1);
    let end = -1;
    while (heap.size) {
      const s = heap.pop(); const c = (s / 5) | 0, dir = s % 5, g = cost[s];
      if (gb.has(c)) { end = s; break; }
      const x = c % W, y = (c / W) | 0;
      for (let d = 0; d < 4; d++) {
        if (dir < 4 && d === (dir + 2) % 4) continue;
        const nx = x + DX[d], ny = y + DY[d];
        if (nx < 0 || ny < 0 || nx >= W || ny >= HH) continue;
        const to = ny * W + nx;
        let w = 1 + extra[to];
        if (dir < 4 && d !== dir) {
          w += BEND;
          if (owner[c] >= 0 && owner[c] !== net) w += OVERLAP; // no corner on a foreign wire
        }
        if (dir === 4 && pinNet[c] === net && lead.get(c) !== d) w += ASKEW;
        if (pinNet[to] === net && lead.get(to) !== (d + 2) % 4) w += ASKEW;
        if (pinNet[to] >= 0 && pinNet[to] !== net) w += OVERLAP;
        if (loose.has(to)) w += OVERLAP;
        if (owner[to] >= 0 && owner[to] !== net) {
          const along = (1 << d) | (1 << ((d + 2) % 4));
          const m = mask[to];
          w += m & along || (m !== 5 && m !== 10) ? OVERLAP : CROSS;
        }
        seen(to * 5 + d, g + w, s);
      }
    }
    if (end < 0) continue;
    const path: number[] = [];
    for (let s = end; s >= 0; s = from[s]) path.push((s / 5) | 0);
    let joined = ga;
    const merge = (o: Set<number>) => { if (o === joined) return; for (const c of o) { joined.add(c); group.set(c, joined); } };
    path.forEach((c, i) => {
      if (group.has(c) && (pinNet[c] === net || owner[c] === net)) merge(group.get(c)!);
      joined.add(c); group.set(c, joined);
      if (i === 0) return;
      const p = path[i - 1];
      const d = c - p === 1 ? 0 : c - p === W ? 1 : c - p === -1 ? 2 : 3;
      for (const [q, e] of [[p, d], [c, (d + 2) % 4]]) {
        // A crossing uses all four directions, so nothing else may run through it.
        if (owner[q] < 0) owner[q] = net;
        mask[q] |= 1 << e;
      }
    });
    merge(gb);
    edges(net, path);
  }

  function edges(net: number, path: number[]): void {
    const m = laid[net] ??= new Map();
    for (let i = 1; i < path.length; i++) {
      const [p, q] = [path[i - 1], path[i]];
      (m.get(p) ?? m.set(p, new Set()).get(p)!).add(q);
      (m.get(q) ?? m.set(q, new Set()).get(q)!).add(p);
    }
  }

  const nets = doc.nets.map((pins, net): RoutedNet => {
    const adj = laid[net] ?? new Map<number, Set<number>>();
    const pinCells = new Set(pins.map((r) => { const [id, k] = splitRef(r); return at(pinAt(byId.get(id)!, k)); }));
    const stop = (c: number) => pinCells.has(c) || adj.get(c)!.size !== 2;
    const pt = (c: number): Pt => [(c % W) + x0, ((c / W) | 0) + y0];
    const pieces: Piece[] = []; const done = new Set<string>();
    for (const [c, next] of adj) if (stop(c)) for (const n of next) {
      const line = [c, n];
      while (!stop(line[line.length - 1])) {
        const cur = line[line.length - 1], prev = line[line.length - 2];
        line.push([...adj.get(cur)!].find((q) => q !== prev)!);
      }
      const last = line[line.length - 1], key = c < last || (c === last && n < line[line.length - 2]) ? `${c},${n}` : `${last},${line[line.length - 2]}`;
      if (done.has(key)) continue;
      done.add(key);
      const pts = line.map(pt).filter((_, i, all) => i === 0 || i === all.length - 1 || all[i - 1][0] !== all[i + 1][0] && all[i - 1][1] !== all[i + 1][1]);
      pieces.push({ net, pts, len: line.length - 1 });
    }
    const dots = [...adj].filter(([c, n]) => n.size + (pinCells.has(c) ? 1 : 0) > 2).map(([c]) => pt(c));
    return { name: pins[0], pins, pieces, dots };
  });
  return { nets };
}

function soften(p: Part, extra: Float32Array, at: (p: Pt) => number): void {
  const [x0, y0, x1, y1] = boxOf(p);
  const pins = new Set(specOf(p.kind).pins.map((_, k) => at(pinAt(p, k))));
  // The body, and the leads between body and pins, are walls.
  for (let y = Math.ceil(y0 - 0.45); y <= Math.floor(y1 + 0.45); y++) for (let x = Math.ceil(x0 - 0.45); x <= Math.floor(x1 + 0.45); x++) if (!pins.has(at([x, y]))) extra[at([x, y])] += BLOCK;
  // Text sits just beside a part; keep off it when there is a choice.
  const tall = p.rot % 2 === 1 ? specOf(p.kind).pins[0][1] === 0 : specOf(p.kind).pins[0][0] === 0;
  if (tall) for (let k = 1; k <= 3; k++) { const c = at([Math.ceil(x1) + k - 1, p.y]); if (c < extra.length && extra[c] === 0) extra[c] = 0.7; }
  else for (let k = -1; k <= 1; k++) { const c = at([p.x + k, Math.floor(y0) - (y0 % 1 === 0 ? 1 : 0)]); if (c >= 0 && extra[c] === 0) extra[c] = 0.7; }
}

/** Current in each piece, from the current into every pin (Kirchhoff). */
export function pieceCurrents(net: RoutedNet, pinCurrent: (ref: string) => number, where: (ref: string) => Pt): number[] {
  const key = (p: Pt) => `${p[0]},${p[1]}`;
  const flow = new Map<string, number>(); // current the net must deliver at a point
  for (const r of net.pins) { const k = key(where(r)); flow.set(k, (flow.get(k) ?? 0) + pinCurrent(r)); }
  const ends = net.pieces.map((p) => [key(p.pts[0]), key(p.pts[p.pts.length - 1])]);
  const touch = new Map<string, number[]>();
  ends.forEach(([a, b], i) => { for (const e of [a, b]) (touch.get(e) ?? touch.set(e, []).get(e)!).push(i); });
  const out = new Array<number>(net.pieces.length).fill(0);
  const seen = new Set<string>(), used = new Set<number>();
  const need = (at: string): number => {
    seen.add(at);
    let sum = flow.get(at) ?? 0;
    for (const i of touch.get(at) ?? []) {
      if (used.has(i)) continue;
      used.add(i);
      const [a, b] = ends[i]; const far = a === at ? b : a;
      if (seen.has(far)) continue;
      const i0 = need(far);
      out[i] = a === at ? i0 : -i0;
      sum += i0;
    }
    return sum;
  };
  for (const [a] of ends) if (!seen.has(a)) need(a);
  return out;
}

/** Remove one piece: returns the pins on each side of the cut. */
export function cut(net: RoutedNet, piece: Piece, where: (ref: string) => Pt): [string[], string[]] {
  const key = (p: Pt) => `${p[0]},${p[1]}`;
  const side = new Set([key(piece.pts[0])]);
  for (let grew = true; grew;) {
    grew = false;
    for (const p of net.pieces) {
      if (p === piece) continue;
      const a = key(p.pts[0]), b = key(p.pts[p.pts.length - 1]);
      if (side.has(a) !== side.has(b)) { side.add(a); side.add(b); grew = true; }
    }
  }
  const near = net.pins.filter((r) => side.has(key(where(r))));
  return [near, net.pins.filter((r) => !near.includes(r))];
}
