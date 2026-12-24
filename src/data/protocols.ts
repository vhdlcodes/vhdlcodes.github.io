/** The protocols page: what each one is for, what can be changed, and how to draw it. */
import * as P from '../protocols/encode.js';
import type { Field, Values, Wave } from '../protocols/encode.js';

export interface Protocol {
  id: string; name: string; group: string;
  /** One line for the list. */ summary: string;
  wires: string; found: string;
  /** Two or three short paragraphs. */ about: string[];
  tryThis: string;
  fields: Field[];
  draw: (v: Values) => Wave | string;
  run?: { href: string; text: string };
}
const bytes = (value: string, max: number, label = 'Bytes'): Field => ({ key: 'data', label, kind: 'bytes', value, max, info: `What to send, as hexadecimal bytes with spaces between them. Up to ${max} of them.` });
const need = (v: string, max: number, min = 1): number[] | string => { const b = P.readBytes(v, max); return b === null ? `Use hexadecimal bytes such as A5 3C, ${max} at most.` : b.length < min ? 'Type at least one byte.' : b; };
const num = (v: string, digits: number, max: number): number | string => { const n = P.readHex(v, digits); return n === null || n > max ? `Use a hexadecimal number up to ${P.hex(max, 1)}.` : n; };
/** Draws only when every input can be read; otherwise says what is wrong. */
function all<T extends (number | number[])[]>(inputs: { [K in keyof T]: T[K] | string }, draw: (...a: T) => Wave): Wave | string {
  const bad = inputs.find((x) => typeof x === 'string');
  return bad !== undefined ? (bad as string) : draw(...(inputs as T));
}

export const GROUPS = ['Between chips', 'Across a machine', 'To a person', 'Into a chip’s insides'] as const;

