/**
 * Serial protocols as waveforms. Each encoder returns every level change on
 * every wire, in microseconds, with the fields marked so a reader can follow.
 */
export type Level = 0 | 1;
export interface Lane { name: string; edges: [number, Level][] }
export interface Mark { from: number; to: number; text: string; row: 0 | 1; tone?: 'data' | 'check' | 'extra' }
export interface Wave { lanes: Lane[]; marks: Mark[]; length: number; summary: string }
export interface Field { key: string; label: string; kind: 'bytes' | 'hex' | 'select'; value: string; digits?: number; max?: number; options?: [string, string][]; info: string }
export type Values = Record<string, string>;

export const hex = (v: number, n = 2): string => v.toString(16).toUpperCase().padStart(n, '0');
const lsb = (v: number, n: number): Level[] => Array.from({ length: n }, (_, i) => ((v >>> i) & 1) as Level);
const msb = (v: number, n: number): Level[] => lsb(v, n).reverse();
const xor = (b: Level[]): Level => b.reduce<number>((a, x) => a ^ x, 0) as Level;

/** Reads "A5 3C" or "a53c". Null when it is not hexadecimal. */
export function readBytes(text: string, max = 8): number[] | null {
  const t = text.trim();
  if (!t) return [];
  if (!/^[0-9a-f\s,]+$/i.test(t)) return null;
  const parts = t.split(/[\s,]+/).filter(Boolean).flatMap((p) => (p.length <= 2 ? [p] : p.length % 2 ? ['x'] : p.match(/../g)!));
  const out = parts.map((p) => parseInt(p, 16));
  return out.some(Number.isNaN) || out.length > max ? null : out;
}
export function readHex(text: string, digits: number): number | null {
  const t = text.trim().replace(/^0x/i, '');
  return t && t.length <= digits && /^[0-9a-f]+$/i.test(t) ? parseInt(t, 16) : null;
}

class Bus {
  t = 0;
  lanes: Lane[];
  marks: Mark[] = [];
  constructor(idle: [string, Level][]) { this.lanes = idle.map(([name, v]) => ({ name, edges: [[0, v]] })); }
  set(name: string, v: Level): this {
    const e = this.lanes.find((l) => l.name === name)!.edges, last = e[e.length - 1];
    if (last[1] === v) return this;
    if (last[0] === this.t) { e.pop(); if (e.length && e[e.length - 1][1] === v) return this; }
    e.push([this.t, v]); return this;
  }
  wait(d: number): this { this.t += d; return this; }
  mark(from: number, text: string, row: 0 | 1 = 0, tone?: Mark['tone']): this { this.marks.push({ from, to: this.t, text, row, tone }); return this; }
  done(summary: string): Wave { return { lanes: this.lanes, marks: this.marks, length: this.t, summary }; }
}

