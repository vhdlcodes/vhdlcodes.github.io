/**
 * RF teaching maths — antennas, bands, noise, QAM.
 *
 * Honest labels: wavelength / resonant-length / array maths are exact
 * physics. Impedance-vs-detune, S11 shape, gain and efficiency are
 * simplified labelled teaching models (a real antenna needs a VNA and
 * a chamber; the shapes and trade-offs here are the right ones).
 * Pure module: no DOM, unit-tested in tests/rf-tests.ts.
 */

export const C_MM_PER_MHZ = 299_792.458; // c in mm·MHz (λ[mm] = c / f[MHz])

export type AntennaKind =
  | 'trace' | 'patch' | 'dipole' | 'monopole' | 'loop' | 'ifa' | 'pifa';

export interface AntennaSpec {
  kind: AntennaKind;
  label: string;
  /** Resonant length as a fraction of wavelength (free space). */
  fraction: number;
  /** Typical feed-point resistance at resonance, ohms. */
  feedOhms: number;
  /** Typical peak gain, dBi (teaching value). */
  gainDbi: number;
  /** Typical radiation efficiency 0..1 (teaching value). */
  efficiency: number;
  /** Fractional -10 dB bandwidth, percent (teaching value). */
  bandwidthPct: number;
  /** True when the wave mostly lives in/on the substrate (slows down). */
  substrateBound: boolean;
  note: string;
}

export const ANTENNAS: Record<AntennaKind, AntennaSpec> = {
  trace: {
    kind: 'trace', label: 'PCB trace (meander)', fraction: 0.25, feedOhms: 50,
    gainDbi: 1.5, efficiency: 0.62, bandwidthPct: 6, substrateBound: true,
    note: 'A λ/4 copper wiggle on the board edge. Free, tiny, and lossy — keep copper and ground pour away from it.',
  },
  patch: {
    kind: 'patch', label: 'Microstrip patch', fraction: 0.5, feedOhms: 50,
    gainDbi: 6.5, efficiency: 0.8, bandwidthPct: 3, substrateBound: true,
    note: 'A λ/2 copper plate over a ground plane. Directional, narrowband — GPS and 5 GHz Wi-Fi love it.',
  },
  dipole: {
    kind: 'dipole', label: 'Dipole', fraction: 0.5, feedOhms: 73,
    gainDbi: 2.15, efficiency: 0.95, bandwidthPct: 10, substrateBound: false,
    note: 'The reference antenna: two λ/4 arms, 73 Ω, donut pattern. Everything else is measured against it.',
  },
  monopole: {
    kind: 'monopole', label: 'Monopole / whip', fraction: 0.25, feedOhms: 36.5,
    gainDbi: 2.15, efficiency: 0.9, bandwidthPct: 10, substrateBound: false,
    note: 'Half a dipole standing on a ground plane — the plane is the other half. Starve the ground, starve the antenna.',
  },
  loop: {
    kind: 'loop', label: 'Loop', fraction: 1.0, feedOhms: 100,
    gainDbi: 1.0, efficiency: 0.55, bandwidthPct: 2, substrateBound: true,
    note: 'A full-wavelength ring. Small loops are magnetic and shrug off electric-field noise — NFC lives here.',
  },
  ifa: {
    kind: 'ifa', label: 'IFA (inverted-F)', fraction: 0.25, feedOhms: 50,
    gainDbi: 2.0, efficiency: 0.75, bandwidthPct: 8, substrateBound: true,
    note: 'A λ/4 arm folded over ground with a shorting leg — the workhorse inside BLE/Wi-Fi modules.',
  },
  pifa: {
    kind: 'pifa', label: 'PIFA (planar inverted-F)', fraction: 0.25, feedOhms: 50,
    gainDbi: 3.0, efficiency: 0.78, bandwidthPct: 9, substrateBound: true,
    note: 'IFA with a plate instead of a wire: wider bandwidth, phone-antenna heritage.',
  },
};

export interface Band {
  id: string;
  label: string;
  freqMHz: number;
  use: string;
  antenna: AntennaKind;
}

