/**
 * PCB artwork for the virtual boards.
 *
 * Original SVG illustration of each board as a dark, realistic printed
 * circuit board: near-black substrate on every board (silkscreen accent is
 * the only per-board colour), Manhattan + 45-degree routing only — parallel
 * bus bundles from the main chip to memory, differential pairs to
 * HDMI/Ethernet/USB, fanout stubs ending in vias, header bundles, power
 * traces — plus realistic packages, connectors, aligned passives, crystal,
 * regulator, mounting holes with keepouts. No photographs, no vendor logos,
 * no random squiggles: every trace connects two real endpoints.
 *
 * Interactive elements (ids/classes the Lab script drives):
 *   #led{i} (.pcb-led, toggles .on), #hex{i} (seven-seg digit text),
 *   [data-sw] slide switches (role=switch), [data-key] push buttons
 *   (momentary, .pressed while held), [data-port] connectors/headers
 *   (role=button, aria-pressed; .connected = instrument plugged in,
 *   shown with an emissive glow ring + LINK dot + lit label).
 */

import type { BoardDef } from './boards';

type ConnectorType =
  | 'hdmi' | 'usb-micro' | 'usb-c' | 'usb-a' | 'ethernet' | 'vga' | 'audio3'
  | 'barrel' | 'sd' | 'microsd' | 'ps2' | 'rs232' | 'pcam' | 'jack';

interface Connector { type: ConnectorType; label: string; x: number }
interface MemChip { label: string; sub: string; x: number; y: number; w: number; h: number; pkg: 'bga' | 'tsop' | 'soic' | 'qfn' }
interface Header { label: string; x: number; y: number; cols: number; rows: number; vertical?: boolean }

interface PcbVisual {
  h: number;
  accent: string;
  led: string;
  title: string;
  subtitle: string;
  rev: string;
  chip: { x: number; y: number; s: number; pkg: 'bga' | 'qfp' };
  connectors: Connector[];
  mem: MemChip[];
  headers: Header[];
  notes: { text: string; x: number; y: number }[];
  esp32?: { x: number; y: number };
  lcdFpc?: { x: number; y: number; label: string };
  rows: { ledX: number; ledY: number; swX: number; swY: number; keyX: number; keyY: number; hexX: number; hexY: number; rgbX?: number };
}

const W = 920;
/* Every board: dark charcoal substrate. Accent = silkscreen ink only. */
const SUB1 = '#111318';
const SUB2 = '#040507';
const EDGE = '#3c4148';
const SILK = '#f4f1e6';
const SILK_DIM = 'rgba(233,231,223,.58)';
const TRACE = '#31424e';
const COPPER = '#d29a3f';

const CONN_W: Record<ConnectorType, number> = {
  hdmi: 104, 'usb-c': 76, 'usb-micro': 74, 'usb-a': 92, ethernet: 118,
  vga: 132, rs232: 104, ps2: 52, audio3: 148, jack: 46, barrel: 58,
  sd: 104, microsd: 84, pcam: 92,
};

/** Which bench instrument a port plugs into. */
function instrumentFor(c: Connector): string {
  switch (c.type) {
    case 'hdmi': case 'vga': return 'monitor';
    case 'ethernet': return 'network';
    case 'audio3': case 'jack': return c.label === 'RESET' ? 'reset' : 'speaker';
    case 'sd': case 'microsd': return 'storage';
    case 'pcam': return 'camera';
    case 'ps2': return 'keyboard';
    case 'barrel': return 'power';
    case 'rs232': return 'terminal';
    default: return /UART/.test(c.label) ? 'terminal' : 'usb';
  }
}
const INSTRUMENT_NAME: Record<string, string> = {
  terminal: 'UART terminal', monitor: 'VGA/HDMI monitor', network: 'Ethernet network',
  speaker: 'speaker', storage: 'SD storage', camera: 'camera', keyboard: 'PS/2 keyboard',
  power: 'power supply', usb: 'USB host', reset: 'reset button', pmod: 'Pmod module',
  gpio: 'GPIO header', analog: 'analog input',
};

