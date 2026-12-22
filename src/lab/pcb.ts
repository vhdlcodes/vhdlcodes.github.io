/**
 * PCB artwork for the virtual boards.
 *
 * Original SVG illustration inspired by each real board's layout, substrate
 * colour, silkscreen, connectors, memory chips, and header placement — no
 * photographs, no vendor logos. Generated from board data so every board in
 * the roster renders as a detailed printed circuit board: copper traces and
 * vias, ground-pour texture, main FPGA/SoC package, DDR/flash/SRAM chips,
 * connectors, pin headers, crystal, passives, mounting holes — with the
 * interactive switches, push buttons, LEDs, RGB LEDs, and seven-segment
 * displays integrated into the PCB layout.
 *
 * Interactive elements keep the ids/classes the Lab script drives:
 *   #led{i} (.pcb-led, toggles .on), #hex{i} (seven-seg digit text),
 *   [data-sw] slide switches (role=switch), [data-key] push buttons.
 */

import type { BoardDef } from './boards';

interface Connector {
  type: 'hdmi' | 'usb-micro' | 'usb-c' | 'usb-a' | 'ethernet' | 'vga' | 'audio3' | 'barrel' | 'sd' | 'microsd' | 'ps2' | 'rs232' | 'pcam' | 'jack';
  label: string;
  x: number;
  /** top edge (default) or right edge */
  edge?: 'top' | 'right';
  y?: number;
}

interface MemChip {
  label: string;
  sub: string;
  x: number;
  y: number;
  w: number;
  h: number;
  pkg: 'bga' | 'tsop' | 'soic' | 'qfn';
}

interface Header {
  label: string;
  x: number;
  y: number;
  cols: number;
  rows: number;
  vertical?: boolean;
}

interface PcbVisual {
  h: number;
  sub1: string;
  sub2: string;
  edge: string;
  silk: string;
  silkDim: string;
  accent: string;
  trace: string;
  led: string;
  title: string;
  subtitle: string;
  rev: string;
  chip: { x: number; y: number; s: number; pkg: 'bga' | 'qfp' };
  connectors: Connector[];
  mem: MemChip[];
  headers: Header[];
  notes: { text: string; x: number; y: number; size?: number; anchor?: string }[];
  esp32?: { x: number; y: number };
  lcdFpc?: { x: number; y: number; label: string };
  rows: { ledX: number; ledY: number; swX: number; swY: number; keyX: number; keyY: number; hexX: number; hexY: number };
}

const W = 920;

