/**
 * Maker circuit solver — modified nodal analysis (MNA), transient.
 *
 * Unknowns: every non-ground node voltage + one branch current per
 * voltage-source-like element (supply, battery, MCU pin, H-bridge output,
 * microphone). The system F(x) = 0 (KCL at each node + each source's
 * voltage equation) is solved with damped Newton iteration and a numeric
 * Jacobian — small benches (tens of nodes) make this fast and it keeps
 * every nonlinear device (diode/LED Shockley, NPN, current-limited
 * supply) honest instead of piecewise-faked.
 *
 * Reactive parts use backward-Euler companion models, so an RC discharge
 * really follows exp(-t/RC). Parasitics are first-class: wire/rail
 * resistance, capacitor ESR + leakage (self-discharge), pin output
 * impedance, ADC input loading, switch contact resistance + bounce.
 *
 * This module is pure (no DOM) so it runs identically in the solver
 * worker, in tests, and as a main-thread fallback.
 */

export type CompType =
  | 'resistor' | 'wire' | 'led' | 'diode' | 'capacitor' | 'inductor'
  | 'switch' | 'button' | 'pot' | 'ldr' | 'npn' | 'buzzer-active'
  | 'buzzer-passive' | 'speaker' | 'mic' | 'jack' | 'relay' | 'motor'
  | 'stepper' | 'hbridge' | 'servo' | 'sevenseg' | 'supply' | 'battery'
  | 'pin' | 'sensor' | 'encoder'
  | 'antenna' | 'array-element' | 'crystal' | 'rf-module' | 'wifi-module' | 'ble-module';

export interface Comp {
  id: string;
  type: CompType;
  /** Node ids per pin. 'gnd' is the 0 V reference. */
  pins: string[];
  /** Primary value: ohms / farads / henries / volts / duty… per type. */
  value: number;
  label?: string;
  color?: string;
  /** Free-form parameters (rating, vf, beta, position 0..1, …). */
  params?: Record<string, number | string | boolean>;
  /** Solver-owned dynamic state (capacitor voltage, motor speed, …). */
  state?: Record<string, number>;
  burnt?: 'open' | 'short' | null;
}

export interface BurnEvent {
  compId: string;
  kind: string;
  message: string;
  measured: number;
  limit: number;
  unit: string;
}

export interface SolveResult {
  voltages: Record<string, number>;
  /** Current through each component (pin0 -> pin1 convention), amps. */
  currents: Record<string, number>;
  powers: Record<string, number>;
  states: Record<string, Record<string, number>>;
  events: BurnEvent[];
  supplyCurrent: number;
  shortCircuit: boolean;
  converged: boolean;
}

const VT = 0.02585; // thermal voltage at ~300 K
const GMIN = 1e-9; // leakage conductance to ground keeps floating nodes sane

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** Smooth current-limit drop: negligible below the limit, steep above. */
function limitDrop(i: number, limit: number): number {
  const over = Math.abs(i) - limit;
  if (over <= 0) return 0;
  return Math.sign(i) * (over * 40 + 0.05 * Math.log1p(Math.exp(Math.min(60, over * 400))));
}

interface Branch { comp: Comp; index: number }

export class Circuit {
  comps: Comp[] = [];
  time = 0;
  private lastX: number[] = [];
  private heat = new Map<string, number>();
  private sourceScale = 1;
  private reported = new Set<string>();

  constructor(comps: Comp[] = []) {
    this.load(comps);
  }

  load(comps: Comp[]): void {
    this.comps = comps.map((c) => ({ ...c, params: { ...(c.params ?? {}) }, state: { ...(c.state ?? {}) } }));
    this.time = 0;
    this.lastX = [];
    this.heat.clear();
    this.reported.clear();
    for (const c of this.comps) this.initState(c);
  }

  private initState(c: Comp): void {
    const s = c.state!;
    if (c.type === 'capacitor' && s.vc === undefined) s.vc = Number(c.params?.initialV ?? 0);
    if ((c.type === 'inductor' || c.type === 'stepper') && s.i === undefined) s.i = 0;
    if (c.type === 'motor') { s.i ??= 0; s.omega ??= 0; s.angle ??= 0; }
    if (c.type === 'speaker') { s.i ??= 0; s.cone ??= 0; }
    if (c.type === 'relay') { s.i ??= 0; s.contact ??= 0; }
    if (c.type === 'servo') { s.angle ??= 90; s.target ??= 90; }
    if (c.type === 'crystal') s.vc ??= 0;
    if (c.type === 'switch' || c.type === 'button') s.closed ??= c.params?.closed ? 1 : 0;
  }

