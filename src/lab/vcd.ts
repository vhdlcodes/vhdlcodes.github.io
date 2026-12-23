/**
 * Minimal VCD reader for the Lab waveform viewer.
 *
 * Produces the exact shape waveform.ts consumes: hierarchical path,
 * width, and transitions { timeNs, value } with value a packed number
 * or 'x' / 'z'. Transitions per signal are capped (stride downsample,
 * first/last kept) so a chatty clock or counter cannot flood the UI;
 * the viewer is a scope, not an archive.
 */

export interface VcdSignal {
  path: string;
  name: string;
  group: string;
  width: number;
  transitions: { timeNs: number; value: number | 'x' | 'z' }[];
}

const MAX_TRANSITIONS = 3000;
const MAX_SIGNALS = 160;

export function parseVcd(text: string): VcdSignal[] {
  const lines = text.split('\n');
  let timescaleNs = 1;
  const scopeStack: string[] = [];
  const byCode = new Map<string, VcdSignal>();
  const order: VcdSignal[] = [];
  let time = 0;
  let inHeader = true;
  let pendingTimescale = false;

  const parseTimescale = (s: string) => {
    const m = s.match(/(\d+)\s*(s|ms|us|ns|ps|fs)/);
    if (!m) return;
    const n = parseInt(m[1], 10);
    const unit: Record<string, number> = {
      s: 1e9, ms: 1e6, us: 1e3, ns: 1, ps: 1e-3, fs: 1e-6,
    };
    timescaleNs = n * (unit[m[2]] ?? 1);
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (inHeader) {
      if (pendingTimescale) {
        parseTimescale(line);
        if (line.includes('$end')) pendingTimescale = false;
        continue;
      }
      if (line.startsWith('$timescale')) {
        parseTimescale(line);
        if (!line.includes('$end')) pendingTimescale = true;
        continue;
      }
      if (line.startsWith('$scope')) {
        const parts = line.split(/\s+/);
        scopeStack.push(parts[2] ?? '');
        continue;
      }
      if (line.startsWith('$upscope')) {
        scopeStack.pop();
        continue;
      }
      if (line.startsWith('$var')) {
        // $var wire 4 ! LD [3:0] $end   (range may be attached to name)
        const parts = line.split(/\s+/);
        const width = parseInt(parts[2], 10) || 1;
        const code = parts[3];
        let name = parts[4] ?? code;
        name = name.replace(/\[.*\]$/, '');
        // Helpers that the VHDL translator adds are not part of the design.
        if (/^vhdl_/.test(name) || (name === 'unused' && scopeStack[scopeStack.length - 1]?.startsWith('vhdl_'))) continue;
        if (byCode.has(code) || order.length >= MAX_SIGNALS) continue;
        // Drop the harness scope prefix; keep the design hierarchy.
        const scopes = scopeStack.filter((s) => s && s !== 'bench_tb');
        const group = scopes.length ? scopes.join('.') : 'top';
        const sig: VcdSignal = {
          path: `${group}.${name}`,
          name,
          group,
          width,
          transitions: [],
        };
        byCode.set(code, sig);
        order.push(sig);
        continue;
      }
      if (line.startsWith('$enddefinitions')) {
        inHeader = false;
        continue;
      }
      continue;
    }

    if (line[0] === '#') {
      time = parseFloat(line.slice(1)) * timescaleNs;
      continue;
    }
    if (line[0] === '$') continue; // $dumpvars/$end markers; values follow inline

    // Scalar: 0!  1"  x#  z$
    // Vector: b1010 !   bx !   bz !
    let value: number | 'x' | 'z';
    let code: string;
    if (line[0] === 'b' || line[0] === 'B') {
      const sp = line.indexOf(' ');
      if (sp < 0) continue;
      const bits = line.slice(1, sp).toLowerCase();
      code = line.slice(sp + 1).trim();
      if (/^[01]+$/.test(bits)) value = parseInt(bits, 2);
      else if (bits.includes('z') && !bits.includes('x')) value = 'z';
      else value = 'x';
    } else if (/^[01xXzZ]/.test(line)) {
      const c = line[0].toLowerCase();
      code = line.slice(1).trim();
      value = c === 'x' || c === 'z' ? c : parseInt(c, 10);
    } else {
      continue;
    }
    const sig = byCode.get(code);
    if (!sig) continue;
    const tr = sig.transitions;
    if (tr.length && tr[tr.length - 1].value === value) continue;
    tr.push({ timeNs: time, value });
  }

  for (const sig of order) {
    const tr = sig.transitions;
    if (tr.length > MAX_TRANSITIONS) {
      const stride = Math.ceil(tr.length / MAX_TRANSITIONS);
      const kept = tr.filter((_, i) => i % stride === 0);
      if (kept[kept.length - 1] !== tr[tr.length - 1]) kept.push(tr[tr.length - 1]);
      sig.transitions = kept;
    }
  }
  return order.filter((s) => s.transitions.length > 0);
}
