/**
 * VHDL lexer and parser for the Lab (design subset of VHDL-2008).
 * Produces a plain syntax tree; meaning and types live in translate.ts.
 */

export class VhdlError extends Error {
  constructor(public line: number, message: string) { super(message); }
}

/* ---------- Syntax tree ---------- */

export interface Range { l: Expr; dir: 'to' | 'downto'; r: Expr }
export type RangeSpec = Range | { attr: Expr } | { mark: TypeRef };
export type Choice = { others: true } | { e: Expr } | { range: Range };
export interface Assoc { formal?: Expr; e: Expr | null; line: number } // e null = open

export type Expr = { line: number } & (
  | { k: 'num'; v: number }
  | { k: 'real'; v: number }
  | { k: 'time'; v: number } // nanoseconds
  | { k: 'char'; v: string }
  | { k: 'str'; v: string; bits?: boolean }
  | { k: 'name'; id: string; orig: string }
  | { k: 'call'; fn: Expr; args: Assoc[] }
  | { k: 'slice'; obj: Expr; range: RangeSpec }
  | { k: 'attr'; obj: Expr; attr: string; arg?: Expr }
  | { k: 'sel'; obj: Expr; field: string }
  | { k: 'qual'; mark: Expr; e: Expr }
  | { k: 'bin'; op: string; a: Expr; b: Expr }
  | { k: 'un'; op: string; a: Expr }
  | { k: 'agg'; items: { choices?: Choice[]; e: Expr }[] }
);

export interface TypeRef { line: number; name: string; constraint?: RangeSpec[]; range?: RangeSpec }
export type TypeDef =
  | { k: 'enum'; lits: { id: string; orig: string }[] }
  | { k: 'array'; dims: (RangeSpec | null)[]; elem: TypeRef }
  | { k: 'record'; fields: { id: string; orig: string; type: TypeRef }[] }
  | { k: 'int'; range: RangeSpec };

export interface Id { id: string; orig: string }
export interface Param { names: Id[]; type: TypeRef; init?: Expr; mode: string; line: number }

export type Decl = { line: number } & (
  | { k: 'object'; cls: 'signal' | 'variable' | 'constant'; names: Id[]; type: TypeRef; init?: Expr }
  | { k: 'type'; name: Id; def: TypeDef }
  | { k: 'subtype'; name: Id; type: TypeRef }
  | { k: 'function'; name: Id; params: Param[]; ret: TypeRef; decls: Decl[]; body: Stmt[] }
  | { k: 'alias'; name: Id; target: Expr }
);

export interface Wave { e: Expr; after?: Expr }
export type Stmt = { line: number; label?: string } & (
  | { k: 'sig'; target: Expr; arms: { wave: Wave; cond?: Expr }[] }
  | { k: 'var'; target: Expr; arms: { wave: Wave; cond?: Expr }[] }
  | { k: 'if'; arms: { cond?: Expr; body: Stmt[] }[] }
  | { k: 'case'; sel: Expr; arms: { choices: Choice[]; body: Stmt[]; line: number }[] }
  | { k: 'for'; v: Id; range: RangeSpec; body: Stmt[] }
  | { k: 'while'; cond?: Expr; body: Stmt[] }
  | { k: 'exit' | 'next'; target?: string; cond?: Expr }
  | { k: 'return'; e?: Expr }
  | { k: 'wait'; on?: Expr[]; until?: Expr; time?: Expr }
  | { k: 'assert'; cond?: Expr; msg?: Expr; severity: string }
  | { k: 'call'; name: string }
  | { k: 'null' }
);

export type Conc = { line: number; label?: string } & (
  | { k: 'assign'; stmt: Stmt }
  | { k: 'process'; sens: Expr[] | 'all' | null; decls: Decl[]; body: Stmt[] }
  | { k: 'inst'; entity: string; generics: Assoc[]; ports: Assoc[] }
  | { k: 'forgen'; v: Id; range: RangeSpec; decls: Decl[]; body: Conc[] }
  | { k: 'ifgen'; arms: { cond?: Expr; decls: Decl[]; body: Conc[] }[] }
);

export interface Entity { name: Id; line: number; generics: Param[]; ports: Param[] }
export interface Architecture { entity: string; line: number; decls: Decl[]; body: Conc[] }
export interface DesignFile {
  entities: Map<string, Entity>;
  archs: Map<string, Architecture>;
  packageDecls: Decl[];
  uses: Set<string>;
}

/* ---------- Lexer ---------- */

interface Tok { t: 'id' | 'num' | 'real' | 'char' | 'str' | 'bits' | 'op' | 'eof'; v: string; orig: string; line: number; n?: number }