  get(id: string): Comp | undefined {
    return this.comps.find((c) => c.id === id);
  }

  update(id: string, patch: Partial<Comp>): void {
    const c = this.get(id);
    if (!c) return;
    if (patch.value !== undefined) c.value = patch.value;
    if (patch.params) Object.assign(c.params!, patch.params);
    if (patch.state) Object.assign(c.state!, patch.state);
    if (patch.burnt !== undefined) {
      c.burnt = patch.burnt;
      if (!patch.burnt) { this.heat.delete(id); this.reported.delete(id); }
    }
    this.initState(c);
  }

  repair(id: string): void {
    this.update(id, { burnt: null });
    const c = this.get(id);
    if (c?.type === 'capacitor') c.state!.vc = 0;
  }

  private isBranch(c: Comp): boolean {
    return ['supply', 'battery', 'pin', 'hbridge', 'mic'].includes(c.type) && !c.burnt;
  }

  /** Resistance a burnt part presents. */
  private burntR(c: Comp): number {
    return c.burnt === 'short' ? 0.05 : 1e9;
  }

  /**
   * Pin currents (into each pin) for non-branch components, given the
   * voltage at each pin and the timestep. Also used for reporting.
   */
  private pinCurrents(c: Comp, v: number[], dt: number): number[] {
    const p = c.params ?? {};
    const s = c.state ?? {};
    if (c.burnt) {
      const i = (v[0] - (v[1] ?? 0)) / this.burntR(c);
      return c.pins.map((_, k) => (k === 0 ? i : k === 1 ? -i : 0));
    }
    const two = (i: number) => [i, -i];
    switch (c.type) {
      case 'resistor': return two((v[0] - v[1]) / Math.max(0.01, c.value));
      case 'wire': return two((v[0] - v[1]) / Math.max(0.005, c.value || 0.05));
      case 'jack': return two((v[0] - v[1]) / Math.max(1, c.value || 32));
      case 'ldr': {
        const lux = Number(p.lux ?? 300);
        const r = clamp(12000 * Math.pow(300 / Math.max(1, lux), 0.8), 80, 2e6);
        return two((v[0] - v[1]) / r);
      }
      case 'switch':
      case 'button': {
        const closed = (s.closed ?? 0) > 0.5;
        const r = closed ? Number(p.contactR ?? 0.05) : 1e9;
        return two((v[0] - v[1]) / r);
      }
      case 'pot': {
        // pins: end A, wiper, end B. position 0..1 from A.
        const pos = clamp(Number(p.position ?? 0.5), 0, 1);
        const rA = Math.max(1, c.value * pos);
        const rB = Math.max(1, c.value * (1 - pos));
        const iA = (v[0] - v[1]) / rA;
        const iB = (v[2] - v[1]) / rB;
        return [iA, -(iA + iB), iB];
      }
      case 'diode':
      case 'led': {
        const vf = Number(p.vf ?? (c.type === 'led' ? 2.0 : 0.7));
        const n = Number(p.n ?? (c.type === 'led' ? 2.2 : 1.6));
        const rs = Number(p.rs ?? (c.type === 'led' ? 4 : 1.5));
        // Is chosen so I = 10 mA at V = vf (before series drop).
        const is = 0.01 * Math.exp(-vf / (n * VT));
        const vd = v[0] - v[1];
        const vz = Number(p.vz ?? 0);
        if (vz > 0 && vd < -vz) {
          // Zener reverse breakdown: soft knee, 1 mA at -vz.
          return two(-Math.min(2, 0.001 * Math.exp(Math.min(40, (-vd - vz) / 0.06))));
        }
        // Solve I = Is(exp((vd - I*rs)/(nVt)) - 1) by bisection:
        // monotonic in I, smooth, no fixed-point oscillation.
        const f = (i: number) => is * (Math.exp(clamp((vd - i * rs) / (n * VT), -60, 60)) - 1) - i;
        let lo = -0.01;
        let hi = Math.max(0.01, vd / Math.max(rs, 0.1) + 0.5);
        for (let k = 0; k < 48; k++) {
          const mid = (lo + hi) / 2;
          if (f(mid) > 0) lo = mid; else hi = mid;
        }
        const i = (lo + hi) / 2;
        return two(i);
      }
      case 'npn': {
        // pins: collector, base, emitter. Simplified Ebers-Moll:
        // base current exponential in Vbe, Ic = beta * Ib, soft
        // saturation as Vce -> 0.
        const beta = Number(p.beta ?? 180);
        const vbe = clamp(v[1] - v[2], -2, 1.1);
        const vce = v[0] - v[2];
        const isB = 2e-13; // ~1 mA base current at Vbe = 0.75 V
        const ib = vbe > 0 ? isB * Math.exp(vbe / (1.3 * VT)) : -1e-9;
        const icTarget = beta * Math.max(0, ib);
        const ic = vce >= 0
          ? icTarget * (1 - Math.exp(-vce / 0.1))
          : -icTarget * 0.05;
        return [ic, ib, -(ic + ib)];
      }
      case 'capacitor': {
        const cap = Math.max(1e-12, c.value);
        const esr = Number(p.esr ?? 0.2);
        const rLeak = Number(p.rLeak ?? 2e6);
        const vc = s.vc ?? 0;
        const iSeries = (v[0] - v[1] - vc) / (esr + dt / cap);
        const iLeak = (v[0] - v[1]) / rLeak;
        return two(iSeries + iLeak);
      }
      case 'inductor':
      case 'stepper': {
        const l = Math.max(1e-9, c.value);
        const rw = Number(p.rw ?? 2);
        const i = (v[0] - v[1] + (l / dt) * (s.i ?? 0)) / (l / dt + rw);
        return two(i);
      }
      case 'relay': {
        // pins: coil+, coil-, com, no, nc
        const l = 0.08;
        const rw = Number(p.coilR ?? 70);
        const iCoil = (v[0] - v[1] + (l / dt) * (s.i ?? 0)) / (l / dt + rw);
        const on = (s.contact ?? 0) > 0.5;
        const iNo = on ? (v[2] - v[3]) / 0.05 : (v[2] - v[3]) / 1e9;
        const iNc = !on ? (v[2] - v[4]) / 0.05 : (v[2] - v[4]) / 1e9;
        return [iCoil, -iCoil, iNo + iNc, -iNo, -iNc];
      }
      case 'motor': {
        const l = Number(p.l ?? 0.004);
        const rw = Number(p.rw ?? 3);
        const ke = Number(p.ke ?? 0.012); // V per rad/s
        const emf = ke * (s.omega ?? 0);
        const i = (v[0] - v[1] - emf + (l / dt) * (s.i ?? 0)) / (l / dt + rw);
        return two(i);
      }
      case 'speaker': {
        const l = Number(p.l ?? 0.0004);
        const rw = Math.max(1, c.value || 8);
        const emf = 0.6 * (s.coneVel ?? 0);
        const i = (v[0] - v[1] - emf + (l / dt) * (s.i ?? 0)) / (l / dt + rw);
        return two(i);
      }
      case 'buzzer-passive': {
        // Piezo disc: mostly a capacitor — silent on steady DC.
        const cap = 12e-9;
        const vc = s.vc ?? 0;
        const i = (v[0] - v[1] - vc) / (8 + dt / cap);
        return two(i);
      }
      case 'buzzer-active': {
        const vd = v[0] - v[1];
        const i = vd > 1.2 ? (vd - 0.4) / 90 : vd / 20000;
        return two(i);
      }
      case 'servo': {
        // pins: vcc, gnd, signal. Draws current while moving.
        const moving = Math.abs((s.target ?? 90) - (s.angle ?? 90)) > 0.5;
        const draw = moving ? 0.25 : 0.012;
        const i = clamp((v[0] - v[1]) / 5, 0, 1.5) * draw;
        const iSig = (v[2] - v[1]) / 47000;
        return [i, -(i + iSig), iSig];
      }
      case 'sevenseg': {
        // pins: a b c d e f g common. Each segment is an LED.
        const out = new Array(8).fill(0);
        let sum = 0;
        for (let k = 0; k < 7; k++) {
          const sub: Comp = { id: c.id, type: 'led', pins: [c.pins[k], c.pins[7]], value: 0, params: { vf: 1.9, rs: 6 } };
          const i = this.pinCurrents(sub, [v[k], v[7]], dt)[0];
          out[k] = i;
          sum += i;
        }
        out[7] = -sum;
        return out;
      }
      case 'sensor': {
        // pins: vcc, gnd, out. Out is driven by params.outV through 220 Ω.
        const iSupply = clamp((v[0] - v[1]) / 5, 0, 1) * 0.015;
        const outV = Number(p.outV ?? 0) + v[1];
        const iOut = (v[2] - outV) / 220;
        return [iSupply, -(iSupply + iOut), iOut];
      }
      case 'encoder': {
        // pins: a, b, common. Quadrature contacts to common.
        const a = Number(p.a ?? 1) > 0.5;
        const b = Number(p.b ?? 1) > 0.5;
        const iA = a ? (v[0] - v[2]) / 0.1 : (v[0] - v[2]) / 1e9;
        const iB = b ? (v[1] - v[2]) / 0.1 : (v[1] - v[2]) / 1e9;
        return [iA, iB, -(iA + iB)];
      }
      case 'antenna':
      case 'array-element': {
        // Feed pin -> ground pin through the radiation resistance
        // (50 ohm class): power delivered here is power radiated.
        const r = Math.max(5, Number(p.radiationR ?? 50));
        return two((v[0] - v[1]) / r);
      }
      case 'crystal': {
        // Motional arm: series R + tiny capacitance (companion model).
        const cap = Math.max(1e-15, c.value || 12e-15);
        const vc = s.vc ?? 0;
        const i = (v[0] - v[1] - vc) / (Number(p.esr ?? 40) + dt / cap);
        return two(i);
      }
      case 'rf-module':
      case 'wifi-module':
      case 'ble-module': {
        // pins: vcc, gnd, signal/enable. Supply draw (TX bursts
        // averaged), signal pin is a high-impedance logic input;
        // an unpowered module draws nothing and stays silent.
        const powered = v[0] - v[1] > 2.4;
        const draw = powered ? Number(p.drawA ?? (c.type === 'wifi-module' ? 0.16 : c.type === 'ble-module' ? 0.035 : 0.02)) : (v[0] - v[1]) / 200000;
        const iSig = (v[2] - v[1]) / 100000;
        return [draw, -(draw + iSig), iSig];
      }
      default:
        return c.pins.map(() => 0);
    }
  }

