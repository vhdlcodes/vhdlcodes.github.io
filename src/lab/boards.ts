/**
 * Virtual board definitions for the HDL Lab.
 *
 * A board is pure data: the Lab UI renders switches/keys/LEDs/displays from
 * it, and the simulation engine binds HDL top-level ports by the same names
 * a real pin-assignment file (.qsf / .xdc) would use. Adding a board means
 * adding an entry here — no UI code changes.
 */

export interface MemoryDevice {
  /** Tab label, e.g. "SRAM" */
  name: string;
  /** Human-readable geometry, e.g. "512 KB · 256K×16 async" */
  geometry: string;
  /** Addressable size in bytes (sparse-backed in the harness). */
  sizeBytes: number;
  kind: 'sram' | 'sdram' | 'dram' | 'flash' | 'qspi-flash' | 'sd' | 'bram';
  writable: boolean;
  erasable: boolean;
}

export interface BoardDef {
  id: string;
  name: string;
  shelfName: string;
  shelfSub: string;
  family: 'altera' | 'xilinx';
  chip: string;
  chipSub: string;
  /** Slide switches, HDL port SW[width-1:0] (Zybo) / SW[9:0] (DE1). */
  switches: number;
  /** Push buttons, HDL port KEY (Altera, active-low) / BTN (Xilinx). */
  keys: number;
  keyPrefix: 'KEY' | 'BTN';
  /** Discrete LEDs, HDL port LEDR (Altera) / LD (Xilinx). */
  leds: number;
  ledPrefix: 'LEDR' | 'LD';
  rgbLeds: number;
  sevenSegDigits: number;
  ports: string[];
  memory: MemoryDevice[];
}

const KB = 1024;
const MB = 1024 * KB;
const GB = 1024 * MB;

