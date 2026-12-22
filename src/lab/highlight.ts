// Lightweight HDL syntax highlighter for the Lab editor overlay.
// Zero dependencies (~3 KB): a single-pass tokenizer for VHDL and
// Verilog/SystemVerilog, themed to the OLED bench palette. Static code
// blocks site-wide use Shiki at build time with the matching theme
// (astro.config.mjs); this module only powers the editable Lab source.

export type HdlLanguage = 'vhdl' | 'verilog' | 'systemverilog' | 'text';

export function languageForFile(name: string): HdlLanguage {
  if (/\.vhdl?$/i.test(name)) return 'vhdl';
  if (/\.svh?$/i.test(name)) return 'systemverilog';
  if (/\.v$/i.test(name)) return 'verilog';
  return 'text';
}

// Structural keywords get the teal "architecture" treatment.
const STRUCTURE = new Set([
  'entity', 'architecture', 'component', 'package', 'module', 'endmodule',
  'interface', 'program', 'class', 'process', 'generate', 'function',
  'procedure', 'task', 'begin', 'end', 'port', 'generic', 'configuration',
]);

const KEYWORDS = new Set([
  // VHDL
  'library', 'use', 'is', 'of', 'all', 'signal', 'variable', 'constant',
  'type', 'subtype', 'array', 'record', 'range', 'downto', 'to', 'in', 'out',
  'inout', 'buffer', 'if', 'then', 'elsif', 'else', 'case', 'when', 'others',
  'loop', 'while', 'for', 'wait', 'until', 'after', 'return', 'map', 'open',
  'rising_edge', 'falling_edge', 'event', 'stable', 'assert', 'report',
  'severity', 'null', 'new', 'access', 'shared', 'impure', 'pure', 'body',
  'units', 'label', 'disconnect', 'guarded', 'transport', 'inertial',
  'reject', 'unaffected', 'with', 'select', 'assert', 'attribute', 'alias',
  'file', 'group', 'literal', 'postponed', 'protected', 'context', 'view',
  // Verilog / SystemVerilog
  'always', 'always_ff', 'always_comb', 'always_latch', 'initial', 'assign',
  'wire', 'reg', 'logic', 'bit', 'byte', 'int', 'integer', 'longint',
  'shortint', 'time', 'real', 'realtime', 'genvar', 'parameter', 'localparam',
  'defparam', 'input', 'output', 'inout', 'ref', 'var', 'signed', 'unsigned',
  'posedge', 'negedge', 'edge', 'casex', 'casez', 'endcase', 'default',
  'repeat', 'forever', 'fork', 'join', 'join_any', 'join_none', 'disable',
  'automatic', 'static', 'const', 'typedef', 'enum', 'struct', 'union',
  'packed', 'virtual', 'extends', 'implements', 'super', 'this', 'new',
  'void', 'return', 'break', 'continue', 'do', 'foreach', 'inside', 'dist',
  'constraint', 'rand', 'randc', 'covergroup', 'coverpoint', 'property',
  'sequence', 'assert', 'assume', 'cover', 'clocking', 'modport', 'import',
  'export', 'extern', 'pure', 'context', 'checker', 'endchecker',
  'endinterface', 'endpackage', 'endprogram', 'endclass', 'endfunction',
  'endtask', 'endgenerate', 'endproperty', 'endsequence', 'endclocking',
  'unique', 'priority', 'strong', 'weak', 'pull0', 'pull1', 'supply0',
  'supply1', 'tri', 'wand', 'wor', 'uwire', 'event', 'tagged', 'matches',
  'implies', 'iff', 'throughout', 'within', 'intersect', 'first_match',
  's_always', 's_eventually', 'until', 'until_with', 'accept_on',
  'reject_on', 'sync_accept_on', 'sync_reject_on', 'global', 'let',
  'restrict', 'strong0', 'strong1', 'weak0', 'weak1', 'highz0', 'highz1',
  'cmos', 'rcmos', 'nmos', 'pmos', 'rnmos', 'rpmos', 'tran', 'tranif0',
  'tranif1', 'rtran', 'rtranif0', 'rtranif1', 'buf', 'not', 'and', 'or',
  'xor', 'nand', 'nor', 'xnor', 'bufif0', 'bufif1', 'notif0', 'notif1',
]);

const TYPES = new Set([
  'std_logic', 'std_logic_vector', 'std_ulogic', 'std_ulogic_vector',
  'unsigned', 'signed', 'integer', 'natural', 'positive', 'boolean', 'bit',
  'bit_vector', 'real', 'time', 'string', 'character', 'severity_level',
  'ieee', 'std_logic_1164', 'numeric_std', 'std_logic_arith',
  'std_logic_unsigned', 'std_logic_signed', 'textio', 'math_real',
  'logic', 'wire', 'reg', 'bit', 'byte', 'int', 'longint', 'shortint',
  'genvar', 'event', 'uwire', 'tri', 'wand', 'wor',
]);

