import {
  ANTENNAS, antennaResponse, s11Curve, resonantLengthMm,
  wavelengthMm, qamPoints, qamMetrics, wifiRateMbps, noiseModel,
  simulateLink, fdmModel, seededRng, MODULATION_INFO,
  ANTENNA_PRESETS, patternWithParasitics, polarizationLossDb, dishGainDbi, mimoGainDb,
  forkFreqHz, forkResponse, unifiedLink, standingWaveCurrent, resonanceResponse, resonantFreqMHz,
  capacitanceForResonanceF, rcCutoffHz, rcLowpassResponse, resonatorResponse, resonatorBandwidthHz,
  arraySteerDeg, thermalNoiseDbm, snrDb, cascadeNoiseFigureDb, receiverNoiseDbm, modulationBer, textToBits, bitsToText, advancedGainDb,
  type AntennaKind, type QamOrder, type ModulationId, type LinkParams, type LinkSimulation, type FdmChannel,
} from './rf';

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const input = (id: string) => document.getElementById(id) as HTMLInputElement;
/** A canvas in its own drawing units, backed by as many pixels as the screen has. */
function view(id: string): { c: { width: number; height: number }; x: CanvasRenderingContext2D } {
  const el = document.getElementById(id) as HTMLCanvasElement;
  el.dataset.w ??= String(el.width); el.dataset.h ??= String(el.height);
  // A fluid canvas keeps its height and lays itself out across whatever width it has.
  const width = el.dataset.fluid === undefined ? Number(el.dataset.w) : el.clientWidth || Number(el.dataset.w), height = Number(el.dataset.h);
  const k = Math.max(1, Math.min(3, ((el.clientWidth || width) / width) * (window.devicePixelRatio || 1)));
  if (el.width !== Math.round(width * k) || el.height !== Math.round(height * k)) { el.width = Math.round(width * k); el.height = Math.round(height * k); }
  const x = el.getContext('2d')!; x.setTransform(el.width / width, 0, 0, el.height / height, 0, 0); x.textAlign = 'left';
  return { c: { width, height }, x };
}
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
let bench = 'antenna';
const fmtFreq = (mhz: number) => mhz >= 1000 ? `${(mhz / 1000).toFixed(2)} GHz` : `${mhz.toFixed(0)} MHz`;


/* ---------- Build21: resonance journey, 7 step tabs ---------- */
const journey = { step: 1, carrierMHz: 2440, kind: 'ifa' as AntennaKind, txPct: 100, rxPct: 100, message: 'HELLO', mod: 'qpsk' as ModulationId, qamOrder: 64 as QamOrder, snrDb: 26 };
let jPhase = 0, jStrikeAt = performance.now();
const jSel = (id: string) => (document.getElementById(id) as HTMLSelectElement).value;
const jCtx = view;
function jBg(x: CanvasRenderingContext2D, W: number, H: number) { x.fillStyle = '#0e1215'; x.fillRect(0, 0, W, H); }
function jLabel(x: CanvasRenderingContext2D, text: string, px: number, py: number, color = '#a896ff', size = 13) {
  x.fillStyle = color; x.font = `500 ${size}px "IBM Plex Sans Variable", sans-serif`; x.fillText(text, px, py);
}
function jState() {
  $('journey-state').textContent = `carried forward: carrier ${fmtFreq(journey.carrierMHz)} · ${ANTENNAS[journey.kind].label} TX ${journey.txPct}% RX ${journey.rxPct}% · message “${journey.message}”`;
  $('journey-step-label').textContent = `Step ${journey.step} of 7`;
  ($('journey-bar') as HTMLElement).style.width = `${(journey.step / 7) * 100}%`;
  (input('journey-prev') as unknown as HTMLButtonElement).disabled = journey.step === 1;
  (input('journey-next') as unknown as HTMLButtonElement).disabled = journey.step === 7;
}
function jShow(step: number, focus = false) {
  journey.step = Math.min(7, Math.max(1, step));
  document.querySelectorAll('#journey-tabs [role="tab"]').forEach((t) => {
    const el = t as HTMLElement, on = Number(el.dataset.step) === journey.step;
    el.setAttribute('aria-selected', String(on)); el.tabIndex = on ? 0 : -1;
    if (on && focus) el.focus();
  });
  document.querySelectorAll('.jpanel').forEach((p) => { (p as HTMLElement).hidden = Number((p as HTMLElement).dataset.step) !== journey.step; });
  jState(); jDraw();
}
document.querySelectorAll('#journey-tabs [role="tab"]').forEach((t) => {
  t.addEventListener('click', () => jShow(Number((t as HTMLElement).dataset.step)));
  t.addEventListener('keydown', (e) => {
    const k = (e as KeyboardEvent).key, cur = Number((t as HTMLElement).dataset.step);
    if (k === 'ArrowRight') jShow(cur === 7 ? 1 : cur + 1, true);
    else if (k === 'ArrowLeft') jShow(cur === 1 ? 7 : cur - 1, true);
    else if (k === 'Home') jShow(1, true);
    else if (k === 'End') jShow(7, true);
    else return;
    e.preventDefault();
  });
});
$('journey-prev').addEventListener('click', () => jShow(journey.step - 1));
$('journey-next').addEventListener('click', () => jShow(journey.step + 1));

/* Step 1: forks */
function drawJ1() {
  const tx = Number(input('j1-tx').value), rx = Number(input('j1-rx').value);
  const resp = forkResponse(tx, rx);
  $('j1-tx-read').textContent = `${tx} mm · ${forkFreqHz(tx).toFixed(0)} Hz`;
  $('j1-rx-read').textContent = `${rx} mm · ${forkFreqHz(rx).toFixed(0)} Hz`;
  $('j1-out').innerHTML = `TX ${forkFreqHz(tx).toFixed(0)} Hz → RX response <b>${(resp * 100).toFixed(0)}%</b> · ` +
    (resp > 0.7 ? 'matched — the RX fork sings back.' : resp > 0.3 ? 'partly tuned — weak answer.' : 'detuned — the RX fork stays almost silent.');
  const { c, x } = jCtx('j1-canvas'), W = c.width, H = c.height, t = jPhase;
  jBg(x, W, H); jLabel(x, 'Strike the left fork: only a matched one answers', 36, 38);
  const amp = Math.exp(-(performance.now() - jStrikeAt) / 2800);
  const fork = (cx: number, len: number, a: number, name: string, col: string) => {
    const h = 90 + len * 0.85, vib = Math.sin(t * 24) * 8 * a;
    x.strokeStyle = col; x.lineWidth = 9; x.lineCap = 'round';
    x.beginPath(); x.moveTo(cx - 26 + vib, 300 - h); x.lineTo(cx - 26, 300);
    x.quadraticCurveTo(cx, 330, cx + 26, 300); x.lineTo(cx + 26 - vib, 300 - h); x.stroke();
    x.lineWidth = 7; x.beginPath(); x.moveTo(cx, 318); x.lineTo(cx, 366); x.stroke();
    jLabel(x, name, cx - 38, 392, '#e6ecee', 13);
    jLabel(x, `${len} mm · ${forkFreqHz(len).toFixed(0)} Hz`, cx - 62, 412, '#a3b0b6', 12);
  };
  fork(190, tx, Math.max(0.2, amp), 'TX fork', '#ffc24d');
  fork(520, rx, resp * Math.max(0.12, amp), 'RX fork', resp > 0.7 ? '#2de0c4' : '#ff8a70');
  for (let i = 0; i < 5; i++) { const u = (t * 0.5 + i / 5) % 1;
    x.strokeStyle = `rgba(255,194,77,${0.8 * (1 - u) * Math.max(0.2, amp)})`; x.lineWidth = 3;
    x.beginPath(); x.arc(226, 190, 20 + u * 240, -0.65, 0.65); x.stroke(); }
  // response graph
  const gx = 660, gy = 90, gw = 262, gh = 220;
  x.strokeStyle = 'rgba(132,146,154,.45)'; x.lineWidth = 1.4; x.strokeRect(gx, gy, gw, gh);
  jLabel(x, 'How strongly it answers, by length', gx, gy - 12, '#e6ecee', 13);
  x.strokeStyle = '#a896ff'; x.lineWidth = 3; x.beginPath();
  for (let i = 0; i <= 220; i++) { const len = 70 + (i / 220) * 110, r = forkResponse(tx, len);
    const px = gx + 14 + (i / 220) * (gw - 28), py = gy + gh - 26 - r * (gh - 70);
    i ? x.lineTo(px, py) : x.moveTo(px, py); }
  x.stroke();
  const mx = gx + 14 + ((rx - 70) / 110) * (gw - 28), my = gy + gh - 26 - resp * (gh - 70);
  x.fillStyle = '#ffc24d'; x.beginPath(); x.arc(mx, my, 6, 0, Math.PI * 2); x.fill();
  jLabel(x, `${(resp * 100).toFixed(0)}%`, Math.min(gx + gw - 52, mx + 10), my - 8, '#ffc24d', 14);
  jLabel(x, '70 mm', gx + 12, gy + gh - 6, '#a3b0b6', 11); jLabel(x, '180 mm', gx + gw - 58, gy + gh - 6, '#a3b0b6', 11);
}
['j1-tx', 'j1-rx'].forEach((id) => input(id).addEventListener('input', drawJ1));
$('j1-strike').addEventListener('click', () => { jStrikeAt = performance.now(); drawJ1(); });
$('j1-match').addEventListener('click', () => { input('j1-rx').value = input('j1-tx').value; jStrikeAt = performance.now(); drawJ1(); });

/* Step 2: LC tank + RC */
const J2_STATIONS = [{ f: 90.1, name: '90.1' }, { f: 94.5, name: '94.5 wanted' }, { f: 96.5, name: '96.5 neighbour' }, { f: 102.7, name: '102.7' }];
function drawJ2() {
  const tune = Number(input('j2-tune').value), q = Number(input('j2-q').value), lNh = Number(input('j2-l').value);
  const rK = Number(input('j2-r').value), cNf = Number(input('j2-c').value);
  const cPf = capacitanceForResonanceF(lNh * 1e-9, tune * 1e6) * 1e12;
  const bwKhz = resonatorBandwidthHz(tune * 1e6, q) / 1000;
  const fc = rcCutoffHz(rK * 1e3, cNf * 1e-9);
  const levels = J2_STATIONS.map((s) => ({ ...s, resp: resonatorResponse(s.f * 1e6, tune * 1e6, q) }));
  const best = levels.reduce((a, b) => (b.resp > a.resp ? b : a));
  const neighbour = levels[2], wanted = levels[1];
  const rejDb = -20 * Math.log10(Math.max(1e-4, neighbour.resp / Math.max(1e-4, wanted.resp)));
  $('j2-tune-read').textContent = `${tune.toFixed(1)} MHz`;
  $('j2-q-read').textContent = String(q);
  $('j2-l-read').textContent = `${lNh} nH`;
  $('j2-r-read').textContent = `${rK} kΩ`;
  $('j2-c-read').textContent = `${cNf} nF`;
  $('j2-out').innerHTML =
    `tank f₀ = 1/(2π√LC) = <b>${tune.toFixed(1)} MHz</b> with L ${lNh} nH + C ${cPf.toFixed(1)} pF · Q ${q} → bandwidth f₀/Q = ${bwKhz.toFixed(0)} kHz<br>` +
    `strongest station ${best.name} at ${(best.resp * 100).toFixed(0)}% level · 96.5 neighbour rejection vs 94.5: ${rejDb.toFixed(1)} dB<br>` +
    `RC fc = 1/(2πRC) = <b>${fc >= 1000 ? (fc / 1000).toFixed(2) + ' kHz' : fc.toFixed(0) + ' Hz'}</b> · hiss at 8 kHz passes at ${(rcLowpassResponse(8000, fc) * 100).toFixed(0)}%`;
  const { c, x } = jCtx('j2-canvas'), W = c.width, H = c.height, t = jPhase;
  jBg(x, W, H); jLabel(x, 'FM band: what the tank lets through', 36, 36);
  const gx = 56, gy = 60, gw = W - 112, gh = 200, f2x = (f: number) => gx + ((f - 88) / 20) * gw;
  x.strokeStyle = 'rgba(132,146,154,.4)'; x.strokeRect(gx, gy, gw, gh);
  // tank curve filled
  x.beginPath();
  for (let i = 0; i <= 160; i++) { const f = 88 + (i / 160) * 20, r = resonatorResponse(f * 1e6, tune * 1e6, q);
    const px = f2x(f), py = gy + gh - 18 - r * (gh - 52); i ? x.lineTo(px, py) : x.moveTo(px, py); }
  x.strokeStyle = '#a896ff'; x.lineWidth = 3; x.stroke();
  x.lineTo(f2x(108), gy + gh - 18); x.lineTo(f2x(88), gy + gh - 18); x.closePath();
  x.fillStyle = 'rgba(168,150,255,.16)'; x.fill();
  for (const s of levels) {
    const px = f2x(s.f), hgt = 34 + s.resp * 118;
    x.fillStyle = s === best ? '#2de0c4' : 'rgba(255,194,77,.85)';
    x.fillRect(px - 3, gy + gh - 18 - hgt, 6, hgt);
    jLabel(x, s.name, s === best ? px - 86 : px - 30, gy + gh - 26 - hgt, s === best ? '#2de0c4' : '#ffc24d', 11);
    jLabel(x, `${(s.resp * 100).toFixed(0)}%`, px - 14, gy + gh + 2, '#a3b0b6', 11);
  }
  x.strokeStyle = '#ff8a70'; x.setLineDash([5, 5]); x.beginPath();
  x.moveTo(f2x(tune), gy + 8); x.lineTo(f2x(tune), gy + gh - 18); x.stroke(); x.setLineDash([]);
  jLabel(x, `tuned ${tune.toFixed(1)}`, Math.min(W - 150, f2x(tune) + 12), gy + 22, '#ff8a70', 12);
  // oscilloscope: tone + hiss through RC
  const sy = 310, sh = 96;
  jLabel(x, `800 Hz tone with 8 kHz hiss, through the RC low-pass (fc ${fc >= 1000 ? (fc / 1000).toFixed(2) + ' kHz' : fc.toFixed(0) + ' Hz'})`, 36, sy - 14);
  x.strokeStyle = 'rgba(132,146,154,.4)'; x.strokeRect(gx, sy, gw, sh);
  const aTone = rcLowpassResponse(800, fc), aHiss = rcLowpassResponse(8000, fc);
  const trace = (filtered: boolean, col: string) => {
    x.strokeStyle = col; x.lineWidth = 2.4; x.beginPath();
    for (let i = 0; i <= 240; i++) { const u = i / 240;
      const tone = Math.sin(u * Math.PI * 2 * 3 + t * 3) * (filtered ? aTone : 1);
      const hiss = Math.sin(u * Math.PI * 2 * 30 + t * 9) * 0.45 * (filtered ? aHiss : 1);
      const px = gx + u * gw, py = sy + sh / 2 - (tone + hiss) * sh * 0.34;
      i ? x.lineTo(px, py) : x.moveTo(px, py); }
    x.stroke();
  };
  trace(false, 'rgba(255,138,112,.55)'); trace(true, '#2de0c4');
  jLabel(x, 'in', gx + 10, sy + 20, '#ff8a70', 12); jLabel(x, 'out (filtered)', gx + 44, sy + 20, '#2de0c4', 12);
}
['j2-tune', 'j2-q', 'j2-l', 'j2-r', 'j2-c'].forEach((id) => input(id).addEventListener('input', drawJ2));

