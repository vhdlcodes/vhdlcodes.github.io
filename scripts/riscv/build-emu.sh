#!/bin/bash
# Build TinyEMU riscv64 -> WASM (vhdlcodes fork, Emscripten 6).
set -euo pipefail
cd /home/jarvis/work/riscv-lane/tinyemu-2019-12-21
export PATH=/home/jarvis/work/engine-spike/emsdk/upstream/emscripten:/home/jarvis/work/engine-spike/emsdk/upstream/bin:$PATH
export EM_CONFIG=/home/jarvis/work/engine-spike/emsdk/.emscripten

# --- fork patch to jsemu.c (idempotent): pause + wget callback helpers ---
python3 - <<'PYEOF'
import pathlib
p = pathlib.Path('jsemu.c')
s = p.read_text()
if 'vm_set_paused' not in s:
    s = s.replace(
        'static BOOL global_carrier_state;',
        'static BOOL global_carrier_state;\nstatic BOOL global_paused;\n\n'
        '/* vhdlcodes fork: pause/resume + JS wget callback trampolines\n'
        ' * (Emscripten 6 removed Runtime.dynCall). */\n'
        'void vm_set_paused(int paused) { global_paused = paused; }\n'
        'void wget_invoke(void *cb, int handle, void *arg, void *buf, int len)\n'
        '{\n    ((void (*)(int, void *, void *, int))cb)(handle, arg, buf, len);\n}\n'
        'void wget_invoke_err(void *cb, int handle, void *arg, int status)\n'
        '{\n    ((void (*)(int, void *, int, const char *))cb)(handle, arg, status, "error");\n}\n')
    s = s.replace(
        'void virt_machine_run(void *opaque)\n{\n    VirtMachine *m = opaque;',
        'void virt_machine_run(void *opaque)\n{\n    VirtMachine *m = opaque;\n'
        '    if (global_paused) {\n'
        '        emscripten_async_call(virt_machine_run, m, 50);\n'
        '        return;\n    }')
    p.write_text(s)
    print('jsemu.c patched')
else:
    print('jsemu.c already patched')
PYEOF

cp /home/jarvis/work/riscv-lane/lib-fork.js js/lib.js

# Fork patch: rootfs blocks ship gzip-compressed (blkNNNNNNNNN.bin.gz),
# inflated by js/lib.js. Idempotent.
sed -i 's|#define BLK_FMT "%sblk%09u.bin"|#define BLK_FMT "%sblk%09u.bin.gz"|' block_net.c
grep -q 'blk%09u.bin.gz' block_net.c

EMCFLAGS="-O3 -Wall -Wno-unused-function -Wno-unused-variable -D_FILE_OFFSET_BITS=64 -D_LARGEFILE_SOURCE -fno-strict-aliasing -DCONFIG_FS_NET -DEMSCRIPTEN=1"
OBJS="jsemu softfp virtio fs fs_net fs_wget fs_utils simplefb pci json block_net iomem cutils aes sha256 riscv_machine machine"
for o in $OBJS; do
  emcc $EMCFLAGS -c -o $o.js.o $o.c
done
emcc $EMCFLAGS -DMAX_XLEN=64 -DCONFIG_RISCV_MAX_XLEN=64 -c -o riscv_cpu64.js.o riscv_cpu.c

mkdir -p out
emcc -O3 \
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=worker \
  -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=67108864 \
  -sNO_EXIT_RUNTIME=1 -sNO_FILESYSTEM=1 \
  -sEXPORTED_FUNCTIONS=_console_queue_char,_vm_start,_vm_set_paused,_wget_invoke,_wget_invoke_err,_fs_import_file,_display_key_event,_display_mouse_event,_display_wheel_event,_net_write_packet,_net_set_carrier,_malloc,_free \
  -sEXPORTED_RUNTIME_METHODS=ccall,cwrap \
  --js-library js/lib.js \
  -o out/riscvemu64.mjs \
  jsemu.js.o softfp.js.o virtio.js.o fs.js.o fs_net.js.o fs_wget.js.o \
  fs_utils.js.o simplefb.js.o pci.js.o json.js.o block_net.js.o \
  iomem.js.o cutils.js.o aes.js.o sha256.js.o riscv_cpu64.js.o \
  riscv_machine.js.o machine.js.o
ls -la out/
