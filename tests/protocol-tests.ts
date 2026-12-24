/** Every protocol waveform, read back by a receiver that knows only the wires. */
import * as P from '../src/protocols/encode.js';
import { PROTOCOLS } from '../src/data/protocols.js';
import type { Wave } from '../src/protocols/encode.js';

let passed = 0, failed = 0;
const check = (name: string, ok: boolean, extra: unknown = '') => { if (ok) passed++; else { failed++; console.log('  ✗', name, extra); } };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const at = (w: Wave, lane: string, t: number): number => { const e = w.lanes.find((l) => l.name === lane)!.edges; let v = e[0][1]; for (const [x, y] of e) { if (x > t) break; v = y; } return v; };
const edges = (w: Wave, lane: string, to: 0 | 1) => w.lanes.find((l) => l.name === lane)!.edges.slice(1).filter((e) => e[1] === to).map((e) => e[0]);
const low = (b: number[]) => b.reduce((a, x, i) => a + x * 2 ** i, 0), high = (b: number[]) => b.reduce((a, x) => a * 2 + x, 0);
let seed = 11; const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
const some = (min: number, max: number) => Array.from({ length: min + rnd(max - min + 1) }, () => rnd(256));

/** A UART receiver: find the falling edge, read the middle of each bit. */
function receive(w: Wave, lane: string, bit: number, from = 0, stops = 1): { bytes: number[]; ok: boolean } {
  const bytes: number[] = []; let t = from, ok = true;
  for (;;) {
    const e = w.lanes.find((l) => l.name === lane)!.edges.find((x) => x[0] >= t - 1e-6 && x[1] === 0); if (!e) return { bytes, ok };
    bytes.push(low(Array.from({ length: 8 }, (_, i) => at(w, lane, e[0] + bit * (1.5 + i)))));
    for (let s = 0; s < stops; s++) ok &&= at(w, lane, e[0] + bit * (9.5 + s)) === 1;
    t = e[0] + bit * (9.5 + stops - 1);
  }
}
for (let k = 0; k < 40; k++) {
  const data = some(1, 6), one = data[0], two = data[1] ?? 7;
  for (const baud of [9600, 115200]) { const r = receive(P.uart(data, baud), 'TX', 1e6 / baud); check('UART', same(r.bytes, data) && r.ok, data); }
  check('MIDI', same(receive(P.midi(one, two), 'MIDI', 32).bytes, [0x90, one & 127, two & 127]));
  { const w = P.dmx(data), first = edges(w, 'DMX', 0)[0], up = edges(w, 'DMX', 1)[0]; const r = receive(w, 'DMX', 4, up + 1, 2); check('DMX512', up - first >= 88 && same(r.bytes, [0, ...data]) && r.ok, r); }
  { // LIN: the sum of everything with carries folded in must be FF.
    const id = rnd(0x3c), bit = 1e6 / 19200, w = P.lin(id, data), up = edges(w, 'LIN', 1)[0], r = receive(w, 'LIN', bit, up + 1).bytes, pid = r[1];
    const p = Array.from({ length: 8 }, (_, i) => (pid >> i) & 1); let s = 0; for (const v of r.slice(1)) { s += v; if (s > 255) s -= 255; }
    check('LIN', r[0] === 0x55 && (pid & 63) === id && (p[0] ^ p[1] ^ p[2] ^ p[4]) === p[6] && (p[1] ^ p[3] ^ p[4] ^ p[5] ^ 1) === p[7] && s === 255 && same(r.slice(2, -1), data), r);
  }
  for (let mode = 0; mode < 4; mode++) {
    const w = P.spi(data, mode), t = edges(w, 'SCK', mode === 0 || mode === 3 ? 1 : 0).filter((x) => at(w, 'CS', x) === 0), bits = t.map((x) => at(w, 'MOSI', x - 0.01));
    const steady = t.every((x) => at(w, 'MOSI', x - 0.2) === at(w, 'MOSI', x + 0.2)); // set up before the edge and held after it
    check(`SPI mode ${mode}`, bits.length === data.length * 8 && steady && data.every((v, i) => high(bits.slice(i * 8, i * 8 + 8)) === v), bits.length);
  }
  for (const read of [false, true]) {
    const a = rnd(128), w = P.i2c(a, data, read), rise = edges(w, 'SCL', 1), bits = rise.map((t) => at(w, 'SDA', t + 1)), sda = w.lanes[1].edges.slice(1);
    const illegal = sda.filter(([t]) => at(w, 'SCL', t - 0.01) === 1 && at(w, 'SCL', t + 0.01) === 1).map((e) => e[1]);
    check('I2C', high(bits.slice(0, 7)) === a && bits[7] === Number(read) && data.every((v, i) => high(bits.slice(9 + i * 9, 17 + i * 9)) === v) && same(illegal, [0, 1]) && data.every((_, i) => bits[17 + i * 9] === (read && i === data.length - 1 ? 1 : 0)), illegal);
  }
  { const l = rnd(65536), r = rnd(65536), w = P.i2s(l, r), t = edges(w, 'BCLK', 1), sd = t.map((x) => at(w, 'SD', x)), ws = t.map((x) => at(w, 'WS', x)); const turn = ws.findIndex((v, i) => i > 0 && v === 0 && ws[i - 1] === 1); check('I2S', high(sd.slice(turn + 1, turn + 17)) === l && high(sd.slice(turn + 17, turn + 33)) === r && ws[turn + 16] === 1 && ws[turn + 15] === 0); }
  { const w = P.ps2(data), bits = edges(w, 'CLK', 0).map((t) => at(w, 'DATA', t)); check('PS/2', data.every((v, i) => { const f = bits.slice(i * 11, i * 11 + 11); return f[0] === 0 && low(f.slice(1, 9)) === v && f.slice(1, 10).reduce((a, x) => a + x, 0) % 2 === 1 && f[10] === 1; })); }
  { const w = P.oneWire(data), fall = edges(w, 'DQ', 0), rise = edges(w, 'DQ', 1); const bits = fall.slice(2).map((t) => at(w, 'DQ', t + 15)); check('1-Wire', rise[0] - fall[0] >= 480 && fall[1] - rise[0] >= 15 && fall[1] - rise[0] <= 60 && data.every((v, i) => low(bits.slice(i * 8, i * 8 + 8)) === v)); }
  { const c = rnd(0x1000000), w = P.ws2812([c]), up = edges(w, 'DIN', 1), bits = up.map((t) => at(w, 'DIN', t + 0.6)), v = high(bits); check('WS2812', bits.length === 24 && v === ((((c >> 8) & 255) << 16) | (((c >> 16) & 255) << 8) | (c & 255))); }
  { const a = rnd(0x1000000), w = P.qspi(a, data), t = edges(w, 'SCK', 1), n = t.map((x) => [0, 1, 2, 3].map((i) => at(w, `IO${i}`, x))); check('Quad SPI', high(n.slice(0, 8).map((x) => x[0])) === 0x6b && high(n.slice(8, 32).map((x) => x[0])) === a && data.every((v, i) => low(n[40 + 2 * i]) * 16 + low(n[41 + 2 * i]) === v)); }
  { // JTAG: a full TAP controller, stepped on rising TCK.
    const next: Record<string, [string, string]> = { idle: ['idle', 'selDR'], selDR: ['capDR', 'selIR'], selIR: ['capIR', 'reset'], capIR: ['shIR', 'ex1'], shIR: ['shIR', 'ex1'], ex1: ['pause', 'upd'], upd: ['idle', 'selDR'], capDR: ['x', 'x'], reset: ['idle', 'reset'], pause: ['x', 'x'], x: ['x', 'x'] };
    const ir = rnd(64), w = P.jtag(ir, 6); let s = 'idle'; const got: number[] = []; let updated = false;
    for (const t of edges(w, 'TCK', 1)) { if (s === 'shIR') got.push(at(w, 'TDI', t)); s = next[s][at(w, 'TMS', t)]; if (s === 'upd') updated = true; }
    check('JTAG', got.length === 6 && low(got) === ir && updated && s === 'idle', [s, got]);
  }
  { const a = rnd(4) * 4, v = rnd(65536) * 65536 + rnd(65536), w = P.swd(a, v), bits = edges(w, 'SWCLK', 1).map((t) => at(w, 'SWDIO', t)), odd = (b: number[]) => b.reduce((x, y) => x ^ y, 0); check('SWD', bits[0] === 1 && low(bits.slice(3, 5)) * 4 === a && bits[2] === 1 && odd(bits.slice(1, 5)) === bits[5] && bits[6] === 0 && bits[7] === 1 && same(bits.slice(9, 12), [1, 0, 0]) && low(bits.slice(12, 44)) === v && odd(bits.slice(12, 44)) === bits[44]); }
  { // CAN: drop stuffed bits, then the CRC of everything including the CRC is zero.
    const id = rnd(0x800), w = P.can(id, data), t0 = edges(w, 'CAN', 0)[0], raw = Array.from({ length: 400 }, (_, i) => at(w, 'CAN', t0 + 1 + 2 * i)), bits: number[] = []; const want = 19 + data.length * 8 + 15; let run = 0, prev = -1, i = 0, ok = true;
    while (bits.length < want) { const x = raw[i++]; bits.push(x); run = x === prev ? run + 1 : 1; prev = x; if (run === 5) { const y = raw[i++]; ok &&= y !== x; prev = y; run = 1; } }
    let r = 0; for (const x of bits) { r = (r << 1) | x; if (r & 0x8000) r ^= 0xc599; }
    check('CAN', ok && r === 0 && high(bits.slice(1, 12)) === id && high(bits.slice(15, 19)) === data.length && data.every((v, k3) => high(bits.slice(19 + k3 * 8, 27 + k3 * 8)) === v) && raw[i] === 1 && raw[i + 1] === 0 && raw.slice(i + 2, i + 10).every((x) => x === 1), [r, ok]);
  }
  { // USB: undo the line code, drop stuffed bits, check the CRC residue.
    const w = P.usb(data), bit = 1 / 1.5, t0 = edges(w, 'D+', 1)[0], bits: number[] = []; let prev = 1, ones = 0, ok = true, t = t0 + bit / 2;
    for (;; t += bit) { const p = at(w, 'D+', t), m = at(w, 'D−', t); if (!p && !m) break; ok &&= p !== m; const x = m === prev ? 1 : 0; prev = m; if (ones === 6) { ok &&= x === 0; ones = 0; continue; } bits.push(x); ones = x ? ones + 1 : 0; }
    let c = 0xffff; for (const x of bits.slice(16)) { const f = (c ^ x) & 1; c >>>= 1; if (f) c ^= 0xa001; }
    check('USB', ok && same(bits.slice(0, 8), [0, 0, 0, 0, 0, 0, 0, 1]) && low(bits.slice(8, 16)) === 0xc3 && data.every((v, i) => low(bits.slice(16 + i * 8, 24 + i * 8)) === v) && c === 0xb001, c.toString(16));
  }
}
// Published values.
check('CRC-16/USB of "123456789" is B4C8', P.usbCrc16([...'123456789'].map((c) => c.charCodeAt(0))) === 0xb4c8);
check('CRC-15/CAN of "123456789" is 059E', P.canCrc([...'123456789'].flatMap((c) => Array.from({ length: 8 }, (_, i) => ((c.charCodeAt(0) >> (7 - i)) & 1) as 0 | 1))) === 0x059e);
check('LIN identifier 3C is sent as 3C and 01 as C1', P.linId(0x3c) === 0x3c && P.linId(1) === 0xc1);
check('bytes are read with or without spaces', same(P.readBytes('a5 3C'), [0xa5, 0x3c]) && same(P.readBytes('A53C'), [0xa5, 0x3c]) && P.readBytes('xyz') === null && P.readBytes('123') === null);
// The page's own entries.
for (const p of PROTOCOLS) {
  const w = p.draw(Object.fromEntries(p.fields.map((f) => [f.key, f.value])));
  check(`${p.id} draws its opening values`, typeof w !== 'string', w);
  if (typeof w === 'string') continue;
  check(`${p.id} time runs forward`, w.lanes.every((l) => l.edges.every((e, i) => !i || (e[0] > l.edges[i - 1][0] && e[1] !== l.edges[i - 1][1]))) && w.marks.every((m) => m.to > m.from && m.to <= w.length + 1e-6));
  for (const f of p.fields) if (f.kind !== 'select') check(`${p.id} explains a bad ${f.key}`, typeof p.draw({ ...Object.fromEntries(p.fields.map((g) => [g.key, g.value])), [f.key]: 'zz' }) === 'string');
}
console.log(`protocol tests: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
