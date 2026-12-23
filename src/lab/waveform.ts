/**
 * Surfer-class waveform viewer for the HDL Lab.
 *
 * Data model (engine-ready): a signal is a hierarchical path + width +
 * a list of transitions { timeNs, value }, value being a packed number
 * or 'x' / 'z'. That is exactly what a VCD/FST reader or the WASM
 * engine (Lab v1) will produce; the demo source below materialises
 * transitions analytically from the scaled demo timebase so the viewer
 * UI is identical when the real engine lands.
 *
 * Demo timebase: the bench clock is scaled for viewing (see panel
 * note). Waveform time advances 2 ns per demo cycle; CLOCK_50 is drawn
 * divided so it is visible at bench zoom, like a scope trigger view.
 */

export type LogicState = number | 'x' | 'z';
export type RenderMode = 'digital' | 'analog';
export type Radix = 'bin' | 'hex' | 'dec' | 'signed';

export interface WaveTransition {
  timeNs: number;
  value: LogicState;
}

export interface WaveContext {
  sw: number;
  key: number;
  led: number;
  cycles: number;
}

/** One signal in the hierarchy, as an engine/VCD reader would report it. */
export interface WaveSignalDef {
  id: string;
  /** Full hierarchical path, e.g. top.u_counter.count[25:0] */
  path: string;
  name: string;
  group: string;
  width: number;
  color: string;
  defaultMode: RenderMode;
  defaultRadix: Radix;
  /** Demo source: value at waveform time t (ns, scaled timebase). */
  valueAt?: (tNs: number, ctx: WaveContext) => LogicState;
  /** Real-engine source: recorded transitions from the simulator. */
  transitions?: WaveTransition[];
}

/** Value of a signal at time t, from transitions or the demo source. */
export function valueOf(def: WaveSignalDef, tNs: number, ctx: WaveContext): LogicState {
  if (def.transitions) {
    const tr = def.transitions;
    if (!tr.length) return 'x';
    let lo = 0, hi = tr.length - 1, ans = 0;
    if (tNs < tr[0].timeNs) return tr[0].value;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (tr[mid].timeNs <= tNs) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return tr[ans].value;
  }
  return def.valueAt ? def.valueAt(tNs, ctx) : 'x';
}

/** Materialise transitions for a window — the shape the WASM engine
 *  will stream. Sampling step adapts to the window so bus segments and
 *  X/Z intervals survive at any zoom. */
export function materializeTransitions(
  def: WaveSignalDef,
  t0: number,
  t1: number,
  ctx: WaveContext,
  maxPoints = 900,
): WaveTransition[] {
  if (def.transitions) {
    const out: WaveTransition[] = [{ timeNs: t0, value: valueOf(def, t0, ctx) }];
    for (const tr of def.transitions) {
      if (tr.timeNs <= t0) continue;
      if (tr.timeNs > t1) break;
      if (out[out.length - 1].value !== tr.value) out.push(tr);
    }
    return out;
  }
  const span = Math.max(1, t1 - t0);
  const step = Math.max(1, span / maxPoints);
  const out: WaveTransition[] = [];
  let prev: LogicState | undefined;
  for (let t = t0; t <= t1; t += step) {
    const v = valueOf(def, t, ctx);
    if (v !== prev) {
      out.push({ timeNs: t, value: v });
      prev = v;
    }
  }
  if (!out.length) out.push({ timeNs: t0, value: valueOf(def, t0, ctx) });
  return out;
}

export function formatValue(v: LogicState, width: number, radix: Radix): string {
  if (v === 'x') return 'x';
  if (v === 'z') return 'z';
  const mask = width >= 31 ? 0xffffffff : (1 << width) - 1;
  const u = (v & mask) >>> 0;
  switch (radix) {
    case 'bin':
      return width > 1 ? `0b${u.toString(2).padStart(width, '0')}` : String(u);
    case 'hex':
      return `0x${u.toString(16).toUpperCase().padStart(Math.ceil(width / 4), '0')}`;
    case 'signed': {
      const sign = 1 << (width - 1);
      return String(u & sign ? u - (1 << width) : u);
    }
    default:
      return String(u);
  }
}

export function formatTime(ns: number): string {
  const a = Math.abs(ns);
  if (a < 1000) return `${Math.round(ns)} ns`;
  if (a < 1_000_000) return `${trim(ns / 1000)} µs`;
  if (a < 1_000_000_000) return `${trim(ns / 1_000_000)} ms`;
  return `${trim(ns / 1_000_000_000)} s`;
}
function trim(n: number): string {
  return n.toFixed(Math.abs(n) >= 100 ? 0 : Math.abs(n) >= 10 ? 1 : 2).replace(/\.0+$/, '');
}

/* ------------------------------------------------------------------ */
/* Demo signal catalog (per example, hierarchical)                     */
/* ------------------------------------------------------------------ */

const C = {
  teal: '#14e0c8', amber: '#ffb02e', violet: '#9d6bff', sky: '#2fb9ff',
  green: '#5eeaa0', rose: '#ff8fa3', orange: '#ff9e57', cyan: '#4fc3ff',
};

/** cycles at waveform time t (2 ns per demo cycle). */
const cyc = (t: number) => Math.floor(t / 2);
const bit = (t: number, n: number) => (cyc(t) >> n) & 1;
const square = (t: number, periodNs: number, duty = 0.5, phase = 0) =>
  ((t / periodNs + phase) % 1 + 1) % 1 < duty ? 1 : 0;

export interface BoardWaveInfo {
  switches: number;
  leds: number;
  ledPrefix: string;
  keyPrefix: string;
  sevenSegDigits: number;
}

