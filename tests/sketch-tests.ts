/**
 * The sketch engine: C++ arithmetic, language features, board time, pins and messages.
 *
 * 32-bit results were checked against clang++; 16-bit ones follow the C++ rules by hand.
 */
import { Controller, type BoardKind, type ControllerHooks } from '../src/maker/controller.js';
import { buildExamples } from '../src/maker/examples.js';

let pass = 0, failed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) { pass++; return; }
  failed++; console.error(`FAIL ${name}${detail ? ` — ${detail}` : ''}`);
}
interface Opt extends Partial<ControllerHooks> { pageBudget?: boolean; ms?: number; step?: number; each?: (c: Controller, t: number) => void }
async function run(kind: BoardKind, code: string, opt: Opt = {}) {
  let out = '';
  const c = new Controller(kind, { serial: (t) => { out += t; }, pinVoltage: opt.pinVoltage ?? (() => 0), servo: opt.servo ?? (() => undefined), tone: opt.tone ?? (() => undefined) });
  if (!opt.pageBudget) c.budgetMs = 1000; // what a sketch prints must not depend on how busy this machine is
  await c.run(code);
  for (let t = 0; t < (opt.ms ?? 500) && c.running; t += opt.step ?? 16) { opt.each?.(c, t); c.advance(opt.step ?? 16); }
  return { out, c, err: c.error, warn: c.warnings.map((w) => `${w.line}: ${w.text}`).join('\n') };
}
/** Statements in setup(), with declarations above it. Compares what they print. */
async function prints(name: string, kind: BoardKind, body: string, want: string, above = ''): Promise<void> {
  const r = await run(kind, `${above}\nvoid setup() { Serial.begin(115200);\n${body}\n}\nvoid loop() { delay(1000); }`);
  check(name, r.err === null && r.out.trim() === want, `${r.err ?? ''} got ${JSON.stringify(r.out)} want ${JSON.stringify(want)}`);
}
async function stops(name: string, kind: BoardKind, code: string, line: number, text: string): Promise<void> {
  const r = await run(kind, code.includes('loop()') ? code : `${code}\nvoid loop() { delay(1000); }`);
  check(name, r.c.errorLine === line && !!r.err?.includes(text), `line ${r.c.errorLine}: ${r.err}`);
}
const setup = (s: string) => `void setup() { Serial.begin(115200);\n${s}\n}`;

/* ---- arithmetic ---- */
await prints('Uno int wraps at 16 bits', 'uno', 'int x = 32767; x++; Serial.print(x);', '-32768');
await prints('ESP32 int has 32 bits', 'esp32', 'int x = 32767; x++; Serial.print(x);', '32768');
await prints('Uno unsigned int wraps', 'uno', 'unsigned int x = 0; x--; Serial.print(x);', '65535');
await prints('byte wraps', 'uno', 'byte b = 250; b += 10; Serial.print(b);', '4');
await prints('Uno int product overflows before it is stored', 'uno', 'int a = 200; long b = a * 200; Serial.print(b);', '-25536');
await prints('a long operand widens the product', 'uno', 'int a = 200; long b = a * 200L; Serial.print(b);', '40000');
await prints('whole division truncates to zero', 'uno', 'Serial.print(-7 / 2); Serial.print(" "); Serial.print(-7 % 2);', '-3 -1');
await prints('signed meets unsigned', 'uno', 'unsigned int u = 1; int i = -1; Serial.print(i < u ? "less" : "more");', 'more');
await prints('byte arithmetic is done as int', 'uno', 'byte a = 200, b = 100; int c = a + b; Serial.print(c);', '300');
await prints('shift of a byte', 'uno', 'byte a = 0x81; Serial.print(a << 1); Serial.print(" "); Serial.print((byte)(a << 1));', '258 2');
await prints('shift into the sign bit', 'uno', 'int x = 1; x <<= 15; Serial.print(x); Serial.print(" "); Serial.print(x >> 15);', '-32768 -1');
await prints('millis subtraction survives the wrap', 'uno', 'unsigned long was = 4294967290UL, now = 5; Serial.print(now - was);', '11');
await prints('float to int truncates', 'uno', 'int x = 2.9; int y = -2.9; Serial.print(x); Serial.print(y);', '2-2');
await prints('float holds 24 bits', 'uno', 'float f = 16777217; Serial.print(f, 0);', '16777216');
await prints('Uno double is a float', 'uno', 'double d = 0.1; Serial.print(d == 0.1f);', '1');
await prints('ESP32 double has 64 bits', 'esp32', 'double d = 0.1; Serial.print(d == 0.1f);', '0');
await prints('char is signed on Uno', 'uno', 'char c = 200; Serial.print((int)c);', '-56');
await prints('char is unsigned on ESP32', 'esp32', 'char c = 200; Serial.print((int)c);', '200');
await prints('compound shift and mask', 'uno', 'unsigned int v = 0xABCD; Serial.print(v >> 8, HEX); Serial.print(lowByte(v), HEX); Serial.print(highByte(v));', 'ABCD171');
await prints('sizeof', 'uno', 'int a[5]; Serial.print(sizeof(a) / sizeof(a[0])); Serial.print(sizeof(int)); Serial.print(sizeof(long)); Serial.print(sizeof(double));', '5244');
await prints('sizeof on ESP32', 'esp32', 'Serial.print(sizeof(int)); Serial.print(sizeof(double)); Serial.print(sizeof(P));', '488', 'struct P { char a; int b; };');
await prints('evaluation order of +=', 'uno', 'Serial.print(total); total += add(); Serial.print(total);', '010', 'int total = 0; int add() { total = 5; return 5; }');

