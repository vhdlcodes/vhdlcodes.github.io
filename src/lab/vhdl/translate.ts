/**
 * VHDL to Verilog for the Lab: checks types, elaborates the design with
 * concrete generics, and emits Verilog for the bench's own simulator.
 *
 * Timing follows VHDL. Every process and concurrent assignment becomes
 * "run, then wait for the sensitivity list", and every signal assignment
 * is non-blocking, so updates land one delta cycle later as they should.
 * Values are 0/1/X/Z: U, W and - are shown as X, L as 0 and H as 1.
 *
 * Anything outside the supported subset is reported with its line. It is
 * never approximated.
 */
import {
  parseVhdl, VhdlError,
  type Assoc, type Choice, type Conc, type Decl, type DesignFile, type Expr, type Id,
  type Param, type Range, type RangeSpec, type Stmt, type TypeRef,
} from './parse.js';

/* ---------- Types and values ---------- */

type Dir = 'to' | 'downto';
interface Rng { l: number; dir: Dir; r: number }
type T =
  | { k: 'sl' } | { k: 'bool' } | { k: 'real' } | { k: 'time' } | { k: 'str' }
  | { k: 'int'; lo: number; hi: number; name: string }
  | { k: 'enum'; name: string; lits: Id[] }
  | { k: 'vec'; b: Base; rng: Rng | null }
  | { k: 'arr'; name: string; e: T; rng: Rng | null }
  | { k: 'rec'; name: string; fs: { id: string; t: T }[] };
type Base = 'slv' | 'u' | 's';

/**
 * A value. `v` is a Verilog expression that is self-determined: its width
 * is exactly the type's width whatever surrounds it. Integers are signed
 * 32-bit expressions, everything else is unsigned.
 */
interface E {
  t: T;
  v: string;
  c?: number | boolean | string; // compile-time value (bits for sl/vec)
  lin?: { s: string; k: number }; // integer as "expression + constant"
  fmt?: string; args?: string[]; // text for report
}
type Obj =
  | { k: 'sig'; t: T; v: string; mode: string; line: number; name: string }
  | { k: 'var'; t: T; v: string; name: string; c?: E['c']; loop?: boolean }
  | { k: 'const'; t: T; v: string; name: string; c?: E['c'] } // v is empty when only c is known
  | { k: 'type'; t: T }
  | { k: 'lit'; opts: { t: T; i: number }[] }
  | { k: 'func'; decl: Extract<Decl, { k: 'function' }>; scope: Scope }
  | { k: 'alias'; target: Expr; scope: Scope };

class Scope {
  private m = new Map<string, Obj>();
  constructor(public up?: Scope) {}
  get(id: string): Obj | undefined { return this.m.get(id) ?? this.up?.get(id); }
  own(id: string) { return this.m.get(id); }
  set(id: string, o: Obj) { this.m.set(id, o); }
}

interface Place { obj: Extract<Obj, { v: string }>; t: T; off: number; dyn: string[] }

const SL: T = { k: 'sl' }, BOOL: T = { k: 'bool' }, REAL: T = { k: 'real' }, TIME: T = { k: 'time' }, STR: T = { k: 'str' };
const INT: T = { k: 'int', lo: -(2 ** 31), hi: 2 ** 31 - 1, name: 'integer' };
const span = (r: Rng) => Math.max(0, r.dir === 'downto' ? r.l - r.r + 1 : r.r - r.l + 1);
const vec = (b: Base, n: number): T => ({ k: 'vec', b, rng: { l: n - 1, dir: 'downto', r: 0 } });
const BASE_NAME = { slv: 'std_logic_vector', u: 'unsigned', s: 'signed' };
const MAX_BITS = 65536;

function width(t: T): number {
  switch (t.k) {
    case 'sl': case 'bool': return 1;
    case 'int': return 32;
    case 'enum': return Math.max(1, Math.ceil(Math.log2(t.lits.length)));
    case 'vec': return t.rng ? span(t.rng) : 0;
    case 'arr': return t.rng ? span(t.rng) * width(t.e) : 0;
    case 'rec': return t.fs.reduce((n, f) => n + width(f.t), 0);
    default: return 0;
  }
}
function typeName(t: T): string {
  switch (t.k) {
    case 'sl': return 'std_logic';
    case 'bool': return 'boolean';
    case 'int': case 'enum': case 'rec': case 'arr': return t.name;
    case 'vec': return BASE_NAME[t.b] + (t.rng ? `(${t.rng.l} ${t.rng.dir} ${t.rng.r})` : '');
    case 'str': return 'string';
    default: return t.k;
  }
}
const isScalar = (t: T) => t.k === 'sl' || t.k === 'bool' || (t.k === 'enum' && width(t) === 1);

const intLit = (n: number) => (n === -(2 ** 31) ? "32'sh80000000" : n < 0 ? `(-32'sd${-n})` : `32'sd${n}`);
const bitChar = (c: string) => ({ '0': '0', '1': '1', L: '0', H: '1', Z: 'z' })[c] ?? 'x';
const bitsLit = (bits: string) => {
  const b = [...bits].map(bitChar).join('');
  return /^(.)\1{15,}$/.test(b) ? `{${b.length}{1'b${b[0]}}}` : `${b.length}'b${b}`;
};
const mod2 = (n: number, w: number) => ((BigInt(n) % (1n << BigInt(w))) + (1n << BigInt(w))) % (1n << BigInt(w));
const int = (n: number): E => ({ t: INT, v: intLit(n), c: n });
const bool = (v: string, c?: boolean): E => (c === undefined ? { t: BOOL, v } : { t: BOOL, v: c ? "1'b1" : "1'b0", c });
/** Sign- or zero-extend/truncate (plain, modulo 2^to). */
const fit = (v: string, from: number, to: number, signed: boolean) =>
  to === from ? v : to < from ? `${to}'(${v})` : signed ? `{$signed(${v}) + ${to}'sd0}` : `${to}'(${v})`;

const VERILOG_WORDS = new Set(`always and assign automatic begin bit bool break buf bufif0 bufif1 byte case casex casez cell
chandle checker class clocking cmos config const constraint continue cover deassign default defparam design disable do
edge else end endcase endfunction endmodule endtask enum event expect export extends extern final for force foreach forever
fork function generate genvar global highz0 highz1 if iff ifnone import initial inout input inside instance int integer
interface join large let liblist library local localparam logic longint macromodule medium modport module nand negedge new
nmos nor noshowcancelled not notif0 notif1 null or output package packed parameter pmos posedge primitive priority program
property protected pull0 pull1 pulldown pullup pure rand randc rcmos real realtime ref reg release repeat return rnmos rpmos
rtran scalared sequence shortint shortreal signed small solve specify specparam static string strong0 strong1 struct super
supply0 supply1 table tagged task this throughout time timeprecision timeunit tran tri tri0 tri1 triand trior trireg type
typedef union unique unsigned use uwire var vectored virtual void wait wand weak0 weak1 while wildcard wire with within wor
xnor xor`.split(/\s+/));

interface Port { formal: string; v: string; t: T; out: boolean }
interface Module { name: string; ports: Port[]; text: string }
interface Driver { unit: number; lo: number; hi: number; line: number; wire: boolean }

export interface VhdlResult {
  ok: boolean;
  verilog: string;
  /** Verilog module name of the top entity. */
  top: string;
  errors: { line: number; message: string }[];
}

/* ---------- One design file ---------- */

class Design {
  modules = new Map<string, Module>();
  names = new Set<string>();
  errors: { line: number; message: string }[] = [];
  global = new Scope();
  packages: Scope | null = null;
  sloppy = false; // std_logic_unsigned: treat std_logic_vector as a number

  constructor(public file: DesignFile, source: string) {
    const uses = file.uses;
    this.sloppy = uses.has('std_logic_unsigned');
    if (uses.has('std_logic_signed')) throw new VhdlError(1, 'std_logic_signed is not supported here; use ieee.numeric_std and the signed type');
    const code = source.replace(/--.*$/gm, '').toLowerCase();
    const lineOf = (re: RegExp) => code.slice(0, code.search(re)).split('\n').length;
    if (/\bstd_u?logic/.test(code) && !uses.has('std_logic_1164')) {
      throw new VhdlError(lineOf(/\bstd_u?logic/), 'std_logic needs these two lines at the top: library ieee; use ieee.std_logic_1164.all;');
    }
    const numeric = /\b(unsigned|signed|to_integer|to_unsigned|to_signed)\b\s*\(/;
    if (numeric.test(code) && !['numeric_std', 'std_logic_arith', 'numeric_bit'].some((u) => uses.has(u))) {
      throw new VhdlError(lineOf(numeric), 'unsigned, signed and to_integer need this line at the top: use ieee.numeric_std.all;');
    }
    const g = this.global;
    const type = (names: string, t: T) => names.split(' ').forEach((n) => g.set(n, { k: 'type', t }));
    type('std_logic std_ulogic bit', SL);
    type('boolean', BOOL);
    type('integer', INT);
    type('natural', { k: 'int', lo: 0, hi: 2 ** 31 - 1, name: 'natural' });
    type('positive', { k: 'int', lo: 1, hi: 2 ** 31 - 1, name: 'positive' });
    type('real', REAL); type('time delay_length', TIME); type('string', STR);
    type('std_logic_vector std_ulogic_vector bit_vector', { k: 'vec', b: 'slv', rng: null });
    type('unsigned u_unsigned', { k: 'vec', b: 'u', rng: null });
    type('signed u_signed', { k: 'vec', b: 's', rng: null });
    g.set('true', { k: 'const', t: BOOL, v: "1'b1", c: true, name: 'true' });
    g.set('false', { k: 'const', t: BOOL, v: "1'b0", c: false, name: 'false' });
    g.set('math_pi', { k: 'const', t: REAL, v: '', c: Math.PI, name: 'math_pi' });
  }

  unique(orig: string): string {
    let n = VERILOG_WORDS.has(orig) ? `${orig}_` : orig;
    for (let i = 2; this.names.has(n.toLowerCase()); i++) n = `${orig}_${i}`;
    this.names.add(n.toLowerCase());
    return n;
  }

  /** Elaborate an entity with concrete generic values. */
  module(id: string, given: Map<string, E>, line: number, stack: string[]): Module {
    const ent = this.file.entities.get(id);
    if (!ent) throw new VhdlError(line, `there is no entity called "${id}" in this file; add it above, or fix the name`);
    const arch = this.file.archs.get(id);
    if (!arch) throw new VhdlError(ent.line, `entity ${ent.name.orig} has no architecture`);
    if (stack.includes(id)) throw new VhdlError(line, `${ent.name.orig} contains itself`);
    const key = `${id}(${[...given].map(([n, e]) => `${n}=${e.c ?? e.v}:${width(e.t)}`).join()})`;
    const known = this.modules.get(key);
    if (known) return known;
    const m = new Builder(this, [...stack, id]).build(ent.name.orig, ent.generics, ent.ports, arch, given);
    this.modules.set(key, m);
    return m;
  }
}

/* ---------- One elaborated entity ---------- */

class Builder {
  private names = new Set<string>();
  private decls: string[] = [];
  private funcs: string[] = [];
  private body: string[] = [];
  private drivers = new Map<Obj, Driver[]>();
  private sigs: { obj: Extract<Obj, { k: 'sig' }>; init: string; port: boolean }[] = [];
  private funcCache = new Map<string, { name: string; ret: T }>();
  private helpers = new Set<string>();
  private shared: string[] = []; // module-level declarations made on demand
  private tables = new Map<Obj, string>();
  private delayed = new Set<string>(); // signals this process assigns with "after"
  private timers = new Map<string, { p: Place; id: string }>();
  private wake = '';
  private unit = 0;
  // Context of the statement being translated
  private reads = new Set<string>();
  private edges: Map<string, string> | null = null; // signal -> "previous value" register
  private sens: Set<string> | null = null; // names in an explicit sensitivity list
  private canWait = false;
  private fn: { ret: T | null; name: string } | null = null;
  private loops: { label?: string; brk: string; nxt: string }[] = [];
  private seq = 0;
  private shareable = false; // elaborating a package

  constructor(private d: Design, private stack: string[]) {}

  /* ----- helpers ----- */
  private unique(orig: string): string {
    let n = VERILOG_WORDS.has(orig) ? `${orig}_` : orig;
    for (let i = 2; this.names.has(n.toLowerCase()); i++) n = `${orig}_${i}`;
    this.names.add(n.toLowerCase());
    return n;
  }
  private declare(s: Scope, n: Id, o: Obj, line: number) {
    if (s.own(n.id)) throw new VhdlError(line, `"${n.orig}" is already declared`);
    s.set(n.id, o);
  }
  /** Run one step; record a problem and carry on, so several can be shown. */
  private attempt(fn: () => void) {
    try { fn(); } catch (e) {
      if (!(e instanceof VhdlError)) throw e;
      if (!this.d.errors.some((x) => x.line === e.line && x.message === e.message)) this.d.errors.push({ line: e.line, message: e.message });
    }
  }
  private range(t: T): string {
    return t.k === 'int' ? 'signed [31:0] ' : isScalar(t) ? '' : `[${Math.max(width(t), 1) - 1}:0] `;
  }

