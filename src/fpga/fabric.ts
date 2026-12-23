/**
 * FPGA architecture teaching model — generic CLB/BRAM/DSP fabric.
 *
 * Honest labels: this is an emulation/visualization of how SRAM FPGAs
 * work (LUT truth tables in config SRAM, flip-flops, carry chains,
 * switch-matrix routing). Mapping/placement/routing here are
 * deterministic teaching versions of the real algorithms, labelled as
 * such. No vendor architecture, no bitstream download — the
 * "programming" animation shows configuration bits conceptually.
 * Pure module, unit-tested in tests/fpga-tests.ts.
 */

export const FABRIC_COLS = 12;
export const FABRIC_ROWS = 8;
export const BRAM_COL = 3;
export const DSP_COL = 8;

export type CellKind = 'clb' | 'bram' | 'dsp';
export function cellKind(col: number): CellKind {
  if (col === BRAM_COL) return 'bram';
  if (col === DSP_COL) return 'dsp';
  return 'clb';
}

/** LUT evaluation: config bits are the truth table; inputs select a row. */
export function lutEval(configBits: number[], inputs: number[]): number {
  let index = 0;
  for (let i = inputs.length - 1; i >= 0; i--) index = (index << 1) | (inputs[i] & 1);
  return (configBits[index] ?? 0) & 1;
}

/** Build LUT config bits from a boolean function of n inputs. */
export function lutConfig(nInputs: number, fn: (inputs: number[]) => number): number[] {
  const bits: number[] = [];
  for (let row = 0; row < 1 << nInputs; row++) {
    const inputs = Array.from({ length: nInputs }, (_, i) => (row >> i) & 1);
    bits.push(fn(inputs) & 1);
  }
  return bits;
}

export interface PlacedLut {
  id: string;
  label: string;
  col: number;
  row: number;
  inputs: string[]; // net names
  config: number[]; // truth table, one bit per input combination
  /** Flip-flop on this LUT output (registered). */
  registered: boolean;
  stateBit?: string;
}

export interface Route {
  net: string;
  from: { col: number; row: number };
  to: { col: number; row: number };
  /** Manhattan path cells through switch matrices. */
  path: { col: number; row: number }[];
  /** Programmable interconnect points used. */
  pips: number;
  critical: boolean;
}

export interface FpgaExample {
  id: string;
  title: string;
  verilog: string;
  teach: string;
  stateBits: string[];
  luts: PlacedLut[];
  ioPins: { name: string; direction: 'in' | 'out'; net: string }[];
  /** Next-state / output evaluation given state + inputs, via LUTs. */
  evaluate: (state: Record<string, number>, inputs: Record<string, number>,
    lutOut: Record<string, number>) => { next: Record<string, number>; outputs: Record<string, number> };
}

function place(id: string, label: string, col: number, row: number,
  inputs: string[], config: number[], registered = false, stateBit?: string): PlacedLut {
  return { id, label, col, row, inputs, config, registered, stateBit };
}

// Counter: 4-bit, each next-bit is a LUT of lower bits + enable.
// q0' = ~q0; q1' = q1^q0; q2' = q2^(q1&q0); q3' = q3^(q2&q1&q0) (en=1 class)
const counterLuts: PlacedLut[] = [
  place('lut-q0', 'q0 next', 1, 2, ['q0', 'en'], lutConfig(2, ([q0, en]) => en ? q0 ^ 1 : q0), true, 'q0'),
  place('lut-q1', 'q1 next', 2, 2, ['q0', 'q1', 'en'], lutConfig(3, ([q0, q1, en]) => en ? q1 ^ q0 : q1), true, 'q1'),
  place('lut-q2', 'q2 next', 4, 2, ['q0', 'q1', 'q2', 'en'], lutConfig(4, ([q0, q1, q2, en]) => en ? q2 ^ (q0 & q1) : q2), true, 'q2'),
  place('lut-q3', 'q3 next', 5, 2, ['q0', 'q1', 'q2', 'q3', 'en'], lutConfig(5, ([q0, q1, q2, q3, en]) => en ? q3 ^ (q0 & q1 & q2) : q3), true, 'q3'),
  place('lut-carry', 'carry chain', 2, 3, ['q0', 'q1'], lutConfig(2, ([a, b]) => a & b)),
  place('lut-led', 'LED decode', 6, 3, ['q3', 'q2'], lutConfig(2, ([a, b]) => a | b)),
];