const VISUALS: Record<string, PcbVisual> = {
  de1: {
    h: 660, sub1: '#0d5aa6', sub2: '#073d73', edge: '#38bdf8', silk: '#ffffff', silkDim: 'rgba(255,255,255,.72)',
    accent: '#7dd3fc', trace: '#9fd8f7', led: '#f87171',
    title: 'DE1', subtitle: 'CYCLONE II STARTER BOARD', rev: 'REV 2.0 · VIRTUAL LAB',
    chip: { x: 330, y: 300, s: 196, pkg: 'bga' },
    connectors: [
      { type: 'usb-a', label: 'USB BLASTER', x: 52 },
      { type: 'barrel', label: 'DC 7.5V', x: 150 },
      { type: 'vga', label: 'VGA OUT', x: 238 },
      { type: 'rs232', label: 'RS-232', x: 386 },
      { type: 'ps2', label: 'PS/2', x: 500 },
      { type: 'audio3', label: 'MIC · LINE IN · LINE OUT', x: 586 },
      { type: 'sd', label: 'SD CARD', x: 772 },
    ],
    mem: [
      { label: 'SDRAM', sub: '8 MB', x: 560, y: 250, w: 150, h: 52, pkg: 'tsop' },
      { label: 'SRAM', sub: '512 KB', x: 560, y: 322, w: 150, h: 52, pkg: 'tsop' },
      { label: 'FLASH', sub: '4 MB NOR', x: 560, y: 394, w: 118, h: 52, pkg: 'tsop' },
      { label: 'EPCS4', sub: 'CONFIG', x: 120, y: 392, w: 74, h: 34, pkg: 'soic' },
    ],
    headers: [
      { label: 'GPIO_0', x: 852, y: 150, cols: 2, rows: 20, vertical: true },
      { label: 'GPIO_1', x: 806, y: 150, cols: 2, rows: 20, vertical: true },
    ],
    notes: [
      { text: 'CLOCK_50 · CLOCK_27 · CLOCK_24', x: 120, y: 250, size: 11 },
      { text: 'AUDIO CODEC WM8731', x: 120, y: 452, size: 11 },
      { text: 'LEDR[9:0] RED · LEDG GREEN', x: 44, y: 492, size: 11 },
    ],
    rows: { ledX: 56, ledY: 512, swX: 56, swY: 548, keyX: 620, keyY: 548, hexX: 548, hexY: 128 },
  },
  de1soc: {
    h: 660, sub1: '#0d5aa6', sub2: '#073d73', edge: '#38bdf8', silk: '#ffffff', silkDim: 'rgba(255,255,255,.72)',
    accent: '#7dd3fc', trace: '#9fd8f7', led: '#f87171',
    title: 'DE1-SoC', subtitle: 'CYCLONE V SoC · ARM HPS', rev: 'REV F · VIRTUAL LAB',
    chip: { x: 330, y: 300, s: 196, pkg: 'bga' },
    connectors: [
      { type: 'usb-a', label: 'USB HOST ×2', x: 52 },
      { type: 'ethernet', label: 'GbE', x: 196 },
      { type: 'vga', label: 'VGA OUT', x: 330 },
      { type: 'audio3', label: 'MIC · LINE IN · LINE OUT', x: 478 },
      { type: 'usb-micro', label: 'USB UART', x: 676 },
      { type: 'microsd', label: 'microSD', x: 772 },
    ],
    mem: [
      { label: 'DDR3 HPS', sub: '1 GB', x: 556, y: 252, w: 132, h: 62, pkg: 'bga' },
      { label: 'SDRAM FPGA', sub: '64 MB', x: 556, y: 334, w: 150, h: 52, pkg: 'tsop' },
      { label: 'QSPI', sub: '128 MB OPT', x: 556, y: 406, w: 74, h: 34, pkg: 'soic' },
    ],
    headers: [
      { label: 'GPIO_0', x: 852, y: 150, cols: 2, rows: 20, vertical: true },
      { label: 'GPIO_1', x: 806, y: 150, cols: 2, rows: 20, vertical: true },
    ],
    notes: [
      { text: 'HPS · ARM CORTEX-A9 ×2', x: 120, y: 250, size: 11 },
      { text: 'ADC · IR · GSENSOR', x: 120, y: 452, size: 11 },
      { text: 'LEDR[9:0]', x: 44, y: 492, size: 11 },
    ],
    rows: { ledX: 56, ledY: 512, swX: 56, swY: 548, keyX: 620, keyY: 548, hexX: 452, hexY: 128 },
  },
  zybo20: {
    h: 620, sub1: '#1b1c20', sub2: '#0a0b0d', edge: '#f59e0b', silk: '#f5f0e6', silkDim: 'rgba(245,240,230,.62)',
    accent: '#f59e0b', trace: '#d9a441', led: '#4ade80',
    title: 'ZYBO Z7-20', subtitle: 'ZYNQ-7000 · ARM + FPGA', rev: 'REV B · VIRTUAL LAB',
    chip: { x: 372, y: 292, s: 190, pkg: 'bga' },
    connectors: [
      { type: 'barrel', label: '5V DC', x: 48 },
      { type: 'usb-micro', label: 'PROG UART', x: 128 },
      { type: 'ethernet', label: 'GbE', x: 228 },
      { type: 'usb-a', label: 'USB OTG', x: 362 },
      { type: 'hdmi', label: 'HDMI IN', x: 472 },
      { type: 'hdmi', label: 'HDMI OUT', x: 592 },
      { type: 'pcam', label: 'PCAM CSI-2', x: 712 },
      { type: 'jack', label: 'AUDIO', x: 826 },
    ],
    mem: [
      { label: 'DDR3L', sub: '1 GB · 32-BIT', x: 596, y: 238, w: 128, h: 64, pkg: 'bga' },
      { label: 'DDR3L', sub: '1066 MT/s', x: 596, y: 316, w: 128, h: 64, pkg: 'bga' },
      { label: 'QSPI', sub: '16 MB', x: 150, y: 352, w: 74, h: 34, pkg: 'soic' },
      { label: 'microSD', sub: 'BOOT', x: 742, y: 404, w: 86, h: 40, pkg: 'qfn' },
    ],
    headers: [
      { label: 'JA', x: 120, y: 470, cols: 6, rows: 2 },
      { label: 'JB', x: 252, y: 470, cols: 6, rows: 2 },
      { label: 'JC', x: 384, y: 470, cols: 6, rows: 2 },
      { label: 'JD', x: 516, y: 470, cols: 6, rows: 2 },
      { label: 'JE', x: 648, y: 470, cols: 6, rows: 2 },
      { label: 'XADC', x: 780, y: 470, cols: 6, rows: 2 },
    ],
    notes: [
      { text: 'PS · ARM CORTEX-A9 ×2', x: 120, y: 238, size: 11 },
    ],
    rows: { ledX: 56, ledY: 428, swX: 56, swY: 532, keyX: 330, keyY: 532, hexX: 0, hexY: 0 },
  },
  zybo10: {
    h: 620, sub1: '#1b1c20', sub2: '#0a0b0d', edge: '#f59e0b', silk: '#f5f0e6', silkDim: 'rgba(245,240,230,.62)',
    accent: '#f59e0b', trace: '#d9a441', led: '#4ade80',
    title: 'ZYBO Z7-10', subtitle: 'ZYNQ-7000 · ARM + FPGA', rev: 'REV B · VIRTUAL LAB',
    chip: { x: 372, y: 292, s: 190, pkg: 'bga' },
    connectors: [
      { type: 'barrel', label: '5V DC', x: 48 },
      { type: 'usb-micro', label: 'PROG UART', x: 128 },
      { type: 'ethernet', label: 'GbE', x: 228 },
      { type: 'usb-a', label: 'USB OTG', x: 362 },
      { type: 'hdmi', label: 'HDMI IN', x: 472 },
      { type: 'hdmi', label: 'HDMI OUT', x: 592 },
      { type: 'pcam', label: 'PCAM CSI-2', x: 712 },
      { type: 'jack', label: 'AUDIO', x: 826 },
    ],
    mem: [
      { label: 'DDR3L', sub: '1 GB · 32-BIT', x: 596, y: 238, w: 128, h: 64, pkg: 'bga' },
      { label: 'DDR3L', sub: '1066 MT/s', x: 596, y: 316, w: 128, h: 64, pkg: 'bga' },
      { label: 'QSPI', sub: '16 MB', x: 150, y: 352, w: 74, h: 34, pkg: 'soic' },
      { label: 'microSD', sub: 'BOOT', x: 742, y: 404, w: 86, h: 40, pkg: 'qfn' },
    ],
    headers: [
      { label: 'JA', x: 120, y: 470, cols: 6, rows: 2 },
      { label: 'JB', x: 252, y: 470, cols: 6, rows: 2 },
      { label: 'JC', x: 384, y: 470, cols: 6, rows: 2 },
      { label: 'JD', x: 516, y: 470, cols: 6, rows: 2 },
      { label: 'JE', x: 648, y: 470, cols: 6, rows: 2 },
      { label: 'XADC', x: 780, y: 470, cols: 6, rows: 2 },
    ],
    notes: [
      { text: 'PS · ARM CORTEX-A9 ×2', x: 120, y: 238, size: 11 },
    ],
    rows: { ledX: 56, ledY: 428, swX: 56, swY: 532, keyX: 330, keyY: 532, hexX: 0, hexY: 0 },
  },
  zybo: {
    h: 620, sub1: '#1b1c20', sub2: '#0a0b0d', edge: '#f59e0b', silk: '#f5f0e6', silkDim: 'rgba(245,240,230,.62)',
    accent: '#f59e0b', trace: '#d9a441', led: '#4ade80',
    title: 'ZYBO', subtitle: 'ZYNQ-7000 · ORIGINAL', rev: 'VIRTUAL LAB',
    chip: { x: 372, y: 292, s: 190, pkg: 'bga' },
    connectors: [
      { type: 'barrel', label: '5V DC', x: 48 },
      { type: 'usb-micro', label: 'PROG UART', x: 128 },
      { type: 'ethernet', label: 'GbE', x: 228 },
      { type: 'usb-a', label: 'USB OTG', x: 362 },
      { type: 'hdmi', label: 'HDMI IN', x: 472 },
      { type: 'hdmi', label: 'HDMI OUT', x: 592 },
      { type: 'vga', label: 'VGA', x: 712 },
      { type: 'jack', label: 'AUDIO', x: 838 },
    ],
    mem: [
      { label: 'DDR3', sub: '512 MB', x: 596, y: 238, w: 128, h: 64, pkg: 'bga' },
      { label: 'QSPI', sub: '16 MB', x: 150, y: 352, w: 74, h: 34, pkg: 'soic' },
      { label: 'microSD', sub: 'BOOT', x: 742, y: 404, w: 86, h: 40, pkg: 'qfn' },
    ],
    headers: [
      { label: 'JA', x: 120, y: 470, cols: 6, rows: 2 },
      { label: 'JB', x: 252, y: 470, cols: 6, rows: 2 },
      { label: 'JC', x: 384, y: 470, cols: 6, rows: 2 },
      { label: 'JD', x: 516, y: 470, cols: 6, rows: 2 },
      { label: 'JE', x: 648, y: 470, cols: 6, rows: 2 },
      { label: 'XADC', x: 780, y: 470, cols: 6, rows: 2 },
    ],
    notes: [
      { text: 'PS · ARM CORTEX-A9 ×2', x: 120, y: 238, size: 11 },
    ],
    rows: { ledX: 56, ledY: 428, swX: 56, swY: 532, keyX: 330, keyY: 532, hexX: 0, hexY: 0 },
  },
  artya7: {
    h: 620, sub1: '#191a1e', sub2: '#0a0b0d', edge: '#ef4444', silk: '#ffffff', silkDim: 'rgba(255,255,255,.62)',
    accent: '#ef4444', trace: '#c0564f', led: '#4ade80',
    title: 'ARTY A7-100T', subtitle: 'ARTIX-7 · XC7A100T', rev: 'REV E · VIRTUAL LAB',
    chip: { x: 400, y: 296, s: 190, pkg: 'bga' },
    connectors: [
      { type: 'barrel', label: '7–15V DC', x: 48 },
      { type: 'usb-micro', label: 'PROG UART', x: 140 },
      { type: 'ethernet', label: '10/100 ETH', x: 252 },
      { type: 'usb-a', label: 'USB HOST', x: 386 },
      { type: 'jack', label: 'RESET', x: 500 },
    ],
    mem: [
      { label: 'DDR3L', sub: '256 MB · 16-BIT', x: 624, y: 250, w: 128, h: 64, pkg: 'bga' },
      { label: 'QSPI', sub: '16 MB', x: 624, y: 340, w: 74, h: 34, pkg: 'soic' },
      { label: 'XADC', sub: 'ANALOG', x: 150, y: 336, w: 74, h: 34, pkg: 'qfn' },
    ],
    headers: [
      { label: 'CHIPKIT TOP', x: 560, y: 108, cols: 18, rows: 2 },
      { label: 'CHIPKIT BOT', x: 560, y: 404, cols: 18, rows: 2 },
      { label: 'JA', x: 120, y: 470, cols: 6, rows: 2 },
      { label: 'JB', x: 252, y: 470, cols: 6, rows: 2 },
      { label: 'JC', x: 384, y: 470, cols: 6, rows: 2 },
      { label: 'JD', x: 516, y: 470, cols: 6, rows: 2 },
    ],
    notes: [
      { text: '100 MHz OSC', x: 150, y: 238, size: 11 },
    ],
    rows: { ledX: 56, ledY: 428, swX: 56, swY: 532, keyX: 330, keyY: 532, hexX: 0, hexY: 0 },
  },
  icebreaker: {
    h: 540, sub1: '#12161c', sub2: '#080a0e', edge: '#2dd4bf', silk: '#e8f6f3', silkDim: 'rgba(232,246,243,.6)',
    accent: '#2dd4bf', trace: '#3aa79a', led: '#4ade80',
    title: 'iCEBreaker', subtitle: 'iCE40 UP5K · OPEN HARDWARE', rev: 'V1.0E · VIRTUAL LAB',
    chip: { x: 420, y: 272, s: 158, pkg: 'qfp' },
    connectors: [
      { type: 'usb-c', label: 'USB-C', x: 64 },
      { type: 'jack', label: 'RESET', x: 180 },
    ],
    mem: [
      { label: 'SPI FLASH', sub: '16 MB', x: 620, y: 220, w: 74, h: 34, pkg: 'soic' },
      { label: 'SPRAM', sub: '1 Mbit IN-PKG', x: 620, y: 282, w: 96, h: 40, pkg: 'qfn' },
      { label: 'FTDI', sub: 'USB SERIAL', x: 150, y: 300, w: 84, h: 44, pkg: 'qfn' },
    ],
    headers: [
      { label: 'PMOD 1A', x: 700, y: 360, cols: 6, rows: 2 },
      { label: 'PMOD 1B', x: 700, y: 420, cols: 6, rows: 2 },
      { label: 'PMOD 2', x: 96, y: 452, cols: 6, rows: 2 },
      { label: 'GPIO', x: 560, y: 108, cols: 16, rows: 2 },
    ],
    notes: [
      { text: '12 MHz OSC', x: 150, y: 220, size: 11 },
      { text: 'BTN · LED · RGB', x: 44, y: 372, size: 11 },
      { text: 'PMOD ×3', x: 700, y: 348, size: 11 },
    ],
    rows: { ledX: 56, ledY: 396, swX: 56, swY: 452, keyX: 300, keyY: 452, hexX: 0, hexY: 0 },
  },
  ulx3s: {
    h: 600, sub1: '#14181a', sub2: '#090b0c', edge: '#84cc16', silk: '#f2f7e8', silkDim: 'rgba(242,247,232,.6)',
    accent: '#84cc16', trace: '#7ba23f', led: '#a3e635',
    title: 'ULX3S', subtitle: 'ECP5 · OPEN HARDWARE', rev: 'V3.1 · VIRTUAL LAB',
    chip: { x: 400, y: 292, s: 182, pkg: 'bga' },
    connectors: [
      { type: 'usb-c', label: 'USB-C OTG', x: 56 },
      { type: 'hdmi', label: 'HDMI OUT', x: 180 },
      { type: 'microsd', label: 'microSD', x: 316 },
      { type: 'jack', label: 'AUDIO', x: 424 },
      { type: 'usb-micro', label: 'USB SERIAL', x: 520 },
    ],
    mem: [
      { label: 'SDRAM', sub: '32 MB', x: 600, y: 338, w: 150, h: 52, pkg: 'tsop' },
      { label: 'SPI FLASH', sub: 'CONFIG', x: 624, y: 406, w: 74, h: 34, pkg: 'soic' },
    ],
    headers: [
      { label: 'GPIO HDR', x: 600, y: 108, cols: 16, rows: 2 },
      { label: 'GPIO HDR', x: 600, y: 452, cols: 16, rows: 2 },
    ],
    notes: [
      { text: '25 MHz OSC', x: 150, y: 238, size: 11 },
      { text: 'LED[7:0] · BTN ×6 · DIP ×4', x: 44, y: 432, size: 11 },
      { text: 'ESP32 WIFI/BT', x: 742, y: 176, size: 11 },
    ],
    esp32: { x: 726, y: 188 },
    rows: { ledX: 56, ledY: 456, swX: 56, swY: 512, keyX: 330, keyY: 512, hexX: 0, hexY: 0 },
  },
  tangnano9k: {
    h: 470, sub1: '#17181c', sub2: '#0a0b0d', edge: '#f43f5e', silk: '#ffffff', silkDim: 'rgba(255,255,255,.62)',
    accent: '#fb7185', trace: '#b04a5e', led: '#93c5fd',
    title: 'TANG NANO 9K', subtitle: 'GW1NR-9 · LITTLEBEE', rev: 'VIRTUAL LAB',
    chip: { x: 420, y: 238, s: 152, pkg: 'qfp' },
    connectors: [
      { type: 'usb-c', label: 'USB-C', x: 56 },
      { type: 'hdmi', label: 'HDMI OUT', x: 720 },
    ],
    mem: [
      { label: 'SPI FLASH', sub: '32 Mbit', x: 620, y: 248, w: 74, h: 34, pkg: 'soic' },
      { label: 'BL702', sub: 'USB JTAG/UART', x: 130, y: 258, w: 84, h: 44, pkg: 'qfn' },
    ],
    headers: [
      { label: 'HDR 2×20', x: 240, y: 92, cols: 20, rows: 1 },
      { label: 'HDR 2×20', x: 240, y: 392, cols: 20, rows: 1 },
    ],
    notes: [
      { text: '27 MHz OSC', x: 150, y: 210, size: 11 },
      { text: 'LED[5:0] · BTN ×2', x: 44, y: 322, size: 11 },
      { text: 'PSRAM EMBEDDED', x: 620, y: 210, size: 11 },
    ],
    lcdFpc: { x: 596, y: 120, label: 'RGB LCD FPC' },
    rows: { ledX: 56, ledY: 336, swX: 56, swY: 392, keyX: 656, keyY: 316, hexX: 0, hexY: 0 },
  },
  tangnano20k: {
    h: 470, sub1: '#17181c', sub2: '#0a0b0d', edge: '#f43f5e', silk: '#ffffff', silkDim: 'rgba(255,255,255,.62)',
    accent: '#fb7185', trace: '#b04a5e', led: '#93c5fd',
    title: 'TANG NANO 20K', subtitle: 'GW2AR-18 · ARORA', rev: 'VIRTUAL LAB',
    chip: { x: 420, y: 238, s: 152, pkg: 'qfp' },
    connectors: [
      { type: 'usb-c', label: 'USB-C', x: 56 },
      { type: 'hdmi', label: 'HDMI OUT', x: 720 },
      { type: 'microsd', label: 'microSD', x: 180 },
    ],
    mem: [
      { label: 'SPI FLASH', sub: '64 Mbit', x: 620, y: 248, w: 74, h: 34, pkg: 'soic' },
      { label: 'BL616', sub: 'USB JTAG/UART', x: 130, y: 258, w: 84, h: 44, pkg: 'qfn' },
    ],
    headers: [
      { label: 'HDR 2×20', x: 240, y: 92, cols: 20, rows: 1 },
      { label: 'HDR 2×20', x: 240, y: 392, cols: 20, rows: 1 },
    ],
    notes: [
      { text: '27 MHz OSC', x: 150, y: 210, size: 11 },
      { text: 'LED[5:0] · RGB · BTN ×2', x: 44, y: 322, size: 11 },
      { text: 'SDRAM EMBEDDED 64 Mbit', x: 596, y: 210, size: 11 },
    ],
    lcdFpc: { x: 596, y: 120, label: 'RGB LCD FPC' },
    rows: { ledX: 56, ledY: 336, swX: 56, swY: 392, keyX: 656, keyY: 316, hexX: 0, hexY: 0 },
  },
};

function hashSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function rng(seed: number) {
  let a = seed;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

function traces(v: PcbVisual, seed: number): string {
  const r = rng(seed);
  const cx = v.chip.x, cy = v.chip.y, half = v.chip.s / 2;
  let out = '';
  for (let i = 0; i < 46; i++) {
    const side = Math.floor(r() * 4);
    let x = cx, y = cy;
    if (side === 0) { x = cx - half + r() * v.chip.s; y = cy - half; }
    if (side === 1) { x = cx - half + r() * v.chip.s; y = cy + half; }
    if (side === 2) { x = cx - half; y = cy - half + r() * v.chip.s; }
    if (side === 3) { x = cx + half; y = cy - half + r() * v.chip.s; }
    const pts: [number, number][] = [[x, y]];
    let dx = side === 2 ? -1 : side === 3 ? 1 : 0;
    let dy = side === 0 ? -1 : side === 1 ? 1 : 0;
    const segs = 2 + Math.floor(r() * 3);
    for (let s = 0; s < segs; s++) {
      const len = 40 + r() * 150;
      x += dx * len; y += dy * len;
      x = Math.max(26, Math.min(W - 26, x));
      y = Math.max(84, Math.min(v.h - 30, y));
      pts.push([x, y]);
      // 45-degree bend, then turn
      const bend = 14 + r() * 26;
      const turn = r() > 0.5 ? 1 : -1;
      if (dx !== 0) { x += dx * bend; y += turn * bend; dy = turn; dx = 0; }
      else { y += dy * bend; x += turn * bend; dx = turn; dy = 0; }
      x = Math.max(26, Math.min(W - 26, x));
      y = Math.max(84, Math.min(v.h - 30, y));
      pts.push([x, y]);
    }
    const d = pts.map((p, j) => `${j === 0 ? 'M' : 'L'}${p[0].toFixed(0)} ${p[1].toFixed(0)}`).join(' ');
    out += `<path d="${d}" fill="none" stroke="${v.trace}" stroke-width="${(1.6 + r() * 1.6).toFixed(1)}" opacity="${(0.16 + r() * 0.22).toFixed(2)}" stroke-linejoin="round"/>`;
    const end = pts[pts.length - 1];
    out += `<circle cx="${end[0].toFixed(0)}" cy="${end[1].toFixed(0)}" r="3.4" fill="none" stroke="${v.trace}" stroke-width="1.6" opacity=".55"/><circle cx="${end[0].toFixed(0)}" cy="${end[1].toFixed(0)}" r="1.3" fill="${v.trace}" opacity=".7"/>`;
  }
  // differential pairs fanning from chip toward top connectors
  for (let i = 0; i < 5; i++) {
    const x0 = cx - 60 + i * 30;
    const x1 = 180 + i * 140;
    out += `<path d="M${x0} ${cy - half} C ${x0} ${cy - half - 70}, ${x1} 150, ${x1} 76" fill="none" stroke="${v.trace}" stroke-width="2" opacity=".3"/>`;
    out += `<path d="M${x0 + 7} ${cy - half} C ${x0 + 7} ${cy - half - 70}, ${x1 + 7} 150, ${x1 + 7} 76" fill="none" stroke="${v.trace}" stroke-width="2" opacity=".3"/>`;
  }
  return out;
}

function passives(v: PcbVisual, seed: number): string {
  const r = rng(seed ^ 0x9e3779b9);
  let out = '';
  // crystal oscillator near chip
  const xtalX = v.chip.x - v.chip.s / 2 - 74, xtalY = v.chip.y - 30;
  out += `<g><rect x="${xtalX}" y="${xtalY}" width="46" height="30" rx="9" fill="url(#pcb-metal)" stroke="rgba(0,0,0,.45)"/><text x="${xtalX + 23}" y="${xtalY + 19}" class="pcb-silk-sm" text-anchor="middle" fill="#334155">XTAL</text></g>`;
  // regulator + inductor top-left area
  out += `<g><rect x="52" y="196" width="40" height="52" rx="4" fill="#111827" stroke="rgba(255,255,255,.25)"/><rect x="58" y="186" width="28" height="12" fill="url(#pcb-metal)"/><circle cx="72" cy="206" r="4" fill="#374151"/><text x="52" y="264" class="pcb-silk-sm" fill="${v.silkDim}">PWR</text></g>`;
  out += `<g><rect x="104" y="202" width="34" height="34" rx="5" fill="#1f2937" stroke="rgba(255,255,255,.22)"/><path d="M110 219 h22 M121 208 v22" stroke="${v.accent}" stroke-width="2" opacity=".7"/></g>`;
  // scattered 0402/0603 passives + tantalum caps around chip
  for (let i = 0; i < 42; i++) {
    const ang = r() * Math.PI * 2;
    const rad = v.chip.s / 2 + 22 + r() * 90;
    const x = v.chip.x + Math.cos(ang) * rad;
    const y = v.chip.y + Math.sin(ang) * rad * 0.82;
    if (x < 34 || x > W - 44 || y < 96 || y > v.h - 150) continue;
    const rot = r() > 0.5 ? 90 : 0;
    if (r() > 0.78) {
      out += `<g transform="translate(${x.toFixed(0)} ${y.toFixed(0)})"><rect x="-7" y="-11" width="14" height="22" rx="3" fill="#92400e" stroke="rgba(0,0,0,.4)"/><rect x="-7" y="-11" width="14" height="5" fill="#f59e0b" opacity=".85"/></g>`;
    } else {
      out += `<g transform="translate(${x.toFixed(0)} ${y.toFixed(0)}) rotate(${rot})"><rect x="-8" y="-4" width="16" height="8" rx="1.5" fill="#111827" stroke="rgba(255,255,255,.28)"/><rect x="-8" y="-4" width="4" height="8" fill="#cbd5e1"/><rect x="4" y="-4" width="4" height="8" fill="#cbd5e1"/></g>`;
    }
  }
  return out;
}

function mainChip(board: BoardDef, v: PcbVisual): string {
  const { x, y, s, pkg } = v.chip;
  const x0 = x - s / 2, y0 = y - s / 2;
  let pins = '';
  if (pkg === 'qfp') {
    const n = 16;
    for (let i = 0; i < n; i++) {
      const t = x0 + 12 + (i * (s - 24)) / (n - 1);
      const u = y0 + 12 + (i * (s - 24)) / (n - 1);
      pins += `<rect x="${t - 2.4}" y="${y0 - 13}" width="4.8" height="14" fill="#cbd5e1"/><rect x="${t - 2.4}" y="${y0 + s - 1}" width="4.8" height="14" fill="#cbd5e1"/>`;
      pins += `<rect x="${x0 - 13}" y="${u - 2.4}" width="14" height="4.8" fill="#cbd5e1"/><rect x="${x0 + s - 1}" y="${u - 2.4}" width="14" height="4.8" fill="#cbd5e1"/>`;
    }
  } else {
    // BGA substrate + faint ball grid peeking at edges
    pins = `<rect x="${x0 - 12}" y="${y0 - 12}" width="${s + 24}" height="${s + 24}" rx="10" fill="#14532d" opacity=".55" stroke="rgba(255,255,255,.18)"/>`;
    for (let i = 0; i < 14; i++) {
      const t = x0 - 6 + (i * (s + 12)) / 13;
      pins += `<circle cx="${t}" cy="${y0 - 6}" r="2.6" fill="#d6b25e" opacity=".8"/><circle cx="${t}" cy="${y0 + s + 6}" r="2.6" fill="#d6b25e" opacity=".8"/>`;
      pins += `<circle cx="${x0 - 6}" cy="${t - x0 + y0}" r="2.6" fill="#d6b25e" opacity=".8"/><circle cx="${x0 + s + 6}" cy="${t - x0 + y0}" r="2.6" fill="#d6b25e" opacity=".8"/>`;
    }
  }
  return `<g class="pcb-chip">${pins}
    <rect x="${x0}" y="${y0}" width="${s}" height="${s}" rx="12" fill="url(#pcb-chipgrad)" stroke="#475569" stroke-width="1.4"/>
    <rect x="${x0 + 10}" y="${y0 + 10}" width="${s - 20}" height="${s - 20}" rx="8" fill="none" stroke="rgba(148,163,184,.32)"/>
    <circle cx="${x0 + 22}" cy="${y0 + 22}" r="5" fill="none" stroke="#94a3b8" stroke-width="1.6"/>
    <text x="${x}" y="${y - 16}" text-anchor="middle" class="pcb-chip-name">${esc(board.chip)}</text>
    <text x="${x}" y="${y + 8}" text-anchor="middle" class="pcb-chip-sub">${esc(board.chipSub.toUpperCase())}</text>
    <text x="${x}" y="${y + 32}" text-anchor="middle" class="pcb-chip-sub" fill="${v.accent}">● RUNNING</text>
    <text x="${x}" y="${y0 + s - 16}" text-anchor="middle" class="pcb-chip-sub" opacity=".65">vhdlcodes lab</text>
  </g>`;
}

function memChip(m: MemChip, v: PcbVisual): string {
  let pins = '';
  if (m.pkg === 'tsop') {
    const n = Math.floor(m.w / 11);
    for (let i = 0; i < n; i++) {
      const x = m.x + 7 + i * 11;
      pins += `<rect x="${x}" y="${m.y - 7}" width="4.6" height="8" fill="#cbd5e1"/><rect x="${x}" y="${m.y + m.h - 1}" width="4.6" height="8" fill="#cbd5e1"/>`;
    }
  } else if (m.pkg === 'soic') {
    for (let i = 0; i < 4; i++) {
      const y = m.y + 5 + i * ((m.h - 10) / 3);
      pins += `<rect x="${m.x - 8}" y="${y - 2.4}" width="9" height="4.8" fill="#cbd5e1"/><rect x="${m.x + m.w - 1}" y="${y - 2.4}" width="9" height="4.8" fill="#cbd5e1"/>`;
    }
  } else if (m.pkg === 'qfn') {
    const n = Math.floor(m.w / 12);
    for (let i = 0; i < n; i++) {
      const x = m.x + 6 + i * 12;
      pins += `<rect x="${x}" y="${m.y + m.h - 1}" width="5" height="6" fill="#cbd5e1"/>`;
    }
  }
  return `<g>${pins}
    <rect x="${m.x}" y="${m.y}" width="${m.w}" height="${m.h}" rx="5" fill="url(#pcb-chipgrad)" stroke="#475569"/>
    <circle cx="${m.x + 11}" cy="${m.y + 11}" r="3.4" fill="none" stroke="#94a3b8" stroke-width="1.3"/>
    <text x="${m.x + m.w / 2}" y="${m.y + m.h / 2 - 1}" text-anchor="middle" class="pcb-mem-name">${esc(m.label)}</text>
    <text x="${m.x + m.w / 2}" y="${m.y + m.h / 2 + 15}" text-anchor="middle" class="pcb-mem-sub" fill="${v.silkDim}">${esc(m.sub)}</text>
  </g>`;
}

function connector(c: Connector, v: PcbVisual): string {
  const x = c.x, y = 14;
  const label = `<text x="${x}" y="86" class="pcb-silk-sm" fill="${v.silkDim}">${esc(c.label)}</text>`;
  switch (c.type) {
    case 'hdmi':
      return `<g><rect x="${x}" y="${y}" width="104" height="42" rx="7" fill="url(#pcb-metal)" stroke="#64748b"/><rect x="${x + 10}" y="${y + 10}" width="84" height="22" rx="9" fill="#111827"/><rect x="${x + 18}" y="${y + 17}" width="68" height="7" rx="3" fill="#334155"/>${label}</g>`;
    case 'usb-c':
      return `<g><rect x="${x}" y="${y + 6}" width="76" height="30" rx="15" fill="url(#pcb-metal)" stroke="#64748b"/><rect x="${x + 12}" y="${y + 15}" width="52" height="12" rx="6" fill="#111827"/>${label}</g>`;
    case 'usb-micro':
      return `<g><path d="M${x} ${y + 34} L${x + 8} ${y + 6} H${x + 66} L${x + 74} ${y + 34} Z" fill="url(#pcb-metal)" stroke="#64748b"/><rect x="${x + 16}" y="${y + 16}" width="42" height="11" rx="3" fill="#111827"/>${label}</g>`;
    case 'usb-a':
      return `<g><rect x="${x}" y="${y}" width="92" height="44" rx="5" fill="url(#pcb-metal)" stroke="#64748b"/><rect x="${x + 9}" y="${y + 9}" width="74" height="26" rx="3" fill="#111827"/><rect x="${x + 14}" y="${y + 22}" width="64" height="9" fill="#2563eb"/>${label}</g>`;
    case 'ethernet':
      return `<g><rect x="${x}" y="${y - 4}" width="118" height="58" rx="6" fill="url(#pcb-metal)" stroke="#64748b"/><rect x="${x + 12}" y="${y + 8}" width="94" height="38" rx="4" fill="#0f172a"/>${Array.from({ length: 8 }, (_, i) => `<rect x="${x + 20 + i * 11}" y="${y + 10}" width="4" height="18" fill="#d6b25e"/>`).join('')}<circle cx="${x + 16}" cy="${y + 2}" r="4" fill="#4ade80"/><circle cx="${x + 102}" cy="${y + 2}" r="4" fill="#f59e0b"/>${label}</g>`;
    case 'vga':
      return `<g><path d="M${x + 8} ${y + 4} H${x + 124} L${x + 112} ${y + 46} H${x + 20} Z" fill="#1d4ed8" stroke="#93c5fd"/><path d="M${x + 20} ${y + 13} H${x + 112} L${x + 104} ${y + 38} H${x + 28} Z" fill="#172554"/>${Array.from({ length: 15 }, (_, i) => `<circle cx="${x + 34 + (i % 5) * 16}" cy="${y + 19 + Math.floor(i / 5) * 9}" r="2.6" fill="#d6b25e"/>`).join('')}<circle cx="${x + 4}" cy="${y + 25}" r="6" fill="url(#pcb-metal)"/><circle cx="${x + 128}" cy="${y + 25}" r="6" fill="url(#pcb-metal)"/>${label}</g>`;
    case 'rs232':
      return `<g><path d="M${x + 8} ${y + 6} H${x + 96} L${x + 86} ${y + 44} H${x + 18} Z" fill="#334155" stroke="#94a3b8"/>${Array.from({ length: 9 }, (_, i) => `<circle cx="${x + 28 + (i % 5) * 13}" cy="${y + 20 + Math.floor(i / 5) * 11}" r="2.8" fill="#0f172a" stroke="#d6b25e" stroke-width="1"/>`).join('')}${label}</g>`;
    case 'ps2':
      return `<g><circle cx="${x + 26}" cy="${y + 24}" r="24" fill="#7c3aed" stroke="#c4b5fd"/><circle cx="${x + 26}" cy="${y + 24}" r="15" fill="#2e1065"/>${Array.from({ length: 6 }, (_, i) => `<circle cx="${x + 26 + Math.cos(i * 1.05) * 8}" cy="${y + 24 + Math.sin(i * 1.05) * 8}" r="2.2" fill="#0f172a"/>`).join('')}${label}</g>`;
    case 'audio3':
      return `<g>${[0, 1, 2].map((i) => `<rect x="${x + i * 52}" y="${y + 2}" width="44" height="44" rx="7" fill="#111827" stroke="#475569"/><circle cx="${x + 22 + i * 52}" cy="${y + 24}" r="12" fill="#020617" stroke="#64748b"/><circle cx="${x + 22 + i * 52}" cy="${y + 24}" r="5.5" fill="#1f2937"/>`).join('')}${label}</g>`;
    case 'jack':
      return `<g><rect x="${x}" y="${y + 2}" width="46" height="44" rx="7" fill="#111827" stroke="#475569"/><circle cx="${x + 23}" cy="${y + 24}" r="13" fill="#020617" stroke="#64748b"/><circle cx="${x + 23}" cy="${y + 24}" r="6" fill="#1f2937"/>${label}</g>`;
    case 'barrel':
      return `<g><rect x="${x}" y="${y + 2}" width="58" height="44" rx="8" fill="#111827" stroke="#475569"/><circle cx="${x + 29}" cy="${y + 24}" r="14" fill="#020617" stroke="#64748b"/><circle cx="${x + 29}" cy="${y + 24}" r="4.5" fill="#cbd5e1"/>${label}</g>`;
    case 'sd':
      return `<g><rect x="${x}" y="${y + 2}" width="104" height="46" rx="6" fill="url(#pcb-metal)" stroke="#64748b"/><rect x="${x + 10}" y="${y + 12}" width="84" height="7" rx="3" fill="#111827"/><rect x="${x + 16}" y="${y + 26}" width="60" height="14" rx="3" fill="#1e3a8a"/>${label}</g>`;
    case 'microsd':
      return `<g><rect x="${x}" y="${y + 6}" width="84" height="40" rx="6" fill="url(#pcb-metal)" stroke="#64748b"/><rect x="${x + 10}" y="${y + 16}" width="56" height="6" rx="3" fill="#111827"/><rect x="${x + 14}" y="${y + 27}" width="40" height="12" rx="2" fill="#111827"/>${label}</g>`;
    case 'pcam':
      return `<g><rect x="${x}" y="${y + 8}" width="92" height="30" rx="4" fill="#e7e5e4" stroke="#a8a29e"/><rect x="${x + 8}" y="${y + 15}" width="76" height="16" fill="#292524"/>${Array.from({ length: 12 }, (_, i) => `<rect x="${x + 12 + i * 6}" y="${y + 17}" width="2.6" height="12" fill="#d6b25e"/>`).join('')}${label}</g>`;
  }
}

function header(h: Header, v: PcbVisual): string {
  const pitch = 17;
  const w = h.vertical ? h.cols * pitch + 10 : h.cols * pitch + 10;
  const ht = h.vertical ? h.rows * pitch + 10 : h.rows * pitch + 10;
  let pins = '';
  for (let rI = 0; rI < h.rows; rI++) {
    for (let cI = 0; cI < h.cols; cI++) {
      const px = h.vertical ? h.x + 12 + cI * pitch : h.x + 12 + cI * pitch;
      const py = h.vertical ? h.y + 12 + rI * pitch : h.y + 12 + rI * pitch;
      pins += `<rect x="${px - 5}" y="${py - 5}" width="10" height="10" rx="2" fill="#111827" stroke="rgba(255,255,255,.2)"/><rect x="${px - 2}" y="${py - 2}" width="4" height="4" fill="#d6b25e"/>`;
    }
  }
  const labelX = h.vertical ? h.x + w / 2 : h.x + 4;
  const labelY = h.vertical ? h.y - 8 : h.y - 8;
  return `<g><rect x="${h.x}" y="${h.y}" width="${w}" height="${ht}" rx="5" fill="rgba(0,0,0,.42)" stroke="rgba(255,255,255,.22)"/>${pins}<text x="${labelX}" y="${labelY}" ${h.vertical ? 'text-anchor="middle"' : ''} class="pcb-silk-sm" fill="${v.silkDim}">${esc(h.label)}</text></g>`;
}

function esp32(x: number, y: number, v: PcbVisual): string {
  let meander = '';
  for (let i = 0; i < 6; i++) meander += `<path d="M${x + 12 + i * 15} ${y + 8} v18 h9 v-18" fill="none" stroke="#d6b25e" stroke-width="2.4"/>`;
  return `<g><rect x="${x}" y="${y}" width="104" height="128" rx="6" fill="#111827" stroke="#475569"/>${meander}
    <rect x="${x + 14}" y="${y + 42}" width="76" height="52" rx="5" fill="url(#pcb-metal)" stroke="#64748b"/>
    <text x="${x + 52}" y="${y + 72}" text-anchor="middle" class="pcb-mem-name" fill="#334155">ESP32</text>
    <text x="${x + 52}" y="${y + 112}" text-anchor="middle" class="pcb-silk-sm" fill="${v.silkDim}">WIFI · BT</text></g>`;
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
    digits += `<rect x="${dx}" y="${y + 12}" width="${dw}" height="76" rx="8" fill="#160a0d" stroke="rgba(248,113,113,.4)"/>
      <text ${interactive ? `id="hex${idx}"` : ''} x="${dx + dw / 2}" y="${y + 70}" text-anchor="middle" class="pcb-hex-digit${idx > 1 ? ' off' : ''}">${idx > 1 ? '8' : '0'}</text>
      <text x="${dx + dw / 2}" y="${y + 106}" text-anchor="middle" class="pcb-silk-sm" fill="${v.silkDim}">HEX${idx}</text>`;
  }
  return `<g><rect x="${x}" y="${y}" width="${totalW}" height="100" rx="10" fill="#0b0f14" stroke="rgba(255,255,255,.22)"/>${digits}</g>`;
}