/* ---------- one wire, no clock ---------- */
function frame(b: Bus, wire: string, byte: number, bit: number, label: string, stops = 1, tone: Mark['tone'] = 'data') {
  let t = b.t;
  b.set(wire, 0).wait(bit).mark(t, 'start', 1); t = b.t;
  for (const v of lsb(byte, 8)) { const s = b.t; b.set(wire, v).wait(bit).mark(s, String(v), 1); }
  b.mark(t, label, 0, tone); t = b.t;
  b.set(wire, 1).wait(bit * stops).mark(t, 'stop', 1);
}
export function uart(bytes: number[], baud: number): Wave {
  const bit = 1e6 / baud, b = new Bus([['TX', 1]]).wait(2 * bit);
  for (const v of bytes) frame(b, 'TX', v, bit, label(v));
  return b.wait(2 * bit).done(`Each bit lasts ${us(bit)}. Every byte costs ten bits, so the line carries at most ${Math.round(baud / 10).toLocaleString('en')} bytes a second.`);
}
const label = (v: number) => (v > 32 && v < 127 ? `${hex(v)} ‘${String.fromCharCode(v)}’` : hex(v));
const us = (t: number) => (t >= 1000 ? `${+(t / 1000).toPrecision(3)} ms` : t >= 1 ? `${+t.toPrecision(3)} µs` : `${+(t * 1000).toPrecision(3)} ns`);
const NOTES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
export function midi(note: number, velocity: number): Wave {
  const bit = 32, b = new Bus([['MIDI', 1]]).wait(2 * bit), n = note & 127, v = velocity & 127;
  frame(b, 'MIDI', 0x90, bit, '90 note on, channel 1', 1, 'extra'); frame(b, 'MIDI', n, bit, `${hex(n)} ${NOTES[n % 12]}${Math.floor(n / 12) - 1}`); frame(b, 'MIDI', v, bit, `${hex(v)} velocity ${v}`);
  return b.wait(2 * bit).done(`Three bytes at 31,250 baud, ${us(30 * bit)} in all. ${v ? 'The key is down until a matching note off arrives.' : 'A velocity of 0 means note off.'}`);
}
export function dmx(slots: number[]): Wave {
  const b = new Bus([['DMX', 1]]).wait(8); let t = b.t;
  b.set('DMX', 0).wait(176).mark(t, 'break'); t = b.t; b.set('DMX', 1).wait(12).mark(t, 'gap');
  frame(b, 'DMX', 0, 4, '00 start code', 2, 'extra'); slots.forEach((v, i) => frame(b, 'DMX', v, 4, `channel ${i + 1}: ${v}`, 2));
  return b.wait(8).done(`4 µs a bit. A full set of 512 channels takes about ${((176 + 12 + 513 * 44) / 1000).toFixed(1)} ms, so lights can change some 40 times a second.`);
}
export const linId = (id: number): number => { const [a, b, c, d, e, f] = lsb(id, 6); return (id & 63) | ((a ^ b ^ c ^ e) << 6) | ((1 ^ b ^ d ^ e ^ f) << 7); };
export const linSum = (bytes: number[]): number => { let s = 0; for (const v of bytes) { s += v; if (s > 255) s -= 255; } return ~s & 255; };
export function lin(id: number, data: number[]): Wave {
  const bit = 1e6 / 19200, b = new Bus([['LIN', 1]]).wait(2 * bit), pid = linId(id), sum = linSum(id >= 0x3c ? data : [pid, ...data]); let t = b.t;
  b.set('LIN', 0).wait(13 * bit).mark(t, 'break'); t = b.t; b.set('LIN', 1).wait(bit).mark(t, 'gap');
  frame(b, 'LIN', 0x55, bit, '55 sync', 1, 'extra'); frame(b, 'LIN', pid, bit, `${hex(pid)} identifier ${hex(id)}`, 1, 'extra');
  data.forEach((v) => frame(b, 'LIN', v, bit, hex(v))); frame(b, 'LIN', sum, bit, `${hex(sum)} checksum`, 1, 'check');
  return b.wait(2 * bit).done(`19,200 baud. The two top bits of the identifier are parity, which is why ${hex(id)} goes out as ${hex(pid)}.`);
}
export function oneWire(bytes: number[]): Wave {
  const b = new Bus([['DQ', 1]]).wait(40); let t = b.t;
  b.set('DQ', 0).wait(480).mark(t, 'reset'); t = b.t; b.set('DQ', 1).wait(30); b.set('DQ', 0).wait(120).mark(t, 'I am here', 0, 'extra'); b.set('DQ', 1).wait(330);
  for (const v of bytes) { t = b.t; for (const x of lsb(v, 8)) { const s = b.t; b.set('DQ', 0).wait(x ? 6 : 60).set('DQ', 1).wait(x ? 64 : 10).mark(s, String(x), 1); } b.mark(t, `${hex(v)}${v === 0xcc ? ' everyone' : v === 0x44 ? ' measure' : v === 0xbe ? ' read memory' : ''}`, 0, 'data'); }
  return b.wait(40).done('Every bit takes 70 µs. A short dip means 1 and a long one means 0. The thermometer answers the reset by pulling the wire low itself.');
}
export function ws2812(colours: number[]): Wave {
  const b = new Bus([['DIN', 0]]).wait(1);
  for (const c of colours) for (const [name, v] of [['green', (c >> 8) & 255], ['red', (c >> 16) & 255], ['blue', c & 255]] as const) {
    const t = b.t;
    for (const x of msb(v, 8)) { const s = b.t; b.set('DIN', 1).wait(x ? 0.8 : 0.4).set('DIN', 0).wait(x ? 0.45 : 0.85).mark(s, String(x), 1); }
    b.mark(t, `${name} ${v}`, 0, 'data');
  }
  return b.wait(2).done('Every bit is one pulse of 1.25 µs: wide for 1, narrow for 0. Each light keeps the first 24 bits and passes on the rest.');
}

