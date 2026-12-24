/**
 * Type checks a sketch by the rules of C++ and turns it into JavaScript generators.
 *
 * Whole numbers keep the width they have on the chosen board, so an int on an
 * Uno wraps at 32767. Only names made here and checked numbers reach the output:
 * no text from a sketch is ever run as JavaScript.
 */
import { SketchError, preprocess } from './lex.js';
import { INT, parse, type FuncDecl, type Node, type Param, type StructDef, type Target, type Type, type VarDecl } from './parse.js';
import { FUNCTIONS, CONSTANTS, OBJECTS, type Sig } from './library.js';

export interface BoardTarget extends Target { avr: boolean; defines: Record<string, string>; constants: Record<string, number>; usPerOp: number }
export interface Compiled { code: string; warnings: { line: number; text: string }[]; interruptPins: boolean }

interface LV { get: string; set(v: string): string; ref(): string; simple: boolean }
interface Ex { t: Type; c: string; k?: number; lv?: LV; b?: string; lit?: string; konst?: boolean; fn?: Func }
interface Var { kind: 'var'; id: number; name: string; t: Type; viaRef: boolean; konst: boolean; k?: number; global: boolean }
interface Func { kind: 'fn'; id: number; d: FuncDecl; owner: StructDef | null; suspend: boolean; calls: Set<Func> }
type Sym = Var | { kind: 'enum'; v: number; t: Type } | { kind: 'field'; owner: StructDef; f: VarDecl };

const VOID: Type = { k: 'void' }, BOOL: Type = { k: 'bool' }, STR: Type = { k: 'str' };
const F32: Type = { k: 'float', bits: 32 };
const q = JSON.stringify;
const isAgg = (t: Type) => t.k === 'struct' || t.k === 'arr' || t.k === 'obj';
const isNum = (t: Type) => t.k === 'int' || t.k === 'bool' || t.k === 'float' || (t.k === 'enum' && !t.scoped);
const isInt = (t: Type) => t.k === 'int' || t.k === 'bool' || (t.k === 'enum' && !t.scoped);
const isText = (t: Type) => (t.k === 'ptr' && t.to.k === 'int' && t.to.bits === 8) || (t.k === 'arr' && t.of.k === 'int' && t.of.bits === 8);
const same = (a: Type, b: Type): boolean => a.k === b.k && (a.k === 'int' && b.k === 'int' ? a.bits === b.bits && a.signed === b.signed && !!a.char === !!b.char
  : a.k === 'float' && b.k === 'float' ? a.bits === b.bits : a.k === 'ptr' && b.k === 'ptr' ? same(a.to, b.to) || a.to.k === 'void' || b.to.k === 'void'
    : a.k === 'arr' && b.k === 'arr' ? same(a.of, b.of) : a.k === 'struct' && b.k === 'struct' ? a.def === b.def : a.k === 'enum' && b.k === 'enum' ? a.name === b.name : a.k === 'obj' && b.k === 'obj' ? a.cls === b.cls : true);

/** Edit distance, for "did you mean". */
function near(name: string, among: Iterable<string>): string | null {
  let best: string | null = null, low = Math.min(3, Math.ceil(name.length / 3) + 1);
  for (const w of among) {
    if (Math.abs(w.length - name.length) >= low) continue;
    if (w.toLowerCase() === name.toLowerCase()) return w;
    let row = Array.from({ length: w.length + 1 }, (_, i) => i);
    for (let i = 1; i <= name.length; i++) { const next = [i]; for (let j = 1; j <= w.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (name[i - 1] === w[j - 1] ? 0 : 1)); row = next; }
    if (row[w.length] < low) { low = row[w.length]; best = w; }
  }
  return best;
}

