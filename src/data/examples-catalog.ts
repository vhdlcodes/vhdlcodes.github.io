/**
 * Typed view over the generated examples index
 * (src/data/examples-index.json, built from examples/*\/metadata.json
 * by scripts/build-examples-index.mjs). One catalog feeds the Lab
 * bubbles + searchable list, the Home gallery, Learn, and llms.txt —
 * add a folder under examples/ and it appears everywhere.
 */
import index from './examples-index.json';

export interface ExampleMeta {
  id: string;
  title: string;
  label: string;
  surface: 'lab' | 'maker' | 'fpga' | 'riscv';
  language: string;
  board: string;
  difficulty: 'beginner' | 'intermediate' | 'advanced';
  tags: string[];
  protocol: string | null;
  description: string;
  expectedOutput: string;
  engine: string;
  topModule: string | null;
  files: string[];
  translatedFile: string | null;
  href: string;
  order: number;
}

export const EXAMPLE_CATALOG: ExampleMeta[] = (index as { examples: ExampleMeta[] }).examples;
export const LAB_CATALOG = EXAMPLE_CATALOG.filter((e) => e.surface === 'lab');
export const MAKER_CATALOG = EXAMPLE_CATALOG.filter((e) => e.surface === 'maker');
export const RISCV_CATALOG = EXAMPLE_CATALOG.filter((e) => e.surface === 'riscv');
export const FPGA_CATALOG = EXAMPLE_CATALOG.filter((e) => e.surface === 'fpga');

export const ENGINE_LABEL: Record<string, string> = {
  real: 'real sim',
  translated: 'translated example',
  demo: 'demo · planned',
  solver: 'circuit solver',
  fabric: 'FPGA fabric sim',
  rv32i: 'RV32I core sim',
};