/* Step 3: antenna resonator */
function drawAntennaEl(x: CanvasRenderingContext2D, kind: AntennaKind, cx: number, cy: number, scale: number, match: number, t: number, flip = false) {
  x.save(); x.translate(cx, cy); x.scale(flip ? -scale : scale, scale);
  const col = match > 0.7 ? '#2de0c4' : match > 0.35 ? '#ffc24d' : '#ff8a70';
  x.strokeStyle = col; x.fillStyle = col; x.lineWidth = 4; x.lineCap = 'round';
  const dots = (x0: number, y0: number, x1: number, y1: number) => {
    for (let i = 0; i <= 10; i++) { const u = i / 10, a = standingWaveCurrent(u, 0.5) * match;
      x.globalAlpha = 0.25 + 0.75 * a; x.beginPath();
      x.arc(x0 + (x1 - x0) * u, y0 + (y1 - y0) * u, 2 + 4 * a * (0.7 + 0.3 * Math.sin(t * 6 - u * 9)), 0, Math.PI * 2); x.fill(); }
    x.globalAlpha = 1;
  };
  if (kind === 'patch') {
    x.fillStyle = 'rgba(255,194,77,.35)'; x.fillRect(-46, -46, 92, 92); x.strokeRect(-46, -46, 92, 92);
    x.beginPath(); x.moveTo(-76, 0); x.lineTo(-46, 0); x.stroke(); dots(-46, 0, 46, 0);
  } else if (kind === 'ifa') {
    x.fillStyle = 'rgba(20,83,45,.85)'; x.fillRect(-62, -56, 124, 112);
    x.strokeStyle = 'rgba(45,224,196,.5)'; x.lineWidth = 1.5; x.strokeRect(-62, -56, 124, 112);
    x.strokeStyle = match > 0.7 ? '#ffc24d' : '#ff8a70'; x.lineWidth = 5;
    x.beginPath(); x.moveTo(-42, 36); x.lineTo(-42, -36); x.lineTo(46, -36); x.moveTo(-18, 36); x.lineTo(-18, -36); x.stroke();
    dots(-42, -36, 46, -36);
  } else {
    x.beginPath(); x.moveTo(0, kind === 'dipole' ? -68 : -68); x.lineTo(0, kind === 'dipole' ? 68 : 40); x.stroke();
    x.beginPath(); x.moveTo(-36, 0); x.lineTo(0, 0); x.stroke();
    if (kind === 'monopole') { x.beginPath(); x.moveTo(-40, 42); x.lineTo(40, 42); x.stroke(); }
    dots(0, -68, 0, kind === 'dipole' ? 68 : 40);
  }
  x.restore();
}
function drawJ3() {
  journey.carrierMHz = Number(jSel('j3-freq')); journey.kind = jSel('j3-kind') as AntennaKind;
  journey.txPct = Number(input('j3-tx').value); journey.rxPct = Number(input('j3-rx').value);
  const f = journey.carrierMHz, lam = wavelengthMm(f), resMm = resonantLengthMm(journey.kind, f);
  const txMm = resMm * journey.txPct / 100, rxMm = resMm * journey.rxPct / 100;
  const q = 100 / Math.max(2, ANTENNAS[journey.kind].bandwidthPct);
  const txMatch = resonanceResponse((f - resonantFreqMHz(journey.kind, txMm)) / resonantFreqMHz(journey.kind, txMm), q);
  const rxMatch = resonanceResponse((f - resonantFreqMHz(journey.kind, rxMm)) / resonantFreqMHz(journey.kind, rxMm), q);
  const lossDb = -20 * Math.log10(Math.max(1e-4, txMatch * rxMatch));
  $('j3-tx-read').textContent = `${journey.txPct}% · ${txMm.toFixed(1)} mm`;
  $('j3-rx-read').textContent = `${journey.rxPct}% · ${rxMm.toFixed(1)} mm`;
  $('j3-out').innerHTML =
    `λ = c/f = <b>${lam.toFixed(1)} mm</b> at ${fmtFreq(f)} · λ/4 = ${(lam / 4).toFixed(1)} mm · λ/2 = ${(lam / 2).toFixed(1)} mm (free space)<br>` +
    `${ANTENNAS[journey.kind].label} resonant ≈ ${resMm.toFixed(1)} mm${ANTENNAS[journey.kind].substrateBound ? ' on FR4 (substrate slows the wave)' : ' (0.95 end-effect)'} · match TX ${(txMatch * 100).toFixed(0)}% RX ${(rxMatch * 100).toFixed(0)}%<br>` +
    `received level ${lossDb < 1 ? 'full — both resonators agree with the carrier' : `down ${lossDb.toFixed(1)} dB — detuned length collapses the link`}`;
  const { c, x } = jCtx('j3-canvas'), W = c.width, H = c.height, t = jPhase;
  jBg(x, W, H); jLabel(x, `${ANTENNAS[journey.kind].label}: current is largest at the feed and zero at the tip`, 36, 38);
  drawAntennaEl(x, journey.kind, 190, 200, 1.25, txMatch, t);
  drawAntennaEl(x, journey.kind, 720, 200, 1.25, rxMatch, t, true);
  jLabel(x, `TX ${txMm.toFixed(1)} mm`, 140, 330, '#e6ecee', 13);
  jLabel(x, `RX ${rxMm.toFixed(1)} mm`, 668, 330, '#e6ecee', 13);
  for (let i = 0; i < 6; i++) { const u = (t * 0.65 + i / 6) % 1;
    x.strokeStyle = `rgba(45,224,196,${0.85 * (1 - u) * txMatch})`; x.lineWidth = 3;
    x.beginPath(); x.arc(268, 200, 18 + u * 330, -0.8, 0.8); x.stroke(); }
  // received level bar
  const level = txMatch * rxMatch, bx = 190, bw = 580, by = 366;
  jLabel(x, 'received level', bx, by - 10, '#a3b0b6', 12);
  x.strokeStyle = 'rgba(132,146,154,.45)'; x.strokeRect(bx, by, bw, 20);
  const grad = x.createLinearGradient(bx, 0, bx + bw, 0); grad.addColorStop(0, '#ff8a70'); grad.addColorStop(0.55, '#ffc24d'); grad.addColorStop(1, '#2de0c4');
  x.fillStyle = grad; x.fillRect(bx + 2, by + 2, (bw - 4) * level, 16);
  jLabel(x, `${(level * 100).toFixed(0)}%  (−${lossDb.toFixed(1)} dB)`, bx + bw + 14, by + 16, '#e6ecee', 13);
  jState();
}
['j3-tx', 'j3-rx'].forEach((id) => input(id).addEventListener('input', drawJ3));
['j3-freq', 'j3-kind'].forEach((id) => (document.getElementById(id) as HTMLSelectElement).addEventListener('change', () => {
  (document.getElementById('j4-freq') as HTMLSelectElement).value = jSel('j3-freq'); drawJ3();
}));
$('j3-retune').addEventListener('click', () => { input('j3-tx').value = '100'; input('j3-rx').value = '100'; drawJ3(); });

/* Step 4: TX/RX chains */
function drawJ4() {
  journey.message = (input('j4-msg').value || 'HELLO').toUpperCase().slice(0, 12);
  journey.carrierMHz = Number(jSel('j4-freq'));
  const dist = Number(input('j4-dist').value), noise = Number(input('j4-noise').value);
  const resMm = resonantLengthMm(journey.kind, journey.carrierMHz);
  const sim = unifiedLink(journey.message, {
    txKind: journey.kind, rxKind: journey.kind,
    txLengthMm: resMm * journey.txPct / 100, rxLengthMm: resMm * journey.rxPct / 100,
    freqMHz: journey.carrierMHz, modulation: journey.mod, distanceM: dist, noiseDb: noise,
  });
  $('j4-dist-read').textContent = `${dist} m`;
  $('j4-noise-read').textContent = `+${noise} dB`;
  $('j4-out').innerHTML =
    `${MODULATION_INFO[journey.mod].label} · ${MODULATION_INFO[journey.mod].bitsPerSymbol} bits/symbol · FSPL ${sim.pathLossDb.toFixed(1)} dB at ${dist} m / ${fmtFreq(journey.carrierMHz)}<br>` +
    `RX ${sim.rxPowerDbm.toFixed(1)} dBm · SNR ${sim.snrDb.toFixed(1)} dB · BER ${sim.ber.toExponential(1)} · antenna detune loss ${sim.resonanceLossDb.toFixed(1)} dB<br>` +
    `recovered “${sim.recoveredText}” · ${sim.bitErrors} bit errors`;
  const { c, x } = jCtx('j4-canvas'), W = c.width, t = jPhase;
  jBg(x, W, c.height);
  const blocks = ['Bits', 'Modulate', 'Upconvert', 'TX antenna', 'Channel', 'RX antenna', 'Filter', 'Demodulate', 'Bits'];
  const bw2 = (W - 72) / blocks.length;
  blocks.forEach((b, i) => {
    const bx = 36 + i * bw2;
    x.fillStyle = i === 4 ? 'rgba(255,194,77,.16)' : 'rgba(168,150,255,.14)';
    x.strokeStyle = i === 4 ? 'rgba(255,194,77,.7)' : 'rgba(168,150,255,.6)';
    x.beginPath(); x.roundRect(bx + 3, 26, bw2 - 6, 44, 10); x.fill(); x.stroke();
    x.fillStyle = '#e6ecee'; x.font = '500 11px "IBM Plex Sans Variable", sans-serif';
    x.fillText(b, bx + bw2 / 2 - x.measureText(b).width / 2, 53);
    if (i < blocks.length - 1) { x.fillStyle = '#2de0c4'; x.fillText('›', bx + bw2 - 4, 54); }
  });
  const bits = textToBits(journey.message).slice(0, 24);
  const rxBits = textToBits(sim.recoveredText).slice(0, 24);
  const gx = 56, gw = W - 112, symW = gw / bits.length;
  const row = (y: number, h: number, label: string, draw: (u: number, px: number) => number, col: string) => {
    jLabel(x, label, gx, y - 8, '#a3b0b6', 12);
    x.strokeStyle = 'rgba(132,146,154,.35)'; x.strokeRect(gx, y, gw, h);
    x.strokeStyle = col; x.lineWidth = 2.4; x.beginPath();
    for (let i = 0; i <= 480; i++) { const u = i / 480, px = gx + u * gw, py = y + h / 2 - draw(u, px) * h * 0.4;
      i ? x.lineTo(px, py) : x.moveTo(px, py); }
    x.stroke();
  };
  row(112, 56, `bits of “${journey.message}”`, (u) => bits[Math.min(bits.length - 1, Math.floor(u * bits.length))] ? 0.85 : -0.85, '#a896ff');
  const modWave = (u: number) => {
    const si = Math.min(bits.length - 1, Math.floor(u * bits.length)), bit = bits[si];
    const ph = u * bits.length * Math.PI * 2 * 2 + t * 4;
    if (journey.mod === 'ask') return bit ? Math.sin(ph) : 0.05 * Math.sin(ph);
    if (journey.mod === 'fsk') return Math.sin(ph * (bit ? 1.7 : 0.65));
    if (journey.mod === 'bpsk') return Math.sin(ph + (bit ? 0 : Math.PI));
    const pair = (bits[si - (si % 2)] << 1) | (bits[si - (si % 2) + 1] ?? 0);
    return Math.sin(ph + pair * Math.PI / 2) * 0.9;
  };
  row(206, 76, `${MODULATION_INFO[journey.mod].label} on carrier ${fmtFreq(journey.carrierMHz)} (teaching waveform, carrier slowed)`,
    (u) => modWave(u), '#2de0c4');
  const noiseAmp = Math.min(0.9, Math.pow(10, -sim.snrDb / 20) * 1.6);
  row(318, 66, `received — path loss + noise (SNR ${sim.snrDb.toFixed(1)} dB)`,
    (u) => modWave(u) * 0.72 + Math.sin(u * 913 + Math.sin(u * 271) * 7) * noiseAmp * 0.55, '#ffc24d');
  jLabel(x, `recovered bits → “${sim.recoveredText}” (${sim.bitErrors} errors)`, gx, 408, '#a3b0b6', 12);
  rxBits.forEach((b, i) => {
    const bad = b !== bits[i];
    x.fillStyle = bad ? 'rgba(255,138,112,.9)' : 'rgba(45,224,196,.85)';
    x.beginPath(); x.roundRect(gx + i * symW + 2, 418, symW - 4, 26, 6); x.fill();
    x.fillStyle = '#04120c'; x.font = '500 13px "IBM Plex Sans Variable", sans-serif';
    x.fillText(String(b), gx + i * symW + symW / 2 - 4, 436);
  });
  jState();
}
document.querySelectorAll('.j4-mod').forEach((b) => b.addEventListener('click', () => {
  journey.mod = (b as HTMLElement).dataset.mod as ModulationId;
  document.querySelectorAll('.j4-mod').forEach((o) => o.setAttribute('aria-pressed', String(o === b)));
  drawJ4();
}));
['j4-msg', 'j4-dist', 'j4-noise'].forEach((id) => input(id).addEventListener('input', drawJ4));
(document.getElementById('j4-freq') as HTMLSelectElement).addEventListener('change', () => {
  (document.getElementById('j3-freq') as HTMLSelectElement).value = jSel('j4-freq'); drawJ4();
});