/* ---- printing ---- */
await prints('print by type', 'uno', "Serial.print('A'); Serial.print(65); Serial.print((char)66); byte b = 67; Serial.print(b); Serial.print(true); Serial.print(3.14159); Serial.print(' '); Serial.print(2.5, 0);", 'A65B6713.14 3');
await prints('print bases', 'uno', 'Serial.print(255, HEX); Serial.print(5, BIN); Serial.print(8, OCT); Serial.print(-1, HEX);', 'FF10110FFFFFFFF');
await prints('float limits', 'uno', 'Serial.print(1.0 / 0.0); float z = 0; Serial.print(z / z); Serial.print(5e9);', 'infnanovf');
await prints('sprintf pads', 'uno', 'char b[32]; sprintf(b, "%02d:%02d|%-4s|%4d|%x|%c|%ld", 7, 5, "ab", -12, 255, \'z\', 100000L); Serial.print(b);', '07:05|ab  | -12|ff|z|100000');
await prints('printf on ESP32', 'esp32', 'Serial.printf("%.2f %5.1f %u %%\\n", 3.14159, 2.25, 4000000000U);', '3.14   2.2 4000000000 %');
await prints('snprintf cuts', 'uno', 'char b[6]; int n = snprintf(b, sizeof(b), "%d", 1234567L > 0 ? 30000 : 0); Serial.print(b); Serial.print(n); snprintf(b, sizeof b, "abcdefgh"); Serial.print(b);', '300005abcde');
await prints('text keeps its accents', 'uno', 'Serial.print("20 °C — ok"); Serial.print(strlen("°"));', '20 °C — ok2');

/* ---- language ---- */
await prints('struct, reference and pointer', 'uno', 'P p = {1, 2}; move(p, 5); P q = p; q.x = 0; P* r = &p; r->y = 9; Serial.print(p.x); Serial.print(p.y); Serial.print(q.x); Serial.print(q.y);', '6907', 'struct P { int x; int y; }; void move(P& p, int d) { p.x += d; p.y += d; }');
await prints('swap through pointers', 'uno', 'int a = 1, b = 2; swap(&a, &b); Serial.print(a); Serial.print(b);', '21', 'void swap(int* a, int* b) { int t = *a; *a = *b; *b = t; }');
await prints('class with a constructor and private state', 'uno', 'c.add(); c.add(3); Serial.print(c.value()); Counter d(7); d.add(); Serial.print(d.value());', '148',
  'class Counter { public: Counter(int start = 10) : n(start) {} void add(int by = 1) { n += by; } int value() const { return n; } private: int n; }; Counter c;');