const KEYWORDS = new Set(`abs after alias all and architecture array assert attribute begin block body buffer bus
case component configuration constant disconnect downto else elsif end entity exit file for function generate generic
group guarded if impure in inertial inout is label library linkage literal loop map mod nand new next nor not null of
on open or others out package port postponed procedure process protected pure range record register reject rem report
return rol ror select severity shared signal sla sll sra srl subtype then to transport type unaffected units until use
variable wait when while with xnor xor`.split(/\s+/));
const UNITS: Record<string, number> = { fs: 1e-6, ps: 1e-3, ns: 1, us: 1e3, ms: 1e6, sec: 1e9, min: 6e10, hr: 3.6e12 };

function expandBits(prefix: string, body: string, size: number | undefined, line: number): string {
  const base = prefix[prefix.length - 1];
  const digits = body.replace(/_/g, '');
  let out = '';
  if (base === 'd') out = BigInt(digits || '0').toString(2);
  else {
    const per = base === 'x' ? 4 : base === 'o' ? 3 : 1;
    for (const ch of digits) {
      if (/[0-9a-f]/i.test(ch) && parseInt(ch, 16) < 1 << per) out += parseInt(ch, 16).toString(2).padStart(per, '0');
      else if (/[uxzwlh-]/i.test(ch)) out += ch.toUpperCase().repeat(per);
      else throw new VhdlError(line, `"${ch}" is not a valid digit in ${prefix}"${body}"`);
    }
  }
  if (size !== undefined) {
    const fill = prefix[0] === 's' && out ? out[0] : '0';
    out = out.length < size ? out.padStart(size, fill) : out.slice(out.length - size);
  }
  return out;
}

function lex(src: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0, line = 1;
  const push = (t: Tok['t'], v: string, orig = v, n?: number) => toks.push({ t, v, orig, line, n });
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\n') { line++; i++; continue; }
    if (/\s/.test(ch)) { i++; continue; }
    if (src.startsWith('--', i)) { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (src.startsWith('/*', i)) {
      const end = src.indexOf('*/', i);
      if (end < 0) throw new VhdlError(line, 'this /* comment is never closed');
      line += src.slice(i, end).split('\n').length - 1;
      i = end + 2;
      continue;
    }
    const rest = src.slice(i, i + 300);
    let m = rest.match(/^(\d*)([us]?[box]|d)"([^"\n]*)"/i);
    if (m) {
      push('bits', expandBits(m[2].toLowerCase(), m[3], m[1] ? Number(m[1]) : undefined, line), m[0]);
      i += m[0].length;
      continue;
    }
    m = rest.match(/^(\d+)#([0-9a-f_]+)#/i);
    if (m) { push('num', m[0], m[0], parseInt(m[2].replace(/_/g, ''), Number(m[1]))); i += m[0].length; continue; }
    m = rest.match(/^\d[\d_]*(\.\d[\d_]*)?(e[+-]?\d+)?/i);
    if (m) {
      push(m[1] ? 'real' : 'num', m[0], m[0], Number(m[0].replace(/_/g, '')));
      i += m[0].length;
      continue;
    }
    m = rest.match(/^[a-z]\w*/i);
    if (m) {
      const fix = { endif: 'end if', elseif: 'elsif', endcase: 'end case', endloop: 'end loop', endprocess: 'end process' }[m[0].toLowerCase()];
      if (fix) throw new VhdlError(line, `VHDL writes this as "${fix}", not "${m[0]}"`);
      push('id', m[0].toLowerCase(), m[0]); i += m[0].length;
      continue;
    }
    if (ch === '\\') throw new VhdlError(line, 'extended identifiers (\\name\\) are not supported here');
    if (ch === '"') {
      let j = i + 1, text = '';
      for (;;) {
        if (j >= src.length || src[j] === '\n') throw new VhdlError(line, 'this string is missing its closing "');
        if (src[j] === '"') { if (src[j + 1] === '"') { text += '"'; j += 2; continue; } break; }
        text += src[j++];
      }
      push('str', text);
      i = j + 1;
      continue;
    }
    if (ch === "'") {
      const prev = toks[toks.length - 1];
      const afterName = prev && ((prev.t === 'id' && !KEYWORDS.has(prev.v)) || prev.v === ')');
      if (!afterName && src[i + 2] === "'") { push('char', src[i + 1]); i += 3; continue; }
      push('op', "'"); i++; continue;
    }
    m = rest.match(/^(:=|<=|>=|\/=|=>|\*\*|<>|\?\?|\?=|[-+*/&=<>();:,.|[\]])/);
    if (!m) throw new VhdlError(line, `unexpected character "${ch}"`);
    push('op', m[0]); i += m[0].length;
  }
  push('eof', 'end of file');
  return toks;
}

