/** The HDL Lab bench: editor, build, board, monitor, terminal and waveform. */
import { BOARDS, DEFAULT_BOARD, type BoardDef } from './boards';
import { EXAMPLES, type LabExample } from './examples';
import { renderBoardPcb } from './pcb';
import { highlightHdl, languageForFile, type HdlLanguage } from './highlight';
import { ConsoleBus } from './console-bus';
import { WaveformViewer } from './waveform';
import { RealEngine, EPOCH_CAP_NS } from './real-engine';
import type { VgaFrame } from './vga';
import { prepare, checkVhdl, listModules, isVhdl, GENERATED_FILE, type ProjectFile, type Problem } from './project';
import {
  load as loadProject, save as saveProject, remove as removeProject, listOwn, isOwn, newId, cleanName,
  encodeShare, decodeShare, STARTERS, LIMIT_BYTES, type Saved,
} from './workspace';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const engine = new RealEngine();
let board: BoardDef = BOARDS[DEFAULT_BOARD];
let built = false;
let dirty = false;
let building = false;
let failed = false;
let ended = false; // a testbench or a $finish: nothing left to run
let running = true;
let testbench = false;
let testbenchShown = false;
let restartNoted = false;
let busy = false; // a slice is being simulated
let swVal = 0;
let keyVal = 0;
let ledVal = 0;
const say = (html: string) => { $('console').innerHTML = html; };

// ---------- Editor / examples ----------
const editor = $<HTMLTextAreaElement>('editor');
const editorHl = $('editor-hl');
const gutterInner = $('editor-gutter-inner');
const lineBand = $('editor-lineband');
let editorLang: HdlLanguage = 'vhdl';
const LINE_H = 13.5 * 1.72;
function refreshEditor() {
  const text = editor.value;
  editorHl.innerHTML = highlightHdl(text, editorLang, editor.selectionStart ?? -1);
  const lines = text.split('\n').length;
  const marks = new Set(problems.filter((p) => p.file === files[activeFile]?.name).map((p) => p.line));
  gutterInner.innerHTML = Array.from({ length: lines }, (_, i) => `<div${marks.has(i + 1) ? ' class="bad"' : ''}>${i + 1}</div>`).join('');
  syncEditorScroll();
}
function syncEditorScroll() {
  const pre = editorHl.parentElement as HTMLElement;
  pre.scrollTop = editor.scrollTop;
  pre.scrollLeft = editor.scrollLeft;
  gutterInner.style.transform = `translateY(${-editor.scrollTop}px)`;
  const upto = editor.value.slice(0, editor.selectionStart ?? 0);
  const line = upto.split('\n').length - 1;
  lineBand.style.transform = `translateY(${18 + line * LINE_H - editor.scrollTop}px)`;
}
editor.addEventListener('input', () => {
  files[activeFile].text = editor.value;
  refreshEditor();
  scheduleSave();
  if (built && !dirty) {
    dirty = true;
    say('<div>Edited. Press <b>Build</b> to run the new code; the board still runs the previous build.</div>');
  }
});
editor.addEventListener('scroll', syncEditorScroll);
editor.addEventListener('click', refreshEditor);
editor.addEventListener('keyup', refreshEditor);
editor.addEventListener('keydown', (e) => {
  if (e.key === 'Tab') {
    e.preventDefault();
    const a = editor.selectionStart ?? 0;
    editor.setRangeText('  ', a, editor.selectionEnd ?? a, 'end');
    editor.dispatchEvent(new Event('input'));
  } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    void build();
  }
});
const tabsEl = $('editor-tabs');
const examplesEl = $('examples');
let currentExample = EXAMPLES[0];

// ---------- The visitor's files ----------
let files: ProjectFile[] = [{ name: 'design.v', text: '' }];
let activeFile = 0;
let wantedTop = '';
let problems: Problem[] = [];
let saveTimer = 0;
const originalFiles = (ex: LabExample): ProjectFile[] => (ex.files.length
  ? ex.files.map((f) => ({ name: f.name, text: f.text }))
  : [{ name: `${ex.topModule}.v`, text: `// ${ex.label}\n// Nobody has written this one yet. Write it here and press Build.\n` }]);
const isEdited = () => {
  const base = originalFiles(currentExample);
  return base.length !== files.length || base.some((f, i) => f.name !== files[i].name || f.text !== files[i].text);
};
/** One of the visitor's own designs, in the shape the bench expects. */
const asExample = (p: Saved): LabExample => ({
  id: p.id, label: p.name, topModule: '', files: [], engine: 'real', meta: EXAMPLES[0].meta,
});

function dropPendingSave() { clearTimeout(saveTimer); saveTimer = 0; }
function saveNow() {
  dropPendingSave();
  const own = isOwn(currentExample.id);
  const edited = own || isEdited();
  let ok = true;
  if (edited) {
    ok = saveProject({ id: currentExample.id, name: currentExample.label, files, active: activeFile, top: wantedTop, updated: Date.now() });
  } else removeProject(currentExample.id);
  $('save-state').textContent = !ok ? 'could not save in this browser' : edited ? 'saved in this browser' : '';
  $('btn-restore').hidden = own || !edited;
  $('btn-delete').hidden = !own;
}
function scheduleSave() {
  clearTimeout(saveTimer);
  $('save-state').textContent = '';
  saveTimer = window.setTimeout(() => { saveNow(); checkNow(); }, 500);
}
window.addEventListener('pagehide', () => { if (saveTimer) saveNow(); });

/** VHDL is checked while typing; Verilog is checked by Build. */
function checkNow() {
  const strip = $('live-check');
  const vhdl = files.some((f) => isVhdl(f.name) && f.text.trim());
  problems = vhdl ? checkVhdl(files, wantedTop || undefined) : [];
  strip.hidden = !vhdl;
  strip.classList.toggle('bad', problems.length > 0);
  const p = problems[0];
  strip.textContent = p
    ? `${files.length > 1 ? `${p.file} ` : ''}line ${p.line}: ${p.message}${problems.length > 1 ? ` (and ${problems.length - 1} more)` : ''}`
    : 'VHDL checks out. Press Build to run it.';
  refreshEditor();
  syncTops();
}
$('live-check').addEventListener('click', () => { if (problems[0]) goTo(problems[0].file, problems[0].line); });

