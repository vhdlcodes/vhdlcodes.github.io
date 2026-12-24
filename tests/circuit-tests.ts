/** Circuit grid engine against closed-form answers. Run: npm run test:circuit */
import { addPart, boxOf, connect, disconnect, emptyDoc, formatSI, netOf, parseSI, pinAt, readDoc, removePart, splitRef, suggestSpeed, toDevices, type Doc } from '../src/circuit/model.js';
import { cut, pieceCurrents, route } from '../src/circuit/router.js';
import { EXAMPLES } from '../src/circuit/examples.js';
import { Engine, VT, diodeCurrent, saturationCurrent, type Device, type Kind, type Params } from '../src/circuit/engine.js';
/** Speed limits are for a desk computer; shared build machines are slower and uneven. */
const SLOW = process.env.CI ? 5 : 1;

let passed = 0;
const failures: string[] = [];
function near(name: string, got: number, want: number, rel: number, abs = 0): void {
  if (Math.abs(got - want) <= Math.abs(want) * rel + abs) passed++;
  else failures.push(`${name}: got ${got}, want ${want}`);
}
function ok(name: string, cond: boolean, detail = ''): void { if (cond) passed++; else failures.push(`${name} ${detail}`); }

let id = 0;
const d = (kind: Kind, nets: string, params: Params = {}, name = `${kind}${++id}`): Device => ({ id: name, kind, nets: nets.split(' '), params });
const gnd = d('ground', '0');
const make = (...parts: Device[]): Engine => { const e = new Engine(); e.load([gnd, ...parts]); return e; };
/** Times at which net rises through `level`. */
function rises(e: Engine, net: string, level: number, until: number, maxDt: number): number[] {
  const out: number[] = []; let v = e.voltage(net), t = e.time;
  e.advance(until, maxDt, () => {
    const n = e.voltage(net);
    if (v < level && n >= level) out.push(t + ((e.time - t) * (level - v)) / (n - v));
    v = n; t = e.time;
  });
  return out;
}
const period = (r: number[]): number => (r[r.length - 1] - r[1]) / (r.length - 2);
function extremes(e: Engine, net: string, until: number, maxDt: number): { max: number; min: number; mean: number } {
  let max = -Infinity, min = Infinity, sum = 0, t0 = e.time, t = t0;
  e.advance(until, maxDt, () => { const v = e.voltage(net); max = Math.max(max, v); min = Math.min(min, v); sum += v * (e.time - t); t = e.time; });
  return { max, min, mean: sum / (t - t0) };
}

