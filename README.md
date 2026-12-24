# vhdlcodes.com

Prasad Pandit's hardware site: a landing page, an in-browser HDL Lab
(emulated Altera DE1, Xilinx Zybo, Lattice iCE40/ECP5, and Gowin boards; emulation-first, no physical board required), writing, projects, and an
IP & protocol catalog — on the road from RTL to GDSII.

AI agents: start at `/llms.txt` (short guide) or `/llms-full.txt`
(complete briefing). Both are generated from the same data the site
renders.

## Develop

```sh
npm install
npm run dev          # local preview
npm run build        # examples index + astro build + Pagefind into dist/
npm run check        # astro check (must be 0/0/0)
npm run test:sketch  # Arduino sketch engine: C++ rules, timing, messages
npm run test:maker   # circuit solver / Maker unit tests
npm run test:ai      # AI panel logic tests
npm run test:rf      # antenna/QAM/noise maths tests
npm run test:catalog # examples/ catalog drift guard
npm run test:fpga    # FPGA page: synthesis, placement, routing, timing
npm run test:riscv   # RISC-V core and pipeline
npm run test:protocols # protocol waveforms and decoders
npm run test:correctness # published formulas and tables against the site
npm run test:unit    # every test that needs no browser; also run before each deploy
npm run test:site    # headless site smoke + screenshots
npm run test:qa      # full QA: all pages desktop+mobile, interactions, a11y
npm run perf         # per-page initial KB (gzip) + lazy-pack assertions
```

Node 22+. Astro + MDX + sitemap + RSS + Pagefind. Static output only —
published to GitHub Pages by `.github/workflows/deploy.yml`. The one-time
setup is in `docs/launch.md`.

## Structure

- `src/pages/` — Home, Lab, Read (`/blog/`, posts at legacy `/post/<id>/`
  with Markdown twins at `/post/<id>.md`), Projects, IPs & Protocols,
  About, Contact, Search, RSS, `llms.txt`, `llms-full.txt`.
- `src/content/blog/` — migrated archive posts (2016–2018).
- `src/data/catalog.ts` — IP/protocol/module catalog; drives `/ips/`
  pages and the llms files.
- `src/lab/` — the HDL Lab: `ui.ts` (the page), `real-engine.ts` and
  `engine-worker.ts` (simulator), `harness.ts` (board test bench),
  `vhdl/` (VHDL front end), `vga.ts` (monitor), `trace.ts` and
  `waveform.ts` (exact waveform), `pcb.ts` (board drawings),
  `boards.ts`, `examples.ts`.
- `src/fpga/` — the FPGA page: `synth.ts` (Verilog/VHDL to gates),
  `chip.ts` (lookup tables, placement, routing, timing, simulation),
  `view.ts` (drawing), `designs.ts`.
- `src/riscv/` — the Processors page: `cpu.ts` (instructions and
  pipeline), `datapath.ts`, `viewer.ts`.
- `src/styles/` — Signal Lab design system (`global.css`, `system.css`) and one file
  per page.
- `examples/` — **the examples catalog**: one folder per Lab/Maker
  example (code files + `metadata.json`). Feeds the Lab picker,
  its searchable list, Home gallery, Learn, and llms.txt. See
  `examples/README.md` to add/expand examples.
- `src/wireless/rf.ts` — antenna/bands/noise/QAM teaching maths
  (exact wavelength/resonance; labelled simplified models for
  impedance/gain/BER), unit-tested in `tests/rf-tests.ts`.
- `scripts/test-qa.mjs` — full QA matrix; `scripts/perf-report.mjs`
  — initial-transfer budget (worst page well under 500 KB gzipped;
  engine/RISC-V/Pagefind packs lazy-load on user action only).
  GitHub Pages note: no custom cache headers are possible on Pages;
  content-hashed `/_astro/*` asset names make its default caching safe.

## Lab status

Works today: Verilog, SystemVerilog and a VHDL subset on virtual boards;
switches, buttons, LEDs, seven-segment digits, UART terminal, VGA frames
and an exact waveform. Not built: SPI, I2C and I2S partners, character
LCD, LED matrix, external memories, and synthesis to layout.