/* Step 5: SNR + filtering */
function drawJ5() {
  const sig = Number(input('j5-sig').value), bwMHz = Number(input('j5-bw').value), gain = Number(input('j5-gain').value);
  const lnaFirst = jSel('j5-lna') === 'first';
  const nf = cascadeNoiseFigureDb(lnaFirst
    ? [{ gainDb: 20, nfDb: 1.5 }, { gainDb: -6, nfDb: 6 }, { gainDb: 10, nfDb: 8 }]
    : [{ gainDb: -6, nfDb: 6 }, { gainDb: 20, nfDb: 1.5 }, { gainDb: 10, nfDb: 8 }]);
  const nfAlt = cascadeNoiseFigureDb(lnaFirst
    ? [{ gainDb: -6, nfDb: 6 }, { gainDb: 20, nfDb: 1.5 }, { gainDb: 10, nfDb: 8 }]
    : [{ gainDb: 20, nfDb: 1.5 }, { gainDb: -6, nfDb: 6 }, { gainDb: 10, nfDb: 8 }]);
  const sigBwMHz = 20;
  const captured = Math.min(1, bwMHz / sigBwMHz);
  const distortionDb = bwMHz < sigBwMHz ? 10 * Math.log10(captured) - (sigBwMHz - bwMHz) * 0.55 : 0;
  const effSig = sig + gain + distortionDb;
  const noise = receiverNoiseDbm(bwMHz * 1e6, nf);
  const interfRaw = -88 - (input('j5-shield').checked ? 8 : 0) - (input('j5-diff').checked ? 10 : 0);
  // Interferer sits +31 MHz away: a filter narrower than 62 MHz rejects it (skirt model).
  const interfRejection = bwMHz >= 62 ? 0 : Math.min(32, 14 + (62 - bwMHz) * 0.45);
  const interfDbm = interfRaw - interfRejection;
  const totalNoise = 10 * Math.log10(Math.pow(10, noise / 10) + Math.pow(10, interfDbm / 10));
  const snr = snrDb(effSig, totalNoise);
  const ber = modulationBer('qpsk', snr);
  const rng = seededRng(99);
  const msgBits = textToBits(journey.message);
  const rxBits = msgBits.map((b) => (rng() < Math.min(0.45, ber) ? b ^ 1 : b));
  const recovered = bitsToText(rxBits), errors = rxBits.filter((b, i) => b !== msgBits[i]).length;
  $('j5-sig-read').textContent = `${sig} dBm`;
  $('j5-bw-read').textContent = `${bwMHz} MHz`;
  $('j5-gain-read').textContent = `${gain} dBi`;
  const verdict = snr > 14 ? 'clear — the whisper stands well above the room noise'
    : snr > 6 ? 'workable — understandable, but the room is competing'
    : 'breaking — the noise is swallowing the whisper';
  $('j5-out').innerHTML =
    `<b>Verdict: ${verdict}.</b> SNR ${snr.toFixed(1)} dB, recovered “${recovered}” with ${errors} bit errors.<br>` +
    `thermal floor kTB = −174 + 10·log₁₀(${(bwMHz * 1e6).toExponential(1)} Hz) = ${thermalNoiseDbm(bwMHz * 1e6).toFixed(1)} dBm · + NF ${nf.toFixed(1)} dB (${lnaFirst ? 'LNA first' : 'cable first'}; other order ${nfAlt.toFixed(1)} dB — Friis) → noise ${noise.toFixed(1)} dBm<br>` +
    `interferer ${interfRaw} dBm, admitted ${interfDbm.toFixed(0)} dBm after filter rejection ${interfRejection.toFixed(0)} dB + defences · signal ${effSig.toFixed(1)} dBm${bwMHz < sigBwMHz ? ` (filter slices the 20 MHz signal: ${distortionDb.toFixed(1)} dB distortion)` : ''}<br>` +
    `<b>SNR = ${effSig.toFixed(1)} − ${totalNoise.toFixed(1)} = ${snr.toFixed(1)} dB</b> · QPSK BER ${ber.toExponential(1)} · recovered “${recovered}” · ${errors} bit errors`;
  const { c, x } = jCtx('j5-canvas'), W = c.width, t = jPhase;
  jBg(x, W, c.height); jLabel(x, 'The room: whisper in teal, hiss in amber, shouting neighbour in coral', 36, 38);
  const gx = 56, gy = 64, gw = W - 112, gh = 240, span = 90;
  const f2x = (mhzOff: number) => gx + ((mhzOff + span / 2) / span) * gw;
  const db2y = (dbm: number) => gy + gh - ((dbm + 125) / 65) * gh;
  x.strokeStyle = 'rgba(132,146,154,.4)'; x.strokeRect(gx, gy, gw, gh);
  // rejected region shading outside filter
  x.fillStyle = 'rgba(255,138,112,.10)';
  x.fillRect(gx, gy, f2x(-bwMHz / 2) - gx, gh); x.fillRect(f2x(bwMHz / 2), gy, gx + gw - f2x(bwMHz / 2), gh);
  x.fillStyle = 'rgba(45,224,196,.10)'; x.fillRect(f2x(-bwMHz / 2), gy, f2x(bwMHz / 2) - f2x(-bwMHz / 2), gh);
  // noise floor (per-bin teaching level) + jitter
  x.strokeStyle = '#ffc24d'; x.lineWidth = 2.2; x.beginPath();
  for (let i = 0; i <= 180; i++) { const off = -span / 2 + (i / 180) * span;
    const lvl = noise - 13 + Math.sin(i * 12.9898) * 2.2 + Math.sin(t * 3 + i) * 0.7;
    const px = f2x(off), py = db2y(lvl); i ? x.lineTo(px, py) : x.moveTo(px, py); }
  x.stroke();
  jLabel(x, `room hiss you let in ${noise.toFixed(0)} dBm`, gx + 12, db2y(noise - 13) - 10, '#ffc24d', 12);
  // signal hump 20 MHz
  x.beginPath();
  for (let i = 0; i <= 120; i++) { const off = -sigBwMHz / 2 + (i / 120) * sigBwMHz;
    const shape = Math.cos((off / sigBwMHz) * Math.PI) ** 2;
    const lvl = (sig + gain) - 6 + shape * 14;
    const px = f2x(off), py = db2y(lvl); i ? x.lineTo(px, py) : x.moveTo(px, py); }
  x.strokeStyle = '#2de0c4'; x.lineWidth = 3; x.stroke();
  x.lineTo(f2x(sigBwMHz / 2), gy + gh); x.lineTo(f2x(-sigBwMHz / 2), gy + gh); x.closePath();
  x.fillStyle = 'rgba(45,224,196,.18)'; x.fill();
  jLabel(x, `the whisper — your signal, 20 MHz wide · ${effSig.toFixed(0)} dBm`, f2x(0) - 150, db2y(sig + gain + 10), '#2de0c4', 12);
  // interferer spike
  const ix = f2x(31);
  x.strokeStyle = '#ff8a70'; x.lineWidth = 4; x.beginPath();
  x.moveTo(ix, gy + gh); x.lineTo(ix, db2y(interfDbm + 16)); x.stroke();
  jLabel(x, `shouting neighbour ${interfRaw}${interfRejection > 1 ? ' (mostly shut out)' : ''}`, ix - 92, db2y(interfDbm + 16) - 8, '#ff8a70', 12);
  // filter window edges
  x.strokeStyle = '#a896ff'; x.lineWidth = 3; x.setLineDash([7, 5]);
  [-bwMHz / 2, bwMHz / 2].forEach((off) => { x.beginPath(); x.moveTo(f2x(off), gy); x.lineTo(f2x(off), gy + gh); x.stroke(); });
  x.setLineDash([]);
  jLabel(x, `you listen to this slice: ${bwMHz} MHz`, f2x(-bwMHz / 2) + 8, gy + 44, '#a896ff', 12);
  jLabel(x, 'noise you refuse', gx + 12, gy + 22, '#ff8a70', 12);
  jLabel(x, '−45 MHz', gx, gy + gh + 20, '#a3b0b6', 11); jLabel(x, 'carrier', f2x(0) - 24, gy + gh + 20, '#a3b0b6', 11);
  jLabel(x, '+45 MHz', gx + gw - 58, gy + gh + 20, '#a3b0b6', 11);
  // SNR meter
  const my = 352, mw = gw;
  jLabel(x, `How clearly can we hear it? SNR ${snr.toFixed(1)} dB ${snr > 14 ? '(clear)' : snr > 6 ? '(workable)' : '(breaking)'} · errors (BER) ${ber.toExponential(1)} · heard: “${recovered}”`, gx, my - 12, '#e6ecee', 13);
  x.strokeStyle = 'rgba(132,146,154,.45)'; x.strokeRect(gx, my, mw, 24);
  const frac = Math.min(1, Math.max(0, (snr + 5) / 40));
  const grad = x.createLinearGradient(gx, 0, gx + mw, 0);
  grad.addColorStop(0, '#ff8a70'); grad.addColorStop(0.45, '#ffc24d'); grad.addColorStop(1, '#2de0c4');
  x.fillStyle = grad; x.fillRect(gx + 2, my + 2, (mw - 4) * frac, 20);
  jLabel(x, 'last trick — matched filter: the receiver knows the expected shape, so signal adds up and hiss averages down', gx, my + 52, '#a3b0b6', 12);
}
['j5-sig', 'j5-bw', 'j5-gain', 'j5-shield', 'j5-diff'].forEach((id) => input(id).addEventListener('input', drawJ5));
(document.getElementById('j5-lna') as HTMLSelectElement).addEventListener('change', drawJ5);

/* Step 6: QAM + FDM */
let j6Channel = 'b';
function drawJ6() {
  journey.snrDb = Number(input('j6-snr').value);
  const spacing = Number(input('j6-spacing').value);
  const m = qamMetrics(journey.qamOrder, journey.snrDb);
  const channels: FdmChannel[] = [
    { id: 'a', label: 'A', centerMHz: 2437 - spacing, bandwidthMHz: 20, active: true },
    { id: 'b', label: 'B', centerMHz: 2437, bandwidthMHz: 20, active: true },
    { id: 'c', label: 'C', centerMHz: 2437 + spacing, bandwidthMHz: 20, active: true },
  ];
  const fdm = fdmModel(channels, j6Channel);
  const guard = spacing - 20;
  $('j6-snr-read').textContent = `${journey.snrDb} dB`;
  $('j6-spacing-read').textContent = `${spacing} MHz`;
  $('j6-out').innerHTML =
    `${journey.qamOrder === 4 ? 'QPSK' : journey.qamOrder + '-QAM'} · ${m.bitsPerSymbol} bits/symbol · EVM ${m.evmPct.toFixed(1)}% · BER ${m.ber.toExponential(1)} · needs ≈${m.requiredSnrDb} dB — ${m.verdict}<br>` +
    `FDM RX tuned to ${j6Channel.toUpperCase()} · spacing ${spacing} MHz · guard band ${guard} MHz · isolation ${fdm.isolationDb.toFixed(0)} dB · ${fdm.verdict}`;
  const { c, x } = jCtx('j6-canvas'), W = c.width, t = jPhase;
  jBg(x, W, c.height);
  // constellation left
  const cx = 238, cy = 238, R = 168;
  jLabel(x, `Constellation at SNR ${journey.snrDb} dB`, 56, 40);
  x.strokeStyle = 'rgba(168,150,255,.5)'; x.strokeRect(cx - R, cy - R, R * 2, R * 2);
  x.strokeStyle = 'rgba(132,146,154,.3)'; x.beginPath();
  x.moveTo(cx - R, cy); x.lineTo(cx + R, cy); x.moveTo(cx, cy - R); x.lineTo(cx, cy + R); x.stroke();
  const pts = qamPoints(journey.qamOrder), rng = seededRng(1234);
  const sigma = Math.pow(10, -journey.snrDb / 20) * 0.62;
  for (const p of pts) {
    x.fillStyle = 'rgba(132,146,154,.4)'; x.beginPath();
    x.arc(cx + p.i * R * 0.86, cy - p.q * R * 0.86, 2.2, 0, Math.PI * 2); x.fill();
    for (let k = 0; k < 14; k++) {
      const gi = (rng() + rng() + rng() - 1.5) / 1.5 * sigma, gq = (rng() + rng() + rng() - 1.5) / 1.5 * sigma;
      x.fillStyle = m.ber > 1e-3 ? 'rgba(255,138,112,.75)' : 'rgba(255,194,77,.8)';
      x.beginPath(); x.arc(cx + (p.i + gi) * R * 0.86, cy - (p.q + gq) * R * 0.86, 2.4, 0, Math.PI * 2); x.fill();
    }
  }
  jLabel(x, `EVM ${m.evmPct.toFixed(1)}% · BER ${m.ber.toExponential(1)}`, 56, 442, '#a3b0b6', 12);
  // FDM spectrum right
  const gx = 500, gy = 74, gw = 404, gh = 270;
  jLabel(x, 'Three channels sharing the air', gx, 40);
  x.strokeStyle = 'rgba(132,146,154,.4)'; x.strokeRect(gx, gy, gw, gh);
  const f2x = (mhz: number) => gx + ((mhz - 2387) / 100) * gw;
  const cols: Record<string, string> = { a: '#63b7ff', b: '#2de0c4', c: '#ff8a70' };
  for (const ch of channels) {
    x.beginPath();
    for (let i = 0; i <= 80; i++) { const off = -14 + (i / 80) * 28;
      const shape = Math.exp(-(off * off) / (2 * 6.2 * 6.2));
      const px = f2x(ch.centerMHz + off), py = gy + gh - 24 - shape * (gh - 80);
      i ? x.lineTo(px, py) : x.moveTo(px, py); }
    x.strokeStyle = cols[ch.id]; x.lineWidth = ch.id === j6Channel ? 3.4 : 2.2; x.stroke();
    x.lineTo(f2x(ch.centerMHz + 14), gy + gh - 24); x.lineTo(f2x(ch.centerMHz - 14), gy + gh - 24); x.closePath();
    x.fillStyle = cols[ch.id] + '2e'; x.fill();
    jLabel(x, `${ch.label} ${ch.centerMHz}`, f2x(ch.centerMHz) - 30, gy + 26, cols[ch.id], 12);
  }
  const sel = channels.find((ch) => ch.id === j6Channel)!;
  x.strokeStyle = '#ffc24d'; x.lineWidth = 2.6; x.setLineDash([7, 5]);
  x.strokeRect(f2x(sel.centerMHz - 10), gy + 40, f2x(sel.centerMHz + 10) - f2x(sel.centerMHz - 10), gh - 64);
  x.setLineDash([]);
  jLabel(x, `RX filter → ${sel.label}`, f2x(sel.centerMHz) - 42, gy + gh - 2, '#ffc24d', 12);
  jLabel(x, guard >= 0 ? `guard band ${guard} MHz — clean selection` : `overlap ${-guard} MHz — channels collide`,
    gx, gy + gh + 34, guard >= 0 ? '#2de0c4' : '#ff8a70', 13);
  jLabel(x, `isolation ${fdm.isolationDb.toFixed(0)} dB · leakage ${fdm.leakageDb.toFixed(1)} dB`, gx, gy + gh + 58, '#a3b0b6', 12);
  void t;
}
document.querySelectorAll('.j6-order').forEach((b) => b.addEventListener('click', () => {
  journey.qamOrder = Number((b as HTMLElement).dataset.order) as QamOrder;
  document.querySelectorAll('.j6-order').forEach((o) => o.setAttribute('aria-pressed', String(o === b)));
  drawJ6();
}));
document.querySelectorAll('.j6-rx').forEach((b) => b.addEventListener('click', () => {
  j6Channel = (b as HTMLElement).dataset.ch!;
  document.querySelectorAll('.j6-rx').forEach((o) => o.setAttribute('aria-pressed', String(o === b)));
  drawJ6();
}));
['j6-snr', 'j6-spacing'].forEach((id) => input(id).addEventListener('input', drawJ6));

