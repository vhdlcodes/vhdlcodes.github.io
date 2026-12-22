/**
 * Phase-0 demo engine: a JS model of the clock-divider example so the
 * Lab bench is alive before the real WASM simulator lands (Phase 1).
 * It implements the same SimEngine interface the WASM worker will, so
 * swapping engines does not change any UI component.
 *
 * Demo behaviour: LEDR/LD = counter bits XOR switches; HEX shows the
 * counter's high byte; UART echoes received bytes back upper-cased.
 */
import type {
  CompileRequest,
  CompileResult,
  HdlLanguage,
  PinVector,
  SimEngine,
  StepResult,
  WaveformSignal,
} from './engine';

export class DemoEngine implements SimEngine {
  readonly id = 'demo-js';
  readonly label = 'Demo engine (JS preview)';
  readonly languages: HdlLanguage[] = ['verilog', 'systemverilog', 'vhdl'];

  private count = 0;
  private timeNs = 0;
  private uartQueue: number[] = [];
  private history: { clk: number; div: number; led: number; sw: number }[] = [];

  async compile(req: CompileRequest): Promise<CompileResult> {
    return {
      ok: true,
      diagnostics: [
        { severity: 'info', message: `elaborated · top = ${req.topModule} · 0 errors (demo engine)` },
        { severity: 'warning', message: 'preview build: code is not compiled yet — WASM engine lands in Lab v1' },
      ],
      boundPorts: ['SW', 'KEY', 'LEDR', 'HEX0', 'VGA', 'AUD', 'LCD', 'UART'],
      unboundPorts: [],
    };
  }

  reset(): void {
    this.count = 0;
    this.timeNs = 0;
    this.history = [];
  }

  uartSend(bytes: Uint8Array): void {
    for (const b of bytes) this.uartQueue.push(b);
  }

  step(cycles: number, inputs: PinVector): StepResult {
    this.count += cycles;
    this.timeNs += cycles * 20; // 50 MHz clock period
    const sw = Number(inputs.SW ?? 0);
    const led = ((this.count >> 16) & 0x3ff) ^ sw;
    const hex = (this.count >> 20) & 0xff;

    this.history.push({
      clk: (this.count >> 12) & 1,
      div: (this.count >> 25) & 1,
      led: led & 1,
      sw: sw & 1,
    });
    if (this.history.length > 240) this.history.shift();

    const echo = this.uartQueue.splice(0).map((b) =>
      b >= 0x61 && b <= 0x7a ? b - 0x20 : b,
    );

    return {
      outputs: { LEDR: led, LD: led & 0xf, HEX: hex, COUNT: this.count },
      timeNs: this.timeNs,
      uartTx: new Uint8Array(echo),
      transactions: [],
    };
  }

  waveform(): WaveformSignal[] {
    const col = (k: 'clk' | 'div' | 'led' | 'sw') =>
      new Uint8Array(this.history.map((h) => h[k]));
    return [
      { name: 'CLOCK_50', samples: col('clk'), color: '#2dd4bf' },
      { name: 'count[25]', samples: col('div'), color: '#f59e0b' },
      { name: 'LEDR[0]', samples: col('led'), color: '#a78bfa' },
      { name: 'SW[0]', samples: col('sw'), color: '#38bdf8' },
    ];
  }

  dispose(): void {
    this.history = [];
  }
}