const VISUALS: Record<string, PcbVisual> = {
  de1: {
    h: 730, accent: '#38c8ff', led: '#f87171',
    title: 'DE1', subtitle: 'CYCLONE II STARTER BOARD', rev: 'REV 2.0 · VIRTUAL LAB',
    chip: { x: 330, y: 330, s: 190, pkg: 'bga' },
    connectors: [
      { type: 'usb-a', label: 'USB', x: 44 },
      { type: 'barrel', label: 'DC IN', x: 150 },
      { type: 'vga', label: 'VGA OUT', x: 224 },
      { type: 'rs232', label: 'RS-232', x: 372 },
      { type: 'ps2', label: 'PS/2', x: 492 },
      { type: 'audio3', label: 'AUDIO', x: 560 },
      { type: 'sd', label: 'SD CARD', x: 724 },
    ],
    mem: [
      { label: 'SDRAM', sub: '8 MB', x: 556, y: 250, w: 150, h: 52, pkg: 'tsop' },
      { label: 'SRAM', sub: '512 KB', x: 556, y: 330, w: 150, h: 52, pkg: 'tsop' },
      { label: 'FLASH', sub: '4 MB NOR', x: 556, y: 410, w: 118, h: 52, pkg: 'tsop' },
      { label: 'EPCS4', sub: 'CONFIG', x: 120, y: 400, w: 74, h: 34, pkg: 'soic' },
    ],
    headers: [
      { label: 'GPIO1', x: 806, y: 244, cols: 2, rows: 20, vertical: true },
      { label: 'GPIO0', x: 856, y: 244, cols: 2, rows: 20, vertical: true },
    ],
    notes: [
      { text: 'CLOCK_50 · 27 · 24 MHz', x: 44, y: 340 },
      { text: 'AUDIO CODEC WM8731', x: 44, y: 470 },
    ],
    rows: { ledX: 56, ledY: 560, swX: 72, swY: 622, keyX: 620, keyY: 622, hexX: 560, hexY: 104 },
  },
  de1soc: {
    h: 730, accent: '#38c8ff', led: '#f87171',
    title: 'DE1-SoC', subtitle: 'CYCLONE V SoC · ARM HPS', rev: 'REV F · VIRTUAL LAB',
    chip: { x: 330, y: 330, s: 190, pkg: 'bga' },
    connectors: [
      { type: 'usb-a', label: 'USB HOST', x: 44 },
      { type: 'ethernet', label: 'GbE', x: 160 },
      { type: 'vga', label: 'VGA OUT', x: 294 },
      { type: 'audio3', label: 'AUDIO', x: 442 },
      { type: 'usb-micro', label: 'USB UART', x: 606 },
      { type: 'microsd', label: 'microSD', x: 696 },
      { type: 'barrel', label: 'DC IN', x: 796 },
    ],
    mem: [
      { label: 'DDR3 HPS', sub: '1 GB', x: 556, y: 252, w: 132, h: 62, pkg: 'bga' },
      { label: 'SDRAM', sub: '64 MB FPGA', x: 556, y: 334, w: 150, h: 52, pkg: 'tsop' },
      { label: 'QSPI', sub: '128 MB OPT', x: 556, y: 412, w: 96, h: 34, pkg: 'soic' },
    ],
    headers: [
      { label: 'GPIO1', x: 806, y: 244, cols: 2, rows: 20, vertical: true },
      { label: 'GPIO0', x: 856, y: 244, cols: 2, rows: 20, vertical: true },
    ],
    notes: [
      { text: 'HPS · ARM CORTEX-A9 ×2', x: 44, y: 340 },
      { text: 'ADC · IR · GSENSOR', x: 44, y: 470 },
    ],
    rows: { ledX: 56, ledY: 560, swX: 72, swY: 622, keyX: 620, keyY: 622, hexX: 470, hexY: 104 },
  },
  zybo20: {
    h: 690, accent: '#ffb02e', led: '#4ade80',
    title: 'ZYBO Z7-20', subtitle: 'ZYNQ-7000 · ARM + FPGA', rev: 'REV B · VIRTUAL LAB',
    chip: { x: 360, y: 320, s: 190, pkg: 'bga' },
    connectors: [
      { type: 'barrel', label: '5V DC', x: 44 },
      { type: 'usb-micro', label: 'PROG UART', x: 118 },
      { type: 'ethernet', label: 'GbE', x: 208 },
      { type: 'usb-a', label: 'USB OTG', x: 342 },
      { type: 'hdmi', label: 'HDMI IN', x: 450 },
      { type: 'hdmi', label: 'HDMI OUT', x: 570 },
      { type: 'pcam', label: 'PCAM', x: 690 },
      { type: 'jack', label: 'AUDIO', x: 798 },
    ],
    mem: [
      { label: 'DDR3L', sub: '1 GB · 32-BIT', x: 596, y: 232, w: 128, h: 64, pkg: 'bga' },
      { label: 'DDR3L', sub: '1066 MT/s', x: 596, y: 316, w: 128, h: 64, pkg: 'bga' },
      { label: 'QSPI', sub: '16 MB', x: 140, y: 368, w: 74, h: 34, pkg: 'soic' },
      { label: 'microSD', sub: 'BOOT SLOT', x: 752, y: 330, w: 86, h: 40, pkg: 'qfn' },
    ],
    headers: [
      { label: 'JA', x: 120, y: 500, cols: 6, rows: 2 },
      { label: 'JB', x: 252, y: 500, cols: 6, rows: 2 },
      { label: 'JC', x: 384, y: 500, cols: 6, rows: 2 },
      { label: 'JD', x: 516, y: 500, cols: 6, rows: 2 },
      { label: 'JE', x: 648, y: 500, cols: 6, rows: 2 },
      { label: 'XADC', x: 780, y: 500, cols: 6, rows: 2 },
    ],
    notes: [{ text: 'PS · ARM CORTEX-A9 ×2', x: 44, y: 340 }],
    rows: { ledX: 56, ledY: 448, swX: 72, swY: 576, keyX: 360, keyY: 576, hexX: 0, hexY: 0 },
  },
  zybo10: {
    h: 690, accent: '#ffb02e', led: '#4ade80',
    title: 'ZYBO Z7-10', subtitle: 'ZYNQ-7000 · ARM + FPGA', rev: 'REV B · VIRTUAL LAB',
    chip: { x: 360, y: 320, s: 190, pkg: 'bga' },
    connectors: [
      { type: 'barrel', label: '5V DC', x: 44 },
      { type: 'usb-micro', label: 'PROG UART', x: 118 },
      { type: 'ethernet', label: 'GbE', x: 208 },
      { type: 'usb-a', label: 'USB OTG', x: 342 },
      { type: 'hdmi', label: 'HDMI IN', x: 450 },
      { type: 'hdmi', label: 'HDMI OUT', x: 570 },
      { type: 'pcam', label: 'PCAM', x: 690 },
      { type: 'jack', label: 'AUDIO', x: 798 },
    ],
    mem: [
      { label: 'DDR3L', sub: '1 GB · 32-BIT', x: 596, y: 232, w: 128, h: 64, pkg: 'bga' },
      { label: 'DDR3L', sub: '1066 MT/s', x: 596, y: 316, w: 128, h: 64, pkg: 'bga' },
      { label: 'QSPI', sub: '16 MB', x: 140, y: 368, w: 74, h: 34, pkg: 'soic' },
      { label: 'microSD', sub: 'BOOT SLOT', x: 752, y: 330, w: 86, h: 40, pkg: 'qfn' },
    ],
    headers: [
      { label: 'JA', x: 120, y: 500, cols: 6, rows: 2 },
      { label: 'JB', x: 252, y: 500, cols: 6, rows: 2 },
      { label: 'JC', x: 384, y: 500, cols: 6, rows: 2 },
      { label: 'JD', x: 516, y: 500, cols: 6, rows: 2 },
      { label: 'JE', x: 648, y: 500, cols: 6, rows: 2 },
      { label: 'XADC', x: 780, y: 500, cols: 6, rows: 2 },
    ],
    notes: [{ text: 'PS · ARM CORTEX-A9 ×2', x: 44, y: 340 }],
    rows: { ledX: 56, ledY: 448, swX: 72, swY: 576, keyX: 360, keyY: 576, hexX: 0, hexY: 0 },
  },
  zybo: {
    h: 690, accent: '#ffb02e', led: '#4ade80',
    title: 'ZYBO', subtitle: 'ZYNQ-7000 · ORIGINAL', rev: 'VIRTUAL LAB',
    chip: { x: 360, y: 320, s: 190, pkg: 'bga' },
    connectors: [
      { type: 'barrel', label: '5V DC', x: 44 },
      { type: 'usb-micro', label: 'PROG UART', x: 118 },
      { type: 'ethernet', label: 'GbE', x: 208 },
      { type: 'usb-a', label: 'USB OTG', x: 342 },
      { type: 'hdmi', label: 'HDMI IN', x: 450 },
      { type: 'hdmi', label: 'HDMI OUT', x: 570 },
      { type: 'vga', label: 'VGA', x: 690 },
      { type: 'jack', label: 'AUDIO', x: 838 },
    ],
    mem: [
      { label: 'DDR3', sub: '512 MB', x: 596, y: 232, w: 128, h: 64, pkg: 'bga' },
      { label: 'QSPI', sub: '16 MB', x: 140, y: 368, w: 74, h: 34, pkg: 'soic' },
      { label: 'microSD', sub: 'BOOT SLOT', x: 752, y: 330, w: 86, h: 40, pkg: 'qfn' },
    ],
    headers: [
      { label: 'JA', x: 120, y: 500, cols: 6, rows: 2 },
      { label: 'JB', x: 252, y: 500, cols: 6, rows: 2 },
      { label: 'JC', x: 384, y: 500, cols: 6, rows: 2 },
      { label: 'JD', x: 516, y: 500, cols: 6, rows: 2 },
      { label: 'JE', x: 648, y: 500, cols: 6, rows: 2 },
      { label: 'XADC', x: 780, y: 500, cols: 6, rows: 2 },
    ],
    notes: [{ text: 'PS · ARM CORTEX-A9 ×2', x: 44, y: 340 }],
    rows: { ledX: 56, ledY: 448, swX: 72, swY: 576, keyX: 360, keyY: 576, hexX: 0, hexY: 0 },
  },
  artya7: {
    h: 690, accent: '#ff5a5a', led: '#4ade80',
    title: 'ARTY A7-100T', subtitle: 'ARTIX-7 · XC7A100T', rev: 'REV E · VIRTUAL LAB',
    chip: { x: 400, y: 320, s: 190, pkg: 'bga' },
    connectors: [
      { type: 'barrel', label: '7–15V DC', x: 44 },
      { type: 'usb-micro', label: 'PROG UART', x: 118 },
      { type: 'ethernet', label: '10/100 ETH', x: 208 },
      { type: 'usb-a', label: 'USB HOST', x: 342 },
      { type: 'jack', label: 'RESET', x: 450 },
    ],
    mem: [
      { label: 'DDR3L', sub: '256 MB · 16-BIT', x: 624, y: 240, w: 128, h: 64, pkg: 'bga' },
      { label: 'QSPI', sub: '16 MB', x: 624, y: 340, w: 74, h: 34, pkg: 'soic' },
      { label: 'XADC', sub: 'ANALOG', x: 140, y: 356, w: 74, h: 34, pkg: 'qfn' },
    ],
    headers: [
      { label: 'CHIPKIT TOP', x: 560, y: 104, cols: 18, rows: 2 },
      { label: 'CHIPKIT BOT', x: 560, y: 404, cols: 18, rows: 2 },
      { label: 'JA', x: 120, y: 500, cols: 6, rows: 2 },
      { label: 'JB', x: 252, y: 500, cols: 6, rows: 2 },
      { label: 'JC', x: 384, y: 500, cols: 6, rows: 2 },
      { label: 'JD', x: 516, y: 500, cols: 6, rows: 2 },
    ],
    notes: [{ text: '100 MHz OSC', x: 44, y: 340 }],
    rows: { ledX: 56, ledY: 448, swX: 72, swY: 576, keyX: 620, keyY: 576, hexX: 0, hexY: 0 },
  },
  icebreaker: {
    h: 610, accent: '#14e0c8', led: '#4ade80',
    title: 'iCEBreaker', subtitle: 'iCE40 UP5K · OPEN HARDWARE', rev: 'V1.0E · VIRTUAL LAB',
    chip: { x: 420, y: 300, s: 158, pkg: 'qfp' },
    connectors: [
      { type: 'usb-c', label: 'USB-C UART', x: 44 },
      { type: 'jack', label: 'RESET', x: 140 },
    ],
    mem: [
      { label: 'SPI FLASH', sub: '16 MB', x: 620, y: 230, w: 96, h: 34, pkg: 'soic' },
      { label: 'SPRAM', sub: '1 Mbit IN-PKG', x: 620, y: 300, w: 112, h: 40, pkg: 'qfn' },
      { label: 'FTDI', sub: 'USB SERIAL', x: 130, y: 306, w: 84, h: 44, pkg: 'qfn' },
    ],
    headers: [
      { label: 'GPIO', x: 560, y: 104, cols: 16, rows: 2 },
      { label: 'PMOD 1A', x: 700, y: 380, cols: 6, rows: 2 },
      { label: 'PMOD 1B', x: 700, y: 452, cols: 6, rows: 2 },
      { label: 'PMOD 2', x: 96, y: 500, cols: 6, rows: 2 },
    ],
    notes: [{ text: '12 MHz OSC', x: 44, y: 390 }],
    rows: { ledX: 56, ledY: 440, swX: 72, swY: 500, keyX: 300, keyY: 500, hexX: 0, hexY: 0 },
  },
  ulx3s: {
    h: 670, accent: '#a3e635', led: '#a3e635',
    title: 'ULX3S', subtitle: 'ECP5 · OPEN HARDWARE', rev: 'V3.1 · VIRTUAL LAB',
    chip: { x: 390, y: 320, s: 182, pkg: 'bga' },
    connectors: [
      { type: 'usb-c', label: 'USB-C OTG', x: 44 },
      { type: 'hdmi', label: 'HDMI OUT', x: 140 },
      { type: 'microsd', label: 'microSD', x: 264 },
      { type: 'jack', label: 'AUDIO', x: 368 },
      { type: 'usb-micro', label: 'USB UART', x: 434 },
    ],
    mem: [
      { label: 'SDRAM', sub: '32 MB', x: 580, y: 340, w: 150, h: 52, pkg: 'tsop' },
      { label: 'SPI FLASH', sub: 'CONFIG', x: 580, y: 420, w: 96, h: 34, pkg: 'soic' },
    ],
    headers: [
      { label: 'GPIO HDR', x: 540, y: 104, cols: 16, rows: 2 },
      { label: 'GPIO HDR', x: 580, y: 476, cols: 16, rows: 2 },
    ],
    notes: [{ text: '25 MHz OSC', x: 44, y: 340 }],
    esp32: { x: 726, y: 170 },
    rows: { ledX: 56, ledY: 470, swX: 72, swY: 540, keyX: 470, keyY: 540, hexX: 0, hexY: 0 },
  },
  tangnano9k: {
    h: 560, accent: '#ff5c8a', led: '#93c5fd',
    title: 'TANG NANO 9K', subtitle: 'GW1NR-9 · LITTLEBEE', rev: 'VIRTUAL LAB',
    chip: { x: 420, y: 270, s: 152, pkg: 'qfp' },
    connectors: [
      { type: 'usb-c', label: 'USB-C UART', x: 44 },
      { type: 'hdmi', label: 'HDMI OUT', x: 720 },
    ],
    mem: [
      { label: 'SPI FLASH', sub: '32 Mbit', x: 620, y: 270, w: 96, h: 34, pkg: 'soic' },
      { label: 'BL702', sub: 'USB JTAG/UART', x: 104, y: 270, w: 116, h: 44, pkg: 'qfn' },
    ],
    headers: [
      { label: 'HDR TOP', x: 340, y: 96, cols: 20, rows: 1 },
      { label: 'HDR BOT', x: 240, y: 420, cols: 20, rows: 1 },
    ],
    notes: [{ text: '27 MHz OSC', x: 44, y: 330 }],
    lcdFpc: { x: 620, y: 142, label: 'RGB LCD FPC' },
    rows: { ledX: 56, ledY: 360, swX: 72, swY: 420, keyX: 680, keyY: 360, hexX: 0, hexY: 0, rgbX: 616 },
  },
  tangnano20k: {
    h: 560, accent: '#ff5c8a', led: '#93c5fd',
    title: 'TANG NANO 20K', subtitle: 'GW2AR-18 · ARORA', rev: 'VIRTUAL LAB',
    chip: { x: 420, y: 270, s: 152, pkg: 'qfp' },
    connectors: [
      { type: 'usb-c', label: 'USB-C UART', x: 44 },
      { type: 'microsd', label: 'microSD', x: 150 },
      { type: 'hdmi', label: 'HDMI OUT', x: 720 },
    ],
    mem: [
      { label: 'SPI FLASH', sub: '64 Mbit', x: 620, y: 270, w: 96, h: 34, pkg: 'soic' },
      { label: 'BL616', sub: 'USB JTAG/UART', x: 104, y: 270, w: 116, h: 44, pkg: 'qfn' },
    ],
    headers: [
      { label: 'HDR TOP', x: 340, y: 96, cols: 20, rows: 1 },
      { label: 'HDR BOT', x: 240, y: 420, cols: 20, rows: 1 },
    ],
    notes: [{ text: '27 MHz OSC', x: 44, y: 330 }],
    lcdFpc: { x: 620, y: 142, label: 'RGB LCD FPC' },
    rows: { ledX: 56, ledY: 360, swX: 72, swY: 420, keyX: 680, keyY: 360, hexX: 0, hexY: 0, rgbX: 616 },
  },
};

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