  /* ----- types ----- */
  private constInt(e: Expr, s: Scope, what: string): number {
    const v = this.ev(e, s, INT);
    if (v.t.k !== 'int' || typeof v.c !== 'number') throw new VhdlError(e.line, `${what} must be a constant integer`);
    return v.c;
  }
  private rng(r: RangeSpec, s: Scope, what = 'a range'): Rng {
    if ('l' in r) return { l: this.constInt(r.l, s, what), dir: r.dir, r: this.constInt(r.r, s, what) };
    if ('attr' in r) {
      const a = r.attr as Extract<Expr, { k: 'attr' }>;
      const t = this.typeOf(a.obj, s);
      const got = (t.k === 'vec' || t.k === 'arr') ? t.rng : null;
      if (!got) throw new VhdlError(a.line, `'${a.attr} needs something with a fixed range`);
      return a.attr === 'range' ? got : { l: got.r, dir: got.dir === 'to' ? 'downto' : 'to', r: got.l };
    }
    const t = this.type(r.mark, s);
    if (t.k === 'int') return { l: t.lo, dir: 'to', r: t.hi };
    if (t.k === 'enum') return { l: 0, dir: 'to', r: t.lits.length - 1 };
    throw new VhdlError(r.mark.line, `${r.mark.name} cannot be used as a range`);
  }
  private type(ref: TypeRef, s: Scope): T {
    const o = s.get(ref.name);
    if (!o) throw new VhdlError(ref.line, `unknown type "${ref.name}"`);
    if (o.k !== 'type') throw new VhdlError(ref.line, `"${ref.name}" is not a type`);
    let t = o.t;
    if (ref.constraint) {
      if ((t.k !== 'vec' && t.k !== 'arr') || t.rng) throw new VhdlError(ref.line, `${ref.name} does not take a range in brackets`);
      t = { ...t, rng: this.rng(ref.constraint[0], s, 'a vector bound') };
      if (width(t) > MAX_BITS) throw new VhdlError(ref.line, `this is ${width(t)} bits; the bench allows ${MAX_BITS} bits in one signal`);
    }
    if (ref.range) {
      if (t.k !== 'int') throw new VhdlError(ref.line, `"range" only applies to integer types`);
      const r = this.rng(ref.range, s, 'an integer range');
      t = { k: 'int', lo: Math.min(r.l, r.r), hi: Math.max(r.l, r.r), name: ref.name };
    }
    return t;
  }
  private sized(ref: TypeRef, s: Scope, what: string): T {
    const t = this.type(ref, s);
    if ((t.k === 'vec' || t.k === 'arr') && !t.rng) throw new VhdlError(ref.line, `${what} needs a size, for example ${ref.name}(7 downto 0)`);
    return t;
  }
  private typeOf(e: Expr, s: Scope): T {
    if (e.k === 'name') { const o = s.get(e.id); if (o?.k === 'type') return o.t; }
    const p = this.place(e, s);
    return p ? p.t : this.ev(e, s).t;
  }
  private initial(t: T): string {
    switch (t.k) {
      case 'int': return intLit(t.lo);
      case 'bool': return "1'b0";
      case 'enum': return `${width(t)}'d0`;
      case 'vec': return bitsLit('X'.repeat(width(t)));
      case 'arr': return `{${span(t.rng!)}{${this.bitsOf(t.e, this.initial(t.e))}}}`;
      case 'rec': return `{${t.fs.map((f) => this.bitsOf(f.t, this.initial(f.t))).join(', ')}}`;
      default: return "1'bx";
    }
  }
  private unset(t: T): string {
    if (t.k === 'arr') return this.unset(t.e).repeat(span(t.rng!));
    if (t.k === 'rec') return t.fs.map((f) => this.unset(f.t)).join('');
    return t.k === 'int' ? this.toBits(t, t.lo) : (t.k === 'enum' || t.k === 'bool' ? '0' : 'X').repeat(width(t));
  }
  /** A value as plain bits, for packing into arrays and records. */
  private bitsOf(t: T, v: string) { return t.k === 'int' ? `32'(${v})` : v; }

  /* ----- names that refer to stored objects ----- */
  private place(e: Expr, s: Scope): Place | null {
    if (e.k === 'name') {
      const o = s.get(e.id);
      if (!o) return null;
      if (o.k === 'alias') return this.place(o.target, o.scope);
      return o.k === 'sig' || o.k === 'var' || o.k === 'const' ? { obj: o, t: o.t, off: 0, dyn: [] } : null;
    }
    if (e.k === 'sel') {
      const p = this.place(e.obj, s);
      if (!p) return null;
      if (p.t.k !== 'rec') throw new VhdlError(e.line, `this is ${typeName(p.t)}, which has no fields`);
      let off = width(p.t);
      for (const f of p.t.fs) { off -= width(f.t); if (f.id === e.field) return { ...p, t: f.t, off: p.off + off }; }
      throw new VhdlError(e.line, `${p.t.name} has no field "${e.field}"`);
    }
    if (e.k === 'call') {
      let p = this.place(e.fn, s);
      if (!p) return null;
      for (const a of e.args) {
        if (!a.e || a.formal) throw new VhdlError(e.line, 'expected an index');
        p = this.index(p, a.e, s, e.line);
      }
      return p;
    }
    if (e.k === 'slice') { const p = this.place(e.obj, s); return p && this.slice(p, e.range, s, e.line); }
    return null;
  }
  private index(p: Place, ie: Expr, s: Scope, line: number): Place {
    const t = p.t;
    if ((t.k !== 'vec' && t.k !== 'arr') || !t.rng) throw new VhdlError(line, `this is ${typeName(t)}, which cannot be indexed`);
    const { l, r, dir } = t.rng;
    const el = t.k === 'vec' ? SL : t.e;
    const i = this.ev(ie, s, INT);
    if (i.t.k !== 'int') throw new VhdlError(line, `an index must be an integer, not ${typeName(i.t)}${i.t.k === 'vec' ? '; use to_integer(unsigned(...))' : ''}`);
    const w = width(el);
    if (typeof i.c === 'number') {
      if (i.c < Math.min(l, r) || i.c > Math.max(l, r)) throw new VhdlError(line, `index ${i.c} is outside ${l} ${dir} ${r}`);
      return { ...p, t: el, off: p.off + (dir === 'downto' ? i.c - r : r - i.c) * w };
    }
    const pos = dir === 'downto' ? (r ? `(${i.v} - ${intLit(r)})` : i.v) : `(${intLit(r)} - ${i.v})`;
    // An index outside the array must not reach a neighbouring field, so send it far away.
    const safe = `((${i.v} >= ${intLit(Math.min(l, r))} && ${i.v} <= ${intLit(Math.max(l, r))}) ? ${pos} : ${intLit(-(2 ** 24))})`;
    return { ...p, t: el, dyn: [...p.dyn, w === 1 ? safe : `(${safe} * ${intLit(w)})`] };
  }
  private slice(p: Place, spec: RangeSpec, s: Scope, line: number): Place {
    const t = p.t;
    if ((t.k !== 'vec' && t.k !== 'arr') || !t.rng) throw new VhdlError(line, `this is ${typeName(t)}, which has no slices`);
    const { l, r, dir } = t.rng;
    const w = width(t.k === 'vec' ? SL : t.e);
    if (!('l' in spec)) spec = this.constRange(this.rng(spec, s), line);
    const a = this.ev(spec.l, s, INT), b = this.ev(spec.r, s, INT);
    if (a.t.k !== 'int' || b.t.k !== 'int') throw new VhdlError(line, 'slice bounds must be integers');
    if (spec.dir !== dir) throw new VhdlError(line, `this vector counts ${dir === 'to' ? 'up (to)' : 'down (downto)'}, so its slices must use "${dir}"`);
    if (typeof a.c === 'number' && typeof b.c === 'number') {
      const sub: Rng = { l: a.c, dir, r: b.c };
      if (span(sub) && [a.c, b.c].some((x) => x < Math.min(l, r) || x > Math.max(l, r))) {
        throw new VhdlError(line, `the slice ${a.c} ${dir} ${b.c} is outside ${l} ${dir} ${r}`);
      }
      return { ...p, t: { ...t, rng: sub }, off: p.off + (dir === 'downto' ? b.c - r : r - b.c) * w };
    }
    // Moving window: the width still has to be fixed, as in x(i+7 downto i).
    const la = a.lin ?? { s: a.v, k: 0 }, lb = b.lin ?? { s: b.v, k: 0 };
    if (la.s !== lb.s) throw new VhdlError(line, 'the width of this slice must be fixed, for example x(i+7 downto i)');
    const n = dir === 'downto' ? la.k - lb.k + 1 : lb.k - la.k + 1;
    const pos = dir === 'downto' ? `(${b.v} - ${intLit(r)})` : `(${intLit(r)} - ${b.v})`;
    const [low, high] = dir === 'downto' ? [b.v, a.v] : [a.v, b.v];
    const safe = `((${low} >= ${intLit(Math.min(l, r))} && ${high} <= ${intLit(Math.max(l, r))}) ? ${pos} : ${intLit(-(2 ** 24))})`;
    return { ...p, t: { ...t, rng: { l: n - 1, dir: 'downto', r: 0 } }, dyn: [...p.dyn, `(${safe} * ${intLit(w)})`] };
  }
  private constRange(r: Rng, line: number): Range {
    const n = (v: number): Expr => (v < 0 ? { k: 'un', op: '-', a: { k: 'num', v: -v, line }, line } : { k: 'num', v, line });
    return { l: n(r.l), dir: r.dir, r: n(r.r) };
  }
  private select(p: Place): string {
    const w = width(p.t);
    if (!p.dyn.length) {
      if (isScalar(p.obj.t) || (p.off === 0 && w === width(p.obj.t))) return p.obj.v;
      return w === 1 ? `${p.obj.v}[${p.off}]` : `${p.obj.v}[${p.off + w - 1}:${p.off}]`;
    }
    const at = [...p.dyn, ...(p.off ? [intLit(p.off)] : [])].join(' + ');
    return w === 1 ? `${p.obj.v}[${at}]` : `${p.obj.v}[${at} +: ${w}]`;
  }
  private read(p: Place, line: number): E {
    const { obj, t } = p;
    if (width(t) === 0 && !['real', 'time', 'str'].includes(t.k)) throw new VhdlError(line, `${obj.name} is empty here (zero bits)`);
    if (obj.k === 'sig') {
      if (this.fn) throw new VhdlError(line, `a function cannot read the signal ${obj.name}; pass it in as a parameter`);
      this.reads.add(obj.v);
    }
    if (obj.k !== 'sig' && obj.c !== undefined) {
      if (p.off === 0 && !p.dyn.length && t === obj.t) return this.literal(t, obj.c);
      if (!p.dyn.length && typeof obj.c === 'string' && (obj.t.k === 'vec' || obj.t.k === 'arr' || obj.t.k === 'rec')) {
        const end = obj.c.length - p.off;
        return this.fromBits(t, obj.c.slice(end - width(t), end));
      }
    }
    if (obj.k === 'const' && !obj.v && typeof obj.c === 'string') {
      // A constant read with a run-time index: keep it in the module as a table.
      let table = this.tables.get(obj);
      if (!table) {
        table = this.unique(`vhdl_table_${obj.name}`);
        this.shared.push(`reg ${this.range(obj.t)}${table} = ${bitsLit(obj.c)};`);
        this.tables.set(obj, table);
      }
      p = { ...p, obj: { ...obj, v: table } };
    }
    const v = this.select(p);
    return { t, v: t.k === 'int' && v !== p.obj.v ? `$signed(${v})` : v };
  }
  /** A constant of type t from its packed bits. */
  private fromBits(t: T, bits: string): E {
    if (t.k === 'vec' || t.k === 'sl' || t.k === 'arr' || t.k === 'rec') return { t, v: bitsLit(bits), c: bits };
    if (t.k === 'bool') return bool('', bits === '1');
    const n = parseInt(bits, 2);
    return this.literal(t, t.k === 'int' ? n | 0 : n);
  }
  private toBits(t: T, c: NonNullable<E['c']>): string {
    return typeof c === 'string' ? c : mod2(Number(c), width(t)).toString(2).padStart(width(t), '0');
  }
  private literal(t: T, c: NonNullable<E['c']>): E {
    if (typeof c === 'number') {
      return { t, c, v: t.k === 'int' ? intLit(c) : t.k === 'enum' ? `${width(t)}'d${c}` : String(c) };
    }
    if (typeof c === 'boolean') return { t, v: c ? "1'b1" : "1'b0", c };
    return t.k === 'str' ? { t, v: '', c, fmt: c.replace(/%/g, '%%'), args: [] } : { t, v: bitsLit(c), c };
  }

  /* ----- expressions ----- */
  private isLiteral(e: Expr, s: Scope): boolean {
    if (e.k === 'str' || e.k === 'agg' || e.k === 'char') return true;
    if (e.k === 'name') { const o = s.get(e.id); return o?.k === 'lit' && o.opts.length > 1; }
    return e.k === 'bin' && e.op === '&' && this.isLiteral(e.a, s) && this.isLiteral(e.b, s);
  }

  private ev(e: Expr, s: Scope, want?: T): E {
    switch (e.k) {
      case 'num':
        if (e.v > 2 ** 31 - 1) throw new VhdlError(e.line, `${e.v} is too big for an integer (largest is 2147483647); use a sized literal such as x"FFFFFFFF"`);
        return int(e.v);
      case 'real': return { t: REAL, v: String(e.v), c: e.v };
      case 'time': return { t: TIME, v: String(e.v), c: e.v };
      case 'char':
        if (want?.k === 'str' || !/[01UXZWLH-]/i.test(e.v)) {
          if (want && want.k !== 'str') throw new VhdlError(e.line, `'${e.v}' is not a std_logic value`);
          return this.literal(STR, e.v);
        }
        return { t: SL, v: `1'b${bitChar(e.v.toUpperCase())}`, c: e.v.toUpperCase() };
      case 'str': return this.str(e, want);
      case 'agg': return this.aggregate(e, s, want);
      case 'qual': {
        const t = this.typeOf(e.mark, s);
        const v = this.ev(e.e, s, t);
        return { ...v, v: this.coerce(v, t, e.line), t: (t.k === 'vec' && !t.rng) ? v.t : t };
      }
      case 'name': {
        const o = s.get(e.id);
        if (!o) {
          const f = this.builtin(e.id, [], s, e.line, want);
          if (f) return f;
          throw new VhdlError(e.line, `"${e.orig}" is not declared`);
        }
        if (o.k === 'lit') {
          const pick = o.opts.find((x) => want?.k === 'enum' && x.t === want) ?? o.opts[0];
          return this.literal(pick.t, pick.i);
        }
        if (o.k === 'func') return this.call(o, [], s, e.line);
        if (o.k === 'type') throw new VhdlError(e.line, `"${e.orig}" is a type, not a value`);
        return this.read(this.place(e, s)!, e.line);
      }
      case 'sel': {
        const p = this.place(e, s);
        if (!p) throw new VhdlError(e.line, 'only signals, variables and constants have fields');
        return this.read(p, e.line);
      }
      case 'slice': case 'call': return this.callOrIndex(e, s, want);
      case 'attr': return this.attribute(e, s);
      case 'un': return this.unary(e, s, want);
      case 'bin': return this.binary(e, s, want);
    }
  }