function syncTops() {
  const { all, tops } = listModules(files);
  const sel = $<HTMLSelectElement>('top-select');
  if (wantedTop && !all.includes(wantedTop)) wantedTop = '';
  sel.innerHTML = '';
  const auto = !isOwn(currentExample.id) && all.includes(currentExample.topModule) ? currentExample.topModule : tops[tops.length - 1] ?? '';
  sel.append(new Option(`automatic${auto ? ` (${auto})` : ''}`, ''), ...all.map((n) => new Option(n, n)));
  sel.value = wantedTop;
  $('top-wrap').hidden = all.length < 2;
}
$('top-select').addEventListener('change', (e) => {
  wantedTop = (e.target as HTMLSelectElement).value;
  saveNow();
  checkNow();
});

function goTo(file: string, line: number) {
  const i = files.findIndex((f) => f.name === file);
  if (i < 0) return;
  if (i !== activeFile) showFile(i);
  const lines = editor.value.split('\n');
  const at = lines.slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0);
  editor.focus();
  editor.setSelectionRange(at, at + (lines[line - 1]?.length ?? 0));
  editor.scrollTop = Math.max(0, (line - 6) * LINE_H);
  refreshEditor();
}
function showFile(i: number) {
  activeFile = Math.min(Math.max(0, i), files.length - 1);
  const f = files[activeFile];
  editor.value = f.text;
  editorLang = languageForFile(f.name);
  editor.scrollTop = 0; editor.scrollLeft = 0;
  refreshEditor();
  renderTabs();
}
function askName(message: string, initial: string, except = -1): string | null {
  const typed = prompt(message, initial);
  if (typed === null) return null;
  const name = cleanName(typed);
  if (!name) { $('save-state').textContent = 'names end in .vhd, .v or .sv'; return null; }
  if (files.some((f, i) => i !== except && f.name.toLowerCase() === name.toLowerCase())) { $('save-state').textContent = `${name} already exists`; return null; }
  return name;
}
function renderTabs() {
  tabsEl.innerHTML = '';
  files.forEach((f, i) => {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'tab' + (i === activeFile ? ' on' : '');
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', String(i === activeFile));
    tab.textContent = f.name;
    tab.title = i === activeFile ? 'Double-click to rename' : `Show ${f.name}`;
    tab.addEventListener('click', () => { if (i !== activeFile) showFile(i); });
    tab.addEventListener('dblclick', () => {
      const name = askName('Rename file', f.name, i);
      if (name) { f.name = name; showFile(i); saveNow(); checkNow(); }
    });
    tabsEl.appendChild(tab);
    if (i === activeFile && files.length > 1) {
      const x = document.createElement('button');
      x.type = 'button';
      x.className = 'tab tab-close';
      x.textContent = '×';
      x.setAttribute('aria-label', `Remove ${f.name}`);
      x.addEventListener('click', () => {
        if (f.text.trim() && !confirm(`Remove ${f.name} from this design?`)) return;
        files.splice(i, 1);
        showFile(Math.max(0, i - 1)); saveNow(); checkNow();
      });
      tabsEl.appendChild(x);
    }
  });
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'tab tab-add';
  add.textContent = '+';
  add.title = 'Add a file';
  add.setAttribute('aria-label', 'Add a file');
  add.addEventListener('click', () => {
    const ext = files[activeFile].name.split('.').pop();
    const name = askName('Name of the new file', `part_${files.length + 1}.${ext}`);
    if (name) { files.push({ name, text: '' }); showFile(files.length - 1); saveNow(); editor.focus(); }
  });
  tabsEl.appendChild(add);
}

/** Make a new design of the visitor's own and show it. */
function createProject(name: string, from: ProjectFile[]) {
  const p: Saved = { id: newId(), name, files: from.map((f) => ({ ...f })), active: 0, updated: Date.now() };
  saveProject(p);
  ownDesigns.set(p.id, p);
  renderOwn();
  loadExample(p.id);
  const url = new URL(location.href);
  url.searchParams.set('example', p.id);
  url.searchParams.delete('wave');
  url.hash = '';
  history.replaceState(null, '', url);
}
const ownDesigns = new Map(listOwn().map((p) => [p.id, p]));
function renderOwn() {
  examplesEl.querySelector('#own-designs')?.remove();
  if (!ownDesigns.size) return;
  const sec = document.createElement('div');
  sec.className = 'examples-group';
  sec.id = 'own-designs';
  sec.innerHTML = '<h4>My designs</h4>';
  for (const p of ownDesigns.values()) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ex';
    b.dataset.id = p.id;
    b.dataset.search = `${p.name} ${p.files.map((f) => f.name).join(' ')} my`.toLowerCase();
    const title = document.createElement('span');
    title.className = 'ex-title';
    title.textContent = p.name;
    const meta = document.createElement('span');
    meta.className = 'ex-meta';
    meta.textContent = p.files.map((f) => f.name).join(', ').slice(0, 40);
    b.append(title, meta);
    b.addEventListener('click', () => { loadExample(p.id); closeExamplesMenu(); });
    sec.appendChild(b);
  }
  examplesEl.prepend(sec);
}
for (const [key, s] of Object.entries(STARTERS)) {
  const b = document.createElement('button');
  b.type = 'button';
  b.dataset.starter = key;
  b.textContent = s.label;
  b.addEventListener('click', () => {
    $<HTMLDetailsElement>('editor-new').open = false;
    const name = prompt('Name your design', s.name)?.trim().slice(0, 60);
    if (name) createProject(name, s.files);
  });
  $('editor-new-list').appendChild(b);
}
$('btn-open').addEventListener('click', () => $('file-input').click());
$<HTMLInputElement>('file-input').addEventListener('change', async (e) => {
  const input = e.target as HTMLInputElement;
  const picked = [...(input.files ?? [])].slice(0, 20);
  const next: ProjectFile[] = [];
  for (const f of picked) {
    const name = cleanName(f.name);
    if (name && f.size <= LIMIT_BYTES) next.push({ name, text: (await f.text()).replace(/\r\n?/g, '\n') });
  }
  input.value = '';
  if (next.length) createProject(next[0].name.replace(/\.\w+$/, ''), next);
  if (next.length < picked.length) $('save-state').textContent = 'only .vhd, .v and .sv files up to 200 KB can be opened';
});
$('btn-save').addEventListener('click', () => {
  const f = files[activeFile];
  const url = URL.createObjectURL(new Blob([f.text], { type: 'text/plain' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = f.name;
  a.click();
  URL.revokeObjectURL(url);
});
$('btn-share').addEventListener('click', async () => {
  const link = `${location.origin}${location.pathname}#code=${await encodeShare(currentExample.label, files)}`;
  try {
    await navigator.clipboard.writeText(link);
    $('save-state').textContent = 'link copied';
  } catch { prompt('Copy this link', link); }
});
$('btn-restore').addEventListener('click', () => {
  if (!confirm('Throw away your changes to this example?')) return;
  dropPendingSave();
  removeProject(currentExample.id);
  loadExample(currentExample.id);
});
$('btn-delete').addEventListener('click', () => {
  if (!confirm(`Delete "${currentExample.label}" from this browser?`)) return;
  dropPendingSave();
  removeProject(currentExample.id);
  ownDesigns.delete(currentExample.id);
  renderOwn();
  loadExample(EXAMPLES[0].id);
});
$('console').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-goto]');
  if (b) goTo(b.dataset.goto!, Number(b.dataset.line));
});

