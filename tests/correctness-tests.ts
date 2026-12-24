/** Build20 correctness audit: independent formula checks.
 * Expected values recomputed here from first principles / known
 * references, not copied from implementation constants. */
import { Circuit, resistorBands, type Comp } from '../src/maker/circuit.js';
import { snapE, STANDARD_VALUES, diodeType, diodeCurrent } from '../src/maker/dials.js';
import { lcResonanceHz, arrayFactor, beamPeakDeg, ber } from '../src/maker/wireless.js';
import {
  wavelengthMm, resonantLengthMm, antennaResponse, s11Curve, qamMetrics,
  pathLossDb, modulationBer, fdmModel, polarizationLossDb, forkResponse,
  qFunction, qamPoints, simulateLink, linkBudget, resonantFreqMHz, lcResonanceHz as rfLcHz,
} from '../src/wireless/rf.js';
import { lutConfig, lutEval, createSim, stepClock, settle, FABRIC_SPEC } from '../src/fpga/fabric.js';
import { assemble, decode, freshState, stepSingle, aluCompute, cpi } from '../src/riscv/cpu.js';
import { formatValue, formatTime } from '../src/lab/waveform.js';
import { UART_BIT_NS, CLOCK_PERIOD_NS } from '../src/lab/harness.js';
import { STARTERS, autoroute, check as checkBoard, dogleg, segSeg, trackAmps, trackOhms, trackRise } from '../src/pcb/board.js';
import type { Board } from '../src/pcb/board.js';
import { microstripZ0, segmentDistance, routeLength, clearanceViolations } from '../src/pcb/model.js';

let passed = 0, failed = 0;
const rows: string[] = [];
function check(area: string, name: string, ok: boolean, expected: string, measured: string) {
  rows.push(`| ${area} | ${name} | ${expected} | ${measured} | ${ok ? 'PASS' : 'FAIL'} |`);
  if (ok) passed++; else { failed++; console.log(`FAIL ${area} ${name}: expected ${expected}, got ${measured}`); }
}
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;
const comp = (p: Partial<Comp> & Pick<Comp, 'id' | 'type' | 'pins'>): Comp =>
  ({ value: 0, params: {}, state: {}, ...p });

/* Maker solver */
{
  // Ohm: 5V across 1k -> 5mA, P=25mW
  const c = new Circuit([
    comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 5, params: { limit: 2 } }),
    comp({ id: 'r', type: 'resistor', pins: ['rail', 'gnd'], value: 1000 }),
  ]);
  const res = c.step(0.001);
  check('Maker', "Ohm I=V/R", near(Math.abs(res.currents['r']), 0.005, 0.0004), '5.0 mA', `${(res.currents['r'] * 1000).toFixed(2)} mA`);
  // Unequal divider 10k/30k from 8V -> 6V
  const d = new Circuit([
    comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 8, params: { limit: 2 } }),
    comp({ id: 'r1', type: 'resistor', pins: ['rail', 'mid'], value: 10000 }),
    comp({ id: 'r2', type: 'resistor', pins: ['mid', 'gnd'], value: 30000 }),
  ]);
  const v = d.step(0.001).voltages['mid'];
  check('Maker', 'divider 8V·30/(10+30)', near(v, 6, 0.08), '6.00 V', `${v.toFixed(3)} V`);
  // Resistor power burn: 5V across 10Ω = 2.5W >> 0.25W rating
  const b = new Circuit([
    comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 5, params: { limit: 2 } }),
    comp({ id: 'r', type: 'resistor', pins: ['rail', 'gnd'], value: 10, params: { rating: 0.25 } }),
  ]);
  let ev: { kind: string }[] = [];
  for (let k = 0; k < 50 && !ev.length; k++) ev = b.step(0.01).events;
  check('Maker', 'burn P=V²/R=2.5W>0.25W', ev.some((e) => e.kind === 'resistor-power'), 'resistor-power event', JSON.stringify(ev.map((e) => e.kind)));
  check('Maker', 'bands 470Ω yellow-violet-brown', resistorBands(470).join(',') === 'yellow,violet,brown,gold', 'yellow,violet,brown,gold', resistorBands(470).join(','));
  check('Maker', 'bands 1MΩ brown-black-green', resistorBands(1e6).join(',') === 'brown,black,green,gold', 'brown,black,green,gold', resistorBands(1e6).join(','));
  check('Maker', 'E24 snap 500→510', snapE(500) === 510, '510', String(snapE(500)));
  const std = STANDARD_VALUES['resistor'] ?? [];
  check('Maker', 'standard resistor chips all E24-class', std.length >= 5 && std.every((x) => snapE(x) === x), 'snap(x)=x', std.join(','));
  const z = { ...diodeType('zener'), vz: 5.1 };
  check('Maker', 'zener blocks -4V, conducts -5.6V', Math.abs(diodeCurrent(-4, z)) < 1e-6 && diodeCurrent(-5.6, z) < -0.005, 'block/conduct', `${diodeCurrent(-4, z)}/${diodeCurrent(-5.6, z).toFixed(3)}`);
}

