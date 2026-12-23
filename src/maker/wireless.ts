/**
 * Wireless lab models — simplified, honest, and interactive.
 *
 * Everything here is a teaching model, labelled as such in the UI:
 * ideal LC resonance, textbook AM/FM, a radix-2 FFT spectrum, Friis
 * path loss, 802.11-style CSMA/CA backoff, BLE advertising/GATT shapes,
 * a build-your-own protocol sandbox (preamble/sync/packet/CRC/
 * modulation/BER), and phased-array beamforming via the array factor.
 * No real radio is involved.
 */

export function lcResonanceHz(lHenries: number, cFarads: number): number {
  if (lHenries <= 0 || cFarads <= 0) return 0;
  return 1 / (2 * Math.PI * Math.sqrt(lHenries * cFarads));
}

export function wavelengthM(hz: number): number {
  return hz > 0 ? 299792458 / hz : 0;
}

/** Quality factor of a series RLC tank. */
export function tankQ(lHenries: number, cFarads: number, rOhms: number): number {
  if (rOhms <= 0) return Infinity;
  return Math.sqrt(lHenries / cFarads) / rOhms;
}

/** Tank impedance magnitude at a frequency (parallel LC, series loss R). */
export function tankImpedance(lHenries: number, cFarads: number, rOhms: number, hz: number): number {
  const w = 2 * Math.PI * hz;
  const xl = w * lHenries;
  const xc = 1 / (w * cFarads);
  // Parallel combination of (R + jXL) and (-jXC).
  const denomRe = rOhms;
  const denomIm = xl - xc;
  const num = Math.hypot(xl * xc, rOhms * xc);
  const den = Math.hypot(denomRe, denomIm);
  return den === 0 ? Infinity : num / den;
}

/** Radix-2 FFT magnitude spectrum (dB, normalised to peak = 0 dB). */
export function fftMagnitudesDb(samples: number[]): number[] {
  const n = 1 << Math.floor(Math.log2(samples.length));
  const re = samples.slice(0, n);
  const im = new Array(n).fill(0);
  // Bit reversal.
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cwr = 1;
      let cwi = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k];
        const ui = im[i + k];
        const vr = re[i + k + len / 2] * cwr - im[i + k + len / 2] * cwi;
        const vi = re[i + k + len / 2] * cwi + im[i + k + len / 2] * cwr;
        re[i + k] = ur + vr;
        im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr;
        im[i + k + len / 2] = ui - vi;
        const nwr = cwr * wr - cwi * wi;
        cwi = cwr * wi + cwi * wr;
        cwr = nwr;
      }
    }
  }
  const mags = re.map((r, i) => Math.hypot(r, im[i]) / (n / 2));
  const peak = Math.max(...mags, 1e-12);
  return mags.map((m) => 20 * Math.log10(Math.max(m, 1e-9) / peak));
}

export function peakBin(db: number[]): number {
  let best = 0;
  for (let i = 1; i < db.length / 2; i++) if (db[i] > db[best]) best = i;
  return best;
}

export interface RadioSignal {
  samples: number[];
  sampleRate: number;
  carrierHz: number;
  kind: 'AM' | 'FM' | 'CW';
}

/**
 * Generate an AM/FM/CW waveform at audio-friendly scaled frequencies
 * (the UI labels the scaling: real RF is shown via the resonance math,
 * the waveform you hear/see is a scaled model).
 */
export function generateRadio(opts: {
  kind: 'AM' | 'FM' | 'CW';
  carrierHz: number;
  modHz: number;
  modDepth: number; // AM 0..1, FM deviation in Hz
  seconds: number;
  sampleRate: number;
}): RadioSignal {
  const n = Math.floor(opts.seconds * opts.sampleRate);
  const samples = new Array(n).fill(0);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / opts.sampleRate;
    const mod = Math.sin(2 * Math.PI * opts.modHz * t);
    if (opts.kind === 'AM') {
      samples[i] = (1 + opts.modDepth * mod) * Math.sin(2 * Math.PI * opts.carrierHz * t) * 0.6;
    } else if (opts.kind === 'FM') {
      const f = opts.carrierHz + opts.modDepth * mod;
      phase += (2 * Math.PI * f) / opts.sampleRate;
      samples[i] = Math.sin(phase) * 0.8;
    } else {
      samples[i] = Math.sin(2 * Math.PI * opts.carrierHz * t) * 0.8;
    }
  }
  return { samples, sampleRate: opts.sampleRate, carrierHz: opts.carrierHz, kind: opts.kind };
}