export function buildSignalCatalog(
  exampleId: string,
  topModule: string,
  board: BoardWaveInfo,
): WaveSignalDef[] {
  const top = topModule || 'top';
  const swW = Math.max(4, board.switches);
  const ledW = Math.max(4, board.leds);
  const defs: WaveSignalDef[] = [];
  const add = (d: WaveSignalDef) => defs.push(d);

  // --- top-level ports -------------------------------------------------
  add({ id: 'clk', path: `${top}.CLOCK_50`, name: 'CLOCK_50', group: top, width: 1,
    color: C.teal, defaultMode: 'digital', defaultRadix: 'bin',
    valueAt: (t) => square(t, 2000) });
  add({ id: 'sw', path: `${top}.SW[${swW - 1}:0]`, name: `SW[${swW - 1}:0]`, group: top, width: swW,
    color: C.sky, defaultMode: 'digital', defaultRadix: 'hex',
    valueAt: (_t, ctx) => ctx.sw & ((1 << swW) - 1) });
  add({ id: 'key', path: `${top}.${board.keyPrefix}[3:0]`, name: `${board.keyPrefix}[3:0]`, group: top, width: 4,
    color: C.rose, defaultMode: 'digital', defaultRadix: 'bin',
    valueAt: (_t, ctx) => ctx.key & 0xf });
  add({ id: 'led', path: `${top}.${board.ledPrefix}[${ledW - 1}:0]`, name: `${board.ledPrefix}[${ledW - 1}:0]`, group: top, width: ledW,
    color: C.violet, defaultMode: 'digital', defaultRadix: 'hex',
    valueAt: (t, ctx) => (ctx.led ^ (cyc(t) >> 16)) & ((1 << ledW) - 1) });
  if (board.sevenSegDigits > 0) {
    add({ id: 'hex0', path: `${top}.HEX0[6:0]`, name: 'HEX0[6:0]', group: top, width: 7,
      color: C.orange, defaultMode: 'digital', defaultRadix: 'hex',
      valueAt: (t) => [0x40, 0x79, 0x24, 0x30, 0x19, 0x12, 0x02, 0x78, 0x00, 0x10][
        Math.floor(cyc(t) / 65536) % 10] });
  }

  // --- counter block: the analog-step showcase -------------------------
  const cg = `${top}.u_counter`;
  add({ id: 'count', path: `${cg}.count[25:0]`, name: 'count[25:0]', group: cg, width: 26,
    color: C.amber, defaultMode: 'analog', defaultRadix: 'dec',
    valueAt: (t) => cyc(t) & 0x3ffffff });
  add({ id: 'count_hi', path: `${cg}.count[25:16]`, name: 'count[25:16]', group: cg, width: 10,
    color: C.orange, defaultMode: 'analog', defaultRadix: 'dec',
    valueAt: (t) => (cyc(t) >> 16) & 0x3ff });
  add({ id: 'count25', path: `${cg}.count[25]`, name: 'count[25]', group: cg, width: 1,
    color: C.amber, defaultMode: 'digital', defaultRadix: 'bin',
    valueAt: (t) => bit(t, 25) });
  add({ id: 'tick', path: `${cg}.tick_1hz`, name: 'tick_1hz', group: cg, width: 1,
    color: C.green, defaultMode: 'digital', defaultRadix: 'bin',
    valueAt: (t) => square(t, 262144, 0.02) });
  add({ id: 'fsm', path: `${cg}.state[2:0]`, name: 'state[2:0] (FSM)', group: cg, width: 3,
    color: C.violet, defaultMode: 'analog', defaultRadix: 'dec',
    valueAt: (t) => Math.floor(cyc(t) / 8192) % 5 });

  // --- UART -------------------------------------------------------------
  const ug = `${top}.u_uart`;
  const uartByte = (t: number) => {
    // 115200 baud scaled: 1 bit = 4000 waveform-ns; frame = idle,start,8 data,stop
    const bits = [1, 1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 1, 1, 1]; // 'H' = 0x48 LSB first
    return bits[Math.floor(t / 4000) % bits.length];
  };
  add({ id: 'uart_tx', path: `${ug}.tx`, name: 'tx', group: ug, width: 1,
    color: C.amber, defaultMode: 'digital', defaultRadix: 'bin', valueAt: uartByte });
  add({ id: 'uart_rx', path: `${ug}.rx`, name: 'rx', group: ug, width: 1,
    color: C.sky, defaultMode: 'digital', defaultRadix: 'bin',
    valueAt: (t) => uartByte(t + 28000) });
  add({ id: 'uart_data', path: `${ug}.tx_data[7:0]`, name: 'tx_data[7:0]', group: ug, width: 8,
    color: C.orange, defaultMode: 'digital', defaultRadix: 'hex',
    valueAt: (t) => [0x48, 0x45, 0x4c, 0x4c, 0x4f][Math.floor(t / 56000) % 5] });
  add({ id: 'uart_busy', path: `${ug}.busy`, name: 'busy', group: ug, width: 1,
    color: C.rose, defaultMode: 'digital', defaultRadix: 'bin',
    valueAt: (t) => square(t, 56000, 0.72) });

  // --- VGA timing --------------------------------------------------------
  const vg = `${top}.u_vga`;
  add({ id: 'hcount', path: `${vg}.hcount[9:0]`, name: 'hcount[9:0]', group: vg, width: 10,
    color: C.cyan, defaultMode: 'analog', defaultRadix: 'dec',
    valueAt: (t) => Math.floor(cyc(t) / 8) % 800 });
  add({ id: 'vcount', path: `${vg}.vcount[9:0]`, name: 'vcount[9:0]', group: vg, width: 10,
    color: C.sky, defaultMode: 'analog', defaultRadix: 'dec',
    valueAt: (t) => Math.floor(cyc(t) / 6400) % 525 });
  add({ id: 'vga_hs', path: `${vg}.hsync`, name: 'hsync', group: vg, width: 1,
    color: C.teal, defaultMode: 'digital', defaultRadix: 'bin',
    valueAt: (t) => (Math.floor(cyc(t) / 8) % 800) >= 656 && (Math.floor(cyc(t) / 8) % 800) < 752 ? 0 : 1 });
  add({ id: 'vga_vs', path: `${vg}.vsync`, name: 'vsync', group: vg, width: 1,
    color: C.violet, defaultMode: 'digital', defaultRadix: 'bin',
    valueAt: (t) => { const v = Math.floor(cyc(t) / 6400) % 525; return v >= 490 && v < 492 ? 0 : 1; } });
  add({ id: 'vga_rgb', path: `${vg}.rgb[11:0]`, name: 'rgb[11:0]', group: vg, width: 12,
    color: C.green, defaultMode: 'digital', defaultRadix: 'hex',
    valueAt: (t) => [0xccc, 0xcc0, 0x0cc, 0x0c0, 0xc0c, 0xc00, 0x00c, 0x222][
      Math.floor((Math.floor(cyc(t) / 8) % 800) / 100) % 8] });

  // --- memory bus with X/Z ------------------------------------------------
  const mg = `${top}.u_mem`;
  add({ id: 'mem_addr', path: `${mg}.addr[15:0]`, name: 'addr[15:0]', group: mg, width: 16,
    color: C.cyan, defaultMode: 'analog', defaultRadix: 'hex',
    valueAt: (t) => (Math.floor(cyc(t) / 2048) * 4) & 0xffff });
  add({ id: 'mem_data', path: `${mg}.data[15:0]`, name: 'data[15:0]', group: mg, width: 16,
    color: C.orange, defaultMode: 'digital', defaultRadix: 'hex',
    valueAt: (t) => {
      const phase = Math.floor(cyc(t) / 16384) % 8;
      if (phase === 6) return 'z';
      if (phase === 7) return 'x';
      return (0xdead ^ (Math.floor(cyc(t) / 16384) * 0x111)) & 0xffff;
    } });
  add({ id: 'mem_we', path: `${mg}.we_n`, name: 'we_n', group: mg, width: 1,
    color: C.rose, defaultMode: 'digital', defaultRadix: 'bin',
    valueAt: (t) => square(t, 65536, 0.8) });

  // --- audio / sensors: true analog values --------------------------------
  const ag = `${top}.u_audio`;
  add({ id: 'aud_sample', path: `${ag}.sample[15:0]`, name: 'sample[15:0]', group: ag, width: 16,
    color: C.green, defaultMode: 'analog', defaultRadix: 'signed',
    valueAt: (t) => Math.round(24000 * Math.sin(t / 9000)) & 0xffff });
  add({ id: 'aud_bclk', path: `${ag}.bclk`, name: 'bclk', group: ag, width: 1,
    color: C.teal, defaultMode: 'digital', defaultRadix: 'bin',
    valueAt: (t) => square(t, 3000) });
  add({ id: 'temp', path: `${top}.u_sensor.temp[7:0]`, name: 'temp[7:0]', group: `${top}.u_sensor`, width: 8,
    color: C.rose, defaultMode: 'analog', defaultRadix: 'dec',
    valueAt: (t) => Math.round(25 + 3 * Math.sin(t / 400000)) });

  // --- per-example extras ---------------------------------------------------
  if (exampleId === 'seg7') {
    add({ id: 'digit', path: `${top}.digit[3:0]`, name: 'digit[3:0]', group: top, width: 4,
      color: C.amber, defaultMode: 'analog', defaultRadix: 'dec',
      valueAt: (_t, ctx) => ctx.sw & 0xf });
    add({ id: 'seg', path: `${top}.seg[6:0]`, name: 'seg[6:0]', group: top, width: 7,
      color: C.orange, defaultMode: 'digital', defaultRadix: 'hex',
      valueAt: (_t, ctx) => [0x40, 0x79, 0x24, 0x30, 0x19, 0x12, 0x02, 0x78, 0x00, 0x10, 0x08, 0x03, 0x46, 0x21, 0x06, 0x0e][ctx.sw & 0xf] });
  }
  if (exampleId === 'pong') {
    add({ id: 'ball_x', path: `${top}.u_pong.ball_x[9:0]`, name: 'ball_x[9:0]', group: `${top}.u_pong`, width: 10,
      color: C.amber, defaultMode: 'analog', defaultRadix: 'dec',
      valueAt: (t) => Math.round(320 + 300 * Math.sin(t / 120000)) });
    add({ id: 'ball_y', path: `${top}.u_pong.ball_y[9:0]`, name: 'ball_y[9:0]', group: `${top}.u_pong`, width: 10,
      color: C.violet, defaultMode: 'analog', defaultRadix: 'dec',
      valueAt: (t) => Math.round(240 + 210 * Math.sin(t / 83000 + 1.2)) });
  }
  if (exampleId === 'audio-tone') {
    add({ id: 'phase', path: `${top}.u_tone.phase[15:0]`, name: 'phase[15:0]', group: `${top}.u_tone`, width: 16,
      color: C.amber, defaultMode: 'analog', defaultRadix: 'dec',
      valueAt: (t) => Math.floor(t / 30) & 0xffff });
  }
  if (exampleId === 'camera-edge') {
    add({ id: 'pix', path: `${top}.u_cam.pixel[7:0]`, name: 'pixel[7:0]', group: `${top}.u_cam`, width: 8,
      color: C.green, defaultMode: 'analog', defaultRadix: 'dec',
      valueAt: (t) => Math.round(128 + 110 * Math.sin(t / 5000) * Math.cos(t / 17000)) });
    add({ id: 'edge', path: `${top}.u_cam.edge`, name: 'edge', group: `${top}.u_cam`, width: 1,
      color: C.rose, defaultMode: 'digital', defaultRadix: 'bin',
      valueAt: (t) => square(t, 34000, 0.08) });
  }
  return defs;
}

