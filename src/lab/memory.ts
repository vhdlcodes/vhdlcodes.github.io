/**
 * Sparse functional memory model for the Lab harness.
 *
 * Board memories (SRAM/DRAM/flash) are far too large to allocate densely
 * in a browser tab, so storage is page-sparse: only written 4 KiB pages
 * exist. Unwritten reads return the device's erased/idle value (0xFF for
 * flash, 0x00 elsewhere). Persistence (IndexedDB) and .hex/.bin preload
 * plug in at loadImage()/dumpImage() in Phase 1/2.
 */
import type { MemoryDevice } from './boards';

const PAGE = 4096;

export class SparseMemory {
  readonly device: MemoryDevice;
  private pages = new Map<number, Uint8Array>();
  private readonly fill: number;

  constructor(device: MemoryDevice) {
    this.device = device;
    this.fill = device.erasable ? 0xff : 0x00;
  }

  read(addr: number): number {
    const page = this.pages.get(Math.floor(addr / PAGE));
    return page ? page[addr % PAGE] : this.fill;
  }

  write(addr: number, value: number): void {
    if (!this.device.writable) return;
    const idx = Math.floor(addr / PAGE);
    let page = this.pages.get(idx);
    if (!page) {
      page = new Uint8Array(PAGE).fill(this.fill);
      this.pages.set(idx, page);
    }
    page[addr % PAGE] = value & 0xff;
  }

  loadImage(baseAddr: number, bytes: Uint8Array): void {
    bytes.forEach((b, i) => this.write(baseAddr + i, b));
  }

  erase(): void {
    if (this.device.erasable) this.pages.clear();
  }

  /** Hex-dump rows for the memory viewer. */
  hexRows(baseAddr: number, rows = 8): { addr: number; bytes: number[] }[] {
    return Array.from({ length: rows }, (_, r) => {
      const addr = baseAddr + r * 16;
      return { addr, bytes: Array.from({ length: 16 }, (_, i) => this.read(addr + i)) };
    });
  }

  get allocatedPages(): number {
    return this.pages.size;
  }
}

/** Seed pattern so the viewer shows meaningful data in the demo. */
export function seedDemoMemory(mem: SparseMemory, seed: number): void {
  for (let a = 0; a < 128; a++) {
    mem.write(a, (seed * 37 + a * 13 + (a % 16) * 7) & 0xff);
  }
  // Watch-word easter egg at 0x10, mirroring the mock.
  mem.loadImage(0x10, new Uint8Array([0xde, 0xad, 0xbe, 0xef]));
}
