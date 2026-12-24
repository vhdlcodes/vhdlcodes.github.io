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

- / — Landing: pillars (HDL chip, Maker circuits, PCB, Wireless, Embedded/IoT/robotics, Learn), awesome-examples gallery, honest stats.
- /lab/ — HDL Lab bench: real VHDL/Verilog/SystemVerilog simulation in a worker (lazy pack, size shown), own multi-file designs with share links, emulated DE1/DE1-SoC/Zybo/Arty/iCEBreaker/ULX3S/Tang Nano boards, UART terminal, VGA monitor that shows whole frames made by the design's own pins (not real time), exact waveform viewer (every change recorded, analog step, two cursors), reorderable/minimizable panels. Only these pins are modelled: clock, reset, switches, buttons, LEDs, RGB LEDs, seven-segment digits, UART, VGA.
- /maker/ — Maker bench: breadboard + grid playground, virtual Uno/Giga R1/ESP32/Nano/Pico-class boards with thumbnails, circuit solver in a worker (nonlinear devices, parasitics, burning), pop-up knob cards with standard-value chips synced to inspector dials, wave viewer, sticky switches, piezo/speaker audio, relay/motors/robot arena, wireless components on the breadboard (antennas, RF/Wi-Fi/BLE modules, phased-array elements), custom protocol builder, real-hardware bridge (Web Bluetooth GATT, Web Serial UART, camera/mic, speaker) and virtual-real pairing (mirror/co-sim/HIL).
- /learn/ — Five tracks (Circuits, Boards and code, Circuit boards, Radio, Chips). Each opens with an experiment on the page and a goal it checks: LED current from a running circuit solver, an editable sketch that restarts as you type, track width against heating (IPC-2221), QAM symbol errors against distance, and a flip-flop clock divider. The other lessons open benches. Finished lessons are remembered in the browser only.
- /pcb/ — PCB bench: place parts on a two-layer board, draw 45-degree tracks and vias, ground pour, live rule checks (shorts, clearance, board edge, overlaps, missing connections), autorouter, finished-board and single-layer views, track impedance, current and resistance. Boards are kept in the browser and shared by link. No fabrication files.
- /wireless/ — Wireless Lab: antenna designer (trace/patch/dipole/monopole/loop/IFA/PIFA/cloverleaf/dish/shark-fin shapes, length/width/substrate thickness+dielectric/ground-plane/keepout dials, resonant band, S11/VSWR curve, radiation pattern, gain/efficiency, L/C matching, Yagi parasitic directors/reflector + parasitic patch, trap/notch + harmonic filters, polarization/MIMO/dish; presets router/drone/phone/LoRa/car/dish/Yagi — exact wavelength maths, labelled simplified impedance model), bands explorer (FM, 433, 868/915 LoRa, GPS L1, 2.4 GHz Bluetooth/Wi-Fi, 5 GHz, 6 GHz Wi-Fi 6E with PCB-scale trace lengths), noise-cancellation play (interference, filtering, shielding/grounding, differential signalling, SNR/BER before-after, spectrum), QAM playground (QPSK/16/64/256-QAM constellation, noise cloud, BER/EVM, OFDM subcarriers, Wi-Fi rate scaling, ASK/FSK/PSK comparison), beamforming (exact array-factor maths), Wi-Fi/Bluetooth explainers, build-your-own-protocol.
- Examples catalog: examples/<id>/ in the repo (metadata.json + code files) is the single source for all Lab/Maker examples; Lab page has an example picker plus a searchable/filterable list (language/board/difficulty/protocol); same catalog feeds Home gallery, Learn and llms.txt. Add a folder to expand (examples/README.md).
- /blog/ — Read: writing archive. Posts live at /post/<id>/ (URLs preserved from the 2016 Hugo site) with Markdown twins at /post/<id>.md.
- /projects/ — Projects with thumbnails: HDL Lab, Maker bench, PCB Studio, Wireless Lab, Learn tracks, protocol emulation, processors, tools.
- /processors/ — RISC-V Linux lane live (boot to BusyBox shell, ~2 MB lazy download, console tee to VGA), path comparison table, core catalog; RTL-simulated core staged and labelled.
- /ips/ — IP & protocol catalog index with interactive UART/SPI/I2C protocol playground; /ips/<id>/ per block with status, boards, languages, interfaces, Lab deep-link.
- /about/ — Biography and mission (chip-to-full-product, quality-first, India).
- /contact/ — GitHub + email. No form.
- /search/ — Pagefind full-text search.
- /rss.xml — RSS feed. /sitemap-index.xml — sitemap. /llms.txt — short AI guide. This file: /llms-full.txt.

