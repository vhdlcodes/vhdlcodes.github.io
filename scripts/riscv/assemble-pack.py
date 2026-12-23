#!/usr/bin/env python3
"""Assemble public/riscv pack from riscv-lane build outputs.

Layout (all static, GitHub-Pages friendly, every file < 1 MB):
  riscvemu64.mjs / .wasm   emulator (built from source, MIT)
  worker.mjs               worker glue
  images/bbl64.bin.gz      boot firmware (gzip)
  images/kernel-riscv64.bin.gz.part0/1   kernel, compressed + chunked
  rootfs/rootfs.json       block-device info
  rootfs/blkNNNNNNNNN.bin.gz  ext2 blocks, lazy + cached
  manifest.json            sizes + sha256 for every shipped file
  LICENSE / SOURCE.md      copied in by the caller
"""
import gzip
import hashlib
import json
import os
import shutil

LANE = "/home/jarvis/work/riscv-lane"
REPO = "/home/jarvis/work/vhdlcodes-astro"
OUT = os.path.join(REPO, "public", "riscv")


def sha(b):
    return hashlib.sha256(b).hexdigest()


def gz(b):
    return gzip.compress(b, compresslevel=9, mtime=0)


if os.path.exists(OUT):
    shutil.rmtree(OUT)
os.makedirs(os.path.join(OUT, "images"))
os.makedirs(os.path.join(OUT, "rootfs"))

manifest = {"name": "vhdlcodes-riscv-linux", "version": 1, "ramMb": 128,
            "files": []}


def ship(relpath, data):
    dest = os.path.join(OUT, relpath)
    with open(dest, "wb") as f:
        f.write(data)
    manifest["files"].append(
        {"path": relpath, "bytes": len(data), "sha256": sha(data)})
    return len(data)


emu_mjs = open(os.path.join(
    LANE, "tinyemu-2019-12-21/out/riscvemu64.mjs"), "rb").read()
emu_wasm = open(os.path.join(
    LANE, "tinyemu-2019-12-21/out/riscvemu64.wasm"), "rb").read()
worker = open(os.path.join(LANE, "worker.mjs"), "rb").read()
ship("riscvemu64.mjs", emu_mjs)
ship("riscvemu64.wasm", emu_wasm)
ship("worker.mjs", worker)

boot_files = []
for name in ["bbl64.bin", "kernel-riscv64.bin"]:
    raw = open(os.path.join(LANE, name), "rb").read()
    comp = gz(raw)
    # Chunk compressed payloads at ~1 MB.
    chunks = []
    step = 1024 * 1024
    parts = [comp[i:i + step] for i in range(0, len(comp), step)]
    for idx, part in enumerate(parts):
        if len(parts) == 1:
            rel = f"images/{name}.gz"
        else:
            rel = f"images/{name}.gz.part{idx}"
        ship(rel, part)
        chunks.append({"url": rel, "bytes": len(part), "sha256": sha(part)})
    boot_files.append({
        "name": name, "size": len(raw), "sha256": sha(raw),
        "compressedBytes": len(comp), "chunks": chunks,
    })

blocks_dir = os.path.join(LANE, "rootfs-blocks")
info = json.load(open(os.path.join(blocks_dir, "rootfs.json")))
ship("rootfs/rootfs.json",
     open(os.path.join(blocks_dir, "rootfs.json"), "rb").read())
rootfs_compressed = 0
for i in range(info["n_block"]):
    raw = open(os.path.join(blocks_dir, f"blk{i:09d}.bin"), "rb").read()
    rootfs_compressed += ship(f"rootfs/blk{i:09d}.bin.gz", gz(raw))

manifest["boot"] = {
    "files": boot_files,
    "downloadBytes": sum(f["compressedBytes"] for f in boot_files)
    + len(emu_mjs) + len(emu_wasm) + len(worker),
}
manifest["rootfs"] = {
    "imageBytes": info["block_size"] * 1024 * info["n_block"],
    "blockKb": info["block_size"],
    "nBlock": info["n_block"],
    "compressedBytes": rootfs_compressed,
    "infoUrl": "rootfs/rootfs.json",
}
manifest["emulator"] = {"jsBytes": len(emu_mjs), "wasmBytes": len(emu_wasm)}
with open(os.path.join(OUT, "manifest.json"), "w") as f:
    json.dump(manifest, f, indent=1)
total = sum(f["bytes"] for f in manifest["files"])
print(f"pack: {len(manifest['files'])} files, {total} bytes total")
print(f"boot download: {manifest['boot']['downloadBytes']} bytes; "
      f"rootfs compressed total: {rootfs_compressed} bytes "
      f"(image {manifest['rootfs']['imageBytes']})")
print(f"emulator wasm {len(emu_wasm)} + js {len(emu_mjs)}")