/* ---------- Parser ---------- */

const LOGICAL = new Set(['and', 'or', 'nand', 'nor', 'xor', 'xnor']);
const RELATIONAL = new Set(['=', '/=', '<', '<=', '>', '>=']);
const SHIFT = new Set(['sll', 'srl', 'sla', 'sra', 'rol', 'ror']);
const LIBRARIES = new Set(['work', 'ieee', 'std']);

class Parser {
  private p = 0;
  private packages = new Set<string>(['env', 'std_logic_1164', 'numeric_std', 'math_real']);
  constructor(private toks: Tok[]) {
    toks.forEach((t, i) => {
      if (t.v === 'package' && toks[i + 1]?.t === 'id' && toks[i + 1].v !== 'body') this.packages.add(toks[i + 1].v);
    });
  }

  private get tok() { return this.toks[this.p]; }
  private peek(n = 1) { return this.toks[Math.min(this.p + n, this.toks.length - 1)]; }
  private is(v: string) { return this.tok.v === v && this.tok.t !== 'str' && this.tok.t !== 'char' && this.tok.t !== 'bits'; }
  private accept(v: string) { if (this.is(v)) { this.p++; return true; } return false; }
  private fail(want: string): never {
    // A missing token is best reported where the previous one ended.
    const prev = this.toks[Math.max(0, this.p - 1)];
    const line = prev.line < this.tok.line && want.startsWith('"') ? prev.line : this.tok.line;
    if (this.is('/') && this.peek().v === '/') throw new VhdlError(this.tok.line, 'VHDL comments start with --, not //');
    throw new VhdlError(line, `expected ${want}${this.p ? ` after "${prev.orig}"` : ''}, found "${this.tok.orig}"`);
  }
  private expect(v: string) { if (!this.accept(v)) this.fail(`"${v}"`); }
  private ident(what = 'a name'): Id {
    const t = this.tok;
    if (t.t !== 'id') this.fail(what);
    if (KEYWORDS.has(t.v)) throw new VhdlError(t.line, `"${t.orig}" is a reserved word in VHDL, so it cannot be used as ${what} here`);
    this.p++;
    return { id: t.v, orig: t.orig };
  }
  private idList(): Id[] { const out = [this.ident()]; while (this.accept(',')) out.push(this.ident()); return out; }
  private endOf(...words: string[]) { // after "end"
    for (const w of words) this.accept(w);
    if (this.tok.t === 'id' && !KEYWORDS.has(this.tok.v)) this.p++;
    this.expect(';');
  }
  private skipTo(v: string) { while (!this.is(v)) { if (this.tok.t === 'eof') this.fail(`"${v}"`); this.p++; } this.p++; }

  file(): DesignFile {
    const f: DesignFile = { entities: new Map(), archs: new Map(), packageDecls: [], uses: new Set() };
    while (this.tok.t !== 'eof') {
      const line = this.tok.line;
      if (this.accept('library')) this.skipTo(';');
      else if (this.accept('use')) this.useClause(f);
      else if (this.accept('context')) this.skipTo(';');
      else if (this.accept('entity')) {
        const e = this.entity(line);
        if (f.entities.has(e.name.id)) throw new VhdlError(line, `entity ${e.name.orig} is declared twice`);
        f.entities.set(e.name.id, e);
      } else if (this.accept('architecture')) {
        this.ident(); this.expect('of');
        const a: Architecture = { entity: this.ident().id, line, decls: [], body: [] };
        this.expect('is');
        a.decls = this.decls(f);
        this.expect('begin');
        a.body = this.concs();
        this.expect('end'); this.endOf('architecture');
        f.archs.set(a.entity, a);
      } else if (this.accept('package')) {
        this.accept('body'); this.ident(); this.expect('is');
        f.packageDecls.push(...this.decls(f));
        this.expect('end'); this.accept('package'); this.endOf('body');
      } else if (this.is('configuration')) throw new VhdlError(line, 'configurations are not supported here');
      else this.fail('entity, architecture or package');
    }
    for (const a of f.archs.values()) {
      if (!f.entities.has(a.entity)) throw new VhdlError(a.line, `there is no entity called ${a.entity} for this architecture`);
    }
    return f;
  }