function loadExample(id: string) {
  if (saveTimer) saveNow(); // keep the last keystrokes of the design being left
  const kept = loadProject(id);
  const ex = isOwn(id) && kept ? asExample(kept) : EXAMPLES.find((e) => e.id === id) ?? EXAMPLES[0];
  currentExample = ex;
  files = (kept && kept.id === ex.id ? kept.files : originalFiles(ex)).map((f) => ({ ...f }));
  wantedTop = kept?.top ?? '';
  built = false; dirty = false; failed = false; ended = false;
  showFile(kept?.active ?? 0);
  saveNow();
  checkNow();
  examplesEl.querySelectorAll('.ex').forEach((el) => {
    const on = (el as HTMLElement).dataset.id === ex.id;
    el.classList.toggle('on', on);
    if (on) el.setAttribute('aria-current', 'true'); else el.removeAttribute('aria-current');
  });
  $('examples-current').textContent = ex.label;
  waveViewer.clear(ex.id, waveUrlIds);
  bus.clear();
  frame = null; frameNote = ''; frameIndex = 0;
  setView('terminal');
  clearBoard();
  say(ex.files.length || isOwn(ex.id)
    ? '<div>Press <b>Build</b> or Ctrl+Enter to compile this design and run it on the board.</div>'
    : '<div>This one is planned and has no design yet. Write your own and press <b>Build</b>.</div>');
  showState();
}

/* ---------- Example picker ---------- */
const categoryOf = (ex: LabExample) =>
  !ex.files.length ? 'Not written yet'
  : ex.meta.language === 'vhdl' ? 'VHDL'
  : ex.meta.protocol ? 'Video and serial'
  : 'First steps';
examplesEl.innerHTML = '';
for (const cat of ['First steps', 'VHDL', 'Video and serial', 'Not written yet']) {
  const group = EXAMPLES.filter((ex) => categoryOf(ex) === cat);
  if (!group.length) continue;
  const sec = document.createElement('div');
  sec.className = 'examples-group';
  const head = document.createElement('h4');
  head.textContent = cat;
  sec.appendChild(head);
  for (const ex of group) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ex';
    b.dataset.id = ex.id;
    b.dataset.search = `${ex.label} ${ex.meta.title} ${ex.meta.language} ${ex.meta.tags.join(' ')} ${ex.meta.protocol ?? ''}`.toLowerCase();
    const title = document.createElement('span');
    title.className = 'ex-title';
    title.textContent = ex.label;
    const meta = document.createElement('span');
    meta.className = 'ex-meta';
    meta.textContent = ({ vhdl: 'VHDL', verilog: 'Verilog', systemverilog: 'SystemVerilog' } as Record<string, string>)[ex.meta.language] ?? ex.meta.language;
    b.append(title, meta);
    b.addEventListener('click', () => { loadExample(ex.id); closeExamplesMenu(); });
    sec.appendChild(b);
  }
  examplesEl.appendChild(sec);
}
renderOwn();
const examplesBtn = $<HTMLButtonElement>('examples-btn');
const examplesPanel = $('examples-panel');
const examplesSearch = $<HTMLInputElement>('examples-search');
function openExamplesMenu() {
  examplesPanel.hidden = false;
  examplesBtn.setAttribute('aria-expanded', 'true');
  examplesSearch.focus();
}
function closeExamplesMenu() {
  examplesPanel.hidden = true;
  examplesBtn.setAttribute('aria-expanded', 'false');
}
examplesBtn.addEventListener('click', () => (examplesPanel.hidden ? openExamplesMenu() : closeExamplesMenu()));
examplesSearch.addEventListener('input', () => {
  const q = examplesSearch.value.trim().toLowerCase();
  let shown = 0;
  examplesEl.querySelectorAll<HTMLElement>('.examples-group').forEach((sec) => {
    let inGroup = 0;
    sec.querySelectorAll<HTMLButtonElement>('.ex').forEach((b) => {
      b.hidden = !!q && !(b.dataset.search ?? '').includes(q);
      if (!b.hidden) { shown++; inGroup++; }
    });
    sec.hidden = inGroup === 0;
  });
  $('examples-empty').hidden = shown !== 0;
});
examplesPanel.addEventListener('keydown', (e) => {
  const items = [...examplesEl.querySelectorAll<HTMLButtonElement>('.ex')].filter((b) => !b.hidden);
  if (e.key === 'Escape') { closeExamplesMenu(); examplesBtn.focus(); }
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === 'ArrowDown' ? items[Math.min(items.length - 1, at + 1)] : at <= 0 ? null : items[at - 1];
    (next ?? examplesSearch).focus();
  }
});
document.addEventListener('pointerdown', (e) => {
  if (!examplesPanel.hidden && !(e.target as HTMLElement).closest('.examples-menu')) closeExamplesMenu();
  const make = $<HTMLDetailsElement>('editor-new');
  if (make.open && !make.contains(e.target as Node)) make.open = false;
});
$('catalog-open').addEventListener('click', () => {
  closeExamplesMenu();
  $<HTMLDetailsElement>('catalog-disclosure').open = true;
  $('catalog-disclosure').scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('catalog-search').focus({ preventScroll: true });
});

