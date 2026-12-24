/** The single-cycle datapath as SVG, with the value on every wire that matters. */
import type { Wires } from './cpu';
import { MMIO_OUT } from './cpu';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const hex = (v: number, digits = 1) => `0x${(v >>> 0).toString(16).padStart(digits, '0')}`;
const CMP: Record<string, string> = { beq: '=', bne: '≠', blt: '<', bge: '≥', bltu: '<', bgeu: '≥' };
const SYM: Record<string, string> = {
  add: '+', addi: '+', sub: '−', and: 'and', andi: 'and', or: 'or', ori: 'or', xor: 'xor', xori: 'xor',
  sll: '<<', slli: '<<', srl: '>>', srli: '>>', sra: '>>', srai: '>>', slt: '<', slti: '<', sltu: '<', sltiu: '<', auipc: '+',
};

export function drawDatapath(w: Wires | null, show: (v: number) => string): string {
  const out: string[] = [];
  const op = w?.instr.op ?? '';
  const c = w?.control ?? {};
  const mem = !!(c.MemRead || c.MemWrite);
  const jump = op === 'jal', jalr = op === 'jalr', branch = !!c.Branch, upper = op === 'lui';
  const usesRs1 = !!w && !['jal', 'lui', 'auipc', 'ecall', 'nop'].includes(op);
  const usesRs2 = !!w && !!((c.RegWrite && !c.ALUSrc && !c.Jump) || c.MemWrite || branch);
  const usesImm = !!w && (!!c.ALUSrc || branch || jump);
  const alu = !!w && !jump && op !== 'ecall' && op !== 'nop';
  const writes = !!c.RegWrite && !!w;
  const plus4 = !!w && !jump && !jalr && !w.taken && op !== 'ecall';

  const wire = (d: string, on: boolean, kind = '') => {
    out.push(`<path class="w ${on ? `on ${kind}` : ''}" d="${d}"/>`);
    if (on) out.push(`<path class="flow ${kind}" d="${d}"/>`);
  };
  const text = (x: number, y: number, s: string, cls = '', anchor = 'start') =>
    out.push(`<text x="${x}" y="${y}" class="${cls}" text-anchor="${anchor}">${esc(s)}</text>`);
  const dot = (x: number, y: number, on: boolean) => out.push(`<circle class="n ${on ? 'on' : ''}" cx="${x}" cy="${y}" r="3"/>`);
  const box = (x: number, y: number, wd: number, h: number, name: string, on: boolean) => {
    out.push(`<rect class="b ${on ? 'on' : ''}" x="${x}" y="${y}" width="${wd}" height="${h}" rx="7"/>`);
    text(x + 11, y + 19, name, 'name');
  };
  const mux = (x: number, y: number, h: number, on: boolean, picked: number | null) => {
    out.push(`<path class="b ${on ? 'on' : ''}" d="M${x} ${y}L${x + 17} ${y + 9}V${y + h - 9}L${x} ${y + h}Z"/>`);
    if (on && picked !== null) out.push(`<path class="pick" d="M${x + 2} ${picked}L${x + 15} ${y + h / 2}"/>`);
  };

  // Wires first, so blocks sit on top of them
  wire('M57 215H72', !!w);
  wire('M136 215H168', !!w);
  wire('M150 215V88H168', plus4 || jump || jalr);
  wire('M150 128H606', branch || jump || op === 'auipc');
  dot(150, 215, !!w); if (branch || jump || op === 'auipc') dot(150, 128, true);
  wire('M218 78H234V46H26V190H40', plus4, 'next');
  wire('M234 46H884V207H898', jump || jalr);
  wire('M656 106H672V29H16V215H40', !!w?.taken || jump, 'next');
  wire('M742 225V12H6V240H40', jalr, 'next');
  // Instruction fields
  wire('M318 215H338', !!w);
  wire('M338 190H384', usesRs1); wire('M338 190V215', usesRs1);
  wire('M338 215V223H384', usesRs2);
  wire('M338 223V256H384', writes);
  wire('M338 223V384H384', usesImm, 'imm');
  // Operands
  wire('M544 190H590', usesRs1);
  wire('M544 240H590', usesRs2 && !c.MemWrite);
  if (c.MemWrite) wire('M544 240H574', true);
  wire('M544 384H562V274H590', !!c.ALUSrc, 'imm');
  wire('M562 274V92H606', branch || jump, 'imm');
  if (branch || jump) wire('M544 384H562V274', true, 'imm');
  if (op === 'auipc') { wire('M578 128V174H590', true); dot(578, 128, true); } else wire('M578 128V174H590', false);
  wire('M607 183H640', alu && !upper);
  wire('M607 258H640', alu);
  wire('M574 240V348H764V282H780', !!c.MemWrite, 'mem');
  // Results
  wire('M720 225H780', mem, 'mem');
  if (!mem) wire('M720 225H742', (alu && !branch), jalr ? 'next' : '');
  wire('M742 225V326H884V273H898', writes && !mem && !c.Jump);
  wire('M880 240H898', !!c.MemRead, 'mem');
  wire('M915 240H930V448H358V282H384', writes, 'wb');

  // Blocks
  mux(40, 176, 78, !!w, plus4 ? 190 : jalr ? 240 : w && (w.taken || jump) ? 215 : null);
  box(72, 185, 64, 60, 'PC', !!w);
  text(104, 228, w ? hex(w.pc, 2) : '', 'val', 'middle');
  out.push(`<path class="b ${plus4 || c.Jump ? 'on' : ''}" d="M168 54L218 66V90L168 102V84L175 78L168 72Z"/>`);
  text(197, 82, '+4', 'val', 'middle');
  box(168, 165, 150, 100, 'Instruction memory', !!w);
  if (w) {
    const short = w.instr.asm.length > 19 ? `${w.instr.asm.slice(0, 18)}…` : w.instr.asm;
    text(179, 215, short, 'val'); text(179, 240, hex(w.instr.word, 8), 'dim');
  }
  box(384, 155, 160, 152, 'Registers', usesRs1 || usesRs2 || writes);
  const row = (y: number, label: string, v: string, cls: string) => { text(395, y, label, cls); text(533, y, v, `${cls} val`, 'end'); };
  if (w) {
    if (usesRs1) row(195, `read x${w.instr.rs1}`, show(w.rs1), 'lit'); else text(395, 195, 'read', 'dim');
    if (usesRs2) row(228, `read x${w.instr.rs2}`, show(w.rs2), 'lit'); else text(395, 228, 'read', 'dim');
    if (writes && w.instr.rd) row(287, `write x${w.instr.rd}`, w.write === null ? '' : show(w.write), 'wbt');
    else text(395, 287, writes ? 'write x0: ignored' : 'write', 'dim');
  }
  box(384, 352, 160, 58, 'Immediate', usesImm);
  if (w && usesImm) text(395, 394, show(w.imm), 'val immt');
  mux(590, 160, 46, !!w && (usesRs1 || op === 'auipc'), op === 'auipc' ? 174 : usesRs1 ? 190 : null);
  mux(590, 228, 60, alu, c.ALUSrc ? 274 : 240);
  out.push(`<path class="b ${branch || jump ? 'on' : ''}" d="M606 80L656 92V120L606 132V113L613 106L606 99Z"/>`);
  text(635, 110, '+', 'val', 'middle');
  if (w && (branch || jump)) text(664, 146, hex(w.target), 'val', 'middle');
  out.push(`<path class="b ${alu ? 'on' : ''}" d="M640 156L720 188V262L640 294V240L653 225L640 210Z"/>`);
  if (w && alu) {
    text(686, 215, branch ? CMP[op] : mem || jalr ? '+' : upper ? 'pass' : SYM[op] ?? '', 'sym', 'middle');
    text(686, 238, branch ? (w.taken ? 'yes' : 'no') : show(w.alu), 'val small', 'middle');
  } else text(686, 229, 'ALU', 'dim', 'middle');
  box(780, 185, 100, 112, 'Data memory', mem);
  if (w && mem) {
    text(791, 229, w.alu === MMIO_OUT ? 'serial out' : `at ${hex(w.alu)}`, 'val');
    text(791, 251, c.MemRead ? 'reads' : 'writes', 'memt');
    text(791, 271, w.trap ? 'refused' : c.MemRead ? show(w.loaded ?? 0) : show(w.rs2), 'val memt');
  }
  mux(898, 193, 94, writes, c.MemRead ? 240 : c.Jump ? 207 : 273);
  if (w && writes && w.write !== null) text(646, 441, `x${w.instr.rd} gets ${show(w.write)} at the clock edge`, 'wbt', 'middle');
  if (w) text(104, 268, op === 'ecall' ? 'stops' : `next ${hex(w.next, 2)}`, 'nextt', 'middle');
  return out.join('');
}

