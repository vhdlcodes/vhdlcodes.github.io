/** RISC-V execution model tests (build19). Run: npm run test:riscv */
import {
  assemble, decode, freshState, stepSingle, freshPipeline, stepPipeline,
  cpi, RISCV_PROGRAMS, SUPPORTED,
} from '../src/riscv/cpu.js';

let passed = 0, failed = 0;
const check = (name: string, ok: boolean, extra = '') => {
  if (ok) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name} ${extra}`); }
};
const runSingle = (id: string, max = 200) => {
  const prog = RISCV_PROGRAMS.find((p) => p.id === id)!;
  const program = assemble(prog.source);
  const state = freshState();
  const pcs: number[] = [];
  while (!state.halted && pcs.length < max) {
    pcs.push(state.pc);
    stepSingle(state, program);
  }
  return { state, program, pcs };
};
const runPipe = (id: string, max = 300) => {
  const prog = RISCV_PROGRAMS.find((p) => p.id === id)!;
  const program = assemble(prog.source);
  const pipe = freshPipeline();
  let guard = 0;
  while (guard++ < max) {
    stepPipeline(pipe, program);
    if (pipe.state.halted && !pipe.stages.EX && !pipe.stages.MEM && !pipe.stages.WB) break;
  }
  return { pipe, program };
};

// Encoding / decode fields
const addProg = assemble('add x3, x1, x2');
check('add encodes real RV32I word', addProg[0].word === 0x002081b3, addProg[0].word.toString(16));
const dec = decode(addProg[0]);
check('decode fields opcode/rd/rs1/rs2/funct3/funct7',
  dec.opcode === 0x33 && dec.rd === 3 && dec.rs1 === 1 && dec.rs2 === 2 && dec.funct3 === 0 && dec.funct7 === 0);
check('subset instruction list shown', SUPPORTED.includes('add') && SUPPORTED.includes('lw'));

// ADD result + rd highlight
const s = freshState();
s.regs[1] = 20; s.regs[2] = 22;
stepSingle(s, addProg);
check('ADD result 42 in x3', s.regs[3] === 42);
check('rd highlight recorded', s.lastRd === 3);
check('x0 stays zero', s.regs[0] === 0);

// Programs single-cycle
const loop = runSingle('riscv-add-loop');
check('add loop sum 1..5 = 15', loop.state.regs[1] === 15, String(loop.state.regs[1]));
check('PC sequence loops back', loop.pcs.filter((pc) => pc === 12).length === 5, loop.pcs.join(','));
const fib = runSingle('riscv-fibonacci');
check('fibonacci x2 = 34 after 8 iters', fib.state.regs[2] === 34, String(fib.state.regs[2]));
const ls = runSingle('riscv-load-store');
check('load/store memory round-trip', ls.state.regs[2] === 42 && ls.state.regs[3] === 84 && ls.state.regs[4] === 84,
  JSON.stringify(ls.state.regs.slice(0, 6)));
check('memory words written', ls.state.mem[0] === 42 && ls.state.mem[1] === 84);
const branch = runSingle('riscv-branch');
check('branch taken path x3=2, fallthrough x4=102',
  branch.state.regs[3] === 2 && branch.state.regs[4] === 102,
  JSON.stringify(branch.state.regs.slice(0, 6)));
const uart = runSingle('riscv-uart-out');
check('UART MMIO out = Hi!', uart.state.out === 'Hi!', uart.state.out);

// Pipeline: forwarding avoids stall on dependent ALU chain
const fibPipe = runPipe('riscv-fibonacci');
check('pipeline fibonacci same result', fibPipe.pipe.state.regs[2] === 34,
  String(fibPipe.pipe.state.regs[2]));
check('pipeline forwarding used', fibPipe.pipe.forwards > 0, String(fibPipe.pipe.forwards));
// Load-use bubble
const lsPipe = runPipe('riscv-load-store');
check('load-use inserts bubble stall', lsPipe.pipe.stalls >= 1, String(lsPipe.pipe.stalls));
check('pipeline load/store result correct', lsPipe.pipe.state.regs[4] === 84,
  JSON.stringify(lsPipe.pipe.state.regs.slice(0, 6)));
// Branch flush + predictor
const brPipe = runPipe('riscv-branch');
check('branch mispredict flushes', brPipe.pipe.flushes > 0 && brPipe.pipe.mispredicts >= 1,
  `flushes=${brPipe.pipe.flushes} misp=${brPipe.pipe.mispredicts}`);
check('pipeline branch result correct', brPipe.pipe.state.regs[4] === 102,
  String(brPipe.pipe.state.regs[4]));
// CPI
check('CPI > 1 in pipeline with hazards', cpi(lsPipe.pipe.state) > 1,
  String(cpi(lsPipe.pipe.state)));
check('CPI = 1 single-cycle model', cpi(loop.state) === 1);
// Reverse-step via snapshot restore (UI history mechanism)
const prog = assemble(RISCV_PROGRAMS[0].source);
const st = freshState();
stepSingle(st, prog); stepSingle(st, prog);
const snapshot = JSON.parse(JSON.stringify(st));
stepSingle(st, prog);
const afterStep = st.pc;
Object.assign(st, snapshot);
check('reverse-step restores state', st.pc !== afterStep && st.cycles === 2);
// Breakpoint: stop when pc hits breakpoint
const bpState = freshState();
const bpProgram = assemble(RISCV_PROGRAMS[0].source);
let stoppedAt = -1;
for (let i = 0; i < 50 && !bpState.halted; i++) {
  if (bpState.pc === 12) { stoppedAt = bpState.pc; break; }
  stepSingle(bpState, bpProgram);
}
check('breakpoint stops at loop head', stoppedAt === 12);
// Phase order labels exist in model
check('phase recorded after step', st.phase === 'writeback');

console.log(`riscv tests: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
