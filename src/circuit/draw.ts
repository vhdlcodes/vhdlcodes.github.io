/** Symbols and colours of the circuit grid. Units are grid squares. */
import type { Kind, Params } from './engine.js';
import { LEDS, specOf, type Pt } from './model.js';

export const INK = {
  bg: '#0a0d0f', dot: '#1b2226', dotBig: '#2a343a',
  body: '#c3cdd1', dim: '#7f8d94', name: '#93a2a9', zero: '#5d6b72',
  pos: [45, 224, 196], neg: [160, 130, 255], zeroRgb: [93, 107, 114],
  current: '#ffc24d', select: '#ffffff', fill: '#12181b', warn: '#ff7a5c',
} as const;
export const TRACE = ['#2de0c4', '#ffc24d', '#a082ff', '#ff7d9c'];
export const SANS = '"IBM Plex Sans Variable", "IBM Plex Sans", system-ui, sans-serif';

/** Grey at 0 V, teal as it rises, violet as it falls below. */
export function voltageCss(v: number, vmax: number, alpha = 1): string {
  const t = Math.min(1, Math.abs(v) / Math.max(vmax, 1e-9)) ** 0.7;
  const to = v >= 0 ? INK.pos : INK.neg;
  const [r, g, b] = INK.zeroRgb.map((z, i) => Math.round(z + (to[i] - z) * t));
  return `rgba(${r},${g},${b},${alpha})`;
}

export interface Live {
  /** Colour of the wire at each pin. */
  pin: (k: number) => string;
  /** 0..1: charge, field, light, by part. */
  level: number;
  /** Sign of the capacitor voltage. */
  sign: number;
  q: number;
}
const STILL: Live = { pin: () => INK.body, level: 0, sign: 1, q: 0 };

type Ctx = CanvasRenderingContext2D;

