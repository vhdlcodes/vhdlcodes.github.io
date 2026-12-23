// The monitor and the waveform record, checked against designs whose
// picture and signals are known exactly. Usage: npm run test:vga
import { readFileSync } from 'node:fs';
import { simulate } from './engine-node.mjs';
import { buildHarness, CLOCK_PERIOD_NS } from '../.vga-test-build/harness.js';
import { decodeVga } from '../.vga-test-build/vga.js';
import { parseVcd } from '../.vga-test-build/vcd.js';
import { newTrace, push, append, indexAt, X, Z } from '../.vga-test-build/trace.js';

let pass = 0, fail = 0;
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; if (!ok) console.log('FAIL', name, extra); };
const board = { switches: 4, keys: 4, leds: 4, sevenSegDigits: 0, family: 'xilinx' };
async function run(src, top, { sw = 0, index = 0, end = 450_000_000, frame = true } = {}) {
  const h = buildHarness(src, top, board);
  const r = await simulate(`${src}\n${h.testbench}`, 'bench_tb',
    { '/work/stim.txt': `0 1 ${sw}\n0 2 0\n`, '/work/uart.txt': '\n' },
    [`+END_NS=${end}`, `+DUMP_NS=${frame ? end : 0}`, ...(frame ? [`+FRAME=${index}`] : [])]);
  if (r.out === undefined) throw new Error(top + ': ' + r.log.slice(0, 900));
  return { ...r, h, status: r.out.match(/@@VGA (\w+)/)?.[1], frame: frame && r.read('/work/vga.txt') ? decodeVga(r.read('/work/vga.txt'), CLOCK_PERIOD_NS) : null };
}
const px = (f, x, y) => [...f.rgba.slice((y * f.width + x) * 4, (y * f.width + x) * 4 + 3)].map((v) => v.toString(16).padStart(2, '0')).join('');

// 1. The example as shipped
const bars = readFileSync(new URL('../examples/vga-bars/vga_bars.sv', import.meta.url), 'utf8');
const want = ['ffffff', 'ffff00', '00ffff', '00ff00', 'ff00ff', 'ff0000', '0000ff', '000000'];
{
  const r = await run(bars, 'vga_bars');
  const f = r.frame?.frame;
  check('bars: frame drawn', !!f, r.status + r.log);
  check('bars: 640 x 480, 800 clocks, 525 lines', f?.mode === '640 × 480' && f.clocksPerLine === 800 && f.linesPerFrame === 525 && f.clocksPerPixel === 1);
  check('bars: every pixel right', f && Array.from({ length: 480 }, (_, y) => y).every((y) => want.every((c, i) => px(f, i * 80, y) === c && px(f, i * 80 + 79, y) === c)));
  check('bars: nothing undefined', f?.undefinedPixels === 0);
  const s = (await run(bars, 'vga_bars', { sw: 0b111 })).frame?.frame;
  check('bars: switches reach the picture', s && want.every((_, i) => px(s, i * 80 + 40, 200) === want[7 - i]));
}

