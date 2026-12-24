/**
 * A simulated board: its pins, its clock and the sketch it runs.
 *
 * The sketch follows the rules of C++ for this board (see sketch/compile.ts).
 * Each pin is a voltage source with output impedance in the circuit, so 5 V and
 * 3.3 V boards, pin current limits and pin resistance all show up in the solver.
 * Wi-Fi is virtual: the access points are simulated and nothing leaves the page.
 */
import { compile, type BoardTarget } from './sketch/compile.js';
import { SketchError } from './sketch/lex.js';
import { Runtime } from './sketch/runtime.js';

export type BoardKind = 'uno' | 'giga' | 'esp32' | 'nano' | 'pico';

export interface BoardSpec {
  kind: BoardKind;
  name: string;
  vcc: number;
  pinRs: number;
  pinLimit: number;
  adcBits: number;
  digitalPins: string[];
  analogPins: string[];
  pwmPins: string[];
  notes: string;
}

export const BOARDS: Record<BoardKind, BoardSpec> = {
  uno: {
    kind: 'uno',
    name: 'Uno-class controller (5 V)',
    vcc: 5,
    pinRs: 28,
    pinLimit: 0.04,
    adcBits: 10,
    digitalPins: ['D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10', 'D11', 'D12', 'D13'],
    analogPins: ['A0', 'A1', 'A2', 'A3', 'A4', 'A5'],
    pwmPins: ['D3', 'D5', 'D6', 'D9', 'D10', 'D11'],
    notes: '5 V logic, 10-bit ADC, PWM on ~ pins. Here an int holds 16 bits, up to 32767.',
  },
  esp32: {
    kind: 'esp32',
    name: 'ESP32 devkit-class controller (3.3 V)',
    vcc: 3.3,
    pinRs: 40,
    pinLimit: 0.04,
    adcBits: 12,
    digitalPins: ['GPIO2', 'GPIO4', 'GPIO5', 'GPIO12', 'GPIO13', 'GPIO14', 'GPIO16', 'GPIO17', 'GPIO18', 'GPIO19', 'GPIO21', 'GPIO22', 'GPIO23', 'GPIO25', 'GPIO26', 'GPIO27', 'GPIO32', 'GPIO33'],
    analogPins: ['GPIO32', 'GPIO33', 'GPIO34', 'GPIO35', 'GPIO36', 'GPIO39'],
    pwmPins: ['GPIO2', 'GPIO4', 'GPIO5', 'GPIO12', 'GPIO13', 'GPIO14', 'GPIO16', 'GPIO17', 'GPIO18', 'GPIO19', 'GPIO21', 'GPIO22', 'GPIO23', 'GPIO25', 'GPIO26', 'GPIO27', 'GPIO32', 'GPIO33'],
    notes: '3.3 V logic (5 V into a pin can damage it), 12-bit ADC, LEDC PWM on most pins, DAC on GPIO25/26, virtual Wi-Fi. An int holds 32 bits.',
  },
  giga: {
    kind: 'giga',
    name: 'Arduino Giga R1-class controller (3.3 V, dual-core, Wi-Fi + BLE)',
    vcc: 3.3,
    pinRs: 32,
    pinLimit: 0.02,
    adcBits: 12,
    digitalPins: ['D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10', 'D11', 'D12', 'D13', 'D14', 'D15', 'D16', 'D17', 'D18', 'D19', 'D20', 'D21'],
    analogPins: ['A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7'],
    pwmPins: ['D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10', 'D11', 'D12', 'D13'],
    notes: 'Mega form factor, 3.3 V logic, dual-core MCU (modelled as one sketch core + radio), Wi-Fi + BLE virtual radio, 12-bit ADC (10-bit until analogReadResolution(12)). An int holds 32 bits.',
  },
  nano: {
    kind: 'nano',
    name: 'Nano-class controller (5 V)',
    vcc: 5,
    pinRs: 28,
    pinLimit: 0.04,
    adcBits: 10,
    digitalPins: ['D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10', 'D11', 'D12', 'D13'],
    analogPins: ['A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7'],
    pwmPins: ['D3', 'D5', 'D6', 'D9', 'D10', 'D11'],
    notes: 'Breadboard-friendly 5 V board, 10-bit ADC. Here an int holds 16 bits, up to 32767.',
  },
  pico: {
    kind: 'pico',
    name: 'Pico-class controller (3.3 V, dual-core)',
    vcc: 3.3,
    pinRs: 34,
    pinLimit: 0.016,
    adcBits: 12,
    digitalPins: ['GP2', 'GP3', 'GP4', 'GP5', 'GP6', 'GP7', 'GP8', 'GP9', 'GP10', 'GP11', 'GP12', 'GP13', 'GP14', 'GP15'],
    analogPins: ['GP26', 'GP27', 'GP28'],
    pwmPins: ['GP2', 'GP3', 'GP4', 'GP5', 'GP6', 'GP7', 'GP8', 'GP9', 'GP10', 'GP11', 'GP12', 'GP13', 'GP14', 'GP15'],
    notes: '3.3 V logic, dual-core MCU (modelled as one sketch core), 12-bit ADC (10-bit until analogReadResolution(12)), PWM on all GPIO. An int holds 32 bits.',
  },
};