/* Step 7: advanced antennas */
function drawJ7() {
  const mode = jSel('j7-mode') as 'array' | 'mimo' | 'circular' | 'yagi' | 'patch-array' | 'metamaterial';
  const n = Number(input('j7-n').value), phase = Number(input('j7-phase').value);
  const steer = arraySteerDeg(phase, 0.5);
  const gain = advancedGainDb(mode);
  $('j7-n-read').textContent = String(n);
  $('j7-phase-read').textContent = `${phase}°`;
  const modeNote: Record<string, string> = {
    array: 'phase delays steer the beam electronically — Wi-Fi/5G beamforming',
    mimo: 'independent streams, not one beam — throughput multiplies when the channel decorrelates',
    circular: 'E-field rotates — banking/rotating receiver keeps the link (drone FPV, GPS); 3 dB vs linear',
    yagi: 'unwired directors/reflector re-radiate in phase forward — TV antennas, long-range telemetry',
    'patch-array': 'many λ/2 patches on one board — 5 GHz routers, radar, satellite terminals',
    metamaterial: 'sub-wavelength resonant cells bend/steer waves — research concept, not a shipping router part',
  };
  $('j7-out').innerHTML =
    `${mode === 'metamaterial' ? 'metamaterial surface (concept)' : mode} · ${n} elements · Δφ ${phase}° · ` +
    (steer === null ? 'main beam beyond endfire — no physical beam at this phase/spacing' : `main beam at ${steer.toFixed(0)}° from broadside`) +
    `<br>simplified gain +${gain.toFixed(1)} dB (teaching value) · ${modeNote[mode]}`;
  const { c, x } = jCtx('j7-canvas'), W = c.width, t = jPhase;
  jBg(x, W, c.height);
  jLabel(x, mode === 'metamaterial' ? 'Metamaterial surface, a research concept' : 'Array pattern: drag the phase step to steer', 36, 38);
  const ox = W / 2, oy = 372, R = 272;
  // pattern: array factor polar (upper half)
  x.beginPath();
  for (let i = 0; i <= 180; i++) {
    const theta = (-90 + i) * Math.PI / 180;
    const psi = 2 * Math.PI * 0.5 * Math.sin(theta) + phase * Math.PI / 180;
    const s = Math.sin(psi / 2), af = Math.abs(s) < 1e-9 ? 1 : Math.abs(Math.sin(n * psi / 2) / (n * s));
    const r = Math.min(1, af) * R;
    const px = ox + Math.sin(theta) * r, py = oy - Math.cos(theta) * r;
    i ? x.lineTo(px, py) : x.moveTo(px, py);
  }
  x.strokeStyle = '#a896ff'; x.lineWidth = 3; x.stroke();
  x.lineTo(ox, oy); x.closePath(); x.fillStyle = 'rgba(168,150,255,.16)'; x.fill();
  if (steer !== null) {
    const a = steer * Math.PI / 180;
    x.strokeStyle = 'rgba(45,224,196,.9)'; x.lineWidth = 3; x.setLineDash([8, 6]);
    x.beginPath(); x.moveTo(ox, oy); x.lineTo(ox + Math.sin(a) * (R + 26), oy - Math.cos(a) * (R + 26)); x.stroke(); x.setLineDash([]);
    jLabel(x, `beam ${steer.toFixed(0)}°`, ox + Math.sin(a) * (R + 34) - 34, oy - Math.cos(a) * (R + 30), '#2de0c4', 13);
  }
  if (mode === 'mimo') {
    [-0.5, 0.5].forEach((off, k) => {
      x.strokeStyle = k ? '#ff8a70' : '#63b7ff'; x.lineWidth = 3;
      x.beginPath(); x.moveTo(ox + off * 220, oy);
      x.quadraticCurveTo(ox + off * 320, oy - 180, ox + off * 420, oy - 300); x.stroke();
      jLabel(x, `stream ${k + 1}`, ox + off * 420 - 36, oy - 316, k ? '#ff8a70' : '#63b7ff', 12);
    });
  }
  if (mode === 'circular') {
    x.strokeStyle = '#ff8a70'; x.lineWidth = 3; x.beginPath();
    for (let i = 0; i <= 90; i++) { const u = i / 90;
      const px = ox + Math.sin(u * 16 - t * 6) * 52, py = oy - u * 300;
      i ? x.lineTo(px, py) : x.moveTo(px, py); }
    x.stroke(); jLabel(x, 'rotating E-field helix', ox + 66, oy - 280, '#ff8a70', 12);
  }
  // elements row
  const spacingPx = Math.min(64, 560 / Math.max(2, n));
  for (let i = 0; i < n; i++) {
    const ex = ox + (i - (n - 1) / 2) * spacingPx;
    const glow = 0.5 + 0.5 * Math.sin(t * 5 + i * phase * Math.PI / 180);
    if (mode === 'patch-array' || mode === 'metamaterial') {
      x.fillStyle = `rgba(255,194,77,${0.35 + 0.5 * glow})`;
      x.strokeStyle = '#ffc24d'; x.lineWidth = 2;
      const s = mode === 'metamaterial' ? 30 : 40;
      x.fillRect(ex - s / 2, oy - s / 2, s, s); x.strokeRect(ex - s / 2, oy - s / 2, s, s);
      if (mode === 'metamaterial') { x.beginPath(); x.arc(ex, oy, 9, 0, Math.PI * 2); x.stroke(); }
    } else if (mode === 'yagi') {
      const len = 92 - i * 7;
      x.strokeStyle = i === 0 ? '#2de0c4' : '#ffc24d'; x.lineWidth = 4; x.lineCap = 'round';
      x.beginPath(); x.moveTo(ex, oy - len / 2); x.lineTo(ex, oy + len / 2); x.stroke();
    } else {
      drawAntennaEl(x, mode === 'circular' ? 'ifa' : 'dipole', ex, oy, 0.52, 0.45 + 0.55 * glow, t + i);
    }
  }
  jLabel(x, mode === 'yagi' ? 'driven element + parasitic directors →' : `${n} elements · d = λ/2 · Δφ ${phase}° per element`,
    ox - 150, oy + 52, '#a3b0b6', 12);
}
['j7-n', 'j7-phase'].forEach((id) => input(id).addEventListener('input', drawJ7));
(document.getElementById('j7-mode') as HTMLSelectElement).addEventListener('change', drawJ7);
$('j7-router').addEventListener('click', () => {
  (document.getElementById('j7-mode') as HTMLSelectElement).value = 'array';
  input('j7-n').value = '6'; input('j7-phase').value = '-60'; drawJ7();
});
$('j7-drone').addEventListener('click', () => {
  (document.getElementById('j7-mode') as HTMLSelectElement).value = 'circular';
  input('j7-n').value = '4'; input('j7-phase').value = '0'; drawJ7();
});

function jDraw() {
  [drawJ1, drawJ2, drawJ3, drawJ4, drawJ5, drawJ6, drawJ7][journey.step - 1]();
}
jShow(1);
if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
  const jLoop = () => { if (bench === 'resonance' && !document.hidden) { jPhase += 0.016; jDraw(); } requestAnimationFrame(jLoop); };
  requestAnimationFrame(jLoop);
}

/* ---------- Antenna designer ---------- */
let antKind: AntennaKind = 'ifa';
let antFreq = 2440;
const antParams = () => ({
  kind: antKind,
  lengthMm: Number(input('ant-len').value),
  widthMm: Number(input('ant-wid').value),
  er: Number((document.getElementById('ant-er') as HTMLSelectElement).value),
  freqMHz: antFreq,
  matchLnH: Number(input('ant-l').value),
  matchCpF: Number(input('ant-c').value),
  substrateThicknessMm: Number(input('ant-thick').value),
  groundPlaneMm: Number(input('ant-ground').value),
  keepoutMm: Number(input('ant-keepout').value),
  parasitics: {
    directors: Number(input('ant-dir').value),
    directorSpacingLambda: Number(input('ant-dirspace').value),
    reflector: input('ant-reflector').checked,
    reflectorSpacingLambda: 0.2,
    parasiticPatch: input('ant-parapatch').checked,
  },
  filters: {
    notchOn: input('ant-notch-on').checked,
    notchFreqMHz: Number(input('ant-notch').value),
    harmonicOn: input('ant-harmonic-on').checked,
    harmonicCutoffMHz: Number(input('ant-harmonic').value),
  },
});

type Pt = [number, number];
/** A conductor in millimetres, y up, with the current along it (s from 0 to 1). */
interface Wire { pts: Pt[]; w: number; cur: (s: number) => number; fill?: boolean }
interface Handle { x: number; y: number; axis: 'x' | 'y'; mmPerPx: number }

const FONT = '"IBM Plex Sans Variable", sans-serif';
let antPhase = 0;
let antHandle: Handle | null = null;

/** Length that brings the finished antenna, board effects included, onto the band. */
function idealLengthMm(): number {
  const p = antParams();
  let length = resonantLengthMm(antKind, antFreq, p.er, p.substrateThicknessMm);
  for (let i = 0; i < 6; i++) length *= antennaResponse({ ...p, lengthMm: length }).fResMHz / antFreq;
  return length;
}

function tuneLength(): void {
  const ideal = idealLengthMm(), slider = input('ant-len');
  slider.min = String(Math.max(1, Math.round(ideal * 4) / 10)); slider.max = String(Math.round(ideal * 20) / 10);
  slider.value = ideal.toFixed(1);
}

/** Starting width for a shape: a patch is about as wide as it is long, a wire is thin. */
document.querySelectorAll<HTMLElement>('.ant-kind,.ant-band').forEach((b) => b.addEventListener('click', () => {
  const kind = (b.dataset.kind ?? b.dataset.antenna) as AntennaKind, freq = Number(b.dataset.freq ?? antFreq);
  const er = Number((document.getElementById('ant-er') as HTMLSelectElement).value);
  const half = wavelengthMm(freq) / 2;
  input('ant-wid').value = String(kind === 'patch' ? half * Math.sqrt(2 / (er + 1)) : kind === 'pifa' ? half * 0.14 : 2);
  document.querySelectorAll('.preset-card').forEach((x) => x.setAttribute('aria-pressed', 'false'));
  $('preset-teach').textContent = 'Pick one of the real antennas above, or start from a shape and a band.';
}));

const quarter = (s: number) => Math.cos((s * Math.PI) / 2); // fed end to open tip
const half = (s: number) => Math.sin(s * Math.PI); // open at both ends
const full = (s: number) => Math.abs(Math.cos(s * Math.PI * 2)); // once round a ring

const ring = (cx: number, cy: number, r: number, from = -90): Pt[] =>
  Array.from({ length: 73 }, (_, i): Pt => { const a = ((from + i * 5) * Math.PI) / 180; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; });

/** A meander whose unrolled copper is exactly `length` long. */
function meander(length: number, rise: number, pitch: number, gap: number): Pt[] {
  const pts: Pt[] = [[0, 0]];
  let left = length, x = 0, y = 0, up = true;
  while (left > 1e-6) {
    // The first leg starts at the ground edge; later turns stay `gap` clear of it.
    const dy = Math.min(left, pts.length === 1 ? rise : rise - gap); y += up ? dy : -dy; left -= dy; pts.push([x, y]); up = !up;
    if (left <= 1e-6) break;
    const dx = Math.min(left, pitch); x += dx; left -= dx; pts.push([x, y]);
  }
  return pts;
}

function label(x: CanvasRenderingContext2D, text: string, px: number, py: number, color = '#a3b0b6', align: CanvasTextAlign = 'left', size = 13): void {
  x.font = `500 ${size}px ${FONT}`; x.fillStyle = color; x.textAlign = align; x.fillText(text, px, py); x.textAlign = 'left';
}

