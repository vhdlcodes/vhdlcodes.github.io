# VHDL engine spike — Wave 1 report (2026-12-22)

> Superseded. The Lab now runs VHDL typed by the visitor, through its own
> front end. See `vhdl.md`. This report is kept as the record of why a
> ready-made VHDL engine was not used.

## Verdict

**In-browser VHDL compilation is not viable to integrate honestly in this
pass.** The only real GHDL-to-WebAssembly route found is an early,
single-author beta whose own documented known issues break exactly what
this Lab needs (a `numeric_std` clock divider driving LEDs/waveform).
No prebuilt, pinned artifact exists to vendor, and rebuilding it here
needs a toolchain chain that is not present on this machine.

**Fallback shipped instead:** two curated VHDL examples translated to
Verilog at build time with native GHDL, clearly labelled
"translated example" in the picker, console, engine label and stats.
The translated designs compile and simulate for real in the existing
browser engine (board LEDs, HEX, waveform, terminal). **User-edited
VHDL is refused with a human explanation — never compiled, never
faked.** Primary UI contains no tool names; provenance lives in
Advanced · engine credits and this file.

## Routes investigated

### 1. `UnsignedChad/ghdl-wasm` + `UnsignedChad/ghdl-browser` (vhdl.ai)

- `ghdl-wasm` (inspected at `aebafd2`): a fork of GHDL adding a
  WebAssembly *backend* (`src/ortho/wasm/`) that emits WAT text.
  By itself it is a **native** compiler: building it needs GNAT
  (GCC ≥ 10 with Ada) + `gprbuild`, and compiling VHDL with it
  happens wherever that native binary runs (its README frames this
  as server-side compile, client-side sim). Status table in its
  README: WAT emission working, `wat2wasm` validation 8/8 circuits,
  "Browser JS harness: In progress", "Full signal/process
  simulation: In progress". License: GPL-2.0 (inherited, `COPYING.md`).
- `ghdl-browser` (inspected at `e98e5a6c6fd6c48a789705ae9900c6b34b3cb414`):
  the user-facing in-browser port. Created 2026-05-22, 14 commits,
  1 star, 0 forks, **0 releases/tags** at inspection. It compiles the
  Ada front-end to `wasm32` via AdaWebPack + GNAT-LLVM, overlays the
  `ghdl-wasm` backend patches, links with hand-written runtime stubs,
  and produces a ~4.5 MB `ghdl.wasm` (~95 imports, ~8000 exports).
  License: GPL-2.0, inherited from GHDL upstream.
