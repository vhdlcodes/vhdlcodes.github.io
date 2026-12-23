/**
 * Transient circuit engine for the circuit grid.
 *
 * Modified nodal analysis: every step solves Kirchhoff's current law at each
 * node together with the branch equations of voltage sources and op-amps.
 * Capacitors and inductors use the trapezoidal rule, with one backward Euler
 * step after every discontinuity so that switching does not ring. Nonlinear
 * parts are linearised and iterated (Newton) until voltages settle.
 *
 * The step size adapts to the waveform, and is shortened to land on the
 * instant a digital part crosses its threshold. Pure: no DOM.
 */

export type Kind =
  | 'ground' | 'vdc' | 'vsin' | 'vsquare' | 'idc' | 'toggle'
  | 'resistor' | 'pot' | 'lamp' | 'capacitor' | 'inductor' | 'transformer'
  | 'switch' | 'button' | 'spdt'
  | 'diode' | 'zener' | 'led'
  | 'npn' | 'pnp' | 'nmos' | 'pmos'
  | 'opamp' | 'timer555'
  | 'and' | 'or' | 'not' | 'nand' | 'nor' | 'xor' | 'dff';

export type Params = Record<string, number>;

export interface Device {
  id: string;
  kind: Kind;
  /** Net name per pin. Pins on the same net are the same point. */
  nets: string[];
  params: Params;
}

/** Thermal voltage kT/q at 27 °C (300.15 K), as SPICE uses. */
export const VT = 0.025865;
const GMIN = 1e-12;
/** Ties floating islands to 0 V without loading them. */
const GFLOAT = 1e-12;
/** Stray capacitance of every connection. Without it, circuits that flip by
 * positive feedback have no solution at the instant they flip. */
const C_STRAY = 2e-13;
const DT_MIN = 1e-14;
const R_CLOSED = 1e-3;
const MAX_ITER = 60;

const LOGIC: ReadonlySet<Kind> = new Set(['and', 'or', 'not', 'nand', 'nor', 'xor', 'dff']);
const DIGITAL: ReadonlySet<Kind> = new Set([...LOGIC, 'timer555']);

/** Saturation current giving `vf` volts at `amps`, for emission factor n. */
export function saturationCurrent(vf: number, amps: number, n: number): number {
  return amps / (Math.exp(vf / (n * VT)) - 1);
}

const DIODE = { is: 2.52e-9, n: 1.752 }; // 1N4148-class signal diode
const LED_N = 2;
const BJT_IS = 1e-14;

interface State {
  /** Capacitor voltage or inductor current(s), and the conjugate quantity. */
  a: number; b: number; c: number; d: number;
  /** Rate of change of a (for the step-size estimate). */
  slope: number; slope2: number;
  /** Largest recent magnitude, to scale the error. */
  peak: number;
  /** Digital outputs and last clock level. */
  q: number; clk: number;
}

interface Slot {
  dev: Device;
  /** Node index per pin; -1 is 0 V. */
  n: number[];
  /** First extra unknown (branch current), or -1. */
  br: number;
  st: State;
  next: State;
  /** Junction voltages from the last iteration, for step limiting. */
  j1: number; j2: number;
  /** Pin currents, amps, into the part. */
  i: number[];
}

const freshState = (): State => ({ a: 0, b: 0, c: 0, d: 0, slope: 0, slope2: 0, peak: 0, q: 0, clk: 0 });

export interface StepInfo { ok: boolean; dt: number; event: boolean }

export class Engine {
  time = 0;
  /** Set when the last step could not be solved. */
  failed = false;
  private slots: Slot[] = [];
  private byId = new Map<string, Slot>();
  private netIndex = new Map<string, number>();
  private nodes = 0;
  private size = 0;
  private m: Float64Array[] = [];
  private rhs = new Float64Array(0);
  private x = new Float64Array(0);
  private xNew = new Float64Array(0);
  private dt = 1e-6;
  private settle = true;
  /** Steps in a row that changed a digital output. */
  private chatter = 0;
  private noConv = false;

