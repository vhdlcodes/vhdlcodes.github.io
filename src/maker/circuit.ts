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
  | 'antenna' | 'array-element' | 'crystal' | 'rf-module' | 'wifi-module' | 'ble-module'
  | 'opamp' | 'comparator' | 'timer555' | 'logic' | 'dff' | 'mosfet' | 'jfet'
  | 'transformer' | 'xtal-osc' | 'regulator' | 'zener' | 'optocoupler'
  | 'scr' | 'triac' | 'thermistor' | 'photodiode' | 'hall';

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
  /** Current into each pin of each component, amps (KCL: sums to ~0). */
  pinCurrents: Record<string, number[]>;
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


/** NTC thermistor resistance: R = R25 * exp(beta*(1/T - 1/298.15)). */
export function thermistorResistance(r25: number, beta: number, tempC: number): number {
  const t = tempC + 273.15;
  return r25 * Math.exp(beta * (1 / t - 1 / 298.15));
}
/** 555 astable frequency f = 1.44 / ((R1 + 2*R2) * C). */
export function timer555AstableHz(r1: number, r2: number, cap: number): number {
  return 1.44 / ((r1 + 2 * r2) * cap);
}
/** 555 monostable pulse width t = 1.1 * R * C. */
export function timer555MonostableS(r: number, cap: number): number {
  return 1.1 * r * cap;
}
/** Logic gate truth function (inputs already thresholded). */
export function logicEval(gate: string, a: boolean, b: boolean): boolean {
  switch (gate.toUpperCase()) {
    case 'AND': return a && b;
    case 'OR': return a || b;
    case 'NAND': return !(a && b);
    case 'NOR': return !(a || b);
    case 'XOR': return a !== b;
    case 'XNOR': return a === b;
    case 'NOT': return !a;
    case 'BUF': return a;
    default: return a && b;
  }
}

export interface ProbeBranch { compId: string; label: string; current: number; power: number }
export interface ProbeReading {
  nodeA: string; voltageA: number;
  nodeB: string | null; voltageB: number | null;
  /** V(A) - V(B) when a second probe is placed, else null. */
  differential: number | null;
  branches: ProbeBranch[];
}
/**
 * Tap-probe reading straight from a solver result: node voltage(s),
 * A-B differential, and every branch touching node A with its current
 * (pin0->pin1 convention of SolveResult) and dissipated power.
 */
export function probeReading(
  result: SolveResult, comps: Comp[], nodeA: string, nodeB: string | null = null,
): ProbeReading {
  const voltageA = result.voltages[nodeA] ?? 0;
  const voltageB = nodeB === null ? null : (result.voltages[nodeB] ?? 0);
  const branches: ProbeBranch[] = [];
  for (const c of comps) {
    const k = c.pins.indexOf(nodeA);
    if (k < 0) continue;
    branches.push({
      compId: c.id, label: c.label ?? c.id,
      // Current into this pin of the part (not just pin 0).
      current: result.pinCurrents?.[c.id]?.[k] ?? result.currents[c.id] ?? 0,
      power: result.powers[c.id] ?? 0,
    });
  }
  return {
    nodeA, voltageA, nodeB, voltageB,
    differential: voltageB === null ? null : voltageA - voltageB,
    branches,
  };
}

