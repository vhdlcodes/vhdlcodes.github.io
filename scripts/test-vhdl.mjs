// VHDL front end tests. The designs in tests/vhdl print what they compute;
// the .expected files hold what GHDL 6.1.0 printed for the same source.
// To record again: GHDL=/path/to/ghdl npm run test:vhdl
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { translateVhdl } from '../.vhdl-test-build/lab/vhdl/translate.js';
import { prepare, listModules } from '../.vhdl-test-build/lab/project.js';
import { parseTopPorts } from '../.vhdl-test-build/lab/harness.js';
import { encodeShare, decodeShare, cleanName, STARTERS } from '../.vhdl-test-build/lab/workspace.js';
import { LAB_DESIGNS } from '../.vhdl-test-build/fpga/lab-designs.js';
import { simulate } from './engine-node.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const DIR = join(ROOT, 'tests/vhdl');
let pass = 0, fail = 0;
const check = (name, ok, extra = '') => { if (ok) pass++; else { fail++; console.log('FAIL', name, extra); } };

// The bench shows U, W and - as X.
const norm = (m) => m.toLowerCase().replace(/(?<![a-z])[uxw01z'-]+(?![a-z])/g, (x) => x.replace(/[uw]/g, 'x'));
function record(ghdl, file) {
  const dir = mkdtempSync(join(tmpdir(), 'vhdl-'));
  try {
    const run = (...a) => execFileSync('sh', ['-c', '"$0" "$@" 2>&1', ghdl, a[0], '--std=08', ...a.slice(1)], { cwd: dir, encoding: 'utf8' });
    run('-a', file); run('-e', 'tb');
    return run('-r', 'tb', '--stop-time=100us', '--ieee-asserts=disable').split('\n')
      .map((l) => l.match(/\((?:report|assertion) \w+\): (.*)/)?.[1]).filter((l) => l !== undefined).map(norm);
  } finally { rmSync(dir, { recursive: true }); }
}

let lines = 0;
for (const f of readdirSync(DIR).filter((n) => n.endsWith('.vhd'))) {
  const src = readFileSync(join(DIR, f), 'utf8');
  const expectedFile = join(DIR, f.replace(/vhd$/, 'expected'));
  if (process.env.GHDL) writeFileSync(expectedFile, record(process.env.GHDL, join(DIR, f)).join('\n') + '\n');
  const expected = readFileSync(expectedFile, 'utf8').trimEnd().split('\n');
  const t = translateVhdl(src, 'tb');
  check(`${f} translates`, t.ok, JSON.stringify(t.errors));
  if (!t.ok) continue;
  const got = (await simulate(t.verilog, t.top)).out.split('\n')
    .map((l) => l.match(/^(?:note|warning|error) \(line \d+, \d+ ns\): (.*)/)?.[1]).filter((l) => l !== undefined).map(norm);
  // Within one delta cycle VHDL does not fix the order of two processes.
  if (src.startsWith('--sort')) { got.sort(); expected.sort(); }
  const bad = expected.findIndex((x, i) => x !== got[i]);
  check(`${f} matches GHDL`, bad < 0 && got.length === expected.length && got.length > 10, `line ${bad}: ${expected[bad]} / ${got[bad]}`);
  lines += expected.length;
}

// Mistakes: each must be refused, with a useful message.
const H = 'library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;\n';
const E = (body, decl = '', ports = 'clk, a : in std_logic; d : in std_logic_vector(3 downto 0); y : out std_logic; q : out std_logic_vector(3 downto 0)') =>
  `${H}entity e is port (${ports}); end;\narchitecture r of e is\n${decl}\nbegin\n${body}\nend;\n`;
const P = (body, sens = 'clk', decl = '') => E(`process(${sens}) ${decl} begin ${body} end process;`);
for (const [src, want] of [
  [E('y <= a\nq <= d;'), /6: expected ";"/], [E('y <= b;'), /"b" is not declared/], [E('q <= d + 1;'), /unsigned\(x\)/],
  [E('q <= "00000";'), /needs 4 bits, but the value has 5/], [E("q <= '0';"), /double quotes/], [E('y <= 1;'), /with quotes/],
  [P('if d then y <= a; end if;'), /true or false/], [E("y <= a = '1';"), /'1' when/], [E('y <= a;\ny <= clk;'), /7: y is already driven on line 6/],
  [P('v <= a;', 'clk', 'variable v : std_logic;'), /:= instead of <=/], [P('y := a;'), /<= instead of :=/], [E('a <= clk;'), /is an input/],
  [E('process(clk) begin case s is when A1 => y <= a; end case; end process;', 'type t is (A1, B1); signal s : t;'), /does not cover B1/],
  [P('if rising_edge(clk) then y <= a; end if;', 'a'), /missing from the sensitivity list/],
  ['entity e is port (a : in std_logic); end; architecture r of e is begin end;', /library ieee/], [E('y <= d(4);'), /outside 3 downto 0/],
  [E('process begin y <= a; end process;'), /run forever/], [P("if a = '1' then y <= a; endif;"), /"end if"/], [P("if a = '1' then y <= a; elseif a = '0' then y <= a; end if;"), /"elsif"/],
  [E('u : entity work.nope port map (a);'), /no entity called "nope"/], [E('// hi\ny <= a;'), /start with --/], [E('', '', 'p : inout std_logic'), /inout/],
  [E('', 'procedure p is begin null; end;'), /procedures are not supported/], ['', /no entity/], [`${H}entity e is port (a : in std_logic`, /expected/], ['hello world', /expected entity/],
]) {
  const r = translateVhdl(src);
  const said = r.errors.map((e) => `${e.line}: ${e.message}`).join(' | ');
  check(`refuses: ${want}`, !r.ok && want.test(said), said);
}

// Projects: languages, tops, line numbers across files.
const vhd = (name, text) => ({ name, text });
const half = `${H}entity half is port (a, b : in std_logic; s : out std_logic); end;\narchitecture r of half is begin s <= a xor b; end;\n`;
const two = `${H}entity two is port (SW : in std_logic_vector(1 downto 0); LED : out std_logic); end;\narchitecture r of two is begin\nu : entity work.half port map (SW(0), SW(1), LED); end;\n`;
for (const order of [[half, two], [two, half]]) {
  const p = prepare(order.map((t, i) => vhd(`f${i}.vhd`, t)));
  check('top found in either file order', p.ok && p.top === 'two', JSON.stringify(p));
}
let p = prepare([vhd('a.vhd', half), vhd('b.vhd', two.replace('SW(1), LED', 'SW(2), LED'))]);
check('error is placed in the right file', !p.ok && p.problems[0].file === 'b.vhd' && p.problems[0].line === 4, JSON.stringify(p));
p = prepare([vhd('a.vhd', half), vhd('t.v', 'module t(input [1:0] SW, output LED); half u(.a(SW[0]), .b(SW[1]), .s(LED)); endmodule')]);
check('Verilog top may use a VHDL entity', p.ok && p.top === 't' && p.files.length === 2, JSON.stringify(p));
if (p.ok) check('mixed design compiles', (await simulate(p.files.map((f) => f.text).join('\n'), 't')).ok);
check('empty project explains itself', !prepare([vhd('a.v', '')]).ok);
check('comments and strings do not count as uses', listModules([vhd('a.v', 'module a; endmodule // a b(\nmodule c; initial $display("a u("); endmodule')]).tops.join() === 'a,c');

// Port widths that depend on parameters.
const widths = (src, top = 'm') => parseTopPorts(src, top).map((x) => `${x.name}${x.width}`).join();
check('parameter widths', widths('module m #(parameter W=8, D=1<<W)(input clk, input [W-1:0] a, output reg [$clog2(D)-1:0] b); endmodule') === 'clk1,a8,b8');
check('define and body parameter widths', widths("`define N 4\nmodule m(a, b);\n parameter W = `N*2;\n input [W-1:0] a; output [`N:0] b;\nendmodule") === 'a8,b5');
check('other modules do not leak ports', widths('module m(input a); endmodule\nmodule n(b); input [3:0] b; endmodule') === 'a1');

// Starters and share links.
for (const [k, s] of Object.entries(STARTERS)) check(`starter ${k} is buildable`, prepare(s.files).ok);
const link = await encodeShare('My µ design', STARTERS.testbench.files);
const back = await decodeShare(link);
check('share link round trip', back?.name === 'My µ design' && back.files[0].text === STARTERS.testbench.files[0].text && /^[\w-]+$/.test(link));
check('damaged share link is refused', (await decodeShare(link.slice(0, 40))) === null);
check('oversized share link is refused', (await decodeShare(await encodeShare('x', [vhd('a.v', 'a'.repeat(300_000))]))) === null);
check('file names are cleaned', cleanName('../x/a b.vhd') === 'a_b.vhd' && cleanName('a.exe') === null);

// Every VHDL example and every VHDL entity in the examples folder builds.
for (const [d, f] of [['clock-divider', 'clock_divider.vhd'], ['seg7-vhdl', 'seg7_vhdl.vhd']]) {
  const r = prepare([vhd(f, readFileSync(join(ROOT, 'examples', d, f), 'utf8'))]);
  check(`example ${d}`, r.ok && (await simulate(r.files[0].text, r.top)).ok, JSON.stringify(r.problems));
}
for (const [id, d] of Object.entries(LAB_DESIGNS)) {
  for (const [lang, ext] of [['sv', 'sv'], ['vhdl', 'vhd']]) {
  const r = prepare([vhd(`${d.file}.${ext}`, d.text[lang])]);
  check(`FPGA design ${id} in ${lang}`, r.ok && (await simulate(`${r.files.map((f) => f.text).join('\n')}\nmodule t; ${r.top} u(); initial #10 $finish; endmodule`, 't')).ok, JSON.stringify(r.problems));
  }
}
console.log(`${pass} passed, ${fail} failed (${lines} output lines compared with GHDL)`);
process.exit(fail ? 1 : 0);