  /** Load a circuit. Parts that keep their id and kind keep their charge. */
  load(devices: Device[], keepState = false): void {
    const old = keepState ? this.byId : new Map<string, Slot>();
    const oldV = new Map<string, number>();
    if (keepState) for (const [net, i] of this.netIndex) oldV.set(net, i < 0 ? 0 : this.x[i]);
    this.netIndex = new Map();
    const grounded = new Set<string>();
    for (const d of devices) if (d.kind === 'ground') grounded.add(d.nets[0]);
    for (const n of references(devices)) grounded.add(n);
    this.nodes = 0;
    for (const d of devices) for (const net of d.nets) {
      if (this.netIndex.has(net)) continue;
      this.netIndex.set(net, grounded.has(net) ? -1 : this.nodes++);
    }
    this.size = this.nodes;
    this.byId = new Map();
    this.slots = devices.map((dev) => {
      const prev = old.get(dev.id);
      const same = prev && prev.dev.kind === dev.kind;
      const branch = ['vdc', 'vsin', 'vsquare', 'toggle', 'opamp'].includes(dev.kind);
      const slot: Slot = {
        dev, n: dev.nets.map((net) => this.netIndex.get(net)!),
        br: branch ? this.size++ : -1,
        st: same ? prev.st : this.initialState(dev),
        next: freshState(), j1: same ? prev.j1 : 0, j2: same ? prev.j2 : 0,
        i: dev.nets.map(() => 0),
      };
      this.byId.set(dev.id, slot);
      return slot;
    });
    this.m = Array.from({ length: this.size }, () => new Float64Array(this.size + 1));
    this.rhs = new Float64Array(this.size);
    this.x = new Float64Array(this.size);
    this.xNew = new Float64Array(this.size);
    if (keepState) for (const [net, i] of this.netIndex) if (i >= 0) this.x[i] = oldV.get(net) ?? 0;
    if (!keepState) this.time = 0;
    this.failed = false;
    this.discontinuity();
  }

  private initialState(dev: Device): State {
    const s = freshState();
    if (dev.kind === 'capacitor') s.a = dev.params.v0 ?? 0;
    return s;
  }

  /** Change a value while running. */
  set(id: string, params: Params): void {
    const s = this.byId.get(id);
    if (!s) return;
    Object.assign(s.dev.params, params);
    this.discontinuity();
  }

  /** Forget waveform history: something jumped. */
  private discontinuity(): void {
    this.settle = true;
    for (const s of this.slots) { s.st.slope = 0; s.st.slope2 = 0; }
  }

  voltage(net: string): number {
    const i = this.netIndex.get(net);
    return i === undefined || i < 0 ? 0 : this.x[i];
  }

  /** Current into each pin of a part, amps. */
  currents(id: string): number[] {
    return this.byId.get(id)?.i ?? [];
  }

  /** Internal state used by the drawing: capacitor volts, digital level. */
  inner(id: string): { v: number; q: number } {
    const s = this.byId.get(id);
    return { v: s?.st.a ?? 0, q: s?.st.q ?? 0 };
  }

  /**
   * Advance to `target`. `maxDt` bounds the step; `onStep` sees every
   * accepted step. Stops early when `deadline()` says time is up.
   */
  advance(target: number, maxDt: number, onStep?: () => void, deadline?: () => boolean): void {
    let guard = 0;
    while (this.time < target - maxDt * 1e-6 && guard++ < 200000) {
      const { ok } = this.step(Math.min(maxDt, target - this.time), maxDt);
      if (!ok) { this.failed = true; return; }
      onStep?.();
      if ((guard & 7) === 0 && deadline?.()) return;
    }
  }

  /** One accepted step of at most `limit` seconds. */
  step(limit: number, maxDt = limit): StepInfo {
    if (this.size === 0) { this.time += limit; return { ok: true, dt: limit, event: false }; }
    const euler = this.settle;
    let dt = Math.min(this.settle ? maxDt / 200 : this.dt, limit, this.nextEdge());
    const floor = Math.min(DT_MIN, maxDt * 1e-7);
    let refined = 0;
    for (let tries = 0; tries < 80; tries++) {
      const solved = this.solve(this.time + dt, dt, euler);
      if (!solved) {
        if (dt <= floor) break;
        dt = Math.max(floor, dt / 8);
        continue;
      }
      const err = euler ? 0 : this.error(dt);
      if (err > 3 && dt > floor * 10) { dt = Math.max(floor, dt * Math.max(0.2, 0.9 / Math.sqrt(err))); continue; }
      // Land on a digital threshold rather than stepping past it.
      const f = refined < 3 && dt > floor * 10 ? this.crossing() : 1;
      if (f < 0.97) { refined++; dt = Math.max(floor, dt * Math.min(0.97, f + 0.01)); continue; }
      const event = this.commit(dt);
      this.time += dt;
      this.failed = false;
      const edge = this.edgeJustPassed(dt);
      if (event || edge) { this.discontinuity(); this.dt = dt; }
      else if (euler) { this.settle = false; this.dt = dt * 2; }
      else this.dt = dt * Math.min(2, 0.9 / Math.sqrt(Math.max(err, 0.05)));
      return { ok: true, dt, event };
    }
    return { ok: false, dt, event: false };
  }