/* ---------- Board ---------- */
const boardEl = $('board');
function renderBoard() {
  boardEl.innerHTML = renderBoardPcb(board);
  swVal = 0;
  keyVal = 0;
  boardEl.querySelectorAll<SVGGElement>('[data-port]').forEach((el) => {
    const go = () => {
      const panel = document.querySelector<HTMLElement>(`[data-panel-id="${el.dataset.port === 'uart' ? 'terminal' : 'monitor'}"]`)!;
      panel.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (el.dataset.port === 'uart') termInput.focus({ preventScroll: true });
    };
    el.addEventListener('click', go);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
  });
  boardEl.querySelectorAll<SVGGElement>('[data-sw]').forEach((el) => {
    const flip = () => {
      const on = el.classList.toggle('on');
      el.setAttribute('aria-checked', String(on));
      swVal ^= 1 << Number(el.dataset.sw);
      inputsChanged();
    };
    el.addEventListener('click', flip);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(); } });
  });
  // Push buttons are on only while held, with the pointer or a key.
  boardEl.querySelectorAll<SVGGElement>('[data-key]').forEach((el) => {
    const i = Number(el.dataset.key);
    const press = () => {
      if (el.classList.contains('pressed')) return;
      el.classList.add('pressed');
      el.setAttribute('aria-pressed', 'true');
      keyVal |= 1 << i;
      inputsChanged();
    };
    const release = () => {
      if (!el.classList.contains('pressed')) return;
      el.classList.remove('pressed');
      el.setAttribute('aria-pressed', 'false');
      keyVal &= ~(1 << i);
      inputsChanged();
    };
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); press(); });
    for (const type of ['pointerup', 'pointerleave', 'pointercancel', 'blur']) el.addEventListener(type, release);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); press(); } });
    el.addEventListener('keyup', (e) => { if (e.key === 'Enter' || e.key === ' ') release(); });
  });
  showState();
}
let redraw = 0;
function inputsChanged() {
  if (!built) return;
  engine.setInputs(swVal, keyVal);
  if (!engine.hasVga) return;
  clearTimeout(redraw);
  redraw = window.setTimeout(() => { void drawFrame(frameIndex); }, 250);
}
const RGB_HEX = ['', '#ff4d4d', '#3ddc6b', '#ffd23d', '#4d8dff', '#ff5ce1', '#3de0e0', '#ffffff'];
function paintBoard(out: { led: number; hex: number; rgb: number }) {
  ledVal = out.led;
  for (let i = 0; i < board.leds; i++) document.getElementById(`led${i}`)?.classList.toggle('on', !!((out.led >> i) & 1));
  for (let i = 0; i < board.rgbLeds; i++) {
    const c = (out.rgb >> (i * 3)) & 7, el = document.getElementById(`rgb${i}`);
    el?.classList.toggle('on', c > 0);
    el?.style.setProperty('--rgb', RGB_HEX[c] || 'transparent');
  }
  // Segments are active low; bit 0 of each digit is segment a.
  for (let d = 0; d < board.sevenSegDigits; d++) {
    const bits = Math.floor(out.hex / 2 ** (d * 7)) % 128;
    document.getElementById(`hex${d}`)?.querySelectorAll('path').forEach((p, s) => p.classList.toggle('on', !((bits >> s) & 1)));
  }
}
const clearBoard = () => paintBoard({ led: 0, hex: 2 ** 42 - 1, rgb: 0 });

/* ---------- Run controls ---------- */
function showState() {
  const state = building ? 'building' : failed ? 'failed' : !built ? 'idle' : ended ? 'ended' : running ? 'running' : 'paused';
  const words = { building: 'Building', failed: 'Build stopped', idle: 'Not built', ended: 'Finished', running: 'Running', paused: 'Paused' };
  const el = $('sim-state');
  el.textContent = words[state];
  el.dataset.state = state;
  const chip = document.getElementById('chip-state');
  if (chip) { chip.textContent = words[state]; chip.dataset.state = state; }
  $('btn-run').textContent = running ? 'Pause' : 'Run';
  for (const id of ['btn-run', 'btn-step']) $<HTMLButtonElement>(id).disabled = !built || ended;
  $<HTMLButtonElement>('btn-reset').disabled = !built;
  $<HTMLButtonElement>('btn-build').disabled = building;
  $('btn-build').textContent = building ? 'Building…' : 'Build';
  $('sim-clock').hidden = !built;
  boardEl.querySelectorAll('[data-port]').forEach((p) =>
    p.classList.toggle('connected', built && ((p as SVGElement).dataset.port === 'uart' ? engine.hasUart : engine.hasVga)));
  $('term-hint').textContent = !built
    ? 'Text from $display, report and the uart_tx pin appears here.'
    : engine.hasUart ? 'Click the terminal and type. Your keys go to the uart_rx pin.'
      : 'This design has no uart_rx or uart_tx pin. Text from $display and report still appears here.';
}
$<HTMLSelectElement>('board-select').addEventListener('change', (e) => {
  board = BOARDS[(e.target as HTMLSelectElement).value] ?? BOARDS[DEFAULT_BOARD];
  renderBoard();
  loadExample(currentExample.id);
});
function resetSim() {
  if (!built) return;
  engine.epoch = 1;
  engine.resetEpoch(swVal, keyVal);
  ended = false;
  testbenchShown = false;
  bus.clear();
  waveViewer.resetTime();
  showState();
  if (!running) void slice(1000);
}
$('btn-run').addEventListener('click', () => { running = !running; showState(); });
$('btn-reset').addEventListener('click', resetSim);
$('btn-step').addEventListener('click', () => {
  if (running) { running = false; showState(); }
  void slice(Number($<HTMLSelectElement>('step-size').value));
});
$('btn-build').addEventListener('click', () => { void build(); });

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const diagLine = (cls: string, file: string | undefined, line: number | undefined, message: string) =>
  `<div class="${cls}">`
  + (file ? (line ? `<button type="button" class="goto" data-goto="${esc(file)}" data-line="${line}">${esc(file)}:${line}</button> ` : `<b>${esc(file)}</b> `) : '')
  + `${esc(message)}</div>`;

