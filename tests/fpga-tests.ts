/** The FPGA page's tools, checked against direct evaluation and against each other. Run: npm run test:fpga */
import { readFileSync } from 'node:fs';
import { evalNetlist, synthesise, SynthError } from '../src/fpga/synth.js';
import {
  beside, build, Chip, COLS, DELAY, mapDesign, ROWS, routeDesign, segOf, SIDES, SITES, placeDesign, timeDesign, TRACKS, type Built, type Routed,
} from '../src/fpga/chip.js';
import { BLANK, DESIGNS, fileName } from '../src/fpga/designs.js';
import { prepare } from '../src/lab/project.js';
// @ts-ignore: plain JavaScript that runs Verilog through the site's own simulator
import { simulate } from '../../scripts/engine-node.mjs';

let passed = 0, failed = 0;
const check = (name: string, ok: boolean, extra = '') => { if (ok) passed++; else { failed++; console.log(`  ✗ ${name} ${extra}`); } };
let seed = 7;
const rnd = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
const pick = <T,>(a: T[]) => a[rnd(a.length)];
const fails = (src: string) => { try { build(src); return ''; } catch (e) { return e instanceof SynthError ? `${e.line}: ${e.message}` : `CRASH ${(e as Error).stack}`; } };

/** Everything that must hold for a finished chip. */
function audit(name: string, b: Built): void {
  const { map, place, routes, timing } = b, nb = map.blocks.length;
  const pos = (i: number) => (i < nb ? place.blocks[i] : place.pads[i - nb]);
  const spots = new Set([...place.blocks, ...place.pads].map((p) => `${p.x},${p.y}`));
  check(`${name}: one thing per place`, spots.size === nb + map.pads.length && place.blocks.every((p) => p.x >= 0 && p.x < COLS && p.y >= 0 && p.y < ROWS));
  const owner = new Map<number, string>();
  let bad = '';
  const wanted = new Map<string, number>();
  map.blocks.forEach((x) => x.inputs.forEach((i) => wanted.set(`${i}>${x.id}`, 1)));
  map.pads.forEach((p, i) => { if (p.dir === 'out') wanted.set(`${p.net}>${nb + i}`, 1); });
  const pins = new Set<string>();
  const near = (i: number, seg: number, side?: string) => (side ? [side as 'n'] : SIDES).some((s) => { const c = beside(pos(i), s), g = segOf(seg); return !!c && c.v === g.v && c.x === g.x && c.y === g.y; });
  const corners = (seg: number) => { const g = segOf(seg); return g.v ? [`${g.x},${g.y}`, `${g.x},${g.y + 1}`] : [`${g.x},${g.y}`, `${g.x + 1},${g.y}`]; };
  for (const r of routes as Routed[]) {
    const done = new Set<number>();
    for (const { seg, prev } of r.tree) {
      if (owner.has(seg)) bad ||= `segment ${seg} shared by ${owner.get(seg)} and ${r.net}`;
      owner.set(seg, r.net);
      if (prev < 0 ? !near(r.from, seg) : !done.has(prev) || segOf(prev).t !== segOf(seg).t || !corners(prev).some((c) => corners(seg).includes(c))) bad ||= `${r.net} jumps to ${seg}`;
      done.add(seg);
    }
    for (const s of r.sinks) {
      if (!done.has(s.seg) || !near(s.to, s.seg, s.side)) bad ||= `${r.net} misses ${s.to}`;
      const pin = `${s.to}${s.side}`;
      if (pins.has(pin)) bad ||= `pin ${pin} used twice`;
      pins.add(pin);
      wanted.delete(`${r.net}>${s.to}`);
      let n = 0;
      for (let x = s.seg; x >= 0; x = r.tree.find((t) => t.seg === x)!.prev) n++;
      if (n !== s.length) bad ||= `${r.net} length ${s.length}, walked ${n}`;
    }
  }
  check(`${name}: every connection made, none shared`, !bad && wanted.size === 0, bad || [...wanted.keys()].join());
  // Timing again, by walking every path
  const wire = (net: string, to: number) => routes.find((r) => r.net === net)!.sinks.find((s) => s.to === to)!.length * DELAY.segment + DELAY.pin;
  const back = (net: string, regs: boolean): number => {
    const x = map.blocks.find((q) => q.net === net);
    if (!x) return regs ? -Infinity : DELAY.pad;
    if (x.ff) return DELAY.clockToQ;
    return DELAY.lut + Math.max(x.inputs.length || regs ? -Infinity : 0, ...x.inputs.map((i) => back(i, regs) + wire(i, x.id)));
  };
  if (map.blocks.length < 40) {
    const ends = (regs: boolean) => map.blocks.filter((x) => x.ff).flatMap((x) => x.inputs.map((i) => back(i, regs) + wire(i, x.id) + DELAY.lut + DELAY.setup));
    const worst = Math.max(0, ...ends(false), ...map.pads.flatMap((p, i) => (p.dir === 'out' ? [back(p.net, false) + wire(p.net, nb + i) + DELAY.pad] : [])));
    const clk = Math.max(-Infinity, ...ends(true));
    check(`${name}: slowest paths`, Math.abs(worst - timing.worst.ns) < 1e-9 && (Number.isFinite(clk) ? Math.abs(clk - timing.clock!.ns) < 1e-9 : !timing.clock), `${worst} ${timing.worst.ns} ${clk} ${timing.clock?.ns}`);
  }
}

