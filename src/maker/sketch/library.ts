/** What a sketch may call, with the types each call takes and gives back. */
import type { Ex, Kit } from './compile.js';
import { INT, type Type } from './parse.js';

type Custom = (args: Ex[], kit: Kit, line: number, raw: Ex[]) => Ex;
export interface Sig {
  ret: string;
  /** Types in order. A ? marks one that may be left out. */
  args?: string[];
  js?: string;
  /** Takes board time, so the sketch may have to pause. */
  waits?: boolean;
  /** Reads the circuit, so it must see the result of the latest pin change. */
  fresh?: boolean;
  custom?: Custom;
  changes?: boolean;
  /** Pass the line, for calls that can go wrong while running. */
  line?: boolean;
  only?: (avr: boolean) => boolean;
}
const sig = (ret: string, args = '', more: Partial<Sig> = {}): Sig => ({ ret, args: args ? args.split(' ') : [], ...more });
const own = (custom: Custom): Sig => ({ ret: 'void', custom });
const VOID: Type = { k: 'void' }, BOOL: Type = { k: 'bool' }, STR: Type = { k: 'str' };
const BYTE = INT(8, false);
const notAvr = (avr: boolean) => !avr;

const need = (args: Ex[], min: number, max: number, name: string, kit: Kit, line: number) => {
  if (args.length < min || args.length > max) kit.fail(line, `${name} takes ${min === max ? min : `${min} to ${max}`} value${max === 1 ? '' : 's'}, but got ${args.length}.`);
};
/** Use a value more than once without working it out more than once. */
const once = (e: Ex, kit: Kit): [string, Ex] => {
  if (e.k !== undefined || kit.plain(e.c)) return ['', e];
  const t = kit.temp(); return [`${t}=${e.c},`, { t: e.t, c: t }];
};
const maths = (js: string, f32 = false): Sig => own((a, kit, line) => {
  need(a, js === 'atan2' || js === 'pow' || js === 'hypot' ? 2 : 1, js === 'atan2' || js === 'pow' || js === 'hypot' ? 2 : 1, js, kit, line);
  const t: Type = f32 ? { k: 'float', bits: 32 } : kit.dbl, xs = a.map((x) => kit.conv(x, t, line)), c = `Math.${js}(${xs.map((x) => x.c).join(',')})`;
  return kit.made(t, t.k === 'float' && t.bits === 32 ? `Math.fround(${c})` : c, xs);
});
const pick = (name: string, op: string): Sig => own((a, kit, line) => {
  need(a, 2, 2, name, kit, line);
  if (!a.every((x) => kit.isNum(x.t))) kit.fail(line, `${name} needs two numbers.`);
  const t = kit.common(a[0].t, a[1].t), xs = a.map((x) => kit.conv(x, t, line, true));
  return kit.made(t, `Math.${op}(${xs.map((x) => x.c).join(',')})`, xs);
});
/** x = change(x), for the bit macros. */
const change = (name: string, count: number, f: (x: Ex, rest: Ex[], kit: Kit, line: number) => Ex): Sig => own((a, kit, line, raw) => {
  need(a, count, count, name, kit, line); return { t: raw[0].t, c: kit.update(raw[0], line, (x) => f(x, a.slice(1), kit, line)) };
});
const one = (kit: Kit) => kit.num(1, kit.ulong);
const isChar = (name: string): Sig => sig('bool', 'int', { js: `is.${name}` });