/** Envelope detector (AM demod) with a simple RC smoother. */
export function demodulateAm(samples: number[], sampleRate: number, rcHz = 3000): number[] {
  const alpha = 1 - Math.exp((-2 * Math.PI * rcHz) / sampleRate);
  let env = 0;
  return samples.map((s) => {
    env += alpha * (Math.abs(s) - env);
    return env;
  });
}

/** Friis free-space path loss, dB. */
export function pathLossDb(distanceM: number, freqHz: number): number {
  const lambda = wavelengthM(freqHz);
  return 20 * Math.log10((4 * Math.PI * Math.max(0.1, distanceM)) / lambda);
}

export function fieldStrength(distanceM: number, txPowerW = 0.1): number {
  // E ~ sqrt(30*P)/d  (V/m, free space, isotropic)
  return Math.sqrt(30 * txPowerW) / Math.max(0.1, distanceM);
}

/* ---------------- Beamforming ---------------- */

export interface ArrayConfig {
  elements: number;
  spacingLambda: number; // element spacing in wavelengths
  steerDeg: number;
  taper: 'uniform' | 'hann';
}

/** Phase (radians) each element needs to steer the beam to steerDeg. */
export function elementPhases(cfg: ArrayConfig): number[] {
  const steer = (cfg.steerDeg * Math.PI) / 180;
  const phases: number[] = [];
  for (let k = 0; k < cfg.elements; k++) {
    phases.push(-2 * Math.PI * cfg.spacingLambda * k * Math.sin(steer));
  }
  return phases;
}

/**
 * Array factor magnitude (normalised 0..1) at angle thetaDeg for a
 * linear array steered per cfg. This is the textbook pattern: main
 * lobe at the steer angle, sidelobes, grating lobes when spacing > λ/2.
 */
export function arrayFactor(cfg: ArrayConfig, thetaDeg: number): number {
  const theta = (thetaDeg * Math.PI) / 180;
  const phases = elementPhases(cfg);
  let re = 0;
  let im = 0;
  let wsum = 0;
  for (let k = 0; k < cfg.elements; k++) {
    const w = cfg.taper === 'hann' && cfg.elements > 1
      ? 0.5 - 0.5 * Math.cos((2 * Math.PI * k) / (cfg.elements - 1))
      : 1;
    const phase = 2 * Math.PI * cfg.spacingLambda * k * Math.sin(theta) + phases[k];
    re += w * Math.cos(phase);
    im += w * Math.sin(phase);
    wsum += w;
  }
  return wsum === 0 ? 0 : Math.hypot(re, im) / wsum;
}

export function beamPeakDeg(cfg: ArrayConfig): number {
  let best = -90;
  let bestVal = -1;
  for (let a = -90; a <= 90; a += 0.25) {
    const v = arrayFactor(cfg, a);
    if (v > bestVal) { bestVal = v; best = a; }
  }
  return best;
}

/** Approximate half-power beamwidth, degrees. */
export function beamwidthDeg(cfg: ArrayConfig): number {
  const peak = beamPeakDeg(cfg);
  const target = arrayFactor(cfg, peak) / Math.SQRT2;
  let lo = peak;
  let hi = peak;
  while (lo > -90 && arrayFactor(cfg, lo) > target) lo -= 0.25;
  while (hi < 90 && arrayFactor(cfg, hi) > target) hi += 0.25;
  return hi - lo;
}

/* ---------------- Wi-Fi CSMA/CA ---------------- */

