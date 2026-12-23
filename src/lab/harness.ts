/**
 * Board harness generation for the real simulation engine (Lab v1).
 *
 * The user's top module is wrapped in a generated testbench (`bench_tb`)
 * that drives board pins the way the physical bench would: a 10 MHz bench
 * clock (scaled for viewing), slide switches / push buttons from a timed stimulus file, a
 * UART receiver line bit-banged from a byte schedule, and monitors that
 * report LED/HEX state and decoded UART TX bytes back to the UI.
 *
 * Ports are bound by name, the way a pin-assignment file would:
 *   clk / CLOCK_50 / clk_25m ...  -> bench clock
 *   SW / switches                 -> slide switches
 *   KEY (active-low, Altera)      -> push buttons, inverted
 *   BTN / buttons                 -> push buttons
 *   LEDR / LD / led               -> discrete LEDs
 *   HEX0..HEX5 / seg              -> 7-segment digits (active-low)
 *   uart_rx / rx                  -> terminal typing
 *   uart_tx / tx                  -> terminal + VGA tee
 *   vga_hs/vs/r/g/b               -> monitor (one frame recorded on request)
 *   rgb                           -> RGB LEDs, { b, g, r } per LED from bit 0
 *   digit                         -> SW[3:0] (7-seg example)
 *   rst / reset_n ...             -> power-on reset pulse
 * Anything else: inputs tied to 0, outputs observed in the waveform.
 */

export interface BoardPins {
  switches: number;
  keys: number;
  leds: number;
  sevenSegDigits: number;
  family: string;
}

export interface TopPort {
  name: string;
  direction: 'input' | 'output' | 'inout';
  width: number;
}

export interface HarnessResult {
  testbench: string;
  boundPorts: string[];
  unboundPorts: string[];
  hasUart: boolean;
  hasVga: boolean;
}

/** Bench UART link rate: 10 MHz clock / 10 = 1 Mbaud on the wire. */
export const UART_BIT_NS = 1000;
export const CLOCK_PERIOD_NS = 100; // 10 MHz bench clock, scaled for viewing

function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ');
}