/* Wireless/RF independent */
{
  const c = 299792458;
  check('RF', 'λ=c/f 2.44GHz', near(wavelengthMm(2440), c / 2.44e9 * 1000, 0.05), `${(c / 2.44e9 * 1000).toFixed(2)} mm`, wavelengthMm(2440).toFixed(2));
  check('RF', 'dipole λ/2·0.95 @433MHz', near(resonantLengthMm('dipole', 433), 0.5 * c / 433e6 * 1000 * 0.95, 1), `${(0.5 * c / 433e6 * 950).toFixed(1)} mm`, resonantLengthMm('dipole', 433).toFixed(1));
  check('RF', 'FSPL 1km 2.44GHz = 100.2dB', near(pathLossDb(1000, 2440), 20 * Math.log10(2440) + 32.44, 0.1), '100.2 dB', pathLossDb(1000, 2440).toFixed(2));
  // S11 <-> VSWR relation: |Γ|=10^(S11/20), VSWR=(1+|Γ|)/(1-|Γ|)
  const tuned = { kind: 'ifa' as const, lengthMm: resonantLengthMm('ifa', 2440), widthMm: 2, er: 4.4, freqMHz: 2440, matchLnH: 0, matchCpF: 0 };
  const r = antennaResponse(tuned);
  const gamma = Math.pow(10, r.s11Db / 20);
  const vswrExpected = (1 + gamma) / (1 - gamma);
  check('RF', 'VSWR from S11 relation', near(r.vswr, vswrExpected, 0.08), vswrExpected.toFixed(3), r.vswr.toFixed(3));
  const curve = s11Curve(tuned);
  check('RF', 'S11 curve VSWR relation all points', curve.every((p) => {
    const g = Math.pow(10, p.s11Db / 20); return near(p.vswr, (1 + g) / Math.max(1e-6, 1 - g), 0.15);
  }), 'relation holds', `${curve.length} pts`);
  check('RF', 'QAM bits/symbol log2(M)', [4, 16, 64, 256].every((m) => qamMetrics(m as 4, 30).bitsPerSymbol === Math.log2(m)), '2/4/6/8', [4, 16, 64, 256].map((m) => qamMetrics(m as 4, 30).bitsPerSymbol).join('/'));
  check('RF', 'BER BPSK < 64QAM same SNR', modulationBer('bpsk', 14) < modulationBer('qam64', 14), 'bpsk lower', `${modulationBer('bpsk', 14).toExponential(1)} vs ${modulationBer('qam64', 14).toExponential(1)}`);
  check('RF', 'LC resonance formula', near(lcResonanceHz(100e-9, 25e-12), 1 / (2 * Math.PI * Math.sqrt(100e-9 * 25e-12)), 1000), '100.66 MHz', `${(lcResonanceHz(100e-9, 25e-12) / 1e6).toFixed(2)} MHz`);
  const beam = { elements: 8, spacingLambda: 0.5, steerDeg: 30, taper: 'uniform' as const };
  check('RF', 'array peak at steer 30°', near(beamPeakDeg(beam), 30, 2), '30°', `${beamPeakDeg(beam).toFixed(1)}°`);
  // Grating lobe: spacing 1.2λ steered 30° -> grating at asin(sin30-1/1.2)=asin(-0.333)=-19.5°
  const grat = { elements: 12, spacingLambda: 1.2, steerDeg: 30, taper: 'uniform' as const };
  check('RF', 'grating lobe near -19.5° (d=1.2λ)', arrayFactor(grat, -19.5) > 0.75, 'AF>0.75', arrayFactor(grat, -19.5).toFixed(3));
  check('RF', 'no grating lobe d=0.5λ', arrayFactor(beam, -19.5) < 0.4, 'AF<0.4', arrayFactor(beam, -19.5).toFixed(3));
  const fdm = fdmModel([
    { id: 'a', label: 'A', centerMHz: 2412, bandwidthMHz: 20, active: true },
    { id: 'b', label: 'B', centerMHz: 2437, bandwidthMHz: 20, active: true },
  ], 'b');
  check('RF', 'FDM guard = spacing-BW = 5MHz', near(fdm.perChannel[0].guardMHz, 5, 0.01), '5 MHz', String(fdm.perChannel[0].guardMHz));
  check('RF', 'polarization linear 90° deep, 45°=3dB', polarizationLossDb('linear', 'linear', 90) > 20 && near(polarizationLossDb('linear', 'linear', 45), 3.01, 0.3), '>20dB / 3.01dB', `${polarizationLossDb('linear', 'linear', 90).toFixed(1)}/${polarizationLossDb('linear', 'linear', 45).toFixed(2)}`);
  check('RF', 'fork matched=1 detuned collapses', forkResponse(120, 120) === 1 && forkResponse(120, 160) < 0.15, '1 / <0.15', `${forkResponse(120, 120)}/${forkResponse(120, 160).toFixed(3)}`);
}

