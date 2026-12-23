/**
 * Real simulation engine worker (Lab v1).
 *
 * Hosts the WebAssembly simulator pack (preprocessor + compiler +
 * runtime, lazy-loaded from /engine/ only when the user presses Build)
 * and runs it event-driven in slices: each slice re-runs the compiled
 * program from t=0 to the slice end with the full timed input schedule
 * (switches, buttons, UART bytes). That is deterministic, keeps live
 * board interaction exact, and needs no checkpointing support from the
 * simulator. Epochs are capped by the client so re-run cost stays
 * bounded; the waveform VCD is dumped only for the last window.
 *
 * Engine identity/provenance lives in /engine/manifest.json and the
 * Advanced/Credits UI — never in primary UI strings from here.
 */
import { buildHarness, CLOCK_PERIOD_NS, type BoardPins } from './harness';
import { decodeVga, type VgaResult } from './vga';
import { humanizeDiagnostics, type HumanDiagnostic } from './diagnostics';
import { parseVcd, type VcdSignal } from './vcd';

interface EmscriptenRuntime {
  callMain(args: string[]): number | void;
  FS: {
    mkdirTree(path: string): void;
    writeFile(path: string, data: string | Uint8Array): void;
    readFile(path: string): Uint8Array;
    analyzePath(path: string): { exists: boolean };
    chdir(path: string): void;
  };
}
type Factory = (opts: {
  instantiateWasm?: (
    imports: WebAssembly.Imports,
    callback: (instance: WebAssembly.Instance) => void,
  ) => Record<string, never>;
  locateFile?: (path: string) => string;
  print?: (text: string) => void;
  printErr?: (text: string) => void;
  wasmBinary?: Uint8Array;
}) => Promise<EmscriptenRuntime>;

export interface StimEvent { tNs: number; code: 1 | 2; value: number }
export interface UartByte { tNs: number; byte: number }

type Request =
  | { type: 'build'; id: number; files: { name: string; text: string }[]; topModule: string; board: BoardPins; engineBase: string }
  | { type: 'slice'; id: number; endNs: number; dumpStartNs: number; events: StimEvent[]; uart: UartByte[] }
  | { type: 'frame'; id: number; sw: number; key: number; index: number; endNs: number };

const ctx = self as unknown as {
  postMessage(msg: unknown): void;
  onmessage: ((e: MessageEvent<Request>) => void) | null;
};

let engineBase = '';
let program: Uint8Array | null = null;
let factories: Record<string, Factory> = {};
const compiledModules = new Map<string, Promise<WebAssembly.Module>>();

/** Compile each stage's WASM once; instantiate fresh per run (the
 *  runtime cannot be re-entered after $finish). */
function compiledModule(name: string): Promise<WebAssembly.Module> {
  let m = compiledModules.get(name);
  if (!m) {
    m = WebAssembly.compileStreaming(fetch(`${engineBase}${name}.wasm`));
    compiledModules.set(name, m);
  }
  return m;
}
let engineBytes = 0;

async function loadFactory(name: string): Promise<Factory> {
  if (factories[name]) return factories[name];
  const url = `${engineBase}${name}.mjs`;
  // Engine pack is a static asset, intentionally not bundled.
  const mod = (await import(/* @vite-ignore */ url)) as { default: Factory };
  factories[name] = mod.default;
  return mod.default;
}

interface StageOut {
  exitCode: number;
  stdout: string;
  stderr: string;
  runtime: EmscriptenRuntime;
}