interface Box { x: number; y: number; w: number; h: number }
const overlaps = (a: Box, b: Box, pad = 0) =>
  a.x - pad < b.x + b.w && a.x + a.w + pad > b.x && a.y - pad < b.y + b.h && a.y + a.h + pad > b.y;

function headerBox(h: Header): Box {
  return { x: h.x, y: h.y, w: h.cols * 17 + 10, h: h.rows * 17 + 10 };
}

/** Manhattan + 45° route between two endpoints. Never a curve. */
function route(x1: number, y1: number, x2: number, y2: number): string {
  const dx = x2 - x1, dy = y2 - y1;
  const adx = Math.abs(dx), ady = Math.abs(dy);
  let pts: [number, number][];
  if (adx >= ady) {
    const bendX = x1 + Math.sign(dx || 1) * (adx - ady);
    pts = [[x1, y1], [bendX, y1], [x2, y2]];
  } else {
    const bendY = y1 + Math.sign(dy || 1) * (ady - adx);
    pts = [[x1, y1], [x1, bendY], [x2, y2]];
  }
  return pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
}

const via = (x: number, y: number) =>
  `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.2" fill="#0b0c0e" stroke="${COPPER}" stroke-width="1.5"/>`;
const trace = (d: string, w = 2, opacity = 0.55, color = TRACE) =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${w}" opacity="${opacity}" stroke-linejoin="miter"/>`;