await prints('static local', 'uno', 'next(); next(); Serial.print(next());', '3', 'int next() { static int n = 0; return ++n; }');
await prints('switch falls through', 'uno', 'for (int i = 0; i < 4; i++) { switch (i) { case 0: Serial.print("a"); case 1: Serial.print("b"); break; case 2: continue; default: Serial.print("d"); } Serial.print("."); }', 'ab.b.d.');
await prints('two-dimensional array', 'uno', 'int s = 0; for (int r = 0; r < 2; r++) for (int c = 0; c < 3; c++) s += grid[r][c] * (r + 1); Serial.print(s);', '36', 'const int grid[2][3] = {{1, 2, 3}, {4, 5, 6}};');
await prints('array passed to a function', 'uno', 'int v[] = {3, 9, 4}; Serial.print(largest(v, 3)); Serial.print(v[0]);', '90', 'int largest(int* v, int n) { int m = v[0]; for (int i = 1; i < n; i++) if (v[i] > m) m = v[i]; v[0] = 0; return m; }');
await prints('enum class and switch', 'uno', 'State s = State::GO; switch (s) { case State::STOP: Serial.print("stop"); break; case State::GO: Serial.print("go"); break; } Serial.print((int)s);', 'go1', 'enum class State { STOP, GO };');
await prints('enum values', 'uno', 'Serial.print(B); Serial.print(C);', '56', 'enum { A, B = 5, C };');
await prints('macros', 'uno', 'Serial.print(SQ(2 + 1)); Serial.print(COUNT * 2);', '520', '#define SQ(x) x * x\n#define COUNT 10');
await prints('conditional code', 'uno', '#ifdef ESP32\nSerial.print("esp");\n#elif defined(__AVR__) && INT_MAX == 32767\nSerial.print("avr");\n#else\nSerial.print("other");\n#endif', 'avr');
await prints('overloads', 'uno', 'show(1); show(1.5f); show("t");', 'ifs', 'void show(int) { Serial.print("i"); } void show(float) { Serial.print("f"); } void show(const char*) { Serial.print("s"); }');
await prints('function pointers in a table', 'uno', 'for (int i = 0; i < 2; i++) Serial.print(ops[i](6, 3));', '93', 'int add(int a, int b) { return a + b; } int sub(int a, int b) { return a - b; } typedef int (*Op)(int, int); Op ops[] = {add, sub};');
await prints('function pointer in a struct', 'uno', 'for (Task& t : tasks) if (t.on) t.run();', 'b', 'struct Task { bool on; void (*run)(); }; void a() { Serial.print("a"); } void b() { Serial.print("b"); } Task tasks[] = {{false, a}, {true, b}};');
await prints('case ranges', 'uno', "switch ('7') { case '0' ... '9': Serial.print(\"digit\"); break; default: Serial.print(\"other\"); }", 'digit');
await prints('port registers', 'uno', 'DDRB |= B00100000; PORTB |= (1 << 5); Serial.print(digitalRead(13)); PORTB &= ~_BV(5); Serial.print(digitalRead(13)); Serial.print(DDRB);', '1032', '#define _BV(b) (1 << (b))');
await prints('recursion', 'uno', 'Serial.print(fact(7)); Serial.print(" "); Serial.print(fact(8));', '5040 -25216', 'int fact(int n) { return n < 2 ? 1 : n * fact(n - 1); }');
await prints('range for', 'uno', 'int v[] = {1, 2, 3}; for (int& x : v) x *= 2; int s = 0; for (int x : v) s += x; Serial.print(s);', '12');
await prints('do while and comma', 'uno', 'int i = 0, j = 9; do { i++, j--; } while (i < j); Serial.print(i); Serial.print(j);', '54');
await prints('const sets an array size', 'uno', 'Serial.print(sizeof(buf));', '12', 'const int N = 3; const int M = N * 2; int buf[M];');
await prints('pointer walk over text', 'uno', 'const char* p = "abc"; while (*p) { Serial.print((char)(*p++ + 1)); }', 'bcd');
await prints('PROGMEM', 'uno', 'Serial.print(pgm_read_byte(&t[1])); Serial.print(F("ok"));', '20ok', 'const byte t[] PROGMEM = {10, 20};');
await prints('names from JavaScript are ordinary names', 'uno', 'int constructor = 1, await = 2, arguments = 3, __proto__ = 4; W w; w.__proto__ = 5; w.toString = 6; Serial.print(constructor + await + arguments + __proto__ + w.__proto__ + w.toString);', '21', 'struct W { int __proto__; int toString; };');