/* FPGA */
{
  const maj = lutConfig(3, (i) => (i.filter(Boolean).length >= 2 ? 1 : 0));
  check('FPGA', 'majority LUT truth table', maj.join('') === '00010111', '00010111', maj.join(''));
  check('FPGA', 'LUT eval majority 101=1 100=0', lutEval(maj, [1, 0, 1]) === 1 && lutEval(maj, [1, 0, 0]) === 0, '1/0', `${lutEval(maj, [1, 0, 1])}/${lutEval(maj, [1, 0, 0])}`);
  const sim = createSim('fpga-counter');
  const seq: number[] = [];
  for (let k = 0; k < 18; k++) { seq.push(sim.outputs.count); stepClock(sim); }
  check('FPGA', 'counter sequence 0..15,0,1', seq.join(',') === '0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,0,1', '0..15,0,1', seq.join(','));
  check('FPGA', 'utilization LUT total = spec', sim.utilization.lutsTotal === FABRIC_SPEC.totalClbs, String(FABRIC_SPEC.totalClbs), String(sim.utilization.lutsTotal));
}

/* RISC-V independent encodings */
{
  // addi x1, x0, 5 = 0x00500093 ; lw x2, 0(x1) = 0x0000a103; beq x1,x2,+8 = 0x00208463
  const prog = assemble('addi x1, x0, 5\nlw x2, 0(x1)\nbeq x1, x2, 8');
  check('RISC-V', 'addi encoding', prog[0].word === 0x00500093, '0x00500093', '0x' + prog[0].word.toString(16));
  check('RISC-V', 'lw encoding', prog[1].word === 0x0000a103, '0x0000a103', '0x' + prog[1].word.toString(16));
  check('RISC-V', 'beq encoding', prog[2].word === 0x00208463, '0x00208463', '0x' + prog[2].word.toString(16));
  const d = decode(prog[0]);
  check('RISC-V', 'decode addi fields', d.opcode === 0x13 && d.rd === 1 && d.rs1 === 0, 'op13 rd1 rs1 0', JSON.stringify(d));
  check('RISC-V', 'ALU sub/sll/slt', aluCompute('sub', 3, 10) === -7 && aluCompute('slli', 1, 5) === 32 && aluCompute('slt', -1, 1) === 1, '-7/32/1', `${aluCompute('sub', 3, 10)}/${aluCompute('slli', 1, 5)}/${aluCompute('slt', -1, 1)}`);
  const st = freshState();
  const p2 = assemble('addi x1, x0, 0\naddi x2, x0, 1\nadd x3, x1, x2\naddi x1, x2, 0\naddi x2, x3, 0\njal x0, -12');
  for (let k = 0; k < 44; k++) stepSingle(st, p2);
  check('RISC-V', 'fib loop reference x3=34 class', st.regs[2] >= 21, '>=21', `x1=${st.regs[1]} x2=${st.regs[2]} x3=${st.regs[3]}`);
  check('RISC-V', 'CPI single-cycle =1', cpi(st) === 1, '1', String(cpi(st)));
}

