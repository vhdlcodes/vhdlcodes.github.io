/**
 * IP / protocol / module catalog.
 *
 * One entry per reusable block. Each entry gets a page at /ips/<id>/ and a
 * "run in the Lab" link (placeholder until the WASM engine binds examples).
 * Status reflects what is proven today: tutorial code, protocol-emulator
 * RTL proven by formal + co-simulation, or planned.
 */

export type IpStatus = 'tutorial' | 'proven-rtl' | 'lab-preview' | 'planned';

export interface IpEntry {
  id: string;
  name: string;
  kind: 'protocol' | 'module' | 'peripheral' | 'memory' | 'flow';
  summary: string;
  detail: string;
  languages: string[];
  boards: string[];
  status: IpStatus;
  /** Lab example id to deep-link once the engine binds examples. */
  labExample?: string;
  interfaces: string[];
}

export const STATUS_LABEL: Record<IpStatus, string> = {
  tutorial: 'Tutorial code',
  'proven-rtl': 'Proven RTL',
  'lab-preview': 'Lab preview',
  planned: 'Planned',
};

const tarang = ['DE1', 'Zybo'];
const tarangDetail =
  'Proven as part of a hardware protocol-emulator design: formal checks plus cycle-exact co-simulation against a software model. The same protocol model becomes a virtual partner in the HDL Lab, so a design under test can talk to it in the browser.';

