/**
 * The board a compiled sketch runs on: its clock, pins, serial port and libraries.
 *
 * Time is counted in microseconds and moves only when the host asks for it, so a
 * sketch and its circuit always agree. Everything a sketch does costs board time.
 */
import type { BoardKind, PinState, VirtualWifi } from '../controller.js';
import { SketchError } from './lex.js';

export interface Host {
  kind: BoardKind; vcc: number; adcBits: number; pwmPins: string[]; analogPins: string[];
  pin(name: string): PinState | undefined;
  volts(name: string): number;
  /** The electrical state of a pin changed. */
  changed(): void;
  /** False while the solver has yet to answer for the latest change. */
  settled(): boolean;
  serial(text: string): void;
  servo(pin: string, angle: number): void;
  tone(pin: string, hz: number): void;
  note(text: string): void;
  wifi: VirtualWifi;
  eeprom: Uint8Array;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
interface Ptr { o: Any[]; i: number }
type Run<T = void> = Generator<void, T, void>;
const fail = (msg: string, line = 0): never => { throw new SketchError(msg, line); };
const isPtr = (v: Any): v is Ptr => v !== null && typeof v === 'object' && 'o' in v && 'i' in v;

export class Runtime {
  t = 0;
  end = 0;
  stale = false;
  private steps = 0;
  Serial: SerialPort;
  EEPROM: Eeprom;
  WiFi: WifiApi;
  private seed = 1;
  private readBits: number;
  private writeBits = 8;
  private told = new Set<string>();
  private masked = false;
  private inHandler = false;
  private handlers = new Map<number, { f: () => Run; mode: number; last: number }>();
  private last = new Map<string, number>();
  private timers: { at: number; f: () => void }[] = [];
  private toning = '';
  private ledc = new Map<number, { bits: number; pins: number[] }>();
  private track = new Map<string, { since: number; level: number; high: number; edges: number }>();
  readonly avr: boolean;
  private lits = new Map<string, Ptr>();
  private token: Ptr | null = null;

  constructor(readonly host: Host) {
    this.avr = host.kind === 'uno' || host.kind === 'nano';
    this.readBits = host.kind === 'esp32' ? 12 : 10;
    this.Serial = new SerialPort(this); this.EEPROM = new Eeprom(host.eeprom); this.WiFi = new WifiApi(this);
    if (host.kind === 'esp32') this.seed = 1 + Math.floor(Math.random() * 0x7ffffffd);
  }
  once(text: string): void { if (!this.told.has(text)) { this.told.add(text); this.host.note(text); } }
  after(us: number, f: () => void): void { this.timers.push({ at: this.t + us, f }); }

  /* ---- time ---- */
  /** Run the sketch up to `until`. Gives up its place, not its state, when `spare()` says the page needs the time. */
  run(sketch: Run, until: number, spare: () => boolean): void {
    for (const k of this.track.values()) { k.since = this.t; k.high = 0; k.edges = 0; }
    const from = this.t; this.steps++;
    while (this.t < until) {
      this.stale = !this.host.settled();
      this.events();
      this.end = Math.min(until, this.t + 1000, ...this.timers.map((x) => Math.max(this.t + 0.01, x.at)));
      sketch.next();
      if (!spare()) { this.t = Math.max(this.t, until); this.once('This sketch does more work than the page can keep up with, so some of its time is skipped.'); }
    }
    for (const [name, k] of this.track) {
      const pin = this.host.pin(name)!; if (k.level) k.high += this.t - k.since;
      // Faster than the picture can show: the circuit sees the average, as a filter would.
      const avg = k.edges >= 2 && pin.mode === 'output' ? Math.min(1, k.high / Math.max(1, this.t - from)) : undefined; pin.average = avg;
      if (k.edges === 0 && !k.level) this.track.delete(name);
    }
    this.Serial.show();
  }
  private events(): void {
    if (this.timers.length) { const due = this.timers.filter((x) => x.at <= this.t); if (due.length) { this.timers = this.timers.filter((x) => x.at > this.t); due.forEach((x) => x.f()); } }
    if (this.handlers.size && !this.masked) for (const [n, h] of this.handlers) {
      const now = this.level(n), was = h.last; h.last = now;
      if (now !== was && (h.mode === 1 || (h.mode === 3) === (now === 1))) this.handle(h.f);
    }
  }
  private handle(f: () => Run): void {
    this.inHandler = true; const keep = this.end; this.end = this.t + 100_000;
    try { const g = f() as Any; if (g && typeof g.next === 'function' && !g.next().done) fail('A function run by an interrupt must finish quickly, so delay() and long loops do not work inside it. Set a flag there and do the work in loop().'); } finally { this.inHandler = false; this.end = keep; }
  }
  /** Let time pass, and pause the sketch at each edge of the host's step. */
  *until(at: number): Run { while (this.t < at) { if (at <= this.end) { this.t = at; return; } this.t = Math.max(this.t, this.end); yield; } }
  *delay(ms: number): Run { if (this.inHandler) { this.end = Infinity; yield; } yield* this.until(this.t + ms * 1000); }
  delayMicroseconds(us: number): Run { return this.until(this.t + us); }
  *pause(): Run { yield* this.until(this.t + 1); }
  *wait(): Run { if (this.inHandler) return; const from = this.steps; while (this.stale && this.steps - from < 12) { this.t = Math.max(this.t, this.end); yield; } this.stale = false; }
  millis(): number { return Math.floor(this.t / 1000) >>> 0; }
  micros(): number { return (this.avr ? Math.floor(this.t / 4) * 4 : Math.floor(this.t)) >>> 0; }
  nothing(): void { /* no effect on this bench */ }