  private useClause(f: DesignFile) {
    let name = '';
    while (!this.is(';')) { if (this.tok.t === 'eof') this.fail('";"'); name += this.tok.v; this.p++; }
    this.p++;
    name.split(',').forEach((n) => f.uses.add(n.split('.')[1] ?? n));
  }

  private entity(line: number): Entity {
    const e: Entity = { name: this.ident(), line, generics: [], ports: [] };
    this.expect('is');
    if (this.accept('generic')) { e.generics = this.params('generic'); this.expect(';'); }
    if (this.accept('port')) { e.ports = this.params('port'); this.expect(';'); }
    if (this.accept('begin')) { /* empty statement part */ }
    this.expect('end'); this.endOf('entity');
    return e;
  }

  private params(kind: 'generic' | 'port' | 'function'): Param[] {
    const out: Param[] = [];
    this.expect('(');
    do {
      const line = this.tok.line;
      if (this.is(')')) throw new VhdlError(this.toks[this.p - 1].line, `remove the ";" after the last ${kind === 'function' ? 'parameter' : kind}`);
      this.accept('signal') || this.accept('constant') || this.accept('variable');
      const names = this.idList();
      this.expect(':');
      let mode = 'in';
      for (const m of ['in', 'out', 'inout', 'buffer']) if (this.accept(m)) { mode = m; break; }
      const type = this.typeRef();
      const init = this.accept(':=') ? this.expr() : undefined;
      out.push({ names, type, init, mode, line });
    } while (this.accept(';'));
    this.expect(')');
    return out;
  }

  private typeRef(): TypeRef {
    const line = this.tok.line;
    let id = this.ident('a type');
    while (this.is('.')) { this.p++; id = this.ident('a type'); }
    const t: TypeRef = { line, name: id.id };
    if (this.is('(')) {
      this.p++;
      t.constraint = [this.rangeSpec()];
      while (this.accept(',')) t.constraint.push(this.rangeSpec());
      this.expect(')');
    } else if (this.accept('range')) t.range = this.rangeSpec();
    return t;
  }

  /** "7 downto 0", "sig'range", "natural range 0 to 3" or a type name. */
  private rangeSpec(): RangeSpec {
    const line = this.tok.line;
    const l = this.simple();
    if (this.is('to') || this.is('downto')) {
      const dir = this.tok.v as 'to' | 'downto';
      this.p++;
      return { l, dir, r: this.simple() };
    }
    if (l.k === 'attr' && (l.attr === 'range' || l.attr === 'reverse_range')) return { attr: l };
    if (l.k === 'name') return { mark: { line, name: l.id, range: this.accept('range') ? this.rangeSpec() : undefined } };
    throw new VhdlError(line, 'expected a range, for example 7 downto 0');
  }

  private decls(f?: DesignFile): Decl[] {
    const out: Decl[] = [];
    for (;;) {
      const line = this.tok.line;
      this.accept('shared');
      if (this.is('signal') || this.is('variable') || this.is('constant')) {
        const cls = this.tok.v as 'signal' | 'variable' | 'constant';
        this.p++;
        const names = this.idList();
        this.expect(':');
        const type = this.typeRef();
        const init = this.accept(':=') ? this.expr() : undefined;
        this.expect(';');
        out.push({ k: 'object', cls, names, type, init, line });
      } else if (this.accept('type')) {
        const name = this.ident();
        this.expect('is');
        out.push({ k: 'type', name, def: this.typeDef(), line });
        this.expect(';');
      } else if (this.accept('subtype')) {
        const name = this.ident();
        this.expect('is');
        out.push({ k: 'subtype', name, type: this.typeRef(), line });
        this.expect(';');
      } else if (this.is('pure') || this.is('impure') || this.is('function')) {
        this.accept('pure') || this.accept('impure');
        this.expect('function');
        const name = this.ident();
        const params = this.is('(') ? this.params('function') : [];
        this.expect('return');
        const ret = this.typeRef();
        if (this.accept(';')) continue; // declaration only; the body follows
        this.expect('is');
        const decls = this.decls();
        this.expect('begin');
        const body = this.stmts();
        this.expect('end'); this.endOf('function');
        out.push({ k: 'function', name, params, ret, decls, body, line });
      } else if (this.is('procedure')) throw new VhdlError(line, 'procedures are not supported here yet; a function or a process can usually do the same job');
      else if (this.accept('component')) { // matched to its entity by name
        while (!(this.is('end') && (this.peek().v === 'component' || this.peek().v === ';'))) {
          if (this.tok.t === 'eof') this.fail('"end component"');
          this.p++;
        }
        this.p++; this.endOf('component');
      } else if (this.accept('attribute')) this.skipTo(';');
      else if (this.accept('alias')) {
        const name = this.ident();
        if (this.accept(':')) this.typeRef();
        this.expect('is');
        out.push({ k: 'alias', name, target: this.expr(), line });
        this.expect(';');
      } else if (this.accept('use')) this.useClause(f ?? { uses: new Set() } as DesignFile);
      else if (this.is('file')) throw new VhdlError(line, 'reading files is not possible in the browser bench');
      else return out;
    }
  }

