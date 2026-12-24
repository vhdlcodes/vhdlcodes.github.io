/**
 * Maker window UI — bench canvas (breadboard + grid), palette, tactile
 * controls, sketch + serial, instruments, robot arena, wireless lab,
 * real-hardware bridge. Solver runs in a worker (main-thread fallback
 * is labelled). Animated visualization is our own style: voltage-
 * coloured wires, current-flow dots, glow/heat/charge from solver
 * state — never decoration.
 */
import { Circuit, voltageColor, rgbCss, currentDot, resistorBands, BAND_HEX, bounceClosed, probeReading, type Comp, type SolveResult } from './circuit';
import { Controller, BOARDS, boardPins, type BoardKind } from './controller';
import { FUNCTIONS, OBJECTS } from './sketch/library';
import { buildExamples, CATALOG, EXAMPLE_CATEGORIES, type Example, type UiComp } from './examples';
import { RobotArena } from './robot';
import {
  lcResonanceHz, wavelengthM, tankQ, generateRadio, demodulateAm, fftMagnitudesDb, peakBin,
  arrayFactor, beamPeakDeg, beamwidthDeg, elementPhases, simulateCsma, virtualBleDevices,
  bleAdvertisement, analyseProtocol, ber, fieldStrength, type Modulation,
} from './wireless';
import {
  detectCapabilities, Pairing, MockPeer, COMPANION_SKETCH, connectBle, connectSerial,
  startCamera, startMic, micLevel, edgeFrame, type BleSession, type SerialSession,
  type PairMode, type PairTransport,
} from './bridge';
import { ConsoleBus } from '../lab/console-bus';
import * as bb from './board';
import { Projects, pinCounts, readBench, type Bench } from './store';
import { pack, unpack } from '../share-code';
import { partThumbnail, boardLayout, boardSvg, BOARD_ART } from './art';
import {
  DIAL_SPECS, STANDARD_VALUES, SUPPLY_V_SPEC, SUPPLY_I_SPEC, ANTENNA_LEN_SPEC, CRYSTAL_FREQ_SPEC,
  ZENER_SPEC, DIODE_TYPES, diodeType, ivCurve, formatEng, parseEng, snapE,
  clampDial, valueToAngle, dialFromAngle, dialStep, WaveBuffer, autoscale,
  cursorDelta, WAVE_COLORS, type DialSpec,
} from './dials';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

interface State {
  mode: 'breadboard' | 'grid';
  board: BoardKind;
  comps: UiComp[];
  example: Example | null;
  running: boolean;
  paused: boolean;
  speed: number;
  selectedId: string | null;
  placingType: string | null;
  wireFromPin: string | null;
  result: SolveResult | null;
  simTime: number;
  probeNode: string;
  soundOn: boolean;
  clicksOn: boolean;
  volume: number;
  solverMode: string;
  robotDemo: boolean;
  burntIds: Set<string>;
  supplyV: number;
  supplyLimit: number;
}

const state: State = {
  mode: 'breadboard',
  board: 'uno',
  comps: [],
  example: null,
  running: false,
  paused: false,
  speed: 1,
  selectedId: null,
  placingType: null,
  wireFromPin: null,
  result: null,
  simTime: 0,
  probeNode: 'n1',
  soundOn: false,
  clicksOn: false,
  volume: 0.4,
  solverMode: 'worker',
  robotDemo: false,
  burntIds: new Set(),
  supplyV: 5,
  supplyLimit: 1.0,
};

const bus = new ConsoleBus();
const robot = new RobotArena();
let controller: Controller;
let worker: Worker | null = null;
let workerBusy = false;
let fallbackCircuit: Circuit | null = null;
let uid = 1000;

/* ---------------- solver plumbing ---------------- */

function solverComps(): Comp[] {
  const spec = BOARDS[state.board];
  const comps: Comp[] = state.comps.map((c) => ({
    id: c.id, type: c.type, pins: [...c.pins], value: c.value,
    label: c.label, color: c.color, params: { ...(c.params ?? {}) },
  }));
  comps.push({
    id: 'rail-supply', type: 'supply', pins: ['rail', 'gnd'], value: state.supplyV,
    label: `${state.supplyV} V rail`, params: { limit: state.supplyLimit, rs: 0.15 },
  });
  for (const pin of boardPins(spec)) {
    comps.push({
      id: `pincomp:${pin}`, type: 'pin', pins: [`pin:${pin}`, 'gnd'], value: 0,
      label: pin, params: controller ? controller.pinElectrical(pin) : { mode: 'input', vcc: spec.vcc },
    });
  }
  return comps;
}

function loadSolver(): void {
  state.result = null;
  state.simTime = 0;
  state.burntIds.clear();
  const comps = solverComps();
  if (worker) {
    worker.postMessage({ type: 'load', comps });
  } else {
    fallbackCircuit = new Circuit(comps);
  }
  refreshProbeOptions();
}

function solverUpdate(id: string, patch: Partial<Comp>): void {
  if (worker) worker.postMessage({ type: 'update', id, patch });
  else fallbackCircuit?.update(id, patch);
}

function initWorker(): void {
  try {
    worker = new Worker(new URL('./circuit-worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent) => {
      if (e.data.type === 'result') {
        workerBusy = false;
        acceptResult(e.data.result as SolveResult, e.data.simTime as number);
        takeTurn();
      }
    };
    worker.onerror = () => {
      worker = null;
      state.solverMode = 'main thread (worker unavailable)';
      loadSolver();
    };
    state.solverMode = 'worker';
  } catch {
    worker = null;
    state.solverMode = 'main thread (worker unavailable)';
  }
}

function acceptResult(result: SolveResult, simTime: number): void {
  state.result = result;
  if (posted?.to === controller) controller.settled(posted.revision);
  state.simTime = simTime;
  sampleWave(simTime);
  for (const ev of result.events) {
    state.burntIds.add(ev.compId);
    const log = $('burn-log');
    log.innerHTML = `🔥 <span class="bad">${escapeHtml(ev.message)}</span> ` +
      `<button type="button" class="chip-btn" data-repair="${ev.compId}">Repair / Replace</button>`;
    log.querySelector('[data-repair]')?.addEventListener('click', () => repairComp(ev.compId));
    spawnSmoke(ev.compId);
  }
  if (result.shortCircuit) {
    $('m-supply').className = 'v red';
  }
}

function repairComp(id: string): void {
  state.burntIds.delete(id);
  if (worker) worker.postMessage({ type: 'repair', id });
  else fallbackCircuit?.repair(id);
  $('burn-log').textContent = 'Repaired. Fresh part, same lesson — change the circuit before it smokes again.';
  renderInspector();
}

/** Which pin changes the solver has been told about. */
let posted: { to: Controller; revision: number } | null = null;
/** Sketch time the circuit has yet to be solved for, and real time neither has used, in seconds. */
let owed = 0, waiting = 0;

function stepSolver(simDt: number): void {
  owed += simDt;
  const stepDt = 0.0005;
  if (worker && workerBusy) return;
  const steps = Math.floor(owed / stepDt + 1e-6);
  if (steps < 1) return;
  owed = worker || fallbackCircuit ? Math.max(0, owed - steps * stepDt) : 0;
  posted = { to: controller, revision: controller.revision };
  const spec = BOARDS[state.board];
  const pinParams: Record<string, Record<string, number | string | boolean>> = {};
  for (const pin of boardPins(spec)) {
    pinParams[`pincomp:${pin}`] = controller.pinElectrical(pin);
  }
  const externals: Record<string, { params?: Record<string, number | string | boolean>; state?: Record<string, number> }> = {};
  // Robot sensors + mic signal feed the solver.
  const sensors = robot.lineSensors();
  for (const c of state.comps) {
    if (c.type === 'sensor' && c.label.includes('IR line sensor L')) externals[c.id] = { params: { outV: sensors.left ? spec.vcc : 0 } };
    if (c.type === 'sensor' && c.label.includes('IR line sensor R')) externals[c.id] = { params: { outV: sensors.right ? spec.vcc : 0 } };
    if (c.type === 'sensor' && c.label.includes('ultrasonic')) externals[c.id] = { params: { outV: robot.ultrasonicCm() * 0.02 } };
    if (c.type === 'mic') {
      const freq = Number(c.params?.freq ?? 440);
      const amp = Number(c.params?.signalV ?? 0.01);
      externals[c.id] = { params: { signalV: amp * Math.sin(2 * Math.PI * freq * state.simTime) } };
    }
    if (c.type === 'servo' && servoTargets.has(c.id)) {
      externals[c.id] = { state: { target: servoTargets.get(c.id)! } };
    }
  }
  if (worker) {
    workerBusy = true;
    worker.postMessage({ type: 'step', dt: stepDt, steps, pinParams, externals });
  } else if (fallbackCircuit) {
    for (const [id, params] of Object.entries(pinParams)) fallbackCircuit.update(id, { params });
    for (const [id, ext] of Object.entries(externals)) fallbackCircuit.update(id, ext);
    let result = fallbackCircuit.step(stepDt);
    const events = [...result.events];
    for (let k = 1; k < steps; k++) {
      result = fallbackCircuit.step(stepDt);
      events.push(...result.events);
    }
    result.events = events;
    acceptResult(result, fallbackCircuit.time);
  }
}

const servoTargets = new Map<string, number>();

/* ---------------- controller ---------------- */

function makeController(): Controller {
  return new Controller(state.board, {
    serial: (text) => bus.write(text),
    pinVoltage: (pin) => state.result?.voltages[`pin:${pin}`] ?? 0,
    servo: (pin, angle) => {
      for (const c of state.comps) {
        if (c.type === 'servo' && c.pins[2] === `pin:${pin}`) servoTargets.set(c.id, angle);
      }
    },
    tone: () => undefined,
  });
}

/* ---------------- examples / palette ---------------- */

const PALETTE: { group: string; items: { type: string; name: string; value: number; color: string; pins: string[]; params?: Record<string, number | string | boolean> }[] }[] = [
  {
    group: 'Basics',
    items: [
      { type: 'resistor', name: 'Resistor 220 Ω', value: 220, color: '#d9b380', pins: ['a', 'b'] },
      { type: 'led', name: 'LED', value: 0, color: '#ff4444', pins: ['a', 'b'], params: { vf: 2.0 } },
      { type: 'diode', name: 'Diode', value: 0, color: '#334155', pins: ['a', 'b'], params: { vf: 0.7 } },
      { type: 'capacitor', name: 'Capacitor 100 µF', value: 100e-6, color: '#2563eb', pins: ['a', 'b'], params: { rating: 16, electrolytic: true } },
      { type: 'inductor', name: 'Inductor 10 mH', value: 0.01, color: '#b45309', pins: ['a', 'b'] },
      { type: 'wire', name: 'Jumper wire', value: 0.05, color: '#f59e0b', pins: ['a', 'b'] },
      { type: 'battery', name: 'Battery 9 V', value: 9, color: '#16a34a', pins: ['a', 'b'], params: { limit: 1.5 } },
    ],
  },
  {
    group: 'Controls',
    items: [
      { type: 'button', name: 'Push button', value: 0, color: '#f59e0b', pins: ['a', 'b'], params: { momentary: true } },
      { type: 'switch', name: 'Latching toggle', value: 0, color: '#2dd4bf', pins: ['a', 'b'], params: { kind: 'toggle' } },
      { type: 'switch', name: 'Slide switch', value: 0, color: '#38bdf8', pins: ['a', 'b'], params: { kind: 'slide' } },
      { type: 'pot', name: 'Potentiometer 10 kΩ', value: 10000, color: '#a78bfa', pins: ['a', 'b', 'c'], params: { position: 0.5 } },
      { type: 'encoder', name: 'Rotary encoder', value: 0, color: '#94a3b8', pins: ['a', 'b', 'c'], params: { a: 1, b: 1 } },
      { type: 'ldr', name: 'Photoresistor', value: 0, color: '#f5d90a', pins: ['a', 'b'], params: { lux: 300 } },
    ],
  },
  {
    group: 'Active / motion / audio',
    items: [
      { type: 'npn', name: 'NPN transistor', value: 0, color: '#1f2937', pins: ['c', 'b', 'e'], params: { beta: 180 } },
      { type: 'relay', name: 'Relay', value: 0, color: '#2563eb', pins: ['a', 'b', 'c', 'd', 'e'], params: { coilR: 70 } },
      { type: 'motor', name: 'DC motor', value: 0, color: '#64748b', pins: ['a', 'b'], params: { rw: 6 } },
      { type: 'servo', name: 'Servo', value: 0, color: '#0ea5e9', pins: ['a', 'b', 'c'] },
      { type: 'buzzer-active', name: 'Active buzzer', value: 0, color: '#111827', pins: ['a', 'b'] },
      { type: 'buzzer-passive', name: 'Passive piezo', value: 0, color: '#374151', pins: ['a', 'b'] },
      { type: 'speaker', name: 'Speaker 8 Ω', value: 8, color: '#78350f', pins: ['a', 'b'], params: { rating: 0.5 } },
      { type: 'sevenseg', name: '7-segment', value: 0, color: '#7f1d1d', pins: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] },
      { type: 'stepper', name: 'Stepper motor', value: 0.01, color: '#64748b', pins: ['a', 'b'], params: { rw: 8 } },
      { type: 'hbridge', name: 'H-bridge driver', value: 0, color: '#7c3aed', pins: ['a', 'b'], params: { dir: 1, duty: 0.8, vcc: 6 } },
      { type: 'mic', name: 'Microphone', value: 0, color: '#9ca3af', pins: ['a', 'b'], params: { signalV: 0.01, freq: 440 } },
      { type: 'sensor', name: 'Ultrasonic sensor', value: 0, color: '#2dd4bf', pins: ['a', 'b', 'c'], params: { outV: 0.5 } },
    ],
  },
  {
    group: 'Analog',
    items: [
      { type: 'opamp', name: 'Op-amp', value: 0, color: '#2dd4bf', pins: ['out', 'plus', 'minus', 'vcc', 'vee'], params: { gain: 2000, slewVus: 0.5, gbwMHz: 1 } },
      { type: 'comparator', name: 'Comparator (hysteresis)', value: 0, color: '#2dd4bf', pins: ['out', 'plus', 'minus', 'vcc', 'vee'], params: { hysteresis: 0.05 } },
      { type: 'timer555', name: '555 timer', value: 0, color: '#f59e0b', pins: ['vcc', 'gnd', 'out', 'trig', 'thresh', 'dis'] },
      { type: 'regulator', name: 'Regulator 5 V (7805-class)', value: 5, color: '#f59e0b', pins: ['in', 'gnd', 'out'], params: { dropout: 2.0, limit: 1.0 } },
      { type: 'regulator', name: 'Regulator 3.3 V (AMS1117-class)', value: 3.3, color: '#f59e0b', pins: ['in', 'gnd', 'out'], params: { dropout: 1.1, limit: 0.8 } },
      { type: 'zener', name: 'Zener reference 5.1 V', value: 5.1, color: '#f59e0b', pins: ['a', 'b'] },
      { type: 'transformer', name: 'Transformer 2:1', value: 2, color: '#e08a3c', pins: ['p1', 'p2', 's1', 's2'], params: { lm: 0.5 } },
      { type: 'xtal-osc', name: 'Crystal oscillator (scaled)', value: 1000, color: '#c8d6de', pins: ['out', 'vcc', 'gnd'] },
    ],
  },
  {
    group: 'Logic',
    items: [
      { type: 'logic', name: 'AND gate', value: 0, color: '#38bdf8', pins: ['a', 'b', 'out', 'vcc', 'gnd'], params: { gate: 'AND' } },
      { type: 'logic', name: 'OR gate', value: 0, color: '#38bdf8', pins: ['a', 'b', 'out', 'vcc', 'gnd'], params: { gate: 'OR' } },
      { type: 'logic', name: 'NOT gate', value: 0, color: '#38bdf8', pins: ['a', 'b', 'out', 'vcc', 'gnd'], params: { gate: 'NOT' } },
      { type: 'logic', name: 'NAND gate', value: 0, color: '#38bdf8', pins: ['a', 'b', 'out', 'vcc', 'gnd'], params: { gate: 'NAND' } },
      { type: 'logic', name: 'NOR gate', value: 0, color: '#38bdf8', pins: ['a', 'b', 'out', 'vcc', 'gnd'], params: { gate: 'NOR' } },
      { type: 'logic', name: 'XOR gate', value: 0, color: '#38bdf8', pins: ['a', 'b', 'out', 'vcc', 'gnd'], params: { gate: 'XOR' } },
      { type: 'dff', name: 'D flip-flop', value: 0, color: '#a78bfa', pins: ['d', 'clk', 'q', 'qb', 'vcc', 'gnd'] },
    ],
  },
  {
    group: 'Semiconductors',
    items: [
      { type: 'mosfet', name: 'MOSFET N-channel', value: 0, color: '#34d399', pins: ['d', 'g', 's'], params: { channel: 'n', vth: 2.0 } },
      { type: 'mosfet', name: 'MOSFET P-channel', value: 0, color: '#34d399', pins: ['d', 'g', 's'], params: { channel: 'p', vth: -2.0 } },
      { type: 'jfet', name: 'JFET N-channel', value: 0, color: '#34d399', pins: ['d', 'g', 's'], params: { idss: 0.008, vp: -3 } },
      { type: 'optocoupler', name: 'Optocoupler', value: 0, color: '#f472b6', pins: ['led+', 'led-', 'c', 'e'], params: { ctr: 1.0 } },
      { type: 'scr', name: 'SCR thyristor', value: 0, color: '#fb923c', pins: ['a', 'k', 'g'] },
      { type: 'triac', name: 'Triac', value: 0, color: '#fb923c', pins: ['mt2', 'mt1', 'g'] },
    ],
  },
  {
    group: 'Sensors',
    items: [
      { type: 'thermistor', name: 'Thermistor NTC 10 kΩ', value: 10000, color: '#2dd4bf', pins: ['a', 'b'], params: { beta: 3950, tempC: 25 } },
      { type: 'photodiode', name: 'Photodiode', value: 0, color: '#38bdf8', pins: ['a', 'k'], params: { lux: 300 } },
      { type: 'hall', name: 'Hall sensor', value: 0, color: '#a3e635', pins: ['vcc', 'gnd', 'out'], params: { fieldMt: 0 } },
    ],
  },
  {
    group: 'Wireless / RF',
    items: [
      { type: 'antenna', name: 'Whip antenna', value: 0, color: '#38bdf8', pins: ['a', 'b'], params: { radiationR: 50, kind: 'whip' } },
      { type: 'antenna', name: 'Dipole antenna', value: 0, color: '#38bdf8', pins: ['a', 'b'], params: { radiationR: 73, kind: 'dipole' } },
      { type: 'antenna', name: 'Patch antenna', value: 0, color: '#38bdf8', pins: ['a', 'b'], params: { radiationR: 50, kind: 'patch' } },
      { type: 'array-element', name: 'Array element', value: 0, color: '#2dd4bf', pins: ['a', 'b'], params: { radiationR: 50, phaseDeg: 0 } },
      { type: 'crystal', name: 'Crystal 16 MHz', value: 12e-15, color: '#c8d6de', pins: ['a', 'b'], params: { esr: 40 } },
      { type: 'rf-module', name: 'RF module', value: 0, color: '#f59e0b', pins: ['a', 'b', 'c'], params: { drawA: 0.02 } },
      { type: 'wifi-module', name: 'Wi-Fi module', value: 0, color: '#38bdf8', pins: ['a', 'b', 'c'], params: { drawA: 0.16 } },
      { type: 'ble-module', name: 'BLE module', value: 0, color: '#a78bfa', pins: ['a', 'b', 'c'], params: { drawA: 0.035 } },
      { type: 'inductor', name: 'Tank coil 100 nH', value: 100e-9, color: '#b45309', pins: ['a', 'b'], params: { rw: 0.5 } },
      { type: 'capacitor', name: 'Tank cap 25 pF', value: 25e-12, color: '#2563eb', pins: ['a', 'b'], params: { rating: 50 } },
    ],
  },
];

let paletteQuery = '';
function renderPalette(): void {
  const pal = $('palette');
  pal.innerHTML = '';
  const q = paletteQuery.trim().toLowerCase();
  let shown = 0;
  for (const group of PALETTE) {
    const items = group.items.filter((i) => !q || i.name.toLowerCase().includes(q) || i.type.includes(q) || group.group.toLowerCase().includes(q));
    if (!items.length) continue;
    const h = document.createElement('h3');
    h.textContent = group.group;
    pal.append(h);
    const grid = document.createElement('div');
    grid.className = 'pal-grid';
    for (const item of items) {
      shown++;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pal-card';
      btn.setAttribute('aria-pressed', String(state.placingType === item.name));
      btn.title = `Place ${item.name} on the ${state.mode}`;
      btn.innerHTML = `<span class="pal-thumb">${partThumbnail(item.type, item.params ?? {}, item.color)}</span><span class="pal-name">${escapeHtml(item.name)}</span>`;
      btn.addEventListener('click', () => {
        state.placingType = state.placingType === item.name ? null : item.name;
        renderPalette();
        if (state.placingType && innerWidth < 1000) $('bench-scroll').scrollIntoView({ block: 'center' });
      });
      btn.dataset.place = item.name;
      grid.append(btn);
    }
    pal.append(grid);
  }
  if (!shown) pal.innerHTML = '<p class="note">No parts match that search.</p>';
  const note = document.createElement('p');
  note.className = 'note';
  note.textContent = 'Click a part, then click the board to plug it in.';
  pal.append(note);
}

function paletteItem(name: string) {
  for (const g of PALETTE) for (const i of g.items) if (i.name === name) return i;
  return null;
}

/* ---------------- projects: examples, saved benches and shared links ---------------- */

const examplesById = new Map(buildExamples().map((e) => [e.id, e]));
const counts = pinCounts([...[...examplesById.values()].flatMap((e) => e.comps), ...PALETTE.flatMap((g) => g.items)]);
const projects = new Projects(counts);
/** The saved project on the bench, or null while it is an untouched example or link. */
let slot: string | null = null;
let benchName = '';
/** The bench as opened, and as last saved, to see when it has changed. */
let opened = '', kept = '';

const codeEditor = () => $('code-editor') as HTMLTextAreaElement;
function currentBench(): Bench {
  return { v: 1, name: benchName, board: state.board, mode: state.mode, supplyV: state.supplyV, supplyLimit: state.supplyLimit, code: codeEditor().value, comps: state.comps, ...(state.example ? { from: state.example.id } : {}) };
}
/** Playing with a switch, dial or sensor does not make an example yours. Changing the circuit or the sketch does. */
const PLAY = new Set(['closed', 'position', 'lux', 'tempC', 'count', 'a', 'b']);
const work = (): string => JSON.stringify(currentBench(), (k, v) => (PLAY.has(k) ? undefined : v));

function keepBench(): void {
  if (dragComp) return;
  if (!slot) {
    if (work() === opened) return;
    slot = `b${Date.now().toString(36)}`;
    if (location.hash || location.search) history.replaceState(null, '', location.pathname); // a reload opens this copy, not the original
  }
  const now = JSON.stringify(currentBench()); if (now === kept) return;
  const ok = projects.save(slot, currentBench()); if (kept === '' || !ok) showTitle(ok); kept = now;
}
function showTitle(saved = true): void {
  $('example-current').textContent = benchName;
  $('example-current-meta').textContent = !slot ? `${EXAMPLE_CATEGORIES.find((c) => c.id === state.example?.category)?.label ?? 'New'} · ${BOARDS[state.board].vcc} V`
    : saved ? 'Saved in this browser' : 'Not saved: this browser is out of room. Use Share to keep a copy.';
  document.title = `${benchName} · Maker bench | vhdlcodes`;
}

function openBench(b: Bench, id: string | null): void {
  if (state.running) showRunning(false);
  const ex = b.from ? examplesById.get(b.from) ?? null : null;
  slot = id; benchName = b.name;
  state.example = ex;
  state.board = b.board;
  state.comps = b.comps.map((c) => ({ ...c, pins: [...c.pins], params: { ...(c.params ?? {}) } }));
  uid = Math.max(uid, ...state.comps.map((c) => Number(/-(\d{1,9})$/.exec(c.id)?.[1] ?? 0)));
  state.selectedId = null; selectedLink = null; wireDrag = null; benchUndo.length = 0; state.burntIds.clear();
  setMode(b.mode);
  controller.stop();
  controller = makeController();
  scrollToCircuit();
  codeEditor().value = b.code;
  highlightCode();
  showNotes([]);
  $('teach').textContent = ex?.teach ?? 'An empty bench. Pick parts from the Parts tab, wire them up, write a sketch and press Run.';
  document.querySelectorAll('.ex-item').forEach((el) => {
    const on = (el as HTMLElement).dataset.example === (id ?? ex?.id);
    el.setAttribute('aria-current', on ? 'true' : 'false');
    el.classList.toggle('current', on);
  });
  // Progressive disclosure: only the panel this example actually uses opens.
  if (ex?.robot) expandPanel('robot');
  if (ex?.wireless) expandPanel('wireless');
  state.supplyV = b.supplyV; state.supplyLimit = b.supplyLimit;
  syncBoardButtons();
  renderBoardArt();
  renderControlStrip();
  renderSupplyDials();
  loadSolver();
  restoreWaveSelection();
  renderInspector();
  bus.clear();
  bus.write(`[${b.name}: press Run]\n`);
  if (ex?.wireless) switchWirelessTab(ex.wireless);
  robot.reset();
  opened = work(); kept = id ? JSON.stringify(currentBench()) : '';
  showTitle();
}
/** Leave the bench as it is now, then open something else. */
function leaveFor(b: Bench, id: string | null): void { keepBench(); projects.open(id); openBench(b, id); }
function exampleBench(ex: Example): Bench {
  return { v: 1, name: ex.title, board: ex.board, mode: ex.mode ?? 'breadboard', supplyV: BOARDS[ex.board].vcc, supplyLimit: 1, code: ex.code, comps: ex.comps, from: ex.id };
}
const loadExample = (ex: Example): void => leaveFor(exampleBench(ex), null);
function newBench(): void {
  leaveFor({ v: 1, name: 'New bench', board: state.board, mode: 'breadboard', supplyV: BOARDS[state.board].vcc, supplyLimit: 1, comps: [], code: 'void setup() {\n  \n}\n\nvoid loop() {\n  \n}\n' }, null);
}
async function shareBench(): Promise<void> {
  const btn = $('share-btn'), url = `${location.origin}${location.pathname}#p=${await pack(currentBench())}`;
  try { await navigator.clipboard.writeText(url); btn.textContent = 'Link copied'; setTimeout(() => { btn.textContent = 'Share'; }, 2200); } catch { prompt('Copy this link. The whole project is inside it.', url); }
}
async function openShared(code: string): Promise<void> {
  const b = readBench(await unpack(code), counts);
  if (!b) { bus.write('[that link does not hold a project this page can read]\n'); return; }
  leaveFor(b, null);
  bus.write('[opened from a link. Change anything: your copy is saved in this browser]\n');
}
function renderProjects(list: HTMLElement, q: string): number {
  const mine = projects.list().filter((s) => !q || s.bench.name.toLowerCase().includes(q)).filter((s) => exFilterBoard === 'all' || s.bench.board === exFilterBoard);
  if (!mine.length) return 0;
  const section = document.createElement('section'); section.className = 'ex-section'; section.setAttribute('aria-label', 'My projects');
  section.innerHTML = `<h3>My projects <span class="ex-section-count">${mine.length}</span></h3><p class="ex-section-blurb">Kept in this browser only. Share one to move it.</p>`;
  for (const s of mine) {
    const row = document.createElement('div'); row.className = 'ex-own';
    const open = document.createElement('button'); open.type = 'button'; open.className = `ex-item${s.id === slot ? ' current' : ''}`; open.dataset.example = s.id; open.setAttribute('aria-current', String(s.id === slot));
    open.innerHTML = `<span class="ex-item-title">${escapeHtml(s.bench.name)}</span><span class="ex-item-meta">${BOARD_ART[s.bench.board].short} · ${new Date(s.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}</span>`;
    open.addEventListener('click', () => { if (s.id !== slot) leaveFor(s.bench, s.id); closeExampleMenu(true); });
    const tool = (label: string, run: () => void) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'ex-tool'; b.textContent = label; b.setAttribute('aria-label', `${label} ${s.bench.name}`); b.addEventListener('click', run); return b; };
    row.append(open, tool('Rename', () => {
      const input = document.createElement('input'); input.value = s.bench.name; input.maxLength = 60; input.setAttribute('aria-label', 'Project name'); row.replaceChildren(input); input.select();
      let done = false; const finish = (keep: boolean) => {
        if (done) return; done = true; const name = input.value.replace(/[<>"`]/g, '').trim();
        if (keep && name) { if (s.id === slot) { benchName = name; kept = ''; keepBench(); showTitle(); } else { const now = projects.last(); projects.save(s.id, { ...s.bench, name }); projects.open(now?.id ?? null); } }
        renderExampleList();
      };
      input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); }); input.addEventListener('blur', () => finish(true));
    }), tool('Delete', () => {
      if (!confirm(`Delete “${s.bench.name}”? This cannot be undone.`)) return;
      projects.remove(s.id); if (s.id === slot) openBench(exampleBench(state.example ?? [...examplesById.values()][0]), null); renderExampleList();
    }));
    section.append(row);
  }
  list.append(section); return mine.length;
}

/* ---------------- examples mega-menu (build22) ----------------
   Replaces the old card wall: one button in the bench toolbar showing
   the current example; the menu groups every example into labelled
   sections with search, board/voltage filter chips and difficulty
   dots. Keyboard: arrows move, Enter loads, Esc closes. On small
   screens the menu becomes a bottom sheet (see maker.css). */

let exFilterBoard: string = 'all';
let exQuery = '';

function difficultyDots(d: number): string {
  return `<span class="ex-dots" role="img" aria-label="difficulty ${d} of 3" title="difficulty ${d} of 3">${'●'.repeat(d)}${'○'.repeat(3 - d)}</span>`;
}

function renderExampleList(): void {
  const list = $('example-list');
  const examples = buildExamples();
  const q = exQuery.trim().toLowerCase();
  const match = (ex: Example) =>
    (exFilterBoard === 'all' || ex.board === exFilterBoard) &&
    (!q || ex.title.toLowerCase().includes(q) || ex.id.includes(q) ||
      (EXAMPLE_CATEGORIES.find((c) => c.id === ex.category)?.label.toLowerCase().includes(q) ?? false) ||
      BOARD_ART[ex.board].short.toLowerCase().includes(q));
  let shown = 0;
  list.innerHTML = '';
  const own = renderProjects(list, q);
  for (const cat of EXAMPLE_CATEGORIES) {
    const items = examples.filter((ex) => ex.category === cat.id && match(ex));
    if (!items.length) continue;
    shown += items.length;
    const section = document.createElement('section');
    section.className = 'ex-section';
    section.setAttribute('aria-label', cat.label);
    section.innerHTML = `<h3>${escapeHtml(cat.label)} <span class="ex-section-count">${items.length}</span></h3>
      <p class="ex-section-blurb">${escapeHtml(cat.blurb)}</p>`;
    for (const ex of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ex-item' + (!slot && state.example?.id === ex.id ? ' current' : '');
      btn.dataset.example = ex.id;
      btn.setAttribute('aria-current', String(!slot && state.example?.id === ex.id));
      btn.innerHTML = `<span class="ex-item-title">${escapeHtml(ex.title)}</span>
        <span class="ex-item-meta">${BOARD_ART[ex.board].short} · ${BOARDS[ex.board].vcc} V${ex.robot ? ' · robot arena' : ''}${ex.wireless ? ' · wireless panel' : ''} ${difficultyDots(ex.difficulty)}</span>`;
      btn.addEventListener('click', () => { loadExample(ex); closeExampleMenu(true); });
      section.append(btn);
    }
    list.append(section);
  }
  if (!shown && !own) {
    list.innerHTML = '<p class="ex-empty">No examples match. Clear the search or pick “All boards”.</p>';
  }
  $('example-count').textContent = shown === examples.length
    ? `${examples.length} examples · ${EXAMPLE_CATEGORIES.length} sections`
    : `${shown} of ${examples.length} examples`;
}

function exMenuOpen(): boolean { return !$('example-menu').hidden; }

function openExampleMenu(): void {
  $('example-menu').hidden = false;
  $('example-backdrop').hidden = false;
  $('example-menu-btn').setAttribute('aria-expanded', 'true');
  renderExampleList();
  ($('example-search') as HTMLInputElement).focus({ preventScroll: true });
}