export const IPS: IpEntry[] = [
  {
    id: 'clock-divider',
    name: 'Clock Divider',
    kind: 'module',
    summary: 'Counter-based clock divider — the hello-world of FPGA timing, from the 2016 tutorial.',
    detail:
      'Counts input cycles and toggles an output at a programmed ratio (24 MHz in, 1 Hz out on the DE1). The Lab preview bench runs this design today: flip the switches and watch LEDR and HEX respond.',
    languages: ['VHDL'],
    boards: ['DE1', 'DE1-SoC', 'Zybo', 'iCE40', 'ECP5', 'Gowin'],
    status: 'lab-preview',
    labExample: 'clock-divider',
    interfaces: ['CLOCK_50', 'SW', 'LEDR', 'HEX'],
  },
  {
    id: 'seg7-decoder',
    name: '7-Segment Decoder',
    kind: 'peripheral',
    summary: 'Hex-to-seven-segment decoder for common-anode and common-cathode displays.',
    detail:
      'Combinational decoder from the 2018 tutorial, with a generic to flip segment polarity per board. In the Lab it drives the DE1 HEX displays directly from the switch value.',
    languages: ['VHDL', 'Verilog'],
    boards: ['DE1', 'DE1-SoC'],
    status: 'tutorial',
    labExample: 'seg7',
    interfaces: ['HEX0–HEX3'],
  },
  {
    id: 'uart',
    name: 'UART',
    kind: 'protocol',
    summary: 'Asynchronous serial with baud generation, 8N1 framing, and a terminal partner in the Lab.',
    detail: tarangDetail,
    languages: ['SystemVerilog'],
    boards: tarang,
    status: 'proven-rtl',
    labExample: 'uart-echo',
    interfaces: ['TX', 'RX'],
  },
  {
    id: 'spi',
    name: 'SPI',
    kind: 'protocol',
    summary: 'Serial Peripheral Interface master/slave with mode control and a flash-device partner.',
    detail: tarangDetail,
    languages: ['SystemVerilog'],
    boards: tarang,
    status: 'proven-rtl',
    interfaces: ['SCK', 'MOSI', 'MISO', 'CS'],
  },
  {
    id: 'qspi',
    name: 'QSPI Flash Controller',
    kind: 'memory',
    summary: 'Quad-SPI flash access: JEDEC ID, read, program, erase — against the virtual W25Q128.',
    detail:
      'The Zybo boards boot from 16 MB QSPI flash; the Lab models that device (command decode, page program, sector erase) so boot and storage code can be exercised in the browser. ' +
      tarangDetail,
    languages: ['SystemVerilog'],
    boards: ['Zybo', 'DE1-SoC'],
    status: 'proven-rtl',
    interfaces: ['QSPI IO[3:0]', 'CS', 'SCK'],
  },
  {
    id: 'i2c',
    name: 'I2C',
    kind: 'protocol',
    summary: 'Two-wire bus master with EEPROM (0x50) and temperature-sensor (0x48) partners.',
    detail: tarangDetail,
    languages: ['SystemVerilog'],
    boards: tarang,
    status: 'proven-rtl',
    interfaces: ['SCL', 'SDA'],
  },
  {
    id: 'i2s',
    name: 'I2S Audio',
    kind: 'protocol',
    summary: 'Inter-IC Sound streaming to the board audio codec — in the Lab, to your speakers.',
    detail:
      'BCLK/WS/data framing at 48 kHz stereo, decoded in the harness and played through WebAudio so tone generators and DSP experiments are audible, not just visible.',
    languages: ['SystemVerilog'],
    boards: tarang,
    status: 'planned',
    interfaces: ['BCLK', 'WS/LRCK', 'SDATA'],
  },
  {
    id: 'jtag',
    name: 'JTAG',
    kind: 'protocol',
    summary: 'IEEE 1149.1 test access port: TAP controller, IDCODE, boundary-scan basics.',
    detail: tarangDetail,
    languages: ['SystemVerilog'],
    boards: tarang,
    status: 'proven-rtl',
    interfaces: ['TCK', 'TMS', 'TDI', 'TDO'],
  },
  {
    id: 'swd',
    name: 'SWD',
    kind: 'protocol',
    summary: 'Serial Wire Debug — the two-wire ARM debug interface.',
    detail: tarangDetail,
    languages: ['SystemVerilog'],
    boards: tarang,
    status: 'proven-rtl',
    interfaces: ['SWCLK', 'SWDIO'],
  },
  {
    id: 'can',
    name: 'CAN',
    kind: 'protocol',
    summary: 'Controller Area Network framing (TX proven; receiver path in progress).',
    detail:
      'CAN transmit with DLC 0–8 is proven in simulation and co-simulation; the receiver-to-memory path is the next step. ' +
      tarangDetail,
    languages: ['SystemVerilog'],
    boards: tarang,
    status: 'proven-rtl',
    interfaces: ['CAN_TX', 'CAN_RX'],
  },
  {
    id: 'usb-low-speed',
    name: 'USB Low-Speed',
    kind: 'protocol',
    summary: 'USB 1.1 low-speed device signalling and packet handling.',
    detail: tarangDetail,
    languages: ['SystemVerilog'],
    boards: tarang,
    status: 'proven-rtl',
    interfaces: ['D+', 'D−'],
  },
  {
    id: 'one-wire',
    name: '1-Wire',
    kind: 'protocol',
    summary: 'Dallas 1-Wire bus timing: reset/presence, ROM commands, scratchpad reads.',
    detail: tarangDetail,
    languages: ['SystemVerilog'],
    boards: tarang,
    status: 'proven-rtl',
    interfaces: ['DQ'],
  },
  {
    id: 'ps2',
    name: 'PS/2',
    kind: 'protocol',
    summary: 'PS/2 keyboard/mouse serial interface with scan-code decode.',
    detail: tarangDetail,
    languages: ['SystemVerilog'],
    boards: tarang,
    status: 'proven-rtl',
    interfaces: ['PS2_CLK', 'PS2_DAT'],
  },
  {
    id: 'ws2812',
    name: 'WS2812 LED Driver',
    kind: 'peripheral',
    summary: 'Addressable RGB LED chain driver with precise pulse-width timing.',
    detail: tarangDetail,
    languages: ['SystemVerilog'],
    boards: tarang,
    status: 'proven-rtl',
    interfaces: ['DIN'],
  },
  {
    id: 'dmx512',
    name: 'DMX512',
    kind: 'protocol',
    summary: 'Stage-lighting DMX512 framing over RS-485 timing.',
    detail: tarangDetail,
    languages: ['SystemVerilog'],
    boards: tarang,
    status: 'proven-rtl',
    interfaces: ['DMX_TX'],
  },
  {
    id: 'midi',
    name: 'MIDI',
    kind: 'protocol',
    summary: 'MIDI serial protocol: note on/off, control change, running status.',
    detail: tarangDetail,
    languages: ['SystemVerilog'],
    boards: tarang,
    status: 'proven-rtl',
    interfaces: ['MIDI_TX', 'MIDI_RX'],
  },
  {
    id: 'lin',
    name: 'LIN',
    kind: 'protocol',
    summary: 'Local Interconnect Network framing for automotive sub-buses.',
    detail: tarangDetail,
    languages: ['SystemVerilog'],
    boards: tarang,
    status: 'proven-rtl',
    interfaces: ['LIN_TX', 'LIN_RX'],
  },
  {
    id: 'vga-controller',
    name: 'VGA Controller',
    kind: 'peripheral',
    summary: '640×480@60 timing generation and colour-bar/framebuffer output to the Lab canvas.',
    detail:
      'HSYNC/VSYNC/RGB generation with scanline-batched rendering in the harness. HDMI boards reuse the same framebuffer path.',
    languages: ['SystemVerilog', 'VHDL'],
    boards: ['DE1', 'Zybo'],
    status: 'lab-preview',
    labExample: 'vga-bars',
    interfaces: ['VGA_HS', 'VGA_VS', 'VGA_R/G/B'],
  },
  {
    id: 'lcd-hd44780',
    name: 'LCD 16×2 (HD44780)',
    kind: 'peripheral',
    summary: 'Character LCD controller: 4/8-bit modes, busy-flag polling, DDRAM/CGRAM.',
    detail:
      'The Lab models the HD44780 itself, so controller RTL can be verified against real busy-flag timing before it ever touches a physical module.',
    languages: ['VHDL', 'Verilog'],
    boards: ['DE1', 'Zybo'],
    status: 'lab-preview',
    interfaces: ['LCD_RS', 'LCD_EN', 'LCD_D[7:0]'],
  },
  {
    id: 'led-matrix-64',
    name: '64×64 LED Matrix',
    kind: 'peripheral',
    summary: 'HUB75 RGB matrix scan-out: shift, latch, row addressing, PWM brightness.',
    detail:
      'A 4096-pixel canvas in the Lab with per-pixel brightness, driven by the same shift/latch protocol as physical HUB75 panels.',
    languages: ['SystemVerilog'],
    boards: ['DE1', 'Zybo'],
    status: 'lab-preview',
    interfaces: ['HUB75 R/G/B', 'ADDR', 'CLK', 'LAT', 'OE'],
  },
  {
    id: 'memory-controllers',
    name: 'SRAM / DRAM / Flash Models',
    kind: 'memory',
    summary: 'Functional memory models for both boards: async SRAM, SDRAM/DDR, NOR and QSPI flash.',
    detail:
      'Sparse-backed models with a hex viewer/editor, .hex/.bin preload, watch addresses, and persistence — sized to each board (DE1 SRAM/SDRAM/flash; Zybo DDR3L + QSPI).',
    languages: ['SystemVerilog'],
    boards: ['DE1', 'DE1-SoC', 'Zybo'],
    status: 'lab-preview',
    interfaces: ['ADDR', 'DATA', 'CE/OE/WE'],
  },
  {
    id: 'riscv-linux',
    name: 'RISC-V + Linux in the Browser',
    kind: 'flow',
    summary: 'A RISC-V processor running on the website itself — Linux booting in the web simulator.',
    detail:
      'Two honest paths, labelled as such: (a) a WASM CPU emulator (instruction-level) boots Linux at usable speed in the tab; (b) an RTL-simulated RISC-V core (cycle-level) showcases the actual hardware design running, slower but true to the RTL. The Processors page explains both; the Lab hosts the console.',
    languages: ['SystemVerilog', 'C'],
    boards: ['Arty A7', 'Zybo', 'DE1'],
    status: 'planned',
    interfaces: ['UART console', 'DDR', 'Ethernet'],
  },
  {
    id: 'rtl-to-gdsii',
    name: 'RTL → GDSII Flow',
    kind: 'flow',
    summary: 'Beyond FPGA: synthesis, floorplan, place-and-route, and a GDSII layout viewer.',
    detail:
      'The ASIC half of the vision: take a design from RTL through synthesis and visual place-and-route to a GDSII layout showcase, in the browser. This is emulation and visualization, not fabrication output. Stages are being structured into the Lab now; engines land phase by phase.',
    languages: ['Verilog', 'SystemVerilog'],
    boards: ['ASIC'],
    status: 'planned',
    interfaces: ['RTL', 'netlist', 'DEF', 'GDSII'],
  },
];