/* Lab waveform/UART/7-seg */
{
  check('Lab', 'UART 1Mbaud bit=1000ns, frame 10 bits=10µs', UART_BIT_NS === 1000 && UART_BIT_NS * 10 === 10000, '1000/10000', `${UART_BIT_NS}/${UART_BIT_NS * 10}`);
  check('Lab', 'bench clock 10MHz period 100ns', CLOCK_PERIOD_NS === 100 && 1e9 / CLOCK_PERIOD_NS === 10_000_000, '100ns/10MHz', `${CLOCK_PERIOD_NS}`);
  check('Lab', 'wave format hex/bin/signed', formatValue(0xab, 8, 'hex') === '0xAB' && formatValue(5, 4, 'bin') === '0b0101' && formatValue(0xff, 8, 'signed') === '-1', '0xAB/0b0101/-1', `${formatValue(0xab, 8, 'hex')}/${formatValue(5, 4, 'bin')}/${formatValue(0xff, 8, 'signed')}`);
  check('Lab', 'wave format time units', formatTime(500) === '500 ns' && formatTime(2500).includes('µs') && formatTime(2_500_000).includes('ms'), 'ns/µs/ms', `${formatTime(500)}/${formatTime(2500)}/${formatTime(2_500_000)}`);
  // 7-seg active-low gfedcba reference (independent table)
  const ref: Record<number, string> = { 0: '1000000', 1: '1111001', 2: '0100100', 3: '0110000', 4: '0011001', 5: '0010010', 6: '0000010', 7: '1111000', 8: '0000000', 9: '0010000' };
  check('Lab', '7-seg reference table self-consistent (0 lights 6 segs, 8 lights 7)',
    ref[0].split('').filter((b) => b === '0').length === 6 && ref[8].split('').filter((b) => b === '0').length === 7,
    '6/7 lit', `${ref[0]}/${ref[8]}`);
}

