/**
 * Waveform viewer for the HDL Lab.
 *
 * A signal is a hierarchical path, a width and an exact record of its
 * changes (trace.ts). Everything drawn comes from the simulator. Where a
 * signal changes faster than the screen can show, it is drawn as a solid
 * band, never as a sampled and therefore false wave.
 */
import { indexAt, X, Z, type Trace } from './trace.js';

export type LogicState = number | 'x' | 'z';
export type RenderMode = 'digital' | 'analog';
export type Radix = 'bin' | 'hex' | 'dec' | 'signed';

/** One signal in the hierarchy, as the simulator reports it. */
export interface WaveSignalDef {
  id: string;
  /** Full hierarchical path, e.g. top.u_counter.count */
  path: string;
  name: string;
  group: string;
  width: number;
  color: string;
  defaultMode: RenderMode;
  defaultRadix: Radix;
  trace: Trace;
}

const state = (v: number): LogicState => (v === X ? 'x' : v === Z ? 'z' : v);

/** Value of a signal at time t, or undefined before the record begins. */
export function valueOf(def: { trace: Trace }, tNs: number): LogicState | undefined {
  const i = indexAt(def.trace, tNs);
  return i < 0 ? undefined : state(def.trace.v[i]);
}

export function formatValue(v: LogicState | undefined, width: number, radix: Radix): string {
  if (v === undefined) return '–';
  if (v === 'x') return 'x';
  if (v === 'z') return 'z';
  switch (radix) {
    case 'bin':
      return width > 1 ? `0b${v.toString(2).padStart(width, '0')}` : String(v);
    case 'hex': {
      const digits = v.toString(16).toUpperCase().padStart(Math.ceil(width / 4), '0');
      // Beyond 53 bits only the leading digits are known.
      return v > Number.MAX_SAFE_INTEGER ? `0x${digits.slice(0, 12)}…` : `0x${digits}`;
    }
    case 'signed':
      return String(signed(v, width, radix));
    default:
      return String(v);
  }
}

/** Time to the nanosecond, for measurements. */
export function formatExact(ns: number): string {
  const n = Math.round(ns), a = Math.abs(n);
  const f = (v: number, d: number) => v.toFixed(d).replace(/\.?0+$/, '');
  return a < 1000 ? `${n} ns` : a < 1_000_000 ? `${f(n / 1000, 3)} µs` : `${f(n / 1_000_000, 6)} ms`;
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

const COLORS = ['#2de0c4', '#ffc24d', '#a896ff', '#63b7ff', '#7ddc8c', '#ff8f9f', '#ff9e57', '#8fd3ff'];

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
  getTimeNs: () => number;
  isRunning: () => boolean;
}