// 2. A one-pixel frame around the picture finds any shift in either direction
const border = ({ ht, hs, hb, w, vt, vs, vb, hgt, div = 1, pol = 0, align = 'line' }) => `
module b(input clk, output vga_hs, output vga_vs, output [3:0] vga_r, output [3:0] vga_g, output [3:0] vga_b);
  reg [3:0] d = 0; reg [11:0] h = 0, v = 0; reg [3:0] fr = 0;
  wire tick = d == ${div - 1};
  always @(posedge clk) begin
    d <= tick ? 0 : d + 1;
    if (tick) begin
      h <= h == ${ht - 1} ? 0 : h + 1;
      if (h == ${ht - 1}) begin v <= v == ${vt - 1} ? 0 : v + 1; if (v == ${vt - 1}) fr <= fr + 1; end
    end
  end
  localparam HS0 = ${ht - hs - hb}, VS0 = ${vt - vs - vb};
  wire hp = h >= HS0 && h < HS0 + ${hs};
  wire vp = ${align === 'line' ? `v >= VS0 && v < VS0 + ${vs}` : `(v > VS0 - 1 || (v == VS0 - 1 && h >= HS0)) && (v < VS0 + ${vs} - 1 || (v == VS0 + ${vs} - 1 && h < HS0))`};
  assign vga_hs = hp ^ ${pol ? "1'b0" : "1'b1"}; assign vga_vs = vp ^ ${pol ? "1'b0" : "1'b1"};
  wire on = h < ${w} && v < ${hgt};
  wire edge_ = h == 0 || h == ${w - 1} || v == 0 || v == ${hgt - 1};
  assign vga_r = {4{on & edge_}}; assign vga_g = on ? fr : 4'd0; assign vga_b = {4{on & ~edge_}};
endmodule`;
const vga = { ht: 800, hs: 96, hb: 48, w: 640, vt: 525, vs: 2, vb: 33, hgt: 480 };
for (const [name, o, mode] of [
  ['640 x 480', vga, '640 × 480'],
  ['640 x 480, clock divided by 2', { ...vga, div: 2 }, '640 × 480'],
  ['640 x 480, vsync aligned with hsync', { ...vga, align: 'sync' }, '640 × 480'],
  ['640 x 480, 521 lines', { ...vga, vt: 521, vb: 29 }, '640 × 480'],
  ['800 x 600, positive sync', { ht: 1056, hs: 128, hb: 88, w: 800, vt: 628, vs: 4, vb: 23, hgt: 600, pol: 1 }, '800 × 600'],
]) {
  const r = await run(border(o), 'b');
  const f = r.frame?.frame;
  check(`${name}: mode`, f?.mode === mode && f.clocksPerPixel === (o.div ?? 1), JSON.stringify({ s: r.status, l: r.log, ...f, rgba: 0 }));
  if (!f) continue;
  const red = (x, y) => px(f, x, y).slice(0, 2) === 'ff', blue = (x, y) => px(f, x, y).slice(4) === 'ff';
  let ok = true;
  for (let y = 0; y < o.hgt; y++) for (const x of [0, 1, o.w - 2, o.w - 1]) { const e = y === 0 || y === o.hgt - 1 || x === 0 || x === o.w - 1; if (red(x, y) !== e || blue(x, y) === e) ok = false; }
  check(`${name}: edge pixels exactly at the edge`, ok, [px(f, 0, 0), px(f, 1, 1), px(f, o.w - 1, o.hgt - 1)].join());
}
{
  const a = (await run(border(vga), 'b', { index: 0 })).frame.frame, b = (await run(border(vga), 'b', { index: 2 })).frame.frame;
  check('later frames can be asked for', (parseInt(px(b, 9, 9).slice(2, 4), 16) - parseInt(px(a, 9, 9).slice(2, 4), 16)) / 17 === 2, px(a, 9, 9) + ' ' + px(b, 9, 9));
  const odd = (await run(border({ ...vga, ht: 500, w: 400, hs: 40, hb: 30, vt: 300, hgt: 250 }), 'b')).frame.frame;
  check('unknown timing shows the whole scan', odd.mode === null && odd.width === 500 && odd.height === 300);
}
// 3. Designs that draw nothing say why
check('undefined counters are named', (await run(bars.replace('hcount = 0', 'hcount').replace('vcount = 0', 'vcount'), 'vga_bars')).status === 'unknown');
check('dead sync is named', (await run('module d(input clk, output vga_hs, output vga_vs, output [3:0] vga_r); assign vga_hs = 1, vga_vs = 1, vga_r = 0; endmodule', 'd')).status === 'still');

// 4. The waveform record is exact, however busy the signal
{
  const r = await run('module c(input clk, output reg [3:0] LD); reg [23:0] count = 0; always @(posedge clk) begin count <= count + 1; LD <= count[17:14]; end endmodule', 'c', { frame: false, end: 4_000_000 });
  const sig = Object.fromEntries(parseVcd(r.read('/work/wave.vcd')).map((s) => [s.name, s.trace]));
  const c = sig.count, k = sig.clk;
  check('every count is recorded', c.n === 40_001 || c.n === 40_000, c.n);
  check('count equals clock edges passed', Array.from({ length: c.n }, (_, i) => i).every((i) => c.v[i] === i && (i === 0 || c.t[i] === 50 + (i - 1) * 100)));
  check('every clock edge is recorded', k.n >= 80_000 && Array.from({ length: k.n - 1 }, (_, i) => i).every((i) => k.v[i] !== k.v[i + 1] && k.t[i + 1] - k.t[i] === 50), k.n);
  check('undefined values survive', sig.LD.v[0] === X);
}
{
  const a = newTrace(); for (let i = 0; i < 1000; i++) push(a, i * 10, i, 100);
  check('a full record drops its oldest part only', a.n <= 100 && a.v[a.n - 1] === 999 && a.since === a.t[0] && a.t[1] - a.t[0] === 10);
  check('before the record nothing is known', indexAt(a, a.since - 1) === -1 && a.v[indexAt(a, 9995)] === 999);
  const b = newTrace(); push(b, 10000, 999); push(b, 10010, Z); append(a, b);
  check('joining records skips repeats', a.v[a.n - 1] === Z && a.v[a.n - 2] === 999);
  const g = newTrace(); push(g, 0, 0); push(g, 5, 1); push(g, 5, 0);
  check('a zero-width glitch is no change', g.n === 1);
}

