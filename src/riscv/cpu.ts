/**
 * RV32I execution teaching model: single-cycle and 5-stage pipeline
 * views of the same program.
 *
 * All RV32I integer instructions except FENCE/EBREAK/CSR, plus the common
 * pseudo-instructions. Encodings are real RV32I machine words; the
 * pipeline is a simplified textbook model (forwarding, load-use bubble,
 * branch flush, 2-bit predictor). This is not the Linux machine, which
 * runs on a separate WebAssembly emulator.
 */

const R_OPS: Record<string, [number, number]> = { // op: [funct7, funct3]
  add: [0x00, 0], sub: [0x20, 0], sll: [0x00, 1], slt: [0x00, 2], sltu: [0x00, 3],
  xor: [0x00, 4], srl: [0x00, 5], sra: [0x20, 5], or: [0x00, 6], and: [0x00, 7],
};
const I_OPS: Record<string, number> = { addi: 0, slti: 2, sltiu: 3, xori: 4, ori: 6, andi: 7 };
const SHIFT_I: Record<string, [number, number]> = { slli: [0x00, 1], srli: [0x00, 5], srai: [0x20, 5] };
const LOADS: Record<string, number> = { lb: 0, lh: 1, lw: 2, lbu: 4, lhu: 5 };
const STORES: Record<string, number> = { sb: 0, sh: 1, sw: 2 };
const BRANCHES: Record<string, number> = { beq: 0, bne: 1, blt: 4, bge: 5, bltu: 6, bgeu: 7 };

export const SUPPORTED = [
  ...Object.keys(R_OPS), ...Object.keys(I_OPS), ...Object.keys(SHIFT_I),
  ...Object.keys(LOADS), ...Object.keys(STORES), ...Object.keys(BRANCHES),
  'jal', 'jalr', 'lui', 'auipc', 'nop', 'ecall',
];
export const PSEUDO = [
  'li', 'mv', 'not', 'neg', 'seqz', 'snez', 'j', 'jr', 'call', 'ret',
  'beqz', 'bnez', 'bltz', 'bgez', 'blez', 'bgtz', 'bgt', 'ble', 'bgtu', 'bleu',
];
const isLoad = (op: string) => op in LOADS;
const isStore = (op: string) => op in STORES;
const isBranch = (op: string) => op in BRANCHES;
const usesImm = (op: string) =>
  op in I_OPS || op in SHIFT_I || isLoad(op) || isStore(op) || op === 'lui' || op === 'auipc' || op === 'jalr';

