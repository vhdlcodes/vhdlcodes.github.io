/** Draws a protocol's waveform and redraws it as the inputs change. */
import { PROTOCOLS, type Protocol } from '../data/protocols';
import type { Lane, Level, Mark, Wave } from './encode';

const SANS = '"IBM Plex Sans Variable","IBM Plex Sans",system-ui,sans-serif', MONO = '"IBM Plex Mono",ui-monospace,monospace';
const TONE: Record<NonNullable<Mark['tone']>, [string, string]> = { data: ['rgba(45,224,196,.16)', '#7eeeda'], check: ['rgba(255,194,77,.16)', '#ffd78c'], extra: ['rgba(99,183,255,.15)', '#a9d6ff'] };
const GUTTER = 84, TOP = 78, LANE = 58, AMP = 30, FOOT = 34;
const time = (t: number, span: number) => span > 2000 ? `${(t / 1000).toFixed(2)} ms` : span > 60 ? `${t.toFixed(1)} µs` : `${t.toFixed(2)} µs`;

export function mountProtocols(): void { document.querySelectorAll<HTMLElement>('.pb').forEach(mount); }

function mount(root: HTMLElement): void {
  const q = <T extends Element>(s: string) => root.querySelector<T>(s)!;
  const canvas = q<HTMLCanvasElement>('canvas'), c = canvas.getContext('2d')!, scroll = q<HTMLElement>('.pb-scroll'), long = q<HTMLElement>('.pb-long'), out = q<HTMLElement>('.pb-out'), fields = q<HTMLElement>('.pb-fields'), zoom = q<HTMLInputElement>('.pb-zoom input'), kind = root.querySelector<HTMLSelectElement>('#proto-kind');
  let p: Protocol = PROTOCOLS.find((x) => x.id === root.dataset.protocol)!, wave: Wave | null = null, scale = 1, hover: number | null = null;

  function build(): void {
    fields.replaceChildren(...p.fields.map((f) => {
      const label = document.createElement('label'); label.append(f.label);
      const el = document.createElement(f.kind === 'select' ? 'select' : 'input');
      if (el instanceof HTMLSelectElement) for (const [value, text] of f.options!) el.add(new Option(text, value));
      else { el.type = 'text'; el.spellcheck = false; el.autocomplete = 'off'; el.size = f.kind === 'bytes' ? Math.max(8, f.max! * 3) : Math.max(5, f.digits! + 1); }
      el.value = f.value; el.dataset.key = f.key; el.dataset.info = f.info; label.append(el); return label;
    }));
    zoom.value = '50'; update(true);
  }
  function update(home = false): void {
    const values = Object.fromEntries([...fields.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-key]')].map((e) => [e.dataset.key!, e.value]));
    const made = p.draw(values), bad = typeof made === 'string';
    root.classList.toggle('bad', bad); out.textContent = bad ? made : made.summary;
    if (!bad) wave = made; // a half-typed value keeps the last good picture
    layout(); if (home) scroll.scrollLeft = 0;
  }
  function layout(keep = false): void {
    if (!wave) return;
    const room = scroll.clientWidth - GUTTER - 20; if (room <= 0) return;
    const centre = keep ? (scroll.scrollLeft + room / 2) / scale : 0;
    // Middle of the slider: every bit wide enough to read. Left end: the whole message.
    const bit = Math.min(...wave.marks.filter((m) => m.row).map((m) => m.to - m.from)), fit = room / wave.length, readable = Math.max(fit, 26 / bit), z = zoom.valueAsNumber / 50;
    scale = z <= 1 ? fit * (readable / fit) ** z : readable * 6 ** (z - 1);
    long.style.width = `${GUTTER + 20 + wave.length * scale}px`; canvas.style.width = `${scroll.clientWidth}px`; canvas.style.height = `${TOP + wave.lanes.length * LANE + FOOT}px`;
    if (keep) scroll.scrollLeft = centre * scale - room / 2;
    draw();
  }
  const value = (l: Lane, t: number): Level => { let v = l.edges[0][1]; for (const [x, y] of l.edges) { if (x > t) break; v = y; } return v; };
  function draw(): void {
    if (!wave) return;
    const w = scroll.clientWidth, h = TOP + wave.lanes.length * LANE + FOOT, dpr = Math.min(3, devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.fillStyle = '#0e1215'; c.fillRect(0, 0, w, h);
    const off = scroll.scrollLeft, X = (t: number) => GUTTER + t * scale - off, end = h - FOOT;
    c.save(); c.beginPath(); c.rect(GUTTER - 6, 0, w, h); c.clip(); c.textAlign = 'center'; c.textBaseline = 'middle';
    for (const m of wave.marks) {
      const a = X(m.from), b = X(m.to); if (b < GUTTER - 6 || a > w) continue;
      if (m.row === 0) {
        const [fill, ink] = m.tone ? TONE[m.tone] : ['rgba(163,176,182,.1)', '#a3b0b6'];
        c.fillStyle = fill; c.beginPath(); c.roundRect(a + 1, 14, Math.max(1, b - a - 2), 26, 5); c.fill();
        const l = Math.max(a, GUTTER - 6), r = Math.min(b, w); c.font = `500 13.5px ${SANS}`; c.fillStyle = ink; // the name stays in view while its field does
        if (m.text && c.measureText(m.text).width + 10 < r - l) c.fillText(m.text, (l + r) / 2, 27.5);
      } else {
        c.strokeStyle = '#1b2327'; c.lineWidth = 1; c.beginPath(); c.moveTo(Math.round(a) + 0.5, 46); c.lineTo(Math.round(a) + 0.5, end); c.moveTo(Math.round(b) + 0.5, 46); c.lineTo(Math.round(b) + 0.5, end); c.stroke();
        if (m.text === 'stuff') { c.fillStyle = TONE.check[0]; c.fillRect(a + 1, 47, b - a - 1, end - 47); }
        const digit = m.text.length === 1; c.font = digit ? `500 14px ${MONO}` : `12.5px ${SANS}`; c.fillStyle = digit ? '#cfd8db' : m.text === 'stuff' ? '#ffd78c' : '#84929a';
        if (c.measureText(m.text).width + 3 < b - a) c.fillText(m.text, (a + b) / 2, 56);
      }
    }
    wave.lanes.forEach((l, i) => {
      const y = (v: Level) => TOP + i * LANE + (v ? 4 : 4 + AMP), clock = /CLK|SCK|SCL|TCK/.test(l.name);
      c.strokeStyle = clock ? '#84929a' : '#2de0c4'; c.lineWidth = 2; c.lineJoin = 'round'; c.beginPath(); c.moveTo(X(0), y(l.edges[0][1]));
      l.edges.forEach(([t, v], k) => { if (k) { c.lineTo(X(t), y(l.edges[k - 1][1])); c.lineTo(X(t), y(v)); } }); c.lineTo(X(wave!.length), y(l.edges.at(-1)![1])); c.stroke();
    });
    if (hover !== null && hover >= 0 && hover <= wave.length) {
      const x = X(hover), text = time(hover, wave.length); c.strokeStyle = '#ffc24d'; c.lineWidth = 1; c.beginPath(); c.moveTo(x, 46); c.lineTo(x, end); c.stroke();
      c.font = `500 13px ${SANS}`; c.fillStyle = '#ffc24d'; const half = c.measureText(text).width / 2 + 4; c.fillText(text, Math.min(w - half, Math.max(GUTTER + half, x)), end + 16);
    } else { c.font = `13px ${SANS}`; c.fillStyle = '#84929a'; c.textAlign = 'right'; c.fillText(`${time(wave.length, wave.length)} in all`, w - 16, end + 16); }
    c.restore(); c.textAlign = 'left'; c.textBaseline = 'middle';
    wave.lanes.forEach((l, i) => { const y = TOP + i * LANE + 4 + AMP / 2; c.font = `500 14px ${SANS}`; c.fillStyle = '#cfd8db'; c.fillText(l.name, 18, y); if (hover !== null && hover >= 0 && hover <= wave!.length) { c.font = `500 14px ${MONO}`; c.fillStyle = '#ffc24d'; c.fillText(String(value(l, hover)), 66, y); } });
  }
  fields.addEventListener('input', () => update()); zoom.addEventListener('input', () => layout(true)); scroll.addEventListener('scroll', draw, { passive: true });
  scroll.addEventListener('pointermove', (e) => { hover = (e.clientX - scroll.getBoundingClientRect().left - GUTTER + scroll.scrollLeft) / scale; draw(); });
  scroll.addEventListener('pointerleave', () => { hover = null; draw(); });
  kind?.addEventListener('input', () => { p = PROTOCOLS.find((x) => x.id === kind.value)!; build(); });
  new ResizeObserver(() => layout(true)).observe(scroll); void document.fonts?.ready.then(draw);
  build();
}