/** Run the chip and the network side by side with random inputs. */
function follow(name: string, b: Built, steps = 60): void {
  const chip = new Chip(b.map), net = b.map.net;
  let state = Object.fromEntries(net.ffs.map((f) => [f.name, f.init]));
  let bad = '';
  for (let k = 0; k < steps && !bad; k++) {
    const inputs = Object.fromEntries(net.inputs.map((i) => [i.name, rnd(2)]));
    for (const [n, v] of Object.entries(inputs)) chip.inputs.set(n, v);
    chip.settle();
    const { out, next } = evalNetlist(net, inputs, state);
    for (const [n, v] of Object.entries(out)) if (chip.pad(n) !== v) bad = `${n} at step ${k}`;
    state = next; chip.clock();
  }
  check(`${name}: tables do what the gates do`, !bad, bad);
}

/* The examples */
const LANGS = ['sv', 'vhdl'] as const;
for (const id of ['fpga-counter', 'fpga-traffic', 'fpga-alu', 'fpga-uart']) for (const l of LANGS) { const d = DESIGNS.find((x) => x.id === id)!; check(`examples/${id} is the page's ${l} design`, readFileSync(`examples/${id}/${fileName(d, l)}`, 'utf8') === d.text[l]); }
const sourceOf = (file: string, text: string) => { const p = prepare([{ name: file, text }]); if (!p.ok) throw new Error(JSON.stringify(p)); return p.files[p.files.length - 1].text; };
const built = new Map<string, Built>();
for (const d of DESIGNS) for (const l of LANGS) { const name = `${d.id} ${l}`, b = build(sourceOf(fileName(d, l), d.text[l])); built.set(l === 'sv' ? d.id : name, b); audit(name, b); follow(name, b); }
for (const l of LANGS) check(`blank ${l} design builds`, build(sourceOf(l === 'sv' ? 'mine.sv' : 'mine.vhd', BLANK[l])).map.blocks.length === 4);
for (const d of DESIGNS) { // both languages must describe the same machine, and the site's simulator must agree
  const one = built.get(d.id)!, two = built.get(`${d.id} vhdl`)!, a = new Chip(one.map), b = new Chip(two.map);
  const show = (ports: Built['map']['net']['ports']) => JSON.stringify(ports);
  check(`${d.id}: same ports in both languages`, show(one.map.net.ports) === show(two.map.net.ports));
  const ins = one.map.net.ports.filter((p) => p.dir === 'in' && p.name !== 'clk'), outs = one.map.net.ports.filter((p) => p.dir === 'out');
  const steps = Array.from({ length: 80 }, () => ins.map((p) => rnd(2 ** p.bits.length)));
  const see = (c: Chip) => outs.map((p) => [...p.bits].reverse().map((x) => c.pad(x)).join('')).join(' ');
  const mine: string[] = [], other: string[] = [];
  for (const s of steps) for (const [c, out] of [[a, mine], [b, other]] as const) {
    ins.forEach((p, i) => p.bits.forEach((x, k) => { if (c.inputs.has(x)) c.inputs.set(x, (s[i] >> k) & 1); }));
    c.settle(); out.push(see(c)); c.clock();
  }
  check(`${d.id}: SystemVerilog and VHDL behave the same`, mine.join() === other.join());
  for (const l of LANGS) {
    const src = sourceOf(fileName(d, l), d.text[l]), w = (p: { bits: string[] }) => `[${p.bits.length - 1}:0]`, clocked = /\bclk\b/.test(d.text.sv);
    const res = await simulate(`${src}\nmodule tb; reg clk = 0; ${ins.map((p) => `reg ${w(p)} ${p.name} = 0;`).join(' ')} ${outs.map((p) => `wire ${w(p)} ${p.name};`).join(' ')}
${one.map.net.module} u(${[...(clocked ? ['clk'] : []), ...ins.map((p) => p.name), ...outs.map((p) => p.name)].map((x) => `.${x}(${x})`).join(', ')});
initial begin #5; ${steps.map((s) => `${ins.map((p, i) => `${p.name} = ${s[i]};`).join(' ')} #5 $display("=${outs.map(() => '%b').join(' ')}", ${outs.map((p) => p.name).join(', ')}); clk = 1; #5 clk = 0; #5;`).join('\n')} $finish; end endmodule`, 'tb');
    const theirs = (res.out ?? '').split('\n').filter((x: string) => x.startsWith('=')).map((x: string) => x.slice(1));
    check(`${d.id} ${l} matches the simulator`, res.ok && theirs.join() === mine.join(), `${mine.slice(0, 5)} / ${theirs.slice(0, 5)} ${res.log?.slice(0, 300)}`);
  }
}
const run = (id: string, set: Record<string, number>, n: number) => {
  const chip = new Chip(built.get(id)!.map), port = built.get(id)!.map.net.ports.find((p) => p.name === 'LED')!, out: number[] = [];
  for (const [k, v] of Object.entries(set)) chip.inputs.set(k, v);
  chip.settle();
  for (let i = 0; i < n; i++) { out.push(port.bits.reduce((x, b, k) => x + (chip.pad(b) << k), 0)); chip.clock(); }
  return out.join();
};
check('counter counts 0 to 15 and wraps', run('fpga-counter', { SW: 1 }, 18) === '0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,0,1');
check('counter holds', run('fpga-counter', { SW: 0 }, 3) === '0,0,0');
check('counter: four flip-flops, five tables', built.get('fpga-counter')!.map.blocks.length === 5, String(built.get('fpga-counter')!.map.blocks.length));
check('traffic light: red, green twice, amber', run('fpga-traffic', {}, 5) === '4,1,1,2,4');
check('dice runs 1 to 6', run('fpga-dice', { BTN: 1 }, 8) === '1,2,3,4,5,6,1,2', run('fpga-dice', { BTN: 1 }, 8));
{
  const chip = new Chip(built.get('fpga-uart')!.map), bits: number[] = [];
  chip.inputs.set('BTN', 1); chip.settle(); chip.clock();
  for (let i = 0; i < 10; i++) { bits.push(chip.pad('uart_tx')); chip.clock(); }
  check('sender puts "S" on the wire', bits.join('') === '0110010101', bits.join(''));
}
for (let a = 0, bad = 0; a < 256; a++) {
  const c = new Chip(built.get('fpga-multiply')!.map);
  for (let i = 0; i < 8; i++) c.inputs.set(`SW[${i}]`, (a >> i) & 1);
  c.settle();
  const v = Array.from({ length: 8 }, (_, i) => c.pad(`LED[${i}]`) << i).reduce((x, y) => x + y, 0);
  if (v !== (a & 15) * (a >> 4)) bad++;
  if (a === 255) check('multiplier, all 256 products', bad === 0, `${bad}`);
}
{
  const b = built.get('fpga-counter')!, chip = new Chip({ ...b.map, blocks: b.map.blocks.map((x) => ({ ...x, table: [...x.table] })) });
  chip.inputs.set('SW', 1); chip.settle();
  const x = chip.map.blocks.find((q) => q.net === 'count[0]')!;
  x.table[chip.row(x)] ^= 1; chip.clock();
  check('an edited table bit changes the design', chip.pad('LED[0]') === 0);
}

/* Random designs: our gates against the site's Verilog simulator */
const W = [1, 2, 3, 4, 5];
function randomDesign(id: number): string {
  const w = { a: pick(W), b: pick(W), c: 1, q: pick(W), r: pick(W), t: pick(W), u: pick(W), s: pick(W), y: pick(W), z: pick(W) } as Record<string, number>;
  const expr = (from: string[], d = 0): string => {
    const name = () => { const n = pick(from); return w[n] > 1 && !rnd(3) ? (rnd(2) ? `${n}[${rnd(w[n])}]` : (() => { const lo = rnd(w[n]), hi = lo + rnd(w[n] - lo); return `${n}[${hi}:${lo}]`; })()) : n; };
    const k = d > 2 ? rnd(3) : rnd(18);
    const e = () => expr(from, d + 1);
    if (k < 2) return name();
    if (k === 2) { const n = pick(W); return rnd(2) ? `${n}'d${rnd(2 ** n)}` : String(rnd(20)); }
    if (k < 7) return `(${e()} ${pick(['&', '|', '^', '~^', '+', '-', '+', '-'])} ${e()})`;
    if (k === 7) return `(${e()} ${pick(['==', '!=', '<', '<=', '>', '>='])} ${e()})`;
    if (k === 8) return `(${e()} ? ${e()} : ${e()})`;
    if (k === 9) return `${pick(['~', '!', '-', '&', '|', '^', '~&', '~|', '~^'])}${name()}`;
    if (k === 10) return `{${name()}, ${name()}}`;
    if (k === 11) return `(${name()} ${pick(['<<', '>>'])} ${rnd(2) ? rnd(4) : name()})`;
    if (k === 12) return `(${name()} ${pick(['&&', '||', '*'])} ${name()})`;
    if (k === 13) return `{${1 + rnd(3)}{${name()}}}`;
    if (k === 14) return `$signed(${e()})`;
    if (k === 15) return `($signed(${name()}) ${pick(['<', '>=', '+', '-', '>>>', '=='])} ${pick([`$signed(${name()})`, `4'sd${rnd(16)}`, `-${rnd(9)}`])})`;
    if (k === 16) return `${1 + rnd(8)}'(${name()})`; // the simulator widens sums inside a cast, the standard does not
    return `(${name()} ${pick(['/', '%'])} ${2 ** rnd(4)})`;
  };
  const all = ['a', 'b', 'c', 'q', 'r'], more = [...all, 't', 'u'];
  const stmt = (to: string, op: string, from: string[], d = 0): string => {
    const k = d > 1 ? 0 : rnd(4);
    if (k < 2) return `${to} ${op} ${expr(from)};`;
    if (k === 2) return `if (${expr(from)}) begin ${stmt(to, op, from, d + 1)} end else ${stmt(to, op, from, d + 1)}`;
    const s = pick(from);
    return `case (${s}) ${Array.from({ length: Math.min(3, 2 ** w[s]) }, (_, i) => `${w[s]}'d${i}: ${stmt(to, op, from, d + 1)}`).join(' ')} default: ${stmt(to, op, from, d + 1)} endcase`;
  };
  const r = (n: string) => (w[n] > 1 ? `[${w[n] - 1}:0] ` : '');
  return `module d${id}(input clk, input ${r('a')}a, input ${r('b')}b, input c, output ${r('y')}y, output reg ${r('z')}z, output ${r('q')}oq, output ${r('r')}ro);
  reg ${r('q')}q = ${rnd(2 ** w.q)};
  reg ${r('r')}r = 0;
  wire ${r('t')}t = ${expr(all)};
  wire ${r('u')}u;
  reg ${r('s')}s;
  assign u = ${expr([...all, 't'])};
  always @(posedge clk) begin ${rnd(2) ? `if (${expr(more)}) ` : ''}${stmt('q', '<=', more)} end
  always @(posedge clk) begin s = ${expr(more)}; ${rnd(2) ? `if (${expr(all)}) s = ${expr(['s', ...more])};` : ''} r <= ${expr(['s', ...more])}; end
  always @(a, b, c, q, r, t, u) begin z = ${expr(more)}; ${stmt('z', '=', ['z', ...more])} end
  assign y = ${expr(more)};
  assign oq = q; assign ro = r;
endmodule
`;
}
const COUNT = 250, STEPS = 24;
const designs = Array.from({ length: COUNT }, (_, i) => randomDesign(i));
const stim = Array.from({ length: STEPS }, () => ({ a: rnd(32), b: rnd(32), c: rnd(2) }));
const bench = `${designs.join('\n')}
module tb; reg clk = 0; reg [4:0] a, b; reg c; integer k;
${designs.map((_, i) => `  wire [4:0] y${i}, z${i}, q${i}, r${i}; d${i} u${i}(.clk(clk), .a(a), .b(b), .c(c), .y(y${i}), .z(z${i}), .oq(q${i}), .ro(r${i}));`).join('\n')}
  task show; begin ${designs.map((d, i) => { const p = (n: string) => { const m = d.match(new RegExp(`output (?:reg )?(?:\\[(\\d+):0\\] )?${n}[,)]`))!; return m[1] ? `[${m[1]}:0]` : '[0]'; }; return `$display("%b %b %b %b", y${i}${p('y')}, z${i}${p('z')}, q${i}${p('oq')}, r${i}${p('ro')});`; }).join('\n')} end endtask
  initial begin
${stim.map((s) => `    a = ${s.a}; b = ${s.b}; c = ${s.c}; #5 show; clk = 1; #5 clk = 0;`).join('\n')}
    $finish; end
