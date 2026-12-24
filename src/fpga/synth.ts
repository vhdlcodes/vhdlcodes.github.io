/**
 * A small synthesiser: one SystemVerilog (or plain Verilog) module in, a
 * network of gates and flip-flops out. It covers the everyday synthesisable
 * subset (assign, always_ff, always_comb, if, case, for loops with fixed
 * bounds, typedefs, enumerations, vectors, arithmetic) and also reads the
 * Verilog our VHDL translator writes.
 * Everything else is refused with a plain message, never guessed at.
 */
export class SynthError extends Error {
  line: number;
  constructor(message: string, line = 0) { super(message); this.line = line; }
}

/* ---------- gates ---------- */
export type GateOp = '0' | '1' | 'in' | 'ff' | 'not' | 'and' | 'or' | 'xor' | 'mux';
/** mux: f[0] ? f[1] : f[2] */
export interface Gate { op: GateOp; f: number[]; name?: string }
export interface Netlist {
  module: string;
  gates: Gate[];
  inputs: { name: string; gate: number }[];
  outputs: { name: string; gate: number }[];
  ffs: { name: string; gate: number; d: number; init: number }[];
  clock: string | null;
  /** Ports in source order, for showing values as whole numbers. */
  ports: { name: string; dir: 'in' | 'out'; bits: string[] }[];
}

class Builder {
  gates: Gate[] = [{ op: '0', f: [] }, { op: '1', f: [] }];
  private seen = new Map<string, number>();
  leaf(op: 'in' | 'ff', name: string): number { this.gates.push({ op, f: [], name }); return this.gates.length - 1; }
  private make(op: GateOp, ...f: number[]): number {
    if (op === 'and' || op === 'or' || op === 'xor') f.sort((a, b) => a - b);
    const key = `${op}:${f}`;
    let g = this.seen.get(key);
    if (g === undefined) { this.gates.push({ op, f }); g = this.gates.length - 1; this.seen.set(key, g); }
    return g;
  }
  private opposite(a: number, b: number) {
    return (this.gates[a].op === 'not' && this.gates[a].f[0] === b) || (this.gates[b].op === 'not' && this.gates[b].f[0] === a);
  }
  not(a: number): number { return a < 2 ? 1 - a : this.gates[a].op === 'not' ? this.gates[a].f[0] : this.make('not', a); }
  and(a: number, b: number): number {
    if (a === 0 || b === 0 || this.opposite(a, b)) return 0;
    if (a === 1 || a === b) return b;
    return b === 1 ? a : this.make('and', a, b);
  }
  or(a: number, b: number): number {
    if (a === 1 || b === 1 || this.opposite(a, b)) return 1;
    if (a === 0 || a === b) return b;
    return b === 0 ? a : this.make('or', a, b);
  }
  xor(a: number, b: number): number {
    if (a === b) return 0;
    if (this.opposite(a, b)) return 1;
    if (a < 2) return a ? this.not(b) : b;
    if (b < 2) return b ? this.not(a) : a;
    return this.make('xor', a, b);
  }
  mux(s: number, a: number, b: number): number {
    if (s < 2) return s ? a : b;
    if (a === b) return a;
    if (a === 1 || a === s) return this.or(s, b);
    if (b === 0 || b === s) return this.and(s, a);
    if (a === 0) return this.and(this.not(s), b);
    if (b === 1) return this.or(this.not(s), a);
    return this.make('mux', s, a, b);
  }
}

