/**
 * AI-native assistant logic (build17) — pure, testable.
 *
 * Tier 1: Chrome built-in on-device AI (LanguageModel / Gemini Nano),
 * capability-detected, no key, no download by us.
 * Tier 4: deep-link prompt copy for the visitor's own logged-in
 * Meta AI / Gemini / ChatGPT account + paste-back import.
 * No local-model download in this build (future option only).
 * Templates exist only as invisible grounding examples in prompts.
 * No API keys anywhere.
 */

export type AiTarget = 'verilog' | 'vhdl' | 'arduino' | 'circuit' | 'pcb' | 'explain';

export const AI_TARGETS: { id: AiTarget; label: string }[] = [
  { id: 'verilog', label: 'Verilog / SystemVerilog (Lab)' },
  { id: 'vhdl', label: 'VHDL (translated-example limits)' },
  { id: 'arduino', label: 'Arduino sketch (Maker)' },
  { id: 'circuit', label: 'Maker circuit (JSON)' },
  { id: 'pcb', label: 'PCB layout actions' },
  { id: 'explain', label: 'Explain / teach me' },
];

export interface AiContext {
  page: string;
  code?: string;
  diagnostics?: string;
}

const GROUNDING: Record<AiTarget, string> = {
  verilog:
    'Target: the vhdlcodes HDL Lab. Board ports by name: clk (10 MHz scaled bench clock), SW switches, KEY active-low pushbuttons, LEDR/LD LEDs, HEX seven-segment, uart_rx/uart_tx (1 Mbaud), VGA. ' +
    'Example that runs: module blink(input clk, output reg [3:0] LEDR); reg [23:0] c; always @(posedge clk) begin c <= c + 1; LEDR <= c[23:20]; end endmodule',
  vhdl:
    'Target: VHDL for vhdlcodes. Note honestly: curated VHDL examples run translated ahead of time; edited VHDL is not yet simulated in-browser. Keep to synthesizable subset, CLOCK_50, SW, KEY (active-low), LEDR, HEX0.',
  arduino:
    'Target: vhdlcodes Maker virtual Uno/Giga/ESP32-class board, Arduino API subset: setup/loop, pinMode, digitalWrite/Read, analogRead/Write (PWM), Serial.begin/println, delay, millis, tone, Servo. ' +
    'Example: void setup(){pinMode(13,OUTPUT);} void loop(){digitalWrite(13,HIGH);delay(500);digitalWrite(13,LOW);delay(500);}',
  circuit:
    'Target: vhdlcodes Maker circuit JSON schema: {"components":[{"type":"resistor|led|capacitor|inductor|diode|button|switch|pot|buzzer|speaker|relay|motor|servo|antenna|wifi-module|ble-module","value":number,"label":string}],"wires":[{"from":"D13","to":"R1.1"}],"sketch":"arduino code"}. Values in SI units (ohms, farads, henries).',
  pcb:
    'Target: vhdlcodes PCB Studio. Answer with layout actions: footprint placement, net routing order, layer choices, via placement, ground pour, clearance/DRC concerns, stackup/impedance notes. Teaching preview, no fabrication output.',
  explain:
    'Target: teach clearly with one analogy plus the precise mechanism. Reference the relevant vhdlcodes bench (Lab/Maker/PCB/Wireless/Learn) so the reader can run it.',
};

export function buildPrompt(target: AiTarget, ask: string, ctx: AiContext): string {
  const parts = [
    'You are the AI assistant inside vhdlcodes.com, a teaching platform for circuits, PCB design, embedded/IoT, wireless, and HDL chip design. Everything simulates in the browser; be honest about simplified models.',
    GROUNDING[target],
    `Current page: ${ctx.page}`,
  ];
  if (ctx.code?.trim()) parts.push(`Current code on the bench:\n\`\`\`\n${ctx.code.slice(0, 4000)}\n\`\`\``);
  if (ctx.diagnostics?.trim()) parts.push(`Latest diagnostics to fix:\n${ctx.diagnostics.slice(0, 1500)}`);
  parts.push(
    target === 'explain'
      ? `Question: ${ask}`
      : `Request: ${ask}\n\nReply with ONE fenced code block containing only the ${target === 'circuit' ? 'JSON' : 'code'}, then at most 3 short bullet notes. No other prose.`,
    'Site guide for agents: https://vhdlcodes.com/llms.txt',
  );
  return parts.join('\n\n');
}