export const BANDS: Band[] = [
  { id: 'fm', label: 'FM radio', freqMHz: 98, use: 'Broadcast FM — why car whips are ~75 cm', antenna: 'monopole' },
  { id: 'ism433', label: '433 MHz ISM', freqMHz: 433, use: 'Key fobs, weather stations, cheap telemetry', antenna: 'trace' },
  { id: 'lora868', label: '868 MHz LoRa (EU)', freqMHz: 868, use: 'LoRaWAN Europe — long range, tiny data', antenna: 'monopole' },
  { id: 'lora915', label: '915 MHz LoRa (US)', freqMHz: 915, use: 'LoRaWAN Americas / ISM', antenna: 'monopole' },
  { id: 'gps', label: 'GPS L1', freqMHz: 1575.42, use: 'Satellite navigation — signals below the noise floor', antenna: 'patch' },
  { id: 'wifi24', label: '2.4 GHz Bluetooth / Wi-Fi', freqMHz: 2440, use: 'BLE, Wi-Fi, Zigbee, Thread — the crowded band', antenna: 'ifa' },
  { id: 'wifi5', label: '5 GHz Wi-Fi', freqMHz: 5500, use: 'Wi-Fi 5/6 — wider channels, shorter reach', antenna: 'patch' },
  { id: 'wifi6e', label: '6 GHz Wi-Fi 6E/7', freqMHz: 6500, use: 'Wi-Fi 6E/7 — clean spectrum, 320 MHz channels', antenna: 'patch' },
];

export function wavelengthMm(freqMHz: number): number {
  return C_MM_PER_MHZ / freqMHz;
}

/** Effective permittivity seen by a substrate-bound antenna (teaching approx). */
export function effectiveEr(er: number, substrateBound: boolean): number {
  return substrateBound ? (er + 1) / 2 : 1;
}

/**
 * Resonant physical length (mm) for an antenna kind at a frequency.
 * Wire antennas get the classic 0.95 end-effect shortening; substrate
 * antennas slow by 1/sqrt(er_eff) — that is why a 2.4 GHz trace on FR4
 * is ~23 mm, not the free-space 31 mm.
 */
export function resonantLengthMm(kind: AntennaKind, freqMHz: number, er = 4.4): number {
  const spec = ANTENNAS[kind];
  const lambda = wavelengthMm(freqMHz);
  const slow = 1 / Math.sqrt(effectiveEr(er, spec.substrateBound));
  const endEffect = spec.substrateBound ? 1 : 0.95;
  return spec.fraction * lambda * slow * endEffect;
}

/** Inverse: resonant frequency (MHz) of a physical length. */
export function resonantFreqMHz(kind: AntennaKind, lengthMm: number, er = 4.4): number {
  const spec = ANTENNAS[kind];
  const slow = 1 / Math.sqrt(effectiveEr(er, spec.substrateBound));
  const endEffect = spec.substrateBound ? 1 : 0.95;
  const lambda = lengthMm / (spec.fraction * slow * endEffect);
  return C_MM_PER_MHZ / lambda;
}

export interface AntennaParams {
  kind: AntennaKind;
  lengthMm: number;
  widthMm: number;
  er: number;
  freqMHz: number;
  /** Series matching inductor, nH (0 = none). */
  matchLnH: number;
  /** Series matching capacitor, pF (0 = none / short). */
  matchCpF: number;
}

export interface AntennaResult {
  fResMHz: number;
  detunePct: number;
  zinR: number;
  zinX: number;
  gammaMag: number;
  s11Db: number;
  vswr: number;
  /** Fraction of TX power actually radiated (mismatch × efficiency). */
  radiatedPct: number;
  gainDbi: number;
  efficiencyPct: number;
  bandwidthMHz: number;
  verdict: string;
}

/**
 * Simplified impedance model: R stays near the feed resistance, X swings
 * through zero at resonance with a slope set by bandwidth (Q). Series
 * matching L/C add reactance. S11/VSWR then follow exactly from Z.
 */