function closeExampleMenu(refocus = false): void {
  if (!exMenuOpen()) return;
  $('example-menu').hidden = true;
  $('example-backdrop').hidden = true;
  $('example-menu-btn').setAttribute('aria-expanded', 'false');
  if (refocus) $('example-menu-btn').focus({ preventScroll: true });
}

function renderExamples(): void {
  const chips = $('example-chips');
  const chipDefs: [string, string][] = [
    ['all', 'All boards'],
    ['uno', `Uno-class · ${BOARDS.uno.vcc} V`],
    ['esp32', `ESP32 · ${BOARDS.esp32.vcc} V`],
    ['giga', `Giga R1-class · ${BOARDS.giga.vcc} V`],
  ];
  chips.innerHTML = '';
  for (const [value, label] of chipDefs) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'ex-chip';
    chip.textContent = label;
    chip.setAttribute('aria-pressed', String(exFilterBoard === value));
    chip.addEventListener('click', () => {
      exFilterBoard = value;
      chips.querySelectorAll('.ex-chip').forEach((c) =>
        c.setAttribute('aria-pressed', String(c === chip)));
      renderExampleList();
    });
    chips.append(chip);
  }
  $('example-menu-btn').addEventListener('click', () =>
    exMenuOpen() ? closeExampleMenu(true) : openExampleMenu());
  $('example-backdrop').addEventListener('click', () => closeExampleMenu(true));
  $('example-search').addEventListener('input', () => {
    exQuery = ($('example-search') as HTMLInputElement).value;
    renderExampleList();
  });
  $('example-menu').addEventListener('keydown', (e) => {
    const items = [...document.querySelectorAll<HTMLElement>('.ex-item')];
    const idx = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape') { e.preventDefault(); closeExampleMenu(true); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); (items[idx + 1] ?? items[0])?.focus(); }
    else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (idx <= 0) $('example-search').focus(); else items[idx - 1]?.focus();
    } else if (e.key === 'Home' && idx >= 0) { e.preventDefault(); items[0]?.focus(); }
    else if (e.key === 'End' && idx >= 0) { e.preventDefault(); items[items.length - 1]?.focus(); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && exMenuOpen()) closeExampleMenu(true);
  });
  renderExampleList();
}

/* ---------------- board art / pins ---------------- */

function renderBoardSelector(): void {
  const host = $('board-selector');
  host.innerHTML = '';
  (Object.keys(BOARD_ART) as BoardKind[]).forEach((kind) => {
    const a = BOARD_ART[kind];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'board-card';
    btn.dataset.board = kind;
    btn.setAttribute('aria-pressed', String(state.board === kind));
    btn.title = `${a.form} · ${a.radio} · ${a.chip}`;
    btn.dataset.info = `${a.short}: ${a.form}, ${a.radio}. ${a.chip}. ` +
      'Swapping the board changes the pin voltages and which pins exist — ' +
      'watch the legend under the canvas and the board picture below. ' +
      'A 3.3 V board lights the same LED dimmer than a 5 V board.';
    btn.textContent = a.short;
    btn.addEventListener('click', () => setBoard(kind));
    host.append(btn);
  });
}

function syncBoardButtons(): void {
  document.querySelectorAll<HTMLElement>('.board-card').forEach((el) => {
    el.setAttribute('aria-pressed', String(el.dataset.board === state.board));
  });
  $('legend-max').textContent = `${BOARDS[state.board].vcc} V`;
}

function renderBoardArt(): void {
  const spec = BOARDS[state.board];
  $('board-stage').innerHTML = boardSvg(state.board);
  placeStage();
  $('board-name').textContent = spec.name;
  $('board-notes').textContent = spec.notes;
  document.querySelectorAll<SVGGElement>('.hdr-pin').forEach((g) => {
    const pin = g.dataset.pin!;
    const pick = () => {
      state.wireFromPin = state.wireFromPin === pin ? null : pin;
      refreshPinArt();
      bus.write(state.wireFromPin ? `[wire] ${pin} selected — click a breadboard node\n` : '[wire] cancelled\n');
    };
    g.addEventListener('click', pick);
    g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
  });
  const reset = document.getElementById('board-reset');
  const doReset = () => {
    controller.stop();
    controller = makeController();
    loadSolver();
    bus.write('[board] reset — press Run\n');
    refreshPinArt();
  };
  reset?.addEventListener('click', doReset);
  reset?.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); doReset(); } });
  refreshPinArt();
}

function refreshPinArt(): void {
  if (!controller) return;
  document.querySelectorAll<SVGGElement>('.hdr-pin').forEach((g) => {
    const pin = g.dataset.pin!;
    const st = controller.pins.get(pin);
    const glow = g.querySelector('.hdr-glow') as SVGCircleElement | null;
    const high = !!st && st.mode === 'output' && (st.average ?? st.level) > 0.02;
    const pwm = !!st && (st.mode === 'pwm' || st.mode === 'dac') && st.duty > 0.02;
    if (glow) {
      glow.setAttribute('fill', high ? '#fbbf24' : pwm ? '#38bdf8' : '#243140');
      glow.setAttribute('r', high || pwm ? '4.6' : '3');
    }
    g.classList.toggle('selected', state.wireFromPin === pin);
  });
  const power = document.getElementById('board-power-led');
  if (power) power.setAttribute('fill', state.running ? '#34d399' : '#1d3a2e');
  const user = document.getElementById('board-user-led');
  if (user) {
    const builtin = state.board === 'esp32' ? 'GPIO2' : state.board === 'pico' ? 'GP25' : 'D13';
    const st = controller.pins.get(builtin);
    user.setAttribute('fill', st && st.mode === 'output' && st.level === 1 ? '#fbbf24' : '#3a2c14');
  }
}

/* ---------------- canvas rendering ---------------- */

const UNIT = 30;
const OX = 150;
const OY = 64;
function px(x: number): number { return OX + x * UNIT; }
function py(y: number): number { return OY + y * UNIT; }
/** Size of the bench picture in its own units, whatever the screen. */
const viewH = (): number => (state.mode === 'breadboard' ? bb.VIEW.h : 600);
const VIEW_W = bb.VIEW.w;

/* The controller sits below the breadboard, its digital pins facing it. */
const STAGE_Y = 352, STAGE_S = 0.9;
function stageRect(): { x: number; y: number; w: number; h: number } {
  const { w, h } = boardLayout(state.board);
  return { x: (VIEW_W - w * STAGE_S) / 2, y: STAGE_Y, w: w * STAGE_S, h: h * STAGE_S };
}
function headerXY(pin: string): [number, number] | null {
  const at = boardLayout(state.board).pins[pin]; if (!at) return null;
  const r = stageRect(); return [r.x + at[0] * STAGE_S, r.y + at[1] * STAGE_S];
}
let linkCache: { key: string; links: bb.Link[] } = { key: '', links: [] };
function benchLinks(): bb.Link[] {
  if (state.mode !== 'breadboard') return [];
  const key = state.board + state.comps.map((c) => `${c.id}:${c.at}:${c.rot}:${c.pins}`).join(';');
  if (key !== linkCache.key) { bb.placeAll(state.comps); linkCache = { key: state.board + state.comps.map((c) => `${c.id}:${c.at}:${c.rot}:${c.pins}`).join(';'), links: bb.links(state.comps, headerXY) }; }
  return linkCache.links;
}
function centre(c: UiComp): [number, number] {
  if (state.mode !== 'breadboard') return [px(c.x), py(c.y)];
  if (c.type === 'wire') { const l = benchLinks().find((q) => q.wire === c.id); return l ? linkMid(l) : [-999, -999]; }
  return c.at ? bb.centreOf(c) : [-999, -999];
}
/** Jumpers bow a little so parallel ones can be told apart. */
function linkCtrl(l: bb.Link): [number, number] {
  const dx = l.b[0] - l.a[0], dy = l.b[1] - l.a[1], bow = Math.min(34, Math.hypot(dx, dy) * 0.16);
  const side = Math.abs(dx) > Math.abs(dy) ? [0, -1] : [dx >= 0 ? 1 : -1, 0];
  return [(l.a[0] + l.b[0]) / 2 + side[0] * bow, (l.a[1] + l.b[1]) / 2 + side[1] * bow];
}
function linkMid(l: bb.Link): [number, number] { const c = linkCtrl(l); return [(l.a[0] + 2 * c[0] + l.b[0]) / 4, (l.a[1] + 2 * c[1] + l.b[1]) / 4]; }

function pinPos(c: UiComp, k: number): [number, number] {
  if (state.mode === 'breadboard') {
    if (c.type === 'wire') { const l = benchLinks().find((q) => q.wire === c.id); return l ? (k ? l.b : l.a) : [-999, -999]; }
    return c.at ? bb.holeXY(bb.holesOf(c)[k] ?? [0, 0]) : [-999, -999];
  }
  if (c.type === 'wire') return k === 0 ? [px(c.x), py(c.y)] : [px(c.x2 ?? c.x + 2), py(c.y2 ?? c.y)];
  const offsets: Record<number, [number, number][]> = {
    2: [[-1.1, 0], [1.1, 0]],
    3: [[-1.1, -0.5], [0, 0.7], [1.1, -0.5]],
    4: [[-1.2, -0.6], [-1.2, 0.6], [1.2, -0.6], [1.2, 0.6]],
    6: [[-1.3, -0.8], [-1.3, 0], [-1.3, 0.8], [1.3, -0.8], [1.3, 0], [1.3, 0.8]],
    5: [[-1.2, -0.6], [-1.2, 0.6], [1.2, -0.7], [1.2, 0], [1.2, 0.7]],
    8: [[-1.2, -0.9], [-1.2, -0.3], [-1.2, 0.3], [-1.2, 0.9], [1.2, -0.9], [1.2, -0.3], [1.2, 0.3], [1.2, 0.9]],
  };
  // Per-type pin geometry so leads land on the drawn symbol.
  const byType: Record<string, [number, number][]> = {
    opamp: [[1.25, 0], [-1.25, 0.55], [-1.25, -0.55], [0, -1.05], [0, 1.05]],
    comparator: [[1.25, 0], [-1.25, 0.55], [-1.25, -0.55], [0, -1.05], [0, 1.05]],
    logic: [[-1.25, -0.55], [-1.25, 0.55], [1.25, 0], [0, -1.05], [0, 1.05]],
    dff: [[-1.25, -0.6], [-1.25, 0.6], [1.25, -0.6], [1.25, 0.6], [0, -1.15], [0, 1.15]],
    timer555: [[-0.8, -1.05], [-0.8, 1.05], [1.25, -0.55], [-1.25, 0.35], [1.25, 0.35], [0.8, -1.05]],
    regulator: [[-0.85, 0.9], [0, 0.9], [0.85, 0.9]],
    hall: [[-0.85, 0.9], [0, 0.9], [0.85, 0.9]],
    'xtal-osc': [[0.85, 0.9], [-0.85, 0.9], [0, 0.9]],
  };
  const off = (byType[c.type] ?? offsets[c.pins.length] ?? offsets[2])[k] ?? [0, 0];
  const rot = ((c.rot ?? 0) * Math.PI) / 180;
  const rx = off[0] * Math.cos(rot) - off[1] * Math.sin(rot);
  const ry = off[0] * Math.sin(rot) + off[1] * Math.cos(rot);
  return [px(c.x + rx), py(c.y + ry)];
}

function nodeVoltage(node: string): number {
  return state.result?.voltages[node] ?? 0;
}

interface Smoke { x: number; y: number; t: number; seed: number }
const smoke: Smoke[] = [];
function spawnSmoke(compId: string): void {
  const c = state.comps.find((x) => x.id === compId);
  if (!c || reducedMotion) return;
  for (let i = 0; i < 26; i++) smoke.push({ x: centre(c)[0], y: centre(c)[1], t: Math.random() * 0.4, seed: Math.random() });
}

let dotPhase = 0;

function drawBench(now: number): void {
  const canvas = $('bench-canvas') as HTMLCanvasElement;
  const ctx = canvas.getContext('2d')!;
  const W = VIEW_W;
  const H = viewH();
  // Draw at the screen's own resolution so text and lines stay sharp.
  const sharp = Math.max(1, Math.min(3, (canvas.clientWidth / W) * (window.devicePixelRatio || 1)));
  if (canvas.width !== Math.round(W * sharp) || canvas.height !== Math.round(H * sharp)) { canvas.width = Math.round(W * sharp); canvas.height = Math.round(H * sharp); }
  ctx.setTransform(sharp, 0, 0, sharp, 0, 0);
  ctx.clearRect(0, 0, W, H);
  if (state.mode === 'breadboard') drawBreadboard(ctx);
  else drawGrid(ctx, W, H);

  const vmax = BOARDS[state.board].vcc;
  // Wires first (under bodies), voltage-gradient + current dots.
  if (state.mode === 'breadboard') {
    for (const c of state.comps) if (c.type !== 'wire') drawComp(ctx, c, vmax, now);
    drawLinks(ctx, vmax);
  } else {
    for (const c of state.comps) if (c.type === 'wire') drawWire(ctx, c, vmax);
    for (const c of state.comps) if (c.type !== 'wire') drawComp(ctx, c, vmax, now);
  }
  drawLabels(ctx);
  drawWirelessOverlay(ctx, now);
  drawProbeMarkers(ctx);
  drawSmoke(ctx);
  void now;
}

let boardImage: HTMLCanvasElement | null = null;
void document.fonts?.load('500 12px "IBM Plex Sans Variable"').then(() => { boardImage = null; });
/** The empty board never changes, so it is drawn once and reused. */
function drawBreadboard(ctx: CanvasRenderingContext2D): void {
  const [bx, by, bw, bh] = bb.BOARD_BOX;
  if (!boardImage) {
    boardImage = document.createElement('canvas'); boardImage.width = VIEW_W * 2; boardImage.height = 356 * 2;
    const g = boardImage.getContext('2d')!; g.scale(2, 2);
    g.fillStyle = '#d9d5ca'; roundRect(g, bx, by, bw, bh, 9); g.fill();
    g.fillStyle = '#cbc6b9'; g.fillRect(bx, 170, bw, 16); g.fillStyle = '#bdb8aa'; g.fillRect(bx, 170, bw, 1.5);
    g.fillStyle = '#c5c0b3'; g.fillRect(bx, 66, bw, 1); g.fillRect(bx, 289, bw, 1);
    const [topPlus, topMinus, botMinus, botPlus] = bb.ROWS.slice(10);
    for (const [y, css] of [[topPlus - 9, '#c8452f'], [topMinus + 8, '#3566ad'], [botMinus - 9, '#3566ad'], [botPlus + 8, '#c8452f']] as [number, string][]) { g.fillStyle = css; g.fillRect(bx + 14, y, bw - 28, 1.5); }
    g.font = '600 13px "IBM Plex Sans Variable", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const [y, t, css] of [[topPlus, '+', '#b33a26'], [topMinus, '−', '#2c579a'], [botMinus, '−', '#2c579a'], [botPlus, '+', '#b33a26']] as [number, string, string][]) { g.fillStyle = css; g.fillText(t, bx + 9, y); g.fillText(t, bx + bw - 9, y); }
    g.font = '500 9px "IBM Plex Sans Variable", sans-serif'; g.fillStyle = '#7d786b';
    for (let r = 0; r < 10; r++) { g.fillText('abcdefghij'[r], bx + 9, bb.ROWS[r]); g.fillText('abcdefghij'[r], bx + bw - 9, bb.ROWS[r]); }
    for (let col = 0; col < 63; col++) {
      const x = bb.holeXY([col, 0])[0];
      if (col % 5 === 4 || col === 0) { g.fillText(String(col + 1), x, 75); g.fillText(String(col + 1), x, 281); }
      for (let r = 0; r < 14; r++) {
        if (r >= 10 && col % 6 === 5) continue;
        const y = bb.ROWS[r]; g.fillStyle = '#efece4'; roundRect(g, x - 3.6, y - 3, 7.2, 7.2, 1.5); g.fill(); g.fillStyle = '#4b483f'; roundRect(g, x - 3, y - 3, 6, 6, 1.2); g.fill(); g.fillStyle = '#7d786b';
      }
    }
  }
  ctx.drawImage(boardImage, 0, 0, VIEW_W, 356);
  // The five holes joined to the one under the pointer.
  if (benchHover) {
    ctx.fillStyle = 'rgba(0,150,130,.28)';
    const [c, r] = benchHover;
    if (r >= 10) for (const y of bb.groupOf(benchHover) === 'rail' ? [bb.ROWS[10], bb.ROWS[13]] : [bb.ROWS[11], bb.ROWS[12]]) { roundRect(ctx, 26, y - 6, VIEW_W - 60, 12, 5); ctx.fill(); }
    else { const x = bb.holeXY(benchHover)[0], y0 = bb.ROWS[r < 5 ? 0 : 5]; roundRect(ctx, x - 6, y0 - 6, 12, 76, 5); ctx.fill(); void c; }
  }
  // Power leads from the controller, when the circuit uses the rails.
  const rect = stageRect(), used = new Set(state.comps.flatMap((c) => c.pins));
  const lead = (x: number, y: number, css: string, off: number) => { ctx.lineWidth = 5.5; ctx.strokeStyle = 'rgba(0,0,0,.35)'; for (const [w, s] of [[5.5, 'rgba(0,0,0,.35)'], [3.6, css]] as [number, string][]) { ctx.lineWidth = w; ctx.strokeStyle = s; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(rect.x + 18, rect.y + 142 + off); ctx.bezierCurveTo(rect.x - 90 + off * 2, rect.y + 146 + off, x, rect.y + 60, x, y); ctx.stroke(); } };
  if (used.has('gnd') || used.size) lead(bb.holeXY([1, 12])[0], bb.ROWS[12], '#2f3a40', 8);
  if (used.has('rail')) lead(bb.holeXY([3, 13])[0], bb.ROWS[13], '#d14b34', -4);
}

let benchHover: bb.Hole | null = null;
let selectedLink: string | null = null;
let wireDrag: { node: string; from: [number, number]; to: [number, number]; moved: boolean } | null = null;
const linkId = (l: bb.Link) => `${l.wire ?? l.node}|${l.ga}|${l.gb}`;
const JUMPERS = ['#2f8f5b', '#c98a1b', '#3a78c2', '#8a5bc4', '#c05a86', '#1f8d92', '#b35a2c'];
function linkColour(l: bb.Link): string {
  const node = l.wire ? state.comps.find((c) => c.id === l.wire)?.pins.find((p) => !bb.special(p)) ?? l.node : l.node;
  if (node === 'gnd') return '#2f3a40'; if (node === 'rail') return '#d14b34';
  let h = 7; for (const ch of node) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return JUMPERS[h % JUMPERS.length];
}
/** Current from end a to end b of a jumper: what the parts beyond b draw. */
function linkCurrent(l: bb.Link): number | null {
  const r = state.result; if (!r) return null; if (l.wire) return r.currents[l.wire] ?? 0;
  const sum = (legs: { c: UiComp; k: number }[]): number | null => {
    let s = 0; for (const { c, k } of legs) { const i = r.pinCurrents?.[c.id]?.[k]; if (i === undefined) return null; s += i; } return s;
  };
  const [near, far] = linkSides(l), b = sum(far); if (b !== null) return b; const a = sum(near); return a === null ? null : -a;
}
const sideCache = new WeakMap<bb.Link, { c: UiComp; k: number }[][]>();
function linkSides(l: bb.Link): { c: UiComp; k: number }[][] { let s = sideCache.get(l); if (!s) { s = bb.sidesOf(state.comps, benchLinks(), l); sideCache.set(l, s); } return s; }

function drawLinks(ctx: CanvasRenderingContext2D, vmax: number): void {
  ctx.save(); ctx.lineCap = 'round';
  for (const l of benchLinks()) {
    const [cx, cy] = linkCtrl(l), on = selectedLink === linkId(l) || (l.wire && state.selectedId === l.wire);
    const path = () => { ctx.beginPath(); ctx.moveTo(...l.a); ctx.quadraticCurveTo(cx, cy, ...l.b); ctx.stroke(); };
    ctx.strokeStyle = 'rgba(0,0,0,.28)'; ctx.lineWidth = 5; ctx.save(); ctx.translate(1.5, 2.5); path(); ctx.restore();
    if (on) { ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 7.5; path(); }
    ctx.strokeStyle = linkColour(l); ctx.lineWidth = 4; path();
    if (l.gb.startsWith('pin:') || l.ga.startsWith('pin:')) { ctx.fillStyle = '#1a2023'; for (const [g, p] of [[l.ga, l.a], [l.gb, l.b]] as [string, [number, number]][]) if (g.startsWith('pin:')) { roundRect(ctx, p[0] - 4, p[1] - 5, 8, 10, 2); ctx.fill(); } }
    const i = state.running ? linkCurrent(l) : null; if (i === null) continue;
    const dot = currentDot(i); if (!dot.visible || reducedMotion) continue;
    const len = Math.hypot(l.b[0] - l.a[0], l.b[1] - l.a[1]) * 1.05, n = Math.max(1, Math.round(len / 20));
    ctx.fillStyle = '#ffe2a0';
    for (let k = 0; k < n; k++) { let t = ((dotPhase * dot.speed * dot.direction) / Math.max(40, len) + k / n) % 1; if (t < 0) t += 1; const m = 1 - t; ctx.beginPath(); ctx.arc(m * m * l.a[0] + 2 * m * t * cx + t * t * l.b[0], m * m * l.a[1] + 2 * m * t * cy + t * t * l.b[1], 1.7, 0, 7); ctx.fill(); }
  }
  if (wireDrag) { ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3; ctx.setLineDash([5, 6]); ctx.beginPath(); ctx.moveTo(...wireDrag.from); ctx.lineTo(...wireDrag.to); ctx.stroke(); }
  ctx.restore(); void vmax;
}

function drawGrid(ctx: CanvasRenderingContext2D, W: number, H: number): void {
  ctx.save();
  ctx.strokeStyle = '#1f272b';
  ctx.lineWidth = 1;
  for (let x = OX % UNIT; x < W; x += UNIT) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
  }
  for (let y = OY % UNIT; y < H; y += UNIT) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
  }
  ctx.restore();
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawWire(ctx: CanvasRenderingContext2D, c: UiComp, vmax: number): void {
  const [x1, y1] = pinPos(c, 0);
  const [x2, y2] = pinPos(c, 1);
  const v1 = nodeVoltage(c.pins[0]);
  const v2 = nodeVoltage(c.pins[1]);
  // Along the grid: across first, then up or down, with a small rounded corner.
  const across = Math.abs(x2 - x1), down = Math.abs(y2 - y1), r = Math.min(8, across, down);
  const path = () => {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.arcTo(x2, y1, x2, y2, r);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  };
  const grad = ctx.createLinearGradient(x1, y1, x2, y2);
  grad.addColorStop(0, rgbCss(voltageColor(v1, vmax)));
  grad.addColorStop(1, rgbCss(voltageColor(v2, vmax)));
  ctx.save();
  ctx.lineCap = 'round';
  ctx.strokeStyle = state.running ? grad : (c.color ?? '#f59e0b');
  ctx.lineWidth = 3;
  path();
  // Current dots along the wire.
  const i = state.result?.currents[c.id] ?? 0;
  const dot = currentDot(i);
  if (state.running && dot.visible && !reducedMotion) {
    const n = 5;
    for (let k = 0; k < n; k++) {
      let t = ((dotPhase * dot.speed * dot.direction) / 260 + k / n) % 1;
      if (t < 0) t += 1;
      const d = t * (across + down);
      const x = d < across ? x1 + Math.sign(x2 - x1) * d : x2;
      const y = d < across ? y1 : y1 + Math.sign(y2 - y1) * (d - across);
      ctx.fillStyle = '#fff7d6';
      ctx.shadowColor = '#fbbf24';
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
    }
  }
  ctx.restore();
}