export const BOARDS: Record<string, BoardDef> = {
  de1: {
    id: 'de1',
    name: 'Altera DE1',
    shelfName: 'DE1 Board',
    shelfSub: 'SW · KEY · LEDR · HEX',
    family: 'altera',
    chip: 'EP2C20',
    chipSub: 'Cyclone II',
    switches: 10,
    keys: 4,
    keyPrefix: 'KEY',
    leds: 10,
    ledPrefix: 'LEDR',
    rgbLeds: 0,
    sevenSegDigits: 4,
    ports: ['VGA ▸ canvas', 'HDMI ▸ framebuffer', 'AUD ▸ WebAudio', 'CAM ▸ getUserMedia', 'PS/2 · UART · GPIO'],
    memory: [
      { name: 'SRAM', geometry: '512 KB · 256K×16 async', sizeBytes: 512 * KB, kind: 'sram', writable: true, erasable: false },
      { name: 'SDRAM', geometry: '8 MB · 1M×16×4 banks', sizeBytes: 8 * MB, kind: 'sdram', writable: true, erasable: false },
      { name: 'Flash', geometry: '4 MB NOR · 8-bit', sizeBytes: 4 * MB, kind: 'flash', writable: true, erasable: true },
      { name: 'SD card', geometry: 'SPI mode', sizeBytes: 512 * MB, kind: 'sd', writable: true, erasable: false },
    ],
  },
  de1soc: {
    id: 'de1soc',
    name: 'DE1-SoC',
    shelfName: 'DE1-SoC',
    shelfSub: 'SW · KEY · LEDR · HEX',
    family: 'altera',
    chip: '5CSEMA5',
    chipSub: 'Cyclone V SoC',
    switches: 10,
    keys: 4,
    keyPrefix: 'KEY',
    leds: 10,
    ledPrefix: 'LEDR',
    rgbLeds: 0,
    sevenSegDigits: 6,
    ports: ['VGA ▸ canvas', 'AUD ▸ WebAudio', 'CAM ▸ getUserMedia', 'UART · GPIO · HPS'],
    memory: [
      { name: 'SDRAM (FPGA)', geometry: '64 MB · 32M×16', sizeBytes: 64 * MB, kind: 'sdram', writable: true, erasable: false },
      { name: 'DDR3 (HPS)', geometry: '1 GB · 2×256M×16', sizeBytes: 1 * GB, kind: 'dram', writable: true, erasable: false },
      { name: 'QSPI (HPS)', geometry: '128 MB · optional', sizeBytes: 128 * MB, kind: 'qspi-flash', writable: true, erasable: true },
      { name: 'microSD', geometry: 'HPS socket', sizeBytes: 512 * MB, kind: 'sd', writable: true, erasable: false },
    ],
  },
  zybo20: {
    id: 'zybo20',
    name: 'Zybo Z7-20',
    shelfName: 'Zybo Z7-20',
    shelfSub: 'SW · BTN · LD · RGB',
    family: 'xilinx',
    chip: 'XC7Z020',
    chipSub: 'Zynq-7000',
    switches: 4,
    keys: 4,
    keyPrefix: 'BTN',
    leds: 4,
    ledPrefix: 'LD',
    rgbLeds: 2,
    sevenSegDigits: 0,
    ports: [
      'DDR3L 1 GB · 32-bit', 'QSPI Flash 16 MB', 'microSD', 'HDMI IN', 'HDMI OUT',
      'Pcam CSI-2', 'GbE Ethernet', 'USB OTG · USB-UART', 'Audio codec',
      'Pmod JA–JE (6)', 'XADC Pmod', 'HDMI ▸ canvas', 'AUD ▸ WebAudio',
    ],
    memory: [
      { name: 'DRAM DDR3L', geometry: '1 GB · 32-bit @1066', sizeBytes: 1 * GB, kind: 'dram', writable: true, erasable: false },
      { name: 'QSPI Flash', geometry: '16 MB · W25Q128', sizeBytes: 16 * MB, kind: 'qspi-flash', writable: true, erasable: true },
      { name: 'microSD', geometry: 'boot / storage', sizeBytes: 512 * MB, kind: 'sd', writable: true, erasable: false },
      { name: 'BRAM', geometry: '630 KB on-chip', sizeBytes: 630 * KB, kind: 'bram', writable: true, erasable: false },
    ],
  },
  zybo10: {
    id: 'zybo10',
    name: 'Zybo Z7-10',
    shelfName: 'Zybo Z7-10',
    shelfSub: 'SW · BTN · LD · RGB',
    family: 'xilinx',
    chip: 'XC7Z010',
    chipSub: 'Zynq-7000',
    switches: 4,
    keys: 4,
    keyPrefix: 'BTN',
    leds: 4,
    ledPrefix: 'LD',
    rgbLeds: 2,
    sevenSegDigits: 0,
    ports: [
      'DDR3L 1 GB · 32-bit', 'QSPI Flash 16 MB', 'microSD', 'HDMI IN', 'HDMI OUT',
      'Pcam CSI-2', 'GbE Ethernet', 'USB OTG · USB-UART', 'Audio codec',
      'Pmod JA–JE (6)', 'XADC Pmod', 'HDMI ▸ canvas', 'AUD ▸ WebAudio',
    ],
    memory: [
      { name: 'DRAM DDR3L', geometry: '1 GB · 32-bit @1066', sizeBytes: 1 * GB, kind: 'dram', writable: true, erasable: false },
      { name: 'QSPI Flash', geometry: '16 MB · W25Q128', sizeBytes: 16 * MB, kind: 'qspi-flash', writable: true, erasable: true },
      { name: 'microSD', geometry: 'boot / storage', sizeBytes: 512 * MB, kind: 'sd', writable: true, erasable: false },
      { name: 'BRAM', geometry: '270 KB on-chip', sizeBytes: 270 * KB, kind: 'bram', writable: true, erasable: false },
    ],
  },
  zybo: {
    id: 'zybo',
    name: 'Zybo (original)',
    shelfName: 'Zybo',
    shelfSub: 'SW · BTN · LD',
    family: 'xilinx',
    chip: 'XC7Z010',
    chipSub: 'Zynq-7000',
    switches: 4,
    keys: 4,
    keyPrefix: 'BTN',
    leds: 4,
    ledPrefix: 'LD',
    rgbLeds: 0,
    sevenSegDigits: 0,
    ports: ['DDR3 512 MB', 'QSPI Flash 16 MB', 'microSD', 'HDMI IN/OUT', 'VGA', 'Audio codec', 'Pmod (6)', 'GbE · USB OTG'],
    memory: [
      { name: 'DRAM DDR3', geometry: '512 MB @1050', sizeBytes: 512 * MB, kind: 'dram', writable: true, erasable: false },
      { name: 'QSPI Flash', geometry: '16 MB', sizeBytes: 16 * MB, kind: 'qspi-flash', writable: true, erasable: true },
      { name: 'microSD', geometry: 'boot / storage', sizeBytes: 512 * MB, kind: 'sd', writable: true, erasable: false },
      { name: 'BRAM', geometry: '270 KB on-chip', sizeBytes: 270 * KB, kind: 'bram', writable: true, erasable: false },
    ],
  },
};

export const DEFAULT_BOARD = 'zybo20';