/**
 * Purposeful routing only: memory bus bundles, header bundles, differential
 * pairs to high-speed connectors, BGA/QFP fanout stubs to vias, power trace.
 */
function routing(v: PcbVisual): string {
  const { x: cx, y: cy, s } = v.chip;
  const L = cx - s / 2, R = cx + s / 2, T = cy - s / 2, B = cy + s / 2;
  let out = '';

  // Ground pour: hatched plane + keepout ring around the main chip.
  out += `<rect x="24" y="96" width="${W - 48}" height="${v.h - 120}" rx="18" fill="url(#pcb-pour)"/>`;
  out += `<rect x="${L - 26}" y="${T - 26}" width="${s + 52}" height="${s + 52}" rx="14" fill="none" stroke="${TRACE}" stroke-width="10" opacity=".16"/>`;

  // Fanout stubs from package perimeter, 45° bend, via at the end.
  const stub = (x: number, y: number, dx: number, dy: number) => {
    const mx = x + dx * 26, my = y + dy * 26;
    const ex = mx + (dx !== 0 ? dx * 15 : 15), ey = my + (dy !== 0 ? dy * 15 : 15);
    return trace(`M${x} ${y} L${mx} ${my} L${ex} ${ey}`, 1.8, 0.5) + via(ex, ey);
  };
  for (let i = 0; i < 7; i++) {
    const t = -s / 2 + 24 + i * ((s - 48) / 6);
    out += stub(cx + t, T, 0, -1) + stub(cx + t, B, 0, 1);
    out += stub(L, cy + t, -1, 0) + stub(R, cy + t, 1, 0);
  }

  // Parallel bus bundles chip <-> each memory/support chip.
  for (const m of v.mem) {
    const right = m.x >= cx;
    const n = 10, pitch = 6.5;
    const chipEdgeX = right ? R : L;
    const memEdgeX = right ? m.x : m.x + m.w;
    for (let i = 0; i < n; i++) {
      const off = (i - (n - 1) / 2) * pitch;
      const y1 = cy + off * 1.6;
      const y2 = m.y + m.h / 2 + off;
      out += trace(route(chipEdgeX, y1, memEdgeX, y2), 1.9, 0.6);
    }
    // Clock pair, slightly wider, above the bundle.
    out += trace(route(chipEdgeX, cy - 44, memEdgeX, m.y + 8), 2.4, 0.75);
    out += trace(route(chipEdgeX, cy - 37, memEdgeX, m.y + 15), 2.4, 0.75);
  }

  // Header bundles: chip edge -> header pin row.
  for (const h of v.headers) {
    const hb = headerBox(h);
    const n = Math.min(8, h.cols);
    for (let i = 0; i < n; i++) {
      const frac = n === 1 ? 0.5 : i / (n - 1);
      let x1: number, y1: number, x2: number, y2: number;
      if (hb.y + hb.h < T) {          // header above chip
        x1 = L + 24 + frac * (s - 48); y1 = T;
        x2 = hb.x + 14 + frac * (hb.w - 28); y2 = hb.y + hb.h;
      } else if (hb.y > B) {          // header below chip
        x1 = L + 24 + frac * (s - 48); y1 = B;
        x2 = hb.x + 14 + frac * (hb.w - 28); y2 = hb.y;
      } else if (hb.x > R) {          // header right of chip
        x1 = R; y1 = T + 24 + frac * (s - 48);
        x2 = hb.x; y2 = hb.y + 14 + frac * (hb.h - 28);
      } else {                        // header left of chip
        x1 = L; y1 = T + 24 + frac * (s - 48);
        x2 = hb.x + hb.w; y2 = hb.y + 14 + frac * (hb.h - 28);
      }
      out += trace(route(x1, y1, x2, y2), 1.8, 0.45);
    }
  }

  // Differential pairs chip top -> high-speed connectors (2 pairs each).
  for (const c of v.connectors) {
    if (!['hdmi', 'ethernet', 'usb-a', 'usb-c', 'vga'].includes(c.type)) continue;
    const ccx = c.x + CONN_W[c.type] / 2;
    for (const pairOff of [-16, 10]) {
      for (const leg of [0, 6]) {
        const x2 = ccx + pairOff + leg;
        const x1 = Math.max(L + 18, Math.min(R - 18, x2));
        out += trace(route(x1, T, x2, 70), 2.1, 0.65);
      }
    }
  }

  // Power: regulator cluster -> chip, one wide copper pour trace.
  out += trace(route(96, 232, L, cy - 30), 6, 0.32, COPPER);
  out += trace(route(96, 244, L, cy - 14), 6, 0.32, COPPER);
  return out;
}

function componentBoxes(board: BoardDef, v: PcbVisual): Box[] {
  const boxes: Box[] = [
    { x: v.chip.x - v.chip.s / 2 - 16, y: v.chip.y - v.chip.s / 2 - 16, w: v.chip.s + 32, h: v.chip.s + 32 },
    { x: 36, y: 98, w: 320, h: 88 },                       // title block
    { x: 36, y: 190, w: 116, h: 84 },                      // regulator cluster
    ...v.connectors.map((c) => ({ x: c.x - 4, y: 4, w: CONN_W[c.type] + 8, h: 88 })),
    ...v.mem.map((m) => ({ x: m.x - 10, y: m.y - 10, w: m.w + 20, h: m.h + 20 })),
    ...v.headers.map((h) => { const b = headerBox(h); return { x: b.x - 4, y: b.y - 20, w: b.w + 8, h: b.h + 24 }; }),
    ...v.notes.map((n) => ({ x: n.x - 4, y: n.y - 14, w: n.text.length * 8.4 + 8, h: 20 })),
    { x: 36, y: v.rows.ledY - 22, w: 560, h: 56 },         // LED row + labels
    { x: 36, y: v.rows.swY - 26, w: W - 72, h: 116 },      // switch/key rows + labels
  ];
  if (board.sevenSegDigits) {
    const dw = board.sevenSegDigits > 4 ? 46 : 56, gap = board.sevenSegDigits > 4 ? 8 : 10;
    boxes.push({ x: v.rows.hexX - 6, y: v.rows.hexY - 6, w: board.sevenSegDigits * dw + (board.sevenSegDigits - 1) * gap + 40, h: 124 });
  }
  if (v.esp32) boxes.push({ x: v.esp32.x - 6, y: v.esp32.y - 24, w: 116, h: 158 });
  if (v.lcdFpc) boxes.push({ x: v.lcdFpc.x - 6, y: v.lcdFpc.y - 24, w: 162, h: 64 });
  return boxes;
}