export function antennaResponse(p: AntennaParams): AntennaResult {
  const spec = ANTENNAS[p.kind];
  const fRes = resonantFreqMHz(p.kind, p.lengthMm, p.er);
  const ratio = p.freqMHz / fRes;
  // Wider trace/plate -> lower Q -> wider bandwidth (teaching scaling).
  const widthFactor = Math.min(2.2, Math.max(0.55, 0.7 + p.widthMm / 6));
  const bwPct = spec.bandwidthPct * widthFactor;
  const q = 100 / Math.max(1, bwPct);
  const zinR = spec.feedOhms * (0.75 + 0.25 * Math.exp(-Math.pow((ratio - 1) * 3, 2)));
  let zinX = spec.feedOhms * q * (ratio - 1 / ratio) * 0.5;
  // Series matching network.
  if (p.matchLnH > 0) zinX += 2 * Math.PI * p.freqMHz * 1e6 * p.matchLnH * 1e-9;
  if (p.matchCpF > 0) zinX -= 1 / (2 * Math.PI * p.freqMHz * 1e6 * p.matchCpF * 1e-12);
  const num = Math.hypot(zinR - 50, zinX);
  const den = Math.hypot(zinR + 50, zinX);
  const gamma = den === 0 ? 1 : num / den;
  const s11Db = 20 * Math.log10(Math.max(gamma, 1e-4));
  const vswr = gamma >= 0.999 ? 99 : (1 + gamma) / (1 - gamma);
  const mismatchEff = 1 - gamma * gamma;
  const eff = spec.efficiency * Math.min(1, widthFactor);
  const radiatedPct = mismatchEff * eff * 100;
  const detunePct = (ratio - 1) * 100;
  const verdict =
    s11Db <= -14 ? 'Excellent match — the radio sees ~50 Ω and nearly all power radiates.'
    : s11Db <= -10 ? 'Good match (S11 ≤ −10 dB is the usual shipping bar).'
    : s11Db <= -6 ? 'Mediocre — over a quarter of your power bounces back. Trim length or add matching.'
    : 'Poor match — most power reflects. The antenna is the wrong size for this band, or needs matching.';
  return {
    fResMHz: fRes, detunePct, zinR, zinX, gammaMag: gamma, s11Db, vswr,
    radiatedPct, gainDbi: spec.gainDbi + 10 * Math.log10(Math.max(eff, 0.01)),
    efficiencyPct: eff * 100, bandwidthMHz: (bwPct / 100) * fRes, verdict,
  };
}

export function s11Curve(p: AntennaParams, points = 81): { freqMHz: number; s11Db: number; vswr: number }[] {
  const fRes = resonantFreqMHz(p.kind, p.lengthMm, p.er);
  const lo = Math.min(p.freqMHz, fRes) * 0.55;
  const hi = Math.max(p.freqMHz, fRes) * 1.55;
  const out = [];
  for (let i = 0; i < points; i++) {
    const f = lo + ((hi - lo) * i) / (points - 1);
    const r = antennaResponse({ ...p, freqMHz: f });
    out.push({ freqMHz: f, s11Db: r.s11Db, vswr: r.vswr });
  }
  return out;
}

/** Normalized radiation amplitude 0..1 at angle deg from broadside/up. */
export function patternAmplitude(kind: AntennaKind, deg: number): number {
  const th = (deg * Math.PI) / 180;
  switch (kind) {
    case 'dipole': return Math.abs(Math.cos(th)); // donut: max broadside, null off the ends
    case 'monopole': return Math.abs(Math.cos(th));
    case 'loop': return Math.abs(Math.sin(th)); // small loop: null through the ring axis
    case 'patch': return Math.pow(Math.max(0, Math.cos(th)), 1.4); // one-sided beam
    case 'pifa': return 0.45 + 0.55 * Math.max(0, Math.cos(th));
    case 'ifa': return 0.6 + 0.4 * Math.abs(Math.cos(th));
    case 'trace': return 0.55 + 0.45 * Math.abs(Math.cos(th));
  }
}

/* ---------------- QAM / modulation ---------------- */

export type QamOrder = 4 | 16 | 64 | 256;

export interface ConstellationPoint { i: number; q: number; bits: string }

/** Square QAM constellation, average power normalized to 1. */
export function qamPoints(order: QamOrder): ConstellationPoint[] {
  const side = Math.sqrt(order);
  const bitsPerSymbol = Math.log2(order);
  const norm = Math.sqrt((2 * (order - 1)) / 3);
  const pts: ConstellationPoint[] = [];
  for (let a = 0; a < side; a++) {
    for (let b = 0; b < side; b++) {
      pts.push({
        i: (2 * a - (side - 1)) / norm,
        q: (2 * b - (side - 1)) / norm,
        bits: (a * side + b).toString(2).padStart(bitsPerSymbol, '0'),
      });
    }
  }
  return pts;
}

