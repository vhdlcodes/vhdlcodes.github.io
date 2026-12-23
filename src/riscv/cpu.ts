/**
 * RV32I-subset execution teaching model — single-cycle + 5-stage
 * pipeline views of the same program.
 *
 * Honest labels: this is a bare-metal RV32I *subset* simulator for
 * teaching (instruction list in SUPPORTED). It is NOT the Linux
 * machine: Linux runs on the separate WASM emulator lane and is not
 * cycle-stepped. Encodings are real RV32I machine words; pipeline
 * hazard/predictor behaviour is a simplified textbook model
 * (forwarding, load-use bubble, branch flush, 2-bit predictor).
 */

export const SUPPORTED = [
  'add', 'sub', 'and', 'or', 'xor', 'slt',
  'addi', 'andi', 'ori', 'xori', 'slli',
  'lw', 'sw', 'beq', 'bne', 'blt', 'jal', 'lui', 'nop', 'ecall',
] as const;

const ABI: Record<string, number> = {
  zero: 0, ra: 1, sp: 2, gp: 3, tp: 4,
  t0: 5, t1: 6, t2: 7, s0: 8, fp: 8, s1: 9,
  a0: 10, a1: 11, a2: 12, a3: 13, a4: 14, a5: 15, a6: 16, a7: 17,
  s2: 18, s3: 19, s4: 20, s5: 21, s6: 22, s7: 23, s8: 24, s9: 25, s10: 26, s11: 27,
  t3: 28, t4: 29, t5: 30, t6: 31,
};
export const regName = (i: number) => `x${i}`;
function parseReg(s: string): number {
  const t = s.trim().toLowerCase();
  if (t in ABI) return ABI[t];
  const m = t.match(/^x(\d+)$/);
  if (m) return Number(m[1]) & 31;
  throw new Error(`bad register ${s}`);
}

export interface Instr {
  pc: number;
  asm: string;
  op: string;
  rd: number; rs1: number; rs2: number;
  imm: number;
  word: number;
  label?: string;
}

function encode(op: string, rd: number, rs1: number, rs2: number, imm: number): number {
  const R = (funct7: number, funct3: number) =>
    ((funct7 << 25) | (rs2 << 20) | (rs1 << 15) | (funct3 << 12) | (rd << 7) | 0x33) >>> 0;
  const I = (funct3: number, opcode = 0x13) =>
    (((imm & 0xfff) << 20) | (rs1 << 15) | (funct3 << 12) | (rd << 7) | opcode) >>> 0;
  switch (op) {
    case 'add': return R(0x00, 0);
    case 'sub': return R(0x20, 0);
    case 'sll': return R(0x00, 1);
    case 'slt': return R(0x00, 2);
    case 'xor': return R(0x00, 4);
    case 'or': return R(0x00, 6);
    case 'and': return R(0x00, 7);
    case 'addi': return I(0);
    case 'slli': return I(1);
    case 'xori': return I(4);
    case 'ori': return I(6);
    case 'andi': return I(7);
    case 'lw': return I(2, 0x03);
    case 'sw': {
      const i = imm & 0xfff;
      return ((((i >> 5) & 0x7f) << 25) | (rs2 << 20) | (rs1 << 15) | (2 << 12) |
        ((i & 0x1f) << 7) | 0x23) >>> 0;
    }
    case 'beq': case 'bne': case 'blt': {
      const f3 = op === 'beq' ? 0 : op === 'bne' ? 1 : 4;
      const i = imm & 0x1fff;
      return ((((i >> 12) & 1) << 31) | (((i >> 5) & 0x3f) << 25) | (rs2 << 20) |
        (rs1 << 15) | (f3 << 12) | (((i >> 1) & 0xf) << 8) | (((i >> 11) & 1) << 7) | 0x63) >>> 0;
    }
    case 'jal': {
      const i = imm & 0x1fffff;
      return ((((i >> 20) & 1) << 31) | (((i >> 1) & 0x3ff) << 21) |
        (((i >> 11) & 1) << 20) | (((i >> 12) & 0xff) << 12) | (rd << 7) | 0x6f) >>> 0;
    }
    case 'lui': return (((imm & 0xfffff) << 12) | (rd << 7) | 0x37) >>> 0;
    case 'ecall': return 0x00000073;
    case 'nop': return I(0);
    default: return 0;
  }
}