const trafficLuts: PlacedLut[] = [
  place('lut-s0', 'state s0 next', 1, 3, ['s0', 's1', 'tick'], lutConfig(3, ([s0, s1, t]) => t ? ((s0 ^ 1) & (s1 ^ 1)) | (s1 & (s0 ^ 1)) : s0), true, 's0'),
  place('lut-s1', 'state s1 next', 2, 3, ['s0', 's1', 'tick'], lutConfig(3, ([s0, s1, t]) => t ? s1 ^ (s0 ^ 1) : s1), true, 's1'),
  place('lut-red', 'RED lamp', 4, 2, ['s0', 's1'], lutConfig(2, ([s0, s1]) => (s0 ^ 1) & (s1 ^ 1))),
  place('lut-amber', 'AMBER lamp', 5, 2, ['s0', 's1'], lutConfig(2, ([s0, s1]) => s0 & (s1 ^ 1))),
  place('lut-green', 'GREEN lamp', 6, 2, ['s0', 's1'], lutConfig(2, ([_s0, s1]) => s1)),
];

const aluLuts: PlacedLut[] = [
  place('lut-sum0', 'sum bit0 (LUT)', 1, 2, ['a0', 'b0', 'op'], lutConfig(3, ([a, b, op]) => op ? a ^ b : a & b)),
  place('lut-sum1', 'sum bit1 (LUT)', 2, 2, ['a1', 'b1', 'op', 'carry'], lutConfig(4, ([a, b, op, c]) => op ? a ^ b ^ c : a & b)),
  place('lut-carry', 'carry generate', 4, 2, ['a0', 'b0'], lutConfig(2, ([a, b]) => a & b)),
  place('lut-zero', 'zero flag', 5, 3, ['sum0', 'sum1'], lutConfig(2, ([a, b]) => (a | b) ^ 1)),
  place('lut-dsp', 'DSP slice hint', 8, 2, ['a0', 'b0'], lutConfig(2, ([a, b]) => a & b)),
];

const uartLuts: PlacedLut[] = [
  place('lut-shift0', 'shift reg b0', 1, 2, ['b1'], lutConfig(1, ([b1]) => b1), true, 'b0'),
  place('lut-shift1', 'shift reg b1', 2, 2, ['b2'], lutConfig(1, ([b2]) => b2), true, 'b1'),
  place('lut-shift2', 'shift reg b2', 4, 2, ['b3'], lutConfig(1, ([b3]) => b3), true, 'b2'),
  place('lut-shift3', 'shift reg b3', 5, 2, ['data'], lutConfig(1, ([data]) => data), true, 'b3'),
  place('lut-baud', 'baud tick', 6, 3, ['b0', 'b1'], lutConfig(2, ([a, b]) => a & b)),
];

function evalViaLuts(example: FpgaExample, state: Record<string, number>,
  inputs: Record<string, number>): Record<string, number> {
  const nets: Record<string, number> = { ...state, ...inputs };
  const lutOut: Record<string, number> = {};
  // Two passes so combinational chains settle (teaching settle).
  for (let pass = 0; pass < 3; pass++) {
    for (const lut of example.luts) {
      const ins = lut.inputs.map((n) => nets[n] ?? 0);
      const out = lutEval(lut.config, ins);
      lutOut[lut.id] = out;
      if (!lut.registered) nets[lut.id.replace('lut-', '')] = out;
    }
  }
  return lutOut;
}