/** One plain sentence about what the instruction does with these values. */
export function describe(w: Wires | null, show: (v: number) => string): string {
  if (!w) return 'There is no instruction at this address, so the program is over.';
  const { op, rd, rs2 } = w.instr, c = w.control;
  if (w.trap) return `It stops here: ${w.trap}.`;
  if (op === 'ecall') return 'ecall hands control to the operating system. There is none here, so the core stops.';
  if (w.instr.word === 0x13) return 'nop: adds zero to x0. Nothing changes except the program counter.';
  if (c.MemWrite) return w.alu === MMIO_OUT
    ? `Address 0x1000 is the serial port, not memory, so the byte ${w.rs2 & 0xff} is sent as “${String.fromCharCode(w.rs2 & 0xff)}”.`
    : `The ALU adds ${show(w.rs1)} and ${show(w.imm)} to make the address, and x${rs2} is stored there.`;
  if (c.MemRead) return `The ALU makes the address ${hex(w.alu)}, and memory answers with ${show(w.loaded ?? 0)} for x${rd}.`;
  if (c.Branch) return `Is ${show(w.rs1)} ${CMP[op]} ${show(w.rs2)}${op.endsWith('u') ? ' as unsigned numbers' : ''}? ${w.taken ? `Yes, so the program counter jumps to ${hex(w.next, 2)}.` : 'No, so it carries on with the next line.'}`;
  if (c.Jump) return `The program counter jumps to ${hex(w.next, 2)}${rd ? `, and x${rd} keeps ${hex(w.pc + 4, 2)} so the program can come back` : ''}.`;
  if (op === 'lui') return `The 20-bit number goes into the top of x${rd}, and the low 12 bits become zero.`;
  if (op === 'auipc') return `The program counter plus ${hex(w.imm)} goes into x${rd}.`;
  const second = c.ALUSrc ? show(w.imm) : show(w.rs2);
  if (op.startsWith('slt')) return `Is ${show(w.rs1)} less than ${second}${op.endsWith('u') ? ' as unsigned numbers' : ''}? ${w.alu ? 'Yes, so the answer is 1' : 'No, so the answer is 0'}, which goes into x${rd}.`;
  return `${show(w.rs1)} ${SYM[op]} ${second} is ${show(w.alu)}, ${rd ? `which goes into x${rd}` : 'but writes to x0 are ignored: it is always zero'}.`;
}