/** Every pin once. Some boards list a pin as both digital and analog (ESP32
 * GPIO32/33), and a repeated pin gives the solver two sources with one id. */
export function boardPins(spec: BoardSpec): string[] {
  return [...new Set([...spec.digitalPins, ...spec.analogPins])];
}

export interface PinState {
  mode: 'input' | 'input-pullup' | 'output' | 'pwm' | 'adc' | 'dac';
  level: number;
  duty: number;
  dacV: number;
  toneHz: number;
  /** Share of the last step spent high, when the sketch switches the pin faster than that. */
  average?: number;
}

export interface VirtualAp {
  ssid: string;
  rssi: number;
  channel: number;
  secure: boolean;
  distanceM: number;
}

/** Free-space-ish path loss with obstacle attenuation (simplified, labelled). */
export function rssiDbm(distanceM: number, obstacles = 0, txDbm = 20): number {
  const d = Math.max(0.3, distanceM);
  const fspl = 40 + 20 * Math.log10(d) + 20 * Math.log10(2.4); // ~2.4 GHz
  return Math.round(txDbm - fspl - obstacles * 9);
}

export class VirtualWifi {
  aps: VirtualAp[] = [
    { ssid: 'vhdlcodes-lab', rssi: rssiDbm(3), channel: 6, secure: true, distanceM: 3 },
    { ssid: 'home-router', rssi: rssiDbm(9, 1), channel: 1, secure: true, distanceM: 9 },
    { ssid: 'neighbour-5g', rssi: rssiDbm(18, 2), channel: 11, secure: true, distanceM: 18 },
    { ssid: 'coffee-shop', rssi: rssiDbm(40, 3), channel: 3, secure: false, distanceM: 40 },
  ];
  connectedSsid: string | null = null;
  ip: string | null = null;
  log: string[] = [];
  packets: { kind: string; detail: string; at: number }[] = [];
  private now = () => 0;

  setClock(fn: () => number): void { this.now = fn; }

  scan(): VirtualAp[] {
    this.log.push(`scan: ${this.aps.length} networks`);
    return [...this.aps].sort((a, b) => b.rssi - a.rssi);
  }

  connect(ssid: string): boolean {
    const ap = this.aps.find((a) => a.ssid === ssid);
    if (!ap || ap.rssi < -92) {
      this.log.push(`connect ${ssid}: failed (signal too weak / not found)`);
      return false;
    }
    this.connectedSsid = ssid;
    this.ip = '192.168.4.42';
    this.packets.push({ kind: 'assoc', detail: `associated with ${ssid} ch${ap.channel}`, at: this.now() });
    this.packets.push({ kind: 'dhcp', detail: `DHCP lease ${this.ip}`, at: this.now() });
    this.log.push(`connected to ${ssid}, IP ${this.ip}`);
    return true;
  }

  rssi(): number {
    const ap = this.aps.find((a) => a.ssid === this.connectedSsid);
    return ap ? ap.rssi : -127;
  }

  /** Virtual HTTP GET against a simulated endpoint. */
  httpGet(url: string): { status: number; body: string } {
    if (!this.connectedSsid) return { status: 0, body: 'not connected' };
    this.packets.push({ kind: 'http', detail: `GET ${url}`, at: this.now() });
    if (url.includes('/led')) return { status: 200, body: '{"led":"toggled","ok":true}' };
    if (url.includes('/sensor')) return { status: 200, body: '{"tempC":24.6,"humidity":41}' };
    return { status: 200, body: '<h1>vhdlcodes virtual board</h1>' };
  }

