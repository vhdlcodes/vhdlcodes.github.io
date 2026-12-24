/** RISC-V execution model tests (build19). Run: npm run test:riscv */
import {
  assemble, decode, freshState, stepSingle, freshPipeline, stepPipeline,
  cpi, RISCV_PROGRAMS, SUPPORTED, disassemble, wordFields, inspect, forwardsNow,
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

// Reference machine words (RISC-V ISA manual formats)
const words: [string, number][] = [
  ['addi x1, x2, -1', 0xfff10093], ['srai x5, x6, 3', 0x40335293], ['lbu x7, 9(x8)', 0x00944383],
  ['sh x9, -2(x10)', 0xfe951f23], ['bge x1, x2, -4', 0xfe20dee3], ['jalr x0, 0(x1)', 0x00008067],
  ['lui x5, 0x12345', 0x123452b7], ['auipc x5, 1', 0x00001297], ['jal x1, 2048', 0x001000ef],
];
for (const [asm, word] of words) {
  const got = (() => { try { return assemble(asm)[0].word; } catch (e) { return (e as Error).message; } })();
  check(`encodes ${asm}`, got === word, String(typeof got === 'number' ? got.toString(16) : got));
}
// Mistakes are reported with the line, never guessed at
for (const [bad, say] of [
  ['addi x99, x0, 1', 'register'], ['nop\nbeq x1, x2, nowhere', 'line 2'], ['addi x1, x0, 5000', 'range'],
  ['lw x1, x2', 'address'], ['add x1, x2', 'operand'], ['mul x1, x2, x3', 'not an RV32I'], ['a: nop\na: nop', 'already'],
] as const) {
  let msg = '';
  try { assemble(bad); } catch (e) { msg = (e as Error).message; }
  check(`rejects ${JSON.stringify(bad)}`, msg.includes(say), msg || 'accepted');
}
check('label on its own line adds no instruction', assemble('start:\n  nop\n  j start').length === 2);
const run = (source: string, piped: boolean) => {
  const program = assemble(source);
  if (!piped) { const s1 = freshState(); for (let i = 0; i < 4000 && !s1.halted; i++) stepSingle(s1, program); return s1; }
  const p1 = freshPipeline();
  for (let i = 0; i < 9000 && !(p1.state.halted && !p1.stages.EX && !p1.stages.MEM && !p1.stages.WB); i++) stepPipeline(p1, program);
  return p1.state;
};
check('li builds any 32-bit value', [0x12345fff, -1, 0x80000000, 2047, -2049, 0xfffff800].every((v) => run(`li x1, ${v}\necall`, false).regs[1] === (v | 0)));
check('nothing after ecall takes effect in the pipeline', (() => {
  const s1 = run('ecall\naddi x9, x0, 2\nsw x9, 0(x0)', true);
  return s1.regs[9] === 0 && s1.mem[0] === 0;
})());
check('bad address stops the core with a reason', /outside data memory/.test(run('li x1, 4000\nlw x2, 0(x1)', true).trap));
// Random programs: both views must end in the same state
let seed = 12345;
const rnd = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
const pick = <T>(xs: T[]) => xs[rnd(xs.length)];
let mismatches = 0, finished = 0, badCycles = 0, badRound = 0, badWires = 0, badForwards = 0;
for (let t = 0; t < 4000; t++) {
  const lines: string[] = ['li x1, 0x9abcdef0', 'li x2, 77', 'li x3, -5'];
  const n = 8 + rnd(24);
  const reg = () => `x${rnd(8)}`;
  for (let i = 0; i < n; i++) {
    const k = rnd(10);
    lines.push(`L${i}:`);
    if (k < 3) lines.push(`${pick(['add', 'sub', 'sll', 'slt', 'sltu', 'xor', 'srl', 'sra', 'or', 'and'])} ${reg()}, ${reg()}, ${reg()}`);
    else if (k < 5) lines.push(`${pick(['addi', 'slti', 'sltiu', 'xori', 'ori', 'andi'])} ${reg()}, ${reg()}, ${rnd(4096) - 2048}`);
    else if (k < 6) lines.push(`${pick(['lb', 'lbu', 'lh', 'lhu', 'lw'])} ${reg()}, ${rnd(8) * 4}(x0)`);
    else if (k < 7) lines.push(`${pick(['sb', 'sh', 'sw'])} ${reg()}, ${rnd(8) * 4}(${rnd(12) ? 'x0' : reg()})`);
    else if (k < 9) lines.push(`${pick(['beq', 'bne', 'blt', 'bge', 'bltu', 'bgeu'])} ${reg()}, ${reg()}, L${rnd(5) ? Math.min(n, i + 1 + rnd(4)) : rnd(n)}`);
    else lines.push(pick([`jal ${reg()}, L${Math.min(n, i + 1 + rnd(3))}`, 'ecall', `auipc ${reg()}, 1`, `lui ${reg()}, 99`, `jalr ${reg()}, ${rnd(n) * 4}(x0)`]));
  }
  lines.push(`L${n}: ecall`);
  const a1 = run(lines.join('\n'), false);
  if (!a1.halted) continue; // endless loop
  finished++;
  const b1 = run(lines.join('\n'), true);
  const program = assemble(lines.join('\n'));
  for (const ins of program) {
    const back = disassemble(ins.word, ins.pc);
    const again = back && assemble(back.asm)[0];
    if (!back || !again || again.word !== ins.word || back.imm !== ins.imm || back.op !== ins.op) badRound++;
    const f = wordFields(ins.word);
    if (f.reduce((n0, x) => n0 + x.hi - x.lo + 1, 0) !== 32 || f[0].hi !== 31 || f.some((x, i) => i && x.hi !== f[i - 1].lo - 1)) badRound++;
  }
  // What the drawing shows before each clock edge must be what the edge then stores
  const w1 = freshState();
  let jumps = 0;
  while (!w1.halted) {
    const seen = inspect(w1, program);
    if (!seen) { stepSingle(w1, program); break; }
    const rs1 = w1.regs[seen.instr.rs1];
    if (/^jalr?$/.test(seen.instr.op)) jumps++;
    stepSingle(w1, program);
    if (seen.next !== w1.pc || seen.rs1 !== rs1 || (seen.write !== null && w1.regs[seen.instr.rd] !== seen.write)) badWires++;
  }
  // Textbook count: one cycle each, four to drain, one per stall, two per wrong guess or jump
  const p1 = freshPipeline();
  for (let i = 0; i < 9000 && !(p1.state.halted && !p1.stages.EX && !p1.stages.MEM && !p1.stages.WB); i++) {
    const ex = p1.stages.EX;
    const inputs = forwardsNow(p1).reduce((n0, f) => n0 + Number(ex!.instr.rs1 === f.reg) + Number(ex!.instr.rs2 === f.reg), 0);
    const had = p1.forwards;
    stepPipeline(p1, program);
    if (!p1.state.trap && p1.forwards - had !== inputs) badForwards++;
  }
  if (!p1.state.trap && p1.state.cycles !== p1.state.retired + 4 + p1.stalls + 2 * (p1.mispredicts + jumps)) badCycles++;
  if (a1.regs.join() !== b1.regs.join() || a1.mem.join() !== b1.mem.join() || a1.trap !== b1.trap || !b1.halted) {
    if (!mismatches++) console.log(lines.join('\n'), a1.regs.join(), b1.regs.join(), a1.trap, b1.trap, b1.halted);
  }
}
check(`single-cycle and pipeline agree on ${finished} random programs`, mismatches === 0 && finished > 1500, `${mismatches} differ`);

check('words turn back into the same instructions', badRound === 0, `${badRound}`);
check('values drawn before the edge are the values stored', badWires === 0, `${badWires}`);
check('forwarding shown matches forwarding done', badForwards === 0, `${badForwards}`);
check('pipeline cycles follow the textbook count', badCycles === 0, `${badCycles}`);
check('one instruction takes five cycles', (() => { const s1 = run('ecall', true); return s1.cycles === 5 && s1.retired === 1; })());
check('flipping bit 30 turns add into sub', disassemble(assemble('add x4, x1, x2')[0].word ^ (1 << 30), 0)?.asm === 'sub x4, x1, x2');
check('unknown words are refused', [0, 0xffffffff, 0x00100073, 0x02208033].every((w) => disassemble(w, 0) === null));
const fibN = (n: number) => run(RISCV_PROGRAMS[1].source.replace('x0, 8', `x0, ${n}`), false).regs[2];
check('Fibonacci overflows a signed register at 46 rounds, not 45', fibN(45) === 1836311903 && fibN(46) < 0);
const loads = RISCV_PROGRAMS[2].source;
const moved = freshPipeline();
const movedProgram = assemble(loads.replace('add x3, x2, x2', 'addi x9, x0, 1\nadd x3, x2, x2'));
for (let i = 0; i < 40; i++) stepPipeline(moved, movedProgram);
check('an unrelated instruction after the load removes the stall', moved.stalls === 0 && moved.state.regs[3] === 84);

console.log(`riscv tests: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