/* ---------- reading ---------- */
interface Tok { t: string; k: 'id' | 'num' | 'sym'; line: number }
function scan(source: string): Tok[] {
  const out: Tok[] = [];
  const re = /(\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/|`(?:timescale|default_nettype)[^\n]*|\(\*[^)][\s\S]*?\*\))|(\d*\s*'[sS]?[bodhBODH]\s*[0-9a-fA-FxXzZ_?]+|\d+\s*'(?=\s*\()|'[01]|\d[\d_]*)|([A-Za-z_][\w$]*|\$\w+|`\w+)|(<<<=|>>>=|===|!==|<<=|>>=|<<<|>>>|\+\+|--|[-+*/%&|^]=|<=|>=|==|!=|&&|\|\||<<|>>|~&|~\||~\^|\^~|\+:|-:|'(?=\s*\()|[-+*/%&|^~!<>=?:;,.(){}[\]@#]|"[^"\n]*")/y;
  let line = 1;
  for (let i = 0; i < source.length; i = re.lastIndex) {
    re.lastIndex = i;
    const m = re.exec(source);
    if (!m) throw new SynthError(`"${source[i]}" does not belong in a design`, line);
    if (m[2]) out.push({ t: m[2].replace(/\s/g, ''), k: 'num', line });
    else if (m[3]) out.push({ t: m[3], k: 'id', line });
    else if (m[4]) out.push({ t: m[4], k: 'sym', line });
    line += m[0].split('\n').length - 1;
  }
  return out;
}

type Expr = { line: number } & (
  | { k: 'num'; bits: number[]; sized: boolean; signed?: boolean; fill?: boolean }
  | { k: 'as'; signed: boolean; e: Expr }
  | { k: 'size'; w: number; e: Expr }
  | { k: 'ranged'; e: Expr; lo: Expr; hi: Expr }
  | { k: 'id'; name: string }
  | { k: 'bit'; name: string; at: Expr }
  | { k: 'part'; name: string; hi: Expr; lo: Expr }
  | { k: 'un'; op: string; a: Expr }
  | { k: 'bin'; op: string; a: Expr; b: Expr }
  | { k: 'cond'; c: Expr; a: Expr; b: Expr }
  | { k: 'cat'; parts: Expr[] }
  | { k: 'rep'; n: Expr; e: Expr });
type Stmt = { line: number } & (
  | { k: 'block'; body: Stmt[] }
  | { k: 'if'; c: Expr; a: Stmt; b: Stmt | null }
  | { k: 'case'; e: Expr; items: { labels: Expr[] | null; body: Stmt }[] }
  | { k: 'set'; lhs: Expr; rhs: Expr; now: boolean }
  | { k: 'wait' });
interface Sym { name: string; width: number; lo: number; dir?: 'in' | 'out'; line: number; reg: boolean; signed: boolean; init?: Expr }
interface Always { kind: 'clock' | 'comb'; body: Stmt; line: number; clock?: string }

const PREC: Record<string, number> = {
  '||': 1, '&&': 2, '|': 3, '^': 4, '~^': 4, '^~': 4, '&': 5, '==': 6, '!=': 6, '===': 6, '!==': 6,
  '<': 7, '<=': 7, '>': 7, '>=': 7, '<<': 8, '>>': 8, '<<<': 8, '>>>': 8, '+': 9, '-': 9, '*': 10, '/': 10, '%': 10,
};
const KEYWORDS = new Set('module endmodule input output inout wire reg logic assign always always_ff always_comb always_latch begin end if else case casez casex endcase default posedge negedge or initial parameter localparam function endfunction integer genvar generate for while repeat signed unsigned automatic static typedef enum struct union packed bit byte shortint int longint unique unique0 priority inside return break continue package import interface assert'.split(' '));

interface Type { width: number; lo: number; signed: boolean; reg: boolean }
const WHOLE: Record<string, number> = { byte: 8, shortint: 16, int: 32, integer: 32, longint: 64 };

class Reader {
  private i = 0;
  module = '';
  syms = new Map<string, Sym>();
  order: string[] = [];
  consts = new Map<string, { value: number; width: number; signed: boolean }>();
  assigns: { lhs: Expr; rhs: Expr; line: number }[] = [];
  blocks: Always[] = [];
  private toks: Tok[];
  private types = new Map<string, Type>();
  /** Loop counters and names declared inside a block, innermost last. */
  private loop = new Map<string, number>();
  private scopes: Map<string, string>[] = [];
  constructor(source: string) { this.toks = scan(source); }

  private get tok(): Tok { return this.toks[this.i] ?? { t: '', k: 'sym', line: this.toks[this.toks.length - 1]?.line ?? 1 }; }
  private is(t: string) { return this.tok.t === t && this.tok.k !== 'num'; }
  private take(t: string): boolean { if (this.is(t)) { this.i++; return true; } return false; }
  private need(t: string, where = ''): Tok {
    if (!this.is(t)) this.fail(`Expected "${t}"${where}, found ${this.tok.t ? `"${this.tok.t}"` : 'the end of the file'}`);
    return this.toks[this.i++];
  }
  private fail(m: string, line = this.tok.line): never { throw new SynthError(m, line); }
  private ident(what: string): Tok {
    if (this.tok.k !== 'id' || KEYWORDS.has(this.tok.t)) this.fail(`Expected ${what}, found ${this.tok.t ? `"${this.tok.t}"` : 'the end of the file'}`);
    return this.toks[this.i++];
  }

  read(): void {
    while (this.is('typedef')) this.typedef();
    if (this.is('package') || this.is('import')) this.fail('Packages are not supported here. Put the types inside the module');
    if (!this.is('module')) this.fail('A design starts with "module"');
    this.need('module');
    this.module = this.ident('a module name').t;
    if (this.take('#')) { this.need('('); do { this.take('parameter'); this.param(this.type()); } while (this.take(',')); this.need(')'); }
    if (this.take('(') && !this.take(')')) {
      let dir: 'in' | 'out' | null = null, type: Type = { width: 1, lo: 0, signed: false, reg: false };
      do {
        if (this.is('inout')) this.fail('inout ports are not supported here');
        const d = this.take('input') ? 'in' : this.take('output') ? 'out' : null;
        if (d) dir = d;
        if (!dir) this.fail('Write the direction inside the port list, for example "input logic clk"');
        const given = this.type();
        if (given) type = given; else if (d) type = { reg: false, signed: this.take('signed'), ...this.range() };
        this.declare(type, dir!);
      } while (this.take(','));
      this.need(')', ' after the ports');
    }
    this.need(';');
    while (!this.is('endmodule')) {
      if (!this.tok.t) this.fail('"endmodule" is missing');
      this.item();
    }
    this.i++;
    if (this.take(':')) this.ident('the module name');
    if (this.is('module')) this.fail('This page builds one module at a time');
    if (this.tok.t) this.fail(`"${this.tok.t}" is outside the module`);
  }

  private range(): { width: number; lo: number } {
    if (!this.take('[')) return { width: 1, lo: 0 };
    const line = this.tok.line, hi = this.constant(this.expr()); this.need(':'); const lo = this.constant(this.expr()); this.need(']');
    if (hi < lo) this.fail('Write ranges with the high number first, for example [3:0]', line);
    if (hi - lo > 63) this.fail('Signals wider than 64 bits do not fit on this chip', line);
    if (this.is('[')) this.fail('Arrays are not supported here');
    return { width: hi - lo + 1, lo };
  }
  /** A type at this point in the source, or null when there is none. */
  private type(): Type | null {
    const { t } = this.tok;
    if (t === 'wire') { this.i++; const inner = this.type(); return inner ? { ...inner, reg: false } : { reg: false, signed: this.sign(false), ...this.range() }; }
    if (t === 'reg' || t === 'logic' || t === 'bit') { this.i++; return { reg: true, signed: this.sign(false), ...this.range() }; }
    if (t in WHOLE) { this.i++; return { reg: true, signed: this.sign(true), width: WHOLE[t], lo: 0 }; }
    if (t === 'struct' || t === 'union') this.fail('Structures are not supported here. Use separate signals');
    if (t === 'enum') return this.enumeration();
    const known = this.tok.k === 'id' ? this.types.get(t) : undefined;
    if (known) { this.i++; return known; }
    return null;
  }
  private sign(usual: boolean): boolean { return this.take('signed') ? true : this.take('unsigned') ? false : usual; }
  private enumeration(): Type {
    this.need('enum');
    const type = this.type() ?? { reg: true, signed: true, width: 32, lo: 0 };
    this.need('{');
    let next = 0;
    do {
      const id = this.ident('a name for this value');
      if (this.consts.has(id.t) || this.syms.has(id.t)) this.fail(`${id.t} is already declared`, id.line);
      if (this.take('=')) next = this.constant(this.expr());
      if (next >= 2 ** type.width) this.fail(`${id.t} does not fit: ${type.width} bit${type.width === 1 ? '' : 's'} can hold ${2 ** type.width} values`, id.line);
      this.consts.set(id.t, { value: next++, width: type.width, signed: type.signed });
    } while (this.take(','));
    this.need('}', ' after the list of values');
    return { ...type, reg: true };
  }
  private typedef(): void {
    this.need('typedef');
    const type = this.type();
    if (!type) this.fail(`"${this.tok.t}" is not a type this page knows`);
    this.types.set(this.ident('a name for the type').t, type);
    this.need(';', ' at the end of the typedef');
  }
  private declare({ reg, signed, width, lo }: Type, dir?: 'in' | 'out'): void {
    const r = { width, lo };
    const id = this.ident('a name');
    if (this.is('[')) this.fail('Memories are not supported here', id.line);
    const old = this.syms.get(id.t);
    if (old) this.fail(`${id.t} is already declared on line ${old.line}`, id.line);
    const s: Sym = { name: id.t, ...r, dir, line: id.line, reg, signed };
    if (this.take('=')) {
      const e = this.expr();
      if (reg) s.init = e; else this.assigns.push({ lhs: { k: 'id', name: id.t, line: id.line }, rhs: e, line: id.line });
    }
    this.syms.set(id.t, s); this.order.push(id.t);
  }
  private param(type: Type | null): void {
    const signed = !type && this.take('signed'), r = type ?? (this.is('[') ? this.range() : null);
    const id = this.ident('a parameter name'); this.need('=');
    const e = this.expr();
    this.consts.set(id.t, { value: this.constant(e), width: r?.width ?? (e.k === 'num' && e.sized ? e.bits.length : 32), signed: type ? type.signed : signed || (!r && !(e.k === 'num' && !e.signed)) });
  }

  private item(): void {
    const { t, line } = this.tok;
    if (this.take(';')) return;
    if (t === 'input' || t === 'output' || t === 'inout') this.fail('Write the direction inside the port list, for example "input logic clk"');
    if (t === 'typedef') { this.typedef(); return; }
    const type = this.type();
    if (type) {
      if (this.tok.t.startsWith('vhdl_')) { while (!this.take(';')) this.i++; return; } // simulation bookkeeping from the VHDL translator
      do this.declare(type); while (this.take(','));
      this.need(';', ' at the end of the declaration');
      return;
    }
    if (t === 'parameter' || t === 'localparam') { this.i++; const given = this.type(); do this.param(given); while (this.take(',')); this.need(';'); return; }
    if (t === 'assign') {
      this.i++;
      do { const lhs = this.lvalue(); this.need('='); this.assigns.push({ lhs, rhs: this.expr(), line }); } while (this.take(','));
      this.need(';', ' at the end of the assignment');
      return;
    }
    if (t === 'function' && this.toks.slice(this.i + 1, this.i + 9).some((x) => x.t.startsWith('vhdl_'))) { while (!this.take('endfunction')) { if (!this.tok.t) this.fail('"endfunction" is missing'); this.i++; } return; }
    if (t === 'initial') { this.i++; this.initial(this.stmt()); return; }
    if (t.startsWith('always')) { this.i++; this.always(t, line); return; }
    if (this.tok.k === 'id' && !KEYWORDS.has(t) && this.toks[this.i + 1]?.k === 'id') this.fail(`Using another module (${t}) is not supported here. The lab builds designs of any size`);
    this.fail(['function', 'generate', 'for', 'genvar', 'import', 'assert'].includes(t)
      ? `"${t}" is not supported here. The lab runs the full language` : `"${t}" is not expected here`);
  }

  private initial(s: Stmt): void {
    if (s.k === 'block') { s.body.forEach((x) => this.initial(x)); return; }
    if (s.k !== 'set' || s.lhs.k !== 'id') this.fail('An initial block may only give registers a starting value', s.line);
    const y = this.syms.get(s.lhs.name);
    if (!y) this.fail(`${s.lhs.name} is not declared`, s.line);
    y.init = s.rhs;
  }

  private always(word: string, line: number): void {
    if (word === 'always_latch') this.fail('Latches are not supported here', line);
    if (word === 'always_comb') { this.blocks.push({ kind: 'comb', body: this.stmt(), line }); return; }
    if (word === 'always' && this.is('begin')) { this.translated(this.stmt(), line); return; }
    this.need('@');
    if (this.take('*')) { this.blocks.push({ kind: 'comb', body: this.stmt(), line }); return; }
    this.need('(');
    if (this.take('*')) { this.need(')'); this.blocks.push({ kind: 'comb', body: this.stmt(), line }); return; }
    if (this.is('negedge')) this.fail('Only the rising clock edge is supported: use posedge');
    if (this.take('posedge')) {
      const clock = this.ident('the clock').t;
      if (this.is('or') || this.is(',')) this.fail('Only one clock edge per block. Test the reset inside the block instead');
      this.need(')');
      this.blocks.push({ kind: 'clock', body: this.stmt(), line, clock });
      return;
    }
    do this.ident('a signal'); while (this.take('or') || this.take(','));
    this.need(')');
    this.blocks.push({ kind: 'comb', body: this.stmt(), line });
  }

  /** The endless loops our VHDL translator writes: a clocked or a combinational process. */
  private translated(s: Stmt, line: number): void {
    const body = s.k === 'block' ? s.body.filter((x) => !(x.k === 'if' && x.c.k === 'id' && x.c.name === 'vhdl_first') && !(x.k === 'set' && x.lhs.k === 'id' && x.lhs.name.startsWith('vhdl_'))) : [];
    if (body[body.length - 1]?.k !== 'wait') this.fail('An always block needs a clock edge, for example always @(posedge clk)', line);
    body.pop();
    const edge = (e: Expr): string | null => (e.k === 'bin' && e.op === '&&' && e.a.k === 'bin' && e.a.a.k === 'id' && e.a.a.name.startsWith('vhdl_prev_') && e.b.k === 'bin' && e.b.a.k === 'id'
      && e.b.b.k === 'num' && e.b.b.bits[0] === 1 ? e.b.a.name : null);
    const has = (x: Stmt): boolean => (x.k === 'if' ? !!edge(x.c) || has(x.a) || (!!x.b && has(x.b)) : x.k === 'block' && x.body.some(has));
    if (!body.some(has)) { this.blocks.push({ kind: 'comb', body: { k: 'block', body, line }, line }); return; }
    const only = body[0];
    if (body.length !== 1 || only.k !== 'if' || !edge(only.c) || only.b) throw new SynthError('Put everything in the process inside "if rising_edge(clk)". Test the reset there too');
    this.blocks.push({ kind: 'clock', clock: edge(only.c)!, body: only.a, line });
  }

  private stmt(): Stmt {
    const { t, line } = this.tok;
    if (this.take(';')) return { k: 'block', body: [], line };
    if (this.take('begin')) {
      if (this.take(':')) this.ident('a block name');
      const body: Stmt[] = [];
      this.scopes.push(new Map());
      while (!this.take('end')) {
        if (!this.tok.t || this.is('endmodule')) this.fail('"end" is missing for the "begin" here', line);
        if (!this.local(body)) body.push(this.stmt());
      }
      this.scopes.pop();
      if (this.is(':') && this.toks[this.i + 1]?.k === 'id') { this.i++; this.ident('a block name'); }
      return { k: 'block', body, line };
    }
    if (this.take('unique') || this.take('unique0') || this.take('priority')) {
      if (!this.is('if') && !this.is('case')) this.fail(`"${t}" goes before if or case`);
      return this.stmt();
    }
    if (this.take('for')) return this.repeat(line);
    if (this.take('if')) {
      this.need('('); const c = this.expr(); this.need(')');
      const a = this.stmt();
      return { k: 'if', c, a, b: this.take('else') ? this.stmt() : null, line };
    }
    if (t === 'casez' || t === 'casex') this.fail(`${t} is not supported here, use case`);
    if (this.take('case')) {
      this.need('('); const e = this.expr(); this.need(')');
      if (this.is('inside')) this.fail('"case ... inside" is not supported here. Use if with inside');
      const items: { labels: Expr[] | null; body: Stmt }[] = [];
      while (!this.take('endcase')) {
        if (!this.tok.t || this.is('endmodule')) this.fail('"endcase" is missing for the "case" here', line);
        if (this.take('default')) { this.take(':'); items.push({ labels: null, body: this.stmt() }); continue; }
        const labels = [this.expr()];
        while (this.take(',')) labels.push(this.expr());
        this.need(':');
        items.push({ labels, body: this.stmt() });
      }
      return { k: 'case', e, items, line };
    }
    if (this.take('@')) { this.need('('); let depth = 1; while (depth) { if (!this.tok.t) this.fail('")" is missing'); if (this.is('(')) depth++; if (this.is(')')) depth--; this.i++; } this.take(';'); return { k: 'wait', line }; }
    if (t === '#') this.fail('Delays only exist in simulation. Hardware needs a counter');
    if (t.startsWith('$')) this.fail(`${t} only exists in simulation`);
    if (['while', 'repeat', 'return', 'break', 'continue', 'assert'].includes(t)) this.fail(`"${t}" is not supported here. The lab runs the full language`);
    const early = this.is('++') || this.is('--') ? this.toks[this.i++].t : '';
    const lhs = this.lvalue(), word = early || this.tok.t;
    let rhs: Expr, now = true;
    if (word === '++' || word === '--') { if (!early) this.i++; rhs = { k: 'bin', op: word[0], a: lhs, b: whole(1, line), line }; }
    else if (/^([-+*/%&|^]|<<<?|>>>?)=$/.test(word)) { this.i++; rhs = { k: 'bin', op: word.slice(0, -1), a: lhs, b: this.expr(), line }; }
    else { now = this.take('='); if (!now) this.need('<=', ' or "="'); rhs = this.expr(); }
    this.need(';', ' at the end of the assignment');
    return { k: 'set', lhs, rhs, now, line };
  }

  /** A signal declared inside a block. It gets a name of its own, so two blocks can both use "sum". */
  private local(body: Stmt[]): boolean {
    const auto = this.take('automatic'), type = this.type();
    if (!type) { if (auto) this.fail('Expected a type after "automatic"'); return false; }
    do {
      const id = this.toks[this.i], taken = (x: string) => this.syms.has(x) || this.consts.has(x);
      this.ident('a name');
      let name = id.t;
      for (let n = 2; taken(name); n++) name = `${id.t}_${n}`;
      if (this.is('[')) this.fail('Arrays are not supported here');
      this.syms.set(name, { name, width: type.width, lo: type.lo, line: id.line, reg: true, signed: type.signed });
      if (this.take('=')) {
        if (!auto) this.fail(`Write "automatic" before the type to give ${id.t} a value here`, id.line);
        body.push({ k: 'set', lhs: { k: 'id', name, line: id.line }, rhs: this.expr(), now: true, line: id.line });
      }
      this.scopes[this.scopes.length - 1].set(id.t, name);
    } while (this.take(','));
    this.need(';', ' at the end of the declaration');
    return true;
  }

  /** A loop with fixed bounds is written out, one copy of its body for each turn. */
  private repeat(line: number): Stmt {
    this.need('(', ' after "for"');
    this.type();
    const name = this.ident('the loop counter').t, outer = this.loop.get(name);
    this.need('=');
    let v = this.constant(this.expr());
    this.need(';');
    this.loop.set(name, v);
    const test = this.i;
    this.expr(); this.need(';');
    const step = this.i;
    for (let depth = 1; depth; this.i++) { if (!this.tok.t) this.fail('")" is missing'); if (this.is('(')) depth++; if (this.is(')')) depth--; }
    const start = this.i, body: Stmt[] = [];
    this.stmt();
    const after = this.i;
    for (;;) {
      this.i = test;
      if (!this.constant(this.expr())) break;
      if (body.length === 256) this.fail('This loop goes round more than 256 times', line);
      this.i = start; body.push(this.stmt());
      this.i = step;
      const early = this.is('++') || this.is('--') ? this.toks[this.i++].t : '';
      if (this.ident('the loop counter').t !== name) this.fail(`The loop has to change ${name}`);
      const op = early || this.toks[this.i++].t;
      if (op === '++' || op === '--') v += op === '++' ? 1 : -1;
      else if (op === '=') v = this.constant(this.expr());
      else if (/^[-+*/]=$/.test(op)) v = this.constant({ k: 'bin', op: op[0], a: whole(v, line), b: this.expr(), line });
      else this.fail(`Expected a step such as ${name}++`);
      this.need(')');
      this.loop.set(name, v);
    }
    if (outer === undefined) this.loop.delete(name); else this.loop.set(name, outer);
    this.i = after;
    return { k: 'block', body, line };
  }

  private lvalue(): Expr {
    const line = this.tok.line;
    if (this.take('{')) { const parts = [this.lvalue()]; while (this.take(',')) parts.push(this.lvalue()); this.need('}'); return { k: 'cat', parts, line }; }
    const id = this.ident('a signal name');
    if (this.loop.has(id.t)) this.fail(`${id.t} counts the loop, so the body cannot change it`, id.line);
    return this.name(id);
  }
  private name(tok: Tok): Expr {
    const inner = [...this.scopes].reverse().find((s) => s.has(tok.t))?.get(tok.t), id = { ...tok, t: inner ?? tok.t };
    if (!inner && this.loop.has(id.t)) return whole(this.loop.get(id.t)!, id.line);
    if (!this.take('[')) return { k: 'id', name: id.t, line: id.line };
    const a = this.expr();
    if (this.is('+:') || this.is('-:')) {
      const up = this.toks[this.i++].t === '+:', from = this.constant(a), n = this.constant(this.expr());
      this.need(']');
      return { k: 'part', name: id.t, hi: whole(up ? from + n - 1 : from, id.line), lo: whole(up ? from : from - n + 1, id.line), line: id.line };
    }
    if (this.take(':')) { const lo = this.expr(); this.need(']'); return { k: 'part', name: id.t, hi: a, lo, line: id.line }; }
    this.need(']');
    if (this.is('[')) this.fail('Memories are not supported here');
    return { k: 'bit', name: id.t, at: a, line: id.line };
  }

  expr(min = 0): Expr {
    let a = this.unary();
    for (;;) {
      const { t, k, line } = this.tok;
      if (k === 'sym' && t in PREC && PREC[t] > min) { this.i++; a = { k: 'bin', op: t, a, b: this.expr(PREC[t]), line }; continue; }
      if (k === 'id' && t === 'inside' && min < 7) { this.i++; a = this.inside(a, line); continue; }
      if (min === 0 && this.take('?')) { const x = this.expr(); this.need(':'); a = { k: 'cond', c: a, a: x, b: this.expr(), line }; continue; }
      return a;
    }
  }
  private inside(a: Expr, line: number): Expr {
    const is = (op: string, b: Expr): Expr => ({ k: 'bin', op, a, b, line });
    const both = (op: string, x: Expr, y: Expr): Expr => ({ k: 'bin', op, a: x, b: y, line });
    let out: Expr | null = null;
    this.need('{', ' after "inside"');
    do {
      if (this.tok.k === 'num' && /'[sS]?[bodhBODH].*[xXzZ?]/.test(this.tok.t)) this.fail('"Any value" digits are not supported here');
      let one: Expr;
      if (this.take('[')) { const lo = this.expr(); this.need(':'); const hi = this.expr(); this.need(']'); one = both('&&', is('>=', lo), is('<=', hi)); }
      else one = is('==', this.expr());
      out = out ? both('||', out, one) : one;
    } while (this.take(','));
    this.need('}');
    return out;
  }
  private unary(): Expr {
    const { t, k, line } = this.tok;
    if (this.toks[this.i + 1]?.t === "'" && k === 'id') { // a cast: state_t'(x), int'(x), signed'(x)
      const type = this.types.get(t), w = type?.width ?? WHOLE[t] ?? (t === 'logic' || t === 'bit' ? 1 : this.consts.get(t)?.value);
      if (w === undefined && t !== 'signed' && t !== 'unsigned') this.fail(`${t} is not a type this page knows`);
      this.i += 2; this.need('('); const e = this.expr(); this.need(')');
      if (w === undefined) return { k: 'as', signed: t === 'signed', e, line };
      if (w < 1 || w > 64) this.fail('This is wider than the chip allows', line);
      const sized: Expr = { k: 'size', w, e, line };
      return this.consts.has(t) ? sized : { k: 'as', signed: type?.signed ?? t in WHOLE, e: sized, line };
    }
    if (t === '$clog2') { this.i++; this.need('('); const v = this.constant(this.expr()); this.need(')'); return whole(v > 1 ? Math.ceil(Math.log2(v)) : 0, line); }
    if (k === 'num') {
      this.i++;
      if (!t.endsWith("'")) return this.number(t, line);
      this.need('('); const e = this.expr(); this.need(')');
      const w = Number(t.slice(0, -1));
      if (w < 1 || w > 64) this.fail('This is wider than the chip allows', line);
      return { k: 'size', w, e, line };
    }
    if ((t === '$signed' || t === '$unsigned') && this.toks[this.i + 1]?.t === '(') { this.i += 2; const e = this.expr(); this.need(')'); return { k: 'as', signed: t === '$signed', e, line }; }
    if (k === 'sym' && ['~', '!', '-', '+', '&', '|', '^', '~&', '~|', '~^', '^~'].includes(t)) { this.i++; return { k: 'un', op: t, a: this.unary(), line }; }
    if (this.take('(')) { const e = this.expr(); this.need(')'); return e; }
    if (this.take('{')) {
      const first = this.expr();
      if (this.take('{')) {
        const parts = [this.expr()]; while (this.take(',')) parts.push(this.expr());
        this.need('}'); this.need('}');
        return { k: 'rep', n: first, e: { k: 'cat', parts, line }, line };
      }
      const parts = [first]; while (this.take(',')) parts.push(this.expr());
      this.need('}');
      return { k: 'cat', parts, line };
    }
    if (t.startsWith('$')) this.fail(`${t} is not supported here`);
    if (t.startsWith('`')) this.fail('Macros are not supported here');
    const id = this.ident('a value');
    if (id.t === 'vhdl_range' && this.take('(')) { // a VHDL integer whose range is known
      const e = this.expr(); this.need(','); const lo = this.expr(); this.need(','); const hi = this.expr(); this.need(','); this.expr(); this.need(')');
      return { k: 'ranged', e, lo, hi, line };
    }
    if (this.is('(')) this.fail(`Functions (${id.t}) are not supported here. The lab runs the full language`);
    return this.name(id);
  }
  private number(t: string, line: number): Expr {
    const m = t.match(/^(\d*)'[sS]?([bodhBODH])(.+)$/);
    if (/^'[01]$/.test(t)) return { k: 'num', bits: new Array<number>(64).fill(Number(t[1])), sized: false, fill: true, line };
    if (!m) { const v = BigInt(t.replace(/_/g, '')); return { k: 'num', bits: Array.from({ length: 32 }, (_, i) => Number((v >> BigInt(i)) & 1n)), sized: false, signed: true, line }; }
    const radix = { b: 2, o: 8, d: 10, h: 16 }[m[2].toLowerCase() as 'b'];
    const digits = m[3].replace(/_/g, '').replace(/[xXzZ?]/g, '0'); // a "don't care" bit is free to be 0
    let v = 0n;
    for (const c of digits) { const d = parseInt(c, radix); if (Number.isNaN(d)) this.fail(`"${t}" has a digit that does not belong`, line); v = v * BigInt(radix) + BigInt(d); }
    const w = m[1] ? Number(m[1]) : 32;
    if (w < 1 || w > 64) this.fail(`"${t}" is wider than this chip allows`, line);
    return { k: 'num', bits: Array.from({ length: w }, (_, i) => Number((v >> BigInt(i)) & 1n)), sized: !!m[1], signed: /'[sS]/.test(t), line };
  }

  constant(e: Expr): number {
    const no = (): never => this.fail('This must be a fixed number', e.line);
    if (e.k === 'num') return e.bits.slice(0, 48).reduce((n, b, i) => n + b * 2 ** i, 0) - (e.signed && e.bits[e.bits.length - 1] ? 2 ** e.bits.length : 0);
    if (e.k === 'id') return this.consts.get(e.name)?.value ?? no();
    if (e.k === 'as' || e.k === 'size') return this.constant(e.e);
    if (e.k === 'un') { const a = this.constant(e.a); return e.op === '-' ? -a : e.op === '+' ? a : e.op === '!' ? Number(!a) : no(); }
    if (e.k === 'cond') return this.constant(this.constant(e.c) ? e.a : e.b);
    if (e.k === 'bin') {
      const a = this.constant(e.a), b = this.constant(e.b);
      switch (e.op) { case '+': return a + b; case '-': return a - b; case '*': return a * b; case '/': return b ? Math.trunc(a / b) : no(); case '%': return b ? a % b : no(); case '<<': return a * 2 ** b; case '>>': return Math.floor(a / 2 ** b);
        case '<': return Number(a < b); case '<=': return Number(a <= b); case '>': return Number(a > b); case '>=': return Number(a >= b); case '==': return Number(a === b); case '!=': return Number(a !== b);
        case '&&': return Number(!!a && !!b); case '||': return Number(!!a || !!b); }
    }
    return no();
  }
}

/** An ordinary whole number, 32 bits and signed as the language says. */
const whole = (v: number, line: number): Expr => ({ k: 'num', bits: Array.from({ length: 32 }, (_, i) => Math.floor(v / 2 ** i) & 1), sized: false, signed: true, line });

/* ---------- turning it into gates ---------- */
type Bits = number[];
const NONE = -1; // no value yet

/**
 * Registers that can never leave their starting value are not built. Assume
 * that of all of them, then take back every assumption that does not hold.
 */
export function synthesise(source: string): Netlist {
  const all = elaborate(source, new Set());
  let fixed = new Set(all.ffs.map((f) => f.name));
  for (;;) {
    const net = elaborate(source, fixed);
    const held = new Set(net.ffs.filter((f) => fixed.has(f.name) && f.d === f.init).map((f) => f.name));
    if (held.size === fixed.size) return sweep(net);
    fixed = held;
  }
}

function elaborate(source: string, fixed: Set<string>): Netlist {
  const r = new Reader(source);
  r.read();
  const g = new Builder();
  const { syms, consts } = r;
  const sym = (name: string, line: number): Sym => {
    const s = syms.get(name);
    if (!s) throw new SynthError(`${name} is not declared`, line);
    return s;
  };
  const bitName = (s: Sym, i: number) => (s.width === 1 && s.lo === 0 ? s.name : `${s.name}[${i + s.lo}]`);

  // Who drives each bit
  type Driver = { key: string; line: number; run: () => void };
  const drivers = new Map<string, Driver[]>();
  const value = new Map<string, Bits>();
  for (const s of syms.values()) { value.set(s.name, new Array<number>(s.width).fill(NONE)); drivers.set(s.name, []); }
  const clocked = new Set<string>();
  /** A bit number that is known now, such as 3 or i + 1 inside a loop. */
  const fixedAt = (e: Expr): number | null => {
    if (e.k !== 'num' && !(e.k === 'id' && consts.has(e.name)) && (e.k !== 'bin' || selfWidth(e) < 32)) return null;
    try { return r.constant(e); } catch { return null; }
  };
  const targets = (e: Expr): { s: Sym; lo: number; n: number }[] => {
    if (e.k === 'cat') return e.parts.flatMap(targets);
    if (e.k !== 'id' && e.k !== 'bit' && e.k !== 'part') throw new SynthError('This cannot be assigned to', e.line);
    const s = sym(e.name, e.line);
    if (s.dir === 'in') throw new SynthError(`${s.name} is an input, so the design cannot drive it`, e.line);
    if (e.k === 'id') return [{ s, lo: 0, n: s.width }];
    if (e.k === 'bit' && fixedAt(e.at) === null) throw new SynthError('Assigning to a bit chosen by a signal is not supported here. A shift does the same job', e.line);
    const hi = r.constant(e.k === 'bit' ? e.at : e.hi) - s.lo, lo = e.k === 'bit' ? hi : r.constant(e.lo) - s.lo;
    if (lo < 0 || hi >= s.width || hi < lo) throw new SynthError(`${s.name} has no such bits`, e.line);
    return [{ s, lo, n: hi - lo + 1 }];
  };
  const written = (b: Stmt): { s: Sym; lo: number; n: number }[] => (b.k === 'set' ? targets(b.lhs) : b.k === 'block' ? b.body.flatMap(written)
    : b.k === 'if' ? [...written(b.a), ...(b.b ? written(b.b) : [])] : b.k === 'case' ? b.items.flatMap((x) => written(x.body)) : []);

  const claim = new Map<string, number>(); // bit -> line that drives it
  const own = (list: { s: Sym; lo: number; n: number }[], line: number) => {
    for (const x of new Set(list.flatMap(({ s, lo, n }) => Array.from({ length: n }, (_, k) => bitName(s, lo + k))))) {
      if (claim.has(x)) throw new SynthError(`${x} is driven twice, here and on line ${claim.get(x)}. Two outputs on one wire would fight`, line);
      claim.set(x, line);
    }
  };

  /* expressions */
  type Read = (s: Sym, i: number, line: number) => number;
  const selfWidth = (e: Expr): number => {
    switch (e.k) {
      case 'num': return e.sized ? e.bits.length : e.fill ? 1 : 32;
      case 'id': return consts.get(e.name)?.width ?? sym(e.name, e.line).width;
      case 'bit': return 1;
      case 'part': return r.constant(e.hi) - r.constant(e.lo) + 1;
      case 'un': return ['~', '-', '+'].includes(e.op) ? selfWidth(e.a) : 1;
      case 'bin': return PREC[e.op] <= 2 || (PREC[e.op] >= 6 && PREC[e.op] <= 7) ? 1 : PREC[e.op] === 8 ? selfWidth(e.a) : Math.max(selfWidth(e.a), selfWidth(e.b));
      case 'cond': return Math.max(selfWidth(e.a), selfWidth(e.b));
      case 'cat': return e.parts.reduce((n, p) => n + selfWidth(p), 0);
      case 'rep': return r.constant(e.n) * selfWidth(e.e);
      case 'as': return selfWidth(e.e);
      case 'ranged': return 32;
      case 'size': return e.w;
    }
  };
  /** Verilog's rule: an expression is signed only when everything in it is. */
  const isSigned = (e: Expr): boolean => {
    switch (e.k) {
      case 'num': return !!e.signed;
      case 'id': return consts.get(e.name)?.signed ?? sym(e.name, e.line).signed;
      case 'as': return e.signed;
      case 'ranged': return true;
      case 'size': return isSigned(e.e);
      case 'un': return ['~', '-', '+'].includes(e.op) && isSigned(e.a);
      case 'bin': return PREC[e.op] <= 2 || PREC[e.op] === 6 || PREC[e.op] === 7 ? false : PREC[e.op] === 8 ? isSigned(e.a) : isSigned(e.a) && isSigned(e.b);
      case 'cond': return isSigned(e.a) && isSigned(e.b);
      default: return false;
    }
  };
  const fit = (b: Bits, w: number, signed = false): Bits => (b.length >= w ? b.slice(0, w) : [...b, ...new Array<number>(w - b.length).fill(signed ? b[b.length - 1] : 0)]);
  const any = (b: Bits) => b.reduce((x, y) => g.or(x, y), 0);
  const add = (a: Bits, b: Bits, carry: number): { sum: Bits; carry: number } => {
    const sum: Bits = [];
    for (let i = 0; i < a.length; i++) {
      const p = g.xor(a[i], b[i]);
      sum.push(g.xor(p, carry));
      carry = g.or(g.and(a[i], b[i]), g.and(p, carry));
    }
    return { sum, carry };
  };
  const invert = (b: Bits) => b.map((x) => g.not(x));
  const less = (a: Bits, b: Bits, signed: boolean) => { // a - b borrows; for signed numbers, flip the top bits first
    const top = (x: Bits) => (signed ? [...x.slice(0, -1), g.not(x[x.length - 1])] : x);
    return g.not(add(top(a), invert(top(b)), 1).carry);
  };
  const ev = (e: Expr, ctx: number, read: Read, sg = isSigned(e)): Bits => {
    const w = Math.max(ctx, selfWidth(e));
    if (w > 128) throw new SynthError('This is wider than the chip allows', e.line);
    switch (e.k) {
      case 'num': return e.fill ? new Array<number>(w).fill(e.bits[0]) : fit(e.bits, w, sg);
      case 'as': return fit(ev(e.e, 0, read), w, sg);
      case 'ranged': { // only as many bits as the range needs
        const lo = r.constant(e.lo), hi = r.constant(e.hi), b = ev(e.e, 32, read);
        let n = 1;
        while (lo < 0 ? -(2 ** (n - 1)) > lo || 2 ** (n - 1) <= hi : 2 ** n <= hi) n++;
        return fit(fit(b.slice(0, Math.min(n, 32)), 32, lo < 0), w, sg);
      }
      case 'size': return fit(fit(ev(e.e, 0, read), e.w, isSigned(e.e)), w, sg);
      case 'id': {
        const c = consts.get(e.name);
        if (c) return fit(Array.from({ length: c.width }, (_, i) => Math.abs(Math.floor(c.value / 2 ** i) % 2)), w, sg);
        const s = sym(e.name, e.line);
        return fit(Array.from({ length: s.width }, (_, i) => read(s, i, e.line)), w, sg);
      }
      case 'bit': {
        const s = sym(e.name, e.line);
        const known = fixedAt(e.at);
        if (known !== null) {
          const i = known - s.lo;
          if (i < 0 || i >= s.width) throw new SynthError(`${s.name} has no bit ${i + s.lo}`, e.line);
          return fit([read(s, i, e.line)], w);
        }
        const at = ev(e.at, 0, read);
        let out = 0;
        for (let i = 0; i < s.width; i++) {
          const hit = at.reduce((x, b, k) => g.and(x, Math.floor((i + s.lo) / 2 ** k) % 2 ? b : g.not(b)), 1);
          out = g.or(out, g.and(hit, read(s, i, e.line)));
        }
        return fit([out], w);
      }
      case 'part': {
        const s = sym(e.name, e.line), hi = r.constant(e.hi) - s.lo, lo = r.constant(e.lo) - s.lo;
        if (lo < 0 || hi >= s.width || hi < lo) throw new SynthError(`${s.name} has no such bits`, e.line);
        return fit(Array.from({ length: hi - lo + 1 }, (_, i) => read(s, lo + i, e.line)), w);
      }
      case 'cat': return fit([...e.parts].reverse().flatMap((p) => {
        if (p.k === 'num' && !p.sized) throw new SynthError('Give numbers inside { } a width, for example 1\'b0', p.line);
        return ev(p, 0, read);
      }), w);
      case 'rep': { const n = r.constant(e.n), b = ev(e.e, 0, read); return fit(Array.from({ length: n }, () => b).flat(), w); }
      case 'cond': { const c = any(ev(e.c, 0, read)), a = ev(e.a, w, read, sg), b = ev(e.b, w, read, sg); return a.map((x, i) => g.mux(c, x, b[i])); }
      case 'un': {
        if (e.op === '+') return ev(e.a, w, read, sg);
        if (e.op === '~') return invert(ev(e.a, w, read, sg));
        if (e.op === '-') { const a = ev(e.a, w, read, sg); return add(invert(a), a.map(() => 0), 1).sum; }
        const a = ev(e.a, 0, read);
        const base = e.op.includes('&') ? a.reduce((x, y) => g.and(x, y), 1) : e.op.includes('^') ? a.reduce((x, y) => g.xor(x, y), 0) : any(a);
        return fit([e.op.startsWith('~') || e.op === '!' || e.op === '^~' ? g.not(base) : base], w);
      }
      case 'bin': {
        const { op } = e;
        if (op === '&&' || op === '||') { const a = any(ev(e.a, 0, read)), b = any(ev(e.b, 0, read)); return fit([op === '&&' ? g.and(a, b) : g.or(a, b)], w); }
        if (PREC[op] === 6 || PREC[op] === 7) {
          const m = Math.max(selfWidth(e.a), selfWidth(e.b)), both = isSigned(e.a) && isSigned(e.b), a = ev(e.a, m, read, both), b = ev(e.b, m, read, both);
          const out = PREC[op] === 6 ? a.reduce((x, y, i) => g.and(x, g.not(g.xor(y, b[i]))), 1) : op === '<' || op === '>=' ? less(a, b, both) : less(b, a, both);
          return fit([op.startsWith('!') || op === '>=' || op === '<=' ? g.not(out) : out], w);
        }
        if (PREC[op] === 8) {
          let a = ev(e.a, w, read, sg);
          const gap = op === '>>>' && sg ? a[w - 1] : 0;
          const left = op.startsWith('<');
          ev(e.b, 0, read).forEach((s, k) => {
            const by = Math.min(w, 2 ** k);
            a = a.map((x, i) => g.mux(s, (left ? a[i - by] : a[i + by]) ?? (left ? 0 : gap), x));
          });
          return a;
        }
        if (op === '/' || op === '%') {
          let c: number;
          try { c = r.constant(e.b); } catch { c = 0; }
          const k = Math.log2(c);
          if (c < 1 || !Number.isInteger(k) || sg) throw new SynthError('Division takes a whole circuit of its own. Only dividing by 2, 4, 8 and so on is supported here', e.line);
          const a = ev(e.a, w, read, sg);
          return a.map((_, i) => (op === '/' ? a[i + k] ?? 0 : i < k ? a[i] : 0));
        }
        const a = ev(e.a, w, read, sg), b = ev(e.b, w, read, sg);
        if (op === '+') return add(a, b, 0).sum;
        if (op === '-') return add(a, invert(b), 1).sum;
        if (op === '*') return b.reduce<Bits>((sum, s, k) => add(sum, a.map((_, i) => g.and(s, a[i - k] ?? 0)), 0).sum, a.map(() => 0));
        return a.map((x, i) => (op === '&' ? g.and(x, b[i]) : op === '|' ? g.or(x, b[i]) : op === '^' ? g.xor(x, b[i]) : g.not(g.xor(x, b[i]))));
      }
    }
  };

  /* statements */
  type Env = Map<string, Bits>;
  const copy = (m: Env): Env => new Map([...m].map(([k, v]) => [k, [...v]]));
  const exec = (st: Stmt, now: Env, next: Env, read: Read, fresh: (s: Sym) => Bits): void => {
    const branch = (c: number, a: Stmt | null, b: Stmt | null) => {
      const n1 = copy(now), x1 = copy(next), n2 = copy(now), x2 = copy(next);
      if (a) exec(a, n1, x1, reader(n1), fresh);
      if (b) exec(b, n2, x2, reader(n2), fresh);
      for (const [to, p, q] of [[now, n1, n2], [next, x1, x2]] as const) {
        for (const k of new Set([...p.keys(), ...q.keys()])) {
          const s = syms.get(k)!, u = p.get(k) ?? to.get(k) ?? fresh(s), v = q.get(k) ?? to.get(k) ?? fresh(s);
          to.set(k, u.map((x, i) => (x === v[i] ? x : x === NONE || v[i] === NONE ? (c === 1 ? x : c === 0 ? v[i] : NONE) : g.mux(c, x, v[i]))));
        }
      }
    };
    const reader = (env: Env): Read => (s, i, line) => {
      const v = env.get(s.name)?.[i];
      if (v === undefined) return read(s, i, line);
      if (v === NONE) return read(s, i, line);
      return v;
    };
    if (st.k === 'block') { for (const x of st.body) exec(x, now, next, reader(now), fresh); return; }
    if (st.k === 'wait') throw new SynthError('Waiting inside a block only exists in simulation', st.line);
    if (st.k === 'if') { branch(any(ev(st.c, 0, reader(now))), st.a, st.b); return; }
    if (st.k === 'case') {
      const m = Math.max(selfWidth(st.e), ...st.items.flatMap((x) => (x.labels ?? []).map(selfWidth)));
      const both = isSigned(st.e) && st.items.every((x) => (x.labels ?? []).every(isSigned));
      const v = ev(st.e, m, reader(now), both);
      const seen = new Set<string>();
      let rest: Stmt | null = st.items.find((x) => !x.labels)?.body ?? null;
      const items = st.items.filter((x) => x.labels);
      const w = selfWidth(st.e);
      for (const x of items) for (const l of x.labels!) { const b = ev(l, m, reader(now), both); if (b.every((y) => y < 2) && b.slice(w).every((y) => y === 0)) seen.add(b.join('')); }
      if (!rest && w <= 10 && seen.size === 2 ** w) rest = items.pop()!.body; // every value is listed, so the last one needs no test
      const go = (k: number, n: Env, x: Env): void => {
        if (k === items.length) { if (rest) exec(rest, n, x, reader(n), fresh); return; }
        const hit = items[k].labels!.reduce((h, l) => g.or(h, ev(l, m, reader(now), both).reduce((y, b, i) => g.and(y, g.not(g.xor(b, v[i]))), 1)), 0);
        const n1 = copy(n), x1 = copy(x), n2 = copy(n), x2 = copy(x);
        exec(items[k].body, n1, x1, reader(n1), fresh);
        go(k + 1, n2, x2);
        for (const [to, p, q] of [[n, n1, n2], [x, x1, x2]] as const) {
          for (const key of new Set([...p.keys(), ...q.keys()])) {
            const s = syms.get(key)!, u = p.get(key) ?? to.get(key) ?? fresh(s), o = q.get(key) ?? to.get(key) ?? fresh(s);
            to.set(key, u.map((y, i) => (y === o[i] ? y : y === NONE || o[i] === NONE ? (hit === 1 ? y : hit === 0 ? o[i] : NONE) : g.mux(hit, y, o[i]))));
          }
        }
      };
      go(0, now, next);
      return;
    }
    const list = targets(st.lhs), total = list.reduce((n, x) => n + x.n, 0);
    const v = ev(st.rhs, total, reader(now)).slice(0, total);
    let at = total;
    for (const { s, lo, n } of list) { // the leftmost name takes the highest bits
      at -= n;
      const into = st.now ? now : next;
      const cur = into.get(s.name) ?? fresh(s);
      for (let i = 0; i < n; i++) cur[lo + i] = v[at + i];
      into.set(s.name, cur);
    }
  };

  /* wiring it all up */
  const net: Netlist = { module: r.module, gates: g.gates, inputs: [], outputs: [], ffs: [], clock: null, ports: [] };
  for (const b of r.blocks) if (b.kind === 'clock') {
    if (net.clock && net.clock !== b.clock) throw new SynthError(`This chip has one clock, but the design uses ${net.clock} and ${b.clock}`, b.line);
    net.clock = b.clock!;
    if (sym(b.clock!, b.line).dir !== 'in') throw new SynthError(`The clock ${b.clock} must be an input`, b.line);
    for (const t of written(b.body)) clocked.add(t.s.name);
  }
  for (const s of syms.values()) if (s.dir === 'in') {
    if (s.name === net.clock) continue;
    for (let i = 0; i < s.width; i++) { const gate = g.leaf('in', bitName(s, i)); value.get(s.name)![i] = gate; net.inputs.push({ name: bitName(s, i), gate }); }
  }
  const busy = new Set<string>();
  const once = (d: Driver) => {
    if (busy.has(d.key)) throw new SynthError('This signal depends on itself without a flip-flop in between, so it would never settle', d.line);
    busy.add(d.key); d.run(); busy.delete(d.key);
  };
  const base: Read = (s, i, line) => {
    if (s.name === net.clock) throw new SynthError('The clock runs on its own wires and cannot be used as an ordinary signal', line);
    const v = value.get(s.name)!;
    if (v[i] === NONE) for (const d of drivers.get(s.name)!) { if (v[i] !== NONE) break; if (d.key.includes(`|${s.name}:${i}|`)) once(d); }
    if (v[i] === NONE) throw new SynthError(`Nothing drives ${bitName(s, i)}`, line);
    return v[i];
  };
  const listKey = (id: string, list: { s: Sym; lo: number; n: number }[]) => `${id}|${list.flatMap(({ s, lo, n }) => Array.from({ length: n }, (_, k) => `${s.name}:${lo + k}`)).join('||')}|`;
  const register = (id: string, line: number, list: { s: Sym; lo: number; n: number }[], run: () => void) => {
    own(list, line);
    const d: Driver = { key: listKey(id, list), line, run };
    for (const s of new Set(list.map((x) => x.s))) drivers.get(s.name)!.push(d);
    return d;
  };
  const label = (s: Sym, i: number, gate: number) => { if (gate > 1 && !g.gates[gate].name) g.gates[gate].name = bitName(s, i); };
  const later: Driver[] = [];
  r.assigns.forEach((a, n) => {
    const list = targets(a.lhs), total = list.reduce((k, x) => k + x.n, 0);
    later.push(register(`a${n}`, a.line, list, () => {
      const v = ev(a.rhs, total, base).slice(0, total);
      let at = total;
      for (const { s, lo, n: k } of list) { at -= k; for (let i = 0; i < k; i++) { value.get(s.name)![lo + i] = v[at + i]; label(s, lo + i, v[at + i]); } }
    }));
  });
  const flops: (() => void)[] = [];
  r.blocks.forEach((b, n) => {
    const list = written(b.body);
    if (b.kind === 'comb') {
      later.push(register(`c${n}`, b.line, list, () => {
        const now: Env = new Map(), next: Env = new Map();
        const names = new Set(list.map((x) => x.s.name));
        const read: Read = (s, i, line) => {
          if (names.has(s.name) && value.get(s.name)![i] === NONE && claim.get(bitName(s, i)) === b.line) throw new SynthError(`${bitName(s, i)} is read here before this block gives it a value`, line);
          return base(s, i, line);
        };
        exec(b.body, now, next, read, (s) => new Array<number>(s.width).fill(NONE));
        for (const { s, lo, n: k } of list) for (let i = lo; i < lo + k; i++) {
          const a = next.get(s.name)?.[i] ?? NONE, v = a !== NONE ? a : now.get(s.name)?.[i] ?? NONE;
          if (v === NONE) throw new SynthError(`${bitName(s, i)} is not given a value on every path. Hardware would have to remember it, so add an else or a default`, b.line);
          value.get(s.name)![i] = v; label(s, i, v);
        }
      }));
      return;
    }
    own(list, b.line);
    const bits = new Map<string, { s: Sym; i: number }>();
    for (const { s, lo, n: k } of list) for (let i = lo; i < lo + k; i++) bits.set(bitName(s, i), { s, i });
    for (const [name, { s, i }] of bits) {
      const init = s.init ? ev(s.init, s.width, () => { throw new SynthError('A starting value must be a fixed number', s.line); })[i] : 0;
      const gate = fixed.has(name) ? init : g.leaf('ff', name);
      value.get(s.name)![i] = gate;
      net.ffs.push({ name, gate, d: gate, init });
    }
    flops.push(() => {
      const now: Env = new Map(), next: Env = new Map();
      const hold = (s: Sym) => Array.from({ length: s.width }, (_, i) => value.get(s.name)![i]);
      exec(b.body, now, next, base, hold);
      for (const [name, { s, i }] of bits) net.ffs.find((f) => f.name === name)!.d = next.get(s.name)?.[i] ?? now.get(s.name)?.[i] ?? value.get(s.name)![i];
    });
  });
  for (const d of later) if ([...drivers].some(([name, list]) => list.includes(d) && value.get(name)!.some((v, i) => v === NONE && d.key.includes(`|${name}:${i}|`)))) once(d);
  flops.forEach((f) => f());

  for (const name of r.order) {
    const s = syms.get(name)!;
    if (!s.dir) continue;
    const bits = Array.from({ length: s.width }, (_, i) => bitName(s, i));
    net.ports.push({ name, dir: s.dir, bits });
    if (s.dir === 'out') bits.forEach((b, i) => net.outputs.push({ name: b, gate: base(s, i, s.line) }));
  }
  if (!net.outputs.length) throw new SynthError('The design has no outputs, so there is nothing to build');

  return net;
}

/** Keep only the flip-flops that some output can see. */
function sweep(net: Netlist): Netlist {
  const live = new Set<number>(), stack = net.outputs.map((o) => o.gate);
  while (stack.length) {
    const n = stack.pop()!;
    if (live.has(n)) continue;
    live.add(n);
    stack.push(...net.gates[n].f);
    if (net.gates[n].op === 'ff') stack.push(net.ffs.find((f) => f.gate === n)!.d);
  }
  net.ffs = net.ffs.filter((f) => f.gate > 1 && live.has(f.gate));
  if (!net.ffs.length) net.clock = null;
  return net;
}

/** Plain two-input gates in the part of the network that is used. */
export function gateCount(net: Netlist): number {
  const seen = new Set<number>(), stack = [...net.outputs.map((o) => o.gate), ...net.ffs.map((f) => f.d)];
  let n = 0;
  while (stack.length) {
    const x = stack.pop()!;
    if (seen.has(x)) continue;
    seen.add(x);
    const { op, f } = net.gates[x];
    if (op !== '0' && op !== '1' && op !== 'in' && op !== 'ff') n++;
    stack.push(...f);
  }
  return n;
}

/** Work out every gate for given inputs and flip-flop values. The slow, obvious way, used to check the rest. */
export function evalNetlist(net: Netlist, inputs: Record<string, number>, state: Record<string, number>): { out: Record<string, number>; next: Record<string, number> } {
  const memo = new Map<number, number>([[0, 0], [1, 1]]);
  for (const i of net.inputs) memo.set(i.gate, inputs[i.name] ?? 0);
  for (const f of net.ffs) memo.set(f.gate, state[f.name] ?? f.init);
  const at = (n: number): number => {
    const known = memo.get(n);
    if (known !== undefined) return known;
    const { op, f } = net.gates[n];
    const v = op === 'not' ? 1 - at(f[0]) : op === 'and' ? at(f[0]) & at(f[1]) : op === 'or' ? at(f[0]) | at(f[1]) : op === 'xor' ? at(f[0]) ^ at(f[1]) : op === 'mux' ? (at(f[0]) ? at(f[1]) : at(f[2])) : 0;
    memo.set(n, v);
    return v;
  };
  return { out: Object.fromEntries(net.outputs.map((o) => [o.name, at(o.gate)])), next: Object.fromEntries(net.ffs.map((f) => [f.name, at(f.d)])) };
}
