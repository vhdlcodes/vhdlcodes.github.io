/** Ready-made circuits. Each one is an ordinary document to take apart. */
import type { Kind, Params } from './engine.js';
import { addPart, connect, emptyDoc, type Doc } from './model.js';

export interface Example { id: string; title: string; topic: string; note: string; build: () => Doc }

type Place = [Kind, number, number, number?, (Params | null)?, boolean?];
/** Parts get ids in order (R1, R2, ...). Nets are "R1.0 C1.0" strings. */
function make(id: string, title: string, topic: string, note: string, parts: Place[], nets: string[], opt: { speed?: number; watch?: string[] } = {}): Example {
  return {
    id, title, topic, note, build: () => {
      const doc = emptyDoc(); doc.name = title; doc.note = note;
      for (const [kind, x, y, rot = 0, params, flip = false] of parts) addPart(doc, kind, x, y, rot, flip, params ?? {});
      for (const n of nets) { const [first, ...rest] = n.split(' '); for (const r of rest) connect(doc, first, r); }
      if (opt.speed) { doc.speed = opt.speed; doc.autoSpeed = false; }
      doc.watch = (opt.watch ?? []).map((w) => (w.includes('.') ? { type: 'v', ref: w } : { type: 'i', ref: w }));
      return doc;
    },
  };
}

