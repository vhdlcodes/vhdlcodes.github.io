# Corresponding Source — Lab simulation engine pack

The WebAssembly simulator binaries in this directory (`ivlpp`, `ivl`,
`vvp`) are Icarus Verilog 12, free software under the GNU General
Public License, version 2 or later (see `LICENSE` in this directory).
They are a separate work from the vhdlcodes website code, lazy-loaded
only when a visitor presses Build in the HDL Lab.

## Exact source

- Repository: https://github.com/AlexMercer12138/iverilog
  (a fork of https://github.com/steveicarus/iverilog with a WASM build)
- Revision: `75c777c993c2bbc6ffe7f9138f25a76e14db5325`
- One local patch on top of that revision, in the build clone:
  `ENVIRONMENT=node` changed to `ENVIRONMENT=web,worker` in
  `Makefile.in`, `vvp/Makefile.in`, and `ivlpp/Makefile.in`, so the
  same programs run in a browser Web Worker instead of Node.js.
  No other source changes.

## Reproduce

```sh
git clone https://github.com/AlexMercer12138/iverilog
cd iverilog
git checkout --detach 75c777c993c2bbc6ffe7f9138f25a76e14db5325
sed -i 's/-sENVIRONMENT=node/-sENVIRONMENT=web,worker/' \
  Makefile.in vvp/Makefile.in ivlpp/Makefile.in
git commit -qam 'wasm: build for web,worker'
# Emscripten 6.0.6 + autoconf/flex/bison/gperf on PATH:
bash wasm/build.sh release
# Artifacts: wasm/package/dist/runtime/{ivlpp,ivl,vvp}.{mjs,wasm}
```

SHA-256 hashes of the shipped artifacts are in `manifest.json`
alongside this file.
