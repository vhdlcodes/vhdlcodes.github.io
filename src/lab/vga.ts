/**
 * Turns the VGA pins of a simulated design into a picture, the way a monitor
 * does: measure the sync pulses, work out the mode, then sample the colour
 * pins in the middle of every visible pixel.
 */
export interface VgaMode { name: string; width: number; height: number; hTotal: number; hSync: number; hBack: number; vTotal: number; vSync: number; vBack: number; mhz: number }

export const VGA_MODES: VgaMode[] = [
  { name: '640 × 480', width: 640, height: 480, hTotal: 800, hSync: 96, hBack: 48, vTotal: 525, vSync: 2, vBack: 33, mhz: 25.175 },
  { name: '800 × 600', width: 800, height: 600, hTotal: 1056, hSync: 128, hBack: 88, vTotal: 628, vSync: 4, vBack: 23, mhz: 40 },
  { name: '800 × 600', width: 800, height: 600, hTotal: 1040, hSync: 120, hBack: 64, vTotal: 666, vSync: 6, vBack: 23, mhz: 50 },
  { name: '1024 × 768', width: 1024, height: 768, hTotal: 1344, hSync: 136, hBack: 160, vTotal: 806, vSync: 6, vBack: 29, mhz: 65 },
  { name: '1280 × 720', width: 1280, height: 720, hTotal: 1650, hSync: 40, hBack: 220, vTotal: 750, vSync: 5, vBack: 20, mhz: 74.25 },
];

export interface VgaFrame {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  /** Standard mode the sync pulses match, or null. */
  mode: string | null;
  clocksPerLine: number;
  linesPerFrame: number;
  clocksPerPixel: number;
  /** Pixels whose colour was undefined (x). They are drawn magenta. */
  undefinedPixels: number;
  frameNs: number;
}
export type VgaResult = { ok: true; frame: VgaFrame } | { ok: false; reason: string };

const HS = 1 << 13, VS = 1 << 12;

/**
 * One frame of pin changes, recorded from one falling edge of vsync to the
 * next. Each line is "<time ns> <word>", word = { hs, vs, r[3:0], g[3:0], b[3:0] };
 * the last line is "end <time ns>".
 */
export function decodeVga(log: string, clockNs: number): VgaResult {
  const t: number[] = [], w: number[] = [];
  let end = 0;
  for (const line of log.split('\n')) {
    const [a, b] = line.trim().split(/\s+/);
    if (a === 'end') { end = Number(b); continue; }
    if (!b) continue;
    const word = parseInt(b, 2);
    if (t[t.length - 1] === Number(a)) { t.pop(); w.pop(); }
    t.push(Number(a));
    w.push(/^[01]+$/.test(b) ? word : (b[0] === '1' ? HS : 0) | (b[1] === '1' ? VS : 0) | 0x10000);
  }
  if (!t.length || !end) return { ok: false, reason: 'No complete frame was drawn. Check that vga_vs pulses once per frame.' };
  const start = t[0], span = end - start;

  // Sync polarity: a sync pin spends most of its time at the idle level.
  let hHigh = 0, vHigh = 0;
  for (let i = 0; i < t.length; i++) {
    const d = (t[i + 1] ?? end) - t[i];
    if (w[i] & HS) hHigh += d;
    if (w[i] & VS) vHigh += d;
  }
  const hActive = hHigh < span / 2 ? HS : 0, vActive = vHigh < span / 2 ? VS : 0;
  const starts: number[] = [];
  let vStart = start;
  for (let i = 0; i < t.length; i++) {
    const before = w[i ? i - 1 : t.length - 1];
    if ((w[i] & HS) === hActive && (before & HS) !== hActive) starts.push(t[i]);
    if ((w[i] & VS) === vActive && (before & VS) !== vActive) vStart = t[i];
  }
  if (starts.length < 2) return { ok: false, reason: 'vga_hs does not pulse once per line, so there is no picture to draw.' };
  const gaps = starts.slice(1).map((s, i) => s - starts[i]).sort((a, b) => a - b);
  const line = gaps[gaps.length >> 1];
  const clocksPerLine = Math.round(line / clockNs), linesPerFrame = Math.round(span / line);
  const mode = VGA_MODES.find((m) => Math.abs(m.vTotal - linesPerFrame) <= 5 && clocksPerLine % m.hTotal === 0);

  const pixel = mode ? line / mode.hTotal : clockNs * Math.max(1, Math.ceil(clocksPerLine / 1024));
  const width = mode ? mode.width : Math.round(line / pixel), height = mode ? mode.height : Math.min(1200, linesPerFrame);
  const lead = mode ? (mode.hSync + mode.hBack) * pixel : 0;
  // The first line that starts at or after the vertical sync pulse.
  let first = starts[0] + lead;
  while (first - line >= vStart - clockNs / 2) first -= line;
  while (first < vStart - clockNs / 2) first += line;
  const top = first + (mode ? linesPerFrame - mode.vTotal + mode.vSync + mode.vBack : 0) * line;

  const rgba = new Uint8ClampedArray(width * height * 4);
  let undefinedPixels = 0, at = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let when = top + y * line + (x + 0.5) * pixel;
      if (when >= end) when -= span;
      if (when < t[at]) at = 0;
      while (at + 1 < t.length && t[at + 1] <= when) at++;
      const o = (y * width + x) * 4, c = w[at];
      if (c & 0x10000) { undefinedPixels++; rgba[o] = 255; rgba[o + 1] = 0; rgba[o + 2] = 200; }
      else { rgba[o] = ((c >> 8) & 15) * 17; rgba[o + 1] = ((c >> 4) & 15) * 17; rgba[o + 2] = (c & 15) * 17; }
      rgba[o + 3] = 255;
    }
  }
  return { ok: true, frame: {
    width, height, rgba, mode: mode?.name ?? null, clocksPerLine, linesPerFrame,
    clocksPerPixel: mode ? clocksPerLine / mode.hTotal : pixel / clockNs, undefinedPixels, frameNs: span,
  } };
}