export function defaultSelection(exampleId: string): string[] {
  switch (exampleId) {
    case 'vga-bars': return ['clk', 'hcount', 'vga_hs', 'vcount', 'vga_rgb'];
    case 'seg7': return ['clk', 'digit', 'seg', 'sw'];
    case 'uart-echo': return ['clk', 'uart_rx', 'uart_data', 'uart_tx', 'uart_busy'];
    case 'pong': return ['clk', 'ball_x', 'ball_y', 'vga_hs'];
    case 'audio-tone': return ['aud_bclk', 'phase', 'aud_sample'];
    case 'camera-edge': return ['clk', 'pix', 'edge', 'hcount'];
    default: return ['clk', 'count', 'led', 'uart_tx', 'sw'];
  }
}

/* ------------------------------------------------------------------ */
/* Viewer                                                              */
/* ------------------------------------------------------------------ */

export interface RowState {
  id: string;
  mode: RenderMode;
  radix: Radix;
  color: string;
  height: number; // px
  autoRange: boolean;
  min: number;
  max: number;
}

export interface WaveViewerOpts {
  browserEl: HTMLElement;
  rowsEl: HTMLElement;
  canvas: HTMLCanvasElement;
  markerEl: HTMLElement;
  readoutEl: HTMLElement;
  getContext: () => WaveContext;
  getTimeNs: () => number;
  isRunning: () => boolean;
}

const RULER_H = 30;
const HEIGHTS = [58, 92, 124];

export class WaveformViewer {
  private catalog: WaveSignalDef[] = [];
  private byId = new Map<string, WaveSignalDef>();
  rows: RowState[] = [];
  private exampleId = '';
  private viewStart = 0;
  private viewSpan = 200_000; // 200 µs of scaled time
  follow = true;
  cursorA = 0;
  cursorB = 0;
  activeCursor: 'A' | 'B' = 'A';
  private search = '';
  private collapsed = new Set<string>();
  private lastDrawKey = '';
  private dataVersion = 0;
  external = false;
  private drag: { x: number; start: number; moved: boolean } | null = null;

  constructor(private opts: WaveViewerOpts) {
    this.wireCanvas();
  }

  /* ----- catalog / selection ----- */

  setExample(exampleId: string, topModule: string, board: BoardWaveInfo, urlIds?: string[] | null) {
    this.external = false;
    this.exampleId = exampleId;
    this.catalog = buildSignalCatalog(exampleId, topModule, board);
    this.byId = new Map(this.catalog.map((d) => [d.id, d]));
    const saved = urlIds?.length ? urlIds : this.loadSaved();
    const ids = (saved?.length ? saved : defaultSelection(exampleId))
      .filter((id) => this.byId.has(id));
    this.rows = ids.map((id) => this.freshRow(this.byId.get(id)!));
    this.follow = true;
    this.viewSpan = 200_000;
    const now = this.opts.getTimeNs();
    this.viewStart = Math.max(0, now - this.viewSpan);
    this.cursorA = this.viewStart + this.viewSpan * 0.35;
    this.cursorB = this.viewStart + this.viewSpan * 0.7;
    this.renderBrowser();
    this.renderRows();
    this.invalidate();
  }