// 5. The other shipped designs, against the same thing worked out here
const example = (path) => readFileSync(new URL(`../examples/${path}`, import.meta.url), 'utf8');
{
  const src = example('camera-edge/edge_detect.v');
  const pixel = (x, y) => ((x - 200) ** 2 + (y - 240) ** 2 < 12100 ? 220 : x >= 380 && x < 540 && y >= 160 && y < 320 ? 150 : x >> 4);
  const f = (await run(src, 'edge_detect')).frame?.frame;
  // The result comes out one clock after the window's last pixel, so output (x, y) is centred on (x - 2, y - 1).
  const sobel = (x, y) => {
    const g = (i, j) => pixel(x - 2 + i, y - 1 + j);
    const gx = g(1, -1) + 2 * g(1, 0) + g(1, 1) - g(-1, -1) - 2 * g(-1, 0) - g(-1, 1);
    const gy = g(-1, 1) + 2 * g(0, 1) + g(1, 1) - g(-1, -1) - 2 * g(0, -1) - g(1, -1);
    return Math.abs(gx) + Math.abs(gy) > 100;
  };
  let wrong = 0, lit = 0;
  if (f) for (let y = 0; y < 480; y++) for (let x = 0; x < 640; x++) {
    const e = x >= 3 && y >= 2 && sobel(x, y);
    if (e) lit++;
    if ((px(f, x, y) === 'ffffff') !== e) wrong++;
  }
  check('edges: every pixel matches a Sobel filter', f && wrong === 0 && lit > 1000 && f.undefinedPixels === 0, `${wrong} wrong, ${lit} lit`);
  const g = (await run(src, 'edge_detect', { sw: 1 })).frame?.frame;
  check('edges: SW0 shows the picture', g && px(g, 200, 240) === 'dddddd' && px(g, 400, 200) === '999999' && px(g, 630, 10) === '222222');
}
{
  const src = example('pong/pong.v');
  const ballAt = (f) => { for (let y = 0; y < 480; y++) for (let x = 0; x < 640; x++) if (px(f, x, y) === 'ffffff') return `${x},${y}`; };
  const at = async (sw, index) => (await run(src, 'pong', { sw, index })).frame.frame;
  // The monitor locks on at the first vsync, so its frame 0 is the second picture drawn.
  const played = [], lost = [];
  for (const i of [0, 1, 3, 4]) played.push(ballAt(await at(6, i)));
  check('pong: the ball moves and SW 6 returns it', played.join(' ') === '168,144 128,168 48,216 88,240', played.join(' '));
  const miss = await at(0, 4);
  lost.push(px(miss, 5, 5), ballAt(await at(0, 5)));
  check('pong: SW 0 misses, then serves again', lost.join(' ') === '992222 208,120', lost.join(' '));
}
for (const [sw, hz] of [[0, 440], [1, 523.251], [2, 659.255], [3, 880]]) {
  const r = await run(example('audio-tone/tone_gen.v'), 'tone_gen', { sw, frame: false, end: 12_000_000 });
  const sig = Object.fromEntries(parseVcd(r.read('/work/wave.vcd')).map((x) => [x.name, x.trace]));
  const s = sig.sample, ups = [];
  for (let i = 1; i < s.n; i++) if (s.v[i - 1] < 128 && s.v[i] >= 128) ups.push(s.t[i]);
  const got = 1e9 * (ups.length - 1) / (ups.at(-1) - ups[0]);
  const v = [...s.v.slice(0, s.n)].filter((x) => x >= 0);
  check(`tone: SW ${sw} is ${hz} Hz`, Math.abs(got / hz - 1) < 0.005 && Math.max(...v) === 255 && Math.min(...v) === 1, `${got} ${Math.min(...v)}..${Math.max(...v)}`);
}
console.log(`vga and trace tests: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
