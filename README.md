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
npm run dev      # local preview
npm run build    # astro build + Pagefind search index into dist/
npm run check    # type check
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

## Lab phases

0. Preview bench: UI shell + demo logic behind the SimEngine interface.
1. Lab v1: Icarus Verilog WASM in a Web Worker; DE1/Zybo cores, VGA,
   UART, LCD, waveform + VCD export.
2. SystemVerilog hardening; VHDL via GHDL-WASM; SPI/QSPI/I2C/I2S
   partners with decode; matrix; camera; inline tutorial embeds.
3. ASIC stages: synthesis, visual place-and-route, GDSII layout showcase (visualization, not fabrication output).