  mqttPublish(topic: string, payload: string): boolean {
    if (!this.connectedSsid) return false;
    this.packets.push({ kind: 'mqtt', detail: `PUBLISH ${topic} ${payload}`, at: this.now() });
    return true;
  }
}

export interface ControllerHooks {
  /** Serial output (ConsoleBus 'uart' transport). */
  serial(text: string): void;
  /** Read the solved voltage at a controller pin node. */
  pinVoltage(pin: string): number;
  /** Servo angle command for a pin. */
  servo(pin: string, angle: number): void;
  /** Tone start/stop for audio + scope. */
  tone(pin: string, hz: number): void;
}

/** What the compiler needs to know about each board. */
function target(kind: BoardKind): BoardTarget {
  const avr = kind === 'uno' || kind === 'nano', long = { LONG_MAX: '2147483647L', LONG_MIN: '(-2147483647L-1)', ULONG_MAX: '4294967295UL', ARDUINO: '10819' };
  const analog = (first: number, n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`A${i}`, first + i]));
  if (avr) {
    return {
      avr, intBits: 16, doubleBits: 32, charSigned: true, objects: [], usPerOp: 0.5,
      defines: { ...long, INT_MAX: '32767', INT_MIN: '(-32767-1)', UINT_MAX: '65535U', __AVR__: '1', __AVR_ATmega328P__: '1', ARDUINO_ARCH_AVR: '1', F_CPU: '16000000UL', ...(kind === 'uno' ? { ARDUINO_AVR_UNO: '1' } : { ARDUINO_AVR_NANO: '1' }) },
      constants: { LED_BUILTIN: 13, ...analog(14, kind === 'uno' ? 6 : 8) },
    };
  }
  const wide = { ...long, INT_MAX: '2147483647', INT_MIN: '(-2147483647-1)', UINT_MAX: '4294967295U' };
  const defines: Record<string, string> = kind === 'esp32' ? { ESP32: '1', ARDUINO_ARCH_ESP32: '1', F_CPU: '240000000L' } : kind === 'giga' ? { ARDUINO_GIGA: '1', ARDUINO_ARCH_MBED: '1', F_CPU: '480000000L' } : { ARDUINO_ARCH_RP2040: '1', F_CPU: '133000000L' };
  const constants: Record<string, number> = kind === 'esp32' ? { LED_BUILTIN: 2, A0: 36, A3: 39, A4: 32, A5: 33, A6: 34, A7: 35 } : kind === 'giga' ? { LED_BUILTIN: 13, ...analog(76, 8) } : { LED_BUILTIN: 25, ...analog(26, 3) };
  return { avr, intBits: 32, doubleBits: 64, charSigned: false, objects: [], usPerOp: 0.05, defines: { ...wide, ...defines }, constants };
}

/** Longest time, in milliseconds, that one step may keep the page busy. */
const BUDGET_MS = 3;

export class Controller {
  readonly spec: BoardSpec;
  pins = new Map<string, PinState>();
  wifi = new VirtualWifi();
  running = false;
  error: string | null = null;
  /** The sketch line the error is on, or 0. */
  errorLine = 0;
  /** What the compiler thinks may be a mistake. */
  warnings: { line: number; text: string }[] = [];
  /** Virtual clock, ms. Advanced by the host each frame. */
  nowMs = 0;
  /** Real milliseconds a sketch may use for each call to advance(), so it never holds up the page. */
  budgetMs = BUDGET_MS;
  /** Counts electrical changes, so the host can say which one a solver result includes. */
  revision = 0;
  private solved = -1;
  private board: Runtime | null = null;
  private sketch: Generator<void, void, void> | null = null;
  /** EEPROM keeps its contents between runs, as the real one does. */
  private static memory = new Map<BoardKind, Uint8Array>();

  constructor(
    kind: BoardKind,
    private hooks: ControllerHooks,
  ) {
    this.spec = BOARDS[kind];
    this.wifi.setClock(() => this.nowMs);
    for (const pin of boardPins(this.spec)) this.pins.set(pin, { mode: 'input', level: 0, duty: 0, dacV: 0, toneHz: 0 });
    if (kind === 'pico') this.pins.set('GP25', { mode: 'input', level: 0, duty: 0, dacV: 0, toneHz: 0 }); // on-board LED
  }