function drawAntennaShape(): void {
  const { c: canvas, x: ctx } = view('ant-shape');
  const W = canvas.width, H = canvas.height, p = antParams(), L = p.lengthMm, ideal = idealLengthMm();
  const wave = wavelengthMm(antFreq), G = p.groundPlaneMm, keep = p.keepoutMm, big = Math.max(L, ideal * 1.3);
  const onBoard = ['trace', 'ifa', 'pifa', 'loop', 'patch'].includes(p.kind);
  const wires: Wire[] = [];
  const rods: { x: number; half: number; name: string }[] = [];
  // Bounds of the picture in mm; the scale follows the correct length, so a wrong one looks wrong.
  let x0 = 0, x1 = 1, y0 = 0, y1 = 1, feed: Pt = [0, 0], tip: Pt | null = null, tipAxis: 'x' | 'y' = 'x';
  const rise = p.kind === 'trace' ? big / 5 : p.kind === 'ifa' ? big * 0.16 : p.kind === 'pifa' ? 0 : 0;

  if (p.kind === 'ifa') {
    wires.push({ pts: [[0, 0], [0, rise], [L, rise]], w: p.widthMm, cur: quarter }, { pts: [[L * 0.14, -rise * 0.2], [L * 0.14, rise]], w: p.widthMm, cur: () => 0.7 });
    feed = [L * 0.14, -rise * 0.2]; tip = [L, rise]; [x0, x1, y0, y1] = [-big * 0.35, big * 1.3, -big * 0.75, rise + Math.max(keep, big * 0.2)];
  } else if (p.kind === 'trace') {
    const pts = meander(L, rise, Math.max(p.widthMm * 1.6, big / 18), Math.min(rise * 0.5, p.widthMm * 1.1));
    wires.push({ pts, w: p.widthMm, cur: quarter }); [x0, x1, y0, y1] = [-big * 0.25, big * 0.75, -big * 0.42, rise + Math.max(keep, big * 0.12)];
  } else if (p.kind === 'pifa') {
    wires.push({ pts: [[0, 0], [L, 0]], w: p.widthMm, cur: quarter, fill: true });
    feed = [L * 0.12, 0]; tip = [L, 0]; [x0, x1, y0, y1] = [-big * 0.35, big * 1.3, -big * 0.85, big * 0.45];
  } else if (p.kind === 'patch') {
    wires.push({ pts: [[0, 0], [L, 0]], w: Math.max(p.widthMm, 1), cur: half, fill: true });
    feed = [L * 0.3, 0]; tip = [L, 0]; const r = Math.max(big, p.widthMm) * 0.8; [x0, x1, y0, y1] = [L / 2 - r * 1.15, L / 2 + r * 1.15, -r, r];
  } else if (p.kind === 'loop') {
    const r = L / (2 * Math.PI), m = big / (2 * Math.PI);
    wires.push({ pts: ring(0, r, r), w: p.widthMm, cur: full }); [x0, x1, y0, y1] = [-m * 1.9, m * 1.9, -m * 0.8, m * 2.4];
  } else if (p.kind === 'dipole') {
    const gap = L * 0.012;
    wires.push({ pts: [[0, -L / 2], [0, -gap]], w: p.widthMm, cur: (s) => half(s / 2) }, { pts: [[0, gap], [0, L / 2]], w: p.widthMm, cur: (s) => half(0.5 + s / 2) });
    tip = [0, L / 2]; tipAxis = 'y'; [x0, x1, y0, y1] = [-big * 0.6, big * 0.6, -big * 0.56, big * 0.56];
    const par = p.parasitics;
    if (par.reflector) { rods.push({ x: -par.reflectorSpacingLambda * wave, half: ideal * 0.525, name: 'Reflector' }); x0 = Math.min(x0, -0.32 * wave); }
    for (let i = 1; i <= par.directors; i++) rods.push({ x: i * par.directorSpacingLambda * wave, half: ideal * (0.475 - i * 0.008), name: i === 1 ? 'Directors' : '' });
    if (par.directors) x1 = Math.max(x1, (par.directors * par.directorSpacingLambda + 0.12) * wave);
  } else if (p.kind === 'monopole' || p.kind === 'sharkfin') {
    const at = p.kind === 'sharkfin' ? big * 0.1 : 0;
    wires.push({ pts: [[at, 0], [at, L]], w: p.widthMm, cur: quarter }); feed = [at, 0];
    tip = [at, L]; tipAxis = 'y'; [x0, x1, y0, y1] = [-big * 0.8, big * 0.8, -big * 0.22, big * 1.12];
    if (p.kind === 'sharkfin') wires[0].w = Math.min(p.widthMm, big * 0.12);
  } else if (p.kind === 'cloverleaf') {
    const r = L / (2 * Math.PI), m = big / (2 * Math.PI);
    for (const a of [90, 210, 330]) wires.push({ pts: ring(r * 1.05 * Math.cos(a * Math.PI / 180), r * 1.05 * Math.sin(a * Math.PI / 180), r, a + 180), w: p.widthMm, cur: full });
    [x0, x1, y0, y1] = [-m * 2.6, m * 2.6, -m * 2.1, m * 2.4];
  } else {
    const D = Number(input('ant-dish').value) * 1000; [x0, x1, y0, y1] = [-D * 0.62, D * 0.62, -D * 0.12, D * 0.85];
  }

  const px = Math.min((W - 40) / (x1 - x0), (H - 84) / (y1 - y0));
  const ox = W / 2 - ((x0 + x1) / 2) * px, oy = 26 + (H - 84) / 2 + ((y0 + y1) / 2) * px;
  const X = (mm: number) => ox + mm * px, Y = (mm: number) => oy - mm * px;
  ctx.fillStyle = '#0e1215'; ctx.fillRect(0, 0, W, H);
  ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, H - 44); ctx.clip();

  if (onBoard) {
    const mid = p.kind === 'loop' ? 0 : p.kind === 'patch' ? L / 2 : L * 0.5, left = mid - Math.max(G, L + 2 * keep) / 2, right = mid + Math.max(G, L + 2 * keep) / 2;
    const top = p.kind === 'patch' ? G / 2 : p.kind === 'pifa' ? p.widthMm / 2 + 1 : (p.kind === 'loop' ? L / Math.PI : rise) + Math.max(1.5, keep), edge = p.kind === 'patch' ? G / 2 : p.kind === 'pifa' ? top : 0;
    const bottom = p.kind === 'patch' ? -G / 2 : edge - G;
    ctx.fillStyle = '#143a2f'; ctx.fillRect(X(left), Y(top), (right - left) * px, (top - bottom) * px);
    ctx.fillStyle = '#1f5342'; ctx.fillRect(X(mid - G / 2), Y(edge), G * px, G * px);
    ctx.strokeStyle = 'rgba(230,236,238,.16)'; ctx.lineWidth = 1; ctx.strokeRect(X(left), Y(top), (right - left) * px, (top - bottom) * px);
    label(ctx, p.kind === 'patch' || p.kind === 'pifa' ? 'Ground plane underneath' : 'Ground copper', Math.max(14, X(mid - G / 2) + 10), Math.min(H - 58, Y(bottom) - 12), '#8fb3a5');
    if (!['patch', 'pifa'].includes(p.kind) && keep > 0) label(ctx, `No copper within ${keep} mm`, Math.min(W - 14, X(right) - 10), Math.max(20, Y(top) + 18), '#8fb3a5', 'right');
  }
  if (p.kind === 'monopole' || p.kind === 'sharkfin') {
    ctx.fillStyle = '#2b3a42'; ctx.fillRect(X(-G / 2), Y(0), G * px, 7);
    label(ctx, p.kind === 'sharkfin' ? 'Car roof, the ground plane' : `Ground plane, ${G} mm`, W / 2, Y(0) + 27, '#a3b0b6', 'center');
  }
  if (p.kind === 'sharkfin') {
    ctx.beginPath(); ctx.moveTo(X(-big * 0.75), Y(0)); ctx.quadraticCurveTo(X(-big * 0.05), Y(big * 0.55), X(big * 0.12), Y(big * 1.12)); ctx.quadraticCurveTo(X(big * 0.2), Y(big * 0.5), X(big * 0.5), Y(0)); ctx.closePath();
    ctx.fillStyle = 'rgba(163,176,182,.12)'; ctx.fill(); ctx.strokeStyle = 'rgba(163,176,182,.5)'; ctx.lineWidth = 1.5; ctx.stroke();
  }
  if (p.kind === 'dish') {
    const D = Number(input('ant-dish').value) * 1000, f = D * 0.4, dishY = (r: number) => (r * r) / (4 * f);
    ctx.strokeStyle = 'rgba(45,224,196,.5)'; ctx.lineWidth = 1.2;
    for (const k of [-0.42, -0.26, 0.26, 0.42]) { ctx.beginPath(); ctx.moveTo(X(k * D), Y(D * 0.84)); ctx.lineTo(X(k * D), Y(dishY(k * D))); ctx.lineTo(X(0), Y(f)); ctx.stroke(); }
    ctx.beginPath(); for (let i = -30; i <= 30; i++) { const r = (i / 30) * (D / 2); i === -30 ? ctx.moveTo(X(r), Y(dishY(r))) : ctx.lineTo(X(r), Y(dishY(r))); }
    ctx.strokeStyle = '#c4ced2'; ctx.lineWidth = 5; ctx.stroke();
    ctx.fillStyle = '#ffc24d'; ctx.beginPath(); ctx.arc(X(0), Y(f), 5, 0, Math.PI * 2); ctx.fill();
    label(ctx, `Feed, ${L.toFixed(1)} mm long`, X(0) + 12, Y(f) + 4, '#ffc24d'); label(ctx, `${(D / 1000).toFixed(1)} m across`, X(0), Y(0) + 24, '#2de0c4', 'center');
  }
  for (const rod of rods) {
    ctx.strokeStyle = '#8b989e'; ctx.lineWidth = Math.max(2.5, p.widthMm * px); ctx.beginPath(); ctx.moveTo(X(rod.x), Y(-rod.half)); ctx.lineTo(X(rod.x), Y(rod.half)); ctx.stroke();
    if (rod.name) label(ctx, rod.name, X(rod.x), Y(rod.half) - 9, '#a3b0b6', 'center');
  }
  if (rods.length) { ctx.strokeStyle = 'rgba(139,152,158,.45)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(X(Math.min(...rods.map((r) => r.x), 0)), Y(0)); ctx.lineTo(X(Math.max(...rods.map((r) => r.x), 0)), Y(0)); ctx.stroke(); }

  // Copper first, then the current on it: brightest where most charge is moving.
  const strength = Math.sqrt(1 - antennaResponse(p).gammaMag ** 2) * (reduced ? 1 : 0.25 + 0.75 * Math.abs(Math.cos(antPhase)));
  for (const wire of wires) {
    const w = Math.max(wire.fill ? 1 : 3, wire.w * px); ctx.lineCap = wire.fill ? 'butt' : 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = '#8a5f33'; ctx.lineWidth = w; ctx.beginPath(); wire.pts.forEach(([a, b], i) => i ? ctx.lineTo(X(a), Y(b)) : ctx.moveTo(X(a), Y(b))); ctx.stroke();
    const lengths = wire.pts.slice(1).map((q, i) => Math.hypot(q[0] - wire.pts[i][0], q[1] - wire.pts[i][1])), total = lengths.reduce((a, b) => a + b, 0);
    let run = 0; ctx.lineCap = wire.fill ? 'butt' : 'round';
    lengths.forEach((len, i) => {
      const n = Math.max(1, Math.ceil((len / total) * 60)), [ax, ay] = wire.pts[i], [bx, by] = wire.pts[i + 1];
      for (let k = 0; k < n; k++) {
        const a = k / n, b = Math.min(1, (k + 1.25) / n);
        const glow = Math.max(0, wire.cur((run + ((a + b) / 2) * len) / total)) * strength;
        ctx.strokeStyle = `rgb(${138 + 117 * glow},${95 + 110 * glow},${51 + 54 * glow})`;
        ctx.beginPath(); ctx.moveTo(X(ax + (bx - ax) * a), Y(ay + (by - ay) * a)); ctx.lineTo(X(ax + (bx - ax) * b), Y(ay + (by - ay) * b)); ctx.stroke();
      }
      run += len;
    });
  }
  if (p.kind !== 'dish') { ctx.fillStyle = '#0e1215'; ctx.strokeStyle = '#f3f6f7'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(X(feed[0]), Y(feed[1]), 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }

  // The length that would be right, and a grip on the end you can pull.
  antHandle = null;
  if (tip) {
    const off = Math.abs(L / ideal - 1) > 0.01, vertical = tipAxis === 'y', centred = p.kind === 'dipole';
    const right = centred ? ideal / 2 : ideal, reach = (p.kind === 'patch' || p.kind === 'pifa' ? (p.widthMm * px) / 2 : 0) + 14;
    if (off) {
      ctx.strokeStyle = '#2de0c4'; ctx.lineWidth = 1.5; ctx.setLineDash([5, 4]); ctx.beginPath();
      if (vertical) { ctx.moveTo(X(tip[0]) - 26, Y(right)); ctx.lineTo(X(tip[0]) + 26, Y(right)); } else { ctx.moveTo(X(right), Y(tip[1]) - reach); ctx.lineTo(X(right), Y(tip[1]) + reach); }
      ctx.stroke(); ctx.setLineDash([]);
      if (vertical) label(ctx, `Right length, ${ideal.toFixed(1)} mm`, X(tip[0]) + 32, Y(right) + 4, '#2de0c4'); else label(ctx, `Right length, ${ideal.toFixed(1)} mm`, Math.min(W - 80, X(right)), Y(tip[1]) + reach + 16, '#2de0c4', 'center');
    }
    const hx = X(tip[0]), hy = Y(tip[1]);
    ctx.fillStyle = '#f3f6f7'; ctx.beginPath(); ctx.arc(hx, hy, 7, 0, Math.PI * 2); ctx.fill(); ctx.strokeStyle = '#0e1215'; ctx.lineWidth = 2; ctx.stroke();
    antHandle = { x: hx, y: hy, axis: tipAxis, mmPerPx: (centred ? 2 : 1) / px };
  }
  ctx.restore();

  // Foot of the picture: what is being measured, and a scale bar.
  const measured = p.kind === 'trace' ? 'copper, unrolled' : p.kind === 'loop' || p.kind === 'cloverleaf' ? 'round the loop' : p.kind === 'dish' ? 'feed length' : 'long';
  label(ctx, `${L.toFixed(1)} mm`, 14, H - 16, '#f3f6f7', 'left', 15); const after = 14 + ctx.measureText(`${L.toFixed(1)} mm`).width + 7;
  label(ctx, measured, after, H - 16);
  const steps = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000], bar = steps.filter((s) => s * px <= 110).pop() ?? 1;
  ctx.strokeStyle = '#84929a'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(W - 14 - bar * px, H - 26); ctx.lineTo(W - 14 - bar * px, H - 20); ctx.lineTo(W - 14, H - 20); ctx.lineTo(W - 14, H - 26); ctx.stroke();
  label(ctx, bar >= 1000 ? `${bar / 1000} m` : `${bar} mm`, W - 22 - bar * px, H - 17, '#a3b0b6', 'right');
}

/** Pattern angle 0 points right for upright rods and up for everything that lies flat. */
const upright = (kind: AntennaKind) => kind === 'dipole' || kind === 'monopole';
const FIELD_W = 230, FIELD_H = 190;
const fieldCanvas = document.createElement('canvas'); fieldCanvas.width = FIELD_W; fieldCanvas.height = FIELD_H;
const fieldCtx = fieldCanvas.getContext('2d')!, fieldData = fieldCtx.createImageData(FIELD_W, FIELD_H);