  /* ---- pins ---- */
  name(n: number, analog = false): string {
    const { kind } = this.host;
    if (kind === 'pico') return `GP${n}`; if (kind === 'esp32') return `GPIO${n}`;
    const base = kind === 'giga' ? 76 : 14, count = this.host.analogPins.length;
    if (n >= base && n < base + count) return `A${n - base}`;
    return analog && n >= 0 && n < count ? `A${n}` : `D${n}`;
  }
  private at(n: number, name = this.name(n)): PinState | null {
    const pin = this.host.pin(name); if (pin) return pin;
    if (!(name === 'D0' || name === 'D1' || name === 'GP25')) this.once(`This board has no usable pin ${n}, so nothing happens there.`);
    return null;
  }
  private set(name: string, pin: PinState, next: Partial<PinState>): void {
    const was = pin.mode === 'output' ? pin.level : -1; let moved = false;
    for (const [k, v] of Object.entries(next)) if ((pin as Any)[k] !== v) { (pin as Any)[k] = v; moved = true; }
    if (!moved) return;
    const now = pin.mode === 'output' ? pin.level : -1;
    if (was !== now) {
      const k = this.track.get(name) ?? { since: this.t, level: was === 1 ? 1 : 0, high: 0, edges: 0 };
      if (k.level) k.high += this.t - k.since; k.since = this.t; k.level = now === 1 ? 1 : 0; if (was >= 0 && now >= 0) k.edges++; this.track.set(name, k);
    }
    this.host.changed(); this.stale = !this.host.settled();
  }
  pinMode(n: number, mode: number): void {
    const name = this.name(n), pin = this.at(n); if (!pin) return; this.hush(name);
    if (mode === 1) this.set(name, pin, { mode: 'output', duty: pin.level });
    else this.set(name, pin, { mode: mode === 2 ? 'input-pullup' : 'input', level: this.avr || mode !== 2 ? (mode === 2 ? 1 : 0) : pin.level, duty: 0 });
  }
  digitalWrite(n: number, v: number): void {
    this.t += this.avr ? 4 : 0.2;
    const name = this.name(n), pin = this.at(n); if (!pin) return; const level = v ? 1 : 0;
    if (pin.mode === 'output' || pin.mode === 'pwm' || pin.mode === 'dac') { this.hush(name); this.set(name, pin, { mode: 'output', level, duty: level }); return; }
    this.once(this.avr ? `Pin ${n} was not set as an output, so HIGH only turns on its weak pull-up. Add pinMode(${n}, OUTPUT); to setup().` : `Pin ${n} was not set as an output, so digitalWrite does nothing. Add pinMode(${n}, OUTPUT); to setup().`);
    if (this.avr) this.set(name, pin, { mode: level ? 'input-pullup' : 'input', level }); else pin.level = level;
  }
  /** The ATmega port registers, bit by bit. Port B is pins 8 to 13, C is A0 to A5, D is 0 to 7. */
  private pinsOf(reg: string): (string | null)[] { const p = reg[reg.length - 1]; return Array.from({ length: 8 }, (_, i) => (p === 'D' ? `D${i}` : i > 5 ? null : p === 'B' ? `D${8 + i}` : `A${i}`)); }
  port(reg: string): number {
    return this.pinsOf(reg).reduce((v, name, i) => {
      const pin = name ? this.host.pin(name) : undefined; if (!pin) return v;
      const out = pin.mode === 'output' || pin.mode === 'pwm'; return v | ((reg[0] === 'D' ? (out ? 1 : 0) : reg[1] === 'O' ? pin.level : this.levelOf(name!)) << i);
    }, 0);
  }
  setPort(reg: string, v: number): number {
    const old = this.port(reg); this.t += 0.2; if (reg[1] === 'I') { this.setPort(`PORT${reg[3]}`, this.port(`PORT${reg[3]}`) ^ v); return v; } // writing a 1 to PINx flips that pin
    this.pinsOf(reg).forEach((name, i) => {
      const pin = name ? this.host.pin(name) : undefined, bit = (v >> i) & 1; if (!pin || bit === ((old >> i) & 1)) return;
      if (reg[0] === 'D') this.set(name!, pin, bit ? { mode: 'output', duty: pin.level } : { mode: pin.level ? 'input-pullup' : 'input', duty: 0 });
      else if (pin.mode === 'output') this.set(name!, pin, { level: bit, duty: bit }); else if (pin.mode !== 'pwm') this.set(name!, pin, { mode: bit ? 'input-pullup' : 'input', level: bit });
    });
    return v;
  }
  /** The logic level the pin sees. Between the two thresholds it keeps its last value. */
  private level(n: number): number { return this.levelOf(this.name(n)); }
  private levelOf(name: string): number {
    const pin = this.host.pin(name); if (!pin) return 0;
    if (pin.mode === 'output') return pin.level; if (pin.mode === 'pwm') return pin.duty > 0.5 ? 1 : 0;
    const x = this.host.volts(name) / this.host.vcc, v = x > 0.52 ? 1 : x < 0.42 ? 0 : this.last.get(name) ?? 0; this.last.set(name, v); return v;
  }
  digitalRead(n: number): number { this.t += this.avr ? 4 : 0.2; return this.at(n) ? this.level(n) : 0; }
  analogReadResolution(bits: number): void { this.readBits = Math.max(1, Math.min(16, bits)); }
  analogWriteResolution(bits: number): void { this.writeBits = Math.max(1, Math.min(16, bits)); }
  analogRead(n: number): number {
    this.t += this.avr ? 112 : 12;
    const name = this.name(n, true), pin = this.at(n, name); if (!pin) return 0;
    const able = this.host.analogPins.includes(name) || (this.host.kind === 'esp32' && [2, 4, 12, 13, 14, 25, 26, 27].includes(n));
    if (!able) { this.once(`Pin ${n} cannot read a voltage on this board, so analogRead gives 0. Use ${this.host.analogPins.slice(0, 3).join(', ')} and so on.`); return 0; }
    if (pin.mode === 'input') pin.mode = 'adc';
    const full = 2 ** this.host.adcBits, code = Math.max(0, Math.min(full - 1, Math.floor((this.host.volts(name) / this.host.vcc) * full)));
    return this.readBits <= this.host.adcBits ? code >> (this.host.adcBits - this.readBits) : code << (this.readBits - this.host.adcBits);
  }
  analogWrite(n: number, value: number): void {
    const name = this.name(n), pin = this.at(n); if (!pin) return; this.hush(name);
    const top = 2 ** this.writeBits - 1;
    if (value < 0 || value > top) this.once(`analogWrite takes 0 to ${top}, but was given ${value}. Only the lowest ${this.writeBits} bits count.`);
    const v = value < 0 || value > top ? value & top : value;
    if (!this.host.pwmPins.includes(name)) { this.once(`Pin ${n} has no PWM, so analogWrite only switches it on or off.`); const level = v > top / 2 ? 1 : 0; this.set(name, pin, { mode: 'output', level, duty: level }); return; }
    this.drive(n, v / top);
  }
  private drive(n: number, duty: number): void { const name = this.name(n), pin = this.at(n); if (pin) this.set(name, pin, { mode: 'pwm', duty, level: duty > 0.5 ? 1 : 0 }); }
  dacWrite(n: number, value: number): void {
    const name = this.name(n), pin = this.at(n); if (!pin) return;
    if (this.host.kind === 'esp32' && n !== 25 && n !== 26) { this.once(`Only pins 25 and 26 have a DAC, so dacWrite(${n}, ...) does nothing.`); return; }
    const v = Math.max(0, Math.min(255, value)) / 255; this.set(name, pin, { mode: 'dac', dacV: v * this.host.vcc, duty: v });
  }
  touchRead(): number { return 60; }
  ledcSetup(ch: number, hz: number, bits: number): number { this.ledc.set(ch, { bits, pins: this.ledc.get(ch)?.pins ?? [] }); return hz; }
  ledcAttachPin(pin: number, ch: number): void { const c = this.ledc.get(ch); if (!c) { this.once(`Channel ${ch} needs ledcSetup before a pin is attached.`); return; } c.pins.push(pin); this.drive(pin, 0); }
  ledcAttach(pin: number, _hz: number, bits: number): number { this.ledc.set(1000 + pin, { bits, pins: [pin] }); this.drive(pin, 0); return 1; }
  ledcDetachPin(pin: number): void { for (const [k, c] of this.ledc) { c.pins = c.pins.filter((p) => p !== pin); if (k >= 1000 && !c.pins.length) this.ledc.delete(k); } this.pinMode(pin, 0); }
  /** Older cores name a channel, newer ones name the pin. */
  private channel(n: number) { const c = this.ledc.get(1000 + n) ?? this.ledc.get(n); if (!c) this.once(`ledcWrite(${n}, ...) does nothing until ledcAttach or ledcSetup has run.`); return c; }
  ledcWrite(n: number, duty: number): void { const c = this.channel(n); if (c) for (const p of c.pins) this.drive(p, Math.min(1, duty / 2 ** c.bits)); }
  ledcWriteTone(n: number, hz: number): number { const c = this.channel(n); if (c) for (const p of c.pins) if (hz > 0) this.tone(p, hz); else this.noTone(p); return hz; }

