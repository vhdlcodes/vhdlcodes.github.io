/**
 * The circuit document: parts on a grid and the nets joining their pins,
 * plus everything derived from it that is not drawing. Pure: no DOM.
 */
import type { Device, Kind, Params } from './engine.js';

export interface ParamSpec {
  key: string; label: string; unit: string;
  min: number; max: number; def: number;
  /** log: the knob turns through decades. lin: through min..max. */
  scale: 'log' | 'lin';
  step?: number;
  /** Named choices instead of a number. */
  options?: string[];
}
export type Pt = [number, number];
export interface PartSpec {
  kind: Kind; name: string; prefix: string; group: string; words: string;
  pins: Pt[]; pinNames?: string[];
  /** Body: x0, y0, x1, y1 in grid units. Wires go around it. */
  box: [number, number, number, number];
  params: ParamSpec[];
  /** One plain sentence for the panel. */
  about: string;
}

const log = (key: string, label: string, unit: string, min: number, max: number, def: number): ParamSpec => ({ key, label, unit, min, max, def, scale: 'log' });
const lin = (key: string, label: string, unit: string, min: number, max: number, def: number, step: number): ParamSpec => ({ key, label, unit, min, max, def, step, scale: 'lin' });
const onOff = (label = 'State', off = 'Open', on = 'Closed'): ParamSpec => ({ key: 'on', label, unit: '', min: 0, max: 1, def: 0, scale: 'lin', step: 1, options: [off, on] });

const H: Pt[] = [[-2, 0], [2, 0]], V: Pt[] = [[0, -2], [0, 2]];
const FLAT: PartSpec['box'] = [-1.2, -0.5, 1.2, 0.5], ROUND: PartSpec['box'] = [-0.9, -1, 0.9, 1];
const GATE: Pt[] = [[-3, -1], [-3, 1], [3, 0]];
const HIGH = lin('vhigh', 'Logic high', 'V', 1.8, 15, 5, 0.1);

/** LED colours: name, forward volts at 10 mA, light. */
export const LEDS: { name: string; vf: number; css: string }[] = [
  { name: 'Red', vf: 1.9, css: '#ff4b3e' }, { name: 'Amber', vf: 2.0, css: '#ffb224' },
  { name: 'Green', vf: 2.2, css: '#3ddc6b' }, { name: 'Blue', vf: 3.0, css: '#4a8dff' },
  { name: 'White', vf: 3.0, css: '#f4f1e8' },
];

