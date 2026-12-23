/** Waveform memory, the small live waves beside wires, and the scope. */
import { INK, SANS, TRACE } from './draw.js';
import { formatSI } from './model.js';

/** Samples of many signals on one clock, oldest dropped first. */
export class History {
  t: Float64Array; data: Float32Array[]; n = 0; head = 0;
  constructor(readonly cap: number, readonly signals: number) {
    this.t = new Float64Array(cap); this.data = Array.from({ length: signals }, () => new Float32Array(cap));
  }
  push(t: number, read: (k: number) => number): void {
    const h = this.head; this.t[h] = t;
    for (let k = 0; k < this.signals; k++) this.data[k][h] = read(k);
    this.head = (h + 1) % this.cap; this.n = Math.min(this.cap, this.n + 1);
  }
  /** Index of the i-th sample back from the newest. */
  back(i: number): number { return (this.head - 1 - i + this.cap * 2) % this.cap; }
  get last(): number { return this.n ? this.t[this.back(0)] : -Infinity; }
  range(k: number, since: number): [number, number] {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < this.n; i++) { const j = this.back(i); if (this.t[j] < since) break; const v = this.data[k][j]; if (v < lo) lo = v; if (v > hi) hi = v; }
    return [lo, hi];
  }
}

export interface Measure { now: number; min: number; max: number; pp: number; rms: number; freq: number | null }
export function measure(h: History, k: number, since: number): Measure | null {
  if (h.n < 3) return null;
  const [min, max] = h.range(k, since); if (max < min) return null;
  let sum = 0, span = 0; const mid = (min + max) / 2, band = (max - min) * 0.1; const ups: number[] = [];
  let armed = false;
  let start = 0; while (start + 1 < h.n && h.t[h.back(start + 1)] >= since) start++;
  for (let i = start; i > 0; i--) {
    const a = h.back(i), b = h.back(i - 1); const dt = h.t[b] - h.t[a], va = h.data[k][a], vb = h.data[k][b];
    sum += ((va * va + va * vb + vb * vb) / 3) * dt; span += dt;
    if (vb < mid - band) armed = true;
    if (armed && vb >= mid) { ups.push(h.t[a] + (vb === va ? 0 : ((mid - va) / (vb - va)) * dt)); armed = false; }
  }
  const freq = ups.length > 1 && max - min > 1e-6 ? (ups.length - 1) / (ups[ups.length - 1] - ups[0]) : null;
  return { now: h.data[k][h.back(0)], min, max, pp: max - min, rms: Math.sqrt(sum / (span || 1)), freq };
}

/** Round numbers for about `count` gridlines between lo and hi. */
export function ticks(lo: number, hi: number, count: number): number[] {
  const rough = (hi - lo) / count, p = 10 ** Math.floor(Math.log10(rough)), m = rough / p;
  const step = p * (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10);
  const out: number[] = []; for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-6 ? 0 : v);
  return out;
}

export interface ScopeTrace { unit: 'V' | 'A'; label: string }
const ranges = new WeakMap<History, Record<string, [number, number]>>();