function drawComp(ctx: CanvasRenderingContext2D, c: UiComp, vmax: number, now: number): void {
  const [x, y] = centre(c);
  const onBoard = state.mode === 'breadboard';
  const i = state.result?.currents[c.id] ?? 0;
  const p = state.result?.powers[c.id] ?? 0;
  const st = state.result?.states[c.id] ?? {};
  const burnt = state.burntIds.has(c.id);
  ctx.save();
  // Leads coloured by node voltage.
  c.pins.forEach((node, k) => {
    const [lx, ly] = pinPos(c, k);
    ctx.strokeStyle = onBoard ? '#8b9296' : state.running ? rgbCss(voltageColor(nodeVoltage(node), vmax)) : '#9fb3c0';
    ctx.lineWidth = onBoard ? 2.4 : 3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    if (onBoard && c.pins.length > 2) { ctx.moveTo(x + Math.max(-18, Math.min(18, lx - x)), y); ctx.lineTo(lx, ly); } else { ctx.moveTo(x, y); ctx.lineTo(lx, ly); }
    ctx.stroke();
    if (!onBoard) {
      ctx.fillStyle = '#d7e3ea';
      ctx.beginPath();
      ctx.arc(lx, ly, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
  });
  if (state.selectedId === c.id) {
    ctx.fillStyle = onBoard ? 'rgba(0,128,111,.22)' : 'rgba(255,255,255,.07)';
    roundRect(ctx, x - 38, y - 27, 76, 54, 9);
    ctx.fill();
  }
  ctx.translate(x, y);
  if (!onBoard) ctx.rotate(((c.rot ?? 0) * Math.PI) / 180);
  else if (c.rot === 180 && c.pins.length === 2) ctx.rotate(Math.PI);
  switch (c.type) {
    case 'resistor': {
      const heat = Math.min(1, p / 0.25);
      ctx.fillStyle = heat > 0.55 ? `rgb(${215 + heat * 40},${140 - heat * 70},60)` : '#d9b380';
      roundRect(ctx, -24, -8, 48, 16, 7);
      ctx.fill();
      ctx.strokeStyle = 'rgba(90,60,20,.6)';
      ctx.stroke();
      const bands = resistorBands(c.value);
      bands.forEach((b, k) => {
        ctx.fillStyle = BAND_HEX[b] ?? '#333';
        ctx.fillRect(-16 + k * 9, -8, 5, 16);
      });
      break;
    }
    case 'led': {
      const glow = Math.min(1, Math.abs(i) / 0.02);
      const col = c.color ?? '#ff4444';
      if (glow > 0.03 && !burnt) {
        const g = ctx.createRadialGradient(0, 0, 2, 0, 0, 34 + glow * 26);
        g.addColorStop(0, col + 'cc');
        g.addColorStop(1, col + '00');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(0, 0, 34 + glow * 26, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = burnt ? '#26221e' : col;
      ctx.beginPath(); ctx.arc(0, 0, 11, 0, Math.PI * 2); ctx.fill();
      if (!burnt) { ctx.fillStyle = `rgba(20,8,8,${0.42 * (1 - glow)})`; ctx.fill(); ctx.fillStyle = `rgba(255,255,255,${0.6 * glow})`; ctx.beginPath(); ctx.arc(0, 0, 5.5, 0, Math.PI * 2); ctx.fill(); }
      ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(0, 0, 11, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,.7)';
      ctx.beginPath(); ctx.arc(-4, -4, 2.2, 0, Math.PI * 2); ctx.fill();
      break;
    }
    case 'capacitor': {
      const charge = Math.min(1, Math.abs(st.vc ?? 0) / Math.max(1, Number(c.params?.rating ?? 16) * 0.4));
      ctx.fillStyle = c.params?.electrolytic ? '#1d4ed8' : '#b45309';
      roundRect(ctx, -11, -17, 22, 34, 5);
      ctx.fill();
      ctx.fillStyle = 'rgba(94,234,212,.85)';
      ctx.fillRect(-11, 17 - charge * 34, 22, charge * 34);
      ctx.fillStyle = '#e5e7eb';
      ctx.fillRect(-11, -17, 22, 5);
      if (c.params?.electrolytic) {
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(5, -17, 6, 34);
        ctx.fillStyle = '#1d4ed8';
        ctx.font = 'bold 10px sans-serif';
        ctx.fillText('−', 6, 4);
      }
      break;
    }
    case 'inductor': {
      ctx.strokeStyle = '#b45309';
      ctx.lineWidth = 4;
      for (let k = 0; k < 4; k++) {
        ctx.beginPath();
        ctx.arc(-15 + k * 10, 0, 6, Math.PI, 0);
        ctx.stroke();
      }
      break;
    }
    case 'diode': {
      ctx.fillStyle = '#1f2937';
      roundRect(ctx, -16, -7, 32, 14, 4); ctx.fill();
      ctx.fillStyle = '#e5e7eb';
      ctx.fillRect(8, -7, 4, 14);
      break;
    }
    case 'npn': {
      ctx.fillStyle = '#111827';
      ctx.beginPath(); ctx.arc(0, 0, 14, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#64748b'; ctx.stroke();
      ctx.fillStyle = '#e5e7eb';
      ctx.font = 'bold 9px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('NPN', 0, 3);
      const on = Math.abs(i) > 0.001;
      if (on) { ctx.fillStyle = '#2dd4bf'; ctx.beginPath(); ctx.arc(9, -9, 3.5, 0, Math.PI * 2); ctx.fill(); }
      break;
    }
    case 'button': {
      const pressed = (st.closed ?? 0) > 0.5;
      ctx.fillStyle = '#1f2937';
      roundRect(ctx, -16, -16, 32, 32, 6); ctx.fill();
      ctx.fillStyle = c.params?.kind === 'arcade' ? '#ef4444' : '#f59e0b';
      ctx.beginPath(); ctx.arc(0, pressed ? 2 : 0, c.params?.kind === 'arcade' ? 12 : 9, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.65)';
      ctx.beginPath(); ctx.arc(-3, -4, 3, 0, Math.PI * 2); ctx.fill();
      break;
    }
    case 'switch': {
      const closed = (st.closed ?? (c.params?.closed ? 1 : 0)) > 0.5;
      ctx.fillStyle = '#1f2937';
      roundRect(ctx, -18, -13, 36, 26, 6); ctx.fill();
      ctx.strokeStyle = '#94a3b8'; ctx.stroke();
      ctx.save();
      ctx.translate(-10, 6);
      ctx.rotate(closed ? -0.12 : -0.75);
      ctx.strokeStyle = closed ? '#2dd4bf' : '#cbd5e1';
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(21, -8); ctx.stroke();
      ctx.restore();
      ctx.fillStyle = closed ? '#2dd4bf' : '#475569';
      ctx.beginPath(); ctx.arc(12, -3, 3.5, 0, Math.PI * 2); ctx.fill();
      break;
    }
    case 'pot': {
      const pos = Number(c.params?.position ?? 0.5);
      ctx.fillStyle = '#312e45';
      ctx.beginPath(); ctx.arc(0, 0, 16, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#a78bfa'; ctx.stroke();
      const ang = -2.35 + pos * 4.7;
      ctx.strokeStyle = '#e9d5ff';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.sin(ang) * 13, -Math.cos(ang) * 13);
      ctx.stroke();
      break;
    }
    case 'encoder': {
      ctx.fillStyle = '#1f2937';
      ctx.beginPath(); ctx.arc(0, 0, 15, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#94a3b8'; ctx.stroke();
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2 + (st.angle ?? 0);
        ctx.fillStyle = '#cbd5e1';
        ctx.fillRect(Math.cos(a) * 12 - 1.5, Math.sin(a) * 12 - 1.5, 3, 3);
      }
      break;
    }
    case 'relay': {
      const on = (st.contact ?? 0) > 0.5;
      ctx.fillStyle = '#1e40af';
      roundRect(ctx, -22, -16, 44, 32, 5); ctx.fill();
      ctx.fillStyle = '#dbeafe';
      ctx.font = 'bold 9px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('RELAY', 0, -2);
      ctx.fillStyle = on ? '#2dd4bf' : '#64748b';
      ctx.beginPath(); ctx.arc(0, 8, 4, 0, Math.PI * 2); ctx.fill();
      break;
    }
    case 'motor': {
      ctx.fillStyle = '#475569';
      ctx.beginPath(); ctx.arc(0, 0, 17, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#cbd5e1'; ctx.stroke();
      ctx.save();
      ctx.rotate(st.angle ?? 0);
      ctx.strokeStyle = '#f8fafc'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(-13, 0); ctx.lineTo(13, 0); ctx.stroke();
      ctx.restore();
      ctx.fillStyle = '#e2e8f0'; ctx.font = 'bold 10px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('M', 0, -20);
      break;
    }
    case 'servo': {
      ctx.fillStyle = '#0369a1';
      roundRect(ctx, -20, -13, 40, 26, 6); ctx.fill();
      ctx.save();
      ctx.translate(0, 0);
      ctx.rotate((((st.angle ?? 90) - 90) * Math.PI) / 180);
      ctx.fillStyle = '#f8fafc';
      roundRect(ctx, -3, -26, 6, 26, 3); ctx.fill();
      ctx.restore();
      ctx.fillStyle = '#e0f2fe'; ctx.beginPath(); ctx.arc(0, 0, 5, 0, Math.PI * 2); ctx.fill();
      break;
    }
    case 'speaker':
    case 'buzzer-active':
    case 'buzzer-passive': {
      const cone = Math.max(-1, Math.min(1, (st.cone ?? 0) * 900));
      ctx.fillStyle = '#292524';
      ctx.beginPath(); ctx.arc(0, 0, 17, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#a8a29e'; ctx.stroke();
      ctx.fillStyle = '#57534e';
      ctx.beginPath(); ctx.arc(cone * 3, 0, 10 + Math.abs(cone) * 2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#d6d3d1';
      ctx.beginPath(); ctx.arc(cone * 4, 0, 4.5, 0, Math.PI * 2); ctx.fill();
      if (Math.abs(i) > 0.002 && !reducedMotion) {
        ctx.strokeStyle = 'rgba(94,234,212,.7)';
        for (let k = 1; k <= 2; k++) {
          const r = 20 + ((now / 220 + k * 0.5) % 1) * 16;
          ctx.beginPath(); ctx.arc(0, 0, r, -0.7, 0.7); ctx.stroke();
        }
      }
      break;
    }
    case 'sevenseg': {
      ctx.fillStyle = '#180a0a';
      roundRect(ctx, -17, -24, 34, 48, 5); ctx.fill();
      ctx.strokeStyle = '#7f1d1d'; ctx.stroke();
      const segOn = (k: number) => {
        const node = c.pins[k];
        return Math.abs(nodeVoltage(node) - nodeVoltage(c.pins[7])) > 1.2;
      };
      const segs: [number, number, number, number][] = [
        [-9, -19, 18, 4], [7, -17, 4, 15], [7, 2, 4, 15], [-9, 15, 18, 4],
        [-11, 2, 4, 15], [-11, -17, 4, 15], [-9, -2, 18, 4],
      ];
      segs.forEach((s, k) => {
        ctx.fillStyle = segOn(k) ? '#ff3b30' : 'rgba(255,59,48,.13)';
        if (segOn(k)) { ctx.shadowColor = '#ff3b30'; ctx.shadowBlur = 9; }
        roundRect(ctx, s[0], s[1], s[2], s[3], 2); ctx.fill();
        ctx.shadowBlur = 0;
      });
      break;
    }
    case 'supply':
    case 'battery': {
      ctx.fillStyle = '#14532d';
      roundRect(ctx, -24, -15, 48, 30, 6); ctx.fill();
      ctx.fillStyle = '#dcfce7'; ctx.font = 'bold 11px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(`${c.value}V`, 0, 4);
      break;
    }
    case 'sensor': {
      ctx.fillStyle = '#134e4a';
      roundRect(ctx, -20, -13, 40, 26, 6); ctx.fill();
      ctx.fillStyle = '#99f6e4';
      ctx.beginPath(); ctx.arc(-8, 0, 5, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(8, 0, 5, 0, Math.PI * 2); ctx.fill();
      break;
    }
    case 'mic': {
      ctx.fillStyle = '#374151';
      roundRect(ctx, -8, -18, 16, 30, 8); ctx.fill();
      ctx.strokeStyle = '#9ca3af';
      for (let k = 0; k < 4; k++) { ctx.beginPath(); ctx.moveTo(-8, -12 + k * 6); ctx.lineTo(8, -12 + k * 6); ctx.stroke(); }
      break;
    }
    case 'ldr': {
      ctx.fillStyle = '#f5d90a';
      ctx.beginPath(); ctx.arc(0, 0, 12, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#b45309'; ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-8, -4); ctx.lineTo(-3, 4); ctx.lineTo(2, -4); ctx.lineTo(7, 4);
      ctx.stroke();
      break;
    }
    case 'hbridge': {
      ctx.fillStyle = '#3b0764';
      roundRect(ctx, -24, -15, 48, 30, 6); ctx.fill();
      ctx.fillStyle = '#e9d5ff'; ctx.font = 'bold 9px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('H-BRIDGE', 0, 3);
      break;
    }
    case 'antenna': {
      const kind = String(c.params?.kind ?? 'whip');
      ctx.strokeStyle = '#e8f2f6'; ctx.lineWidth = 3.4; ctx.lineCap = 'round';
      if (kind === 'patch') {
        ctx.fillStyle = '#0d2b26'; roundRect(ctx, -17, -17, 34, 34, 4); ctx.fill();
        ctx.strokeStyle = '#2dd4bf'; ctx.lineWidth = 1.6; ctx.stroke();
        ctx.fillStyle = '#d9a441'; roundRect(ctx, -10, -10, 20, 20, 3); ctx.fill();
      } else if (kind === 'dipole') {
        ctx.beginPath(); ctx.moveTo(-24, -14); ctx.lineTo(0, 2); ctx.lineTo(24, -14); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, 2); ctx.lineTo(0, 16); ctx.stroke();
        ctx.fillStyle = '#f59e0b'; ctx.beginPath(); ctx.arc(-24, -14, 3.4, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(24, -14, 3.4, 0, Math.PI * 2); ctx.fill();
      } else {
        ctx.beginPath(); ctx.moveTo(0, 16); ctx.lineTo(6, -24); ctx.stroke();
        ctx.fillStyle = '#f59e0b'; ctx.beginPath(); ctx.arc(6, -25, 4, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#243140'; roundRect(ctx, -8, 13, 16, 8, 2); ctx.fill();
      }
      break;
    }
    case 'array-element': {
      ctx.fillStyle = '#0d2b26'; roundRect(ctx, -16, -16, 32, 32, 4); ctx.fill();
      ctx.strokeStyle = '#2dd4bf'; ctx.lineWidth = 1.6; ctx.stroke();
      ctx.fillStyle = '#d9a441'; roundRect(ctx, -9, -9, 18, 18, 3); ctx.fill();
      ctx.fillStyle = '#0a201c'; ctx.font = 'bold 9px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(`${Math.round(Number(c.params?.phaseDeg ?? 0))}°`, 0, 3);
      break;
    }
    case 'crystal': {
      ctx.fillStyle = '#9fb3c0'; roundRect(ctx, -12, -18, 24, 34, 11); ctx.fill();
      ctx.strokeStyle = '#e8f2f6'; ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,.55)'; roundRect(ctx, -8, -14, 7, 24, 3.5); ctx.fill();
      ctx.fillStyle = '#243140'; ctx.font = 'bold 8px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('XTAL', 3, 4);
      break;
    }
    case 'rf-module':
    case 'wifi-module':
    case 'ble-module': {
      const accent = c.type === 'wifi-module' ? '#38bdf8' : c.type === 'ble-module' ? '#a78bfa' : '#f59e0b';
      const label = c.type === 'wifi-module' ? 'WiFi' : c.type === 'ble-module' ? 'BLE' : 'RF';
      const powered = nodeVoltage(c.pins[0]) - nodeVoltage(c.pins[1]) > 2.4;
      ctx.fillStyle = '#0d2b26'; roundRect(ctx, -26, -17, 52, 34, 5); ctx.fill();
      ctx.strokeStyle = accent; ctx.lineWidth = 1.8; ctx.stroke();
      ctx.strokeStyle = accent; ctx.lineWidth = 2.4; ctx.lineCap = 'round';
      for (let k = 0; k < 3; k++) { ctx.beginPath(); ctx.moveTo(-21, -9 + k * 8); ctx.lineTo(-11, -9 + k * 8); ctx.stroke(); }
      ctx.fillStyle = '#141a21'; roundRect(ctx, -6, -10, 24, 20, 3); ctx.fill();
      ctx.strokeStyle = '#5b7183'; ctx.lineWidth = 1.2; ctx.stroke();
      ctx.fillStyle = '#e8f6f8'; ctx.font = 'bold 9px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(label, 6, 3);
      ctx.fillStyle = powered && state.running ? '#34d399' : '#33465a';
      ctx.beginPath(); ctx.arc(21, -11, 3.2, 0, Math.PI * 2); ctx.fill();
      break;
    }
    case 'opamp':
    case 'comparator': {
      ctx.fillStyle = '#14202c';
      ctx.beginPath(); ctx.moveTo(-20, -20); ctx.lineTo(-20, 20); ctx.lineTo(24, 0); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#2dd4bf'; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = '#f2f8fa'; ctx.font = 'bold 12px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('−', -11, -7);
      ctx.fillStyle = '#2dd4bf';
      ctx.fillText('+', -11, 15);
      ctx.fillStyle = '#9fb3c0'; ctx.font = '8px sans-serif';
      ctx.fillText(c.type === 'opamp' ? 'AMP' : 'CMP', 2, 3);
      const sat = Math.abs(nodeVoltage(c.pins[0]) - nodeVoltage(c.pins[3])) < 0.25
        || Math.abs(nodeVoltage(c.pins[0]) - nodeVoltage(c.pins[4])) < 0.25;
      if (state.running && sat) {
        ctx.fillStyle = '#f59e0b'; ctx.font = 'bold 8.5px sans-serif';
        ctx.fillText('SAT', 2, -24);
      }
      break;
    }
    case 'timer555': {
      ctx.fillStyle = '#14202c'; roundRect(ctx, -22, -18, 44, 36, 5); ctx.fill();
      ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 1.8; ctx.stroke();
      ctx.fillStyle = '#fde68a'; ctx.font = 'bold 14px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('555', 0, 5);
      const hi = nodeVoltage(c.pins[2]) - nodeVoltage(c.pins[1]) > 1;
      ctx.fillStyle = hi && state.running ? '#34d399' : '#33465a';
      ctx.beginPath(); ctx.arc(15, -11, 3.6, 0, Math.PI * 2); ctx.fill();
      break;
    }
    case 'logic': {
      const gate = String(c.params?.gate ?? 'AND');
      ctx.fillStyle = '#14202c'; ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 2;
      ctx.beginPath();
      if (gate === 'NOT' || gate === 'BUF') { ctx.moveTo(-18, -16); ctx.lineTo(-18, 16); ctx.lineTo(14, 0); ctx.closePath(); }
      else if (gate === 'OR' || gate === 'NOR' || gate === 'XOR' || gate === 'XNOR') {
        ctx.moveTo(-18, -17); ctx.quadraticCurveTo(-8, 0, -18, 17); ctx.quadraticCurveTo(8, 17, 20, 0); ctx.quadraticCurveTo(8, -17, -18, -17);
      } else { ctx.moveTo(-18, -17); ctx.lineTo(2, -17); ctx.arc(2, 0, 17, -Math.PI / 2, Math.PI / 2); ctx.lineTo(-18, 17); ctx.closePath(); }
      ctx.fill(); ctx.stroke();
      if (gate === 'NAND' || gate === 'NOR' || gate === 'NOT') {
        ctx.fillStyle = '#0a121a'; ctx.beginPath(); ctx.arc(23, 0, 4, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
      ctx.fillStyle = '#bae6fd'; ctx.font = 'bold 9px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(gate, -2, 3);
      break;
    }
    case 'dff': {
      ctx.fillStyle = '#14202c'; roundRect(ctx, -20, -20, 40, 40, 5); ctx.fill();
      ctx.strokeStyle = '#a78bfa'; ctx.lineWidth = 1.8; ctx.stroke();
      ctx.fillStyle = '#e9d5ff'; ctx.font = 'bold 10px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('D', -11, -8); ctx.fillText('Q', 11, -8);
      ctx.strokeStyle = '#a78bfa'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(-20, 8); ctx.lineTo(-12, 14); ctx.lineTo(-20, 20); ctx.stroke();
      const q = nodeVoltage(c.pins[2]) - nodeVoltage(c.pins[5]) > 1;
      ctx.fillStyle = q && state.running ? '#a78bfa' : '#33465a';
      ctx.beginPath(); ctx.arc(11, 12, 4, 0, Math.PI * 2); ctx.fill();
      break;
    }
    case 'mosfet':
    case 'jfet':
    case 'scr':
    case 'triac': {
      const label = c.type === 'jfet' ? 'JFET' : c.type === 'mosfet'
        ? (String(c.params?.channel ?? 'n') === 'p' ? 'P-MOS' : 'N-MOS') : c.type.toUpperCase();
      ctx.fillStyle = '#11161d';
      ctx.beginPath(); ctx.arc(0, 0, 16, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = c.type === 'mosfet' || c.type === 'jfet' ? '#34d399' : '#fb923c'; ctx.stroke();
      ctx.fillStyle = '#e5e7eb'; ctx.font = 'bold 8.5px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(label, 0, 3);
      if (Math.abs(i) > 0.001 && state.running) {
        ctx.fillStyle = '#2dd4bf'; ctx.beginPath(); ctx.arc(11, -11, 3.5, 0, Math.PI * 2); ctx.fill();
      }
      break;
    }
    case 'transformer': {
      ctx.strokeStyle = '#8fa6b4'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(-4, -20); ctx.lineTo(-4, 20); ctx.moveTo(4, -20); ctx.lineTo(4, 20); ctx.stroke();
      ctx.strokeStyle = '#e08a3c'; ctx.lineWidth = 3.4;
      for (let k = 0; k < 3; k++) { ctx.beginPath(); ctx.arc(-13, -13 + k * 13, 6.5, Math.PI / 2, Math.PI * 1.5); ctx.stroke(); }
      ctx.strokeStyle = '#38bdf8';
      for (let k = 0; k < 3; k++) { ctx.beginPath(); ctx.arc(13, -13 + k * 13, 6.5, -Math.PI / 2, Math.PI / 2); ctx.stroke(); }
      ctx.fillStyle = '#9fb3c0'; ctx.font = '8.5px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(`${c.value}:1`, 0, 30);
      break;
    }
    case 'xtal-osc': {
      ctx.fillStyle = '#9fb3c0'; roundRect(ctx, -14, -19, 28, 38, 12); ctx.fill();
      ctx.strokeStyle = '#e8f2f6'; ctx.stroke();
      ctx.strokeStyle = '#0f766e'; ctx.lineWidth = 2.4; ctx.lineJoin = 'round';
      ctx.beginPath(); ctx.moveTo(-9, 0); ctx.lineTo(-4, 0); ctx.lineTo(-1, -8); ctx.lineTo(3, 8); ctx.lineTo(6, 0); ctx.lineTo(10, 0); ctx.stroke();
      break;
    }
    case 'regulator': {
      ctx.fillStyle = '#8fa6b4'; roundRect(ctx, -13, -22, 26, 10, 3); ctx.fill();
      ctx.fillStyle = '#14202c'; roundRect(ctx, -19, -12, 38, 28, 5); ctx.fill();
      ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 1.8; ctx.stroke();
      ctx.fillStyle = '#fde68a'; ctx.font = 'bold 10px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(`${c.value}V`, 0, 6);
      const vin = nodeVoltage(c.pins[0]) - nodeVoltage(c.pins[1]);
      const vout = nodeVoltage(c.pins[2]) - nodeVoltage(c.pins[1]);
      if (state.running && vin > 1 && vout < c.value - 0.3) {
        ctx.fillStyle = '#f59e0b'; ctx.font = 'bold 8px sans-serif';
        ctx.fillText('DROPOUT', 0, -27);
      }
      break;
    }
    case 'zener': {
      ctx.fillStyle = '#1f2937'; roundRect(ctx, -16, -7, 32, 14, 4); ctx.fill();
      ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(8, -7); ctx.lineTo(8, 7); ctx.moveTo(8, -7); ctx.lineTo(13, -11); ctx.moveTo(8, 7); ctx.lineTo(13, 11); ctx.stroke();
      ctx.fillStyle = '#fde68a'; ctx.font = 'bold 8.5px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(`${c.value}V`, -3, -12);
      break;
    }
    case 'optocoupler': {
      ctx.fillStyle = '#14202c'; roundRect(ctx, -22, -17, 44, 34, 5); ctx.fill();
      ctx.strokeStyle = '#f472b6'; ctx.lineWidth = 1.8; ctx.stroke();
      ctx.fillStyle = '#f472b6';
      ctx.beginPath(); ctx.moveTo(-15, -7); ctx.lineTo(-5, 0); ctx.lineTo(-15, 7); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#f9a8d4'; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.moveTo(6, -11); ctx.lineTo(6, 11); ctx.moveTo(6, -5); ctx.lineTo(15, -11); ctx.moveTo(6, 5); ctx.lineTo(15, 11); ctx.stroke();
      ctx.strokeStyle = '#fde68a'; ctx.setLineDash([3, 2]);
      ctx.beginPath(); ctx.moveTo(-4, 0); ctx.lineTo(5, 0); ctx.stroke(); ctx.setLineDash([]);
      break;
    }
    case 'thermistor': {
      ctx.fillStyle = '#0f3d3a'; ctx.beginPath(); ctx.arc(0, 0, 14, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#2dd4bf'; ctx.lineWidth = 1.8; ctx.stroke();
      ctx.strokeStyle = '#5eead4'; ctx.lineWidth = 2.4; ctx.lineJoin = 'round';
      ctx.beginPath(); ctx.moveTo(-8, 5); ctx.lineTo(-3, -6); ctx.lineTo(2, 2); ctx.lineTo(7, -7); ctx.stroke();
      ctx.fillStyle = '#99f6e4'; ctx.font = '8.5px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(`${Number(c.params?.tempC ?? 25).toFixed(0)}°C`, 0, -19);
      break;
    }
    case 'photodiode': {
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath(); ctx.moveTo(-10, -10); ctx.lineTo(4, 0); ctx.lineTo(-10, 10); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#e0f2fe'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(7, -10); ctx.lineTo(7, 10); ctx.stroke();
      ctx.strokeStyle = '#fde68a'; ctx.lineWidth = 2.2; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-16, -18); ctx.lineTo(-9, -11); ctx.moveTo(-4, -20); ctx.lineTo(0, -12); ctx.stroke();
      break;
    }
    case 'hall': {
      ctx.fillStyle = '#14202c'; roundRect(ctx, -18, -15, 36, 30, 5); ctx.fill();
      ctx.strokeStyle = '#a3e635'; ctx.lineWidth = 1.8; ctx.stroke();
      ctx.strokeStyle = '#d9f99d'; ctx.lineWidth = 2.6;
      ctx.beginPath(); ctx.moveTo(-8, -9); ctx.lineTo(-8, 9); ctx.moveTo(-8, -9); ctx.lineTo(2, -9); ctx.arc(2, 0, 9, -Math.PI / 2, Math.PI / 2); ctx.lineTo(-8, 9); ctx.stroke();
      ctx.fillStyle = '#d9f99d'; ctx.font = 'bold 9px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('H', 11, 3);
      break;
    }
    default: {
      ctx.fillStyle = '#1f2937';
      roundRect(ctx, -20, -13, 40, 26, 6); ctx.fill();
      ctx.fillStyle = '#e5e7eb'; ctx.font = '9px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(c.type, 0, 3);
    }
  }
  if (burnt) {
    ctx.fillStyle = 'rgba(12,10,8,.72)';
    ctx.beginPath(); ctx.arc(0, 0, 19, 0, Math.PI * 2); ctx.fill();
    ctx.font = '17px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('💀', 0, 6);
  }
  ctx.restore();
}

/** Names go on last, each in the first clear spot around its part. */
function drawLabels(ctx: CanvasRenderingContext2D): void {
  const onBoard = state.mode === 'breadboard', taken: [number, number, number, number][] = [];
  const list = state.comps.filter((c) => c.type !== 'wire');
  if (onBoard) for (const c of list) { const [x, y] = centre(c); taken.push([x - 17, y - 14, x + 17, y + 14]); }
  ctx.save(); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = '500 11.5px "IBM Plex Sans Variable", sans-serif';
  for (const c of [...list].sort((a, b) => Number(b.id === state.selectedId) - Number(a.id === state.selectedId))) {
    const [x, y] = centre(c), chosen = c.id === state.selectedId; let words = c.label;
    if (words.length > 20 && !chosen) words = `${words.slice(0, 19).trimEnd()}…`;
    if (chosen && state.running) words += `  ${fmtCurrent(state.result?.currents[c.id] ?? 0)}`;
    const w = ctx.measureText(words).width + 10;
    const spots = onBoard ? (c.pins.length > 3 ? [28, -28, 44] : [25, -25, 40, -40]) : [36, 50, -36];
    const hit = (dy: number) => taken.filter((t) => x - w / 2 < t[2] && t[0] < x + w / 2 && y + dy - 8 < t[3] && t[1] < y + dy + 8).length;
    const dy = [...spots].sort((p, q) => hit(p) - hit(q))[0], ly = y + dy;
    if (hit(dy) && !chosen && onBoard) continue; // no clear spot: the name shows on hover and when selected
    taken.push([x - w / 2, ly - 8, x + w / 2, ly + 8]);
    if (onBoard) { ctx.fillStyle = chosen ? '#11181b' : 'rgba(250,248,243,.96)'; roundRect(ctx, x - w / 2, ly - 8, w, 16, 4); ctx.fill(); }
    ctx.fillStyle = onBoard && !chosen ? '#22292c' : chosen ? '#ffffff' : '#c3cdd1'; ctx.fillText(words, x, ly + 0.5);
  }
  ctx.restore();
}

/** Wavefronts + beam pattern emanating from placed wireless parts. */
function drawWirelessOverlay(ctx: CanvasRenderingContext2D, now: number): void {
  const emitters = state.comps.filter((c) =>
    ['antenna', 'wifi-module', 'ble-module', 'rf-module'].includes(c.type));
  const elements = state.comps.filter((c) => c.type === 'array-element');
  ctx.save();
  if (state.running && !reducedMotion) {
    for (const c of emitters) {
      const powered = c.type === 'antenna' || nodeVoltage(c.pins[0]) - nodeVoltage(c.pins[1]) > 2.4;
      if (!powered) continue;
      const x = centre(c)[0]; const y = centre(c)[1] - 8;
      const col = state.mode === 'breadboard' ? (c.type === 'ble-module' ? '94,67,199' : c.type === 'rf-module' ? '150,84,0' : '16,92,160') : c.type === 'ble-module' ? '167,139,250' : c.type === 'rf-module' ? '245,158,11' : '56,189,248';
      for (let k = 0; k < 4; k++) {
        const r = ((now / 14 + k * 26) % 104) + 14;
        ctx.strokeStyle = `rgba(${col},${Math.max(0, 0.65 - r / 170)})`;
        ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.arc(x, y, r, -2.5, -0.65); ctx.stroke();
      }
    }
  }
  if (elements.length >= 2) {
    // Beam pattern from the placed elements' phases (array factor).
    const sorted = [...elements].sort((a, b) => a.x - b.x);
    const phases = sorted.map((c) => Number(c.params?.phaseDeg ?? 0));
    const step = phases.length > 1 ? (phases[phases.length - 1] - phases[0]) / (phases.length - 1) : 0;
    const spacingLambda = 0.5;
    // A rising phase means each element leads the one on its left, so the beam leans left.
    const steer = -Math.max(-80, Math.min(80, Math.asin(Math.max(-1, Math.min(1, (step * Math.PI / 180) / (2 * Math.PI * spacingLambda)))) * 180 / Math.PI));
    const cx = sorted.reduce((a, c) => a + centre(c)[0], 0) / sorted.length;
    const cy = Math.min(...sorted.map((c) => centre(c)[1])) - 26;
    const R = 150;
    const cfg = { elements: sorted.length, spacingLambda, steerDeg: steer, taper: 'uniform' as const };
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    for (let a = -90; a <= 90; a += 1) {
      const v = arrayFactor(cfg, a);
      const rad = ((a - 90) * Math.PI) / 180;
      ctx.lineTo(cx + Math.cos(rad) * R * v, cy + Math.sin(rad) * R * v);
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(45,212,191,.20)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(45,212,191,.9)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = 'rgba(167,243,234,.95)';
    ctx.font = '500 13px "IBM Plex Sans Variable", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`Beam at ${Math.round(steer) || 0}°, phase step ${Math.round(step) || 0}°`, cx, cy - R - 8);
  }
  // Tank resonance readout near L+C pairs sharing a node.
  const tankL = state.comps.find((c) => c.type === 'inductor' && c.value < 1e-5);
  const tankC = tankL && state.comps.find((c) => c.type === 'capacitor' && c.value < 1e-9 && c.pins.some((n) => tankL.pins.includes(n)));
  if (tankL && tankC) {
    const f = lcResonanceHz(tankL.value, tankC.value);
    ctx.font = '500 12px "IBM Plex Sans Variable", sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const label = f >= 1e6 ? `${(f / 1e6).toFixed(1)} MHz` : `${(f / 1e3).toFixed(1)} kHz`;
    const words = `Tuned to ${label}`, w = ctx.measureText(words).width + 14, x = (centre(tankL)[0] + centre(tankC)[0]) / 2, y = state.mode === 'breadboard' ? 178 : Math.min(centre(tankL)[1], centre(tankC)[1]) - 30;
    ctx.fillStyle = '#ffc24d'; roundRect(ctx, x - w / 2, y - 9, w, 18, 5); ctx.fill(); ctx.fillStyle = '#1d1503'; ctx.fillText(words, x, y + 0.5);
  }
  ctx.restore();
}

function drawSmoke(ctx: CanvasRenderingContext2D): void {
  for (let k = smoke.length - 1; k >= 0; k--) {
    const s = smoke[k];
    s.t += 0.016;
    if (s.t > 2.4) { smoke.splice(k, 1); continue; }
    const rise = s.t * 46;
    const wob = Math.sin((s.t * 3 + s.seed * 9)) * 9;
    const r = 5 + s.t * 15;
    const alpha = Math.max(0, 0.5 - s.t * 0.2);
    const flame = s.t < 0.55;
    ctx.fillStyle = flame ? `rgba(249,115,22,${alpha + 0.25})` : `rgba(90,90,95,${alpha})`;
    ctx.beginPath();
    ctx.arc(s.x + wob, s.y - rise, flame ? r * 0.55 : r, 0, Math.PI * 2);
    ctx.fill();
  }
}

function fmtCurrent(i: number): string {
  const a = Math.abs(i);
  if (a < 1e-6) return '0 µA';
  if (a < 1e-3) return `${(i * 1e6).toFixed(0)} µA`;
  if (a < 1) return `${(i * 1000).toFixed(1)} mA`;
  return `${i.toFixed(2)} A`;
}
function fmtVolts(v: number): string { return `${(Math.abs(v) < 0.005 ? 0 : v).toFixed(2)} V`; }
function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));
}


/* ---------------- tap probing (A/B) ----------------
 * Arm probe A or B in the probe bar, then click/tap any node, wire or
 * component pin: the marker persists on the canvas and the readout
 * shows live node voltage, branch currents and power straight from
 * the solver result, plus the A-B differential. Hover (desktop)
 * previews the nearest node/part without arming anything. */
interface TapProbe { node: string; x: number; y: number; compId: string | null }
const tapProbes: { A: TapProbe | null; B: TapProbe | null } = { A: null, B: null };
let probeArm: 'A' | 'B' | null = null;
let lastProbeUiMs = 0;

function drawProbeMarkers(ctx: CanvasRenderingContext2D): void {
  for (const key of ['A', 'B'] as const) {
    const probe = tapProbes[key];
    if (!probe) continue;
    const color = key === 'A' ? '#fbbf24' : '#38bdf8';
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.arc(probe.x, probe.y, 11, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(probe.x - 16, probe.y); ctx.lineTo(probe.x - 6, probe.y);
    ctx.moveTo(probe.x + 6, probe.y); ctx.lineTo(probe.x + 16, probe.y);
    ctx.moveTo(probe.x, probe.y - 16); ctx.lineTo(probe.x, probe.y - 6);
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(probe.x + 13, probe.y - 13, 9, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#0a121a';
    ctx.font = 'bold 11px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(key, probe.x + 13, probe.y - 9);
    const label = `${probe.node} ${fmtVolts(nodeVoltage(probe.node))}`;
    ctx.font = '11px "IBM Plex Mono", monospace';
    const w = ctx.measureText(label).width + 12;
    const lx = Math.max(4, Math.min(VIEW_W - w - 4, probe.x - w / 2));
    const ly = probe.y > 70 ? probe.y - 44 : probe.y + 20;
    ctx.fillStyle = 'rgba(6,14,20,.88)';
    roundRect(ctx, lx, ly, w, 19, 6); ctx.fill();
    ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = '#e8f6f8';
    ctx.fillText(label, lx + w / 2, ly + 13.5);
    ctx.restore();
  }
}

/** Resolve a canvas tap to the nearest pin/node (or part pin 0). */
function probeTargetAt(x: number, y: number): TapProbe | null {
  let best: TapProbe | null = null;
  let bestD = 72;
  for (const c of state.comps) {
    c.pins.forEach((node, k) => {
      const [lx, ly] = pinPos(c, k);
      const d = Math.hypot(lx - x, ly - y);
      if (d < bestD) { bestD = d; best = { node, x: lx, y: ly, compId: c.id }; }
    });
    if (c.type === 'wire') {
      const [x1, y1] = pinPos(c, 0);
      const [x2, y2] = pinPos(c, 1);
      const [mx, my] = state.mode === 'breadboard' ? centre(c) : [x2, y1]; // the middle of a jumper, the corner of a grid wire
      const d = Math.hypot(mx - x, my - y);
      if (d < bestD) {
        bestD = d;
        const nearFirst = Math.hypot(x1 - x, y1 - y) <= Math.hypot(x2 - x, y2 - y);
        best = { node: c.pins[nearFirst ? 0 : 1], x: mx, y: my, compId: c.id };
      }
    }
  }
  if (!best) {
    const c = compAt(x, y);
    if (c) {
      const [lx, ly] = pinPos(c, 0);
      best = { node: c.pins[0], x: lx, y: ly, compId: c.id };
    }
  }
  return best;
}

function setTapProbe(key: 'A' | 'B', probe: TapProbe | null): void {
  tapProbes[key] = probe;
  if (probe && key === 'A') {
    state.probeNode = probe.node;
    scopeHistory.length = 0;
    refreshProbeOptions();
  }
  updateProbeReadout();
}

function fmtPower(w: number): string {
  const a = Math.abs(w);
  if (a < 1e-6) return '0 µW';
  if (a < 1e-3) return `${(w * 1e6).toFixed(0)} µW`;
  if (a < 1) return `${(w * 1000).toFixed(1)} mW`;
  return `${w.toFixed(2)} W`;
}

function updateProbeReadout(): void {
  const host = document.getElementById('probe-read');
  if (!host) return;
  const r = state.result;
  const line = (key: 'A' | 'B'): string => {
    const probe = tapProbes[key];
    if (!probe) return '';
    if (!r) return `<span class="probe-key ${key.toLowerCase()}">${key}</span> ${escapeHtml(probe.node)} — press Run`;
    const reading = probeReading(r, state.comps, probe.node);
    const branches = reading.branches.slice(0, 4)
      .map((b) => `${escapeHtml(b.label)} ${fmtCurrent(b.current)} · ${fmtPower(b.power)}`)
      .join(' &nbsp;|&nbsp; ');
    return `<span class="probe-key ${key.toLowerCase()}">${key}</span> <b>${escapeHtml(probe.node)}</b> ` +
      `<span class="readout">${fmtVolts(reading.voltageA)}</span>` +
      (branches ? `<span class="note"> ${branches}</span>` : '');
  };
  let diff = '';
  if (tapProbes.A && tapProbes.B && r) {
    const reading = probeReading(r, state.comps, tapProbes.A.node, tapProbes.B.node);
    diff = `<div class="probe-diff">A − B = <span class="readout">${fmtVolts(reading.differential ?? 0)}</span></div>`;
  }
  host.innerHTML = `<div>${line('A')}</div><div>${line('B')}</div>${diff}`;
}

function initProbeBar(): void {
  const arm = (key: 'A' | 'B' | null) => {
    probeArm = probeArm === key ? null : key;
    for (const k of ['a', 'b'] as const) {
      document.getElementById(`probe-arm-${k}`)?.setAttribute(
        'aria-pressed', String(probeArm === k.toUpperCase()));
    }
    const hint = document.getElementById('probe-hint');
    if (hint) hint.textContent = probeArm
      ? `probe ${probeArm} armed — tap any node, wire or pin on the canvas`
      : 'arm A or B, then tap the canvas · hover previews · values are live from the solver';
  };
  document.getElementById('probe-arm-a')?.addEventListener('click', () => arm('A'));
  document.getElementById('probe-arm-b')?.addEventListener('click', () => arm('B'));
  document.getElementById('probe-wave-a')?.addEventListener('click', () => {
    if (tapProbes.A) { expandPanel('wave'); addWaveSignal('node', tapProbes.A.node); bus.write(`[probe] A node ${tapProbes.A.node} -> wave viewer\n`); }
  });
  document.getElementById('probe-wave-b')?.addEventListener('click', () => {
    if (tapProbes.B) { expandPanel('wave'); addWaveSignal('node', tapProbes.B.node); bus.write(`[probe] B node ${tapProbes.B.node} -> wave viewer\n`); }
  });
  document.getElementById('probe-clear')?.addEventListener('click', () => {
    tapProbes.A = null; tapProbes.B = null; arm(null); updateProbeReadout();
  });
  updateProbeReadout();
}

/* ---------------- interaction ---------------- */

function canvasPos(e: { clientX: number; clientY: number }): [number, number] {
  const canvas = $('bench-canvas') as HTMLCanvasElement;
  const rect = canvas.getBoundingClientRect();
  return [
    ((e.clientX - rect.left) / rect.width) * VIEW_W,
    ((e.clientY - rect.top) / rect.height) * viewH(),
  ];
}

function compAt(x: number, y: number): UiComp | null {
  let best: UiComp | null = null;
  let bestD = state.mode === 'breadboard' ? 34 : 46;
  for (const c of state.comps) {
    const d = Math.hypot(centre(c)[0] - x, centre(c)[1] - y);
    if (d < bestD) { bestD = d; best = c; }
    if (c.type === 'wire') {
      const [x1, y1] = pinPos(c, 0);
      const [x2, y2] = pinPos(c, 1);
      const [mx, my] = state.mode === 'breadboard' ? [(x1 + x2) / 2, (y1 + y2) / 2] : [x2, y1];
      const dm = Math.hypot(mx - x, my - y);
      if (dm < bestD) { bestD = dm; best = c; }
    }
  }
  return best;
}

function nearestNode(x: number, y: number): { node: string; gx: number; gy: number } | null {
  let best: { node: string; gx: number; gy: number } | null = null;
  let bestD = 60;
  for (const c of state.comps) {
    c.pins.forEach((node, k) => {
      const [lx, ly] = pinPos(c, k);
      const d = Math.hypot(lx - x, ly - y);
      if (d < bestD) { bestD = d; best = { node, gx: c.x, gy: c.y }; }
    });
  }
  return best;
}


function updateHover(e: PointerEvent): void {
  const tip = document.getElementById('probe-hover');
  if (!tip) return;
  const [x, y] = canvasPos(e);
  const target = state.mode === 'breadboard' && !spotAt(x, y)?.node && !compAt(x, y) ? null : probeTargetAt(x, y);
  const shell = document.querySelector('.canvas-shell') as HTMLElement | null;
  if (!target || !shell || (target.compId === state.selectedId && document.getElementById('knob-popup'))) { tip.hidden = true; return; }
  const comp = state.comps.find((c) => c.id === target.compId);
  const r = state.result;
  tip.innerHTML = `<b>${escapeHtml(target.node)}</b> ${fmtVolts(nodeVoltage(target.node))}` +
    (comp ? `<br>${escapeHtml(comp.label)} · ${fmtCurrent(r?.currents[comp.id] ?? 0)} · ${fmtPower(r?.powers[comp.id] ?? 0)}` : '');
  const rect = ($('bench-canvas') as HTMLCanvasElement).getBoundingClientRect();
  const shellRect = shell.getBoundingClientRect();
  const left = ((x / VIEW_W) * rect.width) + (rect.left - shellRect.left);
  const top = ((y / viewH()) * rect.height) + (rect.top - shellRect.top);
  tip.style.left = `${Math.max(4, Math.min(shellRect.width - 190, left + 14))}px`;
  tip.style.top = `${Math.max(4, top - 52)}px`;
  tip.hidden = false;
}

let dragComp: UiComp | null = null;

/* ---- working on the breadboard ---- */
const benchUndo: string[] = [];
const newWire = () => `wire-${++uid}`;
function rememberBench(): void { benchUndo.push(JSON.stringify(state.comps)); if (benchUndo.length > 60) benchUndo.shift(); }
function afterEdit(): void { loadSolver(); renderControlStrip(); renderInspector(); refreshPinArt(); }
function undoBench(): void { const s = benchUndo.pop(); if (!s) return; state.comps = JSON.parse(s) as UiComp[]; state.selectedId = null; selectedLink = null; afterEdit(); }
function pullJumper(): void {
  const l = benchLinks().find((q) => linkId(q) === selectedLink); if (!l) return;
  rememberBench(); bb.pull(state.comps, benchLinks(), l, `n-${++uid}`); selectedLink = null; state.selectedId = null; afterEdit();
}
/** The hole or board pin under a point, and the node there if any. */
function spotAt(x: number, y: number): { hole?: bb.Hole; pin?: string; node?: string; at: [number, number] } | null {
  for (const pin of Object.keys(boardLayout(state.board).pins)) { const h = headerXY(pin)!; if (Math.hypot(h[0] - x, h[1] - y) < 11) return { pin, node: `pin:${pin}`, at: h }; }
  const col = Math.round((x - bb.holeXY([0, 0])[0]) / bb.PITCH); if (col < 0 || col > 62) return null;
  let row = -1, low = 8.5; bb.ROWS.forEach((ry, r) => { if (Math.abs(ry - y) < low) { low = Math.abs(ry - y); row = r; } });
  if (row < 0) return null;
  const hole: bb.Hole = [col, row]; return { hole, node: bb.nodesByGroup(state.comps).get(bb.groupOf(hole)) ?? linkNode(bb.groupOf(hole)), at: bb.holeXY(hole) };
}
const linkNode = (g: string): string | undefined => { const l = benchLinks().find((q) => q.ga === g || q.gb === g); return !l ? undefined : l.wire ? state.comps.find((c) => c.id === l.wire)?.pins[l.ga === g ? 0 : 1] : l.node; };
function linkAt(x: number, y: number): bb.Link | null {
  let best: bb.Link | null = null, low = 6;
  for (const l of benchLinks()) { const [cx, cy] = linkCtrl(l); for (let k = 0; k <= 30; k++) { const t = k / 30, m = 1 - t, d = Math.hypot(m * m * l.a[0] + 2 * m * t * cx + t * t * l.b[0] - x, m * m * l.a[1] + 2 * m * t * cy + t * t * l.b[1] - y); if (d < low) { low = d; best = l; } } }
  return best;
}
let dragFrom: { at: bb.Hole; x: number; y: number; before: string; moved: boolean } | null = null;
function benchDown(e: PointerEvent, x: number, y: number): void {
  const spot = spotAt(x, y), part = state.comps.filter((c) => c.type !== 'wire').find((c) => { const [cx, cy] = centre(c); return Math.abs(cx - x) < 26 && Math.abs(cy - y) < 24; });
  if (wireDrag) { finishWire(spot); return; }
  if (state.wireFromPin) { const pin = state.wireFromPin; state.wireFromPin = null; refreshPinArt(); if (spot?.node && spot.node !== `pin:${pin}`) { rememberBench(); bb.connect(state.comps, `pin:${pin}`, spot.node, newWire()); afterEdit(); } return; }
  selectedLink = null;
  if (part) {
    state.selectedId = part.id; dragComp = part; dragFrom = { at: [...(part.at ?? [0, 2])] as bb.Hole, x, y, before: JSON.stringify(state.comps), moved: false };
    try { ($('bench-canvas') as HTMLCanvasElement).setPointerCapture(e.pointerId); } catch { /* synthetic events have no pointer */ }
    renderInspector(); if (part.type === 'switch' || part.type === 'button') actuate(part, true); return;
  }
  const link = spot?.pin || (spot?.node && benchLinks().every((l) => Math.hypot(l.a[0] - x, l.a[1] - y) > 7 && Math.hypot(l.b[0] - x, l.b[1] - y) > 7)) ? null : linkAt(x, y);
  if (spot?.node && !link) { wireDrag = { node: spot.node, from: spot.at, to: [x, y], moved: false }; state.selectedId = null; renderInspector(); return; }
  const l = link ?? linkAt(x, y); state.selectedId = l?.wire ?? null; if (l) selectedLink = linkId(l); renderInspector();
}
function finishWire(spot: ReturnType<typeof spotAt>): void {
  const w = wireDrag; wireDrag = null; if (!w || !spot?.node || spot.node === w.node) return;
  rememberBench(); bb.connect(state.comps, w.node, spot.node, newWire()); afterEdit();
}
function benchMove(e: PointerEvent): void {
  const [x, y] = canvasPos(e), canvas = $('bench-canvas');
  if (wireDrag) { wireDrag.to = [x, y]; if (Math.hypot(x - wireDrag.from[0], y - wireDrag.from[1]) > 12) wireDrag.moved = true; }
  if (dragComp && dragFrom) {
    if (!dragFrom.moved && Math.hypot(x - dragFrom.x, y - dragFrom.y) < 7) return;
    const others = state.comps.filter((c) => c.type !== 'wire' && c !== dragComp && c.at);
    const rows = bb.ROWS.slice(0, 10), wantY = rows[dragFrom.at[1]] + y - dragFrom.y; const col = dragFrom.at[0] + Math.round((x - dragFrom.x) / bb.PITCH);
    const row = rows.map((ry, r) => [Math.abs(ry - wantY), r]).sort((a, b) => a[0] - b[0]).map(([, r]) => r).find((r) => bb.fits(dragComp!, [col, r], others));
    if (row !== undefined && (col !== dragComp.at![0] || row !== dragComp.at![1])) { dragComp.at = [col, row]; dragFrom.moved = true; hideKnobPopup(); }
    canvas.style.cursor = 'grabbing'; return;
  }
  const spot = spotAt(x, y); benchHover = spot?.hole ?? null;
  canvas.style.cursor = spot?.node ? 'crosshair' : compAt(x, y) || linkAt(x, y) ? 'pointer' : 'default';
  if (e.pointerType === 'mouse') updateHover(e);
}
function benchUp(e: PointerEvent): void {
  const [x, y] = canvasPos(e);
  if (wireDrag?.moved) finishWire(spotAt(x, y));
  if (dragComp && dragFrom?.moved) { benchUndo.push(dragFrom.before); bb.plugIn(state.comps, dragComp, newWire); afterEdit(); }
  dragFrom = null;
}

function initCanvas(): void {
  const canvas = $('bench-canvas') as HTMLCanvasElement;
  canvas.addEventListener('pointerdown', (e) => {
    const [x, y] = canvasPos(e);
    const gx = Math.round((x - OX) / UNIT);
    const gy = Math.round((y - OY) / UNIT);
    if (state.placingType) {
      placeComp(state.placingType, gx, gy, [x, y]);
      return;
    }
    if (state.mode === 'breadboard' && !probeArm && !e.altKey) { benchDown(e, x, y); return; }
    if (state.wireFromPin) {
      const target = nearestNode(x, y);
      if (target) {
        const pin = state.wireFromPin;
        state.comps.push({
          id: `wire-${++uid}`, type: 'wire', x: 1, y: Math.max(0, gy - 2),
          x2: target.gx, y2: target.gy, value: 0.05,
          label: `jumper ${pin}`, color: '#f59e0b',
          pins: [`pin:${pin}`, target.node],
        });
        state.wireFromPin = null;
        refreshPinArt();
        loadSolver();
        renderControlStrip();
        return;
      }
    }
    if (probeArm) {
      const target = probeTargetAt(x, y);
      if (target) {
        setTapProbe(probeArm, target);
        bus.write(`[probe ${probeArm}] ${target.node} = ${fmtVolts(nodeVoltage(target.node))}\n`);
        // Advance A -> B for a quick differential pair, then disarm.
        probeArm = probeArm === 'A' && !tapProbes.B ? 'B' : null;
        for (const k of ['a', 'b'] as const) {
          document.getElementById(`probe-arm-${k}`)?.setAttribute(
            'aria-pressed', String(probeArm === k.toUpperCase()));
        }
        const hint = document.getElementById('probe-hint');
        if (hint) hint.textContent = probeArm
          ? `probe ${probeArm} armed — tap a second node for the A-B differential`
          : 'probes placed — markers persist; arm again to move one';
        return;
      }
    }
    if (e.altKey) {
      const target = nearestNode(x, y);
      if (target) { addWaveSignal('node', target.node); bus.write(`[wave] added node ${target.node}\n`); return; }
    }
    const c = compAt(x, y);
    if (c) {
      state.selectedId = c.id;
      dragComp = c;
      renderInspector();
      // Tactile: clicking a switch/button on canvas actuates it.
      if (c.type === 'switch' || c.type === 'button') actuate(c, true);
    } else {
      state.selectedId = null;
      renderInspector();
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (state.mode === 'breadboard') { benchMove(e); return; }
    if (e.pointerType === 'mouse' && !dragComp) updateHover(e);
    if (!dragComp || dragComp.type === 'switch' || dragComp.type === 'button') return;
    const [x, y] = canvasPos(e);
    dragComp.x = Math.max(0, Math.round((x - OX) / UNIT));
    dragComp.y = Math.max(0, Math.round((y - OY) / UNIT));
  });
  canvas.addEventListener('touchstart', (e) => {
    const t = e.touches[0], [x, y] = canvasPos(t);
    if (state.placingType || wireDrag || spotAt(x, y)?.node || compAt(x, y)) e.preventDefault();
  }, { passive: false });
  const release = () => {
    if (dragComp && (dragComp.type === 'button') && dragComp.params?.momentary) actuate(dragComp, false);
    dragComp = null;
  };
  canvas.addEventListener('pointerup', (e) => { if (state.mode === 'breadboard') benchUp(e); release(); });
  canvas.addEventListener('pointerleave', () => {
    benchHover = null;
    release();
    const tip = document.getElementById('probe-hover');
    if (tip) tip.hidden = true;
  });
  document.addEventListener('keydown', (e) => {
    const target = e.target as HTMLElement;
    if (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT' || target.tagName === 'SELECT') return;
    const c = state.comps.find((x) => x.id === state.selectedId);
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { undoBench(); e.preventDefault(); return; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && selectedLink) { pullJumper(); return; }
    if (!c) return;
    if (e.key === 'r' || e.key === 'R') {
      if (state.mode === 'breadboard') { if (c.type !== 'wire') { rememberBench(); c.rot = c.rot === 180 ? 0 : 180; bb.plugIn(state.comps, c, newWire); loadSolver(); renderControlStrip(); } }
      else c.rot = ((c.rot ?? 0) + 90) % 360;
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      rememberBench();
      rememberBench();
    state.comps = state.comps.filter((x) => x.id !== c.id);
      state.selectedId = null;
      loadSolver();
      renderControlStrip();
      renderInspector();
    }
  });
}

function placeComp(name: string, gx: number, gy: number, spot?: [number, number]): void {
  const item = paletteItem(name);
  if (!item) return;
  const id = `${item.type}-${++uid}`;
  const nodeFor = (k: number) => `n-${id}-${k}`;
  const pins = item.pins.map((_, k) => nodeFor(k));
  if (item.type === 'servo' || item.type.endsWith('-module')) pins[0] = 'rail', pins[1] = 'gnd';
  if (item.type === 'opamp' || item.type === 'comparator') { pins[3] = 'rail'; pins[4] = 'gnd'; }
  if (item.type === 'logic') { pins[3] = 'rail'; pins[4] = 'gnd'; }
  if (item.type === 'dff') { pins[4] = 'rail'; pins[5] = 'gnd'; }
  if (item.type === 'timer555' || item.type === 'hall') { pins[0] = 'rail'; pins[1] = 'gnd'; }
  if (item.type === 'xtal-osc') { pins[1] = 'rail'; pins[2] = 'gnd'; }
  if (item.type === 'regulator') { pins[0] = 'rail'; pins[1] = 'gnd'; }
  const comp: UiComp = {
    id, type: item.type as UiComp['type'], x: gx, y: gy,
    x2: gx + 3, y2: gy, value: item.value, label: item.name,
    color: item.color, pins, params: { ...(item.params ?? {}) },
  };
  rememberBench();
  if (state.mode === 'breadboard' && spot) {
    // The free place nearest the click, then whatever shares its columns.
    const others = state.comps.filter((c) => c.type !== 'wire' && c.at); let best: bb.Hole | null = null, low = Infinity;
    for (let r = 0; r < 10; r++) for (let c = 0; c < 63; c++) { const [mx, my] = bb.centreOf({ ...comp, at: [c, r] }); const d = Math.hypot(mx - spot[0], my - spot[1]); if (d < low && bb.fits(comp, [c, r], others)) { low = d; best = [c, r]; } }
    if (!best) { benchUndo.pop(); state.placingType = null; renderPalette(); bus.write('[bench] no free place left on the breadboard\n'); return; }
    comp.at = best;
  }
  state.comps.push(comp);
  if (comp.at) bb.plugIn(state.comps, comp, newWire);
  state.selectedId = id;
  state.placingType = null;
  renderPalette();
  loadSolver();
  renderControlStrip();
  renderInspector();
}

/** Switch/button actuation with contact bounce into the solver. */
const bounceTimers = new Map<string, number>();
function actuate(c: UiComp, press: boolean): void {
  const isButton = c.type === 'button';
  const momentary = isButton && c.params?.momentary !== false && c.params?.kind !== 'latching';
  let target: boolean;
  if (momentary) target = press;
  else {
    if (!press) return;
    target = !(c.params?.closed === true);
    c.params = { ...(c.params ?? {}), closed: target };
  }
  clickSound();
  const t0 = performance.now();
  const tick = () => {
    const ms = performance.now() - t0;
    const closed = bounceClosed(target, ms, 6);
    solverUpdate(c.id, { state: { closed: closed ? 1 : 0 } });
    // Stamp the bounce pattern into the wave viewer at sub-ms spacing
    // so the chatter is visible even though frames are ~16 ms.
    if (!waveView.paused) {
      for (const sig of waveSignals) {
        if (sig.kind === 'state' && sig.ref === c.id) {
          for (let k = 0; k <= 6; k++) {
            sig.buf.push(state.simTime + k / 1000, bounceClosed(target, k, 6) ? 1 : 0);
          }
        }
      }
    }
    if (ms < 8) bounceTimers.set(c.id, requestAnimationFrame(tick) as unknown as number);
    else solverUpdate(c.id, { state: { closed: target ? 1 : 0 } });
  };
  tick();
  renderControlStrip();
}

/* ---------------- dial knobs + inspector ---------------- */

interface DialOpts {
  label: string;
  spec: DialSpec;
  value: number;
  snapDefault?: boolean;
  onChange: (value: number) => void;
}

/**
 * Big tactile rotary dial: drag (mouse/touch), scroll, arrows.
 * Skeuomorphic knurled rim + neumorphic body; OLED value readout;
 * E24 detent snap toggle, fine toggle, direct numeric entry.
 */
function makeDial(opts: DialOpts): HTMLElement {
  let value = clampDial(opts.spec, opts.value);
  let snap = opts.snapDefault ?? opts.spec.eSeries;
  let fine = false;
  const wrap = document.createElement('div');
  wrap.className = 'dial-wrap';
  wrap.innerHTML = `
    <div class="dial-head"><span class="dial-label">${escapeHtml(opts.label)}</span>
      <span class="dial-readout" aria-live="off">${formatEng(value, opts.spec.unit)}</span></div>
    <div class="dial-body">
      <button type="button" class="dial-step" data-dir="-1" aria-label="Decrease ${escapeHtml(opts.label)}">−</button>
      <div class="dial-knob" role="slider" tabindex="0"
        aria-label="${escapeHtml(opts.label)} dial. Drag, scroll, or use arrow keys."
        aria-valuemin="${opts.spec.min}" aria-valuemax="${opts.spec.max}"
        aria-valuenow="${value}" aria-valuetext="${formatEng(value, opts.spec.unit)}">
        <span class="dial-ticks" aria-hidden="true"></span>
        <span class="dial-pointer" aria-hidden="true"></span>
        <span class="dial-cap" aria-hidden="true"></span>
      </div>
      <button type="button" class="dial-step" data-dir="1" aria-label="Increase ${escapeHtml(opts.label)}">+</button>
    </div>
    <div class="dial-controls">
      ${opts.spec.eSeries ? `<button type="button" class="chip-btn dial-snap" aria-pressed="${snap}" title="Snap to standard values you can buy">E24 snap</button>` : ''}
      <button type="button" class="chip-btn dial-fine" aria-pressed="false" title="Fine adjustment">fine</button>
      <input class="dial-entry" type="text" inputmode="decimal" aria-label="Type a value, e.g. 4k7"
        placeholder="4k7" value="${formatEng(value, opts.spec.unit)}" />
    </div>`;
  wrap.dataset.dialLabel = opts.label;
  const knob = wrap.querySelector('.dial-knob') as HTMLElement;
  const pointer = wrap.querySelector('.dial-pointer') as HTMLElement;
  const readout = wrap.querySelector('.dial-readout') as HTMLElement;
  const entry = wrap.querySelector('.dial-entry') as HTMLInputElement;

  const paint = () => {
    pointer.style.transform = `rotate(${valueToAngle(opts.spec, value)}deg)`;
    readout.textContent = formatEng(value, opts.spec.unit);
    knob.setAttribute('aria-valuenow', String(value));
    knob.setAttribute('aria-valuetext', formatEng(value, opts.spec.unit));
    if (document.activeElement !== entry) entry.value = formatEng(value, opts.spec.unit);
  };
  const set = (next: number, click = false) => {
    const clamped = clampDial(opts.spec, next);
    if (clamped === value) { paint(); return; }
    value = clamped;
    paint();
    if (click) clickSound();
    opts.onChange(value);
    // Keep twin dials (inspector dock + pop-up knob) in sync.
    document.querySelectorAll<HTMLElement>('.dial-wrap').forEach((w) => {
      if (w !== wrap && w.dataset.dialLabel === opts.label) {
        (w as unknown as { __setValue?: (v: number) => void }).__setValue?.(value);
      }
    });
  };
  paint();
  (wrap as unknown as { __setValue: (v: number) => void }).__setValue = (v: number) => { value = clampDial(opts.spec, v); paint(); };

  knob.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    knob.setPointerCapture(e.pointerId);
    knob.classList.add('grabbing');
    const rect = knob.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const angleOf = (ev: PointerEvent) =>
      Math.atan2(ev.clientX - cx, -(ev.clientY - cy)) * 180 / Math.PI;
    let lastPointer = angleOf(e);
    let knobAngle = valueToAngle(opts.spec, value);
    const move = (ev: PointerEvent) => {
      const a = angleOf(ev);
      let delta = a - lastPointer;
      if (delta > 180) delta -= 360;
      if (delta < -180) delta += 360;
      lastPointer = a;
      knobAngle = Math.max(-135, Math.min(135, knobAngle + delta * (fine ? 0.15 : 1)));
      const next = dialFromAngle(opts.spec, knobAngle, { snap: snap && !fine });
      if (next !== value) set(next, snap);
      else { pointer.style.transform = `rotate(${knobAngle}deg)`; }
    };
    const up = () => {
      knob.classList.remove('grabbing');
      knob.removeEventListener('pointermove', move);
      knob.removeEventListener('pointerup', up);
      paint();
    };
    knob.addEventListener('pointermove', move);
    knob.addEventListener('pointerup', up);
  });
  knob.addEventListener('wheel', (e) => {
    e.preventDefault();
    set(dialStep(opts.spec, value, e.deltaY < 0 ? 1 : -1, { snap, fine: fine || e.shiftKey }), snap);
  }, { passive: false });
  knob.addEventListener('keydown', (e) => {
    const step = (dir: 1 | -1, f = fine) => {
      set(dialStep(opts.spec, value, dir, { snap, fine: f }), snap);
      e.preventDefault();
    };
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') step(1, fine || e.shiftKey);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') step(-1, fine || e.shiftKey);
    else if (e.key === 'PageUp') step(1, false);
    else if (e.key === 'PageDown') step(-1, false);
    else if (e.key === 'Home') { set(opts.spec.min); e.preventDefault(); }
    else if (e.key === 'End') { set(opts.spec.max); e.preventDefault(); }
  });
  wrap.querySelectorAll('.dial-step').forEach((btn) => {
    btn.addEventListener('click', () => {
      set(dialStep(opts.spec, value, Number((btn as HTMLElement).dataset.dir) as 1 | -1, { snap, fine }), snap);
    });
  });
  wrap.querySelector('.dial-snap')?.addEventListener('click', (e) => {
    snap = !snap;
    (e.currentTarget as HTMLElement).setAttribute('aria-pressed', String(snap));
    if (snap) set(snapE(value));
  });
  wrap.querySelector('.dial-fine')?.addEventListener('click', (e) => {
    fine = !fine;
    (e.currentTarget as HTMLElement).setAttribute('aria-pressed', String(fine));
  });
  entry.addEventListener('change', () => {
    const parsed = parseEng(entry.value);
    if (Number.isFinite(parsed) && parsed > 0) {
      set(snap && opts.spec.eSeries ? snapE(parsed) : parsed);
    } else {
      entry.value = formatEng(value, opts.spec.unit);
    }
  });
  return wrap;
}

/** Relabel a part with its dialled value, keeping descriptive suffix. */
function relabelValue(c: UiComp, spec: DialSpec): void {
  const suffix = c.label.replace(/^[\d.]+\s*(MΩ|kΩ|Ω|µF|nF|pF|F|mH|µH|nH|H|V)\s*/u, '');
  const base = formatEng(c.value, spec.unit);
  c.label = suffix && !/^\d/.test(suffix) ? `${base} ${suffix}` : base;
}


/* ---------------- pop-up knob card ----------------
 * Selecting a component pops a floating knob card anchored near it on
 * the canvas: the same tactile dial as the inspector (synced both
 * ways) plus one-tap standard-value chips. Esc / outside click /
 * close button dismisses; on small screens it becomes a bottom sheet.
 */

function hideKnobPopup(): void {
  document.getElementById('knob-popup')?.remove();
}

function renderKnobPopup(c: UiComp): void {
  hideKnobPopup();
  const spec = DIAL_SPECS[c.type];
  const isDiode = c.type === 'diode' || c.type === 'led';
  const hasParamDials = (PARAM_DIALS[c.type] ?? []).length > 0;
  if (!spec && !isDiode && !hasParamDials && c.type !== 'timer555' && c.type !== 'logic') return;
  const shell = document.querySelector('.canvas-shell') as HTMLElement | null;
  const canvas = $('bench-canvas') as HTMLCanvasElement;
  if (!shell || !canvas) return;
  const card = document.createElement('div');
  card.id = 'knob-popup';
  card.className = 'knob-popup';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', `${c.label} value pop-up`);
  // Anchor near the component, clamped inside the shell so it never
  // covers the part itself: prefer above, flip below near the top.
  const rect = canvas.getBoundingClientRect();
  const cx = (centre(c)[0] / VIEW_W) * rect.width;
  const cardW = 300;
  // Beside the part, on the side with more room, so the circuit stays in view.
  card.style.left = `${cx < rect.width / 2 ? Math.min(rect.width - cardW - 8, Math.max(cx + 220, rect.width - cardW - 24)) : Math.max(8, Math.min(24, cx - cardW - 60))}px`;
  card.style.top = '20px';

  const head = document.createElement('div');
  head.className = 'knob-popup-head';
  head.innerHTML = `<span class="insp-thumb" id="popup-thumb">${partThumbnail(c.type, { ...(c.params ?? {}), value: c.value }, c.color)}</span>
    <b id="popup-title">${escapeHtml(c.label)}</b>
    <button type="button" class="chip-btn knob-popup-close" aria-label="Close value pop-up">✕</button>`;
  card.append(head);
  head.querySelector('.knob-popup-close')!.addEventListener('click', () => {
    hideKnobPopup();
    canvas.focus?.();
  });

  const refreshPopupThumb = () => {
    const t = document.getElementById('popup-thumb');
    if (t) t.innerHTML = partThumbnail(c.type, { ...(c.params ?? {}), value: c.value }, c.color);
    const title = document.getElementById('popup-title');
    if (title) title.textContent = c.label;
    const it = document.getElementById('insp-thumb');
    if (it) it.innerHTML = partThumbnail(c.type, { ...(c.params ?? {}), value: c.value }, c.color);
    const ititle = document.getElementById('insp-title');
    if (ititle) ititle.textContent = c.label;
  };

  if (spec) {
    card.append(makeDial({
      label: `${c.type} value`, spec, value: c.value,
      onChange: (v) => {
        c.value = v;
        relabelValue(c, spec);
        refreshPopupThumb();
        solverUpdate(c.id, { value: v });
        markActiveChip();
      },
    }));
    const chips = document.createElement('div');
    chips.className = 'knob-chips';
    chips.setAttribute('aria-label', 'Standard values');
    const markActiveChip = () => {
      chips.querySelectorAll<HTMLButtonElement>('.knob-chip').forEach((b) => {
        const v = Number(b.dataset.value);
        b.classList.toggle('active', Math.abs(v - c.value) / Math.max(v, 1e-12) < 0.01);
        b.setAttribute('aria-pressed', String(Math.abs(v - c.value) / Math.max(v, 1e-12) < 0.01));
      });
    };
    for (const v of STANDARD_VALUES[c.type] ?? []) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip-btn knob-chip';
      b.dataset.value = String(v);
      b.textContent = formatEng(v, spec.unit);
      b.addEventListener('click', () => {
        c.value = v;
        relabelValue(c, spec);
        refreshPopupThumb();
        solverUpdate(c.id, { value: v });
        // Sync both dials' knobs/readouts without rebuilding (keeps focus).
        document.querySelectorAll<HTMLElement>('.dial-wrap').forEach((w) => {
          if (w.dataset.dialLabel === `${c.type} value`) {
            (w as unknown as { __setValue?: (x: number) => void }).__setValue?.(v);
          }
        });
        markActiveChip();
      });
      chips.append(b);
    }
    if (chips.childElementCount) card.append(chips);
    markActiveChip();
  }

  appendParamDials(card, c, refreshPopupThumb);
  if (c.type === 'timer555' || c.type === 'logic') {
    const note = document.createElement('span');
    note.className = 'note';
    note.textContent = PART_NOTES[c.type] ?? '';
    card.append(note);
  }
  if (isDiode) {
    const chips = document.createElement('div');
    chips.className = 'knob-chips';
    chips.setAttribute('aria-label', 'Diode types');
    const currentId = String(c.params?.diodeType ?? (c.type === 'led' ? 'led-red' : 'silicon'));
    for (const d of DIODE_TYPES) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip-btn knob-chip' + (d.id === currentId ? ' active' : '');
      b.textContent = `${d.name} · ${d.vf.toFixed(2)} V`;
      b.setAttribute('aria-pressed', String(d.id === currentId));
      b.addEventListener('click', () => {
        c.params = {
          ...(c.params ?? {}), diodeType: d.id, vf: d.vf, n: d.n, rs: d.rs,
          ...(d.vz ? { vz: Number(c.params?.vz) > 0 ? Number(c.params?.vz) : d.vz } : { vz: 0 }),
        };
        if (d.color) c.color = d.color;
        c.label = d.name;
        solverUpdate(c.id, { params: { vf: d.vf, n: d.n, rs: d.rs, vz: Number(c.params.vz ?? 0) } });
        renderInspector(); // rebuilds inspector + this pop-up, synced
      });
      chips.append(b);
    }
    card.append(chips);
    const note = document.createElement('span');
    note.className = 'note';
    note.textContent = 'I-V curve + Zener dial in the inspector below.';
    card.append(note);
  }

  shell.append(card);
}

// Dismiss pop-up on outside click / Esc (selection itself is kept).
document.addEventListener('pointerdown', (e) => {
  const card = document.getElementById('knob-popup');
  if (!card) return;
  const t = e.target as HTMLElement;
  if (!card.contains(t) && t.id !== 'bench-canvas') hideKnobPopup();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') hideKnobPopup();
});


/** Param dials per new part type (inspector + pop-up share these). */
interface ParamDial { key: string; label: string; spec: DialSpec; def: number; note?: string }
const PARAM_DIALS: Record<string, ParamDial[]> = {
  opamp: [
    { key: 'gain', label: 'open-loop gain (simplified)', spec: { min: 100, max: 20000, log: true, unit: 'x', eSeries: false }, def: 2000 },
    { key: 'slewVus', label: 'slew rate (simplified)', spec: { min: 0.05, max: 20, log: true, unit: 'V/µs', eSeries: false }, def: 0.5 },
    { key: 'gbwMHz', label: 'gain-bandwidth (note only)', spec: { min: 0.1, max: 50, log: true, unit: 'MHz', eSeries: false }, def: 1 },
  ],
  comparator: [
    { key: 'hysteresis', label: 'hysteresis', spec: { min: 0, max: 1, log: false, unit: 'V', eSeries: false }, def: 0.05 },
  ],
  transformer: [
    { key: 'lm', label: 'magnetizing inductance (simplified)', spec: { min: 0.001, max: 10, log: true, unit: 'H', eSeries: true }, def: 0.5 },
  ],
  regulator: [
    { key: 'dropout', label: 'dropout voltage', spec: { min: 0.1, max: 3, log: false, unit: 'V', eSeries: false }, def: 2.0 },
    { key: 'limit', label: 'current limit', spec: { min: 0.05, max: 3, log: false, unit: 'A', eSeries: false }, def: 1.0 },
  ],
  thermistor: [
    { key: 'tempC', label: 'temperature', spec: { min: -20, max: 125, log: false, unit: '°C', eSeries: false }, def: 25 },
    { key: 'beta', label: 'beta constant', spec: { min: 2000, max: 6000, log: false, unit: 'K', eSeries: false }, def: 3950 },
  ],
  hall: [
    { key: 'fieldMt', label: 'magnetic field', spec: { min: -100, max: 100, log: false, unit: 'mT', eSeries: false }, def: 0 },
  ],
  photodiode: [
    { key: 'lux', label: 'light', spec: { min: 1, max: 10000, log: true, unit: 'lux', eSeries: false }, def: 300 },
  ],
  mosfet: [
    { key: 'vth', label: 'threshold Vth', spec: { min: -5, max: 5, log: false, unit: 'V', eSeries: false }, def: 2.0 },
  ],
  optocoupler: [
    { key: 'ctr', label: 'current transfer ratio', spec: { min: 0.1, max: 5, log: true, unit: 'x', eSeries: false }, def: 1.0 },
  ],
  scr: [
    { key: 'igt', label: 'gate trigger current', spec: { min: 0.0005, max: 0.05, log: true, unit: 'A', eSeries: false }, def: 0.005 },
  ],
  triac: [
    { key: 'igt', label: 'gate trigger current', spec: { min: 0.0005, max: 0.05, log: true, unit: 'A', eSeries: false }, def: 0.005 },
  ],
};

const PART_NOTES: Record<string, string> = {
  opamp: 'pins: out, in+, in-, Vcc, Vee (rails auto-wired to bench supply + gnd; dial the bench supply for rail voltage). Simplified: finite gain, saturation 0.15 V inside rails, slew only when the timestep resolves it, GBW is a labelled parameter.',
  comparator: 'pins: out, in+, in-, Vcc, Vee. Hysteresis shifts the threshold by ±hyst/2 with output state (Schmitt action). Push-pull simplified output.',
  timer555: 'pins: Vcc, gnd, out, trig, thresh, discharge. Astable f = 1.44/((R1+2R2)C) — dial the external R1/R2/C parts. Monostable pulse = 1.1RC (trig low, discharge+thresh tied to the RC node). Simplified push-pull output.',
  logic: 'pins: a, b, out, Vcc, gnd. Simplified CMOS: threshold at half supply, 50 Ω output.',
  dff: 'pins: d, clk, q, qbar, Vcc, gnd. Rising-edge capture.',
  mosfet: 'pins: drain, gate, source. Square-law simplified model + body diode; no gate charge.',
  jfet: 'pins: drain, gate, source. Idss/Vp square law, simplified.',
  transformer: 'pins: p1, p2, s1, s2. Value dial = turns ratio Ns:Np. Magnetizing inductance across the primary; no core saturation (labelled simplified). DC in = magnetizing current ramp, no steady secondary.',
  'xtal-osc': 'pins: out, Vcc, gnd. Bench-scaled frequency — a real MHz crystal cannot be resolved at bench timesteps (labelled simplified).',
  regulator: 'pins: in, gnd, out. Value dial = regulated volts. Output cannot exceed Vin − dropout; overload folds the output down at the current limit (simplified).',
  zener: 'value dial = Vz. Wire cathode to the node, anode to gnd for a shunt reference through a series resistor.',
  optocoupler: 'pins: led+, led-, collector, emitter. Ic = CTR × Iled, soft saturation (simplified).',
  scr: 'pins: anode, cathode, gate. Latches on gate trigger, releases below holding current.',
  triac: 'pins: mt2, mt1, gate. Bidirectional latch (simplified).',
  thermistor: 'value dial = R25. R(T) = R25·exp(beta·(1/T − 1/298.15)). Dial temperature live.',
  photodiode: 'pins: anode, cathode. Reverse photocurrent ∝ lux (simplified); bias it reverse through a load resistor.',
  hall: 'pins: Vcc, gnd, out. Output = half supply + 25 mV/mT × field, clamped to rails (simplified ratiometric).',
};

function appendParamDials(host: HTMLElement, c: UiComp, refreshThumb?: () => void): void {
  for (const d of PARAM_DIALS[c.type] ?? []) {
    host.append(makeDial({
      label: d.label, spec: d.spec, value: Number(c.params?.[d.key] ?? d.def), snapDefault: false,
      onChange: (v) => {
        c.params = { ...(c.params ?? {}), [d.key]: v };
        solverUpdate(c.id, { params: { [d.key]: v } });
        refreshThumb?.();
      },
    }));
  }
  const note = PART_NOTES[c.type];
  if (note) {
    const el = document.createElement('span');
    el.className = 'note';
    el.textContent = note;
    host.append(el);
  }
}

function renderInspector(): void {
  const el = $('inspector');
  const c = state.comps.find((x) => x.id === state.selectedId);
  el.innerHTML = '';
  if (!c) {
    hideKnobPopup();
    el.innerHTML = '<span class="note">Drag a part to move it. Drag from a hole or a board pin to wire it. Select anything, then <kbd>R</kbd> turns it and <kbd>Del</kbd> removes it.</span>';
    return;
  }
  const burnt = state.burntIds.has(c.id);
  const head = document.createElement('div');
  head.className = 'insp-head';
  head.innerHTML = `<span class="insp-thumb" id="insp-thumb">${partThumbnail(c.type, { ...(c.params ?? {}), value: c.value }, c.color)}</span>
    <b id="insp-title">${escapeHtml(c.label)}</b> <span class="readout" id="insp-read"></span>`;
  el.append(head);
  const refreshThumb = () => {
    const t = document.getElementById('insp-thumb');
    if (t) t.innerHTML = partThumbnail(c.type, { ...(c.params ?? {}), value: c.value }, c.color);
    const title = document.getElementById('insp-title');
    if (title) title.textContent = c.label;
  };

  const spec = DIAL_SPECS[c.type];
  if (spec) {
    el.append(makeDial({
      label: `${c.type} value`, spec, value: c.value,
      onChange: (v) => {
        c.value = v;
        relabelValue(c, spec);
        refreshThumb();
        solverUpdate(c.id, { value: v }); // live while running; burning re-evaluates in solver
      },
    }));
  }
  if (c.type === 'pot') {
    el.append(makeDial({
      label: 'wiper position', spec: { min: 0, max: 100, log: false, unit: '%', eSeries: false },
      value: Number(c.params?.position ?? 0.5) * 100, snapDefault: false,
      onChange: (v) => {
        c.params = { ...(c.params ?? {}), position: v / 100 };
        solverUpdate(c.id, { params: { position: v / 100 } });
        renderControlStrip();
      },
    }));
  }
  if (c.type === 'antenna' || c.type === 'array-element') {
    const lenCm = Number(c.params?.lengthCm ?? 75);
    el.append(makeDial({
      label: 'antenna length', spec: ANTENNA_LEN_SPEC, value: lenCm, snapDefault: false,
      onChange: (v) => {
        c.params = { ...(c.params ?? {}), lengthCm: v };
        const fMHz = 299.792458 / (4 * (v / 100));
        const note = document.getElementById('insp-ant-note');
        if (note) note.textContent = `quarter-wave ≈ ${fMHz.toFixed(1)} MHz`;
      },
    }));
    const note = document.createElement('span');
    note.className = 'note';
    note.id = 'insp-ant-note';
    note.textContent = `quarter-wave ≈ ${(299.792458 / (4 * (lenCm / 100))).toFixed(1)} MHz`;
    el.append(note);
  }
  if (c.type === 'crystal') {
    el.append(makeDial({
      label: 'crystal frequency', spec: CRYSTAL_FREQ_SPEC,
      value: Number(c.params?.freqMHz ?? 16), snapDefault: false,
      onChange: (v) => {
        c.params = { ...(c.params ?? {}), freqMHz: v };
        c.label = `Crystal ${formatEng(v, 'MHz')}`;
        refreshThumb();
      },
    }));
  }
  if (c.type === 'diode' || c.type === 'led') {
    const currentId = String(c.params?.diodeType ?? (c.type === 'led' ? 'led-red' : 'silicon'));
    const row = document.createElement('div');
    row.className = 'diode-row';
    row.innerHTML = `<label class="field">type
      <select id="insp-diode-type" aria-label="Diode type">
        ${DIODE_TYPES.map((d) => `<option value="${d.id}"${d.id === currentId ? ' selected' : ''}>${d.name} · Vf ${d.vf.toFixed(2)} V</option>`).join('')}
      </select></label>
      <span class="readout" id="insp-vf-read"></span>
      <canvas id="insp-iv" width="300" height="170" aria-label="Diode current-voltage curve"></canvas>`;
    el.append(row);
    const zenerHost = document.createElement('div');
    el.append(zenerHost);
    const drawIv = () => {
      const d = diodeType(String(c.params?.diodeType ?? currentId));
      const vz = d.vz ? Number(c.params?.vz ?? d.vz) : undefined;
      const vfRead = document.getElementById('insp-vf-read');
      if (vfRead) {
        vfRead.textContent = `Vf ${d.vf.toFixed(2)} V @ 10 mA${vz ? ` · Vz ${vz.toFixed(1)} V reverse` : ''}`;
      }
      const canvas = document.getElementById('insp-iv') as HTMLCanvasElement | null;
      if (!canvas) return;
      const ctx = canvas.getContext('2d')!;
      const W = canvas.width;
      const H = canvas.height;
      const vMin = vz ? -Math.max(8, vz * 1.4) : -1;
      const vMax = Math.max(1.2, d.vf * 1.5);
      const iMax = 0.05;
      ctx.fillStyle = '#04090e';
      ctx.fillRect(0, 0, W, H);
      const xOf = (v: number) => 34 + ((v - vMin) / (vMax - vMin)) * (W - 44);
      const yOf = (i: number) => H - 22 - ((Math.max(-iMax, Math.min(iMax, i)) + iMax) / (2 * iMax)) * (H - 36);
      ctx.strokeStyle = 'rgba(94,234,212,.18)';
      ctx.beginPath(); ctx.moveTo(xOf(0), 6); ctx.lineTo(xOf(0), H - 22); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(34, yOf(0)); ctx.lineTo(W - 10, yOf(0)); ctx.stroke();
      ctx.strokeStyle = d.color ?? '#2dd4bf';
      ctx.lineWidth = 2.4;
      ctx.shadowColor = d.color ?? 'rgba(45,212,191,.8)';
      ctx.shadowBlur = 6;
      ctx.beginPath();
      ivCurve({ vf: d.vf, n: d.n, rs: d.rs, vz }, vMin, vMax, 121).forEach((pt, k) => {
        if (k === 0) ctx.moveTo(xOf(pt.v), yOf(pt.i)); else ctx.lineTo(xOf(pt.v), yOf(pt.i));
      });
      ctx.stroke();
      ctx.shadowBlur = 0;
      // Operating point from the live solver.
      const vd = nodeVoltage(c.pins[0]) - nodeVoltage(c.pins[1] ?? 'gnd');
      const id = state.result?.currents[c.id] ?? 0;
      ctx.fillStyle = '#fbbf24';
      ctx.beginPath(); ctx.arc(xOf(vd), yOf(id), 4, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(207,234,240,.9)';
      ctx.font = '11px "IBM Plex Mono", monospace';
      ctx.fillText('I-V · dot = live operating point', 38, 16);
      ctx.fillText(`${vMin.toFixed(0)}V`, 34, H - 8);
      ctx.fillText(`${vMax.toFixed(1)}V`, W - 44, H - 8);
      ctx.fillText('50mA', 2, 16);
    };
    const applyType = (id: string) => {
      const d = diodeType(id);
      c.params = {
        ...(c.params ?? {}), diodeType: id, vf: d.vf, n: d.n, rs: d.rs,
        ...(d.vz ? { vz: Number(c.params?.vz) > 0 ? Number(c.params?.vz) : d.vz } : { vz: 0 }),
      };
      if (d.color) c.color = d.color;
      c.label = d.name;
      solverUpdate(c.id, { params: { vf: d.vf, n: d.n, rs: d.rs, vz: Number(c.params.vz ?? 0) } });
      refreshThumb();
      zenerHost.innerHTML = '';
      if (d.vz) {
        zenerHost.append(makeDial({
          label: 'zener voltage Vz', spec: ZENER_SPEC, value: Number(c.params.vz),
          onChange: (v) => {
            c.params = { ...(c.params ?? {}), vz: v };
            solverUpdate(c.id, { params: { vz: v } });
            drawIv();
          },
        }));
      }
      drawIv();
    };
    (row.querySelector('#insp-diode-type') as HTMLSelectElement)
      .addEventListener('change', (e) => applyType((e.target as HTMLSelectElement).value));
    applyType(currentId);
    inspIvRedraw = drawIv;
  } else {
    inspIvRedraw = null;
  }
  if (c.type === 'ldr') {
    el.append(makeDial({
      label: 'light', spec: { min: 1, max: 2000, log: true, unit: 'lux', eSeries: false },
      value: Number(c.params?.lux ?? 300), snapDefault: false,
      onChange: (v) => {
        c.params = { ...(c.params ?? {}), lux: v };
        solverUpdate(c.id, { params: { lux: v } });
      },
    }));
  }
  if (c.type === 'mic') {
    el.append(makeDial({
      label: 'mic level', spec: { min: 0, max: 100, log: false, unit: 'mV', eSeries: false },
      value: Number(c.params?.signalV ?? 0.01) * 1000, snapDefault: false,
      onChange: (v) => { c.params = { ...(c.params ?? {}), signalV: v / 1000 }; },
    }));
  }
  if (c.type === 'array-element') {
    el.append(makeDial({
      label: 'element phase', spec: { min: -180, max: 180, log: false, unit: '°', eSeries: false },
      value: Number(c.params?.phaseDeg ?? 0), snapDefault: false,
      onChange: (v) => {
        c.params = { ...(c.params ?? {}), phaseDeg: Math.round(v) };
      },
    }));
  }
  if (c.type.endsWith('-module') || c.type === 'antenna') {
    const note = document.createElement('span');
    note.className = 'note';
    note.textContent = 'wireless part — wavefronts emanate when powered + running; instruments in the wireless panel';
    el.append(note);
  }
  appendParamDials(el, c, refreshThumb);
  if (c.type === 'logic') {
    const row = document.createElement('div');
    row.className = 'diode-row';
    const gates = ['AND', 'OR', 'NOT', 'NAND', 'NOR', 'XOR', 'XNOR', 'BUF'];
    const current = String(c.params?.gate ?? 'AND');
    row.innerHTML = `<label class="field">gate
      <select id="insp-gate" aria-label="Logic gate type">
        ${gates.map((g) => `<option value="${g}"${g === current ? ' selected' : ''}>${g}</option>`).join('')}
      </select></label>`;
    el.append(row);
    (row.querySelector('#insp-gate') as HTMLSelectElement).addEventListener('change', (e) => {
      const gate = (e.target as HTMLSelectElement).value;
      c.params = { ...(c.params ?? {}), gate };
      c.label = `${gate} gate`;
      solverUpdate(c.id, { params: { gate } });
      refreshThumb();
    });
  }
  const actions = document.createElement('div');
  actions.className = 'insp-actions';
  actions.innerHTML = `
    <button type="button" class="chip-btn" id="insp-wave-v">＋ wave: voltage</button>
    <button type="button" class="chip-btn" id="insp-wave-i">＋ wave: current</button>
    <button type="button" class="chip-btn" id="insp-rotate">rotate</button>
    <button type="button" class="chip-btn" id="insp-delete">delete</button>
    ${burnt ? '<button type="button" class="chip-btn" id="insp-repair">🔧 Repair / Replace</button>' : ''}`;
  el.append(actions);
  actions.querySelector('#insp-wave-v')!.addEventListener('click', () => addWaveSignal('comp-v', c.id));
  actions.querySelector('#insp-wave-i')!.addEventListener('click', () => addWaveSignal('comp-i', c.id));
  actions.querySelector('#insp-rotate')!.addEventListener('click', () => { c.rot = ((c.rot ?? 0) + 90) % 360; });
  actions.querySelector('#insp-delete')!.addEventListener('click', () => {
    state.comps = state.comps.filter((x) => x.id !== c.id);
    state.selectedId = null;
    loadSolver(); renderControlStrip(); renderInspector(); refreshWaveOptions();
  });
  actions.querySelector('#insp-repair')?.addEventListener('click', () => repairComp(c.id));
  renderKnobPopup(c);
}

let inspIvRedraw: (() => void) | null = null;

/* ---------------- bench supply decade dials ---------------- */

function renderSupplyDials(): void {
  const host = document.getElementById('supply-dials');
  if (!host) return;
  host.innerHTML = '';
  const title = document.createElement('h3');
  title.className = 'note';
  title.innerHTML = '<b>Bench supply</b> — decade-box dials (rail voltage + current limit, live)';
  host.append(title);
  const row = document.createElement('div');
  row.className = 'supply-dial-row';
  row.append(makeDial({
    label: 'rail voltage', spec: SUPPLY_V_SPEC, value: state.supplyV, snapDefault: false,
    onChange: (v) => {
      state.supplyV = v;
      solverUpdate('rail-supply', { value: v });
    },
  }));
  row.append(makeDial({
    label: 'current limit', spec: SUPPLY_I_SPEC, value: state.supplyLimit, snapDefault: false,
    onChange: (v) => {
      state.supplyLimit = v;
      solverUpdate('rail-supply', { params: { limit: v } });
    },
  }));
  host.append(row);
}

/* ---------------- tactile control strip ---------------- */

function renderControlStrip(): void {
  const strip = $('control-strip');
  strip.innerHTML = '';
  const dips = state.comps.filter((c) => c.type === 'switch' && c.params?.kind === 'dip');
  for (const c of state.comps) {
    if (c.type === 'switch' && c.params?.kind !== 'dip') {
      const kind = String(c.params?.kind ?? 'toggle');
      const wrap = document.createElement('div');
      wrap.className = 'ctl';
      const closed = c.params?.closed === true;
      wrap.innerHTML = `<label>${escapeHtml(c.label)}</label>
        <button type="button" class="${kind === 'slide' ? 'slide-sw' : 'toggle'}" role="switch"
          aria-checked="${closed}" aria-label="${escapeHtml(c.label)}"><span class="knob"></span></button>
        <span class="val">${closed ? 'ON' : 'OFF'}</span>`;
      wrap.querySelector('button')!.addEventListener('click', () => actuate(c, true));
      strip.append(wrap);
    } else if (c.type === 'button') {
      const wrap = document.createElement('div');
      wrap.className = 'ctl';
      const arcade = c.params?.kind === 'arcade';
      wrap.innerHTML = `<label>${escapeHtml(c.label)}</label>
        <button type="button" class="push-btn${arcade ? ' arcade' : ''}" aria-label="${escapeHtml(c.label)} (momentary)">PUSH</button>
        <span class="val">momentary</span>`;
      const btn = wrap.querySelector('button')!;
      btn.addEventListener('pointerdown', () => { btn.classList.add('pressed'); actuate(c, true); });
      btn.addEventListener('pointerup', () => { btn.classList.remove('pressed'); actuate(c, false); });
      btn.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') actuate(c, true); });
      btn.addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') actuate(c, false); });
      strip.append(wrap);
    } else if (c.type === 'pot') {
      const wrap = document.createElement('div');
      wrap.className = 'ctl';
      const pos = Number(c.params?.position ?? 0.5);
      wrap.innerHTML = `<label>${escapeHtml(c.label)}</label>
        <div class="knob-ctl" role="slider" tabindex="0" aria-label="${escapeHtml(c.label)}"
          aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pos * 100)}">
          <span class="pointer" style="transform:rotate(${-135 + pos * 270}deg)"></span></div>
        <span class="val">${Math.round(pos * 100)}%</span>`;
      const knob = wrap.querySelector('.knob-ctl') as HTMLElement;
      const setPos = (v: number) => {
        const clamped = Math.max(0, Math.min(1, v));
        c.params = { ...(c.params ?? {}), position: clamped };
        solverUpdate(c.id, { params: { position: clamped } });
        knob.setAttribute('aria-valuenow', String(Math.round(clamped * 100)));
        (knob.querySelector('.pointer') as HTMLElement).style.transform = `rotate(${-135 + clamped * 270}deg)`;
        (wrap.querySelector('.val') as HTMLElement).textContent = `${Math.round(clamped * 100)}%`;
      };
      knob.addEventListener('pointerdown', (e) => {
        knob.setPointerCapture(e.pointerId);
        const rect = knob.getBoundingClientRect();
        const move = (ev: PointerEvent) => {
          const ang = Math.atan2(ev.clientX - (rect.left + rect.width / 2), -(ev.clientY - (rect.top + rect.height / 2)));
          setPos((ang / (Math.PI * 0.75)) * 0.5 + 0.5);
        };
        const up = () => {
          knob.removeEventListener('pointermove', move);
          knob.removeEventListener('pointerup', up);
        };
        knob.addEventListener('pointermove', move);
        knob.addEventListener('pointerup', up);
      });
      knob.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { setPos(Number(c.params?.position ?? 0.5) + 0.05); e.preventDefault(); }
        if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { setPos(Number(c.params?.position ?? 0.5) - 0.05); e.preventDefault(); }
      });
      strip.append(wrap);
    } else if (c.type === 'encoder') {
      const wrap = document.createElement('div');
      wrap.className = 'ctl';
      wrap.innerHTML = `<label>${escapeHtml(c.label)}</label>
        <div class="knob-ctl" role="slider" tabindex="0" aria-label="${escapeHtml(c.label)} (quadrature)"
          aria-valuemin="0" aria-valuemax="40" aria-valuenow="${Number(c.params?.count ?? 0)}">
          <span class="pointer" style="transform:rotate(${Number(c.params?.count ?? 0) * 9}deg)"></span></div>
        <span class="val">count ${Number(c.params?.count ?? 0)}</span>`;
      const knob = wrap.querySelector('.knob-ctl') as HTMLElement;
      const turn = (dir: 1 | -1) => {
        const count = Number(c.params?.count ?? 0) + dir;
        // Quadrature: A/B phase-shifted square waves.
        const phase = ((count % 4) + 4) % 4;
        const a = phase < 2 ? 1 : 0;
        const b = phase === 1 || phase === 2 ? 1 : 0;
        c.params = { ...(c.params ?? {}), count, a, b };
        solverUpdate(c.id, { params: { a, b } });
        clickSound();
        renderControlStrip();
      };
      knob.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowRight') { turn(1); e.preventDefault(); }
        if (e.key === 'ArrowLeft') { turn(-1); e.preventDefault(); }
      });
      knob.addEventListener('click', () => turn(1));
      strip.append(wrap);
    }
  }
  if (dips.length) {
    const wrap = document.createElement('div');
    wrap.className = 'ctl';
    const bits = dips.map((d) => (d.params?.closed ? '1' : '0')).join('');
    wrap.innerHTML = `<label>DIP switch</label><div class="dip" role="group" aria-label="DIP switch bits"></div>
      <span class="val">binary ${bits.split('').reverse().join('')} = ${parseInt(bits.split('').reverse().join(''), 2) || 0}</span>`;
    const dipEl = wrap.querySelector('.dip')!;
    for (const d of dips) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('role', 'switch');
      btn.setAttribute('aria-checked', String(d.params?.closed === true));
      btn.setAttribute('aria-label', d.label);
      btn.innerHTML = '<i></i>';
      btn.addEventListener('click', () => actuate(d, true));
      dipEl.append(btn);
    }
    strip.append(wrap);
  }
}

/* ---------------- code editor + serial ---------------- */

const CODE_WORDS = new Set('void int float double bool boolean byte char long short unsigned signed word const static volatile struct class enum typedef public private for if else while do switch case default break continue return true false nullptr sizeof String auto uint8_t int8_t uint16_t int16_t uint32_t int32_t size_t PROGMEM'.split(' '));

function highlightCode(): void {
  const editor = $('code-editor') as HTMLTextAreaElement;
  const pre = $('code-highlight');
  const token = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?)|(^[ \t]*#\w+)|\b([A-Za-z_]\w*)\b|\b(\d[\w.]*)/gm;
  let html = '', at = 0;
  for (const m of editor.value.matchAll(token)) {
    const [all, com, str, pre, id] = m;
    const kind = com ? 'com' : str ? 'str' : pre ? 'kw' : id ? (CODE_WORDS.has(id) ? 'kw' : Object.hasOwn(FUNCTIONS, id) || Object.hasOwn(OBJECTS, id) ? 'fn' : '') : 'num';
    html += escapeHtml(editor.value.slice(at, m.index)) + (kind ? `<span class="tok-${kind}">${escapeHtml(all)}</span>` : escapeHtml(all)); at = m.index + all.length;
  }
  html += escapeHtml(editor.value.slice(at));
  pre.innerHTML = html + '\n';
  followScroll();
}
/** Keep the coloured text and the marked line under the editor's own text. */
function followScroll(): void {
  const editor = $('code-editor'), pre = $('code-highlight'), mark = $('code-mark');
  pre.scrollTop = editor.scrollTop; pre.scrollLeft = editor.scrollLeft;
  mark.style.transform = `translateY(${(Number(mark.dataset.line) - 1) * parseFloat(getComputedStyle(editor).lineHeight) - editor.scrollTop}px)`;
}

interface CodeNote { line: number; text: string; bad: boolean }
/** Messages about the sketch, under the editor. The first one's line is marked. */
function showNotes(notes: CodeNote[]): void {
  const box = $('code-notes'), mark = $('code-mark'), first = notes.find((n) => n.line);
  box.hidden = !notes.length; mark.hidden = !first;
  box.replaceChildren(...notes.map((n) => {
    const b = document.createElement('button'); b.type = 'button'; b.className = n.bad ? 'bad' : ''; b.disabled = !n.line;
    const where = document.createElement('span'); where.textContent = n.line ? `Line ${n.line}` : 'Sketch'; b.append(where, n.text);
    b.addEventListener('click', () => { goToLine(n.line); ($('code-editor') as HTMLTextAreaElement).focus(); }); return b;
  }));
  if (first) { mark.dataset.line = String(first.line); mark.classList.toggle('bad', first.bad); goToLine(first.line); }
}
function goToLine(line: number): void {
  const editor = $('code-editor') as HTMLTextAreaElement, lines = editor.value.split('\n'), start = lines.slice(0, line - 1).join('\n').length + (line > 1 ? 1 : 0), high = parseFloat(getComputedStyle(editor).lineHeight);
  editor.setSelectionRange(start, start + (lines[line - 1]?.length ?? 0));
  const y = (line - 1) * high; if (y < editor.scrollTop || y > editor.scrollTop + editor.clientHeight - 3 * high) editor.scrollTop = Math.max(0, y - editor.clientHeight / 3);
  $('code-mark').dataset.line = String(line); followScroll();
}
/** Tab indents, Enter keeps the indent. Escape, then Tab, leaves the editor. */
let leaveEditor = false;
function editorKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') { leaveEditor = true; return; }
  if ((e.key === 'Enter') && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void toggleRun(); return; }
  const editor = e.target as HTMLTextAreaElement, { selectionStart: a, selectionEnd: b, value } = editor;
  // The only way to insert text that Undo can take back.
  const page = document as unknown as { execCommand?(command: string, ui: boolean, text: string): boolean };
  const put = (text: string) => { e.preventDefault(); if (!page.execCommand?.('insertText', false, text)) { editor.setRangeText(text, a, b, 'end'); editor.dispatchEvent(new Event('input')); } };
  if (e.key === 'Tab' && !leaveEditor && !e.shiftKey && a === b) put('  ');
  else if (e.key === 'Enter' && !e.isComposing) { const head = value.slice(value.lastIndexOf('\n', a - 1) + 1, a), pad = /^[ \t]*/.exec(head)![0]; put(`\n${pad}${/\{\s*$/.test(head) ? '  ' : ''}`); }
  if (e.key !== 'Shift') leaveEditor = false;
}

function initSerial(): void {
  const el = $('serial');
  bus.attach({
    onUpdate: (b) => {
      el.textContent = b.text();
      el.scrollTop = el.scrollHeight;
    },
  });
  $('serial-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('serial-input') as HTMLInputElement;
    const text = input.value + '\n';
    input.value = '';
    if (serialSession) {
      void serialSession.write(text);
      bus.write(`[→ real board] ${text}`);
    } else if (controller.running) {
      bus.write(`[you] ${text}`);
      controller.serialIn(text);
    } else {
      bus.write('[no sketch is running: press Run, then send]\n');
    }
  });
}

/* ---------------- audio ---------------- */

let audioCtx: AudioContext | null = null;
let osc: OscillatorNode | null = null;
let oscGain: GainNode | null = null;
let currentToneHz = 0;

function ensureAudio(): void {
  if (audioCtx) return;
  audioCtx = new AudioContext();
  osc = audioCtx.createOscillator();
  osc.type = 'square';
  oscGain = audioCtx.createGain();
  oscGain.gain.value = 0;
  osc.connect(oscGain).connect(audioCtx.destination);
  osc.start();
}

function clickSound(): void {
  if (!state.clicksOn || !state.soundOn) return;
  ensureAudio();
  if (!audioCtx) return;
  const o = audioCtx.createOscillator();
  const g = audioCtx.createGain();
  o.type = 'square';
  o.frequency.value = 2400;
  g.gain.setValueAtTime(0.05, audioCtx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.045);
  o.connect(g).connect(audioCtx.destination);
  o.start();
  o.stop(audioCtx.currentTime + 0.05);
}

function updateAudio(): void {
  // What should be sounding? tone() pin, active buzzer on DC, or a
  // speaker/piezo being driven. Passive piezo on steady DC = silent
  // (its capacitor blocks DC — solver current ~0 proves it).
  let hz = 0;
  let source = 'silent';
  for (const st of controller.pins.values()) {
    if (st.toneHz > 0) { hz = st.toneHz; source = `tone ${hz} Hz`; }
  }
  for (const c of state.comps) {
    const i = Math.abs(state.result?.currents[c.id] ?? 0);
    if (c.type === 'buzzer-active' && i > 0.004 && hz === 0) { hz = 2048; source = 'active buzzer (DC)'; }
    if ((c.type === 'speaker' || c.type === 'buzzer-passive') && i > 0.001 && hz === 0) {
      source = `${c.label}: ${fmtCurrent(i)} (no tone — DC)`;
    }
  }
  currentToneHz = hz;
  $('m-audio').textContent = state.soundOn ? source : `${source} · muted`;
  if (audioCtx && osc && oscGain) {
    const cap = 0.18; // hearing-safe ceiling
    const target = state.soundOn && hz > 0 ? cap * state.volume : 0;
    osc.frequency.setTargetAtTime(Math.max(30, hz), audioCtx.currentTime, 0.01);
    oscGain.gain.setTargetAtTime(target, audioCtx.currentTime, 0.02);
  }
}

/* ---------------- Maker wave viewer ---------------- */

type WaveKind = 'node' | 'comp-v' | 'comp-i' | 'pin' | 'supply-i' | 'state';
interface WaveSignal {
  key: string;
  kind: WaveKind;
  ref: string;
  label: string;
  unit: string;
  digital: boolean;
  color: string;
  buf: WaveBuffer;
}

const waveSignals: WaveSignal[] = [];
const waveView = {
  windowS: 5,
  follow: true,
  paused: false,
  cursorA: null as number | null,
  cursorB: null as number | null,
  armCursor: null as 'A' | 'B' | null,
  panEnd: null as number | null, // right edge when not following
};
const WAVE_STORE_KEY = 'vhdlcodes-maker-wave-v1';

function waveLabel(kind: WaveKind, ref: string): { label: string; unit: string; digital: boolean } {
  if (kind === 'node') return { label: `node ${ref}`, unit: 'V', digital: false };
  if (kind === 'pin') return { label: `pin ${ref}`, unit: '', digital: true };
  if (kind === 'supply-i') return { label: 'supply current', unit: 'A', digital: false };
  const c = state.comps.find((x) => x.id === ref);
  const name = c?.label ?? ref;
  if (kind === 'comp-v') return { label: `${name} · V`, unit: 'V', digital: false };
  if (kind === 'comp-i') return { label: `${name} · I`, unit: 'A', digital: false };
  return { label: `${name} · contact`, unit: '', digital: true };
}

function addWaveSignal(kind: WaveKind, ref: string, persist = true): void {
  const key = `${kind}:${ref}`;
  if (waveSignals.some((s) => s.key === key)) return;
  const meta = waveLabel(kind, ref);
  waveSignals.push({
    key, kind, ref, ...meta,
    color: WAVE_COLORS[waveSignals.length % WAVE_COLORS.length],
    buf: new WaveBuffer(),
  });
  renderWaveRows();
  if (persist) persistWaveSelection();
}

function removeWaveSignal(key: string): void {
  const idx = waveSignals.findIndex((s) => s.key === key);
  if (idx >= 0) waveSignals.splice(idx, 1);
  renderWaveRows();
  persistWaveSelection();
}

function persistWaveSelection(): void {
  try {
    const all = JSON.parse(localStorage.getItem(WAVE_STORE_KEY) ?? '{}') as Record<string, string[]>;
    all[slot ?? state.example?.id ?? 'free'] = waveSignals.map((s) => s.key);
    localStorage.setItem(WAVE_STORE_KEY, JSON.stringify(all));
  } catch { /* storage unavailable */ }
}

/** Restore per-example wave selection; sensible defaults first time. */
function restoreWaveSelection(): void {
  waveSignals.length = 0;
  let keys: string[] | null = null;
  try {
    const all = JSON.parse(localStorage.getItem(WAVE_STORE_KEY) ?? '{}') as Record<string, string[]>;
    keys = all[slot ?? state.example?.id ?? 'free'] ?? null;
  } catch { keys = null; }
  if (keys && keys.length) {
    for (const key of keys) {
      const [kind, ...rest] = key.split(':');
      addWaveSignal(kind as WaveKind, rest.join(':'), false);
    }
  } else {
    const cap = state.comps.find((c) => c.type === 'capacitor');
    const led = state.comps.find((c) => c.type === 'led');
    const btn = state.comps.find((c) => c.type === 'button' || c.type === 'switch');
    if (cap) addWaveSignal('comp-v', cap.id, false);
    if (led) addWaveSignal('comp-i', led.id, false);
    if (btn) addWaveSignal('state', btn.id, false);
    addWaveSignal('supply-i', 'rail', false);
  }
  renderWaveRows();
  refreshWaveOptions();
}

function waveValue(sig: WaveSignal): number {
  const r = state.result;
  switch (sig.kind) {
    case 'node': return nodeVoltage(sig.ref);
    case 'supply-i': return r?.supplyCurrent ?? 0;
    case 'pin': {
      const st = controller?.pins.get(sig.ref);
      if (!st) return 0;
      return st.mode === 'pwm' || st.mode === 'dac' ? st.duty : st.level;
    }
    case 'comp-v': {
      const c = state.comps.find((x) => x.id === sig.ref);
      return c ? nodeVoltage(c.pins[0]) - nodeVoltage(c.pins[1] ?? 'gnd') : 0;
    }
    case 'comp-i': return r?.currents[sig.ref] ?? 0;
    case 'state': {
      const c = state.comps.find((x) => x.id === sig.ref);
      const closed = r?.states[sig.ref]?.closed ?? (c?.params?.closed ? 1 : 0);
      return closed > 0.5 ? 1 : 0;
    }
  }
}

function sampleWave(t: number): void {
  if (waveView.paused) return;
  for (const sig of waveSignals) sig.buf.push(t, waveValue(sig));
}

function refreshWaveOptions(): void {
  const sel = document.getElementById('wave-add-select') as HTMLSelectElement | null;
  if (!sel) return;
  const opts: [string, string][] = [];
  const nodes = new Set<string>(['rail', 'gnd']);
  for (const c of state.comps) for (const p of c.pins) nodes.add(p);
  for (const n of [...nodes].sort()) opts.push([`node:${n}`, `node ${n} (V)`]);
  for (const c of state.comps) {
    opts.push([`comp-v:${c.id}`, `${c.label} voltage`]);
    opts.push([`comp-i:${c.id}`, `${c.label} current`]);
    if (c.type === 'button' || c.type === 'switch') opts.push([`state:${c.id}`, `${c.label} contact (bounce)`]);
  }
  const spec = BOARDS[state.board];
  for (const pin of boardPins(spec)) opts.push([`pin:${pin}`, `pin ${pin} (digital/PWM)`]);
  opts.push(['supply-i:rail', 'supply current']);
  sel.innerHTML = opts.map(([v, label]) => `<option value="${escapeHtml(v)}">${escapeHtml(label)}</option>`).join('');
}

function renderWaveRows(): void {
  const host = document.getElementById('wave-rows');
  if (!host) return;
  host.innerHTML = waveSignals.length ? '' : '<span class="note">No signals yet — add one above, or click a component and use “＋ wave” in its inspector.</span>';
  for (const sig of waveSignals) {
    const row = document.createElement('div');
    row.className = 'wave-row';
    row.innerHTML = `<span class="wave-dot" style="background:${sig.color}"></span>
      <span class="wave-name">${escapeHtml(sig.label)}</span>
      <span class="readout" data-wave-now="${escapeHtml(sig.key)}"></span>
      <button type="button" class="chip-btn" aria-label="Remove ${escapeHtml(sig.label)} from wave viewer">✕</button>`;
    row.querySelector('button')!.addEventListener('click', () => removeWaveSignal(sig.key));
    host.append(row);
  }
}

function drawWaveViewer(): void {
  const canvas = document.getElementById('wave-canvas') as HTMLCanvasElement | null;
  if (!canvas) return;
  const rows = Math.max(1, waveSignals.length);
  const rowH = 72;
  const axisH = 24;
  const wantH = rows * rowH + axisH;
  if (canvas.height !== wantH) canvas.height = wantH;
  const ctx = canvas.getContext('2d')!;
  const W = canvas.width;
  const H = canvas.height;
  const gutter = 168;
  ctx.fillStyle = '#04090e';
  ctx.fillRect(0, 0, W, H);
  const tEnd = waveView.follow || waveView.panEnd === null ? Math.max(state.simTime, waveView.windowS) : waveView.panEnd;
  const t0 = tEnd - waveView.windowS;
  const xOf = (t: number) => gutter + ((t - t0) / waveView.windowS) * (W - gutter - 12);
  // Time grid + axis.
  ctx.font = '11px "IBM Plex Mono", monospace';
  for (let k = 0; k <= 10; k++) {
    const t = t0 + (waveView.windowS * k) / 10;
    const x = xOf(t);
    ctx.strokeStyle = 'rgba(94,234,212,.12)';
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H - axisH); ctx.stroke();
    ctx.fillStyle = 'rgba(148,197,216,.85)';
    ctx.fillText(`${t.toFixed(waveView.windowS < 2 ? 2 : 1)}s`, x - 14, H - 8);
  }
  waveSignals.forEach((sig, row) => {
    const yTop = row * rowH;
    const yBot = yTop + rowH - 8;
    ctx.strokeStyle = 'rgba(148,197,216,.18)';
    ctx.beginPath(); ctx.moveTo(0, yBot + 4); ctx.lineTo(W, yBot + 4); ctx.stroke();
    ctx.fillStyle = sig.color;
    ctx.font = 'bold 12px "IBM Plex Mono", monospace';
    const name = sig.label.length > 24 ? sig.label.slice(0, 23) + '…' : sig.label;
    ctx.fillText(name, 10, yTop + 20);
    const range = sig.digital ? { lo: -0.15, hi: 1.15 } : autoscale(
      sig.buf.range(t0, tEnd)?.min ?? -1, sig.buf.range(t0, tEnd)?.max ?? 1);
    ctx.fillStyle = 'rgba(148,197,216,.8)';
    ctx.font = '10.5px "IBM Plex Mono", monospace';
    ctx.fillText(formatEng(range.hi, sig.unit), 10, yTop + 36);
    ctx.fillText(formatEng(range.lo, sig.unit), 10, yBot);
    const yOf = (v: number) => yBot - ((v - range.lo) / (range.hi - range.lo)) * (yBot - yTop - 6);
    if (range.lo < 0 && range.hi > 0) {
      ctx.strokeStyle = 'rgba(245,158,11,.35)';
      ctx.beginPath(); ctx.moveTo(gutter, yOf(0)); ctx.lineTo(W - 12, yOf(0)); ctx.stroke();
    }
    const pts = sig.buf.samples.filter((s) => s.t >= t0 - 0.05 && s.t <= tEnd);
    if (pts.length > 1) {
      ctx.strokeStyle = sig.color;
      ctx.lineWidth = 2.2;
      ctx.shadowColor = sig.color;
      ctx.shadowBlur = 5;
      ctx.beginPath();
      pts.forEach((s, k) => {
        const x = xOf(s.t);
        const y = yOf(s.v);
        if (k === 0) ctx.moveTo(x, y);
        else if (sig.digital) { ctx.lineTo(x, yOf(pts[k - 1].v)); ctx.lineTo(x, y); }
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.shadowBlur = 0;
    } else {
      ctx.fillStyle = 'rgba(148,197,216,.6)';
      ctx.font = '11px "IBM Plex Mono", monospace';
      ctx.fillText(state.running ? 'sampling…' : 'press Run to sample', gutter + 12, yTop + 40);
    }
    const nowEl = document.querySelector(`[data-wave-now="${CSS.escape(sig.key)}"]`);
    if (nowEl) {
      const last = sig.buf.samples[sig.buf.samples.length - 1];
      nowEl.textContent = last ? formatEng(last.v, sig.unit) : '—';
    }
  });
  // Cursors A/B.
  const drawCursor = (t: number | null, label: string, color: string) => {
    if (t === null || t < t0 || t > tEnd) return;
    const x = xOf(t);
    ctx.strokeStyle = color;
    ctx.setLineDash([6, 4]);
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H - axisH); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = color;
    ctx.font = 'bold 12px "IBM Plex Mono", monospace';
    ctx.fillText(label, x + 4, 14);
  };
  drawCursor(waveView.cursorA, 'A', '#fbbf24');
  drawCursor(waveView.cursorB, 'B', '#f472b6');
  const read = document.getElementById('wave-cursor-read');
  if (read) {
    if (waveView.cursorA !== null && waveView.cursorB !== null && waveSignals.length) {
      const sig = waveSignals[0];
      const va = sig.buf.valueAt(waveView.cursorA) ?? 0;
      const vb = sig.buf.valueAt(waveView.cursorB) ?? 0;
      const d = cursorDelta({ t: waveView.cursorA, v: va }, { t: waveView.cursorB, v: vb });
      read.textContent = `Δt ${formatEng(d.dt, 's')}${d.freqHz ? ` · 1/Δt ${formatEng(d.freqHz, 'Hz')}` : ''} · Δ(${sig.label}) ${formatEng(d.dv, sig.unit)}`;
    } else {
      read.textContent = waveView.armCursor ? `click the plot to place cursor ${waveView.armCursor}` : 'arm cursor A/B, then click the plot';
    }
  }
}

function initWaveViewer(): void {
  const canvas = document.getElementById('wave-canvas') as HTMLCanvasElement | null;
  if (!canvas) return;
  canvas.addEventListener('pointerdown', (e) => {
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * canvas.width;
    const gutter = 168;
    const tEnd = waveView.follow || waveView.panEnd === null ? Math.max(state.simTime, waveView.windowS) : waveView.panEnd;
    const t = (tEnd - waveView.windowS) + ((x - gutter) / (canvas.width - gutter - 12)) * waveView.windowS;
    if (waveView.armCursor === 'A') { waveView.cursorA = t; waveView.armCursor = 'B'; }
    else if (waveView.armCursor === 'B') { waveView.cursorB = t; waveView.armCursor = null; }
    else { waveView.cursorA = t; waveView.armCursor = 'B'; }
    syncWaveButtons();
  });
  const sync = () => syncWaveButtons();
  $('wave-add-btn').addEventListener('click', () => {
    const sel = $('wave-add-select') as HTMLSelectElement;
    const [kind, ...rest] = sel.value.split(':');
    addWaveSignal(kind as WaveKind, rest.join(':'));
  });
  $('wave-pause').addEventListener('click', () => { waveView.paused = !waveView.paused; sync(); });
  $('wave-follow').addEventListener('click', () => {
    waveView.follow = !waveView.follow;
    if (!waveView.follow) waveView.panEnd = Math.max(state.simTime, waveView.windowS);
    sync();
  });
  $('wave-zoom-in').addEventListener('click', () => { waveView.windowS = Math.max(0.2, waveView.windowS / 2); });
  $('wave-zoom-out').addEventListener('click', () => { waveView.windowS = Math.min(60, waveView.windowS * 2); });
  $('wave-fit').addEventListener('click', () => {
    const first = waveSignals.flatMap((s) => s.buf.samples.map((x) => x.t));
    if (first.length) {
      waveView.windowS = Math.max(0.5, Math.min(60, Math.max(...first) - Math.min(...first) || 5));
      waveView.follow = true;
      sync();
    }
  });
  $('wave-cursor-a').addEventListener('click', () => { waveView.armCursor = 'A'; sync(); });
  $('wave-cursor-b').addEventListener('click', () => { waveView.armCursor = 'B'; sync(); });
  $('wave-clear').addEventListener('click', () => {
    for (const s of waveSignals) s.buf.clear();
    waveView.cursorA = waveView.cursorB = null;
  });
  syncWaveButtons();
}

function syncWaveButtons(): void {
  const set = (id: string, pressed: boolean) =>
    document.getElementById(id)?.setAttribute('aria-pressed', String(pressed));
  set('wave-pause', waveView.paused);
  set('wave-follow', waveView.follow);
  set('wave-cursor-a', waveView.armCursor === 'A');
  set('wave-cursor-b', waveView.armCursor === 'B');
}

/* ---------------- scope + meters ---------------- */

const scopeHistory: number[] = [];
let scopeFrozen = false;

function refreshProbeOptions(): void {
  const sel = $('probe-select') as HTMLSelectElement;
  const nodes = new Set<string>(['rail', 'gnd']);
  for (const c of state.comps) for (const p of c.pins) nodes.add(p);
  const spec = BOARDS[state.board];
  for (const pin of spec.digitalPins.slice(0, 6)) nodes.add(`pin:${pin}`);
  const prev = state.probeNode;
  sel.innerHTML = '';
  for (const node of [...nodes].sort()) {
    const opt = document.createElement('option');
    opt.value = node;
    opt.textContent = node;
    sel.append(opt);
  }
  sel.value = nodes.has(prev) ? prev : (nodes.has('n1') ? 'n1' : [...nodes].sort()[0]);
  state.probeNode = sel.value;
}

function drawScope(): void {
  const canvas = $('scope-canvas') as HTMLCanvasElement;
  const ctx = canvas.getContext('2d')!;
  const W = canvas.width;
  const H = canvas.height;
  ctx.fillStyle = '#04090e';
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(94,234,212,.14)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= W; x += W / 10) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  for (let y = 0; y <= H; y += H / 8) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  const vmax = BOARDS[state.board].vcc * 1.15;
  const yOf = (v: number) => H - 14 - (Math.max(-0.5, Math.min(vmax, v)) / vmax) * (H - 28);
  ctx.strokeStyle = 'rgba(245,158,11,.5)';
  ctx.beginPath(); ctx.moveTo(0, yOf(0)); ctx.lineTo(W, yOf(0)); ctx.stroke();
  if (scopeHistory.length > 1) {
    ctx.strokeStyle = '#2dd4bf';
    ctx.lineWidth = 2.4;
    ctx.shadowColor = 'rgba(45,212,191,.8)';
    ctx.shadowBlur = 7;
    ctx.beginPath();
    scopeHistory.forEach((v, k) => {
      const x = (k / (scopeHistory.length - 1)) * W;
      if (k === 0) ctx.moveTo(x, yOf(v)); else ctx.lineTo(x, yOf(v));
    });
    ctx.stroke();
    ctx.shadowBlur = 0;
  }
  ctx.fillStyle = 'rgba(167,243,234,.9)';
  ctx.font = '12px "IBM Plex Mono", monospace';
  ctx.fillText(`CH1 ${state.probeNode}  ${fmtVolts(nodeVoltage(state.probeNode))}`, 12, 20);
  // Frequency estimate from zero crossings of the mean.
  if (scopeHistory.length > 30) {
    const mean = scopeHistory.reduce((a, b) => a + b, 0) / scopeHistory.length;
    let crossings = 0;
    for (let k = 1; k < scopeHistory.length; k++) {
      if ((scopeHistory[k - 1] - mean) * (scopeHistory[k] - mean) < 0) crossings++;
    }
    const seconds = scopeHistory.length / 60;
    const hz = crossings / 2 / seconds;
    $('scope-read').textContent = hz > 0.4 ? `≈ ${hz.toFixed(1)} Hz (frame-sampled)` : 'DC / slow';
  }
}

function updateMeters(): void {
  const r = state.result;
  $('m-probe').textContent = fmtVolts(nodeVoltage(state.probeNode));
  const sel = state.comps.find((c) => c.id === state.selectedId);
  $('m-current').textContent = sel ? fmtCurrent(r?.currents[sel.id] ?? 0) : 'select a part';
  const supply = r?.supplyCurrent ?? 0;
  const mSupply = $('m-supply');
  mSupply.textContent = fmtCurrent(supply) + (r?.shortCircuit ? ' ⚠ LIMIT' : '');
  mSupply.className = `v ${r?.shortCircuit ? 'red' : 'amber'}`;
  $('m-time').textContent = `${state.simTime.toFixed(1)} s`;
  if ((tapProbes.A || tapProbes.B) && performance.now() - lastProbeUiMs > 150) {
    lastProbeUiMs = performance.now();
    updateProbeReadout();
  }
  const insp = document.getElementById('insp-read');
  if (insp && sel) {
    const v = nodeVoltage(sel.pins[0]) - nodeVoltage(sel.pins[1] ?? 'gnd');
    insp.textContent = `${fmtVolts(v)} · ${fmtCurrent(r?.currents[sel.id] ?? 0)} · ${((r?.powers[sel.id] ?? 0) * 1000).toFixed(0)} mW`;
  }
}

/* ---------------- robot ---------------- */

function drawRobot(): void {
  const canvas = $('robot-canvas') as HTMLCanvasElement;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#0a141e';
  ctx.fillRect(0, 0, robot.width, robot.height);
  // Line track (stadium loop).
  ctx.strokeStyle = '#e8e2d4';
  ctx.lineWidth = 13;
  ctx.beginPath();
  const cx = robot.width / 2;
  const cy = robot.height / 2;
  ctx.roundRect(cx - 190, cy - 85, 380, 170, 85);
  ctx.stroke();
  ctx.strokeStyle = '#111827';
  ctx.lineWidth = 9;
  ctx.beginPath();
  ctx.roundRect(cx - 190, cy - 85, 380, 170, 85);
  ctx.stroke();
  // Obstacles.
  for (const o of robot.obstacles) {
    ctx.fillStyle = '#7c2d12';
    ctx.beginPath(); ctx.arc(o.x, o.y, o.r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 2; ctx.stroke();
  }
  // Trail.
  ctx.strokeStyle = 'rgba(45,212,191,.5)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  robot.trail.forEach((p, k) => { if (k === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y); });
  ctx.stroke();
  // Chassis.
  const { x, y, theta } = robot.pose;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(theta);
  ctx.fillStyle = '#134e4a';
  roundRect(ctx, -22, -17, 44, 34, 8); ctx.fill();
  ctx.strokeStyle = '#2dd4bf'; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = '#0f172a';
  roundRect(ctx, -16, -22, 26, 8, 3); ctx.fill();
  roundRect(ctx, -16, 14, 26, 8, 3); ctx.fill();
  ctx.fillStyle = '#f8fafc';
  ctx.beginPath(); ctx.arc(14, 0, 5, 0, Math.PI * 2); ctx.fill();
  const s = robot.lineSensors();
  ctx.fillStyle = s.left ? '#2dd4bf' : '#475569';
  ctx.beginPath(); ctx.arc(20, 13, 3.5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = s.right ? '#2dd4bf' : '#475569';
  ctx.beginPath(); ctx.arc(20, -13, 3.5, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  const range = robot.ultrasonicCm();
  $('robot-read').textContent = `IR L${robot.lineSensors().left} R${robot.lineSensors().right} · ultrasonic ${range} cm`;
}

function stepRobot(dt: number): void {
  if (state.robotDemo) {
    const d = robot.demoDrive();
    robot.leftSpeed = d.left;
    robot.rightSpeed = d.right;
  } else if (state.running && state.example?.robot) {
    const left = controller.pins.get('D9');
    const right = controller.pins.get('D10');
    robot.leftSpeed = (left?.average ?? left?.duty ?? 0) * 130;
    robot.rightSpeed = (right?.average ?? right?.duty ?? 0) * 130;
  } else {
    robot.leftSpeed *= 0.9;
    robot.rightSpeed *= 0.9;
  }
  robot.step(dt);
}

/* ---------------- run loop ---------------- */

/** Sketch and circuit move in short turns, each seeing what the other did. A turn starts when the solver has answered. */
function takeTurn(): void {
  while (state.running && !state.paused && waiting > 1e-4 && !(worker && workerBusy)) {
    const dt = Math.min(waiting, Math.max(0.004, waiting / 4)); waiting -= dt;
    controller.advance(dt * 1000);
    if (controller.error) sketchFailed();
    stepSolver(dt);
  }
}

let lastFrame = performance.now();
let frameMsAvg = 16;

function loop(now: number): void {
  requestAnimationFrame(loop);
  const frameMs = now - lastFrame;
  lastFrame = now;
  frameMsAvg = frameMsAvg * 0.92 + frameMs * 0.08;
  const visible = !document.hidden;
  if (state.running && !state.paused && visible) {
    const simDt = Math.min(0.05, frameMs / 1000) * state.speed;
    waiting = Math.min(0.1 * state.speed, waiting + simDt);
    takeTurn();
    stepRobot(simDt);
    if (!scopeFrozen) {
      scopeHistory.push(nodeVoltage(state.probeNode));
      if (scopeHistory.length > 360) scopeHistory.shift();
    }
    dotPhase += frameMs / 1000;
  } else if (state.robotDemo && visible) {
    stepRobot(Math.min(0.05, frameMs / 1000));
  }
  drawBench(now);
  drawScope();
  drawWaveViewer();
  if (inspIvRedraw && state.running) inspIvRedraw();
  drawRobot();
  refreshPinArt();
  updateMeters();
  updateAudio();
  for (const tick of animTicks) tick(now);
}

const animTicks: ((now: number) => void)[] = [];

function showRunning(on: boolean): void {
  state.running = on;
  $('run-btn').textContent = on ? 'Stop' : 'Run';
  $('run-btn').classList.toggle('stop', on);
}
/** Stop the bench as it stands, so the pins can still be looked at, and point at the line. */
function sketchFailed(): void {
  showRunning(false);
  showNotes([{ line: controller.errorLine, text: controller.error!.replace(/^Line \d+: /, ''), bad: true }]);
  const box = $('code-notes').getBoundingClientRect(); // on a phone, Run is far from the sketch
  if (box.top < 60 || box.bottom > innerHeight) $('code-notes').scrollIntoView({ block: 'center' });
}

async function toggleRun(): Promise<void> {
  if (state.running) {
    showRunning(false);
    controller.stop();
    bus.write('[stopped]\n');
    return;
  }
  state.paused = false;
  $('pause-btn').setAttribute('aria-pressed', 'false');
  $('pause-btn').textContent = 'Pause';
  owed = waiting = 0;
  loadSolver();
  controller = makeController();
  const code = ($('code-editor') as HTMLTextAreaElement).value;
  controller.settled(0); // wait for the solver's first answer before the first read
  const err = await controller.run(code);
  if (err) { bus.write(`[not started] ${err}\n`); sketchFailed(); return; }
  showNotes(controller.warnings.map((w) => ({ ...w, bad: false })));
  bus.write('[sketch running]\n');
  showRunning(true);
}

/* ---------------- wireless lab ---------------- */

let wirelessTab = 'radio';
function switchWirelessTab(tab: string): void {
  wirelessTab = tab;
  document.querySelectorAll('#wireless-tabs button').forEach((b) => {
    b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.tab === tab));
  });
  renderWireless();
}

function renderWireless(): void {
  const body = $('wireless-body');
  animTicks.length = 0;
  if (wirelessTab === 'radio') renderRadio(body);
  else if (wirelessTab === 'wifi') renderWifi(body);
  else if (wirelessTab === 'ble') renderBle(body);
  else if (wirelessTab === 'beam') renderBeam(body);
  else renderProtocol(body);
}

function renderRadio(body: HTMLElement): void {
  body.innerHTML = `
    <div class="form-row">
      <label class="field">modulation
        <select id="rf-kind"><option>FM</option><option>AM</option><option>CW</option></select></label>
      <label class="field">inductance <span class="readout" id="rf-l-read"></span>
        <input type="range" id="rf-l" min="-9" max="-4" step="0.05" value="-7" aria-label="Tank inductance (log)" /></label>
      <label class="field">capacitance <span class="readout" id="rf-c-read"></span>
        <input type="range" id="rf-c" min="-12" max="-8" step="0.05" value="-10.6" aria-label="Tank capacitance (log)" /></label>
      <label class="field">distance <span class="readout" id="rf-d-read"></span>
        <input type="range" id="rf-d" min="1" max="200" value="12" aria-label="Antenna distance metres" /></label>
      <button type="button" class="neu-btn" id="rf-play">▶ hear demodulated audio</button>
    </div>
    <div class="meter-grid">
      <div class="meter"><div class="k">resonance f = 1/2π√LC</div><div class="v" id="rf-freq">—</div></div>
      <div class="meter"><div class="k">wavelength λ</div><div class="v" id="rf-lambda">—</div></div>
      <div class="meter"><div class="k">tank Q</div><div class="v amber" id="rf-q">—</div></div>
      <div class="meter"><div class="k">field strength</div><div class="v" id="rf-field">—</div></div>
    </div>
    <div class="bench-layout" style="grid-template-columns:1fr 1fr;margin-top:14px">
      <div class="scope-shell"><canvas id="rf-wave" width="640" height="220" aria-label="Antenna wavefront and signal"></canvas></div>
      <div class="scope-shell"><canvas id="rf-spectrum" width="640" height="220" aria-label="Spectrum analyzer"></canvas></div>
    </div>
    <p class="teach"><b>Teach me:</b> the tank (coil + capacitor) rings at one frequency and rejects the rest —
    that is station selection. AM varies carrier amplitude, FM varies its frequency (sidebands spread wider,
    noise immunity better). Waveform/spectrum here are scaled models; the resonance maths is exact.
    A crystal radio runs on the field strength alone — watch it fall as 1/distance.</p>`;
  const update = () => {
    const L = Math.pow(10, Number(($('rf-l') as HTMLInputElement).value));
    const C = Math.pow(10, Number(($('rf-c') as HTMLInputElement).value));
    const d = Number(($('rf-d') as HTMLInputElement).value);
    const f = lcResonanceHz(L, C);
    $('rf-l-read').textContent = L >= 1e-6 ? `${(L * 1e6).toFixed(0)} µH` : `${(L * 1e9).toFixed(0)} nH`;
    $('rf-c-read').textContent = C >= 1e-9 ? `${(C * 1e9).toFixed(1)} nF` : `${(C * 1e12).toFixed(0)} pF`;
    $('rf-d-read').textContent = `${d} m`;
    $('rf-freq').textContent = f >= 1e6 ? `${(f / 1e6).toFixed(2)} MHz` : `${(f / 1e3).toFixed(1)} kHz`;
    $('rf-lambda').textContent = `${wavelengthM(f).toFixed(2)} m`;
    $('rf-q').textContent = tankQ(L, C, 4).toFixed(0);
    $('rf-field').textContent = `${(fieldStrength(d) * 1000).toFixed(1)} mV/m`;
    drawRadioCanvases(f);
  };
  const drawRadioCanvases = (f: number) => {
    const kind = ($('rf-kind') as HTMLSelectElement).value as 'AM' | 'FM' | 'CW';
    // Scaled model: carrier 2400 Hz, mod 300 Hz, sr 48k for the FFT.
    const sig = generateRadio({ kind, carrierHz: 2400, modHz: 300, modDepth: kind === 'AM' ? 0.7 : 500, seconds: 0.085, sampleRate: 48000 });
    const wave = $('rf-wave') as HTMLCanvasElement;
    const wctx = wave.getContext('2d')!;
    wctx.fillStyle = '#04090e'; wctx.fillRect(0, 0, wave.width, wave.height);
    // Antenna wavefronts.
    const t = performance.now() / 1000;
    for (let k = 0; k < 6; k++) {
      const r = ((t * 60 + k * 34) % 200) + 8;
      wctx.strokeStyle = `rgba(56,189,248,${Math.max(0, 0.75 - r / 280)})`;
      wctx.lineWidth = 2;
      wctx.beginPath(); wctx.arc(56, wave.height / 2, r, -0.9, 0.9); wctx.stroke();
    }
    wctx.strokeStyle = '#fbbf24'; wctx.lineWidth = 3;
    wctx.beginPath(); wctx.moveTo(56, wave.height / 2 + 44); wctx.lineTo(56, wave.height / 2 - 44); wctx.stroke();
    wctx.fillStyle = '#fbbf24'; wctx.font = '11px "IBM Plex Mono", monospace';
    wctx.fillText('antenna', 24, wave.height - 12);
    // Signal trace.
    wctx.strokeStyle = '#2dd4bf'; wctx.lineWidth = 2;
    wctx.shadowColor = 'rgba(45,212,191,.8)'; wctx.shadowBlur = 6;
    wctx.beginPath();
    const shown = sig.samples.slice(0, 1600);
    shown.forEach((s, k) => {
      const x = 120 + (k / shown.length) * (wave.width - 140);
      const y = wave.height / 2 - s * 62;
      if (k === 0) wctx.moveTo(x, y); else wctx.lineTo(x, y);
    });
    wctx.stroke(); wctx.shadowBlur = 0;
    wctx.fillStyle = 'rgba(167,243,234,.9)';
    wctx.fillText(`${kind} carrier (scaled) · tank ${(f / 1e6).toFixed(2)} MHz`, 120, 20);
    // Spectrum.
    const spec = $('rf-spectrum') as HTMLCanvasElement;
    const sctx = spec.getContext('2d')!;
    sctx.fillStyle = '#04090e'; sctx.fillRect(0, 0, spec.width, spec.height);
    const db = fftMagnitudesDb(sig.samples);
    const bins = Math.floor(db.length / 2);
    sctx.strokeStyle = 'rgba(94,234,212,.16)';
    for (let gy = 0; gy < 5; gy++) {
      const y = 24 + gy * ((spec.height - 48) / 4);
      sctx.beginPath(); sctx.moveTo(0, y); sctx.lineTo(spec.width, y); sctx.stroke();
    }
    sctx.fillStyle = '#38bdf8';
    const maxBin = Math.floor(bins * 0.28);
    for (let k = 0; k < maxBin; k++) {
      const x = (k / maxBin) * spec.width;
      const h = Math.max(0, (db[k] + 80) / 80) * (spec.height - 48);
      sctx.fillRect(x, spec.height - 24 - h, Math.max(1, spec.width / maxBin - 1), h);
    }
    const peak = peakBin(db);
    const peakHz = (peak * 48000) / (db.length);
    sctx.fillStyle = '#fbbf24'; sctx.font = '12px "IBM Plex Mono", monospace';
    sctx.fillText(`spectrum peak ≈ ${peakHz.toFixed(0)} Hz (scaled carrier)`, 12, 18);
  };
  ['rf-l', 'rf-c', 'rf-d', 'rf-kind'].forEach((id) => $(id).addEventListener('input', update));
  animTicks.push(() => { if (wirelessTab === 'radio' && !reducedMotion) update(); });
  $('rf-play').addEventListener('click', () => {
    ensureAudio();
    if (!audioCtx) return;
    void audioCtx.resume();
    const kind = ($('rf-kind') as HTMLSelectElement).value as 'AM' | 'FM' | 'CW';
    const sig = generateRadio({ kind, carrierHz: 2400, modHz: 440, modDepth: kind === 'AM' ? 0.7 : 500, seconds: 1.2, sampleRate: audioCtx.sampleRate });
    const demod = kind === 'AM' ? demodulateAm(sig.samples, audioCtx.sampleRate) : sig.samples;
    const buffer = audioCtx.createBuffer(1, demod.length, audioCtx.sampleRate);
    const data = buffer.getChannelData(0);
    const mean = demod.reduce((a, b) => a + b, 0) / demod.length;
    demod.forEach((s, k) => { data[k] = Math.max(-0.5, Math.min(0.5, (s - mean) * 0.7)); });
    const src = audioCtx.createBufferSource();
    src.buffer = buffer;
    const g = audioCtx.createGain();
    g.gain.value = 0.18 * state.volume;
    src.connect(g).connect(audioCtx.destination);
    src.start();
  });
  update();
}

function renderWifi(body: HTMLElement): void {
  body.innerHTML = `
    <div class="form-row">
      <label class="field">distance to AP <span class="readout" id="wifi-d-read"></span>
        <input type="range" id="wifi-d" min="1" max="80" value="3" aria-label="Distance to access point" /></label>
      <label class="field">walls between
        <input type="range" id="wifi-w" min="0" max="4" step="1" value="0" aria-label="Walls between" /></label>
      <button type="button" class="neu-btn" id="wifi-scan">Scan</button>
      <button type="button" class="neu-btn" id="wifi-connect">Connect to vhdlcodes-lab</button>
      <button type="button" class="neu-btn" id="wifi-http">GET /led (HTTP)</button>
      <button type="button" class="neu-btn" id="wifi-mqtt">MQTT publish</button>
    </div>
    <div class="bench-layout" style="grid-template-columns:1fr 1fr">
      <div><h3 class="note"><b>Networks seen</b></h3><div class="log" id="wifi-list" style="height:170px"></div></div>
      <div><h3 class="note"><b>Packets</b></h3><div class="log" id="wifi-log" style="height:170px"></div></div>
    </div>
    <h3 class="note" style="margin-top:16px"><b>How Wi-Fi shares the air — CSMA/CA</b></h3>
    <div class="form-row">
      <label class="field">stations
        <input type="range" id="csma-n" min="2" max="12" step="1" value="5" aria-label="Number of stations" /></label>
      <button type="button" class="neu-btn" id="csma-run">simulate channel</button>
      <span class="readout" id="csma-read"></span>
    </div>
    <div class="log" id="csma-log"></div>
    <p class="teach"><b>Teach me:</b> association → DHCP → data. RSSI falls with distance and walls;
    below about −80 dBm rates drop, below −92 dBm the link dies. Wi-Fi is polite: listen before talking,
    back off randomly after collisions (CSMA/CA) — more stations, more collisions, less each.</p>`;
  const wifi = controller.wifi;
  const refreshList = () => {
    const d = Number(($('wifi-d') as HTMLInputElement).value);
    const walls = Number(($('wifi-w') as HTMLInputElement).value);
    $('wifi-d-read').textContent = `${d} m`;
    wifi.aps[0].distanceM = d;
    const { rssiDbm } = { rssiDbm: (dist: number, obs = 0) => Math.round(20 - (40 + 20 * Math.log10(Math.max(0.3, dist)) + 20 * Math.log10(2.4)) - obs * 9) };
    wifi.aps[0].rssi = rssiDbm(d, walls);
    $('wifi-list').textContent = wifi.scan()
      .map((ap) => `${ap.ssid.padEnd(18)} ch${String(ap.channel).padEnd(3)} ${ap.rssi} dBm ${'█'.repeat(Math.max(0, Math.round((ap.rssi + 95) / 6)))}${ap.secure ? ' 🔒' : ' open'}`)
      .join('\n');
  };
  const logPackets = () => {
    $('wifi-log').textContent = wifi.packets.map((p) => `[${p.kind}] ${p.detail}`).join('\n') || '(no packets yet — scan + connect)';
  };
  $('wifi-d').addEventListener('input', refreshList);
  $('wifi-w').addEventListener('input', refreshList);
  $('wifi-scan').addEventListener('click', () => { refreshList(); bus.write('[wifi] scan complete\n'); });
  $('wifi-connect').addEventListener('click', () => {
    const ok = wifi.connect('vhdlcodes-lab');
    bus.write(ok ? `[wifi] connected, IP ${wifi.ip}, RSSI ${wifi.rssi()} dBm\n` : '[wifi] connect failed — too far / too many walls\n');
    logPackets();
  });
  $('wifi-http').addEventListener('click', () => {
    const res = wifi.httpGet('http://board.local/led');
    bus.write(`[http] ${res.status} ${res.body}\n`);
    logPackets();
  });
  $('wifi-mqtt').addEventListener('click', () => {
    const ok = wifi.mqttPublish('vhdlcodes/led', 'toggle');
    bus.write(ok ? '[mqtt] published vhdlcodes/led\n' : '[mqtt] not connected\n');
    logPackets();
  });
  $('csma-run').addEventListener('click', () => {
    const n = Number(($('csma-n') as HTMLInputElement).value);
    const res = simulateCsma(n);
    $('csma-read').textContent = `${res.delivered} frames delivered, ${res.collisions} collisions, channel busy ${(res.channelUtilisation * 100).toFixed(0)}%`;
    $('csma-log').textContent = res.events.slice(0, 40).map((e) => `slot ${String(e.t).padStart(3)}  station ${e.station}: ${e.action}`).join('\n');
  });
  refreshList();
  logPackets();
}

function renderBle(body: HTMLElement): void {
  const devices = virtualBleDevices();
  body.innerHTML = `
    <div class="form-row">
      <button type="button" class="neu-btn" id="ble-scan">Scan (virtual)</button>
      <span class="note">Real devices: use the <b>Bluetooth GATT</b> tab in the bridge below.</span>
    </div>
    <div class="bench-layout" style="grid-template-columns:1fr 1fr">
      <div><h3 class="note"><b>Advertising → scan results</b></h3><div class="log" id="ble-list" style="height:190px"></div></div>
      <div><h3 class="note"><b>GATT tree</b></h3><div class="log" id="ble-gatt" style="height:190px"></div></div>
    </div>
    <p class="teach"><b>Teach me:</b> BLE devices advertise on channels 37/38/39 every ~100 ms; a scanner
    listens and builds the list. Connecting opens the GATT tree: services contain characteristics you can
    read, write, or subscribe to (notify). Pairing/bonding adds encryption for sensitive data.</p>`;
  $('ble-scan').addEventListener('click', () => {
    $('ble-list').textContent = devices.map((d) => {
      const adv = bleAdvertisement(d);
      return `${d.name}  ${d.address}  ${d.rssi} dBm\n  ${adv.map((a) => `ch${a.channel}`).join(' ')} · ${adv[0].payload}`;
    }).join('\n\n');
    $('ble-gatt').textContent = devices.map((d) =>
      `${d.name}\n` + d.services.map((s) =>
        `  service ${s.uuid} ${s.name}\n` + s.characteristics.map((ch) =>
          `    char ${ch.uuid} ${ch.name} [${ch.props.join(', ')}] = ${ch.value}`).join('\n')).join('\n'),
    ).join('\n\n');
  });
}

function renderBeam(body: HTMLElement): void {
  body.innerHTML = `
    <div class="form-row">
      <label class="field">elements <span class="readout" id="beam-n-read"></span>
        <input type="range" id="beam-n" min="2" max="16" step="1" value="8" aria-label="Array elements" /></label>
      <label class="field">spacing <span class="readout" id="beam-d-read"></span>
        <input type="range" id="beam-d" min="0.25" max="1.5" step="0.05" value="0.5" aria-label="Element spacing in wavelengths" /></label>
      <label class="field">steer angle <span class="readout" id="beam-a-read"></span>
        <input type="range" id="beam-a" min="-60" max="60" step="1" value="25" aria-label="Steer angle degrees" /></label>
      <label class="field">taper
        <select id="beam-taper"><option value="uniform">uniform</option><option value="hann">Hann (lower sidelobes)</option></select></label>
    </div>
    <div class="meter-grid">
      <div class="meter"><div class="k">beam peak</div><div class="v" id="beam-peak">—</div></div>
      <div class="meter"><div class="k">beamwidth (half-power)</div><div class="v" id="beam-width">—</div></div>
      <div class="meter"><div class="k">phase step / element</div><div class="v amber" id="beam-phase">—</div></div>
    </div>
    <div class="scope-shell" style="margin-top:14px"><canvas id="beam-canvas" width="860" height="360" aria-label="Beam pattern polar plot"></canvas></div>
    <p class="teach"><b>Teach me:</b> each antenna radiates the same signal with a phase shift. In the steer
    direction the waves add up; elsewhere they partly cancel. More elements = narrower beam. Spacing beyond
    λ/2 spawns grating lobes (try 1.2 λ). This is how Wi-Fi/5G beamforming and phased-array radar aim without moving.</p>`;
  const update = () => {
    const cfg = {
      elements: Number(($('beam-n') as HTMLInputElement).value),
      spacingLambda: Number(($('beam-d') as HTMLInputElement).value),
      steerDeg: Number(($('beam-a') as HTMLInputElement).value),
      taper: ($('beam-taper') as HTMLSelectElement).value as 'uniform' | 'hann',
    };
    $('beam-n-read').textContent = String(cfg.elements);
    $('beam-d-read').textContent = `${cfg.spacingLambda.toFixed(2)} λ`;
    $('beam-a-read').textContent = `${cfg.steerDeg}°`;
    $('beam-peak').textContent = `${beamPeakDeg(cfg).toFixed(0)}°`;
    $('beam-width').textContent = `${beamwidthDeg(cfg).toFixed(0)}°`;
    const phases = elementPhases(cfg);
    $('beam-phase').textContent = cfg.elements > 1 ? `${((phases[1] - phases[0]) * 180 / Math.PI).toFixed(0)}°` : '—';
    const canvas = $('beam-canvas') as HTMLCanvasElement;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#04090e';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const cx = canvas.width / 2;
    const cy = canvas.height - 30;
    const R = Math.min(canvas.width / 2 - 30, canvas.height - 60);
    ctx.strokeStyle = 'rgba(94,234,212,.18)';
    for (const f of [0.25, 0.5, 0.75, 1]) {
      ctx.beginPath(); ctx.arc(cx, cy, R * f, Math.PI, 0); ctx.stroke();
    }
    for (let a = -90; a <= 90; a += 30) {
      const rad = ((a - 90) * Math.PI) / 180;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(rad) * R, cy + Math.sin(rad) * R);
      ctx.stroke();
      ctx.fillStyle = 'rgba(159,179,192,.8)';
      ctx.font = '11px "IBM Plex Mono", monospace';
      ctx.fillText(`${a}°`, cx + Math.cos(rad) * (R + 6) - 12, cy + Math.sin(rad) * (R + 6));
    }
    // Filled beam.
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    for (let a = -90; a <= 90; a += 0.5) {
      const v = arrayFactor(cfg, a);
      const rad = ((a - 90) * Math.PI) / 180;
      ctx.lineTo(cx + Math.cos(rad) * R * v, cy + Math.sin(rad) * R * v);
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(45,212,191,.28)';
    ctx.fill();
    ctx.strokeStyle = '#2dd4bf';
    ctx.lineWidth = 2.4;
    ctx.shadowColor = 'rgba(45,212,191,.8)';
    ctx.shadowBlur = 8;
    ctx.stroke();
    ctx.shadowBlur = 0;
    // Element row.
    const spacingPx = Math.min(44, (canvas.width - 120) / cfg.elements);
    const startX = cx - ((cfg.elements - 1) * spacingPx) / 2;
    for (let k = 0; k < cfg.elements; k++) {
      ctx.fillStyle = '#fbbf24';
      ctx.beginPath(); ctx.arc(startX + k * spacingPx, cy + 16, 5, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = 'rgba(251,191,36,.9)';
    ctx.font = '11px "IBM Plex Mono", monospace';
    ctx.fillText(`${cfg.elements} elements · phase-steered`, 14, canvas.height - 10);
  };
  ['beam-n', 'beam-d', 'beam-a', 'beam-taper'].forEach((id) => $(id).addEventListener('input', update));
  update();
}

function renderProtocol(body: HTMLElement): void {
  body.innerHTML = `
    <div class="form-row">
      <label class="field">preamble bits
        <input type="range" id="pr-pre" min="0" max="64" step="8" value="32" aria-label="Preamble bits" /></label>
      <label class="field">sync word (hex)
        <input id="pr-sync" type="text" value="D391" size="8" aria-label="Sync word hex" /></label>
      <label class="field">payload bytes
        <input type="range" id="pr-pay" min="1" max="64" step="1" value="12" aria-label="Payload bytes" /></label>
      <label class="field">CRC
        <select id="pr-crc"><option value="crc16">CRC-16</option><option value="crc8">CRC-8</option><option value="none">none (brave)</option></select></label>
      <label class="field">modulation
        <select id="pr-mod"><option>FSK</option><option>ASK</option><option>PSK</option><option>QAM16</option></select></label>
      <label class="field">data rate kbps
        <input type="range" id="pr-rate" min="1" max="1000" step="1" value="100" aria-label="Data rate kbps" /></label>
      <label class="field">Eb/N0 dB <span class="readout" id="pr-snr-read"></span>
        <input type="range" id="pr-snr" min="0" max="16" step="0.5" value="8" aria-label="Signal to noise dB" /></label>
      <button type="button" class="neu-btn" id="pr-send">TX → RX</button>
    </div>
    <div class="meter-grid">
      <div class="meter"><div class="k">frame size</div><div class="v" id="pr-bits">—</div></div>
      <div class="meter"><div class="k">airtime</div><div class="v" id="pr-air">—</div></div>
      <div class="meter"><div class="k">BER</div><div class="v amber" id="pr-ber">—</div></div>
      <div class="meter"><div class="k">packet error</div><div class="v" id="pr-per">—</div></div>
    </div>
    <div class="bench-layout" style="grid-template-columns:1fr 1fr;margin-top:14px">
      <div><h3 class="note"><b>Frame on air</b></h3><div class="log" id="pr-frame" style="height:120px"></div></div>
      <div class="scope-shell"><canvas id="pr-curve" width="640" height="200" aria-label="BER versus Eb/N0 curve"></canvas></div>
    </div>
    <div class="log" id="pr-log" style="margin-top:12px"></div>
    <p class="teach"><b>Teach me:</b> preamble lets the receiver lock timing, the sync word marks frame start,
    CRC catches corruption. FSK/PSK trade bandwidth for robustness; 16-QAM packs 4 bits/symbol but needs a
    cleaner channel. Longer frames = better efficiency, worse packet-error odds. Connects to the Lab:
    implement this same protocol in RTL later.</p>`;
  const cfg = () => ({
    preambleBits: Number(($('pr-pre') as HTMLInputElement).value),
    syncWord: ($('pr-sync') as HTMLInputElement).value || 'D391',
    payloadBytes: Number(($('pr-pay') as HTMLInputElement).value),
    crc: ($('pr-crc') as HTMLSelectElement).value as 'none' | 'crc8' | 'crc16',
    modulation: ($('pr-mod') as HTMLSelectElement).value as Modulation,
    dataRateKbps: Number(($('pr-rate') as HTMLInputElement).value),
    snrDb: Number(($('pr-snr') as HTMLInputElement).value),
  });
  const update = () => {
    const c = cfg();
    $('pr-snr-read').textContent = `${c.snrDb} dB`;
    const res = analyseProtocol(c);
    $('pr-bits').textContent = `${res.frameBits} bits`;
    $('pr-air').textContent = `${res.airtimeMs.toFixed(2)} ms`;
    $('pr-ber').textContent = res.ber.toExponential(1);
    $('pr-per').textContent = `${(res.packetErrorRate * 100).toFixed(1)}%`;
    $('pr-frame').textContent = `${res.frameHex}\n\n${res.explanation}`;
    const canvas = $('pr-curve') as HTMLCanvasElement;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#04090e'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    const mods: Modulation[] = ['ASK', 'FSK', 'PSK', 'QAM16'];
    const colors: Record<string, string> = { ASK: '#f59e0b', FSK: '#38bdf8', PSK: '#2dd4bf', QAM16: '#a78bfa' };
    ctx.font = '11px "IBM Plex Mono", monospace';
    for (const mod of mods) {
      ctx.strokeStyle = colors[mod];
      ctx.lineWidth = mod === c.modulation ? 3 : 1.4;
      ctx.beginPath();
      for (let db = 0; db <= 16; db += 0.25) {
        const x = 44 + (db / 16) * (canvas.width - 70);
        const logBer = Math.max(-7, Math.log10(Math.max(1e-9, ber(mod, db))));
        const y = 16 + ((0 - logBer) / 7) * (canvas.height - 44);
        if (db === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.fillStyle = colors[mod];
      ctx.fillText(mod, canvas.width - 58, 26 + mods.indexOf(mod) * 16);
    }
    ctx.fillStyle = 'rgba(159,179,192,.85)';
    ctx.fillText('BER vs Eb/N0 (dB) →', 44, canvas.height - 8);
    const mx = 44 + (c.snrDb / 16) * (canvas.width - 70);
    ctx.strokeStyle = 'rgba(251,191,36,.8)';
    ctx.beginPath(); ctx.moveTo(mx, 12); ctx.lineTo(mx, canvas.height - 28); ctx.stroke();
  };
  ['pr-pre', 'pr-sync', 'pr-pay', 'pr-crc', 'pr-mod', 'pr-rate', 'pr-snr'].forEach((id) => $(id).addEventListener('input', update));
  $('pr-send').addEventListener('click', () => {
    const c = cfg();
    const res = analyseProtocol(c);
    const ok = Math.random() > res.packetErrorRate;
    const line = `TX ${res.frameHex}  (${res.airtimeMs.toFixed(2)} ms @ ${c.dataRateKbps} kbps)\n` +
      (ok ? 'RX ✓ CRC ok — payload delivered' : `RX ✗ bit errors (BER ${res.ber.toExponential(1)}) — ${c.crc === 'none' ? 'no CRC: corruption went unnoticed!' : 'CRC caught it, retransmit'}`);
    $('pr-log').textContent = line + '\n' + $('pr-log').textContent;
  });
  update();
}

/* ---------------- real hardware bridge ---------------- */

let bridgeTab = 'pair';
let bleSession: BleSession | null = null;
let serialSession: SerialSession | null = null;
let cameraSession: { stop(): void } | null = null;
let micSession: { analyser: AnalyserNode; ctx: AudioContext; stop(): void } | null = null;
const pairing = new Pairing();
const mockPeer = new MockPeer();

function renderCapabilities(): void {
  const caps = detectCapabilities();
  $('cap-note').innerHTML = `<b>Your browser:</b> ${escapeHtml(caps.browserNote)} ` +
    (caps.secureContext ? 'Secure context ✓.' : '<span class="warn">Not a secure context — hardware APIs need https or localhost.</span>');
  const rows: [string, boolean, string][] = [
    ['Web Bluetooth (GATT)', caps.bluetooth, 'Chrome/Edge desktop, Android Chrome'],
    ['Web Serial (UART)', caps.serial, 'Chrome/Edge desktop only'],
    ['Camera + microphone', caps.cameraMic, 'most browsers, secure context'],
    ['Speaker output selection', caps.speakerSelect, 'Chromium-class'],
  ];
  $('cap-table').innerHTML = '<tr><th>Capability</th><th>Here?</th><th>Where it works</th></tr>' +
    rows.map(([name, ok, where]) => `<tr><td>${name}</td><td class="${ok ? 'ok' : 'warn'}">${ok ? '✓ available' : '✗ not in this browser'}</td><td>${where}</td></tr>`).join('');
}

function switchBridgeTab(tab: string): void {
  bridgeTab = tab;
  document.querySelectorAll('#bridge-tabs button').forEach((b) => {
    b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.tab === tab));
  });
  renderBridge();
}

function renderBridge(): void {
  const body = $('bridge-body');
  if (bridgeTab === 'pair') renderPair(body);
  else if (bridgeTab === 'ble') renderBleBridge(body);
  else if (bridgeTab === 'serial') renderSerialBridge(body);
  else if (bridgeTab === 'camera') renderCamera(body);
  else renderSpeaker(body);
}

function renderPair(body: HTMLElement): void {
  body.innerHTML = `
    <div class="peer-grid">
      <div class="peer"><h3>Virtual ${BOARD_ART[state.board].short} (this page)</h3>
        <div class="pins" id="peer-virtual">D13=0 · A0≈512</div></div>
      <div class="link-mid">
        <div class="link-line"></div>
        <span id="pair-link">not linked</span>
        <span id="pair-latency"></span>
      </div>
      <div class="peer"><h3>Real board (or labelled mock)</h3>
        <div class="pins" id="peer-real">—</div></div>
    </div>
    <div class="form-row" style="margin-top:14px">
      <label class="field">mode
        <select id="pair-mode">
          <option value="mirror">Mirror — virtual drives real</option>
          <option value="cosim">Co-sim — virtual parts ⇄ real GPIO/sensors</option>
          <option value="hil">HIL compare — same stimulus, spot divergence</option>
        </select></label>
      <label class="field">transport
        <select id="pair-transport">
          <option value="mock">Mock peer (labelled — no hardware)</option>
          <option value="serial">Web Serial</option>
          <option value="ble">Web Bluetooth</option>
          <option value="wifi-ws">Wi-Fi WebSocket (your URL)</option>
          <option value="wifi-http">Wi-Fi HTTP (your URL)</option>
          <option value="mqtt-ws">MQTT over WebSocket (your broker)</option>
        </select></label>
      <label class="field">board URL / broker (LAN transports, off by default)
        <input id="pair-url" type="text" placeholder="ws://192.168.1.50:81" size="26" /></label>
      <button type="button" class="neu-btn" id="pair-connect">Connect peer</button>
      <button type="button" class="neu-btn" id="pair-push">Push virtual → real</button>
      <button type="button" class="neu-btn danger" id="pair-estop">⛔ E-STOP</button>
    </div>
    <p class="note"><b>Pin safety:</b> real pins start OFF. The first write asks for confirmation, writes are
    rate-limited to 20/s, and E-stop latches. Check voltage levels (3.3 V vs 5 V) and never drive motors/relays
    straight from a pin. <b>Mixed content honesty:</b> this page is https; browsers block plain http/ws to LAN
    boards from https pages — use wss/https on the board, a local page copy, or Serial/BLE instead.</p>
    <div class="form-row" style="margin-top:10px">
      <button type="button" class="neu-btn" id="sketch-copy">Copy companion sketch</button>
      <button type="button" class="neu-btn" id="sketch-download">Download companion sketch</button>
      <span class="readout" id="pair-status"></span>
    </div>
    <div class="log" id="pair-log" style="height:170px"></div>`;
  const refresh = () => {
    const vPins = [...controller.pins.entries()]
      .filter(([, st]) => st.mode === 'output' || st.mode === 'pwm')
      .map(([pin, st]) => `${pin}=${st.mode === 'pwm' ? Math.round(st.duty * 255) : st.level}`)
      .join(' · ') || '(no outputs yet — Run a sketch)';
    $('peer-virtual').textContent = vPins;
    const snap = mockPeer.snapshot();
    $('peer-real').textContent = pairing.connected
      ? (Object.entries(snap.pins).map(([p, v]) => `${p}=${v}`).join(' · ') || '(connected, nothing driven yet)') + ` · A0≈${snap.analog.A0}`
      : '—';
    $('pair-link').textContent = pairing.connected
      ? `${pairing.mode} via ${pairing.transport}${pairing.estopped ? ' · E-STOPPED' : ''}`
      : 'not linked';
    $('pair-latency').textContent = pairing.connected ? `latency ≈ ${pairing.lastLatencyMs.toFixed(0)} ms` : '';
    $('pair-log').textContent = pairing.log.slice(-30)
      .map((p) => `${p.direction === 'virtual->real' ? '→' : '←'} [${p.kind}] ${p.detail}${p.latencyMs ? ` (${p.latencyMs.toFixed(0)} ms)` : ''}`)
      .join('\n') || '(packet log empty)';
  };
  $('pair-connect').addEventListener('click', () => {
    const transport = ($('pair-transport') as HTMLSelectElement).value as PairTransport;
    pairing.mode = ($('pair-mode') as HTMLSelectElement).value as PairMode;
    if (transport !== 'mock' && transport !== 'serial' && transport !== 'ble') {
      const url = ($('pair-url') as HTMLInputElement).value.trim();
      if (!url) {
        $('pair-status').textContent = 'LAN transports are off by default — enter your board/broker URL first.';
        return;
      }
      if (location.protocol === 'https:' && /^(ws|http):/.test(url)) {
        $('pair-status').textContent = 'Mixed content: https page cannot open plain ws/http to your LAN. Use wss/https, Serial, or BLE.';
        return;
      }
    }
    pairing.connect(transport);
    pairing.send = (packet) => {
      if (transport === 'serial' && serialSession) {
        void serialSession.write(packet.detail + '\n');
        return 4;
      }
      return mockPeer.handle(packet);
    };
    $('pair-status').textContent = transport === 'mock'
      ? 'Mock peer connected (labelled — no real hardware).'
      : `Peer connected via ${transport}. First write will ask for confirmation.`;
    refresh();
  });
  $('pair-push').addEventListener('click', () => {
    if (pairing.connected && !pairing.confirmedFirstWrite) {
      const ok = confirm('First write to the real board: drive its pins from the virtual circuit?\n\nCheck wiring and voltage levels first. E-stop is available.');
      if (!ok) { $('pair-status').textContent = 'First write not confirmed — nothing sent.'; return; }
      pairing.confirmedFirstWrite = true;
    }
    const pins: Record<string, number> = {};
    for (const [pin, st] of controller.pins.entries()) {
      if (st.mode === 'output') pins[pin] = st.level;
      if (st.mode === 'pwm') pins[pin] = Math.round(st.duty * 255);
    }
    if (!Object.keys(pins).length) pins.D13 = 1;
    const refusal = pairing.pushVirtual({ pins, analog: {} });
    if (refusal) {
      $('pair-status').textContent = refusal;
    } else {
      pairing.receiveReal(mockPeer.snapshot());
      if (pairing.mode === 'hil') {
        const div = pairing.compareHil(
          { pins, analog: { A0: 512 } },
          mockPeer.snapshot(),
        );
        $('pair-status').textContent = div.length ? `HIL divergence: ${div.join('; ')}` : 'HIL: virtual and real agree.';
      } else {
        $('pair-status').textContent = 'Pushed.';
      }
    }
    refresh();
  });
  $('pair-estop').addEventListener('click', () => {
    if (pairing.estopped) {
      pairing.clearEstop();
      $('pair-status').textContent = 'E-stop cleared. Next write needs confirmation again.';
      ($('pair-estop') as HTMLButtonElement).textContent = '⛔ E-STOP';
    } else {
      pairing.estop();
      if (serialSession) void serialSession.write('ESTOP\n');
      $('pair-status').textContent = 'E-STOP latched — real outputs commanded off.';
      ($('pair-estop') as HTMLButtonElement).textContent = 'Clear E-stop';
    }
    refresh();
  });
  $('sketch-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(COMPANION_SKETCH);
      $('pair-status').textContent = 'Companion sketch copied.';
    } catch {
      $('pair-status').textContent = 'Copy failed — use Download instead.';
    }
  });
  $('sketch-download').addEventListener('click', () => {
    const blob = new Blob([COMPANION_SKETCH], { type: 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'vhdlcodes-companion.ino';
    a.click();
    URL.revokeObjectURL(a.href);
  });
  refresh();
}

function renderBleBridge(body: HTMLElement): void {
  body.innerHTML = `
    <div class="form-row">
      <button type="button" class="neu-btn" id="ble-connect">Connect real BLE device…</button>
      <button type="button" class="neu-btn" id="ble-disconnect">Disconnect</button>
      <span class="readout" id="ble-status">${bleSession ? `connected: ${escapeHtml(bleSession.deviceName)}` : 'not connected'}</span>
    </div>
    <p class="note">The browser shows its own device picker — this page cannot scan silently.
    GATT services/characteristics appear below; read/write/notify per characteristic.
    Safari/Firefox/iOS do not offer Web Bluetooth.</p>
    <div class="log" id="ble-tree" style="height:200px">${bleSession ? '' : '(no device)'}</div>
    <div class="form-row" style="margin-top:10px">
      <label class="field">characteristic UUID<input id="ble-uuid" type="text" size="36" placeholder="pick from tree" /></label>
      <label class="field">write text<input id="ble-write" type="text" size="18" placeholder="1" /></label>
      <button type="button" class="neu-btn" id="ble-read">Read</button>
      <button type="button" class="neu-btn" id="ble-write-btn">Write</button>
      <button type="button" class="neu-btn" id="ble-notify">Subscribe notify</button>
    </div>
    <div class="log" id="ble-log" style="height:110px"></div>`;
  const log = (s: string) => { $('ble-log').textContent = s + '\n' + $('ble-log').textContent; };
  const showTree = () => {
    if (!bleSession) return;
    $('ble-tree').textContent = bleSession.services.map((s) =>
      `service ${s.uuid}\n` + s.characteristics.map((ch) => `  char ${ch.uuid} [${ch.props.join(', ')}]`).join('\n'),
    ).join('\n');
  };
  showTree();
  $('ble-connect').addEventListener('click', async () => {
    try {
      bleSession = await connectBle();
      $('ble-status').textContent = `connected: ${bleSession.deviceName}`;
      showTree();
      log(`GATT connected to ${bleSession.deviceName}`);
    } catch (e) {
      $('ble-status').textContent = (e as Error).message;
    }
  });
  $('ble-disconnect').addEventListener('click', () => {
    bleSession?.disconnect();
    bleSession = null;
    $('ble-status').textContent = 'disconnected';
    $('ble-tree').textContent = '(no device)';
  });
  $('ble-read').addEventListener('click', async () => {
    if (!bleSession) { log('connect first'); return; }
    try { log(`read ${($('ble-uuid') as HTMLInputElement).value}: ${await bleSession.read(($('ble-uuid') as HTMLInputElement).value.trim())}`); }
    catch (e) { log((e as Error).message); }
  });
  $('ble-write-btn').addEventListener('click', async () => {
    if (!bleSession) { log('connect first'); return; }
    if (!confirm('Write to the real device characteristic?')) return;
    try {
      await bleSession.write(($('ble-uuid') as HTMLInputElement).value.trim(), ($('ble-write') as HTMLInputElement).value);
      log('write ok');
    } catch (e) { log((e as Error).message); }
  });
  $('ble-notify').addEventListener('click', async () => {
    if (!bleSession) { log('connect first'); return; }
    try {
      await bleSession.onNotify(($('ble-uuid') as HTMLInputElement).value.trim(), (text) => log(`notify: ${text}`));
      log('subscribed');
    } catch (e) { log((e as Error).message); }
  });
}

function renderSerialBridge(body: HTMLElement): void {
  body.innerHTML = `
    <div class="form-row">
      <label class="field">baud
        <select id="ser-baud"><option>9600</option><option selected>115200</option><option>57600</option><option>74880</option></select></label>
      <button type="button" class="neu-btn" id="ser-connect">Connect real board (Serial)…</button>
      <button type="button" class="neu-btn" id="ser-disconnect">Disconnect</button>
      <button type="button" class="neu-btn" id="ser-reset">Pulse DTR/RTS (reset)</button>
      <span class="readout" id="ser-status">${serialSession ? 'connected; the serial monitor shows the real board' : 'not connected'}</span>
    </div>
    <p class="note">Bytes from the real board land in the serial terminal above (transport
    <b>real-uart</b> on the same ConsoleBus the Lab uses); typing there sends to the board.
    Chrome/Edge desktop only — Safari/Firefox/iOS/Android have no Web Serial.</p>`;
  $('ser-connect').addEventListener('click', async () => {
    try {
      const baud = Number(($('ser-baud') as HTMLSelectElement).value);
      serialSession = await connectSerial(baud,
        (text) => bus.write(text),
        () => {
          serialSession = null;
          $('serial-transport').textContent = '';
          const st = document.getElementById('ser-status');
          if (st) st.textContent = 'disconnected';
        });
      $('serial-transport').textContent = `real board, ${baud} baud`;
      $('ser-status').textContent = 'connected; the serial monitor shows the real board';
      bus.write(`[real board connected @ ${baud} baud]\n`);
    } catch (e) {
      $('ser-status').textContent = (e as Error).message;
    }
  });
  $('ser-disconnect').addEventListener('click', async () => {
    await serialSession?.close();
    serialSession = null;
    $('serial-transport').textContent = '';
    $('ser-status').textContent = 'disconnected';
  });
  $('ser-reset').addEventListener('click', async () => {
    if (!serialSession) { $('ser-status').textContent = 'connect first'; return; }
    await serialSession.setSignals(false, false);
    await new Promise((r) => setTimeout(r, 120));
    await serialSession.setSignals(true, true);
    $('ser-status').textContent = 'DTR/RTS pulsed — board resetting';
  });
}

function renderCamera(body: HTMLElement): void {
  body.innerHTML = `
    <div class="bench-layout" style="grid-template-columns:1fr 1fr">
      <div>
        <video class="cam" id="cam-video" playsinline muted aria-label="Camera preview"></video>
        <div class="form-row" style="margin-top:10px">
          <button type="button" class="neu-btn" id="cam-start">Start camera…</button>
          <button type="button" class="neu-btn" id="cam-stop">Stop</button>
          <button type="button" class="neu-btn" id="cam-edge" aria-pressed="false">edge view</button>
          <button type="button" class="neu-btn" id="cam-snap">Snapshot</button>
        </div>
        <span class="readout" id="cam-status">camera off — frames stay in this page</span>
      </div>
      <div>
        <div class="scope-shell"><canvas id="cam-canvas" width="480" height="360" aria-label="Processed camera frame"></canvas></div>
        <div class="form-row" style="margin-top:10px">
          <button type="button" class="neu-btn" id="mic-start">Start microphone…</button>
          <button type="button" class="neu-btn" id="mic-stop">Stop mic</button>
          <span class="readout" id="mic-read">mic off</span>
        </div>
        <div class="meter"><div class="k">mic level / peak</div><div class="v" id="mic-level">—</div></div>
      </div>
    </div>
    <p class="note">Robot vision preview: the edge view is a Sobel filter over live frames — the first step
    of line/obstacle detection. Nothing is uploaded; stop releases the devices immediately.</p>`;
  let edgeOn = false;
  const video = $('cam-video') as HTMLVideoElement;
  const canvas = $('cam-canvas') as HTMLCanvasElement;
  const drawFrame = () => {
    if (!cameraSession) return;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    if (edgeOn) {
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const gray = new Uint8ClampedArray(canvas.width * canvas.height);
      for (let k = 0; k < gray.length; k++) {
        gray[k] = 0.3 * img.data[k * 4] + 0.59 * img.data[k * 4 + 1] + 0.11 * img.data[k * 4 + 2];
      }
      const edges = edgeFrame(gray, canvas.width, canvas.height);
      for (let k = 0; k < gray.length; k++) {
        img.data[k * 4] = edges[k] * 0.2;
        img.data[k * 4 + 1] = edges[k];
        img.data[k * 4 + 2] = edges[k] * 0.85;
      }
      ctx.putImageData(img, 0, 0);
    }
  };
  animTicks.push(() => { if (bridgeTab === 'camera') drawFrame(); });
  $('cam-start').addEventListener('click', async () => {
    try {
      cameraSession = await startCamera(video);
      $('cam-status').textContent = 'camera live (local only)';
    } catch (e) {
      $('cam-status').textContent = `camera denied/unavailable: ${(e as Error).message}`;
    }
  });
  $('cam-stop').addEventListener('click', () => {
    cameraSession?.stop();
    cameraSession = null;
    $('cam-status').textContent = 'camera stopped, device released';
  });
  $('cam-edge').addEventListener('click', () => {
    edgeOn = !edgeOn;
    $('cam-edge').setAttribute('aria-pressed', String(edgeOn));
  });
  $('cam-snap').addEventListener('click', () => {
    drawFrame();
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = 'vhdlcodes-snapshot.png';
    a.click();
  });
  $('mic-start').addEventListener('click', async () => {
    try {
      micSession = await startMic();
      $('mic-read').textContent = 'mic live (local only)';
      animTicks.push(() => {
        if (!micSession) return;
        const { level, peakHz } = micLevel(micSession.analyser, micSession.ctx.sampleRate);
        const el = document.getElementById('mic-level');
        if (el) el.textContent = `${'█'.repeat(Math.round(level * 18))} ${peakHz} Hz`;
      });
    } catch (e) {
      $('mic-read').textContent = `mic denied/unavailable: ${(e as Error).message}`;
    }
  });
  $('mic-stop').addEventListener('click', () => {
    micSession?.stop();
    micSession = null;
    $('mic-read').textContent = 'mic stopped, device released';
  });
}

function renderSpeaker(body: HTMLElement): void {
  body.innerHTML = `
    <div class="form-row">
      <button type="button" class="neu-btn" id="spk-test">▶ test tone (440 Hz, capped)</button>
      <button type="button" class="neu-btn" id="spk-pick">Choose output device…</button>
      <span class="readout" id="spk-status"></span>
    </div>
    <p class="note">Output selection uses setSinkId where the browser offers it (Chromium-class);
    elsewhere sound goes to the system default. Volume is capped in this page regardless of system volume.</p>`;
  $('spk-test').addEventListener('click', () => {
    ensureAudio();
    if (!audioCtx || !osc || !oscGain) return;
    void audioCtx.resume();
    const prevHz = currentToneHz;
    osc.frequency.setValueAtTime(440, audioCtx.currentTime);
    oscGain.gain.setTargetAtTime(0.18 * state.volume, audioCtx.currentTime, 0.02);
    setTimeout(() => {
      if (oscGain && audioCtx) oscGain.gain.setTargetAtTime(0, audioCtx.currentTime, 0.03);
      if (osc && prevHz && audioCtx) osc.frequency.setValueAtTime(prevHz, audioCtx.currentTime);
    }, 700);
    $('spk-status').textContent = 'test tone played';
  });
  $('spk-pick').addEventListener('click', async () => {
    const media = navigator.mediaDevices as MediaDevices & { selectAudioOutput?: () => Promise<{ deviceId: string; label: string }> };
    if (!media.selectAudioOutput) {
      $('spk-status').textContent = 'Output selection is not available in this browser — system default is used.';
      return;
    }
    try {
      const device = await media.selectAudioOutput();
      $('spk-status').textContent = `output: ${device.label || device.deviceId}`;
    } catch (e) {
      $('spk-status').textContent = (e as Error).message;
    }
  });
}

/* ---------------- panels: open and close ---------------- */

const PANEL_STORE_KEY = 'vhdlcodes-maker-panels-v1';

function panelState(): Record<string, boolean> {
  try { return JSON.parse(localStorage.getItem(PANEL_STORE_KEY) ?? '{}') as Record<string, boolean>; }
  catch { return {}; }
}

function syncPanelButton(panel: HTMLElement): void {
  const min = panel.querySelector<HTMLButtonElement>('[data-act="min"]');
  if (!min) return;
  const collapsed = panel.classList.contains('minimized');
  const name = panel.querySelector('h2')?.textContent ?? 'panel';
  min.textContent = collapsed ? '+' : '–';
  min.setAttribute('aria-expanded', String(!collapsed));
  min.setAttribute('aria-label', `${collapsed ? 'Expand' : 'Collapse'} ${name} panel`);
  min.title = collapsed ? `Open ${name}` : `Collapse ${name}`;
}

function setPanelCollapsed(panel: HTMLElement, collapsed: boolean, remember = true): void {
  panel.classList.toggle('minimized', collapsed);
  syncPanelButton(panel);
  if (remember && panel.dataset.panel) {
    try {
      const all = panelState();
      all[panel.dataset.panel] = collapsed;
      localStorage.setItem(PANEL_STORE_KEY, JSON.stringify(all));
    } catch { /* storage unavailable: collapse still works for this visit */ }
  }
}

/** Open a panel because the user's current action needs it. */
function expandPanel(name: string): void {
  const panel = document.querySelector<HTMLElement>(`[data-panel="${name}"]`);
  if (panel && panel.classList.contains('minimized')) setPanelCollapsed(panel, false);
}

function initPanels(): void {
  const grid = $('panel-grid');
  const remembered = panelState();
  grid.querySelectorAll<HTMLElement>('.panel').forEach((panel) => {
    // Default focus is bench + circuit + code: secondary panels ship
    // collapsed in the markup; a remembered choice wins over the default.
    const name = panel.dataset.panel ?? '';
    if (name in remembered) panel.classList.toggle('minimized', remembered[name]);
    syncPanelButton(panel);
    panel.querySelector('.panel-head')?.addEventListener('click', () => {
      setPanelCollapsed(panel, !panel.classList.contains('minimized'));
    });
  });
}


/* ---------------- plain-language info tooltips (build22) ----------------
   Every slider, knob, dial, select and toggle on the Maker page gets a
   small ⓘ button: hover, focus or tap it for a plain-words explanation
   of what the control is, why it exists, what changing it does and what
   to watch. Text comes from (in order) a data-info attribute, the id
   registry below, keyword rules on the control's label, or a generic
   fallback naming the control — so dynamically generated controls
   (dials, wireless, bridge, control strip) are covered too. A
   MutationObserver re-scans as panels re-render. */

const INFO_BY_ID: Record<string, string> = {
  'rf-l': 'Inductance of the radio tank coil (how strongly it resists changes in current). Together with the capacitance it sets the resonant frequency — the one station the tank listens to. Slide it and watch the resonance readout and field meter: they peak when the tank matches the carrier.',
  'rf-c': 'Capacitance of the radio tank (how much charge it stores). With the coil it sets the resonant frequency, f = 1/(2π√LC). Slide it to tune across stations and watch the field meter peak when you land on the carrier.',
  'rf-d': 'How far the receiving antenna is from the transmitter, in metres. Radio waves spread out and weaken with distance, so the received signal falls as you slide right. Watch the field-strength meter drop — that is why real radios need amplifiers.',
  'wifi-d': 'Distance from the Wi-Fi access point (the router), in metres. Further away means a weaker signal (lower RSSI, measured in dBm — closer to zero is stronger). Watch the link budget and packet animation slow or fail as you slide right.',
  'wifi-w': 'How many walls the Wi-Fi signal must pass through. Each wall absorbs some signal, like distance does. Add walls and watch RSSI fall — this is why the router works better in the same room.',
  'csma-n': 'How many Wi-Fi devices are sharing the same channel. They must take turns talking (that polite waiting is called CSMA). More stations means more collisions and retries — watch the log and the throughput fall.',
  'beam-n': 'How many antenna elements are in the array. More elements can focus the radio beam more tightly in one direction, like a bigger torch reflector. Watch the beam pattern narrow as you add elements.',
  'beam-d': 'Spacing between neighbouring antenna elements, measured in wavelengths. Around half a wavelength works best; too wide and unwanted side beams (grating lobes) appear. Watch the pattern for extra lobes as you slide right.',
  'beam-a': 'The direction the antenna array aims its beam, in degrees. The array does not physically move — tiny timing delays (phase shifts) per element steer the beam. Watch the main lobe swing as you slide.',
  'beam-phase': 'Phase is timing offset: how much one antenna\u2019s wave is delayed versus its neighbour. Equal steps across the row aim the beam; random phases scatter it. Watch the beam pattern reshape as you change it.',
  'beam-taper': 'Tapering makes the edge antennas transmit more weakly than the centre ones. It trades a slightly wider main beam for much weaker side beams. Watch the side lobes shrink as you increase it.',
  'pr-pre': 'Preamble: a run of known bits sent first so the receiver can lock onto the timing, like saying “ready… ready…” before speaking. Too short and the receiver may miss the start — watch the error rate.',
  'pr-pay': 'Payload: how many bytes of actual message each packet carries. Bigger payloads are more efficient but lose more when a packet is damaged. Watch the goodput (useful data per second) change.',
  'pr-rate': 'Data rate: how many bits per second the radio tries to send. Faster needs a cleaner signal; push it too far for the noise level and errors explode. Watch the bit-error readout as you slide.',
  'pr-snr': 'Signal-to-noise ratio: how much stronger the signal is than the background hiss, in decibels. Higher is cleaner. Lower it and watch errors appear — this is the single number that decides whether a link works.',
  'mic-level': 'How loud the pretend microphone signal is, in millivolts. A real mic produces a tiny signal that an amplifier must boost. Raise it and watch the speaker waveform grow — too far and it clips (flattens), which sounds distorted.',
  'pair-latency': 'Simulated delay between the virtual board and the real one, in milliseconds. Real links are never instant; adding latency shows why control loops get sluggish over Bluetooth or Wi-Fi.',
};

const INFO_RULES: [RegExp, string][] = [
  [/supply.*(voltage|rail)|rail voltage|vcc/i, 'The voltage of the power rail feeding the circuit — the “pressure” pushing current around. Raise it and LEDs get brighter and motors faster; too high and parts overheat or burn. Watch the supply-draw meter and part temperatures.'],
  [/current limit|supply.*current/i, 'The most current the pretend bench supply will deliver before it folds back (lowers its voltage to protect itself). Lower it below what the circuit wants and watch voltages sag — real supplies behave exactly like this.'],
  [/resist|ohm|Ω/i, 'Resistance opposes current flow, like a narrow section of pipe. More resistance means less current: LEDs dim, motors slow, timing stretches. Watch the current readout and brightness as you turn it. The coloured bands on a real resistor encode this value.'],
  [/capacit|farad/i, 'Capacitance is how much electric charge the part stores, like a small bucket. Bigger buckets take longer to fill and empty, so blinking and fading get slower. Watch the voltage across it curve smoothly instead of jumping.'],
  [/induct|henry|coil/i, 'Inductance resists changes in current, like a flywheel resists speed changes. Bigger inductance means current ramps more slowly and LC tanks ring at lower frequencies. Watch current lag behind voltage.'],
  [/frequen|\bhz\b/i, 'Frequency is how many times per second the signal repeats, in hertz. Higher frequency means faster blinking, higher pitch, or a higher radio channel. Watch the waveform squeeze or stretch.'],
  [/distance|range/i, 'Distance weakens almost every wireless and sensing signal. Slide it and watch the received strength fall — most follow an inverse-square law, so doubling the distance quarters the power.'],
  [/phase/i, 'Phase is a timing offset between waves. When waves line up they add; when they oppose they cancel. That single idea is behind beamforming, noise cancelling and interference — watch the combined pattern change.'],
  [/gain|amplif/i, 'Gain is how many times bigger the output is than the input. More gain makes quiet signals usable, until the output hits the supply rails and clips flat. Watch for that flattening — it is distortion.'],
  [/volume|level|amplitude/i, 'How big the signal is. Bigger means louder or brighter, until something saturates. Watch the waveform peaks: flat tops mean you have run out of headroom.'],
  [/temperat|therm/i, 'Temperature changes how many parts behave — a thermistor\u2019s resistance falls as it warms, which is how the thermostat example senses heat. Slide it and watch the divider voltage and the comparator trip point.'],
  [/lux|light|bright/i, 'How much light falls on the sensor. Light-sensitive parts change resistance or produce current in proportion, which is how automatic night-lights work. Watch the sensor voltage follow your slider.'],
  [/angle|servo|position/i, 'Sets a physical position — a servo arm angle or a knob rotation. The board commands it with pulses or reads it back as a voltage. Watch the part move and the current it draws while moving.'],
  [/speed|rpm|motor/i, 'How fast things move. For a motor, speed rises with voltage and falls under load, and a spinning motor generates its own opposing voltage (back-EMF). Watch RPM and current trade off.'],
  [/duty|pwm/i, 'PWM (pulse-width modulation) switches a pin on and off very fast; the duty cycle is the fraction of time it is on. 50% duty looks like half voltage to an LED or motor. Watch brightness or speed follow the duty.'],
  [/threshold|hysteresis|trip/i, 'The voltage at which a comparator or gate decides “high” versus “low”. Hysteresis adds a small gap between switch-on and switch-off so noise near the threshold cannot make the output chatter. Watch the switching point move.'],
  [/wavelength|antenna.*(length|len)/i, 'Antennas work best near a quarter or half of the wavelength of the signal. Length, frequency and the board material all interact. Watch the resonance / S11 readout: below −10 dB is the usual “good enough to ship” bar.'],
  [/bandwidth|\bq\b|quality factor/i, 'Q describes how sharply a tuned circuit selects one frequency and rejects neighbours. High Q is selective but fussy; low Q is forgiving but lets interference in. Watch the response peak narrow or widen.'],
  [/baud|bit.?rate/i, 'How many bits per second are sent. Both ends must agree on the rate or the received text turns to garbage. Watch the terminal: mismatched baud is a classic real-world bug.'],
  [/voltage|\bvolt/i, 'Voltage is electrical pressure between two points. Changing it changes how hard current is pushed through the circuit. Watch wire colours, LED brightness and the meters react.'],
  [/current|\bamp/i, 'Current is how much charge flows per second, in amperes (usually milliamps here). Parts have limits — exceed them and things heat up or burn. Watch the supply-draw meter.'],
];

function infoLabelFor(el: HTMLElement): string {
  const wrap = el.closest('.ctl, .dial-wrap');
  const raw =
    el.getAttribute('aria-label') ||
    wrap?.querySelector('label, .dial-label')?.textContent ||
    el.closest('label')?.textContent ||
    (el as HTMLInputElement).placeholder ||
    el.id ||
    'this control';
  return raw.replace(/\s+/g, ' ').replace(/[:\u24d8i]\s*$/, '').trim();
}

function infoTextFor(el: HTMLElement): string {
  const direct = el.dataset.info;
  if (direct) return direct;
  if (el.id && INFO_BY_ID[el.id]) return INFO_BY_ID[el.id];
  const label = infoLabelFor(el);
  for (const [re, text] of INFO_RULES) if (re.test(label)) return text;
  const kind = el.classList.contains('toggle') || el.classList.contains('slide-sw') || el.getAttribute('role') === 'switch'
    ? 'This is a switch: click it (or press Space when focused) to connect or disconnect that part of the circuit. Watch what lights, moves or stops — and listen for contact bounce in the readings, which real switches also produce.'
    : el.classList.contains('knob-ctl') || el.classList.contains('dial-knob')
      ? 'Drag in a circle, use the arrow keys, or type a value to turn this knob. It changes the part\u2019s value live while the circuit runs — watch the wire colours, meters and the Teach-me note react. Nothing can break; turn it back any time.'
      : el.tagName === 'SELECT'
        ? 'Choose one option from this list. The change applies immediately — watch the panel below update, and compare the readings before and after to see what the choice actually did.'
        : `This sets ${label.charAt(0).toLowerCase()}${label.slice(1)}. Change it while the circuit runs and watch the wire colours, the meters and the Teach-me note — the simulation reacts immediately, and nothing can break.`;
  return kind;
}

let infoTip: HTMLElement | null = null;
let infoTipFor: HTMLElement | null = null;

function hideInfoTip(): void {
  if (infoTip) infoTip.hidden = true;
  if (infoTipFor) delete infoTipFor.dataset.tipPinned;
  infoTipFor = null;
}

function showInfoTip(anchor: HTMLElement, text: string, title: string): void {
  if (!infoTip) {
    infoTip = document.createElement('div');
    infoTip.className = 'info-tip';
    infoTip.id = 'info-tip';
    infoTip.setAttribute('role', 'tooltip');
    document.body.append(infoTip);
  }
  infoTip.innerHTML = `<b>${escapeHtml(title)}</b><p>${escapeHtml(text)}</p>`;
  infoTip.hidden = false;
  infoTipFor = anchor;
  const r = anchor.getBoundingClientRect();
  const w = Math.min(320, window.innerWidth - 24);
  infoTip.style.width = `${w}px`;
  const left = Math.max(12, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 12));
  infoTip.style.left = `${left}px`;
  const tipH = infoTip.offsetHeight;
  const above = r.bottom + tipH + 14 > window.innerHeight && r.top - tipH - 10 > 0;
  infoTip.style.top = above ? `${r.top - tipH - 10}px` : `${r.bottom + 10}px`;
  infoTip.classList.toggle('above', above);
}

function makeInfoDot(el: HTMLElement): HTMLButtonElement {
  const label = infoLabelFor(el);
  const dot = document.createElement('button');
  dot.type = 'button';
  dot.className = 'info-dot';
  dot.textContent = 'i';
  dot.dataset.info = infoTextFor(el);
  dot.dataset.infoTitle = label;
  dot.setAttribute('aria-label', `What is ${label}? Plain-language explanation`);
  dot.setAttribute('aria-describedby', 'info-tip');
  return dot;
}

/** Attach ⓘ buttons to every slider/knob/dial/select/toggle lacking one. */
function attachInfoDots(): void {
  const root = document.querySelector('.mk');
  if (!root) return;
  // One ⓘ per dial card and per tactile control card (they contain the
  // actual knob/switch, so the card is the unit a person reads).
  root.querySelectorAll<HTMLElement>('.dial-wrap:not([data-info-done]), .ctl:not([data-info-done])')
    .forEach((wrap) => {
      wrap.dataset.infoDone = 'true';
      const control = wrap.querySelector<HTMLElement>('.dial-knob, .knob-ctl, [role="switch"], .push-btn, .dip button, input, select') ?? wrap;
      const dot = makeInfoDot(control);
      const head = wrap.querySelector('.dial-head, label');
      if (head) head.append(dot); else wrap.prepend(dot);
    });
  root.querySelectorAll<HTMLElement>(
    'input[type="range"], select, input[type="checkbox"], input[type="search"], [role="switch"], .knob-ctl, .dial-knob')
    .forEach((el) => {
      if (el.dataset.infoDone || el.closest('.dial-wrap, .ctl, .ex-menu')) return;
      el.dataset.infoDone = 'true';
      const dot = makeInfoDot(el);
      const label = el.closest('label');
      if (label && label.parentElement) label.after(dot);
      else el.after(dot);
    });
}

function initInfoTips(): void {
  attachInfoDots();
  let queued = false;
  const observer = new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; attachInfoDots(); });
  });
  const root = document.querySelector('.mk');
  if (root) observer.observe(root, { childList: true, subtree: true });

  const anchorOf = (t: EventTarget | null): HTMLElement | null => {
    const el = (t as HTMLElement)?.closest?.('.info-dot, [data-info]') as HTMLElement | null;
    return el && el.dataset.info ? el : null;
  };
  document.addEventListener('mouseover', (e) => {
    const a = anchorOf(e.target);
    if (a && a !== infoTipFor) showInfoTip(a, a.dataset.info!, a.dataset.infoTitle || infoLabelFor(a));
    else if (infoTipFor && !(e.target as HTMLElement).closest?.('.info-tip')) hideInfoTip();
  });
  document.addEventListener('focusin', (e) => {
    const a = anchorOf(e.target);
    if (a && a !== infoTipFor) {
      showInfoTip(a, a.dataset.info!, a.dataset.infoTitle || infoLabelFor(a));
    }
  });
  document.addEventListener('focusout', (e) => {
    if (infoTipFor && e.target === infoTipFor) hideInfoTip();
  });
  document.addEventListener('click', (e) => {
    const dot = (e.target as HTMLElement).closest?.('.info-dot') as HTMLElement | null;
    if (dot) {
      e.preventDefault();
      e.stopPropagation();
      if (dot.dataset.tipPinned === 'true' && infoTipFor === dot) {
        delete dot.dataset.tipPinned;
        hideInfoTip();
      } else {
        dot.dataset.tipPinned = 'true';
        showInfoTip(dot, dot.dataset.info!, dot.dataset.infoTitle || infoLabelFor(dot));
      }
    } else if (infoTipFor && !(e.target as HTMLElement).closest?.('.info-tip')) {
      hideInfoTip();
    }
  }, true);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hideInfoTip();
  });
  window.addEventListener('scroll', hideInfoTip, { passive: true });
  window.addEventListener('resize', hideInfoTip);
}

