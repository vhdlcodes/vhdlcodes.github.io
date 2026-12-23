/*
 * RISC-V Linux worker — runs the emulator off the main thread.
 * Plain static module (no bundler, no COOP/COEP, single-threaded).
 *
 * Protocol (page -> worker):
 *   {type:'boot', cfgUrl, files:{name:Uint8Array}, ramMb}
 *   {type:'input', text}          keystrokes for the guest console
 *   {type:'pause', paused}        freeze/resume the guest CPU
 * Protocol (worker -> page):
 *   {type:'console', bytes:Uint8Array}
 *   {type:'ready'} | {type:'error', message}
 * Reset / power-off are done by the page terminating this worker —
 * a fresh worker is a clean machine, exactly like a power cycle.
 */
import createEmulator from './riscvemu64.mjs';

let mod = null;
let inputQueue = [];
let inputTimer = null;

function pumpInput() {
  inputTimer = null;
  if (!mod) return;
  // Guest console FIFO is 1024 bytes; feed in slices so pastes
  // are not dropped.
  const slice = inputQueue.splice(0, 256);
  for (const c of slice) mod._console_queue_char(c);
  if (inputQueue.length) inputTimer = setTimeout(pumpInput, 8);
}

self.onmessage = async (e) => {
  const msg = e.data;
  try {
    if (msg.type === 'boot') {
      mod = await createEmulator({
        print: (t) => self.postMessage({ type: 'log', text: String(t) }),
        printErr: (t) => self.postMessage({ type: 'log', text: String(t) }),
      });
      mod.riscvFiles = msg.files;
      mod.consoleSize = [80, 25];
      mod.onConsole = (bytes) =>
        self.postMessage({ type: 'console', bytes }, [bytes.buffer]);
      mod.onFramebuffer = (fb) =>
        self.postMessage({ type: 'framebuffer', ...fb }, [fb.data.buffer]);
      mod.onExportFile = (name, bytes) =>
        self.postMessage({ type: 'export', name, bytes }, [bytes.buffer]);
      mod.ccall('vm_start', null,
        ['string', 'number', 'string', 'string', 'number', 'number', 'number'],
        [msg.cfgUrl, msg.ramMb || 128, '', null, 0, 0, 0]);
      self.postMessage({ type: 'ready' });
      pumpInput();
    } else if (msg.type === 'input') {
      for (let i = 0; i < msg.text.length; i++)
        inputQueue.push(msg.text.charCodeAt(i) & 0xff);
      if (!inputTimer) pumpInput();
    } else if (msg.type === 'pause') {
      if (mod) mod._vm_set_paused(msg.paused ? 1 : 0);
    }
  } catch (err) {
    self.postMessage({ type: 'error', message: String(err && err.message || err) });
  }
};