  /** Seconds until the next square-wave edge, so steps end exactly on it. */
  private nextEdge(): number {
    let best = Infinity;
    for (const s of this.slots) {
      if (s.dev.kind !== 'vsquare') continue;
      const { freq, duty } = s.dev.params;
      const t = this.time * freq;
      const phase = t - Math.floor(t + 1e-9);
      for (const edge of [duty / 100, 1, 1 + duty / 100]) {
        const d = (edge - phase) / freq;
        if (d > 1e-9 / freq) { best = Math.min(best, d); break; }
      }
    }
    return best;
  }

  private edgeJustPassed(dt: number): boolean {
    for (const s of this.slots) {
      if (s.dev.kind !== 'vsquare') continue;
      if (squareHigh(s.dev.params, this.time) !== squareHigh(s.dev.params, this.time - dt)) return true;
    }
    return false;
  }

  private v(n: number): number { return n < 0 ? 0 : this.xNew[n]; }
  private vOld(n: number): number { return n < 0 ? 0 : this.x[n]; }

  /* ---- stamps ---- */
  private g(a: number, b: number, g: number): void {
    if (a >= 0) this.m[a][a] += g;
    if (b >= 0) this.m[b][b] += g;
    if (a >= 0 && b >= 0) { this.m[a][b] -= g; this.m[b][a] -= g; }
  }
  /** Current i flowing from node a, through the part, to node b. */
  private src(a: number, b: number, i: number): void {
    if (a >= 0) this.rhs[a] -= i;
    if (b >= 0) this.rhs[b] += i;
  }
  private at(r: number, c: number, val: number): void {
    if (r >= 0 && c >= 0) this.m[r][c] += val;
  }
  /** Current from a to b controlled by v(c) - v(d). */
  private vccs(a: number, b: number, c: number, d: number, g: number): void {
    this.at(a, c, g); this.at(a, d, -g); this.at(b, c, -g); this.at(b, d, g);
  }
  private vsource(s: Slot, volts: number): void {
    const [p, n] = s.n;
    this.at(p, s.br, 1); this.at(n ?? -1, s.br, -1);
    this.at(s.br, p, 1); this.at(s.br, n ?? -1, -1);
    this.rhs[s.br] += volts;
  }
  /** Output stage: a level behind a series resistance. */
  private drive(n: number, volts: number, rout: number): void {
    this.g(n, -1, 1 / rout);
    this.src(-1, n, volts / rout);
  }
  /** Exponential junction from a to b, optional extra scale. Returns current. */
  private junction(a: number, b: number, v: number, is: number, nvt: number): void {
    const e = Math.exp(Math.min(v / nvt, 200));
    const gd = (is / nvt) * e + GMIN;
    const id = is * (e - 1) + GMIN * v;
    this.g(a, b, gd);
    this.src(a, b, id - gd * v);
  }

  private solve(t: number, dt: number, euler: boolean): boolean {
    this.xNew.set(this.x);
    const n = this.size;
    for (let iter = 0; iter < MAX_ITER; iter++) {
      for (let r = 0; r < n; r++) this.m[r].fill(0);
      this.rhs.fill(0);
      this.noConv = false;
      for (let r = 0; r < this.nodes; r++) {
        this.m[r][r] += GFLOAT + C_STRAY / dt;
        this.rhs[r] += (C_STRAY / dt) * this.x[r];
      }
      for (const s of this.slots) this.stamp(s, t, dt, euler, iter);
      for (let r = 0; r < n; r++) this.m[r][n] = this.rhs[r];
      if (!eliminate(this.m, n)) return false;
      let worst = 0;
      for (let r = 0; r < n; r++) {
        const val = this.m[r][n];
        if (!Number.isFinite(val)) return false;
        const tol = r < this.nodes ? 1e-6 + 1e-4 * Math.abs(val) : 1e-9 + 1e-4 * Math.abs(val);
        worst = Math.max(worst, Math.abs(val - this.xNew[r]) / tol);
        this.xNew[r] = val;
      }
      if (worst < 1 && !this.noConv && iter > 0) {
        for (const s of this.slots) this.finish(s, t, dt, euler);
        return true;
      }
    }
    return false;
  }