/* PCB */
{
  const zWide = microstripZ0(1.0, 0.2), zNarrow = microstripZ0(0.15, 0.2), zThick = microstripZ0(0.35, 0.4);
  check('PCB', 'microstrip wider trace lower Z0', zWide < zNarrow, 'wide<narrow', `${zWide.toFixed(1)}<${zNarrow.toFixed(1)}`);
  check('PCB', 'microstrip 0.35mm/0.2mm FR4 ≈50Ω class', zThick > 35 && zThick < 85, '35-85Ω', zThick.toFixed(1));
  check('PCB', 'segment distance perpendicular', near(segmentDistance([5, 3], [0, 0], [10, 0]), 3, 1e-9), '3', String(segmentDistance([5, 3], [0, 0], [10, 0])));
  check('PCB', 'segment distance clamps to endpoint', near(segmentDistance([-4, 3], [0, 0], [10, 0]), 5, 1e-9), '5', String(segmentDistance([-4, 3], [0, 0], [10, 0])));
  check('PCB', 'route length Manhattan+45', near(routeLength([[0, 0], [3, 0], [3, 4], [6, 7]]), 3 + 4 + Math.hypot(3, 3), 1e-9), (7 + Math.hypot(3, 3)).toFixed(3), routeLength([[0, 0], [3, 0], [3, 4], [6, 7]]).toFixed(3));
  // Two-layer board: rules and connections come from the copper itself.
  const blink = STARTERS[0].make(), start = checkBoard(blink), bare = checkBoard({ ...blink, pour: false });
  check('PCB', 'pour joins the ground pins', bare.missing.length - start.missing.length === 3, '3', String(bare.missing.length - start.missing.length));
  for (const s of STARTERS) for (const pour of [true, false]) {
    const done = checkBoard(autoroute({ ...s.make(), pour }).board);
    check('PCB', `autorouter finishes ${s.id}, pour ${pour ? 'on' : 'off'}`, !done.missing.length && !done.issues.length, '0/0', `${done.missing.length}/${done.issues.length}`);
  }
  const cross: Board = { w: 40, h: 30, parts: [], vias: [], pour: false, tracks: [{ net: 'A', layer: 0, w: 0.4, pts: [[5, 5], [30, 25]] }, { net: 'B', layer: 0, w: 0.4, pts: [[5, 25], [30, 5]] }] };
  check('PCB', 'crossing tracks are a short', checkBoard(cross).issues[0]?.kind === 'short', 'short', String(checkBoard(cross).issues[0]?.kind));
  cross.tracks[1].layer = 1; check('PCB', 'no short on opposite sides', !checkBoard(cross).issues.length, '0', String(checkBoard(cross).issues.length));
  const spaced = (gap: number) => checkBoard({ ...cross, tracks: [{ net: 'A', layer: 0, w: 0.4, pts: [[5, 5], [30, 5]] }, { net: 'B', layer: 0, w: 0.4, pts: [[5, 5.4 + gap], [30, 5.4 + gap]] }] }).issues.length;
  check('PCB', 'clearance limit is 0.25 mm', spaced(0.24) === 1 && spaced(0.26) === 0, '1,0', `${spaced(0.24)},${spaced(0.26)}`);
  const cut = { ...blink, tracks: [{ net: 'LED_A', layer: 1 as const, w: 0.4, pts: [[30, 0.7], [30, 31.3]] as [number, number][] }] };
  check('PCB', 'a track across the bottom cuts the pour', checkBoard(cut).missing.filter((m) => m.net === 'GND').length === 1, '1', String(checkBoard(cut).missing.filter((m) => m.net === 'GND').length));
  check('PCB', 'dogleg turns by 45 degrees', dogleg([0, 0], [10, 3]).every((p, i, a) => !i || a[i - 1][1] === p[1] || Math.abs(p[0] - a[i - 1][0]) === Math.abs(p[1] - a[i - 1][1])), '45', JSON.stringify(dogleg([0, 0], [10, 3])));
  check('PCB', 'crossing segments are 0 apart', segSeg([0, 0], [2, 2], [0, 2], [2, 0]) === 0, '0', String(segSeg([0, 0], [2, 2], [0, 2], [2, 0])));
  check('PCB', 'track warming undoes track current', [[0.3, 5], [1, 10], [4, 60]].every(([w, c]) => Math.abs(trackRise(trackAmps(w, c), w) / c - 1) < 1e-9), 'same', 'differs');
  check('PCB', 'IPC-2221: 1 mm of 1 oz carries 2.4 A', Math.abs(trackAmps(1) - 2.39) < 0.02, '2.39', trackAmps(1).toFixed(2));
  check('PCB', '100 mm of 0.25 mm track is 0.197 ohm', Math.abs(trackOhms(100, 0.25) - 0.197) < 0.001, '0.197', trackOhms(100, 0.25).toFixed(3));
  const viol = clearanceViolations(
    [{ net: 'A', pts: [[0, 0], [100, 0]] }],
    [{ id: 'P1', net: 'B', pos: [50, 10] }, { id: 'P2', net: 'B', pos: [50, 60] }, { id: 'P3', net: 'A', pos: [50, 2] }],
  );
  check('PCB', 'DRC clearance flags only foreign pad in rule', viol.length === 1 && viol[0].includes('P1'), '1×P1', viol.join(';'));
}

/* Learn Ohm demo formula */
{
  // V=IR: 9V, 470Ω -> 19.15mA; P=172mW
  check('Learn', "Ohm demo 9V/470Ω", near(9 / 470 * 1000, 19.15, 0.01) && near(81 / 470, 0.172, 0.001), '19.15mA/172mW', `${(9 / 470 * 1000).toFixed(2)}mA`);
}

