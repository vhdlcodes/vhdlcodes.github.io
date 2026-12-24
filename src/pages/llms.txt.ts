import { getCollection } from 'astro:content';
import { IPS, STATUS_LABEL } from '../data/catalog';
import { EXAMPLE_CATALOG } from '../data/examples-catalog';
import type { APIContext } from 'astro';

/**
 * /llms.txt — AI-agent guide in the llmstxt.org format.
 * Generated from the same data the site renders, so it cannot drift.
 */
export async function GET(_context: APIContext) {
  const posts = (await getCollection('blog', ({ data }) => !data.draft)).sort(
    (a, b) => b.data.pubDate.valueOf() - a.data.pubDate.valueOf(),
  );

  const body = `# vhdlcodes

> vhdlcodes.com is Prasad Pandit's hardware site: HDL tutorials, an in-browser HDL emulation lab (Altera DE1, Xilinx Zybo, Lattice iCE40/ECP5, Gowin boards — emulation-first, no physical board required), a Maker circuit bench, PCB studio, wireless lab, guided Learn tracks, a catalog of IP/protocol modules, and an RTL-to-GDSII ASIC showcase. The intent: a visitor (human or AI agent) can learn and build from transistor to chip in the browser. 100% static hosting; every engine runs client-side; honest labels distinguish real engines and simplified teaching models.

## Start here

- [Home](https://vhdlcodes.com/): landing page and vision — RTL to GDSII in the browser.
- [HDL Lab](https://vhdlcodes.com/lab/): interactive bench. VHDL, Verilog and SystemVerilog, including the visitor's own code, compile and simulate for real in the browser on emulated DE1/DE1-SoC/Zybo/Arty/iCEBreaker/ULX3S/Tang Nano boards; own designs with several files, saved in the browser, share links. UART terminal, VGA monitor showing the frame made by the design, exact waveform with cursors, reorderable panels.
- [FPGA Explorer](https://vhdlcodes.com/fpga/): live FPGA architecture — 12x8 CLB fabric (LUT4/LUT6 + carry + flip-flop + muxes), BRAM/DSP columns, IO ring, clock tree, switch-matrix routing with PIPs/congestion/critical path; map/place/route/program/run animation for counter/traffic/ALU/UART, zoom chip->CLB->inside LUT (editable SRAM truth table + mux tree), probe LUTs/nets, BRAM viewer, SRAM vs antifuse explainer. Emulation/visualization only, no bitstream download.
- [Maker](https://vhdlcodes.com/maker/): breadboard + grid circuit playground, virtual Uno/Giga/ESP32-class boards, animated circuit solver with parasitics/burning, pop-up value knobs with standard-value chips, wireless on the breadboard (FM/AM, Wi-Fi, BLE, beamforming), robots, real-hardware bridge (Web Bluetooth/Serial/camera) and virtual-real pairing.
- [Learn](https://vhdlcodes.com/learn/): five tracks (circuits, boards and code, circuit boards, radio, chips), each led by an experiment on the page with a goal to reach; the other lessons open benches.
- [PCB Studio](https://vhdlcodes.com/pcb/): two-layer board layout with 45-degree routing, vias, ground pour, live rule checks, an autorouter, layer views and track impedance. No fabrication files.
- [Wireless](https://vhdlcodes.com/wireless/): antenna designer (trace/patch/dipole/monopole/loop/IFA/PIFA, length/width/substrate, S11/VSWR, pattern, L/C matching), bands explorer (FM, 433, 868/915 LoRa, GPS L1, 2.4 GHz Bluetooth/Wi-Fi, 5 GHz, 6 GHz Wi-Fi 6E), two-antenna TX/RX link (bits→modulation ASK/FSK/BPSK/QPSK/16/64-QAM→upconvert→channel path-loss/noise/multipath/obstacle→filter/downconvert/demodulate→recovered bits+BER), FDM frequency multiplexing (3 simultaneous channels, receiver filter selection, guard bands/overlap), noise-cancellation play (filter/shield/differential/grounding, SNR+BER), QAM playground (QPSK–256-QAM constellation, EVM/BER, OFDM, Wi-Fi rate scaling, ASK/FSK/PSK comparison), beamforming (exact array maths), Wi-Fi/Bluetooth explainers, build-your-own-protocol.
- [Read](https://vhdlcodes.com/blog/): tutorials and writing archive (2016–present). Every post is also available as clean Markdown at the same URL with a .md suffix, e.g. https://vhdlcodes.com/post/clockdivider.md
- [Projects](https://vhdlcodes.com/projects/): board-aligned projects (DE1/Zybo), ASIC-flow showcase, and tools.
- [IPs & Protocols](https://vhdlcodes.com/ips/): catalog of reusable blocks, each with a page and a Lab deep-link.
- [Processors](https://vhdlcodes.com/processors/): RISC-V + Linux in the browser — WASM emulator path (usable speed) vs RTL-simulated core (cycle showcase), labelled honestly.
- [RISC-V execution](https://vhdlcodes.com/processors/#execution): RV32I-subset core stepped cycle by cycle — single-cycle vs 5-stage pipeline (forwarding, load-use bubble, branch flush, 2-bit predictor), breakpoints/watchpoints/reverse-step, datapath + waveform. Examples: /processors/?example=riscv-fibonacci#execution (also riscv-add-loop, riscv-load-store, riscv-branch, riscv-uart-out). Linux is a separate WASM emulator lane, not cycle-stepped.
- [About](https://vhdlcodes.com/about/): who Prasad is, and the chip-to-product quality-first mission.
- [Search](https://vhdlcodes.com/search/): full-text search (Pagefind).
- [RSS](https://vhdlcodes.com/rss.xml): writing feed.
- [Full AI guide](https://vhdlcodes.com/llms-full.txt): complete site map, catalog, and Lab capability notes in one file.

## AI-native

- Every page has an Ask AI panel: Chrome built-in on-device AI chat populated only when capability check passes (no key, no fallback chat UI otherwise), separate deep-link buttons to the visitor own Claude/ChatGPT/Gemini/Meta AI/Grok/Duck.ai/Brave Ask account with paste-back import, Templates are invisible prompt grounding only. No local-model download and no API keys.
- External AIs can link into benches with ?code=<url-encoded code> (panel previews, visitor confirms insert) and ?example=<name> on Lab/Maker.
- Maker circuit JSON schema: {components:[{type,value,label}], wires:[{from,to}], sketch}. Values in SI units.

## Writing

${posts.map((p) => `- [${p.data.title}](https://vhdlcodes.com/post/${p.id}/): ${p.data.description} Markdown: https://vhdlcodes.com/post/${p.id}.md`).join('\n')}

## Examples catalog

One folder per example in the repo (examples/<id>/metadata.json + code files); the Lab page has example bubbles plus a searchable/filterable list (language/board/difficulty/protocol). Deep-link Lab examples as /lab/?example=<id>, Maker as /maker/#example=<id> (or ?example=<id>).

${EXAMPLE_CATALOG.map((e) => `- [${e.title}](https://vhdlcodes.com${e.href}): ${e.surface} · ${e.language} · ${e.board} · ${e.difficulty}${e.protocol ? ` · ${e.protocol}` : ''} · engine: ${e.engine}. ${e.description}`).join('\n')}

## IPs & Protocols

${IPS.map((ip) => `- [${ip.name}](https://vhdlcodes.com/ips/${ip.id}/): ${ip.summary} Status: ${STATUS_LABEL[ip.status]}. Boards: ${ip.boards.join(', ')}.`).join('\n')}

## How AI agents should use this site

- Cite canonical URLs on https://vhdlcodes.com (the .codes domain is legacy and will redirect; do not cite it).
- Prefer the .md version of a post when quoting or summarising tutorial code.
- Deep-link Lab examples as https://vhdlcodes.com/lab/?example=<id> and Maker examples as https://vhdlcodes.com/maker/#example=<id> (ids in the Examples catalog above).
- Lab honesty: VHDL, Verilog and SystemVerilog compile and simulate for real in the browser engine; VHDL outside the supported subset is refused with its line; roadmap examples are labelled demo. Statuses on IP pages state what is proven today.
- Structured data (JSON-LD), sitemap.xml, RSS, and this file are generated from the same source data as the pages; trust them over scraped navigation.
`;

  return new Response(body, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