  /** Branch source parameters: target voltage, series R, current limit. */
  private branchParams(c: Comp): { volts: number; rs: number; limit: number } {
    const p = c.params ?? {};
    switch (c.type) {
      case 'supply': return { volts: c.value, rs: Number(p.rs ?? 0.15), limit: Number(p.limit ?? 1.0) };
      case 'battery': return { volts: c.value, rs: Number(p.rs ?? 0.4), limit: Number(p.limit ?? 2.5) };
      case 'pin': {
        const mode = String(p.mode ?? 'output');
        if (mode === 'input') return { volts: 0, rs: 1e7, limit: 0.05 };
        if (mode === 'input-pullup') return { volts: Number(p.vcc ?? 5), rs: 35000, limit: 0.05 };
        if (mode === 'adc') return { volts: 0, rs: Number(p.adcR ?? 100000), limit: 0.05 };
        if (mode === 'pwm') {
          const duty = clamp(Number(p.duty ?? 0), 0, 1);
          return { volts: duty * Number(p.vcc ?? 5), rs: Number(p.rs ?? 28), limit: Number(p.limit ?? 0.04) };
        }
        return { volts: Number(p.level ?? 0) > 0.5 ? Number(p.vcc ?? 5) : 0, rs: Number(p.rs ?? 28), limit: Number(p.limit ?? 0.04) };
      }
      case 'hbridge': {
        const dir = Number(p.dir ?? 0); // -1, 0, 1 across pins[0..1] handled by two branches? single diff source
        const duty = clamp(Number(p.duty ?? 1), 0, 1);
        return { volts: dir * duty * Number(p.vcc ?? 6), rs: 1.2, limit: 1.2 };
      }
      case 'mic': return { volts: Number(p.signalV ?? 0), rs: 600, limit: 0.01 };
      default: return { volts: 0, rs: 1, limit: 1 };
    }
  }