  private typeDef(): TypeDef {
    if (this.accept('(')) {
      const lits: Id[] = [];
      do {
        if (this.tok.t === 'char') throw new VhdlError(this.tok.line, 'character enumeration types are not supported here');
        lits.push(this.ident('a state name'));
      } while (this.accept(','));
      this.expect(')');
      return { k: 'enum', lits };
    }
    if (this.accept('array')) {
      this.expect('(');
      const dims: (RangeSpec | null)[] = [];
      do {
        if (this.tok.t === 'id' && this.peek().v === 'range' && this.peek(2).v === '<>') { this.p += 3; dims.push(null); }
        else dims.push(this.rangeSpec());
      } while (this.accept(','));
      this.expect(')'); this.expect('of');
      return { k: 'array', dims, elem: this.typeRef() };
    }
    if (this.accept('record')) {
      const fields: { id: string; orig: string; type: TypeRef }[] = [];
      while (!this.is('end')) {
        const names = this.idList();
        this.expect(':');
        const type = this.typeRef();
        this.expect(';');
        names.forEach((n) => fields.push({ ...n, type }));
      }
      this.p++; this.accept('record');
      if (this.tok.t === 'id') this.p++;
      return { k: 'record', fields };
    }
    if (this.accept('range')) return { k: 'int', range: this.rangeSpec() };
    return this.fail('an enumeration, array, record or range');
  }

  /* ----- concurrent statements ----- */
  private concs(): Conc[] {
    const out: Conc[] = [];
    while (!this.is('end') && !this.is('elsif') && !this.is('else')) out.push(this.conc());
    return out;
  }

  private conc(): Conc {
    const line = this.tok.line;
    let label: string | undefined;
    if (this.tok.t === 'id' && this.peek().v === ':' && this.peek().t === 'op') { label = this.ident('a label').orig; this.p++; }
    this.accept('postponed');
    if (this.accept('process')) {
      let sens: Expr[] | 'all' | null = null;
      if (this.accept('(')) {
        if (this.accept('all')) sens = 'all';
        else { sens = [this.name()]; while (this.accept(',')) sens.push(this.name()); }
        this.expect(')');
      }
      this.accept('is');
      const decls = this.decls();
      this.expect('begin');
      const body = this.stmts();
      this.expect('end'); this.accept('postponed'); this.endOf('process');
      return { k: 'process', sens, decls, body, line, label };
    }
    if (this.is('for') || this.is('if')) {
      if (!label) throw new VhdlError(line, 'a generate statement needs a label in front, for example gen: for i in 0 to 3 generate');
      return this.generate(line, label);
    }
    if (this.is('case')) throw new VhdlError(line, 'a case statement must be inside a process');
    if (this.is('block')) throw new VhdlError(line, 'block statements are not supported here');
    if (this.is('assert')) return { k: 'assign', stmt: this.stmt(), line, label };
    if (this.accept('with')) {
      const sel = this.expr();
      this.expect('select');
      const target = this.target();
      this.expect('<=');
      const arms: { choices: Choice[]; body: Stmt[]; line: number }[] = [];
      do {
        const l = this.tok.line;
        const wave = this.wave();
        this.expect('when');
        arms.push({ choices: this.choices(), body: [{ k: 'sig', target, arms: [{ wave }], line: l }], line: l });
      } while (this.accept(','));
      this.expect(';');
      return { k: 'assign', stmt: { k: 'case', sel, arms, line }, line, label };
    }
    // Instance: entity work.x / component x / x port map
    const direct = this.accept('entity') || this.accept('component');
    const start = this.p;
    const target = this.is('(') ? this.target() : this.name();
    if (direct || this.is('port') || this.is('generic') || this.is(';')) {
      if (!label) throw new VhdlError(line, 'an instance needs a label in front, for example u1: entity work.counter port map (...)');
      const n = target.k === 'call' ? target.fn : target; // entity work.x(rtl)
      if (n.k !== 'name') throw new VhdlError(line, 'expected an entity name');
      const generics = this.accept('generic') ? (this.expect('map'), this.assocs()) : [];
      const ports = this.accept('port') ? (this.expect('map'), this.assocs()) : [];
      this.expect(';');
      return { k: 'inst', entity: n.id, generics, ports, line, label };
    }
    this.p = start;
    if (this.peek().v === ':=' || target.k !== 'agg' && this.toks[this.p].t === 'eof') this.fail('a concurrent statement');
    return { k: 'assign', stmt: this.stmt(true), line, label };
  }