export const FPGA_EXAMPLES: FpgaExample[] = [
  {
    id: 'fpga-counter', title: '4-bit counter',
    verilog: 'always @(posedge clk)\n  if (en) count <= count + 1;\nassign led = count;',
    teach: 'Each count bit is one LUT (next-state logic) feeding one flip-flop in the same CLB. The carry chain between CLBs is dedicated fast wiring — counters are why it exists. Step the clock and probe q0..q3.',
    stateBits: ['q0', 'q1', 'q2', 'q3'],
    luts: counterLuts,
    ioPins: [
      { name: 'clk', direction: 'in', net: 'clk' }, { name: 'en', direction: 'in', net: 'en' },
      { name: 'led[3:0]', direction: 'out', net: 'q3' },
    ],
    evaluate: (state, _inputs, lutOut) => ({
      next: { q0: lutOut['lut-q0'], q1: lutOut['lut-q1'], q2: lutOut['lut-q2'], q3: lutOut['lut-q3'] },
      outputs: { count: (state.q3 << 3) | (state.q2 << 2) | (state.q1 << 1) | state.q0, led: lutOut['lut-led'] },
    }),
  },
  {
    id: 'fpga-traffic', title: 'Traffic light FSM',
    verilog: 'always @(posedge clk) if (tick)\n  state <= next_state(state);\nassign {red,amber,green} = decode(state);',
    teach: 'A finite-state machine is just LUTs computing next-state from current-state flip-flops, plus LUTs decoding lamps. Two flip-flops, five LUTs — the whole controller.',
    stateBits: ['s0', 's1'],
    luts: trafficLuts,
    ioPins: [
      { name: 'tick', direction: 'in', net: 'tick' },
      { name: 'red', direction: 'out', net: 'red' }, { name: 'green', direction: 'out', net: 'green' },
    ],
    evaluate: (_state, _inputs, lutOut) => ({
      next: { s0: lutOut['lut-s0'], s1: lutOut['lut-s1'] },
      outputs: { red: lutOut['lut-red'], amber: lutOut['lut-amber'], green: lutOut['lut-green'] },
    }),
  },
  {
    id: 'fpga-alu', title: '2-bit ALU slice',
    verilog: 'assign sum = op ? a + b : a & b;\nassign zero = (sum == 0);',
    teach: 'Arithmetic maps to LUTs plus the carry chain; bigger multipliers get pushed into DSP slices (hardened blocks) instead of burning hundreds of LUTs. Toggle a/b/op inputs and probe sum.',
    stateBits: [],
    luts: aluLuts,
    ioPins: [
      { name: 'a[1]', direction: 'in', net: 'a1' }, { name: 'a[0]', direction: 'in', net: 'a0' },
      { name: 'b[1]', direction: 'in', net: 'b1' }, { name: 'b[0]', direction: 'in', net: 'b0' },
      { name: 'op', direction: 'in', net: 'op' },
      { name: 'sum[1]', direction: 'out', net: 'sum1' }, { name: 'sum[0]', direction: 'out', net: 'sum0' },
      { name: 'zero', direction: 'out', net: 'zero' },
    ],
    evaluate: (_state, _inputs, lutOut) => ({
      next: {},
      outputs: { sum0: lutOut['lut-sum0'], sum1: lutOut['lut-sum1'], zero: lutOut['lut-zero'] },
    }),
  },
  {
    id: 'fpga-uart', title: 'UART shift register',
    verilog: 'always @(posedge baud_clk)\n  shift <= {data, shift[3:1]};\nassign tx = shift[0];',
    teach: 'Serial transmission is a shift register: four flip-flops in four CLBs, each LUT just passes the neighbour bit. Real UARTs add baud-rate counters and framing — same building blocks.',
    stateBits: ['b0', 'b1', 'b2', 'b3'],
    luts: uartLuts,
    ioPins: [
      { name: 'data', direction: 'in', net: 'data' }, { name: 'tx', direction: 'out', net: 'b0' },
    ],
    evaluate: (state, _inputs, lutOut) => ({
      next: { b0: lutOut['lut-shift0'], b1: lutOut['lut-shift1'], b2: lutOut['lut-shift2'], b3: lutOut['lut-shift3'] },
      outputs: { tx: state.b0 },
    }),
  },
];

export interface FabricSim {
  example: FpgaExample;
  state: Record<string, number>;
  inputs: Record<string, number>;
  lutOut: Record<string, number>;
  outputs: Record<string, number>;
  cycles: number;
  routes: Route[];
  utilization: { lutsUsed: number; lutsTotal: number; ffsUsed: number; bramUsed: number; dspUsed: number };
  congestion: Record<string, number>;
}

