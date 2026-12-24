/** Sketch source to tokens, with the C preprocessor applied. */

export class SketchError extends Error {
  constructor(message: string, public line: number) { super(message); this.name = 'SketchError'; }
}

export interface Tok { t: 'id' | 'num' | 'str' | 'chr' | 'op' | 'eof'; v: string; line: number; first: boolean; tight: boolean }

const OPS = ['<<=', '>>=', '...', '::', '->', '++', '--', '<<', '>>', '<=', '>=', '==', '!=', '&&', '||', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '##'];
const ESC: Record<string, number> = { n: 10, r: 13, t: 9, 0: 0, a: 7, b: 8, f: 12, v: 11, '\\': 92, "'": 39, '"': 34, '?': 63 };
/** Text as the bytes a board would hold: one char per UTF-8 byte. */
export const toBytes = (s: string): string => String.fromCharCode(...new TextEncoder().encode(s));

export function lex(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0, line = 1, first = true;
  const push = (t: Tok['t'], v: string, tight: boolean, at = line) => { out.push({ t, v, line: at, first, tight }); first = false; };
  const quoted = (q: string): string => {
    const start = line; let s = ''; i++;
    while (src[i] !== q) {
      if (i >= src.length || src[i] === '\n') throw new SketchError(q === '"' ? 'This text is missing its closing ".' : "This character is missing its closing '.", start);
      if (src[i] === '\\') {
        const c = src[++i]; i++;
        if (c === 'x') { const m = /^[0-9a-fA-F]+/.exec(src.slice(i, i + 8)); if (!m) throw new SketchError('\\x needs hex digits after it.', start); s += String.fromCharCode(parseInt(m[0], 16) & 255); i += m[0].length; }
        else if (/[0-7]/.test(c)) { const m = /^[0-7]{1,3}/.exec(src.slice(i - 1, i + 2))!; s += String.fromCharCode(parseInt(m[0], 8) & 255); i += m[0].length - 1; }
        else if (c === '\n') line++;
        else if (c in ESC) s += String.fromCharCode(ESC[c]);
        else s += toBytes(c);
      } else { const c = String.fromCodePoint(src.codePointAt(i)!); s += toBytes(c); i += c.length; }
    }
    i++; return s;
  };
  while (i < src.length) {
    const c = src[i], tight = i > 0 && !/\s/.test(src[i - 1]);
    if (c === '\n') { line++; i++; first = true; continue; }
    if (/\s/.test(c)) { i++; continue; }
    if (c === '\\' && /^\\\r?\n/.test(src.slice(i, i + 3))) { i = src.indexOf('\n', i) + 1; line++; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') {
      const e = src.indexOf('*/', i + 2); if (e < 0) throw new SketchError('This comment is missing its closing */.', line);
      line += src.slice(i, e).split('\n').length - 1; i = e + 2; continue;
    }
    if (/[A-Za-z_]/.test(c)) { const m = /^\w+/.exec(src.slice(i, i + 200))!; i += m[0].length; push('id', m[0], tight); continue; }
    if (/\d/.test(c) || (c === '.' && /\d/.test(src[i + 1] ?? ''))) {
      const m = /^(0[xX][\da-fA-F']+|0[bB][01']+|(\d[\d']*\.?\d*|\.\d+)([eE][+-]?\d+)?)[uUlLfF]*/.exec(src.slice(i, i + 100))!;
      i += m[0].length;
      if (/[A-Za-z_]/.test(src[i] ?? '')) throw new SketchError(`"${m[0]}${src[i]}" is not a number. Names cannot start with a digit.`, line);
      push('num', m[0].replace(/'/g, ''), tight); continue;
    }
    if (c === '"') { const at = line; push('str', quoted('"'), tight, at); continue; }
    if (c === "'") { const at = line, s = quoted("'"); if (!s) throw new SketchError("There is nothing between these quotes ''.", at); push('chr', s, tight, at); continue; }
    const op = OPS.find((o) => src.startsWith(o, i)) ?? c;
    if (op.length === 1 && !'+-*/%=<>!&|^~?:;,.(){}[]#'.includes(op)) throw new SketchError(`"${String.fromCodePoint(src.codePointAt(i)!)}" does not belong here. Quotes copied from a web page are a common cause.`, line);
    i += op.length; push('op', op, tight);
  }
  first = true; push('eof', '', false);
  return out;
}

interface Macro { params: string[] | null; body: Tok[] }
const HEADERS = new Set(['Arduino.h', 'Servo.h', 'ESP32Servo.h', 'WiFi.h', 'HTTPClient.h', 'EEPROM.h', 'math.h', 'stdint.h', 'stdlib.h', 'string.h', 'stdio.h', 'stdbool.h', 'cmath', 'cstdint', 'cstring', 'cstdlib', 'cstdio', 'avr/pgmspace.h', 'pgmspace.h', 'limits.h']);

export function preprocess(src: string, defined: Record<string, string>): Tok[] {
  const toks = lex(src), macros = new Map<string, Macro>();
  for (const [k, v] of Object.entries(defined)) macros.set(k, { params: null, body: lex(v).filter((t) => t.t !== 'eof') });
  const out: Tok[] = [];
  const gates: { on: boolean; taken: boolean; line: number }[] = [];
  const live = () => gates.every((g) => g.on);

  /** Expand macros in a token list. `hide` stops a macro from expanding inside itself. */
  function expand(list: Tok[], hide: Set<string>): Tok[] {
    const res: Tok[] = [];
    for (let i = 0; i < list.length; i++) {
      const tk = list[i], m = tk.t === 'id' && !hide.has(tk.v) ? macros.get(tk.v) : undefined;
      if (!m) { res.push(tk); continue; }
      const inner = new Set(hide).add(tk.v); let body = m.body;
      if (m.params) {
        if (list[i + 1]?.v !== '(' || list[i + 1].t !== 'op') { res.push(tk); continue; }
        const args: Tok[][] = [[]]; let depth = 0, j = i + 1;
        for (;; j++) {
          const a = list[j]; if (!a) throw new SketchError(`"${tk.v}(" is missing its closing bracket.`, tk.line);
          if (a.t === 'op' && a.v === '(' && depth++ === 0) continue;
          if (a.t === 'op' && a.v === ')' && --depth === 0) break;
          if (a.t === 'op' && a.v === ',' && depth === 1) args.push([]); else args[args.length - 1].push(a);
        }
        if (args.length !== m.params.length && !(m.params.length === 0 && !args[0].length)) throw new SketchError(`${tk.v} takes ${m.params.length} value${m.params.length === 1 ? '' : 's'}, but got ${args.length}.`, tk.line);
        const at = new Map(m.params.map((p, k) => [p, expand(args[k], hide)]));
        body = m.body.flatMap((b) => (b.t === 'id' && at.has(b.v) ? at.get(b.v)! : [b])); i = j;
      }
      res.push(...expand(body.map((b) => ({ ...b, line: tk.line })), inner));
    }
    return res;
  }
  function truth(list: Tok[], line: number): boolean {
    const flat: Tok[] = [];
    for (let i = 0; i < list.length; i++) {
      if (list[i].v !== 'defined') { flat.push(list[i]); continue; }
      const paren = list[i + 1]?.v === '(', name = list[i + (paren ? 2 : 1)]?.v;
      flat.push({ ...list[i], t: 'num', v: macros.has(name) ? '1' : '0' }); i += paren ? 3 : 1;
    }
    const text = expand(flat, new Set()).map((t) => (t.t === 'id' ? '0' : t.t === 'num' ? String(parseInt(t.v)) : t.v)).join(' ');
    if (!/^[\d\s+\-*/%<>=!&|^~?:()]+$/.test(text)) throw new SketchError('This #if condition cannot be worked out.', line);
    try { return !!new Function(`return (${text})`)(); } catch { throw new SketchError('This #if condition cannot be worked out.', line); }
  }

  let run: Tok[] = [];
  const flush = () => { out.push(...expand(run, new Set())); run = []; };
  for (let i = 0; i < toks.length;) {
    const tk = toks[i];
    if (!(tk.first && tk.v === '#' && tk.t === 'op')) { if (tk.t !== 'eof' && live()) run.push(tk); i++; continue; }
    let j = i + 1; while (!toks[j].first) j++;
    const d = toks.slice(i + 1, j), line = tk.line, what = d[0]?.v ?? '', name = d[1]?.v ?? ''; i = j;
    if (what === 'if' || what === 'ifdef' || what === 'ifndef') {
      const on = !live() ? false : what === 'if' ? truth(d.slice(1), line) : macros.has(name) === (what === 'ifdef');
      gates.push({ on, taken: on, line }); continue;
    }
    if (what === 'else' || what === 'elif' || what === 'endif') {
      const g = gates.pop(); if (!g) throw new SketchError(`#${what} has no matching #if.`, line);
      if (what === 'endif') continue;
      const on = !g.taken && live() && (what === 'else' || truth(d.slice(1), line));
      gates.push({ on, taken: g.taken || on, line: g.line }); continue;
    }
    if (!live()) continue;
    if (what === 'define') {
      flush();
      if (d[1]?.t !== 'id') throw new SketchError('#define needs a name.', line);
      if (d[2]?.v === '(' && d[2].tight) {
        const close = d.findIndex((t) => t.v === ')'); if (close < 0) throw new SketchError('This #define is missing a closing bracket.', line);
        macros.set(name, { params: d.slice(3, close).filter((t) => t.v !== ',').map((t) => t.v), body: d.slice(close + 1) });
      } else {
        if (d[2]?.v === '=') throw new SketchError(`#define takes no "=". Write #define ${name} ${d[3]?.v ?? 'value'}.`, line);
        if (d[d.length - 1].v === ';') throw new SketchError(`#define takes no ";" at the end. Write #define ${name} ${d.slice(2, -1).map((t) => t.v).join(' ')}.`, line);
        macros.set(name, { params: null, body: d.slice(2) });
      }
      if (d.some((t) => t.v === '##' || (t.v === '#' && t !== d[0]))) throw new SketchError('# and ## inside a #define are not supported here.', line);
    } else if (what === 'undef') { flush(); macros.delete(name); }
    else if (what === 'include') {
      const file = d[1]?.t === 'str' ? d[1].v : d.slice(2, -1).map((t) => t.v).join('');
      if (!HEADERS.has(file)) throw new SketchError(`The library ${file} is not available on this bench. Built in: Servo, WiFi, HTTPClient and EEPROM.`, line);
    } else if (what === 'error') throw new SketchError(d.slice(1).map((t) => t.v).join(' '), line);
    else if (what !== 'pragma' && what !== '' && what !== 'warning') throw new SketchError(`#${what} is not a known instruction.`, line);
  }
  if (gates.length) throw new SketchError('This #if has no #endif.', gates[0].line);
  flush();
  out.push(toks[toks.length - 1]);
  return out;
}