/** Q-function approximation (Abramowitz–Stegun erfc). */
export function qFunction(x: number): number {
  if (x < 0) return 1 - qFunction(-x);
  const t = 1 / (1 + 0.3275911 * x);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return 0.5 * (1 - y);
}

export interface QamMetrics {
  bitsPerSymbol: number;
  evmPct: number;
  ber: number;
  /** SNR (dB) needed for BER ≈ 1e-6, teaching approximation. */
  requiredSnrDb: number;
  verdict: string;
}

export function qamMetrics(order: QamOrder, snrDb: number): QamMetrics {
  const bits = Math.log2(order);
  const snr = Math.pow(10, snrDb / 10);
  const evmPct = 100 / Math.sqrt(snr);
  // Standard square-QAM BER approximation in AWGN.
  const ebN0 = snr / bits;
  const arg = Math.sqrt(((3 * bits) / (order - 1)) * ebN0);
  const ber = Math.min(0.5, ((4 / bits) * (1 - 1 / Math.sqrt(order))) * qFunction(arg));
  const requiredSnrDb = { 4: 10.5, 16: 17.5, 64: 23.5, 256: 29.5 }[order];
  const verdict =
    ber < 1e-6 ? 'Clean link — errors are rare; coding mops up the rest.'
    : ber < 1e-3 ? 'Workable — forward error correction earns its keep here.'
    : ber < 1e-2 ? 'Struggling — the receiver will downshift to a tougher, slower modulation.'
    : 'Broken — constellation clouds overlap; symbols land in the wrong box.';
  return { bitsPerSymbol: bits, evmPct, ber, requiredSnrDb, verdict };
}

/**
 * Simplified Wi-Fi PHY rate: data subcarriers × bits × code rate ×
 * spatial streams / OFDM symbol time (802.11ax-style 12.8 µs + GI).
 */
export function wifiRateMbps(opts: {
  order: QamOrder; streams: number; widthMHz: number; codeRate?: number; giUs?: number;
}): number {
  const dataSubcarriers: Record<number, number> = { 20: 234, 40: 468, 80: 980, 160: 1960, 320: 3920 };
  const sc = dataSubcarriers[opts.widthMHz] ?? Math.round(opts.widthMHz * 11.7);
  const bits = Math.log2(opts.order);
  const symbolUs = 12.8 + (opts.giUs ?? 0.8);
  return (sc * bits * (opts.codeRate ?? 5 / 6) * opts.streams) / symbolUs;
}

export interface ModulationInfo {
  id: 'ask' | 'fsk' | 'psk' | 'qam';
  label: string;
  idea: string;
  bitsPerSymbol: string;
  usedBy: string;
  weakness: string;
}

export const MODULATIONS: ModulationInfo[] = [
  { id: 'ask', label: 'ASK / OOK', idea: 'Amplitude carries the bit: carrier on = 1, off = 0 (on-off keying).', bitsPerSymbol: '1', usedBy: '433 MHz fobs, NFC, garage doors', weakness: 'Any noise looks like signal — no amplitude headroom.' },
  { id: 'fsk', label: 'FSK / GFSK', idea: 'Frequency carries the bit: two tones, hop between them.', bitsPerSymbol: '1 (BLE) – 2', usedBy: 'Bluetooth LE, LoRa is its chirpy cousin (CSS)', weakness: 'Constant envelope is efficient, but 1 bit/symbol is slow.' },
  { id: 'psk', label: 'PSK (BPSK/QPSK)', idea: 'Phase carries the bits: rotate the carrier 90°/180° per symbol.', bitsPerSymbol: '1–2', usedBy: 'GPS, Wi-Fi low rates, satellite', weakness: 'Tough and noise-proof, but caps at 2 bits/symbol.' },
  { id: 'qam', label: 'QAM', idea: 'Amplitude AND phase together: a grid of I/Q points, each a symbol.', bitsPerSymbol: '4–10+', usedBy: 'Wi-Fi, 5G, cable, DSL — everything fast', weakness: 'Dense grids need clean, strong signal; noise smears points into neighbours.' },
];