  private str(e: Extract<Expr, { k: 'str' }>, want?: T): E {
    const logic = /^[01UXZWLH-]*$/i.test(e.v);
    if (want?.k === 'str' || (!want && !logic)) return this.literal(STR, e.v);
    if (!logic) throw new VhdlError(e.line, `"${e.v}" is text, but ${want ? typeName(want) : 'bits'} is needed here (bits are 0, 1, X and Z)`);
    const bits = e.v.toUpperCase();
    if (!bits) throw new VhdlError(e.line, 'an empty bit string has no value');
    return { t: vec(want?.k === 'vec' ? want.b : 'slv', bits.length), v: bitsLit(bits), c: bits };
  }

  private aggregate(e: Extract<Expr, { k: 'agg' }>, s: Scope, want?: T): E {
    if (!want || (want.k !== 'vec' && want.k !== 'arr' && want.k !== 'rec')) {
      throw new VhdlError(e.line, want ? `${typeName(want)} is a single value, so it cannot take a list` : 'the type of this list is not clear here; assign it to a signal first');
    }
    if (want.k === 'rec') {
      const vals = new Map<string, E>();
      let pos = 0, rest: Expr | undefined;
      for (const it of e.items) {
        if (!it.choices) {
          const f = want.fs[pos++];
          if (!f) throw new VhdlError(e.line, `${want.name} has only ${want.fs.length} fields`);
          vals.set(f.id, this.packed(it.e, f.t, s));
        } else for (const c of it.choices) {
          if ('others' in c) { rest = it.e; continue; }
          const f = 'e' in c && c.e.k === 'name' ? want.fs.find((x) => x.id === (c.e as { id: string }).id) : undefined;
          if (!f) throw new VhdlError(e.line, `${want.name} has no such field`);
          vals.set(f.id, this.packed(it.e, f.t, s));
        }
      }
      const parts = want.fs.map((f) => {
        const got = vals.get(f.id) ?? (rest && this.packed(rest, f.t, s));
        if (!got) throw new VhdlError(e.line, `the field "${f.id}" has no value`);
        return got;
      });
      return this.join(parts, want);
    }
    const el = want.k === 'vec' ? SL : want.e;
    const named = e.items.some((it) => it.choices);
    let r = want.rng;
    if (!r) {
      if (named) throw new VhdlError(e.line, 'the size of this list is not known here');
      r = { l: 0, dir: 'to', r: e.items.length - 1 };
    }
    const n = span(r);
    const slots: (E | undefined)[] = new Array(n);
    const slot = (i: number) => {
      const at = r!.dir === 'downto' ? r!.l - i : i - r!.l;
      if (at < 0 || at >= n) throw new VhdlError(e.line, `position ${i} is outside ${r!.l} ${r!.dir} ${r!.r}`);
      return at;
    };
    let pos = 0, rest: Expr | undefined;
    for (const it of e.items) {
      if (!it.choices) {
        if (pos >= n) throw new VhdlError(e.line, `this list has ${e.items.length} values, but ${typeName(want)} holds ${n}`);
        slots[pos++] = this.packed(it.e, el, s);
        continue;
      }
      for (const c of it.choices) {
        if ('others' in c) { rest = it.e; continue; }
        const v = this.packed(it.e, el, s);
        if ('range' in c) {
          const q = this.rng(c.range, s);
          for (let i = Math.min(q.l, q.r); i <= Math.max(q.l, q.r) && span(q); i++) slots[slot(i)] = v;
        } else slots[slot(this.constInt(c.e, s, 'a position'))] = v;
      }
    }
    const fill = rest && this.packed(rest, el, s);
    for (let i = 0; i < n; i++) {
      slots[i] ??= fill;
      if (!slots[i]) throw new VhdlError(e.line, `this list has ${pos || e.items.length} values, but ${typeName(want)} holds ${n}; add "others => ..." for the rest`);
    }
    return this.join(slots as E[], { ...want, rng: r });
  }
  private packed(e: Expr, t: T, s: Scope): E {
    const v = this.ev(e, s, t);
    const out = this.coerce(v, t, e.line);
    const c = v.c === undefined ? undefined : this.toBits(t, v.c);
    return { t, v: this.bitsOf(t, out), c };
  }
  private join(parts: E[], t: T): E {
    if (parts.every((p) => typeof p.c === 'string')) {
      const bits = parts.map((p) => p.c).join('');
      return { t, v: bitsLit(bits), c: bits };
    }
    const runs: { v: string; n: number }[] = [];
    for (const p of parts) {
      const last = runs[runs.length - 1];
      if (last?.v === p.v) last.n++; else runs.push({ v: p.v, n: 1 });
    }
    return { t, v: `{${runs.map((x) => (x.n > 1 ? `{${x.n}{${x.v}}}` : x.v)).join(', ')}}` };
  }

  private callOrIndex(e: Extract<Expr, { k: 'call' | 'slice' }>, s: Scope, want?: T): E {
    const p = this.place(e, s);
    if (p) return this.read(p, e.line);
    if (e.k === 'call' && e.fn.k === 'name') {
      const o = s.get(e.fn.id);
      if (o?.k === 'func') return this.call(o, e.args, s, e.line);
      if (o?.k === 'type') return this.convert(o.t, e.args, s, e.line);
      if (!o) {
        const b = this.builtin(e.fn.id, e.args, s, e.line, want);
        if (b) return b;
        throw new VhdlError(e.line, `"${e.fn.orig}" is not declared`);
      }
    }
    // Index or slice of a computed value
    const inner = this.ev(e.k === 'call' ? e.fn : e.obj, s);
    if ((inner.t.k !== 'vec' && inner.t.k !== 'arr') || !inner.t.rng) throw new VhdlError(e.line, 'this value cannot be indexed');
    const whole: Place = { obj: { k: 'var', t: inner.t, v: '', name: 'value' }, t: inner.t, off: 0, dyn: [] };
    const q = e.k === 'slice' ? this.slice(whole, e.range, s, e.line)
      : e.args.reduce((acc, a) => this.index(acc, a.e!, s, e.line), whole);
    const by = [...q.dyn, String(q.off)].join(' + ');
    const v = `${width(q.t)}'(${inner.v} >> (${by}))`;
    return { t: q.t, v: q.t.k === 'int' ? `$signed(${v})` : v };
  }

  private convert(t: T, args: Assoc[], s: Scope, line: number): E {
    if (args.length !== 1 || !args[0].e) throw new VhdlError(line, 'a type conversion takes one value');
    const x = this.ev(args[0].e, s, t.k === 'vec' ? { ...t, rng: null } : undefined);
    if (t.k === 'vec' && x.t.k === 'vec') return { ...x, t: { ...x.t, b: t.b } };
    if (t.k === 'vec' && x.t.k === 'int') {
      throw new VhdlError(line, `an integer has no fixed width; use ${t.b === 's' ? 'to_signed' : 'to_unsigned'}(value, width)`);
    }
    if (t.k === 'int' && x.t.k === 'int') return { ...x, v: this.coerce(x, t, line), t };
    if (t.k === 'int' && x.t.k === 'real' && typeof x.c === 'number') return int(Math.sign(x.c) * Math.round(Math.abs(x.c)));
    if (t.k === 'real' && typeof x.c === 'number') return { t: REAL, v: String(x.c), c: x.c };
    if (t.k === 'int' && x.t.k === 'vec') throw new VhdlError(line, 'use to_integer(unsigned(...)) to turn bits into an integer');
    if (JSON.stringify(t) === JSON.stringify(x.t)) return x;
    throw new VhdlError(line, `cannot convert ${typeName(x.t)} to ${typeName(t)}`);
  }

  private edge(arg: Expr, s: Scope, line: number): { now: string; prev: string } {
    const p = this.place(arg, s);
    if (!p || p.obj.k !== 'sig' || p.dyn.length) throw new VhdlError(line, 'this needs a signal');
    if (!this.edges) throw new VhdlError(line, 'clock edges can only be tested inside a process');
    const now = this.select(p);
    this.reads.add(p.obj.v);
    if (this.sens && !this.sens.has(p.obj.v)) {
      throw new VhdlError(line, `${p.obj.name} is missing from the sensitivity list, so this process would never see its edge; write process (${p.obj.name})`);
    }
    let prev = this.edges.get(now);
    if (!prev) {
      prev = this.unique(`vhdl_prev_${p.obj.v}`);
      this.decls.push(`reg ${this.range(p.t)}${prev};`);
      this.edges.set(now, prev);
    }
    return { now, prev };
  }

  private attribute(e: Extract<Expr, { k: 'attr' }>, s: Scope): E {
    const { attr, line } = e;
    if (attr === 'event' || attr === 'stable') {
      const { now, prev } = this.edge(e.obj, s, line);
      return bool(`(${prev} ${attr === 'event' ? '!==' : '==='} ${now})`);
    }
    if (attr === 'last_value') { const p = this.edge(e.obj, s, line); return { t: this.typeOf(e.obj, s), v: p.prev }; }
    const t = this.typeOf(e.obj, s);
    if (e.arg) {
      const x = this.ev(e.arg, s, t);
      if (attr === 'image') return this.text(x, line);
      if (t.k === 'enum') {
        if (attr === 'pos') return typeof x.c === 'number' ? int(x.c) : { t: INT, v: `$signed(32'(${x.v}))` };
        if (attr === 'val') return typeof x.c === 'number' ? this.literal(t, x.c) : { t, v: `${width(t)}'(${x.v})` };
        const step = attr === 'succ' ? 1 : attr === 'pred' ? -1 : 0;
        if (step && typeof x.c === 'number') {
          if (!t.lits[x.c + step]) throw new VhdlError(line, `there is no value ${step > 0 ? 'after the last' : 'before the first'} one`);
          return this.literal(t, x.c + step);
        }
        if (step) return { t, v: `{${x.v} ${step > 0 ? '+' : '-'} ${width(t)}'d1}` };
      }
      if (t.k === 'int' && (attr === 'pos' || attr === 'val')) return x;
      throw new VhdlError(line, `'${attr} is not supported for ${typeName(t)}`);
    }
    if (t.k === 'int' || t.k === 'enum') {
      const [lo, hi] = t.k === 'int' ? [t.lo, t.hi] : [0, t.lits.length - 1];
      if (attr === 'low' || attr === 'left') return this.literal(t, lo);
      if (attr === 'high' || attr === 'right') return this.literal(t, hi);
    }
    if ((t.k === 'vec' || t.k === 'arr') && t.rng) {
      const { l, r, dir } = t.rng;
      switch (attr) {
        case 'length': return int(span(t.rng));
        case 'left': return int(l);
        case 'right': return int(r);
        case 'high': return int(Math.max(l, r));
        case 'low': return int(Math.min(l, r));
        case 'ascending': return bool('', dir === 'to');
      }
    }
    throw new VhdlError(line, `the attribute '${attr} is not supported here`);
  }

  private text(x: E, line: number): E {
    if (x.t.k === 'str') return x;
    if (x.t.k === 'int') return { t: STR, v: '', fmt: '%0d', args: [x.v] };
    if (x.t.k === 'enum') {
      const names = x.t.lits;
      return { t: STR, v: '', fmt: '%0s', args: [names.reduceRight((acc, l, i) => (acc ? `(${x.v} == ${i} ? "${l.id}" : ${acc})` : `"${l.id}"`), '')] };
    }
    if (x.t.k === 'bool') return { t: STR, v: '', fmt: '%0s', args: [`(${x.v} ? "true" : "false")`] };
    if (x.t.k === 'time') return { t: STR, v: '', fmt: '%0g ns', args: [x.v] };
    if (x.t.k === 'sl') return { t: STR, v: '', fmt: "'%b'", args: [x.v] };
    if (x.t.k === 'vec') return { t: STR, v: '', fmt: '%b', args: [x.v] };
    throw new VhdlError(line, `${typeName(x.t)} cannot be shown as text`);
  }

  private number(x: E): E { // std_logic_unsigned
    return this.d.sloppy && x.t.k === 'vec' && x.t.b === 'slv' ? { ...x, t: { ...x.t, b: 'u' } } : x;
  }

  private condition(e: Expr, s: Scope): E {
    const x = this.ev(e, s);
    if (x.t.k === 'bool') return x;
    if (x.t.k === 'sl') return bool(`(${x.v} === 1'b1)`);
    throw new VhdlError(e.line, `a condition must be true or false, not ${typeName(x.t)}${x.t.k === 'vec' ? "; compare it with something, for example x = \"0001\"" : ''}`);
  }

  private unary(e: Extract<Expr, { k: 'un' }>, s: Scope, want?: T): E {
    const x = this.number(this.ev(e.a, s, want));
    const w = width(x.t);
    const bad = () => new VhdlError(e.line, `"${e.op}" does not work on ${typeName(x.t)}`);
    if (e.op === '??') return this.condition(e.a, s);
    if (e.op === 'not') {
      if (x.t.k === 'bool') return typeof x.c === 'boolean' ? bool('', !x.c) : bool(`(!${x.v})`);
      if (x.t.k === 'sl' || x.t.k === 'vec') return { t: x.t, v: `{~${x.v}}`, c: this.foldBits(x, (b) => (b === '1' ? '0' : b === '0' ? '1' : 'X')) };
      throw bad();
    }
    if (e.op === '-' || e.op === 'abs') {
      if (typeof x.c === 'number' && x.t.k !== 'enum') {
        const c = e.op === '-' ? -x.c : Math.abs(x.c);
        return x.t.k === 'int' ? int(c) : { t: x.t, v: String(c), c };
      }
      if (x.t.k === 'int') return { t: INT, v: e.op === '-' ? `(-${x.v})` : `(${x.v} < 0 ? -${x.v} : ${x.v})` };
      if (x.t.k === 'vec' && x.t.b === 's') return { t: x.t, v: e.op === '-' ? `{-${x.v}}` : `{$signed(${x.v}) < 0 ? -${x.v} : ${x.v}}` };
      if (x.t.k === 'vec' && x.t.b === 'u' && e.op === '-') throw new VhdlError(e.line, 'an unsigned value cannot be negated; use signed');
      throw bad();
    }
    if (x.t.k !== 'vec') throw bad();
    const op = { and: '&', or: '|', xor: '^', nand: '~&', nor: '~|', xnor: '~^' }[e.op];
    if (!op || !w) throw bad();
    return { t: SL, v: `(${op}${x.v})` };
  }
  private foldBits(x: E, f: (b: string) => string): string | undefined {
    return typeof x.c === 'string' ? [...x.c].map((b) => f(bitChar(b))).join('') : undefined;
  }