/** Aligned passive arrays; every candidate is collision-checked. */
function passives(board: BoardDef, v: PcbVisual): string {
  const boxes = componentBoxes(board, v);
  const free = (b: Box) => !boxes.some((o) => overlaps(b, o, 5));
  let out = '';
  const cap = (x: number, y: number, vertical: boolean) =>
    `<g transform="translate(${x} ${y})${vertical ? ' rotate(90)' : ''}"><rect x="-9" y="-4.5" width="18" height="9" rx="1.5" fill="#14161a" stroke="rgba(233,231,223,.3)"/><rect x="-9" y="-4.5" width="4.5" height="9" fill="#878d96"/><rect x="4.5" y="-4.5" width="4.5" height="9" fill="#878d96"/></g>`;
  const tantalum = (x: number, y: number) =>
    `<g transform="translate(${x} ${y})"><rect x="-8" y="-12" width="16" height="24" rx="3" fill="#5b3a1a" stroke="rgba(0,0,0,.5)"/><rect x="-8" y="-12" width="16" height="6" fill="#c98a2d"/></g>`;

  // Decoupling row above the main chip (aligned, consistent pitch).
  const topY = v.chip.y - v.chip.s / 2 - 44;
  for (let i = 0; i < 6; i++) {
    const x = v.chip.x - 75 + i * 30;
    if (free({ x: x - 11, y: topY - 7, w: 22, h: 14 })) out += cap(x, topY, false);
  }
  // Deterministic grid candidates in the ring around the chip.
  let placed = 0;
  for (let gy = 118; gy < v.h - 130 && placed < 24; gy += 30) {
    for (let gx = 52; gx < W - 52 && placed < 24; gx += 30) {
      const dx = Math.max(Math.abs(gx - v.chip.x) - v.chip.s / 2, 0);
      const dy = Math.max(Math.abs(gy - v.chip.y) - v.chip.s / 2, 0);
      if (Math.hypot(dx, dy) > 170) continue;
      const hash = ((gx * 73856093) ^ (gy * 19349663) ^ (board.id.length * 83492791)) >>> 0;
      if (hash % 100 > 26) continue;
      const vertical = (gx + gy) % 60 === 0;
      const b: Box = vertical ? { x: gx - 7, y: gy - 11, w: 14, h: 22 } : { x: gx - 11, y: gy - 7, w: 22, h: 14 };
      if (!free(b)) continue;
      out += hash % 7 === 0 ? tantalum(gx, gy) : cap(gx, gy, vertical);
      placed++;
    }
  }
  // Crystal can left of the chip + regulator/inductor cluster (fixed zone).
  const xtalX = v.chip.x - v.chip.s / 2 - 84, xtalY = v.chip.y - 44;
  out += `<g><rect x="${xtalX}" y="${xtalY}" width="48" height="30" rx="9" fill="url(#pcb-metal)" stroke="rgba(0,0,0,.5)"/><text x="${xtalX + 24}" y="${xtalY + 19}" class="pcb-silk-sm" text-anchor="middle" fill="#2b2f36">XTAL</text></g>`;
  out += `<g><rect x="44" y="202" width="40" height="50" rx="4" fill="#14161a" stroke="rgba(233,231,223,.28)"/><rect x="50" y="192" width="28" height="12" fill="url(#pcb-metal)"/><circle cx="64" cy="214" r="4" fill="#3c4148"/><text x="44" y="268" class="pcb-silk-sm" fill="${SILK_DIM}">PWR</text></g>`;
  out += `<g><rect x="96" y="208" width="36" height="36" rx="5" fill="#1c1e22" stroke="rgba(233,231,223,.24)"/><path d="M103 226 h22 M114 215 v22" stroke="${COPPER}" stroke-width="2.4"/></g>`;
  return out;
}

function mainChip(board: BoardDef, v: PcbVisual): string {
  const { x, y, s, pkg } = v.chip;
  const x0 = x - s / 2, y0 = y - s / 2;
  let pins = '';
  if (pkg === 'qfp') {
    const n = 18;
    for (let i = 0; i < n; i++) {
      const t = x0 + 10 + (i * (s - 20)) / (n - 1);
      const u = y0 + 10 + (i * (s - 20)) / (n - 1);
      pins += `<rect x="${t - 2.2}" y="${y0 - 13}" width="4.4" height="14" fill="#b8bcc2"/><rect x="${t - 2.2}" y="${y0 + s - 1}" width="4.4" height="14" fill="#b8bcc2"/>`;
      pins += `<rect x="${x0 - 13}" y="${u - 2.2}" width="14" height="4.4" fill="#b8bcc2"/><rect x="${x0 + s - 1}" y="${u - 2.2}" width="14" height="4.4" fill="#b8bcc2"/>`;
    }
  } else {
    pins = `<rect x="${x0 - 12}" y="${y0 - 12}" width="${s + 24}" height="${s + 24}" rx="10" fill="#1d2126" stroke="rgba(233,231,223,.16)"/>`;
    for (let i = 0; i < 14; i++) {
      const t = x0 - 6 + (i * (s + 12)) / 13;
      const u = y0 - 6 + (i * (s + 12)) / 13;
      pins += `<circle cx="${t}" cy="${y0 - 6}" r="2.6" fill="${COPPER}"/><circle cx="${t}" cy="${y0 + s + 6}" r="2.6" fill="${COPPER}"/>`;
      pins += `<circle cx="${x0 - 6}" cy="${u}" r="2.6" fill="${COPPER}"/><circle cx="${x0 + s + 6}" cy="${u}" r="2.6" fill="${COPPER}"/>`;
    }
  }
  return `<g class="pcb-chip">${pins}
    <rect x="${x0}" y="${y0}" width="${s}" height="${s}" rx="10" fill="url(#pcb-chipgrad)" stroke="#4a5058" stroke-width="1.4"/>
    <rect x="${x0 + 10}" y="${y0 + 10}" width="${s - 20}" height="${s - 20}" rx="7" fill="none" stroke="rgba(184,188,194,.28)"/>
    <circle cx="${x0 + 22}" cy="${y0 + 22}" r="5" fill="none" stroke="#9aa0a8" stroke-width="1.6"/>
    <text x="${x}" y="${y - 16}" text-anchor="middle" class="pcb-chip-name" ${board.chip.length > 9 ? 'font-size="19"' : ''}>${esc(board.chip)}</text>
    <text x="${x}" y="${y + 8}" text-anchor="middle" class="pcb-chip-sub">${esc(board.chipSub.toUpperCase())}</text>
    <text x="${x}" y="${y + 34}" text-anchor="middle" class="pcb-chip-sub pcb-running" fill="${v.accent}">● RUNNING</text>
    <text x="${x}" y="${y0 + s - 16}" text-anchor="middle" class="pcb-chip-sub" opacity=".6">vhdlcodes lab</text>
  </g>`;
}

function memChip(m: MemChip): string {
  let pins = '';
  if (m.pkg === 'tsop') {
    const n = Math.floor(m.w / 11);
    for (let i = 0; i < n; i++) {
      const x = m.x + 7 + i * 11;
      pins += `<rect x="${x}" y="${m.y - 7}" width="4.6" height="8" fill="#b8bcc2"/><rect x="${x}" y="${m.y + m.h - 1}" width="4.6" height="8" fill="#b8bcc2"/>`;
    }
  } else if (m.pkg === 'soic') {
    for (let i = 0; i < 4; i++) {
      const y = m.y + 5 + i * ((m.h - 10) / 3);
      pins += `<rect x="${m.x - 8}" y="${y - 2.4}" width="9" height="4.8" fill="#b8bcc2"/><rect x="${m.x + m.w - 1}" y="${y - 2.4}" width="9" height="4.8" fill="#b8bcc2"/>`;
    }
  } else if (m.pkg === 'qfn') {
    const n = Math.floor(m.w / 12);
    for (let i = 0; i < n; i++) {
      pins += `<rect x="${m.x + 6 + i * 12}" y="${m.y + m.h - 1}" width="5" height="6" fill="#b8bcc2"/>`;
    }
  }
  return `<g>
    <rect x="${m.x - 7}" y="${m.y - 7}" width="${m.w + 14}" height="${m.h + 14}" rx="7" fill="none" stroke="rgba(233,231,223,.22)"/>
    ${pins}
    <rect x="${m.x}" y="${m.y}" width="${m.w}" height="${m.h}" rx="5" fill="url(#pcb-chipgrad)" stroke="#4a5058"/>
    ${m.w >= 110 ? `<circle cx="${m.x + 11}" cy="${m.y + 11}" r="3.4" fill="none" stroke="#9aa0a8" stroke-width="1.3"/>` : ''}
    <text x="${m.x + m.w / 2}" y="${m.y + m.h / 2 - 1}" text-anchor="middle" class="pcb-mem-name">${esc(m.label)}</text>
    <text x="${m.x + m.w / 2}" y="${m.y + m.h / 2 + 15}" text-anchor="middle" class="pcb-mem-sub" fill="${SILK_DIM}">${esc(m.sub)}</text>
  </g>`;
}

