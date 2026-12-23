/**
 * Real-hardware bridge — browser APIs, permission-gated, honest fallback.
 *
 * Shared by Maker and (via the same ConsoleBus transport ids) the Lab.
 * Everything here is opt-in: nothing touches a real device until the
 * user clicks Connect and the browser shows its own permission picker.
 * Data stays in the page; there is no server to send it to.
 *
 * Transports: Web Bluetooth (GATT), Web Serial (UART), camera +
 * microphone (getUserMedia), speaker output selection, and — for the
 * virtual⇄real pairing — user-configured WebSocket/HTTP to a board on
 * the LAN and MQTT-over-WebSocket, both off by default.
 *
 * The pairing logic (mirror / co-sim / hardware-in-the-loop) is pure
 * and mockable, so tests exercise it without hardware. Real hardware
 * cannot be tested headless — the UI says so.
 */

export interface Capabilities {
  secureContext: boolean;
  bluetooth: boolean;
  serial: boolean;
  cameraMic: boolean;
  speakerSelect: boolean;
  browserNote: string;
}

export function detectCapabilities(nav: unknown = typeof navigator !== 'undefined' ? navigator : undefined): Capabilities {
  const n = nav as (Navigator & Record<string, unknown>) | undefined;
  const secure = typeof window !== 'undefined' ? window.isSecureContext : false;
  const ua = n?.userAgent ?? '';
  const isChromium = /Chrome|Chromium|Edg\//.test(ua);
  const isSafari = /Safari/.test(ua) && !isChromium;
  const isFirefox = /Firefox/.test(ua);
  let browserNote: string;
  if (isChromium) browserNote = 'Chromium-class browser: Web Bluetooth + Web Serial are available (desktop; Android Chrome has Bluetooth but not Serial).';
  else if (isSafari) browserNote = 'Safari: camera/mic/speaker work; Web Bluetooth and Web Serial are not available in Safari (incl. iOS). Use Chrome/Edge on desktop for real boards.';
  else if (isFirefox) browserNote = 'Firefox: camera/mic work; Web Bluetooth and Web Serial are not available. Use Chrome/Edge on desktop for real boards.';
  else browserNote = 'Unknown browser: capability is detected per-API below; Chrome/Edge on desktop gives the full bridge.';
  return {
    secureContext: secure,
    bluetooth: !!n && 'bluetooth' in n,
    serial: !!n && 'serial' in n,
    cameraMic: !!n?.mediaDevices?.getUserMedia,
    speakerSelect: typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype,
    browserNote,
  };
}

/* ---------------- Pairing: virtual ⇄ real ---------------- */

export type PairMode = 'mirror' | 'cosim' | 'hil';
export type PairTransport = 'serial' | 'ble' | 'wifi-ws' | 'wifi-http' | 'mqtt-ws' | 'mock';

export interface PairPacket {
  at: number;
  direction: 'virtual->real' | 'real->virtual';
  kind: string;
  detail: string;
  latencyMs: number;
}

export interface PinSnapshot {
  pins: Record<string, number>; // 0/1 or 0..255 PWM
  analog: Record<string, number>; // ADC counts
}

/**
 * The pairing brain. Safety rules are enforced here, not just in UI:
 * first write to real hardware needs explicit confirmation, an E-stop
 * latches until cleared, and writes are rate-limited.
 */
export class Pairing {
  mode: PairMode = 'mirror';
  transport: PairTransport = 'mock';
  connected = false;
  estopped = false;
  confirmedFirstWrite = false;
  log: PairPacket[] = [];
  lastLatencyMs = 0;
  divergence: string[] = [];
  private lastWriteAt = -Infinity;
  readonly minWriteIntervalMs = 50;
  /** Send hook: real transport or mock. Returns latency ms. */
  send: ((packet: PairPacket) => number) | null = null;

  connect(transport: PairTransport): void {
    this.transport = transport;
    this.connected = true;
    this.estopped = false;
    this.confirmedFirstWrite = false;
  }

  disconnect(): void {
    this.connected = false;
    this.send = null;
  }