async function build() {
  if (building) return;
  saveNow();
  const ready = prepare(files, wantedTop || currentExample.topModule);
  built = false;
  ended = false;
  frame = null; frameNote = ''; frameIndex = 0;
  clearBoard();
  if (!ready.ok) {
    failed = true;
    problems = ready.problems;
    refreshEditor();
    say('<div class="err">Build stopped. Fix this and press Build again.</div>'
      + ready.problems.slice(0, 12).map((p) => diagLine('', p.file, p.line, p.message)).join(''));
    showState();
    return;
  }
  building = true;
  failed = false;
  showState();
  say('<div>Building in your browser. The first build downloads the simulator, about 1.1 MB.</div>');
  while (busy) await new Promise((r) => setTimeout(r, 30));
  const id = currentExample.id;
  try {
    const result = await engine.build(ready.files, ready.top, {
      switches: board.switches, keys: board.keys, leds: board.leds, sevenSegDigits: board.sevenSegDigits, family: board.family,
    });
    if (currentExample.id !== id) return; // another design was opened meanwhile
    engine.epoch = 1;
    engine.resetEpoch(swVal, keyVal);
    built = result.ok;
    failed = !result.ok;
    dirty = false;
    testbenchShown = false;
    restartNoted = false;
    testbench = !result.boundPorts.length && !result.unboundPorts.length;
    problems = result.diagnostics.flatMap((d) => (d.severity === 'error' && d.file && d.line && d.file !== GENERATED_FILE
      ? [{ file: d.file, line: d.line, message: d.message }] : []));
    refreshEditor();
    // Trouble in the generated Verilog is a fault in the translator, not in the design.
    const ours = !result.ok && result.diagnostics.some((d) => d.severity === 'error' && d.file === GENERATED_FILE);
    const lines = result.diagnostics.filter((d) => d.file !== GENERATED_FILE)
      .map((d) => diagLine(d.severity === 'error' ? '' : d.severity === 'warning' ? 'warn' : 'dim', d.file, d.line, d.message));
    if (ours) lines.unshift(`<div class="err">This VHDL passed the checks, but the bench could not build its translation. That is a fault in the bench, not in your code.</div><div class="dim">${esc(result.diagnostics[0].raw)}</div>`);
    if (result.ok) {
      lines.unshift(`<div class="ok">Build succeeded in ${(result.compileMs / 1000).toFixed(1)} s. <b>${esc(ready.topLabel)}</b> is running.</div>`);
      if (result.boundPorts.length) lines.push(`<div>On the board: ${result.boundPorts.map(esc).join(', ')}.</div>`);
      if (result.unboundPorts.length) lines.push(`<div class="warn">Not connected: ${result.unboundPorts.map(esc).join(', ')}. The board has no pin with this name; inputs read 0, outputs show in the waveform.</div>`);
      bus.clear();
      waveViewer.clear(id, waveUrlIds);
    } else lines.unshift('<div class="err">Build failed. Fix the errors below and press Build again.</div>');
    if (ready.generated) lines.push(`<details class="gen"><summary>See the Verilog made from your VHDL</summary><pre>${esc(ready.generated)}</pre></details>`);
    say(lines.join(''));
  } catch {
    failed = true;
    say('<div class="err">The simulator did not load or took too long. Check your connection and press Build again.</div>');
  } finally {
    building = false;
    showState();
  }
  if (!built) return;
  if (engine.hasVga) { setView('design'); await drawFrame(0); }
  if (running) void slice();
}

function endRun(message: string) {
  ended = true;
  waveViewer.showActivity();
  syncFollow();
  const note = document.createElement('div');
  note.className = 'ok';
  note.textContent = `${message} Press Reset to run it again.`;
  $('console').prepend(note);
  showState();
}

const simTime = (ns: number) => (ns >= 1e6 ? `${(ns / 1e6).toFixed(2)} ms` : `${(ns / 1000).toFixed(1)} µs`);
async function slice(advanceNs?: number) {
  if (!built || ended || busy) return;
  busy = true;
  const id = currentExample.id;
  try {
    engine.setInputs(swVal, keyVal);
    const out = await engine.runSlice(advanceNs);
    if (currentExample.id !== id || building) return;
    paintBoard(out);
    $('stat-cycles').textContent = Math.round(engine.simTimeNs / 100).toLocaleString();
    $('stat-time').textContent = simTime(engine.simTimeNs);
    for (const line of out.newDisplayLines) bus.write(line + '\n');
    if (out.newUartTx.length) {
      bus.write(new TextDecoder().decode(new Uint8Array(out.newUartTx.map((b) => b.byte))).replace(/\r\n?/g, '\n'));
    }
    if (out.signals.length) waveViewer.setSignals(out.signals);
    if (out.epochRestarted && !restartNoted) {
      restartNoted = true;
      const note = document.createElement('div');
      note.className = 'dim';
      note.textContent = `Every ${EPOCH_CAP_NS / 1e6} ms of simulated time the design starts again from power-on, with your switches as they are.`;
      $('console').append(note);
    }
    // A testbench has no ports, so it runs once and then its results stay put.
    if (testbench && out.ok) {
      if (!testbenchShown) { testbenchShown = true; waveViewer.showActivity(); syncFollow(); }
      if (engine.simTimeNs >= EPOCH_CAP_NS) {
        const last = Math.max(0, ...out.signals.map((s) => (s.trace.n ? s.trace.t[s.trace.n - 1] : 0)));
        endRun(last < EPOCH_CAP_NS * 0.99
          ? `The testbench has finished. The last change was at ${last.toLocaleString()} ns.`
          : 'Stopped after 12 ms of simulated time. The testbench was still running.');
      }
    } else if (!out.ok) {
      endRun(out.stderr.trim() ? 'The simulation stopped early.' : 'The design ended the simulation with $finish.');
    }
  } catch {
    built = false;
    failed = true;
    say('<div class="err">The simulation took too long and was stopped. Look for a loop with no delay or clock edge in it, then press Build.</div>');
    showState();
  } finally {
    busy = false;
  }
}
setInterval(() => { if (running && built && !drawing && !document.hidden) void slice(); }, 110);

/* ---------- Terminal ---------- */
const bus = new ConsoleBus();
const termScreen = $('term-screen');
const termInput = $<HTMLInputElement>('term-input');
const ANSI: Record<string, string> = { 31: 'ansi-red', 32: 'ansi-green', 33: 'ansi-amber', 34: 'ansi-blue', 35: 'ansi-violet', 36: 'ansi-cyan', 37: 'ansi-dim' };
bus.plugged.add('uart');
bus.setInputTransport('uart');
termScreen.addEventListener('click', () => termInput.focus());
termInput.addEventListener('focus', () => termScreen.classList.add('focused'));
termInput.addEventListener('blur', () => termScreen.classList.remove('focused'));
function send(text: string) {
  if (!built || !engine.hasUart) return;
  engine.queueUart(new TextEncoder().encode(text));
  if (running) return;
  void (async () => { for (let i = 0; i < 8 && engine.uartPendingUntilNs > engine.simTimeNs; i++) await slice(100_000); })();
}
termInput.addEventListener('keydown', (e) => {
  const text = e.ctrlKey && /^[a-z]$/i.test(e.key) ? String.fromCharCode(e.key.toUpperCase().charCodeAt(0) - 64)
    : e.key === 'Enter' ? '\r' : e.key === 'Backspace' ? '\x7f' : e.key === 'Escape' ? '\x1b'
      : e.key.length === 1 && !e.metaKey && !e.altKey && !e.ctrlKey ? e.key : null;
  if (text === null || (e.ctrlKey && /^[vc]$/i.test(e.key))) return;
  e.preventDefault();
  send(text);
});
// Paste, and phone keyboards that send no key events.
termInput.addEventListener('input', () => { send(termInput.value.replace(/\n/g, '\r')); termInput.value = ''; });

/* ---------- Monitor ---------- */
const screen = $<HTMLCanvasElement>('vga');
const sx = screen.getContext('2d')!;
let view: 'design' | 'terminal' = 'terminal';
let frame: VgaFrame | null = null;
let frameNote = '';
let frameIndex = 0;
let drawing = false;
const TERM_HEX: Record<string, string> = { 31: '#ff8a76', 32: '#7ddc8c', 33: '#ffc24d', 34: '#63b7ff', 35: '#a896ff', 36: '#2de0c4', 37: '#84929a' };