/* ---------------- Noise cancellation ---------------- */

export interface NoiseParams {
  /** Interference strength relative to signal, dB (positive = louder). */
  interferenceDb: number;
  filterOn: boolean;
  shieldingOn: boolean;
  differentialOn: boolean;
  groundingOn: boolean;
}

export interface NoiseResult {
  snrBeforeDb: number;
  snrAfterDb: number;
  improvementDb: number;
  berBefore: number;
  berAfter: number;
  notes: string[];
}

/** Teaching model: each defence removes a labelled slice of interference. */
export function noiseModel(p: NoiseParams): NoiseResult {
  const baseSnr = 18; // clean-channel SNR before the interferer arrives
  const snrBefore = baseSnr - Math.max(0, p.interferenceDb);
  const notes: string[] = [];
  let gain = 0;
  if (p.filterOn) { gain += 9; notes.push('Band-pass filter: rejects out-of-band energy before it can saturate the front end (+9 dB).'); }
  if (p.shieldingOn) { gain += 7; notes.push('Shielding / ground pour: copper cage + short return paths keep fields out (+7 dB).'); }
  if (p.differentialOn) { gain += 11; notes.push('Differential signalling: noise hits both wires equally and subtracts away — common-mode rejection (+11 dB).'); }
  if (p.groundingOn) { gain += 5; notes.push('Solid grounding / decoupling: stops supply and ground bounce from modulating your signal (+5 dB).'); }
  const snrAfter = Math.min(baseSnr + 6, snrBefore + gain);
  const ber = (snrDb: number) => qamMetrics(16, snrDb).ber;
  return {
    snrBeforeDb: snrBefore, snrAfterDb: snrAfter,
    improvementDb: snrAfter - snrBefore,
    berBefore: ber(snrBefore), berAfter: ber(snrAfter), notes,
  };
}

/* ---------------- Two-antenna TX/RX link ----------------
 * Sender chain: bits -> modulation -> upconvert -> TX antenna.
 * Channel: free-space path loss (exact FSPL), obstacle + multipath
 * fades and a noise floor (labelled teaching values).
 * Receiver chain: RX antenna -> filter/tune -> downconvert ->
 * demodulate -> recovered bits. Demodulation is a real nearest-symbol
 * decision on noisy symbols, so BER behaviour is earned, not scripted.
 */

export type ModulationId = 'ask' | 'fsk' | 'bpsk' | 'qpsk' | 'qam16' | 'qam64';

export const MODULATION_INFO: Record<ModulationId, { label: string; bitsPerSymbol: number; note: string }> = {
  ask: { label: 'ASK / OOK', bitsPerSymbol: 1, note: 'Carrier on/off. Simplest transmitter; noise looks exactly like signal.' },
  fsk: { label: 'FSK', bitsPerSymbol: 1, note: 'Two tones. Constant envelope, tough — Bluetooth LE territory.' },
  bpsk: { label: 'BPSK', bitsPerSymbol: 1, note: 'Phase flips 180°. The robustness reference (GPS).' },
  qpsk: { label: 'QPSK', bitsPerSymbol: 2, note: 'Four phases, 2 bits/symbol at BPSK-like toughness.' },
  qam16: { label: '16-QAM', bitsPerSymbol: 4, note: 'Amplitude+phase grid. Needs a cleaner channel.' },
  qam64: { label: '64-QAM', bitsPerSymbol: 6, note: 'Dense grid: fast, fragile. Wi-Fi downshifts away from it through walls.' },
};

/** Free-space path loss, dB (exact Friis/FSPL). */
export function pathLossDb(distanceM: number, freqMHz: number): number {
  return 20 * Math.log10(Math.max(distanceM, 0.1) / 1000) + 20 * Math.log10(freqMHz) + 32.44;
}

export interface LinkParams {
  modulation: ModulationId;
  distanceM: number;
  freqMHz: number;
  txPowerDbm: number;
  /** Extra noise above the teaching floor, dB. */
  noiseDb: number;
  /** Interference raising the floor, dB. */
  interferenceDb: number;
  multipath: boolean;
  obstacle: boolean;
}