/* ---- library ---- */
await prints('String methods', 'uno', 'String s = "Hello"; s += \' \'; s += 42; s.replace("l", "L"); Serial.print(s); Serial.print(s.length()); Serial.print(s.indexOf("4")); Serial.print(s.substring(0, 2)); s.trim(); s.toUpperCase(); Serial.print(s == "HELLO 42"); Serial.print(String("17").toInt() + 1);', 'HeLLo 4286He118');
await prints('String takes numbers', 'uno', 'String s = String(3.14159, 3) + "/" + String(255, HEX) + "/" + 7; Serial.print(s);', '3.142/FF/7');
await prints('C text calls', 'uno', 'char b[20] = "ab"; strcat(b, "cd"); Serial.print(b); Serial.print(strcmp(b, "abcd")); Serial.print(atoi("12x")); char c[] = "a,b"; char* t = strtok(c, ","); while (t) { Serial.print(t); t = strtok(NULL, ","); }', 'abcd012ab');
await prints('map, constrain and friends', 'uno', 'Serial.print(map(512, 0, 1023, 0, 255)); Serial.print(" "); Serial.print(constrain(300, 0, 255)); Serial.print(min(3, 2.5)); Serial.print(abs(-4)); Serial.print(max(1, 2)); Serial.print(sq(5));', '127 2552.504225');
await prints('bit calls', 'uno', 'byte b = 0; bitSet(b, 3); bitWrite(b, 0, 1); Serial.print(b); Serial.print(bitRead(b, 3)); bitClear(b, 3); Serial.print(b); Serial.print(bit(4));', '91116');
await prints('Uno random numbers match the real ones', 'uno', 'for (int i = 0; i < 10; i++) { Serial.print(random(100)); Serial.print(" "); }', '7 49 73 58 30 72 44 78 23 9');
await prints('EEPROM', 'uno', 'EEPROM.put(0, 1234.5f); float f; EEPROM.get(0, f); EEPROM.write(9, 77); Serial.print(f); Serial.print(EEPROM.read(9)); Serial.print(EEPROM.read(500));', '1234.5077255', '#include <EEPROM.h>');
await prints('memset and memcpy', 'uno', 'int a[3] = {1, 2, 3}, b[3]; memcpy(b, a, sizeof(a)); memset(a, 0, sizeof(a)); Serial.print(a[2]); Serial.print(b[2]);', '03');
await prints('dtostrf', 'uno', 'char b[10]; dtostrf(3.14159, 7, 2, b); Serial.print("[");Serial.print(b);', '[   3.14');

/* ---- time ---- */
{
  const r = await run('uno', 'unsigned long n = 0; void setup() { Serial.begin(115200); } void loop() { n++; delay(1); if (n == 100) Serial.print(millis()); }', { ms: 400 });
  const at = Number(r.out); check('delay(1) lasts one millisecond', at >= 100 && at <= 103, r.out);
}
{
  const r = await run('uno', setup('unsigned long t = micros(); for (int i = 0; i < 100; i++) digitalWrite(13, i & 1); Serial.print(micros() - t);').replace('Serial.begin', 'pinMode(13, OUTPUT); Serial.begin') + 'void loop() {}');
  const us = Number(r.out); check('digitalWrite takes about 4 µs on Uno', us > 400 && us < 1000, r.out);
}
{
  const r = await run('uno', `void setup() { Serial.begin(9600); unsigned long t = millis(); for (int i = 0; i < 20; i++) Serial.print("0123456789"); Serial.flush(); t = millis() - t; Serial.print("|"); Serial.print(t); } void loop() {}`, { ms: 600 });
  const ms = Number(r.out.split('|')[1]); check('200 characters take 208 ms at 9600 baud', Math.abs(ms - 208) <= 2, String(ms));
}
{
  let ups = 0, was = 0;
  await run('uno', 'void setup() { pinMode(13, OUTPUT); } unsigned long last; bool on; void loop() { if (millis() - last >= 100) { last += 100; on = !on; digitalWrite(13, on); } }', { ms: 2000, each: (c) => { const v = c.pins.get('D13')!.level; if (v && !was) ups++; was = v; } });
  check('blink without delay', ups === 10, String(ups));
}
{
  const t0 = performance.now(); const r = await run('esp32', 'void setup() {} void loop() { while (true) { } }', { ms: 1000, pageBudget: true });
  check('an endless loop does not hold the page', r.c.running && performance.now() - t0 < 1500, String(performance.now() - t0));
}
{
  const r = await run('uno', 'int deep(int n) { return deep(n + 1) + 1; } void setup() { deep(0); } void loop() {}');
  check('endless recursion is reported', r.err?.includes('memory') === true, String(r.err));
}