function ledRow(board: BoardDef, v: PcbVisual, interactive: boolean): string {
  let out = '';
  const spacing = board.leds > 6 ? 44 : 52;
  for (let i = board.leds - 1; i >= 0; i--) {
    const pos = board.leds - 1 - i;
    const x = v.rows.ledX + pos * spacing;
    const y = v.rows.ledY;
    out += `<g ${interactive ? `id="led${i}"` : ''} class="pcb-led" style="--led:${v.led}">
      <rect x="${x - 13}" y="${y - 11}" width="26" height="22" rx="5" fill="#111827" stroke="rgba(255,255,255,.28)"/>
      <circle class="led-lens" cx="${x}" cy="${y}" r="7.5"/>
      <text x="${x}" y="${y + 30}" text-anchor="middle" class="pcb-silk-sm" fill="${v.silkDim}">${board.ledPrefix}${i}</text></g>`;
  }
  const rgbStart = v.rows.ledX + board.leds * spacing + 16;
  for (let i = 0; i < board.rgbLeds; i++) {
    const x = rgbStart + i * 56;
    const y = v.rows.ledY;
    out += `<g class="pcb-rgb">
      <rect x="${x - 15}" y="${y - 15}" width="30" height="30" rx="7" fill="#f8fafc" stroke="rgba(255,255,255,.4)"/>
      <rect class="rgb-lens" x="${x - 10}" y="${y - 10}" width="20" height="20" rx="5" fill="url(#pcb-rgbgrad)"/>
      <text x="${x}" y="${y + 32}" text-anchor="middle" class="pcb-silk-sm" fill="${v.silkDim}">RGB${board.rgbLeds > 1 ? i : ''}</text></g>`;
  }
  void interactive;
  return out;
}