/* ---------- a clock beside the data ---------- */
export function spi(bytes: number[], mode: number): Wave {
  const pol = (mode >> 1) as Level, late = !!(mode & 1), H = 0.5, b = new Bus([['CS', 1], ['SCK', pol], ['MOSI', 0]]).wait(2 * H), on = (1 - pol) as Level;
  b.set('CS', 0); if (late) b.wait(H);
  for (const v of bytes) {
    const t = b.t;
    for (const x of msb(v, 8)) {
      const s = b.t;
      if (late) b.set('SCK', on).set('MOSI', x).wait(H).set('SCK', pol).wait(H);
      else b.set('MOSI', x).wait(H).set('SCK', on).wait(H).set('SCK', pol);
      b.mark(s, String(x), 1);
    }
    b.mark(t, hex(v), 0, 'data');
  }
  b.wait(H).set('CS', 1).set('MOSI', 0).wait(2 * H);
  return b.done(`Mode ${mode}: the clock rests ${pol ? 'high' : 'low'} and the receiver reads on each ${(mode === 0 || mode === 3) ? 'rising' : 'falling'} edge. Here the clock runs at 1 MHz.`);
}
export function qspi(address: number, data: number[]): Wave {
  const H = 0.05, b = new Bus([['CS', 1], ['SCK', 0], ['IO0', 0], ['IO1', 0], ['IO2', 1], ['IO3', 1]]).wait(4 * H).set('CS', 0);
  const tick = (text?: string) => { const s = b.t; b.wait(H).set('SCK', 1).wait(H).set('SCK', 0); if (text !== undefined) b.mark(s, text, 1); };
  let t = b.t; for (const x of msb(0x6b, 8)) { b.set('IO0', x); tick(String(x)); } b.mark(t, '6B read on four wires', 0, 'extra');
  t = b.t; for (const x of msb(address, 24)) { b.set('IO0', x); tick(String(x)); } b.mark(t, `address ${hex(address, 6)}`, 0, 'extra');
  t = b.t; b.set('IO0', 0); for (let i = 0; i < 8; i++) tick(); b.mark(t, 'wait');
  for (const v of data) { t = b.t; for (const n of [v >> 4, v & 15]) { lsb(n, 4).forEach((x, i) => b.set(`IO${i}`, x)); tick(hex(n, 1)); } b.mark(t, hex(v), 0, 'data'); }
  b.wait(H).set('CS', 1).set('IO0', 0).set('IO1', 0).set('IO2', 1).set('IO3', 1).wait(4 * H);
  return b.done('The command and address use one wire. Then the chip answers on four at once, so each byte takes two clocks instead of eight.');
}
export function i2c(address: number, bytes: number[], read = false): Wave {
  const Q = 2.5, b = new Bus([['SCL', 1], ['SDA', 1]]).wait(2 * Q); let t = b.t;
  b.set('SDA', 0).wait(2 * Q).set('SCL', 0).wait(Q).mark(t, 'START', 0, 'extra');
  const bit = (x: Level, text: string) => { const s = b.t; b.set('SDA', x).wait(Q).set('SCL', 1).wait(2 * Q).set('SCL', 0).wait(Q).mark(s, text, 1); };
  const byte = (v: number, text: string, nack = false, tone: Mark['tone'] = 'data') => { t = b.t; for (const x of msb(v, 8)) bit(x, String(x)); b.mark(t, text, 0, tone); t = b.t; bit(nack ? 1 : 0, nack ? '1' : '0'); b.mark(t, nack ? 'NACK' : 'ACK'); };
  byte((address << 1) | (read ? 1 : 0), `address ${hex(address)}, ${read ? 'read' : 'write'}`, false, 'extra');
  bytes.forEach((v, i) => byte(v, hex(v), read && i === bytes.length - 1));
  t = b.t; b.set('SDA', 0).wait(Q).set('SCL', 1).wait(2 * Q).set('SDA', 1).wait(2 * Q).mark(t, 'STOP', 0, 'extra');
  return b.done(`I2C ${read ? 'read' : 'write'}: START, address ${hex(address)}, ${bytes.length} byte${bytes.length === 1 ? '' : 's'}, STOP. ${read ? 'After the address the other chip drives the data, and the reader refuses the last byte to say it has enough.' : 'After every byte the other chip pulls SDA low to say it heard.'} The clock runs at 100 kHz.`);
}
export function i2s(left: number, right: number): Wave {
  const H = 1e6 / (48000 * 32 * 2), b = new Bus([['BCLK', 0], ['WS', 1], ['SD', 0]]);
  // Data follows the word select by one clock, so each sample starts one bit late.
  const bits: Level[] = [0, ...msb(left, 16), ...msb(right, 16)], ws: Level[] = [...Array<Level>(16).fill(0), ...Array<Level>(16).fill(1), 0];
  b.wait(H).set('BCLK', 1).wait(H);
  bits.forEach((x, i) => { const s = b.t; b.set('BCLK', 0).set('WS', ws[i]).set('SD', x).wait(H).set('BCLK', 1).wait(H); if (i) b.mark(s, String(x), 1); });
  const at = (i: number) => (2 + 2 * i) * H;
  b.marks.push({ from: at(1), to: at(17), text: `left ${hex(left, 4)}`, row: 0, tone: 'data' }, { from: at(17), to: at(33), text: `right ${hex(right, 4)}`, row: 0, tone: 'data' });
  b.set('BCLK', 0).wait(H);
  return b.done(`48,000 samples a second, 16 bits each for left and right, needs a ${(48000 * 32 / 1e6).toFixed(3)} MHz clock. Data starts one clock after the word select changes.`);
}
export function ps2(codes: number[]): Wave {
  const Q = 20, b = new Bus([['CLK', 1], ['DATA', 1]]).wait(2 * Q);
  for (const v of codes) {
    const d = lsb(v, 8), t = b.t;
    [0 as Level, ...d, (1 ^ xor(d)) as Level, 1 as Level].forEach((x, i) => { const s = b.t; b.set('DATA', x).wait(Q).set('CLK', 0).wait(2 * Q).set('CLK', 1).wait(Q).mark(s, i === 0 ? 'start' : i === 9 ? 'parity' : i === 10 ? 'stop' : String(x), 1); });
    b.mark(t, `${hex(v)}${KEYS[v] ? ` ${KEYS[v]}` : ''}`, 0, v === 0xf0 ? 'extra' : 'data'); b.wait(2 * Q);
  }
  return b.done('The keyboard makes the clock, at 12.5 kHz here, and the computer reads on each falling edge. Letting go of a key sends F0 and then its code.');
}
const KEYS: Record<number, string> = { 0x1c: 'A', 0x32: 'B', 0x21: 'C', 0x23: 'D', 0x24: 'E', 0x2b: 'F', 0x34: 'G', 0x33: 'H', 0x43: 'I', 0x3b: 'J', 0x42: 'K', 0x4b: 'L', 0x3a: 'M', 0x31: 'N', 0x44: 'O', 0x4d: 'P', 0x15: 'Q', 0x2d: 'R', 0x1b: 'S', 0x2c: 'T', 0x3c: 'U', 0x2a: 'V', 0x1d: 'W', 0x22: 'X', 0x35: 'Y', 0x1a: 'Z', 0x29: 'space', 0x5a: 'enter', 0xf0: 'released' };

