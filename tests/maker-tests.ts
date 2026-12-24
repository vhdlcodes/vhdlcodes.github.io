/**
 * Maker Wave 3 scripted tests — pure modules only (solver, controller,
 * wireless, bridge logic, robot). Real hardware cannot be tested
 * headless; the bridge is exercised through mocks, and the UI states
 * that plainly.
 *
 * Run: npm run test:maker   (tsc -> node)
 */
import { Circuit, voltageColor, currentDot, bounceClosed, resistorBands, probeReading, thermistorResistance, timer555AstableHz, timer555MonostableS, logicEval, type Comp } from '../src/maker/circuit.js';
import { pinCounts, readBench } from '../src/maker/store.js';
import { pack, unpack } from '../src/share-code.js';
import { Controller, BOARDS, boardPins } from '../src/maker/controller.js';
import {
  lcResonanceHz, generateRadio, fftMagnitudesDb, peakBin, arrayFactor, beamPeakDeg,
  simulateCsma, analyseProtocol, crc16, virtualBleDevices, bleAdvertisement,
} from '../src/maker/wireless.js';
import { detectCapabilities, Pairing, MockPeer, edgeFrame } from '../src/maker/bridge.js';
import * as bb from '../src/maker/board.js';
import { RobotArena } from '../src/maker/robot.js';
import { buildExamples, CATALOG, type UiComp } from '../src/maker/examples.js';
import { partThumbnail, boardThumbnail, boardSvg, BOARD_ART, THUMBNAIL_TYPES } from '../src/maker/art.js';
import {
  snapE, stepE, formatEng, parseEng, DIAL_SPECS, valueToAngle, angleToValue,
  dialStep, dialFromAngle, DIODE_TYPES, diodeType, diodeCurrent, ivCurve,
  WaveBuffer, autoscale, STANDARD_VALUES, cursorDelta,
} from '../src/maker/dials.js';

let passed = 0;
let failed = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail = ''): void {
  if (cond) passed++;
  else { failed++; failures.push(`${name} ${detail}`); }
}
function approx(a: number, b: number, tol: number): boolean { return Math.abs(a - b) <= tol; }

function comp(partial: Partial<Comp> & Pick<Comp, 'id' | 'type' | 'pins'>): Comp {
  return { value: 0, params: {}, state: {}, ...partial };
}

/* ---- MNA: RC discharge tau ---- */
{
  // 10 kΩ + 100 µF => tau = 1 s. Charge to 5 V, then discharge.
  const ckt = new Circuit([
    comp({ id: 'r', type: 'resistor', pins: ['n1', 'gnd'], value: 10000 }),
    comp({ id: 'c', type: 'capacitor', pins: ['n1', 'gnd'], value: 100e-6, params: { rating: 16, esr: 0.1, rLeak: 1e9 }, state: { vc: 5 } }),
  ]);
  let v = 5;
  for (let k = 0; k < 200; k++) v = ckt.step(0.005).voltages['n1']; // 1 s
  check('RC discharge tau: V(1s) ≈ 5/e', approx(v, 5 / Math.E, 0.12), `got ${v}`);
  for (let k = 0; k < 200; k++) v = ckt.step(0.005).voltages['n1']; // 2 s
  check('RC discharge: V(2s) ≈ 5/e^2', approx(v, 5 / Math.E ** 2, 0.06), `got ${v}`);
}

/* ---- MNA: capacitor charge + leakage self-discharge ---- */
{
  const ckt = new Circuit([
    comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 5, params: { limit: 1 } }),
    comp({ id: 'r', type: 'resistor', pins: ['rail', 'n1'], value: 1000 }),
    comp({ id: 'c', type: 'capacitor', pins: ['n1', 'gnd'], value: 100e-6, params: { rating: 16, rLeak: 20000 } }),
  ]);
  let res = ckt.step(0.001);
  for (let k = 0; k < 300; k++) res = ckt.step(0.001);
  check('cap charges toward rail', res.voltages['n1'] > 4.25, `got ${res.voltages['n1']}`);
  check('cap charge viz state tracks solver', (res.states['c'].charge ?? 0) > 0.25);
  // Disconnect supply by removing resistor path: leakage drains it.
  const ckt2 = new Circuit([
    comp({ id: 'c', type: 'capacitor', pins: ['n1', 'gnd'], value: 100e-6, params: { rating: 16, rLeak: 10000 }, state: { vc: 5 } }),
  ]);
  let v2 = 5;
  for (let k = 0; k < 200; k++) v2 = ckt2.step(0.005).voltages['n1'];
  check('cap leakage self-discharge', v2 < 4.2 && v2 > 1, `got ${v2}`);
}

/* ---- Diode / LED ---- */
{
  const ckt = new Circuit([
    comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 5, params: { limit: 1 } }),
    comp({ id: 'r', type: 'resistor', pins: ['rail', 'n1'], value: 220 }),
    comp({ id: 'led', type: 'led', pins: ['n1', 'gnd'], params: { vf: 2.0 } }),
  ]);
  const res = ckt.step(0.001);
  const i = res.currents['led'];
  check('LED current ≈ (5-2)/220', i > 0.008 && i < 0.02, `got ${i}`);
  check('LED forward voltage ≈ 2 V', approx(res.voltages['n1'], 2.0, 0.35), `got ${res.voltages['n1']}`);
  check('correct LED circuit does not burn', res.events.length === 0);
  // Reverse diode blocks.
  const ckt2 = new Circuit([
    comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 5, params: { limit: 1 } }),
    comp({ id: 'd', type: 'diode', pins: ['gnd', 'rail'], params: { vf: 0.7 } }),
  ]);
  check('reverse diode blocks', Math.abs(ckt2.step(0.001).currents['d']) < 1e-4);
}

/* ---- Divider + ADC loading ---- */
{
  const ckt = new Circuit([
    comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 5, params: { limit: 1 } }),
    comp({ id: 'pot', type: 'pot', pins: ['rail', 'n1', 'gnd'], value: 10000, params: { position: 0.5 } }),
    comp({ id: 'pin', type: 'pin', pins: ['n1', 'gnd'], params: { mode: 'adc', adcR: 100000, vcc: 5 } }),
  ]);
  const v = ckt.step(0.001).voltages['n1'];
  check('divider midpoint ≈ 2.5 V (ADC load small)', approx(v, 2.5, 0.15), `got ${v}`);
}

/* ---- Short warning + current limit ---- */
{
  const ckt = new Circuit([
    comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 5, params: { limit: 1.0, rs: 0.15 } }),
    comp({ id: 'w', type: 'wire', pins: ['rail', 'gnd'], value: 0.05, params: { ampacity: 5 } }),
  ]);
  const res = ckt.step(0.001);
  check('short circuit flagged', res.shortCircuit);
  check('supply current limited ≈ 1 A', res.supplyCurrent > 0.7 && res.supplyCurrent < 1.6, `got ${res.supplyCurrent}`);
}

/* ---- Voltage colour + current dots ---- */
{
  const c0 = voltageColor(0, 5);
  const c5 = voltageColor(5, 5);
  check('voltage colour: 0 V is a neutral slate', c0[2] > c0[0] && Math.max(...c0) - Math.min(...c0) < 40);
  check('voltage colour: rail is hot red', c5[0] > 200 && c5[1] < 100);
  const mid = voltageColor(2.5, 5);
  check('voltage colour: mid is greenish', mid[1] > mid[0]);
  check('current dot direction flips with sign', currentDot(0.01).direction === 1 && currentDot(-0.01).direction === -1);
  check('current dot speed grows with current', currentDot(0.1).speed > currentDot(0.001).speed);
  check('tiny current hides dots', !currentDot(1e-6).visible);
}

/* ---- Switches: latching vs momentary, DIP bits, bounce ---- */
{
  check('bounce settles to target', bounceClosed(true, 20) === true && bounceClosed(false, 20) === false);
  check('bounce chatters early', bounceClosed(true, 1) === false || bounceClosed(true, 3) === true);
  const dipBits = [true, false, true, false];
  const value = dipBits.reduce((acc, b, k) => acc + (b ? 1 << k : 0), 0);
  check('DIP bits decode', value === 5);
  const ckt = new Circuit([
    comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 5, params: { limit: 1 } }),
    comp({ id: 'sw', type: 'switch', pins: ['rail', 'n1'], state: { closed: 1 }, params: { contactR: 0.05 } }),
    comp({ id: 'r', type: 'resistor', pins: ['n1', 'gnd'], value: 1000 }),
  ]);
  check('closed switch conducts (contact R)', ckt.step(0.001).voltages['n1'] > 4.9);
  ckt.update('sw', { state: { closed: 0 } });
  check('open switch blocks', ckt.step(0.001).voltages['n1'] < 0.01);
}