  /** Advance the circuit by dt seconds (one transient step). */
  step(dt: number): SolveResult {
    dt = clamp(dt, 1e-7, 0.05);
    const nodes: string[] = [];
    const nodeIndex = new Map<string, number>();
    for (const c of this.comps) {
      for (const pin of c.pins) {
        if (pin !== 'gnd' && !nodeIndex.has(pin)) {
          nodeIndex.set(pin, nodes.length);
          nodes.push(pin);
        }
      }
    }
    const branches: Branch[] = [];
    for (const c of this.comps) if (this.isBranch(c)) branches.push({ comp: c, index: branches.length });
    const nN = nodes.length;
    const n = nN + branches.length;
    const branchOf = new Map(branches.map((b) => [b.comp.id, b.index]));

    const residual = (x: number[]): number[] => {
      const f = new Array(n).fill(0);
      const vOf = (node: string) => (node === 'gnd' ? 0 : x[nodeIndex.get(node)!]);
      for (let k = 0; k < nN; k++) f[k] += GMIN * x[k];
      for (const c of this.comps) {
        const vs = c.pins.map(vOf);
        if (branchOf.has(c.id)) {
          const bi = branchOf.get(c.id)!;
          const iBranch = x[nN + bi];
          // Current leaves pin0 node into the source, enters pin1 node.
          if (c.pins[0] !== 'gnd') f[nodeIndex.get(c.pins[0])!] += iBranch;
          if (c.pins[1] !== 'gnd') f[nodeIndex.get(c.pins[1])!] -= iBranch;
          const { volts, rs, limit } = this.branchParams(c);
          // iBranch is current INTO the source at pin0, so delivered
          // current is -iBranch: terminal voltage sags with load.
          f[nN + bi] = (vs[0] - vs[1]) - volts * this.sourceScale - rs * iBranch - limitDrop(iBranch, limit);
        } else {
          const currents = this.pinCurrents(c, vs, dt);
          c.pins.forEach((node, k) => {
            if (node !== 'gnd') f[nodeIndex.get(node)!] += currents[k];
          });
        }
      }
      return f;
    };

    const attempt = (x0: number[]): { x: number[]; converged: boolean } => {
      let x = [...x0];
      for (let iter = 0; iter < 90; iter++) {
        const f = residual(x);
        const norm = Math.max(...f.map(Math.abs), 0);
        if (norm < 1e-9) return { x, converged: true };
        const J: number[][] = Array.from({ length: n }, () => new Array(n).fill(0));
        for (let j = 0; j < n; j++) {
          const h = Math.max(1e-6, Math.abs(x[j]) * 1e-6);
          const xp = [...x];
          xp[j] += h;
          const fp = residual(xp);
          for (let i = 0; i < n; i++) J[i][j] = (fp[i] - f[i]) / h;
        }
        const dx = solveLinear(J, f.map((v) => -v));
        if (!dx) break;
        // SPICE-style step limiting: exponential devices (diode, LED,
        // transistor) diverge if a Newton step jumps volts at once.
        // Clamp per-component (voltages tighter than branch
        // currents) so one stiff unknown cannot throttle the rest.
        let maxStep = 0;
        for (let i = 0; i < n; i++) {
          const cap = i < nN ? 0.7 : 0.5;
          const step = Math.max(-cap, Math.min(cap, dx[i]));
          maxStep = Math.max(maxStep, Math.abs(step));
          x[i] += step;
        }
        if (maxStep < 1e-10) return { x, converged: true };
      }
      const f = residual(x);
      return { x, converged: Math.max(...f.map(Math.abs), 0) < 1e-7 };
    };
    let x = this.lastX.length === n ? [...this.lastX] : new Array(n).fill(0);
    this.sourceScale = 1;
    let solved = attempt(x);
    if (!solved.converged) {
      // Source stepping: ramp all sources 0 -> full, warm-starting
      // each stage. Tames stiff exponential + current-limit corners.
      x = new Array(n).fill(0);
      for (const scale of [0.15, 0.35, 0.6, 0.85, 1]) {
        this.sourceScale = scale;
        solved = attempt(x);
        x = solved.x;
      }
      this.sourceScale = 1;
    }
    x = solved.x;
    const converged = solved.converged;
    this.lastX = x;
    this.time += dt;

    const voltages: Record<string, number> = { gnd: 0 };
    nodes.forEach((node, k) => { voltages[node] = x[k]; });
    const currents: Record<string, number> = {};
    const powers: Record<string, number> = {};
    let supplyCurrent = 0;
    let shortCircuit = false;

    for (const c of this.comps) {
      const vs = c.pins.map((pin) => voltages[pin] ?? 0);
      let i: number;
      if (branchOf.has(c.id)) {
        i = x[nN + branchOf.get(c.id)!];
        if (c.type === 'supply' || c.type === 'battery') {
          supplyCurrent += Math.abs(i);
          const { limit } = this.branchParams(c);
          if (Math.abs(i) > limit * 0.92) shortCircuit = true;
        }
      } else {
        i = this.pinCurrents(c, vs, dt)[0];
      }
      currents[c.id] = i;
      powers[c.id] = Math.abs((vs[0] - (vs[1] ?? 0)) * i);
      this.advanceState(c, vs, i, dt);
    }

    const events = this.checkBurning(voltages, currents, powers, dt);
    const states: Record<string, Record<string, number>> = {};
    for (const c of this.comps) states[c.id] = { ...(c.state ?? {}) };
    return { voltages, currents, powers, states, events, supplyCurrent, shortCircuit, converged };
  }