/** Text that print would show. */
function shown(a: Ex, f: Ex | undefined, kit: Kit, line: number): string {
  const { t } = a;
  if (t.k === 'float') return `R.show(${a.c},${f ? kit.conv(f, kit.int, line).c : 2})`;
  if (t.k === 'void') return kit.fail(line, 'This function gives no value back, so there is nothing to print.');
  if (f) {
    if (!kit.isInt(t)) kit.fail(line, 'Only numbers take a second value, such as HEX or a count of decimals.');
    return `R.base(${a.c},${kit.conv(f, kit.int, line).c})`;
  }
  if (t.k === 'enum' && t.scoped) return kit.fail(line, `A ${t.name} does not print by itself. Write int(...) around it.`);
  if (t.k === 'enum') return `String(${a.c})`;
  if (!kit.isNum(t) && t.k !== 'str' && !kit.isText(t)) return kit.fail(line, t.k === 'ptr' ? 'A whole array cannot be printed at once. Print one element at a time.' : `print does not know how to show a ${kit.typeText(t)}.`);
  return kit.asText(a, line);
}
const print = (end: string): Sig => own((a, kit, line) => {
  need(a, end ? 0 : 1, 2, end ? 'println' : 'print', kit, line); kit.suspends();
  const body = a.length ? shown(a[0], a[1], kit, line) : '""';
  return { t: INT(32, false), c: `(yield* R.Serial.out(${body}${end ? `+${JSON.stringify(end)}` : ''}))` };
});
const write: Sig = own((a, kit, line) => {
  need(a, 1, 2, 'write', kit, line); kit.suspends();
  const c = a.length === 2 ? `R.bytes(${a[0].c},${kit.conv(a[1], kit.int, line).c},${line})` : kit.isText(a[0].t) ? kit.asText(a[0], line) : `R.chr(${kit.conv(a[0], BYTE, line, true).c})`;
  return { t: INT(32, false), c: `(yield* R.Serial.out(${c}))` };
});