endmodule`;
const sim = await simulate(bench, 'tb');
check('the simulator accepts every random design', sim.ok, sim.log?.slice(0, 600));
if (sim.ok) {
  const lines = sim.out.trim().split('\n').filter((l: string) => /^[01xz ]+$/.test(l));
  let differ = 0, first = '', chips = 0, tooBig = 0;
  designs.forEach((src, i) => {
    let net;
    try { net = synthesise(src); } catch (e) { differ++; first ||= `${(e as Error).message}\n${src}`; return; }
    let state: Record<string, number> = Object.fromEntries(net.ffs.map((f) => [f.name, f.init]));
    for (let k = 0; k < STEPS; k++) {
      const s = stim[k] as Record<string, number>;
      const inputs = Object.fromEntries(net.inputs.map(({ name }) => { const m = name.match(/^(\w)(?:\[(\d)\])?$/)!; return [name, (s[m[1]] >> Number(m[2] ?? 0)) & 1]; }));
      const { out, next } = evalNetlist(net, inputs, state);
      const text = ['y', 'z', 'oq', 'ro'].map((p) => [...net.ports.find((x) => x.name === p)!.bits].reverse().map((b) => out[b]).join('')).join(' ');
      if (text !== lines[k * COUNT + i]) { if (!differ++) first = `step ${k}: ${text} / simulator ${lines[k * COUNT + i]}\n${src}`; break; }
      state = { ...state, ...next };
    }
    if (i % 5 === 0) {
      const map = mapDesign(net);
      check(`random ${i}: tables have at most four inputs`, map.blocks.every((x) => x.inputs.length <= 4 && new Set(x.inputs).size === x.inputs.length));
      if (map.blocks.length > SITES || map.pads.length > 34) { tooBig++; return; }
      const { frames, result } = placeDesign(map);
      try {
        const routes = routeDesign(map, result), b: Built = { map, frames, place: result, routes, timing: timeDesign(map, routes) };
        chips++; audit(`random ${i}`, b); follow(`random ${i}`, b, 30);
      } catch (e) { if (!(e instanceof SynthError)) throw e; tooBig++; }
    }
  });
  check(`${COUNT} random designs match the simulator`, differ === 0, `${differ} differ\n${first}`);
  check(`random designs that fit were built (${chips} built, ${tooBig} too big)`, chips > 20);
}

/* VHDL, through the site's translator, against the same simulator */
const V = (name: string, decls: string, body: string) => `library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;
entity ${name} is port (clk : in std_logic; a, b : in std_logic_vector(3 downto 0); y : out std_logic_vector(5 downto 0)); end entity;
architecture rtl of ${name} is
${decls}
begin
${body}
end architecture;
`;
const clk = (x: string) => `process (clk) begin if rising_edge(clk) then ${x} end if; end process;`;
const vhdl = [
  V('v0', 'signal n : integer range 0 to 9 := 3;', `${clk("if a(0) = '1' then if n = 9 then n <= 0; else n <= n + 1; end if; end if;")} y <= std_logic_vector(to_unsigned(n, 6));`),
  V('v1', 'signal s : signed(5 downto 0) := (others => \'0\');', `${clk('if signed(a) < signed(b) then s <= s + signed(a); else s <= s - resize(signed(b), 6); end if;')} y <= std_logic_vector(s);`),
  V('v2', 'type st is (idle, run, stop); signal s : st := idle; signal c : unsigned(2 downto 0) := "000";', `${clk("case s is when idle => if a = \"1010\" or b(0) = '1' then s <= run; end if; when run => c <= c + 1; if c = 5 then s <= stop; end if; when stop => s <= idle; end case;")} y <= "001" & std_logic_vector(c) when s = run else "110" & std_logic_vector(c);`),
  V('v3', '', "process (a, b) variable t : unsigned(5 downto 0); begin t := resize(unsigned(a), 6); if unsigned(b) > 7 then t := t + unsigned(b); else t := shift_left(t, 2); end if; y <= std_logic_vector(t xor \"000101\"); end process;"),
  V('v4', 'signal r : std_logic_vector(5 downto 0) := "100000";', `${clk("if b(3) = '1' then r <= \"100000\"; else r <= r(0) & (r(5) xor r(0)) & r(4 downto 1); end if;")} y <= r;`),
  V('v5', 'signal p : unsigned(7 downto 0);', 'p <= unsigned(a) * unsigned(b); with a(1 downto 0) select y <= std_logic_vector(p(5 downto 0)) when "00", std_logic_vector(p(7 downto 2)) when "01", (others => b(2)) when others;'),
];
for (const [i, text] of vhdl.entries()) {
  const src = sourceOf(`v${i}.vhd`, text);
  let b: Built;
  try { b = build(src); } catch (e) { check(`VHDL design ${i}`, false, `${(e as Error).message}\n${src}`); continue; }
  audit(`VHDL ${i}`, b); follow(`VHDL ${i}`, b);
  const st = Array.from({ length: 60 }, () => [rnd(16), rnd(16)]);
  const res = await simulate(`${src}\nmodule tb; reg clk = 0; reg [3:0] a = 0, b = 0; wire [5:0] y; v${i} u(clk, a, b, y);