/* ---------- debug ports ---------- */
export function jtag(ir: number, bits: number): Wave {
  const H = 0.05, b = new Bus([['TCK', 0], ['TMS', 0], ['TDI', 0]]);
  const step = (tms: Level, tdi: Level, text: string, tone?: Mark['tone']) => { const s = b.t; b.set('TMS', tms).set('TDI', tdi).wait(H).set('TCK', 1).wait(H).set('TCK', 0).mark(s, text, 1, tone); };
  let t = b.t; step(0, 0, 'idle'); step(1, 0, 'pick DR'); step(1, 0, 'pick IR'); step(0, 0, 'capture'); step(0, 0, 'shift'); b.mark(t, 'walk to the instruction register', 0, 'extra');
  t = b.t; lsb(ir, bits).forEach((x, i) => step(i === bits - 1 ? 1 : 0, x, String(x))); b.mark(t, `instruction ${hex(ir, Math.ceil(bits / 4))}`, 0, 'data');
  t = b.t; step(1, 0, 'update'); step(0, 0, 'idle'); b.mark(t, 'make it take effect', 0, 'extra');
  return b.wait(H).done('TMS alone steers a 16-state machine inside the chip. The data goes in lowest bit first, and TMS rises with the last bit to leave.');
}
export function swd(address: number, value: number): Wave {
  const H = 0.125, b = new Bus([['SWCLK', 0], ['SWDIO', 0]]).wait(H), a = (address >> 2) & 3;
  const bit = (x: Level, text: string) => { const s = b.t; b.set('SWDIO', x).wait(H).set('SWCLK', 1).wait(H).set('SWCLK', 0).mark(s, text, 1); };
  let t = b.t; const body: Level[] = [0, 1, (a & 1) as Level, (a >> 1) as Level];
  [1 as Level, ...body, xor(body), 0 as Level, 1 as Level].forEach((x, i) => bit(x, ['start', 'DP', 'read', 'A2', 'A3', 'parity', 'stop', 'park'][i])); b.mark(t, `read debug register ${hex(address & 12, 1)}`, 0, 'extra');
  t = b.t; bit(1, 'turn'); b.mark(t, ''); t = b.t; bit(1, '1'); bit(0, '0'); bit(0, '0'); b.mark(t, 'OK', 0, 'check');
  t = b.t; for (const x of lsb(value, 32)) bit(x, String(x)); b.mark(t, `${hex(value >>> 0, 8)}, lowest bit first`, 0, 'data');
  t = b.t; bit(xor(lsb(value, 32)), 'parity'); b.mark(t, '', 0); bit(1, 'turn');
  return b.set('SWDIO', 0).wait(2 * H).done('One wire carries both directions. The two sides swap at each turn. The tool speaks first, then the chip answers with OK, 32 bits and a parity bit.');
}