/* ---- pins ---- */
{
  const r = await run('uno', 'void setup() { pinMode(9, OUTPUT); analogWrite(9, 64); } void loop() { digitalWrite(9, digitalRead(9)); }', { ms: 16 });
  check('digitalWrite ends PWM', r.c.pinElectrical('D9').mode === 'output');
  const p = await run('uno', 'void setup() { pinMode(8, OUTPUT); } void loop() { digitalWrite(8, HIGH); delayMicroseconds(250); digitalWrite(8, LOW); delayMicroseconds(750); }', { ms: 100, step: 20 });
  const e = p.c.pinElectrical('D8'); check('fast switching reaches the circuit as its average', e.mode === 'pwm' && Math.abs(Number(e.duty) - 0.25) < 0.02, JSON.stringify(e));
}
{
  const r = await run('uno', 'void setup() { Serial.begin(9600); digitalWrite(7, HIGH); } void loop() { delay(100); }', { ms: 50 });
  check('HIGH without pinMode is a pull-up on Uno', r.c.pins.get('D7')!.mode === 'input-pullup' && r.out.includes('pinMode(7, OUTPUT)'), r.out);
}
for (const [kind, want] of [['uno', '511'], ['esp32', '2047'], ['giga', '511']] as [BoardKind, string][]) {
  const r = await run(kind, `${setup(`Serial.print(analogRead(${kind === 'esp32' ? 34 : 'A0'}));`)} void loop() { delay(9); }`, { pinVoltage: () => (kind === 'uno' ? 2.499 : 1.6499) });
  check(`analogRead on ${kind}`, r.out === want, r.out);
}
{
  let volts = 5; const r = await run('uno', 'volatile int n = 0; void hit() { n++; } void setup() { Serial.begin(9600); pinMode(2, INPUT_PULLUP); attachInterrupt(digitalPinToInterrupt(2), hit, FALLING); } void loop() { if (n == 3) { Serial.print("three"); n = 0; } }', { ms: 700, pinVoltage: () => volts, each: (_c, t) => { volts = Math.floor(t / 96) % 2 ? 0 : 5; } });
  check('interrupts count falling edges', r.out === 'three', r.out);
}
{
  let volt = 0; const c = new Controller('uno', { serial: () => undefined, pinVoltage: () => volt, servo: () => undefined, tone: () => undefined });
  await c.run('int got = -1; void setup() { pinMode(8, OUTPUT); digitalWrite(8, HIGH); got = digitalRead(7); if (got) digitalWrite(8, LOW); } void loop() { delay(1); }');
  c.settled(0); c.advance(16); c.advance(16); check('a read waits for the circuit to answer a pin change', c.pins.get('D8')!.level === 1);
  volt = 5; c.settled(c.revision); c.advance(16); check('then it sees the new voltage', c.pins.get('D8')!.level === 0);
}
{
  const notes: string[] = []; const r = await run('uno', 'void setup() { tone(8, 440, 100); } void loop() { delay(10); }', { ms: 300, tone: (p, hz) => notes.push(`${p}=${hz}`) });
  check('tone stops after its duration', notes.join() === 'D8=440,D8=0' && r.err === null, notes.join());
  const angles: number[] = []; await run('uno', '#include <Servo.h>\nServo s; void setup() { s.attach(9); s.write(20); delay(50); s.write(200 - 40); } void loop() {}', { servo: (_p, a) => angles.push(Math.round(a)) });
  check('servo angles', angles.join() === '93,20,160', angles.join());
}

/* ---- serial input ---- */
{
  let sent = false; const r = await run('uno', 'void setup() { Serial.begin(9600); } void loop() { if (Serial.available()) { int a = Serial.parseInt(); String rest = Serial.readStringUntil(\'\\n\'); rest.trim(); Serial.print(a * 2); Serial.print(rest); } }', { ms: 400, each: (c, t) => { if (t > 50 && !sent) { sent = true; c.serialIn('21 led\n'); } } });
  check('parseInt and readStringUntil', r.out === '42led', r.out);
}