export interface CsmaResult {
  events: { t: number; station: number; action: string }[];
  collisions: number;
  delivered: number;
  channelUtilisation: number;
}

/**
 * Simplified 802.11 DCF: stations sense the channel, back off a random
 * number of slots (contention window doubles on collision), transmit.
 * Deterministic with a seeded RNG so lessons/tests are repeatable.
 */
export function simulateCsma(stations: number, slots = 400, seed = 42): CsmaResult {
  let rngState = seed >>> 0;
  const rand = () => {
    rngState = (rngState * 1664525 + 1013904223) >>> 0;
    return rngState / 4294967296;
  };
  const cw = new Array(stations).fill(15);
  const backoff = Array.from({ length: stations }, () => Math.floor(rand() * 16));
  const events: CsmaResult['events'] = [];
  let collisions = 0;
  let delivered = 0;
  let busySlots = 0;
  const txLen = 8; // slots per frame
  let t = 0;
  while (t < slots) {
    const ready = backoff.map((b, i) => (b === 0 ? i : -1)).filter((i) => i >= 0);
    if (ready.length === 1) {
      const st = ready[0];
      events.push({ t, station: st, action: 'TX frame (channel idle, backoff done)' });
      delivered++;
      busySlots += txLen;
      cw[st] = 15;
      backoff[st] = 1 + Math.floor(rand() * (cw[st] + 1));
      t += txLen;
      for (let i = 0; i < stations; i++) if (i !== st && backoff[i] > 0) backoff[i] = Math.max(0, backoff[i] - 1);
    } else if (ready.length > 1) {
      collisions++;
      busySlots += txLen;
      for (const st of ready) {
        events.push({ t, station: st, action: 'COLLISION — window doubles' });
        cw[st] = Math.min(1023, cw[st] * 2 + 1);
        backoff[st] = 1 + Math.floor(rand() * (cw[st] + 1));
      }
      t += txLen;
    } else {
      // Idle slot: everyone counts down.
      for (let i = 0; i < stations; i++) backoff[i]--;
      t += 1;
    }
  }
  return { events, collisions, delivered, channelUtilisation: busySlots / slots };
}

/* ---------------- BLE (virtual) ---------------- */

export interface BleDevice {
  name: string;
  address: string;
  rssi: number;
  services: { uuid: string; name: string; characteristics: { uuid: string; name: string; props: string[]; value: string }[] }[];
}

export function virtualBleDevices(): BleDevice[] {
  return [
    {
      name: 'vhdlcodes-sensor',
      address: 'C0:DE:12:34:56:01',
      rssi: -54,
      services: [
        {
          uuid: '1809', name: 'Health Thermometer',
          characteristics: [
            { uuid: '2A1C', name: 'Temperature', props: ['read', 'notify'], value: '24.6 °C' },
          ],
        },
        {
          uuid: '180F', name: 'Battery',
          characteristics: [
            { uuid: '2A19', name: 'Battery Level', props: ['read', 'notify'], value: '87 %' },
          ],
        },
      ],
    },
    {
      name: 'vhdlcodes-led',
      address: 'C0:DE:12:34:56:02',
      rssi: -67,
      services: [
        {
          uuid: 'FFF0', name: 'LED Control (custom)',
          characteristics: [
            { uuid: 'FFF1', name: 'LED State', props: ['read', 'write'], value: 'off' },
            { uuid: 'FFF2', name: 'Brightness', props: ['read', 'write'], value: '128' },
          ],
        },
      ],
    },
  ];
}

/** One advertising burst: three channels, 37/38/39, as BLE does. */
export function bleAdvertisement(device: BleDevice, intervalMs = 100): { channel: number; atMs: number; payload: string }[] {
  return [37, 38, 39].map((channel, i) => ({
    channel,
    atMs: i * 0.4,
    payload: `ADV_IND ${device.name} (${device.address}) every ${intervalMs} ms`,
  }));
}

/* ---------------- Build-your-own protocol ---------------- */

