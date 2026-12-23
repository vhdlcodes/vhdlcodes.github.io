/**
 * Turns whatever is in the editor tabs into something the bench can build:
 * finds the languages, picks the top module, translates VHDL, and reports
 * problems against the visitor's own file and line.
 */
import { translateVhdl } from './vhdl/translate.js';
import { parseVhdl } from './vhdl/parse.js';

export interface ProjectFile { name: string; text: string }
export interface Problem { file: string; line: number; message: string }
export type Prepared =
  | { ok: true; top: string; topLabel: string; files: ProjectFile[]; generated: string }
  | { ok: false; problems: Problem[] };

export const isVhdl = (name: string) => /\.vhdl?$/i.test(name);
export const isVerilog = (name: string) => /\.s?vh?$/i.test(name) && !isVhdl(name);
/** Name of the generated file; errors in it are the bench's fault, not the visitor's. */
export const GENERATED_FILE = 'from_vhdl.v';

const strip = (src: string) => src
  .replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
  .replace(/\/\*[\s\S]*?\*\//g, ' ')
  .replace(/\/\/[^\n]*/g, ' ');

interface Unit { name: string; uses: Set<string>; ports: boolean }

function verilogUnits(files: ProjectFile[], known: string[]): Unit[] {
  const bodies: { name: string; body: string }[] = [];
  for (const f of files) {
    for (const m of strip(f.text).matchAll(/\bmodule\s+(?:automatic\s+)?([A-Za-z_]\w*)([\s\S]*?)\bendmodule\b/g)) {
      bodies.push({ name: m[1], body: m[2] });
    }
  }
  const names = [...bodies.map((b) => b.name), ...known];
  return bodies.map(({ name, body }) => ({
    name,
    ports: /\b(input|output|inout)\b/.test(body),
    uses: new Set(names.filter((n) => n !== name && new RegExp(`(?:^|[^.\\w\`$])${n}\\s*(?:#|[A-Za-z_]\\w*\\s*[([])`).test(body))),
  }));
}

function vhdlUnits(files: ProjectFile[]): Unit[] {
  if (!files.length) return [];
  let design;
  try { design = parseVhdl(joined(files)); } catch { return []; }
  const units: Unit[] = [];
  for (const e of design.entities.values()) {
    const uses = new Set<string>();
    const walk = (list: NonNullable<ReturnType<typeof design.archs.get>>['body']) => list.forEach((c) => {
      if (c.k === 'inst') uses.add(design.entities.get(c.entity)?.name.orig ?? c.entity);
      else if (c.k === 'forgen') walk(c.body);
      else if (c.k === 'ifgen') c.arms.forEach((a) => walk(a.body));
    });
    walk(design.archs.get(e.name.id)?.body ?? []);
    units.push({ name: e.name.orig, uses, ports: e.ports.length > 0 });
  }
  return units;
}
const joined = (files: ProjectFile[]) => files.map((f) => f.text).join('\n');

/** Every module and entity; `tops` are those nothing else instantiates. */
export function listModules(files: ProjectFile[]): { all: string[]; tops: string[] } {
  const vhdl = vhdlUnits(files.filter((f) => isVhdl(f.name)));
  const units = [...vhdl, ...verilogUnits(files.filter((f) => isVerilog(f.name)), vhdl.map((u) => u.name))];
  const used = new Set(units.flatMap((u) => [...u.uses]));
  return { all: units.map((u) => u.name), tops: units.filter((u) => !used.has(u.name)).map((u) => u.name) };
}

export function checkVhdl(files: ProjectFile[], top?: string): Problem[] {
  const vhdl = files.filter((f) => isVhdl(f.name));
  if (!vhdl.length) return [];
  const r = translateVhdl(joined(vhdl), top);
  return locate(vhdl, r.errors);
}
function locate(files: ProjectFile[], errors: { line: number; message: string }[]): Problem[] {
  return errors.map(({ line, message }) => {
    let left = line;
    for (const f of files) {
      const n = f.text.split('\n').length;
      if (left <= n) return { file: f.name, line: Math.max(1, left), message };
      left -= n;
    }
    const last = files[files.length - 1];
    return { file: last.name, line: last.text.split('\n').length, message };
  });
}

export function prepare(files: ProjectFile[], wanted?: string): Prepared {
  const vhdl = files.filter((f) => isVhdl(f.name) && f.text.trim());
  const verilog = files.filter((f) => isVerilog(f.name) && f.text.trim());
  const fail = (message: string): Prepared => ({ ok: false, problems: [{ file: files[0]?.name ?? '', line: 1, message }] });
  if (!vhdl.length && !verilog.length) return fail('There is no code to build yet. Write a design in a .vhd, .v or .sv file.');

  const { all, tops } = listModules(files);
  const top = wanted && all.includes(wanted) ? wanted : tops[tops.length - 1] ?? all[all.length - 1];
  let generated = '';
  let topName = top;
  if (vhdl.length) {
    const own = vhdlUnits(vhdl).map((u) => u.name);
    // With a Verilog top, VHDL entities it uses are built with their default generics.
    const roots = own.includes(top) ? [top] : own.filter((n) => tops.includes(n) || verilogUnits(verilog, own).some((u) => u.uses.has(n)));
    if (!own.length) {
      const problems = checkVhdl(vhdl);
      return problems.length ? { ok: false, problems } : fail('There is no entity or module in these files yet.');
    }
    if (roots.length > 1) return fail(`The Verilog here uses several VHDL entities (${roots.join(', ')}). Wrap them in one VHDL entity first.`);
    const r = translateVhdl(joined(vhdl), roots[0]);
    if (!r.ok) return { ok: false, problems: locate(vhdl, r.errors) };
    generated = r.verilog;
    if (own.includes(top)) topName = r.top;
  }
  if (!top) return fail('There is no module in these files yet. A design starts with "module name (...);" and ends with "endmodule".');
  if (/^bench_tb$/i.test(topName)) return fail('The name bench_tb is used by the bench itself; choose another module name.');
  return {
    ok: true, top: topName, topLabel: top, generated,
    files: [...(generated ? [{ name: GENERATED_FILE, text: generated }] : []), ...verilog],
  };
}