function drawPattern(): void {
  const { c: canvas, x: ctx } = view('ant-pattern');
  const W = canvas.width, H = canvas.height, cx = W / 2, cy = H / 2, p = antParams(), r = antennaResponse(p);
  const amps = Float32Array.from({ length: 361 }, (_, deg) => patternWithParasitics(antKind, deg, p.parasitics));
  const peak = Math.max(...amps), turn = upright(antKind) ? 0 : 90, loud = Math.sqrt(Math.max(0, r.radiatedPct) / 100);
  const data = fieldData.data;
  for (let j = 0, k = 0; j < FIELD_H; j++) for (let i = 0; i < FIELD_W; i++, k += 4) {
    const dx = ((i + 0.5) / FIELD_W) * W - cx, dy = cy - ((j + 0.5) / FIELD_H) * H, d = Math.hypot(dx, dy);
    let deg = turn - (Math.atan2(dy, dx) * 180) / Math.PI; deg = ((deg % 360) + 360) % 360;
    const v = (amps[Math.round(deg)] / peak) * loud * Math.min(1, d / 26) * Math.sqrt(30 / Math.max(30, d)) * Math.cos((d / 76) * Math.PI * 2 - antPhase) * 1.35;
    const a = Math.min(1, Math.abs(v)), [R, G, B] = v > 0 ? [45, 224, 196] : [168, 150, 255];
    data[k] = 14 + (R - 14) * a; data[k + 1] = 18 + (G - 18) * a; data[k + 2] = 21 + (B - 21) * a; data[k + 3] = 255;
  }
  fieldCtx.putImageData(fieldData, 0, 0); ctx.imageSmoothingEnabled = true; ctx.drawImage(fieldCanvas, 0, 0, W, H);

  const radius = 150;
  ctx.beginPath();
  amps.forEach((amp, deg) => { const th = ((turn - deg) * Math.PI) / 180, q = (radius * amp) / peak; deg ? ctx.lineTo(cx + q * Math.cos(th), cy - q * Math.sin(th)) : ctx.moveTo(cx + q * Math.cos(th), cy - q * Math.sin(th)); });
  ctx.closePath(); ctx.strokeStyle = 'rgba(14,18,21,.55)'; ctx.lineWidth = 5; ctx.stroke(); ctx.strokeStyle = '#f3f6f7'; ctx.lineWidth = 2; ctx.stroke();

  // A small mark for which way the antenna is standing.
  ctx.strokeStyle = '#ffc24d'; ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.beginPath();
  if (upright(antKind)) { ctx.moveTo(cx, cy - (antKind === 'dipole' ? 14 : 16)); ctx.lineTo(cx, cy + (antKind === 'dipole' ? 14 : 0)); } else { ctx.moveTo(cx - 14, cy); ctx.lineTo(cx + 14, cy); }
  ctx.stroke(); ctx.lineCap = 'butt';
}

function drawS11(): void {
  const { c: canvas, x: ctx } = view('ant-s11');
  const W = canvas.width, H = canvas.height, left = 58, right = W - 18, top = 18, foot = H - 34, p = antParams(), curve = s11Curve(p, 241), r = antennaResponse(p);
  const f0 = curve[0].freqMHz, f1 = curve[curve.length - 1].freqMHz, small = canvas.width < 700;
  const x = (f: number) => left + ((f - f0) / (f1 - f0)) * (right - left), y = (db: number) => top + (Math.min(0, Math.max(db, -35)) / -35) * (foot - top);
  ctx.fillStyle = '#0e1215'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(45,224,196,.06)'; ctx.fillRect(left, y(-10), right - left, foot - y(-10));
  for (const db of [0, -10, -20, -30]) {
    ctx.strokeStyle = db === -10 ? 'rgba(45,224,196,.5)' : 'rgba(163,176,182,.14)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(left, y(db)); ctx.lineTo(right, y(db)); ctx.stroke();
    label(ctx, db ? `−${-db} dB` : '0 dB', left - 9, y(db) + 4, '#a3b0b6', 'right', 12.5);
  }
  label(ctx, 'Good enough to ship below this line', left + 10, y(-10) + 17, '#7fcfc0', 'left', 12.5);
  const span = f1 - f0, step = [5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].find((s) => span / s <= (small ? 5 : 9)) ?? 5000;
  for (let f = Math.ceil(f0 / step) * step; f <= f1; f += step) label(ctx, f >= 1000 ? `${+(f / 1000).toFixed(2)} GHz` : `${f} MHz`, Math.max(left + 20, Math.min(right - 24, x(f))), H - 12, '#a3b0b6', 'center', 12.5);
  ctx.strokeStyle = '#ffc24d'; ctx.lineWidth = 1.2; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(x(antFreq), top); ctx.lineTo(x(antFreq), foot); ctx.stroke(); ctx.setLineDash([]);
  ctx.beginPath(); curve.forEach((pt, i) => i ? ctx.lineTo(x(pt.freqMHz), y(pt.s11Db)) : ctx.moveTo(x(pt.freqMHz), y(pt.s11Db)));
  ctx.strokeStyle = '#2de0c4'; ctx.lineWidth = 2.2; ctx.lineJoin = 'round'; ctx.stroke();
  // Read the marker off the drawn curve, so a trap on this frequency shows.
  const at = curve.reduce((a, b) => Math.abs(b.freqMHz - antFreq) < Math.abs(a.freqMHz - antFreq) ? b : a);
  const db = p.filters.notchOn ? at.s11Db : r.s11Db, flip = x(antFreq) > right - 190;
  ctx.fillStyle = '#ffc24d'; ctx.beginPath(); ctx.arc(x(antFreq), y(db), 5, 0, Math.PI * 2); ctx.fill(); ctx.strokeStyle = '#0e1215'; ctx.lineWidth = 2; ctx.stroke();
  label(ctx, `Your radio, ${fmtFreq(antFreq)}`, x(antFreq) + (flip ? -10 : 10), top + 13, '#ffc24d', flip ? 'right' : 'left');
}

function updateAntenna(): void {
  const p = antParams(), r = antennaResponse(p), spec = ANTENNAS[antKind], wave = wavelengthMm(antFreq);
  $('ant-len-read').textContent = `${p.lengthMm.toFixed(1)} mm`;
  $('ant-wid-read').textContent = `${p.widthMm.toFixed(1)} mm`;
  $('ant-l-read').textContent = p.matchLnH > 0 ? `${p.matchLnH.toFixed(1)} nH` : 'none';
  $('ant-c-read').textContent = p.matchCpF > 0 ? `${p.matchCpF.toFixed(1)} pF` : 'none';
  $('ant-thick-read').textContent = `${p.substrateThicknessMm.toFixed(1)} mm`;
  $('ant-ground-read').textContent = `${p.groundPlaneMm} mm`;
  $('ant-keepout-read').textContent = `${p.keepoutMm} mm`;
  $('ant-dir-read').textContent = String(p.parasitics.directors);
  $('ant-dirspace-read').textContent = `${p.parasitics.directorSpacingLambda.toFixed(2)} λ`;
  $('ant-notch-read').textContent = `${p.filters.notchFreqMHz} MHz`;
  $('ant-harmonic-read').textContent = `${p.filters.harmonicCutoffMHz} MHz`;
  const angle = Number(input('ant-pol').value), mimo = Number(input('ant-mimo').value), dish = Number(input('ant-dish').value);
  $('ant-pol-read').textContent = `${angle}°`; $('ant-mimo-read').textContent = String(mimo); $('ant-dish-read').textContent = `${dish.toFixed(1)} m`;
  // A dish's gain comes from its size, not from the feed.
  const gain = antKind === 'dish' ? dishGainDbi(dish, antFreq) : r.gainDbi;
  $('ant-verdict').textContent = r.verdict;
  $('ant-verdict').dataset.state = r.s11Db <= -10 ? 'good' : r.s11Db <= -6 ? 'fair' : 'poor';
  const figure = (name: string, value: string, unit: string, note: string) => `<div><span>${name}</span><b>${value}<small> ${unit}</small></b><i>${note}</i></div>`;
  const [fv, fu] = fmtFreq(r.fResMHz).split(' ');
  $('ant-figures').innerHTML =
    figure('Rings at', fv, fu, Math.abs(r.detunePct) < 0.5 ? 'right on your band' : `your band is ${Math.abs(r.detunePct).toFixed(0)}% ${r.detunePct > 0 ? 'higher' : 'lower'}`) +
    figure('Leaves as radio', r.radiatedPct.toFixed(0), '%', 'of the transmit power') +
    figure('Bounces back', (r.gammaMag ** 2 * 100).toFixed(r.gammaMag < 0.3 ? 1 : 0), '%', `S11 ${r.s11Db.toFixed(1).replace('-', '−')} dB`) +
    figure('Gain', gain.toFixed(1).replace('-', '−'), 'dBi', 'in its best direction') +
    figure('Bandwidth', r.bandwidthMHz.toFixed(0), 'MHz', 'it stays usable over') +
    figure('Radio sees', r.zinR.toFixed(0), 'Ω', `${Math.round(r.zinX) >= 0 ? '+' : '−'} j${Math.abs(r.zinX).toFixed(0)}, wants 50`);
  const pol = (a: 'linear' | 'circular', b: 'linear' | 'circular') => polarizationLossDb(a, b, angle).toFixed(1);
  const rows: [string, string][] = [
    ['Match', `S11 = ${r.s11Db.toFixed(1)} dB, VSWR ${r.vswr.toFixed(2)}:1, Z = ${r.zinR.toFixed(0)} ${Math.round(r.zinX) >= 0 ? '+' : '−'} j${Math.abs(r.zinX).toFixed(0)} Ω`],
    ['Tuning', `${fmtFreq(antFreq)}, λ = ${wave.toFixed(1)} mm, ${r.detunePct >= 0.5 ? '+' : ''}${Math.round(r.detunePct) || 0}% detune, right length ${idealLengthMm().toFixed(1)} mm`],
    ['Losses', `efficiency ${r.efficiencyPct.toFixed(0)}% before mismatch`],
    ['Beam shaping', `parasitics +${r.parasiticGainDb.toFixed(1)} dB forward, front-to-back ${r.frontToBackDb.toFixed(0)} dB`],
  ];
  if (r.notchDepthDb || r.harmonicSuppressionDb) rows.push(['Filters', [r.notchDepthDb ? `notch −${r.notchDepthDb} dB at ${p.filters.notchFreqMHz} MHz` : '', r.harmonicSuppressionDb ? `harmonic suppression ${r.harmonicSuppressionDb.toFixed(0)} dB` : ''].filter(Boolean).join(', ')]);
  rows.push([`Turned ${angle}°`, `linear↔linear ${pol('linear', 'linear')} dB, linear↔circular ${pol('linear', 'circular')} dB, circular↔circular ${pol('circular', 'circular')} dB lost`]);
  rows.push(['System', `${mimo} MIMO ${mimo === 1 ? 'stream' : 'streams'} +${mimoGainDb(mimo).toFixed(1)} dB, a ${dish.toFixed(1)} m dish here gives ${dishGainDbi(dish, antFreq).toFixed(1)} dBi`]);
  $('ant-table').innerHTML = rows.map(([k, v]) => `<div><span>${k}</span><p>${v}</p></div>`).join('');
  $('ant-teach').textContent = `${spec.note} The length is worked out exactly. Match, gain and efficiency are simplified models.`;
  $('ant-shape-note').textContent = antKind === 'dish' ? 'Side view, to scale. Every ray reaches the feed.' : 'To scale. The copper glows where the current is strongest.' + (upright(antKind) || ['ifa', 'patch', 'pifa', 'sharkfin'].includes(antKind) ? ' Pull the white end.' : '');
  $('ant-pattern-note').textContent = `${antKind === 'dish' ? 'The real beam is far narrower than drawn.' : 'White line: how strongly it sends each way.'} One colour cycle is one wavelength, ${wave >= 1000 ? `${(wave / 1000).toFixed(2)} m` : `${wave.toFixed(0)} mm`}.`;
  document.querySelectorAll<HTMLElement>('.ant-kind').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.kind === antKind)));
  drawAntennaShape(); drawS11(); drawPattern();
}

/* Pull the end of the antenna to change its length. */
const shapeCanvas = document.getElementById('ant-shape') as HTMLCanvasElement;
let pulling: { at: number; length: number; handle: Handle; k: number } | null = null;
const onGrip = (e: PointerEvent): boolean => {
  if (!antHandle || (e.pointerType === 'touch' && antHandle.axis === 'y')) return false;
  const box = shapeCanvas.getBoundingClientRect(), k = Number(shapeCanvas.dataset.w) / box.width;
  return Math.hypot((e.clientX - box.left) * k - antHandle.x, (e.clientY - box.top) * k - antHandle.y) < 24;
};
shapeCanvas.addEventListener('pointerdown', (e) => {
  if (!antHandle || !onGrip(e)) return;
  pulling = { at: antHandle.axis === 'x' ? e.clientX : -e.clientY, length: Number(input('ant-len').value), handle: antHandle, k: Number(shapeCanvas.dataset.w) / shapeCanvas.clientWidth };
  shapeCanvas.setPointerCapture(e.pointerId); e.preventDefault();
});
shapeCanvas.addEventListener('pointermove', (e) => {
  if (!pulling) { shapeCanvas.style.cursor = onGrip(e) ? (antHandle?.axis === 'x' ? 'ew-resize' : 'ns-resize') : ''; return; }
  const now = pulling.handle.axis === 'x' ? e.clientX : -e.clientY;
  input('ant-len').value = String(pulling.length + (now - pulling.at) * pulling.k * pulling.handle.mmPerPx); updateAntenna();
});
for (const end of ['pointerup', 'pointercancel'] as const) shapeCanvas.addEventListener(end, () => { pulling = null; });

let antLast = 0;
const antLoop = (t: number) => {
  if (bench === 'antenna' && !document.hidden && t - antLast > 30 && shapeCanvas.getBoundingClientRect().bottom > 0) {
    antPhase += Math.min(0.1, (t - antLast) / 1000) * 3.2; antLast = t; drawAntennaShape(); drawPattern();
  }
  requestAnimationFrame(antLoop);
};
if (!reduced) requestAnimationFrame(antLoop);

document.querySelectorAll('.ant-kind').forEach((b) => b.addEventListener('click', () => {
  antKind = (b as HTMLElement).dataset.kind as AntennaKind;
  tuneLength();
  updateAntenna();
}));
document.querySelectorAll('.ant-band').forEach((b) => b.addEventListener('click', () => {
  const el = b as HTMLElement;
  antFreq = Number(el.dataset.freq);
  if (el.dataset.antenna) antKind = el.dataset.antenna as AntennaKind;
  tuneLength();
  document.querySelectorAll('.ant-band').forEach((x) =>
    x.setAttribute('aria-pressed', String(Number((x as HTMLElement).dataset.freq) === antFreq)));
  updateAntenna();
}));
['ant-len', 'ant-wid', 'ant-l', 'ant-c', 'ant-thick', 'ant-ground', 'ant-keepout',
 'ant-dir', 'ant-dirspace', 'ant-reflector', 'ant-parapatch', 'ant-notch-on', 'ant-notch',
 'ant-harmonic-on', 'ant-harmonic', 'ant-pol', 'ant-mimo', 'ant-dish']
  .forEach((id) => input(id).addEventListener('input', updateAntenna));