  private stamp(s: Slot, t: number, dt: number, euler: boolean, iter: number): void {
    const { kind, params: p } = s.dev;
    const [a, b, c] = s.n;
    switch (kind) {
      case 'ground': break;
      case 'vdc': case 'vsin': case 'vsquare': case 'toggle':
        this.vsource(s, sourceVolts(kind, p, t, dt)); break;
      case 'idc': this.src(b, a, p.i); break; // flows out of the + pin
      case 'resistor': case 'lamp': this.g(a, b, 1 / Math.max(1e-6, p.r)); break;
      case 'pot': {
        const pos = Math.min(1, Math.max(0, p.pos / 100));
        this.g(a, b, 1 / Math.max(0.1, p.r * pos));
        this.g(b, c, 1 / Math.max(0.1, p.r * (1 - pos)));
        break;
      }
      case 'switch': case 'button': if (p.on) this.g(a, b, 1 / R_CLOSED); break;
      case 'spdt': this.g(a, p.on ? c : b, 1 / R_CLOSED); break;
      case 'capacitor': {
        const geq = (euler ? 1 : 2) * p.c / dt;
        this.g(a, b, geq);
        this.src(a, b, -(geq * s.st.a + (euler ? 0 : s.st.b)));
        break;
      }
      case 'inductor': {
        const geq = dt / ((euler ? 1 : 2) * p.l);
        this.g(a, b, geq);
        this.src(a, b, s.st.a + (euler ? 0 : geq * s.st.b));
        break;
      }
      case 'transformer': {
        const { g11, g12, g22 } = coupled(p, dt, euler);
        const [p1, p2, s1, s2] = s.n;
        this.g(p1, p2, g11); this.g(s1, s2, g22);
        this.vccs(p1, p2, s1, s2, g12); this.vccs(s1, s2, p1, p2, g12);
        const h1 = s.st.a + (euler ? 0 : g11 * s.st.b + g12 * s.st.d);
        const h2 = s.st.c + (euler ? 0 : g12 * s.st.b + g22 * s.st.d);
        this.src(p1, p2, h1); this.src(s1, s2, h2);
        // Secondary windings may float; a weak tie keeps them solvable.
        this.g(p2, s2, GFLOAT);
        break;
      }
      case 'diode': case 'led': case 'zener': {
        const { is, n } = junctionOf(kind, p);
        const nvt = n * VT;
        let v = this.v(a) - this.v(b);
        if (kind === 'zener' && v < -p.vz / 2) {
          // Reverse breakdown mirrors a junction shifted by Vz.
          const izt = 5e-3;
          let w = -v - p.vz;
          w = this.limit(w, -s.j2 - p.vz, VT, izt, iter);
          s.j2 = -(w + p.vz); s.j1 = s.j2;
          const e = Math.exp(Math.min(w / VT, 200));
          const gd = (izt / VT) * e + GMIN;
          v = -(w + p.vz);
          this.g(a, b, gd);
          this.src(a, b, -izt * e - gd * v);
          break;
        }
        v = this.limit(v, s.j1, nvt, is, iter);
        s.j1 = v; s.j2 = v;
        this.junction(a, b, v, is, nvt);
        break;
      }
      case 'npn': case 'pnp': {
        const sign = kind === 'npn' ? 1 : -1;
        const [col, base, em] = s.n;
        let vbe = sign * (this.v(base) - this.v(em));
        let vbc = sign * (this.v(base) - this.v(col));
        vbe = this.limit(vbe, s.j1, VT, BJT_IS, iter); s.j1 = vbe;
        vbc = this.limit(vbc, s.j2, VT, BJT_IS, iter); s.j2 = vbc;
        const q = bjt(vbe, vbc, p.beta);
        // Currents into the collector and base, linearised in vbe and vbc.
        const ic0 = q.ic - q.dicBe * vbe - q.dicBc * vbc;
        const ib0 = q.ib - q.dibBe * vbe - q.dibBc * vbc;
        this.vccs(col, em, base, em, q.dicBe); this.vccs(col, em, base, col, q.dicBc);
        this.vccs(base, em, base, em, q.dibBe); this.vccs(base, em, base, col, q.dibBc);
        this.src(col, em, sign * ic0); this.src(base, em, sign * ib0);
        break;
      }
      case 'nmos': case 'pmos': {
        const sign = kind === 'nmos' ? 1 : -1;
        let [d, g, src] = s.n;
        // A MOSFET channel conducts either way: the lower end is the source.
        if (sign * (this.v(d) - this.v(src)) < 0) [d, src] = [src, d];
        let vgs = sign * (this.v(g) - this.v(src));
        const vds = sign * (this.v(d) - this.v(src));
        if (iter > 0 && Math.abs(vgs - s.j1) > 1) { vgs = s.j1 + Math.sign(vgs - s.j1); this.noConv = true; }
        s.j1 = vgs;
        const q = mosfet(vgs, vds, p.vth, p.k, p.lambda ?? 0);
        this.vccs(d, src, g, src, q.gm);
        this.g(d, src, q.gds + GMIN);
        this.src(d, src, sign * (q.id - q.gm * vgs - q.gds * vds));
        break;
      }
      case 'opamp': {
        // out = clamp(gain * (v+ - v-)) between the supply rails.
        const [plus, minus, out] = s.n;
        const vd = this.v(plus) - this.v(minus);
        const mid = (p.vpos + p.vneg) / 2, span = Math.max(1e-3, (p.vpos - p.vneg) / 2);
        const edge = span / p.gain;
        const outside = Math.abs(vd - mid / p.gain) > edge;
        const slope = outside ? 1e-4 : p.gain;
        const level = outside ? (vd > mid / p.gain ? p.vpos : p.vneg) - slope * vd : 0;
        const region = outside ? Math.sign(vd - mid / p.gain) : 0;
        if (iter > 0 && region !== s.j1) this.noConv = true;
        s.j1 = region;
        this.at(out, s.br, 1);
        this.at(s.br, out, 1);
        this.at(s.br, plus, -slope); this.at(s.br, minus, slope);
        this.rhs[s.br] += level;
        break;
      }
      case 'timer555': {
        // pins: vcc, gnd, out, trig, thresh, dis
        const [vcc, gnd, out, , , dis] = s.n;
        this.g(vcc, gnd, 1 / 15000); // three 5 kΩ divider resistors
        this.g(out, s.st.q ? vcc : gnd, 1 / 10);
        if (!s.st.q) this.g(dis, gnd, 1 / 10);
        break;
      }
      default: { // logic outputs
        const outs = kind === 'dff' ? [2, 3] : [kind === 'not' ? 1 : 2];
        outs.forEach((pin, k) => this.drive(s.n[pin], (k === 0 ? s.st.q : 1 - s.st.q) * p.vhigh, 50));
      }
    }
  }

