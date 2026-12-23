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
npm run test:maker   # circuit solver / Maker unit tests
npm run test:ai      # AI panel logic tests
npm run test:rf      # antenna/QAM/noise maths tests
npm run test:catalog # examples/ catalog drift guard
npm run test:site    # headless site smoke + screenshots
npm run test:qa      # full QA: all pages desktop+mobile, interactions, a11y
npm run perf         # per-page initial KB (gzip) + lazy-pack assertions
```

Node 22+. Astro + MDX + sitemap + RSS + Pagefind. Static output only —
deployable to GitHub Pages via `.github/workflows/deploy.yml`
(prepared, not yet pushed; repository choice pending).

## Structure

- `src/pages/` — Home, Lab, Read (`/blog/`, posts at legacy `/post/<id>/`
  with Markdown twins at `/post/<id>.md`), Projects, IPs & Protocols,
  About, Contact, Search, RSS, `llms.txt`, `llms-full.txt`.
- `src/content/blog/` — migrated archive posts (2016–2018).
- `src/data/catalog.ts` — IP/protocol/module catalog; drives `/ips/`
  pages and the llms files.
- `src/lab/` — Lab core: `boards.ts` (board/memory definitions as data),
  `engine.ts` (SimEngine interface + worker protocol), `demo-engine.ts`
  (Phase-0 JS preview engine), `memory.ts` (sparse SRAM/DRAM/flash
  models), `examples.ts`.
- `src/styles/` — Signal Lab design system (`global.css`) + Lab bench
  styles (`lab.css`).
- `examples/` — **the examples catalog**: one folder per Lab/Maker
  example (code files + `metadata.json`). Feeds Lab bubbles +
  searchable list, Home gallery, Learn, and llms.txt. See
  `examples/README.md` to add/expand examples.
- `src/wireless/rf.ts` — antenna/bands/noise/QAM teaching maths
  (exact wavelength/resonance; labelled simplified models for
  impedance/gain/BER), unit-tested in `tests/rf-tests.ts`.
- `scripts/test-qa.mjs` — full QA matrix; `scripts/perf-report.mjs`
  — initial-transfer budget (worst page well under 500 KB gzipped;
  engine/RISC-V/Pagefind packs lazy-load on user action only).
  GitHub Pages note: no custom cache headers are possible on Pages;
  content-hashed `/_astro/*` asset names make its default caching safe.

## Lab phases

0. Preview bench: UI shell + demo logic behind the SimEngine interface.
1. Lab v1: Icarus Verilog WASM in a Web Worker; DE1/Zybo cores, VGA,
   UART, LCD, waveform + VCD export.
2. SystemVerilog hardening; VHDL via GHDL-WASM; SPI/QSPI/I2C/I2S
   partners with decode; matrix; camera; inline tutorial embeds.
3. ASIC stages: synthesis, visual place-and-route, GDSII layout showcase (visualization, not fabrication output).