async function runStage(
  name: 'ivlpp' | 'ivl' | 'vvp',
  files: Record<string, string | Uint8Array>,
  args: string[],
): Promise<StageOut> {
  const factory = await loadFactory(name);
  const stdout: string[] = [];
  const stderr: string[] = [];
  const runtime = await factory({
    instantiateWasm: (imports, callback) => {
      compiledModule(name)
        .then((mod) => WebAssembly.instantiate(mod, imports))
        .then((instance) => callback(instance));
      return {};
    },
    locateFile: (path) => `${engineBase}${path}`,
    print: (t) => stdout.push(t),
    printErr: (t) => stderr.push(t),
  });
  runtime.FS.mkdirTree('/work');
  runtime.FS.mkdirTree('/.engine');
  for (const [path, data] of Object.entries(files)) {
    const dir = path.slice(0, path.lastIndexOf('/'));
    if (dir) runtime.FS.mkdirTree(dir);
    runtime.FS.writeFile(path, data);
  }
  runtime.FS.chdir('/work');
  let exitCode = 0;
  try {
    exitCode = runtime.callMain(args) ?? 0;
  } catch (err) {
    const status = (err as { status?: unknown })?.status;
    if (typeof status === 'number') exitCode = status;
    else throw err;
  }
  return { exitCode, stdout: stdout.join('\n'), stderr: stderr.join('\n'), runtime };
}

async function build(req: Extract<Request, { type: 'build' }>) {
  const started = performance.now();
  engineBase = req.engineBase;
  program = null;
  const harness = buildHarness(req.files.map((f) => f.text).join('\n'), req.topModule, req.board);
  const userFiles = Object.fromEntries(req.files.map((f) => [`/work/${f.name}`, f.text]));
  // Headers are found through `include, so only sources go on the command line.
  const sources = Object.keys(userFiles).filter((p) => !/\.s?vh$/i.test(p));
  const mainFile = req.files[req.files.length - 1].name;
  const tbPath = '/work/bench_tb.v';

  // Engine pack size for the UI ("downloaded x MB, cached after first").
  try {
    const man = await (await fetch(`${engineBase}manifest.json`)).json();
    engineBytes = man.totalBytes ?? 0;
  } catch { engineBytes = 0; }

  const flags = 'D:__ICARUS__=1\n';
  const pp = await runStage('ivlpp', {
    ...userFiles,
    [tbPath]: harness.testbench,
    '/.engine/flags': flags,
  }, ['-F', '/.engine/flags', '-L', '-o', '/.engine/preprocessed.v', ...sources, tbPath]);

  if (pp.exitCode !== 0) {
    return {
      ok: false,
      diagnostics: humanizeDiagnostics(pp.stderr, pp.stdout, mainFile),
      boundPorts: harness.boundPorts, unboundPorts: harness.unboundPorts,
      hasUart: harness.hasUart, hasVga: harness.hasVga,
      engineBytes, compileMs: performance.now() - started,
    };
  }
  const preprocessed = pp.runtime.FS.readFile('/.engine/preprocessed.v');

  const conf = [
    'basedir:/work',
    'module:system.vpi',
    'module:v2005_math.vpi',
    'module:v2009.vpi',
    '-t:dll',
    'flag:DLL=vvp.tgt',
    'generation:2012',
    'generation:no-specify',
    'out:/.engine/program.vvp',
    'iwidth:32',
    'widthcap:65536',
    'functor:cprop',
    'functor:nodangle',
    'root:bench_tb',
    '',
  ].join('\n');

  const cc = await runStage('ivl', {
    '/.engine/preprocessed.v': new Uint8Array(preprocessed),
    '/.engine/engine.conf': conf,
  }, ['-C/.engine/engine.conf', '--', '/.engine/preprocessed.v']);

  const diagnostics: HumanDiagnostic[] = humanizeDiagnostics(
    `${pp.stderr}\n${cc.stderr}`, `${pp.stdout}\n${cc.stdout}`, mainFile,
  );
  if (cc.exitCode !== 0 || !cc.runtime.FS.analyzePath('/.engine/program.vvp').exists) {
    if (!diagnostics.some((d) => d.severity === 'error')) {
      diagnostics.unshift({
        severity: 'error',
        message: 'Build failed. Check that the top module name matches and the code is complete.',
        raw: cc.stderr.slice(0, 400),
      });
    }
    return {
      ok: false, diagnostics,
      boundPorts: harness.boundPorts, unboundPorts: harness.unboundPorts,
      hasUart: harness.hasUart, hasVga: harness.hasVga,
      engineBytes, compileMs: performance.now() - started,
    };
  }
  program = new Uint8Array(cc.runtime.FS.readFile('/.engine/program.vvp'));
  return {
    ok: true, diagnostics,
    boundPorts: harness.boundPorts, unboundPorts: harness.unboundPorts,
    hasUart: harness.hasUart, hasVga: harness.hasVga,
    engineBytes, compileMs: performance.now() - started,
  };
}