  /** SPICE junction limiting: stops an exponential from exploding. */
  private limit(v: number, old: number, nvt: number, is: number, iter: number): number {
    const crit = nvt * Math.log(nvt / (Math.SQRT2 * is));
    if (iter === 0 && old === 0) old = Math.min(crit, v);
    if (v > crit && Math.abs(v - old) > 2 * nvt) {
      let out: number;
      if (old > 0) {
        const arg = 1 + (v - old) / nvt;
        out = arg > 0 ? old + nvt * Math.log(arg) : crit;
      } else out = nvt * Math.log(Math.max(v, nvt) / nvt);
      if (Math.abs(out - v) > 1e-6) this.noConv = true;
      return out;
    }
    return v;
  }

  /** Pin currents and next state from the solved voltages. */
  private finish(s: Slot, t: number, dt: number, euler: boolean): void {
    const { kind, params: p } = s.dev;
    const V = s.n.map((n) => this.v(n));
    const i = s.i; const st = s.st; const nx = s.next;
    Object.assign(nx, st);
    const two = (x: number) => { i[0] = x; i[1] = -x; };
    switch (kind) {
      case 'ground': i[0] = 0; break;
      case 'vdc': case 'vsin': case 'vsquare': two(this.xNew[s.br]); break;
      case 'toggle': i[0] = this.xNew[s.br]; break;
      case 'idc': two(-p.i); break;
      case 'resistor': case 'lamp': two((V[0] - V[1]) / Math.max(1e-6, p.r)); break;
      case 'pot': {
        const pos = Math.min(1, Math.max(0, p.pos / 100));
        i[0] = (V[0] - V[1]) / Math.max(0.1, p.r * pos);
        i[2] = (V[2] - V[1]) / Math.max(0.1, p.r * (1 - pos));
        i[1] = -(i[0] + i[2]);
        break;
      }
      case 'switch': case 'button': two(p.on ? (V[0] - V[1]) / R_CLOSED : 0); break;
      case 'spdt': {
        const k = p.on ? 2 : 1;
        i[0] = (V[0] - V[k]) / R_CLOSED; i[k] = -i[0]; i[3 - k] = 0;
        break;
      }
      case 'capacitor': {
        const v = V[0] - V[1];
        nx.a = v;
        nx.b = euler ? (p.c * (v - st.a)) / dt : (2 * p.c * (v - st.a)) / dt - st.b;
        two(nx.b);
        break;
      }
      case 'inductor': {
        const v = V[0] - V[1];
        nx.a = st.a + (dt / p.l) * (euler ? v : (v + st.b) / 2);
        nx.b = v;
        two(nx.a);
        break;
      }
      case 'transformer': {
        const { g11, g12, g22 } = coupled(p, dt, euler);
        const v1 = V[0] - V[1], v2 = V[2] - V[3];
        const w1 = euler ? v1 : v1 + st.b, w2 = euler ? v2 : v2 + st.d;
        nx.a = st.a + g11 * w1 + g12 * w2; nx.b = v1;
        nx.c = st.c + g12 * w1 + g22 * w2; nx.d = v2;
        i[0] = nx.a; i[1] = -nx.a; i[2] = nx.c; i[3] = -nx.c;
        break;
      }
      case 'diode': case 'led': case 'zener': two(diodeCurrent(kind, p, V[0] - V[1])); break;
      case 'npn': case 'pnp': {
        const sign = kind === 'npn' ? 1 : -1;
        const q = bjt(sign * (V[1] - V[2]), sign * (V[1] - V[0]), p.beta);
        i[0] = sign * q.ic; i[1] = sign * q.ib; i[2] = -(i[0] + i[1]);
        break;
      }
      case 'nmos': case 'pmos': {
        const sign = kind === 'nmos' ? 1 : -1;
        const back = sign * (V[0] - V[2]) < 0;
        const lo = back ? V[0] : V[2];
        const { id } = mosfet(sign * (V[1] - lo), Math.abs(V[0] - V[2]), p.vth, p.k, p.lambda ?? 0);
        i[0] = sign * (back ? -id : id); i[1] = 0; i[2] = -i[0];
        break;
      }
      case 'opamp': i[0] = 0; i[1] = 0; i[2] = this.xNew[s.br]; break;
      case 'timer555': {
        const iq = (V[0] - V[1]) / 15000;
        const io = (V[2] - (st.q ? V[0] : V[1])) / 10;
        const id = st.q ? 0 : (V[5] - V[1]) / 10;
        i[0] = iq - (st.q ? io : 0); i[1] = -iq - (st.q ? 0 : io) - id;
        i[2] = io; i[3] = 0; i[4] = 0; i[5] = id;
        break;
      }
      default: {
        const outs = kind === 'dff' ? [2, 3] : [kind === 'not' ? 1 : 2];
        i.fill(0);
        outs.forEach((pin, k) => { i[pin] = (V[pin] - (k === 0 ? st.q : 1 - st.q) * p.vhigh) / 50; });
      }
    }
    void t;
  }