export const PARTS: PartSpec[] = [
  { kind: 'vdc', name: 'Battery', prefix: 'V', group: 'Sources', words: 'dc voltage supply cell power', pins: V, box: [-0.9, -0.6, 0.9, 0.6], params: [lin('v', 'Voltage', 'V', -30, 30, 9, 0.1)], about: 'Holds a steady voltage between its two ends, whatever current is asked of it.' },
  { kind: 'ground', name: 'Ground', prefix: 'GND', group: 'Sources', words: 'gnd zero 0v earth reference', pins: [[0, 0]], box: [-0.8, 0.5, 0.8, 1.6], params: [], about: 'Marks the point that counts as 0 V. Every other voltage is measured from here.' },
  { kind: 'vsin', name: 'Sine source', prefix: 'V', group: 'Sources', words: 'ac voltage signal generator wave mains', pins: V, box: ROUND, params: [lin('v', 'Amplitude', 'V', 0, 50, 5, 0.1), log('freq', 'Frequency', 'Hz', 0.1, 1e7, 1000), lin('offset', 'Offset', 'V', -20, 20, 0, 0.1), lin('phase', 'Phase', '°', -180, 180, 0, 5)], about: 'A smooth alternating voltage, like a signal generator.' },
  { kind: 'vsquare', name: 'Clock', prefix: 'V', group: 'Sources', words: 'square pulse pwm digital wave', pins: V, box: ROUND, params: [lin('v', 'High level', 'V', -30, 30, 5, 0.1), lin('low', 'Low level', 'V', -30, 30, 0, 0.1), log('freq', 'Frequency', 'Hz', 0.1, 1e7, 1), lin('duty', 'Duty', '%', 1, 99, 50, 1)], about: 'Jumps between two levels. Duty is the share of time spent high.' },
  { kind: 'idc', name: 'Current source', prefix: 'I', group: 'Sources', words: 'dc amps constant', pins: V, box: ROUND, params: [log('i', 'Current', 'A', 1e-9, 10, 0.01)], about: 'Pushes a steady current, using whatever voltage that takes.' },
  { kind: 'toggle', name: 'Logic input', prefix: 'IN', group: 'Sources', words: 'digital high low 1 0 switch', pins: [[2, 0]], box: [-0.9, -0.9, 0.9, 0.9], params: [onOff('Level', 'Low', 'High'), lin('v', 'High level', 'V', 1.8, 15, 5, 0.1)], about: 'A switchable 0 or 1. Click it while the circuit runs.' },

  { kind: 'resistor', name: 'Resistor', prefix: 'R', group: 'Basics', words: 'ohm resistance', pins: H, box: FLAT, params: [log('r', 'Resistance', 'Ω', 0.1, 1e8, 1000)], about: 'Current is voltage divided by resistance.' },
  { kind: 'pot', name: 'Potentiometer', prefix: 'P', group: 'Basics', words: 'variable resistor pot knob trimmer divider', pins: [[-2, 0], [0, 2], [2, 0]], pinNames: ['end', 'wiper', 'end'], box: [-1.2, -0.5, 1.2, 1], params: [lin('pos', 'Position', '%', 0, 100, 50, 1), log('r', 'Total', 'Ω', 10, 1e7, 10000)], about: 'A resistor with a sliding contact. Turn it to split the voltage.' },
  { kind: 'capacitor', name: 'Capacitor', prefix: 'C', group: 'Basics', words: 'farad charge store', pins: H, box: [-0.5, -0.9, 0.5, 0.9], params: [log('c', 'Capacitance', 'F', 1e-13, 1, 1e-6), lin('v0', 'Starts at', 'V', -30, 30, 0, 0.1)], about: 'Stores charge. Its voltage cannot jump; it has to fill or empty.' },
  { kind: 'inductor', name: 'Inductor', prefix: 'L', group: 'Basics', words: 'coil henry choke', pins: H, box: FLAT, params: [log('l', 'Inductance', 'H', 1e-10, 100, 1e-3)], about: 'Stores energy in a magnetic field. Its current cannot jump.' },
  { kind: 'transformer', name: 'Transformer', prefix: 'T', group: 'Basics', words: 'coupled coils turns ratio', pins: [[-2, -2], [-2, 2], [2, -2], [2, 2]], pinNames: ['primary', 'primary', 'secondary', 'secondary'], box: [-1.3, -1.6, 1.3, 1.6], params: [log('ratio', 'Turns ratio', '×', 0.01, 100, 1), log('l', 'Primary', 'H', 1e-6, 100, 1)], about: 'Two coils sharing one core. The voltage scales with the turns ratio.' },
  { kind: 'lamp', name: 'Lamp', prefix: 'LA', group: 'Basics', words: 'bulb light', pins: H, box: [-0.9, -0.9, 0.9, 0.9], params: [log('r', 'Resistance', 'Ω', 1, 1e4, 100), log('w', 'Full brightness', 'W', 0.01, 100, 0.5)], about: 'A resistor that glows with the power it turns into heat.' },

  { kind: 'switch', name: 'Switch', prefix: 'S', group: 'Switches', words: 'spst toggle on off', pins: H, box: [-1.1, -0.8, 1.1, 0.4], params: [onOff()], about: 'Open or closed. Click it while the circuit runs.' },
  { kind: 'button', name: 'Push button', prefix: 'S', group: 'Switches', words: 'momentary press', pins: H, box: [-1.1, -1, 1.1, 0.4], params: [onOff('State', 'Released', 'Pressed')], about: 'Closed only while you hold it down.' },
  { kind: 'spdt', name: 'Two-way switch', prefix: 'S', group: 'Switches', words: 'spdt changeover selector', pins: [[-2, 0], [2, -1], [2, 1]], pinNames: ['common', 'A', 'B'], box: [-1.1, -1.2, 1.1, 1.2], params: [onOff('Position', 'A', 'B')], about: 'Connects the common pin to one side or the other.' },

  { kind: 'diode', name: 'Diode', prefix: 'D', group: 'Diodes', words: 'rectifier 1n4148 one way', pins: H, box: [-0.7, -0.6, 0.7, 0.6], params: [], about: 'Lets current through one way only, at a cost of about 0.7 V.' },
  { kind: 'led', name: 'LED', prefix: 'D', group: 'Diodes', words: 'light emitting diode', pins: H, box: [-0.7, -1.2, 0.9, 0.6], params: [{ key: 'color', label: 'Colour', unit: '', min: 0, max: 4, def: 0, scale: 'lin', step: 1, options: LEDS.map((l) => l.name) }], about: 'A diode that lights up. Always give it a resistor to set the current.' },
  { kind: 'zener', name: 'Zener diode', prefix: 'D', group: 'Diodes', words: 'reference regulator breakdown', pins: H, box: [-0.7, -0.6, 0.7, 0.6], params: [lin('vz', 'Breakdown', 'V', 2, 30, 5.1, 0.1)], about: 'Conducts backwards at one exact voltage, so it makes a reference.' },

  { kind: 'npn', name: 'NPN transistor', prefix: 'Q', group: 'Transistors', words: 'bjt bipolar amplifier switch', pins: [[1, -2], [-2, 0], [1, 2]], pinNames: ['collector', 'base', 'emitter'], box: [-1, -1.1, 1.2, 1.1], params: [log('beta', 'Current gain', '×', 10, 1000, 100)], about: 'A small base current controls a collector current many times larger.' },
  { kind: 'pnp', name: 'PNP transistor', prefix: 'Q', group: 'Transistors', words: 'bjt bipolar amplifier switch high side', pins: [[1, 2], [-2, 0], [1, -2]], pinNames: ['collector', 'base', 'emitter'], box: [-1, -1.1, 1.2, 1.1], params: [log('beta', 'Current gain', '×', 10, 1000, 100)], about: 'The mirror image of an NPN: pull the base low to turn it on.' },
  { kind: 'nmos', name: 'N-MOSFET', prefix: 'M', group: 'Transistors', words: 'nmos fet switch power', pins: [[1, -2], [-2, 0], [1, 2]], pinNames: ['drain', 'gate', 'source'], box: [-1, -1.1, 1.2, 1.1], params: [lin('vth', 'Threshold', 'V', 0.3, 6, 2, 0.1), log('k', 'Strength', 'A/V²', 1e-5, 100, 0.1)], about: 'Gate voltage opens a channel. The gate itself takes no steady current.' },
  { kind: 'pmos', name: 'P-MOSFET', prefix: 'M', group: 'Transistors', words: 'pmos fet switch high side', pins: [[1, 2], [-2, 0], [1, -2]], pinNames: ['drain', 'gate', 'source'], box: [-1, -1.1, 1.2, 1.1], params: [lin('vth', 'Threshold', 'V', 0.3, 6, 2, 0.1), log('k', 'Strength', 'A/V²', 1e-5, 100, 0.1)], about: 'Turns on when the gate is pulled below the source.' },

  { kind: 'opamp', name: 'Op-amp', prefix: 'U', group: 'Chips', words: 'operational amplifier comparator', pins: [[-3, 1], [-3, -1], [3, 0]], pinNames: ['+', '−', 'out'], box: [-2, -2, 2, 2], params: [lin('vpos', 'Top rail', 'V', 0, 30, 12, 0.5), lin('vneg', 'Bottom rail', 'V', -30, 0, -12, 0.5), log('gain', 'Open-loop gain', '×', 10, 1e6, 1e5)], about: 'Multiplies the difference between its inputs enormously. Feedback tames it.' },
  { kind: 'timer555', name: '555 timer', prefix: 'U', group: 'Chips', words: 'ne555 oscillator monostable astable', pins: [[0, -4], [0, 4], [3, 0], [-3, 2], [-3, 0], [-3, -2]], pinNames: ['VCC', 'GND', 'OUT', 'TRG', 'THR', 'DIS'], box: [-2, -3, 2, 3], params: [], about: 'Goes high when TRG falls below a third of the supply, low when THR passes two thirds.' },

  { kind: 'and', name: 'AND', prefix: 'G', group: 'Logic', words: 'gate', pins: GATE, box: [-1.6, -1.4, 1.6, 1.4], params: [HIGH], about: 'High only when both inputs are high.' },
  { kind: 'or', name: 'OR', prefix: 'G', group: 'Logic', words: 'gate', pins: GATE, box: [-1.6, -1.4, 1.6, 1.4], params: [HIGH], about: 'High when either input is high.' },
  { kind: 'not', name: 'NOT', prefix: 'G', group: 'Logic', words: 'gate inverter', pins: [[-3, 0], [3, 0]], box: [-1.4, -1.2, 1.6, 1.2], params: [HIGH], about: 'The opposite of its input.' },
  { kind: 'nand', name: 'NAND', prefix: 'G', group: 'Logic', words: 'gate', pins: GATE, box: [-1.6, -1.4, 1.9, 1.4], params: [HIGH], about: 'Low only when both inputs are high. Every other gate can be built from it.' },
  { kind: 'nor', name: 'NOR', prefix: 'G', group: 'Logic', words: 'gate', pins: GATE, box: [-1.6, -1.4, 1.9, 1.4], params: [HIGH], about: 'High only when both inputs are low.' },
  { kind: 'xor', name: 'XOR', prefix: 'G', group: 'Logic', words: 'gate exclusive', pins: GATE, box: [-1.9, -1.4, 1.6, 1.4], params: [HIGH], about: 'High when the inputs differ.' },
  { kind: 'dff', name: 'D flip-flop', prefix: 'U', group: 'Logic', words: 'register memory latch clock', pins: [[-3, -1], [-3, 1], [3, -1], [3, 1]], pinNames: ['D', 'CLK', 'Q', 'Q̄'], box: [-2, -2, 2, 2], params: [HIGH], about: 'Copies D to Q at each rising clock edge, and holds it until the next.' },
];
const SPEC = new Map(PARTS.map((p) => [p.kind, p]));
export const specOf = (kind: Kind): PartSpec => SPEC.get(kind)!;