initial begin #5; ${st.map(([a, c]) => `a = ${a}; b = ${c}; #5 $display("%b", y); clk = 1; #5 clk = 0; #5;`).join('\n')} $finish; end endmodule`, 'tb');
  const chip = new Chip(b.map), mine = st.map(([a, c]) => {
    for (let k = 0; k < 4; k++) { if (chip.inputs.has(`a[${k}]`)) chip.inputs.set(`a[${k}]`, (a >> k) & 1); if (chip.inputs.has(`b[${k}]`)) chip.inputs.set(`b[${k}]`, (c >> k) & 1); }
    chip.settle();
    const v = [5, 4, 3, 2, 1, 0].map((k) => chip.pad(`y[${k}]`)).join('');
    chip.clock(); return v;
  });
  const theirs = res.out.trim().split('\n').filter((l: string) => /^[01xz]{6}$/.test(l));
  check(`VHDL design ${i} matches the simulator`, res.ok && mine.join() === theirs.join(), `${mine.slice(0, 6)} / ${theirs.slice(0, 6)} ${res.log?.slice(0, 200)}`);
}

/* SystemVerilog, feature by feature, against the simulator */
const SV = (body: string, before = '') => `${before}module s(input logic clk, input logic [3:0] a, b, output logic [5:0] y);\n${body}\nendmodule : s\n`;
/** Name, design and, where the site's simulator does not know the feature, the same thing in plain Verilog. */
const sv: [string, string, string?][] = [
  ['enumeration with two processes', SV(`  typedef enum logic [1:0] {IDLE, LOAD = 2, RUN} st; st state = IDLE, next; logic [5:0] n = 0;
  always_ff @(posedge clk) begin state <= next; if (state == RUN) n <= n + a; end
  always_comb begin next = state; unique case (state) IDLE: if (a[0]) next = LOAD; LOAD: next = RUN; RUN: if (b > 9) next = IDLE; default: next = IDLE; endcase end
  assign y = n ^ {4'b0, state};`)],
  ['enumeration without a typedef', SV('  enum logic [2:0] {A, B, C} s = A; always_ff @(posedge clk) case (s) A: if (a[1]) s <= B; B: s <= C; default: s <= A; endcase assign y = {3\'b101, s};')],
  ['typedef outside the module, port types, a cast', `typedef logic [3:0] nib;\nmodule s(input logic clk, input nib a, b, output logic [5:0] y);\n  nib t; assign t = nib'(a + b); assign y = 6'(t) + 6'd1;\nendmodule`],
  ['a loop that reverses', SV('  always_comb begin y = 0; for (int i = 0; i < 4; i++) y[3 - i] = a[i] ^ b[i]; end')],
  ['a loop that counts ones, downwards', SV('  always_comb begin y = \'0; for (int i = 3; i >= 0; i--) if (a[i]) y += 6\'d3; else y -= 6\'(b[i]); end')],
  ['nested loops', SV('  always_comb begin y = 0; for (int i = 0; i < 4; i += 1) for (int j = 0; j < 2; ++j) y = y + (a[i] & b[i ^ j]); end')],
  ['block signals', SV(`  always_comb begin : first logic [4:0] sum; sum = a + b; y = sum; end : first
  logic [4:0] t; always_comb begin logic sum; sum = a[0]; t = sum; end`), 'module s(input clk, input [3:0] a, b, output [5:0] y); assign y = a + b; endmodule'],
  ['automatic values in a clocked block', SV(`  logic [5:0] q = 5; always_ff @(posedge clk) begin automatic logic [4:0] sum = a - b; q <= q + sum; if (q[0]) q <= {sum, 1'b1}; end assign y = q;`),
    `module s(input clk, input [3:0] a, b, output [5:0] y); reg [5:0] q = 5; wire [4:0] sum = a - b; always @(posedge clk) if (q[0]) q <= {sum, 1'b1}; else q <= q + sum; assign y = q; endmodule`],
  ['inside', SV('  assign y = {a inside {1, 3, [6:9]}, b inside {[4\'d2:a]}, !(a inside {b}), 3\'b010};'), 'module s(input clk, input [3:0] a, b, output [5:0] y); assign y = {a == 1 || a == 3 || (a >= 6 && a <= 9), b >= 2 && b <= a, a != b, 3\'b010}; endmodule'],
  ['increments and compound assignment', SV('  logic [5:0] q = 0; always_ff @(posedge clk) begin q++; if (a[0]) q ^= 6\'h2a; if (b[0]) q <<= 1; q |= 6\'(b[3:2]); end assign y = q;')],
  ['int, byte, signed casts and $clog2', SV('  localparam int N = 12; localparam W = $clog2(N); byte t; int u; assign t = signed\'(a) * 3; assign u = t - b; logic [W-1:0] v; assign v = W\'(u); assign y = {u < 0, 1\'(t), v};')],
  ['fill bits', SV('  logic [3:0] m; assign m = a == \'1 ? \'1 : \'0; assign y = {m, b == \'1, |b} & \'1;')],
  ['indexed parts', SV('  logic [7:0] w; assign w = {a, b}; assign y = w[2 +: 3] + w[7 -: 4]; ')],
  ['parameters with types', `module s #(parameter int STEP = 3, parameter logic [3:0] TOP = 4'd11)(input logic clk, input logic [3:0] a, b, output logic [5:0] y);\n  logic [3:0] n = 0; always_ff @(posedge clk) if (n >= TOP) n <= 0; else n <= n + STEP; assign y = n + (a & b);\nendmodule`],
  ['priority if', SV('  always_comb priority if (a[3]) y = 1; else if (b[3]) y = a; else y = b - a;'), 'module s(input clk, input [3:0] a, b, output [5:0] y); assign y = a[3] ? 6\'d1 : b[3] ? a : b - a; endmodule'],
];
for (const [name, src, plain] of sv) {
  let b: Built;
  try { b = build(src); } catch (e) { check(`SystemVerilog: ${name}`, false, `${(e as SynthError).line}: ${(e as Error).message}\n${src}`); continue; }
  audit(name, b); follow(name, b);
  const st = Array.from({ length: 90 }, () => [rnd(16), rnd(16)]);
  const res = await simulate(`${plain ?? src}\nmodule tb; reg clk = 0; reg [3:0] a = 0, b = 0; wire [5:0] y; s u(clk, a, b, y);
initial begin #5; ${st.map(([p, q]) => `a = ${p}; b = ${q}; #5 $display("%b", y); clk = 1; #5 clk = 0; #5;`).join('\n')} $finish; end endmodule`, 'tb');
  const chip = new Chip(b.map), mine = st.map((v) => {
    for (let k = 0; k < 4; k++) for (const [i, p] of ['a', 'b'].entries()) if (chip.inputs.has(`${p}[${k}]`)) chip.inputs.set(`${p}[${k}]`, (v[i] >> k) & 1);
    chip.settle();
    const out = [5, 4, 3, 2, 1, 0].map((k) => chip.pad(`y[${k}]`)).join('');
    chip.clock(); return out;
  });
  const theirs = (res.out ?? '').trim().split('\n').filter((l: string) => /^[01xz]{6}$/.test(l)), at = mine.findIndex((x, i) => x !== theirs[i]);
  check(`SystemVerilog: ${name}`, res.ok && at < 0, `step ${at}: ${mine[at]} / ${theirs[at]} ${res.log?.slice(0, 400)}`);
}

/* Mistakes are explained, with the line */
const M = (body: string, ports = 'input clk, input a, output y') => `module m(${ports});\n${body}\nendmodule`;
for (const [src, say] of [
  [M('assign y = b;'), '2: b is not declared'], [M('assign y = a'), '3: Expected ";"'], [M('assign y = a; assign y = clk;'), 'driven twice'],
  [M('wire n; assign n = n ^ a; assign y = n;'), 'depends on itself'], [M('reg q; always @* if (a) q = 1; assign y = q;'), 'every path'],
  [M('reg [7:0] m[0:3]; assign y = a;'), 'Memories'], [M('foo u(a, y);'), 'another module'], [M('assign y = clk;\nreg q; always @(posedge clk) q <= a;'), 'clock runs on its own'],
  [M('always @(posedge clk or posedge a) ;'), 'one clock edge'], [M('assign a = 1;'), 'is an input'], [M('wire w; assign y = w;'), 'Nothing drives w'],
  [M('initial #5 y = 1;'), 'Delays'], [M('wire [3:0] v = 3; assign y = v[4];'), 'no bit 4'], [M('assign y = a / 3;'), 'Division'], ['', 'starts'], ['module m(input a); endmodule', 'no outputs'],
  [M('struct packed { logic a; } s;'), 'Structures'], [M('logic [1:0][3:0] m; assign y = a;'), 'Arrays'], [M('typedef enum logic {A, B, C} t; assign y = a;'), 'C does not fit'],
  [M('always_comb for (int i = 0; i < 999; i++) y = a;'), 'more than 256'], [M('always_comb for (int i = 0; i < 3; i++) i = 2;'), 'counts the loop'], [M('always_comb begin logic t = a; y = t; end'), 'automatic'],
  [M('foo_t s; assign y = a;'), 'another module'], ['package p; endpackage', 'Packages'],
  [M('reg [31:0] c = 0; always @(posedge clk) c <= c * c + a; assign y = c[31];'), 'chip has 70'], [M('assign y = $random;'), '$random'], [M('assign y = é;'), 'does not belong'],
] as const) { const got = fails(src); check(`explains ${JSON.stringify(say)}`, got.includes(say), got || 'accepted'); }
const twice = [build(DESIGNS[3].text.sv), build(DESIGNS[3].text.sv)].map((b) => JSON.stringify(b.place.blocks));
check('the same design always lands in the same place', twice[0] === twice[1]);
console.log(DESIGNS.map((d) => { const b = built.get(d.id)!; return `${d.id}: ${b.map.gates} gates, ${b.map.blocks.length} blocks, wire ${b.frames[0].wire} to ${b.place.wire}, ${b.timing.worst.ns.toFixed(1)} ns, clock ${b.timing.clock?.ns.toFixed(1) ?? 'none'}`; }).join('\n'), TRACKS);
console.log(`fpga tests: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