function splitTopLevel(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of list) {
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    if (ch === ')' || ch === ']' || ch === '}') depth--;
    if (ch === ',' && depth === 0) {
      parts.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  return parts;
}

type Constants = Map<string, number>;

/** Evaluate a constant Verilog expression such as `WIDTH-1` or `$clog2(N)`. */
export function evalConstant(text: string, env: Constants = new Map()): number | null {
  const toks = text.match(/\d*\s*'\s*[sS]?[bodhBODH]\s*[0-9a-fA-F_]+|\d[\d_]*|\$clog2|`?[A-Za-z_]\w*|<<<?|>>>?|\*\*|[<>=!]=|&&|\|\||[-+*/%()?:<>&|^~!]/g);
  if (!toks || toks.join('').length !== text.replace(/\s/g, '').length + (toks.join('').match(/\s/g) ?? []).length) return null;
  let p = 0;
  const LEVELS = [['||'], ['&&'], ['|'], ['^'], ['&'], ['==', '!='], ['<', '>', '<=', '>='], ['<<', '>>', '<<<', '>>>'], ['+', '-'], ['*', '/', '%'], ['**']];
  const atom = (): number => {
    const t = toks[p++];
    if (t === undefined) return NaN;
    if (t === '(') { const v = ternary(); return toks[p++] === ')' ? v : NaN; }
    if (t === '-') return -atom();
    if (t === '+') return atom();
    if (t === '!') return atom() ? 0 : 1;
    if (t === '~') return ~atom();
    if (t === '$clog2') { const v = atom(); return v <= 1 ? 0 : Math.ceil(Math.log2(v)); }
    const based = t.match(/'\s*[sS]?([bodhBODH])\s*([0-9a-fA-F_]+)$/);
    if (based) return parseInt(based[2].replace(/_/g, ''), { b: 2, o: 8, d: 10, h: 16 }[based[1].toLowerCase()]);
    if (/^\d/.test(t)) return parseInt(t.replace(/_/g, ''), 10);
    return env.get(t) ?? NaN;
  };
  const level = (n: number): number => {
    if (n === LEVELS.length) return atom();
    let a = level(n + 1);
    while (LEVELS[n].includes(toks[p])) {
      const op = toks[p++], b = level(n + 1);
      switch (op) {
        case '||': a = a || b ? 1 : 0; break;
        case '&&': a = a && b ? 1 : 0; break;
        case '|': a |= b; break;
        case '^': a ^= b; break;
        case '&': a &= b; break;
        case '==': a = +(a === b); break;
        case '!=': a = +(a !== b); break;
        case '<': a = +(a < b); break;
        case '>': a = +(a > b); break;
        case '<=': a = +(a <= b); break;
        case '>=': a = +(a >= b); break;
        case '<<': case '<<<': a *= 2 ** b; break;
        case '>>': case '>>>': a = Math.floor(a / 2 ** b); break;
        case '+': a += b; break;
        case '-': a -= b; break;
        case '*': a *= b; break;
        case '/': a = Math.trunc(a / b); break;
        case '%': a %= b; break;
        default: a **= b;
      }
    }
    return a;
  };
  const ternary = (): number => {
    const c = level(0);
    if (toks[p] !== '?') return c;
    p++;
    const a = ternary();
    if (toks[p++] !== ':') return NaN;
    const b = ternary();
    return c ? a : b;
  };
  const v = ternary();
  return p === toks.length && Number.isFinite(v) ? v : null;
}

/** Collect `define, parameter and localparam values, in order. */
function readConstants(all: string, moduleText: string): Constants {
  const env: Constants = new Map();
  for (const m of all.matchAll(/`define\s+(\w+)[ \t]+([^\n]+)/g)) {
    const v = evalConstant(m[2], env);
    if (v !== null) env.set('`' + m[1], v);
  }
  const names = /\b(?:parameter|localparam)\b([\s\S]*?)(?=;|\)\s*(?:\(|;)|\b(?:parameter|localparam|input|output|inout)\b)/g;
  for (const m of moduleText.matchAll(names)) {
    for (const part of splitTopLevel(m[1])) {
      const a = part.match(/(\w+)\s*=\s*([\s\S]+)$/);
      const v = a && evalConstant(a[2].trim(), env);
      if (a && v !== null) env.set(a[1], v as number);
    }
  }
  return env;
}

function parseRange(text: string, env: Constants): number {
  const m = text.match(/\[([^\]:]+):([^\]:]+)\]/);
  if (!m) return 1;
  const a = evalConstant(m[1].trim(), env), b = evalConstant(m[2].trim(), env);
  return a === null || b === null ? 1 : Math.abs(a - b) + 1;
}

/** Parse the top module's ANSI port list (plus simple body declarations). */
export function parseTopPorts(source: string, topModule: string): TopPort[] {
  const src = stripComments(source);
  const ports: TopPort[] = [];
  const seen = new Set<string>();
  const add = (name: string, direction: TopPort['direction'], width: number) => {
    if (!name || seen.has(name)) return;
    seen.add(name);
    ports.push({ name, direction, width: Math.max(1, width) });
  };

  const modRe = new RegExp(`\\bmodule\\s+${topModule}\\b`);
  const modMatch = modRe.exec(src);
  if (!modMatch) return ports;
  let rest = src.slice(modMatch.index + modMatch[0].length);
  const end = rest.search(/\bendmodule\b/);
  if (end >= 0) rest = rest.slice(0, end);
  const env = readConstants(src, rest);

  // Optional parameter list #( ... )
  rest = rest.replace(/^\s*#\s*\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/, '');
  const semi = rest.indexOf(';');
  const header = semi >= 0 ? rest.slice(0, semi) : rest;
  const body = semi >= 0 ? rest.slice(semi + 1) : '';

  const paren = header.match(/\(([\s\S]*)\)\s*$/);
  // Without directions in the header, the declarations in the body say it all.
  if (paren && /\b(input|output|inout)\b/.test(paren[1])) {
    let lastDir: TopPort['direction'] = 'input';
    let lastWidth = 1;
    for (const raw of splitTopLevel(paren[1])) {
      const part = raw.trim();
      if (!part) continue;
      const dirM = part.match(/^(input|output|inout)\b/);
      if (dirM) {
        lastDir = dirM[1] as TopPort['direction'];
        lastWidth = parseRange(part, env);
      } else if (/\[/.test(part)) {
        lastWidth = parseRange(part, env);
      }
      const nameM = part.match(/([A-Za-z_][A-Za-z0-9_$]*)\s*(?:=[^,]*)?$/);
      if (nameM && !/^(wire|reg|logic|signed|unsigned)$/.test(nameM[1])) {
        add(nameM[1], lastDir, lastWidth);
      }
    }
  }

  // Non-ANSI body declarations: input [3:0] SW; output reg [6:0] seg;
  const declRe = /\b(input|output|inout)\b\s*(?:wire|reg|logic)?\s*(?:signed)?\s*(\[[^\]]+\])?\s*([A-Za-z_][A-Za-z0-9_$]*(?:\s*,\s*[A-Za-z_][A-Za-z0-9_$]*)*)\s*;/g;
  let dm: RegExpExecArray | null;
  while ((dm = declRe.exec(body)) !== null) {
    const width = dm[2] ? parseRange(dm[2], env) : 1;
    for (const name of dm[3].split(',')) {
      add(name.trim(), dm[1] as TopPort['direction'], width);
    }
  }
  return ports;
}

const CLK_RE = /^(clk|clock|sys_?clk|clk_?\d+m?|clock_50|clk_25m|pixel_?clk|clk_?in)$/i;
const SW_RE = /^(sw|switch|switches|slide_?sw|sw_?in)$/i;
const KEY_RE = /^(key|btn|button|buttons|push_?btn|keys|btns)$/i;
const LED_RE = /^(ledr|ld|led|leds|led_?out|ledr_?out)$/i;
const RGB_RE = /^(rgb|led_?rgb|rgb_?led|rgb_?out)$/i;
const HEX_RE = /^hex(\d)$/i;
const SEG_RE = /^(seg|segments|hex_?out|seven_?seg)$/i;
const UART_RX_RE = /^(uart_?rx|rx|rxd|uart_?rxd|serial_?rx)$/i;
const UART_TX_RE = /^(uart_?tx|tx|txd|uart_?txd|serial_?tx)$/i;
const RST_RE = /^(rst|reset|areset|sys_?rst)$/i;
const RST_N_RE = /^(rst_?n|reset_?n|aresetn|nrst)$/i;

export function buildHarness(
  source: string,
  topModule: string,
  board: BoardPins,
): HarnessResult {
  const ports = parseTopPorts(source, topModule);
  const bound: string[] = [];
  const unbound: string[] = [];
  let hasUart = false;
  let hasVga = false;
  const conns: string[] = [];
  const dummyWires: string[] = [];

  const slice = (sig: string, width: number) =>
    width > 1 ? `${sig}[${width - 1}:0]` : `${sig}[0]`;

  for (const p of ports) {
    const n = p.name;
    const lower = n.toLowerCase();
    let expr: string | null = null;
    if (p.direction === 'input' && CLK_RE.test(n)) expr = 'clk';
    else if (p.direction === 'input' && SW_RE.test(n)) expr = slice('sw_r', Math.min(p.width, 16));
    else if (p.direction === 'input' && KEY_RE.test(n)) {
      const raw = slice('key_r', Math.min(p.width, 16));
      // Altera KEY pins are active-low on the real board.
      expr = board.family === 'altera' && /^key/i.test(n) ? `~${raw}` : raw;
    } else if (p.direction === 'output' && LED_RE.test(n)) expr = slice('led_w', Math.min(p.width, 16));
    else if (p.direction === 'output' && RGB_RE.test(n)) expr = slice('rgb_w', Math.min(p.width, 12));
    else if (p.direction === 'output' && HEX_RE.test(n)) {
      const d = Math.min(parseInt(n.match(HEX_RE)![1], 10), 5);
      expr = `hex_w[${d * 7 + 6}:${d * 7}]`;
    } else if (p.direction === 'output' && SEG_RE.test(n)) {
      expr = p.width > 7 ? slice('hex_w', Math.min(p.width, 42)) : 'hex_w[6:0]';
    } else if (p.direction === 'input' && UART_RX_RE.test(n)) { expr = 'uart_rx_r'; hasUart = true; }
    else if (p.direction === 'output' && UART_TX_RE.test(n)) { expr = 'uart_tx_w'; hasUart = true; }
    else if (p.direction === 'input' && RST_N_RE.test(n)) expr = '~rst_r';
    else if (p.direction === 'input' && RST_RE.test(n)) expr = 'rst_r';
    else if (p.direction === 'input' && lower === 'digit') expr = 'sw_r[3:0]';
    else if (/^vga_?hs/i.test(n) || /^hsync$/i.test(n)) { expr = 'vga_hs_w'; hasVga = true; }
    else if (/^vga_?vs/i.test(n) || /^vsync$/i.test(n)) { expr = 'vga_vs_w'; hasVga = true; }
    else if (/^vga_?r/i.test(n)) { expr = 'vga_rgb_w[11:8]'; hasVga = true; }
    else if (/^vga_?g/i.test(n)) { expr = 'vga_rgb_w[7:4]'; hasVga = true; }
    else if (/^vga_?b/i.test(n)) { expr = 'vga_rgb_w[3:0]'; hasVga = true; }

    if (expr !== null) {
      conns.push(`.${n}(${expr})`);
      bound.push(n);
    } else if (p.direction === 'input') {
      conns.push(`.${n}(${p.width}'b0)`);
      unbound.push(n);
    } else {
      const w = `obs_${n}`;
      dummyWires.push(`wire [${p.width - 1}:0] ${w};`);
      conns.push(`.${n}(${w})`);
      unbound.push(n);
    }
  }

  const testbench = `\`timescale 1ns/1ps
// Generated bench harness: board pins, stimulus, monitors.
// Stimulus files: stim.txt lines "<time_ns> <code> <value>"
//   code 1 = switches, 2 = buttons.  uart.txt lines "<time_ns> <byte>".
module bench_tb;
  reg clk = 1'b0;
  always #${CLOCK_PERIOD_NS / 2} clk = ~clk;
  reg [15:0] sw_r = 16'b0;
  reg [15:0] key_r = 16'b0;
  reg rst_r = 1'b1;
  reg uart_rx_r = 1'b1;
  tri0 [15:0] led_w;
  tri0 [11:0] rgb_w;
  tri1 [41:0] hex_w; // active-low segments default off
  tri1 uart_tx_w; // idle-high
  tri0 vga_hs_w;
  tri0 vga_vs_w;
  tri0 [11:0] vga_rgb_w;
${dummyWires.map((w) => '  ' + w).join('\n')}

  ${topModule} dut (${conns.join(', ')});

  integer end_ns;
  integer dump_ns;
  initial begin
    if (!$value$plusargs("END_NS=%d", end_ns)) end_ns = 1000000;
    if (!$value$plusargs("DUMP_NS=%d", dump_ns)) dump_ns = 0;
    #100 rst_r = 1'b0;
  end

  // Waveform capture window (last slice window only, keeps VCD bounded).
  initial begin
    if (!$value$plusargs("DUMP_NS=%d", dump_ns)) dump_ns = 0;
    #(dump_ns);
    $dumpfile("wave.vcd");
    $dumpvars(0, bench_tb.dut);
  end

  // Switch / button stimulus schedule.
  integer sfd, st, scode, sval, src;
  initial begin
    sfd = $fopen("stim.txt", "r");
    if (sfd != 0) begin
      while (!$feof(sfd)) begin
        src = $fscanf(sfd, "%d %d %d\\n", st, scode, sval);
        if (src == 3) begin
          if (st > $time) #(st - $time);
          if (scode == 1) sw_r = sval[15:0];
          else if (scode == 2) key_r = sval[15:0];
        end
      end
      $fclose(sfd);
    end
  end

  // UART RX bit-bang schedule (8N1, ${UART_BIT_NS} ns per bit).
  integer ufd, ut, ubyte, urc, bi;
  initial begin
    ufd = $fopen("uart.txt", "r");
    if (ufd != 0) begin
      while (!$feof(ufd)) begin
        urc = $fscanf(ufd, "%d %d\\n", ut, ubyte);
        if (urc == 2) begin
          if (ut > $time) #(ut - $time);
          uart_rx_r = 1'b0;
          #${UART_BIT_NS};
          for (bi = 0; bi < 8; bi = bi + 1) begin
            uart_rx_r = ubyte[bi];
            #${UART_BIT_NS};
          end
          uart_rx_r = 1'b1;
          #${UART_BIT_NS};
        end
      end
      $fclose(ufd);
    end
  end

  // UART TX monitor: decode bytes, report with timestamp.
  reg [7:0] tx_byte;
  integer ti;
  initial begin
    forever begin
      @(negedge uart_tx_w);
      #${UART_BIT_NS / 2};
      if (uart_tx_w === 1'b0) begin
        for (ti = 0; ti < 8; ti = ti + 1) begin
          #${UART_BIT_NS};
          tx_byte[ti] = uart_tx_w;
        end
        #${UART_BIT_NS};
        $display("@@TX %0d %0d", $time, tx_byte);
      end
    end
  end

  // Monitor: with +FRAME=n, record the VGA pins from one falling edge of
  // vsync to the next, then stop.
  integer vfd, vwant, vcount_f;
  reg vrec;
  wire [13:0] vga_bus = {vga_hs_w, vga_vs_w, vga_rgb_w};
  integer hs_edges;
  initial begin
    vrec = 1'b0; vcount_f = -1; hs_edges = 0;
    if ($value$plusargs("FRAME=%d", vwant)) begin
      vfd = $fopen("vga.txt", "w");
      fork
        forever @(negedge vga_vs_w) if ($time > 0) begin
          vcount_f = vcount_f + 1;
          if (vcount_f == vwant) begin
            vrec = 1'b1;
            #0 $fwrite(vfd, "%0d %b\\n", $time, vga_bus);
          end else if (vcount_f == vwant + 1) begin
            $fwrite(vfd, "end %0d\\n", $time);
            $fclose(vfd);
            $display("@@VGA done");
            $finish;
          end
        end
        forever @(vga_bus) if (vrec) $fwrite(vfd, "%0d %b\\n", $time, vga_bus);
        forever @(vga_hs_w) hs_edges = hs_edges + 1;
        #4000000 if (hs_edges < 3) begin
          if (vga_hs_w === 1'bx || vga_vs_w === 1'bx) $display("@@VGA unknown");
          else $display("@@VGA still");
          $finish;
        end
      join
    end
  end

  // End of slice: report pin state, stop.
  initial begin
    if (!$value$plusargs("END_NS=%d", end_ns)) end_ns = 1000000;
    #(end_ns);
    $display("@@STATE led=%0d hex=%0d rgb=%0d hs=%0d vs=%0d",
             led_w, hex_w, rgb_w, vga_hs_w, vga_vs_w);
    $finish;
  end
endmodule
`;

  return { testbench, boundPorts: bound, unboundPorts: unbound, hasUart, hasVga };
}
