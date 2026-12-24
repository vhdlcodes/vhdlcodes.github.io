/** Draws the chip as SVG, exactly as placed and routed. */
import { beside, COLS, PAD_SPOTS, ROWS, segOf, SITES, TRACKS, type Built, type Chip, type Placement, type Routed, type Side, type Spot } from './chip';

const P = 84, B = 44, M = 62, GAP = 5;
export const WIDTH = 2 * M + COLS * P, HEIGHT = 2 * M + ROWS * P;
const off = (t: number) => (t - (TRACKS - 1) / 2) * GAP;
const cx = (x: number) => M + x * P + P / 2;
const at = (p: Spot) => ({
  x: p.x < 0 ? M - 36 : p.x >= COLS ? M + COLS * P + 36 : cx(p.x),
  y: p.y < 0 ? M - 36 : p.y >= ROWS ? M + ROWS * P + 36 : cx(p.y),
});
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

const line = (id: number): string => {
  const s = segOf(id), x = M + s.x * P + off(s.t), y = M + s.y * P + off(s.t);
  return s.v ? `M${x} ${y}V${y + P}` : `M${x} ${y}H${x + P}`;
};
/** From a pin on one side of a block or pad to a track in the channel beside it. */
function stub(p: Spot, side: Side, t: number, out: boolean): { d: string; x: number; y: number } {
  const c = at(p), half = p.x < 0 || p.y < 0 || p.x >= COLS || p.y >= ROWS ? 9 : B / 2, shift = half === 9 ? 0 : out ? 9 : -9;
  const ch = beside(p, side)!;
  if (ch.v) { const x = M + ch.x * P + off(t); return { d: `M${c.x + (side === 'e' ? half : -half)} ${c.y + shift}H${x}`, x, y: c.y + shift }; }
  const y = M + ch.y * P + off(t);
  return { d: `M${c.x + shift} ${c.y + (side === 's' ? half : -half)}V${y}`, x: c.x + shift, y };
}

export class ChipView {
  private svg: SVGSVGElement;
  private built!: Built;
  constructor(svg: SVGSVGElement) {
    this.svg = svg;
    svg.setAttribute('viewBox', `0 0 ${WIDTH} ${HEIGHT}`);
  }

  private spot(i: number, place: Placement): Spot { const n = this.built.map.blocks.length; return i < n ? place.blocks[i] : place.pads[i - n]; }

  /** Where a net leaves its driver. */
  private exit(r: Routed) {
    const from = this.spot(r.from, this.built.place), s = segOf(r.tree.find((x) => x.prev < 0)!.seg);
    const side = (['e', 's', 'n', 'w'] as Side[]).find((k) => { const c = beside(from, k); return c && c.v === s.v && c.x === s.x && c.y === s.y; })!;
    return stub(from, side, s.t, true);
  }

  show(b: Built): void {
    this.built = b;
    const tracks: string[] = [], dots: string[] = [];
    for (let y = 0; y <= ROWS; y++) for (let t = 0; t < TRACKS; t++) tracks.push(`M${M + off(t)} ${M + y * P + off(t)}h${COLS * P}`);
    for (let x = 0; x <= COLS; x++) for (let t = 0; t < TRACKS; t++) { tracks.push(`M${M + x * P + off(t)} ${M + off(t)}v${ROWS * P}`); for (let y = 0; y <= ROWS; y++) dots.push(`M${M + x * P + off(t)} ${M + y * P + off(t)}h0`); }
    const sites = Array.from({ length: SITES }, (_, i) => `<rect class="site" x="${cx(i % COLS) - B / 2}" y="${cx(Math.floor(i / COLS)) - B / 2}" width="${B}" height="${B}" rx="6"/>`).join('')
      + PAD_SPOTS.map((p) => { const c = at(p); return `<rect class="site" x="${c.x - 9}" y="${c.y - 9}" width="18" height="18" rx="4"/>`; }).join('');

    const nets = b.routes.map((r) => {
      const segs = r.tree.map((s) => line(s.seg)), joins: string[] = [];
      for (const s of r.tree) if (s.prev >= 0) {
        const a = segOf(s.seg), q = segOf(s.prev);
        const ends = (g: typeof a) => (g.v ? [[g.x, g.y], [g.x, g.y + 1]] : [[g.x, g.y], [g.x + 1, g.y]]);
        const c = ends(a).find((e) => ends(q).some((f) => f[0] === e[0] && f[1] === e[1]))!;
        joins.push(`M${M + c[0] * P + off(a.t)} ${M + c[1] * P + off(a.t)}h0`);
      }
      const stubs = [this.exit(r), ...r.sinks.map((s) => stub(this.spot(s.to, b.place), s.side, segOf(s.seg).t, false))];
      const d = [...segs, ...stubs.map((s) => s.d)].join('');
      return `<g class="net" data-net="${esc(r.net)}"><path class="hit" d="${d}"/><path class="wire" d="${d}"/><path class="join" d="${joins.join('')}${stubs.map((s) => `M${s.x} ${s.y}h0`).join('')}"/></g>`;
    }).join('');

    const blocks = b.map.blocks.map((k) => {
      const bits = k.table.map((_, i) => `<rect data-bit="${i}" x="${-16 + (i % 4) * 5}" y="${-17 + Math.floor(i / 4) * 5}" width="4" height="4"/>`).join('');
      return `<g class="block" data-block="${k.id}" tabindex="0" role="button" aria-label="Logic block ${esc(k.net)}"><rect class="body" x="${-B / 2}" y="${-B / 2}" width="${B}" height="${B}" rx="6"/><g class="bits">${bits}</g>${k.ff ? '<rect class="ff" x="8" y="-15" width="10" height="16" rx="2"/><path class="tick" d="M8 -5l4 2.5l-4 2.5"/>' : ''}<text y="16" text-anchor="middle"${k.net.length > 8 ? ' textLength="41" lengthAdjust="spacingAndGlyphs"' : ''}>${esc(k.net)}</text></g>`;
    }).join('');
    const pads = b.map.pads.map((p, i) => `<g class="pad ${p.dir}" data-pad="${esc(p.name)}" data-index="${i}"${p.dir === 'in' ? ' tabindex="0" role="button"' : ''}><rect x="-9" y="-9" width="18" height="18" rx="4"/><path d="${p.dir === 'in' ? 'M-3 -4L3 0L-3 4' : 'M-3.5 -3.5h7v7h-7z'}"/><text text-anchor="middle">${esc(p.name)}</text></g>`).join('');
    this.svg.innerHTML = `<path class="tracks" d="${tracks.join('')}"/><path class="points" d="${dots.join('')}"/>${sites}<g class="rats"></g><g class="nets">${nets}</g><g class="blocks">${blocks}</g><g class="pads">${pads}</g>`;
    this.place(b.place, false);
  }