  private advanceState(c: Comp, v: number[], i: number, dt: number): void {
    const s = c.state!;
    const p = c.params ?? {};
    switch (c.type) {
      case 'capacitor': {
        const cap = Math.max(1e-12, c.value);
        const esr = Number(p.esr ?? 0.2);
        const iSeries = (v[0] - v[1] - (s.vc ?? 0)) / (esr + dt / cap);
        s.vc = (s.vc ?? 0) + (dt / cap) * iSeries; // leakage drains via the terminal leak resistor
        s.charge = clamp(Math.abs(s.vc) / Math.max(0.1, Number(p.rating ?? 16)), 0, 1);
        break;
      }
      case 'crystal': {
        const cap = Math.max(1e-15, c.value || 12e-15);
        s.vc = (s.vc ?? 0) + (dt / cap) * i;
        break;
      }
      case 'buzzer-passive': {
        const cap = 12e-9;
        s.vc = (s.vc ?? 0) + (dt / cap) * i;
        break;
      }
      case 'inductor':
      case 'stepper':
        s.i = i;
        break;
      case 'relay': {
        s.i = i;
        const pullIn = Number(p.pullIn ?? 0.03);
        const dropOut = Number(p.dropOut ?? 0.012);
        const was = (s.contact ?? 0) > 0.5;
        if (!was && Math.abs(i) > pullIn) { s.contact = 1; s.clicked = (s.clicked ?? 0) + 1; }
        if (was && Math.abs(i) < dropOut) { s.contact = 0; s.clicked = (s.clicked ?? 0) + 1; }
        break;
      }
      case 'motor': {
        s.i = i;
        const kt = Number(p.kt ?? 0.012);
        const inertia = Number(p.inertia ?? 2e-5);
        const friction = Number(p.friction ?? 4e-5);
        const load = Number(p.load ?? 0);
        const torque = kt * i - friction * (s.omega ?? 0) - load * Math.sign(s.omega ?? 0);
        s.omega = (s.omega ?? 0) + (torque / inertia) * dt;
        s.angle = ((s.angle ?? 0) + (s.omega ?? 0) * dt) % (Math.PI * 2);
        s.rpm = ((s.omega ?? 0) * 60) / (Math.PI * 2);
        break;
      }
      case 'speaker': {
        s.i = i;
        // Cone: spring-mass driven by voice-coil force Bl*i.
        const bl = 1.8;
        const mass = 0.004;
        const spring = 900;
        const damping = 0.35;
        const accel = (bl * i - spring * (s.cone ?? 0) - damping * (s.coneVel ?? 0)) / mass;
        s.coneVel = (s.coneVel ?? 0) + accel * dt;
        s.cone = (s.cone ?? 0) + (s.coneVel ?? 0) * dt;
        break;
      }
      case 'servo': {
        const target = clamp(s.target ?? 90, 0, 180);
        const speed = 360; // deg/s
        const diff = target - (s.angle ?? 90);
        s.angle = (s.angle ?? 90) + clamp(diff, -speed * dt, speed * dt);
        break;
      }
      default:
        break;
    }
  }

