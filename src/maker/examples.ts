/**
 * Maker examples gallery + component catalog.
 *
 * Each example is a real circuit (components + nodes) plus a sketch for
 * the sketch engine and a teach-me note. The same circuit
 * loads on the breadboard canvas or the free grid canvas — positions
 * are in grid units, nodes are electrical.
 */
import type { CompType } from './circuit';
import type { BoardKind } from './controller';

export interface UiComp {
  id: string;
  type: CompType;
  x: number;
  y: number;
  x2?: number;
  y2?: number;
  /** First hole on the breadboard: [column, row]. */
  at?: [number, number];
  rot?: number;
  value: number;
  label: string;
  color?: string;
  pins: string[];
  params?: Record<string, number | string | boolean>;
}

export type ExampleCategory =
  | 'getting-started' | 'analog' | 'digital' | 'motors' | 'wireless'
  | 'audio-radio' | 'sensors' | 'robots' | 'power' | 'fun';

export const EXAMPLE_CATEGORIES: { id: ExampleCategory; label: string; blurb: string }[] = [
  { id: 'getting-started', label: 'Getting started', blurb: 'First circuits, one idea at a time' },
  { id: 'analog', label: 'Analog & op-amps', blurb: 'Voltages that are not just on/off' },
  { id: 'digital', label: 'Digital & logic', blurb: 'Gates, memory and displays' },
  { id: 'motors', label: 'Motors & relays', blurb: 'Small pins moving bigger things' },
  { id: 'wireless', label: 'Wireless & ESP32', blurb: 'Wi-Fi, Bluetooth and antennas' },
  { id: 'audio-radio', label: 'Audio & radio', blurb: 'Sound, tuning and demodulation' },
  { id: 'sensors', label: 'Sensors', blurb: 'Measuring the real world' },
  { id: 'robots', label: 'Robots', blurb: 'Wheels, line following, ranging' },
  { id: 'power', label: 'Power', blurb: 'Stored energy and supplies' },
  { id: 'fun', label: 'Fun — what not to do', blurb: 'Break it here, not on your bench' },
];

export interface Example {
  id: string;
  title: string;
  board: BoardKind;
  category: ExampleCategory;
  /** 1 = first-evening friendly, 2 = some wiring, 3 = multi-part system. */
  difficulty: 1 | 2 | 3;
  teach: string;
  code: string;
  comps: UiComp[];
  robot?: boolean;
  wireless?: 'radio' | 'wifi' | 'ble' | 'beam';
  mode?: 'breadboard' | 'grid';
}

let seq = 0;
function c(
  type: CompType, x: number, y: number, value: number, label: string,
  pins: string[], extra: Partial<UiComp> = {},
): UiComp {
  return { id: `${type}-${++seq}`, type, x, y, value, label, pins, ...extra };
}
function wire(x: number, y: number, x2: number, y2: number, a: string, b: string, color = '#f59e0b'): UiComp {
  return c('wire', x, y, 0.05, 'jumper', [a, b], { x2, y2, color });
}