export interface Part { id: string; kind: Kind; x: number; y: number; rot: number; flip: boolean; params: Params }
export interface Trace { type: 'v' | 'i'; ref: string }
export interface Doc {
  name: string;
  parts: Part[];
  /** Pins joined together, each written "partId.pinIndex". */
  nets: string[][];
  /** Circuit seconds per real second. */
  speed: number;
  /** Pick the speed from the circuit instead. */
  autoSpeed: boolean;
  watch: Trace[];
  note?: string;
}
export const emptyDoc = (): Doc => ({ name: 'Untitled circuit', parts: [], nets: [], speed: 1, autoSpeed: true, watch: [] });
export const pinRef = (id: string, k: number): string => `${id}.${k}`;
export const splitRef = (ref: string): [string, number] => {
  const dot = ref.lastIndexOf('.');
  return [ref.slice(0, dot), Number(ref.slice(dot + 1))];
};

export function transform(p: Pick<Part, 'x' | 'y' | 'rot' | 'flip'>, [px, py]: Pt): Pt {
  let x = p.flip ? -px : px, y = py;
  for (let k = 0; k < p.rot; k++) [x, y] = [-y, x];
  return [p.x + x, p.y + y];
}
export const pinAt = (p: Part, k: number): Pt => transform(p, specOf(p.kind).pins[k]);
export function boxOf(p: Part): [number, number, number, number] {
  const [x0, y0, x1, y1] = specOf(p.kind).box;
  const a = transform(p, [x0, y0]), b = transform(p, [x1, y1]);
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
}

