/**
 * Exact record of one signal: the time of every change and the value after it.
 * When a record grows past its limit the oldest changes are dropped and
 * `since` moves forward, so what is kept is never thinned out or altered.
 */
export const X = -1;
export const Z = -2;

export interface Trace {
  t: Float64Array;
  v: Float64Array;
  n: number;
  /** Nothing is known before this time. */
  since: number;
}

export const newTrace = (room = 64): Trace => ({ t: new Float64Array(room), v: new Float64Array(room), n: 0, since: 0 });

/** Add a change. A repeat of the current value is no change. */
export function push(tr: Trace, timeNs: number, value: number, limit = 400_000) {
  if (tr.n && tr.v[tr.n - 1] === value) return;
  if (tr.n && tr.t[tr.n - 1] === timeNs) {
    // Settled again within the same instant: only the last value counts.
    tr.v[tr.n - 1] = value;
    if (tr.n > 1 && tr.v[tr.n - 2] === value) tr.n--;
    return;
  }
  if (!tr.n) tr.since = timeNs;
  if (tr.n >= limit) {
    const drop = limit >> 1;
    tr.t.copyWithin(0, drop, tr.n);
    tr.v.copyWithin(0, drop, tr.n);
    tr.n -= drop;
    tr.since = tr.t[0];
  }
  if (tr.n === tr.t.length) {
    const t = new Float64Array(tr.n * 2), v = new Float64Array(tr.n * 2);
    t.set(tr.t); v.set(tr.v);
    tr.t = t; tr.v = v;
  }
  tr.t[tr.n] = timeNs;
  tr.v[tr.n++] = value;
}

export function append(to: Trace, from: Trace, limit?: number) {
  for (let i = 0; i < from.n; i++) if (!to.n || from.t[i] >= to.t[to.n - 1]) push(to, from.t[i], from.v[i], limit);
}

/** Index of the change in force at time t, or -1 when nothing is known yet. */
export function indexAt(tr: Trace, t: number): number {
  let lo = 0, hi = tr.n - 1, at = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (tr.t[mid] <= t) { at = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return at;
}
