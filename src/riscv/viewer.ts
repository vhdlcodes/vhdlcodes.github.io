/** The processor bench: edit a program, step it, and see inside the core. */
import {
  assemble, cpi, disassemble, forwardsNow, freshPipeline, freshState, inspect, regName, RISCV_PROGRAMS,
  stepPipeline, stepSingle, wordFields, type CpuState, type Instr, type Pipeline, type Wires,
} from './cpu';
import { describe, drawDatapath, hex } from './datapath';

const STAGES = ['IF', 'ID', 'EX', 'MEM', 'WB'] as const;
const ABI = ['zero', 'ra', 'sp', 'gp', 'tp', 't0', 't1', 't2', 's0', 's1', 'a0', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7',
  's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10', 's11', 't3', 't4', 't5', 't6'];
const GUESS = ['surely not taken', 'probably not taken', 'probably taken', 'surely taken'];
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

interface Tick { pc: number; asm: string; wrote: string; slots: { seq: number; asm: string; stage: string }[] }

export function startViewer(root: HTMLElement): void {
  const $ = <T extends HTMLElement = HTMLElement>(s: string) => root.querySelector(s) as T;
  const all = (s: string) => [...root.querySelectorAll<HTMLElement>(s)];
  const src = $<HTMLTextAreaElement>('#rv-asm');
  const regInputs = all('#rv-regs input') as HTMLInputElement[];
  const memInputs = all('#rv-mem input') as HTMLInputElement[];

  let program: Instr[] = [];
  let state = freshState();
  let pipe = freshPipeline();
  let view: 'single' | 'pipe' = 'single';
  let base: 'dec' | 'hex' = 'dec';
  let ticks: Tick[] = [];
  let past: { state: CpuState; pipe: Pipeline; last: Instr | null; ticks: number }[] = [];
  let last: Instr | null = null;
  const breaks = new Set<number>();
  let timer: number | undefined;

  const show = (v: number) => (base === 'hex' ? hex(v) : String(v | 0));
  const cur = () => (view === 'single' ? state : pipe.state);
  const say = (text: string, bad = false) => { $('#rv-status').textContent = text; $('#rv-status').classList.toggle('bad', bad); };
  const isDone = () => (view === 'single' ? state.halted : pipe.state.halted && !pipe.stages.EX && !pipe.stages.MEM && !pipe.stages.WB);
  const rate = () => Number($<HTMLInputElement>('#rv-speed').value);

  function restart(): void {
    stop();
    state = freshState(); pipe = freshPipeline(); ticks = []; past = []; last = null;
    if (view === 'pipe') tick(); // the first clock cycle fetches the first instruction
    past = [];
    render();
  }

  /** Read the editor. A mistake leaves the previous program in place. */
  function load(): boolean {
    try {
      const next = assemble(src.value);
      if (!next.length) throw new Error('the program is empty');
      program = next;
      root.classList.remove('bad-asm');
      $('#rv-asm-status').textContent = `${next.length} instruction${next.length === 1 ? '' : 's'}, ${next.length * 4} bytes`;
      for (const pc of [...breaks]) if (pc >= next.length * 4) breaks.delete(pc);
      restart();
      return true;
    } catch (e) {
      root.classList.add('bad-asm');
      const m = (e as Error).message;
      $('#rv-asm-status').textContent = m[0].toUpperCase() + m.slice(1);
      return false;
    }
  }
  function open(id: string): void {
    const p = RISCV_PROGRAMS.find((x) => x.id === id) ?? RISCV_PROGRAMS[1];
    breaks.clear();
    src.value = p.source;
    all('[data-prog]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.prog === p.id)));
    document.querySelector('#rv-teach')!.textContent = p.teach;
    load();
  }

  function tick(): void {
    past.push({ ...structuredClone({ state, pipe }), last, ticks: ticks.length });
    if (past.length > 2000) past.shift();
    if (view === 'single') {
      const w = inspect(state, program);
      const pc = state.pc;
      const out = state.out.length;
      last = stepSingle(state, program);
      ticks.push({
        pc, asm: last?.asm ?? '', slots: [],
        wrote: state.trap ? '' : state.lastRd > 0 ? `x${state.lastRd} = ${state.regs[state.lastRd]}`
          : w?.control.MemWrite ? (state.out.length > out ? `sent ${state.out.slice(-1)}` : `[${hex(state.lastMemAddr)}] = ${w.rs2}`) : '',
      });
    } else {
      pipe.state.lastRd = -1; pipe.state.lastMemAddr = -1;
      stepPipeline(pipe, program);
      const slots = STAGES.flatMap((stage) => {
        const s = pipe.stages[stage];
        return s && !s.bubble ? [{ seq: s.seq, asm: s.instr.asm, stage }] : [];
      });
      if (slots.length || pipe.stages.EX) ticks.push({ pc: pipe.state.pc, asm: '', wrote: '', slots });
      last = pipe.stages.EX?.instr ?? pipe.stages.ID?.instr ?? pipe.stages.IF?.instr ?? last;
    }
  }

  function step(): void {
    if (isDone()) { stop(); render(); return; }
    tick();
    render();
    if (timer === undefined) return;
    const s = cur();
    const watch = Number($<HTMLSelectElement>('#rv-watch').value);
    const at = view === 'single' ? s.pc : pipe.stages.IF?.instr.pc ?? -1;
    if (isDone()) stop();
    else if (watch > 0 && s.lastRd === watch) { stop(); say(`Stopped: x${watch} was written with ${show(s.regs[watch])}.`); }
    else if (breaks.has(at)) { stop(); say(`Stopped at the breakpoint on ${hex(at, 2)}.`); }
  }
  function stop(): void {
    if (timer !== undefined) window.clearInterval(timer);
    timer = undefined;
    $('#rv-run').textContent = 'Run';
    $('#rv-run').setAttribute('aria-pressed', 'false');
  }
  function run(): void {
    if (isDone()) restart();
    timer = window.setInterval(step, 1000 / rate());
    $('#rv-run').textContent = 'Pause';
    $('#rv-run').setAttribute('aria-pressed', 'true');
    step();
  }

  /* ---------- drawing ---------- */
  function drawListing(shown: Instr | null): void {
    const s = cur();
    const at = new Map<number, string>();
    if (view === 'pipe') for (const st of STAGES) { const x = pipe.stages[st]; if (x && !x.bubble) at.set(x.instr.pc, `${at.has(x.instr.pc) ? `${at.get(x.instr.pc)} ` : ''}${st}`); }
    const list = $('#rv-listing');
    list.innerHTML = program.map((i) => `<li data-pc="${i.pc}" class="${view === 'single' && i.pc === s.pc && !s.halted ? 'cur' : ''}${breaks.has(i.pc) ? ' hasbp' : ''}${i === shown ? ' seen' : ''}">
      <button type="button" aria-pressed="${breaks.has(i.pc)}" aria-label="Breakpoint at ${hex(i.pc, 2)}" data-info="Sets or clears a breakpoint. Run stops just before this instruction executes."></button>
      <code>${hex(i.pc, 2)}</code><code>${i.word.toString(16).padStart(8, '0')}</code><code>${i.label ? `<u>${esc(i.label)}:</u> ` : ''}${esc(i.asm)}</code>${at.has(i.pc) ? `<em>${at.get(i.pc)}</em>` : ''}</li>`).join('');
    const li = list.querySelector<HTMLElement>('.cur') ?? list.querySelector<HTMLElement>('.seen');
    if (li && (li.offsetTop < list.scrollTop || li.offsetTop + li.offsetHeight > list.scrollTop + list.clientHeight)) list.scrollTop = li.offsetTop - 60;
  }

  function drawWord(i: Instr | null): void {
    const bits = $('#rv-bits'), legend = $('#rv-ir');
    bits.dataset.pc = i ? String(i.pc) : '';
    if (!i) { bits.innerHTML = ''; legend.innerHTML = ''; return; }
    const fields = wordFields(i.word);
    $('#rv-word').textContent = hex(i.word, 8);
    $('#rv-word-asm').textContent = i.asm;
    const buttons = [...bits.querySelectorAll<HTMLButtonElement>('[data-bit]')];
    if (!buttons.length) {
      bits.innerHTML = Array.from({ length: 32 }, (_, k) => `<button type="button" data-bit="${31 - k}" data-info="Flips this bit of the machine word. The program changes with it, because the word is the program."></button>`).join('');
      buttons.push(...bits.querySelectorAll<HTMLButtonElement>('[data-bit]'));
    }
    buttons.forEach((b, k) => {
      const n = 31 - k, f = fields.findIndex((x) => n <= x.hi && n >= x.lo), v = Math.floor(i.word / 2 ** n) % 2;
      b.textContent = String(v);
      b.className = `f-${kindOf(fields[f].name)}${n === fields[f].hi ? ' first' : ''}${v ? ' one' : ''}`;
      b.setAttribute('aria-label', `Bit ${n}, part of ${fields[f].name}, is ${v}`);
    });
    legend.innerHTML = fields.map((f) => `<div class="f-${kindOf(f.name)}"><dt>${esc(f.name)}</dt><dd>${esc(f.text)}</dd></div>`).join('');
  }
  const kindOf = (name: string) => (name.startsWith('imm') || name.startsWith('shift') ? 'imm' : name === 'rd' ? 'rd' : name.startsWith('rs') ? 'rs' : 'op');

  function drawNumbers(): void {
    const s = cur();
    const put = (el: HTMLInputElement, v: number, hot: boolean) => {
      if (document.activeElement !== el) el.value = show(v);
      el.parentElement!.classList.toggle('hot', hot);
      el.parentElement!.classList.toggle('nil', v === 0);
    };
    regInputs.forEach((el, i) => put(el, s.regs[i], i === s.lastRd));
    memInputs.forEach((el, i) => put(el, s.mem[i], s.lastMemAddr >> 2 === i && s.lastMemAddr >= 0));
    $('#rv-out').textContent = s.out || 'Nothing sent yet';
    $('#rv-out').classList.toggle('nil', !s.out);
    const n = (label: string, v: string | number) => `<div><dt>${label}</dt> <dd>${v}</dd></div> `;
    $('#rv-counters').innerHTML = n('cycles', s.cycles) + n('finished', s.retired) + n('CPI', s.retired ? cpi(s).toFixed(2) : 'none yet')
      + (view === 'pipe' ? n('stalls', pipe.stalls) + n('thrown away', pipe.flushes) + n('forwards', pipe.forwards) : '');
  }

  function drawHistory(): void {
    const box = $('#rv-history');
    const from = Math.max(0, ticks.length - 80);
    const shown = ticks.slice(from);
    if (view === 'single') {
      box.innerHTML = shown.length
        ? `<table class="rvx-trace"><tr><th>clock</th>${shown.map((_, k) => `<td>${from + k + 1}</td>`).join('')}</tr><tr><th>pc</th>${shown.map((t) => `<td>${hex(t.pc, 2)}</td>`).join('')}</tr><tr><th>ran</th>${shown.map((t) => `<td>${esc(t.asm)}</td>`).join('')}</tr><tr><th>stored</th>${shown.map((t) => `<td class="w">${esc(t.wrote)}</td>`).join('')}</tr></table>`
        : '<p>Press Step. Each clock cycle adds a column here.</p>';
    } else {
      const rows = new Map<number, { asm: string; cells: Map<number, string> }>();
      shown.forEach((t, k) => t.slots.forEach((s) => {
        if (!rows.has(s.seq)) rows.set(s.seq, { asm: s.asm, cells: new Map() });
        rows.get(s.seq)!.cells.set(k, s.stage);
      }));
      const list = [...rows.entries()].sort((a, b) => a[0] - b[0]).slice(-40);
      box.innerHTML = `<table class="rvx-stairs"><tr><th>clock</th>${shown.map((_, k) => `<td>${from + k + 1}</td>`).join('')}</tr>${list.map(([, r]) => {
        const end = Math.max(...r.cells.keys());
        const lost = r.cells.get(end) !== 'WB' && end < shown.length - 1;
        return `<tr class="${lost ? 'lost' : ''}"><th>${esc(r.asm)}</th>${shown.map((_, k) => {
          const st = r.cells.get(k);
          if (!st) return k === end + 1 && lost ? '<td><i class="x">thrown</i></td>' : '<td></td>';
          return `<td><i class="s-${st}${r.cells.get(k - 1) === st ? ' wait' : ''}">${st}</i></td>`;
        }).join('')}</tr>`;
      }).join('')}</table>`;
      box.scrollTop = box.scrollHeight;
    }
    box.scrollLeft = box.scrollWidth;
  }

  /** What each stage is doing in this very cycle: run the next step on a copy and look. */
  function drawStages(): string {
    const ahead = structuredClone(pipe);
    stepPipeline(ahead, program);
    const { IF, ID, EX, MEM, WB } = pipe.stages;
    const fw = forwardsNow(pipe);
    const a = ahead.state.alu;
    const two = (i: Instr) => /^(add|sub|sll|slt|sltu|xor|srl|sra|or|and|s[bhw]|b\w+)$/.test(i.op);
    const c = (i: Instr) => inspect({ ...freshState(), pc: i.pc }, program)?.control ?? {};
    const text: Record<(typeof STAGES)[number], string> = {
      IF: IF ? `from ${hex(IF.instr.pc, 2)}` : '',
      ID: ID ? (ahead.stages.EX?.bubble ? 'waits for the load' : ID.instr.op === 'ecall' ? 'recognised' : two(ID.instr) ? `reads x${ID.instr.rs1}, x${ID.instr.rs2}` : c(ID.instr).Jump || /^(lui|auipc)$/.test(ID.instr.op) ? 'decodes' : `reads x${ID.instr.rs1}`) : '',
      EX: EX && !EX.bubble ? (EX.instr.op === 'ecall' ? 'nothing to do' : c(EX.instr).Branch ? `${show(a.a)} against ${show(a.b)}` : /^jalr?$/.test(EX.instr.op) ? `target ${hex(ahead.stages.IF?.instr.pc ?? 0, 2)}` : /^[ls][bhw]u?$/.test(EX.instr.op) ? `address ${hex(a.result)}` : `makes ${show(a.result)}`) : '',
      MEM: MEM && !MEM.bubble ? (c(MEM.instr).MemRead ? `reads ${show(ahead.stages.WB?.memValue ?? 0)}` : c(MEM.instr).MemWrite ? `writes ${show(MEM.memValue)}` : 'passes it on') : '',
      WB: WB && !WB.bubble ? (c(WB.instr).RegWrite && WB.instr.rd ? `x${WB.instr.rd} = ${show(ahead.state.regs[WB.instr.rd])}` : 'done') : '',
    };
    const names = { IF: 'Fetch', ID: 'Decode', EX: 'Execute', MEM: 'Memory', WB: 'Write back' };
    $('#rv-stages').innerHTML = STAGES.map((st) => {
      const x = pipe.stages[st];
      const wait = st === 'ID' && ahead.stages.EX?.bubble;
      return `<span class="s-${st}${x ? '' : ' nil'}${x?.bubble || wait ? ' bubble' : ''}"><b>${names[st]}</b><code>${!x ? 'empty' : x.bubble ? 'bubble' : esc(x.instr.asm)}</code><small>${text[st] || (x?.bubble ? 'the gap left by the wait' : '')}</small></span>`;
    }).join('');
    const width = $('#rv-stages').clientWidth || 860, into = width / 2;
    $('#rv-forward').setAttribute('viewBox', `0 0 ${width} 56`);
    $('#rv-forward').innerHTML = fw.map((f, k) => {
      const x = width * (f.from === 'MEM' ? 0.7 : 0.9), y = 26 + (f.from === 'WB' ? 22 : 0);
      return `<path class="fw" d="M${x} 2V${y}H${into + k * 16}V4"/><path class="tip" d="M${into - 5 + k * 16} 9L${into + k * 16} 2L${into + 5 + k * 16} 9"/><text x="${x - 10}" y="${y - 6}" text-anchor="end">x${f.reg} = ${show(f.value)}, straight back</text>`;
    }).join('');
    $('#rv-forward').parentElement!.classList.toggle('none', !fw.length);
    const guesses = program.filter((i) => /^b/.test(i.op)).map((i) => {
      const v = pipe.predictor[(i.pc >> 2) & 15];
      return `<li><code>${hex(i.pc, 2)} ${esc(i.asm)}</code> ${GUESS[v]} <meter min="0" max="3" value="${v}">${v} of 3</meter></li>`;
    });
    $('#rv-predictor').innerHTML = guesses.join('') || '<li>This program has no branches to guess.</li>';
    return ahead.lastEvent;
  }

  function render(): void {
    const s = cur();
    root.dataset.view = view;
    let shown: Instr | null;
    if (view === 'single') {
      // After the last instruction the drawing keeps showing it.
      const w: Wires | null = s.halted ? (past.length ? inspect(past[past.length - 1].state, program) : null) : inspect(s, program);
      shown = w?.instr ?? null;
      $('#rv-canvas').innerHTML = drawDatapath(w, show);
      say(s.trap ? `The core stopped: ${s.trap}.` : s.halted ? `Finished in ${s.cycles} cycles. Step back, or reset to run it again.` : describe(w, show), !!s.trap);
    } else {
      shown = last;
      const event = drawStages();
      say(s.trap ? `The core stopped: ${s.trap}.` : isDone() ? `Finished in ${s.cycles} cycles for ${s.retired} instructions.` : event || (s.cycles < 5 ? 'The pipeline is filling. Each instruction moves one stage per clock.' : 'Every stage works on a different instruction.'), !!s.trap);
    }
    drawListing(shown); drawWord(shown); drawNumbers(); drawHistory();
    $<HTMLButtonElement>('#rv-back').disabled = !past.length;
    $<HTMLButtonElement>('#rv-step').disabled = isDone();
  }

  /* ---------- controls ---------- */
  all('[data-prog]').forEach((b) => b.addEventListener('click', () => open(b.dataset.prog!)));
  all('.rv-view').forEach((b) => b.addEventListener('click', () => {
    view = b.dataset.view as typeof view;
    all('.rv-view').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    restart();
  }));
  all('[data-base]').forEach((b) => b.addEventListener('click', () => {
    base = b.dataset.base as typeof base;
    all('[data-base]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    render();
  }));
  let typing: number | undefined;
  src.addEventListener('input', () => {
    window.clearTimeout(typing);
    typing = window.setTimeout(() => {
      if (load()) document.querySelector('#rv-teach')!.textContent = 'This is your program now. It is assembled as you type.';
      all('[data-prog]').forEach((b) => b.setAttribute('aria-pressed', 'false'));
    }, 350);
  });
  $('#rv-step').addEventListener('click', () => { stop(); step(); });
  $('#rv-back').addEventListener('click', () => {
    stop();
    const p = past.pop();
    if (!p) return;
    ({ state, pipe, last } = p);
    ticks.length = p.ticks;
    render();
    say(`One cycle in reverse. ${$('#rv-status').textContent}`);
  });
  $('#rv-reset').addEventListener('click', restart);
  $('#rv-run').addEventListener('click', () => { if (timer !== undefined) { stop(); render(); } else run(); });
  const speed = $<HTMLInputElement>('#rv-speed');
  const speedText = () => { $('#rv-rate').textContent = `${rate()} a second`; };
  speed.addEventListener('input', () => {
    speedText();
    if (timer !== undefined) { window.clearInterval(timer); timer = window.setInterval(step, 1000 / rate()); }
  });
  speedText();

  $('#rv-listing').addEventListener('click', (e) => {
    const li = (e.target as HTMLElement).closest('li');
    if (!li) return;
    const pc = Number(li.dataset.pc);
    if (!breaks.delete(pc)) breaks.add(pc);
    drawListing(null);
  });

  $('#rv-bits').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-bit]');
    if (!b) return;
    const old = program[Number($('#rv-bits').dataset.pc) / 4];
    const word = (old.word ^ (1 << Number(b.dataset.bit))) >>> 0;
    const next = disassemble(word, old.pc);
    const note = $('#rv-word-note');
    if (!next) { note.textContent = `${hex(word, 8)} is not an instruction this core knows, so the bit went back.`; note.className = 'bad'; return; }
    // Put it back in the source, on the line it came from
    const lines = src.value.split('\n');
    const same = program.filter((i) => i.line === old.line);
    const label = lines[old.line! - 1].match(/^\s*([\w.]+\s*:\s*)+/)?.[0] ?? '';
    lines[old.line! - 1] = same.map((i, k) => (k ? '' : label) + (i === old ? next.asm : i.asm)).join('\n');
    src.value = lines.join('\n');
    const keep = structuredClone({ state, pipe });
    const at = { ticks: [...ticks], past: [...past] };
    if (!load()) return;
    if (view === 'single') { state = keep.state; ticks = at.ticks; past = at.past; render(); }
    all('[data-prog]').forEach((x) => x.setAttribute('aria-pressed', 'false'));
    note.className = '';
    note.textContent = `Bit ${b.dataset.bit} turned ${old.asm} into ${next.asm}.`;
    $('#rv-bits').querySelector<HTMLButtonElement>(`[data-bit="${b.dataset.bit}"]`)?.focus();
  });

  const edit = (inputs: HTMLInputElement[], put: (i: number, v: number) => void) => inputs.forEach((el, i) => {
    el.addEventListener('change', () => {
      const t = el.value.trim().toLowerCase();
      const v = /^[-+]?(0x[0-9a-f]+|\d+)$/.test(t) ? (t.startsWith('-') ? -Number(t.slice(1)) : Number(t.replace('+', ''))) : NaN;
      if (Number.isFinite(v) && v >= -(2 ** 31) && v < 2 ** 32) put(i, v | 0);
      else say(`"${el.value}" does not fit. Use a 32-bit number such as 42, -7 or 0xff.`, true);
      el.value = show(inputs === regInputs ? cur().regs[i] : cur().mem[i]);
      el.blur();
      if (Number.isFinite(v)) render();
    });
    el.addEventListener('focus', () => el.select());
  });
  edit(regInputs, (i, v) => { if (i) cur().regs[i] = v; });
  edit(memInputs, (i, v) => { cur().mem[i] = v; });

  document.querySelectorAll<HTMLElement>('[data-try]').forEach((b) => b.addEventListener('click', () => {
    const [id, mode, from, to] = b.dataset.try!.split('|');
    if (view !== mode) $(`.rv-view[data-view="${mode}"]`).click();
    open(id);
    if (from) {
      src.value = src.value.replace(from, to.replace('\\n', '\n'));
      all('[data-prog]').forEach((x) => x.setAttribute('aria-pressed', 'false'));
      load();
    }
    const flip = b.dataset.tryStep;
    for (let i = 0; i < Number(flip ?? 0); i++) step();
    root.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));

  const watch = $<HTMLSelectElement>('#rv-watch');
  watch.innerHTML = `<option value="-1">never</option>${ABI.slice(1).map((n, i) => `<option value="${i + 1}">${regName(i + 1)} (${n})</option>`).join('')}`;
  open(new URLSearchParams(location.search).get('example') ?? 'riscv-fibonacci');
}