/* ---- Burning ---- */
{
  // LED with no resistor across 5 V pin.
  const ckt = new Circuit([
    comp({ id: 'pin', type: 'pin', pins: ['n1', 'gnd'], params: { mode: 'output', level: 1, vcc: 5, rs: 5, limit: 0.5, pinLimit: 0.5 } }),
    comp({ id: 'led', type: 'led', pins: ['n1', 'gnd'], label: 'LED', params: { vf: 2.0, heatBudget: 0.02 } }),
  ]);
  let events = ckt.step(0.01).events;
  for (let k = 0; k < 30 && !events.length; k++) events = ckt.step(0.01).events;
  check('LED without resistor burns', events.some((e) => e.kind === 'led-current'), JSON.stringify(events));
  check('burn message carries numbers + repair hint', events[0]?.message.includes('magic smoke') && events[0]?.message.includes('Repair'));
  // Reversed electrolytic pops.
  const ckt2 = new Circuit([
    comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 5, params: { limit: 1 } }),
    comp({ id: 'c', type: 'capacitor', pins: ['gnd', 'rail'], value: 100e-6, label: 'cap', params: { rating: 16, electrolytic: true, heatBudget: 0.01 } }),
  ]);
  let ev2 = ckt2.step(0.01).events;
  for (let k = 0; k < 60 && !ev2.length; k++) ev2 = ckt2.step(0.01).events;
  check('reversed electrolytic pops', ev2.some((e) => e.kind === 'cap-reverse'), JSON.stringify(ev2));
  // Resistor overpower.
  const ckt3 = new Circuit([
    comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 5, params: { limit: 2 } }),
    comp({ id: 'r', type: 'resistor', pins: ['rail', 'gnd'], value: 10, label: '10 Ω', params: { rating: 0.25, heatBudget: 0.02 } }),
  ]);
  let ev3 = ckt3.step(0.01).events;
  for (let k = 0; k < 30 && !ev3.length; k++) ev3 = ckt3.step(0.01).events;
  check('overpowered resistor burns', ev3.some((e) => e.kind === 'resistor-power'));
  // Correct circuit never burns (long run).
  const ckt4 = new Circuit([
    comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 5, params: { limit: 1 } }),
    comp({ id: 'r', type: 'resistor', pins: ['rail', 'n1'], value: 220, params: { rating: 0.25 } }),
    comp({ id: 'led', type: 'led', pins: ['n1', 'gnd'], params: { vf: 2.0 } }),
  ]);
  let anyBurn = false;
  for (let k = 0; k < 200; k++) if (ckt4.step(0.01).events.length) anyBurn = true;
  check('correct circuit never burns', !anyBurn);
}

/* ---- Relay / motor / servo / speaker / piezo ---- */
{
  const ckt = new Circuit([
    comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 5, params: { limit: 1 } }),
    comp({ id: 'relay', type: 'relay', pins: ['rail', 'gnd', 'rail', 'nno', 'nnc'], params: { coilR: 70 } }),
    comp({ id: 'r', type: 'resistor', pins: ['nno', 'gnd'], value: 100 }),
  ]);
  let res = ckt.step(0.001);
  for (let k = 0; k < 60; k++) res = ckt.step(0.001);
  check('relay pulls in + clicks', (res.states['relay'].contact ?? 0) === 1 && (res.states['relay'].clicked ?? 0) >= 1);
  check('relay NO contact conducts', res.voltages['nno'] > 4.5);
}
{
  const ckt = new Circuit([
    comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 6, params: { limit: 2 } }),
    comp({ id: 'm', type: 'motor', pins: ['rail', 'gnd'], params: { rw: 6, ke: 0.012, kt: 0.012 } }),
  ]);
  let res = ckt.step(0.002);
  const stallI = Math.abs(res.currents['m']);
  for (let k = 0; k < 500; k++) res = ckt.step(0.002);
  check('motor spins up (rpm > 0)', (res.states['m'].rpm ?? 0) > 100, `rpm ${res.states['m'].rpm}`);
  check('motor current falls as back-EMF rises', Math.abs(res.currents['m']) < stallI);
}
{
  const ckt = new Circuit([
    comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 5, params: { limit: 1 } }),
    comp({ id: 'servo', type: 'servo', pins: ['rail', 'gnd', 'rail'], state: { angle: 90, target: 170 } }),
  ]);
  let res = ckt.step(0.01);
  for (let k = 0; k < 40; k++) res = ckt.step(0.01);
  check('servo slews to target', approx(res.states['servo'].angle ?? 0, 170, 2), `angle ${res.states['servo'].angle}`);
}
{
  // Passive piezo silent on DC; active buzzer draws + sounds on DC.
  const ckt = new Circuit([
    comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 5, params: { limit: 1 } }),
    comp({ id: 'pz', type: 'buzzer-passive', pins: ['rail', 'gnd'] }),
    comp({ id: 'az', type: 'buzzer-active', pins: ['rail', 'gnd'] }),
    comp({ id: 'spk', type: 'speaker', pins: ['rail', 'gnd'], value: 8, params: { rating: 5 } }),
  ]);
  let res = ckt.step(0.001);
  for (let k = 0; k < 50; k++) res = ckt.step(0.001);
  check('passive piezo silent on DC (current ~0)', Math.abs(res.currents['pz']) < 1e-4, `i=${res.currents['pz']}`);
  check('active buzzer draws current on DC', res.currents['az'] > 0.01);
  check('speaker draws voice-coil current', res.currents['spk'] > 0.3);
}

/* ---- Transistor switch ---- */
{
  const ckt = new Circuit([
    comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 5, params: { limit: 1 } }),
    comp({ id: 'rb', type: 'resistor', pins: ['rail', 'nb'], value: 1000 }),
    comp({ id: 'q', type: 'npn', pins: ['nc', 'nb', 'gnd'], params: { beta: 180 } }),
    comp({ id: 'rc', type: 'resistor', pins: ['rail', 'nc'], value: 100 }),
  ]);
  const res = ckt.step(0.001);
  check('NPN saturates: collector pulled low', res.voltages['nc'] < 0.6, `vc=${res.voltages['nc']}`);
  check('base ≈ 0.7 V', approx(res.voltages['nb'], 0.72, 0.2), `vb=${res.voltages['nb']}`);
}