/** Extract the first fenced code block (or bare JSON) from a reply. */
export function parseReply(text: string): { code: string; notes: string } {
  const fence = text.match(/```[a-zA-Z0-9_-]*\n([\s\S]*?)```/);
  if (fence) {
    return { code: fence[1].trim(), notes: text.replace(fence[0], '').trim() };
  }
  const json = text.match(/\{[\s\S]*\}/);
  if (json) {
    try {
      JSON.parse(json[0]);
      return { code: json[0].trim(), notes: text.replace(json[0], '').trim() };
    } catch { /* fall through */ }
  }
  return { code: '', notes: text.trim() };
}

/** Validate Maker circuit JSON against the documented schema. */
export function validateCircuitJson(code: string): { ok: boolean; error?: string; count?: number } {
  try {
    const obj = JSON.parse(code) as { components?: unknown[]; wires?: unknown[] };
    if (!Array.isArray(obj.components) || obj.components.length === 0) {
      return { ok: false, error: 'circuit JSON needs a non-empty "components" array' };
    }
    for (const c of obj.components as { type?: string }[]) {
      if (!c.type) return { ok: false, error: 'every component needs a "type"' };
    }
    return { ok: true, count: obj.components.length };
  } catch (e) {
    return { ok: false, error: `invalid JSON: ${(e as Error).message}` };
  }
}

/**
 * Instant template fallback — deterministic generators for common asks.
 * Used only when no AI tier is available, and labelled as templates.
 */
export function templateGenerate(target: AiTarget, ask: string): string | null {
  const a = ask.toLowerCase();
  const has = (...words: string[]) => words.some((w) => a.includes(w));
  if (target === 'arduino' || (target === 'explain' && has('arduino'))) {
    if (has('traffic')) return `// Traffic light — instant template\nconst int R=10,Y=11,G=12;\nvoid setup(){pinMode(R,OUTPUT);pinMode(Y,OUTPUT);pinMode(G,OUTPUT);}\nvoid loop(){\n  digitalWrite(G,HIGH);delay(3000);digitalWrite(G,LOW);\n  digitalWrite(Y,HIGH);delay(800);digitalWrite(Y,LOW);\n  digitalWrite(R,HIGH);delay(3000);digitalWrite(R,LOW);\n}`;
    if (has('pwm', 'fade', 'dim')) return `// PWM fade — instant template\nvoid setup(){pinMode(9,OUTPUT);}\nvoid loop(){\n  for(int i=0;i<=255;i++){analogWrite(9,i);delay(8);}\n  for(int i=255;i>=0;i--){analogWrite(9,i);delay(8);}\n}`;
    if (has('servo', 'sweep')) return `// Servo sweep — instant template\n#include <Servo.h>\nServo s;\nvoid setup(){s.attach(9);}\nvoid loop(){\n  for(int a=0;a<=180;a++){s.write(a);delay(15);}\n  for(int a=180;a>=0;a--){s.write(a);delay(15);}\n}`;
    if (has('blink', 'led')) return `// Blink — instant template\nvoid setup(){pinMode(13,OUTPUT);Serial.begin(9600);}\nvoid loop(){\n  digitalWrite(13,HIGH);Serial.println("on");delay(500);\n  digitalWrite(13,LOW);delay(500);\n}`;
    if (has('uart', 'serial', 'echo')) return `// Serial echo — instant template\nvoid setup(){Serial.begin(9600);}\nvoid loop(){\n  if(Serial.available()) Serial.write(Serial.read());\n}`;
  }
  if (target === 'verilog') {
    if (has('counter', 'count', 'blink', 'led')) return `// LED counter — instant template\nmodule counter(input clk, output reg [3:0] LEDR);\n  reg [23:0] c;\n  always @(posedge clk) begin\n    c <= c + 1;\n    LEDR <= c[23:20];\n  end\nendmodule`;
    if (has('uart', 'echo', 'serial')) return `// UART echo sketch — instant template (1 Mbaud bench UART)\nmodule uart_echo(input clk, input uart_rx, output uart_tx);\n  assign uart_tx = uart_rx; // loopback: refine with a baud-rate FSM\nendmodule`;
    if (has('7-seg', 'seven', 'segment', 'hex', 'decoder')) return `// 7-segment decoder — instant template\nmodule seg7(input [3:0] SW, output reg [6:0] HEX0);\n  always @* case (SW)\n    4'd0: HEX0 = 7'b1000000; 4'd1: HEX0 = 7'b1111001;\n    4'd2: HEX0 = 7'b0100100; 4'd3: HEX0 = 7'b0110000;\n    default: HEX0 = 7'b1111111;\n  endcase\nendmodule`;
  }
  if (target === 'vhdl' && has('counter', 'divider', 'blink', 'clock')) {
    return `-- Clock divider — instant template (translated-example limits apply)\nlibrary ieee;\nuse ieee.std_logic_1164.all;\nuse ieee.numeric_std.all;\nentity divider is\n  port (CLOCK_50 : in std_logic; LEDR : out std_logic_vector(3 downto 0));\nend entity;\narchitecture rtl of divider is\n  signal c : unsigned(23 downto 0) := (others => '0');\nbegin\n  process(CLOCK_50) begin\n    if rising_edge(CLOCK_50) then c <= c + 1; end if;\n  end process;\n  LEDR <= std_logic_vector(c(23 downto 20));\nend architecture;`;
  }
  if (target === 'circuit' && has('blink', 'led')) {
    return JSON.stringify({
      components: [
        { type: 'resistor', value: 220, label: '220 Ω LED resistor' },
        { type: 'led', value: 0, label: 'LED' },
      ],
      wires: [
        { from: 'D13', to: 'R1.1' }, { from: 'R1.2', to: 'D1.A' }, { from: 'D1.K', to: 'GND' },
      ],
      sketch: 'void setup(){pinMode(13,OUTPUT);} void loop(){digitalWrite(13,HIGH);delay(500);digitalWrite(13,LOW);delay(500);}',
    }, null, 2);
  }
  if (has('fm', 'tank', 'resonance', 'radio')) {
    return `// FM tank — instant template: f = 1/(2π√LC)\n// L = 100 nH, C = 25 pF  →  f ≈ 100.7 MHz (FM band)\n// Build it in Maker: antenna → tank coil + tank cap → RF module → speaker.\n// Dial C to tune: 20 pF ≈ 112.5 MHz, 30 pF ≈ 91.9 MHz.`;
  }
  return null;
}