function switchRow(board: BoardDef, v: PcbVisual, interactive: boolean): string {
  if (!board.switches) return '';
  let out = `<text x="${v.rows.swX - 14}" y="${v.rows.swY - 14}" class="pcb-silk-sm" fill="${v.silkDim}">SW[${board.switches - 1}:0]</text>`;
  const spacing = board.switches > 6 ? 46 : 56;
  for (let i = board.switches - 1; i >= 0; i--) {
    const pos = board.switches - 1 - i;
    const x = v.rows.swX + pos * spacing;
    const y = v.rows.swY;
    out += `<g class="pcb-sw" data-sw="${i}" ${interactive ? `tabindex="0" role="switch" aria-checked="false" aria-label="Switch SW${i}"` : ''}>
      <rect class="sw-body" x="${x - 16}" y="${y}" width="32" height="58" rx="7" fill="#0f172a" stroke="#64748b"/>
      <rect x="${x - 10}" y="${y + 6}" width="20" height="46" rx="5" fill="#020617"/>
      <rect class="sw-act" x="${x - 11}" y="${y + 30}" width="22" height="22" rx="5"/>
      <text x="${x}" y="${y + 76}" text-anchor="middle" class="pcb-silk-sm" fill="${v.silkDim}">SW${i}</text></g>`;
  }
  return out;
}

