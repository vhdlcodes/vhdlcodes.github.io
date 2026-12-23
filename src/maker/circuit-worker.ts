/**
 * Solver worker: the MNA transient runs off the main thread so the
 * canvas stays at 60 fps. Protocol:
 *   {type:'load', comps}                 -> {type:'ready'}
 *   {type:'update', id, patch}           -> (no reply)
 *   {type:'step', dt, steps, pinParams, externals}
 *     -> {type:'result', result, simTime}
 * pinParams: {compId: params} stamped into pin/supply branches.
 * externals: {compId: {params?, state?}} for sensors/servo/mic.
 */
import { Circuit, type Comp } from './circuit';

const circuit = new Circuit();

interface StepMsg {
  type: 'step';
  dt: number;
  steps: number;
  pinParams?: Record<string, Record<string, number | string | boolean>>;
  externals?: Record<string, { params?: Record<string, number | string | boolean>; state?: Record<string, number> }>;
}

self.onmessage = (e: MessageEvent) => {
  const msg = e.data as { type: string } & Record<string, unknown>;
  if (msg.type === 'load') {
    circuit.load(msg.comps as Comp[]);
    (self as unknown as Worker).postMessage({ type: 'ready' });
    return;
  }
  if (msg.type === 'update') {
    circuit.update(msg.id as string, msg.patch as Partial<Comp>);
    return;
  }
  if (msg.type === 'repair') {
    circuit.repair(msg.id as string);
    return;
  }
  if (msg.type === 'step') {
    const m = msg as unknown as StepMsg;
    if (m.pinParams) {
      for (const [id, params] of Object.entries(m.pinParams)) circuit.update(id, { params });
    }
    if (m.externals) {
      for (const [id, ext] of Object.entries(m.externals)) circuit.update(id, ext);
    }
    let result = circuit.step(m.dt);
    const events = [...result.events];
    for (let k = 1; k < m.steps; k++) {
      result = circuit.step(m.dt);
      events.push(...result.events);
    }
    result.events = events;
    (self as unknown as Worker).postMessage({ type: 'result', result, simTime: circuit.time });
  }
};