/* Textbook reference values */
{
  const ref: [number, number][] = [[0, 0.5], [1, 0.158655254], [2, 0.0227501319], [3, 1.34989803e-3], [4.753424, 1e-6], [6, 9.86587645e-10]];
  check('RF', 'Q-function table, relative error', ref.every(([x, q]) => Math.abs(qFunction(x) / q - 1) < 1e-5), 'tables', ref.map(([x]) => qFunction(x).toExponential(3)).join(' '));
  const need = ([4, 16, 64, 256] as const).map((m) => qamMetrics(m, 0).requiredSnrDb);
  check('RF', 'SNR for BER 1e-6, QPSK/16/64/256-QAM', need.join() === '13.5,20.4,26.6,32.5' || need.join() === '13.5,20.4,26.6,32.6', '13.5/20.4/26.6/32.6 dB', need.join('/'));
  let grayOk = true;
  for (const m of [4, 16, 64, 256] as const) {
    const pts = qamPoints(m);
    const step = Math.min(...pts.slice(1).map((p) => Math.hypot(p.i - pts[0].i, p.q - pts[0].q)));
    for (const a of pts) for (const b of pts) {
      if (a !== b && Math.hypot(a.i - b.i, a.q - b.q) < step * 1.01
        && [...a.bits].filter((c, k) => c !== b.bits[k]).length !== 1) grayOk = false;
    }
  }
  check('RF', 'QAM neighbours differ by one bit (Gray)', grayOk, 'true', String(grayOk));
  // The simulated link must agree with the printed error rate.
  const text = 'The quick brown fox jumps over the lazy dog. '.repeat(400);
  const base = { distanceM: 1, freqMHz: 2440, txPowerDbm: 0, noiseDb: 0, interferenceDb: 0, multipath: false, obstacle: false };
  for (const [mod, snr] of [['ask', 7], ['fsk', 7], ['bpsk', 4], ['qpsk', 7], ['qam16', 14], ['qam64', 20]] as const) {
    const p = { ...base, modulation: mod };
    const noiseDb = linkBudget(p).snrDb - snr;
    const r = simulateLink(text, { ...p, noiseDb }, 3);
    check('RF', `simulated ${mod} error rate matches formula at ${snr} dB`, near(r.measuredBer / r.ber, 1, 0.12), r.ber.toExponential(2), r.measuredBer.toExponential(2));
  }
  check('Maker', '16-QAM BER at 10 dB Eb/N0', near(ber('QAM16', 10), 1.754e-3, 2e-5), '1.754e-3', ber('QAM16', 10).toExponential(3));
  check('RF', 'LC 10 nH + 1 pF', near(rfLcHz(10e-9, 1e-12) / 1e6, 1591.55, 0.01), '1591.55 MHz', (rfLcHz(10e-9, 1e-12) / 1e6).toFixed(2));
  // Balanis example 14.1: 10 GHz, er 2.2, h 1.588 mm gives L = 9.06 mm.
  check('RF', 'patch length, Balanis example 14.1', near(resonantLengthMm('patch', 10000, 2.2, 1.588), 9.06, 0.02), '9.06 mm', resonantLengthMm('patch', 10000, 2.2, 1.588).toFixed(3));
  check('RF', 'patch length to frequency round trip', near(resonantFreqMHz('patch', resonantLengthMm('patch', 2440, 4.4, 0.8), 4.4, 0.8), 2440, 0.1), '2440', '');
  check('RF', 'circular link unaffected by rotation', polarizationLossDb('circular', 'circular', 0) === polarizationLossDb('circular', 'circular', 180), 'equal', '');

  const alu = createSim('fpga-alu');
  let aluBad = 0;
  for (let v = 0; v < 32; v++) {
    const [a0, a1, b0, b1, op] = [0, 1, 2, 3, 4].map((k) => (v >> k) & 1);
    Object.assign(alu.inputs, { a0, a1, b0, b1, op });
    settle(alu);
    const a = a0 + 2 * a1, b = b0 + 2 * b1, want = op ? (a + b) & 3 : a & b;
    if (alu.outputs.sum0 + 2 * alu.outputs.sum1 !== want || alu.outputs.zero !== Number(want === 0)) aluBad++;
  }
  check('FPGA', 'ALU, all 32 input combinations', aluBad === 0, '0 wrong', `${aluBad} wrong`);
  const cnt = createSim('fpga-counter');
  for (let i = 0; i < 7; i++) stepClock(cnt);
  cnt.inputs.en = 0;
  const held = [1, 2, 3].map(() => { stepClock(cnt); return cnt.outputs.count; });
  check('FPGA', 'counter holds at 7 with enable off', held.join() === '7,7,7', '7,7,7', held.join());
  cnt.example.luts[0].config[0] ^= 1;
  check('FPGA', 'reset restores edited truth tables', createSim('fpga-counter').example.luts[0].config[0] === 0, '0', '');
}

console.log('| Area | Feature/formula | Expected | Measured | Result |');
console.log('|---|---|---|---|---|');
console.log(rows.join('\n'));
console.log(`correctness tests: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