export interface LinkBudget {
  pathLossDb: number;
  rxPowerDbm: number;
  noiseFloorDbm: number;
  snrDb: number;
  ber: number;
  bitsPerSymbol: number;
}

export function modulationBer(mod: ModulationId, snrDb: number): number {
  const snr = Math.pow(10, snrDb / 10);
  switch (mod) {
    case 'ask': return Math.min(0.5, 0.5 * Math.exp(-snr / 4));
    case 'fsk': return Math.min(0.5, 0.5 * Math.exp(-snr / 2));
    case 'bpsk': return qFunction(Math.sqrt(2 * snr));
    case 'qpsk': return qFunction(Math.sqrt(snr)); // Eb/N0 = SNR/2, Pb=Q(sqrt(2Eb/N0))
    case 'qam16': return qamMetrics(16, snrDb).ber;
    case 'qam64': return qamMetrics(64, snrDb).ber;
  }
}

export function linkBudget(p: LinkParams): LinkBudget {
  const fspl = pathLossDb(p.distanceM, p.freqMHz);
  const antennaGainDb = 4; // 2 dBi each end, teaching value
  const obstacleDb = p.obstacle ? 12 : 0;
  const multipathDb = p.multipath ? 6 : 0;
  const rxPowerDbm = p.txPowerDbm + antennaGainDb - fspl - obstacleDb - multipathDb;
  const noiseFloorDbm = -95 + p.noiseDb + p.interferenceDb;
  const snrDb = rxPowerDbm - noiseFloorDbm;
  return {
    pathLossDb: fspl, rxPowerDbm, noiseFloorDbm, snrDb,
    ber: modulationBer(p.modulation, snrDb),
    bitsPerSymbol: MODULATION_INFO[p.modulation].bitsPerSymbol,
  };
}

/** Deterministic RNG (mulberry32) so demos/tests are reproducible. */
export function seededRng(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function textToBits(text: string): number[] {
  const bits: number[] = [];
  for (const ch of text) {
    const code = ch.charCodeAt(0) & 0xff;
    for (let i = 7; i >= 0; i--) bits.push((code >> i) & 1);
  }
  return bits;
}

export function bitsToText(bits: number[]): string {
  let out = '';
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    let code = 0;
    for (let k = 0; k < 8; k++) code = (code << 1) | (bits[i + k] & 1);
    out += code >= 32 && code < 127 ? String.fromCharCode(code) : '·';
  }
  return out;
}

interface SymbolPoint { i: number; q: number; bits: number[] }

function symbolTable(mod: ModulationId): SymbolPoint[] {
  switch (mod) {
    case 'ask': return [{ i: 0, q: 0, bits: [0] }, { i: 1, q: 0, bits: [1] }];
    case 'fsk': return [{ i: -1, q: 0, bits: [0] }, { i: 1, q: 0, bits: [1] }];
    case 'bpsk': return [{ i: -1, q: 0, bits: [0] }, { i: 1, q: 0, bits: [1] }];
    case 'qpsk': return qamPoints(4).map((p) => ({ i: p.i, q: p.q, bits: p.bits.split('').map(Number) }));
    case 'qam16': return qamPoints(16).map((p) => ({ i: p.i, q: p.q, bits: p.bits.split('').map(Number) }));
    case 'qam64': return qamPoints(64).map((p) => ({ i: p.i, q: p.q, bits: p.bits.split('').map(Number) }));
  }
}

export interface LinkSimulation extends LinkBudget {
  bits: number[];
  recoveredBits: number[];
  recoveredText: string;
  bitErrors: number;
  measuredBer: number;
  txSymbols: { i: number; q: number }[];
  rxSymbols: { i: number; q: number }[];
}

/**
 * End-to-end: message bits -> symbols -> AWGN channel at the link
 * budget SNR -> nearest-symbol demodulation -> recovered bits.
 */