export function routeExample(example: FpgaExample): Route[] {
  const byNet = new Map<string, PlacedLut>();
  for (const lut of example.luts) {
    if (lut.stateBit) byNet.set(lut.stateBit, lut);
    byNet.set(lut.id.replace('lut-', ''), lut);
  }
  const routes: Route[] = [];
  for (const lut of example.luts) {
    for (const net of lut.inputs) {
      const src = byNet.get(net);
      if (!src || src === lut) continue;
      const path: { col: number; row: number }[] = [];
      let { col, row } = src;
      path.push({ col, row });
      while (col !== lut.col) { col += Math.sign(lut.col - col); path.push({ col, row }); }
      while (row !== lut.row) { row += Math.sign(lut.row - row); path.push({ col, row }); }
      routes.push({
        net, from: { col: src.col, row: src.row }, to: { col: lut.col, row: lut.row },
        path, pips: path.length * 2, critical: false,
      });
    }
  }
  const longest = Math.max(0, ...routes.map((r) => r.path.length));
  for (const r of routes) r.critical = r.path.length === longest && longest > 2;
  return routes;
}

export function createSim(exampleId: string): FabricSim {
  const master = FPGA_EXAMPLES.find((e) => e.id === exampleId) ?? FPGA_EXAMPLES[0];
  // Own copy of the truth tables, so edited LUT bits go back on reset.
  const example = { ...master, luts: master.luts.map((l) => ({ ...l, config: [...l.config] })) };
  const state: Record<string, number> = {};
  for (const b of example.stateBits) state[b] = example.id === 'fpga-uart' ? 1 : 0;
  const inputs: Record<string, number> = {
    en: 1, tick: 1, op: 1, data: 1,
    a0: 1, a1: 0, b0: 1, b1: 1, clk: 0,
  };
  const routes = routeExample(example);
  const congestion: Record<string, number> = {};
  for (const r of routes) for (const cell of r.path) {
    const key = `${cell.col},${cell.row}`;
    congestion[key] = (congestion[key] ?? 0) + 1;
  }
  const sim: FabricSim = {
    example, state, inputs, lutOut: {}, outputs: {}, cycles: 0, routes,
    utilization: {
      lutsUsed: example.luts.length,
      // Denominator is CLB slots (80): each placed LUT occupies one CLB in
      // this teaching model. Total LUT6 capacity is 2 per CLB = 160
      // (FABRIC_SPEC.totalLuts); the UI labels both numbers.
      lutsTotal: FABRIC_COLS * FABRIC_ROWS - FABRIC_ROWS * 2,
      ffsUsed: example.luts.filter((l) => l.registered).length,
      bramUsed: 0, dspUsed: example.id === 'fpga-alu' ? 1 : 0,
    },
    congestion,
  };
  settle(sim);
  return sim;
}

export function settle(sim: FabricSim): void {
  sim.lutOut = evalViaLuts(sim.example, sim.state, sim.inputs);
  sim.outputs = sim.example.evaluate(sim.state, sim.inputs, sim.lutOut).outputs;
}

/** One clock edge: registered LUT outputs become the new state. */
export function stepClock(sim: FabricSim): void {
  settle(sim);
  const { next } = sim.example.evaluate(sim.state, sim.inputs, sim.lutOut);
  sim.state = { ...sim.state, ...next };
  sim.cycles++;
  settle(sim);
}

export function probeNet(sim: FabricSim, net: string): number | undefined {
  if (net in sim.state) return sim.state[net];
  if (net in sim.inputs) return sim.inputs[net];
  if (net in sim.outputs) return sim.outputs[net];
  const lut = sim.example.luts.find((l) => l.id === net || l.id.replace('lut-', '') === net);
  if (lut) return sim.lutOut[lut.id];
  return undefined;
}

/** Tiny BRAM model: 16 words x 8 bits, synchronous read/write. */
export class Bram {
  words = new Array<number>(16).fill(0);
  write(addr: number, data: number): void { this.words[addr & 15] = data & 0xff; }
  read(addr: number): number { return this.words[addr & 15]; }
}