  /**
   * Funny-but-educational failure: sustained overstress heats a part;
   * past its budget it burns (open or short) with a message carrying the
   * real numbers. Correct circuits never accumulate heat.
   */
  private checkBurning(
    voltages: Record<string, number>,
    currents: Record<string, number>,
    powers: Record<string, number>,
    dt: number,
  ): BurnEvent[] {
    const events: BurnEvent[] = [];
    for (const c of this.comps) {
      if (c.burnt) continue;
      const p = c.params ?? {};
      const i = Math.abs(currents[c.id] ?? 0);
      const v = Math.abs((voltages[c.pins[0]] ?? 0) - (voltages[c.pins[1]] ?? 0));
      let stress = 0; // >1 means over the limit
      let kind = '';
      let limit = 0;
      let measured = 0;
      let unit = '';
      let result: 'open' | 'short' = 'open';
      switch (c.type) {
        case 'resistor': {
          limit = Number(p.rating ?? 0.25);
          measured = powers[c.id];
          stress = measured / limit;
          kind = 'resistor-power'; unit = 'W';
          break;
        }
        case 'led': {
          limit = Number(p.maxI ?? 0.03);
          measured = i;
          stress = i / limit;
          kind = 'led-current'; unit = 'A';
          break;
        }
        case 'capacitor': {
          const vc = c.state?.vc ?? 0;
          const rating = Number(p.rating ?? 16);
          if (p.electrolytic && vc < -1) {
            limit = 1; measured = Math.abs(vc); stress = Math.abs(vc);
            kind = 'cap-reverse'; unit = 'V reverse'; result = 'short';
          } else {
            limit = rating; measured = Math.abs(vc); stress = Math.abs(vc) / rating;
            kind = 'cap-overvoltage'; unit = 'V'; result = 'short';
          }
          break;
        }
        case 'wire': {
          limit = Number(p.ampacity ?? 1.5);
          measured = i; stress = i / limit;
          kind = 'wire-ampacity'; unit = 'A'; result = 'open';
          break;
        }
        case 'pin': {
          if (String(p.mode ?? 'output') === 'output' || String(p.mode) === 'pwm') {
            limit = Number(p.pinLimit ?? 0.04);
            measured = i; stress = i / limit;
            kind = 'pin-current'; unit = 'A';
          }
          break;
        }
        case 'speaker': {
          limit = Number(p.rating ?? 0.5);
          measured = powers[c.id]; stress = measured / limit;
          kind = 'speaker-power'; unit = 'W';
          break;
        }
        case 'npn': {
          limit = Number(p.maxIc ?? 0.6);
          measured = i; stress = i / limit;
          kind = 'transistor-current'; unit = 'A'; result = 'short';
          break;
        }
        case 'motor': {
          limit = Number(p.maxI ?? 1.2);
          measured = i; stress = i / limit;
          kind = 'motor-current'; unit = 'A';
          break;
        }
        default:
          break;
      }
      if (stress > 1) {
        const heat = (this.heat.get(c.id) ?? 0) + (stress - 1) * dt;
        this.heat.set(c.id, heat);
        const budget = Number(p.heatBudget ?? 0.35);
        if (heat > budget && !this.reported.has(c.id)) {
          this.reported.add(c.id);
          c.burnt = result;
          events.push({
            compId: c.id,
            kind,
            measured,
            limit,
            unit,
            message: burnMessage(c, kind, measured, limit, unit),
          });
        }
      } else {
        const heat = Math.max(0, (this.heat.get(c.id) ?? 0) - dt * 0.5);
        this.heat.set(c.id, heat);
      }
      void v;
    }
    return events;
  }
}

