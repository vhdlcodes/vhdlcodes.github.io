/** RF/QAM maths tests (build18). Run: npm run test:rf */
import {
  ANTENNAS, BANDS, wavelengthMm, resonantLengthMm, resonantFreqMHz,
  antennaResponse, s11Curve, patternAmplitude, qamPoints, qamMetrics, qamSymbolErrorRate,
  wifiRateMbps, noiseModel, MODULATIONS,
  pathLossDb, linkBudget, simulateLink, fdmModel, textToBits, bitsToText,
  parasiticModel, patternWithParasitics, polarizationLossDb, dishGainDbi, mimoGainDb, ANTENNA_PRESETS, harmonicSuppressionDb, forkFreqHz, forkResponse, resonanceResponse, unifiedLink, standingWaveCurrent, advancedGainDb,
  lcResonanceHz, capacitanceForResonanceF, rcCutoffHz, rcLowpassResponse, rcHighpassResponse, resonatorResponse, resonatorBandwidthHz, arraySteerDeg, thermalNoiseDbm, snrDb, cascadeNoiseFigureDb, receiverNoiseDbm,
} from '../src/wireless/rf.js';

let passed = 0, failed = 0;
const check = (name: string, ok: boolean, extra = '') => {
  if (ok) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name} ${extra}`); }
};
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;

// Wavelength / lengths (exact physics)
check('λ at 2.4 GHz ≈ 124.9 mm', near(wavelengthMm(2400), 124.9, 0.2), String(wavelengthMm(2400)));
check('λ/4 whip at 98 MHz ≈ 727 mm (0.95 shortening)', near(resonantLengthMm('monopole', 98), 727, 6), String(resonantLengthMm('monopole', 98)));
check('2.4 GHz IFA on FR4 ≈ 18–26 mm (substrate slows wave)', resonantLengthMm('ifa', 2440) > 18 && resonantLengthMm('ifa', 2440) < 26, String(resonantLengthMm('ifa', 2440)));
check('5.5 GHz patch on FR4 shorter than 2.4 GHz patch', resonantLengthMm('patch', 5500) < resonantLengthMm('patch', 2440));
check('433 MHz trace longer than 915 MHz trace', resonantLengthMm('trace', 433) > resonantLengthMm('trace', 915));
check('length↔freq round-trip', near(resonantFreqMHz('ifa', resonantLengthMm('ifa', 2440)), 2440, 1));
check('higher er → shorter antenna', resonantLengthMm('patch', 5500, 10) < resonantLengthMm('patch', 5500, 4.4));
check('all bands present incl 2.4/5/6E/GPS/LoRa/FM', BANDS.length >= 8 && BANDS.some((b) => b.id === 'wifi6e') && BANDS.some((b) => b.id === 'gps'));
check('10 antenna kinds incl cloverleaf/dish/sharkfin', Object.keys(ANTENNAS).length === 10);

// S11 / VSWR model
const tuned = { kind: 'ifa' as const, lengthMm: resonantLengthMm('ifa', 2440), widthMm: 2, er: 4.4, freqMHz: 2440, matchLnH: 0, matchCpF: 0 };
const rTuned = antennaResponse(tuned);
check('tuned IFA S11 ≤ −14 dB', rTuned.s11Db <= -14, String(rTuned.s11Db));
check('tuned VSWR < 1.5', rTuned.vswr < 1.5, String(rTuned.vswr));
check('tuned radiates > 60%', rTuned.radiatedPct > 60, String(rTuned.radiatedPct));
const detuned = antennaResponse({ ...tuned, lengthMm: tuned.lengthMm * 1.45 });
check('45% too long → S11 worse by >6 dB', detuned.s11Db > rTuned.s11Db + 6, `${detuned.s11Db} vs ${rTuned.s11Db}`);
check('VSWR always ≥ 1', detuned.vswr >= 1 && rTuned.vswr >= 1);
const curve = s11Curve(tuned);
const minPoint = curve.reduce((a, b) => (b.s11Db < a.s11Db ? b : a));
check('S11 curve minimum near resonance', Math.abs(minPoint.freqMHz - 2440) / 2440 < 0.08, String(minPoint.freqMHz));
// Matching: a too-short (capacitive) antenna improves with series L.
const short = { ...tuned, lengthMm: tuned.lengthMm * 0.82 };
const shortBare = antennaResponse(short);
const shortMatched = antennaResponse({ ...short, matchLnH: 3.3 });
check('series L improves short antenna match', shortMatched.s11Db < shortBare.s11Db, `${shortMatched.s11Db} vs ${shortBare.s11Db}`);
const long = { ...tuned, lengthMm: tuned.lengthMm * 1.18 };
check('series C improves long antenna match', antennaResponse({ ...long, matchCpF: 1.2 }).s11Db < antennaResponse(long).s11Db);
check('wider trace → wider bandwidth', antennaResponse({ ...tuned, widthMm: 8 }).bandwidthMHz > antennaResponse({ ...tuned, widthMm: 0.5 }).bandwidthMHz);

// Patterns
check('dipole null off ends, max broadside', patternAmplitude('dipole', 90) < 0.05 && patternAmplitude('dipole', 0) > 0.95);
check('patch one-sided (no back lobe)', patternAmplitude('patch', 180) === 0 && patternAmplitude('patch', 0) > 0.95);
check('one-wavelength loop peaks through its axis', patternAmplitude('loop', 0) > 0.95 && patternAmplitude('loop', 90) < 0.05);
check('IFA roughly omni', patternAmplitude('ifa', 90) > 0.5);

// QAM
check('QPSK 4 points 2 bits', qamPoints(4).length === 4 && qamMetrics(4, 20).bitsPerSymbol === 2);
check('256-QAM 256 points 8 bits', qamPoints(256).length === 256 && qamMetrics(256, 35).bitsPerSymbol === 8);
const avgP = qamPoints(64).reduce((s, p) => s + p.i * p.i + p.q * p.q, 0) / 64;
check('constellation avg power ≈ 1', near(avgP, 1, 0.02), String(avgP));
// Symbol errors: the formula against a counted simulation.
{
  let seed = 7; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed + 0.5) / 2147483648; };
  const gauss = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
  for (const [order, snr] of [[4, 8], [16, 15], [64, 21], [256, 27]] as const) {
    const pts = qamPoints(order), sigma = Math.sqrt(0.5 * 10 ** (-snr / 10)); let wrong = 0; const n = 40000;
    for (let k = 0; k < n; k++) {
      const p = pts[Math.floor(rnd() * order)], x = p.i + sigma * gauss(), y = p.q + sigma * gauss();
      let best = p, d = Infinity; for (const q of pts) { const e = (q.i - x) ** 2 + (q.q - y) ** 2; if (e < d) { d = e; best = q; } }
      if (best !== p) wrong++;
    }
    const want = qamSymbolErrorRate(order, snr), spread = Math.sqrt((want * (1 - want)) / n);
    check(`${order}-QAM symbol errors match a count (${(want * 100).toFixed(2)}%)`, Math.abs(wrong / n - want) < 4 * spread);
  }
}
check('BER falls as SNR rises', qamMetrics(16, 25).ber < qamMetrics(16, 12).ber);
check('256-QAM needs more SNR than QPSK at same BER class', qamMetrics(256, 20).ber > qamMetrics(4, 20).ber);
check('EVM shrinks with SNR', qamMetrics(64, 30).evmPct < qamMetrics(64, 15).evmPct);
check('required SNR grows with order', qamMetrics(256, 0).requiredSnrDb > qamMetrics(4, 0).requiredSnrDb);
check('Wi-Fi rate scales with streams', near(wifiRateMbps({ order: 64, streams: 2, widthMHz: 80 }) / wifiRateMbps({ order: 64, streams: 1, widthMHz: 80 }), 2, 0.01));
check('Wi-Fi 80MHz 256-QAM 2-stream ≈ 960 Mb/s class', wifiRateMbps({ order: 256, streams: 2, widthMHz: 80 }) > 900, String(wifiRateMbps({ order: 256, streams: 2, widthMHz: 80 })));
check('wider channel → faster', wifiRateMbps({ order: 16, streams: 1, widthMHz: 160 }) > wifiRateMbps({ order: 16, streams: 1, widthMHz: 20 }));
check('ASK/FSK/PSK/QAM comparison present', MODULATIONS.length === 4);

// Noise cancellation
const noisy = { interferenceDb: 14, filterOn: false, shieldingOn: false, differentialOn: false, groundingOn: false };
const bare = noiseModel(noisy);
check('interference crushes SNR', bare.snrBeforeDb < 8, String(bare.snrBeforeDb));
const defended = noiseModel({ ...noisy, filterOn: true, shieldingOn: true, differentialOn: true, groundingOn: true });
check('all defences improve SNR by >15 dB', defended.improvementDb > 15, String(defended.improvementDb));
check('defences cut BER by orders of magnitude', defended.berAfter < bare.berAfter / 100, `${defended.berAfter} vs ${bare.berAfter}`);
check('differential is the biggest single win', noiseModel({ ...noisy, differentialOn: true }).improvementDb > noiseModel({ ...noisy, groundingOn: true }).improvementDb);
check('each defence explains itself', defended.notes.length === 4);

// Two-antenna TX/RX link
check('FSPL 2.4GHz @10m ≈ 60 dB', near(pathLossDb(10, 2440), 60.2, 1), String(pathLossDb(10, 2440)));
check('path loss grows 20dB/decade distance', near(pathLossDb(100, 2440) - pathLossDb(10, 2440), 20, 0.1));
check('higher carrier loses more at same distance', pathLossDb(50, 5500) > pathLossDb(50, 433));
check('bits round-trip', bitsToText(textToBits('HELLO')) === 'HELLO');
const goodLink = { distanceM: 5, freqMHz: 2440, txPowerDbm: 0, noiseDb: 0, interferenceDb: 0, multipath: false, obstacle: false };
for (const mod of ['ask', 'fsk', 'bpsk', 'qpsk', 'qam16', 'qam64'] as const) {
  const sim = simulateLink('HELLO', { ...goodLink, modulation: mod });
  check(`round-trip ${mod} exact at good SNR`, sim.recoveredText === 'HELLO' && sim.bitErrors === 0,
    `${sim.recoveredText} snr=${sim.snrDb.toFixed(1)}`);
}
const nearSim = simulateLink('HELLO WORLD', { ...goodLink, modulation: 'qpsk', distanceM: 10 });
const farSim = simulateLink('HELLO WORLD', { ...goodLink, modulation: 'qpsk', distanceM: 400, obstacle: true, noiseDb: 18 });
check('BER rises with distance+obstacle+noise', farSim.ber > nearSim.ber && farSim.snrDb < nearSim.snrDb,
  `${nearSim.ber} -> ${farSim.ber}`);
check('measured errors appear on bad link', farSim.bitErrors > 0, farSim.recoveredText);
check('64-QAM BER worse than BPSK at same SNR',
  linkBudget({ ...goodLink, modulation: 'qam64', distanceM: 120 }).ber >
  linkBudget({ ...goodLink, modulation: 'bpsk', distanceM: 120 }).ber);
check('multipath+obstacle cut SNR', linkBudget({ ...goodLink, modulation: 'qpsk', multipath: true, obstacle: true }).snrDb <
  linkBudget({ ...goodLink, modulation: 'qpsk' }).snrDb - 15);

// FDM
const fdmChannels = [
  { id: 'a', label: 'A', centerMHz: 2412, bandwidthMHz: 20, active: true },
  { id: 'b', label: 'B', centerMHz: 2437, bandwidthMHz: 20, active: true },
  { id: 'c', label: 'C', centerMHz: 2462, bandwidthMHz: 20, active: true },
];
const fdmClean = fdmModel(fdmChannels, 'b');
check('FDM separated channels isolate', fdmClean.isolationDb >= 20 && fdmClean.snrDb > 15,
  `iso=${fdmClean.isolationDb} snr=${fdmClean.snrDb}`);
const fdmOverlap = fdmModel(fdmChannels.map((c) => c.id === 'c' ? { ...c, centerMHz: 2445 } : c), 'b');
check('FDM overlap degrades SNR+BER', fdmOverlap.snrDb < fdmClean.snrDb - 5 && fdmOverlap.ber > fdmClean.ber,
  `${fdmClean.snrDb} -> ${fdmOverlap.snrDb}`);
const fdmOff = fdmModel(fdmChannels.map((c) => ({ ...c, active: c.id === 'b' })), 'b');
check('FDM neighbours off = cleanest', fdmOff.snrDb >= fdmClean.snrDb);
check('FDM guard band computed', fdmClean.perChannel.every((c) => near(c.guardMHz, 5, 0.01)),
  JSON.stringify(fdmClean.perChannel));

// PCB substrate / ground / keepout
const pcbBase = { kind: 'ifa' as const, lengthMm: resonantLengthMm('ifa', 2440), widthMm: 2, er: 4.4, freqMHz: 2440, matchLnH: 0, matchCpF: 0 };
check('higher er shifts resonance down (same length)',
  antennaResponse({ ...pcbBase, er: 9.8 }).fResMHz < antennaResponse({ ...pcbBase, er: 2.2 }).fResMHz);
check('thicker substrate widens bandwidth',
  antennaResponse({ ...pcbBase, substrateThicknessMm: 3.2 }).bandwidthMHz >
  antennaResponse({ ...pcbBase, substrateThicknessMm: 0.4 }).bandwidthMHz);
check('small ground plane starves IFA efficiency',
  antennaResponse({ ...pcbBase, groundPlaneMm: 12 }).efficiencyPct <
  antennaResponse({ ...pcbBase, groundPlaneMm: 90 }).efficiencyPct - 10);
check('keepout invasion detunes + eats efficiency',
  antennaResponse({ ...pcbBase, keepoutMm: 0 }).fResMHz < antennaResponse(pcbBase).fResMHz &&
  antennaResponse({ ...pcbBase, keepoutMm: 0 }).efficiencyPct < antennaResponse(pcbBase).efficiencyPct);
// Dipole vs patch differ
check('dipole vs patch pattern differ (back lobe)',
  patternAmplitude('dipole', 180) > 0.9 && patternAmplitude('patch', 180) === 0);
check('dipole vs patch resonant length differ',
  Math.abs(resonantLengthMm('dipole', 2440) - resonantLengthMm('patch', 2440, 4.4)) > 10);
// Parasitics
const yagi = { directors: 4, directorSpacingLambda: 0.2, reflector: true, reflectorSpacingLambda: 0.2, parasiticPatch: false };
check('directors+reflector add forward gain', parasiticModel(yagi).gainDb > 5, String(parasiticModel(yagi).gainDb));
check('reflector improves front-to-back',
  parasiticModel({ ...yagi, directors: 0 }).frontToBackDb > parasiticModel({ ...yagi, directors: 0, reflector: false }).frontToBackDb + 5);
check('more directors = more gain, less bandwidth',
  parasiticModel(yagi).gainDb > parasiticModel({ ...yagi, directors: 1 }).gainDb &&
  parasiticModel(yagi).bandwidthFactor < parasiticModel({ ...yagi, directors: 1 }).bandwidthFactor);
check('parasitic spacing optimum matters',
  parasiticModel(yagi).gainDb > parasiticModel({ ...yagi, directorSpacingLambda: 0.55 }).gainDb);
check('parasitic patch widens bandwidth',
  parasiticModel({ ...yagi, parasiticPatch: true }).bandwidthFactor > parasiticModel(yagi).bandwidthFactor);
check('pattern shapes forward with parasitics',
  patternWithParasitics('dipole', 0, yagi) > patternWithParasitics('dipole', 180, yagi) + 0.3);
check('antenna gain includes parasitics',
  antennaResponse({ ...pcbBase, kind: 'dipole', parasitics: yagi }).gainDbi >
  antennaResponse({ ...pcbBase, kind: 'dipole' }).gainDbi + 4);
// Filters
const notchParams = { ...pcbBase, filters: { notchOn: true, notchFreqMHz: 2440, harmonicOn: false, harmonicCutoffMHz: 3000 } };
const notchCurve = s11Curve(notchParams);
const plainCurve = s11Curve(pcbBase);
const atNotch = notchCurve.reduce((a, b) => Math.abs(b.freqMHz - 2440) < Math.abs(a.freqMHz - 2440) ? b : a);
const plainAt = plainCurve.reduce((a, b) => Math.abs(b.freqMHz - 2440) < Math.abs(a.freqMHz - 2440) ? b : a);
check('notch reflects its frequency (S11 rises to nearly 0 dB)', atNotch.s11Db > -0.1 && plainAt.s11Db < -12,
  `${atNotch.s11Db} vs ${plainAt.s11Db}`);
check('harmonic filter suppresses 2nd harmonic',
  harmonicSuppressionDb({ notchOn: false, notchFreqMHz: 0, harmonicOn: true, harmonicCutoffMHz: 3000 }, 2440) > 15 &&
  harmonicSuppressionDb({ notchOn: false, notchFreqMHz: 0, harmonicOn: false, harmonicCutoffMHz: 3000 }, 2440) === 0);
// Polarization
check('linear cross-polarized = deep loss', polarizationLossDb('linear', 'linear', 90) > 25);
check('linear aligned = ~0 loss', polarizationLossDb('linear', 'linear', 0) < 0.1);
check('linear-to-circular = 3 dB any angle',
  near(polarizationLossDb('linear', 'circular', 0), 3, 0.01) &&
  near(polarizationLossDb('linear', 'circular', 77), 3, 0.01));
check('circular same-hand survives rotation', polarizationLossDb('circular', 'circular', 45) < 1);
// Dish / MIMO
check('dish gain grows with diameter (+6dB per doubling)',
  near(dishGainDbi(1.2, 11700) - dishGainDbi(0.6, 11700), 6, 0.2));
check('60cm dish @11.7GHz ~36 dBi class', dishGainDbi(0.6, 11700) > 33 && dishGainDbi(0.6, 11700) < 39,
  String(dishGainDbi(0.6, 11700)));
check('MIMO gain grows with streams', mimoGainDb(4) > mimoGainDb(2) && near(mimoGainDb(4), 6, 0.1));
// Presets
check('9 application presets', ANTENNA_PRESETS.length === 9);
for (const preset of ANTENNA_PRESETS) {
  const len = resonantLengthMm(preset.kind, preset.freqMHz, preset.er);
  const r = antennaResponse({
    kind: preset.kind, lengthMm: len, widthMm: preset.widthMm, er: preset.er,
    freqMHz: preset.freqMHz, matchLnH: 0, matchCpF: 0,
    substrateThicknessMm: preset.substrateThicknessMm,
    groundPlaneMm: preset.groundPlaneMm, keepoutMm: preset.keepoutMm,
    parasitics: preset.parasitics,
  });
  check(`preset ${preset.id} resonates in band`, Math.abs(r.detunePct) < 6,
    `detune=${r.detunePct.toFixed(1)}% fRes=${r.fResMHz.toFixed(0)} vs ${preset.freqMHz}`);
  check(`preset ${preset.id} has teach + polarization`, preset.teach.length > 60 && !!preset.polarization);
}
check('router preset is MIMO dipole', ANTENNA_PRESETS[0].extra === 'mimo' && ANTENNA_PRESETS[0].kind === 'dipole');
check('yagi preset has directors+reflector',
  ANTENNA_PRESETS.find((x) => x.id === 'tv-yagi')!.parasitics.directors >= 3);


// Build20 resonance unified lab
check('fork 120mm = 440Hz', Math.abs(forkFreqHz(120)-440)<0.01);
check('shorter fork higher freq', forkFreqHz(80) > forkFreqHz(160));
check('fork matched response =1', Math.abs(forkResponse(120,120)-1)<1e-9);
check('fork detuned 150mm response collapses', forkResponse(120,150) < 0.25, String(forkResponse(120,150)));
check('resonance response peak at zero detune', resonanceResponse(0)===1 && resonanceResponse(0.1)<resonanceResponse(0.01));
const uniBase = { txKind:'ifa' as const, rxKind:'ifa' as const, freqMHz:2440, modulation:'qam16' as const, distanceM:8, noiseDb:0 };
const uniMatched = unifiedLink('HELLO', { ...uniBase, txLengthMm: resonantLengthMm('ifa',2440), rxLengthMm: resonantLengthMm('ifa',2440) });
check('unified matched match~1 loss~0', uniMatched.txMatch>0.99 && uniMatched.resonanceLossDb<0.2);
check('unified matched recovers HELLO', uniMatched.recoveredText==='HELLO' && uniMatched.bitErrors===0, uniMatched.recoveredText);
const uniDetuned = unifiedLink('HELLO WORLD HELLO', { ...uniBase, modulation:'qam64', txLengthMm: resonantLengthMm('ifa',2440), rxLengthMm: resonantLengthMm('ifa',2440)*1.5 });
check('unified detuned RX loss >10dB', uniDetuned.resonanceLossDb>10, String(uniDetuned.resonanceLossDb));
check('unified detuned BER worse', uniDetuned.ber > uniMatched.ber);
check('advanced array gain positive', advancedGainDb('array')>0 && advancedGainDb('none')===0);
check('standing wave node at tip, antinode feed', standingWaveCurrent(1,0.5)<0.01 && standingWaveCurrent(0,0.5)>0.99);

// Build21 LC/RC/resonator/array maths
check('LC 100nH+25pF = 100.7MHz', near(lcResonanceHz(100e-9,25e-12)/1e6,100.66,0.05), String(lcResonanceHz(100e-9,25e-12)/1e6));
check('C for 100nH at 98MHz round-trips', near(lcResonanceHz(100e-9,capacitanceForResonanceF(100e-9,98e6)),98e6,10));
check('RC 10k + 15.915nF fc = 1kHz', near(rcCutoffHz(10e3,15.915e-9),1000,2), String(rcCutoffHz(10e3,15.915e-9)));
check('RC lowpass -3dB at fc, ~0.1 at 10fc', near(rcLowpassResponse(1000,1000),Math.SQRT1_2,1e-9) && rcLowpassResponse(10000,1000)<0.11);
check('RC highpass -3dB at fc, blocks DC', near(rcHighpassResponse(1000,1000),Math.SQRT1_2,1e-9) && rcHighpassResponse(0,1000)===0);
check('tank response =1 at f0', resonatorResponse(98e6,98e6,50)===1);
check('tank -3dB at band edge f0+BW/2 (approx)', near(resonatorResponse(98e6+resonatorBandwidthHz(98e6,50)/2,98e6,50),Math.SQRT1_2,0.01));
check('higher Q rejects adjacent station more', resonatorResponse(96.5e6,94.5e6,120) < resonatorResponse(96.5e6,94.5e6,20));
check('BW = f0/Q', near(resonatorBandwidthHz(100e6,50),2e6,1));
check('array steer 0 phase = broadside', arraySteerDeg(0,0.5)===0);
check('array steer -90deg step, d=lambda/2 -> +30deg', near(arraySteerDeg(-90,0.5)!,30,0.01), String(arraySteerDeg(-90,0.5)));
check('array steer beyond endfire = null', arraySteerDeg(180,0.25)===null);
check('FSPL 10m 2.44GHz = 60.2dB', near(pathLossDb(10,2440),60.2,0.2), String(pathLossDb(10,2440)));

// Build21b SNR / thermal noise / Friis
check('kT at 290K = -174.0 dBm/Hz', near(thermalNoiseDbm(1),-174.0,0.15), String(thermalNoiseDbm(1)));
check('kTB 20MHz = -101.0 dBm', near(thermalNoiseDbm(20e6),-101.0,0.2), String(thermalNoiseDbm(20e6)));
check('halving filter BW cuts noise power 3.01 dB', near(thermalNoiseDbm(20e6)-thermalNoiseDbm(10e6),3.0103,0.001));
check('SNR exact: -82 - (-101) = 19 dB', snrDb(-82,-101)===19);
check('receiver noise = kTB + NF', near(receiverNoiseDbm(20e6,5),thermalNoiseDbm(20e6)+5,1e-9));
const lnaFirst=cascadeNoiseFigureDb([{gainDb:20,nfDb:1.5},{gainDb:-6,nfDb:6},{gainDb:10,nfDb:8}]);
const cableFirst=cascadeNoiseFigureDb([{gainDb:-6,nfDb:6},{gainDb:20,nfDb:1.5},{gainDb:10,nfDb:8}]);
check('Friis: LNA first NF ~2.2dB', near(lnaFirst,2.2,0.25), String(lnaFirst));
check('Friis: lossy cable first ruins NF (>7dB)', cableFirst>7, String(cableFirst));
check('Friis single stage = its NF', near(cascadeNoiseFigureDb([{gainDb:10,nfDb:3}]),3,0.01));

console.log(`rf tests: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