function connectorBody(c: Connector): string {
  const x = c.x, y = 16;
  switch (c.type) {
    case 'hdmi':
      return `<rect x="${x}" y="${y}" width="104" height="42" rx="7" fill="url(#pcb-metal)" stroke="#5b6169"/><rect x="${x + 10}" y="${y + 10}" width="84" height="22" rx="9" fill="#0a0b0d"/><rect x="${x + 18}" y="${y + 17}" width="68" height="7" rx="3" fill="#2b2f36"/>`;
    case 'usb-c':
      return `<rect x="${x}" y="${y + 6}" width="76" height="30" rx="15" fill="url(#pcb-metal)" stroke="#5b6169"/><rect x="${x + 12}" y="${y + 15}" width="52" height="12" rx="6" fill="#0a0b0d"/>`;
    case 'usb-micro':
      return `<path d="M${x} ${y + 34} L${x + 8} ${y + 6} H${x + 66} L${x + 74} ${y + 34} Z" fill="url(#pcb-metal)" stroke="#5b6169"/><rect x="${x + 16}" y="${y + 16}" width="42" height="11" rx="3" fill="#0a0b0d"/>`;
    case 'usb-a':
      return `<rect x="${x}" y="${y}" width="92" height="44" rx="5" fill="url(#pcb-metal)" stroke="#5b6169"/><rect x="${x + 9}" y="${y + 9}" width="74" height="26" rx="3" fill="#0a0b0d"/><rect x="${x + 14}" y="${y + 22}" width="64" height="9" fill="#1e3a5f"/>`;
    case 'ethernet':
      return `<rect x="${x}" y="${y - 4}" width="118" height="58" rx="6" fill="url(#pcb-metal)" stroke="#5b6169"/><rect x="${x + 12}" y="${y + 8}" width="94" height="38" rx="4" fill="#0a0b0d"/>${Array.from({ length: 8 }, (_, i) => `<rect x="${x + 20 + i * 11}" y="${y + 10}" width="4" height="18" fill="${COPPER}"/>`).join('')}<circle class="eth-led" cx="${x + 16}" cy="${y + 2}" r="4" fill="#2c4a34"/><circle class="eth-led amber" cx="${x + 102}" cy="${y + 2}" r="4" fill="#4a3a1c"/>`;
    case 'vga':
      return `<path d="M${x + 8} ${y + 4} H${x + 124} L${x + 112} ${y + 46} H${x + 20} Z" fill="#23262b" stroke="#5b6169"/><path d="M${x + 20} ${y + 13} H${x + 112} L${x + 104} ${y + 38} H${x + 28} Z" fill="#0a0b0d"/>${Array.from({ length: 15 }, (_, i) => `<circle cx="${x + 34 + (i % 5) * 16}" cy="${y + 19 + Math.floor(i / 5) * 9}" r="2.6" fill="${COPPER}"/>`).join('')}<circle cx="${x + 4}" cy="${y + 25}" r="6" fill="url(#pcb-metal)"/><circle cx="${x + 128}" cy="${y + 25}" r="6" fill="url(#pcb-metal)"/>`;
    case 'rs232':
      return `<path d="M${x + 8} ${y + 6} H${x + 96} L${x + 86} ${y + 44} H${x + 18} Z" fill="#23262b" stroke="#5b6169"/>${Array.from({ length: 9 }, (_, i) => `<circle cx="${x + 28 + (i % 5) * 13}" cy="${y + 20 + Math.floor(i / 5) * 11}" r="2.8" fill="#0a0b0d" stroke="${COPPER}"/>`).join('')}`;
    case 'ps2':
      return `<circle cx="${x + 26}" cy="${y + 24}" r="24" fill="#23262b" stroke="#5b6169"/><circle cx="${x + 26}" cy="${y + 24}" r="16" fill="none" stroke="#6d4c9f" stroke-width="3"/><circle cx="${x + 26}" cy="${y + 24}" r="12" fill="#0a0b0d"/>${Array.from({ length: 6 }, (_, i) => `<circle cx="${x + 26 + Math.cos(i * 1.05) * 7}" cy="${y + 24 + Math.sin(i * 1.05) * 7}" r="2" fill="#3c4148"/>`).join('')}`;
    case 'audio3':
      return [0, 1, 2].map((i) =>
        `<rect x="${x + i * 52}" y="${y + 2}" width="44" height="44" rx="7" fill="#14161a" stroke="#4a5058"/><circle cx="${x + 22 + i * 52}" cy="${y + 24}" r="12" fill="#050607" stroke="#5b6169"/><circle cx="${x + 22 + i * 52}" cy="${y + 24}" r="5.5" fill="#23262b"/>`).join('');
    case 'jack':
      return `<rect x="${x}" y="${y + 2}" width="46" height="44" rx="7" fill="#14161a" stroke="#4a5058"/><circle cx="${x + 23}" cy="${y + 24}" r="13" fill="#050607" stroke="#5b6169"/><circle cx="${x + 23}" cy="${y + 24}" r="6" fill="#23262b"/>`;
    case 'barrel':
      return `<rect x="${x}" y="${y + 2}" width="58" height="44" rx="8" fill="#14161a" stroke="#4a5058"/><circle cx="${x + 29}" cy="${y + 24}" r="14" fill="#050607" stroke="#5b6169"/><circle cx="${x + 29}" cy="${y + 24}" r="4.5" fill="#b8bcc2"/>`;
    case 'sd':
      return `<rect x="${x}" y="${y + 2}" width="104" height="46" rx="6" fill="url(#pcb-metal)" stroke="#5b6169"/><rect x="${x + 10}" y="${y + 12}" width="84" height="7" rx="3" fill="#0a0b0d"/><rect x="${x + 16}" y="${y + 26}" width="60" height="14" rx="3" fill="#23262b"/>`;
    case 'microsd':
      return `<rect x="${x}" y="${y + 6}" width="84" height="40" rx="6" fill="url(#pcb-metal)" stroke="#5b6169"/><rect x="${x + 10}" y="${y + 16}" width="56" height="6" rx="3" fill="#0a0b0d"/><rect x="${x + 14}" y="${y + 27}" width="40" height="12" rx="2" fill="#14161a"/>`;
    case 'pcam':
      return `<rect x="${x}" y="${y + 8}" width="92" height="30" rx="4" fill="#d8d5cc" stroke="#8a877c"/><rect x="${x + 8}" y="${y + 15}" width="76" height="16" fill="#23262b"/>${Array.from({ length: 12 }, (_, i) => `<rect x="${x + 12 + i * 6}" y="${y + 17}" width="2.6" height="12" fill="${COPPER}"/>`).join('')}`;
  }
}