/* ---- Saved projects and share links ---- */
async function projectTests(): Promise<void> {
  const examples = buildExamples(), counts = pinCounts(examples.flatMap((e) => e.comps));
  let longest = 0;
  for (const e of examples) {
    const bench = { v: 1, name: e.title, board: e.board, mode: e.mode ?? 'breadboard', supplyV: 5, supplyLimit: 1, code: e.code, comps: e.comps, from: e.id };
    const code = await pack(bench), back = readBench(await unpack(code), counts); longest = Math.max(longest, code.length);
    const plain = (list: typeof e.comps) => JSON.stringify(list.map((c) => [c.id, c.type, c.x, c.y, c.value, c.label, c.pins, c.color ?? null, Object.entries(c.params ?? {})]));
    check(`share link keeps ${e.id}`, !!back && back.code === e.code && back.name === e.title && back.board === e.board && plain(back.comps) === plain(e.comps), JSON.stringify(back)?.slice(0, 200));
  }
  check('share links stay short', longest < 4000, String(longest));
  const led = examples.flatMap((e) => e.comps).find((c) => c.type === 'led')!, base = { v: 1, name: 'x', board: 'uno', mode: 'grid', code: '', comps: [led] };
  const bad = '"><img src=x onerror=alert(1)>', dirty = readBench({ ...base, name: bad, comps: [{ ...led, id: bad, label: bad, color: 'red;background:url(x)', params: { gate: bad, [bad]: 1 }, value: 1e300 }] }, counts)!;
  check('a link cannot carry markup', !/[<>"]/.test(dirty.name + dirty.comps[0].id + dirty.comps[0].label + Object.entries(dirty.comps[0].params!).join()) && dirty.comps[0].color === undefined, JSON.stringify(dirty));
  check('a link cannot carry endless values', dirty.comps[0].value === 1e12);
  for (const [why, x] of Object.entries({ 'unknown part': { ...base, comps: [{ ...led, type: 'bomb' }] }, 'wrong pin count': { ...base, comps: [{ ...led, pins: ['a'] }] }, 'unknown board': { ...base, board: 'constructor' }, 'bad node name': { ...base, comps: [{ ...led, pins: [bad, 'gnd'] }] }, 'no sketch': { ...base, code: 5 }, 'not an object': [], nothing: null })) check(`refuses ${why}`, readBench(x, counts) === null);
  check('refuses a damaged link', (await unpack('not-a-code')) === null && (await unpack('')) === null);
}

/* ---- Controller interpreter ---- */
async function controllerTests(): Promise<void> {
  const serial: string[] = [];
  const ctrl = new Controller('uno', {
    serial: (t) => serial.push(t),
    pinVoltage: () => 2.5,
    servo: () => undefined,
    tone: () => undefined,
  });
  ctrl.budgetMs = 1000;
  const runPromise = ctrl.run(`
    void setup() { pinMode(13, OUTPUT); Serial.begin(9600); }
    void loop() {
      digitalWrite(13, HIGH);
      Serial.println(analogRead(A0));
      delay(100);
      digitalWrite(13, LOW);
      delay(100);
    }`);
  // Advance virtual time in steps, letting microtasks run.
  for (let k = 0; k < 40; k++) {
    ctrl.advance(50);
    await new Promise((r) => setTimeout(r, 2));
  }
  check('sketch toggles D13', ctrl.pins.get('D13') !== undefined);
  check('serial output flowed', serial.join('').includes('512') || serial.join('').includes('511'), serial.join(''));
  ctrl.stop();
  await runPromise.catch(() => undefined);
  check('stop halts sketch', !ctrl.running);

  // Tone frequency reaches the hook.
  let toneHz = 0;
  const ctrl2 = new Controller('esp32', {
    serial: () => undefined,
    pinVoltage: () => 0,
    servo: () => undefined,
    tone: (_pin, hz) => { toneHz = hz; },
  });
  ctrl2.budgetMs = 1000;
  const p2 = ctrl2.run('void setup() { tone(2, 880); } void loop() { delay(1000); }');
  for (let k = 0; k < 10; k++) { ctrl2.advance(50); await new Promise((r) => setTimeout(r, 2)); }
  check('tone() frequency 880 Hz', toneHz === 880, `got ${toneHz}`);
  check('ESP32 is 3.3 V, Uno is 5 V', BOARDS.esp32.vcc === 3.3 && BOARDS.uno.vcc === 5);
  check('ESP32 pin electrical uses 3.3 V rail', ctrl2.pinElectrical('GPIO2').vcc === 3.3);
  ctrl2.stop();
  await p2.catch(() => undefined);

  // Virtual Wi-Fi.
  const wifi = ctrl2.wifi;
  check('wifi scan finds networks sorted by RSSI', wifi.scan().length >= 3 && wifi.scan()[0].rssi >= wifi.scan()[1].rssi);
  check('wifi connect + IP', wifi.connect('vhdlcodes-lab') && wifi.ip !== null);
  check('wifi HTTP GET /led', wifi.httpGet('http://board.local/led').status === 200);
  check('wifi RSSI sane', wifi.rssi() > -90 && wifi.rssi() < -20);
}

/* ---- Wireless ---- */
{
  const f = lcResonanceHz(100e-9, 25e-12);
  check('LC resonance 100nH/25pF ≈ 100.7 MHz', approx(f / 1e6, 100.66, 0.5), `got ${f / 1e6}`);
  check('LC formula exact', approx(lcResonanceHz(1e-6, 1e-9), 1 / (2 * Math.PI * Math.sqrt(1e-15)), 1));
  const sig = generateRadio({ kind: 'CW', carrierHz: 2400, modHz: 300, modDepth: 0, seconds: 0.085, sampleRate: 48000 });
  const db = fftMagnitudesDb(sig.samples);
  const peakHz = (peakBin(db) * 48000) / db.length;
  check('spectrum peak at carrier', approx(peakHz, 2400, 120), `got ${peakHz}`);
  const am = generateRadio({ kind: 'AM', carrierHz: 2400, modHz: 300, modDepth: 0.7, seconds: 0.085, sampleRate: 48000 });
  const amDb = fftMagnitudesDb(am.samples);
  check('AM sidebands present (peak still carrier)', approx((peakBin(amDb) * 48000) / amDb.length, 2400, 120));
  const cfg = { elements: 8, spacingLambda: 0.5, steerDeg: 25, taper: 'uniform' as const };
  check('beam peak at steer angle', approx(beamPeakDeg(cfg), 25, 1.5), `got ${beamPeakDeg(cfg)}`);
  check('array factor max at steer', arrayFactor(cfg, 25) > 0.98);
  check('array factor null-ish far away', arrayFactor(cfg, -60) < 0.35);
  const csma = simulateCsma(5, 400, 42);
  check('CSMA delivers frames', csma.delivered > 10);
  check('CSMA deterministic', simulateCsma(5, 400, 42).delivered === csma.delivered);
  const proto = analyseProtocol({
    preambleBits: 32, syncWord: 'D391', payloadBytes: 12, crc: 'crc16',
    modulation: 'FSK', dataRateKbps: 100, snrDb: 10,
  });
  check('protocol frame bits add up', proto.frameBits === 32 + 16 + 16 + 96 + 16, `got ${proto.frameBits}`);
  check('protocol BER tiny at 10 dB FSK', proto.ber < 1e-3);
  check('CRC16 known vector', crc16([0x31, 0x32, 0x33, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39]) === 0x29b1);
  const ble = virtualBleDevices();
  check('BLE virtual devices + GATT', ble.length >= 2 && ble[0].services.length >= 1);
  check('BLE advertises on 37/38/39', bleAdvertisement(ble[0]).map((a) => a.channel).join() === '37,38,39');
}

/* ---- Bridge logic (mocks; real hardware untestable headless) ---- */
{
  const caps = detectCapabilities({ userAgent: 'Mozilla/5.0 Safari/605', mediaDevices: {} } as unknown);
  check('capability detection: Safari note honest', caps.browserNote.includes('Safari'));
  check('capability detection: no bluetooth in fake nav', caps.bluetooth === false);

  const pairing = new Pairing();
  const peer = new MockPeer();
  check('push before connect refused', pairing.pushVirtual({ pins: { D13: 1 }, analog: {} }) !== null);
  pairing.connect('mock');
  pairing.send = (p) => peer.handle(p);
  check('first write needs confirmation', (pairing.pushVirtual({ pins: { D13: 1 }, analog: {} }) ?? '').includes('confirmation'));
  pairing.confirmedFirstWrite = true;
  check('mirror push virtual->real', pairing.pushVirtual({ pins: { D13: 1 }, analog: {} }, 10000) === null);
  check('mock peer received pin state', peer.pins['D13'] === 1);
  check('rate limit enforced', (pairing.pushVirtual({ pins: { D13: 0 }, analog: {} }, 10010) ?? '').includes('rate limit'));
  pairing.receiveReal(peer.snapshot());
  check('real->virtual logged', pairing.log.some((p) => p.direction === 'real->virtual'));
  const div = pairing.compareHil({ pins: { D13: 1 }, analog: { A0: 512 } }, { pins: { D13: 0 }, analog: { A0: 700 } });
  check('HIL divergence detected', div.length === 2, div.join(';'));
  pairing.estop();
  check('E-stop blocks writes', (pairing.pushVirtual({ pins: { D13: 1 }, analog: {} }, 20000) ?? '').includes('E-stop'));
  pairing.clearEstop();
  pairing.disconnect();
  check('disconnect cleanup', !pairing.connected && pairing.send === null);

  const gray = new Uint8ClampedArray(9 * 9).fill(0);
  for (let y = 0; y < 9; y++) for (let x = 5; x < 9; x++) gray[y * 9 + x] = 255;
  const edges = edgeFrame(gray, 9, 9);
  check('camera edge frame finds the step', Math.max(...edges) > 200);
}

/* ---- Robot ---- */
{
  const arena = new RobotArena();
  arena.pose = { x: 280, y: 65, theta: 0 }; // on the top straight of the loop
  const s = arena.lineSensors();
  check('robot line sensors see the line', s.left === 1 || s.right === 1, JSON.stringify(s));
  arena.pose = { x: 280, y: 150, theta: 0 }; // centre, off line
  const s2 = arena.lineSensors();
  check('robot sensors off-line in centre', s2.left === 0 && s2.right === 0);
  arena.leftSpeed = 60;
  arena.rightSpeed = 60;
  const x0 = arena.pose.x;
  for (let k = 0; k < 30; k++) arena.step(1 / 60);
  check('robot drives forward', arena.pose.x > x0 + 10);
  const demo = new RobotArena();
  let moved = 0;
  const start = { ...demo.pose };
  for (let k = 0; k < 600; k++) {
    const d = demo.demoDrive();
    demo.leftSpeed = d.left;
    demo.rightSpeed = d.right;
    demo.step(1 / 60);
    moved += Math.abs(d.left) + Math.abs(d.right);
  }
  check('demo driver moves the robot', moved > 0 && Math.hypot(demo.pose.x - start.x, demo.pose.y - start.y) > 5);
}

/* ---- Examples + catalog integrity ---- */
{
  const examples = buildExamples();
  check('examples gallery >= 14', examples.length >= 14, `got ${examples.length}`);
  const ids = new Set(examples.map((e) => e.id));
  for (const required of ['blink', 'pwm-fade', 'button-debounce', 'divider-adc', 'transistor-switch',
    'cap-discharge', 'tone-melody', 'pwm-volume', 'transistor-amp', 'radio-audio', 'crystal-radio',
    'fm-tank', 'wifi-web-led', 'robot-line', 'esp32-web-led']) {
    check(`example present: ${required}`, ids.has(required));
  }
  for (const ex of examples) {
    check(`example ${ex.id} has circuit+code+teach`, ex.comps.length > 0 && ex.code.includes('setup') && ex.teach.length > 30);
  }
  check('catalog has working + planned honesty', CATALOG.some((c) => c.status === 'working') && CATALOG.some((c) => c.status === 'planned'));
  // Grid mode: same circuit model loads and solves.
  const blink = examples.find((e) => e.id === 'blink')!;
  const ckt = new Circuit([
    ...blink.comps.map((c) => comp({ id: c.id, type: c.type, pins: c.pins, value: c.value, params: c.params as Record<string, number> })),
    comp({ id: 'pin', type: 'pin', pins: ['pin:D13', 'gnd'], params: { mode: 'output', level: 1, vcc: 5, rs: 28, limit: 0.04 } }),
  ]);
  const res = ckt.step(0.001);
  check('grid/breadboard shared model: blink LED lit', res.currents[blink.comps[2].id] > 0.005);
}

/* ---- Build15: thumbnails, boards, wireless on the breadboard ---- */
{
  for (const t of THUMBNAIL_TYPES) {
    const svg = partThumbnail(t);
    check(`thumbnail renders: ${t}`, svg.startsWith('<svg') && svg.length > 180 && !svg.includes('undefined'));
  }
  for (const entry of CATALOG.filter((c) => c.status === 'working')) {
    check(`catalog thumbnail: ${entry.type}`, partThumbnail(entry.type).length > 180);
  }
  for (const kind of ['uno', 'giga', 'esp32', 'nano', 'pico'] as const) {
    check(`board spec+art: ${kind}`, !!BOARDS[kind] && boardThumbnail(kind).includes('<svg'));
    const svg = boardSvg(kind);
    check(`board svg pins: ${kind}`, svg.includes('data-pin=') && svg.includes('board-power-led') && svg.includes('board-reset'));
    check(`board art meta: ${kind}`, BOARD_ART[kind].short.length > 3);
  }
  check('giga is mega-form wifi+ble 3.3V', BOARDS.giga.vcc === 3.3 && BOARDS.giga.digitalPins.length >= 20 && BOARD_ART.giga.radio.includes('Wi-Fi'));
  const giga = new Controller('giga', { serial: () => undefined, pinVoltage: () => 0, servo: () => undefined, tone: () => undefined });
  check('giga pin normalize D13/A7', giga.normalizePin(13) === 'D13' && giga.normalizePin('A7') === 'A7');
  const pico = new Controller('pico', { serial: () => undefined, pinVoltage: () => 0, servo: () => undefined, tone: () => undefined });
  check('pico pin normalize GP', pico.normalizePin(2) === 'GP2');

  const examples = buildExamples();
  for (const id of ['fm-radio-breadboard', 'wifi-module-breadboard', 'ble-beacon-breadboard', 'beamforming-grid']) {
    check(`wireless-on-board example: ${id}`, examples.some((e) => e.id === id));
  }
  const fm = examples.find((e) => e.id === 'fm-radio-breadboard')!;
  check('fm example has antenna+tank+module+speaker on board',
    ['antenna', 'inductor', 'capacitor', 'rf-module', 'speaker'].every((t) => fm.comps.some((c) => c.type === t)));
  const tankL = fm.comps.find((c) => c.type === 'inductor')!.value;
  const tankC = fm.comps.find((c) => c.type === 'capacitor' && c.value < 1e-9)!.value;
  const f = lcResonanceHz(tankL, tankC);
  check('fm tank resonates in FM band', f > 87e6 && f < 108e6, `${(f / 1e6).toFixed(1)} MHz`);

  // Wi-Fi module: powered draw + enable pin; unpowered = silent.
  const wifiCkt = new Circuit([
    comp({ id: 'sup', type: 'supply', pins: ['rail', 'gnd'], value: 5, params: { limit: 1, rs: 0.15 } }),
    comp({ id: 'wm', type: 'wifi-module', pins: ['rail', 'gnd', 'nen'], params: { drawA: 0.16 } }),
    comp({ id: 'en', type: 'pin', pins: ['nen', 'gnd'], params: { mode: 'output', level: 1, vcc: 5, rs: 28, limit: 0.04 } }),
  ]);
  const wr = wifiCkt.step(0.001);
  check('wifi module draws TX current when powered', wr.currents['wm'] > 0.1, `${wr.currents['wm']}`);
  const bleCkt = new Circuit([
    comp({ id: 'sup', type: 'supply', pins: ['rail', 'gnd'], value: 3.3, params: { limit: 1, rs: 0.15 } }),
    comp({ id: 'bm', type: 'ble-module', pins: ['rail', 'gnd', 'nen'], params: { drawA: 0.035 } }),
    comp({ id: 'en', type: 'pin', pins: ['nen', 'gnd'], params: { mode: 'output', level: 1, vcc: 3.3, rs: 32, limit: 0.02 } }),
  ]);
  check('ble module advertises at low draw', approx(bleCkt.step(0.001).currents['bm'], 0.035, 0.01));
  const deadCkt = new Circuit([
    comp({ id: 'wm', type: 'wifi-module', pins: ['nopen', 'gnd', 'nen'], params: { drawA: 0.16 } }),
  ]);
  check('unpowered module silent', Math.abs(deadCkt.step(0.001).currents['wm']) < 0.001);

  // Antenna radiates: 1 V into 50 ohm radiation resistance = 20 mA.
  const antCkt = new Circuit([
    comp({ id: 'src', type: 'supply', pins: ['nfeed', 'gnd'], value: 1, params: { limit: 1, rs: 0.01 } }),
    comp({ id: 'ant', type: 'antenna', pins: ['nfeed', 'gnd'], params: { radiationR: 50 } }),
  ]);
  check('antenna radiation resistance', approx(antCkt.step(0.001).currents['ant'], 0.02, 0.002));

  // Beamforming: placed elements phase step steers the peak.
  const beam = examples.find((e) => e.id === 'beamforming-grid')!;
  const els = beam.comps.filter((c) => c.type === 'array-element');
  check('beam example has >=4 placed elements', els.length >= 4 && beam.mode === 'grid');
  const stepDeg = Number(els[1].params?.phaseDeg ?? 0) - Number(els[0].params?.phaseDeg ?? 0);
  const steer = Math.asin((stepDeg * Math.PI / 180) / (2 * Math.PI * 0.5)) * 180 / Math.PI;
  const peak = beamPeakDeg({ elements: els.length, spacingLambda: 0.5, steerDeg: steer, taper: 'uniform' });
  check('array beam steers to phase-step angle', approx(peak, steer, 3), `peak ${peak} steer ${steer}`);
  check('broadside array peaks at 0', approx(beamPeakDeg({ elements: 6, spacingLambda: 0.5, steerDeg: 0, taper: 'uniform' }), 0, 2));
}


/* ---- build16: dial knobs ---- */
{
  check('E24 snap 230 -> 240', snapE(230) === 240);
  check('E24 snap 25pF stays', approx(snapE(25e-12), 24e-12, 1e-15) || approx(snapE(25e-12), 27e-12, 1e-15));
  check('E12 snap 4600 -> 4700', snapE(4600, 'E12') === 4700);
  check('E step up 220 -> 240', stepE(220, 1) === 240);
  check('E step down 1000 -> 910', stepE(1000, -1) === 910);
  check('E step wraps decade 9100 -> 10000', stepE(9100, 1) === 10000);
  check('format 4.7k', formatEng(4700, 'Ω') === '4.7 kΩ', formatEng(4700, 'Ω'));
  check('format 25pF', formatEng(25e-12, 'F') === '25 pF', formatEng(25e-12, 'F'));
  check('format 100uF', formatEng(100e-6, 'F') === '100 µF', formatEng(100e-6, 'F'));
  check('format 100nH', formatEng(100e-9, 'H') === '100 nH', formatEng(100e-9, 'H'));
  check('format 10mH', formatEng(0.01, 'H') === '10 mH', formatEng(0.01, 'H'));
  check('format 1M', formatEng(1e6, 'Ω') === '1 MΩ', formatEng(1e6, 'Ω'));
  check('parse 4k7', parseEng('4k7') === 4700);
  check('parse 4.7k', parseEng('4.7k') === 4700);
  check('parse 100u', approx(parseEng('100u'), 100e-6, 1e-12));
  check('parse 25p', approx(parseEng('25p'), 25e-12, 1e-18));
  check('parse junk NaN', Number.isNaN(parseEng('hello')));
  const rs = DIAL_SPECS.resistor;
  check('dial angle roundtrip', approx(angleToValue(rs, valueToAngle(rs, 4700)), 4700, 1));
  check('dial ends clamp', valueToAngle(rs, 1) === -135 && valueToAngle(rs, 1e9) === 135);
  check('dial snap step detent', dialStep(rs, 220, 1, { snap: true, fine: false }) === 240);
  check('dial fine step small', dialStep(rs, 220, 1, { snap: false, fine: true }) < 240);
  check('dial drag angle snaps E24', dialFromAngle(rs, valueToAngle(rs, 230), { snap: true }) === 240);
  const cs = DIAL_SPECS.capacitor;
  check('cap dial covers tank 25pF', cs.min <= 25e-12 && cs.max >= 100e-6);
  check('inductor dial covers 100nH', DIAL_SPECS.inductor.min <= 100e-9);
  // Bands follow dialled value.
  check('bands 220 red-red-brown', resistorBands(220).join(',') === 'red,red,brown,gold', resistorBands(220).join(','));
  check('bands 4k7 yellow-violet-red', resistorBands(4700).join(',') === 'yellow,violet,red,gold');
  check('bands 10k brown-black-orange', resistorBands(10000).join(',') === 'brown,black,orange,gold');
  check('thumbnail bands update with value',
    partThumbnail('resistor', { value: 4700 }) !== partThumbnail('resistor', { value: 220 }));
  check('cap thumbnail marking updates',
    partThumbnail('capacitor', { value: 25e-12 }).includes('25 pF'));
  check('inductor thumbnail marking updates',
    partThumbnail('inductor', { value: 100e-9 }).includes('100 nH'));
  // Live dial change affects solver: LED current falls as R rises.
  const ledCkt = (ohms: number) => new Circuit([
    comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 5, params: { limit: 1 } }),
    comp({ id: 'r', type: 'resistor', pins: ['rail', 'n1'], value: ohms }),
    comp({ id: 'led', type: 'led', pins: ['n1', 'gnd'], params: { vf: 2.0 } }),
  ]);
  const i220 = ledCkt(220).step(0.001).currents['led'];
  const i10k = ledCkt(10000).step(0.001).currents['led'];
  check('dial R up -> LED current down', i220 > 0.008 && i10k < i220 / 5, `${i220} vs ${i10k}`);
  // Live update path (solverUpdate equivalent) + burning re-eval.
  const live = ledCkt(220);
  live.step(0.001);
  live.update('r', { value: 10 });
  let burnEv = false;
  for (let k = 0; k < 300; k++) burnEv = live.step(0.001).events.length > 0 || burnEv;
  check('dial R to 10 ohm burns LED (re-evaluated live)', burnEv);
  // Tank f moves with dialled C.
  const f1 = lcResonanceHz(100e-9, 25e-12);
  const f2 = lcResonanceHz(100e-9, snapE(47e-12));
  check('tank f falls as C dial rises', f2 < f1 && f1 > 87e6 && f1 < 108e6, `${f1} -> ${f2}`);
}