  /** How far the step strayed from a straight line, against its tolerance. */
  private error(dt: number): number {
    let worst = 0;
    const one = (now: number, was: number, slope: number, peak: number, abs: number) => {
      if (slope === 0) return;
      const off = Math.abs(now - (was + slope * dt));
      worst = Math.max(worst, off / (0.004 * Math.max(peak, Math.abs(now)) + abs));
    };
    for (const s of this.slots) {
      const k = s.dev.kind;
      if (k === 'capacitor') one(s.next.a, s.st.a, s.st.slope, s.st.peak, 1e-4);
      else if (k === 'inductor') one(s.next.a, s.st.a, s.st.slope, s.st.peak, 1e-7);
      else if (k === 'transformer') {
        one(s.next.b, s.st.b, s.st.slope, s.st.peak, 1e-3);
      } else if (k === 'vsin') {
        // 50 points a cycle, whatever the rest of the circuit does.
        worst = Math.max(worst, Math.pow(dt * s.dev.params.freq * 50, 2));
      }
    }
    return worst;
  }

  /** Fraction of the step at which a digital input crosses its threshold. */
  private crossing(): number {
    let f = 1;
    const cross = (was: number, now: number, th: number) => {
      if ((was - th) * (now - th) < 0) f = Math.min(f, (th - was) / (now - was));
    };
    for (const s of this.slots) {
      const { kind, params: p } = s.dev;
      if (!DIGITAL.has(kind)) continue;
      if (kind === 'timer555') {
        const [vcc, gnd, , trig, thr] = s.n;
        const span = (v: (n: number) => number) => v(vcc) - v(gnd);
        const o = (n: number) => this.vOld(n), w = (n: number) => this.v(n);
        if (!s.st.q) cross(o(trig) - o(gnd) - span(o) / 3, w(trig) - w(gnd) - span(w) / 3, 0);
        else cross(o(thr) - o(gnd) - (2 * span(o)) / 3, w(thr) - w(gnd) - (2 * span(w)) / 3, 0);
      } else {
        const inputs = kind === 'not' ? 1 : 2;
        for (let k = 0; k < inputs; k++) cross(this.vOld(s.n[k]), this.v(s.n[k]), p.vhigh / 2);
      }
    }
    return f;
  }

