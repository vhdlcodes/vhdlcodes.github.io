/**
 * Simulated controller: an honest Arduino-API-subset interpreter.
 *
 * The sketch is NOT compiled C++. A small preprocessor rewrites the
 * common Arduino subset (void setup/loop, typed declarations, #define,
 * delay -> await) into JavaScript and runs it against our API objects.
 * GPIO electrical behaviour is real: each pin becomes a voltage source
 * with output impedance in the MNA circuit, so 5 V vs 3.3 V boards,
 * pin current limits and ADC loading all show up in the solver.
 *
 * ESP32-class boards add a pin map, DAC, touch pins (labelled model)
 * and a virtual Wi-Fi station (scan / connect / HTTP / MQTT-style
 * publish against simulated access points — no real network).
 */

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
    notes: '5 V logic, 10-bit ADC, PWM on ~ pins. API-subset interpreter — not compiled C++.',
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
    notes: '3.3 V logic (5 V into a pin can damage it), 12-bit ADC, LEDC PWM on most pins, DAC on GPIO25/26, virtual Wi-Fi. API-subset interpreter — not compiled C++.',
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
    notes: 'Mega form factor, 3.3 V logic, dual-core MCU (modelled as one sketch core + radio), Wi-Fi + BLE virtual radio, 12-bit ADC. API-subset interpreter — not compiled C++.',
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
    notes: 'Breadboard-friendly 5 V board, 10-bit ADC. API-subset interpreter — not compiled C++.',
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
    notes: '3.3 V logic, dual-core MCU (modelled as one sketch core), 12-bit ADC, PWM on all GPIO. API-subset interpreter — not compiled C++.',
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

const HIGH = 1;
const LOW = 0;
const INPUT = 0;
const OUTPUT = 1;
const INPUT_PULLUP = 2;

