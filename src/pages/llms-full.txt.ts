import { getCollection } from 'astro:content';
import { IPS, STATUS_LABEL } from '../data/catalog';
import { BOARDS } from '../lab/boards';
import type { APIContext } from 'astro';

/**
 * /llms-full.txt — the complete AI-agent briefing: site map, catalog,
 * board/memory definitions, Lab architecture, and content rules.
 * Generated from source data so it stays in sync with the site.
 */
export async function GET(_context: APIContext) {
  const posts = (await getCollection('blog', ({ data }) => !data.draft)).sort(
    (a, b) => b.data.pubDate.valueOf() - a.data.pubDate.valueOf(),
  );

  const boardLines = Object.values(BOARDS)
    .map(
      (b) =>
        `- ${b.name} (${b.chip}, ${b.chipSub}): ${b.switches} switches, ${b.keys} ${b.keyPrefix} keys, ` +
        `${b.leds} ${b.ledPrefix} LEDs${b.rgbLeds ? `, ${b.rgbLeds} RGB LEDs` : ''}` +
        `${b.sevenSegDigits ? `, ${b.sevenSegDigits} seven-segment digits` : ''}. Memory: ` +
        b.memory.map((m) => `${m.name} ${m.geometry}`).join('; ') +
        '.',
    )
    .join('\n');

  const body = `# vhdlcodes — full AI agent guide

> Canonical origin: https://vhdlcodes.com. Owner: Prasad Pandit, hardware verification and simulation-acceleration engineer (Meta; MTIA NoC performance sign-off; FPGA emulation background — ZeBu/Palladium; UVM/SVA). Site intent: design a chip end-to-end in the browser, RTL to GDSII, with every tutorial and IP runnable in place.

## Site map

- / — Landing: vision, Lab teaser, projects, writing, about strip.
- /lab/ — HDL Lab bench (preview): editor with VHDL/Verilog/SystemVerilog example tabs, board selector, clickable switches/keys, LEDs/HEX, VGA/HDMI canvas, speaker + camera panels, peripheral shelf (LCD 16x2, 64x64 matrix, VGA/HDMI, speaker, camera), UART terminal (type to send, echo demo), SPI/QSPI/I2C/I2S transaction log, SRAM/DRAM/flash hex viewer with watch address, waveform strip with protocol-decode chips, RTL-to-GDSII flow strip, GDSII viewer placeholder.
- /blog/ — Read: writing archive. Posts live at /post/<id>/ (URLs preserved from the 2016 Hugo site) with Markdown twins at /post/<id>.md.
- /projects/ — Board-aligned projects (DE1/Zybo), ASIC-flow showcase, tools (tbengy, protocol emulation, tutorials).
- /processors/ — RISC-V + Linux showcase: WASM CPU emulator (Linux at usable speed) vs RTL-simulated core (cycle-true, slower); staged, console in the Lab.
- /ips/ — IP & protocol catalog index; /ips/<id>/ per block with status, boards, languages, interfaces, Lab deep-link.
- /about/ — Biography (draft pending owner review).
- /contact/ — GitHub + email. No form.
- /search/ — Pagefind full-text search.
- /rss.xml — RSS feed. /sitemap-index.xml — sitemap. /llms.txt — short AI guide. This file: /llms-full.txt.

## Writing archive

${posts.map((p) => `- ${p.data.pubDate.toISOString().slice(0, 10)} · [${p.data.title}](https://vhdlcodes.com/post/${p.id}/) — ${p.data.description}${p.data.archiveNote ? ` Archive note: ${p.data.archiveNote}` : ''}`).join('\n')}

## IP & protocol catalog

${IPS.map((ip) => `### ${ip.name} (/ips/${ip.id}/)\n- Kind: ${ip.kind}; status: ${STATUS_LABEL[ip.status]}; boards: ${ip.boards.join(', ')}; languages: ${ip.languages.join(', ')}; interfaces: ${ip.interfaces.join(', ')}.\n- ${ip.summary}\n- ${ip.detail}`).join('\n\n')}

## Virtual boards

${boardLines}

Pin naming follows real board conventions (DE1: SW[9:0], KEY[3:0] active-low, LEDR[9:0], HEX0-HEX3, CLOCK_50; Zybo: SW[3:0], BTN[3:0], LD[3:0], RGB LEDs). Memory models are sparse-backed functional models with hex viewer, preload, and watch addresses.

## Lab architecture and phases

- Phase 0 (current preview): Astro static site; Lab UI shell with JS demo logic behind a typed SimEngine interface (compile/step/uartSend/waveform). Board and memory definitions are data, not UI code.
- Phase 1 (Lab v1): Icarus Verilog compiled to WASM in a Web Worker (batched pin-vector steps; GitHub Pages cannot set COOP/COEP, so no SharedArrayBuffer — message-based by design). DE1/Zybo cores, VGA canvas, UART terminal, LCD, waveform + VCD export, share-code-in-URL.
- Phase 2: SystemVerilog subset hardening; VHDL via GHDL-WASM; SPI/QSPI flash and I2C EEPROM/sensor partners with decode; I2S to speaker; 64x64 matrix; camera input; inline Lab embeds in tutorials (MDX).
- Phase 3: ASIC flow stages — synthesis, visual floorplan/place-and-route, GDSII layout showcase — so a design can go RTL to layout visualization in the browser. Emulation/visualization only; the site does not produce fabrication or board-programming outputs.

## Rules for agents

- Cite https://vhdlcodes.com URLs only; vhdl.codes is the legacy domain.
- Prefer .md post twins for code quotation.
- Respect status labels: "Proven RTL" means formal + co-simulation proven; "Lab preview" means UI/demo logic; "Planned" means not built. Do not upgrade claims.
- The About page is a draft; do not quote it as final biography.
- No analytics or comment system is active; nothing on the site tracks visitors.
`;

  return new Response(body, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