/** Diode/LED Shockley current with series R (bisection, monotonic). */
function diodeShockley(vd: number, vf: number, n: number, rs: number): number {
  const is = 0.01 * Math.exp(-vf / (n * VT));
  const f = (i: number) => is * (Math.exp(clamp((vd - i * rs) / (n * VT), -60, 60)) - 1) - i;
  let lo = -0.01;
  let hi = Math.max(0.01, vd / Math.max(rs, 0.1) + 0.5);
  for (let k = 0; k < 48; k++) {
    const mid = (lo + hi) / 2;
    if (f(mid) > 0) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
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
    if (c.type === 'opamp') { s.voutPrev ??= 0; }
    if (c.type === 'comparator') { s.outHigh ??= 0; }
    if (c.type === 'timer555') { s.outHigh ??= 0; }
    if (c.type === 'dff') { s.q ??= 0; s.prevClk ??= 0; }
    if (c.type === 'transformer') { s.iMag ??= 0; }
    if (c.type === 'xtal-osc') { s.phase ??= 0; }
    if (c.type === 'scr' || c.type === 'triac') { s.on ??= 0; }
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
      case 'led':
      case 'zener': {
        const vf = Number(p.vf ?? (c.type === 'led' ? 2.0 : 0.7));
        const n = Number(p.n ?? (c.type === 'led' ? 2.2 : 1.6));
        const rs = Number(p.rs ?? (c.type === 'led' ? 4 : 1.5));
        const vd = v[0] - v[1];
        const vz = c.type === 'zener' ? Math.max(0.5, c.value || Number(p.vz ?? 5.1)) : Number(p.vz ?? 0);
        if (vz > 0 && vd < -vz) {
          // Zener reverse breakdown: soft knee, 1 mA at -vz.
          return two(-Math.min(2, 0.001 * Math.exp(Math.min(40, (-vd - vz) / 0.06))));
        }
        return two(diodeShockley(vd, vf, n, rs));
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
      case 'opamp': {
        // pins: out, in+, in-, vcc, vee. Ideal finite-gain core with
        // soft saturation inside the rails. Simplified, labelled:
        // gain-bandwidth is a parameter note (single-pole roll-off is
        // not integrated at bench timesteps); slew limiting applies
        // only when the timestep actually resolves it (slew*dt < span),
        // otherwise the DC-exact finite-gain model stands.
        const vcc = v[3]; const vee = v[4];
        const sat = Number(p.satV ?? 0.15);
        const hi = vcc - sat; const lo = vee + sat;
        const mid = (hi + lo) / 2; const span = Math.max(0.05, (hi - lo) / 2);
        const gain = Number(p.gain ?? 2000);
        const diff = (v[1] - v[2]) + Number(p.offsetV ?? 0);
        let target = mid + span * Math.tanh((gain * diff) / span);
        const slew = Number(p.slewVus ?? 0.5) * 1e6; // V/s
        if (slew * dt < span * 2) {
          const prev = s.voutPrev ?? mid;
          target = clamp(target, prev - slew * dt, prev + slew * dt);
        }
        const rout = Number(p.rout ?? 50);
        const iOut = (v[0] - target) / rout;
        const iPlus = (v[1] - v[4]) / 1e9;
        const iMinus = (v[2] - v[4]) / 1e9;
        const iq = clamp((vcc - vee) / 5, 0, 2) * Number(p.iq ?? 0.001);
        const iVcc = iq + Math.max(0, -iOut);
        const iVee = -(iq + Math.max(0, iOut));
        return [iOut, iPlus, iMinus, iVcc, iVee - iPlus - iMinus];
      }
      case 'comparator': {
        // pins: out, in+, in-, vcc, vee. Hysteresis via state: the
        // threshold shifts by +/-hyst/2 depending on the output.
        const vcc = v[3]; const vee = v[4];
        const hyst = Number(p.hysteresis ?? 0.05);
        const high = (s.outHigh ?? 0) > 0.5;
        const diff = (v[1] - v[2]) - (high ? -hyst / 2 : hyst / 2);
        const mid = (vcc + vee) / 2; const span = Math.max(0.05, (vcc - vee) / 2);
        const target = mid + span * Math.tanh(diff / 0.01);
        const openCollector = p.openCollector === true;
        const rout = Number(p.rout ?? 40);
        let iOut: number;
        if (openCollector && target > mid) iOut = (v[0] - vcc) / 1e7; // released: hi-Z
        else iOut = (v[0] - target) / rout;
        const iPlus = (v[1] - v[4]) / 1e9;
        const iMinus = (v[2] - v[4]) / 1e9;
        const iq = clamp((vcc - vee) / 5, 0, 2) * 0.0008;
        return [iOut, iPlus, iMinus, iq + Math.max(0, -iOut), -(iq + Math.max(0, iOut)) - iPlus - iMinus];
      }
      case 'timer555': {
        // pins: vcc, gnd, out, trig, thresh, discharge. Simplified
        // push-pull output; thresholds at 1/3 and 2/3 of supply.
        const supply = v[0] - v[1];
        const high = (s.outHigh ?? 1) > 0.5;
        const drop = Number(p.outDrop ?? 0.1);
        const target = high ? v[0] - drop : v[1] + drop;
        const iOut = (v[2] - target) / Number(p.rout ?? 30);
        const iTrig = (v[3] - v[1]) / 2e6;
        const iThresh = (v[4] - v[1]) / 2e6;
        const iDis = high ? (v[5] - v[1]) / 1e8 : (v[5] - v[1]) / Number(p.disR ?? 12);
        const iq = supply > 2 ? 0.004 : supply / 20000;
        const iVcc = iq + Math.max(0, -iOut);
        return [iVcc, -(iVcc + iOut + iTrig + iThresh + iDis), iOut, iTrig, iThresh, iDis];
      }
      case 'logic': {
        // pins: a, b, out, vcc, gnd (NOT/BUF use a only, b tied off).
        const gate = String(p.gate ?? 'AND');
        const vth = (v[3] + v[4]) / 2;
        const span = Math.max(0.05, (v[3] - v[4]) / 2);
        const soft = (x: number) => 0.5 + 0.5 * Math.tanh((x - vth) / 0.08);
        const a = soft(v[0]); const b = soft(v[1]);
        let y: number;
        switch (gate.toUpperCase()) {
          case 'OR': y = 1 - (1 - a) * (1 - b); break;
          case 'NAND': y = 1 - a * b; break;
          case 'NOR': y = (1 - a) * (1 - b); break;
          case 'XOR': y = a * (1 - b) + (1 - a) * b; break;
          case 'XNOR': y = a * b + (1 - a) * (1 - b); break;
          case 'NOT': y = 1 - a; break;
          case 'BUF': y = a; break;
          default: y = a * b; break; // AND
        }
        const target = v[4] + y * (v[3] - v[4]);
        void span;
        const iOut = (v[2] - target) / Number(p.rout ?? 50);
        const iA = (v[0] - v[4]) / 1e6;
        const iB = gate.toUpperCase() === 'NOT' || gate.toUpperCase() === 'BUF' ? 0 : (v[1] - v[4]) / 1e6;
        const iq = clamp((v[3] - v[4]) / 5, 0, 2) * 0.0002;
        return [iA, iB, iOut, iq + Math.max(0, -iOut), -(iq + Math.max(0, iOut)) - iA - iB];
      }
      case 'dff': {
        // pins: d, clk, q, qbar, vcc, gnd. Rising-edge, state-held.
        const q = (s.q ?? 0) > 0.5;
        const rout = Number(p.rout ?? 50);
        const iQ = (v[2] - (q ? v[4] : v[5])) / rout;
        const iQb = (v[3] - (q ? v[5] : v[4])) / rout;
        const iD = (v[0] - v[5]) / 1e6;
        const iClk = (v[1] - v[5]) / 1e6;
        const iq = clamp((v[4] - v[5]) / 5, 0, 2) * 0.0004;
        const iVcc = iq + Math.max(0, -iQ) + Math.max(0, -iQb);
        return [iD, iClk, iQ, iQb, iVcc, -(iVcc + iQ + iQb) - iD - iClk];
      }
      case 'mosfet': {
        // pins: drain, gate, source. Square-law, simplified: linear /
        // saturation regions, body diode, no gate charge (labelled).
        const channel = String(p.channel ?? 'n');
        const vth = Number(p.vth ?? 2.0);
        const k = Number(p.k ?? 0.35); // A/V^2
        const lambda = Number(p.lambda ?? 0.01);
        const iGate = (v[1] - v[2]) / 1e9;
        let iDrain: number;
        if (channel === 'p') {
          const vsg = v[2] - v[1]; const vsd = v[2] - v[0];
          const vov = vsg - Math.abs(vth);
          let isd = 0;
          if (vov > 0 && vsd > 0) {
            isd = vsd < vov
              ? k * (vov * vsd - (vsd * vsd) / 2)
              : (k / 2) * vov * vov * (1 + lambda * vsd);
          }
          if (vsd < -0.6) isd += diodeShockley(-vsd, 0.7, 1.6, 1.5); // body diode
          iDrain = -isd;
          return [iDrain, iGate, -(iDrain + iGate)];
        }
        const vgs = v[1] - v[2]; const vds = v[0] - v[2];
        const vov = vgs - vth;
        let id = 0;
        if (vov > 0 && vds > 0) {
          id = vds < vov
            ? k * (vov * vds - (vds * vds) / 2)
            : (k / 2) * vov * vov * (1 + lambda * vds);
        }
        if (vds < -0.6) id -= diodeShockley(-vds, 0.7, 1.6, 1.5); // body diode
        iDrain = id;
        return [iDrain, iGate, -(iDrain + iGate)];
      }
      case 'jfet': {
        // pins: drain, gate, source. N-channel, Idss / Vp square law.
        const idss = Number(p.idss ?? 0.008);
        const vp = Number(p.vp ?? -3.0);
        const vgs = v[1] - v[2]; const vds = v[0] - v[2];
        const ratio = clamp(1 - vgs / vp, 0, 1.5);
        const idSat = idss * ratio * ratio;
        const vdsat = Math.max(0.05, vgs - vp);
        let id = vds >= 0 ? idSat * Math.tanh(vds / vdsat) : idSat * Math.tanh(vds / vdsat);
        if (vgs > 0.55) id += 0; // gate diode handled on gate pin
        const iGate = vgs > 0.4 ? diodeShockley(vgs, 0.7, 1.6, 20) : (v[1] - v[2]) / 1e9;
        return [id, iGate, -(id + iGate)];
      }
      case 'transformer': {
        // pins: p1, p2, s1, s2. Ideal turns ratio n = Ns/Np (value)
        // + magnetizing inductance across the primary (labelled
        // simplified: no core saturation / hysteresis).
        const n = Math.max(0.01, c.value || Number(p.ratio ?? 1));
        const lm = Number(p.lm ?? 0.5);
        const rPrim = Number(p.rPrim ?? 2);
        const rSec = Number(p.rSec ?? 2);
        const vp = v[0] - v[1];
        const iMag = (vp + (lm / dt) * (s.iMag ?? 0)) / (lm / dt + rPrim);
        const rout = rSec + n * n * rPrim;
        const target = v[3] + n * vp;
        const iS1 = (v[2] - target) / rout;
        const iP = iMag + n * (-iS1);
        return [iP, -iP, iS1, -iS1];
      }
      case 'xtal-osc': {
        // pins: out, vcc, gnd. Crystal + sustaining amp as a labelled
        // simplified oscillator; frequency is bench-scaled (a real
        // MHz crystal cannot be resolved at bench timesteps).
        const freq = Math.max(0.01, c.value || Number(p.freqHz ?? 1000));
        const phase = (s.phase ?? 0) % 1;
        const square = p.waveform !== 'sine';
        const frac = square ? (phase < 0.5 ? 1 : 0) : 0.5 + 0.5 * Math.sin(2 * Math.PI * phase);
        const powered = v[1] - v[2] > 1.8;
        const target = powered ? v[2] + frac * (v[1] - v[2]) : v[2];
        const iOut = (v[0] - target) / Number(p.rout ?? 80);
        const iq = powered ? 0.003 : (v[1] - v[2]) / 200000;
        void freq;
        return [iOut, iq + Math.max(0, -iOut), -(iq + Math.max(0, -iOut)) - iOut];
      }
      case 'regulator': {
        // pins: in, gnd, out. Value = regulated volts. Dropout: the
        // output can never exceed Vin - dropout; current limit folds
        // the output down under overload. Simplified, labelled.
        const voutSet = Math.max(0, c.value || Number(p.vout ?? 5));
        const dropout = Number(p.dropout ?? 2.0);
        const limit = Number(p.limit ?? 1.0);
        const target = Math.max(v[1], Math.min(v[1] + voutSet, v[0] - dropout));
        const rout = Number(p.rout ?? 0.08);
        const deliveredRaw = (target - v[2]) / rout;
        const delivered = deliveredRaw <= limit
          ? deliveredRaw
          : limit + (deliveredRaw - limit) * 0.02;
        const iOut = -delivered;
        const iq = v[0] - v[1] > 1 ? Number(p.iq ?? 0.005) : 0;
        const iIn = Math.max(0, delivered) + iq;
        return [iIn, -(iIn + iOut), iOut];
      }
      case 'optocoupler': {
        // pins: led+, led-, collector, emitter. Ic = CTR * Iled with
        // soft saturation. Simplified, labelled.
        const iLed = diodeShockley(v[0] - v[1], Number(p.vf ?? 1.2), 1.8, 3);
        const ctr = Number(p.ctr ?? 1.0);
        const vce = v[2] - v[3];
        const ic = vce >= 0
          ? ctr * Math.max(0, iLed) * (1 - Math.exp(-vce / 0.2))
          : -ctr * Math.max(0, iLed) * 0.05;
        return [iLed, -iLed, ic, -ic];
      }
      case 'scr':
      case 'triac': {
        // scr pins: anode, cathode, gate. triac pins: mt2, mt1, gate.
        // Latching switch: gate trigger turns it on, it stays on
        // until main current falls below the holding current.
        const on = (s.on ?? 0) > 0.5;
        const vMain = v[0] - v[1];
        const ron = Number(p.ron ?? 1.5);
        const vDrop = Number(p.vDrop ?? 1.0);
        let iMain: number;
        if (on) {
          iMain = c.type === 'triac'
            ? (vMain - Math.sign(vMain) * Math.min(vDrop, Math.abs(vMain))) / ron
            : Math.max(0, (vMain - vDrop) / ron) + (vMain < 0 ? vMain / 1e7 : 0);
        } else {
          iMain = vMain / 1e7;
        }
        const vGate = v[2] - v[1];
        const iGate = vGate > 0.4 ? Math.max(0, (vGate - 0.7) / Number(p.gateR ?? 60)) : vGate / 1e8;
        return [iMain, -(iMain + iGate), iGate];
      }
      case 'thermistor': {
        // pins: a, b. Value = R25, beta + temperature in params.
        const r = thermistorResistance(
          Math.max(1, c.value || 10000), Number(p.beta ?? 3950), Number(p.tempC ?? 25));
        return two((v[0] - v[1]) / r);
      }
      case 'photodiode': {
        // pins: anode, cathode. Diode + photocurrent (reverse
        // current proportional to light). Simplified, labelled.
        const lux = Number(p.lux ?? 300);
        const iph = Number(p.iphPerLux ?? 3e-8) * Math.max(0, lux);
        const i = diodeShockley(v[0] - v[1], 0.55, 1.3, 2) - iph;
        return two(i);
      }
      case 'hall': {
        // pins: vcc, gnd, out. Ratiometric output: offset (default
        // half supply) + sensitivity * field, clamped to the rails.
        const supply = v[0] - v[1];
        const offset = p.offsetV !== undefined ? Number(p.offsetV) : supply / 2;
        const sens = Number(p.sensVperMt ?? 0.025);
        const field = Number(p.fieldMt ?? 0);
        const target = clamp(v[1] + offset + sens * field, v[1], v[0]);
        const iOut = (v[2] - target) / Number(p.rout ?? 100);
        const iq = supply > 2.4 ? 0.005 : supply / 200000;
        return [iq + Math.max(0, -iOut), -(iq + Math.max(0, -iOut)) - iOut, iOut];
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
    const pinCurrents: Record<string, number[]> = {};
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
      pinCurrents[c.id] = branchOf.has(c.id)
        ? c.pins.map((_, k) => (k === 0 ? i : k === 1 ? -i : 0))
        : this.pinCurrents(c, vs, dt);
      powers[c.id] = Math.abs((vs[0] - (vs[1] ?? 0)) * i);
      this.advanceState(c, vs, i, dt);
    }

    const events = this.checkBurning(voltages, currents, powers, dt);
    const states: Record<string, Record<string, number>> = {};
    for (const c of this.comps) states[c.id] = { ...(c.state ?? {}) };
    return { voltages, currents, pinCurrents, powers, states, events, supplyCurrent, shortCircuit, converged };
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
      case 'opamp':
        s.voutPrev = v[0];
        break;
      case 'comparator': {
        const mid = (v[3] + v[4]) / 2;
        s.outHigh = v[0] > mid ? 1 : 0;
        break;
      }
      case 'timer555': {
        const supply = v[0] - v[1];
        if (supply > 1) {
          if (v[3] - v[1] < supply / 3) s.outHigh = 1;
          else if (v[4] - v[1] > (2 * supply) / 3) s.outHigh = 0;
        }
        s.out = s.outHigh ?? 1;
        break;
      }
      case 'dff': {
        const vth = (v[4] + v[5]) / 2;
        const clk = v[1] > vth ? 1 : 0;
        if (clk === 1 && (s.prevClk ?? 0) === 0) s.q = v[0] > vth ? 1 : 0;
        s.prevClk = clk;
        break;
      }
      case 'transformer': {
        const lm = Number(p.lm ?? 0.5);
        const rPrim = Number(p.rPrim ?? 2);
        s.iMag = (v[0] - v[1] + (lm / dt) * (s.iMag ?? 0)) / (lm / dt + rPrim);
        break;
      }
      case 'xtal-osc': {
        const freq = Math.max(0.01, c.value || Number(p.freqHz ?? 1000));
        s.phase = ((s.phase ?? 0) + freq * dt) % 1;
        break;
      }
      case 'scr':
      case 'triac': {
        const igt = Number(p.igt ?? 0.005);
        const ihold = Number(p.ihold ?? 0.005);
        const vGate = v[2] - v[1];
        const iGate = vGate > 0.4 ? Math.max(0, (vGate - 0.7) / Number(p.gateR ?? 60)) : 0;
        const mainOk = c.type === 'triac' ? Math.abs(v[0] - v[1]) > 0.5 : v[0] - v[1] > 0.5;
        if ((s.on ?? 0) < 0.5 && iGate > igt && mainOk) s.on = 1;
        else if ((s.on ?? 0) > 0.5 && Math.abs(i) < ihold && iGate <= igt) s.on = 0;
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
    [0, [82, 100, 110]],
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