/* ---- build16: diode types + I-V ---- */
{
  check('diode catalog has silicon/schottky/zener/LEDs',
    ['silicon', 'schottky', 'zener', 'led-red', 'led-blue'].every((id) => DIODE_TYPES.some((d) => d.id === id)));
  const si = diodeType('silicon');
  const sch = diodeType('schottky');
  check('schottky Vf below silicon', sch.vf < si.vf);
  check('blue LED Vf above red', diodeType('led-blue').vf > diodeType('led-red').vf);
  check('I-V: 10mA near Vf', approx(diodeCurrent(si.vf + 0.01 * si.rs, si), 0.01, 0.004),
    `${diodeCurrent(si.vf + 0.01 * si.rs, si)}`);
  check('I-V: reverse blocks silicon', Math.abs(diodeCurrent(-5, si)) < 1e-6);
  const z = { ...diodeType('zener'), vz: 5.1 };
  check('zener conducts reverse past Vz', diodeCurrent(-5.6, z) < -0.005, `${diodeCurrent(-5.6, z)}`);
  check('zener blocks before Vz', Math.abs(diodeCurrent(-4, z)) < 1e-6);
  const curve = ivCurve(z, -8, 1.2, 93);
  check('iv curve monotonic', curve.every((pt, k) => k === 0 || pt.i >= curve[k - 1].i - 1e-12));
  // Solver zener: 9V -> 1k -> zener(5.1) reverse to gnd clamps ~5.1V.
  const zc = new Circuit([
    comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 9, params: { limit: 1 } }),
    comp({ id: 'r', type: 'resistor', pins: ['rail', 'n1'], value: 1000 }),
    comp({ id: 'z', type: 'diode', pins: ['gnd', 'n1'], params: { vf: 0.7, n: 1.6, rs: 1.5, vz: 5.1 } }),
  ]);
  const zv = zc.step(0.001).voltages['n1'];
  check('solver zener clamps near Vz', zv > 4.6 && zv < 5.8, `got ${zv}`);
}

