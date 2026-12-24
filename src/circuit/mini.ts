/** One live circuit in a small canvas: the grid's engine, router and symbols, without the editor. */
import { Engine } from './engine.js';
import { boxOf, formatSI, netOf, pinAt, pinRef, splitRef, toDevices, transform, type Doc, type Part, type Pt } from './model.js';
import { pieceCurrents, route } from './router.js';
import { INK, SANS, dotPaths, drawSymbol, innerText, voltageCss } from './draw.js';

export function mountMini(canvas: HTMLCanvasElement, doc: Doc, opts: { labels: string[]; margin?: number; each?: (engine: Engine) => void }) {
  const c = canvas.getContext('2d')!;
  const engine = new Engine();
  engine.load(toDevices(doc), false);
  const layout = route(doc);
  const part = (id: string): Part => doc.parts.find((p) => p.id === id)!;
  const where = (ref: string): Pt => { const [id, k] = splitRef(ref); return pinAt(part(id), k); };
  const amps = (ref: string): number => { const [id, k] = splitRef(ref); return engine.currents(id)[k] ?? 0; };
  const volts = (ref: string): number => engine.voltage(netOf(doc, ref)?.[0] ?? ref);
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  const add = (x: number, y: number) => { box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y); };
  for (const p of doc.parts) { const b = boxOf(p); add(b[0], b[1]); add(b[2], b[3]); }
  for (const n of layout.nets) for (const p of n.pieces) for (const q of p.pts) add(q[0], q[1]);

  let w = 0, h = 0, dpr = 1, s = 20, ox = 0, oy = 0, vmax = 1, playing = true, last = 0, seen = true;
  const phases = new Map<string, number>();
  const at = ([x, y]: Pt): Pt => [x * s + ox, y * s + oy];
  function resize() {
    const r = canvas.getBoundingClientRect(); w = r.width; h = r.height; dpr = Math.min(3, devicePixelRatio || 1);
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    s = Math.min((w - 2 * (opts.margin ?? 24)) / (box[2] - box[0]), (h - 40) / (box[3] - box[1]));
    ox = w / 2 - ((box[0] + box[2]) / 2) * s; oy = h / 2 - ((box[1] + box[3]) / 2) * s;
    draw(0);
  }
  function dots(pts: Pt[], i: number, key: string, dt: number) {
    const a = Math.abs(i); if (a < 5e-7) return;
    const strength = Math.min(1, Math.log10(1 + a / 2e-5) / 4);
    const ph = ((((phases.get(key) ?? 0) + Math.sign(i) * strength * 7 * dt) % 1) + 1) % 1; phases.set(key, ph);
    c.fillStyle = INK.current; c.globalAlpha = 0.3 + 0.7 * strength; c.beginPath();
    let start = 0;
    for (let k = 1; k < pts.length; k++) {
      const [ax, ay] = pts[k - 1], [bx, by] = pts[k], len = Math.abs(bx - ax) + Math.abs(by - ay);
      for (let d = Math.ceil(start - ph) + ph; d < start + len; d++) {
        const f = (d - start) / len, [x, y] = at([ax + (bx - ax) * f, ay + (by - ay) * f]), r = s * (0.09 + 0.05 * strength);
        c.moveTo(x + r, y); c.arc(x, y, r, 0, 7);
      }
      start += len;
    }
    c.fill(); c.globalAlpha = 1;
  }
  function draw(dt: number) {
    if (!w) return;
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.fillStyle = INK.bg; c.fillRect(0, 0, w, h);
    const r = Math.max(0.7, s * 0.045); c.fillStyle = INK.dot;
    for (let x = ((ox % s) + s) % s; x < w; x += s) for (let y = ((oy % s) + s) % s; y < h; y += s) c.fillRect(x - r, y - r, 2 * r, 2 * r);
    const level = layout.nets.map((n) => engine.voltage(n.name));
    vmax = Math.max(1, ...level.map(Math.abs), vmax * 0.997);
    c.lineCap = c.lineJoin = 'round';
    layout.nets.forEach((net, i) => {
      c.strokeStyle = c.fillStyle = voltageCss(level[i], vmax); c.lineWidth = Math.max(1.2, s * 0.1);
      for (const p of net.pieces) { c.beginPath(); p.pts.forEach((q, k) => { const [x, y] = at(q); if (k) c.lineTo(x, y); else c.moveTo(x, y); }); c.stroke(); }
      for (const d of net.dots) { const [x, y] = at(d); c.beginPath(); c.arc(x, y, s * 0.17, 0, 7); c.fill(); }
    });
    for (const net of layout.nets) pieceCurrents(net, amps, where).forEach((i, k) => dots(net.pieces[k].pts, i, `${net.name}${k}`, dt));
    for (const p of doc.parts) {
      const [x, y] = at([p.x, p.y]), inner = engine.inner(p.id), i = engine.currents(p.id);
      const glow = p.kind === 'led' ? Math.min(1, Math.sqrt(Math.max(0, i[0]) / 0.02)) : p.kind === 'capacitor' ? Math.min(1, Math.abs(inner.v) / vmax) : 0;
      c.save(); c.translate(x, y); c.scale(s, s); c.rotate((p.rot * Math.PI) / 2); if (p.flip) c.scale(-1, 1);
      drawSymbol(c, p.kind, p.params, { pin: (k) => voltageCss(volts(pinRef(p.id, k)), vmax), level: glow, sign: Math.sign(inner.v) || 1, q: inner.q }, INK.body);
      c.restore();
      if (p.rot === 0 && !p.flip) for (const q of innerText(p.kind)) {
        const [tx, ty] = at([p.x + q.at[0], p.y + q.at[1]]);
        c.font = `500 ${Math.max(8, s * 0.62)}px ${SANS}`; c.textAlign = q.side; c.textBaseline = 'middle'; c.fillStyle = INK.body; c.fillText(q.text, tx, ty);
      }
      for (const d of dotPaths(p.kind)) dots([transform(p, [d.path[0], d.path[1]]), transform(p, [d.path[2], d.path[3]])], i[d.pin] ?? 0, `${p.id}.${d.pin}`, dt);
      if (opts.labels.includes(p.id) && s > 12.5) {
        const b = boxOf(p), value = p.kind === 'capacitor' ? formatSI(p.params.c, 'F') : p.kind === 'resistor' ? formatSI(p.params.r, 'Ω') : p.kind === 'vdc' ? formatSI(p.params.v, 'V') : p.kind === 'vsquare' ? formatSI(p.params.freq, 'Hz') : '';
        const source = p.kind === 'vdc' || p.kind === 'vsquare', [tx, ty] = at(source ? [b[2] + 0.5, p.y] : [b[2] + 0.1, b[3] + 0.75]);
        c.font = `500 ${Math.max(12, Math.min(18, s * 0.68))}px ${SANS}`; c.textAlign = source ? 'left' : 'right'; c.textBaseline = 'middle'; c.fillStyle = INK.body; c.fillText(`${p.id} ${value}`, tx, ty);
      }
    }
  }
  function frame(now: number) {
    const dt = Math.min(0.034, (now - last) / 1000 || 0.016); last = now;
    if (playing && seen && !document.hidden) {
      const stop = performance.now() + 7;
      engine.advance(engine.time + dt, 1 / 1800, () => opts.each?.(engine), () => performance.now() > stop);
      draw(dt);
    }
    requestAnimationFrame(frame);
  }
  new ResizeObserver(resize).observe(canvas);
  new IntersectionObserver((e) => { seen = e[0].isIntersecting; }).observe(canvas);
  void document.fonts?.ready.then(() => draw(0));
  requestAnimationFrame(frame);
  return {
    engine,
    set(id: string, key: string, value: number) { part(id).params[key] = value; engine.load(toDevices(doc), true); draw(0); },
    /** Run ahead a little, so readings after a change are the settled ones. */
    settle(seconds = 0.02) { engine.advance(engine.time + seconds, 1 / 1800); draw(0); },
    get playing() { return playing; },
    set playing(on: boolean) { playing = on; },
  };
}