  private binary(e: Extract<Expr, { k: 'bin' }>, s: Scope, want?: T): E {
    const { op, line } = e;
    if (op === '&') return this.concat(e, s, want);
    const compare = ['=', '/=', '<', '<=', '>', '>='].includes(op);
    const hint = compare || want?.k === 'bool' ? undefined : want;
    let a: E, b: E;
    if (this.isLiteral(e.a, s) && !this.isLiteral(e.b, s)) {
      b = this.ev(e.b, s, hint);
      a = this.ev(e.a, s, b.t);
    } else {
      a = this.ev(e.a, s, hint);
      b = this.ev(e.b, s, a.t);
    }
    const mismatch = () => new VhdlError(line, `"${op}" does not work between ${typeName(a.t)} and ${typeName(b.t)}${this.advice(a.t, b.t, compare)}`);

    if (['and', 'or', 'nand', 'nor', 'xor', 'xnor'].includes(op)) {
      const sym = { and: '&', or: '|', xor: '^', nand: '&', nor: '|', xnor: '^' }[op]!;
      const inv = op[0] === 'n' || op === 'xnor';
      const v = (x: string, y: string) => (inv ? `{~(${x} ${sym} ${y})}` : `{${x} ${sym} ${y}}`);
      if (a.t.k === 'bool' && b.t.k === 'bool') {
        if (typeof a.c === 'boolean' && typeof b.c === 'boolean') {
          const r = sym === '&' ? a.c && b.c : sym === '|' ? a.c || b.c : a.c !== b.c;
          return bool('', inv ? !r : r);
        }
        return bool(v(a.v, b.v));
      }
      if (a.t.k === 'sl' && b.t.k === 'sl') return { t: SL, v: v(a.v, b.v) };
      if (a.t.k === 'vec' && b.t.k === 'vec' && a.t.b === b.t.b) {
        this.sameWidth(a, b, line, op);
        return { t: a.t, v: v(a.v, b.v) };
      }
      if (a.t.k === 'vec' && b.t.k === 'sl') return { t: a.t, v: v(a.v, `{${width(a.t)}{${b.v}}}`) };
      if (a.t.k === 'sl' && b.t.k === 'vec') return { t: b.t, v: v(`{${width(b.t)}{${a.v}}}`, b.v) };
      throw mismatch();
    }

    if (['sll', 'srl', 'sla', 'sra', 'rol', 'ror'].includes(op)) {
      if (a.t.k !== 'vec' || b.t.k !== 'int') throw mismatch();
      if ((op === 'sla' || op === 'sra') && a.t.b !== 's') throw new VhdlError(line, `use shift_left or shift_right instead of ${op}`);
      return this.shift(op, a, b);
    }

    a = this.number(a); b = this.number(b);
    if (compare) return this.compare(op, a, b, line, mismatch);

    // Arithmetic
    if ((a.t.k === 'real' || a.t.k === 'time' || b.t.k === 'time' || b.t.k === 'real') && typeof a.c === 'number' && typeof b.c === 'number') {
      const c = this.fold(op, a.c, b.c, false, line);
      if (a.t.k === 'time' && b.t.k === 'time' && op === '/') return int(Math.trunc(c));
      return { t: a.t.k === 'time' || b.t.k === 'time' ? TIME : REAL, v: String(c), c };
    }
    if (a.t.k === 'time' && b.t.k === 'time') {
      if (op === '/') return { t: INT, v: `$rtoi((${a.v}) / (${b.v}) + 0.0000001)` };
      if (op === '+' || op === '-') return { t: TIME, v: `(${a.v} ${op} ${b.v})` };
    }
    if (a.t.k === 'int' && b.t.k === 'int') {
      if (typeof a.c === 'number' && typeof b.c === 'number') return int(this.fold(op, a.c, b.c, true, line));
      if ((op === '/' || op === 'mod' || op === 'rem') && b.c === 0) throw new VhdlError(line, 'division by zero');
      if (op === 'mod') return { t: INT, v: `${this.helper('mod', 32)}(${a.v}, ${b.v})` };
      if (op === '**') return { t: INT, v: a.c === 2 ? `(32'sd1 <<< ${b.v})` : `(${a.v} ** ${b.v})` };
      const lin = op === '+' || op === '-' ? this.linear(op, a, b) : undefined;
      return { t: INT, v: `(${a.v} ${op === 'rem' ? '%' : op} ${b.v})`, lin };
    }
    const base = a.t.k === 'vec' ? a.t.b : b.t.k === 'vec' ? b.t.b : null;
    if (!base) throw mismatch();
    if (base === 'slv') throw new VhdlError(line, `std_logic_vector is only bits, so "${op}" has no meaning for it; use unsigned(x) ${op} ... and convert back with std_logic_vector(...)`);
    const back = this.d.sloppy && base === 'u' ? 'slv' : 'u';
    const result = (n: number, v: string): E => ({ t: vec(this.d.sloppy && !this.d.file.uses.has('numeric_std') ? back : base, n), v });
    const signed = base === 's';
    if ((op === '+' || op === '-') && a.t.k === 'vec' && b.t.k === 'sl') return result(width(a.t), `{${a.v} ${op} ${b.v}}`);
    const w = a.t.k === 'vec' ? width(a.t) : width(b.t);
    const operand = (x: E): { v: string; w: number } => {
      if (x.t.k === 'vec' && x.t.b === base) return { v: x.v, w: width(x.t) };
      if (x.t.k !== 'int') throw mismatch();
      if (!signed && typeof x.c === 'number' && x.c < 0) throw new VhdlError(line, `${x.c} is negative, but this is unsigned arithmetic`);
      return { v: typeof x.c === 'number' ? `${w}'b${mod2(x.c, w).toString(2)}` : fit(x.v, 32, w, true), w };
    };
    const p = operand(a), q = operand(b);
    const top = Math.max(p.w, q.w);
    const grow = (x: { v: string; w: number }, n: number) => fit(x.v, x.w, n, signed);
    switch (op) {
      case '+': case '-': return result(top, `{${grow(p, top)} ${op} ${grow(q, top)}}`);
      case '*': { const n = p.w + q.w; return result(n, `{${grow(p, n)} * ${grow(q, n)}}`); }
      case '/': case 'rem': case 'mod': {
        const x = grow(p, top), y = grow(q, top);
        const n = op === '/' ? p.w : q.w;
        if (op === 'mod' && signed) return result(n, fit(`${this.helper('mod', top)}($signed(${x}), $signed(${y}))`, top, n, true));
        const sym = op === '/' ? '/' : '%';
        return result(n, fit(signed ? `{$signed(${x}) ${sym} $signed(${y})}` : `{${x} ${sym} ${y}}`, top, n, signed));
      }
      default: throw mismatch();
    }
  }

  private linear(op: '+' | '-', a: E, b: E) {
    if (typeof b.c === 'number') { const l = a.lin ?? { s: a.v, k: 0 }; return { s: l.s, k: l.k + (op === '+' ? b.c : -b.c) }; }
    if (typeof a.c === 'number' && op === '+') { const l = b.lin ?? { s: b.v, k: 0 }; return { s: l.s, k: l.k + a.c }; }
    return undefined;
  }
  private fold(op: string, a: number, b: number, integer: boolean, line: number): number {
    if ((op === '/' || op === 'mod' || op === 'rem') && b === 0) throw new VhdlError(line, 'division by zero');
    const r = op === '+' ? a + b : op === '-' ? a - b : op === '*' ? a * b : op === '**' ? a ** b
      : op === '/' ? (integer ? Math.trunc(a / b) : a / b)
        : op === 'rem' ? a % b : ((a % b) + b) % b;
    if (integer && Math.abs(r) > 2 ** 31) throw new VhdlError(line, `${r} does not fit in an integer`);
    return r + 0; // no negative zero
  }
  private advice(a: T, b: T, compare: boolean): string {
    const kinds = [a, b];
    const slv = kinds.some((t) => t.k === 'vec' && t.b === 'slv');
    if (slv && kinds.some((t) => t.k === 'int')) return '; convert with unsigned(...) first';
    if (slv && kinds.some((t) => t.k === 'vec' && t.b !== 'slv')) return '; convert one side, for example unsigned(x)';
    if (kinds.some((t) => t.k === 'sl') && kinds.some((t) => t.k === 'int')) return "; a single bit is written '0' or '1', with quotes";
    if (kinds.some((t) => t.k === 'sl') && kinds.some((t) => t.k === 'bool')) return compare ? '' : "; write x = '1' to turn the bit into a condition";
    return '';
  }
  private sameWidth(a: E, b: E, line: number, op: string) {
    if (width(a.t) !== width(b.t)) throw new VhdlError(line, `the two sides of "${op}" have different widths: ${width(a.t)} and ${width(b.t)} bits`);
  }

  private compare(op: string, a: E, b: E, line: number, mismatch: () => VhdlError): E {
    const sym = op === '=' ? '==' : op === '/=' ? '!=' : op;
    if (typeof a.c === 'number' && typeof b.c === 'number' && a.t.k === b.t.k) {
      const x = a.c, y = b.c;
      return bool('', op === '=' ? x === y : op === '/=' ? x !== y : op === '<' ? x < y : op === '<=' ? x <= y : op === '>' ? x > y : x >= y);
    }
    if (a.t.k === 'bool' && b.t.k === 'bool' && typeof a.c === 'boolean' && typeof b.c === 'boolean' && sym.length === 2 && '!='.includes(sym[0])) {
      return bool('', (a.c === b.c) === (op === '='));
    }
    if (a.t.k === b.t.k && (a.t.k === 'int' || a.t.k === 'time')) return bool(`(${a.v} ${sym} ${b.v})`);
    if (a.t.k === b.t.k && (a.t.k === 'enum' || a.t.k === 'bool' || a.t.k === 'sl' || a.t.k === 'rec' || a.t.k === 'arr')) {
      if (a.t.k === 'enum' && a.t !== b.t) throw mismatch();
      if (a.t.k === 'rec' || a.t.k === 'arr' || a.t.k === 'sl' || a.t.k === 'bool') {
        if (op !== '=' && op !== '/=') throw mismatch();
        this.sameWidth(a, b, line, op);
      }
      return bool(`(${a.v} ${op === '=' ? '===' : op === '/=' ? '!==' : sym} ${b.v})`);
    }
    const base = a.t.k === 'vec' ? a.t.b : b.t.k === 'vec' ? b.t.b : null;
    if (!base) throw mismatch();
    if (base === 'slv') {
      if (a.t.k !== 'vec' || b.t.k !== 'vec' || a.t.b !== b.t.b) throw mismatch();
      this.sameWidth(a, b, line, op);
      return bool(op === '=' || op === '/=' ? `(${a.v} ${sym}= ${b.v})` : `((${a.v} ${sym} ${b.v}) === 1'b1)`);
    }
    const signed = base === 's';
    const wide = Math.max(width(a.t), width(b.t)) + 1;
    const side = (x: E) => {
      if (x.t.k === 'int') {
        if (!signed && typeof x.c === 'number' && x.c < 0) throw new VhdlError(line, `${x.c} is negative, but unsigned values never are`);
        return fit(x.v, 32, wide, true);
      }
      if (x.t.k !== 'vec' || x.t.b !== base) throw mismatch();
      return fit(x.v, width(x.t), wide, signed);
    };
    // An X in either side makes every comparison false, and /= true (numeric_std).
    const v = `($signed(${side(a)}) ${op === '/=' ? '==' : sym} $signed(${side(b)}))`;
    return bool(op === '/=' ? `(${v} !== 1'b1)` : `(${v} === 1'b1)`);
  }

  private concat(e: Extract<Expr, { k: 'bin' }>, s: Scope, want?: T): E {
    const hint: T | undefined = want?.k === 'vec' || want?.k === 'arr' ? { ...want, rng: null } : want?.k === 'str' ? want : undefined;
    let a: E, b: E;
    if (this.isLiteral(e.a, s) && !this.isLiteral(e.b, s) && !hint) { b = this.ev(e.b, s); a = this.ev(e.a, s, b.t.k === 'str' ? STR : undefined); }
    else { a = this.ev(e.a, s, hint); b = this.ev(e.b, s, hint ?? (a.t.k === 'str' ? STR : undefined)); }
    if (a.t.k === 'str' || b.t.k === 'str') {
      const x = this.text(a, e.line), y = this.text(b, e.line);
      return { t: STR, v: '', fmt: x.fmt! + y.fmt!, args: [...x.args!, ...y.args!] };
    }
    if (want?.k === 'arr') {
      const elems = (x: E) => (x.t.k === 'arr' && x.t.name === want.name ? span(x.t.rng!) : (this.coerce(x, want.e, e.line), 1));
      const n = elems(a) + elems(b);
      return { t: { ...want, rng: { l: 0, dir: 'to', r: n - 1 } }, v: `{${this.bitsOf(a.t, a.v)}, ${this.bitsOf(b.t, b.v)}}` };
    }
    for (const x of [a, b]) if (x.t.k !== 'vec' && x.t.k !== 'sl') throw new VhdlError(e.line, `"&" joins bits and vectors, not ${typeName(x.t)}`);
    const bases = [a, b].flatMap((x) => (x.t.k === 'vec' && typeof x.c !== 'string' ? [x.t.b] : []));
    if (new Set(bases).size > 1) throw new VhdlError(e.line, `"&" cannot join ${typeName(a.t)} with ${typeName(b.t)}; convert one side first`);
    const base = bases[0] ?? (want?.k === 'vec' ? want.b : 'slv');
    const c = typeof a.c === 'string' && typeof b.c === 'string' ? a.c + b.c : undefined;
    return { t: vec(base, width(a.t) + width(b.t)), v: `{${a.v}, ${b.v}}`, c };
  }