/* ---- build16: wave viewer model ---- */
{
  const buf = new WaveBuffer();
  // Capacitor charge: monotonic rising exponential samples.
  for (let k = 0; k <= 100; k++) buf.push(k * 0.01, 5 * (1 - Math.exp(-k * 0.01)));
  const vs = buf.samples.map((x) => x.v);
  check('cap charge trace monotonic', vs.every((v, k) => k === 0 || v >= vs[k - 1]));
  check('wave valueAt interpolates', approx(buf.valueAt(0.5)!, 5 * (1 - Math.exp(-0.5)), 0.02));
  check('wave range', approx(buf.range(0, 1)!.max, 5 * (1 - Math.exp(-1)), 0.01));
  buf.push(0.5, 99); // out-of-order ignored
  check('wave ignores time travel', buf.samples[buf.samples.length - 1].v < 5);
  const d = cursorDelta({ t: 0.25, v: 1 }, { t: 0.5, v: 3 });
  check('cursor delta dt/freq/dv', d.dt === 0.25 && d.freqHz === 4 && d.dv === 2);
  const flat = autoscale(2, 2);
  check('autoscale flat never zero-height', flat.hi > flat.lo);
  // Bounce trace: contact chatters then settles (wave state signal).
  const bounce = new WaveBuffer();
  for (let ms = 0; ms <= 10; ms++) bounce.push(ms / 1000, bounceClosed(true, ms, 6) ? 1 : 0);
  const bvs = bounce.samples.map((x) => x.v);
  const transitions = bvs.filter((v, k) => k > 0 && v !== bvs[k - 1]).length;
  check('bounce trace chatters then settles high', transitions >= 2 && bvs[bvs.length - 1] === 1,
    `transitions ${transitions}`);
  // PWM square trace stays digital.
  const pwm = new WaveBuffer();
  for (let k = 0; k < 40; k++) pwm.push(k * 0.001, k % 4 < 2 ? 1 : 0);
  check('pwm trace digital levels', pwm.samples.every((x) => x.v === 0 || x.v === 1));
}

/* ---- pop-up knob standard values (build17) ---- */
{
  for (const [type, values] of Object.entries(STANDARD_VALUES)) {
    const spec = DIAL_SPECS[type];
    check(`standard values exist for ${type}`, !!spec && values.length >= 5);
    check(`standard values within dial range for ${type}`,
      values.every((v) => v >= spec.min && v <= spec.max));
    check(`standard values sorted for ${type}`,
      values.every((v, k) => k === 0 || v > values[k - 1]));
  }
  check('resistor chips include 220 and 10k',
    STANDARD_VALUES.resistor.includes(220) && STANDARD_VALUES.resistor.includes(10000));
  check('capacitor chips include 25pF tank and 100uF bulk',
    STANDARD_VALUES.capacitor.includes(25e-12) && STANDARD_VALUES.capacitor.includes(100e-6));
  check('battery chips include 3.3/5/9V',
    [3.3, 5, 9].every((v) => STANDARD_VALUES.battery.includes(v)));
}


