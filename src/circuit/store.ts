/** Saved circuits (this browser only) and share links. */
import { readDoc, type Doc } from './model.js';
import { pack, unpack } from '../share-code.js';

const KEY = 'vhdlcodes.circuits.v1';
export interface Saved { id: string; at: number; doc: Doc }
interface Shelf { current: string | null; items: Saved[] }

function shelf(): Shelf {
  try {
    const o = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Shelf | null;
    const items = (Array.isArray(o?.items) ? o.items : []).flatMap((s) => { const doc = readDoc(s?.doc); return doc && typeof s.id === 'string' ? [{ id: s.id, at: Number(s.at) || 0, doc }] : []; });
    return { current: typeof o?.current === 'string' ? o.current : null, items };
  } catch { return { current: null, items: [] }; }
}
function write(s: Shelf): boolean { try { localStorage.setItem(KEY, JSON.stringify(s)); return true; } catch { return false; } }

export const listSaved = (): Saved[] => shelf().items.sort((a, b) => b.at - a.at);
export function lastOpen(): Saved | null { const s = shelf(); return s.items.find((i) => i.id === s.current) ?? null; }
export function save(id: string, doc: Doc): boolean {
  const s = shelf();
  s.items = [{ id, at: Date.now(), doc }, ...s.items.filter((i) => i.id !== id)];
  s.current = id;
  return write(s);
}
export function setCurrent(id: string | null): void { write({ ...shelf(), current: id }); }
export function remove(id: string): void { const s = shelf(); write({ current: s.current === id ? null : s.current, items: s.items.filter((i) => i.id !== id) }); }

export const encode = (doc: Doc): Promise<string> => pack(doc);
export const decode = async (code: string): Promise<Doc | null> => readDoc(await unpack(code));
