/** Saved bench projects (this browser only) and the check every opened project passes. */
import { BOARDS, boardPins, type BoardKind } from './controller.js';
import type { UiComp } from './examples.js';

export interface Bench {
  v: 1; name: string; board: BoardKind; mode: 'breadboard' | 'grid';
  supplyV: number; supplyLimit: number; code: string; comps: UiComp[];
  /** The example it grew from, for its notes and panels. */
  from?: string;
}
export interface Saved { id: string; at: number; bench: Bench }
interface Shelf { current: string | null; items: Saved[] }

const KEY = 'vhdlcodes.benches.v1', MAX_PARTS = 400, MAX_CODE = 200_000;
/** How many pins each kind of part may have. */
export type PinCounts = Map<string, Set<number>>;
export function pinCounts(known: { type: string; pins: string[] }[]): PinCounts {
  const m: PinCounts = new Map(); for (const c of known) m.set(c.type, (m.get(c.type) ?? new Set()).add(c.pins.length)); return m;
}

const obj = (v: unknown): Record<string, unknown> | null => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const num = (v: unknown, lo: number, hi: number, or: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : or);
/** Links come from strangers, so no text in one may carry markup. */
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[<>"`\u0000-\u001f]/g, '').trim().slice(0, max) : '');

export function readBench(raw: unknown, counts: PinCounts): Bench | null {
  const o = obj(raw); if (!o || !Array.isArray(o.comps) || o.comps.length > MAX_PARTS || typeof o.code !== 'string' || o.code.length > MAX_CODE) return null;
  if (typeof o.board !== 'string' || !Object.hasOwn(BOARDS, o.board)) return null;
  const board = o.board as BoardKind, real = new Set(['gnd', 'rail', ...Object.values(BOARDS).flatMap((b) => boardPins(b)).map((p) => `pin:${p}`)]), ids = new Set<string>(), comps: UiComp[] = [];
  for (const r of o.comps) {
    const c = obj(r); if (!c || typeof c.type !== 'string' || !Array.isArray(c.pins) || !counts.get(c.type)?.has(c.pins.length)) return null;
    if (!c.pins.every((p) => typeof p === 'string' && (real.has(p) || /^[\w.-]{1,60}$/.test(p)))) return null;
    let id = typeof c.id === 'string' && /^[\w-]{1,40}$/.test(c.id) ? c.id : '';
    for (let k = comps.length; !id || ids.has(id); k++) id = `part-${k}`;
    ids.add(id);
    const passive = ['resistor', 'capacitor', 'inductor', 'pot', 'wire'].includes(c.type), params: NonNullable<UiComp['params']> = {};
    for (const [k, v] of Object.entries(obj(c.params) ?? {}).slice(0, 40)) {
      if (!/^[a-zA-Z]\w{0,30}$/.test(k)) continue;
      if (typeof v === 'boolean') params[k] = v; else if (typeof v === 'number' && Number.isFinite(v)) params[k] = num(v, -1e12, 1e12, 0); else if (typeof v === 'string') params[k] = text(v, 60);
    }
    const part: UiComp = { id, type: c.type as UiComp['type'], x: num(c.x, -100, 200, 0), y: num(c.y, -100, 200, 0), value: num(c.value, passive ? 1e-15 : -1e12, 1e12, passive ? 1 : 0), label: text(c.label, 60) || c.type, pins: [...c.pins] as string[], params };
    if (typeof c.x2 === 'number') part.x2 = num(c.x2, -100, 200, 0); if (typeof c.y2 === 'number') part.y2 = num(c.y2, -100, 200, 0);
    if (typeof c.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(c.color)) part.color = c.color;
    if (Array.isArray(c.at) && c.at.length === 2 && c.at.every(Number.isInteger) && c.at[0] >= 0 && c.at[0] < 63 && c.at[1] >= 0 && c.at[1] < 10) part.at = [c.at[0], c.at[1]];
    if (c.rot === 90 || c.rot === 180 || c.rot === 270) part.rot = c.rot;
    comps.push(part);
  }
  return {
    v: 1, name: text(o.name, 60) || 'My bench', board, mode: o.mode === 'grid' ? 'grid' : 'breadboard',
    supplyV: num(o.supplyV, 0, 30, BOARDS[board].vcc), supplyLimit: num(o.supplyLimit, 0.001, 10, 1), code: o.code, comps,
    ...(typeof o.from === 'string' && /^[\w-]{1,60}$/.test(o.from) ? { from: o.from } : {}),
  };
}

export class Projects {
  constructor(private counts: PinCounts) {}
  private shelf(): Shelf {
    try {
      const o = obj(JSON.parse(localStorage.getItem(KEY) ?? 'null'));
      const items = (Array.isArray(o?.items) ? o.items : []).flatMap((s): Saved[] => { const r = obj(s), bench = r && readBench(r.bench, this.counts); return bench && typeof r.id === 'string' ? [{ id: r.id, at: Number(r.at) || 0, bench }] : []; });
      return { current: typeof o?.current === 'string' ? o.current : null, items };
    } catch { return { current: null, items: [] }; }
  }
  private write(s: Shelf): boolean { try { localStorage.setItem(KEY, JSON.stringify(s)); return true; } catch { return false; } }
  list(): Saved[] { return this.shelf().items.sort((a, b) => b.at - a.at); }
  last(): Saved | null { const s = this.shelf(); return s.items.find((i) => i.id === s.current) ?? null; }
  save(id: string, bench: Bench): boolean { const s = this.shelf(); return this.write({ current: id, items: [{ id, at: Date.now(), bench }, ...s.items.filter((i) => i.id !== id)] }); }
  open(id: string | null): void { this.write({ ...this.shelf(), current: id }); }
  remove(id: string): void { const s = this.shelf(); this.write({ current: s.current === id ? null : s.current, items: s.items.filter((i) => i.id !== id) }); }
}