  /**
   * Feed real simulator signals (VCD transitions) into the viewer.
   * First call for an example builds the catalog + default rows; later
   * calls update transitions in place, preserving the user's rows.
   */
  setExternalSignals(
    exampleId: string,
    signals: { path: string; name: string; group: string; width: number;
               transitions: WaveTransition[] }[],
  ) {
    const colors = [C.teal, C.amber, C.violet, C.sky, C.green, C.rose, C.orange, C.cyan];
    const defs: WaveSignalDef[] = signals.map((sig, i) => {
      const analog = sig.width >= 8 && /count|hcount|vcount|addr|data|phase|sample/i.test(sig.name);
      return {
        id: sig.path,
        path: sig.path,
        name: sig.name,
        group: sig.group,
        width: sig.width,
        color: colors[i % colors.length],
        defaultMode: analog ? 'analog' : 'digital',
        defaultRadix: analog ? 'dec' : sig.width > 1 ? 'hex' : 'bin',
        transitions: sig.transitions,
      };
    });
    const sameCatalog = this.external && this.exampleId === exampleId
      && defs.length === this.catalog.length
      && defs.every((d) => this.byId.has(d.id));
    this.external = true;
    this.exampleId = exampleId;
    if (sameCatalog) {
      for (const d of defs) this.byId.get(d.id)!.transitions = d.transitions;
      this.catalog = this.catalog.map((d) => this.byId.get(d.id)!);
    } else {
      this.catalog = defs;
      this.byId = new Map(defs.map((d) => [d.id, d]));
      const want = [/count/i, /^(ld|ledr|led)$/i, /uart_?tx|^tx$/i, /^sw$/i, /hcount/i, /^seg$/i, /^clk/i];
      const ids: string[] = [];
      for (const re of want) {
        const hit = defs.find((d) => re.test(d.name) && !ids.includes(d.id));
        if (hit) ids.push(hit.id);
        if (ids.length >= 5) break;
      }
      if (!ids.length) ids.push(...defs.slice(0, 4).map((d) => d.id));
      this.rows = ids.map((id) => this.freshRow(this.byId.get(id)!));
      this.follow = true;
      this.viewSpan = 2_000_000;
      const now = this.opts.getTimeNs();
      this.viewStart = Math.max(0, now - this.viewSpan);
      this.cursorA = this.viewStart + this.viewSpan * 0.35;
      this.cursorB = this.viewStart + this.viewSpan * 0.7;
      this.renderBrowser();
      this.renderRows();
    }
    this.dataVersion++;
    this.invalidate();
  }

  private freshRow(def: WaveSignalDef): RowState {
    return {
      id: def.id, mode: def.defaultMode, radix: def.defaultRadix,
      color: def.color, height: def.defaultMode === 'analog' ? 92 : 58,
      autoRange: true, min: 0, max: def.width >= 31 ? 1 : (1 << def.width) - 1,
    };
  }

  private storageKey() { return `vhdlcodes-wave-${this.exampleId}`; }
  private loadSaved(): string[] | null {
    try {
      const raw = localStorage.getItem(this.storageKey());
      return raw ? (JSON.parse(raw) as string[]) : null;
    } catch { return null; }
  }
  private persist() {
    try {
      localStorage.setItem(this.storageKey(), JSON.stringify(this.rows.map((r) => r.id)));
      const url = new URL(location.href);
      url.searchParams.set('wave', this.rows.map((r) => r.id).join(','));
      history.replaceState(null, '', url);
    } catch { /* private mode etc. */ }
  }

  has(id: string) { return this.rows.some((r) => r.id === id); }

  addSignal(id: string) {
    const def = this.byId.get(id);
    if (!def || this.has(id)) return;
    this.rows.push(this.freshRow(def));
    this.afterSelectionChange();
  }
  removeSignal(id: string) {
    this.rows = this.rows.filter((r) => r.id !== id);
    this.afterSelectionChange();
  }
  toggleSignal(id: string) { this.has(id) ? this.removeSignal(id) : this.addSignal(id); }
  addGroup(group: string) {
    for (const d of this.catalog) if (d.group === group && !this.has(d.id)) this.rows.push(this.freshRow(d));
    this.afterSelectionChange();
  }
  removeGroup(group: string) {
    const ids = new Set(this.catalog.filter((d) => d.group === group).map((d) => d.id));
    this.rows = this.rows.filter((r) => !ids.has(r.id));
    this.afterSelectionChange();
  }
  private afterSelectionChange() {
    this.persist();
    this.renderBrowser();
    this.renderRows();
    this.invalidate();
  }

  move(id: string, dir: -1 | 1) {
    const i = this.rows.findIndex((r) => r.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= this.rows.length) return;
    [this.rows[i], this.rows[j]] = [this.rows[j], this.rows[i]];
    this.afterSelectionChange();
  }
  reorder(fromId: string, toId: string) {
    const from = this.rows.findIndex((r) => r.id === fromId);
    const to = this.rows.findIndex((r) => r.id === toId);
    if (from < 0 || to < 0 || from === to) return;
    const [row] = this.rows.splice(from, 1);
    this.rows.splice(to, 0, row);
    this.afterSelectionChange();
  }
  setMode(id: string, mode: RenderMode) {
    const row = this.rows.find((r) => r.id === id);
    if (!row) return;
    row.mode = mode;
    if (mode === 'analog' && row.height < 92) row.height = 92;
    this.renderRows();
    this.invalidate();
  }
  setRadix(id: string, radix: Radix) {
    const row = this.rows.find((r) => r.id === id);
    if (!row) return;
    row.radix = radix;
    this.renderRows();
    this.invalidate();
  }

  /* ----- view / cursors ----- */