export function drawScope(c: CanvasRenderingContext2D, w: number, h: number, hist: History, traces: ScopeTrace[], window: number, picked: number, hover: number | null): void {
  c.clearRect(0, 0, w, h);
  const L = 58, R = w - (traces.some((t) => t.unit === 'A') ? 62 : 18), T = 12, B = h - 22;
  const end = Math.max(hist.last, 0), begin = end - window;
  const xOf = (t: number) => L + ((t - begin) / window) * (R - L);
  const held = ranges.get(hist) ?? ranges.set(hist, {}).get(hist)!;
  const axis: Record<string, [number, number]> = {};
  for (const unit of ['V', 'A']) {
    let lo = Infinity, hi = -Infinity;
    traces.forEach((t, k) => { if (t.unit !== unit) return; const [a, b] = hist.range(k, begin); lo = Math.min(lo, a); hi = Math.max(hi, b); });
    if (hi < lo) continue;
    lo = Math.min(lo, 0); hi = Math.max(hi, 0);
    const floor = unit === 'V' ? 0.01 : 1e-6; if (hi - lo < floor) { hi += floor / 2; lo -= floor / 2; }
    const pad = (hi - lo) * 0.12; lo -= pad; hi += pad;
    // Grow at once, shrink slowly, so the picture does not pump.
    const was = held[unit]; if (was) { lo = Math.min(lo, was[0] + (lo - was[0]) * 0.04); hi = Math.max(hi, was[1] + (hi - was[1]) * 0.04); }
    axis[unit] = held[unit] = [lo, hi];
  }
  const yOf = (unit: string, v: number) => B - ((v - axis[unit][0]) / (axis[unit][1] - axis[unit][0])) * (B - T);
  c.font = `12px ${SANS}`; c.textBaseline = 'middle'; c.lineWidth = 1;
  const main = axis.V ? 'V' : 'A';
  if (axis[main]) for (const v of ticks(...axis[main], 4)) {
    const y = Math.round(yOf(main, v)) + 0.5;
    c.strokeStyle = v === 0 ? '#3a464c' : '#1c2327'; c.beginPath(); c.moveTo(L, y); c.lineTo(R, y); c.stroke();
    c.fillStyle = INK.dim; c.textAlign = 'right'; c.fillText(formatSI(v, main), L - 9, y);
  }
  if (axis.V && axis.A) for (const v of ticks(...axis.A, 4)) { c.fillStyle = INK.dim; c.textAlign = 'left'; c.fillText(formatSI(v, 'A'), R + 9, yOf('A', v)); }
  // Time scale: one marked span rather than a row of moving numbers.
  const span = ticks(0, window, 5)[1]; const x1 = R - 4, x0 = x1 - (span / window) * (R - L);
  c.strokeStyle = '#4a575e'; c.beginPath(); c.moveTo(x0, B + 11.5); c.lineTo(x1, B + 11.5); c.moveTo(x0, B + 8); c.lineTo(x0, B + 15); c.moveTo(x1, B + 8); c.lineTo(x1, B + 15); c.stroke();
  c.fillStyle = INK.dim; c.textAlign = 'right'; c.fillText(formatSI(span, 's'), x0 - 8, B + 12);
  const order = traces.map((_, k) => k).sort((a, b) => Number(a === picked) - Number(b === picked));
  for (const k of order) {
    const { unit } = traces[k]; if (!axis[unit] || !hist.n) continue;
    const css = TRACE[k]; const g = c.createLinearGradient(L, 0, L + (R - L) * 0.3, 0); g.addColorStop(0, css + '00'); g.addColorStop(1, css);
    c.strokeStyle = g; c.lineWidth = k === picked ? 2.4 : 1.7; c.lineJoin = 'round'; c.beginPath();
    for (let i = 0; i < hist.n; i++) { const j = hist.back(i); if (hist.t[j] < begin) break; c.lineTo(xOf(hist.t[j]), yOf(unit, hist.data[k][j])); }
    c.stroke();
    const y = yOf(unit, hist.data[k][hist.back(0)]); c.fillStyle = css; c.beginPath(); c.arc(R, y, 4, 0, 7); c.fill();
  }
  if (hover !== null && hover > L && hover < R && hist.n) {
    const t = begin + ((hover - L) / (R - L)) * window; let i = 0; while (i < hist.n - 1 && hist.t[hist.back(i)] > t) i++;
    c.strokeStyle = '#7f8d94'; c.lineWidth = 1; c.beginPath(); c.moveTo(hover, T); c.lineTo(hover, B); c.stroke();
    const flip = hover > R - 120; c.textAlign = flip ? 'right' : 'left';
    traces.forEach((tr, k) => { if (!axis[tr.unit]) return; const v = hist.data[k][hist.back(i)], y = yOf(tr.unit, v); c.fillStyle = TRACE[k]; c.beginPath(); c.arc(hover, y, 3.5, 0, 7); c.fill(); c.font = `600 12px ${SANS}`; c.strokeStyle = INK.bg; c.lineWidth = 4; const s = formatSI(v, tr.unit); c.strokeText(s, hover + (flip ? -9 : 9), y - 9); c.fillText(s, hover + (flip ? -9 : 9), y - 9); });
  }
}