  private shift(op: string, a: E, by: E): E {
    const w = width(a.t);
    const n = by.v;
    const v = op === 'sll' || op === 'sla' ? `{${a.v} << ${n}}`
      : op === 'srl' ? `{${a.v} >> ${n}}`
        : op === 'sra' ? `{$signed(${a.v}) >>> ${n}}`
          : op === 'rol' ? `{(${a.v} << (${n} % ${w})) | (${a.v} >> (${w} - ${n} % ${w}))}`
            : `{(${a.v} >> (${n} % ${w})) | (${a.v} << (${w} - ${n} % ${w}))}`;
    return { t: a.t, v };
  }

  /** Stop this process for good. */
  private never(): string { return `@(${this.helper('never', 0)});`; }

  private helper(kind: 'mod' | 'range' | 'never', w: number): string {
    const name = kind === 'mod' ? `vhdl_mod${w}` : `vhdl_${kind}`;
    if (!this.helpers.has(name)) {
      this.helpers.add(name);
      if (kind === 'never') this.shared.push(`event ${name};`);
      else if (kind === 'mod') { // result takes the sign of the divisor
        this.funcs.push(`function automatic signed [${w - 1}:0] ${name}(input signed [${w - 1}:0] a, input signed [${w - 1}:0] b);
    reg signed [${w - 1}:0] r;
    begin
      r = a % b;
      ${name} = (r != 0 && ((r < 0) != (b < 0))) ? r + b : r;
    end
  endfunction`);
      } else { // VHDL stops here; the bench reports the first case and carries on
        this.shared.push('reg vhdl_range_seen = 1\'b0;');
        this.funcs.push(`function signed [31:0] ${name}(input signed [31:0] v, input signed [31:0] lo, input signed [31:0] hi, input signed [31:0] line);
    begin
      if ((v < lo || v > hi) && !vhdl_range_seen) begin
        vhdl_range_seen = 1'b1;
        $display("line %0d: the value %0d is outside the range %0d to %0d. Real VHDL would stop here.", line, v, lo, hi);
      end
      ${name} = v;
    end
  endfunction`);
      }
    }
    return name;
  }

  /** Check that a value may be stored in type t, and return it in that form. */
  private coerce(x: E, t: T, line: number): string {
    const f = x.t;
    if (t.k === 'int' && f.k === 'int') {
      if (typeof x.c === 'number') {
        if (x.c < t.lo || x.c > t.hi) throw new VhdlError(line, `${x.c} is outside the range ${t.lo} to ${t.hi}`);
        return x.v;
      }
      if (this.fn || (t.lo <= f.lo && t.hi >= f.hi)) return x.v;
      return `${this.helper('range', 32)}(${x.v}, ${intLit(t.lo)}, ${intLit(t.hi)}, ${line})`;
    }
    if (t.k === 'vec' && f.k === 'vec') {
      if (t.b !== f.b && !(this.d.sloppy && t.b !== 's' && f.b !== 's')) {
        throw new VhdlError(line, `this needs ${BASE_NAME[t.b]}, but the value is ${BASE_NAME[f.b]}; wrap it in ${BASE_NAME[t.b]}(...)`);
      }
      if (t.rng && span(t.rng) !== width(f)) throw new VhdlError(line, `this needs ${span(t.rng)} bit${span(t.rng) === 1 ? '' : 's'}, but the value has ${width(f)}`);
      return x.v;
    }
    if (t.k === 'arr' && f.k === 'arr' && t.name === f.name) {
      if (t.rng && span(t.rng) !== span(f.rng!)) throw new VhdlError(line, `this needs ${span(t.rng)} elements, but the value has ${span(f.rng!)}`);
      return x.v;
    }
    if (t.k === f.k && !['vec', 'arr'].includes(t.k) && (t.k !== 'enum' && t.k !== 'rec' || t === f)) return x.v;
    let help = '';
    if (t.k === 'sl' && f.k === 'bool') help = "; write: '1' when (condition) else '0'";
    else if (t.k === 'sl' && f.k === 'int') help = "; a single bit is written '0' or '1', with quotes";
    else if (t.k === 'vec' && f.k === 'int') help = `; use ${t.b === 's' ? 'to_signed' : 'to_unsigned'}(value, ${t.rng ? span(t.rng) : 'width'})${t.b === 'slv' ? ' inside std_logic_vector(...)' : ''}`;
    else if (t.k === 'int' && f.k === 'vec') help = '; use to_integer(...)';
    else if (t.k === 'vec' && f.k === 'sl') help = `; "0" with double quotes is a vector, '0' with single quotes is one bit`;
    else if (t.k === 'sl' && f.k === 'vec') help = '; pick one bit with an index, for example x(0)';
    throw new VhdlError(line, `this needs ${typeName(t)}, but the value is ${typeName(f)}${help}`);
  }

  /* ----- functions ----- */
  private builtin(name: string, args: Assoc[], s: Scope, line: number, want?: T): E | null {
    const n = args.length;
    const arg = (i: number, t?: T): E => {
      const a = args[i];
      if (!a?.e) throw new VhdlError(line, `${name} is missing an argument`);
      return this.ev(a.e, s, t);
    };
    const size = (i: number) => {
      const v = arg(i, INT);
      if (typeof v.c !== 'number' || v.c < 1) throw new VhdlError(line, `the width given to ${name} must be a constant above 0`);
      return v.c;
    };
    const asVec = (i: number, what = 'unsigned or signed'): E & { t: Extract<T, { k: 'vec' }> } => {
      const v = this.number(arg(i));
      if (v.t.k !== 'vec') throw new VhdlError(line, `${name} works on ${what}, not ${typeName(v.t)}`);
      return v as E & { t: Extract<T, { k: 'vec' }> };
    };
    const numeric = (i: number) => {
      const v = asVec(i);
      if (v.t.b === 'slv') throw new VhdlError(line, `${name} needs unsigned or signed; say which with ${name}(unsigned(...)${n > 1 ? ', ...' : ''})`);
      return v;
    };
    const real = (f: (...x: number[]) => number): E => {
      const c = args.map((_, i) => arg(i).c);
      if (c.some((x) => typeof x !== 'number')) throw new VhdlError(line, `${name} only works on constants here`);
      const r = f(...(c as number[]));
      return { t: REAL, v: String(r), c: r };
    };
    switch (name) {
      case 'rising_edge': case 'falling_edge': {
        const { now, prev } = this.edge(args[0]?.e ?? { k: 'num', v: 0, line }, s, line);
        const [from, to] = name === 'rising_edge' ? ['0', '1'] : ['1', '0'];
        return bool(`(${prev} === 1'b${from} && ${now} === 1'b${to})`);
      }
      case 'to_integer': case 'conv_integer': {
        const v = name === 'to_integer' ? numeric(0) : asVec(0);
        const w = width(v.t), signed = v.t.b === 's';
        if (typeof v.c === 'string' && /^[01]+$/.test(v.c) && w < 32) return int(parseInt(v.c, 2) - (signed && v.c[0] === '1' ? 2 ** w : 0));
        // numeric_std returns 0 when any bit is X
        return { t: signed || w >= 31 ? INT : { k: 'int', lo: 0, hi: 2 ** w - 1, name: 'integer' }, v: `((^${v.v}) === 1'bx ? 32'sd0 : $signed(${fit(v.v, w, 32, signed)}))` };
      }
      case 'to_unsigned': case 'to_signed': case 'conv_std_logic_vector': case 'conv_unsigned': {
        const w = size(1);
        const v = arg(0, INT);
        const base: Base = name === 'to_signed' ? 's' : name === 'conv_std_logic_vector' ? 'slv' : 'u';
        if (v.t.k === 'vec' && name.startsWith('conv')) return { t: vec(base, w), v: fit(v.v, width(v.t), w, v.t.b === 's') };
        if (v.t.k !== 'int') throw new VhdlError(line, `${name} converts an integer, not ${typeName(v.t)}`);
        if (typeof v.c === 'number') {
          const [lo, hi] = base === 's' ? [-(2 ** (w - 1)), 2 ** (w - 1) - 1] : [0, 2 ** w - 1];
          if (v.c < lo || v.c > hi) throw new VhdlError(line, `${v.c} does not fit in ${w} ${base === 's' ? 'signed ' : ''}bits (${lo} to ${hi})`);
          const bits = mod2(v.c, w).toString(2).padStart(w, '0');
          return { t: vec(base, w), v: bitsLit(bits), c: bits };
        }
        return { t: vec(base, w), v: fit(v.v, 32, w, true) };
      }
      case 'resize': case 'ext': case 'sxt': {
        const v = name === 'resize' ? numeric(0) : asVec(0);
        const w = size(1), from = width(v.t), signed = v.t.b === 's' || name === 'sxt';
        if (!signed || w >= from || name !== 'resize') return { t: vec(v.t.b, w), v: fit(v.v, from, w, signed) };
        // numeric_std keeps the sign bit when it narrows a signed value
        const sign = `1'(${v.v} >> ${from - 1})`;
        return { t: vec('s', w), v: w === 1 ? sign : `{${sign}, ${w - 1}'(${v.v})}` };
      }
      case 'shift_left': case 'shift_right': case 'rotate_left': case 'rotate_right': {
        const v = numeric(0), by = arg(1, INT);
        if (by.t.k !== 'int') throw new VhdlError(line, `the distance given to ${name} must be an integer; use to_integer(...)`);
        const r = this.shift({ shift_left: 'sll', shift_right: v.t.b === 's' ? 'sra' : 'srl', rotate_left: 'rol', rotate_right: 'ror' }[name], v, by);
        return r;
      }
      case 'to_stdlogicvector': case 'to_std_logic_vector': case 'to_stdulogicvector': case 'to_slv': case 'to_bitvector': {
        const v = asVec(0); return { ...v, t: { ...v.t, b: 'slv' } };
      }
      case 'to_bit': case 'to_stdulogic': case 'to_x01': case 'to_ux01': case 'to_01': return arg(0);
      case 'is_x': return bool(`((^${arg(0).v}) === 1'bx)`);
      case 'and_reduce': case 'or_reduce': case 'xor_reduce': {
        const v = asVec(0, 'a vector'); return { t: SL, v: `(${{ and: '&', or: '|', xor: '^' }[name.split('_')[0]]}${v.v})` };
      }
      case 'maximum': case 'minimum': {
        const a = arg(0), b = arg(1, a.t);
        if (a.t.k !== 'int' || b.t.k !== 'int') throw new VhdlError(line, `${name} is only supported for integers here`);
        if (typeof a.c === 'number' && typeof b.c === 'number') return int(name === 'maximum' ? Math.max(a.c, b.c) : Math.min(a.c, b.c));
        return { t: INT, v: `(${a.v} ${name === 'maximum' ? '>' : '<'} ${b.v} ? ${a.v} : ${b.v})` };
      }
      case 'to_string': { const x = arg(0); return x.t.k === 'sl' ? { t: STR, v: '', fmt: '%b', args: [x.v] } : this.text(x, line); }
      case 'to_hstring': case 'to_hex_string': return { t: STR, v: '', fmt: '%h', args: [asVec(0, 'a vector').v] };
      case 'now': return { t: TIME, v: '$realtime' };
      case 'log2': return real((x) => Math.log2(x));
      case 'ceil': return real(Math.ceil);
      case 'floor': return real(Math.floor);
      case 'round': return real((x) => Math.sign(x) * Math.round(Math.abs(x)));
      case 'sqrt': return real(Math.sqrt);
      case 'sin': return real(Math.sin);
      case 'cos': return real(Math.cos);
      case 'exp': return real(Math.exp);
      case 'log': return real(Math.log);
      default: void want; return null;
    }
  }

  private call(f: Extract<Obj, { k: 'func' }>, args: Assoc[], s: Scope, line: number): E {
    const { decl } = f;
    const params = decl.params.flatMap((p) => p.names.map((n) => ({ n, p })));
    const actuals = new Map<string, E>();
    args.forEach((a, i) => {
      const id = a.formal ? (a.formal.k === 'name' ? a.formal.id : '') : params[i]?.n.id;
      const par = params.find((x) => x.n.id === id);
      if (!par || !a.e) throw new VhdlError(line, `${decl.name.orig} takes ${params.length} argument${params.length === 1 ? '' : 's'}`);
      const t = this.type(par.p.type, f.scope);
      const v = this.ev(a.e, s, t);
      actuals.set(par.n.id, { ...v, v: this.coerce(v, t, line), t: (t.k === 'vec' || t.k === 'arr') && !t.rng ? v.t : t });
    });
    for (const { n, p } of params) {
      if (actuals.has(n.id)) continue;
      if (!p.init) throw new VhdlError(line, `${decl.name.orig} needs a value for ${n.orig}`);
      const t = this.type(p.type, f.scope);
      actuals.set(n.id, { ...this.ev(p.init, f.scope, t), t });
    }
    const list = params.map((x) => actuals.get(x.n.id)!);
    if (list.every((x) => x.c !== undefined)) {
      const folded = this.interpret(f, params.map((x) => x.n), list);
      if (folded) return folded;
    }
    const key = `${decl.name.id}@${decl.line}(${list.map((x) => JSON.stringify(x.t)).join()})`;
    let made = this.funcCache.get(key);
    if (!made) {
      if (this.stack.includes(key)) throw new VhdlError(line, 'recursive functions are not supported here');
      this.stack.push(key);
      made = this.emitFunction(f, params.map((x) => x.n), list);
      this.stack.pop();
      this.funcCache.set(key, made);
    }
    const v = list.length ? `${made.name}(${list.map((x) => x.v).join(', ')})` : `${made.name}(1'b0)`;
    return { t: made.ret, v };
  }