function portAttrs(id: string, label: string, instrument: string, interactive: boolean, connected: boolean): string {
  const name = `${label} port — ${INSTRUMENT_NAME[instrument] ?? instrument}`;
  return `class="pcb-port${connected ? ' connected' : ''}" data-port="${id}" data-port-label="${esc(label)}" data-instrument="${instrument}"${interactive ? ` tabindex="0" role="button" aria-pressed="${connected}" aria-label="${esc(name)}. Activate to connect or disconnect."` : ''}`;
}

function connector(c: Connector, index: number, interactive: boolean): string {
  const w = CONN_W[c.type];
  const instrument = instrumentFor(c);
  const connected = instrument === 'terminal' || (instrument === 'monitor' && !/ IN$/.test(c.label));
  const cx = c.x + w / 2;
  return `<g ${portAttrs(`${slug(c.label)}-${index}`, c.label, instrument, interactive, connected)}>
    <title>${esc(c.label)} — ${esc(INSTRUMENT_NAME[instrument])} (click to connect/disconnect)</title>
    <rect class="port-ring" x="${c.x - 7}" y="7" width="${w + 14}" height="64" rx="12"/>
    ${connectorBody(c)}
    <circle class="port-dot" cx="${c.x + w + 2}" cy="12" r="5"/>
    <text x="${cx}" y="88" text-anchor="middle" class="pcb-silk-sm port-label" fill="${SILK_DIM}">${esc(c.label)}</text>
  </g>`;
}

function header(h: Header, index: number, interactive: boolean): string {
  const hb = headerBox(h);
  let pins = '';
  for (let rI = 0; rI < h.rows; rI++) {
    for (let cI = 0; cI < h.cols; cI++) {
      const px = h.x + 12 + cI * 17;
      const py = h.y + 12 + rI * 17;
      pins += `<rect x="${px - 5}" y="${py - 5}" width="10" height="10" rx="2" fill="#101215" stroke="rgba(233,231,223,.2)"/><rect x="${px - 2}" y="${py - 2}" width="4" height="4" fill="${COPPER}"/>`;
    }
  }
  const instrument = /XADC/.test(h.label) ? 'analog' : /PMOD|^J[A-E]$/.test(h.label) ? 'pmod' : 'gpio';
  const labelX = h.vertical ? h.x + hb.w / 2 : h.x + 2;
  return `<g ${portAttrs(`${slug(h.label)}-${index}`, h.label, instrument, interactive, false)}>
    <title>${esc(h.label)} — ${esc(INSTRUMENT_NAME[instrument])} (click to connect/disconnect)</title>
    <rect class="port-ring" x="${hb.x - 6}" y="${hb.y - 6}" width="${hb.w + 12}" height="${hb.h + 12}" rx="10"/>
    <rect x="${hb.x}" y="${hb.y}" width="${hb.w}" height="${hb.h}" rx="5" fill="rgba(0,0,0,.45)" stroke="rgba(233,231,223,.22)"/>${pins}
    <circle class="port-dot" cx="${hb.x + hb.w + 1}" cy="${hb.y - 1}" r="5"/>
    <text x="${labelX}" y="${h.y - 10}" ${h.vertical ? 'text-anchor="middle"' : ''} class="pcb-silk-sm port-label" fill="${SILK_DIM}">${esc(h.label)}</text>
  </g>`;
}

function esp32(x: number, y: number): string {
  let meander = '';
  for (let i = 0; i < 6; i++) meander += `<path d="M${x + 12 + i * 15} ${y + 8} v18 h9 v-18" fill="none" stroke="${COPPER}" stroke-width="2.4"/>`;
  return `<g><text x="${x + 52}" y="${y - 10}" text-anchor="middle" class="pcb-silk-sm" fill="${SILK_DIM}">ESP32 WIFI/BT</text>
    <rect x="${x}" y="${y}" width="104" height="128" rx="6" fill="#14161a" stroke="#4a5058"/>${meander}
    <rect x="${x + 14}" y="${y + 42}" width="76" height="52" rx="5" fill="url(#pcb-metal)" stroke="#5b6169"/>
    <text x="${x + 52}" y="${y + 72}" text-anchor="middle" class="pcb-mem-name" fill="#2b2f36">ESP32</text>
    <text x="${x + 52}" y="${y + 112}" text-anchor="middle" class="pcb-silk-sm" fill="${SILK_DIM}">WIFI · BT</text></g>`;
}

function sevenSeg(board: BoardDef, v: PcbVisual, interactive: boolean): string {
  if (!board.sevenSegDigits) return '';
  const dw = board.sevenSegDigits > 4 ? 46 : 56, gap = board.sevenSegDigits > 4 ? 8 : 10;
  const totalW = board.sevenSegDigits * dw + (board.sevenSegDigits - 1) * gap + 28;
  const x = v.rows.hexX, y = v.rows.hexY;
  let digits = '';
  for (let i = 0; i < board.sevenSegDigits; i++) {
    const idx = board.sevenSegDigits - 1 - i;
    const dx = x + 14 + i * (dw + gap);
    digits += `<rect x="${dx}" y="${y + 12}" width="${dw}" height="76" rx="8" fill="#120608" stroke="rgba(248,113,113,.35)"/>
      <text ${interactive ? `id="hex${idx}"` : ''} x="${dx + dw / 2}" y="${y + 70}" text-anchor="middle" class="pcb-hex-digit${idx > 1 ? ' off' : ''}">${idx > 1 ? '8' : '0'}</text>
      <text x="${dx + dw / 2}" y="${y + 106}" text-anchor="middle" class="pcb-silk-sm" fill="${SILK_DIM}">HEX${idx}</text>`;
  }
  return `<g><rect x="${x}" y="${y}" width="${totalW}" height="100" rx="10" fill="#0a0b0d" stroke="rgba(233,231,223,.2)"/>${digits}</g>`;
}

function ledRow(board: BoardDef, v: PcbVisual, interactive: boolean): string {
  let out = '';
  const spacing = board.leds > 6 ? 44 : 52;
  for (let i = board.leds - 1; i >= 0; i--) {
    const pos = board.leds - 1 - i;
    const x = v.rows.ledX + pos * spacing;
    const y = v.rows.ledY;
    out += `<g ${interactive ? `id="led${i}"` : ''} class="pcb-led" style="--led:${v.led}">
      <rect x="${x - 13}" y="${y - 11}" width="26" height="22" rx="5" fill="#14161a" stroke="rgba(233,231,223,.28)"/>
      <circle class="led-lens" cx="${x}" cy="${y}" r="7.5"/>
      <text x="${x}" y="${y + 30}" text-anchor="middle" class="pcb-silk-sm" fill="${SILK_DIM}">${board.ledPrefix}${i}</text></g>`;
  }
  const rgbStart = v.rows.rgbX ?? v.rows.ledX + board.leds * spacing + 22;
  for (let i = 0; i < board.rgbLeds; i++) {
    const x = rgbStart + i * 56;
    const y = v.rows.ledY;
    out += `<g class="pcb-rgb">
      <rect x="${x - 15}" y="${y - 15}" width="30" height="30" rx="7" fill="#e8e6df" stroke="rgba(233,231,223,.4)"/>
      <rect class="rgb-lens" x="${x - 10}" y="${y - 10}" width="20" height="20" rx="5" fill="url(#pcb-rgbgrad)"/>
      <text x="${x}" y="${y + 32}" text-anchor="middle" class="pcb-silk-sm" fill="${SILK_DIM}">RGB${board.rgbLeds > 1 ? i : ''}</text></g>`;
  }
  return out;
}

