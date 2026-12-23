# Corresponding Source & Provenance — RISC-V Linux pack

Everything in `/riscv/` is static files. The machine runs entirely in
the visitor's browser (single-threaded Web Worker, no server, no
SharedArrayBuffer). This file records where every binary came from,
its licence, and how to get or rebuild the corresponding source.
SHA-256 of every shipped file is in `manifest.json` alongside.

## Emulator — `riscvemu64.mjs`, `riscvemu64.wasm`, `worker.mjs`

- TinyEMU 2019-12-21 by Fabrice Bellard, MIT licence (`LICENSE`
  alongside). Source release: https://bellard.org/tinyemu/
  (`tinyemu-2019-12-21.tar.gz`,
  sha256 `be8351f2121819b3172fcedce5cb1826fa12c87da1b7ed98f269d3e802a05555`).
- Built from that source for this site with Emscripten 6.0.6.
  Fork changes (kept in the site repo under `scripts/riscv/`):
  `js/lib.js` rewritten for a Web Worker (console/framebuffer events
  forwarded to the page, preloaded + Cache-Storage file loading,
  gzip-inflated rootfs blocks); `jsemu.c` gains pause/resume and two
  wget callback trampolines (Emscripten 6 removed `Runtime.dynCall`);
  `block_net.c` block filenames gain a `.gz` suffix. No CPU, machine,
  or VirtIO behaviour changes. No SLIRP/network code is exercised:
  this build has no network interface.
- `worker.mjs` is original site code (see repo).

## Kernel + boot firmware — `images/kernel-riscv64.bin.gz.part*`, `images/bbl64.bin.gz`

- The JSLinux Buildroot images published by Fabrice Bellard at
  https://bellard.org/jslinux/ (`kernel-riscv64.bin`,
  sha256 `65ca70a6560a730396ab61488d1cf46089b32da5af7e535e03c180cd5bcc8e75`;
  `bbl64.bin`,
  sha256 `293610cea7af6c75e4a8337e16c0d62834becbf31ffd9cca35e0c211602349db`),
  gzip-compressed and chunked here without other modification.
- Kernel: Linux 4.15.0 riscv64 (built 2018-11-08, Buildroot gcc
  7.3.0), GPL-2.0. Corresponding source: Linux 4.15 from
  https://kernel.org plus Bellard's Buildroot tree and configuration
  at https://bellard.org/tinyemu/buildroot.html
  (`buildroot-riscv-2018-10-20.tar.gz`, `riscv64_defconfig`).
  This is a written offer of the corresponding source as published
  by the original distributor; the site additionally links it from
  the Processors page Advanced credits.
- `bbl64.bin` is the Berkeley Boot Loader (riscv-pk, BSD-licensed),
  built in the same Buildroot flow.

## Root filesystem — `rootfs/rootfs.json`, `rootfs/blk*.bin.gz`

Built for this site; not a downloaded image:

- BusyBox 1.36.1, GPL-2.0, source from
  https://busybox.net/downloads/busybox-1.36.1.tar.bz2
  (sha256 `b8cc24c9574d809e7279c3be349795c5d5ceb6fdf19ca709f80cde50e47de314`,
  matching busybox.net's published checksum), `defconfig` +
  `CONFIG_STATIC=y`, minus `CONFIG_TC`, cross-compiled static for
  riscv64 with the Bootlin uClibc toolchain
  `riscv64-lp64d--uclibc--stable-2024.02-1` (toolchains.bootlin.com,
  tarball sha256
  `fef3c40af643c9e52e88d3e8e93ec6f0fc921d7edf6e6edb7ed413abc590d3e7`).
- `/sbin/init`, `/etc/motd`, and the `hello` / `primes` demo programs
  are original site code; demo sources ship in the guest at
  `/usr/src/` and in the repo under `scripts/riscv/rootfs/`.
- Packed as a 16 MB ext2 image, split into 256 KB blocks
  (upstream splitimg format), each gzip-compressed; blocks download
  lazily on first guest access and are cached by the browser.
  Writes live only in the tab's memory; reset is a clean system.

## Rebuild

`docs/riscv-linux.md` in the site repo lists the exact steps and
pinned inputs (emulator build, BusyBox build, rootfs assembly, pack
assembly with manifest).
