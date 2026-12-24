/** Tokens to a syntax tree. The accepted language is the part of C++ that sketches use. */
import { SketchError, type Tok } from './lex.js';

export type Type =
  | { k: 'void' } | { k: 'bool' } | { k: 'auto' } | { k: 'str' }
  | { k: 'int'; bits: 8 | 16 | 32; signed: boolean; char?: boolean }
  | { k: 'float'; bits: 32 | 64 }
  | { k: 'ptr'; to: Type } | { k: 'arr'; of: Type; n: number; size?: Node | null }
  | { k: 'struct'; def: StructDef } | { k: 'enum'; name: string; scoped: boolean }
  | { k: 'obj'; cls: string }
  | { k: 'fn'; ret: Type; params: Param[] };
export interface Param { name: string; t: Type; ref: boolean; konst: boolean; def?: Node; line: number }
export interface VarDecl { name: string; t: Type; ref: boolean; konst: boolean; stat: boolean; init?: Node; args?: Node[]; line: number }
export interface FuncDecl { name: string; owner: string | null; ret: Type; params: Param[]; body: Node | null; inits?: { name: string; args: Node[] }[]; line: number }
export interface StructDef { name: string; fields: VarDecl[]; methods: FuncDecl[]; line: number }
export interface EnumDef { name: string; scoped: boolean; items: { name: string; value?: Node; line: number }[] }
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Node = { k: string; line: number; [key: string]: any };
export interface Program { vars: { decl: VarDecl }[]; funcs: FuncDecl[]; structs: StructDef[]; enums: EnumDef[] }

export const INT = (bits: 8 | 16 | 32, signed: boolean, char = false): Type => ({ k: 'int', bits, signed, ...(char ? { char } : {}) });
export interface Target { intBits: 16 | 32; doubleBits: 32 | 64; charSigned: boolean; objects: string[] }

const PREC: Record<string, number> = { '||': 1, '&&': 2, '|': 3, '^': 4, '&': 5, '==': 6, '!=': 6, '<': 7, '>': 7, '<=': 7, '>=': 7, '<<': 8, '>>': 8, '+': 9, '-': 9, '*': 10, '/': 10, '%': 10 };
const ASSIGN = new Set(['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=']);
const NOT_HERE: Record<string, string> = {
  template: 'Templates are not supported here.', new: 'new is not supported here. Use a variable or an array with a fixed size.', delete: 'delete is not supported here.',
  virtual: 'Virtual functions are not supported here.', operator: 'Writing your own operators is not supported here.', goto: 'goto is not supported here.',
  try: 'Boards of this kind do not have exceptions.', throw: 'Boards of this kind do not have exceptions.', union: 'Unions are not supported here.', namespace: 'Namespaces are not supported here.', asm: 'Assembly is not supported here.',
  malloc: 'malloc is not supported here. Use an array with a fixed size.', std: 'The std:: library is not available here.',
};
const WORDS = new Set(['if', 'else', 'for', 'while', 'do', 'return', 'switch', 'case', 'default', 'break', 'continue', 'struct', 'class', 'enum', 'sizeof', 'true', 'false', 'const', 'static', 'int', 'void']);