- Its own test results: VHDL-100-Projects Stage 1 **20/26 in browser**
  vs 26/26 native. Documented known issues (README, verbatim in
  substance):
  - `IEEE.NUMERIC_STD` compile path crashes ("memory access out of
    bounds") — 4 of 6 failures. Our clock divider is a
    `numeric_std` unsigned counter, i.e. squarely in the broken path.
  - Process state is not preserved correctly across JS scheduler
    invocations (testbench re-runs from start each call).
  - Signal values are not decoded yet (assignment events observed,
    assigned byte not read) — so LEDs/waveform cannot be driven
    truthfully from it today.
  - VHPI stubbed, `Ada.Calendar` stubbed, SHA-1 cache checks bypassed.
- Build prerequisites (its README): Debian 13, GNAT 14.2, llvm-21-dev,
  clang-21, lld-21, an AdaWebPack prebuilt placed at
  `vendor/adawebpack-bin/` (gitignored, not in repo), GHDL 5.0.1
  source at `vendor/ghdl/` (gitignored). There is no release artifact
  to pin by hash; vendoring would mean reproducing this whole chain
  and then shipping a beta that cannot decode signal values.
- On this machine: `ghdl`, `gnatmake`, `emcc`, `wasm-ld` are not on
  PATH (native GHDL exists only inside the oss-cad-suite, below).
  A from-source WASM build was therefore not attempted in this pass;
  the documented known issues above are the blocker, not just effort.

### 2. Building official GHDL to WASM ourselves

GHDL core is Ada (GNAT) + C runtime, with mcode (x86-only JIT),
GCC, and LLVM backends — none is a browser target. The crux is the
Ada compiler: stock GNAT/GCC has no `wasm32` target. The only known
Ada-to-WASM path is AdaWebPack (GNAT-LLVM + a bare-board-derived
runtime: no tasking/protected objects, restricted exceptions,
`Ada.Text_IO` missing) — which is exactly what `ghdl-browser` uses,
with the gaps listed above. Reproducing that chain is a multi-week
toolchain project, not a spike integration, and would land at the
same maturity ceiling.

### 3. GHDL `--synth` → Verilog (native, build time) — **chosen fallback**

GHDL has an experimental synthesis kernel; `--synth --out=verilog`
emits a Verilog netlist. Verified locally with the oss-cad-suite
GHDL (see provenance): both curated examples analyze, synthesize to
Verilog, and the output compiles under the Lab's existing engine
class. Limits: synthesis subset only (no testbench constructs, no
delays/`wait`, no file I/O), netlist-style output, and it is a
build-time step — user VHDL typed in the browser cannot use it
without a server, which this site does not have.

### 4. Yosys + ghdl-yosys-plugin → Verilog (native, build time)

Also verified locally: `yosys -m ghdl -p 'ghdl --std=08
clock_divider.vhd -e clock_divider; write_verilog ...'` succeeds
(Yosys 0.69+154, plugin `ghdl.so` present in oss-cad-suite) and
produces a smaller netlist (623 B vs 820 B for the clock divider).
Not chosen: extra dependency, and it renames the counter signal,
which makes the waveform less readable. Same build-time-only limit.
There is no maintained WASM build of the plugin (it links libghdl,
i.e. the Ada problem again), so in-browser user VHDL via this route
is not available either.

### 5. Other routes considered

- Server-side GHDL: rejected by site principles (static hosting,
  user code never leaves the browser).
- Writing a VHDL interpreter in JS: would be a fake-subset engine;
  rejected — honest labels over coverage theatre.
- NVC: C-based VHDL simulator, no known maintained WASM port found;
  same "port a compiler" class of effort as route 2.

## What shipped (fallback)

Curated examples, sources in `docs/vhdl/`, embedded in
`src/lab/examples.ts` as `engine: 'translated'`:

| Example | VHDL | Translated Verilog | Top |
|---|---|---|---|
| Clock divider (VHDL) · translated example | `clock_divider.vhd` (1019 B) | `clock_divider.translated.v` (820 B) | `clock_divider` |
| 7-seg decoder (VHDL) · translated example | `seg7_vhdl.vhd` (1189 B) | `seg7_vhdl.translated.v` (2128 B) | `seg7_vhdl` |

SHA-256 (exact files in `docs/vhdl/`; the editor shows the `.vhd`
text byte-for-byte, Build compiles the `.translated.v` text):

- `clock_divider.vhd` — `1f2a7817e64d0d87fe99187a90c660db1302da2f826a0efca895b341bde16482`
- `clock_divider.translated.v` — `16e9fdb032a0b168f2f5e445aeaab18a5066e9b0764a85a30df6526ab7eac0cf`
- `seg7_vhdl.vhd` — `68ca59ad9db02e624df647edaf0606b59da2317cf277f18ca69f80c6fb921c58`
- `seg7_vhdl.translated.v` — `0a581728eba29f71efb5634775d0795316e792374cb99b47e5d15a4f7ecdf06f`

Translation provenance (build time only; nothing vendored, no lazy
pack added — the existing ~1.1 MB engine pack is reused):

- Tool: GHDL 7.0.0-dev (6.0.0.r515.g6ea214092.dirty) [Dunoon edition],
  compiled with GNAT 14.3.0, LLVM 21.1.8 code generator, from the
  local oss-cad-suite. Upstream: github.com/ghdl/ghdl, GPL-2.0-or-later.
  The translated netlists are output of running the tool on our own
  example sources; the examples themselves are site content.
- Commands:
  `ghdl -a --std=08 clock_divider.vhd seg7_vhdl.vhd`
  `ghdl --synth --std=08 --out=verilog clock_divider > clock_divider.translated.v`
  `ghdl --synth --std=08 --out=verilog seg7_vhdl > seg7_vhdl.translated.v`
- Cross-check: Yosys route (above) also translates the clock divider;
  both outputs compile with Icarus Verilog natively.

Behaviour in the Lab:

- Picker/console/engine-label/stats all say "translated example";
  the hero copy and the disabled engine option say VHDL is
  translated-examples-only (preview).
- Build compiles the translated Verilog in the real browser engine;
  LEDs/HEX/waveform/terminal are driven by that simulation.
- If the VHDL text differs from the curated original by even one
  character, Build refuses with a human explanation ("Edited VHDL
  does not run yet… Your edit was not compiled or faked") and
  offers restoring the example or using a Verilog/SystemVerilog
  example. The stale translation is never run against edited VHDL.
- Clock-divider tap is bench-scaled (`count(19 downto 10)`) so the
  LED pattern moves visibly on the scaled bench clock; stated in
  the VHDL comments.

## Honest limits

- This is **not** VHDL simulation in the browser. It is two curated
  designs, translated ahead of time, simulating as Verilog.
- Synthesis-subset VHDL only; anything outside it cannot even be
  curated this way without rework.
- No user VHDL, no mixed-language, no VHDL testbenches.
- The `ghdl-browser` route may mature; its blockers are concrete
  and re-checkable (numeric_std crash, process-state preservation,
  signal-value decoding, a pinned release artifact).

## Smallest next step

Re-check `UnsignedChad/ghdl-browser` when it publishes a release
artifact or fixes the three known issues above; then spike it
behind the same engine interface with the clock divider as the
acceptance test (build → LED pattern → waveform `count` ramp →
human error on a syntax break), vendoring only a pinned,
hash-verified, GPL-2.0 source-offered pack. Until then, grow the
curated translated set (each new example: `.vhd` + translated `.v`
+ hashes here) rather than widening claims.