  private hush(name: string): void { const pin = this.host.pin(name)!; if (pin.toneHz) { pin.toneHz = 0; this.host.tone(name, 0); if (this.toning === name) this.toning = ''; } }
  tone(n: number, hz: number, ms = 0): void {
    const name = this.name(n), pin = this.at(n); if (!pin) return; if (!hz) { this.noTone(n); return; }
    if (this.avr && this.toning && this.toning !== name) { this.once(`This board plays one tone at a time. Call noTone on pin ${this.toning.slice(1)} first.`); return; }
    this.toning = name; pin.toneHz = hz; this.set(name, pin, { mode: 'pwm', duty: 0.5, level: 0 }); this.host.tone(name, hz);
    this.timers = this.timers.filter((x) => (x as Any).tone !== name);
    if (ms) { this.after(ms * 1000, () => this.noTone(n)); (this.timers[this.timers.length - 1] as Any).tone = name; }
  }
  noTone(n: number): void { const name = this.name(n), pin = this.at(n); if (!pin) return; this.timers = this.timers.filter((x) => (x as Any).tone !== name); this.hush(name); this.set(name, pin, { mode: 'output', level: 0, duty: 0 }); }

  *pulseIn(n: number, level: number, timeout = 1_000_000): Run<number> {
    const stop = this.t + timeout, want = level ? 1 : 0;
    const till = function* (this: Runtime, v: number): Run<boolean> { while (this.level(n) !== v) { if (this.t >= stop) return false; yield* this.until(Math.min(stop, this.t + 10)); } return true; }.bind(this);
    if (!(yield* till(1 - want)) || !(yield* till(want))) return 0;
    const start = this.t; return (yield* till(1 - want)) ? Math.round(this.t - start) >>> 0 : 0;
  }
  shiftOut(data: number, clock: number, order: number, v: number): void { for (let i = 0; i < 8; i++) { this.digitalWrite(data, (v >> (order ? 7 - i : i)) & 1); this.digitalWrite(clock, 1); this.digitalWrite(clock, 0); } }
  shiftIn(data: number, clock: number, order: number): number { let v = 0; for (let i = 0; i < 8; i++) { this.digitalWrite(clock, 1); v |= this.digitalRead(data) << (order ? 7 - i : i); this.digitalWrite(clock, 0); } return v; }