const RULER_H = 30;
const HEIGHTS = [56, 88, 140];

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
  private wanted: string[] | null = null;
  private drag: { x: number; start: number; moved: boolean } | null = null;

  constructor(private opts: WaveViewerOpts) {
    this.wireCanvas();
  }

  /* ----- catalog / selection ----- */

  /** A different design, or none built yet: nothing to show. */
  clear(exampleId: string, wanted?: string[] | null) {
    this.exampleId = exampleId;
    this.wanted = wanted?.length ? wanted : null;
    this.catalog = [];
    this.byId = new Map();
    this.rows = [];
    this.follow = true;
    this.viewSpan = 200_000;
    this.viewStart = 0;
    this.cursorA = this.viewSpan * 0.35;
    this.cursorB = this.viewSpan * 0.7;
    this.renderBrowser();
    this.renderRows();
    this.invalidate();
  }

  /**
   * Signals from the simulator. The first call for a design chooses the
   * rows; later calls refresh the records and keep the visitor's rows.
   */
  setSignals(signals: { path: string; name: string; group: string; width: number; trace: Trace }[]) {
    const defs: WaveSignalDef[] = signals.map((sig, i) => {
      const analog = sig.width >= 8 && /count|addr|data|phase|sample/i.test(sig.name);
      return {
        id: sig.path, path: sig.path, name: sig.name, group: sig.group, width: sig.width,
        color: COLORS[i % COLORS.length],
        defaultMode: analog ? 'analog' : 'digital',
        defaultRadix: analog ? 'dec' : sig.width > 1 ? 'hex' : 'bin',
        trace: sig.trace,
      };
    });
    const same = defs.length === this.catalog.length && defs.every((d) => this.byId.has(d.id));
    if (same) {
      for (const d of defs) this.byId.get(d.id)!.trace = d.trace;
    } else {
      const kept = this.rows.map((r) => r.id);
      this.catalog = defs;
      this.byId = new Map(defs.map((d) => [d.id, d]));
      let ids = (kept.length ? kept : this.wanted ?? this.loadSaved() ?? []).filter((id) => this.byId.has(id));
      if (!ids.length) {
        const want = [/^cl(oc)?k/i, /hcount/i, /count/i, /sample/i, /^(ld|ledr|leds?)$/i, /uart_?rx|^rx$/i, /uart_?tx|^tx$/i, /^seg$/i, /vga_hs/i, /^sw$/i];
        for (const re of want) {
          const hit = defs.find((d) => re.test(d.name) && !ids.includes(d.id));
          if (hit && ids.length < 5) ids.push(hit.id);
        }
        if (!ids.length) ids = defs.slice(0, 4).map((d) => d.id);
      }
      this.rows = ids.map((id) => this.freshRow(this.byId.get(id)!));
      if (!kept.length) {
        this.follow = true;
        this.viewSpan = this.rows.some((r) => /sample/i.test(this.byId.get(r.id)!.name)) ? 5_000_000 : 1_000_000;
        this.viewStart = Math.max(0, this.opts.getTimeNs() - this.viewSpan);
        this.cursorA = this.viewStart + this.viewSpan * 0.35;
        this.cursorB = this.viewStart + this.viewSpan * 0.7;
      }
      this.renderBrowser();
      this.renderRows();
    }
    this.dataVersion++;
    this.invalidate();
  }

  private freshRow(def: WaveSignalDef): RowState {
    return {
      id: def.id, mode: def.defaultMode, radix: def.defaultRadix,
      color: def.color, height: def.defaultMode === 'analog' ? 88 : 56,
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
    if (mode === 'analog' && row.height < 88) row.height = 88;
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
    for (const d of this.catalog) last = Math.max(last, d.trace.n ? d.trace.t[d.trace.n - 1] : 0);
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
    if (which === 'A') this.cursorA = Math.max(0, Math.round(tNs));
    else this.cursorB = Math.max(0, Math.round(tNs));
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

  valueAt(id: string, tNs: number): LogicState | undefined {
    const def = this.byId.get(id);
    return def && tNs <= this.opts.getTimeNs() ? valueOf(def, tNs) : undefined;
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
    const def = this.byId.get(row.id)!, tr = def.trace;
    let min = Infinity, max = -Infinity;
    for (let i = Math.max(0, indexAt(tr, this.viewStart)); i < tr.n && tr.t[i] <= this.viewStart + this.viewSpan; i++) {
      if (tr.v[i] < 0) continue;
      const n = signed(tr.v[i], def.width, row.radix);
      if (n < min) min = n;
      if (n > max) max = n;
    }
    if (!isFinite(min)) { min = 0; max = 1; }
    if (max - min < 1) { max = min + 1; }
    return { min, max };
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
      el.innerHTML = `<div class="wave-empty">${this.catalog.length ? 'No signal has that name.' : 'Signals appear here after a build.'}</div>`;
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
      addAll.type = 'button'; addAll.className = 'wave-mini'; addAll.textContent = 'All';
      addAll.title = `Add all signals in ${group}`;
      addAll.dataset.groupAdd = group;
      addAll.addEventListener('click', () => this.addGroup(group));
      const rmAll = document.createElement('button');
      rmAll.type = 'button'; rmAll.className = 'wave-mini'; rmAll.textContent = 'None';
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
      empty.textContent = this.catalog.length ? 'Tick a signal in the list to show it.' : 'Nothing recorded yet.';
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
      remove.type = 'button'; remove.className = 'wave-mini'; remove.textContent = '×';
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
      modeBtn.textContent = 'Graph';
      modeBtn.title = def.width > 1
        ? 'Draw the value as a graph instead of a bus'
        : 'Draw this signal as a graph';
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
    const hz = delta ? 1e9 / Math.abs(delta) : 0;
    this.opts.readoutEl.textContent = !this.rows.length ? '' :
      `A ${formatExact(this.cursorA)}   B ${formatExact(this.cursorB)}   between them ${formatExact(Math.abs(delta))}${hz ? ` (${formatHz(hz)})` : ''}`;
    if (!this.rows.length) { el.innerHTML = ''; return; }
    const rows = this.rows.map((row) => {
      const def = this.byId.get(row.id)!;
      return `<tr><td style="color:${row.color}">${def.name}</td>` +
        `<td>${this.formattedAt(row.id, this.cursorA)}</td>` +
        `<td>${this.formattedAt(row.id, this.cursorB)}</td></tr>`;
    }).join('');
    el.innerHTML =
      `<table class="wave-markers"><thead><tr><th>Signal</th><th>At A</th><th>At B</th></tr></thead>` +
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
        this.setCursor(this.activeCursor, this.snap(timeAt(e.clientX), e.clientY - canvas.getBoundingClientRect().top));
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

  /** The nearest change on the row under the pointer, if it is close by. */
  private snap(t: number, y: number): number {
    let top = RULER_H;
    for (const row of this.rows) {
      if (y >= top && y < top + row.height) {
        const tr = this.byId.get(row.id)!.trace, i = Math.max(0, indexAt(tr, t));
        const near = [tr.t[i], tr.t[i + 1] ?? Infinity].filter((v, k) => i + k < tr.n && Math.abs(v - t) < (this.viewSpan / this.opts.canvas.clientWidth) * 9);
        return near.length ? near.reduce((a, b) => (Math.abs(b - t) < Math.abs(a - t) ? b : a)) : t;
      }
      top += row.height;
    }
    return t;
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
      this.dataVersion,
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
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const W = Math.max(50, canvas.clientWidth);
    const H = Math.max(this.totalHeight(), canvas.clientHeight);
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
    }
    const g = canvas.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#0e1215';
    g.fillRect(0, 0, W, H);
    g.lineJoin = 'round';
    if (!this.rows.length) {
      g.fillStyle = '#84929a';
      g.font = '14px "IBM Plex Sans Variable", sans-serif';
      g.textBaseline = 'middle';
      g.textAlign = 'center';
      g.fillText(this.catalog.length ? 'Choose signals from the list.' : 'Build the design to record its signals.', W / 2, H / 2);
      g.textAlign = 'left';
      return;
    }
    const t0 = this.viewStart;
    const t1 = t0 + this.viewSpan;
    const x = (t: number) => ((t - t0) / this.viewSpan) * W;

    const tickNs = niceStep(this.viewSpan / Math.max(2, W / 130));
    g.font = '12px "IBM Plex Mono", monospace';
    g.textBaseline = 'middle';
    for (let t = Math.ceil(t0 / tickNs) * tickNs; t <= t1; t += tickNs) {
      const px = Math.round(x(t)) + 0.5;
      g.strokeStyle = 'rgba(255,255,255,.06)';
      g.beginPath(); g.moveTo(px, RULER_H); g.lineTo(px, H); g.stroke();
      g.strokeStyle = 'rgba(255,255,255,.25)';
      g.beginPath(); g.moveTo(px, RULER_H - 6); g.lineTo(px, RULER_H); g.stroke();
      g.fillStyle = '#84929a';
      g.fillText(formatTime(t), px + 5, RULER_H / 2);
    }
    let y = RULER_H;
    const now = Math.min(t1, this.opts.getTimeNs());
    for (const row of this.rows) {
      const def = this.byId.get(row.id)!;
      g.strokeStyle = 'rgba(255,255,255,.08)';
      g.beginPath(); g.moveTo(0, y - 0.5); g.lineTo(W, y - 0.5); g.stroke();
      if (row.mode === 'analog') this.drawAnalog(g, def, row, y, W, now);
      else if (def.width === 1) this.drawBit(g, def, row, y, W, now);
      else this.drawBus(g, def, row, y, W, now);
      y += row.height;
    }
    g.strokeStyle = 'rgba(255,255,255,.08)';
    g.beginPath(); g.moveTo(0, y - 0.5); g.lineTo(W, y - 0.5); g.stroke();

    const cursor = (t: number, color: string, label: string) => {
      if (t < t0 || t > t1) return;
      const px = Math.round(x(t)) + 0.5;
      g.strokeStyle = color;
      g.lineWidth = 1;
      g.beginPath(); g.moveTo(px, 0); g.lineTo(px, y); g.stroke();
      g.fillStyle = color;
      g.beginPath(); g.roundRect(px - 9, 5, 18, 18, 4); g.fill();
      g.fillStyle = '#0e1215';
      g.font = '500 12px "IBM Plex Mono", monospace';
      g.textAlign = 'center';
      g.fillText(label, px, 14.5);
      g.textAlign = 'left';
    };
    cursor(this.cursorA, '#2de0c4', 'A');
    cursor(this.cursorB, '#ffc24d', 'B');
  }

  /**
   * Walk the visible part of a record. Changes closer together than `minPx`
   * are handed over as one dense stretch.
   */
  private walk(
    tr: Trace, W: number, now: number, minPx: number,
    segment: (x0: number, x1: number, v: number, i: number) => void,
    dense: (x0: number, x1: number, from: number, to: number) => void,
  ) {
    const x = (t: number) => ((t - this.viewStart) / this.viewSpan) * W;
    let i = Math.max(0, indexAt(tr, this.viewStart));
    while (i < tr.n && tr.t[i] < now) {
      const x0 = Math.max(0, x(tr.t[i]));
      const x1 = x(i + 1 < tr.n ? Math.min(now, tr.t[i + 1]) : now);
      if (x1 - x0 >= minPx || i + 1 >= tr.n) { segment(x0, x1, tr.v[i], i); i++; continue; }
      let j = i + 1;
      while (j + 1 < tr.n && tr.t[j] < now && x(tr.t[j + 1]) - x(tr.t[j]) < minPx) j++;
      const end = x(Math.min(now, tr.t[j]));
      // A single short pulse is still worth drawing as itself.
      if (j - i < 3) { segment(x0, x1, tr.v[i], i); i++; continue; }
      dense(x0, end, i, j);
      i = j;
    }
  }

  private drawBit(g: CanvasRenderingContext2D, def: WaveSignalDef, row: RowState, y: number, W: number, now: number) {
    const hi = y + 14, lo = y + row.height - 14, mid = (hi + lo) / 2;
    const level = (v: number) => (v === X || v === Z ? mid : v ? hi : lo);
    g.lineWidth = 1.5;
    let last: number | null = null;
    this.walk(def.trace, W, now, 1.5, (x0, x1, v) => {
      g.strokeStyle = v === X ? '#e5604a' : v === Z ? '#84929a' : row.color;
      if (v === X) { g.fillStyle = 'rgba(229,96,74,.2)'; g.fillRect(x0, hi, x1 - x0, lo - hi); }
      g.beginPath();
      if (last !== null && last !== level(v)) { g.moveTo(x0, last); g.lineTo(x0, level(v)); } else g.moveTo(x0, level(v));
      g.lineTo(x1, level(v));
      g.stroke();
      last = level(v);
    }, (x0, x1) => {
      g.fillStyle = hexA(row.color, 0.34);
      g.fillRect(x0, hi, Math.max(1, x1 - x0), lo - hi);
      last = null;
    });
    g.lineWidth = 1;
  }

  private drawBus(g: CanvasRenderingContext2D, def: WaveSignalDef, row: RowState, y: number, W: number, now: number) {
    const top = y + 13, bot = y + row.height - 13, mid = (top + bot) / 2;
    g.font = '13px "IBM Plex Mono", monospace';
    this.walk(def.trace, W, now, 4, (x0, x1, v) => {
      const c = Math.min(5, (x1 - x0) / 2);
      g.lineWidth = 1.5;
      if (v === Z) {
        g.strokeStyle = '#84929a';
        g.beginPath(); g.moveTo(x0, mid); g.lineTo(x1, mid); g.stroke();
      } else {
        g.beginPath();
        g.moveTo(x0, mid); g.lineTo(x0 + c, top); g.lineTo(x1 - c, top); g.lineTo(x1, mid); g.lineTo(x1 - c, bot); g.lineTo(x0 + c, bot);
        g.closePath();
        if (v === X) { g.fillStyle = 'rgba(229,96,74,.2)'; g.fill(); }
        g.strokeStyle = v === X ? '#e5604a' : row.color;
        g.stroke();
      }
      const label = formatValue(state(v), def.width, row.radix);
      const tw = g.measureText(label).width;
      if (x1 - x0 > tw + 14) {
        g.fillStyle = v === X ? '#ff9a8a' : '#f3f6f7';
        g.fillText(label, x0 + (x1 - x0 - tw) / 2, mid + 0.5);
      }
    }, (x0, x1) => {
      g.fillStyle = hexA(row.color, 0.34);
      g.fillRect(x0, top, Math.max(1, x1 - x0), bot - top);
    });
    g.lineWidth = 1;
  }

  private drawAnalog(g: CanvasRenderingContext2D, def: WaveSignalDef, row: RowState, y: number, W: number, now: number) {
    const top = y + 14, bot = y + row.height - 14;
    const { min, max } = this.analogRange(row);
    const yOf = (n: number) => bot - ((Math.max(min, Math.min(max, n)) - min) / (max - min)) * (bot - top);
    const at = (v: number) => (v < 0 ? null : yOf(signed(v, def.width, row.radix)));
    g.strokeStyle = 'rgba(255,255,255,.06)';
    for (const f of [0, 1]) { const yy = Math.round(yOf(min + f * (max - min))) + 0.5; g.beginPath(); g.moveTo(0, yy); g.lineTo(W, yy); g.stroke(); }

    // One continuous staircase. Dense stretches show the full range of each column.
    const steps = new Path2D(), fill = new Path2D();
    let last: number | null = null;
    this.walk(def.trace, W, now, 1, (x0, x1, v) => {
      const yy = at(v);
      if (yy !== null) {
        if (last === null) steps.moveTo(x0, yy); else steps.lineTo(x0, yy);
        steps.lineTo(x1, yy);
        fill.rect(x0, yy, x1 - x0, bot - yy);
      }
      last = yy;
    }, (_x0, _x1, from, to) => {
      const tr = def.trace;
      let col = -1, lo = 0, hi = 0;
      const flush = () => {
        if (col < 0) return;
        if (last === null) steps.moveTo(col, hi); else steps.lineTo(col, hi);
        steps.lineTo(col, lo); steps.lineTo(col, last = at(tr.v[Math.min(to, k)]) ?? lo);
        fill.rect(col, Math.min(lo, hi), 1, bot - Math.min(lo, hi));
      };
      let k = from;
      for (; k <= to; k++) {
        const yy = at(tr.v[k]);
        if (yy === null) continue;
        const c = Math.floor(Math.max(0, ((tr.t[k] - this.viewStart) / this.viewSpan) * W));
        if (c !== col) { flush(); col = c; lo = hi = yy; } else { lo = Math.max(lo, yy); hi = Math.min(hi, yy); }
      }
      flush();
    });
    g.fillStyle = hexA(row.color, 0.1);
    g.fill(fill);
    g.strokeStyle = row.color;
    g.lineWidth = 1.5;
    g.stroke(steps);
    g.lineWidth = 1;
    g.font = '12px "IBM Plex Mono", monospace';
    for (const f of [0, 1]) {
      const v = min + f * (max - min), label = formatAxis(v), yy = yOf(v) + (f ? 8 : -8);
      g.fillStyle = 'rgba(14,18,21,.8)';
      g.fillRect(4, yy - 8, g.measureText(label).width + 8, 16);
      g.fillStyle = '#a3b0b6';
      g.fillText(label, 8, yy);
    }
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

function formatHz(hz: number): string {
  return hz >= 1e6 ? `${trim(hz / 1e6)} MHz` : hz >= 1e3 ? `${trim(hz / 1e3)} kHz` : `${trim(hz)} Hz`;
}
function signed(v: number, width: number, radix: Radix): number {
  return radix === 'signed' && width > 1 && v >= 2 ** (width - 1) ? v - 2 ** width : v;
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