/** Check a printf format against its values, then hand both to the runtime. */
function format(fmt: Ex, vals: Ex[], kit: Kit, line: number): string {
  if (fmt.lit !== undefined) {
    const spots = [...fmt.lit.matchAll(/%[-+ #0]*(\*|\d+)?(?:\.(\*|\d+))?(hh|h|ll|l|z)?([a-zA-Z%])/g)].filter((m) => m[4] !== '%');
    const wants = spots.flatMap((m) => [...(m[1] === '*' ? ['*'] : []), ...(m[2] === '*' ? ['*'] : []), m[0]]);
    if (wants.length !== vals.length) kit.fail(line, `This text has ${wants.length} place${wants.length === 1 ? '' : 's'} for values, but ${vals.length} ${vals.length === 1 ? 'was' : 'were'} given.`);
    wants.forEach((w, i) => {
      const { t } = vals[i], kind = w === '*' ? 'd' : w[w.length - 1], long = /l/.test(w);
      if (kind === 's') { if (t.k === 'str') kit.fail(line, '%s needs a char array. Write .c_str() after the String.'); if (!kit.isText(t)) kit.fail(line, `%s needs text, but was given a ${kit.typeText(t)}.`); }
      else if ('fFeEgG'.includes(kind)) { if (t.k !== 'float') kit.fail(line, `${w} needs a decimal number, but was given a ${kit.typeText(t)}.`); if (kit.avr) kit.warn(line, `${w} prints a ? on this board, because its sprintf leaves out decimals. Use dtostrf, or String(value, 2).`); }
      else if ('diuxXoc'.includes(kind)) {
        if (!kit.isInt(t)) kit.fail(line, `${w} needs a whole number, but was given a ${kit.typeText(t)}.`);
        if (kit.avr && t.k === 'int' && t.bits === 32 && !long) kit.fail(line, `${w} reads 16 bits, but this is a long. Write %l${kind}.`);
        if (kit.avr && long && !(t.k === 'int' && t.bits === 32)) kit.fail(line, `${w} reads a 32-bit long, but this is a ${kit.typeText(t)}. Leave out the l, or write long(...).`);
      }
    });
  }
  const list = vals.map((v) => (v.t.k === 'str' ? kit.fail(line, 'A String cannot be used here. Write .c_str() after it.') : kit.isText(v.t) ? `R.text(${v.c})` : v.c));
  return `R.format(${kit.asText(fmt, line)},[${list.join(',')}])`;
}
const text = (e: Ex | undefined, what: string, kit: Kit, line: number): Ex => (e && kit.isText(e.t) ? e : kit.fail(line, `${what} needs a char array here.`));
/** Memory calls count bytes, so turn that into whole elements. */
const count = (p: Ex, n: Ex, name: string, kit: Kit, line: number): string => {
  if (p.t.k !== 'ptr') return kit.fail(line, `${name} needs an array.`);
  const size = p.t.to.k === 'void' ? 1 : kit.sizeOf(p.t.to), c = kit.conv(n, kit.long, line);
  if (c.k !== undefined && c.k % size) kit.warn(line, `${c.k} bytes is not a whole number of ${size}-byte elements. Use sizeof.`);
  return `Math.trunc(${c.c}/${size})`;
};
const deref = (name: string): Sig => own((a, kit, line) => { need(a, 1, 1, name, kit, line); return kit.deref(a[0], line); });
const same: Sig = own((a, kit, line, raw) => { need(a, 1, 1, 'F', kit, line); return raw[0]; });

export const FUNCTIONS: Record<string, Sig> = {
  pinMode: sig('void', 'int int'), digitalWrite: sig('void', 'int int'), analogWrite: sig('void', 'int int'),
  digitalRead: sig('int', 'int', { fresh: true }), analogRead: sig('int', 'int', { fresh: true }),
  analogReference: sig('void', 'int', { js: 'nothing' }), analogReadResolution: sig('void', 'int', { only: notAvr }), analogWriteResolution: sig('void', 'int', { only: notAvr }), analogSetAttenuation: sig('void', 'int', { js: 'nothing', only: notAvr }),
  delay: sig('void', 'ulong', { waits: true }), delayMicroseconds: sig('void', 'uint', { waits: true }), yield: sig('void', '', { waits: true, js: 'pause' }),
  millis: sig('ulong'), micros: sig('ulong'),
  map: sig('long', 'long long long long long', { line: true }),
  constrain: own((a, kit, line) => {
    need(a, 3, 3, 'constrain', kit, line); if (!a.every((x) => kit.isNum(x.t))) kit.fail(line, 'constrain needs three numbers.');
    const t = kit.common(kit.common(a[0].t, a[1].t), a[2].t), [x, lo, hi] = a.map((e) => kit.conv(e, t, line, true)); return kit.made(t, `Math.max(${lo.c},Math.min(${hi.c},${x.c}))`, [x, lo, hi]);
  }),
  min: pick('min', 'min'), max: pick('max', 'max'),
  abs: own((a, kit, line) => { need(a, 1, 1, 'abs', kit, line); if (!kit.isNum(a[0].t)) kit.fail(line, 'abs needs a number.'); const t = kit.promote(a[0].t), x = kit.conv(a[0], t, line); return kit.made(t, kit.wrap(t, `Math.abs(${x.c})`), [x]); }),
  sq: own((a, kit, line) => { need(a, 1, 1, 'sq', kit, line); const [first, x] = once(a[0], kit), r = kit.arith('*', x, x, line); return first ? { t: r.t, c: `(${first}${r.c})` } : r; }),
  round: own((a, kit, line) => {
    need(a, 1, 1, 'round', kit, line); const x = kit.conv(a[0], kit.dbl, line);
    return kit.avr ? kit.made(kit.long, `(Math.sign(${x.c})*Math.floor(Math.abs(${x.c})+0.5)|0)`, [x]) : { t: kit.dbl, c: `R.round(${x.c})` };
  }),
  radians: own((a, kit, line) => { need(a, 1, 1, 'radians', kit, line); return kit.arith('*', a[0], kit.num(Math.PI / 180, kit.dbl), line); }),
  degrees: own((a, kit, line) => { need(a, 1, 1, 'degrees', kit, line); return kit.arith('*', a[0], kit.num(180 / Math.PI, kit.dbl), line); }),
  ...Object.fromEntries(['sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'sqrt', 'pow', 'exp', 'log', 'log10', 'log2', 'floor', 'ceil', 'trunc', 'hypot', 'cbrt', 'sinh', 'cosh', 'tanh'].flatMap((f) => [[f, maths(f)], [`${f}f`, maths(f, true)]])),
  fabs: maths('abs'), fabsf: maths('abs', true),
  fmod: own((a, kit, line) => { need(a, 2, 2, 'fmod', kit, line); const xs = a.map((x) => kit.conv(x, kit.dbl, line)); return kit.made(kit.dbl, `(${xs[0].c}%${xs[1].c})`, xs); }),
  isnan: own((a, kit, line) => { need(a, 1, 1, 'isnan', kit, line); return { t: BOOL, c: `(Number.isNaN(${kit.conv(a[0], kit.dbl, line).c})?1:0)` }; }),
  isinf: own((a, kit, line) => { need(a, 1, 1, 'isinf', kit, line); return { t: BOOL, c: `(Math.abs(${kit.conv(a[0], kit.dbl, line).c})===Infinity?1:0)` }; }),
  random: sig('long', 'long long?'), randomSeed: sig('void', 'ulong'), esp_random: sig('ulong', '', { only: notAvr }),
  tone: sig('void', 'int uint ulong?'), noTone: sig('void', 'int'),
  pulseIn: sig('ulong', 'int int ulong?', { waits: true }), pulseInLong: sig('ulong', 'int int ulong?', { waits: true, js: 'pulseIn' }),
  shiftOut: sig('void', 'int int int byte'), shiftIn: sig('byte', 'int int int'),

  bitRead: own((a, kit, line) => { need(a, 2, 2, 'bitRead', kit, line); return kit.arith('&', kit.arith('>>', a[0], a[1], line), kit.num(1, kit.int), line); }),
  bitSet: change('bitSet', 2, (x, [n], kit, line) => kit.arith('|', x, kit.arith('<<', one(kit), n, line), line)),
  bitClear: change('bitClear', 2, (x, [n], kit, line) => kit.arith('&', x, kit.arith('^', kit.arith('<<', one(kit), n, line), kit.num(0xffffffff, kit.ulong), line), line)),
  bitToggle: change('bitToggle', 2, (x, [n], kit, line) => kit.arith('^', x, kit.arith('<<', one(kit), n, line), line)),
  bitWrite: change('bitWrite', 3, (x, [n, v], kit, line) => ({ t: kit.ulong, c: `R.bitWrite(${kit.conv(x, kit.ulong, line, true).c},${n.c},${kit.conv(v, BOOL, line).c})` })),
  _BV: own((a, kit, line) => { need(a, 1, 1, '_BV', kit, line); return kit.arith('<<', kit.num(1, kit.int), a[0], line); }),
  bit: own((a, kit, line) => { need(a, 1, 1, 'bit', kit, line); return kit.arith('<<', one(kit), a[0], line); }),
  lowByte: own((a, kit, line) => { need(a, 1, 1, 'lowByte', kit, line); return kit.conv(a[0], BYTE, line, true); }),
  highByte: own((a, kit, line) => { need(a, 1, 1, 'highByte', kit, line); return kit.conv(kit.arith('>>', a[0], kit.num(8, kit.int), line), BYTE, line, true); }),
  makeWord: sig('uint', 'byte byte'),

  isDigit: isChar('digit'), isdigit: isChar('digit'), isAlpha: isChar('alpha'), isalpha: isChar('alpha'), isAlphaNumeric: isChar('alnum'), isalnum: isChar('alnum'), isSpace: isChar('space'), isspace: isChar('space'), isWhitespace: isChar('blank'),
  isUpperCase: isChar('upper'), isupper: isChar('upper'), isLowerCase: isChar('lower'), islower: isChar('lower'), isPunct: isChar('punct'), ispunct: isChar('punct'), isHexadecimalDigit: isChar('hex'), isxdigit: isChar('hex'), isPrintable: isChar('print'), isControl: isChar('control'), isAscii: isChar('ascii'),
  toupper: sig('int', 'int'), tolower: sig('int', 'int'), toUpperCase: sig('int', 'int', { js: 'toupper' }), toLowerCase: sig('int', 'int', { js: 'tolower' }),

  strlen: sig('uint', 'text'), strlen_P: sig('uint', 'text', { js: 'strlen' }), strcpy: sig('text', 'text text', { line: true }), strcpy_P: sig('text', 'text text', { line: true, js: 'strcpy' }), strncpy: sig('text', 'text text uint', { line: true }), strcat: sig('text', 'text text', { line: true }), strncat: sig('text', 'text text uint', { line: true }),
  strcmp: sig('int', 'text text'), strncmp: sig('int', 'text text uint'), strcasecmp: sig('int', 'text text'), strchr: sig('text', 'text int'), strrchr: sig('text', 'text int'), strstr: sig('text', 'text text'), strtok: sig('text', 'text text'),
  atoi: sig('int', 'text', { js: 'atol' }), atol: sig('long', 'text'), atof: sig('double', 'text'),
  strtol: own((a, kit, line) => { need(a, 3, 3, 'strtol', kit, line); if (a[1].c !== 'null' && a[1].k !== 0) kit.fail(line, 'Only NULL is supported as the second value of strtol.'); return { t: kit.long, c: `R.strtol(${text(a[0], 'strtol', kit, line).c},${kit.conv(a[2], kit.int, line).c})` }; }),
  itoa: sig('text', 'int text int', { line: true, js: 'ltoa' }), ltoa: sig('text', 'long text int', { line: true }), utoa: sig('text', 'uint text int', { line: true, js: 'ltoa' }), ultoa: sig('text', 'ulong text int', { line: true, js: 'ltoa' }),
  dtostrf: sig('text', 'double int int text', { line: true }),
  sprintf: own((a, kit, line) => { if (a.length < 2) kit.fail(line, 'sprintf needs a char array, then the text to fill in.'); return { t: kit.int, c: `R.put(${text(a[0], 'sprintf', kit, line).c},${format(text(a[1], 'sprintf', kit, line), a.slice(2), kit, line)},-1,${line})` }; }),
  snprintf: own((a, kit, line) => { if (a.length < 3) kit.fail(line, 'snprintf needs a char array, its size, then the text to fill in.'); return { t: kit.int, c: `R.put(${text(a[0], 'snprintf', kit, line).c},${format(text(a[2], 'snprintf', kit, line), a.slice(3), kit, line)},${kit.conv(a[1], kit.long, line).c},${line})` }; }),
  memset: own((a, kit, line) => {
    need(a, 3, 3, 'memset', kit, line); const p = a[0], n = count(p, a[2], 'memset', kit, line), to = p.t.k === 'ptr' ? p.t.to : VOID, v = kit.conv(a[1], BYTE, line, true);
    if (to.k === 'void' || to.k === 'str' || to.k === 'obj' || to.k === 'ptr') return kit.fail(line, 'memset works here on arrays of numbers.');
    if (to.k === 'struct') { if (v.k !== 0) kit.fail(line, 'memset can only clear a struct to 0 here.'); return { t: p.t, c: `R.clear(${p.c},${n},${line})` }; }
    if (to.k === 'float' && v.k !== 0) kit.fail(line, 'memset can only set floats to 0.');
    const each = to.k === 'int' && to.bits > 8 ? kit.wrap(to, `Math.imul(${v.c},${to.bits === 16 ? 0x101 : 0x1010101})`) : kit.conv(v, to, line, true).c;
    return { t: p.t, c: `R.memset(${p.c},${each},${n},${line})` };
  }),
  memcpy: own((a, kit, line) => {
    need(a, 3, 3, 'memcpy', kit, line); const [x, y] = a; if (x.t.k !== 'ptr' || y.t.k !== 'ptr' || kit.typeText(x.t.to) !== kit.typeText(y.t.to)) kit.fail(line, 'memcpy works here between two arrays of the same type.');
    return { t: x.t, c: `R.memcpy(${x.c},${y.c},${count(x, a[2], 'memcpy', kit, line)},${line})` };
  }),
  memcmp: own((a, kit, line) => { need(a, 3, 3, 'memcmp', kit, line); return { t: kit.int, c: `R.memcmp(${a[0].c},${a[1].c},${count(a[0], a[2], 'memcmp', kit, line)},${line})` }; }),
  F: same, PSTR: same,
  pgm_read_byte: deref('pgm_read_byte'), pgm_read_byte_near: deref('pgm_read_byte_near'), pgm_read_word: deref('pgm_read_word'), pgm_read_word_near: deref('pgm_read_word_near'), pgm_read_dword: deref('pgm_read_dword'), pgm_read_float: deref('pgm_read_float'), pgm_read_ptr: deref('pgm_read_ptr'),

  digitalPinToInterrupt: sig('int', 'int'),
  attachInterrupt: own((a, kit, line) => { need(a, 3, 3, 'attachInterrupt', kit, line); return { t: VOID, c: `R.attachInterrupt(${kit.conv(a[0], kit.int, line).c},${kit.interrupts(a[1], line)},${kit.conv(a[2], kit.int, line).c})` }; }),
  detachInterrupt: sig('void', 'int'), noInterrupts: sig('void', '', { js: 'maskInterrupts' }), cli: sig('void', '', { js: 'maskInterrupts' }), interrupts: sig('void', '', { js: 'allowInterrupts' }), sei: sig('void', '', { js: 'allowInterrupts' }),

  ledcSetup: sig('double', 'int double int', { only: notAvr }), ledcAttachPin: sig('void', 'int int', { only: notAvr }), ledcAttach: sig('bool', 'int double int', { only: notAvr }), ledcWrite: sig('void', 'int ulong', { only: notAvr }), ledcWriteTone: sig('double', 'int double', { only: notAvr }), ledcDetachPin: sig('void', 'int', { only: notAvr }), ledcDetach: sig('void', 'int', { only: notAvr, js: 'ledcDetachPin' }),
  dacWrite: sig('void', 'int int', { only: notAvr }), touchRead: sig('int', 'int', { only: notAvr }),
};

const S = (ret: string, args = '', more: Partial<Sig> = {}) => sig(ret, args, more);
export const OBJECTS: Record<string, { type?: boolean; methods: Record<string, Sig> }> = {
  Serial: { methods: {
    begin: S('void', 'ulong int?'), end: S('void'), print: print(''), println: print('\r\n'), write,
    available: S('int'), availableForWrite: S('int'), read: S('int'), peek: S('int'), flush: S('void', '', { waits: true }),
    readString: S('String', '', { waits: true }), readStringUntil: S('String', 'char', { waits: true }), parseInt: S('long', '', { waits: true }), parseFloat: S('float', '', { waits: true }),
    readBytes: S('uint', 'text uint', { waits: true }), readBytesUntil: S('uint', 'char text uint', { waits: true }), find: S('bool', 'text', { waits: true }), setTimeout: S('void', 'ulong'),
    printf: own((a, kit, line) => {
      if (kit.avr) kit.fail(line, 'Serial.printf does not exist on this board. Use sprintf, or several print calls.');
      if (!a.length) kit.fail(line, 'printf needs the text to print.'); kit.suspends(); return { t: kit.int, c: `(yield* R.Serial.out(${format(text(a[0], 'printf', kit, line), a.slice(1), kit, line)}))` };
    }),
  } },
  String: { type: true, methods: {
    String: own((a, kit, line) => {
      need(a, 0, 2, 'String', kit, line); if (!a.length) return { t: STR, c: '""' };
      if (a[0].t.k === 'float') return { t: STR, c: `R.dec(${a[0].c},${a[1] ? kit.conv(a[1], kit.int, line).c : 2})` };
      if (a[1]) { if (!kit.isInt(a[0].t)) kit.fail(line, 'Only numbers take a second value, such as HEX or a count of decimals.'); return { t: STR, c: `R.base(${a[0].c},${kit.conv(a[1], kit.int, line).c})` }; }
      return { t: STR, c: kit.asText(a[0], line) };
    }),
    length: S('uint'), charAt: S('char', 'uint'), indexOf: S('int', 'any uint?'), lastIndexOf: S('int', 'any uint?'), substring: S('String', 'uint uint?'),
    equals: S('bool', 'any'), equalsIgnoreCase: S('bool', 'any'), startsWith: S('bool', 'any uint?'), endsWith: S('bool', 'any'), compareTo: S('int', 'any'),
    toInt: S('long'), toFloat: S('float'), toDouble: S('double', '', { js: 'toFloat' }), c_str: S('text'), isEmpty: S('bool'), reserve: S('bool', 'uint'), toString: S('String'),
    toCharArray: S('void', 'text uint uint?'), getBytes: S('void', 'text uint uint?'),
    concat: S('bool', 'any', { changes: true }), setCharAt: S('void', 'uint char', { changes: true }), remove: S('void', 'uint uint?', { changes: true }), replace: S('void', 'any any', { changes: true }), trim: S('void', '', { changes: true }), toUpperCase: S('void', '', { changes: true }), toLowerCase: S('void', '', { changes: true }),
  } },
  Servo: { type: true, methods: { attach: S('int', 'int int? int?'), write: S('void', 'int'), writeMicroseconds: S('void', 'int'), read: S('int'), readMicroseconds: S('int'), attached: S('bool'), detach: S('void'), setPeriodHertz: S('void', 'int') } },
  WiFi: { methods: {
    mode: S('void', 'int'), begin: S('int', 'String String?'), status: S('int'), isConnected: S('bool'), localIP: S('String'), macAddress: S('String'), scanNetworks: S('int', '', { waits: true }), SSID: S('String', 'int?'), RSSI: S('long', 'int?'), channel: S('int', 'int?'), encryptionType: S('int', 'int'), scanDelete: S('void'), disconnect: S('void', 'bool?'), setHostname: S('void', 'String'),
  } },
  HTTPClient: { type: true, methods: { begin: S('bool', 'String'), GET: S('int', '', { waits: true }), POST: S('int', 'String', { waits: true }), getString: S('String'), addHeader: S('void', 'String String'), setTimeout: S('void', 'int'), end: S('void') } },
  EEPROM: { methods: {
    begin: S('bool', 'int'), commit: S('bool'), length: S('uint'), read: S('byte', 'int'), write: S('void', 'int byte'), update: S('void', 'int byte', { js: 'write' }),
    put: own((a, kit, line) => { need(a, 2, 2, 'put', kit, line); const { t } = a[1]; if (t.k !== 'int' && t.k !== 'float' && t.k !== 'bool') return kit.fail(line, 'EEPROM.put stores one number at a time here.'); return { t: VOID, c: `R.EEPROM.put(${kit.conv(a[0], kit.int, line).c},${a[1].c},${kit.sizeOf(t)},${t.k === 'float'})` }; }),
    get: own((a, kit, line, raw) => { need(a, 2, 2, 'get', kit, line); const { t } = raw[1]; if (t.k !== 'int' && t.k !== 'float' && t.k !== 'bool') return kit.fail(line, 'EEPROM.get reads one number at a time here.'); return { t, c: kit.update(raw[1], line, () => ({ t, c: kit.wrap(t, `R.EEPROM.get(${kit.conv(a[0], kit.int, line).c},${kit.sizeOf(t)},${t.k === 'float'})`) })) }; }),
  } },
};

export const CONSTANTS: Record<string, number> = {
  HIGH: 1, LOW: 0, INPUT: 0, OUTPUT: 1, INPUT_PULLUP: 2, INPUT_PULLDOWN: 3,
  PI: Math.PI, M_PI: Math.PI, HALF_PI: Math.PI / 2, TWO_PI: Math.PI * 2, DEG_TO_RAD: Math.PI / 180, RAD_TO_DEG: 180 / Math.PI, EULER: Math.E,
  DEC: 10, HEX: 16, OCT: 8, BIN: 2, CHANGE: 1, FALLING: 2, RISING: 3, LSBFIRST: 0, MSBFIRST: 1,
  DEFAULT: 1, INTERNAL: 3, EXTERNAL: 0, ADC_11db: 3, SERIAL_8N1: 6, NOT_AN_INTERRUPT: -1,
  WIFI_OFF: 0, WIFI_STA: 1, WIFI_AP: 2, WIFI_AP_STA: 3, WIFI_AUTH_OPEN: 0, WL_IDLE_STATUS: 0, WL_NO_SSID_AVAIL: 1, WL_CONNECTED: 3, WL_CONNECT_FAILED: 4, WL_DISCONNECTED: 6, HTTP_CODE_OK: 200,
};
