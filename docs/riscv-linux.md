# RISC-V Linux lane — build & provenance notes

Wave 2 (2026-12-22): real riscv64 Linux boots in the browser on the
Processors page and in Lab panel 12. 100% static (GitHub Pages):
single-threaded Web Worker, no COOP/COEP, no SharedArrayBuffer, no
server, no external runtime services. Packs lazy-load on Boot with
size shown first and are cached (Cache Storage) afterwards.

## What ships (`public/riscv/`, ~3.1 MB total, every file < 1 MB)

| Piece | Size | Origin |
|---|---|---|
| `riscvemu64.wasm` + `.mjs` | 163 KB + 24 KB | TinyEMU 2019-12-21 (MIT) built from source, Emscripten 6.0.6, fork glue in `scripts/riscv/lib.js` |
| `worker.mjs` | 2.4 KB | original site code |
| `images/kernel-riscv64.bin.gz.part0/1` | 1.91 MB compressed (3.98 MB raw) | JSLinux kernel 4.15.0-riscv64, GPL-2.0, chunked |
| `images/bbl64.bin.gz` | 10 KB compressed | JSLinux boot firmware (riscv-pk) |
| `rootfs/blk*.bin.gz` (64 × 256 KB) | 0.97 MB compressed total, lazy | ext2 image built here: BusyBox 1.36.1 static + site init/demos |
| `manifest.json`, `LICENSE`, `SOURCE.md` | — | hashes + provenance + GPL source offer |

Boot download ≈ 2.1 MB (emulator + kernel + firmware, sha256-verified,
progress shown); rootfs blocks stream in on first guest touch and are
cached. Guest: 128 MB RAM, virtio console + virtio block, no network
(loopback only, labelled in UI). Console flows through `ConsoleBus`
(transport `virtio`) to the terminal and the 80×25 VGA tee — same
session both views. Pause freezes the guest CPU; Reset/Power are a
fresh worker (clean machine). No snapshot/restore yet — labelled.

## Why ext2 blocks, not initramfs or 9P

Verified by booting: the JSLinux 4.15 kernel has no initramfs support
(`VFS: Unable to mount root fs` with both gz and raw cpio), and its
current JSLinux rootfs is a remote 9P filesystem on vfsync.org —
an external runtime dependency we do not take. Virtio-blk ext2 is the
original JSLinux mode and gives lazy chunked loading for free
(upstream splitimg block format; our fork adds `.gz` blocks inflated
in `lib.js`).

## Rebuild (starklabs, user-space toolchains)

Inputs pinned by sha256 in `public/riscv/SOURCE.md`: TinyEMU tarball,
JSLinux kernel/bbl, BusyBox tarball (checksum verified against
busybox.net), Bootlin riscv64 uClibc toolchain.

1. Emulator: `scripts/riscv/build-emu.sh` (needs Emscripten on PATH;
   applies the jsemu.c pause/trampoline patch + block `.gz` patch,
   installs `scripts/riscv/lib.js`).
2. BusyBox: `make defconfig`, `CONFIG_STATIC=y`, `CONFIG_TC` off,
   `make CROSS_COMPILE=riscv64-linux-`.
3. Rootfs: `scripts/riscv/build-ext2.py` (overlay in
   `scripts/riscv/rootfs/`; compiles `hello`/`primes`, mke2fs -d,
   debugfs device nodes, split into blocks).
4. Pack: `scripts/riscv/assemble-pack.py` (gzip, chunk kernel,
   manifest with sha256 of every file), then copy `LICENSE` +
   `SOURCE.md` into `public/riscv/`.

## Tests

`scripts/test-riscv.mjs`: serves `dist/` as plain static files,
drives headless Chromium (CDP): boot to shell prompt (timed), echo
round-trip, uname, ls, /proc/cpuinfo, hello, primes, typing via
keyboard events, pause freezes output, reset reboots to prompt,
power off, no horizontal overflow desktop + mobile, tool names only
inside Advanced credits.