const ABI: Record<string, number> = {
  zero: 0, ra: 1, sp: 2, gp: 3, tp: 4,
  t0: 5, t1: 6, t2: 7, s0: 8, fp: 8, s1: 9,
  a0: 10, a1: 11, a2: 12, a3: 13, a4: 14, a5: 15, a6: 16, a7: 17,
  s2: 18, s3: 19, s4: 20, s5: 21, s6: 22, s7: 23, s8: 24, s9: 25, s10: 26, s11: 27,
  t3: 28, t4: 29, t5: 30, t6: 31,
};
export const regName = (i: number) => `x${i}`;
function parseReg(s: string | undefined): number {
  const t = (s ?? '').trim().toLowerCase();
  if (Object.hasOwn(ABI, t)) return ABI[t];
  const m = t.match(/^x(\d{1,2})$/);
  if (m && Number(m[1]) < 32) return Number(m[1]);
  throw new Error(t ? `"${s}" is not a register (use x0 to x31, or names like a0, t0, sp)` : 'a register is missing');
}
function parseNum(s: string | undefined): number {
  const t = (s ?? '').trim();
  const ch = t.match(/^'(.)'$/);
  if (ch) return ch[1].charCodeAt(0);
  const m = t.match(/^([-+]?)(0x[0-9a-f]+|0b[01]+|\d+)$/i);
  if (!m) throw new Error(t ? `"${s}" is not a number or a known label` : 'a number is missing');
  return (m[1] === '-' ? -1 : 1) * Number(m[2]);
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
  const I = (funct3: number, opcode: number, v = imm) =>
    (((v & 0xfff) << 20) | (rs1 << 15) | (funct3 << 12) | (rd << 7) | opcode) >>> 0;
  if (op in R_OPS) {
    const [f7, f3] = R_OPS[op];
    return ((f7 << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | 0x33) >>> 0;
  }
  if (op in I_OPS) return I(I_OPS[op], 0x13);
  if (op in SHIFT_I) return I(SHIFT_I[op][1], 0x13, (SHIFT_I[op][0] << 5) | imm);
  if (isLoad(op)) return I(LOADS[op], 0x03);
  if (isStore(op)) {
    const i = imm & 0xfff;
    return (((i >> 5) << 25) | (rs2 << 20) | (rs1 << 15) | (STORES[op] << 12) |
      ((i & 0x1f) << 7) | 0x23) >>> 0;
  }
  if (isBranch(op)) {
    const i = imm & 0x1fff;
    return ((((i >> 12) & 1) << 31) | (((i >> 5) & 0x3f) << 25) | (rs2 << 20) |
      (rs1 << 15) | (BRANCHES[op] << 12) | (((i >> 1) & 0xf) << 8) | (((i >> 11) & 1) << 7) | 0x63) >>> 0;
  }
  switch (op) {
    case 'jal': {
      const i = imm & 0x1fffff;
      return ((((i >> 20) & 1) << 31) | (((i >> 1) & 0x3ff) << 21) |
        (((i >> 11) & 1) << 20) | (((i >> 12) & 0xff) << 12) | (rd << 7) | 0x6f) >>> 0;
    }
    case 'jalr': return I(0, 0x67);
    case 'lui': return (((imm & 0xfffff) << 12) | (rd << 7) | 0x37) >>> 0;
    case 'auipc': return (((imm & 0xfffff) << 12) | (rd << 7) | 0x17) >>> 0;
    case 'ecall': return 0x00000073;
    default: return 0x00000013; // nop = addi x0, x0, 0
  }
}

/** Rewrite one pseudo-instruction as real instructions (op, args). */
function expandPseudo(op: string, a: string[]): [string, string[]][] {
  switch (op) {
    case 'li': {
      const v = parseNum(a[1]);
      if (v < -(2 ** 31) || v >= 2 ** 32) throw new Error(`${a[1]} does not fit in 32 bits`);
      const w = v | 0;
      if (w >= -2048 && w <= 2047) return [['addi', [a[0], 'x0', String(w)]]];
      const hi = ((w + 0x800) >>> 12) & 0xfffff;
      const lo = (w << 20) >> 20;
      const out: [string, string[]][] = [['lui', [a[0], `0x${hi.toString(16)}`]]];
      if (lo) out.push(['addi', [a[0], a[0], String(lo)]]);
      return out;
    }
    case 'mv': return [['addi', [a[0], a[1], '0']]];
    case 'not': return [['xori', [a[0], a[1], '-1']]];
    case 'neg': return [['sub', [a[0], 'x0', a[1]]]];
    case 'seqz': return [['sltiu', [a[0], a[1], '1']]];
    case 'snez': return [['sltu', [a[0], 'x0', a[1]]]];
    case 'j': return [['jal', ['x0', a[0]]]];
    case 'call': return [['jal', ['ra', a[0]]]];
    case 'jr': return [['jalr', ['x0', `0(${a[0]})`]]];
    case 'ret': return [['jalr', ['x0', '0(ra)']]];
    case 'beqz': return [['beq', [a[0], 'x0', a[1]]]];
    case 'bnez': return [['bne', [a[0], 'x0', a[1]]]];
    case 'bltz': return [['blt', [a[0], 'x0', a[1]]]];
    case 'bgez': return [['bge', [a[0], 'x0', a[1]]]];
    case 'blez': return [['bge', ['x0', a[0], a[1]]]];
    case 'bgtz': return [['blt', ['x0', a[0], a[1]]]];
    case 'bgt': return [['blt', [a[1], a[0], a[2]]]];
    case 'ble': return [['bge', [a[1], a[0], a[2]]]];
    case 'bgtu': return [['bltu', [a[1], a[0], a[2]]]];
    case 'bleu': return [['bgeu', [a[1], a[0], a[2]]]];
    default: return [[op, a]];
  }
}
const PSEUDO_ARGS: Record<string, number> = {
  li: 2, mv: 2, not: 2, neg: 2, seqz: 2, snez: 2, j: 1, call: 1, jr: 1, ret: 0,
  beqz: 2, bnez: 2, bltz: 2, bgez: 2, blez: 2, bgtz: 2, bgt: 3, ble: 3, bgtu: 3, bleu: 3,
};

/** Assemble source text. Throws an Error that starts with "line N:". */
export function assemble(source: string): Instr[] {
  const labels = new Map<string, number>();
  const parsed: { line: number; label?: string; text: string; op: string; args: string[] }[] = [];
  let waiting: string[] = [];
  const atLine = <T>(line: number, fn: () => T): T => {
    try { return fn(); } catch (e) { throw new Error(`line ${line}: ${(e as Error).message}`); }
  };
  source.split('\n').forEach((raw, index) => atLine(index + 1, () => {
    let text = raw.replace(/(#|\/\/|;).*$/, '').trim();
    for (let m = text.match(/^([A-Za-z_.][\w.]*)\s*:\s*(.*)$/); m; m = text.match(/^([A-Za-z_.][\w.]*)\s*:\s*(.*)$/)) {
      if (labels.has(m[1])) throw new Error(`label "${m[1]}" is already used`);
      labels.set(m[1], parsed.length * 4);
      waiting.push(m[1]);
      text = m[2];
    }
    if (!text || /^\.(text|globl|global|align|section\s+\.text)\b/.test(text)) return;
    const [, opRaw, rest] = text.match(/^(\S+)\s*(.*)$/)!;
    const op = opRaw.toLowerCase();
    const args = rest ? rest.split(',').map((x) => x.trim()) : [];
    if (op in PSEUDO_ARGS && args.length !== PSEUDO_ARGS[op]) {
      throw new Error(`${op} takes ${PSEUDO_ARGS[op]} operand(s), found ${args.length}`);
    }
    if (op === 'jal' && args.length === 1) args.unshift('ra');
    if (op === 'jalr' && args.length === 1 && !args[0].includes('(')) { args[0] = `0(${args[0]})`; args.unshift('ra'); }
    if (op === 'jalr' && args.length === 3) args.splice(1, 2, `${args[2]}(${args[1]})`);
    const real = expandPseudo(op, args);
    real.forEach(([o, a], k) => {
      parsed.push({
        line: index + 1, op: o, args: a,
        text: real.length > 1 ? `${o} ${a.join(', ')}` : text,
        label: k === 0 && waiting.length ? waiting.join(', ') : undefined,
      });
    });
    waiting = [];
  }));

  return parsed.map((entry, idx) => atLine(entry.line, () => {
    const { op, args } = entry;
    const pc = idx * 4;
    let rd = 0, rs1 = 0, rs2 = 0, imm = 0;
    const need = (n: number) => {
      if (args.length !== n) throw new Error(`${op} takes ${n} operand(s), found ${args.length}`);
    };
    const inRange = (v: number, lo: number, hi: number) => {
      if (v < lo || v > hi) throw new Error(`${v} is out of range for ${op} (${lo} to ${hi})`);
      return v;
    };
    const target = (s: string, limit: number) => {
      const off = labels.has(s) ? labels.get(s)! - pc : parseNum(s); // a plain number is a byte offset
      if (off % 4) throw new Error(`jump offset ${off} is not a multiple of 4`);
      return inRange(off, -limit, limit - 2);
    };
    const address = (s: string) => {
      const m = s.match(/^([^()]*)\(\s*(\w+)\s*\)$/);
      if (!m) throw new Error(`"${s}" is not an address (write it as offset(register), for example 4(x2))`);
      rs1 = parseReg(m[2]);
      imm = inRange(m[1].trim() ? parseNum(m[1]) : 0, -2048, 2047);
    };
    if (op in R_OPS) { need(3); rd = parseReg(args[0]); rs1 = parseReg(args[1]); rs2 = parseReg(args[2]); }
    else if (op in I_OPS) { need(3); rd = parseReg(args[0]); rs1 = parseReg(args[1]); imm = inRange(parseNum(args[2]), -2048, 2047); }
    else if (op in SHIFT_I) { need(3); rd = parseReg(args[0]); rs1 = parseReg(args[1]); imm = inRange(parseNum(args[2]), 0, 31); }
    else if (isLoad(op) || op === 'jalr') { need(2); rd = parseReg(args[0]); address(args[1]); }
    else if (isStore(op)) { need(2); rs2 = parseReg(args[0]); address(args[1]); }
    else if (isBranch(op)) { need(3); rs1 = parseReg(args[0]); rs2 = parseReg(args[1]); imm = target(args[2], 4096); }
    else if (op === 'jal') { need(2); rd = parseReg(args[0]); imm = target(args[1], 1048576); }
    else if (op === 'lui' || op === 'auipc') { need(2); rd = parseReg(args[0]); imm = inRange(parseNum(args[1]), 0, 0xfffff); }
    else if (op === 'nop' || op === 'ecall') need(0);
    else throw new Error(`"${op}" is not an RV32I instruction this core knows`);
    return { pc, asm: entry.text, op, rd, rs1, rs2, imm, word: encode(op, rd, rs1, rs2, imm), label: entry.label };
  }));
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
  /** Why the core stopped, when it stopped on a fault. */
  trap: string;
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
    out: '', halted: false, trap: '', cycles: 0, retired: 0, lastRd: -1, lastMemAddr: -1,
    phase: 'fetch', control: {}, alu: { a: 0, b: 0, op: '—', result: 0 }, branchTaken: null,
  };
}

const s32 = (v: number) => v | 0;

export function aluCompute(op: string, a: number, b: number): number {
  if (isLoad(op) || isStore(op)) return s32(a + b);
  switch (op) {
    case 'add': case 'addi': case 'jalr': return s32(a + b);
    case 'sub': return s32(a - b);
    case 'and': case 'andi': return a & b;
    case 'or': case 'ori': return a | b;
    case 'xor': case 'xori': return a ^ b;
    case 'slt': case 'slti': return a < b ? 1 : 0;
    case 'sltu': case 'sltiu': return (a >>> 0) < (b >>> 0) ? 1 : 0;
    case 'sll': case 'slli': return a << (b & 31);
    case 'srl': case 'srli': return s32(a >>> (b & 31));
    case 'sra': case 'srai': return a >> (b & 31);
    case 'lui': return b << 12;
    case 'auipc': return s32(a + (b << 12)); // a carries the PC
    default: return 0;
  }
}

function branchTaken(op: string, a: number, b: number): boolean {
  switch (op) {
    case 'beq': return a === b;
    case 'bne': return a !== b;
    case 'blt': return a < b;
    case 'bge': return a >= b;
    case 'bltu': return (a >>> 0) < (b >>> 0);
    default: return (a >>> 0) >= (b >>> 0);
  }
}

/** Data access shared by both views. Returns the loaded value (0 for stores). */
function memAccess(state: CpuState, instr: Instr, addr: number, value: number): number {
  const { op } = instr;
  const kind = (isLoad(op) ? LOADS[op] : STORES[op]) & 3;
  const size = 1 << kind;
  state.lastMemAddr = addr;
  if (isStore(op) && addr === MMIO_OUT) {
    state.out += String.fromCharCode(value & 0xff);
    return 0;
  }
  const hexAddr = `0x${(addr >>> 0).toString(16)}`;
  if (addr % size) { state.trap = `${op} at ${hexAddr}: the address must be a multiple of ${size}`; state.halted = true; return 0; }
  if (addr < 0 || addr >= MEM_WORDS * 4) {
    state.trap = `${op} at ${hexAddr}: outside data memory (0x0 to 0x${(MEM_WORDS * 4 - 1).toString(16)})`;
    state.halted = true;
    return 0;
  }
  const shift = (addr & 3) * 8;
  const mask = size === 4 ? -1 : (1 << (size * 8)) - 1;
  const word = state.mem[addr >> 2];
  if (isStore(op)) {
    state.mem[addr >> 2] = s32((word & ~(mask << shift)) | ((value & mask) << shift));
    return 0;
  }
  const raw = (word >>> shift) & mask;
  const pad = 32 - size * 8;
  return LOADS[op] < 4 && pad ? (raw << pad) >> pad : raw;
}

function controlSignals(op: string): Record<string, number> {
  const base = { RegWrite: 0, MemRead: 0, MemWrite: 0, Branch: 0, ALUSrc: 0, MemToReg: 0, Jump: 0 };
  if (op in R_OPS) base.RegWrite = 1;
  if (op in I_OPS || op in SHIFT_I || op === 'lui' || op === 'auipc') { base.RegWrite = 1; base.ALUSrc = 1; }
  if (isLoad(op)) { base.RegWrite = 1; base.MemRead = 1; base.ALUSrc = 1; base.MemToReg = 1; }
  if (isStore(op)) { base.MemWrite = 1; base.ALUSrc = 1; }
  if (isBranch(op)) base.Branch = 1;
  if (op === 'jal' || op === 'jalr') { base.RegWrite = 1; base.Jump = 1; base.ALUSrc = op === 'jalr' ? 1 : 0; }
  return base;
}

/** Single-cycle step. Returns the executed instruction (or null). */
export function stepSingle(state: CpuState, program: Instr[]): Instr | null {
  if (state.halted) return null;
  const instr = program[state.pc / 4];
  if (!instr) { state.halted = true; return null; }
  const { op, rd, rs1, rs2, imm } = instr;
  const a = op === 'auipc' ? instr.pc : state.regs[rs1];
  const bReg = state.regs[rs2];
  const b = usesImm(op) ? imm : bReg;
  const result = aluCompute(op, a, b);
  state.alu = { a, b, op, result };
  state.control = controlSignals(op);
  state.branchTaken = null;
  state.lastRd = -1;
  state.lastMemAddr = -1;
  let nextPc = state.pc + 4;
  const writeReg = (value: number) => {
    if (rd !== 0) { state.regs[rd] = s32(value); state.lastRd = rd; }
  };
  if (isLoad(op) || isStore(op)) {
    const loaded = memAccess(state, instr, result, bReg);
    if (state.trap) return instr; // faulting instruction does not complete
    if (isLoad(op)) writeReg(loaded);
  } else if (isBranch(op)) {
    state.branchTaken = branchTaken(op, a, bReg);
    if (state.branchTaken) nextPc = state.pc + imm;
  } else if (op === 'jal' || op === 'jalr') {
    writeReg(state.pc + 4);
    nextPc = op === 'jal' ? state.pc + imm : result & ~1;
  } else if (op === 'ecall') state.halted = true;
  else if (op !== 'nop') writeReg(result);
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
    ((instr.op in R_OPS || isStore(instr.op) || isBranch(instr.op)) && instr.rs2 === reg));
const writesReg = (instr: Instr) =>
  !isStore(instr.op) && !isBranch(instr.op) && !['ecall', 'nop'].includes(instr.op) && instr.rd !== 0;

export function stepPipeline(pipe: Pipeline, program: Instr[]): void {
  const s = pipe.state;
  if (s.halted && !pipe.stages.EX && !pipe.stages.MEM && !pipe.stages.WB) return;
  const { IF, ID, EX, MEM, WB } = pipe.stages;
  pipe.lastEvent = '';
  // WB: write register file
  if (WB && !WB.bubble) {
    if (writesReg(WB.instr)) {
      s.regs[WB.instr.rd] = s32(isLoad(WB.instr.op) ? WB.memValue : WB.result);
      s.lastRd = WB.instr.rd;
    }
    if (WB.instr.op === 'ecall') s.halted = true;
    s.retired++;
  }
  // MEM: memory access
  if (MEM && !MEM.bubble && (isLoad(MEM.instr.op) || isStore(MEM.instr.op))) {
    MEM.memValue = memAccess(s, MEM.instr, MEM.result, MEM.memValue);
    if (s.trap) { // younger instructions must not take effect
      pipe.stages = { IF: null, ID: null, EX: null, MEM: null, WB: null };
      pipe.lastEvent = s.trap;
      s.cycles++;
      return;
    }
  }
  // EX: ALU with forwarding from MEM/WB
  let branchFlush = false;
  let branchTarget = 0;
  if (EX && !EX.bubble) {
    const instr = EX.instr;
    const forwardValue = (reg: number, fallback: number): number => {
      if (MEM && !MEM.bubble && writesReg(MEM.instr) && MEM.instr.rd === reg && !isLoad(MEM.instr.op)) {
        pipe.forwards++; EX.forwarded = true; return MEM.result;
      }
      if (WB && !WB.bubble && writesReg(WB.instr) && WB.instr.rd === reg) {
        pipe.forwards++; EX.forwarded = true;
        return isLoad(WB.instr.op) ? WB.memValue : WB.result;
      }
      return fallback;
    };
    const readReg = (reg: number) => (usesReg(instr, reg) ? forwardValue(reg, s.regs[reg]) : s.regs[reg]);
    const a = instr.op === 'auipc' ? instr.pc : readReg(instr.rs1);
    const bReg = readReg(instr.rs2);
    const b = usesImm(instr.op) ? instr.imm : bReg;
    const target = instr.op === 'jalr' ? s32(a + instr.imm) & ~1 : instr.pc + instr.imm;
    EX.result = aluCompute(instr.op, a, b);
    if (isStore(instr.op)) EX.memValue = bReg;
    if (instr.op === 'jal' || instr.op === 'jalr') EX.result = instr.pc + 4;
    s.alu = { a, b, op: instr.op, result: EX.result };
    s.control = controlSignals(instr.op);
    if (isBranch(instr.op)) {
      const taken = branchTaken(instr.op, a, bReg);
      s.branchTaken = taken;
      const idx = (instr.pc >> 2) & 15;
      const predictedTaken = pipe.predictor[idx] >= 2;
      pipe.predictor[idx] = Math.max(0, Math.min(3, pipe.predictor[idx] + (taken ? 1 : -1)));
      if (taken !== predictedTaken) {
        pipe.mispredicts++;
        branchFlush = true;
        branchTarget = taken ? target : instr.pc + 4;
        pipe.lastEvent = `branch mispredict (${taken ? 'taken' : 'not taken'}) — flushing IF/ID, penalty 2 cycles`;
      } else {
        pipe.lastEvent = `branch predicted ${taken ? 'taken' : 'not taken'} correctly`;
      }
    }
    if (instr.op === 'jal' || instr.op === 'jalr') {
      branchFlush = true;
      branchTarget = target;
      pipe.lastEvent = `${instr.op} redirect — flushing IF/ID`;
    }
  }
  // Load-use hazard: EX is a load, ID needs its result -> bubble.
  const loadUse = !!(EX && !EX.bubble && isLoad(EX.instr.op) && ID && !ID.bubble &&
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
  // Fetch (unless stalled). Nothing after an ecall may enter the pipeline;
  // a wrongly predicted ecall is flushed with its branch, and fetch resumes.
  const inFlight = [pipe.stages.ID, pipe.stages.EX, pipe.stages.MEM, pipe.stages.WB];
  const stopping = inFlight.some((slot) => slot && !slot.bubble && slot.instr.op === 'ecall');
  if (!loadUse && !s.halted && !stopping) {
    const instr = program[s.pc / 4];
    if (!instr && inFlight.every((slot) => !slot)) s.halted = true; // ran off the end
    if (instr) {
      pipe.stages.IF = { instr, result: 0, memValue: 0, forwarded: false };
      // Predict branches at fetch: steer PC speculatively.
      if (isBranch(instr.op) && pipe.predictor[(instr.pc >> 2) & 15] >= 2) {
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
