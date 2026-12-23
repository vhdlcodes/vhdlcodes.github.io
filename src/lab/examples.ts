/**
 * Lab examples, loaded from the examples/ catalog at build time.
 *
 * Each Lab example is a folder examples/<id>/ with metadata.json plus
 * its HDL source files — that folder is the source of truth (see
 * examples/README.md for how to add one). Vite globs pick new folders
 * up automatically; nothing here needs editing to add an example.
 *
 * Engine labels stay honest: 'real' compiles + simulates in the
 * browser engine; 'translated' is curated VHDL translated ahead of
 * time (the translation simulates for real, edited VHDL is refused —
 * never faked); 'demo' is labelled roadmap/demo logic.
 */
import type { SourceFile } from './engine';
import type { ExampleMeta } from '../data/examples-catalog';

export interface LabExample {
  id: string;
  label: string;
  topModule: string;
  files: SourceFile[];
  engine: 'real' | 'translated' | 'demo';
  /** Build-time translated Verilog for 'translated' examples. */
  translatedSource?: string;
  translatedFile?: string;
  meta: ExampleMeta;
}

const metaModules = import.meta.glob('../../examples/*/metadata.json', {
  eager: true,
}) as Record<string, { default: ExampleMeta }>;

const codeModules = import.meta.glob('../../examples/**/*.{v,sv,vhd}', {
  eager: true,
  query: '?raw',
  import: 'default',
}) as Record<string, string>;

const languageFor = (name: string): SourceFile['language'] =>
  name.endsWith('.vhd') ? 'vhdl' : name.endsWith('.sv') ? 'systemverilog' : 'verilog';

function codeFor(id: string, file: string): string {
  const key = `../../examples/${id}/${file}`;
  const text = codeModules[key];
  if (text === undefined) throw new Error(`examples catalog: missing code file ${key}`);
  return text;
}

export const EXAMPLES: LabExample[] = Object.values(metaModules)
  .map((m) => m.default)
  .filter((meta) => meta.surface === 'lab')
  .sort((a, b) => a.order - b.order)
  .map((meta) => ({
    id: meta.id,
    label: meta.label,
    topModule: meta.topModule ?? meta.id,
    engine: (meta.engine === 'real' || meta.engine === 'translated' ? meta.engine : 'demo') as LabExample['engine'],
    files: meta.files.map((name) => ({
      name,
      language: languageFor(name),
      text: codeFor(meta.id, name),
    })),
    translatedSource: meta.translatedFile ? codeFor(meta.id, meta.translatedFile) : undefined,
    translatedFile: meta.translatedFile ?? undefined,
    meta,
  }));
