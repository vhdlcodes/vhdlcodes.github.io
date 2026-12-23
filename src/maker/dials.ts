/**
 * Maker dial knobs + wave-viewer maths — pure (no DOM) so the same code
 * runs in the UI and in tests.
 *
 * Dial model: one tactile rotary knob per value. Log-scale parts
 * (R/C/L) sweep decades across a 270° throw; linear parts (volts, cm,
 * MHz) sweep their range. Detents snap to E12/E24 standard values when
 * the snap toggle is on — the values you can actually buy.
 */

export const E12 = [1.0, 1.2, 1.5, 1.8, 2.2, 2.7, 3.3, 3.9, 4.7, 5.6, 6.8, 8.2];
export const E24 = [
  1.0, 1.1, 1.2, 1.3, 1.5, 1.6, 1.8, 2.0, 2.2, 2.4, 2.7, 3.0,
  3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1,
];

/** Nearest E-series standard value (geometric nearest, decade-aware). */
export function snapE(value: number, series: 'E12' | 'E24' = 'E24'): number {
  if (!(value > 0)) return value;
  const table = series === 'E12' ? E12 : E24;
  const decade = Math.pow(10, Math.floor(Math.log10(value)));
  let best = table[0] * decade;
  let bestErr = Infinity;
  for (const m of [...table, 10]) {
    const cand = m * decade;
    const err = Math.abs(Math.log(cand / value));
    if (err < bestErr) { bestErr = err; best = cand; }
  }
  // Kill float dust: 4700.000000001 -> 4700, 25e-12 stays exact-ish.
  return Number(best.toPrecision(6));
}

/** Step to the next/previous standard value (dial detent click). */
export function stepE(value: number, dir: 1 | -1, series: 'E12' | 'E24' = 'E24'): number {
  const table = series === 'E12' ? E12 : E24;
  const snapped = snapE(value, series);
  const decade = Math.pow(10, Math.floor(Math.log10(snapped)));
  const mant = snapped / decade;
  let idx = table.findIndex((m) => Math.abs(m - mant) < 1e-9);
  if (idx < 0) idx = 0;
  idx += dir;
  if (idx >= table.length) return Number((table[0] * decade * 10).toPrecision(6));
  if (idx < 0) return Number((table[table.length - 1] * decade / 10).toPrecision(6));
  return Number((table[idx] * decade).toPrecision(6));
}