/* ---------------- init ---------------- */

function init(): void {
  controller = makeController();
  initWorker();
  renderBoardSelector();
  renderPalette();
  $('palette-search').addEventListener('input', () => { paletteQuery = ($('palette-search') as HTMLInputElement).value; renderPalette(); });
  renderExamples();
  initInfoTips();
  renderCapabilities();
  initSerial();
  initCanvas();
  initProbeBar();
  initPanels();
  initWaveViewer();
  $('catalog-grid').innerHTML = CATALOG.map((entry) => `
    <div class="catalog-item"><span class="catalog-thumb">${partThumbnail(entry.type)}</span><b>${escapeHtml(entry.name)}</b>
    <span class="pill ${entry.status}">${entry.status === 'working' ? 'WORKING' : 'PLANNED'}</span>
    <p>${escapeHtml(entry.note)}</p></div>`).join('');

  const examples = buildExamples();
  // Deep links: #example=<id> (canonical) and ?example=<id> (llms.txt / external AIs).
  const hash = new URLSearchParams(location.hash.replace(/^#/, ''));
  const query = new URLSearchParams(location.search);
  for (const [k, v] of query) if (!hash.has(k)) hash.set(k, v);
  const wanted = examples.find((e) => e.id === hash.get('example')), last = projects.last();
  if (!wanted && last && !hash.get('p')) openBench(last.bench, last.id); else openBench(exampleBench(wanted ?? examples[0]), null);
  if (hash.get('p')) void openShared(hash.get('p')!);
  addEventListener('hashchange', () => {
    const next = new URLSearchParams(location.hash.slice(1)), ex = examplesById.get(next.get('example') ?? '');
    if (next.get('p')) void openShared(next.get('p')!); else if (ex) loadExample(ex);
  });
  setInterval(keepBench, 700);
  addEventListener('pagehide', keepBench);
  $('share-btn').addEventListener('click', () => void shareBench());
  $('new-bench').addEventListener('click', () => { newBench(); closeExampleMenu(true); });
  const hashBoard = hash.get('board') as BoardKind | null;
  if (hashBoard && BOARD_ART[hashBoard]) setBoard(hashBoard);
  if (hash.get('mode') === 'grid') setMode('grid');
  if (hash.get('tab')) { expandPanel('wireless'); switchWirelessTab(hash.get('tab')!); }
  else renderWireless();
  if (hash.get('bridge')) { expandPanel('bridge'); switchBridgeTab(hash.get('bridge')!); }
  else renderBridge();
  if (hash.get('robot') === '1') {
    expandPanel('robot');
    state.robotDemo = true;
    $('robot-demo').setAttribute('aria-pressed', 'true');
  }
  if (hash.get('run') === '1') void toggleRun();
  // Deep-link probes: #probeA=<node>&probeB=<node> places markers.
  for (const key of ['A', 'B'] as const) {
    const node = hash.get(`probe${key}`);
    if (!node) continue;
    for (const c of state.comps) {
      const k = c.pins.indexOf(node);
      if (k >= 0) {
        const [lx, ly] = pinPos(c, k);
        setTapProbe(key, { node, x: lx, y: ly, compId: c.id });
        break;
      }
    }
  }
  const scrollTo = hash.get('scroll');
  if (scrollTo === 'examples') openExampleMenu();
  else if (scrollTo) {
    expandPanel(scrollTo);
    document.querySelector(`[data-panel="${scrollTo}"]`)?.scrollIntoView();
  }
  const tabs = ['tab-sketch', 'tab-parts'].map((id) => $(id));
  const showTab = (on: HTMLElement) => tabs.forEach((t) => { const sel = t === on; t.setAttribute('aria-selected', String(sel)); t.tabIndex = sel ? 0 : -1; $(t.getAttribute('aria-controls')!).hidden = !sel; });
  tabs.forEach((t, k) => { t.addEventListener('click', () => showTab(t)); t.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { showTab(tabs[1 - k]); tabs[1 - k].focus(); } }); });
  $('undo-btn').addEventListener('click', undoBench);
  // For the browser tests: the live circuit and where its parts and jumpers are drawn.
  (window as unknown as Record<string, unknown>).__bench = { state, links: benchLinks, centre, header: headerXY, hole: bb.holeXY, view: () => [VIEW_W, viewH()] };
  $('mode-breadboard').addEventListener('click', () => setMode('breadboard'));
  $('mode-grid').addEventListener('click', () => setMode('grid'));
  $('run-btn').addEventListener('click', () => void toggleRun());
  $('pause-btn').addEventListener('click', () => {
    state.paused = !state.paused;
    $('pause-btn').setAttribute('aria-pressed', String(state.paused));
    $('pause-btn').textContent = state.paused ? 'Resume' : 'Pause';
  });
  $('speed').addEventListener('input', () => {
    const v = Number(($('speed') as HTMLInputElement).value);
    state.speed = Math.pow(2, v);
    $('speed-read').textContent = state.speed < 1 ? `${state.speed.toFixed(2)}× slow-mo` : `${state.speed.toFixed(1)}×`;
  });
  $('code-editor').addEventListener('input', () => { highlightCode(); $('code-mark').hidden = true; });
  $('code-editor').addEventListener('scroll', followScroll);
  $('code-editor').addEventListener('keydown', editorKey);
  $('probe-select').addEventListener('change', () => {
    state.probeNode = ($('probe-select') as HTMLSelectElement).value;
    scopeHistory.length = 0;
  });
  $('scope-pause').addEventListener('click', () => {
    scopeFrozen = !scopeFrozen;
    $('scope-pause').setAttribute('aria-pressed', String(scopeFrozen));
  });
  $('sound-btn').addEventListener('click', () => {
    state.soundOn = !state.soundOn;
    if (state.soundOn) {
      ensureAudio();
      void audioCtx?.resume();
    }
    $('sound-btn').textContent = state.soundOn ? 'Sound on' : 'Sound off';
    $('sound-btn').setAttribute('aria-pressed', String(state.soundOn));
  });
  $('volume').addEventListener('input', () => {
    state.volume = Number(($('volume') as HTMLInputElement).value) / 100;
  });
  $('click-btn').addEventListener('click', () => {
    state.clicksOn = !state.clicksOn;
    $('click-btn').setAttribute('aria-pressed', String(state.clicksOn));
  });
  $('robot-demo').addEventListener('click', () => {
    state.robotDemo = !state.robotDemo;
    $('robot-demo').setAttribute('aria-pressed', String(state.robotDemo));
  });
  $('robot-reset').addEventListener('click', () => robot.reset());
  document.querySelectorAll('#wireless-tabs button').forEach((b) => {
    b.addEventListener('click', () => switchWirelessTab((b as HTMLElement).dataset.tab!));
  });
  document.querySelectorAll('#bridge-tabs button').forEach((b) => {
    b.addEventListener('click', () => switchBridgeTab((b as HTMLElement).dataset.tab!));
  });
  requestAnimationFrame(loop);
}