  estop(): void {
    this.estopped = true;
    this.record('virtual->real', 'estop', 'E-STOP: all real outputs commanded off');
  }

  clearEstop(): void {
    this.estopped = false;
    this.confirmedFirstWrite = false;
  }

  private record(direction: PairPacket['direction'], kind: string, detail: string, latencyMs = 0): PairPacket {
    const packet: PairPacket = { at: Date.now(), direction, kind, detail, latencyMs };
    this.log.push(packet);
    if (this.log.length > 200) this.log.shift();
    if (latencyMs > 0) this.lastLatencyMs = latencyMs;
    return packet;
  }

  /**
   * Mirror/co-sim: push virtual pin state to the real board.
   * Returns a refusal reason, or null when sent.
   */
  pushVirtual(state: PinSnapshot, now = Date.now()): string | null {
    if (!this.connected) return 'not connected';
    if (this.estopped) return 'E-stop latched — clear it before driving real pins';
    if (!this.confirmedFirstWrite) return 'first write to real hardware needs your confirmation';
    if (now - this.lastWriteAt < this.minWriteIntervalMs) return 'rate limit: writes are capped at 20/s to protect the board';
    this.lastWriteAt = now;
    const detail = Object.entries(state.pins).map(([p, v]) => `${p}=${v}`).join(' ');
    const packet = this.record('virtual->real', this.mode, detail || '(no pins)');
    packet.latencyMs = this.send ? this.send(packet) : 0;
    this.lastLatencyMs = packet.latencyMs;
    return null;
  }

  /** Real board reports its pins/sensors back. */
  receiveReal(state: PinSnapshot): void {
    const detail = [
      ...Object.entries(state.pins).map(([p, v]) => `${p}=${v}`),
      ...Object.entries(state.analog).map(([p, v]) => `${p}≈${v}`),
    ].join(' ');
    this.record('real->virtual', this.mode, detail || '(empty)');
  }

  /**
   * Hardware-in-the-loop compare: same stimulus to virtual and real,
   * report where they diverge (the teaching gold).
   */
  compareHil(virtual: PinSnapshot, real: PinSnapshot, analogTolerance = 24): string[] {
    const out: string[] = [];
    for (const [pin, v] of Object.entries(virtual.pins)) {
      const r = real.pins[pin];
      if (r !== undefined && r !== v) out.push(`${pin}: virtual ${v} vs real ${r}`);
    }
    for (const [pin, v] of Object.entries(virtual.analog)) {
      const r = real.analog[pin];
      if (r !== undefined && Math.abs(r - v) > analogTolerance) {
        out.push(`${pin}: virtual ADC ${v} vs real ${r} (Δ${Math.abs(r - v)} — real sensors are noisy, virtual ones are not)`);
      }
    }
    this.divergence = out;
    return out;
  }
}

/** A mock real peer so the pairing UI/tests work without hardware. */
export class MockPeer {
  pins: Record<string, number> = {};
  analog: Record<string, number> = { A0: 512 };
  latencyMs = 6;
  received: string[] = [];

  handle(packet: PairPacket): number {
    this.received.push(packet.detail);
    for (const part of packet.detail.split(' ')) {
      const [pin, val] = part.split('=');
      if (pin && val !== undefined && !Number.isNaN(Number(val))) this.pins[pin] = Number(val);
    }
    // Real ADCs jitter; the mock does too (±8 counts).
    this.analog.A0 = 512 + Math.round((Math.random() - 0.5) * 16);
    return this.latencyMs + Math.random() * 4;
  }

  snapshot(): PinSnapshot {
    return { pins: { ...this.pins }, analog: { ...this.analog } };
  }
}

/**
 * Companion sketch for a real Uno/ESP32-class board: speaks a tiny
 * line protocol over Serial (and the same lines over BLE UART / WS).
 * Our own code, copy/download from the UI.
 */