  /** Move everything to where one annealing step had it, with straight lines for the wires to come. */
  place(p: Placement, lines: boolean): void {
    const move = (sel: string, spots: Spot[]) => this.svg.querySelectorAll<SVGGElement>(sel).forEach((g, i) => {
      const c = at(spots[i]);
      g.setAttribute('transform', `translate(${c.x} ${c.y})`);
      if (g.dataset.pad) { const t = g.querySelector('text')!; t.setAttribute('y', spots[i].y >= ROWS ? '22' : '-14'); }
    });
    move('.block', p.blocks); move('.pad', p.pads);
    const n = this.built.map.blocks.length;
    const pos = (i: number) => at(i < n ? p.blocks[i] : p.pads[i - n]);
    this.svg.querySelector('.rats')!.innerHTML = lines ? this.built.routes.map((r) => { const a = pos(r.from); return `<path d="${r.sinks.map((s) => { const c = pos(s.to); return `M${a.x} ${a.y}L${c.x} ${c.y}`; }).join('')}"/>`; }).join('') : '';
  }

  /** Show only the first n routed nets. */
  reveal(n: number): void { this.svg.querySelectorAll('.net').forEach((g, i) => g.classList.toggle('off', i >= n)); }
  /** Fill in tables column by column, the way configuration data arrives. */
  program(columns: number): void { this.svg.querySelectorAll('.block').forEach((g, i) => g.classList.toggle('blank', this.built.place.blocks[i].x >= columns)); }

  values(chip: Chip, live: boolean): void {
    const v = (net: string) => live && !!chip.value.get(net);
    this.svg.querySelectorAll<SVGGElement>('.net').forEach((g) => g.classList.toggle('one', v(g.dataset.net!)));
    this.svg.querySelectorAll<SVGGElement>('.pad').forEach((g) => g.classList.toggle('one', live && !!chip.pad(g.dataset.pad!)));
    this.svg.querySelectorAll<SVGGElement>('.block').forEach((g) => {
      const b = chip.map.blocks[Number(g.dataset.block)], row = live ? chip.row(b) : -1;
      g.classList.toggle('one', v(b.net));
      g.querySelectorAll<SVGRectElement>('.bits rect').forEach((r, i) => { r.setAttribute('class', `${b.table[i] ? 'set' : ''}${i === row ? ' now' : ''}`); });
    });
  }
  select(block: number | null, net: string | null): void {
    this.svg.querySelectorAll<SVGGElement>('.block').forEach((g) => g.classList.toggle('sel', Number(g.dataset.block) === block));
    this.svg.querySelectorAll<SVGGElement>('.net').forEach((g) => g.classList.toggle('sel', g.dataset.net === net));
    this.svg.classList.toggle('focus', net !== null);
  }
  /** Mark the nets on a path, in the parts of their trees the signal really takes. */
  path(steps: { net: string; to: number }[]): void {
    this.svg.querySelectorAll('.slow').forEach((x) => x.remove());
    const d = steps.map(({ net, to }) => {
      const r = this.built.routes.find((x) => x.net === net)!, s = r.sinks.find((x) => x.to === to)!, segs: number[] = [];
      const prev = new Map(r.tree.map((x) => [x.seg, x.prev]));
      for (let x = s.seg; x >= 0; x = prev.get(x)!) segs.unshift(x);
      return this.exit(r).d + segs.map(line).join('') + stub(this.spot(to, this.built.place), s.side, segOf(s.seg).t, false).d;
    }).join('');
    if (d) this.svg.querySelector('.nets')!.insertAdjacentHTML('beforebegin', `<path class="slow" d="${d}"/>`);
  }
}