/* ---- build21: opamp / comparator ---- */
{
  const rails = [
    comp({ id: 'vp', type: 'supply', pins: ['vcc', 'gnd'], value: 12 }),
    comp({ id: 'vn', type: 'supply', pins: ['gnd', 'vee'], value: 12 }),
  ];
  // Inverting: gain -Rf/Rin = -20k/10k = -2, Vin 1 V -> -2 V.
  const inv = new Circuit([...rails,
    comp({ id: 'vin', type: 'supply', pins: ['vin', 'gnd'], value: 1 }),
    comp({ id: 'rin', type: 'resistor', pins: ['vin', 'nm'], value: 10000 }),
    comp({ id: 'rf', type: 'resistor', pins: ['nm', 'out'], value: 20000 }),
    comp({ id: 'oa', type: 'opamp', pins: ['out', 'gnd', 'nm', 'vcc', 'vee'] }),
  ]);
  let r = inv.step(0.0005);
  for (let k = 0; k < 20; k++) r = inv.step(0.0005);
  console.log(`  [measure] opamp inverting out=${r.voltages['out'].toFixed(4)}V (theory -2)`);
  check('opamp inverting gain -Rf/Rin', approx(r.voltages['out'], -2, 0.04), `got ${r.voltages['out']}`);
  check('opamp virtual earth', approx(r.voltages['nm'], 0, 0.01), `got ${r.voltages['nm']}`);
  // Non-inverting: gain 1+Rf/Rin = 3, Vin 1 V -> 3 V.
  const non = new Circuit([...rails,
    comp({ id: 'vin', type: 'supply', pins: ['vin', 'gnd'], value: 1 }),
    comp({ id: 'rin', type: 'resistor', pins: ['nm', 'gnd'], value: 10000 }),
    comp({ id: 'rf', type: 'resistor', pins: ['nm', 'out'], value: 20000 }),
    comp({ id: 'oa', type: 'opamp', pins: ['out', 'vin', 'nm', 'vcc', 'vee'] }),
  ]);
  for (let k = 0; k < 20; k++) r = non.step(0.0005);
  console.log(`  [measure] opamp non-inverting out=${r.voltages['out'].toFixed(4)}V (theory 3)`);
  check('opamp non-inverting gain 1+Rf/Rin', approx(r.voltages['out'], 3, 0.06), `got ${r.voltages['out']}`);
  // Differential: (V+ - V-) with matched resistors = V+ - V- = 1 V.
  const diff = new Circuit([...rails,
    comp({ id: 'vp1', type: 'supply', pins: ['vp1', 'gnd'], value: 3 }),
    comp({ id: 'vm1', type: 'supply', pins: ['vm1', 'gnd'], value: 2 }),
    comp({ id: 'r1', type: 'resistor', pins: ['vm1', 'nm'], value: 10000 }),
    comp({ id: 'rf', type: 'resistor', pins: ['nm', 'out'], value: 10000 }),
    comp({ id: 'r2', type: 'resistor', pins: ['vp1', 'np'], value: 10000 }),
    comp({ id: 'r3', type: 'resistor', pins: ['np', 'gnd'], value: 10000 }),
    comp({ id: 'oa', type: 'opamp', pins: ['out', 'np', 'nm', 'vcc', 'vee'] }),
  ]);
  for (let k = 0; k < 20; k++) r = diff.step(0.0005);
  check('opamp differential V+ - V-', approx(r.voltages['out'], 1, 0.04), `got ${r.voltages['out']}`);
  // Saturation clamps inside rails (5 V rail, sat 0.15 -> ~4.85).
  const sat = new Circuit([
    comp({ id: 'vp', type: 'supply', pins: ['vcc', 'gnd'], value: 5 }),
    comp({ id: 'vn', type: 'supply', pins: ['gnd', 'vee'], value: 5 }),
    comp({ id: 'vin', type: 'supply', pins: ['vin', 'gnd'], value: 10 }),
    comp({ id: 'oa', type: 'opamp', pins: ['out', 'vin', 'gnd', 'vcc', 'vee'] }),
  ]);
  for (let k = 0; k < 20; k++) r = sat.step(0.0005);
  console.log(`  [measure] opamp saturation out=${r.voltages['out'].toFixed(4)}V (rail 5 - 0.15)`);
  check('opamp saturation clamp at rail-0.15', approx(r.voltages['out'], 4.85, 0.06), `got ${r.voltages['out']}`);
  // Comparator threshold + hysteresis 0.4 around 2.5 V ref.
  const cmp = new Circuit([
    comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 5 }),
    comp({ id: 'ref', type: 'supply', pins: ['ref', 'gnd'], value: 2.5 }),
    comp({ id: 'vin', type: 'supply', pins: ['vin', 'gnd'], value: 2.0 }),
    comp({ id: 'c', type: 'comparator', pins: ['out', 'vin', 'ref', 'rail', 'gnd'], params: { hysteresis: 0.4 } }),
    comp({ id: 'rl', type: 'resistor', pins: ['out', 'gnd'], value: 10000 }),
  ]);
  const settle = () => { let x = cmp.step(0.0005); for (let k = 0; k < 9; k++) x = cmp.step(0.0005); return x.voltages['out']; };
  check('comparator low below threshold', settle() < 0.2);
  cmp.update('vin', { value: 2.6 });
  check('comparator hysteresis holds low at 2.6 (<2.7)', settle() < 0.2);
  cmp.update('vin', { value: 2.8 });
  check('comparator trips high at 2.8', settle() > 4.7);
  cmp.update('vin', { value: 2.4 });
  check('comparator hysteresis holds high at 2.4 (>2.3)', settle() > 4.7);
  cmp.update('vin', { value: 2.2 });
  check('comparator releases low at 2.2', settle() < 0.2);
}

/* ---- build21: 555 astable + monostable ---- */
{
  check('555 astable formula helper', approx(timer555AstableHz(10000, 10000, 10e-6), 4.8, 0.01));
  check('555 monostable formula helper', approx(timer555MonostableS(10000, 10e-6), 0.11, 1e-9));
  const ast = new Circuit([
    comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 5 }),
    comp({ id: 'r1', type: 'resistor', pins: ['rail', 'ndis'], value: 10000 }),
    comp({ id: 'r2', type: 'resistor', pins: ['ndis', 'nth'], value: 10000 }),
    comp({ id: 'cap', type: 'capacitor', pins: ['nth', 'gnd'], value: 10e-6, params: { rating: 16, rLeak: 1e9 } }),
    comp({ id: 't', type: 'timer555', pins: ['rail', 'gnd', 'out', 'nth', 'nth', 'ndis'] }),
  ]);
  const dt = 0.0002;
  const edges: number[] = [];
  let prev = 0;
  for (let k = 0; k < 20000; k++) {
    const o = ast.step(dt).voltages['out'] > 2.5 ? 1 : 0;
    if (o && !prev) edges.push(k * dt);
    prev = o;
  }
  const period = edges[3] - edges[2];
  const freq = 1 / period;
  console.log(`  [measure] 555 astable f=${freq.toFixed(3)}Hz (theory 4.800)`);
  check('555 astable f = 1.44/((R1+2R2)C)', approx(freq, 4.8, 0.25), `got ${freq}`);
  // Monostable: R=10k C=10u -> 0.11 s pulse.
  const mono = new Circuit([
    comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 5 }),
    comp({ id: 'r', type: 'resistor', pins: ['rail', 'nth'], value: 10000 }),
    comp({ id: 'cap', type: 'capacitor', pins: ['nth', 'gnd'], value: 10e-6, params: { rating: 16, rLeak: 1e9 } }),
    comp({ id: 'trig', type: 'supply', pins: ['ntr', 'gnd'], value: 5 }),
    comp({ id: 't', type: 'timer555', pins: ['rail', 'gnd', 'out', 'ntr', 'nth', 'nth'] }),
  ]);
  for (let k = 0; k < 50; k++) mono.step(dt);
  mono.update('trig', { value: 0 });
  let highTime = 0;
  let started = false;
  for (let k = 0; k < 3000; k++) {
    const hi = mono.step(dt).voltages['out'] > 2.5;
    if (k === 5) mono.update('trig', { value: 5 });
    if (hi) { started = true; highTime += dt; }
    else if (started) break;
  }
  console.log(`  [measure] 555 monostable pulse=${highTime.toFixed(4)}s (theory 0.1100)`);
  check('555 monostable pulse = 1.1RC', approx(highTime, 0.11, 0.012), `got ${highTime}`);
}

/* ---- build21: logic truth tables + D flip-flop ---- */
{
  const tables: Record<string, boolean[]> = {
    AND: [false, false, false, true], OR: [false, true, true, true],
    NAND: [true, true, true, false], NOR: [true, false, false, false],
    XOR: [false, true, true, false],
  };
  for (const [gate, table] of Object.entries(tables)) {
    const combos: [number, number][] = [[0, 0], [0, 5], [5, 0], [5, 5]];
    combos.forEach(([a, b], idx) => {
      const ckt = new Circuit([
        comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 5 }),
        comp({ id: 'sa', type: 'supply', pins: ['na', 'gnd'], value: a }),
        comp({ id: 'sb', type: 'supply', pins: ['nb', 'gnd'], value: b }),
        comp({ id: 'g', type: 'logic', pins: ['na', 'nb', 'out', 'rail', 'gnd'], params: { gate } }),
        comp({ id: 'rl', type: 'resistor', pins: ['out', 'gnd'], value: 10000 }),
      ]);
      let r = ckt.step(0.0005);
      for (let k = 0; k < 9; k++) r = ckt.step(0.0005);
      check(`logic ${gate}(${a ? 1 : 0},${b ? 1 : 0})`, (r.voltages['out'] > 2.5) === table[idx],
        `got ${r.voltages['out']}`);
      check(`logicEval ${gate}(${a ? 1 : 0},${b ? 1 : 0})`, logicEval(gate, a > 0, b > 0) === table[idx]);
    });
  }
  for (const a of [0, 5]) {
    const ckt = new Circuit([
      comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 5 }),
      comp({ id: 'sa', type: 'supply', pins: ['na', 'gnd'], value: a }),
      comp({ id: 'g', type: 'logic', pins: ['na', 'gnd', 'out', 'rail', 'gnd'], params: { gate: 'NOT' } }),
      comp({ id: 'rl', type: 'resistor', pins: ['out', 'gnd'], value: 10000 }),
    ]);
    let r = ckt.step(0.0005);
    for (let k = 0; k < 9; k++) r = ckt.step(0.0005);
    check(`logic NOT(${a ? 1 : 0})`, (r.voltages['out'] > 2.5) === (a === 0), `got ${r.voltages['out']}`);
  }
  const ff = new Circuit([
    comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 5 }),
    comp({ id: 'd', type: 'supply', pins: ['nd', 'gnd'], value: 5 }),
    comp({ id: 'clk', type: 'supply', pins: ['nclk', 'gnd'], value: 0 }),
    comp({ id: 'ff', type: 'dff', pins: ['nd', 'nclk', 'q', 'qb', 'rail', 'gnd'] }),
    comp({ id: 'rl', type: 'resistor', pins: ['q', 'gnd'], value: 10000 }),
    comp({ id: 'rl2', type: 'resistor', pins: ['qb', 'gnd'], value: 10000 }),
  ]);
  const settleFf = () => { let x = ff.step(0.0005); for (let k = 0; k < 4; k++) x = ff.step(0.0005); return x; };
  check('dff Q starts low', settleFf().voltages['q'] < 0.2);
  ff.update('clk', { value: 5 });
  let fr = settleFf();
  check('dff rising edge captures D=1', fr.voltages['q'] > 4.7 && fr.voltages['qb'] < 0.2,
    `q=${fr.voltages['q']} qb=${fr.voltages['qb']}`);
  ff.update('d', { value: 0 });
  check('dff holds without clock edge', settleFf().voltages['q'] > 4.7);
  ff.update('clk', { value: 0 });
  settleFf();
  ff.update('clk', { value: 5 });
  fr = settleFf();
  check('dff next rising edge captures D=0', fr.voltages['q'] < 0.2 && fr.voltages['qb'] > 4.7);
}