export const COMPANION_SKETCH = `// vhdlcodes companion — pair a real board with the virtual bench.
// Protocol (one command per line, 115200 baud):
//   W <pin> <0|1>      digital write      P <pin> <0..255>  PWM
//   R <pin>            read -> "PIN <pin> <0|1>"
//   A <pin>            analog read -> "ADC <pin> <counts>"
//   ESTOP              all outputs off
// Safety: outputs start OFF; nothing drives until the website sends a
// command, and the website asks you to confirm the first write.

const int OUT_PINS[] = {3, 5, 6, 9, 10, 11, 13};
const int N_OUT = 7;

void allOff() {
  for (int i = 0; i < N_OUT; i++) { pinMode(OUT_PINS[i], OUTPUT); digitalWrite(OUT_PINS[i], LOW); }
}

void setup() {
  Serial.begin(115200);
  allOff();
  Serial.println("vhdlcodes companion ready");
}

void loop() {
  if (!Serial.available()) return;
  String line = Serial.readStringUntil('\\n');
  line.trim();
  if (line == "ESTOP") { allOff(); Serial.println("ESTOPPED"); return; }
  char cmd = line.charAt(0);
  int pin = line.substring(2).toInt();
  int val = line.substring(line.lastIndexOf(' ') + 1).toInt();
  if (cmd == 'W') { pinMode(pin, OUTPUT); digitalWrite(pin, val ? HIGH : LOW); }
  else if (cmd == 'P') { pinMode(pin, OUTPUT); analogWrite(pin, constrain(val, 0, 255)); }
  else if (cmd == 'R') { Serial.print("PIN "); Serial.print(pin); Serial.print(' '); Serial.println(digitalRead(pin)); }
  else if (cmd == 'A') { Serial.print("ADC "); Serial.print(pin); Serial.print(' '); Serial.println(analogRead(pin)); }
}
`;

/* ---------------- Real transports (browser only) ---------------- */

export interface BleSession {
  deviceName: string;
  services: { uuid: string; characteristics: { uuid: string; props: string[] }[] }[];
  read(uuid: string): Promise<string>;
  write(uuid: string, text: string): Promise<void>;
  onNotify(uuid: string, cb: (text: string) => void): Promise<void>;
  disconnect(): void;
}

/** Web Bluetooth GATT browser. Must be called from a user gesture. */
export async function connectBle(): Promise<BleSession> {
  const nav = navigator as Navigator & { bluetooth?: any };
  if (!nav.bluetooth) throw new Error('Web Bluetooth is not available in this browser. Chrome/Edge on desktop (or Android Chrome) support it; Safari/Firefox/iOS do not.');
  const device = await nav.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: ['battery_service', 'health_thermometer', 0xfff0, 0xffe0] });
  const server = await device.gatt.connect();
  const services = await server.getPrimaryServices();
  const chars = new Map<string, any>();
  const listing: BleSession['services'] = [];
  for (const svc of services) {
    const cs = await svc.getCharacteristics();
    const entry = { uuid: svc.uuid, characteristics: [] as { uuid: string; props: string[] }[] };
    for (const ch of cs) {
      chars.set(ch.uuid, ch);
      const props = ['read', 'write', 'notify', 'indicate'].filter((p) => ch.properties[p]);
      entry.characteristics.push({ uuid: ch.uuid, props });
    }
    listing.push(entry);
  }
  return {
    deviceName: device.name ?? '(unnamed device)',
    services: listing,
    async read(uuid: string): Promise<string> {
      const ch = chars.get(uuid);
      if (!ch) throw new Error(`characteristic ${uuid} not found`);
      const v: DataView = await ch.readValue();
      return [...new Uint8Array(v.buffer)].map((b) => b.toString(16).padStart(2, '0')).join(' ');
    },
    async write(uuid: string, text: string): Promise<void> {
      const ch = chars.get(uuid);
      if (!ch) throw new Error(`characteristic ${uuid} not found`);
      await ch.writeValue(new TextEncoder().encode(text));
    },
    async onNotify(uuid: string, cb: (text: string) => void): Promise<void> {
      const ch = chars.get(uuid);
      if (!ch) throw new Error(`characteristic ${uuid} not found`);
      await ch.startNotifications();
      ch.addEventListener('characteristicvaluechanged', (e: any) => {
        const v: DataView = e.target.value;
        cb(new TextDecoder().decode(v));
      });
    },
    disconnect(): void {
      try { device.gatt?.disconnect(); } catch { /* already gone */ }
    },
  };
}