export const CONFIG_TECH = {
  sram: {
    label: 'SRAM configuration',
    note: 'Config bits live in SRAM cells next to every LUT and switch. Volatile: power off = blank chip, so it reloads from flash at boot in milliseconds. Reprogrammable forever — that is what the programming animation streams in.',
  },
  antifuse: {
    label: 'Antifuse / fuse',
    note: 'One-time programmable: programming physically forms (antifuse) or blows (fuse) connections. Non-volatile, instant-on, radiation-tolerant — but program it wrong and the chip is scrap. No reload, no updates.',
  },
} as const;

/* ---------- Build20: proper floorplan specification marks ---------- */
export const FABRIC_SPEC = {
  cols: FABRIC_COLS, rows: FABRIC_ROWS,
  clbColumns: FABRIC_COLS - 2, bramColumns: 1, dspColumns: 1,
  lutsPerClb: 2, lutInputs: 6, ffsPerClb: 2,
  bramKbPerBlock: 36, dspLabel: 'DSP48-class MAC',
  ioBanks: 4, configFramesPerColumn: FABRIC_ROWS,
  get totalClbs() { return this.clbColumns * this.rows; },
  get totalLuts() { return this.totalClbs * this.lutsPerClb; },
  get totalFfs() { return this.totalClbs * this.ffsPerClb; },
  get totalBramKb() { return this.bramColumns * this.rows * this.bramKbPerBlock; },
} as const;

export interface IoPad { name: string; bank: number; side: 'N'|'S'|'E'|'W'; kind: 'clk'|'rst'|'led'|'sw'|'uart'|'gpio'|'power'; }
export const IO_PADS: IoPad[] = [
  { name: 'CLK', bank: 0, side: 'N', kind: 'clk' }, { name: 'RST', bank: 0, side: 'N', kind: 'rst' },
  { name: 'LED[0]', bank: 0, side: 'N', kind: 'led' }, { name: 'LED[1]', bank: 0, side: 'N', kind: 'led' },
  { name: 'LED[2]', bank: 1, side: 'E', kind: 'led' }, { name: 'LED[3]', bank: 1, side: 'E', kind: 'led' },
  { name: 'UART_TX', bank: 1, side: 'E', kind: 'uart' }, { name: 'UART_RX', bank: 1, side: 'E', kind: 'uart' },
  { name: 'SW[0]', bank: 2, side: 'S', kind: 'sw' }, { name: 'SW[1]', bank: 2, side: 'S', kind: 'sw' },
  { name: 'SW[2]', bank: 2, side: 'S', kind: 'sw' }, { name: 'SW[3]', bank: 2, side: 'S', kind: 'sw' },
  { name: 'GPIO[0]', bank: 3, side: 'W', kind: 'gpio' }, { name: 'GPIO[1]', bank: 3, side: 'W', kind: 'gpio' },
  { name: 'VCC', bank: 3, side: 'W', kind: 'power' }, { name: 'GND', bank: 3, side: 'W', kind: 'power' },
];
export const HARD_BLOCKS = [
  { id: 'pll', label: 'PLL / MMCM', detail: 'clock synthesis + phase shift' },
  { id: 'config', label: 'Config / JTAG', detail: 'configuration controller, frame write' },
  { id: 'bram', label: 'BRAM 36 Kb', detail: 'true dual-port block RAM column' },
  { id: 'dsp', label: 'DSP MAC', detail: 'multiply-accumulate slice column' },
] as const;
/** Config frames written column-by-column during programming. */
export function configFrameOrder(): { col: number; frame: number }[] {
  const out: { col: number; frame: number }[] = [];
  for (let col = 0; col < FABRIC_COLS; col++)
    for (let frame = 0; frame < FABRIC_ROWS; frame++) out.push({ col, frame });
  return out;
}
/** Critical-path delay estimate (labelled teaching estimate, ns). */
export function criticalPathNs(routeHops: number, lutLevels: number): number {
  return +(lutLevels * 0.45 + Math.max(0, routeHops - 1) * 0.35 + 0.3).toFixed(2);
}
