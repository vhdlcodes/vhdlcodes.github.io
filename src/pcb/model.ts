/** PCB teaching maths: microstrip impedance (Hammerstad-style approx),
 * DRC clearance geometry, routing length. Pure, unit-tested. */
export function microstripZ0(widthMm: number, heightMm: number, thicknessMm = 0.035, er = 4.2): number {
  const w = widthMm, h = heightMm, t = thicknessMm;
  const weff = w + (t / Math.PI) * Math.log(4 * Math.E / Math.sqrt((t / h) ** 2 + (1 / Math.PI) / (w / t + 1.1) ** 2));
  const eeff = (er + 1) / 2 + (er - 1) / 2 / Math.sqrt(1 + 12 * h / weff);
  return weff / h <= 1
    ? 60 / Math.sqrt(eeff) * Math.log(8 * h / weff + weff / (4 * h))
    : 120 * Math.PI / (Math.sqrt(eeff) * (weff / h + 1.393 + 0.667 * Math.log(weff / h + 1.444)));
}
export function segmentDistance(p: [number, number], a: [number, number], b: [number, number]): number {
  const vx = b[0] - a[0], vy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / (vx * vx + vy * vy || 1)));
  return Math.hypot(p[0] - (a[0] + t * vx), p[1] - (a[1] + t * vy));
}
export function routeLength(pts: [number, number][]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i-1][0], pts[i][1] - pts[i-1][1]);
  return len;
}
export function clearanceViolations(
  traces: { net: string; pts: [number, number][] }[],
  pads: { id: string; net: string; pos: [number, number] }[],
  rule = 22,
): string[] {
  const issues: string[] = [];
  for (const t of traces) for (const pad of pads) {
    if (pad.net === t.net) continue;
    for (let i = 1; i < t.pts.length; i++)
      if (segmentDistance(pad.pos, t.pts[i-1], t.pts[i]) < rule)
        issues.push(`clearance: ${t.net} trace passes within rule distance of ${pad.id} (${pad.net})`);
  }
  return [...new Set(issues)];
}