  zoom(factor: number, centerNs?: number) {
    const center = centerNs ?? this.viewStart + this.viewSpan / 2;
    const span = Math.min(50_000_000, Math.max(20, this.viewSpan * factor));
    const ratio = (center - this.viewStart) / this.viewSpan;
    this.viewSpan = span;
    this.viewStart = Math.max(0, center - span * ratio);
    this.invalidate();
  }
  fit() {
    const now = Math.max(this.opts.getTimeNs(), 200_000);
    this.viewStart = 0;
    this.viewSpan = now;
    this.follow = false;
    this.invalidate();
  }
  /** Show everything that happened, up to the last change (testbenches). */
  showActivity() {
    let last = 0;
    for (const d of this.catalog) last = Math.max(last, d.transitions?.[d.transitions.length - 1]?.timeNs ?? 0);
    if (!last) return;
    this.follow = false;
    this.viewStart = 0;
    this.viewSpan = Math.max(20, last * 1.05);
    this.cursorA = this.viewSpan * 0.35;
    this.cursorB = this.viewSpan * 0.7;
    this.renderRows();
    this.invalidate();
  }
  setFollow(on: boolean) {
    this.follow = on;
    this.invalidate();
  }
  setCursor(which: 'A' | 'B', tNs: number) {
    if (which === 'A') this.cursorA = Math.max(0, tNs);
    else this.cursorB = Math.max(0, tNs);
    this.renderRows();
    this.invalidate();
  }
  resetTime() {
    this.viewStart = 0;
    this.cursorA = this.viewSpan * 0.35;
    this.cursorB = this.viewSpan * 0.7;
    this.follow = true;
    this.invalidate();
  }
  private invalidate() { this.lastDrawKey = ''; }

  valueAt(id: string, tNs: number): LogicState {
    const def = this.byId.get(id);
    return def ? valueOf(def, tNs, this.opts.getContext()) : 'x';
  }
  formattedAt(id: string, tNs: number): string {
    const def = this.byId.get(id);
    const row = this.rows.find((r) => r.id === id);
    if (!def) return '—';
    return formatValue(this.valueAt(id, tNs), def.width, row?.radix ?? def.defaultRadix);
  }

  /** Analog range for a row over the current window (autoscale or manual). */
  analogRange(row: RowState): { min: number; max: number } {
    if (!row.autoRange) return { min: row.min, max: row.max };
    const def = this.byId.get(row.id)!;
    const ctx = this.opts.getContext();
    let min = Infinity, max = -Infinity;
    const N = 240;
    for (let i = 0; i <= N; i++) {
      const v = valueOf(def, this.viewStart + (this.viewSpan * i) / N, ctx);
      if (typeof v !== 'number') continue;
      const n = row.radix === 'signed' && def.width > 1 && v & (1 << (def.width - 1))
        ? v - (1 << def.width) : v;
      if (n < min) min = n;
      if (n > max) max = n;
    }
    if (!isFinite(min)) { min = 0; max = 1; }
    if (max - min < 1) { max = min + 1; }
    const pad = (max - min) * 0.06;
    return { min: min - pad, max: max + pad };
  }

  /* ----- signal browser DOM ----- */

  setSearch(q: string) {
    this.search = q.trim().toLowerCase();
    this.renderBrowser();
  }

  private renderBrowser() {
    const el = this.opts.browserEl;
    const groups = new Map<string, WaveSignalDef[]>();
    for (const d of this.catalog) {
      if (this.search && !d.path.toLowerCase().includes(this.search)) continue;
      if (!groups.has(d.group)) groups.set(d.group, []);
      groups.get(d.group)!.push(d);
    }
    if (!groups.size) {
      el.innerHTML = '<div class="wave-empty">No signals match the filter.</div>';
      return;
    }
    el.innerHTML = '';
    for (const [group, defs] of groups) {
      const wrap = document.createElement('div');
      wrap.className = 'wave-group';
      const head = document.createElement('div');
      head.className = 'wave-group-head';
      const collapseBtn = document.createElement('button');
      collapseBtn.type = 'button';
      collapseBtn.className = 'wave-mini';
      collapseBtn.textContent = this.collapsed.has(group) ? '▸' : '▾';
      collapseBtn.setAttribute('aria-label', `Collapse ${group}`);
      collapseBtn.addEventListener('click', () => {
        this.collapsed.has(group) ? this.collapsed.delete(group) : this.collapsed.add(group);
        this.renderBrowser();
      });
      const title = document.createElement('span');
      title.className = 'wave-group-name';
      title.textContent = group;
      title.title = group;
      const addAll = document.createElement('button');
      addAll.type = 'button'; addAll.className = 'wave-mini'; addAll.textContent = '+ all';
      addAll.title = `Add all signals in ${group}`;
      addAll.dataset.groupAdd = group;
      addAll.addEventListener('click', () => this.addGroup(group));
      const rmAll = document.createElement('button');
      rmAll.type = 'button'; rmAll.className = 'wave-mini'; rmAll.textContent = '− all';
      rmAll.title = `Remove all signals in ${group}`;
      rmAll.dataset.groupRemove = group;
      rmAll.addEventListener('click', () => this.removeGroup(group));
      head.append(collapseBtn, title, addAll, rmAll);
      wrap.appendChild(head);
      if (!this.collapsed.has(group)) {
        for (const def of defs) {
          const label = document.createElement('label');
          label.className = 'wave-sig' + (this.has(def.id) ? ' on' : '');
          label.title = def.path;
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.checked = this.has(def.id);
          cb.dataset.waveSignal = def.id;
          cb.setAttribute('aria-label', `Show ${def.path}`);
          cb.addEventListener('change', () => this.toggleSignal(def.id));
          const dot = document.createElement('i');
          dot.style.background = def.color;
          const name = document.createElement('span');
          name.textContent = def.name;
          const width = document.createElement('em');
          width.textContent = def.width > 1 ? `${def.width}b` : '1b';
          label.append(cb, dot, name, width);
          wrap.appendChild(label);
        }
      }
      el.appendChild(wrap);
    }
  }

  /* ----- row headers DOM ----- */