/** Rewrite the Arduino subset into runnable JS. Exported for tests. */
export function preprocessSketch(src: string): string {
  let s = src;
  // #define NAME value -> const NAME = value;
  s = s.replace(/^\s*#define\s+([A-Za-z_]\w*)\s+(.+)$/gm, 'const $1 = $2;');
  s = s.replace(/^\s*#include.*$/gm, '');
  // void name(args) { -> async function name(args) {
  s = s.replace(/\bvoid\s+([A-Za-z_]\w*)\s*\(/g, 'async function $1(');
  // Typed declarations: int x = ..; float y; const int z = ..; String s;
  s = s.replace(/\b(const\s+)?(unsigned\s+long|unsigned\s+int|long|int|float|double|bool|boolean|char|byte|uint8_t|uint16_t|uint32_t|int16_t|String)\s+([A-Za-z_]\w*)/g,
    (_m, c, _t, name) => `${c ? 'const' : 'let'} ${name}`);
  // delay / delayMicroseconds become awaited virtual sleeps.
  s = s.replace(/\bdelay\s*\(/g, 'await __delay(');
  s = s.replace(/\bdelayMicroseconds\s*\(/g, 'await __delayUs(');
  // Arduino casts that JS lacks.
  s = s.replace(/\bString\s*\(/g, 'String(');
  return s;
}


/** Turn a raw JS engine error into a human sketch diagnostic. */
export function humanizeSketchError(e: unknown): string {
  const err = e as Error;
  const msg = err?.message ?? String(e);
  const undef = msg.match(/^([A-Za-z_$][\w$]*) is not defined/);
  if (undef) {
    return `Sketch error: "${undef[1]}" is not defined — it is not part of the Arduino API subset ` +
      `(pinMode, digitalWrite/Read, analogWrite/Read, delay, millis, Serial, WiFi, HTTPClient, Servo, tone) ` +
      `and you have not declared it. Check the spelling, or declare it first (e.g. int ${undef[1]} = 0;).`;
  }
  if (err?.name === 'SyntaxError' || /unexpected|expected/i.test(msg)) {
    return `Sketch error: syntax problem — ${msg}. Check for a missing semicolon, brace or parenthesis ` +
      `near that spot. This interpreter runs the Arduino API subset, not full C++ (no classes/pointers/templates).`;
  }
  const notFn = msg.match(/^([\w$.]+) is not a function/);
  if (notFn) {
    return `Sketch error: "${notFn[1]}" is not a function in the API subset — check the name and that ` +
      `the object exists on this board (e.g. WiFi only does something on ESP32/Giga-class boards).`;
  }
  return `Sketch error: ${msg}`;
}

export class Controller {
  readonly spec: BoardSpec;
  pins = new Map<string, PinState>();
  wifi = new VirtualWifi();
  running = false;
  error: string | null = null;
  /** Virtual clock, ms. Advanced by the host each frame. */
  nowMs = 0;
  private sleepers: { wake: number; resolve: () => void }[] = [];
  private generation = 0;
  serialLog: string[] = [];

  constructor(
    kind: BoardKind,
    private hooks: ControllerHooks,
  ) {
    this.spec = BOARDS[kind];
    this.wifi.setClock(() => this.nowMs);
    for (const pin of [...this.spec.digitalPins, ...this.spec.analogPins]) {
      if (!this.pins.has(pin)) this.pins.set(pin, { mode: 'input', level: 0, duty: 0, dacV: 0, toneHz: 0 });
    }
  }

  /** Map sketch pin names (13, A0, GPIO2, 2 on ESP32…) to board pins. */
  normalizePin(pin: number | string): string {
    if (typeof pin === 'string') {
      const up = pin.toUpperCase();
      if (this.pins.has(up)) return up;
      if (/^\d+$/.test(up)) return this.normalizePin(Number(up));
      return up;
    }
    if (this.spec.kind === 'pico') return `GP${pin}`;
    if (this.spec.kind !== 'esp32') return `D${pin}`;
    return `GPIO${pin}`;
  }

  private pinState(pin: number | string): PinState {
    const name = this.normalizePin(pin);
    let st = this.pins.get(name);
    if (!st) {
      st = { mode: 'input', level: 0, duty: 0, dacV: 0, toneHz: 0 };
      this.pins.set(name, st);
    }
    return st;
  }

  /** Advance virtual time; resolves sketch sleeps that came due. */
  advance(ms: number): void {
    this.nowMs += ms;
    const due = this.sleepers.filter((s) => s.wake <= this.nowMs);
    this.sleepers = this.sleepers.filter((s) => s.wake > this.nowMs);
    due.forEach((s) => s.resolve());
  }

  stop(): void {
    this.running = false;
    this.generation++;
    this.sleepers.forEach((s) => s.resolve());
    this.sleepers = [];
    for (const st of this.pins.values()) {
      st.mode = 'input';
      st.level = 0;
      st.duty = 0;
      st.toneHz = 0;
    }
  }

  /** Compile + run a sketch. Returns an error string or null. */
  async run(sketch: string): Promise<string | null> {
    this.stop();
    this.error = null;
    this.nowMs = 0;
    const gen = ++this.generation;
    this.running = true;
    const api = this.buildApi(gen);
    const code = preprocessSketch(sketch);
    const names = Object.keys(api);
    let factory: (...args: unknown[]) => { setup?: () => Promise<void>; loop?: () => Promise<void> };
    try {
      factory = new Function(
        ...names,
        `"use strict";\n${code}\nreturn { setup: typeof setup !== 'undefined' ? setup : undefined, loop: typeof loop !== 'undefined' ? loop : undefined };`,
      ) as typeof factory;
    } catch (e) {
      this.error = humanizeSketchError(e);
      this.running = false;
      return this.error;
    }
    const prog = factory(...names.map((n) => api[n]));
    try {
      if (prog.setup) await prog.setup();
      // Loop forever until stopped / superseded. Each iteration yields
      // to the host so a sketch without delay() cannot lock the page.
      while (this.running && gen === this.generation && prog.loop) {
        await prog.loop();
        await new Promise<void>((r) => setTimeout(r, 0));
        if (this.sleepers.length === 0) {
          // No virtual sleep pending: pace loop() to ~200 Hz virtual.
          await this.sleep(5, gen);
        }
      }
    } catch (e) {
      if (gen === this.generation) {
        this.error = humanizeSketchError(e);
        this.hooks.serial(`\n[sketch stopped] ${this.error}\n`);
      }
    }
    if (gen === this.generation) this.running = false;
    return this.error;
  }

  private sleep(ms: number, gen: number): Promise<void> {
    if (gen !== this.generation) return Promise.resolve();
    return new Promise((resolve) => {
      this.sleepers.push({ wake: this.nowMs + Math.max(0, ms), resolve });
    });
  }

  private buildApi(gen: number): Record<string, unknown> {
    const self = this;
    const hooks = this.hooks;
    const Serial = {
      begin: (_baud = 9600) => hooks.serial(`[serial ${this.spec.kind === 'esp32' ? 'USB-UART' : 'UART'} @ ${_baud}]\n`),
      print: (v: unknown) => { const t = String(v); self.serialLog.push(t); hooks.serial(t); },
      println: (v: unknown = '') => { const t = String(v) + '\n'; self.serialLog.push(t); hooks.serial(t); },
      available: () => 0,
      read: () => -1,
    };
    class Servo {
      private pin = '';
      attach(pin: number | string): void { this.pin = self.normalizePin(pin); }
      write(angle: number): void { hooks.servo(this.pin, Math.max(0, Math.min(180, angle))); }
      read(): number { return 90; }
    }
    const WiFi = {
      mode: (_m: unknown) => undefined,
      begin: (ssid: string, _pass = '') => { self.wifi.connect(ssid); return 3; },
      status: () => (self.wifi.connectedSsid ? 3 : 6),
      localIP: () => self.wifi.ip ?? '0.0.0.0',
      RSSI: () => self.wifi.rssi(),
      scanNetworks: () => self.wifi.scan().length,
      SSID: (i: number) => self.wifi.scan()[i]?.ssid ?? '',
      RSSIat: (i: number) => self.wifi.scan()[i]?.rssi ?? -127,
    };
    const HTTPClient = class {
      private url = '';
      begin(url: string): void { this.url = url; }
      GET(): number { return self.wifi.httpGet(this.url).status; }
      getString(): string { return self.wifi.httpGet(this.url).body; }
      end(): void { /* virtual */ }
    };
    const api: Record<string, unknown> = {
      HIGH, LOW, INPUT, OUTPUT, INPUT_PULLUP,
      LED_BUILTIN: this.spec.kind === 'esp32' ? 2 : this.spec.kind === 'pico' ? 25 : 13,
      A0: 'A0', A1: 'A1', A2: 'A2', A3: 'A3', A4: 'A4', A5: 'A5', A6: 'A6', A7: 'A7',
      Serial, Servo, WiFi, HTTPClient,
      WIFI_STA: 1, WL_CONNECTED: 3,
      pinMode: (pin: number | string, mode: number) => {
        const st = self.pinState(pin);
        st.mode = mode === OUTPUT ? 'output' : mode === INPUT_PULLUP ? 'input-pullup' : 'input';
      },
      digitalWrite: (pin: number | string, level: number) => {
        const st = self.pinState(pin);
        st.mode = 'output';
        st.level = level ? 1 : 0;
        st.duty = st.level;
      },
      digitalRead: (pin: number | string) => {
        const name = self.normalizePin(pin);
        const st = self.pinState(pin);
        if (st.mode === 'output') return st.level;
        return hooks.pinVoltage(name) > self.spec.vcc * 0.5 ? 1 : 0;
      },
      analogWrite: (pin: number | string, value: number) => {
        const st = self.pinState(pin);
        st.mode = 'pwm';
        st.duty = Math.max(0, Math.min(1, value / 255));
        st.level = st.duty > 0.5 ? 1 : 0;
      },
      analogRead: (pin: number | string) => {
        const name = self.normalizePin(pin);
        const st = self.pinState(pin);
        if (st.mode === 'input') st.mode = 'adc';
        const v = hooks.pinVoltage(name);
        const max = Math.pow(2, self.spec.adcBits) - 1;
        return Math.round(Math.max(0, Math.min(1, v / self.spec.vcc)) * max);
      },
      dacWrite: (pin: number | string, value: number) => {
        const st = self.pinState(pin);
        st.mode = 'dac';
        st.dacV = (Math.max(0, Math.min(255, value)) / 255) * self.spec.vcc;
      },
      touchRead: (pin: number | string) => {
        // Labelled model: untouched pads read ~60, touched ~18.
        void pin;
        return 60;
      },
      tone: (pin: number | string, hz: number, _dur?: number) => {
        const st = self.pinState(pin);
        st.toneHz = hz;
        st.mode = 'pwm';
        st.duty = 0.5; // square wave average into the solver
        hooks.tone(self.normalizePin(pin), hz);
      },
      noTone: (pin: number | string) => {
        const st = self.pinState(pin);
        st.toneHz = 0;
        st.duty = 0;
        hooks.tone(self.normalizePin(pin), 0);
      },
      millis: () => Math.floor(self.nowMs),
      micros: () => Math.floor(self.nowMs * 1000),
      __delay: (ms: number) => self.sleep(ms, gen),
      __delayUs: (us: number) => self.sleep(us / 1000, gen),
      map: (v: number, a: number, b: number, c: number, d: number) => c + ((v - a) * (d - c)) / (b - a),
      constrain: (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v)),
      abs: Math.abs, min: Math.min, max: Math.max,
      random: (a: number, b?: number) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a)),
    };
    return api;
  }

  /**
   * Electrical parameters for a pin's MNA branch, from its API state.
   * The host stamps these into the circuit each step.
   */
  pinElectrical(pin: string): Record<string, number | string> {
    const st = this.pins.get(pin) ?? { mode: 'input', level: 0, duty: 0, dacV: 0, toneHz: 0 };
    const base = { vcc: this.spec.vcc, rs: this.spec.pinRs, limit: this.spec.pinLimit, pinLimit: this.spec.pinLimit };
    switch (st.mode) {
      case 'output': return { ...base, mode: 'output', level: st.level };
      case 'pwm': return { ...base, mode: 'pwm', duty: st.duty };
      case 'dac': return { ...base, mode: 'pwm', duty: st.dacV / this.spec.vcc };
      case 'input-pullup': return { ...base, mode: 'input-pullup' };
      case 'adc': return { ...base, mode: 'adc', adcR: 100000 };
      default: return { ...base, mode: 'input' };
    }
  }
}
