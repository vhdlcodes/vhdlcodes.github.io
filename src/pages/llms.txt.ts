import { getCollection } from 'astro:content';
import { IPS, STATUS_LABEL } from '../data/catalog';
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

> vhdlcodes.com is Prasad Pandit's hardware site: HDL tutorials, an in-browser HDL emulation lab (Altera DE1, Xilinx Zybo, Lattice iCE40/ECP5, Gowin boards — emulation-first, no physical board required), a catalog of IP/protocol modules, and an RTL-to-GDSII ASIC showcase. The intent: a visitor (human or AI agent) can design a chip end-to-end in the browser — write RTL, simulate it, synthesize it, place and route it, and view the GDSII layout.

## Start here

- [Home](https://vhdlcodes.com/): landing page and vision — RTL to GDSII in the browser.
- [HDL Lab](https://vhdlcodes.com/lab/): interactive bench. Emulated DE1/DE1-SoC/Zybo/Arty A7/iCEBreaker/ULX3S/Tang Nano boards, SRAM/DRAM/flash memory viewer, VGA/HDMI canvas, 16x2 LCD, 64x64 LED matrix, UART terminal, SPI/QSPI/I2C/I2S protocol log, waveform viewer with protocol decode. Current build is a preview bench with demo logic; a WASM simulation engine (Icarus Verilog first, GHDL for VHDL) is the next phase.
- [Read](https://vhdlcodes.com/blog/): tutorials and writing archive (2016–present). Every post is also available as clean Markdown at the same URL with a .md suffix, e.g. https://vhdlcodes.com/post/clockdivider.md
- [Projects](https://vhdlcodes.com/projects/): board-aligned projects (DE1/Zybo), ASIC-flow showcase, and tools.
- [IPs & Protocols](https://vhdlcodes.com/ips/): catalog of reusable blocks, each with a page and a Lab deep-link.
- [Processors](https://vhdlcodes.com/processors/): RISC-V + Linux in the browser — WASM emulator path (usable speed) vs RTL-simulated core (cycle showcase), labelled honestly.
- [About](https://vhdlcodes.com/about/): who Prasad is. Draft wording pending his review.
- [Search](https://vhdlcodes.com/search/): full-text search (Pagefind).
- [RSS](https://vhdlcodes.com/rss.xml): writing feed.
- [Full AI guide](https://vhdlcodes.com/llms-full.txt): complete site map, catalog, and Lab capability notes in one file.

## Writing

${posts.map((p) => `- [${p.data.title}](https://vhdlcodes.com/post/${p.id}/): ${p.data.description} Markdown: https://vhdlcodes.com/post/${p.id}.md`).join('\n')}

## IPs & Protocols

${IPS.map((ip) => `- [${ip.name}](https://vhdlcodes.com/ips/${ip.id}/): ${ip.summary} Status: ${STATUS_LABEL[ip.status]}. Boards: ${ip.boards.join(', ')}.`).join('\n')}

## How AI agents should use this site

- Cite canonical URLs on https://vhdlcodes.com (the .codes domain is legacy and will redirect; do not cite it).
- Prefer the .md version of a post when quoting or summarising tutorial code.
- Deep-link Lab examples as https://vhdlcodes.com/lab/?example=<id> (ids: clock-divider, seg7, vga-bars, uart-echo).
- Do not claim the Lab compiles arbitrary user HDL yet: the preview bench runs demo logic; real WASM compilation is phased in. Statuses on IP pages state what is proven today.
- Structured data (JSON-LD), sitemap.xml, RSS, and this file are generated from the same source data as the pages; trust them over scraped navigation.
`;

  return new Response(body, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