function burnMessage(c: Comp, kind: string, measured: number, limit: number, unit: string): string {
  const name = c.label ?? c.id;
  const m = measured >= 1 ? measured.toFixed(2) : (measured * 1000).toFixed(0) + 'm';
  const l = limit >= 1 ? limit.toFixed(2) : (limit * 1000).toFixed(0) + 'm';
  const base = `${name}: ${m}${unit} vs a ${l}${unit} limit — the magic smoke escaped.`;
  const hint: Record<string, string> = {
    'resistor-power': 'A bigger value or a higher-wattage resistor fixes this.',
    'led-current': 'LEDs need a series resistor to set the current.',
    'cap-reverse': 'Electrolytics are polarized — the stripe marks the negative leg. It popped.',
    'cap-overvoltage': 'The dielectric broke down. Use a higher voltage rating.',
    'wire-ampacity': 'The jumper melted open like a fuse. Thicker wire, or less current.',
    'pin-current': 'Controller pins are signals, not power supplies. Drive a transistor instead.',
    'speaker-power': 'Voice coil overheated. Turn it down or add a series resistor.',
    'transistor-current': 'Collector current exceeded the rating. Check the load and base drive.',
    'motor-current': 'Stalled motors draw huge current. Limit it or free the shaft.',
  };
  return `${base} ${hint[kind] ?? ''} Repair/Replace to try again.`;
}

