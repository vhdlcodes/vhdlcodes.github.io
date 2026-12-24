/** The FPGA bench: code in, a placed and routed chip out, then run it. */
import { build, Chip, SITES, type Built } from './chip';
import { BLANK, DESIGNS, fileName, type Lang } from './designs';
import { LAB_DESIGNS } from './lab-designs';
import { SynthError } from './synth';
import { ChipView } from './view';
import { translateVhdl } from '../lab/vhdl/translate';
import { encodeShare } from '../lab/workspace';

const isVhdl = (text: string) => /^\s*(library|entity|use)\b/im.test(text) && !/^\s*module\b/m.test(text);
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const n = (count: number, what: string) => `${count} ${what}${count === 1 ? '' : what.endsWith('s') || what.endsWith('ch') ? 'es' : 's'}`;

const STORE = 'vhdlcodes.fpga.v1';
function stored(): [string, string][] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(STORE) ?? '[]');
    return Array.isArray(list) ? list.filter((x): x is [string, string] => Array.isArray(x) && x.length === 2 && x.every((y) => typeof y === 'string')) : [];
  } catch { return []; }
}

export function startFpga(root: HTMLElement): void {
  const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
  const code = $<HTMLTextAreaElement>('fp-code');
  const svg = document.getElementById('fp-chip') as unknown as SVGSVGElement;
  const view = new ChipView(svg);
  let built: Built, chip: Chip, design = DESIGNS[0], edited = false;
  let lang: Lang = 'sv';
  /** What you changed in each example, so looking at another one loses nothing. */
  const drafts = new Map<string, string>(stored());
  const store = () => { try { localStorage.setItem(STORE, JSON.stringify([...drafts])); } catch { /* private window: kept until the page closes */ } };
  const key = () => `${design.id}/${lang}`;
  let stage: 'place' | 'route' | 'run' = 'run';
  let block: number | null = null, net: string | null = null;
  let timer: number | undefined, film = 0;
  let trace: { at: number; values: number[] }[] = [];

  /* ---------- build ---------- */
  function compile(): boolean {
    const text = code.value, vhdl = isVhdl(text);
    try {
      let source = text;
      if (vhdl) {
        const t = translateVhdl(text);
        if (!t.ok) throw new SynthError(t.errors[0].message, t.errors[0].line);
        source = t.verilog;
      }
      try { built = build(source); } catch (e) { if (vhdl && e instanceof SynthError) e.line = 0; throw e; }
    } catch (e) {
      root.classList.add('bad');
      $('fp-message').textContent = e instanceof SynthError ? `${e.line ? `Line ${e.line}: ` : ''}${e.message}.` : 'This design could not be built. The lab runs the full language.';
      return false;
    }
    root.classList.remove('bad');
    halt();
    const old = chip?.inputs;
    chip = new Chip(built.map);
    if (old) for (const [k, v] of old) if (chip.inputs.has(k)) chip.inputs.set(k, v);
    chip.reset();
    view.show(built);
    block = null; net = null; trace = [];
    log();
    summary();
    void link();
    return true;
  }
  async function link(): Promise<void> {
    const text = code.value, lab = !edited && LAB_DESIGNS[design.id];
    const file = lab ? { name: `${lab.file}.${lang === 'sv' ? 'sv' : 'vhd'}`, text: lab.text[lang] } : { name: edited ? (isVhdl(text) ? 'design.vhd' : 'design.sv') : fileName(design, lang), text };
    const hash = await encodeShare(lab ? lab.name : design.title, [file]);
    if (text === code.value) $<HTMLAnchorElement>('fp-lab').href = `/lab/#code=${hash}`;
  }
  function open(id: string): void {
    design = DESIGNS.find((d) => d.id === id) ?? DESIGNS[0];
    const draft = drafts.get(key());
    edited = draft !== undefined;
    code.value = draft ?? design.text[lang];
    mark();
    if (!compile()) return;
    for (const k of design.on ?? []) if (chip.inputs.has(k)) chip.inputs.set(k, 1);
    chip.settle(); trace = []; log();
    go('run');
  }
  function mark(): void {
    root.querySelectorAll<HTMLElement>('[data-design]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.design === design.id)));
    root.querySelectorAll<HTMLElement>('[data-lang]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === lang)));
    $('fp-note').textContent = edited ? 'You changed this design. It is built again whenever you stop typing.' : design.note;
    $('fp-fresh').hidden = !edited;
  }
  /** Take the text in the editor as the user's own version of this example. */
  function mine(text: string): void {
    const now: Lang = isVhdl(text) ? 'vhdl' : /^\s*(module|typedef)\b/m.test(text) ? 'sv' : lang;
    code.value = text;
    if (now !== lang) { drafts.delete(key()); lang = now; }
    edited = text !== design.text[lang];
    if (edited) drafts.set(key(), text); else drafts.delete(key());
    store();
    mark();
  }

  /* ---------- stages ---------- */
  function go(to: typeof stage): void {
    film++;
    stage = to;
    root.dataset.stage = to;
    root.querySelectorAll<HTMLElement>('[data-stage-to]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.stageTo === to)));
    view.place(built.place, to === 'place');
    view.reveal(to === 'place' ? 0 : Infinity);
    view.program(to === 'run' ? 99 : 0);
    if (to !== 'run') halt();
    render();
  }
  async function watch(): Promise<void> {
    const mine = (go('place'), film);
    const wait = (ms: number) => new Promise<boolean>((r) => setTimeout(() => r(mine === film), ms));
    const quick = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!quick) for (const f of built.frames) { view.place(f, true); $('fp-say').textContent = `Placing. ${f.wire} steps of wire so far.`; if (!await wait(45)) return; }
    if (!await wait(700)) return;
    go('route');
    const second = film;
    const pause = (ms: number) => new Promise<boolean>((r) => setTimeout(() => r(second === film), ms));
    if (!quick) for (let i = 0; i <= built.routes.length; i++) { view.reveal(i); $('fp-say').textContent = `Routing signal ${Math.min(i + 1, built.routes.length)} of ${built.routes.length}.`; if (!await pause(Math.min(130, 2400 / built.routes.length))) return; }
    render();
    if (!await pause(900)) return;
    if (!quick) for (let c = 0; c <= 10; c++) { view.program(c); $('fp-say').textContent = 'Programming. The table bits are written one column at a time.'; if (!await pause(90)) return; }
    go('run');
  }

  /* ---------- run ---------- */
  function log(): void {
    const values = built.map.net.ports.filter((p) => p.name !== built.map.net.clock).map((p) => p.bits.reduce((x, b, i) => x + (p.dir === 'in' ? chip.inputs.get(b) ?? 0 : chip.pad(b)) * 2 ** i, 0));
    const last = trace[trace.length - 1];
    if (last && last.at === chip.cycles) { if (built.map.net.clock) { last.values = values; return; } if (last.values.join() === values.join()) return; }
    trace.push({ at: chip.cycles, values });
    if (trace.length > 200) trace.shift();
  }
  function tick(): void { if (stage !== 'run') go('run'); chip.clock(); log(); render(); }
  function halt(): void { if (timer !== undefined) window.clearInterval(timer); timer = undefined; $('fp-run').textContent = 'Run'; $('fp-run').setAttribute('aria-pressed', 'false'); }
  const rate = () => Number($<HTMLInputElement>('fp-speed').value);
  function start(): void { timer = window.setInterval(tick, 1000 / rate()); $('fp-run').textContent = 'Pause'; $('fp-run').setAttribute('aria-pressed', 'true'); }

  /* ---------- text and panels ---------- */
  function summary(): void {
    const { map, routes, timing } = built;
    const wires = routes.reduce((s, r) => s + r.tree.length, 0);
    const row = (a: string, b: string) => `<div><dt>${a}</dt> <dd>${b}</dd></div> `;
    const clock = timing.clock;
    $('fp-stats').innerHTML = row('Gates', String(map.gates)) + row('Logic blocks', `${map.blocks.length} of ${SITES}`) + row('Flip-flops', String(map.blocks.filter((b) => b.ff).length))
      + row('Wire segments', String(wires)) + row('Slowest path', `${timing.worst.ns.toFixed(1)} ns`) + (clock ? row('Fastest clock', `${Math.floor(1000 / clock.ns)} MHz`) : '');
    $('fp-message').textContent = `Built. ${n(map.gates, 'gate')} fit into ${n(map.blocks.filter((b) => b.inputs.length || !b.ff).length, 'table')}.`;
    const pin = (p: Built['map']['net']['ports'][0]) => [...p.bits].reverse().map((b) => `<button type="button" data-in="${esc(b)}" aria-pressed="false" data-info="An input pin. Click to change it between 0 and 1 and watch the signal travel through the chip.">${esc(b)}</button>`).join('');
    const ins = map.net.ports.filter((p) => p.dir === 'in' && p.name !== map.net.clock);
    $('fp-inputs').innerHTML = ins.map(pin).join('') || '<p>This design has no inputs besides its clock.</p>';
    for (const id of ['fp-step', 'fp-run']) $<HTMLButtonElement>(id).disabled = !map.net.clock;
  }
  function sentence(): string {
    const { map, routes, timing, frames, place } = built;
    if (stage === 'place') return `Every block starts somewhere at random and moves until its wires are short: from ${frames[0].wire} steps of wire down to ${place.wire}.`;
    if (stage === 'route') {
      const segs = routes.reduce((s, r) => s + r.tree.length, 0), sw = routes.reduce((s, r) => s + r.tree.length + r.sinks.length, 0);
      return `${n(routes.length, 'signal')} on ${n(segs, 'wire segment')}, joined by ${n(sw, 'switch')}. No two signals share a segment.`;
    }
    if (net !== null) {
      const r = routes.find((x) => x.net === net)!, far = r.sinks.reduce((a, b) => (b.length > a.length ? b : a));
      return `${net} is ${chip.value.get(net) ?? 0}. It goes to ${n(r.sinks.length, 'place')} over ${n(r.tree.length, 'wire segment')}; the farthest is ${n(far.length, 'segment')} away.`;
    }
    if ($<HTMLInputElement>('fp-slow').checked) {
      const p = timing.worst, tables = p.steps.filter((s) => s.to < map.blocks.length).length;
      return `The slowest path runs from ${p.from} to ${p.to}, through ${n(tables, 'table')} in ${p.ns.toFixed(1)} ns.${timing.clock ? ` Between flip-flops the worst is ${timing.clock.ns.toFixed(1)} ns, which sets the fastest clock.` : ''}`;
    }
    return map.net.clock ? 'Lit wires carry a 1. Step the clock, click a pin to change an input, or click a block to open its table.' : 'Lit wires carry a 1. There is no clock here: click the input pins and the answer follows.';
  }
  function detail(): void {
    const box = $('fp-detail');
    if (block === null) { box.innerHTML = '<p>Click a logic block on the chip to see the table inside it, and to change it.</p>'; return; }
    const b = chip.map.blocks[block], k = b.inputs.length, now = chip.row(b), dirty = b.table.some((v, i) => v !== originals[block!][i]);
    const rows = Array.from({ length: 2 ** k }, (_, i) => `<tr class="${i === now ? 'now' : ''}">${b.inputs.map((_, j) => `<td>${(i >> (k - 1 - j)) & 1}</td>`).join('')}<td><button type="button" data-row="${i}" class="${b.table[i] ? 'one' : ''}" data-info="One stored bit of the table. Click to flip it: the chip then does something else, without a single wire moving.">${b.table[i]}</button></td></tr>`);
    // Show the first input as the leftmost column, the way truth tables are read
    const order = b.inputs.map((_, j) => k - 1 - j);
    box.innerHTML = `<div class="fpx-block"><div><h3>${esc(b.net)}</h3>
      <p>${k ? `The table has ${2 ** k} bits in use, one for each combination of its ${n(k, 'input')}. Right now it reads <b>${b.table[now]}</b>.` : `The table always gives ${b.table[0]}.`}</p>
      <p>${b.ff ? `A flip-flop keeps the answer until the next clock edge. It holds <b>${chip.state.get(b.net)}</b>.` : 'The answer goes straight out. The flip-flop in this block is not used.'}</p>
      <p>Click a bit in the last column to change the logic.</p>${dirty ? '<button type="button" id="fp-undo" data-info="Puts the table back to what your code asked for.">Undo changes</button>' : ''}</div>
      <table><thead><tr>${order.map((j) => `<th>${esc(b.inputs[j])}</th>`).join('')}<th>${b.ff ? 'next' : 'out'}</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
  }
  let originals: number[][] = [];
  function history(): void {
    const ports = built.map.net.ports.filter((p) => p.name !== built.map.net.clock), clocked = !!built.map.net.clock, box = $('fp-trace');
    box.innerHTML = `<table><tr><th>${clocked ? 'clock' : 'step'}</th>${trace.map((t, i) => `<td>${clocked ? t.at : i}</td>`).join('')}</tr>${ports.map((p, k) => `<tr class="${p.dir}"><th>${esc(p.name)}</th>${trace.map((t, i) => `<td class="${i && trace[i - 1].values[k] !== t.values[k] ? 'new' : ''}${p.bits.length === 1 ? ` b${t.values[k]}` : ''}">${t.values[k]}</td>`).join('')}</tr>`).join('')}</table>`;
    box.scrollLeft = box.scrollWidth;
  }
  function render(): void {
    const live = stage === 'run';
    view.values(chip, live);
    view.select(block, live ? net : null);
    view.path(live && $<HTMLInputElement>('fp-slow').checked ? built.timing.worst.steps : []);
    $('fp-say').textContent = sentence();
    root.querySelectorAll<HTMLElement>('[data-in]').forEach((b) => { const v = chip.inputs.get(b.dataset.in!) ?? 0; b.setAttribute('aria-pressed', String(!!v)); });
    detail(); history();
  }

  /* ---------- controls ---------- */
  const toggle = (name: string) => { if (!chip.inputs.has(name)) return; chip.inputs.set(name, 1 - chip.inputs.get(name)!); chip.settle(); log(); if (stage !== 'run') go('run'); else render(); };
  svg.addEventListener('click', (e) => {
    const t = e.target as Element, pad = t.closest<SVGGElement>('.pad'), b = t.closest<SVGGElement>('.block'), w = t.closest<SVGGElement>('.net');
    if (pad?.classList.contains('in')) { toggle(pad.dataset.pad!); return; }
    block = b ? Number(b.dataset.block) : block;
    net = w ? w.dataset.net! : null;
    if (stage !== 'run' && (b || w)) go('run'); else render();
  });
  svg.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { const g = (e.target as Element).closest('.pad,.block'); if (g) { e.preventDefault(); g.dispatchEvent(new MouseEvent('click', { bubbles: true })); } } });
  $('fp-inputs').addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-in]'); if (b) toggle(b.dataset.in!); });
  $('fp-detail').addEventListener('click', (e) => {
    const t = e.target as HTMLElement, bit = t.closest<HTMLElement>('[data-row]');
    const b = block === null ? null : chip.map.blocks[block];
    if (!b) return;
    if (bit) { const k = 2 ** b.inputs.length, r = Number(bit.dataset.row); for (let i = 0; i < 16; i++) if (i % k === r) b.table[i] ^= 1; } // unused inputs do not matter, so every copy flips
    else if (t.closest('#fp-undo')) b.table.splice(0, 16, ...originals[block!]);
    else return;
    chip.settle(); log(); render();
    if (bit) $('fp-detail').querySelector<HTMLElement>(`[data-row="${bit.dataset.row}"]`)?.focus();
  });
  $('fp-step').addEventListener('click', () => { halt(); tick(); });
  $('fp-run').addEventListener('click', () => { if (timer !== undefined) halt(); else { if (stage !== 'run') go('run'); start(); } });
  $('fp-reset').addEventListener('click', () => { halt(); chip.reset(); trace = []; log(); render(); });
  $('fp-speed').addEventListener('input', () => { if (timer !== undefined) { window.clearInterval(timer); start(); } });
  $('fp-slow').addEventListener('change', () => { net = null; if (stage !== 'run') go('run'); else render(); });
  $('fp-watch').addEventListener('click', () => { void watch(); });
  root.querySelectorAll<HTMLElement>('[data-stage-to]').forEach((b) => b.addEventListener('click', () => go(b.dataset.stageTo as typeof stage)));
  root.querySelectorAll<HTMLElement>('[data-design]').forEach((b) => b.addEventListener('click', () => { keep(); open(b.dataset.design!); }));
  root.querySelectorAll<HTMLElement>('[data-lang]').forEach((b) => b.addEventListener('click', () => { keep(); lang = b.dataset.lang as Lang; open(design.id); }));
  $('fp-fresh').addEventListener('click', () => { window.clearTimeout(typing); drafts.delete(key()); store(); open(design.id); });
  /** Typing is picked up after a pause; do not lose it when something else is opened first. */
  function keep(): void { window.clearTimeout(typing); if (code.value !== (drafts.get(key()) ?? design.text[lang])) mine(code.value); }
  let typing: number | undefined;
  code.addEventListener('input', () => { window.clearTimeout(typing); typing = window.setTimeout(() => { const at = code.selectionStart, to = code.selectionEnd; if (code.value !== (drafts.get(key()) ?? design.text[lang])) { mine(code.value); code.setSelectionRange(at, to); } if (compile()) go('run'); }, 450); });
  document.querySelectorAll<HTMLElement>('[data-fp-try]').forEach((b) => b.addEventListener('click', () => {
    const what = b.dataset.fpTry!;
    keep();
    drafts.delete(`${what === 'full' ? 'fpga-multiply' : 'fpga-counter'}/${lang}`);
    open(what === 'full' ? 'fpga-multiply' : 'fpga-counter');
    if (what === 'wide') { mine(code.value.replaceAll('[3:0]', '[7:0]').replaceAll('3 downto 0', '7 downto 0')); compile(); chip.inputs.set('SW', 1); $<HTMLInputElement>('fp-slow').checked = true; go('run'); }
    if (what === 'own') { mine(BLANK[lang]); compile(); go('run'); code.focus({ preventScroll: true }); }
    root.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (what === 'full') void watch();
  }));

  // Remember what the code asked for, so an edited table can go back
  const show = view.show.bind(view);
  view.show = (b: Built) => { originals = b.map.blocks.map((x) => [...x.table]); show(b); };
  const asked = new URLSearchParams(location.search);
  if (asked.get('lang') === 'vhdl') lang = 'vhdl';
  open(asked.get('example') ?? 'fpga-counter');
}