  private renderRows() {
    const el = this.opts.rowsEl;
    el.innerHTML = '';
    el.style.paddingTop = `${RULER_H}px`;
    if (!this.rows.length) {
      const empty = document.createElement('div');
      empty.className = 'wave-empty';
      empty.textContent = 'No signals — tick signals in the browser to add them.';
      el.appendChild(empty);
    }
    for (const row of this.rows) {
      const def = this.byId.get(row.id)!;
      const head = document.createElement('div');
      head.className = 'wave-rowhead';
      head.style.height = `${row.height}px`;
      head.dataset.waveRow = row.id;
      head.draggable = true;
      head.addEventListener('dragstart', (e) => {
        e.dataTransfer?.setData('text/plain', row.id);
      });
      head.addEventListener('dragover', (e) => e.preventDefault());
      head.addEventListener('drop', (e) => {
        e.preventDefault();
        const from = e.dataTransfer?.getData('text/plain');
        if (from) this.reorder(from, row.id);
      });

      const top = document.createElement('div');
      top.className = 'wave-rowhead-top';
      const grip = document.createElement('span');
      grip.className = 'wave-grip'; grip.textContent = '⠿'; grip.title = 'Drag to reorder';
      const name = document.createElement('span');
      name.className = 'wave-rowname';
      name.textContent = def.name;
      name.title = def.path;
      name.style.color = row.color;
      const val = document.createElement('span');
      val.className = 'wave-rowval';
      val.dataset.waveValue = row.id;
      val.textContent = this.formattedAt(row.id, this.cursorA);
      val.title = `Value at cursor A (${formatTime(this.cursorA)})`;
      const remove = document.createElement('button');
      remove.type = 'button'; remove.className = 'wave-mini'; remove.textContent = '✕';
      remove.title = `Remove ${def.path}`;
      remove.setAttribute('aria-label', `Remove ${def.name}`);
      remove.dataset.waveRemove = row.id;
      remove.addEventListener('click', () => this.removeSignal(row.id));
      top.append(grip, name, val, remove);

      const ctrls = document.createElement('div');
      ctrls.className = 'wave-rowctrls';
      const modeBtn = document.createElement('button');
      modeBtn.type = 'button';
      modeBtn.className = 'wave-mini' + (row.mode === 'analog' ? ' on' : '');
      modeBtn.textContent = row.mode === 'analog' ? 'analog' : 'digital';
      modeBtn.title = def.width > 1
        ? 'Toggle digital bus / analog-step rendering'
        : 'Single-bit signal (analog = step plot of 0/1)';
      modeBtn.dataset.waveMode = row.id;
      modeBtn.setAttribute('aria-pressed', String(row.mode === 'analog'));
      modeBtn.addEventListener('click', () =>
        this.setMode(row.id, row.mode === 'analog' ? 'digital' : 'analog'));

      const radix = document.createElement('select');
      radix.className = 'wave-radix';
      radix.dataset.waveRadix = row.id;
      radix.setAttribute('aria-label', `Radix for ${def.name}`);
      for (const r of ['bin', 'hex', 'dec', 'signed'] as Radix[]) {
        const o = document.createElement('option');
        o.value = r; o.textContent = r; o.selected = row.radix === r;
        radix.appendChild(o);
      }
      radix.addEventListener('change', () => this.setRadix(row.id, radix.value as Radix));

      const color = document.createElement('input');
      color.type = 'color';
      color.className = 'wave-color';
      color.value = row.color;
      color.title = 'Trace colour';
      color.setAttribute('aria-label', `Colour for ${def.name}`);
      color.addEventListener('input', () => {
        row.color = color.value;
        name.style.color = row.color;
        this.invalidate();
      });

      const heightBtn = document.createElement('button');
      heightBtn.type = 'button'; heightBtn.className = 'wave-mini'; heightBtn.textContent = '↕';
      heightBtn.title = 'Cycle row height';
      heightBtn.addEventListener('click', () => {
        const i = HEIGHTS.indexOf(row.height);
        row.height = HEIGHTS[(i + 1) % HEIGHTS.length];
        this.renderRows();
        this.invalidate();
      });
      const up = document.createElement('button');
      up.type = 'button'; up.className = 'wave-mini'; up.textContent = '↑';
      up.title = 'Move up'; up.dataset.waveUp = row.id;
      up.addEventListener('click', () => this.move(row.id, -1));
      const down = document.createElement('button');
      down.type = 'button'; down.className = 'wave-mini'; down.textContent = '↓';
      down.title = 'Move down'; down.dataset.waveDown = row.id;
      down.addEventListener('click', () => this.move(row.id, 1));
      ctrls.append(modeBtn, radix, color, heightBtn, up, down);

      head.append(top, ctrls);

      if (row.mode === 'analog') {
        const range = document.createElement('div');
        range.className = 'wave-range';
        const auto = document.createElement('button');
        auto.type = 'button';
        auto.className = 'wave-mini' + (row.autoRange ? ' on' : '');
        auto.textContent = 'auto';
        auto.title = 'Autoscale analog range';
        auto.dataset.waveAuto = row.id;
        auto.addEventListener('click', () => {
          row.autoRange = !row.autoRange;
          this.renderRows();
          this.invalidate();
        });
        const mkNum = (which: 'min' | 'max') => {
          const input = document.createElement('input');
          input.type = 'number';
          input.className = 'wave-range-num';
          input.value = String(row[which]);
          input.disabled = row.autoRange;
          input.setAttribute('aria-label', `Analog ${which} for ${def.name}`);
          input.dataset.waveRange = `${row.id}:${which}`;
          input.addEventListener('change', () => {
            const n = Number(input.value);
            if (isFinite(n)) { row[which] = n; this.invalidate(); }
          });
          return input;
        };
        const sep = document.createElement('span');
        sep.textContent = '…';
        range.append(auto, mkNum('min'), sep, mkNum('max'));
        head.appendChild(range);
      }
      el.appendChild(head);
    }
    this.renderMarkers();
    this.syncCanvasHeight();
  }

  private renderMarkers() {
    const el = this.opts.markerEl;
    const delta = this.cursorB - this.cursorA;
    this.opts.readoutEl.textContent =
      `A ${formatTime(this.cursorA)} · B ${formatTime(this.cursorB)} · Δ ${formatTime(delta)}`;
    if (!this.rows.length) { el.innerHTML = ''; return; }
    const rows = this.rows.map((row) => {
      const def = this.byId.get(row.id)!;
      return `<tr><td style="color:${row.color}">${def.name}</td>` +
        `<td>${this.formattedAt(row.id, this.cursorA)}</td>` +
        `<td>${this.formattedAt(row.id, this.cursorB)}</td></tr>`;
    }).join('');
    el.innerHTML =
      `<table class="wave-markers"><thead><tr><th>signal</th><th>@ A</th><th>@ B</th></tr></thead>` +
      `<tbody>${rows}</tbody></table>`;
  }

  private totalHeight() {
    return RULER_H + this.rows.reduce((s, r) => s + r.height, 0) + 8;
  }
  private syncCanvasHeight() {
    this.opts.canvas.style.height = `${this.totalHeight()}px`;
  }

  /* ----- canvas interaction ----- */