const PREFIXES: [number, string][] = [
  [1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p'],
];

/** Engineering format: 4700 Ω -> "4.7 kΩ", 25e-12 F -> "25 pF". */
export function formatEng(value: number, unit: string): string {
  if (value === 0) return `0 ${unit}`;
  const a = Math.abs(value);
  for (const [scale, prefix] of PREFIXES) {
    if (a >= scale * 0.9995) {
      const v = value / scale;
      const text = Math.abs(v) >= 100 ? v.toFixed(0)
        : Math.abs(v) >= 10 ? trimZeros(v.toFixed(1))
        : trimZeros(v.toFixed(2));
      return `${text} ${prefix}${unit}`;
    }
  }
  return `${value.toExponential(1)} ${unit}`;
}

function trimZeros(s: string): string {
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
}

/**
 * Parse human entry: "220", "4.7k", "4k7", "1M", "100u", "100µF",
 * "25p", "10n", "100nH", "3.3V". Returns NaN when unparseable.
 */
export function parseEng(text: string): number {
  const t = text.trim().replace(/\s+/g, '').replace(/Ω|ohms?|F$|H$|V$|A$/i, '');
  if (!t) return NaN;
  const mult: Record<string, number> = {
    p: 1e-12, n: 1e-9, u: 1e-6, 'µ': 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, G: 1e9,
  };
  // Embedded form: 4k7 = 4.7k, 2M2 = 2.2M.
  const embedded = t.match(/^(\d+)([pnuµmkKMG])(\d+)$/);
  if (embedded) {
    return (Number(embedded[1]) + Number(embedded[3]) / Math.pow(10, embedded[3].length))
      * mult[embedded[2]];
  }
  const plain = t.match(/^(\d*\.?\d+)([pnuµmkKMG])?$/);
  if (!plain) return NaN;
  return Number(plain[1]) * (plain[2] ? mult[plain[2]] : 1);
}

export interface DialSpec {
  min: number;
  max: number;
  log: boolean;
  unit: string;
  /** Detent snap to E-series makes sense for R/C/L. */
  eSeries: boolean;
}

/** Value dials per component type (primary value unless noted). */
export const DIAL_SPECS: Record<string, DialSpec> = {
  resistor: { min: 10, max: 1e6, log: true, unit: 'Ω', eSeries: true },
  capacitor: { min: 1e-12, max: 1e-2, log: true, unit: 'F', eSeries: true },
  inductor: { min: 1e-8, max: 0.1, log: true, unit: 'H', eSeries: true },
  pot: { min: 100, max: 1e6, log: true, unit: 'Ω', eSeries: true },
  battery: { min: 1.2, max: 24, log: false, unit: 'V', eSeries: false },
  supply: { min: 0, max: 24, log: false, unit: 'V', eSeries: false },
  speaker: { min: 2, max: 64, log: true, unit: 'Ω', eSeries: false },
  stepper: { min: 1e-4, max: 0.1, log: true, unit: 'H', eSeries: true },
  transformer: { min: 0.1, max: 10, log: true, unit: ':1', eSeries: false },
  regulator: { min: 1.2, max: 15, log: false, unit: 'V', eSeries: false },
  zener: { min: 2.4, max: 15, log: false, unit: 'V', eSeries: true },
  thermistor: { min: 100, max: 1e6, log: true, unit: 'Ω', eSeries: true },
  'xtal-osc': { min: 10, max: 20000, log: true, unit: 'Hz', eSeries: false },
};

/** Bench (decade-box) supply dials. */
export const SUPPLY_V_SPEC: DialSpec = { min: 0, max: 15, log: false, unit: 'V', eSeries: false };
export const SUPPLY_I_SPEC: DialSpec = { min: 0.05, max: 3, log: false, unit: 'A', eSeries: false };
/** Antenna whip length dial (cm); quarter-wave f = c / 4L. */
export const ANTENNA_LEN_SPEC: DialSpec = { min: 2, max: 200, log: true, unit: 'cm', eSeries: false };
/** Crystal frequency dial (MHz). */
export const CRYSTAL_FREQ_SPEC: DialSpec = { min: 1, max: 50, log: true, unit: 'MHz', eSeries: false };
/** Zener voltage dial. */
export const ZENER_SPEC: DialSpec = { min: 2.4, max: 15, log: false, unit: 'V', eSeries: true };

export const DIAL_SWEEP_DEG = 270;

export function clampDial(spec: DialSpec, value: number): number {
  return Math.min(spec.max, Math.max(spec.min, value));
}

/** Value -> knob pointer angle (-135° .. +135°, 0 = up). */
export function valueToAngle(spec: DialSpec, value: number): number {
  const v = clampDial(spec, value);
  const t = spec.log
    ? (Math.log10(v) - Math.log10(spec.min)) / (Math.log10(spec.max) - Math.log10(spec.min))
    : (v - spec.min) / (spec.max - spec.min);
  return -DIAL_SWEEP_DEG / 2 + t * DIAL_SWEEP_DEG;
}

export function angleToValue(spec: DialSpec, angleDeg: number): number {
  const t = Math.min(1, Math.max(0, (angleDeg + DIAL_SWEEP_DEG / 2) / DIAL_SWEEP_DEG));
  return spec.log
    ? Math.pow(10, Math.log10(spec.min) + t * (Math.log10(spec.max) - Math.log10(spec.min)))
    : spec.min + t * (spec.max - spec.min);
}

/**
 * One dial step (scroll tick / arrow key / detent). With snap on and an
 * E-series part, steps land on standard values; fine mode moves 1/10th.
 */
export function dialStep(
  spec: DialSpec, value: number, dir: 1 | -1,
  opts: { snap: boolean; fine: boolean; series?: 'E12' | 'E24' },
): number {
  if (opts.snap && spec.eSeries && !opts.fine) {
    return clampDial(spec, stepE(value, dir, opts.series ?? 'E24'));
  }
  const frac = opts.fine ? 0.002 : 0.02;
  const next = spec.log
    ? value * Math.pow(10, dir * frac * (Math.log10(spec.max) - Math.log10(spec.min)))
    : value + dir * frac * (spec.max - spec.min);
  const clamped = clampDial(spec, next);
  return opts.snap && spec.eSeries ? clampDial(spec, snapE(clamped, opts.series ?? 'E24')) : clamped;
}

/** Apply a dragged angle, honouring snap. */
export function dialFromAngle(
  spec: DialSpec, angleDeg: number,
  opts: { snap: boolean; series?: 'E12' | 'E24' },
): number {
  const raw = angleToValue(spec, angleDeg);
  return opts.snap && spec.eSeries
    ? clampDial(spec, snapE(raw, opts.series ?? 'E24'))
    : raw;
}

/* ---------------- diode / LED types ---------------- */

export interface DiodeType {
  id: string;
  name: string;
  vf: number;   // forward voltage at 10 mA
  n: number;    // ideality
  rs: number;   // series ohms
  vz?: number;  // zener reverse breakdown (dial-adjustable)
  color?: string;
}

export const DIODE_TYPES: DiodeType[] = [
  { id: 'silicon', name: 'Silicon', vf: 0.7, n: 1.6, rs: 1.5 },
  { id: 'schottky', name: 'Schottky', vf: 0.32, n: 1.15, rs: 0.8 },
  { id: 'zener', name: 'Zener', vf: 0.7, n: 1.6, rs: 1.5, vz: 5.1 },
  { id: 'led-red', name: 'LED red', vf: 2.0, n: 2.2, rs: 4, color: '#ff4444' },
  { id: 'led-amber', name: 'LED amber', vf: 2.1, n: 2.2, rs: 4, color: '#f59e0b' },
  { id: 'led-green', name: 'LED green', vf: 2.2, n: 2.3, rs: 4, color: '#22c55e' },
  { id: 'led-blue', name: 'LED blue', vf: 3.1, n: 2.6, rs: 5, color: '#38bdf8' },
  { id: 'led-white', name: 'LED white', vf: 3.2, n: 2.6, rs: 5, color: '#f8fafc' },
];

export function diodeType(id: string): DiodeType {
  return DIODE_TYPES.find((d) => d.id === id) ?? DIODE_TYPES[0];
}

const VT = 0.02585;

/**
 * Diode current for the I-V mini-plot — same Shockley + series-R model
 * the solver stamps, plus zener reverse breakdown when vz is set.
 */
export function diodeCurrent(vd: number, p: { vf: number; n: number; rs: number; vz?: number }): number {
  if (p.vz && vd < -p.vz) {
    // Soft knee: 1 mA at -vz, steepening past it, capped for the plot.
    return -Math.min(0.5, 0.001 * Math.exp((-vd - p.vz) / 0.06));
  }
  const is = 0.01 * Math.exp(-p.vf / (p.n * VT));
  const f = (i: number) =>
    is * (Math.exp(Math.max(-60, Math.min(60, (vd - i * p.rs) / (p.n * VT)))) - 1) - i;
  let lo = -0.01;
  let hi = Math.max(0.01, vd / Math.max(p.rs, 0.1) + 0.5);
  for (let k = 0; k < 48; k++) {
    const mid = (lo + hi) / 2;
    if (f(mid) > 0) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

export function ivCurve(
  p: { vf: number; n: number; rs: number; vz?: number },
  vMin: number, vMax: number, points = 81,
): { v: number; i: number }[] {
  const out: { v: number; i: number }[] = [];
  for (let k = 0; k < points; k++) {
    const v = vMin + ((vMax - vMin) * k) / (points - 1);
    out.push({ v, i: diodeCurrent(v, p) });
  }
  return out;
}

/* ---------------- wave viewer model ---------------- */

export interface WaveSample { t: number; v: number }

/** Bounded time-series for one wave-viewer row. */
export class WaveBuffer {
  samples: WaveSample[] = [];
  constructor(private maxPoints = 6000, private windowS = 60) {}

  push(t: number, v: number): void {
    const last = this.samples[this.samples.length - 1];
    if (last && t < last.t) return; // time only moves forward
    if (last && t === last.t) { last.v = v; return; }
    this.samples.push({ t, v });
    const cutoff = t - this.windowS;
    while (this.samples.length > 2 && this.samples[0].t < cutoff) this.samples.shift();
    while (this.samples.length > this.maxPoints) this.samples.shift();
  }

  clear(): void { this.samples = []; }

  /** Linear-interpolated value at time t (cursor readout). */
  valueAt(t: number): number | null {
    const s = this.samples;
    if (!s.length) return null;
    if (t <= s[0].t) return s[0].v;
    if (t >= s[s.length - 1].t) return s[s.length - 1].v;
    let lo = 0;
    let hi = s.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (s[mid].t <= t) lo = mid; else hi = mid;
    }
    const span = s[hi].t - s[lo].t;
    if (span <= 0) return s[lo].v;
    return s[lo].v + ((s[hi].v - s[lo].v) * (t - s[lo].t)) / span;
  }

  range(t0: number, t1: number): { min: number; max: number } | null {
    let min = Infinity;
    let max = -Infinity;
    for (const s of this.samples) {
      if (s.t < t0 || s.t > t1) continue;
      if (s.v < min) min = s.v;
      if (s.v > max) max = s.v;
    }
    return min === Infinity ? null : { min, max };
  }
}

/** Nice axis bounds around [min, max] with headroom; never zero-height. */
export function autoscale(min: number, max: number): { lo: number; hi: number } {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { lo: -1, hi: 1 };
  if (max - min < 1e-9) {
    const pad = Math.max(0.5, Math.abs(max) * 0.25);
    return { lo: min - pad, hi: max + pad };
  }
  const pad = (max - min) * 0.12;
  return { lo: min - pad, hi: max + pad };
}

/** Cursor A/B delta: dt, implied frequency, dv. */
export function cursorDelta(
  a: { t: number; v: number }, b: { t: number; v: number },
): { dt: number; freqHz: number | null; dv: number } {
  const dt = b.t - a.t;
  return { dt, freqHz: dt !== 0 ? 1 / Math.abs(dt) : null, dv: b.v - a.v };
}

export const WAVE_COLORS = [
  '#2dd4bf', '#fbbf24', '#38bdf8', '#f472b6', '#a3e635', '#c4b5fd', '#fb923c', '#f8fafc',
];

/** One-tap standard values shown as chips in the pop-up knob card. */
export const STANDARD_VALUES: Record<string, number[]> = {
  resistor: [10, 47, 100, 220, 330, 470, 1000, 4700, 10000, 47000, 100000, 1000000],
  pot: [1000, 5000, 10000, 50000, 100000, 500000],
  capacitor: [25e-12, 100e-12, 1e-9, 10e-9, 100e-9, 1e-6, 10e-6, 100e-6, 470e-6, 1000e-6],
  inductor: [100e-9, 1e-6, 10e-6, 100e-6, 1e-3, 10e-3, 100e-3],
  stepper: [1e-3, 2.2e-3, 4.7e-3, 10e-3, 22e-3, 47e-3],
  battery: [1.5, 3.3, 3.7, 5, 9, 12, 24],
  supply: [3.3, 5, 9, 12, 15, 24],
  speaker: [4, 8, 16, 32, 64],
  transformer: [0.25, 0.5, 1, 2, 4, 10],
  regulator: [1.8, 2.5, 3.3, 5, 9, 12],
  zener: [2.7, 3.3, 3.9, 4.7, 5.1, 6.2, 9.1, 12],
  thermistor: [1000, 4700, 10000, 47000, 100000],
  'xtal-osc': [100, 440, 1000, 4000, 10000],
};