  /** Map pin names (13, A0, GPIO2, 2 on ESP32…) to board pins. */
  normalizePin(pin: number | string): string {
    if (typeof pin === 'string') {
      const up = pin.toUpperCase();
      return !this.pins.has(up) && /^\d+$/.test(up) ? this.normalizePin(Number(up)) : up;
    }
    return `${this.spec.kind === 'pico' ? 'GP' : this.spec.kind === 'esp32' ? 'GPIO' : 'D'}${pin}`;
  }

  /** The host has a solver result that includes every change up to this revision. */
  settled(revision: number): void { this.solved = Math.max(this.solved, revision); }

  /** Run the sketch for this much board time. */
  advance(ms: number): void {
    this.nowMs += ms;
    if (!this.board || !this.sketch) return;
    const start = performance.now();
    try { this.board.run(this.sketch, this.nowMs * 1000, () => performance.now() - start < this.budgetMs); } catch (e) {
      this.board.Serial.show(); this.report(e); this.hooks.serial(`\n[sketch stopped] ${this.error}\n`); this.halt();
    }
  }

  private report(e: unknown): void {
    if (e instanceof SketchError) { this.errorLine = e.line; this.error = `${e.line ? `Line ${e.line}: ` : ''}${e.message}`; return; }
    this.errorLine = 0;
    this.error = e instanceof RangeError ? 'The sketch ran out of memory. A function that calls itself without an end is the usual cause.' : `The simulator could not run this sketch (${e instanceof Error ? e.message : String(e)}).`;
  }
  private halt(): void { this.running = false; this.sketch = null; this.board = null; }

  stop(): void {
    this.halt();
    for (const [name, st] of this.pins) {
      if (st.toneHz) this.hooks.tone(name, 0);
      Object.assign(st, { mode: 'input', level: 0, duty: 0, dacV: 0, toneHz: 0, average: undefined });
    }
    this.revision++;
  }

  /** Text typed into the serial monitor. */
  serialIn(text: string): void { this.board?.Serial.receive(text); }

  /** Compile a sketch and start it. Gives back what is wrong with it, or null. */
  async run(source: string): Promise<string | null> {
    this.stop();
    this.error = null; this.errorLine = 0; this.warnings = []; this.nowMs = 0;
    const { kind } = this.spec, self = this;
    try {
      const made = compile(source, target(kind)); this.warnings = made.warnings;
      if (!Controller.memory.has(kind)) Controller.memory.set(kind, new Uint8Array(kind === 'uno' || kind === 'nano' ? 1024 : 4096).fill(255));
      this.board = new Runtime({
        kind, vcc: this.spec.vcc, adcBits: this.spec.adcBits, pwmPins: this.spec.pwmPins, analogPins: this.spec.analogPins, wifi: this.wifi, eeprom: Controller.memory.get(kind)!,
        pin: (name) => self.pins.get(name), volts: (name) => self.hooks.pinVoltage(name),
        changed: () => { self.revision++; }, settled: () => self.solved < 0 || self.solved >= self.revision,
        serial: (text) => self.hooks.serial(text), servo: (pin, angle) => self.hooks.servo(pin, angle), tone: (pin, hz) => self.hooks.tone(pin, hz), note: (text) => self.hooks.serial(`[note] ${text}\n`),
      });
      this.sketch = (new Function('R', made.code) as (r: Runtime) => () => Generator<void, void, void>)(this.board)();
      this.running = true;
    } catch (e) { this.report(e); this.halt(); }
    return this.error;
  }

  /**
   * Electrical parameters for a pin's MNA branch, from its API state.
   * The host stamps these into the circuit each step.
   */
  pinElectrical(pin: string): Record<string, number | string> {
    const st: PinState = this.pins.get(pin) ?? { mode: 'input', level: 0, duty: 0, dacV: 0, toneHz: 0 };
    const base = { vcc: this.spec.vcc, rs: this.spec.pinRs, limit: this.spec.pinLimit, pinLimit: this.spec.pinLimit };
    switch (st.mode) {
      case 'output': return st.average === undefined ? { ...base, mode: 'output', level: st.level } : { ...base, mode: 'pwm', duty: st.average };
      case 'pwm': return { ...base, mode: 'pwm', duty: st.duty };
      case 'dac': return { ...base, mode: 'pwm', duty: st.dacV / this.spec.vcc };
      case 'input-pullup': return { ...base, mode: 'input-pullup' };
      case 'adc': return { ...base, mode: 'adc', adcR: 100e6 };
      default: return { ...base, mode: 'input' };
    }
  }
}