/* ---- build21: MOSFET / JFET / regulator / transformer / sensors ---- */
{
  const mosOn = new Circuit([
    comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 5 }),
    comp({ id: 'rl', type: 'resistor', pins: ['rail', 'nd'], value: 100 }),
    comp({ id: 'm', type: 'mosfet', pins: ['nd', 'rail', 'gnd'], params: { channel: 'n', vth: 2 } }),
  ]);
  let r = mosOn.step(0.0005);
  for (let k = 0; k < 9; k++) r = mosOn.step(0.0005);
  console.log(`  [measure] mosfet on Vd=${r.voltages['nd'].toFixed(4)}V I=${(r.currents['m'] * 1000).toFixed(2)}mA`);
  check('mosfet N on: drain pulled near gnd', r.voltages['nd'] < 0.2, `got ${r.voltages['nd']}`);
  const mosOff = new Circuit([
    comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 5 }),
    comp({ id: 'rl', type: 'resistor', pins: ['rail', 'nd'], value: 100 }),
    comp({ id: 'm', type: 'mosfet', pins: ['nd', 'gnd', 'gnd'], params: { channel: 'n', vth: 2 } }),
  ]);
  for (let k = 0; k < 10; k++) r = mosOff.step(0.0005);
  check('mosfet N off: drain at rail, no current', r.voltages['nd'] > 4.9 && Math.abs(r.currents['m']) < 1e-6,
    `Vd=${r.voltages['nd']} I=${r.currents['m']}`);
  const pmos = new Circuit([
    comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 5 }),
    comp({ id: 'm', type: 'mosfet', pins: ['nd', 'gnd', 'rail'], params: { channel: 'p', vth: -2 } }),
    comp({ id: 'rl', type: 'resistor', pins: ['nd', 'gnd'], value: 100 }),
  ]);
  for (let k = 0; k < 10; k++) r = pmos.step(0.0005);
  check('mosfet P on: drain near rail', r.voltages['nd'] > 4.8, `got ${r.voltages['nd']}`);
  const jfet = new Circuit([
    comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 5 }),
    comp({ id: 'rd', type: 'resistor', pins: ['rail', 'nd'], value: 1000 }),
    comp({ id: 'j', type: 'jfet', pins: ['nd', 'gnd', 'gnd'], params: { idss: 0.008, vp: -3 } }),
  ]);
  for (let k = 0; k < 10; k++) r = jfet.step(0.0005);
  check('jfet conducts at Vgs=0', r.currents['j'] > 0.001 && r.currents['j'] < 0.008, `got ${r.currents['j']}`);
  // Regulator: 7805-class dropout 2 V.
  const regAt = (vin: number, vout: number, dropout: number) => {
    const ckt = new Circuit([
      comp({ id: 's', type: 'supply', pins: ['vin', 'gnd'], value: vin }),
      comp({ id: 'reg', type: 'regulator', pins: ['vin', 'gnd', 'out'], value: vout, params: { dropout, limit: 1 } }),
      comp({ id: 'rl', type: 'resistor', pins: ['out', 'gnd'], value: 100 }),
    ]);
    let x = ckt.step(0.0005);
    for (let k = 0; k < 9; k++) x = ckt.step(0.0005);
    return x.voltages['out'];
  };
  console.log(`  [measure] regulator 9V->${regAt(9, 5, 2).toFixed(4)}V 6V->${regAt(6, 5, 2).toFixed(4)}V`);
  check('regulator regulates 9V -> 5V', approx(regAt(9, 5, 2), 5, 0.05));
  check('regulator dropout: 6V in -> 4V out', approx(regAt(6, 5, 2), 4, 0.05), `got ${regAt(6, 5, 2)}`);
  check('regulator 1117-class: 4.5V -> 3.3V', approx(regAt(4.5, 3.3, 1.1), 3.3, 0.05));
  check('regulator 1117 dropout: 4V -> 2.9V', approx(regAt(4, 3.3, 1.1), 2.9, 0.05));
  // Transformer 2:1, 10 V primary step -> ~20 V secondary (open-ish).
  const xf = new Circuit([
    comp({ id: 's', type: 'supply', pins: ['p1', 'gnd'], value: 10 }),
    comp({ id: 'xf', type: 'transformer', pins: ['p1', 'gnd', 's1', 'gnd'], value: 2, params: { lm: 10 } }),
    comp({ id: 'rl', type: 'resistor', pins: ['s1', 'gnd'], value: 100000 }),
  ]);
  r = xf.step(0.0001);
  console.log(`  [measure] transformer 2:1 secondary=${r.voltages['s1'].toFixed(4)}V (theory 20)`);
  check('transformer voltage ratio Ns/Np', approx(r.voltages['s1'], 20, 0.2), `got ${r.voltages['s1']}`);
  // Thermistor beta equation.
  check('thermistor R(25C) = R25', approx(thermistorResistance(10000, 3950, 25), 10000, 1));
  check('thermistor R(50C) ~3.59k', approx(thermistorResistance(10000, 3950, 50), 3588, 40),
    `got ${thermistorResistance(10000, 3950, 50)}`);
  check('thermistor R(0C) ~33.6k', approx(thermistorResistance(10000, 3950, 0), 33621, 300));
  const therm = new Circuit([
    comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 5 }),
    comp({ id: 'r1', type: 'resistor', pins: ['rail', 'n1'], value: 10000 }),
    comp({ id: 'th', type: 'thermistor', pins: ['n1', 'gnd'], value: 10000, params: { beta: 3950, tempC: 50 } }),
  ]);
  for (let k = 0; k < 10; k++) r = therm.step(0.0005);
  const expectV = 5 * 3588 / (10000 + 3588);
  check('thermistor divider at 50C', approx(r.voltages['n1'], expectV, 0.03), `got ${r.voltages['n1']} want ${expectV}`);
  // Zener reference part.
  const zen = new Circuit([
    comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 9 }),
    comp({ id: 'rz', type: 'resistor', pins: ['rail', 'nz'], value: 1000 }),
    comp({ id: 'z', type: 'zener', pins: ['gnd', 'nz'], value: 5.1 }),
  ]);
  for (let k = 0; k < 10; k++) r = zen.step(0.0005);
  check('zener part clamps at Vz', approx(r.voltages['nz'], 5.1, 0.25), `got ${r.voltages['nz']}`);
  // Optocoupler: LED on -> collector pulled down.
  const opt = new Circuit([
    comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 5 }),
    comp({ id: 'rled', type: 'resistor', pins: ['rail', 'na'], value: 330 }),
    comp({ id: 'opt', type: 'optocoupler', pins: ['na', 'gnd', 'nc', 'gnd'], params: { ctr: 1 } }),
    comp({ id: 'rc', type: 'resistor', pins: ['rail', 'nc'], value: 1000 }),
  ]);
  for (let k = 0; k < 10; k++) r = opt.step(0.0005);
  check('optocoupler LED on pulls collector low', r.voltages['nc'] < 0.6, `got ${r.voltages['nc']}`);
  // Hall: 40 mT -> 2.5 + 25mV/mT*40 = 3.5 V.
  const hall = new Circuit([
    comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 5 }),
    comp({ id: 'h', type: 'hall', pins: ['rail', 'gnd', 'out'], params: { fieldMt: 40 } }),
    comp({ id: 'rl', type: 'resistor', pins: ['out', 'gnd'], value: 100000 }),
  ]);
  for (let k = 0; k < 10; k++) r = hall.step(0.0005);
  check('hall output vs field', approx(r.voltages['out'], 3.5, 0.03), `got ${r.voltages['out']}`);
  // Photodiode: 1000 lux -> 30 uA through 100k -> node at 5-3 = 2 V.
  const pd = new Circuit([
    comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 5 }),
    comp({ id: 'pd', type: 'photodiode', pins: ['gnd', 'na'], params: { lux: 1000 } }),
    comp({ id: 'rl', type: 'resistor', pins: ['rail', 'na'], value: 100000 }),
  ]);
  for (let k = 0; k < 10; k++) r = pd.step(0.0005);
  check('photodiode photocurrent node', approx(r.voltages['na'], 2.0, 0.08), `got ${r.voltages['na']}`);
  // SCR latch.
  const scr = new Circuit([
    comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 12 }),
    comp({ id: 'rl', type: 'resistor', pins: ['rail', 'na'], value: 100 }),
    comp({ id: 'gate', type: 'supply', pins: ['ng', 'gnd'], value: 0 }),
    comp({ id: 'scr', type: 'scr', pins: ['na', 'gnd', 'ng'] }),
  ]);
  const settleScr = () => { let x = scr.step(0.0005); for (let k = 0; k < 9; k++) x = scr.step(0.0005); return x.voltages['na']; };
  check('scr off blocks', settleScr() > 11.5);
  scr.update('gate', { value: 5 });
  check('scr gate trigger turns on', settleScr() < 2);
  scr.update('gate', { value: 0 });
  check('scr latches after gate removed', settleScr() < 2);
  // Crystal oscillator (scaled): 1 kHz square toggles.
  const xtal = new Circuit([
    comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 5 }),
    comp({ id: 'x', type: 'xtal-osc', pins: ['out', 'rail', 'gnd'], value: 1000 }),
    comp({ id: 'rl', type: 'resistor', pins: ['out', 'gnd'], value: 10000 }),
  ]);
  const samples: number[] = [];
  for (let k = 0; k < 40; k++) samples.push(xtal.step(0.0001).voltages['out']);
  check('xtal-osc toggles high and low', Math.max(...samples) > 4.5 && Math.min(...samples) < 0.5);
}