  private generate(line: number, label: string): Conc {
    const block = () => {
      const from = this.p;
      const decls = this.decls();
      if (!this.accept('begin') && decls.length) { this.p = from; this.fail('"begin"'); }
      return { decls, body: this.concs() };
    };
    let node: Conc;
    if (this.accept('for')) {
      const v = this.ident();
      this.expect('in');
      const range = this.rangeSpec();
      this.expect('generate');
      node = { k: 'forgen', v, range, ...block(), line, label };
    } else {
      const arms: { cond?: Expr; decls: Decl[]; body: Conc[] }[] = [];
      this.expect('if');
      do { const cond = this.expr(); this.expect('generate'); arms.push({ cond, ...block() }); } while (this.accept('elsif'));
      if (this.accept('else')) { this.expect('generate'); arms.push(block()); }
      node = { k: 'ifgen', arms, line, label };
    }
    this.expect('end');
    if (!this.is('generate')) { this.accept(';'); this.expect('end'); }
    this.expect('generate'); this.endOf();
    return node;
  }

  private assocs(): Assoc[] {
    this.expect('(');
    const out: Assoc[] = [];
    do {
      const line = this.tok.line;
      const one = (): Expr | null => (this.accept('open') ? null : this.expr());
      const first = one();
      if (first && this.accept('=>')) out.push({ formal: first, e: one(), line });
      else out.push({ e: first, line });
    } while (this.accept(','));
    this.expect(')');
    return out;
  }

  /* ----- sequential statements ----- */
  private stmts(): Stmt[] {
    const out: Stmt[] = [];
    while (!['end', 'elsif', 'else', 'when'].some((w) => this.is(w))) out.push(this.stmt());
    return out;
  }

  private target(): Expr { return this.is('(') ? this.primary() : this.name(); }
  private wave(): Wave {
    const e = this.expr();
    return { e, after: this.accept('after') ? this.expr() : undefined };
  }

