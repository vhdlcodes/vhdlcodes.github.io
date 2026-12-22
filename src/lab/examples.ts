import type { SourceFile } from './engine';

export interface LabExample {
  id: string;
  label: string;
  topModule: string;
  files: SourceFile[];
}

const clockDividerVhdl = `-- Simple clock divider: blink LEDR0 at 1 Hz
-- from the DE1 50 MHz clock. Try the switches!
library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;

entity clock_divider is
  port (
    CLOCK_50 : in  std_logic;
    SW       : in  std_logic_vector(9 downto 0);
    KEY      : in  std_logic_vector(3 downto 0);
    LEDR     : out std_logic_vector(9 downto 0);
    HEX0     : out std_logic_vector(6 downto 0)
  );
end entity;

architecture rtl of clock_divider is
  signal count : unsigned(25 downto 0) := (others => '0');
begin
  process (CLOCK_50)
  begin
    if rising_edge(CLOCK_50) then
      count <= count + 1;
    end if;
  end process;

  LEDR <= std_logic_vector(count(25 downto 16))
          xor SW;
end architecture;
`;

const seg7Verilog = `// 7-segment decoder: hex digit in, segments out.
// SW[3:0] selects the digit; HEX0 shows it.
module seg7_decoder (
  input  wire [3:0] digit,
  output reg  [6:0] seg        // g f e d c b a, active-low
);
  always @* begin
    case (digit)
      4'h0: seg = 7'b1000000;
      4'h1: seg = 7'b1111001;
      4'h2: seg = 7'b0100100;
      4'h3: seg = 7'b0110000;
      4'h4: seg = 7'b0011001;
      4'h5: seg = 7'b0010010;
      4'h6: seg = 7'b0000010;
      4'h7: seg = 7'b1111000;
      4'h8: seg = 7'b0000000;
      4'h9: seg = 7'b0010000;
      default: seg = 7'b1111111;
    endcase
  end
endmodule
`;

const vgaBarsSv = `// VGA colour bars: 640x480@60 timing generator.
module vga_bars (
  input  logic        clk_25m,
  output logic        vga_hs,
  output logic        vga_vs,
  output logic [3:0]  vga_r,
  output logic [3:0]  vga_g,
  output logic [3:0]  vga_b
);
  logic [9:0] hcount, vcount;
  always_ff @(posedge clk_25m) begin
    if (hcount == 10'd799) begin
      hcount <= '0;
      vcount <= (vcount == 10'd524) ? '0 : vcount + 1;
    end else begin
      hcount <= hcount + 1;
    end
  end

  assign vga_hs = ~((hcount >= 656) && (hcount < 752));
  assign vga_vs = ~((vcount >= 490) && (vcount < 492));

  wire visible = (hcount < 640) && (vcount < 480);
  wire [2:0] bar = hcount[9:7];
  assign {vga_r, vga_g, vga_b} = visible
    ? { {4{bar[2]}}, {4{bar[1]}}, {4{bar[0]}} }
    : 12'h000;
endmodule
`;

export const EXAMPLES: LabExample[] = [
  {
    id: 'clock-divider',
    label: 'Clock divider (VHDL)',
    topModule: 'clock_divider',
    files: [{ name: 'clock_divider.vhd', language: 'vhdl', text: clockDividerVhdl }],
  },
  {
    id: 'seg7',
    label: '7-seg decoder',
    topModule: 'seg7_decoder',
    files: [{ name: 'seg7_decoder.v', language: 'verilog', text: seg7Verilog }],
  },
  {
    id: 'vga-bars',
    label: 'VGA colour bars',
    topModule: 'vga_bars',
    files: [{ name: 'vga_bars.sv', language: 'systemverilog', text: vgaBarsSv }],
  },
  // Roadmap examples shown in the picker; content lands with Lab v1/v2.
  { id: 'audio-tone', label: 'Audio tone generator', topModule: 'tone_gen', files: [] },
  { id: 'camera-edge', label: 'Camera edge detector', topModule: 'edge_detect', files: [] },
  { id: 'uart-echo', label: 'UART echo', topModule: 'uart_echo', files: [] },
  { id: 'pong', label: 'Pong on VGA', topModule: 'pong', files: [] },
];