/* ---------- buses with more machinery ---------- */
export function canCrc(bits: Level[]): number { let c = 0; for (const x of bits) { const f = x ^ ((c >> 14) & 1); c = (c << 1) & 0x7fff; if (f) c ^= 0x4599; } return c; }
export function can(id: number, data: number[]): Wave {
  const bit = 2, b = new Bus([['CAN', 1]]).wait(3 * bit);
  type Part = [string, Level[], Mark['tone']?];
  const head: Part[] = [['start', [0]], [`id ${hex(id, 3)}`, msb(id, 11), 'extra'], ['flags', [0, 0, 0]], [`length ${data.length}`, msb(data.length, 4), 'extra'], ...data.map((v): Part => [hex(v), msb(v, 8), 'data'])];
  const crc = canCrc(head.flatMap((p) => p[1])); head.push([`CRC ${hex(crc, 4)}`, msb(crc, 15), 'check']);
  let run = 0, prev: Level | -1 = -1, stuffed = 0;
  for (const [text, bits, tone] of head) {
    const t = b.t;
    for (const x of bits) {
      let s = b.t; b.set('CAN', x).wait(bit).mark(s, String(x), 1); run = x === prev ? run + 1 : 1; prev = x;
      if (run === 5) { const y = (1 - x) as Level; s = b.t; b.set('CAN', y).wait(bit).mark(s, 'stuff', 1, 'check'); prev = y; run = 1; stuffed++; }
    }
    b.mark(t, text, 0, tone);
  }
  let t = b.t; b.set('CAN', 1).wait(bit).mark(t, ''); t = b.t; b.set('CAN', 0).wait(bit).mark(t, 'ACK', 0, 'check'); t = b.t; b.set('CAN', 1).wait(8 * bit).mark(t, 'end'); b.wait(3 * bit);
  return b.done(`500 kbit/s. After five equal bits the sender slips in an opposite one so clocks stay in step: ${stuffed} here${stuffed ? ', shaded' : ''}. The ACK bit is written by whoever heard the frame.`);
}
export function usbCrc16(bytes: number[]): number { let c = 0xffff; for (const v of bytes) for (const x of lsb(v, 8)) { const f = (c ^ x) & 1; c >>>= 1; if (f) c ^= 0xa001; } return ~c & 0xffff; }
export function usb(bytes: number[]): Wave {
  const bit = 1 / 1.5, b = new Bus([['D+', 0], ['D−', 1]]).wait(3 * bit); let line: Level = 1, ones = 0, stuffed = 0; // 1 is J, the idle state
  const put = (text: string) => { const s = b.t; b.set('D+', (1 - line) as Level).set('D−', line).wait(bit).mark(s, text, 1); };
  const send = (bits: Level[], text: string, tone?: Mark['tone']) => {
    const t = b.t;
    for (const x of bits) { if (!x) line = (1 - line) as Level; put(String(x)); ones = x ? ones + 1 : 0; if (ones === 6) { line = (1 - line) as Level; put('stuff'); ones = 0; stuffed++; } }
    b.mark(t, text, 0, tone);
  };
  const crc = usbCrc16(bytes);
  send([0, 0, 0, 0, 0, 0, 0, 1], 'sync', 'extra'); send(lsb(0xc3, 8), 'C3 data packet', 'extra'); bytes.forEach((v) => send(lsb(v, 8), hex(v), 'data')); send(lsb(crc, 16), `CRC ${hex(crc, 4)}`, 'check');
  const t = b.t; b.set('D+', 0).set('D−', 0).wait(2 * bit).mark(t, 'end'); b.set('D−', 1).wait(3 * bit);
  return b.done(`1.5 Mbit/s on two wires that swap. A 0 flips them and a 1 leaves them alone, so after six 1s a flip is added to keep time: ${stuffed} here${stuffed ? ', shaded' : ''}. Both wires low ends the packet.`);
}