function setMode(mode: 'breadboard' | 'grid'): void {
  state.mode = mode;
  $('mode-breadboard').setAttribute('aria-pressed', String(mode === 'breadboard'));
  $('mode-grid').setAttribute('aria-pressed', String(mode === 'grid'));
  placeStage();
}

/** On a phone the board is wider than the screen: start where the parts are. */
function scrollToCircuit(): void {
  const box = $('bench-scroll'); bb.placeAll(state.comps);
  const xs = state.comps.filter((c) => c.type !== 'wire').map((c) => centre(c)[0]);
  if (xs.length) box.scrollLeft = (((Math.min(...xs) + Math.max(...xs)) / 2) / VIEW_W) * box.scrollWidth - box.clientWidth / 2;
}

/** Lay the controller picture over the bench so its pins meet the wires. */
function placeStage(): void {
  const shell = document.querySelector<HTMLElement>('.canvas-shell')!, stage = $('board-stage'), r = stageRect();
  shell.dataset.mode = state.mode;
  stage.style.left = `${(r.x / VIEW_W) * 100}%`; stage.style.top = `${(r.y / viewH()) * 100}%`; stage.style.width = `${(r.w / VIEW_W) * 100}%`;
}

function setBoard(board: BoardKind): void {
  if (state.board === board) return;
  state.board = board;
  controller.stop();
  controller = makeController();
  state.supplyV = BOARDS[board].vcc;
  syncBoardButtons();
  renderBoardArt();
  renderSupplyDials();
  loadSolver();
  bus.write(`[controller swapped: ${BOARDS[board].name} — pin nodes changed, check jumpers]\n`);
}

init();