export function buildExamples(): Example[] {
  seq = 0;
  const examples: Omit<Example, 'category' | 'difficulty'>[] = []; // stamped at the end

  examples.push({
    id: 'blink', title: 'Blink — your first circuit', board: 'uno',
    teach: 'Pin D13 drives an LED through a 220 Ω resistor. The resistor sets the current: (5 − 2) V / 220 Ω ≈ 14 mA, and the pin’s own 28 Ω brings it down to about 12 mA. Swap the resistor for a plain wire and the LED burns out, which is a lesson best learned here.',
    code: `// Blink: LED on D13 through 220 ohms
void setup() {
  pinMode(13, OUTPUT);
  Serial.begin(9600);
  Serial.println("blink ready");
}
void loop() {
  digitalWrite(13, HIGH);
  delay(500);
  digitalWrite(13, LOW);
  delay(500);
}`,
    comps: [
      wire(4, 4, 12, 4, 'pin:D13', 'n1', '#f59e0b'),
      c('resistor', 14, 4, 220, '220 Ω', ['n1', 'n2']),
      c('led', 18, 4, 0, 'LED', ['n2', 'gnd'], { color: '#ff4444', params: { vf: 2.0 } }),
    ],
  });

  examples.push({
    id: 'pwm-fade', title: 'PWM fade + RC smoothing', board: 'uno',
    teach: 'analogWrite is not analog — it is a fast square wave. The RC filter (1 kΩ + 10 µF) averages it into a real voltage: watch the scope probe on the capacitor while brightness fades. τ = RC = 10 ms.',
    code: `// Fade an LED with PWM, smoothed by RC
int level = 0;
int step = 5;
void setup() { pinMode(9, OUTPUT); }
void loop() {
  analogWrite(9, level);
  level = level + step;
  if (level <= 0 || level >= 255) step = -step;
  delay(30);
}`,
    comps: [
      wire(4, 4, 10, 4, 'pin:D9', 'n1'),
      c('resistor', 12, 4, 1000, '1 kΩ', ['n1', 'n2']),
      c('capacitor', 16, 6, 10e-6, '10 µF', ['n2', 'gnd'], { params: { rating: 16, electrolytic: true } }),
      c('resistor', 16, 2, 220, '220 Ω', ['n2', 'n3']),
      c('led', 20, 2, 0, 'LED', ['n3', 'gnd'], { color: '#38bdf8', params: { vf: 2.8 } }),
    ],
  });

  examples.push({
    id: 'button-debounce', title: 'Button + debounce capacitor', board: 'uno',
    teach: 'Real buttons bounce for a few ms — the solver models it. The 100 nF capacitor across the button swallows the bounce; remove it (select + delete) and watch the serial count double-fire.',
    code: `// Count button presses on D2 (INPUT_PULLUP)
int count = 0;
int last = HIGH;
void setup() {
  pinMode(2, INPUT_PULLUP);
  pinMode(13, OUTPUT);
  Serial.begin(9600);
}
void loop() {
  int now = digitalRead(2);
  if (last == HIGH && now == LOW) {
    count = count + 1;
    Serial.print("press #");
    Serial.println(count);
    digitalWrite(13, HIGH);
  }
  if (now == HIGH) digitalWrite(13, LOW);
  last = now;
  delay(5);
}`,
    comps: [
      wire(4, 4, 12, 4, 'pin:D2', 'n1', '#38bdf8'),
      c('button', 14, 4, 0, 'push button', ['n1', 'gnd'], { params: { momentary: true } }),
      c('capacitor', 18, 4, 100e-9, '100 nF debounce', ['n1', 'gnd'], { params: { rating: 50 } }),
      wire(4, 8, 12, 8, 'pin:D13', 'n2'),
      c('resistor', 14, 8, 220, '220 Ω', ['n2', 'n3']),
      c('led', 18, 8, 0, 'LED', ['n3', 'gnd'], { color: '#2dd4bf', params: { vf: 2.0 } }),
    ],
  });

  examples.push({
    id: 'divider-adc', title: 'Voltage divider + ADC (potentiometer)', board: 'uno',
    teach: 'A potentiometer is two resistors with a moving tap. Drag the knob in the control strip: A0 reads the tap voltage, and the ADC itself loads the divider slightly (100 kΩ input) — parasitics are real here.',
    code: `// Read the potentiometer on A0
void setup() { Serial.begin(9600); }
void loop() {
  int raw = analogRead(A0);
  float volts = raw * 5.0 / 1023.0;
  Serial.print("ADC ");
  Serial.print(raw);
  Serial.print("  ");
  Serial.print(volts);
  Serial.println(" V");
  delay(250);
}`,
    comps: [
      wire(4, 2, 12, 2, 'rail', 'n1', '#ef4444'),
      c('pot', 14, 4, 10000, '10 kΩ pot', ['n1', 'n2', 'gnd'], { params: { position: 0.35 } }),
      wire(16, 4, 6, 10, 'n2', 'pin:A0', '#a78bfa'),
    ],
  });

  examples.push({
    id: 'transistor-switch', title: 'Transistor switch — drive a motor', board: 'uno',
    teach: 'A pin can source ~40 mA; the motor wants 300 mA. The NPN transistor is the muscle: 5 mA of base current (through 1 kΩ) switches the motor supply. The diode across the motor eats the inductive kick when it stops — flyback protection.',
    code: `// Motor via NPN transistor on D9
void setup() { pinMode(9, OUTPUT); Serial.begin(9600); }
void loop() {
  Serial.println("motor ON");
  digitalWrite(9, HIGH);
  delay(1500);
  Serial.println("motor OFF (watch the flyback diode)");
  digitalWrite(9, LOW);
  delay(1500);
}`,
    comps: [
      wire(4, 4, 10, 4, 'pin:D9', 'n1'),
      c('resistor', 12, 4, 1000, '1 kΩ base', ['n1', 'nb']),
      c('npn', 16, 6, 0, 'NPN transistor', ['nc', 'nb', 'gnd'], { params: { beta: 180 } }),
      c('supply', 8, 12, 6, '6 V supply', ['rail6', 'gnd'], { params: { limit: 1.0 } }),
      wire(10, 12, 14, 10, 'rail6', 'nm', '#ef4444'),
      c('motor', 16, 10, 0, 'DC motor', ['nm', 'nc'], { params: { rw: 6, ke: 0.012, kt: 0.012 } }),
      c('diode', 20, 10, 0, 'flyback diode', ['nc', 'nm'], { params: { vf: 0.7 } }),
    ],
  });

  examples.push({
    id: 'cap-discharge', title: 'Capacitor discharge timer', board: 'uno',
    teach: 'Charge 100 µF through 10 kΩ (τ = 1 s), then watch it discharge. The scope shows the exponential; the LED dims as the capacitor empties. Leakage (2 MΩ) means it self-discharges even unplugged — slowly.',
    code: `// Charge, then let the capacitor run the LED
void setup() {
  pinMode(8, OUTPUT);
  Serial.begin(9600);
}
void loop() {
  Serial.println("charging...");
  digitalWrite(8, HIGH);
  delay(3000);
  Serial.println("discharging through the LED");
  pinMode(8, INPUT);
  delay(4000);
  pinMode(8, OUTPUT);
}`,
    comps: [
      wire(4, 4, 10, 4, 'pin:D8', 'n1'),
      c('resistor', 12, 4, 10000, '10 kΩ', ['n1', 'n2']),
      c('capacitor', 16, 6, 100e-6, '100 µF', ['n2', 'gnd'], { params: { rating: 16, electrolytic: true, esr: 0.4 } }),
      c('resistor', 16, 2, 470, '470 Ω', ['n2', 'n3']),
      c('led', 20, 2, 0, 'LED', ['n3', 'gnd'], { color: '#f59e0b', params: { vf: 2.0 } }),
    ],
  });

  examples.push({
    id: 'tone-melody', title: 'Tone melody — passive piezo', board: 'uno',
    teach: 'A passive piezo is a capacitor: steady DC is silent, a square wave sings. tone() drives it; turn sound on (gesture-gated, volume-capped) and hear the scale. The scope shows the drive waveform.',
    code: `// A little scale on the passive piezo (D8)
void setup() { pinMode(8, OUTPUT); }
void loop() {
  tone(8, 262); delay(300);
  tone(8, 330); delay(300);
  tone(8, 392); delay(300);
  tone(8, 523); delay(500);
  noTone(8); delay(600);
}`,
    comps: [
      wire(4, 4, 12, 4, 'pin:D8', 'n1', '#f59e0b'),
      c('buzzer-passive', 14, 4, 0, 'passive piezo', ['n1', 'gnd']),
    ],
  });

  examples.push({
    id: 'pwm-volume', title: 'PWM volume — speaker + pot', board: 'uno',
    teach: 'A dynamic speaker is a voice coil: resistance + inductance + back-EMF, and the cone really moves in the solver. The potentiometer is a volume control; push it too far and the coil overheats.',
    code: `// Siren through a speaker; pot = volume
void setup() { pinMode(9, OUTPUT); }
void loop() {
  for (int f = 400; f < 1200; f = f + 40) {
    tone(9, f);
    delay(40);
  }
  for (int f = 1200; f > 400; f = f - 40) {
    tone(9, f);
    delay(40);
  }
}`,
    comps: [
      wire(4, 4, 10, 4, 'pin:D9', 'n1'),
      c('pot', 12, 4, 100, '100 Ω volume', ['n1', 'n2', 'gnd'], { params: { position: 0.6 } }),
      c('speaker', 16, 4, 8, '8 Ω speaker', ['n2', 'gnd'], { params: { rating: 0.5 } }),
    ],
  });

  examples.push({
    id: 'transistor-amp', title: 'Transistor amplifier (mic → speaker)', board: 'uno',
    teach: 'Common-emitter amplifier: the mic signal (millivolts) modulates base current; collector current through the speaker is β× bigger. Watch clipping when you raise the mic level slider — that is overdrive.',
    code: `// No sketch needed: this is an analog circuit.
// Raise the mic level and watch the scope clip.
void setup() { Serial.begin(9600); Serial.println("analog amp — no code"); }
void loop() { delay(1000); }`,
    comps: [
      c('mic', 6, 8, 0, 'microphone', ['nmic', 'gnd'], { params: { signalV: 0.01, freq: 440 } }),
      c('capacitor', 10, 8, 10e-6, '10 µF coupling', ['nmic', 'nb'], { params: { rating: 16 } }),
      wire(4, 2, 14, 2, 'rail', 'nrail', '#ef4444'),
      c('resistor', 14, 4, 47000, '47 kΩ bias', ['nrail', 'nb']),
      c('resistor', 18, 4, 1000, '1 kΩ collector', ['nrail', 'nc']),
      c('npn', 16, 8, 0, 'NPN transistor', ['nc', 'nb', 'ne'], { params: { beta: 180 } }),
      c('resistor', 16, 12, 220, '220 Ω emitter', ['ne', 'gnd']),
      c('capacitor', 20, 6, 100e-6, '100 µF out', ['nc', 'nspk'], { params: { rating: 16 } }),
      c('speaker', 24, 6, 8, '8 Ω speaker', ['nspk', 'gnd'], { params: { rating: 0.5 } }),
    ],
  });

  examples.push({
    id: 'radio-audio', title: 'AM/FM radio — hear the demodulation', board: 'esp32', wireless: 'radio',
    teach: 'The wireless panel generates a scaled AM/FM signal, shows its spectrum, and demodulates it to audio. Tune the LC tank (f = 1/2π√LC) onto the carrier and the field meter peaks — that is what a radio front-end does.',
    code: `// Radio lives in the Wireless panel (scaled model).
// The ESP32-class board just reports in.
void setup() { Serial.begin(115200); Serial.println("radio bench ready"); }
void loop() { delay(1000); }`,
    comps: [
      c('inductor', 12, 4, 220e-6, '220 µH coil', ['n1', 'gnd'], { params: { rw: 3 } }),
      c('capacitor', 16, 4, 100e-12, '100 pF tank cap', ['n1', 'gnd'], { params: { rating: 50 } }),
      c('diode', 20, 4, 0, 'detector diode', ['n1', 'n2'], { params: { vf: 0.3 } }),
      c('resistor', 22, 6, 10000, '10 kΩ load', ['n2', 'gnd']),
      c('speaker', 24, 4, 32, '32 Ω earpiece', ['n2', 'gnd'], { params: { rating: 0.25 } }),
    ],
  });

  examples.push({
    id: 'crystal-radio', title: 'Crystal radio — no battery at all', board: 'uno', wireless: 'radio',
    teach: 'A coil, a capacitor, a diode and a high-impedance earpiece: the energy comes from the radio wave itself. Resonance selects one station; the diode envelope-detects the audio. Simplified model — the field meter shows why antenna length matters.',
    code: `// No power, no code — the wave does the work.
void setup() { Serial.begin(9600); Serial.println("crystal set: tune the tank"); }
void loop() { delay(1000); }`,
    comps: [
      c('inductor', 12, 4, 240e-6, '240 µH antenna coil', ['n1', 'gnd'], { params: { rw: 4 } }),
      c('capacitor', 16, 4, 150e-12, '150 pF tuning cap', ['n1', 'gnd'], { params: { rating: 50 } }),
      c('diode', 20, 4, 0, 'germanium-style diode', ['n1', 'n2'], { params: { vf: 0.25 } }),
      c('jack', 24, 4, 2000, '2 kΩ earpiece jack', ['n2', 'gnd']),
    ],
  });

  examples.push({
    id: 'fm-tank', title: 'FM tank oscillator', board: 'esp32', wireless: 'radio',
    teach: 'An LC tank rings at f = 1/2π√LC. With 100 nH and 25 pF that is ~100 MHz — the FM band. The spectrum analyzer shows the carrier; change L or C with the sliders and watch it move.',
    code: `// Tank maths in the Wireless panel.
void setup() { Serial.begin(115200); }
void loop() {
  Serial.println("tank ringing — see spectrum");
  delay(2000);
}`,
    comps: [
      c('inductor', 12, 4, 100e-9, '100 nH', ['n1', 'gnd'], { params: { rw: 0.5 } }),
      c('capacitor', 16, 4, 25e-12, '25 pF', ['n1', 'gnd'], { params: { rating: 50 } }),
      c('npn', 20, 6, 0, 'NPN (oscillator)', ['nrail', 'n1', 'ne'], { params: { beta: 120 } }),
      wire(4, 2, 20, 2, 'rail', 'nrail', '#ef4444'),
      c('resistor', 20, 10, 470, '470 Ω emitter', ['ne', 'gnd']),
    ],
  });

  examples.push({
    id: 'wifi-web-led', title: 'Wi-Fi web LED + RSSI', board: 'esp32', wireless: 'wifi',
    teach: 'The virtual ESP32 scans, joins vhdlcodes-lab, and serves a page. RSSI follows path loss + obstacles — drag the distance slider in the wireless panel and watch the link budget. Packet animation shows association → DHCP → HTTP.',
    code: `// Virtual Wi-Fi: scan, join, serve an LED page
void setup() {
  pinMode(2, OUTPUT);
  Serial.begin(115200);
  WiFi.mode(WIFI_STA);
  WiFi.begin("vhdlcodes-lab", "password");
  while (WiFi.status() != WL_CONNECTED) delay(100);
  Serial.print("IP: ");
  Serial.println(WiFi.localIP());
}
void loop() {
  Serial.print("RSSI ");
  Serial.print(WiFi.RSSI());
  Serial.println(" dBm");
  digitalWrite(2, HIGH);
  delay(800);
  digitalWrite(2, LOW);
  delay(800);
}`,
    comps: [
      wire(4, 4, 12, 4, 'pin:GPIO2', 'n1'),
      c('resistor', 14, 4, 220, '220 Ω', ['n1', 'n2']),
      c('led', 18, 4, 0, 'LED (3.3 V logic!)', ['n2', 'gnd'], { color: '#2dd4bf', params: { vf: 2.0 } }),
    ],
  });

  examples.push({
    id: 'robot-line', title: 'Robot line follower', board: 'uno', robot: true,
    teach: 'Two IR sensors, two motors, one differential-drive chassis. The sketch reads the line sensors (D4/D5) and steers; the arena shows physics-lite motion, obstacle stop via the ultrasonic ranger (A1). Edit the steering and see it hunt or glide.',
    code: `// Line follower: sensors D4 (left) D5 (right)
// Motors: D9 left PWM, D10 right PWM
void setup() {
  pinMode(4, INPUT);
  pinMode(5, INPUT);
  pinMode(9, OUTPUT);
  pinMode(10, OUTPUT);
  Serial.begin(9600);
}
void loop() {
  int left = digitalRead(4);
  int right = digitalRead(5);
  int range = analogRead(A1);
  if (range < 60) {
    analogWrite(9, 0);
    analogWrite(10, 160);
    Serial.println("obstacle — turning");
  } else if (left == 1 && right == 0) {
    analogWrite(9, 70);
    analogWrite(10, 200);
  } else if (right == 1 && left == 0) {
    analogWrite(9, 200);
    analogWrite(10, 70);
  } else {
    analogWrite(9, 180);
    analogWrite(10, 180);
  }
  delay(30);
}`,
    comps: [
      wire(4, 2, 10, 2, 'pin:D9', 'nml'),
      wire(4, 4, 10, 4, 'pin:D10', 'nmr'),
      c('hbridge', 12, 3, 0, 'H-bridge L', ['nhl', 'gnd'], { params: { dir: 1, duty: 0.7, vcc: 6 } }),
      c('hbridge', 12, 6, 0, 'H-bridge R', ['nhr', 'gnd'], { params: { dir: 1, duty: 0.7, vcc: 6 } }),
      c('resistor', 10, 2, 1000, 'driver input L', ['nml', 'gnd']),
      c('resistor', 10, 5, 1000, 'driver input R', ['nmr', 'gnd']),
      c('motor', 16, 2, 0, 'left motor', ['nhl', 'gnd'], { params: { rw: 6 } }),
      c('motor', 16, 5, 0, 'right motor', ['nhr', 'gnd'], { params: { rw: 6 } }),
      c('sensor', 12, 8, 0, 'IR line sensor L', ['rail', 'gnd', 'pin:D4'], { params: { outV: 0 } }),
      c('sensor', 16, 8, 0, 'IR line sensor R', ['rail', 'gnd', 'pin:D5'], { params: { outV: 0 } }),
      c('sensor', 20, 8, 0, 'ultrasonic ranger', ['rail', 'gnd', 'pin:A1'], { params: { outV: 2.5 } }),
      c('supply', 8, 12, 7.4, '2S battery 7.4 V', ['railb', 'gnd'], { params: { limit: 2.0 } }),
    ],
  });

  examples.push({
    id: 'esp32-web-led', title: 'ESP32 web LED (3.3 V lesson)', board: 'esp32', wireless: 'wifi',
    teach: 'Same LED, 3.3 V logic: (3.3 − 2) V / 220 Ω ≈ 6 mA, or about 5 mA once the pin’s own 40 Ω counts. That is dimmer than on the 5 V board, and a 5 V signal into this pin could damage it. Level matters; the solver shows both.',
    code: `// ESP32-class: 3.3 V logic, virtual Wi-Fi
void setup() {
  pinMode(2, OUTPUT);
  Serial.begin(115200);
  WiFi.begin("vhdlcodes-lab", "password");
  while (WiFi.status() != WL_CONNECTED) delay(100);
  Serial.println(WiFi.localIP());
}
void loop() {
  digitalWrite(2, HIGH);
  delay(400);
  digitalWrite(2, LOW);
  delay(400);
}`,
    comps: [
      wire(4, 4, 12, 4, 'pin:GPIO2', 'n1'),
      c('resistor', 14, 4, 220, '220 Ω', ['n1', 'n2']),
      c('led', 18, 4, 0, 'LED', ['n2', 'gnd'], { color: '#f59e0b', params: { vf: 2.0 } }),
    ],
  });

  examples.push({
    id: 'relay-servo', title: 'Relay + servo — click and sweep', board: 'uno',
    teach: 'The relay coil (70 Ω, inductive) clicks its contact over to run the lamp circuit; the flyback diode protects the transistor. The servo takes a pulse-width command and slews to the angle, drawing real current while it moves.',
    code: `// Relay on D7 (via transistor), servo on D9
Servo arm;
void setup() {
  pinMode(7, OUTPUT);
  arm.attach(9);
  Serial.begin(9600);
}
void loop() {
  digitalWrite(7, HIGH);
  arm.write(20);
  Serial.println("relay ON, arm 20");
  delay(1200);
  digitalWrite(7, LOW);
  arm.write(160);
  Serial.println("relay OFF, arm 160");
  delay(1200);
}`,
    comps: [
      wire(4, 2, 10, 2, 'pin:D7', 'n1'),
      c('resistor', 12, 2, 1000, '1 kΩ base', ['n1', 'nb']),
      c('npn', 14, 5, 0, 'NPN transistor', ['nc', 'nb', 'gnd'], { params: { beta: 180 } }),
      wire(4, 8, 12, 8, 'rail', 'nrail', '#ef4444'),
      c('relay', 16, 6, 0, 'relay 5 V coil', ['nrail', 'nc', 'ncom', 'nno', 'nnc'], { params: { coilR: 70 } }),
      c('diode', 12, 6, 0, 'flyback diode', ['nc', 'nrail'], { params: { vf: 0.7 } }),
      wire(16, 10, 16, 12, 'nrail', 'ncom', '#ef4444'),
      c('led', 20, 10, 0, 'lamp LED', ['nno', 'nlamp'], { color: '#f5d90a', params: { vf: 2.2 } }),
      c('resistor', 22, 10, 100, '100 Ω', ['nlamp', 'gnd']),
      c('servo', 20, 3, 0, 'servo', ['nrail', 'gnd', 'pin:D9']),
    ],
  });

  examples.push({
    id: 'switches', title: 'Switches playground — sticky, DIP, encoder', board: 'uno',
    teach: 'Every tactile control in one circuit: latching toggle, slide switch, 4-bit DIP, arcade button, rotary encoder and a pot knob. They snap, bounce in the solver, and are fully keyboard/ARIA operable in the control strip.',
    code: `// Read the DIP switch (D4..D7) as a number
void setup() {
  pinMode(4, INPUT_PULLUP);
  pinMode(5, INPUT_PULLUP);
  pinMode(6, INPUT_PULLUP);
  pinMode(7, INPUT_PULLUP);
  Serial.begin(9600);
}
void loop() {
  int v = 0;
  if (digitalRead(4) == LOW) v = v + 1;
  if (digitalRead(5) == LOW) v = v + 2;
  if (digitalRead(6) == LOW) v = v + 4;
  if (digitalRead(7) == LOW) v = v + 8;
  Serial.print("DIP value: ");
  Serial.println(v);
  delay(300);
}`,
    comps: [
      c('switch', 10, 2, 0, 'latching toggle', ['rail', 'nled'], { params: { kind: 'toggle', closed: true } }),
      c('resistor', 14, 2, 220, '220 Ω', ['nled', 'nled2']),
      c('led', 18, 2, 0, 'LED', ['nled2', 'gnd'], { color: '#2dd4bf', params: { vf: 2.0 } }),
      c('switch', 10, 5, 0, 'slide switch', ['rail', 'nbuzz'], { params: { kind: 'slide', closed: false } }),
      c('buzzer-active', 14, 5, 0, 'active buzzer', ['nbuzz', 'gnd']),
      c('switch', 10, 8, 0, 'DIP 1', ['pin:D4', 'gnd'], { params: { kind: 'dip', bit: 0, closed: true } }),
      c('switch', 12, 8, 0, 'DIP 2', ['pin:D5', 'gnd'], { params: { kind: 'dip', bit: 1, closed: false } }),
      c('switch', 14, 8, 0, 'DIP 3', ['pin:D6', 'gnd'], { params: { kind: 'dip', bit: 2, closed: true } }),
      c('switch', 16, 8, 0, 'DIP 4', ['pin:D7', 'gnd'], { params: { kind: 'dip', bit: 3, closed: false } }),
      c('button', 20, 5, 0, 'arcade button', ['pin:D2', 'gnd'], { params: { kind: 'arcade', momentary: true } }),
      c('encoder', 20, 8, 0, 'rotary encoder', ['pin:D11', 'pin:D12', 'gnd'], { params: { a: 1, b: 1 } }),
      c('pot', 24, 5, 10000, 'knob pot 10 kΩ', ['rail', 'pin:A0', 'gnd'], { params: { position: 0.5, kind: 'knob' } }),
    ],
  });

  examples.push({
    id: 'burn-demo', title: 'What not to do — burning demo', board: 'uno',
    teach: 'An LED straight across 5 V, a reversed electrolytic, and a shorted jumper. Run it: smoke, char, magic-smoke messages with the real numbers, then Repair/Replace. This is the cheapest way to learn these lessons.',
    code: `// Deliberately wrong. Watch, learn, repair.
void setup() { pinMode(13, OUTPUT); digitalWrite(13, HIGH); }
void loop() { delay(1000); }`,
    comps: [
      wire(4, 2, 12, 2, 'pin:D13', 'n1', '#ef4444'),
      c('led', 14, 2, 0, 'LED — no resistor!', ['n1', 'gnd'], { color: '#ff4444', params: { vf: 2.0 } }),
      wire(4, 6, 12, 6, 'rail', 'n2', '#ef4444'),
      c('capacitor', 14, 6, 100e-6, 'electrolytic REVERSED', ['gnd', 'n2'], { params: { rating: 16, electrolytic: true } }),
      c('resistor', 18, 6, 10, '10 Ω (0.25 W)', ['n2', 'gnd'], { params: { rating: 0.25 } }),
    ],
  });

  examples.push({
    id: 'seven-seg', title: '7-segment display', board: 'uno',
    teach: 'Seven LEDs in a figure-eight. Each segment needs its own resistor; the sketch counts 0–9 by lighting the right pattern. Common-cathode here — flip the thinking for common-anode parts.',
    code: `// Count 0..9 on a 7-seg (segments a..g = D2..D8)
int patterns[10] = {63, 6, 91, 79, 102, 109, 125, 7, 127, 111};
void setup() {
  for (int p = 2; p <= 8; p = p + 1) pinMode(p, OUTPUT);
}
void loop() {
  for (int d = 0; d < 10; d = d + 1) {
    for (int s = 0; s < 7; s = s + 1) {
      int on = (patterns[d] >> s) & 1;
      digitalWrite(2 + s, on);
    }
    delay(600);
  }
}`,
    comps: [
      c('sevenseg', 16, 5, 0, '7-segment', ['na', 'nb', 'nc2', 'nd', 'ne', 'nf', 'ng', 'gnd']),
      wire(4, 2, 12, 2, 'pin:D2', 'na'),
      wire(4, 3, 12, 3, 'pin:D3', 'nb'),
      wire(4, 4, 12, 4, 'pin:D4', 'nc2'),
      wire(4, 5, 12, 5, 'pin:D5', 'nd'),
      wire(4, 6, 12, 6, 'pin:D6', 'ne'),
      wire(4, 7, 12, 7, 'pin:D7', 'nf'),
      wire(4, 8, 12, 8, 'pin:D8', 'ng'),
    ],
  });

  examples.push({
    id: 'fm-radio-breadboard', title: 'FM radio — built on the breadboard', board: 'giga', wireless: 'radio',
    teach: 'Every part is on the breadboard: whip antenna feeds the LC tank (100 nH + 25 pF resonates near 100 MHz, f = 1/2π√LC), the RF module demodulates (simplified model), audio drives the speaker. Drag L or C values in the inspector and the resonance readout follows. The Giga R1-class board just supervises over serial.',
    code: `// FM radio on the breadboard; Giga-class board supervises.
void setup() {
  Serial.begin(115200);
  Serial.println("FM bench: tank ~100 MHz, antenna up");
}
void loop() { delay(2000); }`,
    comps: [
      c('antenna', 4, 3, 0, 'whip antenna', ['nant', 'gnd'], { params: { radiationR: 50, kind: 'whip' } }),
      wire(4, 5, 9, 5, 'nant', 'ntank', '#38bdf8'),
      c('inductor', 11, 4, 100e-9, '100 nH tank coil', ['ntank', 'gnd'], { params: { rw: 0.5 } }),
      c('capacitor', 15, 4, 25e-12, '25 pF tank cap', ['ntank', 'gnd'], { params: { rating: 50 } }),
      c('rf-module', 19, 5, 0, 'FM receiver module', ['rail', 'gnd', 'ntank'], { params: { drawA: 0.02 } }),
      wire(19, 8, 22, 8, 'ntank', 'naud', '#f59e0b'),
      c('capacitor', 22, 6, 10e-6, '10 µF audio coupling', ['ntank', 'naud'], { params: { rating: 16 } }),
      c('speaker', 24, 4, 32, '32 Ω speaker', ['naud', 'gnd'], { params: { rating: 0.25 } }),
    ],
  });

  examples.push({
    id: 'wifi-module-breadboard', title: 'Wi-Fi module on the breadboard — web LED', board: 'uno', wireless: 'wifi',
    teach: 'An Uno-class board has no radio, so you add one: the Wi-Fi module sits on the breadboard, powered from the rail (watch its 160 mA TX draw in the supply meter), enable pin driven by D8. Run, then scan/connect/HTTP in the wireless panel — packets animate from the placed module. Unplug its power wire and the radio dies: modules are circuits too.',
    code: `// Wi-Fi module on the breadboard, enable on D8.
void setup() {
  pinMode(8, OUTPUT);
  pinMode(13, OUTPUT);
  Serial.begin(9600);
  digitalWrite(8, HIGH);
  Serial.println("wifi module enabled - scan in wireless panel");
  WiFi.begin("vhdlcodes-lab", "password");
  while (WiFi.status() != WL_CONNECTED) delay(100);
  Serial.print("IP: ");
  Serial.println(WiFi.localIP());
}
void loop() {
  digitalWrite(13, HIGH);
  delay(700);
  digitalWrite(13, LOW);
  delay(700);
}`,
    comps: [
      c('wifi-module', 14, 4, 0, 'Wi-Fi module', ['rail', 'gnd', 'nen'], { params: { drawA: 0.16 } }),
      wire(4, 2, 14, 2, 'pin:D8', 'nen', '#a78bfa'),
      c('antenna', 20, 3, 0, '2.4 GHz antenna', ['nant', 'gnd'], { params: { radiationR: 50, kind: 'patch' } }),
      wire(18, 5, 20, 5, 'rail', 'nant', '#38bdf8'),
      wire(4, 8, 12, 8, 'pin:D13', 'n1'),
      c('resistor', 14, 8, 220, '220 Ω', ['n1', 'n2']),
      c('led', 18, 8, 0, 'web LED', ['n2', 'gnd'], { color: '#38bdf8', params: { vf: 2.0 } }),
    ],
  });

  examples.push({
    id: 'ble-beacon-breadboard', title: 'BLE beacon — advertise from the breadboard', board: 'giga', wireless: 'ble',
    teach: 'The BLE module on the breadboard advertises on channels 37/38/39 (watch the wavefronts), drawing only ~35 mA. The Giga R1-class board also has built-in BLE — compare: module on a breadboard vs radio on the board. Scan in the wireless panel to see the GATT tree.',
    code: `// BLE beacon: module enabled from D9.
void setup() {
  pinMode(9, OUTPUT);
  Serial.begin(115200);
  digitalWrite(9, HIGH);
  Serial.println("BLE beacon advertising on ch 37/38/39");
}
void loop() { delay(1000); }`,
    comps: [
      c('ble-module', 14, 4, 0, 'BLE module', ['rail', 'gnd', 'nen'], { params: { drawA: 0.035 } }),
      wire(4, 2, 14, 2, 'pin:D9', 'nen', '#a78bfa'),
      c('antenna', 20, 3, 0, 'BLE antenna', ['nant', 'gnd'], { params: { radiationR: 50, kind: 'dipole' } }),
      c('crystal', 10, 8, 12e-15, '16 MHz crystal', ['nxtal', 'gnd'], { params: { esr: 40 } }),
      c('capacitor', 14, 8, 18e-12, '18 pF load cap', ['nxtal', 'gnd'], { params: { rating: 50 } }),
      c('led', 22, 8, 0, 'beacon LED', ['nled', 'gnd'], { color: '#a78bfa', params: { vf: 2.4 } }),
      c('resistor', 18, 8, 330, '330 Ω', ['nen', 'nled']),
    ],
  });

  examples.push({
    id: 'beamforming-grid', title: 'Beamforming array — steer the beam on the grid', board: 'giga', wireless: 'beam', mode: 'grid',
    teach: 'Six patch elements on the grid, each fed through the RF module with its own phase. Click an element and drag its phase slider: the beam pattern overlay steers. Equal phase steps across the row aim the beam; random phases scatter it. This is Wi-Fi/5G beamforming with your hands on it.',
    code: `// Phased array: phase per element aims the beam.
void setup() {
  Serial.begin(115200);
  Serial.println("array up: click an element, drag phase");
}
void loop() { delay(1000); }`,
    comps: [
      c('rf-module', 5, 11, 0, 'RF feed module', ['rail', 'gnd', 'nfeed'], { params: { drawA: 0.05 } }),
      ...[0, 1, 2, 3, 4, 5].map((k) => c('array-element', 7 + k * 3, 6, 0, `element ${k + 1}`, [`nfeed${k}`, 'gnd'], { params: { radiationR: 50, phaseDeg: k * 30 } })),
      ...[0, 1, 2, 3, 4, 5].map((k) => wire(6.1, 10.5, 5.9 + k * 3, 6, 'nfeed', `nfeed${k}`, '#38bdf8')), // pin to pin
    ],
  });


  examples.push({
    id: 'antenna-2g4', title: '2.4 GHz antenna + matching network', board: 'esp32', wireless: 'wifi',
    teach: 'A 2.4 GHz IFA trace antenna is only ~19 mm on FR4 (the substrate slows the wave: lambda/4 in free space is 31 mm). The 2.2 nH + 1.0 pF network matches it to 50 ohm so power radiates instead of bouncing back — S11 below -10 dB is the shipping bar. Design your own lengths, bands and matching in the Wireless antenna lab, then build it here.',
    code: `// 2.4 GHz antenna bench: radio on, watch RSSI in the wireless panel.
void setup() {
  Serial.begin(115200);
  Serial.println("IFA antenna + L/C match: try removing the match parts");
}
void loop() { delay(1000); }`,
    comps: [
      c('wifi-module', 12, 4, 0, 'Wi-Fi module', ['rail', 'gnd', 'nen'], { params: { drawA: 0.08 } }),
      wire(4, 2, 12, 2, 'pin:D9', 'nen', '#38bdf8'),
      c('inductor', 17, 3, 2.2e-9, '2.2 nH match', ['nrf', 'nant'], { params: { rw: 0.4 } }),
      c('capacitor', 19, 6, 1.0e-12, '1.0 pF match', ['nant', 'gnd'], { params: { rating: 50 } }),
      c('antenna', 22, 3, 0, 'IFA trace antenna ~19 mm', ['nant', 'gnd'], { params: { radiationR: 50, kind: 'ifa' } }),
      c('led', 22, 8, 0, 'TX LED', ['nled', 'gnd'], { color: '#2dd4bf', params: { vf: 2.4 } }),
      c('resistor', 18, 8, 330, '330 ohm', ['nen', 'nled']),
    ],
  });

  examples.push({
    id: 'opamp-amp', title: 'Op-amp amplifier — gain from two resistors', board: 'uno',
    teach: 'Non-inverting amplifier: the divider makes 1.25 V, gain = 1 + Rf/Rin = 1 + 20k/10k = 3, so the output sits at 3.75 V and lights the LED. The op-amp fights to keep its two inputs equal — that one rule derives every op-amp circuit. Tap the output node with probe A to read it live. Simplified model, labelled: finite gain, saturation 0.15 V inside the rails, slew/GBW are parameters, not a transistor-level core. Try Rf = 100k: the output saturates at the rail instead of reaching 13.75 V.',
    code: `// Analog circuit: no sketch needed, the solver does it all.
void setup() {
  Serial.begin(9600);
  Serial.println("op-amp gain = 1 + Rf/Rin = 3, in 1.25V out 3.75V");
}
void loop() { delay(1000); }`,
    comps: [
      wire(2, 2, 8, 2, 'rail', 'nrail', '#ef4444'),
      c('resistor', 9, 3, 30000, '30 kΩ', ['nrail', 'nin']),
      c('resistor', 9, 7, 10000, '10 kΩ', ['nin', 'gnd']),
      c('opamp', 15, 5, 0, 'op-amp (simplified)', ['nout', 'nin', 'nm', 'rail', 'gnd'], { params: { gain: 2000, slewVus: 0.5, gbwMHz: 1 } }),
      c('resistor', 15, 2, 20000, 'Rf 20 kΩ', ['nm', 'nout']),
      c('resistor', 12, 8, 10000, 'Rin 10 kΩ', ['nm', 'gnd']),
      c('resistor', 20, 5, 470, '470 Ω', ['nout', 'nled']),
      c('led', 24, 5, 0, 'LED', ['nled', 'gnd'], { color: '#2dd4bf', params: { vf: 2.0 } }),
    ],
  });

  examples.push({
    id: 'comparator-thermostat', title: 'Comparator thermostat — hysteresis stops chatter', board: 'uno',
    teach: 'The NTC thermistor divider falls as temperature rises; the comparator trips when it crosses the 2.73 V reference and the LED (your heater/fan) switches. Click the thermistor and dial the temperature up past ~22 C. Hysteresis (0.1 V here) means the switch-off point is lower than switch-on — without it, noise at the threshold makes the output chatter. Same circuit with positive feedback is a Schmitt trigger.',
    code: `// Analog thermostat: dial the thermistor temperature.
void setup() {
  Serial.begin(9600);
  Serial.println("thermostat: heat past ~22C, LED on");
}
void loop() { delay(1000); }`,
    comps: [
      c('resistor', 8, 3, 10000, '10 kΩ', ['rail', 'nsense']),
      c('thermistor', 8, 7, 10000, 'NTC 10 kΩ', ['nsense', 'gnd'], { params: { beta: 3950, tempC: 20 } }),
      c('resistor', 12, 3, 10000, '10 kΩ', ['rail', 'nref']),
      c('resistor', 12, 7, 12000, '12 kΩ', ['nref', 'gnd']),
      c('comparator', 17, 5, 0, 'comparator', ['nout', 'nref', 'nsense', 'rail', 'gnd'], { params: { hysteresis: 0.1 } }),
      c('resistor', 21, 5, 330, '330 Ω', ['nout', 'nled']),
      c('led', 25, 5, 0, 'heater LED', ['nled', 'gnd'], { color: '#f59e0b', params: { vf: 2.0 } }),
    ],
  });

  examples.push({
    id: 'timer555-blinker', title: '555 blinker — astable timing from R and C', board: 'uno',
    teach: 'The classic 555 astable: the capacitor charges through R1+R2 and discharges through R2, bouncing between 1/3 and 2/3 of the supply. f = 1.44 / ((R1 + 2*R2) * C) = 1.44 / (30k * 10u) = 4.8 Hz. Click R1, R2 or the capacitor and dial them — the blink rate follows the formula. Probe the capacitor node to watch the exponential sawtooth between the thresholds. Simplified push-pull output, labelled.',
    code: `// 555 astable: f = 1.44/((R1+2R2)C) = 4.8 Hz
void setup() {
  Serial.begin(9600);
  Serial.println("555 blinking at 4.8 Hz - dial R or C");
}
void loop() { delay(1000); }`,
    comps: [
      c('resistor', 8, 3, 10000, 'R1 10 kΩ', ['rail', 'ndis']),
      c('resistor', 12, 3, 10000, 'R2 10 kΩ', ['ndis', 'nth']),
      c('capacitor', 12, 7, 10e-6, '10 µF', ['nth', 'gnd'], { params: { rating: 16, electrolytic: true } }),
      c('timer555', 17, 5, 0, '555 timer', ['rail', 'gnd', 'nout', 'nth', 'nth', 'ndis']),
      c('resistor', 21, 5, 220, '220 Ω', ['nout', 'nled']),
      c('led', 25, 5, 0, 'LED', ['nled', 'gnd'], { color: '#ff4444', params: { vf: 2.0 } }),
    ],
  });

  examples.push({
    id: 'logic-playground', title: 'Logic playground — gates + D flip-flop', board: 'uno',
    teach: 'Flip switches A and B and read the truth tables off the LEDs: AND needs both, OR needs either, XOR needs exactly one. The D flip-flop below copies D (= switch A) to Q only on the rising edge of the clock button — that edge-triggered memory is the atom every register and counter is built from. Simplified CMOS levels, labelled: threshold at half supply.',
    code: `// Logic playground: switches A/B, clock button for the DFF.
void setup() {
  Serial.begin(9600);
  Serial.println("AND OR XOR + D flip-flop: flip A and B");
}
void loop() { delay(1000); }`,
    comps: [
      c('switch', 5, 3, 0, 'switch A', ['rail', 'na'], { params: { kind: 'toggle', closed: true } }),
      c('resistor', 8, 3, 10000, '10 kΩ pull-down', ['na', 'gnd']),
      c('switch', 5, 6, 0, 'switch B', ['rail', 'nb'], { params: { kind: 'toggle', closed: false } }),
      c('resistor', 8, 6, 10000, '10 kΩ pull-down', ['nb', 'gnd']),
      c('logic', 13, 3, 0, 'AND gate', ['na', 'nb', 'nand', 'rail', 'gnd'], { params: { gate: 'AND' } }),
      c('resistor', 17, 3, 330, '330 Ω', ['nand', 'nled1']),
      c('led', 20, 3, 0, 'AND LED', ['nled1', 'gnd'], { color: '#2dd4bf', params: { vf: 2.0 } }),
      c('logic', 13, 6, 0, 'OR gate', ['na', 'nb', 'nor', 'rail', 'gnd'], { params: { gate: 'OR' } }),
      c('resistor', 17, 6, 330, '330 Ω', ['nor', 'nled2']),
      c('led', 20, 6, 0, 'OR LED', ['nled2', 'gnd'], { color: '#38bdf8', params: { vf: 2.0 } }),
      c('logic', 13, 9, 0, 'XOR gate', ['na', 'nb', 'nxor', 'rail', 'gnd'], { params: { gate: 'XOR' } }),
      c('resistor', 17, 9, 330, '330 Ω', ['nxor', 'nled3']),
      c('led', 20, 9, 0, 'XOR LED', ['nled3', 'gnd'], { color: '#f59e0b', params: { vf: 2.0 } }),
      c('button', 5, 12, 0, 'clock button', ['rail', 'nclk'], { params: { momentary: true } }),
      c('resistor', 8, 12, 10000, '10 kΩ pull-down', ['nclk', 'gnd']),
      c('dff', 13, 12, 0, 'D flip-flop', ['na', 'nclk', 'nq', 'nqb', 'rail', 'gnd']),
      c('resistor', 17, 12, 330, '330 Ω', ['nq', 'nled4']),
      c('led', 20, 12, 0, 'Q LED', ['nled4', 'gnd'], { color: '#a78bfa', params: { vf: 2.0 } }),
    ],
  });

  const META: Record<string, [ExampleCategory, 1 | 2 | 3]> = {
  'blink': ['getting-started', 1],
  'pwm-fade': ['getting-started', 1],
  'button-debounce': ['getting-started', 1],
  'divider-adc': ['sensors', 1],
  'transistor-switch': ['motors', 2],
  'cap-discharge': ['power', 1],
  'tone-melody': ['audio-radio', 1],
  'pwm-volume': ['audio-radio', 2],
  'transistor-amp': ['audio-radio', 3],
  'radio-audio': ['audio-radio', 2],
  'crystal-radio': ['audio-radio', 2],
  'fm-tank': ['audio-radio', 3],
  'wifi-web-led': ['wireless', 2],
  'robot-line': ['robots', 2],
  'esp32-web-led': ['wireless', 1],
  'relay-servo': ['motors', 2],
  'switches': ['digital', 1],
  'burn-demo': ['fun', 1],
  'seven-seg': ['digital', 2],
  'fm-radio-breadboard': ['audio-radio', 3],
  'wifi-module-breadboard': ['wireless', 2],
  'ble-beacon-breadboard': ['wireless', 2],
  'beamforming-grid': ['wireless', 3],
  'antenna-2g4': ['wireless', 3],
  'opamp-amp': ['analog', 2],
  'comparator-thermostat': ['sensors', 2],
  'timer555-blinker': ['analog', 2],
  'logic-playground': ['digital', 2],
  };
  return examples.map((ex) => {
    const m = META[ex.id];
    return { ...ex, category: m ? m[0] : 'getting-started' as ExampleCategory, difficulty: m ? m[1] : 1 as const };
  });
}

