/**
 * RISC-V Linux lane client.
 *
 * Boots a real riscv64 Linux in a Web Worker: the emulator pack and
 * kernel are lazy-downloaded (chunked, sha256-verified, Cache Storage)
 * only when the visitor presses Boot; the root filesystem streams in
 * as compressed blocks on first touch. Console bytes flow through a
 * ConsoleBus so the terminal and the VGA monitor tee show the same
 * session, exactly like the Lab bench. Single-threaded worker, no
 * SharedArrayBuffer, no server — plain static files.
 */
import { ConsoleBus } from './console-bus';

interface ManifestChunk { url: string; bytes: number; sha256: string }
interface ManifestBootFile {
  name: string; size: number; sha256: string;
  compressedBytes: number; chunks: ManifestChunk[];
}
interface Manifest {
  ramMb: number;
  boot: { files: ManifestBootFile[]; downloadBytes: number };
  rootfs: { imageBytes: number; compressedBytes: number; infoUrl: string };
}

const CACHE_NAME = 'vhdlcodes-riscv-v1';
const ANSI_CLASS: Record<string, string> = {
  '31': 'rv-ansi-red', '32': 'rv-ansi-green', '33': 'rv-ansi-amber',
  '34': 'rv-ansi-blue', '35': 'rv-ansi-violet', '36': 'rv-ansi-cyan',
  '37': 'rv-ansi-dim',
};