/**
 * Deep-link targets for the visitor's own account (Tier 4).
 * Prefill params are community-observed/undocumented for several
 * providers, so Copy prompt is always offered as the fallback.
 * Gemini has no reliable prefill: copy-and-open only.
 */
export interface DeepLink { name: string; note: string; urlFor: (prompt: string) => string }
const enc = (prompt: string) => encodeURIComponent(prompt.slice(0, 1800));
export const DEEP_LINKS: DeepLink[] = [
  { name: 'Claude', note: 'prefills, you press send', urlFor: (p) => `https://claude.ai/new?q=${enc(p)}` },
  { name: 'ChatGPT', note: 'prefills; signed-out may auto-send', urlFor: (p) => `https://chatgpt.com/?q=${enc(p)}` },
  { name: 'Gemini', note: 'copy-and-open (no reliable prefill)', urlFor: () => 'https://gemini.google.com/app' },
  { name: 'Meta AI', note: 'prefills', urlFor: (p) => `https://www.meta.ai/?prompt=${enc(p)}` },
  { name: 'Grok', note: 'prefills + confirm', urlFor: (p) => `https://grok.com/?q=${enc(p)}` },
  { name: 'Duck.ai', note: 'no login', urlFor: (p) => `https://duck.ai/?q=${enc(p)}` },
  { name: 'Brave Ask', note: 'no login, likely auto-runs', urlFor: (p) => `https://search.brave.com/ask?q=${enc(p)}` },
];

/** Pollinations Classic: optional no-key fallback, explicit click only. */
export const POLLINATIONS = {
  endpoint: 'https://text.pollinations.ai/',
  cooldownSeconds: 45,
  dailyLimit: 100,
  label: 'Free in-page fallback (Pollinations, rate-limited: 1 request / 45 s, 100/day, best-effort)',
} as const;


export type AiTier = 'chrome-builtin' | 'deep-link';

export function tierLabel(tier: AiTier): string {
  return {
    'chrome-builtin': 'Chrome built-in AI (on-device, no key)',
    'deep-link': 'Your own AI account (copy prompt)',
  }[tier];
}