export function compile(src: string, target: BoardTarget): Compiled {
  const objects = Object.keys(OBJECTS).filter((o) => OBJECTS[o].type && o !== 'String');
  const prog = parse(preprocess(src, target.defines), { ...target, objects });
  const int = INT(target.intBits, true) as Type & { k: 'int' }, long = INT(32, true), ulong = INT(32, false), char = INT(8, target.charSigned, true), dbl: Type = { k: 'float', bits: target.doubleBits };
  const warnings: Compiled['warnings'] = [];
  const warn = (line: number, text: string) => { if (!warnings.some((w) => w.line === line && w.text === text)) warnings.push({ line, text }); };
  const fail = (line: number, msg: string): never => { throw new SketchError(msg, line); };
  let ids = 0, usesInterrupts = false;

  const scopes: Map<string, Sym>[] = [new Map()];
  const funcs = new Map<string, Func[]>();
  const structFns = new Map<StructDef, Map<string, Func[]>>();
  const heads: string[] = []; // module-level declarations
  let hoist: string[] = [], fn: Func | null = null, self: StructDef | null = null, cost = 0, loops = 0, switches = 0;
  const find = (name: string): Sym | undefined => { for (let i = scopes.length - 1; i >= 0; i--) { const s = scopes[i].get(name); if (s) return s; } return undefined; };
  const temp = () => { const v = `t${++ids}`; hoist.push(v); return v; };

  function typeText(t: Type): string {
    switch (t.k) {
      case 'int': return t.char ? 'char' : t.bits === 8 ? (t.signed ? 'signed char' : 'byte') : `${t.signed ? '' : 'unsigned '}${t.bits === target.intBits ? 'int' : t.bits === 16 ? 'short' : 'long'}`;
      case 'float': return 'float'; case 'str': return 'String'; case 'ptr': return `${typeText(t.to)}*`; case 'arr': return `${typeText(t.of)} array`;
      case 'struct': return t.def.name; case 'enum': return t.name; case 'obj': return t.cls; case 'fn': return 'function'; default: return t.k;
    }
  }

  /* ---- numbers ---- */
  const promote = (t: Type): Type => {
    if (t.k === 'float') return t;
    if (t.k === 'int' && t.bits >= target.intBits) return t;
    return int;
  };
  const common = (a: Type, b: Type): Type => {
    if (a.k === 'float' || b.k === 'float') return a.k === 'float' && b.k === 'float' ? (a.bits >= b.bits ? a : b) : a.k === 'float' ? a : b;
    const x = promote(a), y = promote(b); if (x.k !== 'int' || y.k !== 'int') return int;
    return INT(Math.max(x.bits, y.bits) as 16 | 32, x.bits === y.bits ? x.signed && y.signed : x.bits > y.bits ? x.signed : y.signed);
  };
  const wrap = (t: Type, c: string): string => {
    if (t.k !== 'int') return c;
    if (t.bits === 32) return t.signed ? `(${c}|0)` : `(${c}>>>0)`;
    const s = 32 - t.bits; return t.signed ? `(${c}<<${s}>>${s})` : `(${c}&${2 ** t.bits - 1})`;
  };
  const range = (t: Type): [number, number] => (t.k === 'int' ? (t.signed ? [-(2 ** (t.bits - 1)), 2 ** (t.bits - 1) - 1] : [0, 2 ** t.bits - 1]) : t.k === 'bool' ? [0, 1] : range(int));
  const calc = (c: string): number => new Function('R', `"use strict";return ${c}`)({ nz: (x: number) => x }) as number;
  /** Fold when everything in it is a plain number. */
  const made = (t: Type, c: string, parts: Ex[], extra: Partial<Ex> = {}): Ex => {
    if (parts.every((x) => x.k !== undefined)) { const k = calc(c); if (Number.isFinite(k)) return { t, c: k < 0 || Object.is(k, -0) ? `(${k})` : String(k), k, ...extra }; }
    return { t, c, ...extra };
  };
  const num = (k: number, t: Type): Ex => ({ t, c: k < 0 ? `(${k})` : String(k), k });
  const sizeOf = (t: Type): number => {
    switch (t.k) {
      case 'int': return t.bits / 8; case 'bool': return 1; case 'float': return t.bits / 8; case 'enum': return target.intBits / 8; case 'arr': return sizeOf(t.of) * t.n;
      case 'str': return target.avr ? 6 : 16; case 'ptr': case 'fn': return target.avr ? 2 : 4; case 'obj': return 4; case 'void': case 'auto': return 1;
      case 'struct': { let at = 0, big = 1; for (const f of t.def.fields) { const a = target.avr ? 1 : alignOf(f.t); big = Math.max(big, a); at = Math.ceil(at / a) * a + sizeOf(f.t); } return Math.max(1, Math.ceil(at / big) * big); }
    }
  };
  const alignOf = (t: Type): number => (t.k === 'arr' ? alignOf(t.of) : t.k === 'struct' ? Math.max(1, ...t.def.fields.map((f) => alignOf(f.t))) : Math.min(8, sizeOf(t)));

  /* ---- conversions ---- */
  const decay = (e: Ex): Ex => (e.t.k === 'arr' ? { t: { k: 'ptr', to: e.t.of }, c: e.lit !== undefined ? e.c : `{o:${e.c},i:0}`, lit: e.lit } : e.fn ? { t: { k: 'fn', ret: e.fn.d.ret, params: e.fn.d.params }, c: e.c } : e);
  function conv(e0: Ex, to: Type, line: number, forced = false): Ex {
    if (e0.t.k === 'void') return fail(line, 'This function gives no value back, so there is nothing to use here.');
    if (to.k === 'auto') return e0;
    const e = isAgg(to) ? e0 : decay(e0), from = e.t;
    if (isNum(to) || (to.k === 'enum' && (forced || from.k === 'enum' || isInt(from)))) {
      if (to.k === 'enum' && to.scoped && !forced && !same(from, to)) return fail(line, `This needs a value of ${to.name}.`);
      if (from.k === 'enum' && from.scoped && !forced && !same(from, to)) return fail(line, `A ${from.name} does not turn into a number by itself. Write int(...) around it.`);
      if (to.k === 'bool') {
        if (from.k === 'ptr' || from.k === 'fn') return { t: to, c: `(${e.c}?1:0)`, b: `${e.c}!==null` };
        if (!isNum(from) && from.k !== 'enum') return bad();
        return from.k === 'bool' ? e : made(to, `(${e.c}?1:0)`, [e], { b: e.c });
      }
      if (!isNum(from) && from.k !== 'enum') return bad();
      if (to.k === 'float') return from.k === 'float' ? (to.bits >= from.bits ? { ...e, t: to } : made(to, `Math.fround(${e.c})`, [e])) : to.bits === 32 && from.k === 'int' && from.bits === 32 ? made(to, `Math.fround(${e.c})`, [e]) : { ...e, t: to, lv: undefined };
      const [lo, hi] = range(to);
      if (from.k === 'float') return made(to, wrap(to.k === 'enum' ? int : to, `Math.trunc(${e.c})`), [e]);
      if (e.k !== undefined && (e.k < lo || e.k > hi)) {
        const r = made(to, wrap(to, e.c), [e]);
        if (!forced && !(to.k === 'int' && e.k < 0 && !to.signed && e.k === -1) && !(to.k === 'int' && to.bits === 8 && e.k <= 255 && e.k > 0 && to.signed)) warn(line, `${e.k} does not fit in ${an(typeText(to))}, which holds ${lo} to ${hi}. It becomes ${r.k}.`);
        return r;
      }
      const [a, b] = range(from); return a >= lo && b <= hi ? { ...e, t: to, lv: undefined } : { t: to, c: e.k !== undefined ? e.c : wrap(to.k === 'enum' ? int : to, e.c), k: e.k };
    }
    if (to.k === 'str') {
      if (from.k === 'str') return e;
      if (isText(from)) return { t: STR, c: e.lit !== undefined ? q(e.lit.split('\0')[0]) : `R.text(${e.c})` };
      return isNum(from) ? fail(line, `A number does not turn into a String by itself. Write String(...) around it.`) : bad();
    }
    if (to.k === 'ptr') {
      if (from.k === 'ptr' && (forced || same(from, to))) return { t: to, c: e.c, lit: e.lit };
      if (from.k === 'ptr' && isText(from) && isText(to)) return { t: to, c: e.c, lit: e.lit };
      if (e.k === 0) return { t: to, c: 'null' };
      if (from.k === 'str') return fail(line, 'This needs a char array. Write .c_str() after the String.');
      return bad();
    }
    if (to.k === 'fn') { if (from.k === 'fn') return e; if (e.k === 0) return { t: to, c: 'null' }; return bad(); }
    if (same(from, to)) return e;
    return bad();
    function bad(): never { return fail(line, `This needs ${an(typeText(to))}, but it was given ${an(typeText(from))}.`); }
  }
  const an = (s: string) => (/^[aeiou]/i.test(s) ? `an ${s}` : s === 'void' ? s : `a ${s}`);
  const test = (e: Ex, line: number): string => { if (e.b) return e.b; const c = conv(e, BOOL, line); return c.b ?? c.c; };
  /** A copy for passing or storing by value. */
  const copied = (e: Ex): string => (e.t.k === 'struct' ? (e.lv ? `R.copy(${e.c})` : e.c) : e.c);
  function zero(t: Type): string {
    switch (t.k) {
      case 'str': return '""'; case 'ptr': case 'fn': return 'null'; case 'arr': return isAgg(t.of) ? `Array.from({length:${t.n}},()=>${zero(t.of)})` : `new Array(${t.n}).fill(${zero(t.of)})`;
      case 'struct': return `mk${structId(t.def)}()`; case 'obj': return `R.make(${q(t.cls)})`; default: return '0';
    }
  }
  const structIds = new Map<StructDef, number>();
  const structId = (d: StructDef) => { let i = structIds.get(d); if (i === undefined) structIds.set(d, i = structIds.size); return i; };

  /** Work out array sizes, which are constant expressions. */
  function settle(t: Type, line: number, init?: Node): Type {
    if (t.k === 'ptr') return { k: 'ptr', to: settle(t.to, line) };
    if (t.k !== 'arr') return t;
    if (t.n >= 0) return t;
    let n = -1;
    if (t.size) {
      const e = expr(t.size); if (e.k === undefined || !isInt(e.t)) fail(line, 'The size of an array must be a fixed number, or a const int.');
      n = e.k!; if (n < 1) fail(line, `An array cannot have ${n} elements.`); if (n * 1 > 200_000) fail(line, `${n} elements is more memory than a board has.`);
    } else if (init?.k === 'init') n = init.items.length;
    else if (init?.k === 'str') n = init.v.length + 1;
    else fail(line, 'This array needs a size, or a list of values to count.');
    return { k: 'arr', of: settle(t.of, line), n };
  }

  /* ---- variables ---- */
  const nameOf = (v: Var) => `v${v.id}`;
  function declare(name: string, t: Type, line: number, opts: Partial<Var> = {}): Var {
    const top = scopes[scopes.length - 1], old = top.get(name);
    if (old) fail(line, `The name ${name} is already used in this block.`);
    const v: Var = { kind: 'var', id: ++ids, name, t, viaRef: false, konst: false, global: scopes.length === 1, ...opts };
    top.set(name, v); return v;
  }
  function useVar(v: Var): Ex {
    if (v.k !== undefined) return { ...num(v.k, v.t), konst: true, lv: { get: String(v.k), set: () => '0', ref: () => `{o:[${v.k}],i:0}`, simple: true } };
    const n = nameOf(v);
    if (isAgg(v.t)) return { t: v.t, c: n, konst: v.konst, lv: { get: n, set: (x) => `R.assign(${n},${x})`, ref: () => (v.t.k === 'arr' ? `{o:${n},i:0}` : `{o:[${n}],i:0}`), simple: true } };
    if (v.viaRef) return { t: v.t, c: `${n}.o[${n}.i]`, konst: v.konst, lv: { get: `${n}.o[${n}.i]`, set: (x) => `(${n}.o[${n}.i]=${x})`, ref: () => n, simple: true } };
    const get = `\u0001v${v.id}\u0002`;
    return { t: v.t, c: get, konst: v.konst, lv: { get, set: (x) => `(${get}=${x})`, ref: () => { boxed.add(v.id); return `{o:${n},i:0}`; }, simple: true } };
  }
  const boxed = new Set<number>();
  const elem = (t: Type, o: string, i: string, simple: boolean, konst = false): Ex => {
    if (isAgg(t)) { const get = `${o}[${i}]`; return { t, c: get, konst, lv: { get, set: (x) => `R.assign(${get},${x})`, ref: () => (t.k === 'arr' ? `{o:${get},i:0}` : `{o:${o},i:${i}}`), simple } }; }
    const get = `${o}[${i}]`; return { t, c: get, konst, lv: { get, set: (x) => `(${get}=${x})`, ref: () => `{o:${o},i:${i}}`, simple } };
  };
  const label = (n: Node): string => (n.k === 'id' ? n.name : n.k === 'mem' ? n.name : n.k === 'idx' ? label(n.e) : n.k === 'paren' ? label(n.e) : 'the array');
  const plain = (c: string) => /^(\d+|[a-z]\d+|\u0001v\d+\u0002)$/.test(c);

  /* ---- expressions ---- */
  function lvalue(e: Ex, line: number, what = 'change'): LV {
    if (!e.lv) return fail(line, `This is a value, not a variable, so you cannot ${what} it.`);
    if (e.konst) return fail(line, 'This was declared const, so it cannot be changed.');
    return e.lv;
  }
  function arith(op: string, a0: Ex, b0: Ex, line: number): Ex {
    const a = decay(a0), b = decay(b0); cost++;
    if (a.t.k === 'str' || b.t.k === 'str') {
      if (op !== '+') return fail(line, `Strings cannot be used with ${op}.`);
      return { t: STR, c: `(${asText(a, line)}+${asText(b, line)})` };
    }
    if (a.t.k === 'ptr' || b.t.k === 'ptr') {
      if (op === '-' && a.t.k === 'ptr' && b.t.k === 'ptr') return { t: int, c: `(${a.c}.i-${b.c}.i)` };
      if (a.t.k === 'ptr' && isInt(b.t) && (op === '+' || op === '-')) { if (a.lit !== undefined && !(b.k !== undefined)) warn(line, 'This moves along the text instead of joining to it. To join, write String("...") + value.'); return { t: a.t, c: `R.step(${a.c},${op === '-' ? '-' : ''}(${b.c}),${line})` }; }
      if (b.t.k === 'ptr' && isInt(a.t) && op === '+') return { t: b.t, c: `R.step(${b.c},${a.c},${line})` };
      if (isText(a.t) && isText(b.t) && op === '+') return fail(line, 'Two pieces of "text" cannot be joined with +. Write String("...") + "...".');
      return fail(line, `${typeText(a.t)} and ${typeText(b.t)} cannot be used with ${op}.`);
    }
    if (!isNum(a.t) || !isNum(b.t)) return fail(line, `${typeText(a.t)} and ${typeText(b.t)} cannot be used with ${op}.`);
    if (op === '<<' || op === '>>') {
      const t = promote(a.t); if (t.k === 'float' || b.t.k === 'float') return fail(line, `${op} works only on whole numbers.`);
      if (b.k !== undefined && t.k === 'int' && (b.k < 0 || b.k >= t.bits)) { warn(line, `Shifting by ${b.k} moves every bit out of a ${t.bits}-bit number.${t.bits === 16 ? ' Write 1L or 1UL for a 32-bit one.' : ''}`); if (a.k !== undefined && b.k > 31) return num(0, t); }
      const x = conv(a, t, line), un = t.k === 'int' && t.bits === 32 && !t.signed;
      return made(t, wrap(t, op === '<<' ? `(${x.c}<<${b.c})` : `(${x.c}${un ? '>>>' : '>>'}${b.c})`), [x, b]);
    }
    const t = common(a.t, b.t), x = conv(a, t, line, true), y = conv(b, t, line, true);
    if (t.k === 'float') {
      if ('%&|^'.includes(op)) return fail(line, op === '%' ? '% works only on whole numbers. Use fmod(a, b) for decimals.' : `${op} works only on whole numbers.`);
      const c = `(${x.c}${op}${y.c})`; return made(t, t.bits === 32 ? `Math.fround${c}` : c, [x, y]);
    }
    if ((op === '/' || op === '%') && y.k === 0) return fail(line, 'This divides by zero.');
    const both = [x, y];
    if ('&|^'.includes(op)) return made(t, wrap(t, `(${x.c}${op}${y.c})`), both);
    if (op === '/') { if (a.k !== undefined && b.k !== undefined && a.k % b.k !== 0 && Math.abs(a.k) < Math.abs(b.k) && a.k !== 0) warn(line, `${a.k} / ${b.k} is 0 in whole numbers. Write ${a.k}.0 / ${b.k} for the decimal answer.`); return made(t, wrap(t, `(${x.c}/${y.k !== undefined ? y.c : `R.nz(${y.c},${line})`})`), both); }
    if (op === '%') return made(t, wrap(t, `(${x.c}%${y.k !== undefined ? y.c : `R.nz(${y.c},${line})`})`), both);
    const r = made(t, wrap(t, op === '*' && t.k === 'int' && t.bits === 32 ? `Math.imul(${x.c},${y.c})` : `(${x.c}${op}${y.c})`), both);
    if (r.k !== undefined && t.k === 'int' && t.signed) {
      const real = op === '*' ? x.k! * y.k! : op === '+' ? x.k! + y.k! : x.k! - y.k!;
      if (real !== r.k) warn(line, `${x.k} ${op} ${y.k} is ${real}, which is too big for a ${t.bits}-bit int, so it becomes ${r.k}.${t.bits === 16 ? ` Write ${x.k}L ${op} ${y.k}.` : ''}`);
    }
    return r;
  }
  function asText(e: Ex, line: number): string {
    const t = e.t;
    if (t.k === 'str') return e.c;
    if (isText(t)) return conv(e, STR, line).c;
    if (t.k === 'int' && t.char) return `R.chr(${e.c})`;
    if (t.k === 'float') return `R.dec(${e.c},2)`;
    if (isNum(t)) return `String(${e.c})`;
    return fail(line, `${an(typeText(t))} cannot be joined to a String.`);
  }
  function compare(op: string, a0: Ex, b0: Ex, line: number): Ex {
    const a = decay(a0), b = decay(b0); cost++;
    const js = op === '==' ? '===' : op === '!=' ? '!==' : op, out = (c: string, parts: Ex[] = []): Ex => (parts.length ? made(BOOL, `(${c}?1:0)`, parts, { b: `(${c})` }) : { t: BOOL, c: `(${c}?1:0)`, b: `(${c})` });
    if (a.t.k === 'str' || b.t.k === 'str') return out(`${conv(a, STR, line).c}${js}${conv(b, STR, line).c}`);
    if (a.t.k === 'fn' || b.t.k === 'fn') return out(`${a.k === 0 ? 'null' : a.c}${js}${b.k === 0 ? 'null' : b.c}`);
    if (a.t.k === 'ptr' || b.t.k === 'ptr') {
      if (a.t.k === 'ptr' && b.t.k === 'ptr' && isText(a.t) && isText(b.t) && b.c !== 'null' && a.c !== 'null') warn(line, `${op} compares where the two texts are stored, not what they say. Use strcmp(a, b) == 0.`);
      const t = a.t.k === 'ptr' ? a.t : b.t; return out(`R.cmp(${conv(a, t, line, true).c},${conv(b, t, line, true).c})${js}0`);
    }
    if (a.t.k === 'enum' && b.t.k === 'enum' && a.t.name === b.t.name) return out(`${a.c}${js}${b.c}`, [a, b]);
    if (!isNum(a.t) || !isNum(b.t)) return fail(line, `${typeText(a.t)} and ${typeText(b.t)} cannot be compared.`);
    const t = common(a.t, b.t); return out(`${conv(a, t, line, true).c}${js}${conv(b, t, line, true).c}`, [a, b]);
  }
  function text(v: string): Ex { const t: Type = { k: 'arr', of: char, n: v.length + 1 }; return { t, c: `R.lit(${q(v)})`, lit: v }; }
  function deref(e0: Ex, line: number): Ex {
    const e = decay(e0); if (e.t.k !== 'ptr') return fail(line, `* needs a pointer, but this is ${an(typeText(e.t))}.`);
    if (e.t.to.k === 'void') return fail(line, 'A void* has to be cast to a real type before it is used.');
    const p = plain(e.c) ? e.c : temp(), first = p === e.c ? p : `(${p}=${e.c})`;
    return elem(e.t.to, `R.at_(${first},${line}).o`, `${p}.i`, false);
  }
  function structOf(e: Ex, arrow: boolean, line: number): Ex { return arrow ? deref(e, line) : e.t.k === 'ptr' ? fail(line, 'This is a pointer. Use -> instead of the dot.') : e; }
  const fresh = () => `(R.stale&&(yield* R.wait()),`;
  function suspends() { if (fn) fn.suspend = true; }

  /** Pick the function that fits the values best. */
  function choose(list: Func[], args: Ex[], line: number, name: string): Func {
    const fits = list.filter((f) => args.length <= f.d.params.length && f.d.params.slice(args.length).every((p) => p.def));
    if (!fits.length) {
      const n = list[0].d.params.length; return fail(line, list.length > 1 ? `No version of ${name} takes ${args.length} value${args.length === 1 ? '' : 's'}.` : `${name} takes ${n} value${n === 1 ? '' : 's'}, but got ${args.length}.`);
    }
    const score = (f: Func) => args.reduce((s, a, i) => {
      const to = f.d.params[i].t, from = decay(a).t;
      if (same(from, to)) return s; if (isNum(from) && isNum(to)) return s + (same(promote(from), to) ? 1 : (from.k === 'float') === (to.k === 'float') ? 2 : 3);
      if (to.k === 'str' && isText(from)) return s + 4; return s + 100;
    }, 0);
    return fits.map((f) => ({ f, s: score(f) })).sort((x, y) => x.s - y.s)[0].f;
  }
  function passed(p: Param, e: Ex, line: number): string {
    if (p.ref && isAgg(p.t)) { if (!same(e.t, p.t)) conv(e, p.t, line); return e.c; }
    if (p.ref && !p.konst) {
      if (!same(e.t, p.t)) return fail(line, `${p.name || 'This'} is changed by the function, so it needs a variable of type ${typeText(p.t)}, not ${an(typeText(e.t))}.`);
      return lvalue(e, line, 'pass').ref();
    }
    if (p.t.k === 'obj') return e.c;
    return copied(conv(e, p.t, line));
  }
  function invoke(f: Func, args: Ex[], line: number, me?: string): Ex {
    cost += 3; fn?.calls.add(f);
    const list = f.d.params.map((p, i) => passed(p, args[i] ?? atTop(() => expr(p.def!)), line)); if (me !== undefined) list.unshift(me);
    const c = `\u0001y${f.id}\u0002f${f.id}(${list.join(',')}))`; return { t: f.d.ret, c };
  }
  /** Default values are worked out as if written at the top of the sketch. */
  function atTop<T>(run: () => T): T { const inner = scopes.splice(1); try { return run(); } finally { scopes.push(...inner); } }

  function library(sig: Sig, args: Ex[], line: number, name: string, obj?: string): Ex {
    cost += 2;
    if (sig.custom) return sig.custom(args.map(decay), kit, line, args);
    const want = sig.args ?? [], min = want.filter((w) => !w.endsWith('?')).length;
    if (args.length < min || args.length > want.length) return fail(line, `${name} takes ${min === want.length ? min : `${min} to ${want.length}`} value${want.length === 1 ? '' : 's'}, but got ${args.length}.`);
    const list = args.map((a, i) => conv(a, sigType(want[i].replace('?', '')), line, false).c);
    if (sig.line) list.push(...Array.from({ length: want.length - list.length }, () => 'undefined'), String(line));
    const call = obj ? `${obj}.${sig.js ?? name}(${list.join(',')})` : `R.${sig.js ?? name}(${list.join(',')})`;
    if (sig.waits) suspends();
    if (sig.fresh) suspends();
    return { t: sigType(sig.ret), c: sig.fresh ? `${fresh()}${call})` : sig.waits ? `(yield* ${call})` : call };
  }
  function sigType(s: string): Type {
    switch (s) {
      case 'void': return VOID; case 'bool': return BOOL; case 'int': return int; case 'uint': return INT(target.intBits, false); case 'long': return long; case 'ulong': return ulong; case 'byte': return INT(8, false); case 'char': return char;
      case 'float': return F32; case 'double': return dbl; case 'String': return STR; case 'text': case 'buf': return { k: 'ptr', to: char }; default: throw new Error(s);
    }
  }
  const kit: Kit = { int, long, ulong, char, dbl, num, conv, arith, compare, common, promote, made, asText, isNum, isInt, isText, sizeOf, warn, fail, lvalue, deref, temp, plain, copied, typeText, avr: target.avr, suspends, wrap,
    update: (e: Ex, line: number, f: (x: Ex) => Ex) => through(lvalue(e, line), (g) => conv(f({ t: e.t, c: g }), e.t, line, true).c),
    interrupts: (f: Ex, line: number) => { usesInterrupts = true; if (f.t.k !== 'fn') fail(line, 'The second value must be the name of a function, without brackets.'); return f.c; } };

  function call(n: Node): Ex {
    const { f, line } = n;
    if (f.k === 'mem') return method(n);
    if (f.k === 'id') {
      const local = find(f.name);
      if (!local) {
        const args = n.args.map((a: Node) => expr(a));
        if (self) { const m = structFns.get(self)!.get(f.name); if (m && f.name !== self.name) return invoke(choose(m, args, line, f.name), args, line, 'self'); }
        const own = funcs.get(f.name); if (own) return invoke(choose(own, args, line, f.name), args, line);
        const lib = Object.hasOwn(FUNCTIONS, f.name) ? FUNCTIONS[f.name] : undefined;
        if (lib && !(lib.only && !lib.only(target.avr))) return library(lib, args, line, f.name);
        if (lib) return fail(line, `${f.name} does not exist on this board.`);
        return unknown(f.name, line, true);
      }
    }
    return byPointer(expr(f), n);
  }
  /** Call through a function pointer. */
  function byPointer(e: Ex, n: Node): Ex {
    const { f, line } = n; if (e.t.k !== 'fn') return fail(line, `${label(f)} is ${an(typeText(e.t))}, not a function, so it cannot be called.`);
    const ps = e.t.params, args: Ex[] = n.args.map((a: Node) => expr(a)); if (args.length !== ps.length) return fail(line, `This function takes ${ps.length} value${ps.length === 1 ? '' : 's'}, but got ${args.length}.`);
    suspends(); return { t: e.t.ret, c: `(yield* R.fn(${e.c},${line})(${args.map((a, i) => passed(ps[i], a, line)).join(',')}))` };
  }
  function method(n: Node): Ex {
    const { line } = n, { name, arrow } = n.f;
    if (n.f.e.k === 'id' && !find(n.f.e.name) && Object.hasOwn(OBJECTS, n.f.e.name) && !OBJECTS[n.f.e.name].type) {
      const o = OBJECTS[n.f.e.name], m = Object.hasOwn(o.methods, name) ? o.methods[name] : undefined;
      if (!m) { const alike = near(name, Object.keys(o.methods)); return fail(line, `${n.f.e.name} has no ${name}().${alike ? ` Did you mean ${alike}?` : ''}`); }
      return library(m, n.args.map((a: Node) => expr(a)), line, `${n.f.e.name}.${name}`.split('.').pop()!, `R.${n.f.e.name}`);
    }
    const e = structOf(expr(n.f.e), arrow, line), args: Ex[] = n.args.map((a: Node) => expr(a));
    if (e.t.k === 'struct') {
      const list = structFns.get(e.t.def)!.get(name);
      if (!list && e.t.def.fields.some((x) => x.name === name && x.t.k === 'fn')) return byPointer(expr(n.f), n);
      if (list) return invoke(choose(list, args, line, name), args, line, e.c);
      const alike = near(name, structFns.get(e.t.def)!.keys()); return fail(line, `${e.t.def.name} has no function ${name}.${alike ? ` Did you mean ${alike}?` : ''}`);
    }
    if (e.t.k === 'obj' || e.t.k === 'str') {
      const cls = e.t.k === 'str' ? 'String' : e.t.cls, all = OBJECTS[cls].methods, m = Object.hasOwn(all, name) ? all[name] : undefined;
      if (!m) { const alike = near(name, Object.keys(all)); return fail(line, `${cls} has no ${name}().${alike ? ` Did you mean ${alike}?` : ''}`); }
      if (cls !== 'String') return library(m, args, line, name, e.c);
      const list = (m.args ?? []).slice(0, args.length).map((w, i) => (w.startsWith('any') ? asText(decay(args[i]), line) : conv(args[i], sigType(w.replace('?', '')), line).c));
      const min = (m.args ?? []).filter((w) => !w.endsWith('?')).length; if (args.length < min || args.length > (m.args ?? []).length) return fail(line, `${name} takes ${min} value${min === 1 ? '' : 's'}, but got ${args.length}.`);
      cost += 4; const go = (s: string) => `R.str.${name}(${[s, ...list].join(',')})`;
      if (!m.changes) return { t: sigType(m.ret), c: go(e.c) };
      const lv = lvalue(e, line), set = through(lv, (g) => go(g)); return { t: sigType(m.ret), c: m.ret === 'bool' ? `(${set},1)` : set };
    }
    return fail(line, `${label(n.f.e)} is ${an(typeText(e.t))}, which has no functions.`);
  }
  /** Read, change and store a place once, however complex its address is. */
  function through(lv: LV, change: (get: string) => string, after = false): string {
    if (lv.simple) { if (!after) return lv.set(change(lv.get)); const t = temp(); return `(${t}=${lv.get},${lv.set(change(t))},${t})`; }
    const p = temp(), get = `${p}.o[${p}.i]`;
    if (!after) return `(${p}=${lv.ref()},${get}=${change(get)})`;
    const t = temp(); return `(${p}=${lv.ref()},${t}=${get},${get}=${change(t)},${t})`;
  }
  function unknown(name: string, line: number, called = false): never {
    const pool = [...scopes.flatMap((s) => [...s.keys()]), ...funcs.keys(), ...Object.keys(FUNCTIONS), ...Object.keys(CONSTANTS), ...Object.keys(OBJECTS), ...Object.keys(target.constants), ...(self ? self.fields.map((f) => f.name) : [])];
    const alike = near(name, pool), lib: Record<string, string> = { Wire: 'I2C (Wire)', SPI: 'SPI', LiquidCrystal: 'The LiquidCrystal library', Serial1: 'A second serial port', Serial2: 'A second serial port', WebServer: 'The web server library', Keyboard: 'The Keyboard library' };
    if (lib[name]) fail(line, `${lib[name]} is not available on this bench.`);
    return fail(line, `${name} is not defined.${alike && alike !== name ? ` Did you mean ${alike}?` : called ? '' : ` Declare it first, for example int ${name} = 0;`}`);
  }

  function expr(n: Node): Ex {
    const { line } = n;
    switch (n.k) {
      case 'num': return made(n.t, n.t.k === 'float' && n.t.bits === 32 ? `Math.fround(${n.v})` : String(n.v), []);
      case 'chr': return num(target.charSigned ? (n.v << 24) >> 24 : n.v, char);
      case 'bool': return num(n.v, BOOL);
      case 'null': return { t: { k: 'ptr', to: VOID }, c: 'null' };
      case 'str': return text(n.v);
      case 'paren': { const e = expr(n.e); return e; }
      case 'this': return self ? { t: { k: 'ptr', to: { k: 'struct', def: self } }, c: '{o:[self],i:0}' } : fail(line, 'this only means something inside a class.');
      case 'init': return fail(line, 'A list in { } can only be used to fill a new variable.');
      case 'id': return name(n);
      case 'sizeof': { if (n.t) return num(sizeOf(settle(n.t, line)), INT(target.intBits, false)); const h = hoist.length, c = cost, e = expr(n.e); hoist.length = h; cost = c; return num(e.t.k === 'arr' && e.lit !== undefined ? e.lit.length + 1 : sizeOf(e.t), INT(target.intBits, false)); }
      case 'cast': return cast(settle(n.t, line), n.e.k === 'init' ? n.e : expr(n.e), line);
      case 'ctor': return construct(n);
      case 'call': return call(n);
      case 'idx': {
        const e = expr(n.e), i = expr(n.i); cost++;
        if (!isInt(decay(i).t)) return fail(line, `The number in [ ] must be a whole number, not ${an(typeText(i.t))}.`);
        if (e.t.k === 'str') { const at = i.c; return { t: char, c: `R.str.charAt(${e.c},${at})`, lv: e.lv ? { get: `R.str.charAt(${e.c},${at})`, set: (v) => through(e.lv!, (g) => `R.str.setCharAt(${g},${at},${v})`), ref: () => fail(line, 'One letter of a String cannot be passed this way. Copy it to a char first.'), simple: true } : undefined }; }
        if (e.t.k === 'arr' && e.lit === undefined) {
          if (i.k !== undefined && (i.k < 0 || i.k >= e.t.n)) return fail(line, `${label(n.e)} has ${e.t.n} elements, numbered 0 to ${e.t.n - 1}, so ${label(n.e)}[${i.k}] does not exist.`);
          const t = plain(e.c) ? '' : temp();
          return elem(e.t.of, t ? `(${t}=${e.c})` : e.c, i.k !== undefined ? i.c : `R.in(${t || e.c},${i.c},${q(label(n.e))},${line})`, !t && i.k !== undefined, e.konst);
        }
        const p = decay(e); if (p.t.k !== 'ptr') return fail(line, `${label(n.e)} is ${an(typeText(e.t))}, not an array, so it has no [ ].`);
        return deref({ t: p.t, c: `R.step(${p.c},${i.c},${line})` }, line);
      }
      case 'mem': {
        if (n.e.k === 'id' && !find(n.e.name) && Object.hasOwn(OBJECTS, n.e.name)) return fail(line, `${n.e.name}.${n.name} is a function, so it needs brackets: ${n.e.name}.${n.name}().`);
        const e = structOf(expr(n.e), n.arrow, line); if (e.t.k !== 'struct') return fail(line, e.t.k === 'str' || e.t.k === 'obj' ? `${n.name} is a function, so it needs brackets: ${n.name}().` : `${label(n.e)} is ${an(typeText(e.t))}, so it has no .${n.name}.`);
        const f = e.t.def.fields.find((x) => x.name === n.name);
        if (!f) { if (structFns.get(e.t.def)!.has(n.name)) return fail(line, `${n.name} is a function, so it needs brackets: ${n.name}().`); const alike = near(n.name, e.t.def.fields.map((x) => x.name)); return fail(line, `${e.t.def.name} has no field ${n.name}.${alike ? ` Did you mean ${alike}?` : ''}`); }
        return elem(f.t, e.c, q(`$${f.name}`), plain(e.c) || e.c === 'self', e.konst || f.konst);
      }
      case 'un': return unary(n);
      case 'post': { const e = expr(n.e), lv = lvalue(e, line); cost++; return { t: e.t, c: through(lv, (g) => arithSet(n.op[0], { t: e.t, c: g }, num(1, int), e.t, line), true) }; }
      case 'cond': {
        const c = test(expr(n.c), line), a = decay(expr(n.a)), b = decay(expr(n.b)); cost++;
        if (a.t.k === 'void' && b.t.k === 'void') return { t: VOID, c: `(${c}?${a.c}:${b.c})` };
        const t = a.t.k === 'str' || b.t.k === 'str' ? STR : isNum(a.t) && isNum(b.t) ? (same(a.t, b.t) ? a.t : common(a.t, b.t)) : a.c === 'null' ? b.t : a.t;
        return { t, c: `(${c}?${conv(a, t, line).c}:${conv(b, t, line).c})` };
      }
      case 'bin': {
        const { op } = n;
        if (op === ',') { const a = expr(n.a), b = expr(n.b); return { ...b, c: `(${a.c},${b.c})`, k: undefined, lv: undefined, b: undefined }; }
        if (op === '&&' || op === '||') { const a = expr(n.a), b = expr(n.b); cost++; const c = `(${test(a, line)}${op}${test(b, line)})`; return made(BOOL, `(${c}?1:0)`, [a, b], { b: c }); }
        if (['==', '!=', '<', '>', '<=', '>='].includes(op)) { if (n.a.k === 'bin' && ['<', '>', '<=', '>='].includes(n.a.op) && op !== '==' && op !== '!=') warn(line, `a ${n.a.op} b ${op} c does not test a range. Write a ${n.a.op} b && b ${op} c.`); return compare(op, expr(n.a), expr(n.b), line); }
        return arith(op, expr(n.a), expr(n.b), line);
      }
      case 'asg': {
        const a = expr(n.a); cost++;
        if (n.op === '=') {
          if (n.b.k === 'init') { const lv0 = lvalue(a, line); return { t: a.t, c: lv0.set(fill(a.t, n.b, line)), lv: a.lv }; }
          const b = expr(n.b), lv = lvalue(a, line);
          if (a.t.k === 'arr') return fail(line, isText(a.t) ? 'A char array cannot be given new text with =. Use strcpy, or a String.' : 'A whole array cannot be copied with =. Copy it element by element.');
          const c = conv(b, a.t, line); return { t: a.t, c: lv.set(a.t.k === 'struct' ? c.c : c.c), ...(a.t.k === 'struct' ? { lv: a.lv } : {}) };
        }
        let b = expr(n.b), first = ''; const lv = lvalue(a, line);
        // The right side comes first, which matters when it changes the left side.
        if (!isAgg(b.t) && /\u0001y|yield|[^=!<>]=[^=]/.test(b.c)) { const t = temp(); first = `${t}=${b.c},`; b = { t: b.t, c: t }; }
        const c = through(lv, (g) => arithSet(n.op.slice(0, -1), { t: a.t, c: g }, b, a.t, line)); return { t: a.t, c: first ? `(${first}${c})` : c };
      }
    }
    throw new Error(n.k);
  }
  const arithSet = (op: string, a: Ex, b: Ex, t: Type, line: number) => {
    if (t.k === 'bool' && b.k === 1 && op === '-') return fail(line, 'A bool cannot count down.');
    return conv(arith(op, a, b, line), t, line, true).c;
  };
  function name(n: Node): Ex {
    const s = find(n.name);
    if (s?.kind === 'var') return useVar(s);
    if (s?.kind === 'enum') return num(s.v, s.t);
    if (s?.kind === 'field') return elem(s.f.t, 'self', q(`$${s.f.name}`), true, s.f.konst);
    const f = funcs.get(n.name); if (f) { f[0].suspend = true; return { t: { k: 'fn', ret: f[0].d.ret, params: f[0].d.params }, c: `f${f[0].id}`, fn: f[0] }; }
    if (Object.hasOwn(target.constants, n.name)) return num(target.constants[n.name], INT(target.avr ? 8 : 32, target.avr ? false : true));
    if (target.avr && /^(PORT|DDR|PIN)[BCD]$/.test(n.name)) { const r = q(n.name), get = `R.port(${r})`; return { t: INT(8, false), c: get, lv: { get, set: (v) => `R.setPort(${r},${v})`, ref: () => fail(n.line, `${n.name} cannot be passed this way.`), simple: true } }; }
    if (/^B[01]{1,8}$/.test(n.name)) return num(parseInt(n.name.slice(1), 2), int);
    if (Object.hasOwn(CONSTANTS, n.name)) { const c = CONSTANTS[n.name]; return num(c, Number.isInteger(c) ? int : dbl); }
    if (Object.hasOwn(OBJECTS, n.name) && n.name === 'Serial') return { t: BOOL, c: '1' }; // while (!Serial)
    if (Object.hasOwn(FUNCTIONS, n.name)) return fail(n.line, `${n.name} is a function, so it needs brackets: ${n.name}().`);
    return unknown(n.name, n.line);
  }
  function unary(n: Node): Ex {
    const { op, line } = n;
    if (op === '&') {
      const e = expr(n.e); if (e.fn) return decay(e); if (!e.lv) return fail(line, '& needs a variable.');
      return { t: { k: 'ptr', to: e.t }, c: e.t.k === 'arr' ? `{o:[${e.c}],i:0}` : e.lv.ref() };
    }
    const e = expr(n.e); cost++;
    if (op === '*') return deref(e, line);
    if (op === '++' || op === '--') { const lv = lvalue(e, line); return { t: e.t, c: through(lv, (g) => arithSet(op[0], { t: e.t, c: g }, num(1, int), e.t, line)) }; }
    if (op === '!') { const c = test(e, line); return made(BOOL, `(${c}?0:1)`, e.k !== undefined ? [e] : [{ t: BOOL, c: '' }], { b: `!(${c})` }); }
    if (!isNum(e.t)) return fail(line, `${op} cannot be used on ${an(typeText(e.t))}.`);
    const t = promote(e.t), x = conv(e, t, line);
    if (op === '+') return { ...x, lv: undefined };
    if (op === '~') { if (t.k === 'float') return fail(line, '~ works only on whole numbers.'); return made(t, wrap(t, `(~${x.c})`), [x]); }
    return made(t, t.k === 'float' ? `(-${x.c})` : wrap(t, `(-${x.c})`), [x]);
  }
  function cast(t: Type, e: Ex | Node, line: number): Ex {
    if ('line' in e) return { t, c: fill(t, e as Node, line) };
    if (t.k === 'void') return { t, c: e.c };
    if (t.k === 'str') return { t, c: asText(decay(e), line) };
    if (t.k === 'ptr' && isInt(e.t) && e.k !== 0) return fail(line, 'A number cannot be used as a memory address here.');
    const c = conv(e, t, line, true); return { ...c, t, lv: undefined };
  }
  function construct(n: Node): Ex {
    const { line } = n, t = settle(n.t, line);
    if (n.list) return { t, c: fill(t, n.list, line) };
    const args: Ex[] = n.args.map((a: Node) => expr(a));
    if (t.k === 'struct') return { t, c: built(t.def, args, line) };
    if (t.k === 'obj') return { t, c: zero(t) };
    if (t.k === 'str') return library(OBJECTS.String.methods.String, args, line, 'String');
    if (!args.length) return num(0, t);
    if (args.length > 1) return fail(line, `${typeText(t)}(...) takes one value.`);
    return cast(t, args[0], line);
  }
  /** A new struct, with its constructor run if it has one. */
  function built(def: StructDef, args: Ex[], line: number): string {
    const ctors = structFns.get(def)!.get(def.name);
    if (!ctors) { if (args.length === 1 && same(args[0].t, { k: 'struct', def })) return copied(args[0]); if (args.length) fail(line, `${def.name} has no constructor. Fill it with { } instead.`); return zero({ k: 'struct', def }); }
    if (args.length === 1 && same(args[0].t, { k: 'struct', def })) return copied(args[0]);
    const f = choose(ctors, args, line, def.name), t = temp(); return `(${t}=${zero({ k: 'struct', def })},${invoke(f, args, line, t).c},${t})`;
  }
  /** Values in { } for an array, struct or number. */
  function fill(t: Type, n: Node, line: number): string {
    if (n.k !== 'init') {
      if (t.k === 'arr' && n.k === 'str' && isText(t)) { if (n.v.length + 1 > t.n) fail(line, `"${n.v}" needs ${n.v.length + 1} chars with its ending zero, but the array has ${t.n}.`); return `R.chars(${q(n.v)},${t.n})`; }
      const e = expr(n); if (t.k === 'arr') return fail(line, 'An array is filled with a list in { }.'); return copied(conv(e, t, line));
    }
    const items: Node[] = n.items;
    if (t.k === 'arr') {
      if (items.length === 1 && items[0].k === 'str' && isText(t)) return fill(t, items[0], line);
      if (items.length > t.n) fail(line, `${items.length} values were given for ${t.n} elements.`);
      const list = items.map((x) => fill(t.of, x, x.line)), rest = t.n - items.length;
      return rest > 0 ? `[${list.length ? `${list.join(',')},` : ''}...${zero({ k: 'arr', of: t.of, n: rest })}]` : `[${list.join(',')}]`;
    }
    if (t.k === 'struct') {
      if (structFns.get(t.def)!.has(t.def.name) && !items.some((x) => x.k === 'field')) return built(t.def, items.map((x) => expr(x)), line);
      if (items.length > t.def.fields.length) fail(line, `${t.def.name} has ${t.def.fields.length} fields, but got ${items.length} values.`);
      const v = temp(), sets = items.map((x, i) => {
        const f = x.k === 'field' ? t.def.fields.find((y) => y.name === x.name) ?? fail(x.line, `${t.def.name} has no field ${x.name}.`) : t.def.fields[i];
        return `${v}[${q(`$${f.name}`)}]=${fill(f.t, x.k === 'field' ? x.e : x, x.line)}`;
      });
      // Each nested literal has its own temporary, so the order stays safe.
      return `(${[`${v}=${zero(t)}`, ...sets, v].join(',')})`;
    }
    if (!items.length) return zero(t);
    if (items.length > 1) fail(line, 'One value is needed here, not a list.');
    return fill(t, items[0], line);
  }

  /* ---- statements ---- */
  const tick = (ops: number) => `(R.t+=${Math.max(0.05, ops * target.usPerOp).toFixed(3)})>=R.end&&(yield)`;
  function variable(d: VarDecl): string {
    const { line } = d;
    let t = settle(d.t, line, d.init);
    if (t.k === 'void') fail(line, 'A variable cannot be void.');
    if (d.ref) {
      if (!d.init) fail(line, 'A reference needs something to refer to.');
      const e = expr(d.init!); if (t.k === 'auto') t = e.t;
      if (!same(e.t, t)) fail(line, `This refers to ${an(typeText(e.t))}, not ${an(typeText(t))}.`);
      const code = isAgg(t) ? e.c : d.konst && !e.lv ? `{o:[${e.c}],i:0}` : lvalue(d.konst ? { ...e, konst: false } : e, line, 'refer to').ref();
      const v = declare(d.name, t, line, { viaRef: !isAgg(t), konst: d.konst }); put(v); return `${nameOf(v)}=${code};`;
    }
    let value: string, k: number | undefined;
    if (t.k === 'auto') { if (!d.init) fail(line, 'auto needs a value to take its type from.'); const e = decay(expr(d.init!)); t = e.t; value = copied(e); }
    else if (d.args && d.args.length === 0) return fail(line, `${typeText(t)} ${d.name}() declares a function. Leave the brackets out.`);
    else if (d.args) value = construct({ k: 'ctor', line, t, args: d.args }).c;
    else if (d.init) {
      if (d.init.k !== 'init' && !isAgg(t)) { if (t.k === 'str' && d.init.k !== 'str') { const e = expr(d.init); value = conv(e, t, line).c; } else { const e = conv(expr(d.init), t, line); value = e.c; k = e.k; } }
      else value = fill(t, d.init, line);
    } else { if (d.konst && !isAgg(t)) fail(line, `${d.name} is const, so it needs a value.`); value = t.k === 'struct' ? built(t.def, [], line) : zero(t); }
    if (d.konst && k !== undefined) { declare(d.name, t, line, { konst: true, k }); return ''; }
    const v = declare(d.name, t, line, { konst: d.konst && !holdsPtr(t) });
    if (d.stat && scopes.length > 1) { heads.push(`let ${nameOf(v)},s${v.id};`); return `if(!s${v.id}){s${v.id}=1;${set(v, value)}}`; }
    put(v); return set(v, value);
  }
  const set = (v: Var, value: string) => (isAgg(v.t) ? `${nameOf(v)}=${value};` : `${nameOf(v)}=\u0001o${v.id}\u0002${value}\u0001c${v.id}\u0002;`);
  const holdsPtr = (t: Type): boolean => t.k === 'ptr' || (t.k === 'arr' && holdsPtr(t.of));
  const put = (v: Var) => { if (v.global) heads.push(`let ${nameOf(v)};`); else hoist.push(nameOf(v)); };
  const scoped = <T,>(run: () => T): T => { scopes.push(new Map()); try { return run(); } finally { scopes.pop(); } };
  /** Compile a loop body and count the work in one round. */
  function round(run: () => string): { code: string; ops: number } { const before = cost; cost = 1; loops++; const code = run(), ops = cost; loops--; cost = before; suspends(); return { code, ops }; }
  function condition(n: Node): string { const e = n.k === 'asg' && n.op === '=' ? (warn(n.line, 'A single = stores a value. To compare, write ==.'), expr(n)) : expr(n); return test(e, n.line); }

  function stmt(n: Node): string {
    const { line } = n;
    switch (n.k) {
      case 'empty': return ';';
      case 'block': return scoped(() => `{${n.body.map(stmt).join('')}}`);
      case 'decl': return n.vars.map(variable).join('');
      case 'expr': {
        const x = n.e; if (x.k === 'bin' && x.op === '==') warn(line, 'This compares and throws the answer away. To store a value, write a single =.');
        const e = expr(x); if (e.fn && x.k === 'id') fail(line, `${x.name} is not called without brackets. Write ${x.name}();`); return `(${e.c});`;
      }
      case 'if': {
        if (n.a.k === 'empty') warn(line, 'The ; right after this if ends it, so the next lines always run.');
        const c = condition(n.c); return `if(${c}){${scoped(() => stmt(n.a))}}${n.b ? `else{${scoped(() => stmt(n.b))}}` : ''}`;
      }
      case 'while': { let c = ''; const r = round(() => { c = condition(n.c); return scoped(() => stmt(n.body)); }); return `for(;${tick(r.ops)},${c};){${r.code}}`; }
      case 'do': { let c = ''; const r = round(() => { const b = scoped(() => stmt(n.body)); c = condition(n.c); return b; }); return `do{${r.code}}while(${tick(r.ops)},${c});`; }
      case 'for': return scoped(() => {
        if (n.body.k === 'empty' && n.c) warn(line, 'The ; right after this for ends it, so the loop does nothing.');
        const init = n.init ? stmt(n.init) : ''; let c = '1', inc = '';
        const r = round(() => { if (n.c) c = condition(n.c); if (n.inc) inc = expr(n.inc).c; return scoped(() => stmt(n.body)); });
        return `${init}for(;${tick(r.ops)},${c};${inc}){${r.code}}`;
      });
      case 'range': return scoped(() => {
        const list = expr(n.e), i = temp(), o = temp(); if (list.t.k !== 'arr' && list.t.k !== 'str') return fail(line, 'This kind of for needs an array.');
        const r = round(() => {
          const of: Type = list.t.k === 'arr' ? list.t.of : char, item = list.t.k === 'arr' ? elem(of, o, i, true) : { t: of, c: `R.str.charAt(${o},${i})` } as Ex;
          const t = n.v.t.k === 'auto' ? of : settle(n.v.t, line);
          const v = declare(n.v.name, t, line, { viaRef: n.v.ref && !isAgg(t), konst: n.v.konst }); put(v);
          const first = n.v.ref ? (isAgg(t) ? `${nameOf(v)}=${item.c};` : `${nameOf(v)}={o:${o},i:${i}};`) : set(v, copied(conv(item, t, line)));
          return first + scoped(() => stmt(n.body));
        });
        return `for(${o}=${list.c},${i}=0;${tick(r.ops)},${i}<${o}.length;${i}++){${r.code}}`;
      });
      case 'ret': {
        const want = fn!.d.ret, ctor = fn!.owner && fn!.d.name === fn!.owner.name;
        if (!n.e) { if (want.k !== 'void') warn(line, `${fn!.d.name} should give back ${an(typeText(want))}.`); return `return ${want.k === 'void' ? '' : zero(want)};`; }
        if (want.k === 'void' || ctor) return fail(line, `${fn!.d.name} is void, so it cannot give a value back.`);
        return `return ${n.e.k === 'init' ? fill(want, n.e, line) : copied(conv(expr(n.e), want, line))};`;
      }
      case 'break': if (!loops && !switches) fail(line, 'break only works inside a loop or a switch.'); return 'break;';
      case 'cont': if (!loops) fail(line, 'continue only works inside a loop.'); return 'continue;';
      case 'switch': {
        const e = decay(expr(n.e)); if (!isInt(e.t) && e.t.k !== 'enum') fail(line, `switch works on whole numbers and chars, not on ${an(typeText(e.t))}.`);
        const t = e.t.k === 'enum' ? e.t : promote(e.t), seen = new Set<number>(); switches++;
        const body = scoped(() => n.body.body.map((s: Node) => {
          if (s.k !== 'case') return stmt(s);
          if (!s.e) return 'default:';
          const c = conv(expr(s.e), t, s.line); if (c.k === undefined) fail(s.line, 'A case needs a fixed number or character.');
          const last = s.to ? conv(expr(s.to), t, s.line).k : c.k; if (last === undefined || last < c.k! || last - c.k! > 1000) return fail(s.line, 'A range of cases needs two fixed numbers, the smaller one first.');
          return Array.from({ length: last - c.k! + 1 }, (_, i) => { const v = c.k! + i; if (seen.has(v)) fail(s.line, 'This case appears twice.'); seen.add(v); return `case ${v}:`; }).join('');
        }).join('')); switches--;
        return `switch(${conv(e, t, line).c}){${body}}`;
      }
      case 'case': return fail(line, 'case only works inside a switch.');
    }
    throw new Error(n.k);
  }

  /* ---- program ---- */
  for (const e of prog.enums) {
    let next = 0;
    for (const it of e.items) {
      if (it.value) { const v = expr(it.value); if (v.k === undefined) fail(it.line, 'An enum value must be a fixed number.'); next = v.k!; }
      const s: Sym = { kind: 'enum', v: next++, t: { k: 'enum', name: e.name, scoped: e.scoped } }; scopes[0].set(`${e.name}::${it.name}`, s); if (!e.scoped) scopes[0].set(it.name, s);
    }
  }
  const addFn = (list: Map<string, Func[]>, d: FuncDecl, owner: StructDef | null): void => {
    const all = list.get(d.name) ?? []; list.set(d.name, all);
    const twin = all.find((f) => f.d.params.length === d.params.length && f.d.params.every((p, i) => same(p.t, d.params[i].t) && p.t.k === d.params[i].t.k));
    if (twin) {
      if (twin.d.body && d.body) fail(d.line, `${d.name} is written twice. The other one is on line ${twin.d.line}.`);
      const defs = twin.d.params.map((p, i) => p.def ?? d.params[i].def); if (d.body) twin.d = d; twin.d.params.forEach((p, i) => { p.def = defs[i]; }); return;
    }
    all.push({ kind: 'fn', id: ++ids, d, owner, suspend: false, calls: new Set() });
  };
  for (const s of prog.structs) { structFns.set(s, new Map()); structId(s); for (const m of s.methods) addFn(structFns.get(s)!, m, s); }
  for (const f of prog.funcs) {
    if (!f.owner) { addFn(funcs, f, null); continue; }
    const s = prog.structs.find((x) => x.name === f.owner)!; if (!structFns.get(s)!.has(f.name)) fail(f.line, `${f.owner} does not list ${f.name} in its class.`); addFn(structFns.get(s)!, f, s);
  }
  for (const need of ['setup', 'loop']) if (!funcs.get(need)?.[0].d.body) fail(1, `The sketch needs a ${need}() function: void ${need}() { }`);

  // Constants come first so that array sizes in structs can use them.
  const early = new Set<VarDecl>(), inits: string[] = [];
  const top: Func = { kind: 'fn', id: 0, d: { name: 'the sketch', owner: null, ret: VOID, params: [], body: null, line: 1 }, owner: null, suspend: true, calls: new Set() };
  fn = top; hoist = [];
  for (const { decl } of prog.vars) if (decl.konst && decl.init && ['num', 'bin', 'un', 'chr', 'id', 'paren', 'bool'].includes(decl.init.k) && isNum(decl.t)) {
    try { inits.push(variable(decl)); early.add(decl); } catch (e) { if (!(e instanceof SketchError)) throw e; /* reported below, in order */ }
  }
  for (const s of prog.structs) for (const f of s.fields) f.t = settle(f.t, f.line, f.init);
  for (const { decl } of prog.vars) if (!early.has(decl)) inits.push(variable(decl));
  const makers = prog.structs.map((s) => {
    const keep = hoist; hoist = [];
    const pairs = s.fields.map((f) => `${q(`$${f.name}`)}:${f.init ? fill(f.t, f.init, f.line) : zero(f.t)}`);
    const code = `function mk${structId(s)}(){${hoist.length ? `let ${hoist.join(',')};` : ''}return{${pairs.join(',')}}}`; hoist = keep;
    if (code.includes('yield')) fail(s.line, `The starting values in ${s.name} are too complex. Set them in a constructor.`); return code;
  });
  const every = [...funcs.values(), ...[...structFns.values()].flatMap((m) => [...m.values()])].flat(), bodies = new Map<Func, string>();
  const globals = hoist;
  for (const f of every) for (const p of f.d.params) p.t = settle(p.t, p.line);
  for (const f of every) {
    if (!f.d.body) { if (f.calls.size || [...every].some((g) => g.calls.has(f)) || top.calls.has(f)) fail(f.d.line, `${f.d.name} is declared but never written.`); continue; }
    fn = f; self = f.owner; hoist = []; cost = 1; loops = switches = 0;
    if (f.owner) { const m = new Map<string, Sym>(); for (const x of f.owner.fields) m.set(x.name, { kind: 'field', owner: f.owner, f: x }); scopes.push(m); }
    const code = scoped(() => {
      const names = f.d.params.map((p) => { const v = declare(p.name || `#${++ids}`, p.t, p.line, { viaRef: p.ref && !p.konst && !isAgg(p.t), konst: p.konst && p.ref }); return v; });
      const boxes = names.filter((v) => !isAgg(v.t) && !v.viaRef).map((v) => `\u0001b${v.id}\u0002`).join('');
      const setup = (f.d.inits ?? []).map((i) => {
        const x = f.owner!.fields.find((y) => y.name === i.name) ?? fail(f.d.line, `${f.owner!.name} has no field ${i.name}.`);
        return `self[${q(`$${x.name}`)}]=${x.t.k === 'struct' ? built(x.t.def, i.args.map((a) => expr(a)), f.d.line) : i.args.length ? fill(x.t, i.args[0], f.d.line) : zero(x.t)};`;
      }).join('');
      const body = setup + scoped(() => f.d.body!.body.map(stmt).join(''));
      return `(${[...(f.owner ? ['self'] : []), ...names.map(nameOf)].join(',')}){${hoist.length ? `let ${hoist.join(',')};` : ''}${boxes}\u0001e${f.id}:${(cost * target.usPerOp).toFixed(3)}\u0002${body}${f.d.ret.k === 'void' ? '' : `return ${zero(f.d.ret)};`}}`;
    });
    if (f.owner) scopes.pop();
    const ends = (n: Node | undefined): boolean => !!n && (n.k === 'ret' || (n.k === 'block' && ends(n.body[n.body.length - 1])) || (n.k === 'if' && !!n.b && ends(n.a) && ends(n.b)) || ['while', 'for', 'do', 'switch'].includes(n.k));
    if (f.d.ret.k !== 'void' && !ends(f.d.body)) warn(f.d.line, `${f.d.name} can finish without a return, so its answer would be random.`);
    bodies.set(f, code);
  }
  // Functions that call themselves could run for ever, so they must be able to pause too.
  const reach = (from: Func, seen = new Set<Func>()): Set<Func> => { for (const g of from.calls) if (!seen.has(g)) { seen.add(g); reach(g, seen); } return seen; };
  const loopsBack = new Set(every.filter((f) => reach(f).has(f))); for (const f of loopsBack) f.suspend = true;
  for (let grew = true; grew;) { grew = false; for (const f of every) if (!f.suspend && [...f.calls].some((g) => g.suspend)) { f.suspend = true; grew = true; } }
  const byId = new Map(every.map((f) => [f.id, f]));
  const finish = (code: string) => code.replace(/\u0001([a-z])(\d+)(?::([\d.]+))?\u0002/g, (_m, kind: string, id: string, ops: string) => {
    const n = Number(id), box = boxed.has(n);
    switch (kind) {
      case 'v': return box ? `v${n}[0]` : `v${n}`; case 'o': return box ? '[' : ''; case 'c': return box ? ']' : ''; case 'b': return box ? `v${n}=[v${n}];` : '';
      case 'y': return byId.get(n)!.suspend ? '(yield* ' : '('; default: return loopsBack.has(byId.get(n)!) ? `(R.t+=${ops})>=R.end&&(yield);` : `R.t+=${ops};`;
    }
  });
  const first = (n: string) => { const f = funcs.get(n)![0]; return `${f.suspend ? 'yield* ' : ''}f${f.id}();`; };
  const code = [
    '"use strict";', ...heads, ...makers, ...[...bodies].map(([f, c]) => `function${f.suspend ? '*' : ''} f${f.id}${c}`),
    `return function*(){${globals.length ? `let ${globals.join(',')};` : ''}${inits.join('')}${first('setup')}for(;;){${first('loop')}${funcs.get('serialEvent')?.[0].d.body ? `if(R.Serial.available()){${first('serialEvent')}}` : ''}(R.t+=${(4 * target.usPerOp).toFixed(3)})>=R.end&&(yield);}};`,
  ].join('\n');
  return { code: finish(code), warnings: warnings.sort((a, b) => a.line - b.line), interruptPins: usesInterrupts };
}
export type Kit = { int: Type; long: Type; ulong: Type; char: Type; dbl: Type; num(k: number, t: Type): Ex; conv(e: Ex, t: Type, line: number, forced?: boolean): Ex; arith(op: string, a: Ex, b: Ex, line: number): Ex; compare(op: string, a: Ex, b: Ex, line: number): Ex; common(a: Type, b: Type): Type; promote(t: Type): Type; made(t: Type, c: string, parts: Ex[]): Ex; asText(e: Ex, line: number): string; isNum(t: Type): boolean; isInt(t: Type): boolean; isText(t: Type): boolean; sizeOf(t: Type): number; warn(line: number, text: string): void; fail(line: number, msg: string): never; lvalue(e: Ex, line: number): LV; deref(e: Ex, line: number): Ex; temp(): string; plain(c: string): boolean; copied(e: Ex): string; typeText(t: Type): string; avr: boolean; suspends(): void; wrap(t: Type, c: string): string; update(e: Ex, line: number, f: (x: Ex) => Ex): string; interrupts(f: Ex, line: number): string };
export type { Ex };