export const EXAMPLES: Example[] = [
  make('led', 'Light an LED', 'First steps', 'Click the switch. The resistor decides the current: select R1 and turn the knob to dim or overdrive the LED.',
    [['vdc', 0, 4], ['switch', 5, 0, 0, { on: 1 }], ['resistor', 12, 0, 0, { r: 470 }], ['led', 17, 4, 1], ['ground', 8, 8]],
    ['V1.0 S1.0', 'S1.1 R1.0', 'R1.1 D1.0', 'D1.1 V1.1 GND1.0']),
  make('divider', 'Split a voltage', 'First steps', 'Turn the potentiometer and watch the lower wire. The resistor pair does the same thing at a fixed ratio.',
    [['vdc', 0, 6], ['resistor', 8, 3, 1, { r: 2000 }], ['resistor', 8, 9, 1, { r: 1000 }], ['pot', 16, 6, 3, { pos: 35 }], ['ground', 8, 14], ['led', 24, 9, 1, { color: 2 }], ['resistor', 24, 3, 1, { r: 330 }]],
    ['V1.0 R1.0 P1.2', 'R1.1 R2.0', 'V1.1 R2.1 P1.0 GND1.0 D1.1', 'P1.1 R3.0', 'R3.1 D1.0']),
  make('rc', 'Fill and empty a capacitor', 'First steps', 'Click the two-way switch. The capacitor charges to 63% in one time constant, R times C, then empties the same way.',
    [['vdc', 0, 5], ['spdt', 8, 2, 0, null, true], ['resistor', 14, 2, 0, { r: 1000 }], ['capacitor', 19, 6, 1, { c: 4.7e-4 }], ['ground', 8, 10]],
    ['V1.0 S1.1', 'S1.0 R1.0', 'R1.1 C1.0', 'C1.1 V1.1 GND1.0 S1.2'], { speed: 1, watch: ['C1.0', 'R1'] }),

  make('lowpass', 'Low-pass filter', 'Signals', 'Raise the frequency of the sine source. Above 1 / (2πRC), here 1.6 kHz, the output shrinks and lags.',
    [['vsin', 0, 4, 0, { v: 5, freq: 1600 }], ['resistor', 6, 0, 0, { r: 1000 }], ['capacitor', 11, 4, 1, { c: 1e-7 }], ['ground', 6, 8]],
    ['V1.0 R1.0', 'R1.1 C1.0', 'V1.1 C1.1 GND1.0'], { watch: ['V1.0', 'C1.0'] }),
  make('ringing', 'Ring an LC circuit', 'Signals', 'Each edge of the clock hits the coil and capacitor like a bell. Lower R1 and it rings for longer.',
    [['vsquare', 0, 4, 0, { v: 5, freq: 200 }], ['resistor', 6, 0, 0, { r: 22 }], ['inductor', 12, 0, 0, { l: 0.01 }], ['capacitor', 17, 4, 1, { c: 1e-6 }], ['ground', 8, 8]],
    ['V1.0 R1.0', 'R1.1 L1.0', 'L1.1 C1.0', 'V1.1 C1.1 GND1.0'], { speed: 1e-3, watch: ['C1.0', 'V1.0'] }),
  make('bridge', 'Turn AC into DC', 'Signals', 'Four diodes steer both halves of the wave the same way, and C1 fills the gaps. Shrink C1 to see the ripple grow.',
    [['vsin', 0, 6, 0, { v: 12, freq: 50 }], ['diode', 9, 3, 3], ['diode', 14, 3, 3], ['diode', 9, 9, 3], ['diode', 14, 9, 3], ['capacitor', 20, 6, 1, { c: 1e-4 }], ['resistor', 25, 6, 1, { r: 470 }], ['ground', 20, 13]],
    ['V1.0 D1.0 D3.1', 'V1.1 D2.0 D4.1', 'D1.1 D2.1 C1.0 R1.0', 'D3.0 D4.0 C1.1 R1.1 GND1.0'], { speed: 0.02, watch: ['R1.0', 'V1.0'] }),

  make('transistor', 'A transistor as a switch', 'Transistors', 'Hold the button. A tiny current into the base lets a much larger one through the lamp.',
    [['vdc', 0, 6, 0, { v: 9 }], ['lamp', 14, 2, 1, { r: 90, w: 0.9 }], ['npn', 13, 8], ['resistor', 8, 8, 0, { r: 2200 }], ['button', 5, 3, 1], ['ground', 14, 13]],
    ['V1.0 LA1.0 S1.0', 'S1.1 R1.0', 'R1.1 Q1.1', 'LA1.1 Q1.0', 'Q1.2 V1.1 GND1.0']),
  make('amplifier', 'One-transistor amplifier', 'Transistors', 'The output is a larger, upside-down copy of the input. R3 over R4 sets the gain, about 4.7.',
    [['vdc', 0, 6, 0, { v: 12 }], ['resistor', 11, 3, 1, { r: 47000 }], ['resistor', 11, 13, 1, { r: 10000 }], ['resistor', 17, 3, 1, { r: 4700 }], ['resistor', 17, 13, 1, { r: 1000 }], ['npn', 16, 8, 0, { beta: 200 }], ['capacitor', 7, 8, 0, { c: 1e-5, v0: -2 }], ['vsin', 4, 12, 0, { v: 0.3, freq: 1000 }], ['ground', 11, 18]],
    ['V1.0 R1.0 R3.0', 'V2.0 C1.0', 'C1.1 R1.1 R2.0 Q1.1', 'R3.1 Q1.0', 'Q1.2 R4.0', 'V1.1 V2.1 R2.1 R4.1 GND1.0'], { watch: ['Q1.0', 'V2.0'] }),
  make('flasher', 'Two-transistor flasher', 'Transistors', 'Each transistor switches the other off through a capacitor, forever. Make C1 larger and one LED stays on longer.',
    [['vdc', 0, 8, 0, { v: 9 }], ['resistor', 7, 2, 1, { r: 470 }], ['resistor', 12, 2, 1, { r: 47000 }], ['resistor', 18, 2, 1, { r: 47000 }], ['resistor', 23, 2, 1, { r: 470 }], ['led', 7, 7, 1], ['led', 23, 7, 1, { color: 2 }], ['capacitor', 11, 11, 0, { c: 1e-5, v0: 6 }], ['capacitor', 19, 11, 2, { c: 1e-5 }], ['npn', 8, 16, 0, null, true], ['npn', 22, 16], ['ground', 15, 21]],
    ['V1.0 R1.0 R2.0 R3.0 R4.0', 'R1.1 D1.0', 'R4.1 D2.0', 'D1.1 C1.0 Q1.0', 'D2.1 C2.0 Q2.0', 'R3.1 C1.1 Q2.1', 'R2.1 C2.1 Q1.1', 'Q1.2 Q2.2 V1.1 GND1.0'], { speed: 1, watch: ['Q1.0', 'Q2.0'] }),
  make('cmos', 'CMOS inverter', 'Transistors', 'Click the logic input. One MOSFET always conducts and the other never does, so almost no current is wasted.',
    [['vdc', 0, 6, 0, { v: 5 }], ['toggle', 6, 6], ['pmos', 13, 3], ['nmos', 13, 9], ['resistor', 20, 6, 0, { r: 1000 }], ['led', 25, 9, 1, { color: 3 }], ['ground', 14, 14]],
    ['V1.0 M1.2', 'IN1.0 M1.1 M2.1', 'M1.0 M2.0 R1.0', 'R1.1 D1.0', 'D1.1 M2.2 V1.1 GND1.0']),

  make('inverting', 'Op-amp amplifier', 'Chips', 'Gain is −R2 / R1, set only by two resistors. Raise the input until the output hits the rails and flattens.',
    [['vsin', 0, 8, 0, { v: 1, freq: 1000 }], ['resistor', 6, 4, 0, { r: 1000 }], ['resistor', 13, 0, 0, { r: 4700 }], ['opamp', 13, 5], ['ground', 9, 9], ['ground', 0, 12], ['resistor', 20, 8, 1, { r: 10000 }], ['ground', 20, 12]],
    ['V1.0 R1.0', 'R1.1 U1.1 R2.0', 'R2.1 U1.2 R3.0', 'U1.0 GND1.0', 'V1.1 GND2.0', 'R3.1 GND3.0'], { watch: ['U1.2', 'V1.0'] }),
  make('timer', '555 blinker', 'Chips', 'C1 fills through R1 and R2, then empties through R2 alone. Turn R2 to change the rate.',
    [['vdc', 0, 8, 0, { v: 9 }], ['resistor', 7, 2, 1, { r: 10000 }], ['resistor', 7, 9, 1, { r: 68000 }], ['capacitor', 7, 16, 1, { c: 1e-5 }], ['timer555', 14, 8], ['resistor', 20, 8, 0, { r: 390 }], ['led', 24, 13, 1, { color: 1 }], ['ground', 14, 20]],
    ['V1.0 R1.0 U1.0', 'R1.1 R2.0 U1.5', 'R2.1 C1.0 U1.4 U1.3', 'U1.2 R3.0', 'R3.1 D1.0', 'V1.1 C1.1 U1.1 D1.1 GND1.0'], { speed: 1, watch: ['C1.0', 'U1.2'] }),
  make('relax', 'Op-amp oscillator', 'Chips', 'The output flips each time C1 catches up with the divider. Two waveforms, one chip.',
    [['opamp', 12, 6], ['resistor', 12, 0, 0, { r: 10000 }], ['capacitor', 5, 9, 1, { c: 1e-7, v0: 0.1 }], ['resistor', 12, 11, 0, { r: 10000 }], ['resistor', 9, 15, 1, { r: 10000 }], ['ground', 9, 19]],
    ['U1.1 R1.0 C1.0', 'U1.2 R1.1 R2.1', 'U1.0 R2.0 R3.0', 'R3.1 C1.1 GND1.0'], { speed: 1e-3, watch: ['C1.0', 'U1.2'] }),
  make('boost', 'Boost converter', 'Chips', 'Makes a higher voltage than it is given: the coil stores energy, then pushes it uphill. Change the duty of V2.',
    [['vdc', 0, 6, 0, { v: 5 }], ['inductor', 7, 0, 0, { l: 1e-3 }], ['nmos', 11, 6, 0, { vth: 2, k: 2 }], ['vsquare', 6, 10, 0, { v: 10, freq: 20000 }], ['diode', 17, 0], ['capacitor', 21, 6, 1, { c: 1e-5 }], ['resistor', 26, 6, 1, { r: 200 }], ['ground', 12, 14]],
    ['V1.0 L1.0', 'L1.1 M1.0 D1.0', 'V2.0 M1.1', 'D1.1 C1.0 R1.0', 'V1.1 V2.1 M1.2 C1.1 R1.1 GND1.0'], { speed: 5e-5, watch: ['R1.0', 'L1'] }),

  make('latch', 'A one-bit memory', 'Logic', 'Click IN1 off and on again: the LED lights and stays lit. IN2 clears it. That is memory, made from two NAND gates.',
    [['toggle', 0, 2, 0, { on: 1 }], ['toggle', 0, 10, 0, { on: 1 }], ['nand', 10, 3], ['nand', 10, 9], ['resistor', 18, 3, 0, { r: 390 }], ['led', 22, 6, 1, { color: 2 }], ['ground', 22, 10]],
    ['IN1.0 G1.0', 'IN2.0 G2.1', 'G1.2 G2.0 R1.0', 'G2.2 G1.1', 'R1.1 D1.0', 'D1.1 GND1.0']),
  make('counter', 'Divide by four', 'Logic', 'Each flip-flop halves the clock before it. Add a third and you divide by eight.',
    [['vsquare', 0, 6, 0, { v: 5, freq: 2 }], ['ground', 0, 10], ['dff', 9, 4], ['dff', 21, 4], ['resistor', 28, 3, 0, { r: 390 }], ['led', 32, 6, 1, { color: 3 }], ['ground', 32, 10]],
    ['V1.0 U1.1', 'V1.1 GND1.0', 'U1.0 U1.3 U2.1', 'U2.0 U2.3', 'U2.2 R1.0', 'R1.1 D1.0', 'D1.1 GND2.0'], { speed: 1, watch: ['V1.0', 'U1.2', 'U2.2'] }),
];