export function parse(toks: Tok[], target: Target): Program {
  let p = 0;
  const types = new Map<string, Type>();
  const structs = new Map<string, StructDef>();
  const prog: Program = { vars: [], funcs: [], structs: [], enums: [] };
  const i32 = INT(32, true), u32 = INT(32, false), int = INT(target.intBits, true), uint = INT(target.intBits, false), char = INT(8, target.charSigned, true);
  const named: Record<string, Type> = {
    int8_t: INT(8, true), uint8_t: INT(8, false), byte: INT(8, false), int16_t: INT(16, true), uint16_t: INT(16, false), word: INT(16, false),
    int32_t: i32, uint32_t: u32, size_t: uint, boolean: { k: 'bool' }, String: { k: 'str' }, auto: { k: 'auto' }, IPAddress: { k: 'str' },
  };
  for (const [k, v] of Object.entries(named)) types.set(k, v);
  for (const o of target.objects) types.set(o, { k: 'obj', cls: o });

  const peek = (n = 0): Tok => toks[Math.min(p + n, toks.length - 1)];
  const fail = (msg: string, line = peek().line): never => { throw new SketchError(msg, line); };
  const show = (t: Tok) => (t.t === 'eof' ? 'the end of the sketch' : t.t === 'str' ? `"${t.v}"` : `"${t.v}"`);
  const is = (v: string, n = 0) => { const t = peek(n); return (t.t === 'op' || t.t === 'id') && t.v === v; };
  const eat = (v: string) => (is(v) ? (p++, true) : false);
  /** The line where something is missing is the line it should have ended on. */
  const expect = (v: string, why = '') => {
    if (eat(v)) return;
    const prev = toks[Math.max(0, p - 1)];
    if (v === ';') fail('A semicolon ; is missing at the end of this line.', prev.line);
    if (peek().t === 'eof' && (v === '}' || v === ')')) fail(`A closing ${v} is missing${why}.`, prev.line);
    fail(`Expected ${v}${why}, but found ${show(peek())}.`);
  };
  const ident = (what: string): string => {
    const t = peek();
    if (t.t !== 'id') return fail(`Expected ${what}, but found ${show(t)}.`);
    if (WORDS.has(t.v)) return fail(`"${t.v}" is a word of the language, so it cannot be ${what}.`);
    p++; return t.v;
  };

  const TYPE_WORDS = new Set(['void', 'bool', 'char', 'short', 'int', 'long', 'float', 'double', 'unsigned', 'signed', 'const', 'volatile', 'static', 'constexpr', 'inline', 'extern', 'struct', 'class', 'enum', 'register', 'PROGMEM']);
  const typeAhead = (n = 0): boolean => { const t = peek(n); return t.t === 'id' && (TYPE_WORDS.has(t.v) || (types.has(t.v) && !(peek(n + 1).v === '::'))); };
  interface Spec { t: Type; konst: boolean; stat: boolean }
  function spec(): Spec {
    let konst = false, stat = false, base: Type | null = null, sign: boolean | null = null, longs = 0, short = false, core = '';
    const line = peek().line;
    for (;;) {
      const t = peek(); if (t.t !== 'id') break;
      if (t.v === 'const' || t.v === 'constexpr') konst = true;
      else if (t.v === 'static') stat = true;
      else if (['volatile', 'inline', 'extern', 'register', 'PROGMEM', 'IRAM_ATTR', 'ICACHE_RAM_ATTR'].includes(t.v)) { /* no effect here */ }
      else if (t.v === 'unsigned') sign = false; else if (t.v === 'signed') sign = true;
      else if (t.v === 'long') longs++; else if (t.v === 'short') short = true;
      else if (['void', 'bool', 'char', 'int', 'float', 'double'].includes(t.v)) { if (core) fail(`Two types in a row: "${core} ${t.v}".`); core = t.v; }
      else if (t.v === 'struct' || t.v === 'class' || t.v === 'enum') { if (base) break; p++; const name = peek().v; base = types.get(name) ?? fail(`"${name}" is not a known type.`); }
      else if (!base && !core && sign === null && !longs && !short && types.has(t.v)) base = types.get(t.v)!;
      else break;
      p++;
    }
    if (longs > 1 || ['int64_t', 'uint64_t'].includes(peek().v)) fail('64-bit whole numbers (long long) are not supported here. Use long, or float for a wider range.', line);
    if (base) return { t: base, konst, stat };
    if (core === 'char') return { t: sign === null ? char : INT(8, sign), konst, stat };
    if (core === 'float') return { t: { k: 'float', bits: 32 }, konst, stat };
    if (core === 'double') return { t: { k: 'float', bits: target.doubleBits }, konst, stat };
    if (core === 'void' || core === 'bool') return { t: { k: core }, konst, stat };
    if (!core && sign === null && !longs && !short) fail(`Expected a type, but found ${show(peek())}.`, line);
    return { t: INT(longs ? 32 : short ? 16 : target.intBits, sign ?? true), konst, stat };
  }
  interface Declarator { name: string; t: Type; ref: boolean; line: number }
  function declarator(base: Type, needName: boolean): Declarator {
    let t = base, ref = false;
    while (is('*') || is('&') || is('const') || is('PROGMEM') || is('IRAM_ATTR')) { if (eat('*')) t = { k: 'ptr', to: t }; else if (eat('&')) ref = true; else p++; }
    if (is('(') && is('*', 1)) {
      p += 2; const line = peek().line, name = needName || peek().t === 'id' ? ident('a name') : ''; const dims = arrays(); expect(')'); expect('(');
      const fn: Type = { k: 'fn', ret: t, params: params() };
      return { name, t: wrap(fn, dims), ref, line };
    }
    const line = peek().line;
    const name = needName || peek().t === 'id' ? ident('a name') : '';
    return { name, t: wrap(t, arrays()), ref, line };
  }
  function arrays(): (Node | null)[] { const d: (Node | null)[] = []; while (eat('[')) { d.push(is(']') ? null : expr()); expect(']'); } while (eat('PROGMEM')); return d; }
  const wrap = (t: Type, dims: (Node | null)[]): Type => dims.reduceRight<Type>((of, size) => ({ k: 'arr', of, n: -1, size }), t);
  function typeName(): Type { const s = spec(); return declarator(s.t, false).t; }
  function params(): Param[] {
    const list: Param[] = [];
    if (eat(')')) return list;
    if (is('void') && is(')', 1)) { p += 2; return list; }
    do {
      const s = spec(), d = declarator(s.t, false);
      const t: Type = d.t.k === 'arr' ? { k: 'ptr', to: d.t.of } : d.t;
      list.push({ name: d.name, t, ref: d.ref, konst: s.konst, def: eat('=') ? assign() : undefined, line: d.line });
    } while (eat(','));
    expect(')', ' after the parameters'); return list;
  }

  /* expressions */
  const node = (k: string, line: number, rest: object): Node => ({ k, line, ...rest });
  function expr(): Node { let a = assign(); while (is(',')) { const { line } = peek(); p++; a = node('bin', line, { op: ',', a, b: assign() }); } return a; }
  function assign(): Node {
    const a = cond(), t = peek();
    if (t.t === 'op' && ASSIGN.has(t.v)) { p++; return node('asg', t.line, { op: t.v, a, b: is('{') ? initList() : assign() }); }
    return a;
  }
  function cond(): Node {
    const c = binary(1); if (!is('?')) return c;
    const { line } = peek(); p++; const a = expr(); expect(':', ' in this ? : choice'); return node('cond', line, { c, a, b: assign() });
  }
  function binary(min: number): Node {
    let a = unary();
    for (;;) {
      const t = peek(), q = t.t === 'op' ? PREC[t.v] : undefined; if (!q || q < min) return a;
      p++; a = node('bin', t.line, { op: t.v, a, b: binary(q + 1) });
    }
  }
  function unary(): Node {
    const t = peek();
    if (t.t === 'op') {
      if (['-', '+', '!', '~', '*', '&', '++', '--'].includes(t.v)) { p++; return node('un', t.line, { op: t.v, e: unary() }); }
      if (t.v === '(' && typeAhead(1)) { p++; const ty = typeName(); expect(')', ' after the type'); return node('cast', t.line, { t: ty, e: is('{') ? initList() : unary() }); }
    }
    if (t.t === 'id' && t.v === 'sizeof') {
      p++; if (is('(') && typeAhead(1)) { p++; const ty = typeName(); expect(')'); return node('sizeof', t.line, { t: ty }); }
      return node('sizeof', t.line, { e: unary() });
    }
    return postfix(primary());
  }
  function args(): Node[] { const list: Node[] = []; if (eat(')')) return list; do list.push(is('{') ? initList() : assign()); while (eat(',')); expect(')', ' after the values'); return list; }
  function initList(): Node {
    const { line } = peek(); expect('{'); const items: Node[] = [];
    while (!is('}')) {
      if (is('.') && peek(1).t === 'id') { p++; const name = ident('a field'); expect('='); items.push(node('field', line, { name, e: is('{') ? initList() : assign() })); }
      else items.push(is('{') ? initList() : assign());
      if (!eat(',')) break;
    }
    expect('}', ' at the end of this list'); return node('init', line, { items });
  }
  function postfix(e: Node): Node {
    for (;;) {
      const { line } = peek();
      if (eat('(')) e = node('call', line, { f: e, args: args() });
      else if (eat('[')) { const i = expr(); expect(']'); e = node('idx', line, { e, i }); }
      else if (eat('.')) e = node('mem', line, { e, name: ident('a name after the dot'), arrow: false });
      else if (eat('->')) e = node('mem', line, { e, name: ident('a name after ->'), arrow: true });
      else if (is('++') || is('--')) e = node('post', line, { op: toks[p++].v, e });
      else return e;
    }
  }
  function primary(): Node {
    const t = peek();
    if (t.t === 'num') { p++; return number(t); }
    if (t.t === 'chr') { p++; if (t.v.length > 1) fail(`'${t.v}' holds more than one character. Use double quotes "${t.v}" for text.`, t.line); return node('chr', t.line, { v: t.v.charCodeAt(0) }); }
    if (t.t === 'str') { let v = ''; while (peek().t === 'str') v += toks[p++].v; return node('str', t.line, { v }); }
    if (eat('(')) { const e = expr(); expect(')', ' to close the bracket'); return node('paren', t.line, { e }); }
    if (t.t === 'id') {
      if (t.v === 'true' || t.v === 'false') { p++; return node('bool', t.line, { v: t.v === 'true' ? 1 : 0 }); }
      if (t.v === 'nullptr' || t.v === 'NULL') { p++; return node('null', t.line, {}); }
      if (t.v === 'this') { p++; return node('this', t.line, {}); }
      if (/^(static|reinterpret|const)_cast$/.test(t.v)) { p++; expect('<'); const ty = typeName(); expect('>'); expect('('); const e = expr(); expect(')'); return node('cast', t.line, { t: ty, e }); }
      if (Object.hasOwn(NOT_HERE, t.v)) fail(NOT_HERE[t.v]);
      if (typeAhead() && !['const', 'static', 'struct', 'class', 'enum'].includes(t.v)) {
        const s = spec();
        if (is('(')) { p++; return node('ctor', t.line, { t: s.t, args: args() }); }
        if (is('{')) return node('ctor', t.line, { t: s.t, args: [], list: initList() });
        fail(`"${t.v}" is a type. A value was expected here.`, t.line);
      }
      if (WORDS.has(t.v)) fail(`"${t.v}" cannot be used here. Is a bracket or semicolon missing before it?`);
      p++; let name = t.v;
      while (is('::')) { p++; name += '::' + ident('a name after ::'); }
      return node('id', t.line, { name });
    }
    if (t.v === '[') fail('Lambda functions are not supported here. Write a normal function.');
    if (t.v === ')' || t.v === ';' || t.v === ',') fail(`A value is missing before "${t.v}".`);
    return fail(t.t === 'eof' ? 'The sketch ends in the middle of something. Check the brackets.' : `${show(t)} does not belong here.`);
  }
  function number(t: Tok): Node {
    const suffix = /[uUlLfF]*$/.exec(t.v)![0], hex = /^0[xXbB]/.test(t.v);
    const digits = hex ? t.v.replace(/[uUlL]+$/, '') : t.v.slice(0, t.v.length - suffix.length);
    if (!hex && /[fF]/.test(suffix) && !/[.eE]/.test(digits)) fail(`"${t.v}" is not a number. Write ${digits}.0f.`, t.line);
    if (!hex && (/[.eE]/.test(digits) || /[fF]/.test(suffix))) return node('num', t.line, { v: Number(digits), t: { k: 'float', bits: /[fF]/.test(suffix) ? 32 : target.doubleBits } });
    const octal = !hex && /^0\d+$/.test(digits);
    if (octal && /[89]/.test(digits)) fail(`${digits} starts with 0, which means base 8, where 8 and 9 do not exist. Remove the leading 0.`, t.line);
    const v = octal ? parseInt(digits, 8) : Number(digits), u = /[uU]/.test(suffix), l = /[lL]/.test(suffix), any = u || hex || octal;
    if (v > 0xffffffff) fail(`${t.v} is too large for a 32-bit number.`, t.line);
    const fits: Type[] = [];
    if (!l) { if (!u) fits.push(int); if (any) fits.push(uint); }
    if (!u) fits.push(i32); fits.push(u32);
    const max = (x: Type) => (x.k === 'int' ? 2 ** (x.bits - (x.signed ? 1 : 0)) - 1 : 0);
    return node('num', t.line, { v, t: fits.find((x) => v <= max(x)) ?? u32 });
  }

  /* statements */
  function block(): Node { const { line } = peek(); expect('{'); const body: Node[] = []; while (!is('}')) { if (peek().t === 'eof') fail('A closing } is missing for the { on this line.', line); body.push(stmt()); } p++; return node('block', line, { body }); }
  function decls(s: Spec): VarDecl[] {
    const list: VarDecl[] = [];
    do {
      const d = declarator(s.t, true), v: VarDecl = { ...d, konst: s.konst, stat: s.stat };
      if (eat('=')) v.init = is('{') ? initList() : assign();
      else if (is('{')) v.init = initList();
      else if (eat('(')) v.args = args();
      list.push(v);
    } while (eat(','));
    return list;
  }
  function stmt(): Node {
    const t = peek(), { line } = t;
    if (is('{')) return block();
    if (eat(';')) return node('empty', line, {});
    if (t.t === 'id') {
      switch (t.v) {
        case 'if': { p++; expect('(', ' after if'); const c = expr(); expect(')', ' after the condition'); const a = stmt(); return node('if', line, { c, a, b: eat('else') ? stmt() : null }); }
        case 'while': { p++; expect('(', ' after while'); const c = expr(); expect(')', ' after the condition'); return node('while', line, { c, body: stmt() }); }
        case 'do': { p++; const body = stmt(); if (!eat('while')) fail('do needs a while (...) at its end.'); expect('('); const c = expr(); expect(')'); expect(';'); return node('do', line, { c, body }); }
        case 'for': {
          p++; expect('(', ' after for');
          let init: Node | null = null;
          if (typeAhead()) {
            const s = spec(), save = p, d = declarator(s.t, true);
            if (eat(':')) { const e = expr(); expect(')'); return node('range', line, { v: { ...d, konst: s.konst, stat: false }, e, body: stmt() }); }
            p = save; init = node('decl', line, { vars: decls(s) });
          } else if (!is(';')) init = node('expr', line, { e: expr() });
          if (is(',')) fail('The three parts of a for loop are separated by semicolons.');
          expect(';'); const c = is(';') ? null : expr(); expect(';'); const inc = is(')') ? null : expr(); expect(')', ' to end the for (...)');
          return node('for', line, { init, c, inc, body: stmt() });
        }
        case 'return': { p++; const e = is(';') ? null : is('{') ? initList() : expr(); expect(';'); return node('ret', line, { e }); }
        case 'break': p++; expect(';'); return node('break', line, {});
        case 'continue': p++; expect(';'); return node('cont', line, {});
        case 'switch': { p++; expect('(', ' after switch'); const e = expr(); expect(')'); return node('switch', line, { e, body: block() }); }
        case 'case': { p++; const e = cond(), to = eat('...') ? cond() : null; expect(':', ' after this case'); return node('case', line, { e, to }); }
        case 'default': p++; expect(':', ' after default'); return node('case', line, { e: null });
        case 'else': return fail('This else has no if before it. An extra ; or } above is the usual cause.');
        case 'struct': case 'class': case 'enum': if (is('{', 2) || is('{', 1) || is(':', 2)) { typeDef(); return node('empty', line, {}); }
      }
      if (typeAhead() && !(is('(', 1) && !is('*', 2)) && !is('{', 1)) {
        const s = spec(), vars = decls(s);
        if (is('{') && vars.length === 1 && vars[0].args) fail(`The function ${vars[0].name} starts inside another function. A closing } is missing above this line.`, line);
        expect(';'); return node('decl', line, { vars });
      }
      if (t.t === 'id' && peek(1).t === 'id' && !WORDS.has(t.v) && !Object.hasOwn(NOT_HERE, t.v)) fail(`"${t.v}" is not a known type. Check the spelling, or the library it needs is not available here.`, line);
    }
    const e = expr(); expect(';'); return node('expr', line, { e });
  }

  /* top level */
  function functionRest(name: string, owner: string | null, ret: Type, line: number, ctor: boolean): FuncDecl {
    const f: FuncDecl = { name, owner, ret, params: params(), body: null, line };
    eat('const'); eat('override');
    if (ctor && eat(':')) { f.inits = []; do { const n = ident('a field'); const list = is('{') ? initList().items : (expect('('), args()); f.inits.push({ name: n, args: list }); } while (eat(',')); }
    if (is('{')) f.body = block(); else expect(';');
    return f;
  }
  function typeDef(): Type {
    if (eat('enum')) {
      const scoped = eat('class') || eat('struct'), name = peek().t === 'id' ? ident('a name') : `enum ${prog.enums.length}`;
      if (eat(':')) spec();
      const def: EnumDef = { name, scoped, items: [] }, t: Type = { k: 'enum', name, scoped };
      types.set(name, t); expect('{');
      while (!is('}')) { const { line } = peek(); const n = ident('a name'); def.items.push({ name: n, value: eat('=') ? cond() : undefined, line }); if (!eat(',')) break; }
      expect('}'); prog.enums.push(def); return t;
    }
    p++; const { line } = peek(), name = peek().t === 'id' ? ident('a name') : `struct ${prog.structs.length}`;
    if (is(':')) fail('Building one class on another is not supported here.');
    const def: StructDef = { name, fields: [], methods: [], line }, t: Type = { k: 'struct', def };
    types.set(name, t); structs.set(name, def); prog.structs.push(def); expect('{');
    while (!is('}')) {
      if (peek().t === 'eof') fail(`A closing } is missing for ${name}.`, line);
      if (['public', 'private', 'protected'].includes(peek().v)) { p++; expect(':'); continue; }
      if (is('~')) fail('Destructors are not supported here.');
      if (Object.hasOwn(NOT_HERE, peek().v)) fail(NOT_HERE[peek().v]);
      if (peek().v === name && is('(', 1)) { const at = peek().line; p += 2; def.methods.push(functionRest(name, name, { k: 'void' }, at, true)); eat(';'); continue; }
      member(def);
    }
    p++; return t;
  }
  function member(def: StructDef): void {
    const s = spec(), save = p, d = declarator(s.t, true);
    if (eat('(')) { def.methods.push(functionRest(d.name, def.name, d.t, d.line, false)); eat(';'); return; }
    if (s.stat) fail('Static members are not supported here. Use a normal variable outside the class.', d.line);
    p = save; def.fields.push(...decls(s)); expect(';');
  }
  while (peek().t !== 'eof') {
    const t = peek(), { line } = t;
    if (eat(';')) continue;
    if (is('}')) fail('There is one } too many here, or an extra } above ended a function early.');
    if (Object.hasOwn(NOT_HERE, t.v)) fail(NOT_HERE[t.v]);
    if (eat('using')) { const n = ident('a name'); expect('='); types.set(n, typeName()); expect(';'); continue; }
    if (is('typedef')) {
      p++; const base = (is('struct') || is('enum') || is('class')) && (is('{', 1) || is('{', 2)) ? typeDef() : spec().t, d = declarator(base, true);
      if (base.k === 'struct' && base.def.name.startsWith('struct ')) base.def.name = d.name;
      types.set(d.name, d.t); expect(';'); continue;
    }
    if (is('struct') || is('class') || is('enum')) {
      if (is(';', 2)) { p += 3; continue; }
      if (is('{', 1) || is('{', 2) || is(':', 2) || (is('enum') && (is('class', 1) || is('struct', 1)))) {
        const ty = typeDef(); if (!is(';')) for (const d of decls({ t: ty, konst: false, stat: false })) prog.vars.push({ decl: d });
        expect(';', ''); continue;
      }
    }
    if (t.t === 'id' && structs.has(t.v) && is('::', 1) && is('(', 3)) { const cls = t.v, n = peek(2).v; p += 4; prog.funcs.push(functionRest(n, cls, { k: 'void' }, line, true)); continue; }
    if (!typeAhead()) {
      if (['if', 'for', 'while', 'switch', 'return', 'do', 'else'].includes(t.v)) fail(`This ${t.v} is outside any function. Put it inside setup() or loop(). An extra } above is the usual cause.`);
      if (t.t === 'id' && is('(', 1)) fail(`${t.v}(...) is outside any function. Put it inside setup() or loop(), or write void before it to make a function.`);
      if (t.t === 'id' && (is('=', 1) || is('.', 1))) fail(`This line is outside any function. Put it inside setup() or loop()${is('=', 1) ? `, or give ${t.v} a type, such as int ${t.v}` : ''}.`);
      if (t.t === 'id' && peek(1).t === 'id') fail(`"${t.v}" is not a known type. Check the spelling, or the library it needs is not available here.`);
      fail(`${show(t)} does not belong here.`);
    }
    const s = spec(), save = p;
    let base = s.t; while (eat('*')) base = { k: 'ptr', to: base }; eat('&'); while (is('IRAM_ATTR')) p++;
    if (peek().t === 'id' && structs.has(peek().v) && is('::', 1)) { const cls = peek().v; p += 2; const n = ident('a name'); expect('('); prog.funcs.push(functionRest(n, cls, base, line, false)); continue; }
    if (peek().t === 'id' && is('(', 1) && (is(')', 2) || typeAhead(2))) { const at = peek().line, n = ident('a function name'); p++; prog.funcs.push(functionRest(n, null, base, at, false)); continue; }
    p = save;
    for (const d of decls(s)) prog.vars.push({ decl: d });
    if (is('{')) fail('This looks like a function, but its ( ) are missing.', line);
    expect(';');
  }
  return prog;
}
