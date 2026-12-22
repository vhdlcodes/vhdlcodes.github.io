/**
 * HDL Lab simulation-engine interface.
 *
 * The Lab UI never talks to a concrete simulator. It talks to this
 * interface, so the Phase-0 JS demo engine can be swapped for a real
 * WASM engine (Icarus Verilog first; GHDL for VHDL) running in a Web
 * Worker without touching board/peripheral components.
 *
 * Performance rule: batch cycles per animation frame and marshal whole
 * input/output vectors. Never cross the JS<->WASM boundary per cycle.
 */

export type HdlLanguage = 'verilog' | 'systemverilog' | 'vhdl';

export interface SourceFile {
  name: string;
  language: HdlLanguage;
  text: string;
}

export interface CompileRequest {
  files: SourceFile[];
  topModule: string;
  boardId: string;
}

export interface CompileDiagnostic {
  severity: 'error' | 'warning' | 'info';
  file?: string;
  line?: number;
  message: string;
}

export interface CompileResult {
  ok: boolean;
  diagnostics: CompileDiagnostic[];
  /** Top-level ports the harness could bind to board/peripheral pins. */
  boundPorts: string[];
  unboundPorts: string[];
}

/**
 * One batched simulation step. Inputs are the current board/peripheral
 * pin values; outputs are the design's pin values after `cycles` clocks.
 * Values are bit vectors packed into numbers (<= 53 bits) or BigInt for
 * wider buses — the harness chooses per port width.
 */
export interface PinVector {
  [port: string]: number | bigint;
}

export interface StepResult {
  outputs: PinVector;
  /** Simulated time advanced, in nanoseconds. */
  timeNs: number;
  /** UART bytes the design transmitted during this step, if any. */
  uartTx: Uint8Array;
  /** Protocol transactions decoded during this step (SPI/I2C/...). */
  transactions: ProtocolTransaction[];
}

export interface ProtocolTransaction {
  protocol: 'UART' | 'SPI' | 'QSPI' | 'I2C' | 'I2S';
  summary: string;
  timeNs: number;
}

export interface WaveformSignal {
  name: string;
  /** Sampled values, one per waveform column. */
  samples: Uint8Array;
  color: string;
}

export interface SimEngine {
  readonly id: string;
  readonly label: string;
  readonly languages: HdlLanguage[];
  compile(req: CompileRequest): Promise<CompileResult>;
  reset(): void;
  step(cycles: number, inputs: PinVector): StepResult;
  /** Queue bytes into the design's UART RX. */
  uartSend(bytes: Uint8Array): void;
  waveform(): WaveformSignal[];
  dispose(): void;
}

/**
 * Worker protocol for the real WASM engine (Phase 1). The worker hosts
 * the simulator; the main thread sends batched steps and receives pin
 * vectors + decoded transactions. SharedArrayBuffer is unavailable on
 * GitHub Pages (no COOP/COEP), so this is message-based by design.
 */
export type EngineWorkerRequest =
  | { type: 'compile'; id: number; request: CompileRequest }
  | { type: 'reset' }
  | { type: 'step'; cycles: number; inputs: PinVector }
  | { type: 'uart-send'; bytes: Uint8Array };

export type EngineWorkerResponse =
  | { type: 'compiled'; id: number; result: CompileResult }
  | { type: 'stepped'; result: StepResult }
  | { type: 'error'; message: string };