  /** Accept the solution. Returns true if a digital output changed. */
  private commit(dt: number): boolean {
    this.x.set(this.xNew);
    let event = false;
    for (const s of this.slots) {
      const nx = s.next;
      if (!this.settle || nx.slope === 0) nx.slope = (nx.a - s.st.a) / dt;
      if (s.dev.kind === 'transformer') nx.slope = (nx.b - s.st.b) / dt;
      nx.peak = Math.max(Math.abs(s.dev.kind === 'transformer' ? nx.b : nx.a), s.st.peak * 0.999);
      if (DIGITAL.has(s.dev.kind)) {
        const q = this.digital(s, nx);
        // Gates in a perfect tie would flip together forever. Real ones never
        // match exactly, so after a while let only one change at a time.
        if (q !== nx.q && !(event && this.chatter > 40 && s.dev.kind !== 'dff')) { nx.q = q; event = true; }
      }
      const t = s.st; s.st = nx; s.next = t;
    }
    this.chatter = event ? this.chatter + 1 : 0;
    return event;
  }

  private digital(s: Slot, st: State): number {
    const V = s.n.map((n) => this.v(n));
    const { kind, params: p } = s.dev;
    if (kind === 'timer555') {
      const vcc = V[0] - V[1];
      if (vcc < 2) return 0;
      if (V[3] - V[1] <= vcc / 3) return 1;
      if (V[4] - V[1] >= (2 * vcc) / 3) return 0;
      return st.q;
    }
    const hi = (v: number) => v > p.vhigh / 2;
    const A = hi(V[0]), B = hi(V[1]);
    switch (kind) {
      case 'and': return +(A && B);
      case 'or': return +(A || B);
      case 'nand': return +!(A && B);
      case 'nor': return +!(A || B);
      case 'xor': return +(A !== B);
      case 'not': return +!A;
      default: { // D flip-flop, rising edge
        const rose = B && !st.clk;
        st.clk = +B;
        return rose ? +A : st.q;
      }
    }
  }
}

/** Parts whose outputs are measured from ground even without a ground pin. */
const OWN_GROUND: ReadonlySet<Kind> = new Set(['ground', 'toggle', 'opamp', ...LOGIC]);

/** A separate circuit with no ground gets one: the minus side of its first source. */
function references(devices: Device[]): string[] {
  const up = new Map<string, string>();
  const root = (n: string): string => { let r = n; while (up.has(r)) r = up.get(r)!; return r; };
  const join = (a: string, b: string) => { const x = root(a), y = root(b); if (x !== y) up.set(x, y); };
  const tied = '\0ground';
  for (const { kind, nets } of devices) {
    if (kind === 'transformer') { join(nets[0], nets[1]); join(nets[2], nets[3]); } else for (const n of nets) join(nets[0], n);
    if (OWN_GROUND.has(kind)) join(nets[0], tied);
  }
  const found = new Map<string, string>();
  const isSource = (d: Device) => d.kind[0] === 'v' || d.kind === 'idc';
  for (const d of [...devices.filter(isSource), ...devices]) for (const n of [d.nets[1] ?? d.nets[0], d.nets[3] ?? d.nets[0], ...d.nets]) {
    const r = root(n); if (r !== root(tied) && !found.has(r)) found.set(r, n);
  }
  return [...found.values()];
}