export type Modulation = 'ASK' | 'FSK' | 'PSK' | 'QAM16';

export interface ProtocolConfig {
  preambleBits: number;
  syncWord: string; // hex
  payloadBytes: number;
  crc: 'none' | 'crc8' | 'crc16';
  modulation: Modulation;
  dataRateKbps: number;
  snrDb: number;
}

export function crc16(data: number[]): number {
  let crc = 0xffff;
  for (const byte of data) {
    crc ^= byte << 8;
    for (let k = 0; k < 8; k++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

export function crc8(data: number[]): number {
  let crc = 0;
  for (const byte of data) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) {
      crc = crc & 0x80 ? ((crc << 1) ^ 0x07) & 0xff : (crc << 1) & 0xff;
    }
  }
  return crc;
}

/** Q-function approximation for BER curves. */
export function qFunction(x: number): number {
  if (x < 0) return 1 - qFunction(-x);
  const t = 1 / (1 + 0.2316419 * x);
  const poly = t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return (Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI)) * poly;
}

/** Bit error rate vs Eb/N0 for common modulations (textbook curves). */
export function ber(modulation: Modulation, ebN0Db: number): number {
  const g = Math.pow(10, ebN0Db / 10);
  switch (modulation) {
    case 'ASK': return qFunction(Math.sqrt(g)); // non-coherent-ish approx
    case 'FSK': return qFunction(Math.sqrt(g));
    case 'PSK': return qFunction(Math.sqrt(2 * g)); // BPSK
    case 'QAM16': return Math.min(0.5, 0.75 * qFunction(Math.sqrt(0.4 * g)));
  }
}

export interface PacketResult {
  frameBits: number;
  airtimeMs: number;
  ber: number;
  packetErrorRate: number;
  crcOkProbability: number;
  frameHex: string;
  explanation: string;
}

export function analyseProtocol(cfg: ProtocolConfig, payload: number[] = [0x48, 0x69]): PacketResult {
  const syncBits = cfg.syncWord.replace(/[^0-9a-fA-F]/g, '').length * 4;
  const crcBits = cfg.crc === 'crc16' ? 16 : cfg.crc === 'crc8' ? 8 : 0;
  const headerBits = 16; // length + address, our teaching header
  const frameBits = cfg.preambleBits + syncBits + headerBits + cfg.payloadBytes * 8 + crcBits;
  const bitsPerSymbol = cfg.modulation === 'QAM16' ? 4 : 1;
  const airtimeMs = frameBits / (cfg.dataRateKbps * 1000) * 1000;
  const b = ber(cfg.modulation, cfg.snrDb);
  const per = 1 - Math.pow(1 - b, frameBits);
  const crcVal = cfg.crc === 'crc16' ? crc16(payload).toString(16).padStart(4, '0')
    : cfg.crc === 'crc8' ? crc8(payload).toString(16).padStart(2, '0') : '';
  const frameHex = [
    'AA'.repeat(Math.max(1, Math.ceil(cfg.preambleBits / 8))),
    cfg.syncWord.toUpperCase(),
    payload.map((p) => p.toString(16).padStart(2, '0')).join('').toUpperCase(),
    crcVal.toUpperCase(),
  ].filter(Boolean).join(' ');
  void bitsPerSymbol;
  return {
    frameBits,
    airtimeMs,
    ber: b,
    packetErrorRate: per,
    crcOkProbability: 1 - per,
    frameHex,
    explanation:
      `${frameBits} bits on air for ${cfg.payloadBytes} payload bytes ` +
      `(${((cfg.payloadBytes * 8) / frameBits * 100).toFixed(0)}% efficiency). ` +
      `At ${cfg.snrDb} dB Eb/N0, ${cfg.modulation} BER ≈ ${b.toExponential(1)}, ` +
      `so about ${(per * 100).toFixed(1)}% of packets arrive with an error` +
      (cfg.crc === 'none' ? ' — and with no CRC you would never know.' : `; the ${cfg.crc.toUpperCase()} catches them and you retransmit.`),
  };
}
