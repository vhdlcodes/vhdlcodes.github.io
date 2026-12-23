/**
 * Main-thread client for the real simulation engine worker.
 *
 * Live interaction model: the client records a timed input schedule
 * (switch flips, button presses, UART bytes). Each run slice extends
 * simulated time and the worker re-runs the compiled design from t=0
 * with that schedule — deterministic event-driven simulation with exact
 * live inputs, no simulator checkpointing needed. Slice size adapts to
 * measured worker wall time; epochs are capped and then restarted with
 * the current input state (reported honestly in run stats).
 */
import type { BoardPins } from './harness';
import type { HumanDiagnostic } from './diagnostics';
import type { VcdSignal } from './vcd';

export interface BuildOutcome {
  ok: boolean;
  diagnostics: HumanDiagnostic[];
  boundPorts: string[];
  unboundPorts: string[];
  hasUart: boolean;
  hasVga: boolean;
  engineBytes: number;
  compileMs: number;
}

export interface SliceOutcome {
  ok: boolean;
  timeNs: number;
  led: number;
  hex: number;
  rgb: number;
  uartTx: { tNs: number; byte: number }[];
  displayLines: string[];
  signals: VcdSignal[];
  wallMs: number;
  stderr: string;
}

const BUILD_TIMEOUT_MS = 30_000;
const SLICE_TIMEOUT_MS = 8_000;
/** Restart the epoch after this much simulated time (re-run cost bound). */
export const EPOCH_CAP_NS = 12_000_000; // 12 ms of sim time = 120k bench cycles
/** Waveform dump window kept per slice. */
export const WAVE_WINDOW_NS = 6_000_000;