function setView(v: 'design' | 'terminal') {
  view = v;
  $('vga-mode-design').setAttribute('aria-pressed', String(v === 'design'));
  $('vga-mode-console').setAttribute('aria-pressed', String(v === 'terminal'));
  drawMonitor();
}
function drawMonitor() {
  const usable = view === 'design' && !!frame;
  const w = usable ? frame!.width : 1280, h = usable ? frame!.height : 960;
  if (screen.width !== w || screen.height !== h) { screen.width = w; screen.height = h; }
  $('frame-tools').hidden = !(view === 'design' && built && engine.hasVga);
  $('frame-next').textContent = `Frame ${frameIndex + 2}`;
  $<HTMLButtonElement>('frame-first').disabled = drawing || frameIndex === 0;
  $<HTMLButtonElement>('frame-next').disabled = drawing || !frame;
  const info = $('frame-info');
  if (usable) {
    sx.putImageData(new ImageData(frame!.rgba as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0);
    info.textContent = drawing ? 'Drawing the next picture…'
      : `Frame ${frameIndex + 1}, ${frame!.mode ?? 'not a standard mode, so the whole scan is shown'}. ${frame!.clocksPerLine.toLocaleString()} clocks per line, ${frame!.linesPerFrame} lines.`
        + (frame!.undefinedPixels ? ` ${frame!.undefinedPixels.toLocaleString()} pixels are undefined and drawn pink.` : '');
    return;
  }
  sx.fillStyle = '#0a0d0f';
  sx.fillRect(0, 0, w, h);
  if (view === 'design') {
    info.textContent = '';
    sx.fillStyle = '#a3b0b6';
    sx.textAlign = 'center';
    sx.font = '34px "IBM Plex Sans Variable", sans-serif';
    const text = drawing ? 'Drawing one frame of your design…' : frameNote
      || (built ? 'This design has no VGA pins. Name them vga_hs, vga_vs, vga_r, vga_g and vga_b and the picture appears here.'
        : 'Build a design with VGA pins and its picture appears here. Try the VGA colour bars example.');
    const words = text.split(' ');
    const lines = [''];
    for (const word of words) {
      if (sx.measureText(`${lines[lines.length - 1]} ${word}`).width > w * 0.72) lines.push(word);
      else lines[lines.length - 1] = `${lines[lines.length - 1]} ${word}`.trim();
    }
    lines.forEach((l, i) => sx.fillText(l, w / 2, h / 2 + (i - (lines.length - 1) / 2) * 50));
    sx.textAlign = 'left';
    return;
  }
  info.textContent = 'The terminal as an 80 by 25 character screen.';
  const cw = w / 82, ch = h / 26;
  sx.font = `${Math.floor(cw / 0.6)}px "IBM Plex Mono", monospace`;
  sx.textBaseline = 'middle';
  const text = bus.scrollback().slice(-25);
  text.forEach((line, row) => {
    let col = 1;
    for (const run of line) {
      sx.fillStyle = TERM_HEX[run.color] ?? '#cfd8db';
      for (const c of run.text) sx.fillText(c, col++ * cw, (row + 1) * ch);
    }
  });
  sx.fillStyle = '#2de0c4';
  sx.fillRect((bus.cursorCol() + 1) * cw, text.length * ch + ch * 0.3, cw, 3);
  sx.textBaseline = 'alphabetic';
}
/** Simulate the design from power-on until frame `index` is complete, and show it. */
async function drawFrame(index: number) {
  if (!built || !engine.hasVga || drawing) return;
  drawing = true;
  frameNote = '';
  drawMonitor();
  const id = currentExample.id, sw = swVal, key = keyVal;
  try {
    while (busy) await new Promise((r) => setTimeout(r, 30));
    if (!built || currentExample.id !== id) return;
    const r = await engine.frame(sw, key, index, frame?.frameNs);
    if (currentExample.id !== id) return;
    if (r.ok) { frame = r.frame; frameIndex = index; } else { frame = null; frameNote = r.reason; }
  } catch {
    if (currentExample.id !== id) return;
    built = false;
    failed = true;
    frame = null;
    frameNote = 'Drawing took more than a minute and was stopped. Press Build to start again.';
    showState();
  } finally {
    drawing = false;
    drawMonitor();
  }
  if (sw !== swVal || key !== keyVal) inputsChanged();
}
$('vga-mode-design').addEventListener('click', () => setView('design'));
$('vga-mode-console').addEventListener('click', () => setView('terminal'));
$('frame-first').addEventListener('click', () => { void drawFrame(0); });
$('frame-next').addEventListener('click', () => { void drawFrame(frameIndex + 1); });

/* ---------- Waveform ---------- */
const waveUrlIds = new URLSearchParams(location.search).get('wave')?.split(',').filter(Boolean) ?? null;
const waveViewer = new WaveformViewer({
  browserEl: $('wave-tree'),
  rowsEl: $('wave-rows'),
  canvas: $<HTMLCanvasElement>('wave'),
  markerEl: $('wave-markers'),
  readoutEl: $('wave-readout'),
  getTimeNs: () => engine.simTimeNs,
  isRunning: () => running,
});
const pressed = (id: string, on: boolean) => $(id).setAttribute('aria-pressed', String(on));
const syncFollow = () => pressed('wave-follow', waveViewer.follow);
$('wave-search').addEventListener('input', (e) => waveViewer.setSearch((e.target as HTMLInputElement).value));
$('wave-zoom-in').addEventListener('click', () => waveViewer.zoom(0.6));
$('wave-zoom-out').addEventListener('click', () => waveViewer.zoom(1.7));
$('wave-fit').addEventListener('click', () => waveViewer.fit());
$('wave-follow').addEventListener('click', () => waveViewer.setFollow(!waveViewer.follow));
const setActiveCursor = (which: 'A' | 'B') => {
  waveViewer.activeCursor = which;
  pressed('wave-cursor-a', which === 'A');
  pressed('wave-cursor-b', which === 'B');
};
$('wave-cursor-a').addEventListener('click', () => setActiveCursor('A'));
$('wave-cursor-b').addEventListener('click', () => setActiveCursor('B'));
const showSignals = (on: boolean) => {
  $('wave-body').classList.toggle('browser-hidden', !on);
  $('wave-browser-toggle').setAttribute('aria-expanded', String(on));
  pressed('wave-browser-toggle', on);
};
$('wave-browser-toggle').addEventListener('click', () => showSignals($('wave-body').classList.contains('browser-hidden')));
if (window.innerWidth < 760) showSignals(false);
(function waveLoop() {
  waveViewer.tick();
  syncFollow();
  requestAnimationFrame(waveLoop);
})();

// ---------- Panel management: reorder / minimize / maximize ----------
// One 12-column bench grid. Panels keep a base span; the layout engine
// packs them into rows in DOM order and redistributes each row to fill
// all 12 columns, so minimizing a panel (it shrinks to a header chip)
// makes its row siblings expand, and every row aligns top and bottom.
const benchEl = document.querySelector('.bench') as HTMLElement;
const panelEls = Array.from(benchEl.querySelectorAll<HTMLElement>(':scope > .panel[data-panel-id]'));
const panelById = new Map(panelEls.map((el) => [el.dataset.panelId as string, el]));
const defaultOrder = panelEls.map((el) => el.dataset.panelId as string);
const ICON = (d: string) => `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="${d}"/></svg>`;
const LAYOUT_KEY = 'vhdlcodes-lab-layout-v2';
interface LayoutState { order: string[]; minimized: string[]; maximized: string | null }
let layout: LayoutState = { order: [...defaultOrder], minimized: [], maximized: null };
try {
  const saved = JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? 'null') as LayoutState | null;
  if (saved && Array.isArray(saved.order)) {
    const known = saved.order.filter((id) => panelById.has(id));
    layout = {
      order: [...known, ...defaultOrder.filter((id) => !known.includes(id))],
      minimized: (saved.minimized ?? []).filter((id) => panelById.has(id)),
      maximized: saved.maximized && panelById.has(saved.maximized) ? saved.maximized : null,
    };
  }
} catch { /* fresh layout */ }