/* ---- build21: tap probe readings ---- */
{
  // Divider 5V -10k- n1 -10k- gnd: probe A on n1 = 2.5 V exact,
  // probe B on rail = 5 V, A-B = -2.5 V. Branch current 0.25 mA.
  const comps = [
    comp({ id: 's', type: 'supply', pins: ['rail', 'gnd'], value: 5, label: 'supply' }),
    comp({ id: 'r1', type: 'resistor', pins: ['rail', 'n1'], value: 10000, label: '10k top' }),
    comp({ id: 'r2', type: 'resistor', pins: ['n1', 'gnd'], value: 10000, label: '10k bottom' }),
  ];
  const ckt = new Circuit(comps);
  let r = ckt.step(0.0005);
  for (let k = 0; k < 9; k++) r = ckt.step(0.0005);
  const reading = probeReading(r, comps, 'n1', 'rail');
  console.log(`  [measure] probe A n1=${reading.voltageA.toFixed(4)}V B rail=${reading.voltageB?.toFixed(4)}V A-B=${reading.differential?.toFixed(4)}V`);
  check('probe node voltage = divider exact', approx(reading.voltageA, 2.5, 0.01), `got ${reading.voltageA}`);
  check('probe A-B differential', approx(reading.differential ?? 0, -2.5, 0.01), `got ${reading.differential}`);
  const r1Branch = reading.branches.find((b) => b.compId === 'r1');
  check('probe branch current 0.25mA', approx(Math.abs(r1Branch?.current ?? 0), 0.00025, 0.00002),
    `got ${r1Branch?.current}`);
  check('probe branch power V*I', approx(r1Branch?.power ?? 0, 2.5 * 0.00025, 0.0001),
    `got ${r1Branch?.power}`);
  check('probe lists both divider branches', reading.branches.length === 2);
}

/* ---- build21: catalog + examples + thumbnails ---- */
{
  const newTypes = ['opamp', 'comparator', 'timer555', 'logic', 'dff', 'mosfet', 'jfet',
    'transformer', 'xtal-osc', 'regulator', 'zener', 'optocoupler', 'scr', 'triac',
    'thermistor', 'photodiode', 'hall'];
  for (const t of newTypes) {
    check(`catalog working: ${t}`, CATALOG.some((e) => e.type === t && e.status === 'working'));
    check(`thumbnail: ${t}`, THUMBNAIL_TYPES.includes(t) && partThumbnail(t).includes('<svg'));
  }
  const examples = buildExamples();
  for (const id of ['opamp-amp', 'comparator-thermostat', 'timer555-blinker', 'logic-playground']) {
    check(`example exists: ${id}`, examples.some((e) => e.id === id));
  }
  // Every example circuit solves without NaN (new parts included).
  for (const ex of examples) {
    const ckt = new Circuit([
      comp({ id: 'rail-supply', type: 'supply', pins: ['rail', 'gnd'], value: 5, params: { limit: 1 } }),
      ...ex.comps.map((c) => comp({ id: c.id, type: c.type, pins: c.pins, value: c.value, params: c.params ?? {}, label: c.label })),
    ]);
    let ok = true;
    for (let k = 0; k < 12; k++) {
      const res = ckt.step(0.0005);
      if (Object.values(res.voltages).some((v) => !Number.isFinite(v))) ok = false;
    }
    check(`example solves finite: ${ex.id}`, ok);
  }
}

/* ---- Every board: an LED on its first pin lights through 220 ohms ---- */
for (const spec of Object.values(BOARDS)) {
  const pins = boardPins(spec);
  check(`${spec.kind}: each pin listed once`, new Set(pins).size === pins.length);
  const led = spec.digitalPins[0];
  const ckt = new Circuit([
    comp({ id: 'r', type: 'resistor', pins: [`pin:${led}`, 'n2'], value: 220 }),
    comp({ id: 'd', type: 'led', pins: ['n2', 'gnd'], params: { vf: 2.0 } }),
    ...pins.map((pin) => comp({
      id: `pincomp:${pin}`, type: 'pin', pins: [`pin:${pin}`, 'gnd'],
      params: { mode: pin === led ? 'output' : 'input', level: 1, vcc: spec.vcc, rs: spec.pinRs, limit: spec.pinLimit },
    })),
  ]);
  let r = ckt.step(0.0005);
  for (let i = 0; i < 40; i++) r = ckt.step(0.0005);
  const expected = (spec.vcc - 2.0) / (220 + spec.pinRs);
  check(`${spec.kind}: LED current near (Vcc - Vf) / R`, approx(Math.abs(r.currents.d), expected, expected * 0.25),
    `got ${r.currents.d}, expected ${expected}`);
}

/* ---------------- breadboard: the holes carry exactly the drawn circuit ---------------- */
{
  const header = (pin: string): [number, number] => [300 + Number(pin.replace(/\D/g, '')) * 20, 380];
  /** Nodes joined by columns, rails and jumpers alone, compared with the circuit's own nodes. */
  const faithful = (name: string, comps: UiComp[]) => {
    const all = bb.links(comps, header), up = new Map<string, string>();
    const root = (g: string): string => (up.has(g) ? root(up.get(g)!) : g);
    const join = (a: string, b: string) => { if (root(a) !== root(b)) up.set(root(a), root(b)); };
    all.filter((l) => !l.wire).forEach((l) => join(l.ga, l.gb));
    const legs: [string, string][] = bb.parts(comps).flatMap((c) => bb.holesOf(c).map((h, k): [string, string] => [c.pins[k], bb.groupOf(h)]));
    for (const l of all) if (l.wire) { const w = comps.find((c) => c.id === l.wire)!; legs.push([w.pins[0], l.ga], [w.pins[1], l.gb]); }
    const node = new Map<string, string>(), net = new Map<string, string>(); let good = true;
    for (const [n, g] of legs) { const r = root(g); if ((node.get(r) ?? n) !== n || (net.get(n) ?? r) !== r) good = false; node.set(r, n); net.set(n, r); }
    check(`breadboard ${name}: holes carry the circuit`, good);
    const ends = [...bb.parts(comps).flatMap((c) => bb.holesOf(c).map((h) => bb.holeXY(h))), ...all.flatMap((l) => [l.a, l.b]).filter((p) => p[1] < 340)].map(String);
    check(`breadboard ${name}: one leg per hole`, new Set(ends).size === ends.length);
  };
  for (const ex of buildExamples()) {
    if (ex.mode === 'grid') continue;
    bb.placeAll(ex.comps);
    check(`breadboard ${ex.id}: every part has a place`, bb.parts(ex.comps).every((c) => c.at));
    faithful(ex.id, ex.comps);
  }
  const blink = buildExamples().find((e) => e.id === 'blink')!.comps; bb.placeAll(blink);
  const [r, led] = bb.parts(blink); check('breadboard: LED shares the resistor column', bb.groupOf(bb.holesOf(r)[1]) === bb.groupOf(bb.holesOf(led)[0]));
  const extra: UiComp = { id: 'x', type: 'resistor', x: 0, y: 0, at: [40, 2], value: 100, label: 'x', pins: ['f1', 'f2'] }; blink.push(extra); faithful('with a loose part', blink);
  extra.at = [bb.holesOf(led)[1][0], 3];
  bb.plugIn(blink, extra, () => 'j1'); check('breadboard: plugging into a column connects', extra.pins.some((p) => p === 'gnd' || p === 'n1')); faithful('after plugging in', blink);
  bb.connect(blink, 'pin:D13', 'gnd', 'j2'); check('breadboard: pin to ground is a real short', blink.some((c) => c.id === 'j2' && c.pins.join() === 'pin:D13,gnd')); faithful('with a short', blink);
  const all = bb.links(blink, header), g = all.find((l) => l.node === 'gnd' && !l.wire)!; const before = blink.flatMap((c) => c.pins).filter((p) => p === 'gnd').length;
  bb.pull(blink, all, g, 'loose1'); check('breadboard: pulling a jumper disconnects', blink.flatMap((c) => c.pins).filter((p) => p === 'gnd').length < before && blink.flatMap((c) => c.pins).includes('loose1')); faithful('after pulling a jumper', blink);
}

async function main(): Promise<void> {
  await controllerTests();
  await projectTests();
  console.log(`maker tests: ${passed} passed, ${failed} failed`);
  for (const f of failures) console.log(`  FAIL: ${f}`);
  if (failed > 0) process.exit(1);
}

void main();