export interface SerialSession {
  write(text: string): Promise<void>;
  setSignals(dtr: boolean, rts: boolean): Promise<void>;
  close(): Promise<void>;
}

/**
 * Web Serial UART. Bytes land on the ConsoleBus as the 'real-uart'
 * transport; DTR/RTS toggles let you reset real boards.
 */
export async function connectSerial(
  baudRate: number,
  onData: (text: string) => void,
  onClose: () => void,
): Promise<SerialSession> {
  const nav = navigator as Navigator & { serial?: any };
  if (!nav.serial) throw new Error('Web Serial is not available in this browser. Chrome/Edge on desktop support it; Safari/Firefox/iOS/Android do not.');
  const port = await nav.serial.requestPort();
  await port.open({ baudRate });
  const decoder = new TextDecoderStream();
  const readableClosed = port.readable.pipeTo(decoder.writable).catch(() => undefined);
  const reader = decoder.readable.getReader();
  let closed = false;
  (async () => {
    try {
      while (!closed) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) onData(value);
      }
    } catch { /* port went away */ }
    onClose();
  })();
  const writer = port.writable.getWriter();
  const encoder = new TextEncoder();
  return {
    async write(text: string): Promise<void> {
      await writer.write(encoder.encode(text));
    },
    async setSignals(dtr: boolean, rts: boolean): Promise<void> {
      await port.setSignals({ dataTerminalReady: dtr, requestToSend: rts });
    },
    async close(): Promise<void> {
      closed = true;
      try { await reader.cancel(); } catch { /* noop */ }
      try { writer.releaseLock(); } catch { /* noop */ }
      await readableClosed;
      try { await port.close(); } catch { /* noop */ }
    },
  };
}

export interface CameraSession {
  stream: MediaStream;
  stop(): void;
}

export async function startCamera(video: HTMLVideoElement): Promise<CameraSession> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Camera access (getUserMedia) is not available here — it needs a secure context (https or localhost).');
  }
  const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
  video.srcObject = stream;
  await video.play();
  return {
    stream,
    stop(): void {
      stream.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
    },
  };
}

export async function startMic(): Promise<{ stream: MediaStream; analyser: AnalyserNode; ctx: AudioContext; stop(): void }> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Microphone access (getUserMedia) is not available here — it needs a secure context (https or localhost).');
  }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const ctx = new AudioContext();
  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  source.connect(analyser);
  return {
    stream,
    analyser,
    ctx,
    stop(): void {
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close();
    },
  };
}

/** Mic level 0..1 + dominant frequency from an analyser. */
export function micLevel(analyser: AnalyserNode, sampleRate: number): { level: number; peakHz: number } {
  const time = new Float32Array(analyser.fftSize);
  analyser.getFloatTimeDomainData(time);
  let sum = 0;
  for (const s of time) sum += s * s;
  const level = Math.min(1, Math.sqrt(sum / time.length) * 4);
  const freq = new Float32Array(analyser.frequencyBinCount);
  analyser.getFloatFrequencyData(freq);
  let peak = 0;
  for (let i = 1; i < freq.length; i++) if (freq[i] > freq[peak]) peak = i;
  return { level, peakHz: Math.round((peak * sampleRate) / analyser.fftSize) };
}

/** Sobel edge magnitude for one frame — the camera "see like a robot" view. */
export function edgeFrame(gray: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const gx = -gray[i - width - 1] - 2 * gray[i - 1] - gray[i + width - 1]
        + gray[i - width + 1] + 2 * gray[i + 1] + gray[i + width + 1];
      const gy = -gray[i - width - 1] - 2 * gray[i - width] - gray[i - width + 1]
        + gray[i + width - 1] + 2 * gray[i + width] + gray[i + width + 1];
      out[i] = Math.min(255, Math.hypot(gx, gy));
    }
  }
  return out;
}