/* ---- Wi-Fi ---- */
{
  const r = await run('esp32', '#include <WiFi.h>\nvoid setup() { Serial.begin(115200); WiFi.begin("vhdlcodes-lab", "x"); while (WiFi.status() != WL_CONNECTED) { delay(250); Serial.print("."); } Serial.println(WiFi.localIP()); HTTPClient h; h.begin("http://x/sensor"); if (h.GET() == 200) Serial.print(h.getString()); } void loop() { delay(100); }', { ms: 2500 });
  check('Wi-Fi takes time to join, then works', /^\.{4,6}192\.168\.4\.42\n\{"tempC"/.test(r.out), r.out);
}

/* ---- messages ---- */
await stops('missing semicolon', 'uno', 'void setup() {\n  int x = 5\n  x++;\n}', 2, 'semicolon');
await stops('misspelt call', 'uno', 'void setup() {\n  digitalwrite(13, HIGH);\n}', 2, 'Did you mean digitalWrite?');
await stops('undeclared variable', 'uno', 'int counter;\nvoid setup() {\n  countr = 1;\n}', 3, 'Did you mean counter?');
await stops('wrong count of values', 'uno', 'void setup() {\n  digitalWrite(13);\n}', 2, 'takes 2 values, but got 1');
await stops('constant index outside the array', 'uno', 'int a[3];\nvoid setup() {\n  a[3] = 1;\n}', 3, 'numbered 0 to 2');
await stops('running index outside the array', 'uno', 'int a[3];\nvoid setup() {\n  for (int i = 0; i <= 3; i++)\n    a[i] = i;\n}', 4, 'a[3]');
await stops('divide by zero', 'uno', 'int z = 0;\nvoid setup() {\n  int q = 10 / z;\n}', 3, 'divides by zero');
await stops('null pointer', 'uno', 'int* p = NULL;\nvoid setup() {\n  *p = 1;\n}', 3, 'null');
await stops('const is const', 'uno', 'const int LED = 13;\nvoid setup() {\n  LED = 12;\n}', 3, 'const');
await stops('text overflows its array', 'uno', 'char b[4];\nvoid setup() {\n  strcpy(b, "hello");\n}', 3, 'only 4');
await stops('delay inside an interrupt', 'uno', 'void f() { delay(10); }\nvoid setup() { attachInterrupt(0, f, CHANGE); pinMode(2, OUTPUT); digitalWrite(2, HIGH); }', 0, 'interrupt');
await stops('missing loop', 'uno', 'void setup() { }\nvoid lop() { } // loop()', 1, 'loop()');
await stops('missing brace', 'uno', 'void setup() {\n  if (true) {\n}\nvoid loop() { }', 4, 'closing }');
await stops('unknown library', 'uno', '#include <Foo.h>\nvoid setup() { }', 1, 'Foo.h');
await stops('ledcWrite on Uno', 'uno', 'void setup() {\n  ledcWrite(0, 1);\n}', 2, 'does not exist on this board');
await stops('a sketch cannot reach the page', 'uno', 'void setup() {\n  window.alert(1);\n}', 2, 'window is not defined');
await stops('text cannot be added', 'uno', 'void setup() {\n  Serial.print("a" + "b");\n}', 2, 'joined');
const warns = async (name: string, code: string, text: string) => { const r = await run('uno', `${code}\nvoid loop() { delay(99); }`); check(name, r.err === null && r.warn.includes(text), `${r.err} ${r.warn}`); };
await warns('warns about 60 * 1000', 'void setup() {\n  delay(60 * 1000);\n}', '2: 60 * 1000 is 60000, which is too big for a 16-bit int, so it becomes -5536. Write 60L * 1000.');
await warns('warns about = in a condition', 'int x;\nvoid setup() {\n  if (x = 5) x = 1;\n}', '3: A single = stores');
await warns('warns about a stray semicolon', 'int x;\nvoid setup() {\n  if (x == 5); x = 1;\n}', '3: The ;');
await warns('warns about 1 / 2', 'void setup() {\n  float f = 1 / 2;\n}', '2: 1 / 2 is 0');
await warns('warns about too large a value', 'void setup() {\n  byte b = 300;\n}', 'It becomes 44');
await warns('warns about == on text', 'char b[4];\nvoid setup() {\n  if (b == "hi") b[0] = 0;\n}', 'strcmp');
await warns('warns about %f on Uno', 'void setup() {\n  char b[9]; sprintf(b, "%f", 1.5);\n}', 'dtostrf');

/* ---- every example ---- */
for (const ex of buildExamples()) {
  const r = await run(ex.board, ex.code, { ms: 3000, pinVoltage: () => 1 });
  check(`example ${ex.id} runs clean`, r.err === null && !r.warn && !r.out.includes('[note]'), `${r.err} ${r.warn} ${r.out.slice(0, 200)}`);
}

console.log(`\nsketch-tests: ${pass} passed, ${failed} failed`);
if (failed) process.exit(1);