  private emitFunction(f: Extract<Obj, { k: 'func' }>, params: Id[], list: E[]): { name: string; ret: T } {
    const { decl } = f;
    const saved = { fn: this.fn, names: this.names, decls: this.decls, loops: this.loops, edges: this.edges, canWait: this.canWait };
    const name = this.unique(decl.name.orig);
    const ret = this.type(decl.ret, f.scope);
    const open = (ret.k === 'vec' || ret.k === 'arr') && !ret.rng;
    this.fn = { ret: open ? null : ret, name };
    this.names = new Set(this.names);
    this.decls = []; this.loops = []; this.edges = null; this.canWait = false;
    try {
      const s = new Scope(f.scope);
      const inputs = params.map((p, i) => {
        const v = this.unique(p.orig);
        const t = list[i].t;
        s.set(p.id, { k: 'var', t: t.k === 'int' ? t : t, v, name: p.orig, loop: true });
        return `input ${this.range(t)}${v}`;
      });
      const inits: string[] = [];
      for (const d of decl.decls) this.declaration(d, s, inits);
      const body = this.block(decl.body, s, 3);
      const t = this.fn.ret;
      if (!t) throw new VhdlError(decl.line, `${decl.name.orig} never returns a value`);
      const text = `function automatic ${this.range(t)}${name}(${inputs.join(', ') || 'input unused'});
${this.decls.map((d) => `    ${d}\n`).join('')}    begin
${inits.map((i) => `      ${i}\n`).join('')}${body}    end
  endfunction`;
      saved.names.add(name.toLowerCase());
      this.funcs.push(text);
      return { name, ret: t };
    } finally { Object.assign(this, saved); }
  }

  /** Run a function at compile time when every argument is constant. */
  private interpret(f: Extract<Obj, { k: 'func' }>, params: Id[], list: E[]): E | null {
    const saved = { fn: this.fn, decls: this.decls, funcs: this.funcs, helpers: this.helpers, names: this.names, cache: this.funcCache };
    this.fn = { ret: null, name: '' };
    this.decls = []; this.funcs = []; this.helpers = new Set(this.helpers); this.names = new Set(this.names);
    this.funcCache = new Map(this.funcCache);
    const s = new Scope(f.scope);
    params.forEach((p, i) => s.set(p.id, { k: 'var', t: list[i].t, v: '', c: list[i].c, name: p.orig }));
    const GIVE_UP = {};
    let budget = 20000;
    const known = (x: E) => { if (x.c === undefined) throw GIVE_UP; return x.c; };
    type Flow = { ret: E } | { exit: string } | { next: string } | null;
    const run = (body: Stmt[], sc: Scope): Flow => {
      for (const st of body) {
        if (--budget < 0) throw GIVE_UP;
        if (st.k === 'return') return { ret: this.ev(st.e!, sc, this.type(f.decl.ret, f.scope)) };
        if (st.k === 'var') {
          const p = this.place(st.target, sc);
          if (!p || p.obj.k !== 'var' || p.dyn.length) throw GIVE_UP;
          const o = p.obj;
          const arm = st.arms.find((a) => !a.cond || known(this.condition(a.cond, sc)));
          if (!arm) continue;
          const x = this.ev(arm.wave.e, sc, p.t);
          this.coerce(x, p.t, st.line);
          if (st.target.k === 'name') o.c = known(x);
          else {
            const old = known({ t: o.t, v: '', c: o.c }) as string, end = old.length - p.off;
            o.c = old.slice(0, end - width(p.t)) + this.toBits(p.t, known(x)) + old.slice(end);
          }
        } else if (st.k === 'if') {
          const arm = st.arms.find((a) => !a.cond || known(this.condition(a.cond, sc)));
          const flow = arm ? run(arm.body, sc) : null;
          if (flow) return flow;
        } else if (st.k === 'for' || st.k === 'while') {
          const inner = new Scope(sc);
          const r = st.k === 'for' ? this.rng(st.range, sc) : null;
          for (let i = 0; !r || i < span(r); i++) {
            if (--budget < 0) throw GIVE_UP;
            if (r && st.k === 'for') inner.set(st.v.id, { k: 'var', t: INT, v: '', c: r.dir === 'to' ? r.l + i : r.l - i, name: st.v.orig });
            if (st.k === 'while' && st.cond && !known(this.condition(st.cond, sc))) break;
            const flow = run(st.body, inner);
            if (!flow) continue;
            if ('ret' in flow) return flow;
            const label = 'exit' in flow ? flow.exit : flow.next;
            if (label && label !== st.label) return flow;
            if ('exit' in flow) break;
          }
        } else if (st.k === 'exit' || st.k === 'next') {
          if (!st.cond || known(this.condition(st.cond, sc))) return st.k === 'exit' ? { exit: st.target ?? '' } : { next: st.target ?? '' };
        } else if (st.k !== 'null') throw GIVE_UP;
      }
      return null;
    };
    try {
      for (const d of f.decl.decls) {
        if (d.k !== 'object') throw GIVE_UP;
        const t = this.type(d.type, s);
        const c = d.init ? known(this.ev(d.init, s, t)) : t.k === 'int' ? t.lo : t.k === 'bool' ? false : t.k === 'enum' ? 0 : t.k === 'real' ? undefined : this.unset(t);
        for (const n of d.names) s.set(n.id, { k: 'var', t, v: '', c, name: n.orig });
      }
      const flow = run(f.decl.body, s);
      if (!flow || !('ret' in flow) || flow.ret.c === undefined) return null;
      const t = this.type(f.decl.ret, f.scope);
      this.coerce(flow.ret, t, f.decl.line);
      return { ...flow.ret, t: (t.k === 'vec' || t.k === 'arr') && !t.rng ? flow.ret.t : t };
    } catch (e) {
      if (e === GIVE_UP || e instanceof VhdlError) return null; // fall back to a run-time call
      throw e;
    } finally {
      this.fn = saved.fn; this.decls = saved.decls; this.funcs = saved.funcs;
      this.helpers = saved.helpers; this.names = saved.names; this.funcCache = saved.cache;
    }
  }

  /* ----- declarations ----- */
  private declaration(d: Decl, s: Scope, inits: string[], prefix = '') {
    switch (d.k) {
      case 'type': {
        let t: T;
        const { def, name } = d;
        if (def.k === 'enum') {
          t = { k: 'enum', name: name.orig, lits: def.lits };
          def.lits.forEach((l, i) => {
            const old = s.own(l.id);
            if (old && old.k !== 'lit') throw new VhdlError(d.line, `"${l.orig}" is already declared`);
            if (old?.k === 'lit') old.opts.push({ t, i }); else s.set(l.id, { k: 'lit', opts: [{ t, i }] });
          });
        } else if (def.k === 'record') t = { k: 'rec', name: name.orig, fs: def.fields.map((f) => ({ id: f.id, t: this.sized(f.type, s, `the field ${f.orig}`) })) };
        else if (def.k === 'int') { const r = this.rng(def.range, s); t = { k: 'int', lo: Math.min(r.l, r.r), hi: Math.max(r.l, r.r), name: name.orig }; }
        else {
          t = def.dims.reduceRight<T>((e, dim, i) => ({
            k: 'arr', name: i ? `${name.orig} row` : name.orig, e, rng: dim ? this.rng(dim, s, 'an array bound') : null,
          }), this.sized(def.elem, s, 'an array element'));
          if (width(t) > MAX_BITS) throw new VhdlError(d.line, `this array is ${width(t)} bits; the bench allows ${MAX_BITS} (8 KB)`);
        }
        this.declare(s, name, { k: 'type', t }, d.line);
        return;
      }
      case 'subtype': this.declare(s, d.name, { k: 'type', t: this.type(d.type, s) }, d.line); return;
      case 'function': this.declare(s, d.name, { k: 'func', decl: d, scope: s }, d.line); return;
      case 'alias': this.declare(s, d.name, { k: 'alias', target: d.target, scope: s }, d.line); return;
      case 'object': break;
    }
    let t = this.type(d.type, s);
    const init = d.init && this.ev(d.init, s, t);
    const initV = init && this.coerce(init, t, d.line);
    if ((t.k === 'vec' || t.k === 'arr') && !t.rng) {
      if (d.cls !== 'constant' || !init) this.sized(d.type, s, d.names[0].orig);
      t = init!.t.k === 'vec' && t.k === 'vec' ? { ...t, rng: { l: 0, dir: 'to', r: width(init!.t) - 1 } } : init!.t;
    }
    for (const n of d.names) {
      if (d.cls === 'constant') {
        if (!init) throw new VhdlError(d.line, `the constant ${n.orig} needs a value`);
        if (init.c !== undefined) { this.declare(s, n, { k: 'const', t, v: '', c: init.c, name: n.orig }, d.line); continue; }
        if (this.shareable) throw new VhdlError(d.line, `the value of ${n.orig} cannot be worked out before the design runs`);
        const v = this.unique(prefix + n.orig);
        if (this.fn) { this.decls.push(`reg ${this.range(t)}${v};`); inits.push(`${v} = ${initV};`); }
        else this.decls.push(`reg ${this.range(t)}${v} = ${initV};`);
        this.declare(s, n, { k: 'const', t, v, c: init.c, name: n.orig }, d.line);
        continue;
      }
      if (t.k === 'real' || t.k === 'time' || t.k === 'str') throw new VhdlError(d.line, `a ${d.cls} of type ${typeName(t)} is not supported here; use a constant`);
      const v = this.unique(prefix + n.orig);
      const start = initV ?? this.initial(t);
      if (d.cls === 'signal') {
        const obj = { k: 'sig' as const, t, v, mode: '', line: d.line, name: n.orig };
        this.sigs.push({ obj, init: start, port: false });
        this.declare(s, n, obj, d.line);
      } else {
        if (this.fn) { this.decls.push(`reg ${this.range(t)}${v};`); inits.push(`${v} = ${start};`); }
        else this.decls.push(`reg ${this.range(t)}${v} = ${start};`);
        this.declare(s, n, { k: 'var', t, v, name: n.orig }, d.line);
      }
    }
  }

  /* ----- sequential statements ----- */
  private block(body: Stmt[], s: Scope, depth: number): string {
    let out = '';
    for (const st of body) this.attempt(() => { out += this.stmt(st, s, depth); });
    return out;
  }

  private assignTo(st: Extract<Stmt, { k: 'sig' | 'var' }>, s: Scope): (e: Expr, after?: Expr) => string {
    const isSig = st.k === 'sig';
    if (st.target.k === 'agg') throw new VhdlError(st.line, 'assigning to a list of names is not supported here; assign them one at a time');
    const p = this.place(st.target, s);
    const root = (e: Expr): string => (e.k === 'name' ? e.orig : e.k === 'call' ? root(e.fn) : e.k === 'slice' || e.k === 'sel' ? root(e.obj) : 'this');
    if (!p) throw new VhdlError(st.line, `"${root(st.target)}" is not a declared signal or variable`);
    const { obj } = p;
    if (obj.k === 'const') throw new VhdlError(st.line, `${obj.name} is a constant, so it cannot change`);
    if (obj.k === 'sig' && !isSig) throw new VhdlError(st.line, `${obj.name} is a signal, so assign it with <= instead of :=`);
    if (obj.k === 'var' && isSig) throw new VhdlError(st.line, `${obj.name} is a variable, so assign it with := instead of <=`);
    if (obj.k === 'var' && obj.loop) throw new VhdlError(st.line, `${obj.name} cannot be assigned here`);
    if (obj.k === 'sig') {
      if (this.fn) throw new VhdlError(st.line, 'a function cannot assign signals');
      if (obj.mode === 'in') throw new VhdlError(st.line, `${obj.name} is an input, so the design cannot drive it`);
      this.drive(obj, p, st.line, false);
    }
    const lhs = this.select(p);
    return (e, after) => {
      const x = this.ev(e, s, p.t);
      const v = this.bitsOf(p.t, this.coerce(x, p.t, e.line));
      if (after && !isSig) throw new VhdlError(after.line, 'a variable changes at once, so it cannot use "after"');
      if (isSig && this.delayed.has(p.obj.v)) return this.inertial(p, lhs, v, after ? this.delay(after, s) : 0, st.line);
      return `${lhs} ${isSig ? '<=' : '='} ${v};\n`;
    };
  }

  private stmt(st: Stmt, s: Scope, depth: number): string {
    const pad = '  '.repeat(depth);
    switch (st.k) {
      case 'null': return `${pad};\n`;
      case 'sig': case 'var': {
        const put = this.assignTo(st, s);
        let out = '';
        st.arms.forEach((a, i) => {
          const c = a.cond && this.condition(a.cond, s);
          const line = put(a.wave.e, a.wave.after);
          out += `${i ? `${pad}else ` : pad}${c ? `if (${c.v}) ` : ''}${line}`;
        });
        return out;
      }
      case 'if': {
        let out = '';
        st.arms.forEach((a, i) => {
          const c = a.cond && this.condition(a.cond, s);
          out += `${pad}${i ? 'else ' : ''}${c ? `if (${c.v}) ` : ''}begin\n${this.block(a.body, s, depth + 1)}${pad}end\n`;
        });
        return out;
      }
      case 'case': return this.caseStmt(st, s, depth);
      case 'for': case 'while': return this.loop(st, s, depth);
      case 'exit': case 'next': {
        const at = st.target ? this.loops.find((l) => l.label === st.target) : this.loops[this.loops.length - 1];
        if (!at) throw new VhdlError(st.line, `"${st.k}" must be inside a loop`);
        const c = st.cond && this.condition(st.cond, s);
        return `${pad}${c ? `if (${c.v}) ` : ''}disable ${st.k === 'exit' ? at.brk : at.nxt};\n`;
      }
      case 'return': {
        if (!this.fn || !st.e) throw new VhdlError(st.line, '"return" needs a value and must be inside a function');
        const want = this.fn.ret;
        const x = this.ev(st.e, s, want ?? undefined);
        if (!want) this.fn.ret = x.t.k === 'vec' ? { ...x.t, rng: { l: width(x.t) - 1, dir: 'downto', r: 0 } } : x.t;
        return `${pad}return ${this.coerce(x, this.fn.ret!, st.line)};\n`;
      }
      case 'wait': return this.wait(st, s, pad);
      case 'assert': return this.report(st, s, pad);
      case 'call': {
        if (['finish', 'stop'].includes(st.name.toLowerCase())) {
          if (this.fn) throw new VhdlError(st.line, `${st.name} cannot be used in a function`);
          return `${pad}begin $display("The design called ${st.name} at %0d ns.", $time); ${this.never()} end\n`;
        }
        throw new VhdlError(st.line, `"${st.name}" is not a statement here (procedures are not supported yet)`);
      }
    }
  }