  private wireCanvas() {
    const canvas = this.opts.canvas;
    canvas.tabIndex = 0;
    canvas.setAttribute('aria-label',
      'Waveform traces. Click to place cursor, drag to pan, wheel to zoom, arrow keys move cursor A, shift plus arrows move cursor B.');
    const timeAt = (clientX: number) => {
      const rect = canvas.getBoundingClientRect();
      const ratio = (clientX - rect.left) / Math.max(1, rect.width);
      return this.viewStart + ratio * this.viewSpan;
    };
    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      this.drag = { x: e.clientX, start: this.viewStart, moved: false };
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!this.drag) return;
      const dx = e.clientX - this.drag.x;
      if (Math.abs(dx) > 4) this.drag.moved = true;
      if (this.drag.moved) {
        const rect = canvas.getBoundingClientRect();
        this.viewStart = Math.max(0, this.drag.start - (dx / rect.width) * this.viewSpan);
        this.follow = false;
        this.invalidate();
      }
    });
    canvas.addEventListener('pointerup', (e) => {
      if (this.drag && !this.drag.moved) {
        this.setCursor(this.activeCursor, timeAt(e.clientX));
      }
      this.drag = null;
    });
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoom(e.deltaY > 0 ? 1.25 : 0.8, timeAt(e.clientX));
    }, { passive: false });
    canvas.addEventListener('keydown', (e) => {
      const step = this.viewSpan / 100;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const d = (e.key === 'ArrowRight' ? step : -step);
        if (e.shiftKey) this.setCursor('B', this.cursorB + d);
        else this.setCursor('A', this.cursorA + d);
      } else if (e.key === '+' || e.key === '=') this.zoom(0.7);
      else if (e.key === '-') this.zoom(1.4);
      else if (e.key === 'f' || e.key === 'F') this.fit();
    });
    new ResizeObserver(() => this.invalidate()).observe(canvas);
  }

  /* ----- drawing ----- */

  /** Called from the bench tick; redraws only when something changed. */
  tick() {
    if (this.follow && this.opts.isRunning()) {
      const now = this.opts.getTimeNs();
      const start = Math.max(0, now - this.viewSpan);
      if (Math.abs(start - this.viewStart) > 1) {
        const shift = start - this.viewStart;
        this.viewStart = start;
        // Cursors ride the live window so values stay meaningful.
        this.cursorA += shift;
        this.cursorB += shift;
      }
    }
    const key = [
      this.viewStart | 0, this.viewSpan | 0, this.cursorA | 0, this.cursorB | 0,
      this.rows.map((r) => `${r.id}:${r.mode}:${r.radix}:${r.color}:${r.height}:${r.autoRange}:${r.min}:${r.max}`).join('|'),
      this.opts.canvas.clientWidth,
      this.opts.getContext().sw, this.opts.getContext().key, this.dataVersion,
    ].join(';');
    if (key === this.lastDrawKey) return;
    this.lastDrawKey = key;
    this.draw();
    // Refresh cursor values in row headers + marker table.
    this.opts.rowsEl.querySelectorAll<HTMLElement>('[data-wave-value]').forEach((el) => {
      el.textContent = this.formattedAt(el.dataset.waveValue!, this.cursorA);
    });
    this.renderMarkers();
  }

  private draw() {
    const canvas = this.opts.canvas;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.max(50, canvas.clientWidth);
    const H = this.totalHeight();
    if (canvas.width !== W * dpr || canvas.height !== H * dpr) {
      canvas.width = W * dpr;
      canvas.height = H * dpr;
    }
    const g = canvas.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#02060b';
    g.fillRect(0, 0, W, H);
    const t0 = this.viewStart;
    const t1 = this.viewStart + this.viewSpan;
    const x = (t: number) => ((t - t0) / this.viewSpan) * W;

    // Time ruler with nice ticks.
    const tickNs = niceStep(this.viewSpan / 8);
    g.font = '10.5px "IBM Plex Mono", monospace';
    g.textBaseline = 'middle';
    for (let t = Math.ceil(t0 / tickNs) * tickNs; t <= t1; t += tickNs) {
      const px = x(t);
      g.strokeStyle = 'rgba(120,200,220,.10)';
      g.beginPath(); g.moveTo(px, RULER_H); g.lineTo(px, H); g.stroke();
      g.strokeStyle = 'rgba(120,200,220,.35)';
      g.beginPath(); g.moveTo(px, RULER_H - 7); g.lineTo(px, RULER_H); g.stroke();
      g.fillStyle = '#7e97a1';
      g.fillText(formatTime(t), px + 4, RULER_H / 2);
    }
    g.strokeStyle = 'rgba(255,255,255,.14)';
    g.beginPath(); g.moveTo(0, RULER_H - 0.5); g.lineTo(W, RULER_H - 0.5); g.stroke();

    const ctx = this.opts.getContext();
    let y = RULER_H;
    for (const row of this.rows) {
      const def = this.byId.get(row.id)!;
      // Row separator + alternating tint
      g.fillStyle = 'rgba(255,255,255,.018)';
      if (this.rows.indexOf(row) % 2 === 0) g.fillRect(0, y, W, row.height);
      g.strokeStyle = 'rgba(255,255,255,.07)';
      g.beginPath(); g.moveTo(0, y + row.height - 0.5); g.lineTo(W, y + row.height - 0.5); g.stroke();
      if (row.mode === 'analog') this.drawAnalog(g, def, row, y, W, t0, ctx);
      else if (def.width === 1) this.drawDigitalBit(g, def, row, y, W, t0, ctx);
      else this.drawBus(g, def, row, y, W, t0, t1, ctx);
      y += row.height;
    }
    if (!this.rows.length) {
      g.fillStyle = '#5b7484';
      g.font = '13px "IBM Plex Mono", monospace';
      g.fillText('no signals selected — use the signal browser', 16, RULER_H + 26);
    }

    // Cursors A / B
    const drawCursor = (t: number, color: string, label: string) => {
      if (t < t0 || t > t1) return;
      const px = x(t);
      g.strokeStyle = color;
      g.lineWidth = 1.6;
      g.shadowColor = color;
      g.shadowBlur = 8;
      g.beginPath(); g.moveTo(px, 0); g.lineTo(px, H); g.stroke();
      g.shadowBlur = 0;
      g.fillStyle = color;
      g.beginPath();
      g.moveTo(px - 6, 0); g.lineTo(px + 6, 0); g.lineTo(px, 9); g.closePath(); g.fill();
      g.font = 'bold 10px "IBM Plex Mono", monospace';
      g.fillText(label, px + 8, 12);
      g.lineWidth = 1;
    };
    drawCursor(this.cursorA, '#2ee6c8', 'A');
    drawCursor(this.cursorB, '#ffb02e', 'B');
  }

  private drawDigitalBit(
    g: CanvasRenderingContext2D, def: WaveSignalDef, row: RowState,
    y: number, W: number, t0: number, ctx: WaveContext,
  ) {
    const hi = y + 9;
    const lo = y + row.height - 11;
    g.strokeStyle = row.color;
    g.lineWidth = 2;
    g.shadowColor = row.color;
    g.shadowBlur = 6;
    g.beginPath();
    let prevY: number | null = null;
    for (let px = 0; px <= W; px += 2) {
      const t = t0 + (px / W) * this.viewSpan;
      const v = valueOf(def, t, ctx);
      const yy = v === 1 ? hi : v === 0 ? lo : (hi + lo) / 2;
      if (prevY === null) g.moveTo(px, yy);
      else {
        if (yy !== prevY) { g.lineTo(px, prevY); g.lineTo(px, yy); }
        else g.lineTo(px, yy);
      }
      prevY = yy;
    }
    g.stroke();
    g.shadowBlur = 0;
    g.lineWidth = 1;
  }

  private drawBus(
    g: CanvasRenderingContext2D, def: WaveSignalDef, row: RowState,
    y: number, W: number, t0: number, t1: number, ctx: WaveContext,
  ) {
    const top = y + 8;
    const bot = y + row.height - 10;
    const mid = (top + bot) / 2;
    const transitions = materializeTransitions(def, t0, t1, ctx);
    g.font = '11px "IBM Plex Mono", monospace';
    for (let i = 0; i < transitions.length; i++) {
      const segStart = Math.max(t0, transitions[i].timeNs);
      const segEnd = i + 1 < transitions.length ? transitions[i + 1].timeNs : t1;
      const x0 = ((segStart - t0) / this.viewSpan) * W;
      const x1 = ((segEnd - t0) / this.viewSpan) * W;
      if (x1 < 0 || x0 > W) continue;
      const v = transitions[i].value;
      const cross = Math.min(7, Math.max(0, (x1 - x0) / 2));
      if (v === 'x') {
        g.fillStyle = 'rgba(255,80,80,.20)';
        g.fillRect(x0, top, x1 - x0, bot - top);
        g.strokeStyle = '#ff6b6b';
      } else if (v === 'z') {
        g.strokeStyle = '#8aa5b4';
        g.setLineDash([5, 4]);
        g.beginPath(); g.moveTo(x0, mid); g.lineTo(x1, mid); g.stroke();
        g.setLineDash([]);
        if (x1 - x0 > 30) {
          g.fillStyle = '#8aa5b4';
          g.fillText('z', x0 + (x1 - x0) / 2 - 3, mid);
        }
        continue;
      } else {
        g.strokeStyle = row.color;
      }
      g.lineWidth = 1.8;
      g.shadowColor = row.color;
      g.shadowBlur = 5;
      g.beginPath();
      // Bus outline with X-crossing at transitions (Surfer/GTKWave style)
      g.moveTo(x0, mid);
      g.lineTo(x0 + cross, top);
      g.lineTo(Math.max(x0 + cross, x1 - cross), top);
      g.lineTo(x1, mid);
      g.lineTo(Math.max(x0 + cross, x1 - cross), bot);
      g.lineTo(x0 + cross, bot);
      g.closePath();
      g.stroke();
      g.shadowBlur = 0;
      g.lineWidth = 1;
      const label = formatValue(v, def.width, row.radix);
      const tw = g.measureText(label).width;
      if (x1 - x0 > tw + 14) {
        g.fillStyle = v === 'x' ? '#ff9a9a' : '#e8f1f4';
        g.fillText(label, x0 + (x1 - x0 - tw) / 2, mid);
      }
    }
  }

  private drawAnalog(
    g: CanvasRenderingContext2D, def: WaveSignalDef, row: RowState,
    y: number, W: number, t0: number, ctx: WaveContext,
  ) {
    const top = y + 7;
    const bot = y + row.height - 9;
    const { min, max } = this.analogRange(row);
    const yOf = (n: number) => bot - ((n - min) / (max - min)) * (bot - top);
    const num = (v: LogicState): number | null => {
      if (typeof v !== 'number') return null;
      return row.radix === 'signed' && def.width > 1 && v & (1 << (def.width - 1))
        ? v - (1 << def.width) : v;
    };
    // Value gridlines + axis labels (min / mid / max)
    g.font = '10px "IBM Plex Mono", monospace';
    for (const frac of [0, 0.5, 1]) {
      const val = min + frac * (max - min);
      const yy = yOf(val);
      g.strokeStyle = 'rgba(120,200,220,.13)';
      g.beginPath(); g.moveTo(0, yy); g.lineTo(W, yy); g.stroke();
      g.fillStyle = 'rgba(2,6,11,.72)';
      const label = formatAxis(val);
      g.fillRect(3, yy - 13, g.measureText(label).width + 6, 13);
      g.fillStyle = '#9fc3d2';
      g.fillText(label, 6, yy - 6);
    }
    // Stepped (hold) trace with filled area — counters ramp as stairs.
    const stepPx = 3;
    const points: { x: number; y: number }[] = [];
    for (let px = 0; px <= W; px += stepPx) {
      const t = t0 + (px / W) * this.viewSpan;
      const n = num(valueOf(def, t, ctx));
      if (n === null) continue;
      points.push({ x: px, y: yOf(Math.max(min, Math.min(max, n))) });
    }
    if (points.length < 2) return;
    const tracePath = () => {
      g.beginPath();
      g.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length; i++) {
        g.lineTo(points[i].x, points[i - 1].y); // hold
        g.lineTo(points[i].x, points[i].y);     // step
      }
    };
    tracePath();
    g.lineTo(W, bot);
    g.lineTo(0, bot);
    g.closePath();
    const grad = g.createLinearGradient(0, top, 0, bot);
    grad.addColorStop(0, hexA(row.color, 0.38));
    grad.addColorStop(1, hexA(row.color, 0.03));
    g.fillStyle = grad;
    g.fill();
    tracePath();
    g.strokeStyle = row.color;
    g.lineWidth = 2.2;
    g.shadowColor = row.color;
    g.shadowBlur = 7;
    g.stroke();
    g.shadowBlur = 0;
    g.lineWidth = 1;
  }

  /** Test/debug state — same values the UI renders. */
  state() {
    return {
      example: this.exampleId,
      signals: this.catalog.map((d) => d.path),
      selected: this.rows.map((r) => r.id),
      rows: this.rows.map((r) => ({ ...r })),
      viewStart: this.viewStart,
      viewSpan: this.viewSpan,
      follow: this.follow,
      cursorA: this.cursorA,
      cursorB: this.cursorB,
      delta: this.cursorB - this.cursorA,
      valueA: Object.fromEntries(this.rows.map((r) => [r.id, this.formattedAt(r.id, this.cursorA)])),
      analogRange: Object.fromEntries(
        this.rows.filter((r) => r.mode === 'analog').map((r) => [r.id, this.analogRange(r)])),
    };
  }
}

function niceStep(raw: number): number {
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  for (const m of [1, 2, 5, 10]) if (raw <= m * pow) return m * pow;
  return 10 * pow;
}
function formatAxis(v: number): string {
  const a = Math.abs(v);
  if (a >= 1_000_000) return `${trim(v / 1_000_000)}M`;
  if (a >= 10_000) return `${trim(v / 1000)}k`;
  return String(Math.round(v));
}
function hexA(hex: string, alpha: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}