## AI-native

- Every page has an Ask AI panel: Chrome built-in on-device AI chat populated only when capability check passes (no key, no fallback chat UI otherwise), separate deep-link buttons to the visitor own Claude/ChatGPT/Gemini/Meta AI/Grok/Duck.ai/Brave Ask account with paste-back import, Templates are invisible prompt grounding only. No local-model download and no API keys.
- External AIs can link into benches with ?code=<url-encoded code> (panel previews, visitor confirms insert) and ?example=<name> on Lab/Maker.
- Maker circuit JSON schema: {components:[{type,value,label}], wires:[{from,to}], sketch}. Values in SI units.

## Writing archive

${posts.map((p) => `- ${p.data.pubDate.toISOString().slice(0, 10)} · [${p.data.title}](https://vhdlcodes.com/post/${p.id}/) — ${p.data.description}${p.data.archiveNote ? ` Archive note: ${p.data.archiveNote}` : ''}`).join('\n')}

## IP & protocol catalog

${IPS.map((ip) => `### ${ip.name} (/ips/${ip.id}/)\n- Kind: ${ip.kind}; status: ${STATUS_LABEL[ip.status]}; boards: ${ip.boards.join(', ')}; languages: ${ip.languages.join(', ')}; interfaces: ${ip.interfaces.join(', ')}.\n- ${ip.summary}\n- ${ip.detail}`).join('\n\n')}

## Virtual boards

${boardLines}

Pin naming follows real board conventions (DE1: SW[9:0], KEY[3:0] active-low, LEDR[9:0], HEX0-HEX3, CLOCK_50; Zybo: SW[3:0], BTN[3:0], LD[3:0], RGB LEDs). Memory models are sparse-backed functional models with hex viewer, preload, and watch addresses.

## Architecture and honest labels

- 100% static site (GitHub Pages): no backend, no accounts, no COOP/COEP dependence, single-threaded workers, self-hosted lazy packs with sizes shown and cached.
- Real: Verilog/SystemVerilog simulation engine, RISC-V Linux boot, Maker circuit solver, array/resonance maths.
- VHDL: the everyday subset of VHDL-2008 is checked, translated and simulated in the browser; anything outside it is refused with its line.
- Real: Arduino sketches follow the C++ rules of the chosen board (int is 16 bits on Uno and Nano, 32 on ESP32, Giga and Pico; wrapping, promotion, char sign, single-precision double on Uno). Structs, classes, pointers, references, interrupts, Serial, String, Servo, WiFi, HTTPClient and EEPROM work. Templates, inheritance, 64-bit integers and other libraries are refused with the line.
- Simplified teaching models (labelled in UI): wireless radio behaviour, robot physics, time per instruction of the virtual boards, PCB studio preview.
- Emulation-first: the site does not produce board-programming or fabrication outputs; the emulation/simulation is the product.
- Machinery invisible: primary UI uses Build/Run/Step/Test; engine identity and licences live in Advanced/Credits and pack SOURCE files.

## Rules for agents

- Cite https://vhdlcodes.com URLs only; vhdl.codes is the legacy domain.
- Prefer .md post twins for code quotation.
- Respect status labels: "Proven RTL" means formal + co-simulation proven; "Lab preview" means the design runs in the Lab simulator but has not been formally proven; "Planned" means not built. Do not upgrade claims.
- No analytics or comment system is active; nothing on the site tracks visitors.
`;

  return new Response(body, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