export function newId(doc: Doc, kind: Kind): string {
  const { prefix } = specOf(kind);
  const used = new Set(doc.parts.map((p) => p.id));
  for (let n = 1; ; n++) if (!used.has(prefix + n)) return prefix + n;
}
export function defaults(kind: Kind): Params {
  return Object.fromEntries(specOf(kind).params.map((s) => [s.key, s.def]));
}
export function addPart(doc: Doc, kind: Kind, x: number, y: number, rot = 0, flip = false, params: Params = {}): Part {
  const part: Part = { id: newId(doc, kind), kind, x, y, rot, flip, params: { ...defaults(kind), ...params } };
  doc.parts.push(part);
  joinTouching(doc, part);
  return part;
}
/** Pins dropped on top of other pins are connected. */
export function joinTouching(doc: Doc, part: Part): void {
  specOf(part.kind).pins.forEach((_, k) => {
    const [x, y] = pinAt(part, k);
    for (const other of doc.parts) {
      if (other === part) continue;
      specOf(other.kind).pins.forEach((_o, j) => {
        const [ox, oy] = pinAt(other, j);
        if (ox === x && oy === y) connect(doc, pinRef(part.id, k), pinRef(other.id, j));
      });
    }
  });
}
export const netOf = (doc: Doc, ref: string): string[] | undefined => doc.nets.find((n) => n.includes(ref));
export function connect(doc: Doc, a: string, b: string): boolean {
  if (a === b) return false;
  const na = netOf(doc, a) ?? [a], nb = netOf(doc, b) ?? [b];
  if (na === nb) return false;
  doc.nets = doc.nets.filter((n) => n !== na && n !== nb);
  doc.nets.push([...na, ...nb]);
  return true;
}
export function disconnect(doc: Doc, partId: string): void {
  doc.nets = doc.nets.map((n) => n.filter((r) => splitRef(r)[0] !== partId)).filter((n) => n.length > 1);
}
export function removePart(doc: Doc, partId: string): void {
  disconnect(doc, partId);
  doc.parts = doc.parts.filter((p) => p.id !== partId);
  const pins = new Set(doc.parts.flatMap((p) => specOf(p.kind).pins.map((_, k) => pinRef(p.id, k))));
  doc.watch = doc.watch.filter((t) => (t.type === 'i' ? doc.parts.some((p) => p.id === t.ref) : pins.has(t.ref)));
}