(document.getElementById('ant-er') as HTMLSelectElement).addEventListener('change', updateAntenna);
$('ant-tune').addEventListener('click', () => {
  tuneLength();
  updateAntenna();
});
$('ant-match-clear').addEventListener('click', () => {
  input('ant-l').value = '0'; input('ant-c').value = '0'; updateAntenna();
});
document.querySelectorAll('.preset-card').forEach((b) => b.addEventListener('click', () => {
  const preset = ANTENNA_PRESETS.find((x) => x.id === (b as HTMLElement).dataset.preset);
  if (!preset) return;
  antKind = preset.kind;
  antFreq = preset.freqMHz;
  input('ant-wid').value = String(preset.widthMm);
  (document.getElementById('ant-er') as HTMLSelectElement).value = String(preset.er);
  input('ant-thick').value = String(preset.substrateThicknessMm);
  input('ant-ground').value = String(preset.groundPlaneMm);
  input('ant-keepout').value = String(preset.keepoutMm);
  input('ant-dir').value = String(preset.parasitics.directors);
  input('ant-dirspace').value = String(preset.parasitics.directorSpacingLambda);
  input('ant-reflector').checked = preset.parasitics.reflector;
  input('ant-parapatch').checked = preset.parasitics.parasiticPatch;
  input('ant-notch').value = String(Math.round(preset.freqMHz));
  tuneLength();
  document.querySelectorAll('.preset-card').forEach((x) =>
    x.setAttribute('aria-pressed', String(x === b)));
  $('preset-teach').textContent = preset.teach;
  document.querySelectorAll('.ant-band').forEach((x) => x.setAttribute('aria-pressed', String(Math.abs(Number((x as HTMLElement).dataset.freq) - antFreq) < 1)));
  updateAntenna();
}));
// Start tuned for 2.4 GHz IFA on FR4.
tuneLength();
updateAntenna();

/* ---------- Noise cancellation ---------- */
function updateNoise() {
  const p = {
    interferenceDb: Number(input('noise-int').value),
    filterOn: input('noise-filter').checked,
    shieldingOn: input('noise-shield').checked,
    differentialOn: input('noise-diff').checked,
    groundingOn: input('noise-ground').checked,
  };
  const r = noiseModel(p);
  $('noise-int-read').textContent = `+${p.interferenceDb} dB`;
  const berFmt = (b: number) => b < 1e-9 ? '<1e-9' : b.toExponential(1);
  $('noise-out').innerHTML =
    `SNR ${r.snrBeforeDb.toFixed(0)} dB → <b>${r.snrAfterDb.toFixed(0)} dB</b> (+${r.improvementDb.toFixed(0)} dB)<br>` +
    `16-QAM BER ${berFmt(r.berBefore)} → <b>${berFmt(r.berAfter)}</b>` +
    (r.improvementDb === 0 ? '<br>Flip a defence on — each one removes a different slice of noise.' : '');
  $('noise-notes').innerHTML = r.notes.join('<br>');
  const { c: canvas, x: ctx } = view('noise-spectrum');
  const W = canvas.width, H = canvas.height;
  ctx.fillStyle = '#0e1215'; ctx.fillRect(0, 0, W, H);
  // Everything is a level in decibels, with the wanted signal at 0.
  const left = 64, right = W - 18, foot = H - 40, y = (db: number) => 40 + ((5 - db) / 35) * (foot - 40);
  for (let db = 0; db >= -30; db -= 10) {
    ctx.strokeStyle = 'rgba(163,176,182,.14)'; ctx.beginPath(); ctx.moveTo(left, y(db)); ctx.lineTo(right, y(db)); ctx.stroke();
    label(ctx, db ? `−${-db} dB` : '0 dB', left - 10, y(db) + 4, '#a3b0b6', 'right', 12.5);
  }
  const hump = (cx: number, db: number, half: number) => {
    ctx.beginPath(); ctx.moveTo(cx - half, foot);
    for (let i = -40; i <= 40; i++) ctx.lineTo(cx + (i / 40) * half, foot - Math.exp(-((i / 17) ** 2)) * (foot - y(db)));
    ctx.lineTo(cx + half, foot);
  };
  const span = right - left, a = left + span * 0.3, b = left + span * 0.7, half = Math.min(150, span * 0.24);
  hump(a, 0, half); ctx.fillStyle = 'rgba(45,224,196,.5)'; ctx.fill();
  hump(b, -r.snrAfterDb, half); ctx.fillStyle = 'rgba(255,194,77,.5)'; ctx.fill();
  if (r.improvementDb > 0) {
    hump(b, -r.snrBeforeDb, half); ctx.strokeStyle = '#ffc24d'; ctx.lineWidth = 1.4; ctx.setLineDash([5, 4]); ctx.stroke(); ctx.setLineDash([]);
    label(ctx, 'Before', b, y(-r.snrBeforeDb) - 9, '#ffc24d', 'center');
  }
  label(ctx, 'Your signal', a, y(0) - 9, '#2de0c4', 'center');
  if (r.improvementDb === 0 || r.improvementDb > 4) label(ctx, r.improvementDb > 0 ? 'Now' : 'Interference', b, y(-r.snrAfterDb) - 9, '#ffc24d', 'center');
  label(ctx, 'Frequency', right, H - 14, '#a3b0b6', 'right');
}
['noise-int', 'noise-filter', 'noise-shield', 'noise-diff', 'noise-ground']
  .forEach((id) => input(id).addEventListener('input', updateNoise));
updateNoise();

/* ---------- QAM ---------- */
let qamOrder: QamOrder = 64;
// Deterministic RNG so the cloud is stable while dragging.
const mulberry = (seed: number) => () => {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
function updateQam() {
  const snr = Number(input('qam-snr').value);
  const width = Number((document.getElementById('qam-width') as HTMLSelectElement).value);
  const streams = Number(input('qam-streams').value);
  const m = qamMetrics(qamOrder, snr);
  const rate = wifiRateMbps({ order: qamOrder, streams, widthMHz: width });
  $('qam-snr-read').textContent = `${snr} dB`;
  $('qam-streams-read').textContent = String(streams);
  const berFmt = m.ber < 1e-9 ? '<1e-9' : m.ber.toExponential(1);
  $('qam-out').innerHTML =
    `${qamOrder === 4 ? 'QPSK' : `${qamOrder}-QAM`} · ${m.bitsPerSymbol} bits/symbol · EVM ${m.evmPct.toFixed(1)}%<br>` +
    `BER ≈ ${berFmt} at ${snr} dB SNR (needs ≈${m.requiredSnrDb} dB for clean)<br>` +
    `Wi-Fi PHY rate ≈ <b>${rate >= 1000 ? (rate / 1000).toFixed(2) + ' Gb/s' : rate.toFixed(0) + ' Mb/s'}</b> (${width} MHz × ${streams} stream${streams > 1 ? 's' : ''})<br>` +
    `<b>${m.verdict}</b>`;
  document.querySelectorAll('.qam-order').forEach((b) =>
    b.setAttribute('aria-pressed', String(Number((b as HTMLElement).dataset.order) === qamOrder)));
  const { c: canvas, x: ctx } = view('qam-canvas');
  const W = canvas.width, H = canvas.height, cx = W / 2, cy = H / 2;
  const pts = qamPoints(qamOrder);
  const maxCoord = Math.max(...pts.map((p) => Math.abs(p.i))) * 1.16;
  const scale = (W / 2 - 26) / maxCoord;
  ctx.fillStyle = '#0e1215'; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(132,146,154,.25)';
  ctx.beginPath(); ctx.moveTo(cx, 10); ctx.lineTo(cx, H - 10); ctx.moveTo(10, cy); ctx.lineTo(W - 10, cy); ctx.stroke();
  ctx.fillStyle = 'rgba(207,216,219,.8)'; ctx.font = '12px "IBM Plex Sans Variable", sans-serif';
  ctx.fillText('I', W - 18, cy - 7); ctx.fillText('Q', cx + 7, 20);
  const sigma = Math.sqrt(1 / Math.pow(10, snr / 10)) / Math.SQRT2;
  const rand = mulberry(1234 + qamOrder);
  const gauss = () => (rand() + rand() + rand() + rand() - 2) * 0.9;
  const perPoint = qamOrder <= 16 ? 90 : qamOrder === 64 ? 42 : 14;
  ctx.fillStyle = 'rgba(45,224,196,.5)';
  for (const p of pts) {
    for (let k = 0; k < perPoint; k++) {
      const x = cx + (p.i + gauss() * sigma) * scale;
      const y = cy - (p.q + gauss() * sigma) * scale;
      ctx.fillRect(x - 0.7, y - 0.7, 1.4, 1.4);
    }
  }
  ctx.fillStyle = '#ffc24d';
  for (const p of pts) {
    ctx.beginPath(); ctx.arc(cx + p.i * scale, cy - p.q * scale, qamOrder === 256 ? 1.7 : 2.4, 0, Math.PI * 2); ctx.fill();
  }
  // OFDM strip
  const { c: oc, x: octx } = view('ofdm-canvas');
  octx.fillStyle = '#0e1215'; octx.fillRect(0, 0, oc.width, oc.height);
  const subcarriers = Math.min(96, Math.round(width * 1.2));
  const bw = (oc.width - 40) / subcarriers;
  const orand = mulberry(77);
  for (let i = 0; i < subcarriers; i++) {
    const fade = 0.35 + 0.65 * Math.abs(Math.sin(i / 9) * 0.6 + orand() * 0.4);
    const h = (oc.height - 44) * fade;
    octx.fillStyle = fade < 0.45 ? 'rgba(255,138,112,.75)' : 'rgba(168,150,255,.8)';
    octx.fillRect(20 + i * bw, oc.height - 26 - h, Math.max(1.5, bw - 1.5), h);
  }
  octx.fillStyle = 'rgba(207,216,219,.85)'; octx.font = '12px "IBM Plex Sans Variable", sans-serif';
  octx.fillText(`${width} MHz is split into many narrow carriers. Coral ones have faded.`, 20, 18);
}
document.querySelectorAll('.qam-order').forEach((b) => b.addEventListener('click', () => {
  qamOrder = Number((b as HTMLElement).dataset.order) as QamOrder;
  updateQam();
}));
input('qam-snr').addEventListener('input', updateQam);
input('qam-streams').addEventListener('input', updateQam);
(document.getElementById('qam-width') as HTMLSelectElement).addEventListener('change', updateQam);
updateQam();

/* ---------- Two-antenna TX/RX link + FDM ---------- */
let linkMod: ModulationId = 'qpsk';
let linkPhase = 0;
let linkVisible = false;
const linkParams = (): LinkParams => ({
  modulation: linkMod,
  distanceM: Number(input('link-dist').value),
  freqMHz: Number((document.getElementById('link-freq') as HTMLSelectElement).value),
  txPowerDbm: 0,
  noiseDb: Number(input('link-noise').value),
  interferenceDb: Number(input('link-int').value),
  multipath: input('link-multipath').checked,
  obstacle: input('link-obstacle').checked,
});

function drawLinkScene(sim: LinkSimulation) {
  const { c: canvas, x: ctx } = view('link-canvas');
  const W = canvas.width, H = canvas.height;
  ctx.fillStyle = '#0e1215'; ctx.fillRect(0, 0, W, H);
  const p = linkParams();
  const txX = 86, rxX = W - 86, baseY = H - 64, topY = 74;
  const amp = Math.max(0.06, Math.min(1, (sim.snrDb + 6) / 42));
  // Wavefronts travelling TX -> RX.
  ctx.save(); ctx.beginPath(); ctx.rect(txX + 6, 0, rxX - txX - 6, H - 40); ctx.clip();
  for (let k = 0; k < 9; k++) {
    const frac = ((linkPhase + k / 9) % 1);
    const x = txX + frac * (rxX - txX);
    const fade = amp * (1 - frac * 0.72);
    ctx.strokeStyle = `rgba(45,224,196,${(fade * 0.85).toFixed(3)})`;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(txX, (topY + baseY) / 2, Math.max(8, x - txX), -0.62, 0.62);
    ctx.stroke();
  }
  ctx.restore();
  if (p.multipath) {
    ctx.strokeStyle = 'rgba(168,150,255,.55)'; ctx.setLineDash([6, 5]); ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.moveTo(txX, topY + 30); ctx.lineTo(W / 2, 26); ctx.lineTo(rxX, topY + 30); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(txX, baseY - 10); ctx.lineTo(W / 2, H - 18); ctx.lineTo(rxX, baseY - 10); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#a896ff'; ctx.font = '12px "IBM Plex Sans Variable", sans-serif';
    ctx.fillText('Reflections arrive late and cancel', W / 2 - 130, 20);
  }
  if (p.obstacle) {
    ctx.fillStyle = 'rgba(120,80,40,.85)';
    ctx.fillRect(W / 2 - 9, 44, 18, H - 108);
    ctx.strokeStyle = 'rgba(255,194,77,.7)'; ctx.strokeRect(W / 2 - 9, 44, 18, H - 108);
    ctx.fillStyle = '#ffc24d'; ctx.font = '12px "IBM Plex Sans Variable", sans-serif';
    ctx.fillText('Wall, −12 dB', W / 2 - 34, 38);
  }
  const antenna = (x: number, label: string, color: string) => {
    ctx.strokeStyle = color; ctx.lineWidth = 3.4; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(x, baseY); ctx.lineTo(x, topY); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x - 17, topY + 22); ctx.lineTo(x, topY); ctx.lineTo(x + 17, topY + 22); ctx.stroke();
    ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, topY, 4.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#1b2327'; ctx.beginPath(); ctx.roundRect(x - 30, baseY, 60, 30, 5); ctx.fill();
    ctx.fillStyle = 'rgba(207,216,219,.92)'; ctx.font = '500 13px "IBM Plex Sans Variable", sans-serif';
    ctx.textAlign = 'center'; ctx.fillText(label, x, baseY + 20); ctx.textAlign = 'left';
  };
  antenna(txX, 'TX', '#2de0c4');
  antenna(rxX, 'RX', '#a896ff');
  ctx.fillStyle = 'rgba(207,216,219,.85)'; ctx.textAlign = 'center'; ctx.font = '500 13.5px "IBM Plex Sans Variable", sans-serif';
  ctx.fillText(`${p.distanceM} m, ${fmtFreq(p.freqMHz)}, SNR ${sim.snrDb.toFixed(0)} dB`, W / 2, H - 16); ctx.textAlign = 'left';
}