function keyRow(board: BoardDef, v: PcbVisual, interactive: boolean): string {
  let out = `<text x="${v.rows.keyX - 14}" y="${v.rows.keyY - 14}" class="pcb-silk-sm" fill="${v.silkDim}">${board.keyPrefix}[${board.keys - 1}:0]</text>`;
  const spacing = 64;
  for (let i = board.keys - 1; i >= 0; i--) {
    const pos = board.keys - 1 - i;
    const x = v.rows.keyX + pos * spacing;
    const y = v.rows.keyY;
    const capColor = board.family === 'altera' ? '#2563eb' : '#e2e8f0';
    out += `<g class="pcb-key" data-key="${i}" ${interactive ? `tabindex="0" role="button" aria-label="Push button ${board.keyPrefix}${i}"` : ''}>
      <rect class="key-body" x="${x - 22}" y="${y + 4}" width="44" height="44" rx="8" fill="#111827" stroke="#64748b"/>
      <circle class="key-cap" cx="${x}" cy="${y + 26}" r="14" fill="${capColor}"/>
      <circle cx="${x - 4}" cy="${y + 21}" r="4.5" fill="rgba(255,255,255,.55)"/>
      <text x="${x}" y="${y + 68}" text-anchor="middle" class="pcb-silk-sm" fill="${v.silkDim}">${board.keyPrefix}${i}</text></g>`;
  }
  return out;
}