export const PROTOCOLS: Protocol[] = [
  {
    id: 'uart', name: 'UART', group: 'Between chips', summary: 'Two devices, one wire each way, and an agreement about speed.', wires: 'TX, RX', found: 'Serial monitors, GPS and Bluetooth modules',
    about: ['The line rests high. A low start bit says a byte is coming, eight data bits follow with the lowest first, and a high stop bit lets the line rest again.', 'There is no clock wire. The receiver starts its own timer at the falling edge and reads the middle of each bit, so both ends must agree on the speed to within a few percent.'],
    tryThis: 'Send 55 and then 00. One is as busy as the line can be. The other is nearly flat, and the start bit is the only thing the receiver can time itself by.',
    fields: [bytes('48 69', 6), { key: 'baud', label: 'Speed', kind: 'select', value: '9600', options: [['9600', '9,600 baud'], ['115200', '115,200 baud'], ['1000000', '1,000,000 baud']], info: 'Bits per second on the wire. Both ends must be set to the same speed or the receiver reads nonsense.' }],
    draw: (v) => all<[number[]]>([need(v.data, 6)], (b) => P.uart(b, Number(v.baud))), run: { href: '/lab/?example=uart-echo', text: 'Run a UART receiver and transmitter in the lab' },
  },
  {
    id: 'spi', name: 'SPI', group: 'Between chips', summary: 'A clock, a data wire each way, and a select wire per chip. Simple and fast.', wires: 'SCK, MOSI, MISO, CS', found: 'Displays, SD cards, sensors, flash memory',
    about: ['Pulling CS low wakes one chip. Then every clock pulse moves one bit, highest first. A real link also has MISO, on which the chip answers at the same time.', 'Chips disagree about where the clock rests and which edge counts, which gives four modes. Picking the wrong one shifts every bit.'],
    tryThis: 'Step through the four modes and watch where the data changes compared with the clock edge that reads it.',
    fields: [bytes('A5 3C', 4), { key: 'mode', label: 'Mode', kind: 'select', value: '0', options: [['0', 'Mode 0'], ['1', 'Mode 1'], ['2', 'Mode 2'], ['3', 'Mode 3']], info: 'Sets where the clock rests and which edge reads the data. The chip’s data sheet says which mode it wants.' }],
    draw: (v) => all<[number[]]>([need(v.data, 4)], (b) => P.spi(b, Number(v.mode))),
  },
  {
    id: 'i2c', name: 'I2C', group: 'Between chips', summary: 'Many chips on the same two wires, each with its own address.', wires: 'SCL, SDA', found: 'Temperature and motion sensors, small screens, clocks',
    about: ['Data may change only while the clock is low. That leaves two illegal moves free to mean something: SDA falling while SCL is high is START, and rising is STOP.', 'The first byte is a seven-bit address and a read or write bit. After each byte the listener pulls SDA low for one clock to say it heard.'],
    tryThis: 'Change the address to 48, a common temperature sensor, and switch to read. The last byte is now refused on purpose.',
    fields: [{ key: 'addr', label: 'Address', kind: 'hex', value: '3C', digits: 2, info: 'The seven-bit address of the chip being called, from 00 to 7F. Only that chip answers.' }, bytes('A5', 3), { key: 'dir', label: 'Direction', kind: 'select', value: 'w', options: [['w', 'Write'], ['r', 'Read']], info: 'Whether the controller sends the data or asks the addressed chip for it. It is the last bit of the first byte.' }],
    draw: (v) => all<[number, number[]]>([num(v.addr, 2, 0x7f), need(v.data, 3)], (a, b) => P.i2c(a, b, v.dir === 'r')),
  },
  {
    id: 'qspi', name: 'Quad SPI', group: 'Between chips', summary: 'SPI with four data wires, for memory that programs run from.', wires: 'SCK, CS, IO0 to IO3', found: 'Boot flash on FPGA and microcontroller boards',
    about: ['It begins as ordinary SPI: a command byte and a 24-bit address on one wire. After a short wait for the memory to find the data, all four wires carry it.', 'Other commands send the address on four wires too, which saves another eighteen clocks.'],
    tryThis: 'Send more bytes and compare how long the address takes with how long the data takes. Short reads gain little from four wires.',
    fields: [{ key: 'addr', label: 'Address', kind: 'hex', value: '012345', digits: 6, info: 'Where in the flash memory to start reading, as a 24-bit address of up to six hexadecimal digits.' }, bytes('DE AD BE EF', 8, 'Memory holds')],
    draw: (v) => all<[number, number[]]>([num(v.addr, 6, 0xffffff), need(v.data, 8)], P.qspi),
  },
  {
    id: 'i2s', name: 'I2S', group: 'Between chips', summary: 'Digital sound, left and right in turn, forever.', wires: 'BCLK, WS, SD', found: 'Audio converters, digital microphones',
    about: ['The word select wire says whose turn it is: low for left, high for right. The bits of each sample follow, highest first.', 'The data runs one clock behind the word select. It gives the receiver a moment to put the last sample away.'],
    tryThis: 'Send 7FFF and 8000, the loudest positive and the loudest negative sample. They differ in every bit.',
    fields: [{ key: 'l', label: 'Left sample', kind: 'hex', value: '1234', digits: 4, info: 'One 16-bit sound sample for the left channel, in hexadecimal. Values from 8000 up are negative.' }, { key: 'r', label: 'Right sample', kind: 'hex', value: 'C0DE', digits: 4, info: 'One 16-bit sound sample for the right channel, in hexadecimal. Values from 8000 up are negative.' }],
    draw: (v) => all<[number, number]>([num(v.l, 4, 0xffff), num(v.r, 4, 0xffff)], P.i2s),
  },
  {
    id: 'one-wire', name: '1-Wire', group: 'Between chips', summary: 'Data on a single wire, which can also carry the power.', wires: 'DQ', found: 'DS18B20 thermometers, key fobs',
    about: ['The controller starts every bit by pulling the wire low. Let go early and it is a 1. Hold on and it is a 0.', 'A long low pulse resets everyone, and any chip that is present answers with a pulse of its own. That is how the controller knows something is out there.'],
    tryThis: 'CC 44 tells every thermometer on the wire to measure. Change it to CC BE to ask for the result.',
    fields: [bytes('CC 44', 3)], draw: (v) => all<[number[]]>([need(v.data, 3)], P.oneWire),
  },
  {
    id: 'can', name: 'CAN', group: 'Across a machine', summary: 'A shared bus where the most urgent message wins without a collision.', wires: 'CAN high, CAN low', found: 'Cars, trucks, tractors, lifts',
    about: ['A 0 beats a 1 on the wire. If two units start together, the first to send a 1 while the other sends a 0 hears it, and stops. The lower identifier always wins, and nothing is lost.', 'Fifteen check bits follow the data, and every unit that received the frame correctly answers in the same instant by writing a 0 in the ACK slot.'],
    tryThis: 'Set the identifier to 000 with data 00. Long runs of zeros need the most stuffing.',
    fields: [{ key: 'id', label: 'Identifier', kind: 'hex', value: '123', digits: 3, info: 'The 11-bit name of the message, from 000 to 7FF. A lower number has priority on a busy bus.' }, bytes('DE AD', 8)],
    draw: (v) => all<[number, number[]]>([num(v.id, 3, 0x7ff), need(v.data, 8, 0)], P.can),
  },
  {
    id: 'lin', name: 'LIN', group: 'Across a machine', summary: 'The cheap bus for the parts of a car that can wait.', wires: 'LIN', found: 'Window motors, mirrors, seat controls',
    about: ['One leader runs the bus. It sends a long break, a 55 that lets the cheapest clock measure the speed, and an identifier. Whoever owns that identifier supplies the data.', 'The two top bits of the identifier are parity. The checksum adds the bytes, folds any carry back in, and flips the result.'],
    tryThis: 'Change one bit of the data and watch how the checksum follows.',
    fields: [{ key: 'id', label: 'Identifier', kind: 'hex', value: '10', digits: 2, info: 'Which message is being asked for, from 00 to 3F. Parity bits are added to it before it is sent.' }, bytes('12 34', 8)],
    draw: (v) => all<[number, number[]]>([num(v.id, 2, 0x3f), need(v.data, 8)], P.lin),
  },
  {
    id: 'dmx512', name: 'DMX512', group: 'Across a machine', summary: 'One number for every light on the stage, over and over.', wires: 'DMX+, DMX−', found: 'Stage lights, fog machines, building façades',
    about: ['A long break marks the beginning. A start code of 00 follows, and then one byte for each channel in order. A lamp set to channel 7 counts to seven and takes that byte.', 'Nothing checks for errors and nobody answers. A damaged frame is corrected by the next one a moment later.'],
    tryThis: 'Treat the first three bytes as red, green and blue, and send FF 40 00 for a warm orange.',
    fields: [bytes('FF 40 00', 6, 'Channels')], draw: (v) => all<[number[]]>([need(v.data, 6)], P.dmx),
  },
  {
    id: 'usb-low-speed', name: 'USB low speed', group: 'To a person', summary: 'The slow lane of USB, made for mice and keyboards.', wires: 'D+, D−', found: 'Mice, keyboards, simple controllers',
    about: ['Two wires carry opposite levels, so noise that hits both cancels. The bits are not the levels: a 0 is a change and a 1 is no change.', 'This is one data packet of the kind a mouse sends: a sync pattern to set the receiver’s timing, a packet type, the bytes, and a 16-bit check.'],
    tryThis: 'Send FF FF. All those ones mean no changes at all, so the added flips are easy to find.',
    fields: [bytes('01 05 FB 00', 8)], draw: (v) => all<[number[]]>([need(v.data, 8, 0)], P.usb),
  },
  {
    id: 'ps2', name: 'PS/2', group: 'To a person', summary: 'The round keyboard plug, and the easiest keyboard to wire to an FPGA.', wires: 'CLK, DATA', found: 'Older keyboards and mice, FPGA boards',
    about: ['Eleven bits for each code: a start bit, eight data bits with the lowest first, a parity bit that makes the number of ones odd, and a stop bit.', 'The codes name positions on the keyboard, not letters. Pressing sends one code, and releasing sends F0 and the code again.'],
    tryThis: '1C is the A key. Try 32 for B, or 29 for the space bar.',
    fields: [bytes('1C F0 1C', 4, 'Codes')], draw: (v) => all<[number[]]>([need(v.data, 4)], P.ps2),
  },
  {
    id: 'midi', name: 'MIDI', group: 'To a person', summary: 'Which key, how hard. The music is made at the other end.', wires: 'One current loop', found: 'Keyboards, synthesisers, drum machines',
    about: ['Underneath it is a UART at 31,250 baud. A note takes three bytes: what happened and on which channel, which key, and how hard it was struck.', 'The top bit tells the kinds apart. It is 1 for a command and 0 for a value, so a receiver that joins halfway can find its place.'],
    tryThis: '3C is middle C. Add 0C, twelve keys, and you are one octave higher at 48.',
    fields: [{ key: 'note', label: 'Key', kind: 'hex', value: '3C', digits: 2, info: 'The key number from 00 to 7F. Middle C is 3C, and each step of one is a semitone.' }, { key: 'vel', label: 'Velocity', kind: 'hex', value: '64', digits: 2, info: 'How hard the key was struck, from 01 to 7F. A velocity of 00 means the key was released.' }],
    draw: (v) => all<[number, number]>([num(v.note, 2, 0x7f), num(v.vel, 2, 0x7f)], P.midi),
  },
  {
    id: 'ws2812', name: 'WS2812', group: 'To a person', summary: 'Colour lights in a chain, all fed from one pin.', wires: 'DIN', found: 'LED strips, rings and matrices',
    about: ['Each light needs 24 bits, eight for each colour, in the order green, red, blue. It keeps the first 24 it sees and passes the rest down the chain.', 'The bits are told apart only by the width of the pulse, 0.8 µs or 0.4 µs. A program that is interrupted at the wrong time sends the wrong colour, which is why this job suits hardware.'],
    tryThis: 'Set red to full with FF0000 and find it on the wire. It is not first.',
    fields: [{ key: 'c', label: 'Colour, red green blue', kind: 'hex', value: 'FF8000', digits: 6, info: 'A colour as six hexadecimal digits in the order red, green, blue, the way web pages write it.' }],
    draw: (v) => all<[number]>([num(v.c, 6, 0xffffff)], (c) => P.ws2812([c])),
  },
  {
    id: 'jtag', name: 'JTAG', group: 'Into a chip’s insides', summary: 'Four wires that reach every chip on a board, one behind the other.', wires: 'TCK, TMS, TDI, TDO', found: 'FPGA programming, board testing, debugging',
    about: ['Every JTAG chip holds the same small state machine. TMS chooses the next state at each clock, and TDI feeds bits into whichever register the machine is sitting on.', 'Loading an instruction means walking to the instruction register, shifting the bits in, and stepping out so that they take effect.'],
    tryThis: 'Set the instruction to 3F, all ones. That is BYPASS in every JTAG chip: pass the data along and stay out of the way.',
    fields: [{ key: 'ir', label: 'Instruction, 6 bits', kind: 'hex', value: '09', digits: 2, info: 'The instruction to load, from 00 to 3F. On Xilinx 7-series chips 09 asks the chip for its identity code.' }],
    draw: (v) => all<[number]>([num(v.ir, 2, 0x3f)], (i) => P.jtag(i, 6)),
  },
  {
    id: 'swd', name: 'SWD', group: 'Into a chip’s insides', summary: 'Debugging an Arm chip with two wires instead of four.', wires: 'SWCLK, SWDIO', found: 'Most Arm microcontrollers',
    about: ['The tool sends eight bits: which register, read or write, and a parity bit. The chip answers with three bits that mean OK, wait or fault.', 'On a read, 32 bits and a parity bit follow. Between the two speakers the wire is left alone for one clock so they never fight over it.'],
    tryThis: 'Register 0 identifies the debug port. 2BA01477 is what many Cortex-M4 chips reply.',
    fields: [{ key: 'addr', label: 'Register', kind: 'select', value: '0', options: [['0', '0, identity'], ['4', '4, status'], ['8', '8, resend'], ['12', 'C, read buffer']], info: 'Which of the four debug port registers to read. Two address bits in the request choose it.' }, { key: 'val', label: 'Chip replies', kind: 'hex', value: '2BA01477', digits: 8, info: 'The 32-bit value the chip sends back, in hexadecimal. It travels with its lowest bit first.' }],
    draw: (v) => all<[number]>([num(v.val, 8, 0xffffffff)], (x) => P.swd(Number(v.addr), x)),
  },
];

/** Designs with source that run in the HDL lab, for the reader to take and change. */
export const BLOCKS: { example: string; text: string }[] = [
  { example: 'uart-echo', text: 'A receiver and a transmitter with start bit, eight data bits and stop bit' },
  { example: 'clock-divider', text: 'A free-running counter with its bits brought out' },
  { example: 'led-counter', text: 'The same idea in Verilog, with pause and invert' },
  { example: 'seg7', text: 'Four bits in, seven segments out' },
  { example: 'seg7-vhdl', text: 'The decoder in VHDL' },
  { example: 'vga-bars', text: 'Sync signals and pixel position for 640 × 480' },
  { example: 'audio-tone', text: 'A phase accumulator, a sine table and a pulse-width output' },
  { example: 'camera-edge', text: 'Two line memories and a 3 × 3 window for image filters' },
];