async function slice(req: Extract<Request, { type: 'slice' }>) {
  if (!program) throw new Error('slice before build');
  const started = performance.now();
  const stim = req.events.map((e) => `${Math.round(e.tNs)} ${e.code} ${e.value}`).join('\n') + '\n';
  const uart = req.uart.map((u) => `${Math.round(u.tNs)} ${u.byte}`).join('\n') + '\n';
  const run = await runStage('vvp', {
    '/.engine/program.vvp': program,
    '/work/stim.txt': stim,
    '/work/uart.txt': uart,
  }, [
    '/.engine/program.vvp',
    `+END_NS=${Math.round(req.endNs)}`,
    `+DUMP_NS=${Math.round(req.dumpStartNs)}`,
  ]);

  let led = 0;
  let hex = 0;
  let rgb = 0;
  const uartTx: UartByte[] = [];
  const displayLines: string[] = [];
  let finished = false;
  for (const line of run.stdout.split('\n')) {
    if (line.startsWith('@@STATE')) {
      finished = true;
      const m = line.match(/led=(\d+) hex=(\d+) rgb=(\d+)/);
      if (m) {
        led = parseInt(m[1], 10);
        hex = parseInt(m[2], 10);
        rgb = parseInt(m[3], 10);
      }
    } else if (line.startsWith('@@TX')) {
      const m = line.match(/@@TX (\d+) (\d+)/);
      if (m) uartTx.push({ tNs: parseInt(m[1], 10), byte: parseInt(m[2], 10) });
    } else if (line.trim()
      && !line.startsWith('VCD info:')
      && !line.includes('$finish called')
      && !line.includes('$dumpfile')) {
      displayLines.push(line);
    }
  }

  let signals: VcdSignal[] = [];
  if (run.runtime.FS.analyzePath('/work/wave.vcd').exists) {
    const vcd = new TextDecoder().decode(run.runtime.FS.readFile('/work/wave.vcd'));
    signals = parseVcd(vcd);
  }

  return {
    ok: run.exitCode === 0 && finished,
    timeNs: req.endNs,
    led, hex, rgb, uartTx, displayLines, signals,
    wallMs: performance.now() - started,
    stderr: run.stderr.slice(0, 2000),
  };
}

/** Run from power-on until one whole video frame has been drawn. */
async function frame(req: Extract<Request, { type: 'frame' }>): Promise<VgaResult> {
  if (!program) throw new Error('frame before build');
  const run = await runStage('vvp', {
    '/.engine/program.vvp': program,
    '/work/stim.txt': `0 1 ${req.sw}\n0 2 ${req.key}\n`,
    '/work/uart.txt': '\n',
  }, ['/.engine/program.vvp', `+END_NS=${req.endNs}`, `+DUMP_NS=${req.endNs}`, `+FRAME=${req.index}`]);
  const status = run.stdout.match(/@@VGA (\w+)/)?.[1];
  if (status !== 'done') {
    return { ok: false, reason: status === 'unknown'
      ? 'The sync pins are undefined (x). Give the counters a start value, for example: logic [9:0] hcount = 0;'
      : status === 'still' ? 'vga_hs never changes, so there is no picture to draw.'
        : 'No complete frame was drawn. Check that vga_vs pulses once per frame.' };
  }
  return decodeVga(new TextDecoder().decode(run.runtime.FS.readFile('/work/vga.txt')), CLOCK_PERIOD_NS);
}

ctx.onmessage = async (e) => {
  const req = e.data;
  try {
    if (req.type === 'build') {
      ctx.postMessage({ type: 'built', id: req.id, result: await build(req) });
    } else if (req.type === 'slice') {
      ctx.postMessage({ type: 'sliced', id: req.id, result: await slice(req) });
    } else if (req.type === 'frame') {
      ctx.postMessage({ type: 'framed', id: req.id, result: await frame(req) });
    }
  } catch (err) {
    ctx.postMessage({
      type: 'error', id: req.id,
      message: err instanceof Error ? err.message : String(err),
    });
  }
};