export function renderBoardPcb(board: BoardDef, opts: { interactive?: boolean } = {}): string {
  const interactive = opts.interactive !== false;
  const v = VISUALS[board.id] ?? VISUALS.zybo20;
  const seed = hashSeed(board.id);
  const holes = [[34, 34], [W - 34, 34], [34, v.h - 34], [W - 34, v.h - 34]]
    .map(([x, y]) => `<g><circle cx="${x}" cy="${y}" r="13" fill="rgba(0,0,0,.5)" stroke="#d6b25e" stroke-width="2.4"/><circle cx="${x}" cy="${y}" r="6.5" fill="#05090d" stroke="rgba(255,255,255,.35)"/></g>`)
    .join('');
  const fiducials = [[120, v.h - 44], [W - 120, 108]]
    .map(([x, y]) => `<g><circle cx="${x}" cy="${y}" r="7" fill="none" stroke="${v.silkDim}"/><circle cx="${x}" cy="${y}" r="3" fill="#d6b25e"/></g>`)
    .join('');

  return `<svg class="pcb-svg" viewBox="0 0 ${W} ${v.h}" role="img" aria-label="${esc(board.name)} printed circuit board artwork with interactive switches, push buttons, and LEDs">
  <defs>
    <linearGradient id="pcb-sub" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${v.sub1}"/><stop offset=".55" stop-color="${v.sub2}"/><stop offset="1" stop-color="${v.sub1}"/>
    </linearGradient>
    <linearGradient id="pcb-chipgrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#2b3442"/><stop offset=".5" stop-color="#141a24"/><stop offset="1" stop-color="#1e2735"/>
    </linearGradient>
    <linearGradient id="pcb-metal" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#e2e8f0"/><stop offset=".45" stop-color="#94a3b8"/><stop offset=".55" stop-color="#cbd5e1"/><stop offset="1" stop-color="#7c8a9c"/>
    </linearGradient>
    <linearGradient id="pcb-rgbgrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#f43f5e"/><stop offset=".5" stop-color="#f59e0b"/><stop offset="1" stop-color="#38bdf8"/>
    </linearGradient>
    <pattern id="pcb-pour" width="26" height="26" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <line x1="0" y1="0" x2="0" y2="26" stroke="${v.trace}" stroke-width="5" opacity=".05"/>
    </pattern>
    <pattern id="pcb-dots" width="34" height="34" patternUnits="userSpaceOnUse">
      <circle cx="4" cy="4" r="1.6" fill="${v.trace}" opacity=".13"/>
    </pattern>
    <clipPath id="pcb-clip"><rect x="6" y="6" width="${W - 12}" height="${v.h - 12}" rx="26"/></clipPath>
  </defs>
  <rect x="6" y="6" width="${W - 12}" height="${v.h - 12}" rx="26" fill="url(#pcb-sub)" stroke="${v.edge}" stroke-width="2"/>
  <g clip-path="url(#pcb-clip)">
    <rect x="6" y="6" width="${W - 12}" height="${v.h - 12}" fill="url(#pcb-pour)"/>
    <rect x="6" y="6" width="${W - 12}" height="${v.h - 12}" fill="url(#pcb-dots)"/>
    <ellipse cx="${v.chip.x}" cy="${v.chip.y}" rx="330" ry="230" fill="${v.accent}" opacity=".05"/>
    ${traces(v, seed)}
    <rect x="22" y="22" width="${W - 44}" height="${v.h - 44}" rx="20" fill="none" stroke="${v.silkDim}" stroke-width="1.2" stroke-dasharray="7 6" opacity=".5"/>
  </g>
  ${holes}${fiducials}
  ${v.connectors.map((c) => connector(c, v)).join('')}
  ${v.headers.map((h) => header(h, v)).join('')}
  ${v.mem.map((m) => memChip(m, v)).join('')}
  ${v.esp32 ? esp32(v.esp32.x, v.esp32.y, v) : ''}
  ${v.lcdFpc ? `<g><rect x="${v.lcdFpc.x}" y="${v.lcdFpc.y}" width="150" height="34" rx="5" fill="#e7e5e4" stroke="#a8a29e"/><rect x="${v.lcdFpc.x + 8}" y="${v.lcdFpc.y + 8}" width="134" height="18" fill="#292524"/>${Array.from({ length: 20 }, (_, i) => `<rect x="${v.lcdFpc!.x + 14 + i * 6.4}" y="${v.lcdFpc!.y + 10}" width="2.6" height="14" fill="#d6b25e"/>`).join('')}<text x="${v.lcdFpc.x}" y="${v.lcdFpc.y - 8}" class="pcb-silk-sm" fill="${v.silkDim}">${esc(v.lcdFpc.label)}</text></g>` : ''}
  ${passives(v, seed)}
  <text x="44" y="138" class="pcb-title" fill="${v.silk}">${esc(v.title)}</text>
  <text x="44" y="162" class="pcb-subtitle" fill="${v.silkDim}">${esc(v.subtitle)}</text>
  <text x="44" y="182" class="pcb-silk-sm" fill="${v.accent}">${esc(v.rev)}</text>
  ${mainChip(board, v)}
  ${sevenSeg(board, v, interactive)}
  ${v.notes.map((n) => `<text x="${n.x}" y="${n.y}" class="pcb-silk-sm" fill="${v.silkDim}" ${n.anchor ? `text-anchor="${n.anchor}"` : ''}>${esc(n.text)}</text>`).join('')}
  ${ledRow(board, v, interactive)}
  ${switchRow(board, v, interactive)}
  ${keyRow(board, v, interactive)}
  <text x="${W - 44}" y="${v.h - 24}" text-anchor="end" class="pcb-silk-sm" fill="${v.silkDim}">vhdlcodes · virtual lab · emulation</text>
</svg>`;
}