  private report(st: Extract<Stmt, { k: 'assert' }>, s: Scope, pad: string): string {
    if (!['note', 'warning', 'error', 'failure'].includes(st.severity)) throw new VhdlError(st.line, `the severity must be note, warning, error or failure`);
    const m = st.msg ? this.text(this.ev(st.msg, s, STR), st.line) : this.literal(STR, 'Assertion violation.');
    const quoted = m.fmt!.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const say = `$display("${st.severity} (line ${st.line}, %0d ns): ${quoted}"${['$time', ...m.args!].map((a) => `, ${a}`).join('')});`;
    const halt = st.severity === 'failure' && !this.fn ? ` ${this.never()}` : '';
    const c = st.cond && this.condition(st.cond, s);
    return `${pad}${c ? `if (!${c.v}) ` : ''}begin ${say}${halt} end\n`;
  }

  private delay(e: Expr, s: Scope): number {
    const d = this.ev(e, s);
    if (d.t.k !== 'time' || typeof d.c !== 'number') throw new VhdlError(e.line, 'this must be a constant time, for example 10 ns');
    const steps = d.c * 100;
    if (Math.abs(steps - Math.round(steps)) > 1e-6) throw new VhdlError(e.line, 'the bench works in steps of 10 ps, so this time is too fine');
    if (steps < 0) throw new VhdlError(e.line, 'a delay cannot be negative');
    return Math.round(steps) / 100;
  }

  /**
   * An assignment to a signal that this process drives with "after". VHDL
   * delays are inertial: a new value cancels a pending different one, which
   * is how short pulses disappear. The timer decides 1 ps early (times are
   * multiples of 10 ps), so the update itself still lands with the others.
   */
  private inertial(p: Place, lhs: string, v: string, d: number, line: number): string {
    if (p.dyn.length) throw new VhdlError(line, '"after" needs a fixed target here, not a run-time index');
    if (p.t.k === 'arr' || p.t.k === 'rec') throw new VhdlError(line, `"after" is not supported for ${typeName(p.t)} here`);
    const n = width(p.t);
    if (p.t.k === 'vec' && n > 1) { // each bit has its own delay, as in VHDL
      if (n > 128) throw new VhdlError(line, '"after" is limited to 128 bits here');
      const all = this.unique(`vhdl_next_${p.obj.v}`);
      this.shared.push(`reg [${n - 1}:0] ${all};`);
      const bits = Array.from({ length: n }, (_, i) => {
        const q: Place = { ...p, t: SL, off: p.off + i };
        return this.inertial(q, this.select(q), `${all}[${i}]`, d, line);
      });
      return `begin ${all} = ${v}; ${bits.join('').trimEnd()} end\n`;
    }
    let tm = this.timers.get(lhs);
    if (!tm) {
      for (const o of this.timers.values()) {
        if (o.p.obj === p.obj && o.p.off < p.off + width(p.t) && p.off < o.p.off + width(o.p.t)) {
          throw new VhdlError(line, `${p.obj.name} is assigned both as a whole and in parts, with delays; that is not supported here`);
        }
      }
      tm = { p, id: this.unique(`vhdl_after_${p.obj.v}`) };
      this.timers.set(lhs, tm);
      const { id } = tm, w = `[${width(p.t) - 1}:0]`;
      this.shared.push(`reg ${w} ${id}_v, ${id}_n; reg ${id}_on = 1'b0; reg [31:0] ${id}_k = 0, ${id}_t = 0; realtime ${id}_due = 0;`);
      this.body.push(`  always @(${id}_t) if (${id}_on && ${id}_t == ${id}_k) begin\n    ${id}_on = 1'b0;\n    ${lhs} <= #0.001 ${id}_v;\n  end`);
    }
    const { id } = tm;
    if (!d) return `begin ${id}_on = 1'b0; ${lhs} <= ${v}; end\n`;
    return `begin ${id}_n = ${v}; if (!(${id}_on && ${id}_v === ${id}_n && ${id}_due < $realtime + ${d} + 0.0005)) begin `
      + `${id}_v = ${id}_n; ${id}_due = $realtime + ${d}; ${id}_on = 1'b1; ${id}_k = ${id}_k + 1; ${id}_t <= #${+(d - 0.001).toFixed(3)} ${id}_k; end end\n`;
  }

  /** Signals that get a delayed assignment somewhere in these statements. */
  private findDelays(body: Stmt[], s: Scope) {
    for (const x of body) {
      if (x.k === 'sig' && x.arms.some((a) => a.wave.after)) this.attempt(() => { const p = this.place(x.target, s); if (p) this.delayed.add(p.obj.v); });
      else if (x.k === 'if' || x.k === 'case') x.arms.forEach((a) => this.findDelays(a.body, s));
      else if (x.k === 'for' || x.k === 'while') this.findDelays(x.body, s);
    }
  }

  private snapshot(pad: string): string {
    return [...(this.edges ?? [])].map(([now, prev]) => `${pad}${prev} = ${now};\n`).join('');
  }

  private wait(st: Extract<Stmt, { k: 'wait' }>, s: Scope, pad: string): string {
    if (!this.canWait) throw new VhdlError(st.line, this.fn ? 'a function cannot wait' : 'a process with a sensitivity list cannot also use wait; remove one of them');
    if (st.time) {
      if (st.until || st.on) throw new VhdlError(st.line, 'waiting for a signal with a time limit is not supported here');
      const t = this.delay(st.time, s);
      // Resume together with the signal updates of that moment, as VHDL does,
      // and not before them. "wait for 0 ns" is then exactly one delta cycle.
      if (!this.wake) { this.wake = this.unique('vhdl_wake'); this.shared.push(`reg ${this.wake} = 1'b0;`); }
      return `${pad}${this.wake} <= ${t ? `#${t} ` : ''}~${this.wake};\n${pad}@(${this.wake});\n@SNAP@`;
    }
    if (!st.until && !st.on) return `${pad}${this.never()}\n`;
    const outer = this.reads;
    this.reads = new Set();
    const c = st.until && this.condition(st.until, s);
    const on = st.on ? st.on.map((e) => this.event(e, s)) : [...this.reads];
    this.reads.forEach((r) => outer.add(r));
    this.reads = outer;
    if (!on.length) throw new VhdlError(st.line, 'this waits for something that never changes');
    const ev = `@SNAP@${pad}@(${on.join(' or ')});\n`;
    return c ? `${ev}${pad}while (!${c.v}) begin\n${ev}${pad}end\n` : ev;
  }
  private event(e: Expr, s: Scope): string {
    const p = this.place(e, s);
    if (!p || p.obj.k !== 'sig') throw new VhdlError(e.line, `${e.k === 'name' ? `"${e.orig}"` : 'this'} is not a signal`);
    return this.select(p);
  }

  private loop(st: Extract<Stmt, { k: 'for' | 'while' }>, s: Scope, depth: number): string {
    const pad = '  '.repeat(depth);
    const id = ++this.seq;
    const at = { label: st.label, brk: `loop_${id}`, nxt: `pass_${id}` };
    const inner = new Scope(s);
    let head: string;
    if (st.k === 'for') {
      let r = st.range;
      if (!('l' in r)) r = this.constRange(this.rng(r, s), st.line);
      const a = this.ev(r.l, s, INT), b = this.ev(r.r, s, INT);
      if (a.t.k !== 'int' || b.t.k !== 'int') throw new VhdlError(st.line, 'loop bounds must be integers');
      const v = this.unique(st.v.orig);
      this.decls.push(`reg signed [31:0] ${v};`);
      const t: T = typeof a.c === 'number' && typeof b.c === 'number' ? { k: 'int', lo: Math.min(a.c, b.c), hi: Math.max(a.c, b.c), name: 'integer' } : INT;
      inner.set(st.v.id, { k: 'var', t, v, name: st.v.orig, loop: true });
      const up = r.dir === 'to';
      head = `for (${v} = ${a.v}; ${v} ${up ? '<=' : '>='} ${b.v}; ${v} = ${v} ${up ? '+' : '-'} 1)`;
    } else head = `while (${st.cond ? this.condition(st.cond, s).v : "1'b1"})`;
    this.loops.push(at);
    try {
      return `${pad}begin : ${at.brk}\n${pad}  ${head} begin : ${at.nxt}\n${this.block(st.body, inner, depth + 2)}${pad}  end\n${pad}end\n`;
    } finally { this.loops.pop(); }
  }

  private caseStmt(st: Extract<Stmt, { k: 'case' }>, s: Scope, depth: number): string {
    const pad = '  '.repeat(depth);
    const sel = this.ev(st.sel, s);
    if (!['sl', 'vec', 'int', 'enum', 'bool'].includes(sel.t.k)) throw new VhdlError(st.line, `case does not work on ${typeName(sel.t)}`);
    const seen = new Map<string, number>();
    let covered = 0, others = false, out = '';
    const arms = st.arms.map((arm, i) => {
      const tests: string[] = [];
      let isOthers = false;
      for (const c of arm.choices as Choice[]) {
        if ('others' in c) {
          if (i !== st.arms.length - 1) throw new VhdlError(arm.line, '"when others" must come last');
          isOthers = others = true;
          continue;
        }
        const values: E[] = [];
        if ('range' in c || (sel.t.k === 'int' && 'e' in c && c.e.k === 'attr' && c.e.attr === 'range')) {
          const range = 'range' in c ? c.range : null;
          const bound = (e: Expr) => {
            const v = this.ev(e, s, sel.t);
            if (typeof v.c !== 'number') throw new VhdlError(arm.line, 'case choices must be constants');
            return v.c;
          };
          if (!range) throw new VhdlError(arm.line, 'write this range out, for example 0 to 9');
          const [a, b] = [bound(range.l), bound(range.r)];
          const [lo, hi] = [Math.min(a, b), Math.max(a, b)];
          for (const [k] of seen) if (Number(k) >= lo && Number(k) <= hi) throw new VhdlError(arm.line, `the choice ${k} appears twice`);
          if (hi - lo < 1024) for (let n = lo; n <= hi; n++) seen.set(String(n), arm.line);
          covered += hi - lo + 1;
          tests.push(`(${sel.v} >= ${this.literal(sel.t, lo).v} && ${sel.v} <= ${this.literal(sel.t, hi).v})`);
          continue;
        }
        values.push(this.ev(c.e, s, sel.t));
        for (const v of values) {
          if (v.c === undefined) throw new VhdlError(arm.line, 'case choices must be constants');
          if (v.t.k === 'enum' && v.t !== sel.t) throw new VhdlError(arm.line, `this choice is not a value of ${typeName(sel.t)}`);
          if (sel.t.k === 'vec' && v.t.k === 'vec') {
            if (width(v.t) !== width(sel.t)) throw new VhdlError(arm.line, `this choice has ${width(v.t)} bits, but the case expression has ${width(sel.t)}`);
            if (typeof v.c === 'string' && v.c.includes('-')) throw new VhdlError(arm.line, 'in a plain case, "-" matches only a "-", never "any value"; list the values instead');
          } else if (v.t.k !== sel.t.k) this.coerce(v, sel.t, arm.line);
          const key = String(v.c);
          if (seen.has(key)) throw new VhdlError(arm.line, `the choice ${sel.t.k === 'enum' ? sel.t.lits[v.c as number].orig : key} already appears on line ${seen.get(key)}`);
          seen.set(key, arm.line);
          covered++;
          tests.push(`(${sel.v} === ${v.v})`);
        }
      }
      return { arm, tests, isOthers };
    });
    if (!others) {
      const t = sel.t;
      if (t.k === 'enum' && covered < t.lits.length) {
        const missing = t.lits.filter((_, i) => !seen.has(String(i))).map((l) => l.orig);
        throw new VhdlError(st.line, `this case does not cover ${missing.join(', ')}; add ${missing.length > 1 ? 'them' : 'it'} or "when others => null;"`);
      }
      const all = t.k === 'bool' ? 2 : t.k === 'int' ? t.hi - t.lo + 1 : t.k === 'enum' ? 0 : Infinity;
      if (covered < all) {
        throw new VhdlError(st.line, `this case needs "when others =>" at the end${t.k === 'sl' || t.k === 'vec' ? ', because std_logic also has values such as U, X and Z' : ''}`);
      }
    }
    arms.forEach(({ arm, tests, isOthers }, i) => {
      out += `${pad}${i ? 'else ' : ''}${isOthers ? '' : `if (${tests.join(' || ')}) `}begin\n${this.block(arm.body, s, depth + 1)}${pad}end\n`;
    });
    return out;
  }

  /* ----- concurrent statements ----- */
  private drive(obj: Extract<Obj, { k: 'sig' }>, p: Place, line: number, wire: boolean) {
    const list = this.drivers.get(obj) ?? [];
    const whole = p.dyn.length > 0;
    list.push({ unit: this.unit, lo: whole ? 0 : p.off, hi: whole ? width(obj.t) - 1 : p.off + width(p.t) - 1, line, wire });
    this.drivers.set(obj, list);
  }