const panelTitle = (el: HTMLElement) =>
  (el.getAttribute('aria-label') ?? el.dataset.panelId ?? 'Panel').replace(/\s+/g, ' ');

function saveLayout() {
  try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout)); } catch { /* private mode */ }
}

function applyLayout() {
  const minimized = new Set(layout.minimized);
  // DOM order = visual order (also screen-reader order).
  layout.order.forEach((id, i) => {
    const el = panelById.get(id) as HTMLElement;
    benchEl.appendChild(el);
    el.classList.toggle('panel-minimized', minimized.has(id));
    el.classList.toggle('panel-maximized', layout.maximized === id);
    const minBtn = el.querySelector<HTMLButtonElement>('[data-panel-min]');
    if (minBtn) {
      minBtn.innerHTML = ICON(minimized.has(id) ? 'M5 8l5 5 5-5' : 'M5 10h10');
      minBtn.setAttribute('aria-expanded', String(!minimized.has(id)));
      minBtn.title = minimized.has(id) ? 'Open this panel' : 'Fold this panel away';
      minBtn.setAttribute('aria-label', `${minimized.has(id) ? 'Restore' : 'Minimize'} ${panelTitle(el)} panel`);
    }
    const maxBtn = el.querySelector<HTMLButtonElement>('[data-panel-max]');
    if (maxBtn) {
      maxBtn.innerHTML = ICON(layout.maximized === id ? 'M9 3v4H5M11 17v-4h4M9 7 4 2M11 13l5 5' : 'M12 4h4v4M8 16H4v-4M16 4l-5 5M4 16l5-5');
      maxBtn.setAttribute('aria-pressed', String(layout.maximized === id));
      maxBtn.title = layout.maximized === id ? 'Restore panel size' : 'Expand panel to full width';
      maxBtn.setAttribute('aria-label', `${layout.maximized === id ? 'Restore' : 'Expand'} ${panelTitle(el)} panel`);
    }
    const upBtn = el.querySelector<HTMLButtonElement>('[data-panel-up]');
    const downBtn = el.querySelector<HTMLButtonElement>('[data-panel-down]');
    if (upBtn) upBtn.disabled = i === 0;
    if (downBtn) downBtn.disabled = i === layout.order.length - 1;
  });

  // Pack rows greedily by base span; minimized panels take a 2-col chip,
  // maximized / full-width panels take their own row. Then redistribute
  // each multi-panel row across all 12 columns proportional to base span.
  const effSpan = (id: string) =>
    layout.maximized === id ? 12 : minimized.has(id) ? 2 : Number(panelById.get(id)?.dataset.span ?? 6);
  const rows: string[][] = [];
  let row: string[] = [];
  let rowSpan = 0;
  const flush = () => { if (row.length) rows.push(row); row = []; rowSpan = 0; };
  for (const id of layout.order) {
    const span = effSpan(id);
    if (span >= 12) { flush(); rows.push([id]); continue; }
    if (rowSpan + span > 12) flush();
    row.push(id); rowSpan += span;
  }
  flush();
  for (const r of rows) {
    if (r.length === 1) {
      // Orphan panel in its row expands to the full row width —
      // no ragged gaps after reordering.
      (panelById.get(r[0]) as HTMLElement).style.gridColumn = 'span 12';
      continue;
    }
    const total = r.reduce((a, id) => a + effSpan(id), 0);
    const assigned = r.map((id) => Math.max(2, Math.round((effSpan(id) / total) * 12)));
    let diff = 12 - assigned.reduce((a, b) => a + b, 0);
    // Absorb rounding into the widest non-minimized panel.
    const widest = r.reduce((best, id, i) =>
      !minimized.has(id) && effSpan(id) > effSpan(r[best]) ? i : best, 0);
    assigned[widest] += diff;
    r.forEach((id, i) => {
      (panelById.get(id) as HTMLElement).style.gridColumn = `span ${assigned[i]}`;
    });
  }
  saveLayout();
  // Canvases (VGA / waveform / matrix) re-fit on the next frame.
  requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
}

function movePanel(id: string, delta: number) {
  const i = layout.order.indexOf(id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= layout.order.length) return;
  [layout.order[i], layout.order[j]] = [layout.order[j], layout.order[i]];
  applyLayout();
  panelById.get(id)?.querySelector<HTMLButtonElement>(
    delta < 0 ? '[data-panel-up]' : '[data-panel-down]')?.focus();
}