function switchRow(board: BoardDef, v: PcbVisual, interactive: boolean): string {
  if (!board.switches) return '';
  let out = `<text x="${v.rows.swX - 14}" y="${v.rows.swY - 16}" class="pcb-silk-sm" fill="${SILK_DIM}">SW[${board.switches - 1}:0]</text>`;
  const spacing = board.switches > 6 ? 46 : 56;
  for (let i = board.switches - 1; i >= 0; i--) {
    const pos = board.switches - 1 - i;
    const x = v.rows.swX + pos * spacing;
    const y = v.rows.swY;
    out += `<g class="pcb-sw" data-sw="${i}" ${interactive ? `tabindex="0" role="switch" aria-checked="false" aria-label="Slide switch SW${i}"` : ''}>
      <title>SW${i} — slide switch</title>
      <rect class="sw-body" x="${x - 16}" y="${y}" width="32" height="58" rx="8" fill="#101215" stroke="#4a5058"/>
      <rect x="${x - 10}" y="${y + 6}" width="20" height="46" rx="5" fill="#050607"/>
      <rect class="sw-act" x="${x - 11}" y="${y + 30}" width="22" height="22" rx="5"/>
      <text x="${x}" y="${y + 76}" text-anchor="middle" class="pcb-silk-sm" fill="${SILK_DIM}">SW${i}</text></g>`;
  }
  return out;
}

function keyRow(board: BoardDef, v: PcbVisual, interactive: boolean): string {
  let out = `<text x="${v.rows.keyX - 14}" y="${v.rows.keyY - 16}" class="pcb-silk-sm" fill="${SILK_DIM}">${board.keyPrefix}[${board.keys - 1}:0] · MOMENTARY</text>`;
  for (let i = board.keys - 1; i >= 0; i--) {
    const pos = board.keys - 1 - i;
    const x = v.rows.keyX + pos * 64;
    const y = v.rows.keyY;
    out += `<g class="pcb-key" data-key="${i}" ${interactive ? `tabindex="0" role="button" aria-pressed="false" aria-label="Push button ${board.keyPrefix}${i} (momentary)"` : ''}>
      <title>${board.keyPrefix}${i} — momentary push button</title>
      <rect class="key-body" x="${x - 22}" y="${y + 4}" width="44" height="44" rx="9" fill="#14161a" stroke="#4a5058"/>
      <circle class="key-cap" cx="${x}" cy="${y + 26}" r="14" fill="#2b2f36" stroke="${v.accent}" stroke-width="1.6"/>
      <circle class="key-glint" cx="${x - 4}" cy="${y + 21}" r="4.5" fill="rgba(255,255,255,.4)"/>
      <text x="${x}" y="${y + 68}" text-anchor="middle" class="pcb-silk-sm" fill="${SILK_DIM}">${board.keyPrefix}${i}</text></g>`;
  }
  return out;
}

export function renderBoardPcb(board: BoardDef, opts: { interactive?: boolean } = {}): string {
  const interactive = opts.interactive !== false;
  const v = VISUALS[board.id] ?? VISUALS.zybo20;
  const holes = [[34, 34], [W - 34, 34], [34, v.h - 34], [W - 34, v.h - 34]]
    .map(([x, y]) => `<g><circle cx="${x}" cy="${y}" r="17" fill="none" stroke="rgba(233,231,223,.25)"/><circle cx="${x}" cy="${y}" r="12" fill="rgba(0,0,0,.55)" stroke="${COPPER}" stroke-width="2.2"/><circle cx="${x}" cy="${y}" r="6" fill="#050607" stroke="rgba(233,231,223,.3)"/></g>`)
    .join('');
  const fiducials = [[W - 60, v.h - 112], [W - 120, 112]]
    .map(([x, y]) => `<g><circle cx="${x}" cy="${y}" r="7" fill="none" stroke="${SILK_DIM}"/><circle cx="${x}" cy="${y}" r="3" fill="${COPPER}"/></g>`)
    .join('');

  return `<svg class="pcb-svg" viewBox="0 0 ${W} ${v.h}" role="img" aria-label="${esc(board.name)} printed circuit board with interactive switches, push buttons, LEDs, and connectable ports">
  <defs>
    <linearGradient id="pcb-sub" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${SUB1}"/><stop offset=".55" stop-color="${SUB2}"/><stop offset="1" stop-color="${SUB1}"/>
    </linearGradient>
    <linearGradient id="pcb-chipgrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#262b33"/><stop offset=".5" stop-color="#12151a"/><stop offset="1" stop-color="#1b2027"/>
    </linearGradient>
    <linearGradient id="pcb-metal" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#cfd3d9"/><stop offset=".45" stop-color="#878d96"/><stop offset=".55" stop-color="#b8bcc2"/><stop offset="1" stop-color="#6e747d"/>
    </linearGradient>
    <linearGradient id="pcb-rgbgrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#f43f5e"/><stop offset=".5" stop-color="#f59e0b"/><stop offset="1" stop-color="#38bdf8"/>
    </linearGradient>
    <pattern id="pcb-pour" width="22" height="22" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <line x1="0" y1="0" x2="0" y2="22" stroke="${TRACE}" stroke-width="3" opacity=".05"/>
    </pattern>
    <clipPath id="pcb-clip"><rect x="6" y="6" width="${W - 12}" height="${v.h - 12}" rx="24"/></clipPath>
  </defs>
  <rect x="6" y="6" width="${W - 12}" height="${v.h - 12}" rx="24" fill="url(#pcb-sub)" stroke="${EDGE}" stroke-width="2"/>
  <g clip-path="url(#pcb-clip)">
    ${routing(v)}
    <rect x="22" y="22" width="${W - 44}" height="${v.h - 44}" rx="18" fill="none" stroke="rgba(233,231,223,.28)" stroke-width="1.1"/>
  </g>
  ${holes}${fiducials}
  ${v.connectors.map((c, i) => connector(c, i, interactive)).join('')}
  ${v.headers.map((h, i) => header(h, i, interactive)).join('')}
  ${v.mem.map((m) => memChip(m)).join('')}
  ${v.esp32 ? esp32(v.esp32.x, v.esp32.y) : ''}
  ${v.lcdFpc ? `<g><text x="${v.lcdFpc.x}" y="${v.lcdFpc.y - 10}" class="pcb-silk-sm" fill="${SILK_DIM}">${esc(v.lcdFpc.label)}</text><rect x="${v.lcdFpc.x}" y="${v.lcdFpc.y}" width="150" height="34" rx="5" fill="#d8d5cc" stroke="#8a877c"/><rect x="${v.lcdFpc.x + 8}" y="${v.lcdFpc.y + 8}" width="134" height="18" fill="#23262b"/>${Array.from({ length: 20 }, (_, i) => `<rect x="${v.lcdFpc!.x + 14 + i * 6.4}" y="${v.lcdFpc!.y + 10}" width="2.6" height="14" fill="${COPPER}"/>`).join('')}</g>` : ''}
  ${passives(board, v)}
  <text x="44" y="130" class="pcb-title" ${v.title.length > 12 ? 'font-size="26"' : ''} fill="${SILK}">${esc(v.title)}</text>
  <text x="44" y="154" class="pcb-subtitle" fill="${SILK_DIM}">${esc(v.subtitle)}</text>
  <text x="44" y="176" class="pcb-silk-sm" fill="${v.accent}">${esc(v.rev)}</text>
  ${mainChip(board, v)}
  ${sevenSeg(board, v, interactive)}
  ${v.notes.map((n) => `<text x="${n.x}" y="${n.y}" class="pcb-silk-sm" fill="${SILK_DIM}">${esc(n.text)}</text>`).join('')}
  ${ledRow(board, v, interactive)}
  ${switchRow(board, v, interactive)}
  ${keyRow(board, v, interactive)}
  <text x="${W - 72}" y="${v.h - 20}" text-anchor="end" class="pcb-silk-sm" fill="${SILK_DIM}">vhdlcodes · virtual lab · emulation</text>
</svg>`;
}
