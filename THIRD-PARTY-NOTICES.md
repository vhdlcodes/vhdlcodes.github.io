# Third-party notices

Original site code/content: all rights reserved (see LICENSE).
The following third-party components are used or redistributed;
each keeps its own licence.

## Fonts (shipped in the built site)
- IBM Plex Sans (variable) and IBM Plex Mono, via Fontsource
  (@fontsource-variable/ibm-plex-sans, @fontsource/ibm-plex-mono).
  SIL Open Font License 1.1. Licence text shipped with the site at
  /licenses/ibm-plex-sans-OFL.txt and /licenses/ibm-plex-mono-OFL.txt
  (copied from the Fontsource packages). IBM Plex is a trademark of
  IBM; no endorsement is implied.

## Lab simulation engine pack (public/engine/, lazy-loaded)
- Icarus Verilog 12 (WebAssembly build), GNU GPL v2 or later.
  Licence text: public/engine/LICENSE. Corresponding source and
  the one local patch: public/engine/SOURCE.md (fork
  github.com/AlexMercer12138/iverilog @ 75c777c, upstream
  github.com/steveicarus/iverilog). The fork is a third-party
  repository; mirroring it under the project account is planned so
  the source offer does not depend on a third party.

## RISC-V Linux pack (public/riscv/, lazy-loaded)
Full provenance, checksums, and rebuild steps:
public/riscv/SOURCE.md and docs/riscv-linux.md.
- TinyEMU 2019-12-21 by Fabrice Bellard - MIT
  (public/riscv/LICENSE).
- Linux kernel 4.15.0 riscv64 - GPL-2.0; corresponding source via
  kernel.org and Bellard's Buildroot tree (see SOURCE.md).
- Berkeley Boot Loader (riscv-pk) - BSD licence.
- BusyBox 1.36.1 - GPL-2.0; source busybox.net (see SOURCE.md).
- uClibc-ng (static runtime in the rootfs binaries) - LGPL-2.1;
  source via the pinned Bootlin toolchain named in SOURCE.md.
- Demo programs and init in the rootfs are original site code.

## Build-time / runtime libraries (npm, not redistributed as source)
Astro, @astrojs/mdx, @astrojs/rss, @astrojs/sitemap (MIT);
Pagefind (MIT); TypeScript (Apache-2.0). See package.json /
package-lock.json for exact versions; licence texts are in each
package in node_modules and at their project sites.

## Names
Board and product names (Arduino, ESP32, Zybo, Arty, DE1-SoC,
iCEBreaker, ULX3S, Tang Nano, RISC-V, etc.) are trademarks of
their owners, used nominatively to describe compatibility and
teaching models. No affiliation or endorsement is implied. The
virtual boards are original artwork and simplified teaching models,
not vendor products.