{ // Divider, and a potentiometer doing the same job
  const e = make(d('vdc', 'a 0', { v: 9 }), d('resistor', 'a m', { r: 2000 }), d('resistor', 'm 0', { r: 1000 }), d('pot', 'a w 0', { r: 10000, pos: 25 }));
  e.advance(1e-3, 1e-4);
  near('divider', e.voltage('m'), 3, 1e-6); near('pot wiper at 25% from the top', e.voltage('w'), 6.75, 1e-6);
}
{ // RC charge: v = V(1 - e^-t/RC)
  const e = make(d('vdc', 'a 0', { v: 5 }), d('resistor', 'a c', { r: 1000 }), d('capacitor', 'c 0', { c: 1e-6 }, 'C'));
  for (const k of [0.5, 1, 2, 5]) { e.advance(k * 1e-3, 2e-4); near(`RC at ${k} tau`, e.voltage('c'), 5 * (1 - Math.exp(-k)), 0.002); }
}
{ // RL rise
  const e = make(d('vdc', 'a 0', { v: 10 }), d('resistor', 'a c', { r: 100 }), d('inductor', 'c 0', { l: 0.1 }, 'L'));
  e.advance(1e-3, 2e-4); near('RL at 1 tau', e.currents('L')[0], 0.1 * (1 - Math.exp(-1)), 0.003);
}
{ // Damped ringing: frequency and decay
  const L = 0.01, C = 1e-6, R = 10;
  const e = make(d('vdc', 'a 0', { v: 1 }), d('resistor', 'a b', { r: R }), d('inductor', 'b c', { l: L }), d('capacitor', 'c 0', { c: C }));
  const w = Math.sqrt(1 / (L * C) - (R / (2 * L)) ** 2);
  const ex = extremes(e, 'c', 0.7e-3, 1e-4);
  near('RLC first overshoot', ex.max, 1 + Math.exp((-R / (2 * L)) * (Math.PI / w)), 0.003);
  near('RLC ringing period', period(rises(e, 'c', 1, 6e-3, 1e-4)), (2 * Math.PI) / w, 0.003);
}
{ // Lossless LC keeps its energy over 100 cycles
  const e = make(d('capacitor', 'c 0', { c: 1e-6, v0: 5 }), d('inductor', 'c 0', { l: 1e-2 }));
  e.advance(100 * 2 * Math.PI * 1e-4, 1e-4);
  near('LC amplitude after 100 cycles', extremes(e, 'c', e.time + 1e-3, 1e-4).max, 5, 0.02);
}
{ // Low-pass at its cutoff: gain 1/sqrt2
  const R = 1000, C = 1e-7, f = 1 / (2 * Math.PI * R * C);
  const e = make(d('vsin', 'a 0', { v: 1, freq: f }), d('resistor', 'a c', { r: R }), d('capacitor', 'c 0', { c: C }));
  e.advance(20 / f, 1 / f / 20); near('low-pass at cutoff', extremes(e, 'c', 23 / f, 1 / f / 20).max, Math.SQRT1_2, 0.005);
}
{ // LED through 220 ohms from 5 V; the current must satisfy both laws
  const e = make(d('vdc', 'a 0', { v: 5 }), d('resistor', 'a k', { r: 220 }, 'R'), d('led', 'k 0', { vf: 1.9 }, 'D'));
  e.advance(1e-3, 1e-4);
  const i = e.currents('R')[0], v = e.voltage('k');
  near('LED current is Ohm', i, (5 - v) / 220, 1e-6); near('LED current is Shockley', diodeCurrent('led', { vf: 1.9 }, v), i, 0.003);
  near('LED 1.9 V at 10 mA', 2 * VT * Math.log(0.01 / saturationCurrent(1.9, 0.01, 2) + 1), 1.9, 1e-6);
}
{ // Zener holds its voltage
  const e = make(d('vdc', 'a 0', { v: 12 }), d('resistor', 'a k', { r: 470 }), d('zener', '0 k', { vz: 5.1 }), d('resistor', 'k 0', { r: 2200 }));
  e.advance(1e-3, 1e-4); near('zener regulator', e.voltage('k'), 5.1, 0.02);
}
{ // Bridge rectifier: peak minus two drops
  const e = make(d('vsin', 'p q', { v: 10, freq: 50 }), d('diode', 'p o'), d('diode', 'q o'), d('diode', '0 p'), d('diode', '0 q'), d('resistor', 'o 0', { r: 1000 }), d('capacitor', 'o 0', { c: 1e-3 }));
  e.advance(0.1, 1e-3); const x = extremes(e, 'o', 0.14, 1e-3);
  ok('bridge output 8.4-8.9 V', x.max > 8.4 && x.max < 8.9, `${x.max}`); ok('bridge ripple near I/(2fC)', x.max - x.min < 0.1, `${x.max - x.min}`);
}
{ // Emitter follower and current gain
  const e = make(d('vdc', 'c 0', { v: 9 }), d('vdc', 'b 0', { v: 3 }), d('npn', 'c b e', { beta: 100 }, 'Q'), d('resistor', 'e 0', { r: 1000 }));
  e.advance(1e-3, 1e-4); const [ic, ib, ie] = e.currents('Q');
  ok('follower drops one junction', e.voltage('e') > 2.2 && e.voltage('e') < 2.5, `${e.voltage('e')}`);
  near('beta', ic / ib, 100, 0.005); near('transistor KCL', ic + ib + ie, 0, 0, 1e-12);
  const p = make(d('vdc', 'c 0', { v: 9 }), d('vdc', 'b 0', { v: 6 }), d('resistor', 'c e', { r: 1000 }), d('pnp', '0 b e', { beta: 100 }, 'Q'));
  p.advance(1e-3, 1e-4); near('PNP mirrors NPN', 9 - p.voltage('e'), e.voltage('e'), 0.003);
}
{ // Two-transistor flasher: T = 2 ln2 RC (a little less for real base drops)
  const R = 47e3, C = 1e-5;
  const e = make(d('vdc', 'v 0', { v: 9 }), d('resistor', 'v c1', { r: 1000 }), d('resistor', 'v c2', { r: 1000 }), d('resistor', 'v b1', { r: R }), d('resistor', 'v b2', { r: R * 1.0001 }),
    d('capacitor', 'c1 b2', { c: C, v0: 6 }), d('capacitor', 'c2 b1', { c: C }), d('npn', 'c1 b1 0', { beta: 100 }), d('npn', 'c2 b2 0', { beta: 100 }));
  // Each base falls by the collector swing (9 - 0.12 V) from 0.71 V, then
  // climbs through R towards 9 V until its transistor turns on near 0.6 V.
  const exact = 2 * R * C * Math.log((9 - (0.71 - 8.88)) / (9 - 0.6));
  near('astable period', period(rises(e, 'c1', 4.5, 8, 5e-3)), exact, 0.02);
}
{ // 555 astable: 1.44 / ((R1 + 2 R2) C), with its 10 ohm discharge switch included
  const R1 = 1000, R2 = 10000, C = 1e-7, low = (9 * 10) / (R1 + 10);
  const e = make(d('vdc', 'v 0', { v: 9 }), d('resistor', 'v d', { r: R1 }), d('resistor', 'd c', { r: R2 }), d('capacitor', 'c 0', { c: C }), d('timer555', 'v 0 o c c d', {}, 'U'));
  near('555 period', period(rises(e, 'o', 4.5, 0.03, 2e-4)), C * (Math.LN2 * (R1 + R2) + (R2 + (10 * R1) / (R1 + 10)) * Math.log((6 - low) / (3 - low))), 0.003);
  near('555 KCL', e.currents('U').reduce((a, b) => a + b, 0), 0, 0, 1e-12);
}
const OP = { gain: 1e5, vpos: 12, vneg: -12 };
{ // Op-amps
  const e = make(d('vdc', 'i 0', { v: 0.5 }), d('resistor', 'i m', { r: 1000 }), d('resistor', 'm o', { r: 10000 }), d('opamp', '0 m o', OP), d('opamp', 'i f f', OP));
  e.advance(1e-3, 1e-4); near('inverting gain -10', e.voltage('o'), -5, 0.001); near('buffer', e.voltage('f'), 0.5, 0.001);
  const s = make(d('vdc', 'i 0', { v: 3 }), d('resistor', 'i m', { r: 1000 }), d('resistor', 'm o', { r: 10000 }), d('opamp', '0 m o', OP));
  s.advance(1e-3, 1e-4); near('saturates at the rail', s.voltage('o'), -12, 0.002);
  const R = 10000, C = 1e-7; // relaxation oscillator, half feedback: T = 2 RC ln 3
  const r = make(d('capacitor', 'c 0', { c: C, v0: 0.1 }), d('resistor', 'o c', { r: R }), d('resistor', 'o p', { r: 10000 }), d('resistor', 'p 0', { r: 10000 }), d('opamp', 'p c o', OP));
  near('relaxation oscillator', period(rises(r, 'o', 0, 0.03, 1e-4)), 2 * R * C * Math.log(3), 0.02);
}
{ // MOSFETs
  const e = make(d('vdc', 'd 0', { v: 5 }), d('vdc', 'g 0', { v: 3 }), d('nmos', 'd g 0', { vth: 2, k: 0.02 }, 'M')); e.advance(1e-3, 1e-4);
  near('NMOS saturation', e.currents('M')[0], 0.01, 1e-4);
  for (const [vin, want] of [[0, 5], [5, 0]]) {
    const c = make(d('vdc', 'v 0', { v: 5 }), d('vdc', 'i 0', { v: vin }), d('pmos', 'o i v', { vth: 1.5, k: 0.02 }), d('nmos', 'o i 0', { vth: 1.5, k: 0.02 }), d('resistor', 'o 0', { r: 1e6 }));
    c.advance(1e-3, 1e-4); near(`CMOS inverter with ${vin} V in`, c.voltage('o'), want, 0.001, 0.001);
  }
}
{ // Boost converter: V / (1 - D), less the diode drop
  const e = make(d('vdc', 'i 0', { v: 5 }), d('inductor', 'i s', { l: 1e-3 }), d('vsquare', 'g 0', { v: 10, freq: 20000, duty: 50 }), d('nmos', 's g 0', { vth: 2, k: 2 }), d('diode', 's o'), d('capacitor', 'o 0', { c: 1e-5 }), d('resistor', 'o 0', { r: 200 }));
  e.advance(0.03, 1e-5); const x = extremes(e, 'o', 0.032, 1e-5);
  ok('boost doubles the input', x.mean > 8.9 && x.mean < 9.6, `${x.mean}`);
}
{ // Transformer 1:2, unloaded secondary
  const e = make(d('vsin', 'a 0', { v: 1, freq: 1000 }), d('transformer', 'a 0 s 0', { l: 0.1, ratio: 2 }), d('resistor', 's 0', { r: 1e5 }));
  e.advance(5e-3, 5e-5); near('transformer ratio', extremes(e, 's', 7e-3, 5e-5).max, 2, 0.01);
}
const H = { vhigh: 5 };
{ // Logic
  const table: [Kind, number[]][] = [['and', [0, 0, 0, 1]], ['or', [0, 1, 1, 1]], ['nand', [1, 1, 1, 0]], ['nor', [1, 0, 0, 0]], ['xor', [0, 1, 1, 0]]];
  for (const [kind, want] of table) want.forEach((w, k) => {
    const e = make(d('toggle', 'a', { v: 5, on: k >> 1 }), d('toggle', 'b', { v: 5, on: k & 1 }), d(kind, 'a b y', H));
    e.advance(1e-3, 1e-4); near(`${kind} ${k >> 1}${k & 1}`, e.voltage('y'), w * 5, 0.001, 0.001);
  });
  const f = make(d('vsquare', 'k 0', { v: 5, freq: 1000, duty: 50 }), d('dff', 'n k q n', H));
  near('flip-flop halves the clock', period(rises(f, 'q', 2.5, 0.02, 1e-4)), 2e-3, 1e-3);
  const l = make(d('toggle', 's', { v: 5, on: 0 }, 'S'), d('toggle', 'r', { v: 5, on: 1 }, 'R'), d('nand', 's nq q', H), d('nand', 'r q nq', H));
  l.advance(1e-3, 1e-4); ok('latch sets', l.voltage('q') > 4.9); l.set('S', { on: 1 }); l.advance(2e-3, 1e-4); ok('latch remembers', l.voltage('q') > 4.9);
  l.set('R', { on: 0 }); l.advance(3e-3, 1e-4); ok('latch resets', l.voltage('q') < 0.1);
}
{ // Edge cases a person will hit in the first minute
  const f = new Engine(); f.load([d('vdc', 'a b', { v: 9 }), d('resistor', 'a k', { r: 330 }, 'R'), d('led', 'k b', { vf: 1.9 })]); f.advance(1e-3, 1e-4);
  ok('works with no ground', f.currents('R')[0] > 0.02 && f.currents('R')[0] < 0.022, `${f.currents('R')[0]}`);
  const s = make(d('vdc', 'a 0', { v: 9 }), d('vdc', 'a 0', { v: 5 })); s.advance(1e-3, 1e-4); ok('two fighting sources are refused, not faked', s.failed);
  const o = make(d('resistor', 'x y', { r: 100 })); o.advance(1e-3, 1e-4); ok('a loose part is fine', !o.failed);
  new Engine().advance(1, 0.1); ok('an empty board is fine', true);
  const w = make(d('vdc', 'a 0', { v: 9 }), d('switch', 'a b', { on: 0 }, 'S'), d('resistor', 'b c', { r: 1000 }), d('capacitor', 'c 0', { c: 1e-6 }));
  w.advance(1e-3, 1e-4); near('open switch', w.voltage('c'), 0, 0, 0.02); w.set('S', { on: 1 }); w.advance(2e-3, 1e-4); near('switch closes', w.voltage('c'), 9 * (1 - Math.exp(-1)), 0.01);
}
const where = (doc: Doc) => (r: string) => { const [i, k] = splitRef(r); return pinAt(doc.parts.find((p) => p.id === i)!, k); };
/** Every net drawn whole, and no two nets sharing wire or corners. */
function drawnRight(name: string, doc: Doc): void {
  const { nets } = route(doc); const at = where(doc);
  const used = new Map<string, number>(); let clash = '';
  nets.forEach((n, i) => {
    const seen = new Set([at(n.pins[0]).join()]);
    for (let grew = true; grew;) { grew = false; for (const p of n.pieces) { const a = p.pts[0].join(), b = p.pts[p.pts.length - 1].join(); if (seen.has(a) !== seen.has(b)) { seen.add(a); seen.add(b); grew = true; } } }
    if (!n.pins.every((r) => seen.has(at(r).join()))) clash += ` net ${n.name} is broken;`;
    for (const p of n.pieces) for (let k = 1; k < p.pts.length; k++) {
      const [a, b] = [p.pts[k - 1], p.pts[k]]; const len = Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
      if (a[0] !== b[0] && a[1] !== b[1]) clash += ' diagonal wire;';
      const s = [Math.sign(b[0] - a[0]), Math.sign(b[1] - a[1])];
      for (let j = 0; j < len; j++) {
        const u = [a[0] + s[0] * j, a[1] + s[1] * j], v = [u[0] + s[0], u[1] + s[1]]; const key = [u, v].map(String).sort().join('|');
        if (used.has(key) && used.get(key) !== i) clash += ` nets ${n.name} and ${nets[used.get(key)!].name} overlap at ${key};`;
        used.set(key, i);
      }
    }
  });
  ok(`${name}: wires`, !clash, clash);
}
{ // Model and routing
  const doc = emptyDoc();
  addPart(doc, 'vdc', 0, 0); addPart(doc, 'resistor', 6, -6); addPart(doc, 'led', 12, 0, 1); addPart(doc, 'ground', 6, 8);
  connect(doc, 'V1.0', 'R1.0'); connect(doc, 'R1.1', 'D1.0'); connect(doc, 'D1.1', 'V1.1'); connect(doc, 'GND1.0', 'V1.1');
  drawnRight('loop', doc); ok('three pins share the return net', netOf(doc, 'V1.1')!.length === 3);
  const e = new Engine(); e.load(toDevices(doc)); e.advance(1e-3, 1e-4);
  const i = e.currents('R1')[0]; const back = route(doc).nets.find((n) => n.pins.includes('GND1.0'))!;
  const flow = pieceCurrents(back, (r) => { const [q, k] = splitRef(r); return e.currents(q)[k]; }, where(doc)).map(Math.abs).sort((a, b) => a - b);
  near('wire to ground carries nothing', flow[0], 0, 0, 1e-9); near('return wire carries the loop current', flow[flow.length - 1], i, 1e-3);
  const [a, b] = cut(back, back.pieces.find((p) => p.pts.some((q) => q.join() === '6,8'))!, where(doc)); ok('cutting splits the net', a.length + b.length === 3 && Math.min(a.length, b.length) === 1);
  const round = readDoc(JSON.parse(JSON.stringify(doc)))!; ok('saves and loads', round.parts.length === 4 && round.nets.length === 3);
  addPart(doc, 'resistor', 10, -6); ok('touching pins join', netOf(doc, 'R2.0')?.includes('R1.1') === true);
  disconnect(doc, 'R2'); removePart(doc, 'D1'); ok('removing a part tidies its nets', !doc.nets.flat().some((r) => /^(D1|R2)\./.test(r)));
  ok('hostile files are refused', readDoc({ parts: [{ id: '<img>', kind: 'resistor' }], nets: [] }) === null && readDoc({ parts: [{ id: 'a', kind: 'constructor' }], nets: [] }) === null && readDoc(null) === null);
}
{ // No ground symbol: the battery's minus side is 0 V, and stays there
  const e = make(d('vdc', 'a b', { v: 9 }), d('resistor', 'a c', { r: 1000 }), d('resistor', 'c b', { r: 2000 })); e.advance(3, 0.01);
  near('ungrounded top', e.voltage('a'), 9, 1e-6); near('ungrounded middle', e.voltage('c'), 6, 1e-6); near('ungrounded bottom', e.voltage('b'), 0, 1e-9);
  const t = make(d('vsin', 'p 0', { v: 5, freq: 50 }), d('ground', '0'), d('transformer', 'p 0 s r', { l: 1, ratio: 2 }), d('resistor', 's r', { r: 1000 })); t.advance(0.005, 1e-5); near('isolated winding', Math.abs(t.voltage('r')), 0, 1e-9); ok('isolated winding works', Math.abs(t.voltage('s')) > 5, `${t.voltage('s')}`);
}
{ // Random sheets
  let seed = 7; const rnd = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  for (let t = 0; t < 25; t++) {
    const doc = emptyDoc(); const kinds: Kind[] = ['resistor', 'capacitor', 'npn', 'opamp', 'vdc', 'led', 'ground', 'timer555', 'nand'];
    for (let k = 0; k < 14; k++) { const p = addPart(doc, kinds[rnd(kinds.length)], (k % 5) * 11 + rnd(3), Math.floor(k / 5) * 13 + rnd(3), rnd(4)); void p; }
    const pins = doc.parts.flatMap((p) => toDevices({ ...doc, parts: [p] })[0].nets.map((_, k) => `${p.id}.${k}`));
    for (let k = 0; k < 14; k++) connect(doc, pins[rnd(pins.length)], pins[rnd(pins.length)]);
    drawnRight(`random sheet ${t}`, doc);
  }
  void boxOf;
}
{ // Units
  for (const [t, v] of [['4k7', 4700], ['100n', 1e-7], ['2.2 MΩ', 2.2e6], ['1e-6', 1e-6], ['10µF', 1e-5], ['-3', -3], ['47 uF', 4.7e-5]] as [string, number][]) near(`reads ${t}`, parseSI(t) ?? NaN, v, 1e-9);
  ok('rejects nonsense', parseSI('abc') === null && parseSI('') === null);
  ok('writes units', formatSI(4700, 'Ω') === '4.7 kΩ' && formatSI(1e-7, 'F') === '100 nF' && formatSI(0.0188, 'A') === '18.8 mA' && formatSI(999.9999, 'Ω') === '1 kΩ', formatSI(999.9999, 'Ω'));
}
{ // Speed: a flasher frame must fit easily inside 16 ms
  const e = make(d('vdc', 'v 0', { v: 9 }), ...['1 2', '2 1'].flatMap((p) => { const [a, b] = p.split(' '); return [d('resistor', `v l${a}`, { r: 470 }), d('led', `l${a} c${a}`, { vf: 1.9 }), d('resistor', `v b${a}`, { r: a === '1' ? 47000 : 47100 }), d('capacitor', `c${a} b${b}`, { c: 1e-5 }), d('npn', `c${a} b${a} 0`, { beta: 100 })]; }));
  const t0 = performance.now(); for (let k = 1; k <= 300; k++) e.advance(k / 60, 1 / 60 / 20);
  const ms = (performance.now() - t0) / 300; console.log(`flasher: ${ms.toFixed(2)} ms per frame at real speed`); ok('fast enough', ms < 5 * SLOW, `${ms}`);
}
{ // Every ready-made circuit draws cleanly, runs, and does what its note says
  const run = (id: string, set: [string, string, number][] = []) => {
    const x = EXAMPLES.find((q) => q.id === id)!; const doc = x.build();
    for (const [p, k, v] of set) doc.parts.find((q) => q.id === p)!.params[k] = v;
    const e = new Engine(); e.load(toDevices(doc));
    const v = (ref: string) => e.voltage(netOf(doc, ref)![0]), i = (p: string) => e.currents(p)[0];
    const span = (secs: number, read: () => number, steps = 4000) => { let lo = Infinity, hi = -Infinity, ups = 0, was = read(); const from = e.time; const all: number[] = []; for (let n = 1; n <= steps; n++) { e.advance(from + (secs * n) / steps, secs / steps); const y = read(); all.push(y); lo = Math.min(lo, y); hi = Math.max(hi, y); } const mid = (lo + hi) / 2; for (const y of all) { if (was < mid && y >= mid) ups++; was = y; } return { lo, hi, ups }; };
    return { doc, e, v, i, span };
  };
  for (const x of EXAMPLES) {
    const doc = x.build(); drawnRight(`example ${x.id}`, doc);
    const again = readDoc(JSON.parse(JSON.stringify(doc)))!; ok(`${x.id} saves and loads`, JSON.stringify(again.nets) === JSON.stringify(doc.nets) && again.watch.length === doc.watch.length);
    for (const p of doc.parts) for (const q of doc.parts) if (p.id < q.id) { const a = boxOf(p), b = boxOf(q); ok(`${x.id}: ${p.id} clear of ${q.id}`, a[0] >= b[2] || b[0] >= a[2] || a[1] >= b[3] || b[1] >= a[3]); }
    const e = new Engine(); e.load(toDevices(doc)); const sp = doc.autoSpeed ? suggestSpeed(doc) : doc.speed; const t0 = performance.now();
    for (let k = 1; k <= 120; k++) e.advance((k * sp) / 60, sp / 60 / 30); const ms = (performance.now() - t0) / 120;
    ok(`${x.id} runs`, !e.failed && ms < 8 * SLOW, `${ms.toFixed(1)} ms a frame, failed ${e.failed}`);
  }
  { const r = run('led'); r.e.advance(0.1, 0.01); ok('LED current is sensible', Math.abs(r.i('D1') - 0.015) < 0.0005, `${r.i('D1')}`); }
  { const r = run('divider'); r.e.advance(0.1, 0.01); near('divider third', r.v('R2.0') / r.v('V1.0'), 1 / 3, 1e-4); const a = r.v('P1.1'); r.e.set('P1', { pos: 90 }); r.e.advance(0.2, 0.01); ok('pot moves the output up', r.v('P1.1') > a, `${a} to ${r.v('P1.1')}`); }
  { const r = run('rc'); r.e.set('S1', { on: 1 }); const from = r.e.time; r.e.advance(from + 0.47, 1e-3); const a = r.v('C1.0'), r2 = run('rc'); r2.e.advance(0.47, 1e-3); const b = r2.v('C1.0'); near('one time constant', Math.max(a, b) / r.v('V1.0'), 1 - Math.exp(-1), 0.01); near('other way empties', Math.min(a, b), 0, 1e-3); }
  { const r = run('lowpass'); r.span(5e-3, () => 0); const s = r.span(1.25e-3, () => r.v('C1.0')); near('corner frequency', (s.hi - s.lo) / 10, 1 / Math.hypot(1, 2 * Math.PI * 1600 * 1e-4), 0.01); }
  { const r = run('ringing'); const s = r.span(2.4e-3, () => r.v('C1.0')); ok('rings past the drive', s.hi > 7, `${s.hi}`); }
  { const r = run('bridge'); r.span(0.1, () => 0); const s = r.span(0.02, () => r.v('R1.0') - r.v('R1.1')); ok('smooth DC from AC', s.lo > 7 && s.hi < 12, `${s.lo}..${s.hi}`); }
  { const r = run('transistor'); r.e.advance(0.01, 1e-3); const off = r.i('LA1'); r.e.set('S1', { on: 1 }); r.e.advance(0.02, 1e-3); ok('base switches the lamp', Math.abs(off) < 1e-6 && r.i('LA1') > 0.08 && r.i('R1') < r.i('LA1') / 10, `${off} ${r.i('LA1')} ${r.i('R1')}`); }
  { const r = run('amplifier'); r.span(0.1, () => 0, 8000); const o = r.span(2e-3, () => r.v('Q1.0')); const n = r.span(2e-3, () => r.v('V2.0')); const g = (o.hi - o.lo) / (n.hi - n.lo); ok('amplifier gain', g > 4 && g < 4.7, `${g}`); }
  { const r = run('flasher'); r.span(2, () => 0, 8000); const s = r.span(4, () => r.v('Q1.0'), 8000); ok('flasher flashes', s.ups >= 3 && s.hi - s.lo > 4, JSON.stringify(s)); }
  { const r = run('cmos'); r.e.advance(0.01, 1e-3); const a = r.v('M1.0'); const on = r.doc.parts.find((p) => p.id === 'IN1')!.params.on; r.e.set('IN1', { on: on ? 0 : 1 }); r.e.advance(0.02, 1e-3); const b = r.v('M1.0'); ok('inverter inverts', Math.abs(a - b) > 3.5, `${a} ${b}`); }
  { const r = run('inverting'); r.span(2e-3, () => 0); const s = r.span(1e-3, () => r.v('U1.2')); near('op-amp gain', (s.hi - s.lo) / 2, 4.7, 0.05); }
  { const r = run('timer'); r.span(2, () => 0, 8000); const s = r.span(10.12, () => r.v('U1.2'), 20000); near('555 rate', s.ups, 10.12 / (0.693 * (1e4 + 2 * 6.8e4) * 1e-5), 1); }
  { const r = run('relax'); r.span(0.02, () => 0, 8000); const s = r.span(0.022, () => r.v('U1.2'), 8000); near('op-amp oscillator rate', s.ups, 10, 1); }
  { const r = run('boost'); r.span(0.012, () => 0, 40000); const s = r.span(5e-5, () => r.v('R1.0')); ok('boost doubles', s.lo > 8 && s.hi < 10.5, `${s.lo}..${s.hi}`); }
  { const r = run('latch'); r.e.set('IN1', { on: 0 }); r.e.advance(0.01, 1e-3); r.e.set('IN1', { on: 1 }); r.e.advance(0.02, 1e-3); const a = r.v('G1.2'); r.e.set('IN2', { on: 0 }); r.e.advance(0.03, 1e-3); r.e.set('IN2', { on: 1 }); r.e.advance(0.04, 1e-3); ok('latch remembers both', a > 3 && r.v('G1.2') < 1, `${a} ${r.v('G1.2')}`); }
  { const r = run('counter'); r.span(0.6, () => 0); const s = r.span(8, () => r.v('U2.2'), 8000); near('divides by four', s.ups, 4, 1); }
}
console.log(`circuit tests: ${passed} passed, ${failures.length} failed`);
failures.forEach((f) => console.log(`  FAIL: ${f}`));
if (failures.length) process.exit(1);