/** Name of the net a pin is on; a loose pin is its own net. */
export const netName = (doc: Doc, ref: string): string => netOf(doc, ref)?.[0] ?? ref;

export function toDevices(doc: Doc): Device[] {
  const name = new Map<string, string>();
  for (const n of doc.nets) for (const r of n) name.set(r, n[0]);
  return doc.parts.map((p) => {
    const params = { ...p.params };
    if (p.kind === 'led') params.vf = LEDS[p.params.color]?.vf ?? 1.9;
    return { id: p.id, kind: p.kind, nets: specOf(p.kind).pins.map((_, k) => name.get(pinRef(p.id, k)) ?? pinRef(p.id, k)), params };
  });
}

/* ---- numbers with units ---- */

const SI: [number, string][] = [[1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p'], [1e-15, 'f']];
export function formatSI(v: number, unit: string, digits = 3): string {
  if (!Number.isFinite(v)) return `— ${unit}`;
  if (v === 0) return `0 ${unit}`.trim();
  if (unit === '%' || unit === '°' || unit === '×' || unit === 'A/V²') return `${Number(v.toPrecision(digits + 1))}${unit === '%' || unit === '°' ? '' : ' '}${unit}`;
  const a = Math.abs(Number(v.toPrecision(digits)));
  const [k, s] = SI.find(([m]) => a >= m * 0.99999) ?? SI[SI.length - 1];
  return `${Number((v / k).toPrecision(digits))} ${s}${unit}`.trim();
}
/** Reads "4k7", "100n", "2.2 MΩ", "1e-6". Null when it is not a number. */
export function parseSI(text: string): number | null {
  const t = text.trim().replace(/,/g, '.').replace(/μ/g, 'µ').replace(/−/g, '-');
  const plain = Number(t);
  if (t !== '' && Number.isFinite(plain)) return plain;
  const mult: Record<string, number> = { G: 1e9, M: 1e6, k: 1e3, K: 1e3, m: 1e-3, u: 1e-6, 'µ': 1e-6, n: 1e-9, p: 1e-12, f: 1e-15, R: 1 };
  const mid = t.match(/^([-+]?\d+)([GMkKmuµnpfR])(\d+)/);
  if (mid) return Number(`${mid[1]}.${mid[3]}`) * mult[mid[2]];
  const m = t.match(/^([-+]?\d*\.?\d+(?:e[-+]?\d+)?)\s*([GMkKmuµnpf])?\s*(Ω|ohms?|F|H|V|A|W|Hz|s|%|°|×|x|A\/V²)?$/i);
  return m ? Number(m[1]) * (m[2] ? mult[m[2]] : 1) : null;
}
/** Snap to three significant figures (or the spec's step), within range. */
export function tidy(spec: ParamSpec, v: number): number {
  const x = Math.min(spec.max, Math.max(spec.min, v));
  return spec.scale === 'log' ? Number(x.toPrecision(3)) : Number((Math.round(x / spec.step!) * spec.step!).toFixed(6));
}

/* ---- untrusted input: saved files and share links ---- */

export function readDoc(raw: unknown): Doc | null {
  const o = raw as Partial<Doc> | null;
  if (!o || !Array.isArray(o.parts) || !Array.isArray(o.nets) || o.parts.length > 400) return null;
  const doc = emptyDoc();
  const num = (v: unknown, lo: number, hi: number, def: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def);
  for (const p of o.parts as Partial<Part>[]) {
    const spec = SPEC.get(p?.kind as Kind);
    if (!spec || typeof p.id !== 'string' || !/^[\w-]{1,16}$/.test(p.id) || doc.parts.some((q) => q.id === p.id)) return null;
    doc.parts.push({
      id: p.id, kind: spec.kind, x: Math.round(num(p.x, -500, 500, 0)), y: Math.round(num(p.y, -500, 500, 0)),
      rot: Math.round(num(p.rot, 0, 3, 0)), flip: p.flip === true,
      params: Object.fromEntries(spec.params.map((s) => [s.key, num(p.params?.[s.key], s.min, s.max, s.def)])),
    });
  }
  const pins = new Set(doc.parts.flatMap((p) => specOf(p.kind).pins.map((_, k) => pinRef(p.id, k))));
  for (const n of o.nets) if (Array.isArray(n)) {
    const refs = n.filter((r) => pins.has(r));
    for (let k = 1; k < refs.length; k++) connect(doc, refs[0], refs[k]);
  }
  doc.name = typeof o.name === 'string' ? o.name.slice(0, 60) : doc.name;
  if (typeof o.note === 'string') doc.note = o.note.slice(0, 600);
  doc.speed = num(o.speed, 1e-9, 10, 1);
  doc.autoSpeed = o.autoSpeed === true;
  for (const t of (Array.isArray(o.watch) ? o.watch : []).slice(0, 4)) {
    if (t?.type === 'v' && pins.has(t.ref)) doc.watch.push({ type: 'v', ref: t.ref });
    if (t?.type === 'i' && doc.parts.some((p) => p.id === t.ref)) doc.watch.push({ type: 'i', ref: t.ref });
  }
  return doc;
}

/** A speed at which this circuit's own rhythm is easy to watch. */
export function suggestSpeed(doc: Doc): number {
  const freqs = doc.parts.filter((p) => p.kind === 'vsin' || p.kind === 'vsquare').map((p) => p.params.freq);
  let period: number;
  if (freqs.length) period = 1 / Math.max(...freqs);
  else {
    const all = (k: string, kinds: Kind[]) => doc.parts.filter((p) => kinds.includes(p.kind)).map((p) => p.params[k]).sort((a, b) => a - b);
    const mid = (a: number[]) => a[a.length >> 1];
    const c = mid(all('c', ['capacitor'])), l = mid(all('l', ['inductor'])), r = mid(all('r', ['resistor', 'pot']));
    if (c && l) period = 2 * Math.PI * Math.sqrt(l * c);
    else if (c && r) period = 1.4 * r * c;
    else if (l && r) period = (4 * l) / r;
    else return 1;
  }
  return Math.min(1, Number((period / 1.6).toPrecision(1)));
}