export function simulateLink(message: string, p: LinkParams, seed = 42): LinkSimulation {
  const budget = linkBudget(p);
  const table = symbolTable(p.modulation);
  const bps = MODULATION_INFO[p.modulation].bitsPerSymbol;
  const bits = textToBits(message || 'HI');
  const padded = [...bits];
  while (padded.length % bps !== 0) padded.push(0);
  const txSymbols: { i: number; q: number }[] = [];
  for (let i = 0; i < padded.length; i += bps) {
    const chunk = padded.slice(i, i + bps);
    const sym = table.find((t) => t.bits.every((b, k) => b === chunk[k])) ?? table[0];
    txSymbols.push({ i: sym.i, q: sym.q });
  }
  const sigma = Math.sqrt(1 / Math.pow(10, budget.snrDb / 10)) / Math.SQRT2;
  const rand = seededRng(seed);
  const gauss = () => (rand() + rand() + rand() + rand() - 2) * 0.9;
  const recoveredBits: number[] = [];
  const rxSymbols = txSymbols.map((s) => {
    const rx = { i: s.i + gauss() * sigma, q: s.q + gauss() * sigma };
    let best = table[0], bestD = Infinity;
    for (const t of table) {
      const d = (t.i - rx.i) ** 2 + (t.q - rx.q) ** 2;
      if (d < bestD) { bestD = d; best = t; }
    }
    recoveredBits.push(...best.bits);
    return rx;
  });
  const recovered = recoveredBits.slice(0, bits.length);
  const bitErrors = recovered.filter((b, i) => b !== bits[i]).length;
  return {
    ...budget, bits, recoveredBits: recovered,
    recoveredText: bitsToText(recovered),
    bitErrors, measuredBer: bits.length ? bitErrors / bits.length : 0,
    txSymbols, rxSymbols,
  };
}

/* ---------------- Frequency-division multiplexing ---------------- */

export interface FdmChannel {
  id: string;
  label: string;
  centerMHz: number;
  bandwidthMHz: number;
  active: boolean;
}

export interface FdmResult {
  selectedId: string;
  /** Interference from other channels leaking through the RX filter, dB rel. signal. */
  leakageDb: number;
  snrDb: number;
  ber: number;
  isolationDb: number;
  verdict: string;
  perChannel: { id: string; separationMHz: number; guardMHz: number; rejectionDb: number }[];
}

/**
 * FDM teaching model: channels share the air at different carriers;
 * the receiver filter (bandwidth = selected channel) rejects others
 * by an amount that collapses as guard band shrinks to overlap.
 */
export function fdmModel(channels: FdmChannel[], selectedId: string): FdmResult {
  const sel = channels.find((c) => c.id === selectedId) ?? channels[0];
  const perChannel = channels.filter((c) => c.id !== sel.id).map((c) => {
    const separationMHz = Math.abs(c.centerMHz - sel.centerMHz);
    const guardMHz = separationMHz - (sel.bandwidthMHz + c.bandwidthMHz) / 2;
    // Filter rejection: ~45 dB with a full channel of guard, ~0 dB in overlap.
    const rejectionDb = !c.active ? 60
      : guardMHz >= sel.bandwidthMHz ? 45
      : guardMHz >= 0 ? 12 + (guardMHz / sel.bandwidthMHz) * 33
      : Math.max(0, 12 + guardMHz * 2);
    return { id: c.id, separationMHz, guardMHz, rejectionDb };
  });
  const leakageLinear = perChannel.reduce((sum, c) => sum + Math.pow(10, -c.rejectionDb / 10), 0);
  const leakageDb = leakageLinear > 0 ? 10 * Math.log10(leakageLinear) : -60;
  const baseSnrDb = 26;
  const snrDb = -10 * Math.log10(Math.pow(10, -baseSnrDb / 10) + leakageLinear);
  const isolationDb = perChannel.length ? Math.min(...perChannel.map((c) => c.rejectionDb)) : 60;
  const verdict =
    isolationDb >= 35 ? 'Clean selection — the filter rejects the neighbours; guard bands are doing their job.'
    : isolationDb >= 15 ? 'Workable — adjacent-channel leakage is audible in the BER; widen the guard band.'
    : 'Channels overlap — the receiver cannot separate them by frequency. This is why spectrum is licensed in slices with guard bands.';
  return {
    selectedId: sel.id, leakageDb, snrDb,
    ber: modulationBer('qpsk', snrDb), isolationDb, verdict, perChannel,
  };
}