  digitalPinToInterrupt(n: number): number { return this.avr ? (n === 2 ? 0 : n === 3 ? 1 : -1) : n; }
  attachInterrupt(n: number, f: () => Run, mode: number): void {
    if (this.avr && n !== 0 && n !== 1) { this.once('Only pins 2 and 3 can start an interrupt on this board, so this one never runs. Write digitalPinToInterrupt(2) as the first value.'); return; }
    const pin = this.avr ? n + 2 : n; this.handlers.set(pin, { f, mode, last: this.level(pin) });
  }
  detachInterrupt(n: number): void { this.handlers.delete(this.avr ? n + 2 : n); }
  maskInterrupts(): void { this.masked = true; }
  allowInterrupts(): void { this.masked = false; }

  /* ---- numbers ---- */
  nz(v: number, line: number): number { return v === 0 ? fail('This divides by zero.', line) : v; }
  map(x: number, a: number, b: number, c: number, d: number, line: number): number {
    if (a === b) fail('map needs two different input limits.', line);
    return (c + Math.trunc((Math.imul(x - a, d - c)) / (b - a))) | 0;
  }
  round(x: number): number { return Math.sign(x) * Math.floor(Math.abs(x) + 0.5); }
  /** The generator in avr-libc, so a sketch repeats the numbers a real Uno gives. */
  private next(): number { let x = this.seed || 123459876; x = 16807 * (x % 127773) - 2836 * Math.floor(x / 127773); if (x < 0) x += 0x7fffffff; this.seed = x; return x % 0x80000000; }
  random(a: number, b?: number): number { if (b === undefined) return a === 0 ? 0 : this.next() % a; return a >= b ? a : (this.next() % (b - a)) + a; }
  randomSeed(v: number): void { if (v) this.seed = v % 0x7fffffff || 1; }
  esp_random(): number { return Math.floor(Math.random() * 2 ** 32); }
  makeWord(h: number, l: number): number { return (h << 8) | l; }
  bitWrite(x: number, n: number, v: number): number { return n > 31 || n < 0 ? x : (v ? x | (1 << n) : x & ~(1 << n)) >>> 0; }

