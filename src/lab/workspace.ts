/**
 * The visitor's own work: edits to examples, their own designs, and share
 * links. Everything stays in this browser; a share link carries the code
 * in the part of the address that is never sent to a server.
 */
import type { ProjectFile } from './project.js';

export interface Saved { id: string; name: string; files: ProjectFile[]; active: number; top?: string; updated: number }

const KEY = 'vhdlcodes.lab.v1';
export const LIMIT_BYTES = 200_000;

function readAll(): Record<string, Saved> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch { return {}; }
}
/** Returns false when the browser refuses to store it (private mode, full). */
function writeAll(all: Record<string, Saved>): boolean {
  try { localStorage.setItem(KEY, JSON.stringify(all)); return true; } catch { return false; }
}
export const isOwn = (id: string) => id.startsWith('my-');
export const load = (id: string): Saved | undefined => validSaved(readAll()[id]);
export const save = (p: Saved) => writeAll({ ...readAll(), [p.id]: p });
export function remove(id: string) { const all = readAll(); delete all[id]; writeAll(all); }
export const listOwn = (): Saved[] =>
  Object.values(readAll()).filter((p) => validSaved(p) && isOwn(p.id)).sort((a, b) => b.updated - a.updated);
export const newId = () => `my-${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;

function validFiles(v: unknown): v is ProjectFile[] {
  return Array.isArray(v) && v.length > 0 && v.length <= 20
    && v.every((f) => f && typeof f.name === 'string' && typeof f.text === 'string');
}
function validSaved(p: Saved | undefined): Saved | undefined {
  return p && typeof p.id === 'string' && typeof p.name === 'string' && validFiles(p.files) ? p : undefined;
}

/** A safe file name, or null. */
export function cleanName(name: string): string | null {
  const n = name.trim().replace(/^.*[\\/]/, '').replace(/[^\w.-]+/g, '_');
  return /^[A-Za-z_][\w-]*\.(vhdl?|sv|v|vh|svh)$/i.test(n) ? n : null;
}

/* ---------- Share links ---------- */

async function pipe(bytes: Uint8Array, stream: GenericTransformStream, limit = Infinity): Promise<Uint8Array> {
  const reader = new Blob([bytes as BlobPart]).stream().pipeThrough(stream as ReadableWritablePair<Uint8Array, Uint8Array>).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) { await reader.cancel(); throw new Error('too large'); }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export async function encodeShare(name: string, files: ProjectFile[]): Promise<string> {
  const packed = await pipe(new TextEncoder().encode(JSON.stringify({ n: name, f: files.map((f) => [f.name, f.text]) })), new CompressionStream('deflate-raw'));
  let s = '';
  for (const b of packed) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function decodeShare(code: string): Promise<{ name: string; files: ProjectFile[] } | null> {
  try {
    const raw = atob(code.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0));
    const v = JSON.parse(new TextDecoder().decode(await pipe(bytes, new DecompressionStream('deflate-raw'), LIMIT_BYTES)));
    const files = (v.f as [string, string][]).map(([n, text]) => ({ name: cleanName(String(n)) ?? 'design.v', text: String(text) }));
    return validFiles(files) ? { name: String(v.n ?? 'Shared design').slice(0, 60), files } : null;
  } catch { return null; }
}

/* ---------- Starting points ---------- */

const VHDL_STARTER = `library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;

-- Ports are wired to the board by name:
-- clk, SW (switches), BTN (buttons), LED, HEX0, uart_rx, uart_tx.
entity my_design is
  port (
    clk : in  std_logic;
    SW  : in  std_logic_vector(3 downto 0);
    LED : out std_logic_vector(3 downto 0)
  );
end entity;

architecture rtl of my_design is
  signal count : unsigned(15 downto 0) := (others => '0');
begin
  process (clk)
  begin
    if rising_edge(clk) then
      count <= count + 1;
    end if;
  end process;

  -- The top four counter bits, flipped by the switches.
  LED <= std_logic_vector(count(15 downto 12)) xor SW;
end architecture;
`;
const VERILOG_STARTER = `// Ports are wired to the board by name:
// clk, SW (switches), BTN (buttons), LED, HEX0, uart_rx, uart_tx.
module my_design #(
  parameter WIDTH = 4
) (
  input  wire             clk,
  input  wire [WIDTH-1:0] SW,
  output wire [WIDTH-1:0] LED
);
  reg [15:0] count = 0;

  always @(posedge clk)
    count <= count + 1;

  // The top counter bits, flipped by the switches.
  assign LED = count[15 -: WIDTH] ^ SW;
endmodule
`;
const TESTBENCH_STARTER = `library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;

-- The design under test.
entity adder is
  port (
    a, b : in  unsigned(3 downto 0);
    sum  : out unsigned(4 downto 0)
  );
end entity;

architecture rtl of adder is
begin
  sum <= resize(a, 5) + b;
end architecture;

-- The testbench: no ports, it drives the design and checks the answers.
-- Messages from "report" appear in the terminal.
library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;

entity adder_tb is
end entity;

architecture sim of adder_tb is
  signal a, b : unsigned(3 downto 0) := (others => '0');
  signal sum  : unsigned(4 downto 0);
begin
  dut : entity work.adder port map (a => a, b => b, sum => sum);

  process
  begin
    for i in 0 to 15 loop
      for j in 0 to 15 loop
        a <= to_unsigned(i, 4);
        b <= to_unsigned(j, 4);
        wait for 10 ns;
        assert to_integer(sum) = i + j
          report "wrong: " & integer'image(i) & " + " & integer'image(j)
          severity error;
      end loop;
    end loop;
    report "all 256 sums checked";
    wait;
  end process;
end architecture;
`;
export const STARTERS = {
  vhdl: { label: 'New VHDL design', name: 'My VHDL design', files: [{ name: 'my_design.vhd', text: VHDL_STARTER }] },
  verilog: { label: 'New Verilog design', name: 'My Verilog design', files: [{ name: 'my_design.v', text: VERILOG_STARTER }] },
  testbench: { label: 'New VHDL testbench', name: 'My testbench', files: [{ name: 'adder_tb.vhd', text: TESTBENCH_STARTER }] },
};