// Inject panel chrome: drag grip + move/minimize/maximize controls.
let dragId: string | null = null;
panelEls.forEach((el) => {
  const id = el.dataset.panelId as string;
  const head = el.querySelector('.panel-head') as HTMLElement;
  head.classList.add('panel-head-managed');
  const title = head.firstElementChild as HTMLElement;
  title.classList.add('panel-title');
  const controls = document.createElement('span');
  controls.className = 'panel-controls';
  controls.innerHTML =
    `<button type="button" class="panel-ctl" data-panel-up title="Move panel up" aria-label="Move ${panelTitle(el)} panel up">${ICON('M10 16V4M5 9l5-5 5 5')}</button>` +
    `<button type="button" class="panel-ctl" data-panel-down title="Move panel down" aria-label="Move ${panelTitle(el)} panel down">${ICON('M10 4v12M5 11l5 5 5-5')}</button>` +
    `<button type="button" class="panel-ctl" data-panel-max title="Expand panel to full width"></button>` +
    `<button type="button" class="panel-ctl" data-panel-min title="Minimize panel" aria-expanded="true"></button>`;
  head.appendChild(controls);
  controls.querySelector('[data-panel-up]')?.addEventListener('click', () => movePanel(id, -1));
  controls.querySelector('[data-panel-down]')?.addEventListener('click', () => movePanel(id, 1));
  controls.querySelector('[data-panel-min]')?.addEventListener('click', () => {
    layout.minimized = layout.minimized.includes(id)
      ? layout.minimized.filter((m) => m !== id)
      : [...layout.minimized, id];
    if (layout.minimized.includes(id) && layout.maximized === id) layout.maximized = null;
    applyLayout();
  });
  controls.querySelector('[data-panel-max]')?.addEventListener('click', () => {
    layout.maximized = layout.maximized === id ? null : id;
    if (layout.maximized === id) layout.minimized = layout.minimized.filter((m) => m !== id);
    applyLayout();
  });

  // Drag by header (buttons stay clickable). Drop indicator shows
  // whether the panel lands before or after the hovered panel.
  head.draggable = true;
  head.addEventListener('dragstart', (e) => {
    if ((e.target as HTMLElement).closest('button,select')) { e.preventDefault(); return; }
    dragId = id;
    el.classList.add('panel-dragging');
    e.dataTransfer?.setData('text/plain', id);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
  });
  head.addEventListener('dragend', () => {
    dragId = null;
    el.classList.remove('panel-dragging');
    panelEls.forEach((p) => p.classList.remove('panel-drop-before', 'panel-drop-after'));
  });
  el.addEventListener('dragover', (e) => {
    if (!dragId || dragId === id) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    const r = el.getBoundingClientRect();
    const after = e.clientY > r.top + r.height / 2;
    el.classList.toggle('panel-drop-before', !after);
    el.classList.toggle('panel-drop-after', after);
  });
  el.addEventListener('dragleave', () =>
    el.classList.remove('panel-drop-before', 'panel-drop-after'));
  el.addEventListener('drop', (e) => {
    e.preventDefault();
    const after = el.classList.contains('panel-drop-after');
    el.classList.remove('panel-drop-before', 'panel-drop-after');
    if (!dragId || dragId === id) return;
    layout.order = layout.order.filter((o) => o !== dragId);
    const at = layout.order.indexOf(id) + (after ? 1 : 0);
    layout.order.splice(at, 0, dragId);
    dragId = null;
    applyLayout();
  });
});

$('btn-layout-reset').addEventListener('click', () => {
  layout = { order: [...defaultOrder], minimized: [], maximized: null };
  applyLayout();
});
applyLayout();
(window as unknown as { __panels: unknown }).__panels = {
  state: () => ({
    order: [...layout.order],
    minimized: [...layout.minimized],
    maximized: layout.maximized,
  }),
  move: movePanel,
};

/* ---------- Start ---------- */
const params = new URLSearchParams(location.search);
const wantedBoard = params.get('board');
if (wantedBoard && BOARDS[wantedBoard]) {
  board = BOARDS[wantedBoard];
  $<HTMLSelectElement>('board-select').value = wantedBoard;
}
bus.attach({ onUpdate: () => {
  termScreen.innerHTML = bus.scrollback().map((line, i, all) => '<div class="term-line">' + (line.length
    ? line.map((r) => `<span class="${ANSI[r.color] ?? ''}${r.bold ? ' ansi-bold' : ''}">${esc(r.text)}</span>`).join('')
    : i < all.length - 1 ? '&nbsp;' : '') + '</div>').join('') + '<span class="term-cursor" aria-hidden="true"></span>';
  termScreen.scrollTop = termScreen.scrollHeight;
  drawMonitor();
} });
renderBoard();
loadExample(params.get('example') ?? EXAMPLES[0].id);
void document.fonts?.ready.then(drawMonitor);
const openShared = async () => {
  const code = location.hash.match(/^#code=([\w-]+)$/)?.[1];
  if (!code) return;
  const shared = await decodeShare(code);
  if (shared) createProject(shared.name, shared.files);
  else $('save-state').textContent = 'this share link is damaged or too large';
};
void openShared();
window.addEventListener('hashchange', () => { void openShared(); });
if (location.hash === '#catalog-disclosure') $<HTMLDetailsElement>('catalog-disclosure').open = true;

/* All examples: search and filters. Lab examples load in place. */
const cards = [...document.querySelectorAll<HTMLElement>('.catalog-card')];
const field = (id: string) => ($<HTMLInputElement>(id)).value;
const FILTERS = { language: 'catalog-language', board: 'catalog-board', difficulty: 'catalog-difficulty', protocol: 'catalog-protocol', surface: 'catalog-surface' };
function applyCatalog() {
  const q = field('catalog-search').trim().toLowerCase();
  let shown = 0;
  for (const card of cards) {
    const ok = (!q || (card.dataset.search ?? '').includes(q))
      && Object.entries(FILTERS).every(([key, id]) => !field(id) || card.dataset[key] === field(id));
    card.hidden = !ok;
    if (ok) shown++;
  }
  $('catalog-count').textContent = shown === cards.length ? `${shown} examples` : `${shown} of ${cards.length} examples`;
  $('catalog-empty').hidden = shown !== 0;
}
for (const id of ['catalog-search', ...Object.values(FILTERS)]) $(id).addEventListener('input', applyCatalog);
for (const card of cards) {
  if (card.dataset.surface !== 'lab') continue;
  card.addEventListener('click', (e) => {
    e.preventDefault();
    loadExample(card.dataset.exampleId!);
    history.replaceState(null, '', `/lab/?example=${card.dataset.exampleId}`);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
}
applyCatalog();

/** What the page shows, for tests. */
(window as unknown as { __bench: unknown }).__bench = {
  terminalText: () => bus.text(),
  leds: () => ledVal,
  realBuilt: () => built,
  simTimeNs: () => engine.simTimeNs,
  frame: () => (frame ? { width: frame.width, height: frame.height, mode: frame.mode, index: frameIndex, at: (x: number, y: number) => [...frame!.rgba.slice((y * frame!.width + x) * 4, (y * frame!.width + x) * 4 + 3)] } : null),
  wave: waveViewer,
  example: () => currentExample.id,
};