/** Draw a part at the origin, one unit per grid square, unrotated. */
export function drawSymbol(c: Ctx, kind: Kind, params: Params, live: Live = STILL, body: string = INK.body): void {
  const W = 0.1;
  c.lineWidth = W; c.lineCap = 'round'; c.lineJoin = 'round';
  const line = (...p: number[]) => { c.beginPath(); c.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) c.lineTo(p[i], p[i + 1]); c.stroke(); };
  const lead = (k: number, ...p: number[]) => { c.strokeStyle = live.pin(k); line(...p); c.strokeStyle = body; };
  const poly = (fill: string | null, ...p: number[]) => { c.beginPath(); c.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) c.lineTo(p[i], p[i + 1]); c.closePath(); if (fill) { c.fillStyle = fill; c.fill(); } c.stroke(); };
  const circle = (x: number, y: number, r: number, fill: string | null = INK.fill) => { c.beginPath(); c.arc(x, y, r, 0, 7); if (fill) { c.fillStyle = fill; c.fill(); } c.stroke(); };
  const glow = (x: number, y: number, r: number, css: string, a: number) => {
    if (a < 0.01) return;
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, css + hex(a)); g.addColorStop(0.35, css + hex(a * 0.38)); g.addColorStop(1, css + '00');
    c.save(); c.globalCompositeOperation = 'lighter'; c.fillStyle = g; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); c.restore();
  };
  c.strokeStyle = body;
  switch (kind) {
    case 'ground':
      lead(0, 0, 0, 0, 0.7); line(-0.7, 0.7, 0.7, 0.7); line(-0.42, 1.02, 0.42, 1.02); line(-0.14, 1.34, 0.14, 1.34); break;
    case 'vdc':
      lead(0, 0, -2, 0, -0.45); lead(1, 0, 2, 0, 0.45);
      line(-0.8, -0.45, 0.8, -0.45); c.lineWidth = 0.17; line(-0.4, -0.15, 0.4, -0.15); c.lineWidth = W;
      line(-0.8, 0.15, 0.8, 0.15); c.lineWidth = 0.17; line(-0.4, 0.45, 0.4, 0.45); c.lineWidth = W;
      line(0.62, -1.02, 1.02, -1.02); line(0.82, -1.22, 0.82, -0.82); break;
    case 'vsin': case 'vsquare': case 'idc':
      lead(0, 0, -2, 0, -0.9); lead(1, 0, 2, 0, 0.9); circle(0, 0, 0.9);
      if (kind === 'vsin') { c.beginPath(); for (let x = -0.5; x <= 0.501; x += 0.05) c.lineTo(x, -0.32 * Math.sin(x * 2 * Math.PI)); c.stroke(); }
      else if (kind === 'vsquare') line(-0.5, 0.28, -0.5, -0.28, 0, -0.28, 0, 0.28, 0.5, 0.28, 0.5, -0.28);
      else { line(0, 0.5, 0, -0.45); line(-0.25, -0.18, 0, -0.48, 0.25, -0.18); }
      break;
    case 'toggle': {
      lead(0, 0.85, 0, 2, 0); const on = params.on > 0;
      c.beginPath(); c.roundRect(-0.85, -0.85, 1.7, 1.7, 0.34); c.fillStyle = on ? 'rgba(45,224,196,.2)' : INK.fill; c.fill(); if (on) c.strokeStyle = '#2de0c4'; c.stroke();
      if (on) line(-0.18, -0.3, 0.04, -0.46, 0.04, 0.44); else { c.beginPath(); c.ellipse(0, 0, 0.27, 0.45, 0, 0, 7); c.stroke(); }
      break;
    }
    case 'resistor': case 'pot':
      lead(0, -2, 0, -1, 0); lead(kind === 'pot' ? 2 : 1, 1, 0, 2, 0);
      line(-1, 0, -0.83, -0.38, -0.5, 0.38, -0.17, -0.38, 0.17, 0.38, 0.5, -0.38, 0.83, 0.38, 1, 0);
      if (kind === 'pot') { const x = -0.8 + 1.6 * (params.pos / 100); lead(1, 0, 2, 0, 1.25, x, 1.25, x, 0.55); c.strokeStyle = live.pin(1); line(x - 0.2, 0.8, x, 0.52, x + 0.2, 0.8); }
      break;
    case 'capacitor': {
      lead(0, -2, 0, -0.24, 0); lead(1, 0.24, 0, 2, 0);
      c.lineWidth = 0.13; line(-0.24, -0.8, -0.24, 0.8); line(0.24, -0.8, 0.24, 0.8); c.lineWidth = W;
      // Charge fills up each plate from its middle.
      const h = 0.72 * live.level;
      if (h > 0.02) for (const s of [-1, 1]) {
        c.strokeStyle = -s * live.sign > 0 ? '#2de0c4' : '#a082ff'; c.lineWidth = 0.26;
        line(s * 0.42, -h, s * 0.42, h);
      }
      break;
    }
    case 'inductor':
      lead(0, -2, 0, -1.2, 0); lead(1, 1.2, 0, 2, 0);
      if (live.level > 0.02) { c.save(); c.strokeStyle = `rgba(255,194,77,${0.55 * live.level})`; c.lineWidth = 0.06; for (const r of [0.55, 0.85]) { c.beginPath(); c.ellipse(0, -0.1, 1.35 + r * 0.35, r, 0, 0, 7); c.stroke(); } c.restore(); }
      c.beginPath(); for (let k = 0; k < 4; k++) c.arc(-0.9 + k * 0.6, 0, 0.3, Math.PI, 0); c.stroke(); break;
    case 'transformer':
      [[-2, 0], [2, 2]].forEach(([x, k]) => {
        const s = Math.sign(x);
        lead(k, x, -2, s * 0.75, -2, s * 0.75, -1.2); lead(k + 1, x, 2, s * 0.75, 2, s * 0.75, 1.2);
        c.beginPath(); for (let j = 0; j < 4; j++) c.arc(s * 0.75, -0.9 + j * 0.6, 0.3, -Math.PI / 2, Math.PI / 2, s > 0); c.stroke();
        c.beginPath(); c.arc(s * 1.12, -1.35, 0.09, 0, 7); c.fillStyle = body; c.fill();
      });
      line(-0.14, -1.25, -0.14, 1.25); line(0.14, -1.25, 0.14, 1.25); break;
    case 'lamp':
      lead(0, -2, 0, -0.8, 0); lead(1, 0.8, 0, 2, 0); glow(0, 0, 3.6, '#ffc870', live.level);
      circle(0, 0, 0.8, live.level > 0.02 ? `rgba(255,205,120,${0.15 + 0.75 * live.level})` : INK.fill);
      line(-0.56, -0.56, 0.56, 0.56); line(-0.56, 0.56, 0.56, -0.56); break;
    case 'switch': case 'button': {
      const on = params.on > 0;
      lead(0, -2, 0, -0.85, 0); lead(1, 0.85, 0, 2, 0);
      if (kind === 'switch') { c.lineWidth = 0.13; if (on) line(-0.85, 0, 0.85, 0); else line(-0.85, 0, 0.68, -0.72); }
      else { const y = on ? -0.14 : -0.5; c.lineWidth = 0.13; line(-0.95, y, 0.95, y); c.lineWidth = W; line(0, y, 0, y - 0.42); line(-0.3, y - 0.42, 0.3, y - 0.42); }
      c.lineWidth = W; circle(-0.85, 0, 0.13, INK.bg); circle(0.85, 0, 0.13, INK.bg); break;
    }
    case 'spdt': {
      const on = params.on > 0;
      lead(0, -2, 0, -0.85, 0); lead(1, 0.85, -1, 2, -1); lead(2, 0.85, 1, 2, 1);
      c.lineWidth = 0.13; line(-0.85, 0, 0.75, on ? 0.92 : -0.92); c.lineWidth = W;
      circle(-0.85, 0, 0.13, INK.bg); circle(0.85, -1, 0.13, INK.bg); circle(0.85, 1, 0.13, INK.bg); break;
    }
    case 'diode': case 'led': case 'zener': {
      const led = LEDS[params.color ?? 0];
      lead(0, -2, 0, -0.5, 0); lead(1, 0.5, 0, 2, 0);
      if (kind === 'led') glow(0, 0, 3.3, led.css, live.level);
      poly(kind === 'led' ? led.css + hex(0.14 + 0.86 * live.level) : INK.fill, -0.5, -0.55, 0.5, 0, -0.5, 0.55);
      if (kind === 'zener') line(0.25, -0.72, 0.5, -0.55, 0.5, 0.55, 0.75, 0.72); else line(0.5, -0.55, 0.5, 0.55);
      if (kind === 'led') { c.strokeStyle = live.level > 0.05 ? led.css : body; c.lineWidth = 0.08; for (const x of [0.05, 0.45]) { line(x, -0.62, x + 0.34, -1.02); line(x + 0.12, -1.02, x + 0.34, -1.02, x + 0.34, -0.8); } }
      break;
    }
    case 'npn': case 'pnp': {
      const s = kind === 'npn' ? 1 : -1; // pnp: emitter on top
      c.save(); c.globalAlpha *= 0.55; circle(0.3, 0, 1.12); c.restore(); c.strokeStyle = body;
      lead(1, -2, 0, -0.3, 0); c.lineWidth = 0.17; line(-0.3, -0.68, -0.3, 0.68); c.lineWidth = W;
      lead(0, 1, -2 * s, 1, -0.85 * s, -0.3, -0.3 * s); lead(2, 1, 2 * s, 1, 0.85 * s, -0.3, 0.3 * s);
      c.strokeStyle = live.pin(2); const a = Math.atan2(0.55 * s, 1.3);
      const [tx, ty] = s > 0 ? [0.72, 0.73] : [0.05, -0.45]; arrow(c, tx, ty, s > 0 ? a : a + Math.PI, live.pin(2)); break;
    }
    case 'nmos': case 'pmos': {
      const s = kind === 'nmos' ? 1 : -1;
      c.save(); c.globalAlpha *= 0.55; circle(0.3, 0, 1.12); c.restore(); c.strokeStyle = body;
      lead(1, -2, 0, -0.42, 0); line(-0.42, -0.62, -0.42, 0.62); c.lineWidth = 0.15;
      line(-0.14, -0.8, -0.14, -0.38); line(-0.14, -0.2, -0.14, 0.2); line(-0.14, 0.38, -0.14, 0.8); c.lineWidth = W;
      lead(0, 1, -2 * s, 1, -0.6 * s, -0.14, -0.6 * s); lead(2, 1, 2 * s, 1, 0.6 * s, -0.14, 0.6 * s);
      c.strokeStyle = live.pin(2); line(1, 0.6 * s, 1, 0, -0.1, 0); arrow(c, s > 0 ? 0.05 : 0.7, 0, s > 0 ? Math.PI : 0, live.pin(2)); break;
    }
    case 'opamp':
      lead(0, -3, 1, -2, 1); lead(1, -3, -1, -2, -1); lead(2, 2, 0, 3, 0);
      poly(INK.fill, -2, -2, 2, 0, -2, 2); line(-1.72, -1, -1.28, -1); line(-1.72, 1, -1.28, 1); line(-1.5, 0.78, -1.5, 1.22); break;
    case 'timer555': case 'dff': {
      const { pins, box: [x0, y0, x1, y1] } = specOf(kind);
      pins.forEach(([x, y], k) => { if (x < x0) lead(k, x, y, x0, y); else if (x > x1) lead(k, x, y, x1, y); else lead(k, x, y, x, y < y0 ? y0 : y1); });
      c.beginPath(); c.roundRect(x0, y0, x1 - x0, y1 - y0, 0.18); c.fillStyle = INK.fill; c.fill(); c.stroke();
      if (kind === 'dff') line(-2, 0.7, -1.55, 1, -2, 1.3);
      break;
    }
    default: gate(c, kind, lead, body);
  }
}

