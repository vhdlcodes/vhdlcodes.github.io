/** The value knob. Log values turn once per decade, like a slide rule. */
import { formatSI, tidy, type ParamSpec } from './model.js';

const NS = 'http://www.w3.org/2000/svg';
const el = (name: string, attrs: Record<string, string | number>, parent?: Element): SVGElement => {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  parent?.append(e); return e;
};

export function makeKnob(host: HTMLElement, onStart: () => void, onChange: (v: number) => void) {
  const svg = el('svg', { viewBox: '-110 -110 220 220', class: 'knob', role: 'slider', tabindex: 0 }) as SVGSVGElement;
  host.append(svg);
  const face = el('g', {}, svg);
  el('circle', { r: 62, class: 'knob-cap' }, svg);
  const hand = el('g', {}, svg);
  el('path', { d: 'M0 -58 L0 -40', class: 'knob-hand' }, hand);
  const text = el('text', { y: 1, class: 'knob-value' }, svg);
  const unit = el('text', { y: 22, class: 'knob-unit' }, svg);
  let spec: ParamSpec, value = 0, raw = 0;
  const isLog = () => spec.scale === 'log';

  function drawFace(): void {
    face.replaceChildren();
    if (isLog()) for (let t = 10; t < 100; t += t < 20 ? 1 : t < 50 ? 2 : 5) {
      const a = Math.log10(t / 10) * 360, big = t % 10 === 0;
      el('path', { d: `M0 -72 L0 ${big ? -82 : -77}`, class: big ? 'tick big' : 'tick', transform: `rotate(${a})` }, face);
      if (big) { const r = (a * Math.PI) / 180; el('text', { x: Math.sin(r) * 95, y: -Math.cos(r) * 95, class: 'knob-num' }, face).textContent = String(t / 10); }
    } else {
      for (let k = 0; k <= 30; k++) el('path', { d: `M0 -72 L0 ${k % 5 ? -77 : -82}`, class: k % 5 ? 'tick' : 'tick big', transform: `rotate(${-135 + k * 9})` }, face);
      for (const [a, v] of [[-135, spec.min], [135, spec.max]]) { const r = (a * Math.PI) / 180; el('text', { x: Math.sin(r) * 98, y: -Math.cos(r) * 98 + 4, class: 'knob-num' }, face).textContent = String(v); }
    }
  }
  function paint(): void {
    const a = isLog() ? Math.log10(value) * 360 : -135 + (270 * (value - spec.min)) / (spec.max - spec.min);
    hand.setAttribute('transform', `rotate(${a})`);
    const words = formatSI(value, spec.unit).match(/^(\S+?)\s?([^\d\s.-].*)?$/);
    text.textContent = words?.[1] ?? ''; unit.textContent = words?.[2] ?? '';
    svg.setAttribute('aria-valuemin', String(spec.min)); svg.setAttribute('aria-valuemax', String(spec.max));
    svg.setAttribute('aria-valuenow', String(value)); svg.setAttribute('aria-valuetext', formatSI(value, spec.unit)); svg.setAttribute('aria-label', spec.label);
  }
  function move(next: number, fine: boolean): void {
    raw = Math.min(spec.max, Math.max(spec.min, next));
    const v = tidy(spec, isLog() && !fine ? Number(raw.toPrecision(2)) : raw);
    if (v !== value) { value = v; paint(); onChange(v); }
  }
  let last: number | null = null;
  const angle = (e: PointerEvent) => { const b = svg.getBoundingClientRect(); return (Math.atan2(e.clientY - b.top - b.height / 2, e.clientX - b.left - b.width / 2) * 180) / Math.PI; };
  svg.addEventListener('pointerdown', (e) => { svg.setPointerCapture(e.pointerId); last = angle(e); raw = value; onStart(); svg.focus(); e.preventDefault(); });
  svg.addEventListener('pointermove', (e) => {
    if (last === null) return;
    const a = angle(e); let d = a - last; if (d > 180) d -= 360; if (d < -180) d += 360; last = a;
    move(isLog() ? raw * 10 ** (d / 360) : raw + (d / 270) * (spec.max - spec.min), e.shiftKey);
  });
  const stop = () => { last = null; };
  svg.addEventListener('pointerup', stop); svg.addEventListener('pointercancel', stop);
  const nudge = (dir: number, big: boolean) => {
    onStart(); raw = value;
    if (isLog()) { const step = 10 ** (Math.floor(Math.log10(value) + 1e-9) - 1); move(big ? value * 10 ** dir : dir < 0 && value / step <= 10.001 ? value - step / 10 : value + dir * step, true); }
    else move(value + dir * spec.step! * (big ? 10 : 1), true);
  };
  svg.addEventListener('keydown', (e) => {
    const dir = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 1, PageDown: -1 }[e.key];
    if (dir) { nudge(dir, e.key.startsWith('Page')); e.preventDefault(); e.stopPropagation(); }
  });
  svg.addEventListener('wheel', (e) => { nudge(e.deltaY < 0 ? 1 : -1, false); e.preventDefault(); }, { passive: false });
  return {
    show(s: ParamSpec, v: number) { const fresh = s !== spec; spec = s; value = raw = v; if (fresh) drawFace(); paint(); },
    set(v: number) { value = raw = v; paint(); },
    decade(dir: number) { nudge(dir, true); },
  };
}