const CONSTANTS = new Set(['true', 'false', 'others', 'null', 'open', 'high', 'low']);

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

interface Seg { start: number; end: number; cls: string; text: string }

const TOKEN_RE = new RegExp(
  [
    String.raw`(?<comment>--[^\n]*|\/\/[^\n]*|\/\*[\s\S]*?\*\/)`,
    String.raw`(?<string>"(?:[^"\\]|\\.)*")`,
    String.raw`(?<char>'[01xXzZuUwWlLhH-]')`,
    String.raw`(?<based>\b\d[\d_]*'[sS]?[bBoOdDhH][0-9a-fA-FxXzZ?_]+)`,
    String.raw`(?<attr>'[a-zA-Z_]\w*)`,
    String.raw`(?<sys>\$[a-zA-Z_]\w*)`,
    String.raw`(?<number>\b\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?\b|\b\d[\d_]*#[0-9a-fA-F_.]+#)`,
    String.raw`(?<ident>\\[^\s]+|[a-zA-Z_][\w$]*)`,
    String.raw`(?<op><=|>=|:=|=>|==|!=|===|!==|&&|\|\||<<|>>|\*\*|\+:|-:|[+\-*\/%=<>&|^~!?@#])`,
  ].join('|'),
  'g',
);

function classify(word: string, lang: HdlLanguage): string {
  const w = lang === 'vhdl' ? word.toLowerCase() : word;
  const wl = word.toLowerCase();
  if (STRUCTURE.has(wl)) return 'tok-struct';
  if (TYPES.has(wl)) return 'tok-type';
  if (CONSTANTS.has(wl)) return 'tok-const';
  if (KEYWORDS.has(w) || KEYWORDS.has(wl)) return 'tok-kw';
  if (/^[A-Z][A-Z0-9_]*$/.test(word) && word.length > 1) return 'tok-port';
  return 'tok-ident';
}

/** Find the bracket matching the one at/before caret, if any. */
function bracketPair(text: string, caret: number): [number, number] | null {
  const pairs: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
  const rev: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
  let idx = -1;
  if (caret < text.length && (pairs[text[caret]] || rev[text[caret]])) idx = caret;
  else if (caret > 0 && (pairs[text[caret - 1]] || rev[text[caret - 1]])) idx = caret - 1;
  if (idx < 0) return null;
  const ch = text[idx];
  if (pairs[ch]) {
    let depth = 0;
    for (let i = idx; i < text.length; i++) {
      if (text[i] === ch) depth++;
      else if (text[i] === pairs[ch] && --depth === 0) return [idx, i];
    }
  } else {
    let depth = 0;
    for (let i = idx; i >= 0; i--) {
      if (text[i] === ch) depth++;
      else if (text[i] === rev[ch] && --depth === 0) return [i, idx];
    }
  }
  return null;
}

/** Highlight HDL source to HTML spans. `caret` enables bracket matching. */
export function highlightHdl(text: string, lang: HdlLanguage, caret = -1): string {
  const segs: Seg[] = [];
  let last = 0;
  for (const m of text.matchAll(TOKEN_RE)) {
    const start = m.index ?? 0;
    if (start > last) segs.push({ start: last, end: start, cls: '', text: text.slice(last, start) });
    const g = m.groups ?? {};
    let cls = 'tok-punct';
    if (g.comment) cls = 'tok-comment';
    else if (g.string) cls = 'tok-string';
    else if (g.char || g.based || g.number) cls = 'tok-number';
    else if (g.attr) cls = 'tok-attr';
    else if (g.sys) cls = 'tok-sys';
    else if (g.ident) cls = classify(g.ident, lang);
    else if (g.op) cls = 'tok-op';
    segs.push({ start, end: start + m[0].length, cls, text: m[0] });
    last = start + m[0].length;
  }
  if (last < text.length) segs.push({ start: last, end: text.length, cls: '', text: text.slice(last) });

  const pair = caret >= 0 ? bracketPair(text, caret) : null;
  let html = '';
  for (const s of segs) {
    // Split a segment if a matched bracket falls inside it.
    if (pair && s.start <= pair[1] && s.end > pair[0]) {
      for (let i = 0; i < s.text.length; i++) {
        const pos = s.start + i;
        const ch = esc(s.text[i]);
        if (pos === pair[0] || pos === pair[1]) html += `<span class="tok-bracket">${ch}</span>`;
        else html += s.cls ? `<span class="${s.cls}">${ch}</span>` : ch;
      }
    } else {
      html += s.cls ? `<span class="${s.cls}">${esc(s.text)}</span>` : esc(s.text);
    }
  }
  // Trailing newline so the overlay height matches the textarea.
  return html + '\n';
}