function gate(c: Ctx, kind: Kind, lead: (k: number, ...p: number[]) => void, body: string): void {
  const inverted = kind === 'nand' || kind === 'nor' || kind === 'not';
  const out = kind === 'not' ? 1 : 2;
  c.beginPath();
  let tip = 1.5, back = -1.5;
  if (kind === 'and' || kind === 'nand') { c.moveTo(0.1, -1.4); c.lineTo(-1.5, -1.4); c.lineTo(-1.5, 1.4); c.lineTo(0.1, 1.4); c.arc(0.1, 0, 1.4, Math.PI / 2, -Math.PI / 2, true); }
  else if (kind === 'not') { c.moveTo(-1.3, -1.1); c.lineTo(1, 0); c.lineTo(-1.3, 1.1); tip = 1; back = -1.3; }
  else { c.moveTo(-1.6, -1.4); c.quadraticCurveTo(0.6, -1.4, 1.5, 0); c.quadraticCurveTo(0.6, 1.4, -1.6, 1.4); c.quadraticCurveTo(-0.8, 0, -1.6, -1.4); back = -1.32; }
  c.closePath(); c.fillStyle = INK.fill; c.fill(); c.strokeStyle = body; c.stroke();
  if (kind === 'xor') { c.beginPath(); c.moveTo(-1.95, -1.4); c.quadraticCurveTo(-1.15, 0, -1.95, 1.4); c.stroke(); back = -1.62; }
  if (inverted) { c.beginPath(); c.arc(tip + 0.2, 0, 0.2, 0, 7); c.fillStyle = INK.fill; c.fill(); c.stroke(); tip += 0.4; }
  if (kind === 'not') lead(0, -3, 0, back, 0);
  else { lead(0, -3, -1, back, -1); lead(1, -3, 1, back, 1); }
  lead(out, tip, 0, 3, 0);
}
function arrow(c: Ctx, x: number, y: number, a: number, css: string): void {
  c.save(); c.translate(x, y); c.rotate(a); c.beginPath(); c.moveTo(0.22, 0); c.lineTo(-0.2, 0.2); c.lineTo(-0.2, -0.2); c.closePath(); c.fillStyle = css; c.fill(); c.restore();
}
const hex = (a: number) => Math.round(Math.min(1, Math.max(0, a)) * 255).toString(16).padStart(2, '0');