function fmtBytes(n: number): string {
  if (n >= 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + ' MB';
  if (n >= 1024) return Math.round(n / 1024) + ' KB';
  return n + ' B';
}

async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function gunzip(buf: ArrayBuffer): Promise<Uint8Array> {
  const stream = new Blob([buf]).stream()
    .pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

type State = 'off' | 'downloading' | 'booting' | 'running' | 'paused';

export function initRiscvLinux(root: HTMLElement): void {
  const pack = root.dataset.pack || '/riscv/';
  const $ = <T extends HTMLElement>(name: string) =>
    root.querySelector<T>(`[data-rv="${name}"]`)!;
  const termScreen = $<HTMLDivElement>('term');
  const termInput = $<HTMLInputElement>('term-input');
  const vga = $<HTMLCanvasElement>('vga');
  const statusEl = $<HTMLElement>('status');
  const sizeEl = $<HTMLElement>('size');
  const progressWrap = $<HTMLElement>('progress-wrap');
  const progressBar = $<HTMLElement>('progress-bar');
  const progressLabel = $<HTMLElement>('progress-label');
  const btnBoot = $<HTMLButtonElement>('boot');
  const btnPause = $<HTMLButtonElement>('pause');
  const btnReset = $<HTMLButtonElement>('reset');
  const btnPower = $<HTMLButtonElement>('power');
  const chips = [...root.querySelectorAll<HTMLButtonElement>('[data-rv-cmd]')];

  const bus = new ConsoleBus();
  bus.plugged.add('virtio');
  bus.setInputTransport('virtio');

  let state: State = 'off';
  let worker: Worker | null = null;
  let manifest: Manifest | null = null;
  let bootStartedAt = 0;
  let promptSeen = false;
  let streamTail = '';
  const decoder = new TextDecoder('utf-8');

  function setState(next: State, note?: string): void {
    state = next;
    root.dataset.state = next;
    btnBoot.disabled = next !== 'off';
    btnPause.disabled = !(next === 'running' || next === 'paused');
    btnPause.textContent = next === 'paused' ? '▶ Resume' : '⏸ Pause';
    btnReset.disabled = next === 'off' || next === 'downloading';
    btnPower.disabled = next === 'off';
    chips.forEach((c) => { c.disabled = next !== 'running'; });
    if (note) statusEl.textContent = note;
  }

  // ---- terminal + VGA tee views on the same ConsoleBus ----
  let renderQueued = false;
  function renderViews(): void {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => {
      renderQueued = false;
      const esc = (t: string) =>
        t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
      const lines = bus.scrollback().slice(-400);
      termScreen.innerHTML = lines.map((line) =>
        '<div class="rv-term-line">' + (line.length
          ? line.map((r) =>
              `<span class="${ANSI_CLASS[r.color] ?? ''}${r.bold ? ' rv-ansi-bold' : ''}">${esc(r.text)}</span>`,
            ).join('')
          : '&nbsp;') + '</div>',
      ).join('') + '<span class="rv-cursor" aria-hidden="true"></span>';
      termScreen.scrollTop = termScreen.scrollHeight;
      drawVga();
    });
  }

  function drawVga(): void {
    const ctx = vga.getContext('2d');
    if (!ctx) return;
    const W = vga.width;
    const H = vga.height;
    ctx.fillStyle = '#02070c';
    ctx.fillRect(0, 0, W, H);
    const cols = 80;
    const rows = 25;
    const cw = W / cols;
    const ch = H / rows;
    ctx.font = `${Math.floor(ch * 0.72)}px ui-monospace, Menlo, Consolas, monospace`;
    ctx.textBaseline = 'middle';
    const colors: Record<string, string> = {
      '31': '#ff6b6b', '32': '#5eeaa0', '33': '#ffb02e', '34': '#4fc3ff',
      '35': '#c792ff', '36': '#2ee6c8', '37': '#8aa5b4',
    };
    bus.vgaLines().forEach((line, row) => {
      let col = 0;
      for (const run of line) {
        ctx.fillStyle = colors[run.color] ?? '#a7f3ea';
        for (const ch2 of run.text) {
          if (col < cols) ctx.fillText(ch2, col * cw + 1, row * ch + ch / 2);
          col++;
        }
      }
    });
    // cursor block
    const cx = Math.min(bus.cursorCol(), cols - 1) * cw;
    const cy = (rows - 1) * ch;
    ctx.fillStyle = 'rgba(46,230,200,.75)';
    ctx.fillRect(cx + 1, cy + ch - 3, cw - 2, 2);
    // scanlines
    ctx.fillStyle = 'rgba(0,0,0,.18)';
    for (let y = 0; y < H; y += 3) ctx.fillRect(0, y, W, 1);
  }
  bus.attach({ onUpdate: renderViews });

  // ---- input: keystrokes -> ConsoleBus -> worker ----
  bus.onInput((text) => {
    root.dataset.inputSent = String(
      Number(root.dataset.inputSent || 0) + text.length);
    worker?.postMessage({ type: 'input', text });
  });
  function sendInput(text: string): void {
    if (state !== 'running' && state !== 'paused') return;
    bus.input(text);
  }
  termScreen.addEventListener('click', () => termInput.focus());
  termScreen.addEventListener('focus', () => {
    termScreen.classList.add('focused');
  });
  termScreen.addEventListener('blur', () => {
    termScreen.classList.remove('focused');
  });
  termInput.addEventListener('focus', () =>
    termScreen.classList.add('focused'));
  termInput.addEventListener('blur', () =>
    termScreen.classList.remove('focused'));

  const KEYMAP: Record<string, string> = {
    Enter: '\r', Backspace: '\x7f', Tab: '\t', Escape: '\x1b',
    ArrowUp: '\x1b[A', ArrowDown: '\x1b[B',
    ArrowRight: '\x1b[C', ArrowLeft: '\x1b[D',
    Home: '\x1b[H', End: '\x1b[F', Delete: '\x1b[3~',
  };
  function onKeydown(e: KeyboardEvent): void {
    if (state !== 'running' && state !== 'paused') return;
    if (e.metaKey || e.altKey) return;
    if (e.ctrlKey) {
      const k = e.key.toLowerCase();
      if (k.length === 1 && k >= 'a' && k <= 'z') {
        e.preventDefault();
        sendInput(String.fromCharCode(k.charCodeAt(0) - 96));
      }
      return;
    }
    if (KEYMAP[e.key]) {
      e.preventDefault();
      sendInput(KEYMAP[e.key]);
    } else if (e.key.length === 1) {
      e.preventDefault();
      sendInput(e.key);
    }
  }
  termScreen.addEventListener('keydown', onKeydown);
  termInput.addEventListener('keydown', onKeydown);
  // Mobile keyboards deliver text via input events.
  termInput.addEventListener('input', () => {
    if (termInput.value) {
      sendInput(termInput.value);
      termInput.value = '';
    }
  });
  root.addEventListener('paste', (e) => {
    const text = (e as ClipboardEvent).clipboardData?.getData('text');
    if (text && (state === 'running' || state === 'paused')) {
      e.preventDefault();
      sendInput(text.replace(/\n/g, '\r'));
    }
  });
  chips.forEach((chip) => {
    chip.addEventListener('click', () => {
      sendInput(chip.dataset.rvCmd + '\r');
      termInput.focus();
    });
  });

  // ---- download with progress + cache + sha256 ----
  async function fetchChunk(url: string, expectedSha: string,
                            onBytes: (n: number) => void): Promise<ArrayBuffer> {
    let cache: Cache | null = null;
    try { cache = await caches.open(CACHE_NAME); } catch { /* no cache */ }
    const hit = cache ? await cache.match(url) : undefined;
    if (hit) {
      const buf = await hit.arrayBuffer();
      onBytes(buf.byteLength);
      return buf;
    }
    const res = await fetch(url);
    if (!res.ok) throw new Error(`download failed (${res.status}) for ${url}`);
    const reader = res.body?.getReader();
    let buf: ArrayBuffer;
    if (reader) {
      const parts: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        total += value.byteLength;
        onBytes(value.byteLength);
      }
      const joined = new Uint8Array(total);
      let off = 0;
      for (const p of parts) { joined.set(p, off); off += p.byteLength; }
      buf = joined.buffer;
    } else {
      buf = await res.arrayBuffer();
      onBytes(buf.byteLength);
    }
    if (expectedSha && (await sha256Hex(buf)) !== expectedSha)
      throw new Error('downloaded file failed its integrity check — try Boot again');
    if (cache) {
      try { await cache.put(url, new Response(buf.slice(0))); } catch { /* quota */ }
    }
    return buf;
  }

  async function boot(): Promise<void> {
    if (state !== 'off') return;
    try {
      if (!manifest) await loadManifest();
      if (!manifest) throw new Error('could not load the Linux pack manifest');
      setState('downloading', 'downloading Linux pack…');
      progressWrap.hidden = false;
      const total = manifest.boot.files
        .reduce((n, f) => n + f.compressedBytes, 0);
      let got = 0;
      const onBytes = (n: number) => {
        got += n;
        const pct = Math.min(100, Math.round((got / total) * 100));
        progressBar.style.width = pct + '%';
        progressLabel.textContent =
          `downloading kernel + firmware · ${fmtBytes(got)} / ${fmtBytes(total)}`;
      };
      const files: Record<string, Uint8Array> = {};
      for (const file of manifest.boot.files) {
        const parts: ArrayBuffer[] = [];
        for (const chunk of file.chunks)
          parts.push(await fetchChunk(pack + chunk.url, chunk.sha256, onBytes));
        const comp = new Uint8Array(
          parts.reduce((n, p) => n + p.byteLength, 0));
        let off = 0;
        for (const p of parts) { comp.set(new Uint8Array(p), off); off += p.byteLength; }
        const raw = await gunzip(comp.buffer);
        if (raw.byteLength !== file.size ||
            (await sha256Hex(raw.buffer as ArrayBuffer)) !== file.sha256)
          throw new Error(`${file.name} failed its integrity check`);
        files[file.name] = raw;
      }
      progressLabel.textContent = 'starting the machine…';
      const cfg = [
        '/* vhdlcodes RISC-V Linux VM configuration */',
        '{',
        '    version: 1,',
        '    machine: "riscv64",',
        `    memory_size: ${manifest.ramMb},`,
        '    bios: "bbl64.bin",',
        '    kernel: "kernel-riscv64.bin",',
        '    cmdline: "console=hvc0 root=/dev/vda rw loglevel=7",',
        `    drive0: { file: "${new URL(pack + manifest.rootfs.infoUrl, location.href).href}" },`,
        '}',
      ].join('\n');
      files['vm.cfg'] = new TextEncoder().encode(cfg);

      bus.clear();
      promptSeen = false;
      streamTail = '';
      bootStartedAt = performance.now();
      setState('booting', 'booting Linux…');
      worker = new Worker(pack + 'worker.mjs', { type: 'module' });
      worker.onmessage = (e: MessageEvent) => {
        const msg = e.data;
        if (msg.type === 'console') {
          const text = decoder.decode(msg.bytes as Uint8Array, { stream: true });
          bus.write(text);
          if (!promptSeen) {
            streamTail = (streamTail + text).slice(-512);
            if (streamTail.includes('vhdlcodes:~#')) {
              promptSeen = true;
              const secs = ((performance.now() - bootStartedAt) / 1000).toFixed(1);
              root.dataset.bootMs = String(Math.round(performance.now() - bootStartedAt));
              progressWrap.hidden = true;
              setState('running',
                `● running · shell in ${secs} s · click the terminal and type`);
              termInput.focus();
            }
          }
        } else if (msg.type === 'error') {
          setState('off', 'emulator error: ' + msg.message);
          progressWrap.hidden = true;
        }
      };
      worker.onerror = (e) => {
        setState('off', 'emulator worker failed: ' + (e.message || 'unknown'));
        progressWrap.hidden = true;
      };
      worker.postMessage({
        type: 'boot',
        cfgUrl: new URL(pack + 'vm.cfg', location.href).href,
        files,
        ramMb: manifest.ramMb,
      });
    } catch (err) {
      progressWrap.hidden = true;
      setState('off', 'could not boot: ' +
        (err instanceof Error ? err.message : String(err)));
    }
  }

  function powerOff(note = 'powered off — press Boot to start Linux'): void {
    worker?.terminate();
    worker = null;
    progressWrap.hidden = true;
    setState('off', note);
  }

  btnBoot.addEventListener('click', () => { void boot(); });
  btnPause.addEventListener('click', () => {
    if (!worker) return;
    if (state === 'running') {
      worker.postMessage({ type: 'pause', paused: true });
      setState('paused', '⏸ paused — guest CPU frozen');
    } else if (state === 'paused') {
      worker.postMessage({ type: 'pause', paused: false });
      setState('running', '● running · click the terminal and type');
      termInput.focus();
    }
  });
  btnReset.addEventListener('click', () => {
    powerOff('resetting…');
    void boot();
  });
  btnPower.addEventListener('click', () => powerOff());

  async function loadManifest(): Promise<void> {
    try {
      const res = await fetch(pack + 'manifest.json');
      if (!res.ok) return;
      manifest = (await res.json()) as Manifest;
      sizeEl.textContent =
        `Boot download ${fmtBytes(manifest.boot.downloadBytes)} ` +
        `(emulator + kernel + firmware), root filesystem ` +
        `${fmtBytes(manifest.rootfs.compressedBytes)} streamed in blocks ` +
        `as needed · cached after first boot · nothing leaves your browser`;
    } catch { /* static fallback text stays */ }
  }
  // Perf (build18): manifest loads on boot intent, not page load;
  // the static size text in the markup covers the powered-off state.
  btnBoot.addEventListener('pointerenter', () => void loadManifest(), { once: true });
  btnBoot.addEventListener('focus', () => void loadManifest(), { once: true });
  setState('off', 'powered off — press Boot to start Linux');
  renderViews();
}

export function initAllRiscvLinux(): void {
  document.querySelectorAll<HTMLElement>('[data-riscv-linux]')
    .forEach((el) => initRiscvLinux(el));
}
