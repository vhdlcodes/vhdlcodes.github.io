/**
 * RF teaching maths — antennas, bands, noise, QAM.
 *
 * Honest labels: wavelength / resonant-length / array maths are exact
 * physics. Impedance-vs-detune, S11 shape, gain and efficiency are
 * simplified labelled teaching models (a real antenna needs a VNA and
 * a chamber; the shapes and trade-offs here are the right ones).
 * Pure module: no DOM, unit-tested in tests/rf-tests.ts.
 */

import { qFunction } from '../math/erfc.js';
export { qFunction };

export const C_MM_PER_MHZ = 299_792.458; // c in mm·MHz (λ[mm] = c / f[MHz])

export type AntennaKind =
  | 'trace' | 'patch' | 'dipole' | 'monopole' | 'loop' | 'ifa' | 'pifa'
  | 'cloverleaf' | 'dish' | 'sharkfin';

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
    note: 'A ring one wavelength round, strongest straight through its middle. NFC uses far smaller loops, which work by magnetic coupling instead.',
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
  cloverleaf: {
    kind: 'cloverleaf', label: 'Cloverleaf (circular pol.)', fraction: 1.0, feedOhms: 50,
    gainDbi: 1.2, efficiency: 0.85, bandwidthPct: 12, substrateBound: false,
    note: 'Three/four lobes bent to radiate circular polarization — drone FPV favourite because banking the quad does not fade the link.',
  },
  dish: {
    kind: 'dish', label: 'Parabolic dish', fraction: 0.5, feedOhms: 50,
    gainDbi: 24, efficiency: 0.6, bandwidthPct: 20, substrateBound: false,
    note: 'A reflector focuses the wave like a torch mirror: gain grows with (diameter/wavelength)^2. The feed at the focal point is small; the dish does the work.',
  },
  sharkfin: {
    kind: 'sharkfin', label: 'Shark-fin (car)', fraction: 0.25, feedOhms: 50,
    gainDbi: 2.5, efficiency: 0.7, bandwidthPct: 14, substrateBound: true,
    note: 'Several antennas (FM, GPS, cellular, Wi-Fi) folded into one fin on the car roof, using the metal roof as ground plane.',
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
 * Microstrip patch length (mm), standard transmission-line design
 * equations (Balanis): most of the field is in the board, so the wave is
 * slower than on a trace, and fringing adds a little length at each end.
 */
export function patchLengthMm(freqMHz: number, er: number, thicknessMm: number): number {
  const half = wavelengthMm(freqMHz) / 2;
  const w = half * Math.sqrt(2 / (er + 1)); // efficient radiator width
  const eEff = (er + 1) / 2 + ((er - 1) / 2) / Math.sqrt(1 + (12 * thicknessMm) / w);
  const u = w / thicknessMm;
  const extension = 0.412 * thicknessMm * ((eEff + 0.3) * (u + 0.264)) / ((eEff - 0.258) * (u + 0.8));
  return half / Math.sqrt(eEff) - 2 * extension;
}

/**
 * Resonant physical length (mm) for an antenna kind at a frequency.
 * Wire antennas get the classic 0.95 end-effect shortening; substrate
 * antennas slow by 1/sqrt(er_eff) — that is why a 2.4 GHz trace on FR4
 * is ~23 mm, not the free-space 31 mm.
 */
export function resonantLengthMm(kind: AntennaKind, freqMHz: number, er = 4.4, thicknessMm = 1.6): number {
  if (kind === 'patch') return patchLengthMm(freqMHz, er, thicknessMm);
  const spec = ANTENNAS[kind];
  const lambda = wavelengthMm(freqMHz);
  const slow = 1 / Math.sqrt(effectiveEr(er, spec.substrateBound));
  const endEffect = spec.substrateBound ? 1 : 0.95;
  return spec.fraction * lambda * slow * endEffect;
}

/** Inverse: resonant frequency (MHz) of a physical length. */
export function resonantFreqMHz(kind: AntennaKind, lengthMm: number, er = 4.4, thicknessMm = 1.6): number {
  if (kind === 'patch') {
    let lo = 10, hi = 100_000; // length falls steadily with frequency
    for (let i = 0; i < 60; i++) {
      const mid = Math.sqrt(lo * hi);
      if (patchLengthMm(mid, er, thicknessMm) > lengthMm) lo = mid; else hi = mid;
    }
    return lo;
  }
  const spec = ANTENNAS[kind];
  const slow = 1 / Math.sqrt(effectiveEr(er, spec.substrateBound));
  const endEffect = spec.substrateBound ? 1 : 0.95;
  const lambda = lengthMm / (spec.fraction * slow * endEffect);
  return C_MM_PER_MHZ / lambda;
}

export interface ParasiticParams {
  /** Yagi director elements in front of the driven element, 0..5. */
  directors: number;
  /** Director spacing in wavelengths (optimum ~0.15-0.25). */
  directorSpacingLambda: number;
  /** Reflector element behind the driven element. */
  reflector: boolean;
  reflectorSpacingLambda: number;
  /** Parasitic patch stacked above (dual-band / wider BW trick). */
  parasiticPatch: boolean;
}

export interface FilterParams {
  /** Trap/notch filter tuned to notchFreqMHz. */
  notchOn: boolean;
  notchFreqMHz: number;
  /** Low-pass harmonic filter, cutoff harmonicCutoffMHz. */
  harmonicOn: boolean;
  harmonicCutoffMHz: number;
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
  /** PCB substrate thickness, mm (default 1.6). */
  substrateThicknessMm?: number;
  /** Ground-plane size (longest edge), mm (default 60). */
  groundPlaneMm?: number;
  /** Keepout clearance around the antenna, mm (default 6). */
  keepoutMm?: number;
  parasitics?: ParasiticParams;
  filters?: FilterParams;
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
  /** Forward gain added by parasitic elements, dB. */
  parasiticGainDb: number;
  /** Front-to-back ratio estimate, dB. */
  frontToBackDb: number;
  /** Harmonic suppression at 2x carrier from the harmonic filter, dB. */
  harmonicSuppressionDb: number;
  /** Notch depth at the trap frequency, dB (0 when off). */
  notchDepthDb: number;
}

/**
 * Simplified impedance model: R stays near the feed resistance, X swings
 * through zero at resonance with a slope set by bandwidth (Q). Series
 * matching L/C add reactance. S11/VSWR then follow exactly from Z.
 */
export function antennaResponse(p: AntennaParams): AntennaResult {
  const spec = ANTENNAS[p.kind];
  // Substrate/ground/keepout teaching adjustments (neutral at defaults:
  // 1.6 mm, 60 mm ground, 6 mm keepout).
  const thickness = p.substrateThicknessMm ?? 1.6;
  const groundMm = p.groundPlaneMm ?? 60;
  const keepoutMm = p.keepoutMm ?? 6;
  const lambdaMm = wavelengthMm(p.freqMHz);
  // Thicker substrate: fields fringe more into air -> er_eff drops ->
  // resonance rises slightly; bandwidth widens. Thinner: opposite.
  // (A patch gets its thickness from the design equations instead.)
  const thicknessShift = spec.substrateBound && p.kind !== 'patch' ? (thickness - 1.6) * 0.012 : 0;
  // Copper/ground inside the keepout capacitively loads the antenna:
  // resonance pulled down, efficiency eaten.
  const keepoutShortfall = Math.max(0, 6 - keepoutMm);
  const keepoutShift = spec.substrateBound ? -keepoutShortfall * 0.011 : 0;
  const fRes = resonantFreqMHz(p.kind, p.lengthMm, p.er, thickness) * (1 + thicknessShift + keepoutShift);
  const ratio = p.freqMHz / fRes;
  // Wider trace/plate -> lower Q -> wider bandwidth (teaching scaling).
  const widthFactor = Math.min(2.2, Math.max(0.55, 0.7 + p.widthMm / 6));
  const parasitic = parasiticModel(p.parasitics);
  const bwPct = spec.bandwidthPct * widthFactor *
    (spec.substrateBound ? 0.65 + thickness / 1.6 * 0.35 : 1) * parasitic.bandwidthFactor;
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
  // Ground plane is half the antenna for monopole/IFA/PIFA/trace:
  // starve it (well under lambda/4) and efficiency collapses.
  const needsGround = ['monopole', 'ifa', 'pifa', 'trace', 'sharkfin'].includes(p.kind);
  const groundFactor = needsGround
    ? Math.min(1, 0.45 + 0.55 * Math.min(1, groundMm / (lambdaMm / 2)))
    : 1;
  const keepoutFactor = 1 - Math.min(0.45, keepoutShortfall * 0.07);
  const eff = spec.efficiency * Math.min(1, widthFactor) * groundFactor * keepoutFactor;
  const radiatedPct = mismatchEff * eff * 100;
  const detunePct = (ratio - 1) * 100;
  const verdict =
    s11Db <= -14 ? 'Excellent match. The radio sees about 50 Ω and almost nothing bounces back.'
    : s11Db <= -10 ? 'Good match. An S11 of −10 dB or lower is the usual bar for a product.'
    : s11Db <= -6 ? 'Mediocre. More than a tenth of your power bounces back. Trim the length or add matching.'
    : 'Poor match. Over a quarter of your power bounces back. The antenna is the wrong size for this band, or needs matching.';
  return {
    fResMHz: fRes, detunePct, zinR, zinX, gammaMag: gamma, s11Db, vswr,
    radiatedPct,
    gainDbi: spec.gainDbi + 10 * Math.log10(Math.max(eff, 0.01)) + parasitic.gainDb,
    efficiencyPct: eff * 100, bandwidthMHz: (bwPct / 100) * fRes, verdict,
    parasiticGainDb: parasitic.gainDb,
    frontToBackDb: parasitic.frontToBackDb,
    harmonicSuppressionDb: harmonicSuppressionDb(p.filters, p.freqMHz),
    notchDepthDb: p.filters?.notchOn ? 22 : 0,
  };
}

export function s11Curve(p: AntennaParams, points = 81): { freqMHz: number; s11Db: number; vswr: number }[] {
  const fRes = resonantFreqMHz(p.kind, p.lengthMm, p.er, p.substrateThicknessMm);
  const lo = Math.min(p.freqMHz, fRes) * 0.55;
  const hi = Math.max(p.freqMHz, fRes) * 1.55;
  const out = [];
  for (let i = 0; i < points; i++) {
    const f = lo + ((hi - lo) * i) / (points - 1);
    const r = antennaResponse({ ...p, freqMHz: f });
    // A trap rejects its frequency by reflecting it, so S11 rises towards 0 dB there.
    let s11 = r.s11Db;
    let vswr = r.vswr;
    if (p.filters?.notchOn) {
      const bw = p.filters.notchFreqMHz * 0.02;
      // 22 dB of rejection at the centre passes 10^(-2.2) of the power that got in.
      const rejection = 22 * Math.exp(-Math.pow((f - p.filters.notchFreqMHz) / bw, 2));
      const accepted = (1 - r.gammaMag ** 2) * Math.pow(10, -rejection / 10);
      const gamma = Math.max(1e-4, Math.sqrt(1 - accepted));
      s11 = 20 * Math.log10(gamma);
      vswr = gamma >= 0.999 ? 99 : (1 + gamma) / (1 - gamma);
    }
    out.push({ freqMHz: f, s11Db: s11, vswr });
  }
  return out;
}

/** Normalized radiation amplitude 0..1 at angle deg from broadside/up. */
export function patternAmplitude(kind: AntennaKind, deg: number): number {
  const th = (deg * Math.PI) / 180;
  switch (kind) {
    case 'dipole': return Math.abs(Math.cos(th)); // donut: max broadside, null off the ends
    case 'monopole': return Math.abs(Math.cos(th));
    case 'loop': return Math.abs(Math.cos(th)); // one wavelength round: strongest through the ring
    case 'patch': return Math.pow(Math.max(0, Math.cos(th)), 1.4); // one-sided beam
    case 'pifa': return 0.45 + 0.55 * Math.max(0, Math.cos(th));
    case 'ifa': return 0.6 + 0.4 * Math.abs(Math.cos(th));
    case 'trace': return 0.55 + 0.45 * Math.abs(Math.cos(th));
    case 'cloverleaf': return 0.72 + 0.28 * Math.cos(th); // near-omni, CP
    case 'dish': return Math.pow(Math.max(0, Math.cos(th)), 14); // narrow pencil beam
    case 'sharkfin': return 0.5 + 0.5 * Math.max(0, Math.cos(th));
  }
}

/* ---------------- QAM / modulation ---------------- */

export type QamOrder = 4 | 16 | 64 | 256;

export interface ConstellationPoint { i: number; q: number; bits: string }

/**
 * Square QAM constellation, average power normalized to 1. Each axis is
 * Gray coded, so neighbouring points differ in exactly one bit.
 */
export function qamPoints(order: QamOrder): ConstellationPoint[] {
  const side = Math.sqrt(order);
  const bitsPerSymbol = Math.log2(order);
  const norm = Math.sqrt((2 * (order - 1)) / 3);
  const gray = (n: number) => (n ^ (n >> 1)).toString(2).padStart(bitsPerSymbol / 2, '0');
  const pts: ConstellationPoint[] = [];
  for (let a = 0; a < side; a++) {
    for (let b = 0; b < side; b++) {
      pts.push({
        i: (2 * a - (side - 1)) / norm,
        q: (2 * b - (side - 1)) / norm,
        bits: gray(a) + gray(b),
      });
    }
  }
  return pts;
}

export interface QamMetrics {
  bitsPerSymbol: number;
  evmPct: number;
  ber: number;
  /** SNR (dB) at which the bit error rate reaches 1e-6. */
  requiredSnrDb: number;
  verdict: string;
}

/** Gray-coded square-QAM bit error rate in white noise (nearest-neighbour bound). */
function qamBer(order: QamOrder, snrDb: number): number {
  const bits = Math.log2(order);
  const snr = Math.pow(10, snrDb / 10);
  return Math.min(0.5, (4 / bits) * (1 - 1 / Math.sqrt(order)) * qFunction(Math.sqrt((3 * snr) / (order - 1))));
}

/** Share of square-QAM symbols a nearest-point receiver gets wrong in white noise. Exact. */
export function qamSymbolErrorRate(order: QamOrder, snrDb: number): number {
  const axis = 2 * (1 - 1 / Math.sqrt(order)) * qFunction(Math.sqrt((3 * Math.pow(10, snrDb / 10)) / (order - 1)));
  return 1 - (1 - axis) ** 2;
}

/** SNR at which qamBer reaches 1e-6, to 0.1 dB. */
function snrForMillionth(order: QamOrder): number {
  let lo = 0, hi = 60;
  while (hi - lo > 1e-4) {
    const mid = (lo + hi) / 2;
    if (qamBer(order, mid) > 1e-6) lo = mid; else hi = mid;
  }
  return Math.round(hi * 10) / 10;
}
const REQUIRED_SNR_DB: Record<QamOrder, number> = {
  4: snrForMillionth(4), 16: snrForMillionth(16), 64: snrForMillionth(64), 256: snrForMillionth(256),
};

export function qamMetrics(order: QamOrder, snrDb: number): QamMetrics {
  const bits = Math.log2(order);
  const snr = Math.pow(10, snrDb / 10);
  const evmPct = 100 / Math.sqrt(snr);
  const ber = qamBer(order, snrDb);
  const requiredSnrDb = REQUIRED_SNR_DB[order];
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
    // Coherent on-off keying and orthogonal FSK: symbols sit sqrt(2) apart
    // at unit average power, so both need 3 dB more than BPSK.
    case 'ask': case 'fsk': return qFunction(Math.sqrt(snr));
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
    case 'ask': return [{ i: 0, q: 0, bits: [0] }, { i: Math.SQRT2, q: 0, bits: [1] }]; // unit average power
    case 'fsk': return [{ i: 0, q: 1, bits: [0] }, { i: 1, q: 0, bits: [1] }]; // axes = energy in each tone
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
  // Symbols have unit average power; noise power 1/SNR splits evenly over I and Q.
  const sigma = Math.sqrt(1 / (2 * Math.pow(10, budget.snrDb / 10)));
  const rand = seededRng(seed);
  const gauss = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand()); // Box-Muller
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

/* ---------------- Parasitics, filters, polarization, presets ----------------
 * Parasitic elements are not wired to anything: the driven element's
 * near field induces currents in them, and their re-radiation adds in
 * phase forward (directors) or cancels backward (reflector). That is
 * the whole Yagi trick. Spacing near 0.15-0.25 lambda is the sweet
 * spot; too close/far and the phasing is wrong. Simplified model,
 * right directions and magnitudes.
 */

export interface ParasiticResult {
  gainDb: number;
  frontToBackDb: number;
  bandwidthFactor: number;
}

export function parasiticModel(p?: ParasiticParams): ParasiticResult {
  if (!p) return { gainDb: 0, frontToBackDb: 0, bandwidthFactor: 1 };
  const spacingQuality = (spacing: number, optimum: number) =>
    Math.exp(-Math.pow((spacing - optimum) / 0.14, 2));
  let gainDb = 0;
  let frontToBackDb = 0;
  let bandwidthFactor = 1;
  if (p.reflector) {
    const q = spacingQuality(p.reflectorSpacingLambda, 0.2);
    gainDb += 2.4 * q;
    frontToBackDb += 11 * q + 2;
  }
  for (let i = 0; i < Math.min(5, p.directors); i++) {
    const q = spacingQuality(p.directorSpacingLambda, 0.2);
    gainDb += (1.7 / (1 + i * 0.45)) * q; // diminishing returns per director
    frontToBackDb += 2.2 * q;
    bandwidthFactor *= 0.94; // Yagis trade bandwidth for gain
  }
  if (p.parasiticPatch) {
    gainDb += 0.8;
    bandwidthFactor *= 1.55; // stacked patch: classic bandwidth widener
  }
  return { gainDb, frontToBackDb, bandwidthFactor };
}

/** Pattern amplitude including parasitic forward shaping. */
export function patternWithParasitics(kind: AntennaKind, deg: number, p?: ParasiticParams): number {
  const base = patternAmplitude(kind, deg);
  const par = parasiticModel(p);
  if (par.gainDb <= 0) return base;
  const th = (deg * Math.PI) / 180;
  const forward = Math.max(0, Math.cos(th));
  const backward = Math.max(0, -Math.cos(th));
  const shaped = base * (0.55 + 0.75 * Math.pow(forward, 1.5)) *
    (1 - Math.min(0.85, par.frontToBackDb / 26) * backward);
  return shaped / 1.3; // 1.3 is the shaping straight ahead, so the peak stays at 1
}

/** Low-pass harmonic filter suppression at 2x carrier, dB (teaching). */
export function harmonicSuppressionDb(f: FilterParams | undefined, freqMHz: number): number {
  if (!f?.harmonicOn) return 0;
  const ratio = (2 * freqMHz) / Math.max(1, f.harmonicCutoffMHz);
  return ratio <= 1 ? 1 : Math.min(55, 8 + 38 * Math.log10(ratio));
}

export type Polarization = 'linear' | 'circular';

/**
 * Polarization mismatch loss, dB. Linear-to-linear follows cos^2
 * (cross-polarized = deep null); linear-to-circular is always 3 dB
 * whatever the rotation, and circular-to-circular (same hand) does not
 * change with rotation at all, which is why drone FPV uses it.
 */
export function polarizationLossDb(tx: Polarization, rx: Polarization, angleDeg: number): number {
  if (tx === 'circular' && rx === 'circular') return 0.4; // same hand: only imperfect axial ratio is lost
  if (tx !== rx) return 3;
  const c = Math.abs(Math.cos((angleDeg * Math.PI) / 180));
  return Math.min(32, -20 * Math.log10(Math.max(c, 0.025)));
}

/** Parabolic dish gain, dBi: eta * (pi D / lambda)^2. */
export function dishGainDbi(diameterM: number, freqMHz: number, efficiency = 0.6): number {
  const lambdaM = wavelengthMm(freqMHz) / 1000;
  return 10 * Math.log10(efficiency * Math.pow((Math.PI * diameterM) / lambdaM, 2));
}

/** MIMO array gain, dB (coherent combining teaching value). */
export function mimoGainDb(streams: number): number {
  return 10 * Math.log10(Math.max(1, streams));
}

export interface AntennaPreset {
  id: string;
  label: string;
  application: string;
  kind: AntennaKind;
  freqMHz: number;
  widthMm: number;
  er: number;
  substrateThicknessMm: number;
  groundPlaneMm: number;
  keepoutMm: number;
  polarization: Polarization;
  parasitics: ParasiticParams;
  teach: string;
  /** Extra application readout key. */
  extra: 'mimo' | 'dish' | 'yagi' | 'polarization' | 'none';
}

const NO_PARASITICS: ParasiticParams = {
  directors: 0, directorSpacingLambda: 0.2,
  reflector: false, reflectorSpacingLambda: 0.2, parasiticPatch: false,
};

export const ANTENNA_PRESETS: AntennaPreset[] = [
  {
    id: 'wifi-router', label: 'Wi-Fi router dipole sticks', application: 'Home router, dual-band 2.4/5 GHz, MIMO',
    kind: 'dipole', freqMHz: 2440, widthMm: 3, er: 1, substrateThicknessMm: 1.6,
    groundPlaneMm: 60, keepoutMm: 6, polarization: 'linear', parasitics: { ...NO_PARASITICS },
    teach: 'The sticks on a router are half-wave dipoles in plastic sleeves. Dual-band ones hide two resonant lengths in one stick. Multiple sticks = MIMO: separate spatial streams, not just louder signal. Orientation matters — a dipole has nulls off its ends, so sticks at mixed angles cover a house better.',
    extra: 'mimo',
  },
  {
    id: 'drone-fpv', label: 'Drone FPV cloverleaf 5.8 GHz', application: 'FPV video, circular polarization',
    kind: 'cloverleaf', freqMHz: 5800, widthMm: 1.2, er: 1, substrateThicknessMm: 1.6,
    groundPlaneMm: 40, keepoutMm: 6, polarization: 'circular', parasitics: { ...NO_PARASITICS },
    teach: 'A cloverleaf radiates circular polarization: as the quad banks and yaws, a linear receiver would fade through cross-polarization nulls, but circular-to-circular keeps the link. Drag the polarization angle and compare linear vs circular loss.',
    extra: 'polarization',
  },
  {
    id: 'drone-gps', label: 'Drone GPS patch', application: 'GPS L1 ceramic patch',
    kind: 'patch', freqMHz: 1575.42, widthMm: 29, er: 9.8, substrateThicknessMm: 4,
    groundPlaneMm: 40, keepoutMm: 6, polarization: 'circular', parasitics: { ...NO_PARASITICS },
    teach: 'GPS signals arrive below the noise floor and right-hand circularly polarized. A ceramic patch (er ~10) shrinks the 1575 MHz patch to ~29 mm, against ~95 mm for a half wave in air (denser ceramics give the common 25 mm modules), and points its beam at the sky; the ground plane underneath rejects reflections from below.',
    extra: 'polarization',
  },
  {
    id: 'phone-ifa', label: 'Phone internal IFA/PIFA', application: 'Phone cellular/Wi-Fi, board edge',
    kind: 'pifa', freqMHz: 2440, widthMm: 8, er: 4.4, substrateThicknessMm: 0.8,
    groundPlaneMm: 90, keepoutMm: 4, polarization: 'linear', parasitics: { ...NO_PARASITICS },
    teach: 'Inside a phone there is no room for a stick: a PIFA uses the whole PCB ground as half the antenna. Shrink the ground-plane dial or invade the keepout and watch efficiency fall — that is why phone antennas live at board corners with copper-free zones.',
    extra: 'none',
  },
  {
    id: 'lora-whip', label: 'IoT / LoRa whip 868/915', application: 'LoRaWAN sensor node',
    kind: 'monopole', freqMHz: 915, widthMm: 2, er: 1, substrateThicknessMm: 1.6,
    groundPlaneMm: 50, keepoutMm: 6, polarization: 'linear', parasitics: { ...NO_PARASITICS },
    teach: 'At 915 MHz a quarter-wave whip is ~78 mm — cheap, efficient, and the reason LoRa nodes look like little radios. The PCB ground is the other half; a tiny board starves it. Lower frequency = longer antenna but better wall penetration.',
    extra: 'none',
  },
  {
    id: 'car-sharkfin', label: 'Car shark-fin', application: 'FM + GPS + cellular + Wi-Fi in one fin',
    kind: 'sharkfin', freqMHz: 1800, widthMm: 10, er: 3, substrateThicknessMm: 1.6,
    groundPlaneMm: 220, keepoutMm: 6, polarization: 'linear', parasitics: { ...NO_PARASITICS },
    teach: 'The fin packs several antennas over the car roof, which is a huge, excellent ground plane. Each service gets its own resonant element; filters (trap/harmonic) stop the cellular transmitter from deafening the GPS receiver centimetres away.',
    extra: 'none',
  },
  {
    id: 'satellite-dish', label: 'Satellite dish', application: 'Ku-band downlink, parabolic',
    kind: 'dish', freqMHz: 11700, widthMm: 20, er: 1, substrateThicknessMm: 1.6,
    groundPlaneMm: 60, keepoutMm: 6, polarization: 'linear', parasitics: { ...NO_PARASITICS },
    teach: 'A dish is a mirror: gain grows with (diameter/wavelength)^2. Double the diameter, +6 dB. Drag the dish diameter dial — a 60 cm dish at 11.7 GHz is ~36 dBi, which is how a signal from 36,000 km stays usable. The beam is correspondingly narrow: pointing matters.',
    extra: 'dish',
  },
  {
    id: 'tv-yagi', label: 'TV Yagi', application: 'UHF rooftop, directors + reflector',
    kind: 'dipole', freqMHz: 600, widthMm: 6, er: 1, substrateThicknessMm: 1.6,
    groundPlaneMm: 60, keepoutMm: 6, polarization: 'linear',
    parasitics: { directors: 4, directorSpacingLambda: 0.2, reflector: true, reflectorSpacingLambda: 0.2, parasiticPatch: false },
    teach: 'The rooftop classic: one driven dipole, a reflector behind, directors in front — none of them wired. Induced currents re-radiate in phase forward, so gain and front-to-back climb with each director while bandwidth narrows. Add/remove directors and feel the trade.',
    extra: 'yagi',
  },
  {
    id: 'telemetry-dipole', label: 'Drone telemetry dipole 433/915', application: 'Long-range control/telemetry link',
    kind: 'dipole', freqMHz: 433, widthMm: 2, er: 1, substrateThicknessMm: 1.6,
    groundPlaneMm: 60, keepoutMm: 6, polarization: 'linear', parasitics: { ...NO_PARASITICS },
    teach: 'Long-range drone links drop to 433/915 MHz: path loss is ~15 dB kinder than 2.4 GHz at the same distance, at the price of a ~33 cm dipole. Try this preset in the two-antenna link below at long distance.',
    extra: 'none',
  },
];

/* ---------- Build20: resonance unified lab ---------- */
/** Tuning-fork / resonator amplitude response vs detune (Lorentzian). */
export function resonanceResponse(detuneRatio: number, q = 24): number {
  const x = 2 * q * detuneRatio;
  return 1 / Math.sqrt(1 + x * x);
}
export function forkFreqHz(lengthMm: number): number {
  // Teaching fork: f ∝ 1/L^2 for a prong; calibrated 120mm -> 440Hz.
  return 440 * (120 / Math.max(20, lengthMm)) ** 2;
}
export function forkResponse(txLenMm: number, rxLenMm: number, q = 28): number {
  const fTx = forkFreqHz(txLenMm), fRx = forkFreqHz(rxLenMm);
  return resonanceResponse((fRx - fTx) / fTx, q);
}
export interface UnifiedParams {
  txKind: AntennaKind; rxKind: AntennaKind;
  txLengthMm: number; rxLengthMm: number;
  freqMHz: number; modulation: ModulationId;
  distanceM: number; noiseDb: number;
  advanced?: 'none'|'array'|'mimo'|'circular'|'yagi'|'patch-array'|'metamaterial';
}
export interface UnifiedResult extends LinkBudget {
  txResMHz: number; rxResMHz: number;
  txMatch: number; rxMatch: number; // 0..1 amplitude response
  resonanceLossDb: number; advancedGainDb: number;
  recoveredText: string; bitErrors: number; measuredBer: number;
  rxSymbols: { i: number; q: number }[]; txSymbols: { i: number; q: number }[];
}
export function advancedGainDb(mode: UnifiedParams['advanced']): number {
  switch (mode) {
    case 'array': return 7.8; case 'mimo': return 6; case 'circular': return 0;
    case 'yagi': return 6.5; case 'patch-array': return 9; case 'metamaterial': return 3;
    default: return 0;
  }
}
export function unifiedLink(message: string, p: UnifiedParams, seed = 7): UnifiedResult {
  const txResMHz = resonantFreqMHz(p.txKind, p.txLengthMm);
  const rxResMHz = resonantFreqMHz(p.rxKind, p.rxLengthMm);
  const qTx = 100 / Math.max(2, ANTENNAS[p.txKind].bandwidthPct);
  const qRx = 100 / Math.max(2, ANTENNAS[p.rxKind].bandwidthPct);
  const txMatch = resonanceResponse((p.freqMHz - txResMHz) / txResMHz, qTx);
  const rxMatch = resonanceResponse((p.freqMHz - rxResMHz) / rxResMHz, qRx);
  const resonanceLossDb = -20 * Math.log10(Math.max(1e-4, txMatch * rxMatch));
  const adv = advancedGainDb(p.advanced);
  // Reuse link sim by shifting noise: resonance loss raises effective noise.
  const sim = simulateLink(message, {
    modulation: p.modulation, distanceM: p.distanceM, freqMHz: p.freqMHz,
    txPowerDbm: adv, noiseDb: p.noiseDb + resonanceLossDb,
    interferenceDb: 0, multipath: false, obstacle: false,
  }, seed);
  return { ...sim, txResMHz, rxResMHz, txMatch, rxMatch, resonanceLossDb,
    advancedGainDb: adv };
}
/** Standing-wave current amplitude along element, x in 0..1 from feed. */
export function standingWaveCurrent(x01: number, lengthLambda: number): number {
  return Math.abs(Math.sin(Math.PI * lengthLambda * (1 - x01)));
}

/* ---------- Build21: LC / RC / resonator / array maths (exact) ---------- */
/** LC tank resonance f0 = 1/(2π√LC). L in henries, C in farads, returns Hz. */
export function lcResonanceHz(inductanceH: number, capacitanceF: number): number {
  return 1 / (2 * Math.PI * Math.sqrt(inductanceH * capacitanceF));
}
/** Capacitance needed to resonate L at f: C = 1/((2πf)²L). */
export function capacitanceForResonanceF(inductanceH: number, freqHz: number): number {
  const w = 2 * Math.PI * freqHz;
  return 1 / (w * w * inductanceH);
}
/** RC low/high-pass corner fc = 1/(2πRC). R in ohms, C in farads, returns Hz. */
export function rcCutoffHz(resistanceOhm: number, capacitanceF: number): number {
  return 1 / (2 * Math.PI * resistanceOhm * capacitanceF);
}
/** First-order RC low-pass magnitude |H(f)| = 1/√(1+(f/fc)²). */
export function rcLowpassResponse(freqHz: number, cutoffHz: number): number {
  const x = freqHz / Math.max(1e-9, cutoffHz);
  return 1 / Math.sqrt(1 + x * x);
}
/** First-order RC high-pass magnitude |H(f)| = (f/fc)/√(1+(f/fc)²). */
export function rcHighpassResponse(freqHz: number, cutoffHz: number): number {
  const x = freqHz / Math.max(1e-9, cutoffHz);
  return x / Math.sqrt(1 + x * x);
}
/**
 * Parallel-LC tank voltage response (normalised): 1/√(1+Q²(f/f0 − f0/f)²).
 * Exactly 1 at f=f0; 1/√2 (−3 dB) at the half-power band edges.
 */
export function resonatorResponse(freqHz: number, resonantHz: number, q: number): number {
  const x = q * (freqHz / resonantHz - resonantHz / freqHz);
  return 1 / Math.sqrt(1 + x * x);
}
/** Resonator −3 dB bandwidth BW = f0/Q (Hz). */
export function resonatorBandwidthHz(resonantHz: number, q: number): number {
  return resonantHz / Math.max(0.1, q);
}
/**
 * Phased-array main-beam angle from broadside: sinθ = −Δφ/(2π·d/λ),
 * Δφ = phase step per element (degrees), d = spacing in wavelengths.
 * Returns null when the demanded beam is beyond endfire (|sinθ|>1).
 */
export function arraySteerDeg(phaseStepDeg: number, spacingLambda: number): number | null {
  const s = -(phaseStepDeg * Math.PI / 180) / (2 * Math.PI * Math.max(0.01, spacingLambda));
  if (Math.abs(s) > 1) return null;
  return Math.asin(s) * 180 / Math.PI;
}

/* ---------- Build21b: SNR, thermal noise, Friis ---------- */
/** Thermal (Johnson) noise power kTB in dBm. At 290 K: -174.0 dBm/Hz. */
export function thermalNoiseDbm(bandwidthHz: number, tempK = 290): number {
  const k = 1.380649e-23; // Boltzmann, J/K (exact SI)
  return 10 * Math.log10(k * tempK * Math.max(1, bandwidthHz) / 1e-3);
}
/** SNR in dB from signal and noise powers in dBm (exact subtraction). */
export function snrDb(signalDbm: number, noiseDbm: number): number {
  return signalDbm - noiseDbm;
}
/**
 * Friis cascade noise figure (dB): F = F1 + (F2-1)/G1 + (F3-1)/(G1G2)...
 * First stage dominates — put the LNA first, before lossy cable/filter.
 */
export function cascadeNoiseFigureDb(stages: { gainDb: number; nfDb: number }[]): number {
  let f = 0, gainBefore = 1;
  for (const s of stages) {
    const fi = Math.pow(10, s.nfDb / 10);
    f += (fi - 1) / gainBefore + (gainBefore === 1 && f === 0 ? 1 : 0);
    gainBefore *= Math.pow(10, s.gainDb / 10);
  }
  return 10 * Math.log10(Math.max(1, f));
}
/** Noise power after a receiver filter: kTB(filter BW) + noise figure. */
export function receiverNoiseDbm(filterBandwidthHz: number, nfDb: number, tempK = 290): number {
  return thermalNoiseDbm(filterBandwidthHz, tempK) + nfDb;
}