export function assemble(source: string): Instr[] {
  const lines = source.split('\n').map((l) => l.replace(/#.*$/, '').trim()).filter(Boolean);
  const labels = new Map<string, number>();
  const parsed: { label?: string; text: string }[] = [];
  for (const line of lines) {
    const m = line.match(/^(\w+):\s*(.*)$/);
    if (m) {
      labels.set(m[1], parsed.length * 4);
      if (m[2]) parsed.push({ label: m[1], text: m[2] });
      else parsed.push({ label: m[1], text: 'nop' });
    } else parsed.push({ text: line });
  }
  return parsed.map((entry, idx) => {
    const pc = idx * 4;
    const [opRaw, rest = ''] = entry.text.split(/\s+/, 2).length === 2
      ? [entry.text.split(/\s+/)[0], entry.text.slice(entry.text.split(/\s+/)[0].length).trim()]
      : [entry.text, ''];
    let op = opRaw.toLowerCase();
    const args = rest ? rest.split(',').map((a) => a.trim()) : [];
    let rd = 0, rs1 = 0, rs2 = 0, imm = 0;
    const num = (s: string) => Number(s);
    if (op === 'li') { op = 'addi'; rd = parseReg(args[0]); rs1 = 0; imm = num(args[1]); }
    else if (op === 'mv') { op = 'addi'; rd = parseReg(args[0]); rs1 = parseReg(args[1]); imm = 0; }
    else if (op === 'j') { op = 'jal'; rd = 0; imm = labels.has(args[0]) ? labels.get(args[0])! - pc : num(args[0]); }
    else if (['add', 'sub', 'and', 'or', 'xor', 'slt'].includes(op)) {
      rd = parseReg(args[0]); rs1 = parseReg(args[1]); rs2 = parseReg(args[2]);
    } else if (['addi', 'andi', 'ori', 'xori', 'slli'].includes(op)) {
      rd = parseReg(args[0]); rs1 = parseReg(args[1]); imm = num(args[2]);
    } else if (op === 'lw') {
      rd = parseReg(args[0]);
      const m = args[1].match(/^(-?\d+)\((\w+)\)$/); imm = Number(m?.[1] ?? 0); rs1 = parseReg(m?.[2] ?? 'x0');
    } else if (op === 'sw') {
      rs2 = parseReg(args[0]);
      const m = args[1].match(/^(-?\d+)\((\w+)\)$/); imm = Number(m?.[1] ?? 0); rs1 = parseReg(m?.[2] ?? 'x0');
    } else if (['beq', 'bne', 'blt'].includes(op)) {
      rs1 = parseReg(args[0]); rs2 = parseReg(args[1]);
      imm = labels.has(args[2]) ? labels.get(args[2])! - pc : num(args[2]); // numeric = byte offset
    } else if (op === 'jal') {
      if (args.length === 1) { rd = 1; imm = labels.has(args[0]) ? labels.get(args[0])! - pc : num(args[0]); }
      else { rd = parseReg(args[0]); imm = labels.has(args[1]) ? labels.get(args[1])! - pc : num(args[1]); }
    } else if (op === 'lui') { rd = parseReg(args[0]); imm = num(args[1]); }
    else if (op === 'nop' || op === 'ecall') { /* no operands */ }
    else throw new Error(`unsupported instruction ${op} (subset: ${SUPPORTED.join(' ')})`);
    return {
      pc, asm: entry.text, op, rd, rs1, rs2, imm,
      word: encode(op, rd, rs1, rs2, imm), label: entry.label,
    };
  });
}

export interface Decoded {
  opcode: number; rd: number; funct3: number; rs1: number; rs2: number; funct7: number; imm: number;
}
export function decode(instr: Instr): Decoded {
  const w = instr.word;
  return {
    opcode: w & 0x7f, rd: (w >> 7) & 31, funct3: (w >> 12) & 7,
    rs1: (w >> 15) & 31, rs2: (w >> 20) & 31, funct7: (w >> 25) & 0x7f, imm: instr.imm,
  };
}

export const MMIO_OUT = 0x1000;
export const MEM_WORDS = 64;

export interface CpuState {
  pc: number;
  regs: number[];
  mem: number[];
  out: string;
  halted: boolean;
  cycles: number;
  retired: number;
  lastRd: number;
  lastMemAddr: number;
  phase: 'fetch' | 'decode' | 'execute' | 'memory' | 'writeback';
  control: Record<string, number>;
  alu: { a: number; b: number; op: string; result: number };
  branchTaken: boolean | null;
}

export function freshState(): CpuState {
  return {
    pc: 0, regs: new Array(32).fill(0), mem: new Array(MEM_WORDS).fill(0),
    out: '', halted: false, cycles: 0, retired: 0, lastRd: -1, lastMemAddr: -1,
    phase: 'fetch', control: {}, alu: { a: 0, b: 0, op: '—', result: 0 }, branchTaken: null,
  };
}

const s32 = (v: number) => v | 0;

export function aluCompute(op: string, a: number, b: number): number {
  switch (op) {
    case 'add': case 'addi': case 'lw': case 'sw': return s32(a + b);
    case 'sub': return s32(a - b);
    case 'and': case 'andi': return a & b;
    case 'or': case 'ori': return a | b;
    case 'xor': case 'xori': return a ^ b;
    case 'slt': return a < b ? 1 : 0;
    case 'slli': return s32(a << (b & 31));
    case 'lui': return s32(b << 12);
    default: return 0;
  }
}

function controlSignals(op: string): Record<string, number> {
  const base = { RegWrite: 0, MemRead: 0, MemWrite: 0, Branch: 0, ALUSrc: 0, MemToReg: 0, Jump: 0 };
  if (['add', 'sub', 'and', 'or', 'xor', 'slt'].includes(op)) base.RegWrite = 1;
  if (['addi', 'andi', 'ori', 'xori', 'slli', 'lui'].includes(op)) { base.RegWrite = 1; base.ALUSrc = 1; }
  if (op === 'lw') { base.RegWrite = 1; base.MemRead = 1; base.ALUSrc = 1; base.MemToReg = 1; }
  if (op === 'sw') { base.MemWrite = 1; base.ALUSrc = 1; }
  if (['beq', 'bne', 'blt'].includes(op)) base.Branch = 1;
  if (op === 'jal') { base.RegWrite = 1; base.Jump = 1; }
  return base;
}

/** Single-cycle step. Returns the executed instruction (or null). */
export function stepSingle(state: CpuState, program: Instr[]): Instr | null {
  if (state.halted) return null;
  const instr = program[state.pc / 4];
  if (!instr) { state.halted = true; return null; }
  const { op, rd, rs1, rs2, imm } = instr;
  const a = state.regs[rs1] ?? 0;
  const bReg = state.regs[rs2] ?? 0;
  const b = ['addi', 'andi', 'ori', 'xori', 'slli', 'lw', 'sw', 'lui'].includes(op) ? imm : bReg;
  const result = aluCompute(op, op === 'lui' ? 0 : a, b);
  state.alu = { a, b, op, result };
  state.control = controlSignals(op);
  state.branchTaken = null;
  state.lastRd = -1;
  state.lastMemAddr = -1;
  let nextPc = state.pc + 4;
  const writeReg = (value: number) => {
    if (rd !== 0) { state.regs[rd] = s32(value); state.lastRd = rd; }
  };
  switch (op) {
    case 'lw': {
      const addr = result;
      state.lastMemAddr = addr;
      writeReg(addr >= 0 && addr < MEM_WORDS * 4 ? state.mem[addr >> 2] : 0);
      break;
    }
    case 'sw': {
      const addr = result;
      state.lastMemAddr = addr;
      if (addr === MMIO_OUT) state.out += String.fromCharCode(bReg & 0xff);
      else if (addr >= 0 && addr < MEM_WORDS * 4) state.mem[addr >> 2] = s32(bReg);
      break;
    }
    case 'beq': case 'bne': case 'blt': {
      const taken = op === 'beq' ? a === bReg : op === 'bne' ? a !== bReg : a < bReg;
      state.branchTaken = taken;
      if (taken) nextPc = state.pc + imm;
      break;
    }
    case 'jal': writeReg(state.pc + 4); nextPc = state.pc + imm; break;
    case 'ecall': state.halted = true; break;
    case 'nop': break;
    default: writeReg(result);
  }
  state.regs[0] = 0;
  state.pc = nextPc;
  state.cycles++;
  state.retired++;
  state.phase = 'writeback';
  return instr;
}

/* ---------------- 5-stage pipeline (simplified textbook model) ---------------- */

export interface PipeSlot {
  instr: Instr;
  result: number;
  memValue: number;
  forwarded: boolean;
  bubble?: boolean;
}
export interface Pipeline {
  state: CpuState;
  stages: Record<'IF' | 'ID' | 'EX' | 'MEM' | 'WB', PipeSlot | null>;
  predictor: number[]; // 2-bit saturating counters, indexed by pc>>2 & 15
  stalls: number;
  flushes: number;
  forwards: number;
  mispredicts: number;
  lastEvent: string;
}

export function freshPipeline(): Pipeline {
  return {
    state: freshState(),
    stages: { IF: null, ID: null, EX: null, MEM: null, WB: null },
    predictor: new Array(16).fill(1),
    stalls: 0, flushes: 0, forwards: 0, mispredicts: 0, lastEvent: 'pipeline filling',
  };
}

const usesReg = (instr: Instr, reg: number) =>
  reg !== 0 && (instr.rs1 === reg ||
    (['add', 'sub', 'and', 'or', 'xor', 'slt', 'sw', 'beq', 'bne', 'blt'].includes(instr.op) && instr.rs2 === reg));
const writesReg = (instr: Instr) =>
  !['sw', 'beq', 'bne', 'blt', 'ecall', 'nop'].includes(instr.op) && instr.rd !== 0;

export function stepPipeline(pipe: Pipeline, program: Instr[]): void {
  const s = pipe.state;
  if (s.halted && !pipe.stages.EX && !pipe.stages.MEM && !pipe.stages.WB) return;
  const { IF, ID, EX, MEM, WB } = pipe.stages;
  pipe.lastEvent = '';
  // WB: write register file
  if (WB && !WB.bubble) {
    if (writesReg(WB.instr)) {
      s.regs[WB.instr.rd] = s32(WB.instr.op === 'lw' ? WB.memValue : WB.result);
      s.lastRd = WB.instr.rd;
    }
    if (WB.instr.op === 'ecall') s.halted = true;
    s.retired++;
  }
  // MEM: memory access
  if (MEM && !MEM.bubble) {
    if (MEM.instr.op === 'lw') {
      const addr = MEM.result;
      MEM.memValue = addr >= 0 && addr < MEM_WORDS * 4 ? s.mem[addr >> 2] : 0;
      s.lastMemAddr = addr;
    } else if (MEM.instr.op === 'sw') {
      const addr = MEM.result;
      const value = MEM.memValue;
      if (addr === MMIO_OUT) s.out += String.fromCharCode(value & 0xff);
      else if (addr >= 0 && addr < MEM_WORDS * 4) s.mem[addr >> 2] = s32(value);
      s.lastMemAddr = addr;
    }
  }
  // EX: ALU with forwarding from MEM/WB
  let branchFlush = false;
  let branchTarget = 0;
  if (EX && !EX.bubble) {
    const instr = EX.instr;
    const forwardValue = (reg: number, fallback: number): number => {
      if (MEM && !MEM.bubble && writesReg(MEM.instr) && MEM.instr.rd === reg && MEM.instr.op !== 'lw') {
        pipe.forwards++; EX.forwarded = true; return MEM.result;
      }
      if (WB && !WB.bubble && writesReg(WB.instr) && WB.instr.rd === reg) {
        pipe.forwards++; EX.forwarded = true;
        return WB.instr.op === 'lw' ? WB.memValue : WB.result;
      }
      return fallback;
    };
    const a = forwardValue(instr.rs1, s.regs[instr.rs1] ?? 0);
    const bReg = forwardValue(instr.rs2, s.regs[instr.rs2] ?? 0);
    const b = ['addi', 'andi', 'ori', 'xori', 'slli', 'lw', 'sw', 'lui'].includes(instr.op) ? instr.imm : bReg;
    EX.result = aluCompute(instr.op, instr.op === 'lui' ? 0 : a, b);
    if (instr.op === 'sw') EX.memValue = bReg;
    if (instr.op === 'jal') EX.result = instr.pc + 4;
    s.alu = { a, b, op: instr.op, result: EX.result };
    s.control = controlSignals(instr.op);
    if (['beq', 'bne', 'blt'].includes(instr.op)) {
      const taken = instr.op === 'beq' ? a === bReg : instr.op === 'bne' ? a !== bReg : a < bReg;
      s.branchTaken = taken;
      const idx = (instr.pc >> 2) & 15;
      const predictedTaken = pipe.predictor[idx] >= 2;
      pipe.predictor[idx] = Math.max(0, Math.min(3, pipe.predictor[idx] + (taken ? 1 : -1)));
      if (taken !== predictedTaken) {
        pipe.mispredicts++;
        branchFlush = true;
        branchTarget = taken ? instr.pc + instr.imm : instr.pc + 4;
        pipe.lastEvent = `branch mispredict (${taken ? 'taken' : 'not taken'}) — flushing IF/ID, penalty 2 cycles`;
      } else {
        pipe.lastEvent = `branch predicted ${taken ? 'taken' : 'not taken'} correctly`;
      }
    }
    if (instr.op === 'jal') {
      branchFlush = true;
      branchTarget = instr.pc + instr.imm;
      pipe.lastEvent = 'jal redirect — flushing IF/ID';
    }
  }
  // Load-use hazard: EX is a load, ID needs its result -> bubble.
  const loadUse = !!(EX && !EX.bubble && EX.instr.op === 'lw' && ID && !ID.bubble &&
    usesReg(ID.instr, EX.instr.rd));
  // Advance stages
  pipe.stages.WB = MEM;
  pipe.stages.MEM = EX;
  if (branchFlush) {
    pipe.flushes += (ID ? 1 : 0) + (IF ? 1 : 0);
    pipe.stages.EX = null;
    pipe.stages.ID = null;
    pipe.stages.IF = null;
    s.pc = branchTarget;
  } else if (loadUse) {
    pipe.stalls++;
    pipe.lastEvent = 'load-use hazard — inserting bubble (data not ready until MEM)';
    pipe.stages.EX = { instr: ID!.instr, result: 0, memValue: 0, forwarded: false, bubble: true };
    // ID and IF hold
  } else {
    pipe.stages.EX = ID;
    pipe.stages.ID = IF;
    pipe.stages.IF = null;
  }
  // Fetch (unless stalled)
  if (!loadUse && !s.halted) {
    const instr = program[s.pc / 4];
    if (instr) {
      pipe.stages.IF = { instr, result: 0, memValue: 0, forwarded: false };
      // Predict branches at fetch: steer PC speculatively.
      if (['beq', 'bne', 'blt'].includes(instr.op) && pipe.predictor[(instr.pc >> 2) & 15] >= 2) {
        s.pc = instr.pc + instr.imm;
      } else {
        s.pc = instr.pc + 4;
      }
    }
  }
  s.regs[0] = 0;
  s.cycles++;
}

export function cpi(state: CpuState): number {
  return state.retired ? state.cycles / state.retired : 0;
}

/* ---------------- Example programs ---------------- */

export interface RiscvProgram {
  id: string;
  title: string;
  source: string;
  teach: string;
}

export const RISCV_PROGRAMS: RiscvProgram[] = [
  {
    id: 'riscv-add-loop', title: 'Add loop (sum 1..5)',
    source: `addi x1, x0, 0\naddi x2, x0, 1\naddi x3, x0, 6\nloop: add x1, x1, x2\naddi x2, x2, 1\nblt x2, x3, loop\necall`,
    teach: 'A loop is just a branch backwards. Watch x1 accumulate, the blt decide, and PC jump. In pipeline view the loop-carried add forwards its result — no stall needed.',
  },
  {
    id: 'riscv-fibonacci', title: 'Fibonacci',
    source: `addi x1, x0, 0\naddi x2, x0, 1\naddi x3, x0, 8\nloop: add x4, x1, x2\nmv x1, x2\nmv x2, x4\naddi x3, x3, -1\nbne x3, x0, loop\necall`,
    teach: 'Fibonacci in registers: x4 = x1+x2, then shift. After 8 iterations x2 holds fib(9)=34. Dense register dependencies make forwarding visible in pipeline view.',
  },
  {
    id: 'riscv-load-store', title: 'Load / store + hazard',
    source: `addi x1, x0, 42\nsw x1, 0(x0)\nlw x2, 0(x0)\nadd x3, x2, x2\nsw x3, 4(x0)\nlw x4, 4(x0)\necall`,
    teach: 'Store 42 to memory, load it back, double it. The add right after lw is the classic load-use hazard: pipeline view inserts a bubble because load data arrives a cycle late.',
  },
  {
    id: 'riscv-branch', title: 'Branch taken / not taken',
    source: `addi x1, x0, 10\naddi x2, x0, 10\nbeq x1, x2, equal\naddi x3, x0, 1\njal x0, done\nequal: addi x3, x0, 2\ndone: bne x1, x2, equal\naddi x4, x3, 100\necall`,
    teach: 'beq taken skips the x3=1 path; bne not-taken falls through. In pipeline view, watch the predictor learn and flush on mispredict.',
  },
  {
    id: 'riscv-uart-out', title: 'UART out (MMIO)',
    source: `addi x1, x0, 72\nlui x5, 1\nsw x1, 0(x5)\naddi x1, x0, 105\nsw x1, 0(x5)\naddi x1, x0, 33\nsw x1, 0(x5)\necall`,
    teach: 'Memory-mapped IO: storing to address 0x1000 emits a character to OUT — exactly how a real UART TX register works. Output: Hi!',
  },
];