/** Text drawn inside chips: position in part units, and the words. */
export function innerText(kind: Kind): { at: Pt; text: string; side: 'left' | 'right' | 'center' }[] {
  const spec = specOf(kind);
  if (kind === 'timer555') return [{ at: [0.3, -1.05], text: '555', side: 'center' }, ...spec.pins.map(([x, y], k) => ({ at: (x < 0 ? [-1.8, y] : x > 0 ? [1.8, y] : [0, y < 0 ? -2.55 : 2.55]) as Pt, text: spec.pinNames![k], side: (x < 0 ? 'left' : x > 0 ? 'right' : 'center') as 'left' | 'right' | 'center' }))];
  if (kind === 'dff') return spec.pins.map(([x, y], k) => ({ at: [x < 0 ? (k === 1 ? -1.4 : -1.8) : 1.8, y] as Pt, text: spec.pinNames![k], side: x < 0 ? 'left' as const : 'right' as const }));
  return [];
}

/** Where current dots travel inside a part: pin-to-pin or pin-to-middle. */
export function dotPaths(kind: Kind): { pin: number; path: number[] }[] {
  switch (kind) {
    case 'resistor': case 'capacitor': case 'inductor': case 'lamp': case 'switch': case 'button': case 'diode': case 'led': case 'zener':
      return [{ pin: 0, path: [-2, 0, 2, 0] }];
    case 'vdc': case 'vsin': case 'vsquare': case 'idc': return [{ pin: 0, path: [0, -2, 0, 2] }];
    case 'ground': return [];
    case 'toggle': return [{ pin: 0, path: [2, 0, 1, 0] }];
    case 'pot': return [{ pin: 0, path: [-2, 0, -1, 0] }, { pin: 1, path: [0, 2, 0, 1] }, { pin: 2, path: [2, 0, 1, 0] }];
    case 'spdt': return [{ pin: 0, path: [-2, 0, -1, 0] }, { pin: 1, path: [2, -1, 1, -1] }, { pin: 2, path: [2, 1, 1, 1] }];
    case 'npn': case 'nmos': return [{ pin: 0, path: [1, -2, 1, -1] }, { pin: 1, path: [-2, 0, -0.5, 0] }, { pin: 2, path: [1, 2, 1, 1] }];
    case 'pnp': case 'pmos': return [{ pin: 0, path: [1, 2, 1, 1] }, { pin: 1, path: [-2, 0, -0.5, 0] }, { pin: 2, path: [1, -2, 1, -1] }];
    case 'transformer': return [{ pin: 0, path: [-2, -2, -1, -2] }, { pin: 1, path: [-2, 2, -1, 2] }, { pin: 2, path: [2, -2, 1, -2] }, { pin: 3, path: [2, 2, 1, 2] }];
    default: return specOf(kind).pins.map(([x, y], pin) => ({ pin, path: [x, y, x === 0 ? 0 : x - Math.sign(x), y === 0 || x !== 0 ? y : y - Math.sign(y)] }));
  }
}