/* ---- device equations (exported for tests and curves) ---- */

function squareHigh(p: Params, t: number): boolean {
  const x = t * p.freq;
  const phase = x - Math.floor(x + 1e-9);
  return phase < p.duty / 100 - 1e-9;
}

function sourceVolts(kind: Kind, p: Params, t: number, dt: number): number {
  if (kind === 'vsin') return (p.offset ?? 0) + p.v * Math.sin(2 * Math.PI * p.freq * t + ((p.phase ?? 0) * Math.PI) / 180);
  // Sampled just inside the step, so a step ending on an edge sees the old level.
  if (kind === 'vsquare') return squareHigh(p, t - dt / 2) ? p.v : p.low ?? 0;
  if (kind === 'toggle') return p.on ? p.v : 0;
  return p.v;
}

export function junctionOf(kind: Kind, p: Params): { is: number; n: number } {
  if (kind === 'led') return { is: saturationCurrent(p.vf, 0.01, LED_N), n: LED_N };
  return DIODE;
}

export function diodeCurrent(kind: Kind, p: Params, v: number): number {
  if (kind === 'zener' && v < -p.vz / 2) return -5e-3 * Math.exp(Math.min((-v - p.vz) / VT, 200));
  const { is, n } = junctionOf(kind, p);
  return is * (Math.exp(Math.min(v / (n * VT), 200)) - 1) + GMIN * v;
}

/** Ebers-Moll transport model, reverse gain 1. */
function bjt(vbe: number, vbc: number, beta: number) {
  const eb = Math.exp(Math.min(vbe / VT, 200)), ec = Math.exp(Math.min(vbc / VT, 200));
  const f = BJT_IS * (eb - 1), r = BJT_IS * (ec - 1);
  const gf = (BJT_IS / VT) * eb + GMIN, gr = (BJT_IS / VT) * ec + GMIN;
  return {
    ic: f - 2 * r, ib: f / beta + r,
    dicBe: gf, dicBc: -2 * gr, dibBe: gf / beta, dibBc: gr,
  };
}

/** Square-law MOSFET: I = K/2 (Vgs - Vth)^2 when saturated. */
export function mosfet(vgs: number, vds: number, vth: number, k: number, lambda: number) {
  const vov = vgs - vth;
  if (vov <= 0) return { id: 0, gm: 0, gds: 0 };
  const ch = 1 + lambda * vds;
  if (vds < vov) {
    const core = vov * vds - (vds * vds) / 2;
    return { id: k * core * ch, gm: k * vds * ch, gds: k * (vov - vds) * ch + k * core * lambda };
  }
  const core = (k / 2) * vov * vov;
  return { id: core * ch, gm: k * vov * ch, gds: core * lambda };
}

/** Inverse inductance matrix of a coupled pair, times the step weight. */
function coupled(p: Params, dt: number, euler: boolean) {
  const k = 0.999;
  const l1 = p.l, l2 = p.l * p.ratio * p.ratio;
  const m = k * Math.sqrt(l1 * l2);
  const w = (euler ? dt : dt / 2) / (l1 * l2 - m * m);
  return { g11: l2 * w, g12: -m * w, g22: l1 * w };
}

/** Gauss-Jordan with partial pivoting on an n x (n+1) matrix, in place. */
function eliminate(m: Float64Array[], n: number): boolean {
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
    if (Math.abs(m[p][c]) < 1e-18) return false;
    if (p !== c) { const t = m[p]; m[p] = m[c]; m[c] = t; }
    const row = m[c], d = row[c];
    for (let r = c + 1; r < n; r++) {
      const f = m[r][c] / d;
      if (f === 0) continue;
      const to = m[r];
      for (let k = c; k <= n; k++) to[k] -= f * row[k];
    }
  }
  for (let r = n - 1; r >= 0; r--) {
    let sum = m[r][n];
    for (let k = r + 1; k < n; k++) sum -= m[r][k] * m[k][n];
    m[r][n] = sum / m[r][r];
  }
  return true;
}