export class RealEngine {
  private worker: Worker | null = null;
  private seq = 0;
  private pending = new Map<number, {
    resolve: (v: never) => void;
    reject: (e: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }>();

  built = false;
  hasUart = false;
  simTimeNs = 0;
  epoch = 1;
  /** Adaptive slice size in sim ns. */
  sliceNs = 1_000_000;
  lastWallMs = 0;
  speedClass = '—';

  private events: { tNs: number; code: 1 | 2; value: number }[] = [];
  private uartQueue: { tNs: number; byte: number }[] = [];
  private emittedDisplayLines = 0;
  private emittedTxCount = 0;
  private curSw = 0;
  private curKey = 0;
  /** Accumulated waveform signals across slices in this epoch. */
  private waveSignals = new Map<string, VcdSignal>();

  private spawn(): Worker {
    const w = new Worker(new URL('./engine-worker.ts', import.meta.url), {
      type: 'module',
    });
    w.onmessage = (e: MessageEvent) => {
      const { type, id, result, message } = e.data ?? {};
      const p = this.pending.get(id);
      if (!p) return;
      this.pending.delete(id);
      clearTimeout(p.timer);
      if (type === 'error') p.reject(new Error(message));
      else (p.resolve as (v: unknown) => void)(result);
    };
    w.onerror = () => this.killAll(new Error('engine worker crashed'));
    this.worker = w;
    return w;
  }

  private killAll(err: Error) {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.pending.clear();
    this.worker?.terminate();
    this.worker = null;
    this.built = false;
  }

  private call<T>(msg: Record<string, unknown>, timeoutMs: number): Promise<T> {
    const worker = this.worker ?? this.spawn();
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        // Runaway protection: a hung slice/compile kills the worker.
        this.pending.delete(id);
        this.killAll(new Error('timeout'));
        reject(new Error('timeout'));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: resolve as (v: never) => void, reject, timer,
      });
      worker.postMessage({ ...msg, id });
    });
  }

  async build(
    files: { name: string; text: string }[],
    topModule: string,
    board: BoardPins,
  ): Promise<BuildOutcome> {
    const engineBase = `${import.meta.env.BASE_URL}engine/`;
    const result = await this.call<BuildOutcome>({
      type: 'build', files, topModule, board, engineBase,
    }, BUILD_TIMEOUT_MS);
    this.built = result.ok;
    this.hasUart = result.hasUart;
    this.resetEpoch(this.curSw, this.curKey);
    return result;
  }

  /** Start a fresh epoch at t=0 with the given input state. */
  resetEpoch(sw: number, key: number) {
    this.simTimeNs = 0;
    this.events = [
      { tNs: 0, code: 1, value: sw },
      { tNs: 0, code: 2, value: key },
    ];
    this.uartQueue = [];
    this.emittedDisplayLines = 0;
    this.emittedTxCount = 0;
    this.curSw = sw;
    this.curKey = key;
    this.waveSignals.clear();
  }

  /** Record a switch/button change at the next slice boundary. */
  setInputs(sw: number, key: number) {
    if (sw === this.curSw && key === this.curKey) return;
    const t = this.simTimeNs + 1000;
    if (sw !== this.curSw) this.events.push({ tNs: t, code: 1, value: sw });
    if (key !== this.curKey) this.events.push({ tNs: t, code: 2, value: key });
    this.curSw = sw;
    this.curKey = key;
    this.waveSignals.clear();
  }

  queueUart(bytes: Uint8Array) {
    let t = this.simTimeNs + 1000;
    // Keep bytes ordered after anything already queued.
    const last = this.uartQueue[this.uartQueue.length - 1];
    if (last) t = Math.max(t, last.tNs + 12_000);
    for (const byte of bytes) {
      this.uartQueue.push({ tNs: t, byte });
      t += 12_000; // 10 bits + gap at bench link rate
    }
  }

  get uartPendingUntilNs(): number {
    const last = this.uartQueue[this.uartQueue.length - 1];
    return last ? last.tNs + 12_000 : 0;
  }

  /**
   * Advance simulation by one adaptive slice (or `advanceNs` if given).
   * Returns only the newly emitted UART bytes / $display lines since the
   * previous slice (replay dedupe), plus pin state and waveform window.
   */
  async runSlice(advanceNs?: number): Promise<SliceOutcome & {
    newUartTx: { tNs: number; byte: number }[];
    newDisplayLines: string[];
    epochRestarted: boolean;
  }> {
    if (!this.built) throw new Error('not built');
    let epochRestarted = false;
    if (this.simTimeNs >= EPOCH_CAP_NS) {
      this.epoch++;
      this.resetEpoch(this.curSw, this.curKey);
      epochRestarted = true;
    }
    const advance = advanceNs ?? this.sliceNs;
    const endNs = Math.min(this.simTimeNs + advance, EPOCH_CAP_NS);
    const result = await this.call<SliceOutcome>({
      type: 'slice',
      endNs,
      dumpStartNs: this.simTimeNs,
      events: this.events,
      uart: this.uartQueue,
    }, SLICE_TIMEOUT_MS);

    const prevTime = this.simTimeNs;
    this.simTimeNs = endNs;
    this.lastWallMs = result.wallMs;

    // Adapt slice size toward ~80 ms wall per slice.
    if (!advanceNs && result.wallMs > 0) {
      const ratio = 80 / result.wallMs;
      const scaled = this.sliceNs * Math.min(2, Math.max(0.4, ratio));
      this.sliceNs = Math.round(Math.min(4_000_000, Math.max(100_000, scaled)));
    }
    const cyclesPerSec = result.wallMs > 0
      ? (endNs / 100) / (result.wallMs / 1000)
      : 0;
    this.speedClass = cyclesPerSec >= 2_000_000
      ? `fast · ${(cyclesPerSec / 1e6).toFixed(1)}M cycles/s`
      : cyclesPerSec >= 200_000
        ? `interactive · ${Math.round(cyclesPerSec / 1000)}k cycles/s`
        : `heavy design · ${Math.max(1, Math.round(cyclesPerSec / 1000))}k cycles/s`;

    // Accumulate waveform transitions across slices (VCD dumps only
    // the new slice window, keeping each run's file bounded).
    for (const sig of result.signals) {
      const existing = this.waveSignals.get(sig.path);
      if (!existing) {
        this.waveSignals.set(sig.path, sig);
      } else {
        for (const tr of sig.transitions) {
          const last = existing.transitions[existing.transitions.length - 1];
          // Each slice starts by repeating the current values; that is no change.
          if (!last || (tr.timeNs >= last.timeNs && tr.value !== last.value)) {
            existing.transitions.push(tr);
          }
        }
        if (existing.transitions.length > 4000) {
          const stride = Math.ceil(existing.transitions.length / 4000);
          existing.transitions = existing.transitions.filter((_, i) => i % stride === 0);
        }
      }
    }
    result.signals = [...this.waveSignals.values()];

    const newUartTx = result.uartTx.slice(this.emittedTxCount);
    this.emittedTxCount = result.uartTx.length;
    const newDisplayLines = result.displayLines.slice(this.emittedDisplayLines);
    this.emittedDisplayLines = result.displayLines.length;
    void prevTime;
    return { ...result, newUartTx, newDisplayLines, epochRestarted };
  }

  dispose() {
    this.killAll(new Error('disposed'));
  }
}