  private stmt(concurrent = false): Stmt {
    const line = this.tok.line;
    let label: string | undefined;
    if (this.tok.t === 'id' && this.peek().v === ':' && this.peek().t === 'op') { label = this.ident('a label').id; this.p++; }
    if (this.accept('null')) { this.expect(';'); return { k: 'null', line }; }
    if (this.accept('if')) {
      const arms: { cond?: Expr; body: Stmt[] }[] = [];
      do { const cond = this.expr(); this.expect('then'); arms.push({ cond, body: this.stmts() }); } while (this.accept('elsif'));
      if (this.is('else') && this.peek().v === 'if') {
        const inner = this.tok.line;
        this.p++;
        const body = this.stmts();
        if (!this.is('end')) throw new VhdlError(inner, 'did you mean "elsif"? "else if" opens a second if that needs its own "end if"');
        arms.push({ body });
      } else if (this.accept('else')) arms.push({ body: this.stmts() });
      this.expect('end'); this.expect('if'); this.endOf();
      return { k: 'if', arms, line };
    }
    if (this.accept('case')) {
      const sel = this.expr();
      this.expect('is');
      const arms: { choices: Choice[]; body: Stmt[]; line: number }[] = [];
      while (this.is('when')) {
        const l = this.tok.line;
        this.p++;
        const choices = this.choices();
        this.expect('=>');
        arms.push({ choices, body: this.stmts(), line: l });
      }
      this.expect('end'); this.expect('case'); this.endOf();
      return { k: 'case', sel, arms, line };
    }
    if (this.is('for') || this.is('while') || this.is('loop')) {
      let node: Stmt;
      if (this.accept('for')) {
        const v = this.ident();
        this.expect('in');
        const range = this.rangeSpec();
        this.expect('loop');
        node = { k: 'for', v, range, body: this.stmts(), line, label };
      } else {
        const cond = this.accept('while') ? this.expr() : undefined;
        this.expect('loop');
        node = { k: 'while', cond, body: this.stmts(), line, label };
      }
      this.expect('end'); this.expect('loop'); this.endOf();
      return node;
    }
    if (this.is('exit') || this.is('next')) {
      const k = this.tok.v as 'exit' | 'next';
      this.p++;
      const target = this.tok.t === 'id' && !KEYWORDS.has(this.tok.v) ? this.ident().id : undefined;
      const cond = this.accept('when') ? this.expr() : undefined;
      this.expect(';');
      return { k, target, cond, line };
    }
    if (this.accept('return')) {
      const e = this.is(';') ? undefined : this.expr();
      this.expect(';');
      return { k: 'return', e, line };
    }
    if (this.accept('wait')) {
      let on: Expr[] | undefined;
      if (this.accept('on')) { on = [this.name()]; while (this.accept(',')) on.push(this.name()); }
      const until = this.accept('until') ? this.expr() : undefined;
      const time = this.accept('for') ? this.expr() : undefined;
      this.expect(';');
      return { k: 'wait', on, until, time, line };
    }
    if (this.is('assert') || this.is('report')) {
      const cond = this.accept('assert') ? this.expr() : undefined;
      const msg = this.accept('report') ? this.expr() : undefined;
      let severity = cond ? 'error' : 'note';
      if (this.accept('severity')) severity = this.ident('a severity').id;
      this.expect(';');
      return { k: 'assert', cond, msg, severity, line };
    }
    if (this.is('end') || this.tok.t === 'eof') this.fail('a statement');
    if (this.accept('with')) throw new VhdlError(line, 'with/select belongs outside a process; use a case statement here');
    if (this.is('process') || this.is('signal')) throw new VhdlError(line, `"${this.tok.orig}" cannot appear here; check for a missing "end" above`);
    const target = this.target();
    if (this.accept(';')) {
      const n = target.k === 'call' ? target.fn : target;
      return { k: 'call', name: n.k === 'name' ? n.orig : '', line };
    }
    const isVar = this.is(':=');
    if (!isVar && !this.is('<=')) {
      if (this.is('=')) throw new VhdlError(line, 'use <= to assign a signal or := to assign a variable; = only compares');
      this.fail('<= or :=');
    }
    if (isVar && concurrent) throw new VhdlError(line, 'variables can only be assigned inside a process; use <= for a signal');
    this.p++;
    this.accept('transport') || this.accept('inertial') || this.accept('guarded');
    const arms: { wave: Wave; cond?: Expr }[] = [];
    for (;;) {
      const wave = this.wave();
      if (this.is(',')) throw new VhdlError(this.tok.line, 'only one value per assignment is supported here');
      if (!this.accept('when')) { arms.push({ wave }); break; }
      arms.push({ wave, cond: this.expr() });
      if (!this.accept('else')) break;
    }
    this.expect(';');
    return { k: isVar ? 'var' : 'sig', target, arms, line };
  }

  private choices(): Choice[] {
    const out: Choice[] = [];
    do {
      if (this.accept('others')) { out.push({ others: true }); continue; }
      const e = this.simple();
      if (this.is('to') || this.is('downto')) {
        const dir = this.tok.v as 'to' | 'downto';
        this.p++;
        out.push({ range: { l: e, dir, r: this.simple() } });
      } else out.push({ e });
    } while (this.accept('|'));
    return out;
  }

  /* ----- expressions ----- */
  expr(): Expr {
    const line = this.tok.line;
    if (this.accept('??')) return { k: 'un', op: '??', a: this.primary(), line };
    let a = this.relation();
    let first = '';
    while (this.tok.t === 'id' && LOGICAL.has(this.tok.v)) {
      const op = this.tok.v, l = this.tok.line;
      if (first && (op !== first || op === 'nand' || op === 'nor')) {
        throw new VhdlError(l, `VHDL needs brackets when "${first}" and "${op}" are mixed, for example (a ${first} b) ${op} c`);
      }
      first = op;
      this.p++;
      a = { k: 'bin', op, a, b: this.relation(), line: l };
    }
    return a;
  }
  private relation(): Expr {
    const a = this.shift();
    if (this.tok.t === 'op' && RELATIONAL.has(this.tok.v)) {
      const op = this.tok.v, line = this.tok.line;
      this.p++;
      return { k: 'bin', op, a, b: this.shift(), line };
    }
    if (this.is('?=')) throw new VhdlError(this.tok.line, 'matching operators such as ?= are not supported here');
    return a;
  }
  private shift(): Expr {
    const a = this.simple();
    if (this.tok.t === 'id' && SHIFT.has(this.tok.v)) {
      const op = this.tok.v, line = this.tok.line;
      this.p++;
      return { k: 'bin', op, a, b: this.simple(), line };
    }
    return a;
  }
  private simple(): Expr {
    const line = this.tok.line;
    let a: Expr;
    if (this.accept('-')) a = { k: 'un', op: '-', a: this.term(), line };
    else { this.accept('+'); a = this.term(); }
    while (this.is('+') || this.is('-') || this.is('&')) {
      const op = this.tok.v, l = this.tok.line;
      this.p++;
      a = { k: 'bin', op, a, b: this.term(), line: l };
    }
    return a;
  }
  private term(): Expr {
    let a = this.factor();
    while (this.is('*') || this.is('/') || this.is('mod') || this.is('rem')) {
      const op = this.tok.v, line = this.tok.line;
      this.p++;
      a = { k: 'bin', op, a, b: this.factor(), line };
    }
    return a;
  }
  private factor(): Expr {
    const line = this.tok.line;
    if (this.accept('not')) return { k: 'un', op: 'not', a: this.primary(), line };
    if (this.accept('abs')) return { k: 'un', op: 'abs', a: this.primary(), line };
    if (this.tok.t === 'id' && LOGICAL.has(this.tok.v)) { const op = this.tok.v; this.p++; return { k: 'un', op, a: this.primary(), line }; }
    const a = this.primary();
    if (this.accept('**')) return { k: 'bin', op: '**', a, b: this.primary(), line };
    return a;
  }