export interface CatalogEntry {
  type: string;
  name: string;
  status: 'working' | 'planned';
  note: string;
}

export const CATALOG: CatalogEntry[] = [
  { type: 'resistor', name: 'Resistor (colour bands, power rating)', status: 'working', note: 'Drag the value slider while running; overheats honestly.' },
  { type: 'led', name: 'LED (colour, Vf)', status: 'working', note: 'Shockley model + series R; burns without a resistor.' },
  { type: 'diode', name: 'Diode', status: 'working', note: 'Flyback / detector duties.' },
  { type: 'capacitor', name: 'Capacitor (electrolytic/ceramic)', status: 'working', note: 'ESR + leakage; reversed electrolytic pops.' },
  { type: 'inductor', name: 'Inductor / coil', status: 'working', note: 'Companion model; LC tanks ring.' },
  { type: 'button', name: 'Push buttons (momentary/latching/arcade)', status: 'working', note: 'Contact bounce in the solver.' },
  { type: 'switch', name: 'Toggle / slide / DIP / rotary switches', status: 'working', note: 'Sticky snap, keyboard + ARIA.' },
  { type: 'pot', name: 'Potentiometer + knob', status: 'working', note: 'Drag to turn; the voltage at its middle pin follows.' },
  { type: 'encoder', name: 'Rotary encoder', status: 'working', note: 'Quadrature contacts.' },
  { type: 'ldr', name: 'Photoresistor', status: 'working', note: 'Lux slider drives resistance.' },
  { type: 'npn', name: 'NPN transistor', status: 'working', note: 'Simplified Ebers–Moll, β, saturation.' },
  { type: 'buzzer-active', name: 'Active piezo buzzer', status: 'working', note: 'Sounds on DC.' },
  { type: 'buzzer-passive', name: 'Passive piezo', status: 'working', note: 'Silent on DC, sings on PWM/tone.' },
  { type: 'speaker', name: 'Dynamic speaker', status: 'working', note: 'Voice-coil L+R, back-EMF, cone excursion.' },
  { type: 'mic', name: 'Microphone source', status: 'working', note: 'Signal slider; real mic via hardware bridge.' },
  { type: 'jack', name: 'Audio jack / earpiece load', status: 'working', note: 'Impedance load.' },
  { type: 'relay', name: 'Relay', status: 'working', note: 'Coil inductance, click, flyback lesson.' },
  { type: 'motor', name: 'DC motor', status: 'working', note: 'Back-EMF, torque, RPM readout.' },
  { type: 'stepper', name: 'Stepper motor (coil model)', status: 'working', note: 'Coil L+R; step sequencing via sketch pins.' },
  { type: 'hbridge', name: 'H-bridge driver', status: 'working', note: 'Direction + PWM duty, current limit.' },
  { type: 'servo', name: 'Servo', status: 'working', note: 'Slew + moving current draw.' },
  { type: 'sevenseg', name: '7-segment display', status: 'working', note: 'Per-segment LED model.' },
  { type: 'sensor', name: 'Ultrasonic / IR / line sensors', status: 'working', note: 'Arena-driven in the robot example.' },
  { type: 'battery', name: 'Battery / bench supply', status: 'working', note: 'Internal R + current limit + short warning.' },
  { type: 'wire', name: 'Jumper wires', status: 'working', note: 'Bent jumpers, ampacity, voltage colour.' },
  { type: 'antenna', name: 'Antennas (whip / dipole / patch)', status: 'working', note: 'Radiation resistance in the solver; wavefronts from the placed part.' },
  { type: 'array-element', name: 'Phased-array element', status: 'working', note: 'Per-element phase; beam pattern overlay steers live.' },
  { type: 'crystal', name: 'Crystal', status: 'working', note: 'Motional-arm model + load caps.' },
  { type: 'rf-module', name: 'RF receiver/transmitter module', status: 'working', note: 'Supply draw + signal pin; simplified demod model.' },
  { type: 'wifi-module', name: 'Wi-Fi module', status: 'working', note: 'Breadboard radio for boards without one; scan/connect/HTTP.' },
  { type: 'ble-module', name: 'BLE module', status: 'working', note: 'Advertising + GATT virtual; real devices via bridge.' },
  { type: 'opamp', name: 'Op-amp', status: 'working', note: 'Ideal finite-gain core, saturation inside rails; GBW/slew labelled simplified.' },
  { type: 'comparator', name: 'Comparator (hysteresis)', status: 'working', note: 'Schmitt thresholds from state; open-collector option.' },
  { type: 'timer555', name: '555 timer', status: 'working', note: 'Astable f=1.44/((R1+2R2)C), monostable 1.1RC; simplified push-pull out.' },
  { type: 'logic', name: 'Logic gates AND/OR/NOT/NAND/NOR/XOR', status: 'working', note: 'CMOS levels, threshold at half supply, simplified.' },
  { type: 'dff', name: 'D flip-flop', status: 'working', note: 'Rising-edge capture, Q + Qbar.' },
  { type: 'mosfet', name: 'MOSFET N/P channel', status: 'working', note: 'Square-law linear/saturation + body diode; no gate charge, labelled.' },
  { type: 'jfet', name: 'JFET (N-channel)', status: 'working', note: 'Idss/Vp square law, simplified.' },
  { type: 'transformer', name: 'Transformer', status: 'working', note: 'Turns ratio + magnetizing inductance; no core saturation, labelled.' },
  { type: 'xtal-osc', name: 'Crystal oscillator', status: 'working', note: 'Bench-scaled frequency (MHz unresolved at bench timesteps), labelled.' },
  { type: 'regulator', name: 'Voltage regulator (7805 / AMS1117-class)', status: 'working', note: 'Dropout + current limit fold-down, simplified.' },
  { type: 'zener', name: 'Zener reference diode', status: 'working', note: 'Reverse breakdown clamp at Vz, soft knee.' },
  { type: 'optocoupler', name: 'Optocoupler', status: 'working', note: 'Ic = CTR x Iled with soft saturation, simplified.' },
  { type: 'scr', name: 'SCR (thyristor)', status: 'working', note: 'Gate trigger + holding-current latch.' },
  { type: 'triac', name: 'Triac', status: 'working', note: 'Bidirectional latch, simplified.' },
  { type: 'thermistor', name: 'Thermistor NTC', status: 'working', note: 'Beta equation R(T), temperature dial.' },
  { type: 'photodiode', name: 'Photodiode', status: 'working', note: 'Photocurrent proportional to lux, simplified.' },
  { type: 'hall', name: 'Hall sensor', status: 'working', note: 'Ratiometric output vs field (mT dial), simplified.' },
  { type: 'lcd', name: 'LCD 16×2 (I2C)', status: 'planned', note: 'Catalogued honestly — next Maker increment.' },
  { type: 'temp', name: 'Temperature/humidity sensor', status: 'planned', note: 'Virtual Wi-Fi example already returns fake telemetry; part model planned.' },
  { type: 'imu', name: 'IMU (accel/gyro)', status: 'planned', note: 'Planned with the robot arena expansion.' },
  { type: 'rtc', name: 'RTC module', status: 'planned', note: 'Planned.' },
  { type: 'sd', name: 'SD card module', status: 'planned', note: 'Planned; Lab already has SD rituals.' },
  { type: 'camera', name: 'Camera module', status: 'planned', note: 'Real camera works today via the hardware bridge; virtual module planned.' },
  { type: 'oled', name: 'OLED display', status: 'planned', note: 'Planned.' },
  { type: 'bms', name: 'Battery management / charger', status: 'planned', note: 'Planned; supply + battery models work today.' },
];