/** Gaussian elimination with partial pivoting. Returns null if singular. */
export function solveLinear(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    if (Math.abs(M[piv][col]) < 1e-14) return null;
    [M[col], M[piv]] = [M[piv], M[col]];
    const d = M[col][col];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col] / d;
      if (f === 0) continue;
      for (let k = col; k <= n; k++) M[r][k] -= f * M[col][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

/**
 * Voltage -> colour for the animated canvas (our own scale):
 * negative violet, 0 V deep slate, rising through teal/green/amber to
 * hot red at/above the rail. Returns an [r,g,b] triple.
 */
export function voltageColor(v: number, vmax = 5): [number, number, number] {
  const stops: [number, [number, number, number]][] = [
    [-1, [124, 58, 237]],
    [0, [30, 48, 66]],
    [0.25, [13, 148, 136]],
    [0.5, [34, 197, 94]],
    [0.75, [245, 158, 11]],
    [1, [239, 68, 68]],
  ];
  const t = clamp(v / Math.max(0.1, vmax), -1, 1);
  for (let k = 1; k < stops.length; k++) {
    if (t <= stops[k][0]) {
      const [t0, c0] = stops[k - 1];
      const [t1, c1] = stops[k];
      const f = (t - t0) / (t1 - t0);
      return [
        Math.round(c0[0] + (c1[0] - c0[0]) * f),
        Math.round(c0[1] + (c1[1] - c0[1]) * f),
        Math.round(c0[2] + (c1[2] - c0[2]) * f),
      ];
    }
  }
  return stops[stops.length - 1][1];
}

export function rgbCss(c: [number, number, number], alpha = 1): string {
  return `rgba(${c[0]},${c[1]},${c[2]},${alpha})`;
}

/**
 * Current-flow dots: speed (px/s at draw time) and direction from the
 * signed current. Direction flips with the sign — conventional current.
 */
export function currentDot(i: number): { speed: number; direction: 1 | -1; visible: boolean } {
  const a = Math.abs(i);
  return {
    speed: clamp(Math.log10(1 + a * 4000) * 90, 0, 320),
    direction: i >= 0 ? 1 : -1,
    visible: a > 2e-5,
  };
}

/**
 * Contact bounce: after a toggle at t0, the contact chatters for a few
 * ms before settling. Deterministic pattern so tests can assert it.
 */
export function bounceClosed(targetClosed: boolean, msSinceToggle: number, bounceMs = 6): boolean {
  if (msSinceToggle >= bounceMs) return targetClosed;
  if (msSinceToggle < 0) return !targetClosed;
  const pattern = [1, 0, 1, 1, 0, 1];
  const idx = Math.min(pattern.length - 1, Math.floor((msSinceToggle / bounceMs) * pattern.length));
  return pattern[idx] === 1 ? targetClosed : !targetClosed;
}

/** Resistor colour bands for a value (4-band: digit digit multiplier tol). */
export function resistorBands(ohms: number): string[] {
  const colors = ['black', 'brown', 'red', 'orange', 'yellow', 'green', 'blue', 'violet', 'grey', 'white'];
  if (ohms < 10) return [colors[Math.floor(ohms)], 'black', 'gold', 'gold'];
  const exp = Math.floor(Math.log10(ohms)) - 1;
  const mant = Math.round(ohms / Math.pow(10, exp));
  const d1 = Math.floor(mant / 10);
  const d2 = mant % 10;
  const mult = exp === -1 ? 'gold' : colors[clamp(exp, 0, 9)];
  return [colors[d1], colors[d2], mult, 'gold'];
}

export const BAND_HEX: Record<string, string> = {
  black: '#1a1a1a', brown: '#7c3f21', red: '#d92b2b', orange: '#f07d18',
  yellow: '#f5d90a', green: '#1f9d4d', blue: '#2456d6', violet: '#7c3aed',
  grey: '#8a8a8a', white: '#f2f2f2', gold: '#c9a227',
};