function drawLinkWave(sim: LinkSimulation) {
  const { c: canvas, x: ctx } = view('link-wave');
  const W = canvas.width, H = canvas.height;
  ctx.fillStyle = '#0e1215'; ctx.fillRect(0, 0, W, H);
  const rows: [string, string][] = [
    ['Bits', '#2de0c4'], ['Sent', '#2de0c4'], ['Received', '#ffc24d'], ['Recovered', '#a896ff'],
  ];
  const rowH = H / 4;
  const n = Math.max(sim.bits.length, 8);
  const xFor = (i: number) => 104 + (i / n) * (W - 118);
  const rand = seededRng(7);
  rows.forEach(([label, color], r) => {
    const mid = rowH * r + rowH / 2;
    ctx.fillStyle = 'rgba(207,216,219,.8)'; ctx.font = '12px "IBM Plex Sans Variable", sans-serif';
    ctx.fillText(label, 8, mid + 4);
    ctx.strokeStyle = 'rgba(132,146,154,.16)';
    ctx.beginPath(); ctx.moveTo(100, mid); ctx.lineTo(W - 10, mid); ctx.stroke();
    ctx.strokeStyle = color; ctx.lineWidth = 2;
    ctx.beginPath();
    if (r === 0 || r === 3) {
      const bits = r === 0 ? sim.bits : sim.recoveredBits;
      bits.forEach((b, i) => {
        const y = mid - (b ? rowH * 0.3 : -rowH * 0.3);
        const x0 = xFor(i), x1 = xFor(i + 1);
        if (i === 0) ctx.moveTo(x0, y); else ctx.lineTo(x0, y);
        ctx.lineTo(x1, y);
        if (r === 3 && b !== sim.bits[i]) {
          ctx.save(); ctx.fillStyle = '#ff8a70';
          ctx.fillRect(x0, mid - rowH * 0.42, Math.max(2, x1 - x0), 3); ctx.restore();
        }
      });
    } else {
      const bps = sim.bitsPerSymbol;
      const total = sim.txSymbols.length * bps;
      for (let px = 0; px <= W - 118; px += 1) {
        const frac = px / (W - 118);
        const symIdx = Math.min(sim.txSymbols.length - 1, Math.floor(frac * sim.txSymbols.length));
        const sym = sim.txSymbols[symIdx];
        const t = frac * total;
        let v = 0;
        if (linkMod === 'ask') v = sym.i * Math.sin(t * Math.PI * 2);
        else if (linkMod === 'fsk') v = Math.sin(t * Math.PI * (sym.i > 0 ? 3.2 : 1.6));
        else v = sym.i * Math.sin(t * Math.PI * 2) + sym.q * Math.cos(t * Math.PI * 2) * 0.55;
        if (r === 2) {
          const ampRx = Math.max(0.08, Math.min(1, (sim.snrDb + 8) / 40));
          v = v * ampRx + (rand() + rand() - 1) * Math.min(0.85, 14 / Math.max(4, sim.snrDb + 14));
        }
        const y = mid - v * rowH * 0.34;
        if (px === 0) ctx.moveTo(104 + px, y); else ctx.lineTo(104 + px, y);
      }
    }
    ctx.stroke();
  });
}

function updateLink() {
  const msg = (input('link-msg').value || 'HI').toUpperCase().slice(0, 12);
  const sim = simulateLink(msg, linkParams());
  const p = linkParams();
  $('link-dist-read').textContent = `${p.distanceM} m`;
  $('link-noise-read').textContent = `+${p.noiseDb} dB`;
  $('link-int-read').textContent = `+${p.interferenceDb} dB`;
  const berFmt = sim.ber < 1e-9 ? '<1e-9' : sim.ber.toExponential(1);
  $('link-out').innerHTML =
    `TX 0 dBm → path loss ${sim.pathLossDb.toFixed(0)} dB → RX ${sim.rxPowerDbm.toFixed(0)} dBm · noise floor ${sim.noiseFloorDbm.toFixed(0)} dBm<br>` +
    `SNR <b>${sim.snrDb.toFixed(1)} dB</b> · ${MODULATION_INFO[linkMod].label} ${sim.bitsPerSymbol} bit${sim.bitsPerSymbol > 1 ? 's' : ''}/symbol · BER ≈ ${berFmt}<br>` +
    `sent “${msg}” → recovered “<b>${sim.recoveredText}</b>” · ${sim.bitErrors} bit error${sim.bitErrors === 1 ? '' : 's'} / ${sim.bits.length}`;
  $('link-teach').textContent = MODULATION_INFO[linkMod].note +
    ' Same message, same channel — denser modulations carry more bits per symbol but break first as SNR falls. Simplified channel; FSPL is exact.';
  document.querySelectorAll('.link-mod').forEach((b) =>
    b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.mod === linkMod)));
  drawLinkScene(sim);
  drawLinkWave(sim);
  return sim;
}
document.querySelectorAll('.link-mod').forEach((b) => b.addEventListener('click', () => {
  linkMod = (b as HTMLElement).dataset.mod as ModulationId;
  updateLink();
}));
['link-msg', 'link-dist', 'link-noise', 'link-int', 'link-obstacle', 'link-multipath']
  .forEach((id) => input(id).addEventListener('input', updateLink));
(document.getElementById('link-freq') as HTMLSelectElement).addEventListener('change', updateLink);
new IntersectionObserver((entries) => { linkVisible = entries[0].isIntersecting; })
  .observe(document.getElementById('link-canvas') as HTMLElement);
const linkLoop = () => {
  if (linkVisible && !document.hidden) {
    linkPhase = (linkPhase + 0.006) % 1;
    drawLinkScene(simulateLink((input('link-msg').value || 'HI').toUpperCase(), linkParams()));
  }
  requestAnimationFrame(linkLoop);
};
updateLink();
requestAnimationFrame(linkLoop);

/* ---------- FDM ---------- */
let fdmSelected = 'b';
function updateFdm() {
  const bw = Number(input('fdm-bw').value);
  const channels: FdmChannel[] = [
    { id: 'a', label: 'A', centerMHz: Number(input('fdm-a').value), bandwidthMHz: bw, active: input('fdm-a-on').checked },
    { id: 'b', label: 'B', centerMHz: Number(input('fdm-b').value), bandwidthMHz: bw, active: true },
    { id: 'c', label: 'C', centerMHz: Number(input('fdm-c').value), bandwidthMHz: bw, active: input('fdm-c-on').checked },
  ];
  const r = fdmModel(channels, fdmSelected);
  $('fdm-a-read').textContent = `${channels[0].centerMHz} MHz`;
  $('fdm-b-read').textContent = `${channels[1].centerMHz} MHz`;
  $('fdm-c-read').textContent = `${channels[2].centerMHz} MHz`;
  $('fdm-bw-read').textContent = `${bw} MHz`;
  const guards = r.perChannel.map((c) => `${c.id.toUpperCase()} guard ${c.guardMHz.toFixed(0)} MHz · rejection ${c.rejectionDb.toFixed(0)} dB`).join('<br>');
  $('fdm-out').innerHTML =
    `RX tuned to ${fdmSelected.toUpperCase()} · isolation ${r.isolationDb.toFixed(0)} dB · leakage ${r.leakageDb.toFixed(0)} dB<br>` +
    `SNR ${r.snrDb.toFixed(1)} dB · BER ≈ ${r.ber < 1e-9 ? '<1e-9' : r.ber.toExponential(1)}<br>${guards}<br><b>${r.verdict}</b>`;
  document.querySelectorAll('.fdm-rx').forEach((b) =>
    b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.ch === fdmSelected)));
  const { c: canvas, x: ctx } = view('fdm-canvas');
  const W = canvas.width, H = canvas.height;
  ctx.fillStyle = '#0e1215'; ctx.fillRect(0, 0, W, H);
  const fMin = 2395, fMax = 2485;
  const x = (f: number) => 36 + ((f - fMin) / (fMax - fMin)) * (W - 52);
  const sel = channels.find((c) => c.id === fdmSelected)!;
  ctx.fillStyle = 'rgba(45,224,196,.13)';
  ctx.fillRect(x(sel.centerMHz - bw / 2), 26, x(sel.centerMHz + bw / 2) - x(sel.centerMHz - bw / 2), H - 70);
  ctx.strokeStyle = 'rgba(45,224,196,.8)'; ctx.setLineDash([5, 4]);
  ctx.strokeRect(x(sel.centerMHz - bw / 2), 26, x(sel.centerMHz + bw / 2) - x(sel.centerMHz - bw / 2), H - 70);
  ctx.setLineDash([]);
  ctx.fillStyle = '#2de0c4'; ctx.font = '12px "IBM Plex Sans Variable", sans-serif';
  ctx.textAlign = 'center'; ctx.fillText(`Receiver listens to ${fdmSelected.toUpperCase()}`, x(sel.centerMHz), 19); ctx.textAlign = 'left';
  const colors: Record<string, string> = { a: '#63b7ff', b: '#2de0c4', c: '#a896ff' };
  for (const c of channels) {
    if (!c.active) continue;
    ctx.beginPath();
    for (let f = fMin; f <= fMax; f += 0.5) {
      const v = Math.exp(-Math.pow((f - c.centerMHz) / (bw / 2.4), 2));
      const y = H - 44 - v * (H - 110);
      if (f === fMin) ctx.moveTo(x(f), y); else ctx.lineTo(x(f), y);
    }
    ctx.strokeStyle = colors[c.id]; ctx.lineWidth = 2.6; ctx.stroke();
    ctx.fillStyle = colors[c.id];
    ctx.textAlign = 'center'; ctx.fillText(`${c.label}, ${c.centerMHz} MHz`, x(c.centerMHz), 44); ctx.textAlign = 'left';
  }
  ctx.fillStyle = 'rgba(207,216,219,.8)';
  ctx.textAlign = 'center';
  for (let f = 2400; f <= 2480; f += W < 500 ? 40 : 20) ctx.fillText(`${f} MHz`, x(f), H - 16);
  ctx.textAlign = 'left';
}
document.querySelectorAll('.fdm-rx').forEach((b) => b.addEventListener('click', () => {
  fdmSelected = (b as HTMLElement).dataset.ch ?? 'b';
  updateFdm();
}));
['fdm-a', 'fdm-b', 'fdm-c', 'fdm-bw', 'fdm-a-on', 'fdm-c-on']
  .forEach((id) => input(id).addEventListener('input', updateFdm));
updateFdm();

/* ---------- Beamforming (existing) ---------- */
const nEl = document.getElementById('beam-n') as HTMLInputElement;
const pEl = document.getElementById('beam-p') as HTMLInputElement;
const dEl = document.getElementById('beam-d') as HTMLInputElement;
const out = document.getElementById('beam-out') as HTMLElement;
const draw = () => {
  const { c: canvas, x: ctx } = view('beam-canvas');
  const N = Number(nEl.value), phase = Number(pEl.value) * Math.PI / 180, d = Number(dEl.value);
  (document.getElementById('beam-n-read') as HTMLElement).textContent = String(N);
  (document.getElementById('beam-p-read') as HTMLElement).textContent = `${pEl.value}°`;
  (document.getElementById('beam-d-read') as HTMLElement).textContent = `${d.toFixed(2)} λ`;
  const W = canvas.width, H = canvas.height, cx = W / 2, cy = H - 56, R = Math.min(W / 2 - 30, H - 110);
  ctx.fillStyle = '#0e1215'; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(132,146,154,.16)';
  for (const f of [0.33, 0.66, 1]) { ctx.beginPath(); ctx.arc(cx, cy, R * f, Math.PI, 2 * Math.PI); ctx.stroke(); }
  let peak = -90, peakVal = 0;
  const pts: [number, number][] = [];
  for (let deg = -90; deg <= 90; deg += 0.5) {
    const th = deg * Math.PI / 180;
    const psi = 2 * Math.PI * d * Math.sin(th) + phase;
    // Every element in phase: the ratio is 0/0 and its limit is 1.
    const s = Math.sin(psi / 2), v = Math.abs(s) < 1e-9 ? 1 : Math.min(1, Math.abs(Math.sin(N * psi / 2) / (N * s)));
    if (v > peakVal) { peakVal = v; peak = deg; }
    const rr = R * Math.pow(v, 0.6);
    pts.push([cx + rr * Math.sin(th), cy - rr * Math.cos(th)]);
  }
  ctx.beginPath(); ctx.moveTo(cx, cy);
  pts.forEach(([x, y]) => ctx.lineTo(x, y));
  ctx.closePath();
  ctx.fillStyle = 'rgba(168,150,255,.20)'; ctx.fill();
  ctx.strokeStyle = '#a896ff'; ctx.lineWidth = 2.4; ctx.stroke();
  for (let i = 0; i < N; i++) {
    const x = cx + (i - (N - 1) / 2) * 34;
    ctx.fillStyle = '#2de0c4'; ctx.beginPath(); ctx.arc(x, cy, 5, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(45,224,196,.6)'; ctx.beginPath(); ctx.moveTo(x, cy); ctx.lineTo(x, cy - 20); ctx.stroke();
  }
  ctx.fillStyle = 'rgba(207,216,219,.9)'; ctx.font = '13px "IBM Plex Sans Variable", sans-serif';
  ctx.fillText('−90°', cx - R - 6, cy + 22); if (Math.abs(peak) > 14) ctx.fillText('0°', cx - 6, cy - R - 12); ctx.fillText('+90°', cx + R - 26, cy + 22);
  ctx.fillStyle = '#ffc24d';
  ctx.textAlign = 'center'; ctx.fillText(`Beam at ${peak < 0 ? '−' : ''}${Math.abs(peak).toFixed(0)}°`, Math.max(48, Math.min(W - 48, cx + R * Math.sin(peak * Math.PI / 180))), cy - R * Math.cos(peak * Math.PI / 180) - 14); ctx.textAlign = 'left';
  out.textContent = `${N} elements · phase step ${pEl.value}° · spacing ${d.toFixed(2)}λ → main beam at ${peak.toFixed(0)}°` +
    (d > 0.5 ? ' · spacing > λ/2: watch grating lobes appear' : '');
};
[nEl, pEl, dEl].forEach((el) => el.addEventListener('input', draw));
draw();

/* ---------- one bench at a time ---------- */
const redraw: Record<string, () => void> = { antenna: updateAntenna, link: updateLink, channels: updateFdm, noise: updateNoise, qam: updateQam, beam: draw, resonance: jDraw, wifi: () => {} };
function showBench(): void {
  const wanted = location.hash.slice(1), name = wanted === 'bands' ? 'antenna' : wanted in redraw ? wanted : 'antenna';
  bench = name;
  document.querySelectorAll<HTMLElement>('.rf-bench').forEach((s) => { s.hidden = s.id !== name; });
  document.querySelectorAll<HTMLAnchorElement>('.rf-nav a').forEach((a) => {
    const on = a.hash === `#${name}`; if (on) { a.setAttribute('aria-current', 'true'); a.scrollIntoView({ block: 'nearest', inline: 'center' }); } else a.removeAttribute('aria-current');
  });
  redraw[name]();
  if (wanted) window.scrollTo(0, 0);
}
window.addEventListener('hashchange', showBench);
window.addEventListener('resize', () => redraw[bench]());
void document.fonts?.ready.then(() => redraw[bench]());
showBench();