  private primary(): Expr {
    const t = this.tok, line = t.line;
    switch (t.t) {
      case 'num': case 'real': {
        this.p++;
        const unit = this.tok.t === 'id' ? UNITS[this.tok.v] : undefined;
        if (unit !== undefined) { this.p++; return { k: 'time', v: t.n! * unit, line }; }
        return t.t === 'num' ? { k: 'num', v: t.n!, line } : { k: 'real', v: t.n!, line };
      }
      case 'char': this.p++; return { k: 'char', v: t.v, line };
      case 'str': this.p++; return { k: 'str', v: t.v, line };
      case 'bits': this.p++; return { k: 'str', v: t.v, bits: true, line };
      case 'id': return this.name();
      default: break;
    }
    if (this.accept('(')) {
      const items: { choices?: Choice[]; e: Expr }[] = [];
      do {
        if (this.accept('others')) { this.expect('=>'); items.push({ choices: [{ others: true }], e: this.expr() }); continue; }
        const e = this.expr();
        if (this.is('=>') || this.is('|') || this.is('to') || this.is('downto')) {
          const choices: Choice[] = [];
          let cur: Expr = e;
          for (;;) {
            if (this.is('to') || this.is('downto')) {
              const dir = this.tok.v as 'to' | 'downto';
              this.p++;
              choices.push({ range: { l: cur, dir, r: this.simple() } });
            } else choices.push({ e: cur });
            if (!this.accept('|')) break;
            cur = this.simple();
          }
          this.expect('=>');
          items.push({ choices, e: this.expr() });
        } else items.push({ e });
      } while (this.accept(','));
      this.expect(')');
      return items.length === 1 && !items[0].choices ? items[0].e : { k: 'agg', items, line };
    }
    return this.fail('a value');
  }

  name(): Expr {
    const line = this.tok.line;
    let id = this.ident('a value');
    while (this.is('.') && (LIBRARIES.has(id.id) || this.packages.has(id.id))) { this.p++; id = this.ident(); }
    let e: Expr = { k: 'name', ...id, line };
    for (;;) {
      if (this.is('.')) { this.p++; e = { k: 'sel', obj: e, field: this.ident('a record field').id, line }; }
      else if (this.is("'")) {
        this.p++;
        if (this.is('(')) { e = { k: 'qual', mark: e, e: this.primary(), line }; continue; }
        const attr = this.tok.v; // "range" is a keyword, so take any word
        if (this.tok.t !== 'id') this.fail('an attribute name');
        this.p++;
        let arg: Expr | undefined;
        if (this.is('(') && ['image', 'pos', 'val', 'succ', 'pred', 'value'].includes(attr)) { this.p++; arg = this.expr(); this.expect(')'); }
        e = { k: 'attr', obj: e, attr, arg, line };
      } else if (this.is('(')) {
        const from = this.p;
        this.p++;
        // A range inside makes it a slice; otherwise it is an index or a call.
        const first = this.accept('open') ? null : this.expr();
        if (first && (this.is('to') || this.is('downto') || this.is('range') || (first.k === 'attr' && /range$/.test(first.attr)))) {
          this.p = from + 1;
          const range = this.rangeSpec();
          this.expect(')');
          e = { k: 'slice', obj: e, range, line };
        } else { this.p = from; e = { k: 'call', fn: e, args: this.assocs(), line }; }
      } else return e;
    }
  }
}

export function parseVhdl(source: string): DesignFile {
  return new Parser(lex(source)).file();
}