  /* ---- memory ---- */
  in(o: Any[], i: number, name: string, line: number): number { return i >= 0 && i < o.length ? i : fail(`${name} has ${o.length} element${o.length === 1 ? '' : 's'}, numbered 0 to ${o.length - 1}, but this used ${name}[${i}].`, line); }
  at_(p: Ptr | null, line: number): Ptr {
    if (p === null) return fail('This pointer is null: it points at nothing.', line);
    if (typeof p.i === 'number' && (p.i < 0 || p.i >= p.o.length)) fail(`This goes outside an array of ${p.o.length}, to element ${p.i}.`, line); return p;
  }
  step(p: Ptr | null, n: number, line: number): Ptr { if (p === null) return fail('This pointer is null: it points at nothing.', line); if (n === 0) return p; return typeof p.i === 'number' ? { o: p.o, i: p.i + n } : fail('This pointer leads to a single variable, so there is nothing next to it.', line); }
  cmp(a: Ptr | null, b: Ptr | null): number { if (!a || !b) return a === b ? 0 : 1; if (a.o !== b.o) { const x = a.o[a.i]; return typeof x === 'object' && x !== null && x === b.o[b.i] ? 0 : 1; } return a.i === b.i ? 0 : a.i < b.i ? -1 : 1; }
  fn(f: Any, line: number): Any { return f ?? fail('This function pointer is null.', line); }
  copy(v: Any): Any { if (Array.isArray(v)) return v.map((x) => this.copy(x)); if (v === null || typeof v !== 'object' || isPtr(v) || v.constructor !== Object) return v; const r: Any = {}; for (const k in v) r[k] = this.copy(v[k]); return r; }
  assign(to: Any, from: Any): Any { if (to !== from) { const c = this.copy(from); for (const k in c) to[k] = c[k]; } return to; }
  clear(p: Ptr, n: number, line: number): Ptr {
    const wipe = (v: Any): Any => (Array.isArray(v) ? v.map(wipe) : typeof v === 'number' ? 0 : typeof v === 'string' ? '' : isPtr(v) ? null : v !== null && typeof v === 'object' && v.constructor === Object ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, wipe(x)])) : v);
    for (let i = 0; i < n; i++) { const q = this.at_(this.step(p, i, line), line); this.assign(q.o[q.i], wipe(q.o[q.i])); } return p;
  }
  private span(p: Ptr | null, n: number, line: number): Ptr { if (p === null) return fail('This pointer is null: it points at nothing.', line); if (n < 0 || p.i < 0 || p.i + n > p.o.length) fail(`This needs ${n} elements, but only ${Math.max(0, p.o.length - p.i)} are left in the array.`, line); return p; }
  memset(p: Ptr, v: number, n: number, line: number): Ptr { this.span(p, n, line).o.fill(v, p.i, p.i + n); return p; }
  memcpy(a: Ptr, b: Ptr, n: number, line: number): Ptr { this.span(a, n, line); const x = this.span(b, n, line).o.slice(b.i, b.i + n).map((v) => this.copy(v)); for (let i = 0; i < n; i++) a.o[a.i + i] = x[i]; return a; }
  memcmp(a: Ptr, b: Ptr, n: number, line: number): number { this.span(a, n, line); this.span(b, n, line); for (let i = 0; i < n; i++) if (a.o[a.i + i] !== b.o[b.i + i]) return a.o[a.i + i] < b.o[b.i + i] ? -1 : 1; return 0; }
  make(cls: string): Any { return cls === 'Servo' ? new Servo(this) : new Http(this); }

  /* ---- text ---- */
  private signed(b: number): number { return this.avr ? (b << 24) >> 24 : b & 255; }
  chars(s: string, n: number): number[] { const a = new Array<number>(n).fill(0); for (let i = 0; i < s.length; i++) a[i] = this.signed(s.charCodeAt(i)); return a; }
  lit(s: string): Ptr { let p = this.lits.get(s); if (!p) this.lits.set(s, p = { o: this.chars(s, s.length + 1), i: 0 }); return p; }
  text(p: Ptr | null, line = 0): string {
    if (p === null) return ''; let s = '';
    for (let i = p.i; ; i++) { if (i >= p.o.length) return fail('This char array has no zero at its end, so there is no telling where the text stops. Make it one longer.', line); const c = p.o[i]; if (c === 0) return s; s += String.fromCharCode(c & 255); }
  }
  bytes(p: Ptr, n: number, line: number): string { this.span(p, n, line); return String.fromCharCode(...p.o.slice(p.i, p.i + n).map((c) => c & 255)); }
  private store(p: Ptr | null, s: string, line: number): Ptr { this.span(p, s.length + 1, line); for (let i = 0; i <= s.length; i++) p!.o[p!.i + i] = i < s.length ? this.signed(s.charCodeAt(i)) : 0; return p!; }
  chr(c: number): string { return String.fromCharCode(c & 255); }
  /** Decimals as String() and dtostrf give them. */
  dec(v: number, places: number): string { return Number.isNaN(v) ? 'nan' : !Number.isFinite(v) ? (v < 0 ? '-inf' : 'inf') : (Object.is(v, -0) ? '-' : '') + v.toFixed(Math.max(0, Math.min(60, places))); }
  /** Decimals as Serial.print gives them, with its rounding and its limit. */
  show(v: number, places: number): string {
    if (Number.isNaN(v)) return 'nan'; if (!Number.isFinite(v)) return 'inf'; if (Math.abs(v) > 4294967040) return 'ovf';
    const f = this.avr ? Math.fround : (x: number) => x; let s = ''; if (v < 0) { s = '-'; v = -v; }
    let half = 0.5; const n = Math.min(40, Math.max(0, places)); for (let i = 0; i < n; i++) half = f(half / 10); v = f(v + half);
    const whole = Math.trunc(v); let rest = f(v - whole); s += String(whole); if (n) s += '.';
    for (let i = 0; i < n; i++) { rest = f(rest * 10); const d = Math.trunc(rest); s += String(d); rest = f(rest - d); } return s;
  }
  base(v: number, b: number): string { return b < 2 || b === 10 || b > 36 ? String(v) : (v >>> 0).toString(b).toUpperCase(); }
  format(fmt: string, vals: Any[]): string {
    let at = 0;
    return fmt.replace(/%([-+ #0]*)(\*|\d+)?(?:\.(\*|\d*))?(hh|h|ll|l|z)?([a-zA-Z%])/g, (all, flags: string, w: string, p: string | undefined, len: string | undefined, kind: string) => {
      if (kind === '%') return '%';
      let width = w === '*' ? vals[at++] : Number(w ?? 0); const prec = p === undefined ? -1 : p === '*' ? vals[at++] : Number(p); if (width < 0) { flags += '-'; width = -width; }
      const v = vals[at++], short = this.avr && len !== 'l'; let sign = '', s: string, number = true;
      const plus = flags.includes('+') ? '+' : flags.includes(' ') ? ' ' : '', un = short ? v & 0xffff : v >>> 0;
      switch (kind) {
        case 'd': case 'i': { const n = short ? (v << 16) >> 16 : v | 0; sign = n < 0 ? '-' : plus; s = String(Math.abs(n)); break; }
        case 'u': s = String(un); break; case 'x': s = un.toString(16); if (flags.includes('#') && un) sign = '0x'; break; case 'X': s = un.toString(16).toUpperCase(); if (flags.includes('#') && un) sign = '0X'; break; case 'o': s = un.toString(8); break;
        case 'c': s = this.chr(v); number = false; break;
        case 's': s = prec >= 0 ? String(v).slice(0, prec) : String(v); number = false; break;
        case 'f': case 'F': case 'e': case 'E': case 'g': case 'G': {
          if (this.avr) { s = '?'; number = false; break; }
          const n = Math.abs(v), d = prec < 0 ? 6 : prec; sign = v < 0 || Object.is(v, -0) ? '-' : plus;
          const sci = (x: number, k: number) => even(x.toExponential(k), x.toExponential(Math.min(100, k + 60)), k).replace(/e([+-])(\d)$/, 'e$10$2');
          if (!Number.isFinite(v)) { s = Number.isNaN(v) ? 'nan' : 'inf'; flags = flags.replace('0', ''); }
          else if (kind === 'f' || kind === 'F') s = even(n.toFixed(d), n.toFixed(Math.min(100, d + 60)), d); else if (kind === 'e' || kind === 'E') s = sci(n, d);
          else { const g = d || 1, x = n ? Number(n.toExponential(g - 1).split('e')[1]) : 0; s = x < -4 || x >= g ? sci(n, g - 1).replace(/\.?0+e/, 'e') : n.toFixed(g - 1 - x); if (s.includes('.') && !s.includes('e')) s = s.replace(/\.?0+$/, ''); }
          if (kind === 'E' || kind === 'G') s = s.toUpperCase(); break;
        }
        default: return all;
      }
      if (number && 'diuxXo'.includes(kind) && prec >= 0) { s = s.padStart(prec, '0'); flags = flags.replace('0', ''); }
      if (flags.includes('-')) return (sign + s).padEnd(width); if (flags.includes('0') && number) return sign + s.padStart(width - sign.length, '0'); return (sign + s).padStart(width);
    });
  }
  put(p: Ptr, s: string, size: number, line: number): number {
    if (size === 0) return s.length; if (size < 0) { if (p !== null && p.i + s.length + 1 > p.o.length) fail(`"${s}" needs ${s.length + 1} chars with its ending zero, but the array has ${p.o.length - p.i}.`, line); this.store(p, s, line); } else this.store(p, s.slice(0, size - 1), line); return s.length;
  }
  strlen(p: Ptr): number { return this.text(p).length; }
  strcpy(a: Ptr, b: Ptr, line: number): Ptr { return this.store(a, this.text(b, line), line); }
  strncpy(a: Ptr, b: Ptr, n: number, line: number): Ptr { this.span(a, n, line); const s = this.text(b, line); for (let i = 0; i < n; i++) a.o[a.i + i] = i < s.length ? this.signed(s.charCodeAt(i)) : 0; return a; }
  strcat(a: Ptr, b: Ptr, line: number): Ptr { return this.store(a, this.text(a, line) + this.text(b, line), line); }
  strncat(a: Ptr, b: Ptr, n: number, line: number): Ptr { return this.store(a, this.text(a, line) + this.text(b, line).slice(0, n), line); }
  strcmp(a: Ptr, b: Ptr): number { return order(this.text(a), this.text(b)); }
  strncmp(a: Ptr, b: Ptr, n: number): number { const cut = (p: Ptr) => { let s = ''; for (let i = 0; i < n && p.o[p.i + i]; i++) s += this.chr(p.o[p.i + i]); return s; }; return order(cut(a), cut(b)); }
  strcasecmp(a: Ptr, b: Ptr): number { return order(this.text(a).toLowerCase(), this.text(b).toLowerCase()); }
  strchr(p: Ptr, c: number): Ptr | null { const i = `${this.text(p)}\0`.indexOf(this.chr(c)); return i < 0 ? null : { o: p.o, i: p.i + i }; }
  strrchr(p: Ptr, c: number): Ptr | null { const i = `${this.text(p)}\0`.lastIndexOf(this.chr(c)); return i < 0 ? null : { o: p.o, i: p.i + i }; }
  strstr(p: Ptr, b: Ptr): Ptr | null { const i = this.text(p).indexOf(this.text(b)); return i < 0 ? null : { o: p.o, i: p.i + i }; }
  strtok(p: Ptr | null, marks: Ptr): Ptr | null {
    const cut = this.text(marks); let q = p ?? this.token; if (!q) return null; const { o } = q; let { i } = q; const hit = (c: number) => cut.includes(this.chr(c));
    while (o[i] && hit(o[i])) i++; if (!o[i]) { this.token = null; return null; }
    q = { o, i }; while (o[i] && !hit(o[i])) i++; if (o[i]) { o[i] = 0; this.token = { o, i: i + 1 }; } else this.token = null; return q;
  }
  atol(p: Ptr): number { return whole(this.text(p)); }
  atof(p: Ptr): number { const v = this.str.toFloat(this.text(p)); return this.avr ? v : parseDecimal(this.text(p)); }
  strtol(p: Ptr, b: number): number { const s = this.text(p).trim(), m = /^([+-]?)(0[xX])?([0-9a-zA-Z]*)/.exec(s)!, base = b || (m[2] ? 16 : /^0\d/.test(m[3]) ? 8 : 10), v = parseInt(m[2] && base === 16 ? m[3] : m[2] ? '0' : m[3], base) || 0; return Math.max(-(2 ** 31), Math.min(2 ** 31 - 1, m[1] === '-' ? -v : v)); }
  ltoa(v: number, p: Ptr, b: number, line: number): Ptr { return this.store(p, b === 10 ? String(v) : (v < 0 && this.avr && v >= -32768 ? v & 0xffff : v >>> 0).toString(b), line); }
  dtostrf(v: number, w: number, d: number, p: Ptr, line: number): Ptr { const s = this.dec(v, d); return this.store(p, w < 0 ? s.padEnd(-w) : s.padStart(w), line); }
  toupper(c: number): number { return c >= 97 && c <= 122 ? c - 32 : c; }
  tolower(c: number): number { return c >= 65 && c <= 90 ? c + 32 : c; }
  readonly is = Object.fromEntries(Object.entries({ digit: /\d/, alpha: /[A-Za-z]/, alnum: /[A-Za-z0-9]/, space: /[ \t\n\r\v\f]/, blank: /[ \t]/, upper: /[A-Z]/, lower: /[a-z]/, punct: /[!-/:-@[-`{-~]/, hex: /[0-9a-fA-F]/, print: /[ -~]/, control: /[\0-\x1f\x7f]/, ascii: /[\0-\x7f]/ }).map(([k, re]) => [k, (c: number) => (c >= 0 && c < 256 && re.test(String.fromCharCode(c)) ? 1 : 0)]));

  /** String methods. A String is a plain value here, so the changing ones give back the new text. */
  readonly str = {
    length: (s: string) => s.length, charAt: (s: string, i: number) => (i >= 0 && i < s.length ? this.signed(s.charCodeAt(i)) : 0),
    indexOf: (s: string, x: string, from = 0) => (from >= s.length ? -1 : s.indexOf(x, from)), lastIndexOf: (s: string, x: string, from?: number) => (x.length > s.length || !x.length ? -1 : s.lastIndexOf(x, from ?? s.length)),
    substring: (s: string, a: number, b?: number) => { let [x, y] = [a, b ?? s.length]; if (x > y) [x, y] = [y, x]; return s.slice(Math.max(0, x), Math.max(0, y)); },
    equals: (s: string, x: string) => (s === x ? 1 : 0), equalsIgnoreCase: (s: string, x: string) => (s.toLowerCase() === x.toLowerCase() ? 1 : 0),
    startsWith: (s: string, x: string, at = 0) => (s.startsWith(x, at) ? 1 : 0), endsWith: (s: string, x: string) => (s.endsWith(x) ? 1 : 0), compareTo: (s: string, x: string) => order(s, x),
    toInt: (s: string) => whole(s), toFloat: (s: string) => Math.fround(parseDecimal(s)), c_str: (s: string): Ptr => ({ o: this.chars(s, s.length + 1), i: 0 }),
    isEmpty: (s: string) => (s ? 0 : 1), reserve: () => 1, toString: (s: string) => s,
    toCharArray: (s: string, p: Ptr, n: number, from = 0) => { if (n > 0) this.store(p, s.slice(from, from + n - 1), 0); }, getBytes: (s: string, p: Ptr, n: number, from = 0) => { if (n > 0) this.store(p, s.slice(from, from + n - 1), 0); },
    concat: (s: string, x: string) => s + x, setCharAt: (s: string, i: number, c: number) => (i >= 0 && i < s.length ? s.slice(0, i) + this.chr(c) + s.slice(i + 1) : s),
    remove: (s: string, i: number, n?: number) => (i >= s.length || n === 0 ? s : s.slice(0, i) + (n === undefined ? '' : s.slice(i + n))), replace: (s: string, a: string, b: string) => (a ? s.split(a).join(b) : s),
    trim: (s: string) => s.replace(/^[ \t\n\r\v\f]+|[ \t\n\r\v\f]+$/g, ''), toUpperCase: (s: string) => s.replace(/[a-z]/g, (c) => c.toUpperCase()), toLowerCase: (s: string) => s.replace(/[A-Z]/g, (c) => c.toLowerCase()),
  };
}
/** printf rounds an exact half to the even digit; JavaScript rounds it up. */
const even = (s: string, long: string, d: number): string => {
  const [m, e = ''] = long.split('e'), dot = m.indexOf('.'); if (dot < 0 || !/^50*$/.test(m.slice(dot + 1 + d))) return s;
  const cut = m.slice(0, d ? dot + 1 + d : dot); return Number(cut[cut.length - 1]) % 2 === 0 ? cut + (e ? `e${e}` : '') : s;
};
const order = (a: string, b: string): number => { const n = Math.min(a.length, b.length); for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a.charCodeAt(i) - b.charCodeAt(i); return a.length === b.length ? 0 : a.length > n ? a.charCodeAt(n) : -b.charCodeAt(n); };
const whole = (s: string): number => { const m = /^[ \t\n\r\v\f]*([+-]?\d+)/.exec(s); return m ? Number(m[1]) | 0 : 0; };
const parseDecimal = (s: string): number => { const m = /^[ \t\n\r\v\f]*([+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?)/.exec(s); return m ? Number(m[1]) : 0; };

class SerialPort {
  private baud = 0;
  private done = 0;
  private shown = '';
  private decoder = new TextDecoder();
  private inbox: { c: number; at: number }[] = [];
  private timeout = 1000;
  constructor(private r: Runtime) {}
  private get byteUs(): number { return 10_000_000 / this.baud; }
  begin(baud: number): void {
    if (baud < 300 || baud > 4_000_000) fail(`${baud} is not a usable serial speed. Use 9600 or 115200.`);
    this.baud = this.r.host.kind === 'giga' || this.r.host.kind === 'pico' ? Math.max(baud, 115200) : baud; this.inbox = [];
  }
  end(): void { this.baud = 0; }
  /** Send bytes. When the board's buffer is full, the sketch waits, as on the real port. */
  *out(s: string): Run<number> {
    if (!this.baud) { this.r.once('Serial.begin(9600); is missing from setup(), so nothing is sent.'); return 0; }
    this.shown += s; this.done = Math.max(this.done, this.r.t) + s.length * this.byteUs;
    yield* this.r.until(this.done - (this.r.avr ? 64 : 128) * this.byteUs); return s.length;
  }
  *flush(): Run { yield* this.r.until(this.done); }
  availableForWrite(): number { return Math.max(0, (this.r.avr ? 63 : 128) - Math.ceil(Math.max(0, this.done - this.r.t) / (this.byteUs || 1))); }
  show(): void { if (!this.shown) return; const bytes = Uint8Array.from(this.shown, (c) => c.charCodeAt(0)); this.shown = ''; const text = this.decoder.decode(bytes, { stream: true }).replace(/\r/g, ''); if (text) this.r.host.serial(text); }
  receive(text: string): void {
    if (!this.baud) return; let at = Math.max(this.r.t, this.inbox[this.inbox.length - 1]?.at ?? 0);
    for (const c of new TextEncoder().encode(text)) this.inbox.push({ c, at: at += this.byteUs });
  }
  private ready(): boolean { return this.inbox.length > 0 && this.inbox[0].at <= this.r.t; }
  available(): number { let n = 0; while (n < this.inbox.length && this.inbox[n].at <= this.r.t) n++; const room = this.r.avr ? 63 : 256; if (n > room) { this.inbox.splice(room, n - room); this.r.once('More text arrived than the receive buffer holds, so some of it was lost.'); n = room; } return n; }
  read(): number { this.available(); return this.ready() ? this.inbox.shift()!.c : -1; }
  peek(): number { return this.ready() ? this.inbox[0].c : -1; }
  setTimeout(ms: number): void { this.timeout = ms; }
  private *timed(peek = false): Run<number> { const stop = this.r.t + this.timeout * 1000; while (!this.ready()) { if (this.r.t >= stop) return -1; yield* this.r.until(Math.min(stop, this.inbox[0]?.at ?? Infinity, this.r.t + 1000)); } return peek ? this.peek() : this.read(); }
  *readString(): Run<string> { let s = ''; for (;;) { const c = yield* this.timed(); if (c < 0) return s; s += String.fromCharCode(c); } }
  *readStringUntil(end: number): Run<string> { let s = ''; for (;;) { const c = yield* this.timed(); if (c < 0 || c === (end & 255)) return s; s += String.fromCharCode(c); } }
  private *digits(more: RegExp): Run<string> { for (;;) { const c = yield* this.timed(true); if (c < 0) return ''; if (c === 45 || more.test(String.fromCharCode(c))) break; this.read(); } let s = ''; for (;;) { const c = yield* this.timed(true); if (c < 0 || !(more.test(String.fromCharCode(c)) || (c === 45 && !s))) return s; s += String.fromCharCode(this.read()); } }
  *parseInt(): Run<number> { return whole(yield* this.digits(/\d/)); }
  *parseFloat(): Run<number> { return Math.fround(parseDecimal(yield* this.digits(/[\d.]/))); }
  *readBytes(p: Ptr, n: number): Run<number> { for (let i = 0; i < n; i++) { const c = yield* this.timed(); if (c < 0) return i; if (p.i + i >= p.o.length) fail('readBytes was given more room than the array has.'); p.o[p.i + i] = this.r.avr ? (c << 24) >> 24 : c; } return n; }
  *readBytesUntil(end: number, p: Ptr, n: number): Run<number> { for (let i = 0; i < n; i++) { const c = yield* this.timed(); if (c < 0 || c === (end & 255)) return i; if (p.i + i >= p.o.length) fail('readBytesUntil was given more room than the array has.'); p.o[p.i + i] = this.r.avr ? (c << 24) >> 24 : c; } return n; }
  *find(p: Ptr): Run<number> { const want = this.r.text(p); let s = ''; for (;;) { const c = yield* this.timed(); if (c < 0) return 0; s = (s + String.fromCharCode(c)).slice(-want.length); if (s === want) return 1; } }
}

class Servo {
  private pin = -1;
  private us = 1500;
  private lo = 544;
  private hi = 2400;
  constructor(private r: Runtime) {}
  attach(pin: number, lo = 544, hi = 2400): number { this.pin = pin; this.lo = lo; this.hi = hi; this.move(); return 1; }
  write(v: number): void { if (v >= 200) { this.writeMicroseconds(v); return; } const a = Math.max(0, Math.min(180, v)); this.us = this.lo + Math.trunc((a * (this.hi - this.lo)) / 180); this.move(); }
  writeMicroseconds(us: number): void { this.us = Math.max(this.lo, Math.min(this.hi, us)); this.move(); }
  private move(): void { if (this.pin >= 0) this.r.host.servo(this.r.name(this.pin), ((this.us - 544) / (2400 - 544)) * 180); else this.r.once('A servo does not move until attach(pin) has run.'); }
  read(): number { return Math.round(((this.us - this.lo) * 180) / (this.hi - this.lo)); }
  readMicroseconds(): number { return this.us; }
  attached(): number { return this.pin >= 0 ? 1 : 0; }
  detach(): void { this.pin = -1; }
  setPeriodHertz(): void { /* always 50 Hz here */ }
}

class WifiApi {
  private state = 0;
  private found: { ssid: string; rssi: number; channel: number; secure: boolean }[] = [];
  private tries = 0;
  constructor(private r: Runtime) {}
  private get radio() { return this.r.host.wifi; }
  mode(): void { /* station only */ }
  setHostname(): void { /* not shown */ }
  begin(ssid: string): number {
    this.state = 6; const n = ++this.tries; this.radio.connectedSsid = null; this.radio.ip = null;
    this.r.after(1_200_000, () => { if (n === this.tries) this.state = this.radio.connect(ssid) ? 3 : 1; }); return 6;
  }
  status(): number { return this.state; }
  isConnected(): number { return this.state === 3 ? 1 : 0; }
  localIP(): string { return (this.state === 3 && this.radio.ip) || '0.0.0.0'; }
  macAddress(): string { return '24:6F:28:00:00:01'; }
  disconnect(): void { this.tries++; this.state = 6; this.radio.connectedSsid = null; this.radio.ip = null; }
  *scanNetworks(): Run<number> { yield* this.r.until(this.r.t + 2_000_000); this.found = this.radio.scan(); return this.found.length; }
  scanDelete(): void { this.found = []; }
  SSID(i?: number): string { return i === undefined ? this.radio.connectedSsid ?? '' : this.found[i]?.ssid ?? ''; }
  RSSI(i?: number): number { return i === undefined ? (this.state === 3 ? this.radio.rssi() : 0) : this.found[i]?.rssi ?? 0; }
  channel(i?: number): number { return (i === undefined ? this.radio.aps.find((a) => a.ssid === this.radio.connectedSsid) : this.found[i])?.channel ?? 0; }
  encryptionType(i: number): number { return this.found[i]?.secure ? 3 : 0; }
}

class Http {
  private url = '';
  private body = '';
  constructor(private r: Runtime) {}
  begin(url: string): number { this.url = url; return 1; }
  *GET(): Run<number> { if (!this.r.WiFi.isConnected()) { this.body = ''; return -1; } yield* this.r.until(this.r.t + 80_000); const a = this.r.host.wifi.httpGet(this.url); this.body = a.body; return a.status || -1; }
  POST(): Run<number> { return this.GET(); }
  getString(): string { return this.body; }
  addHeader(): void { /* not shown */ }
  setTimeout(): void { /* answers come at once */ }
  end(): void { this.body = ''; }
}

class Eeprom {
  constructor(private mem: Uint8Array) {}
  private at(a: number, n = 1): number { return a < 0 || a + n > this.mem.length ? fail(`EEPROM address ${a} does not exist. This one holds ${this.mem.length} bytes.`) : a; }
  begin(): number { return 1; }
  commit(): number { return 1; }
  length(): number { return this.mem.length; }
  read(a: number): number { return this.mem[this.at(a)]; }
  write(a: number, v: number): void { this.mem[this.at(a)] = v; }
  private view(a: number, n: number): DataView { this.at(a, n); return new DataView(this.mem.buffer, this.mem.byteOffset + a, n); }
  put(a: number, v: number, n: number, float: boolean): void { const d = this.view(a, n); if (float) { if (n === 4) d.setFloat32(0, v, true); else d.setFloat64(0, v, true); } else for (let i = 0; i < n; i++) d.setUint8(i, (v >>> (8 * i)) & 255); }
  get(a: number, n: number, float: boolean): number { const d = this.view(a, n); if (float) return n === 4 ? d.getFloat32(0, true) : d.getFloat64(0, true); let v = 0; for (let i = 0; i < n; i++) v |= d.getUint8(i) << (8 * i); return v; }
}