  private process(c: Extract<Conc, { k: 'process' }>, outer: Scope, prefix: string) {
    const label = this.unique(prefix + (c.label ?? `process_line${c.line}`));
    const s = new Scope(outer);
    this.edges = new Map();
    this.reads = new Set();
    this.canWait = c.sens === null;
    this.sens = null;
    const extra: string[] = [];
    for (const d of c.decls) {
      if (d.k === 'object' && d.cls === 'signal') throw new VhdlError(d.line, 'signals are declared before "begin" of the architecture; inside a process use a variable');
      this.attempt(() => this.declaration(d, s, extra, `${label}_`));
    }
    if (Array.isArray(c.sens)) {
      this.sens = new Set();
      for (const e of c.sens) { this.event(e, s); this.sens.add((this.place(e, s)!).obj.v); }
    }
    this.delayed = new Set(); this.timers = new Map(); this.wake = '';
    this.findDelays(c.body, s);
    const body = this.block(c.body, s, 2);
    const waits = (function find(b: Stmt[]): boolean {
      return b.some((x) => x.k === 'wait' || x.k === 'call' || (x.k === 'if' && x.arms.some((a) => find(a.body)))
        || (x.k === 'case' && x.arms.some((a) => find(a.body))) || ((x.k === 'for' || x.k === 'while') && find(x.body)));
    })(c.body);
    if (c.sens === null && !waits) throw new VhdlError(c.line, 'this process has no sensitivity list and never waits, so it would run forever; write process (clk) or process (all)');
    const on = c.sens === 'all' ? [...this.reads] : c.sens ? c.sens.map((e) => this.event(e, s)) : [];
    const snap = this.snapshot('    ');
    const tail = c.sens === null ? '' : on.length ? `${snap}    @(${on.join(' or ')});\n` : `    ${this.never()}\n`;
    let first = '';
    if (snap) { // no signal has an event when the simulation starts
      const v = this.unique('vhdl_first');
      this.shared.push(`reg ${v} = 1'b1;`);
      first = `    if (${v}) begin\n${snap}    ${v} = 1'b0;\n    end\n`;
    }
    this.body.push(`  always begin : ${label}\n${first}${body.replaceAll('@SNAP@', snap)}${tail}  end`);
    this.edges = null; this.sens = null; this.canWait = false;
  }

  private assign(st: Stmt, s: Scope) {
    this.reads = new Set();
    this.edges = null;
    this.delayed = new Set(); this.timers = new Map();
    this.findDelays([st], s);
    const body = this.stmt(st, s, 2);
    const on = [...this.reads];
    this.body.push(on.length ? `  always begin\n${body}    @(${on.join(' or ')});\n  end` : `  initial begin\n${body}  end`);
  }

  private concurrent(list: Conc[], s: Scope, prefix: string) {
    for (const c of list) {
      this.unit++;
      this.attempt(() => {
        switch (c.k) {
          case 'assign': this.assign(c.stmt, s); return;
          case 'process': this.process(c, s, prefix); return;
          case 'inst': this.instance(c, s, prefix); return;
          case 'forgen': {
            const r = this.rng(c.range, s, 'a generate range');
            if (span(r) > 1024) throw new VhdlError(c.line, `this generates ${span(r)} copies; the bench allows 1024`);
            for (let i = 0; i < span(r); i++) {
              const n = r.dir === 'to' ? r.l + i : r.l - i;
              const inner = new Scope(s);
              inner.set(c.v.id, { k: 'const', t: INT, v: '', c: n, name: c.v.orig });
              this.region(c.decls, c.body, inner, `${prefix}${c.label}_${n}_`);
            }
            return;
          }
          case 'ifgen':
            for (const a of c.arms) {
              const cond = a.cond && this.condition(a.cond, s);
              if (cond && typeof cond.c !== 'boolean') throw new VhdlError(c.line, 'an if generate needs a constant condition');
              if (!cond || cond.c) { this.region(a.decls, a.body, new Scope(s), `${prefix}${c.label}_`); return; }
            }
        }
      });
    }
  }
  private region(decls: Decl[], body: Conc[], s: Scope, prefix: string) {
    for (const d of decls) this.attempt(() => this.declaration(d, s, [], prefix));
    this.concurrent(body, s, prefix);
  }

  private match(assocs: Assoc[], formals: { id: string; orig: string }[], what: string, line: number): Map<string, Assoc> {
    const out = new Map<string, Assoc>();
    let named = false;
    assocs.forEach((a, i) => {
      if (a.formal) named = true; else if (named) throw new VhdlError(a.line, `after "name => value", every ${what} must be named`);
      if (a.formal && a.formal.k !== 'name') throw new VhdlError(a.line, `connect the whole ${what} at once`);
      const f = a.formal ? formals.find((x) => x.id === (a.formal as { id: string }).id) : formals[i];
      if (!f) throw new VhdlError(a.line, a.formal ? `there is no ${what} called "${(a.formal as { orig: string }).orig}"` : `too many ${what}s`);
      if (out.has(f.id)) throw new VhdlError(a.line, `${f.orig} is connected twice`);
      out.set(f.id, a);
    });
    void line;
    return out;
  }

  private instance(c: Extract<Conc, { k: 'inst' }>, s: Scope, prefix: string) {
    const ent = this.d.file.entities.get(c.entity);
    if (!ent) throw new VhdlError(c.line, `there is no entity called "${c.entity}" in this file; add it above, or fix the name`);
    const ids = (ps: Param[]) => ps.flatMap((p) => p.names);
    const generics = new Map<string, E>();
    for (const [id, a] of this.match(c.generics, ids(ent.generics), 'generic', c.line)) {
      if (!a.e) continue;
      const p = ent.generics.find((g) => g.names.some((n) => n.id === id))!;
      const hint = (this.d.packages ?? this.d.global).get(p.type.name);
      const v = this.ev(a.e, s, hint?.k === 'type' ? hint.t : undefined);
      if (v.c === undefined) throw new VhdlError(a.line, `the generic ${id} needs a constant`);
      generics.set(id, v);
    }
    const before = this.d.errors.length;
    const m = this.d.module(c.entity, generics, c.line, this.stack.filter((x) => !x.includes('@')));
    if (this.d.errors.length > before) return; // reported inside the entity
    const conns: string[] = [];
    const given = this.match(c.ports, ids(ent.ports), 'port', c.line);
    for (const port of m.ports) {
      const a = given.get(port.formal);
      const def = ent.ports.find((p) => p.names.some((n) => n.id === port.formal))!;
      if (!a?.e) {
        if (!port.out && !def.init) throw new VhdlError(c.line, `the input ${port.formal} of ${ent.name.orig} is not connected`);
        if (port.out) conns.push(`.${port.v}()`);
        else {
          const v = this.ev(def.init!, this.d.packages!, port.t);
          conns.push(`.${port.v}(${this.coerce(v, port.t, def.line)})`);
        }
        continue;
      }
      if (!port.out) {
        const v = this.ev(a.e, s, port.t);
        conns.push(`.${port.v}(${this.bitsOf(port.t, this.coerce(v, port.t, a.line))})`);
        continue;
      }
      const p = this.place(a.e, s);
      if (!p || p.obj.k !== 'sig' || p.dyn.length) throw new VhdlError(a.line, `the output ${port.formal} must be connected to a signal`);
      if (p.obj.mode === 'in') throw new VhdlError(a.line, `${p.obj.name} is an input, so ${port.formal} cannot drive it`);
      this.coerce({ t: port.t.k === 'int' ? p.t : port.t, v: '' }, p.t, a.line);
      const net = this.unique(`vhdl_net_${prefix}${c.label}_${port.v}`);
      this.decls.push(`wire ${this.range(port.t)}${net};`);
      this.drive(p.obj, p, a.line, true);
      this.pending.push({ obj: p.obj, lhs: this.select(p), net });
      conns.push(`.${port.v}(${net})`);
    }
    this.body.push(`  ${m.name} ${this.unique(prefix + c.label!)} (${conns.join(', ')});`);
  }
  private pending: { obj: Obj; lhs: string; net: string }[] = [];

  /* ----- the whole entity ----- */
  build(name: string, generics: Param[], ports: Param[], arch: DesignFile['archs'] extends Map<string, infer A> ? A : never, given: Map<string, E>): Module {
    if (!this.d.packages) {
      const shared = this.d.packages = new Scope(this.d.global);
      this.shareable = true;
      for (const d of this.d.file.packageDecls) this.attempt(() => this.declaration(d, shared, []));
      this.shareable = false;
    }
    const s = new Scope(this.d.packages);
    const modName = this.d.unique(name);
    // Generics and ports
    for (const g of generics) {
      for (const n of g.names) {
        const t0 = this.type(g.type, s);
        const v = given.get(n.id) ?? (g.init && this.ev(g.init, s, t0));
        if (!v) throw new VhdlError(g.line, `the generic ${n.orig} needs a value; give it a default with ":= ..."`);
        this.coerce(v, t0, g.line);
        if (v.c === undefined) throw new VhdlError(g.line, `the generic ${n.orig} needs a constant`);
        this.declare(s, n, { k: 'const', t: (t0.k === 'vec' && !t0.rng) ? v.t : t0, v: '', c: v.c, name: n.orig }, g.line);
      }
    }
    const list: Port[] = [];
    for (const p of ports) {
      if (p.mode === 'inout') throw new VhdlError(p.line, 'inout ports are not supported here yet; use separate in and out ports');
      const t = this.sized(p.type, s, `the port ${p.names[0].orig}`);
      if (['real', 'time', 'str'].includes(t.k)) throw new VhdlError(p.line, `a port cannot be ${typeName(t)}`);
      const out = p.mode !== 'in';
      const init = p.init && this.coerce(this.ev(p.init, s, t), t, p.line);
      for (const n of p.names) {
        const v = this.unique(n.orig);
        const obj = { k: 'sig' as const, t, v, mode: p.mode, line: p.line, name: n.orig };
        this.declare(s, n, obj, p.line);
        list.push({ formal: n.id, v, t, out });
        if (out) this.sigs.push({ obj, init: init ?? this.initial(t), port: true });
      }
    }
    const a = new Scope(s);
    for (const d of arch.decls) this.attempt(() => this.declaration(d, a, []));
    this.concurrent(arch.body, a, '');
    this.checkDrivers();

    // A signal fed only by instances is a plain wire: ports add no delta cycle.
    const netOnly = new Set<Obj>();
    for (const [obj, ds] of this.drivers) if (ds.every((d) => d.wire)) netOnly.add(obj);
    for (const p of this.pending) {
      this.body.push(netOnly.has(p.obj) ? `  assign ${p.lhs} = ${p.net};`
        : `  always begin\n    ${p.lhs} = ${p.net};\n    @(${p.net});\n  end`);
    }
    const portText = list.map((p) => {
      const sig = this.sigs.find((x) => x.port && x.obj.v === p.v);
      return `  ${p.out ? 'output' : 'input'} ${p.out && sig && !netOnly.has(sig.obj) ? 'reg' : 'wire'} ${this.range(p.t)}${p.v}`;
    });
    const start: string[] = [];
    const sigText = this.sigs.flatMap(({ obj, init, port }) => {
      if (netOnly.has(obj)) return port ? [] : [`wire ${this.range(obj.t)}${obj.v};`];
      if (port) { start.push(`${obj.v} = ${init};`); return []; }
      return [`reg ${this.range(obj.t)}${obj.v} = ${init};`];
    });
    // Port registers get their start value before any process runs.
    const boot = start.length ? `  reg vhdl_boot = vhdl_start(1'b0);\n  function vhdl_start(input unused);\n    begin\n${start.map((x) => `      ${x}\n`).join('')}      vhdl_start = 1'b0;\n    end\n  endfunction\n` : '';
    const text = `module ${modName}${list.length ? ` (\n${portText.join(',\n')}\n)` : ''};
${[...this.shared, ...this.decls, ...sigText].map((x) => `  ${x}\n`).join('')}${boot}${this.funcs.map((f) => `\n  ${f}\n`).join('')}
${this.body.join('\n\n')}
endmodule
`;
    return { name: modName, ports: list, text };
  }

  private checkDrivers() {
    for (const [obj, ds] of this.drivers) {
      if (obj.k !== 'sig') continue;
      for (const a of ds) {
        const b = ds.find((x) => x.unit !== a.unit && x.lo <= a.hi && a.lo <= x.hi && x.line <= a.line);
        if (b) {
          this.attempt(() => { throw new VhdlError(a.line, `${obj.name} is already driven on line ${b.line}; a signal should be assigned in one process or one statement only`); });
          break;
        }
      }
    }
  }
}

/* ---------- Entry points ---------- */

/** Entities in a file that no other entity instantiates, in source order. */
export function vhdlTops(source: string): string[] {
  let f: DesignFile;
  try { f = parseVhdl(source); } catch { return []; }
  const used = new Set<string>();
  const walk = (cs: Conc[]) => cs.forEach((c) => {
    if (c.k === 'inst') used.add(c.entity);
    else if (c.k === 'forgen') walk(c.body);
    else if (c.k === 'ifgen') c.arms.forEach((a) => walk(a.body));
  });
  f.archs.forEach((a) => walk(a.body));
  return [...f.entities.values()].filter((e) => !used.has(e.name.id) && f.archs.has(e.name.id)).map((e) => e.name.orig);
}

export function translateVhdl(source: string, top?: string): VhdlResult {
  const fail = (e: VhdlError): VhdlResult => ({ ok: false, verilog: '', top: '', errors: [{ line: e.line, message: e.message }] });
  try {
    const file = parseVhdl(source);
    if (!file.entities.size) throw new VhdlError(1, 'there is no entity in this file yet');
    const names = vhdlTops(source);
    const pick = top && file.entities.has(top.toLowerCase()) ? top : names[names.length - 1] ?? [...file.entities.values()].pop()!.name.orig;
    const d = new Design(file, source);
    const m = d.module(pick.toLowerCase(), new Map(), 1, []);
    if (d.errors.length) return { ok: false, verilog: '', top: '', errors: d.errors.sort((a, b) => a.line - b.line) };
    const text = `\`timescale 1ns/1ps\n// Generated from VHDL by the Lab.\n${[...d.modules.values()].map((x) => x.text).join('\n')}`;
    return { ok: true, verilog: text, top: m.name, errors: [] };
  } catch (e) {
    if (e instanceof VhdlError) return fail(e);
    throw e;
  }
}
