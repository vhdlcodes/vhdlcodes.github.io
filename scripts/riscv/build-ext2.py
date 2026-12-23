#!/usr/bin/env python3
"""Build ext2 rootfs image + splitimg-style block chunks.

The JSLinux kernel has no initramfs support, so the root filesystem
ships as a virtio block device image split into fixed-size blocks
(upstream TinyEMU splitimg format): a JSON info file plus
blkNNNNNNNNN.bin chunks, fetched lazily and cached by the browser.
"""
import json
import os
import shutil
import subprocess

LANE = "/home/jarvis/work/riscv-lane"
OVERLAY = os.path.join(LANE, "rootfs-overlay")
TREE = os.path.join(LANE, "rootfs-tree")
IMG = os.path.join(LANE, "rootfs.ext2")
OUT = os.path.join(LANE, "rootfs-blocks")
SIZE_MB = 16
BLOCK_KB = 256

if os.path.exists(TREE):
    shutil.rmtree(TREE)
for d in ["bin", "sbin", "usr/bin", "usr/sbin", "usr/src", "etc",
          "proc", "sys", "dev", "dev/pts", "tmp", "root", "home"]:
    os.makedirs(os.path.join(TREE, d), exist_ok=True)

shutil.copy(os.path.join(LANE, "busybox-1.36.1", "busybox"),
            os.path.join(TREE, "bin", "busybox"))
os.chmod(os.path.join(TREE, "bin", "busybox"), 0o755)
os.symlink("busybox", os.path.join(TREE, "bin", "sh"))
shutil.copy(os.path.join(OVERLAY, "init"), os.path.join(TREE, "sbin", "init"))
os.chmod(os.path.join(TREE, "sbin", "init"), 0o755)
shutil.copy(os.path.join(OVERLAY, "motd"), os.path.join(TREE, "etc", "motd"))
for name, data in [("etc/passwd", "root:x:0:0:root:/root:/bin/sh\n"),
                   ("etc/group", "root:x:0:\n"),
                   ("etc/hostname", "vhdlcodes\n"),
                   ("root/README.txt",
                    "This Linux runs entirely in your browser tab.\n"
                    "Try: uname -a | ls / | cat /proc/cpuinfo | hello | primes\n"
                    "Sources for the demo programs are in /usr/src.\n")]:
    with open(os.path.join(TREE, name), "w") as f:
        f.write(data)
for demo in ["hello", "primes"]:
    shutil.copy(os.path.join(LANE, demo), os.path.join(TREE, "usr", "bin", demo))
    os.chmod(os.path.join(TREE, "usr", "bin", demo), 0o755)
    shutil.copy(os.path.join(OVERLAY, demo + ".c"),
                os.path.join(TREE, "usr", "src", demo + ".c"))

if os.path.exists(IMG):
    os.remove(IMG)
subprocess.run(["mke2fs", "-q", "-t", "ext2", "-b", "1024",
                "-d", TREE, IMG, f"{SIZE_MB}M"], check=True)
# Device nodes (no root needed via debugfs).
for path, major, minor in [("/dev/console", 5, 1), ("/dev/null", 1, 3),
                           ("/dev/zero", 1, 5), ("/dev/tty", 5, 0)]:
    subprocess.run(["debugfs", "-w", "-R",
                    f"mknod {path} c {major} {minor}", IMG],
                   check=True, capture_output=True)

data = open(IMG, "rb").read()
assert len(data) == SIZE_MB * 1024 * 1024
if os.path.exists(OUT):
    shutil.rmtree(OUT)
os.makedirs(OUT)
block = BLOCK_KB * 1024
n_block = len(data) // block
for i in range(n_block):
    with open(os.path.join(OUT, f"blk{i:09d}.bin"), "wb") as f:
        f.write(data[i * block:(i + 1) * block])
# No prefetch list: blocks load lazily, only what the guest touches.
info = {"block_size": BLOCK_KB, "n_block": n_block}
with open(os.path.join(OUT, "rootfs.json"), "w") as f:
    json.dump(info, f)
print(f"rootfs.ext2 {len(data)} bytes -> {n_block} blocks x {BLOCK_KB}KB in {OUT}")
