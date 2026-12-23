/** Saved circuits (this browser only) and share links. */
import { readDoc, type Doc } from './model.js';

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

async function pipe(bytes: Uint8Array, t: GenericTransformStream, cap = Infinity): Promise<Uint8Array> {
  const reader = new Blob([bytes as BlobPart]).stream().pipeThrough(t as ReadableWritablePair<Uint8Array, Uint8Array>).getReader();
  const parts: Uint8Array[] = []; let n = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; n += value.length; if (n > cap) throw new Error('too large'); parts.push(value); }
  const out = new Uint8Array(n); let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
export async function encode(doc: Doc): Promise<string> {
  const packed = await pipe(new TextEncoder().encode(JSON.stringify(doc)), new CompressionStream('deflate-raw'));
  return btoa(Array.from(packed, (b) => String.fromCharCode(b)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export async function decode(code: string): Promise<Doc | null> {
  try {
    const bytes = Uint8Array.from(atob(code.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    return readDoc(JSON.parse(new TextDecoder().decode(await pipe(bytes, new DecompressionStream('deflate-raw'), 500_000))));
  } catch { return null; }
}
