/** FPGA fabric model tests (build19). Run: npm run test:fpga */
import {
  lutEval, lutConfig, createSim, stepClock, settle, probeNet, Bram,
  FPGA_EXAMPLES, routeExample, cellKind, CONFIG_TECH, FABRIC_SPEC, IO_PADS, HARD_BLOCKS, configFrameOrder, criticalPathNs,
} from '../src/fpga/fabric.js';

let passed = 0, failed = 0;
const check = (name: string, ok: boolean, extra = '') => {
  if (ok) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name} ${extra}`); }
};

// LUT truth-table evaluation
const xor = lutConfig(2, ([a, b]) => a ^ b);
check('LUT XOR truth table', xor.join('') === '0110', xor.join(''));
check('lutEval selects row', lutEval(xor, [1, 0]) === 1 && lutEval(xor, [1, 1]) === 0);
const and4 = lutConfig(4, (i) => i.every((b) => b === 1) ? 1 : 0);
check('LUT4 config is 16 bits, one hot', and4.length === 16 && and4.filter(Boolean).length === 1);

// Fabric structure
check('BRAM/DSP columns distinct', cellKind(3) === 'bram' && cellKind(8) === 'dsp' && cellKind(0) === 'clb');
check('4 examples', FPGA_EXAMPLES.length === 4);

// Counter mapping + simulation
const counter = createSim('fpga-counter');
check('counter maps to 4-6 LUTs class', counter.utilization.lutsUsed >= 4 && counter.utilization.lutsUsed <= 6,
  String(counter.utilization.lutsUsed));
check('counter uses 4 flip-flops', counter.utilization.ffsUsed === 4);
for (let i = 0; i < 5; i++) stepClock(counter);
check('counter increments to 5', counter.outputs.count === 5, JSON.stringify(counter.state));
for (let i = 0; i < 11; i++) stepClock(counter);
check('counter wraps 15->0', counter.outputs.count === 0, String(counter.outputs.count));
check('probe q0/q3 nets', probeNet(counter, 'q0') === 0 && probeNet(counter, 'q3') === 0);
counter.inputs.en = 0;
stepClock(counter);
check('enable low holds count', counter.outputs.count === 0);
counter.inputs.en = 1; stepClock(counter);
check('probe after step', probeNet(counter, 'count') === 1 || counter.outputs.count === 1);

// Routing connectivity
const routes = routeExample(FPGA_EXAMPLES[0]);
check('routes exist for counter nets', routes.length >= 4, String(routes.length));
check('every route path connects from->to',
  routes.every((r) => r.path[0].col === r.from.col && r.path[r.path.length - 1].col === r.to.col &&
    r.path[r.path.length - 1].row === r.to.row));
check('critical path flagged', routes.some((r) => r.critical));
check('congestion counted', Object.values(counter.congestion).some((v) => v >= 2));

// Traffic FSM cycles lamps
const traffic = createSim('fpga-traffic');
const seen = new Set<string>();
for (let i = 0; i < 6; i++) {
  seen.add(`${traffic.outputs.red}${traffic.outputs.amber}${traffic.outputs.green}`);
  stepClock(traffic);
}
check('traffic FSM visits multiple lamp states', seen.size >= 3, [...seen].join(' '));

// ALU combinational
const alu = createSim('fpga-alu');
alu.inputs = { ...alu.inputs, a0: 1, a1: 0, b0: 1, b1: 0, op: 1 };
settle(alu);
check('ALU 1+1 sum bit0=0', alu.outputs.sum0 === 0, JSON.stringify(alu.outputs));

// UART shift
const uart = createSim('fpga-uart');
const tx0 = uart.outputs.tx;
stepClock(uart); stepClock(uart);
check('UART shifts state', uart.cycles === 2 && tx0 === 1);

// BRAM
const bram = new Bram();
bram.write(3, 0xa5);
check('BRAM write/read', bram.read(3) === 0xa5 && bram.read(4) === 0);
bram.write(3, 0x100 + 7);
check('BRAM wraps data to 8 bits', bram.read(3) === 7);

check('config tech explainer both kinds', !!CONFIG_TECH.sram.note && !!CONFIG_TECH.antifuse.note);


// Build20 floorplan specification marks
check('spec: 80 CLBs? clb cols x rows', FABRIC_SPEC.totalClbs === 80, String(FABRIC_SPEC.totalClbs));
check('spec: 160 LUT6 / 160 FF', FABRIC_SPEC.totalLuts === 160 && FABRIC_SPEC.totalFfs === 160);
check('spec: BRAM total 288Kb', FABRIC_SPEC.totalBramKb === 288);
check('IO pads labelled CLK/RST/LED/SW/UART/VCC/GND', ['CLK','RST','LED[0]','SW[0]','UART_TX','UART_RX','VCC','GND'].every(n=>IO_PADS.some(p=>p.name===n)));
check('IO banks 0..3 all present', [0,1,2,3].every(b=>IO_PADS.some(p=>p.bank===b)));
check('hard blocks PLL/config/BRAM/DSP labelled', HARD_BLOCKS.length===4 && HARD_BLOCKS.some(b=>b.label.includes('PLL')));
check('config frames column-by-column', configFrameOrder().length===96 && configFrameOrder()[8].col===1);
check('critical path estimate grows with hops', criticalPathNs(6,2) > criticalPathNs(2,2));
check('routes Manhattan through switch matrices', routes.every(r=>r.path.every((c,i)=>i===0||Math.abs(c.col-r.path[i-1].col)+Math.abs(c.row-r.path[i-1].row)===1)));
console.log(`fpga tests: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
