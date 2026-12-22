import type { SourceFile } from './engine';

export interface LabExample {
  id: string;
  label: string;
  topModule: string;
  files: SourceFile[];
  /** 'real' = compiles + simulates in the browser engine (Lab v1).
   *  'demo' = JS demo logic, honestly labelled. VHDL is demo until the
   *  VHDL engine phase — never faked as compiled. */
  engine: 'real' | 'demo';
}

const ledCounterVerilog = `// LED counter — real simulation.
// Press Build, then Run: LD counts up in binary, XORed with the
// slide switches. Flip SW and watch the pattern change; hold BTN1
// to pause the count. The counter is in the waveform viewer —
// plot it as analog step and watch the ramp.
module led_counter (
  input  wire       clk,        // 10 MHz bench clock (scaled)
  input  wire [3:0] SW,         // slide switches
  input  wire [3:0] BTN,        // push buttons (BTN0 = board reset)
  output wire [3:0] LD          // discrete LEDs
);
  reg [23:0] count = 24'd0;

  always @(posedge clk) begin
    if (!BTN[1])
      count <= count + 24'd1;
  end

  assign LD = count[17:14] ^ SW;

  initial $display("led_counter: running on the bench clock");
endmodule
`;

const uartEchoVerilog = `// UART echo — real simulation.
// Build + Run, click the terminal, and type. Every byte you send
// over the bench UART link is echoed back by this design, and the
// LEDs show the low nibble of the last byte received.
// Bench link: 1 Mbaud (10 MHz bench clock / 10 clocks per bit).
module uart_echo #(
  parameter CLKS_PER_BIT = 10
) (
  input  wire       clk,
  input  wire       uart_rx,
  output reg        uart_tx,
  output reg  [3:0] LD
);
  // ---- Receiver ----
  reg [7:0] rx_byte;
  reg       rx_done;
  reg [2:0] rx_state;
  reg [15:0] rx_count;
  reg [2:0] rx_bit;
  reg rx_sync1, rx_sync2;

  always @(posedge clk) begin
    rx_sync1 <= uart_rx;
    rx_sync2 <= rx_sync1;
    rx_done <= 1'b0;
    case (rx_state)
      0: if (!rx_sync2) begin rx_state <= 1; rx_count <= 0; end
      1: if (rx_count == CLKS_PER_BIT/2) begin
           rx_count <= 0; rx_bit <= 0; rx_state <= 2;
         end else rx_count <= rx_count + 1;
      2: if (rx_count == CLKS_PER_BIT-1) begin
           rx_count <= 0;
           rx_byte[rx_bit] <= rx_sync2;
           if (rx_bit == 7) rx_state <= 3;
           else rx_bit <= rx_bit + 1;
         end else rx_count <= rx_count + 1;
      3: if (rx_count == CLKS_PER_BIT-1) begin
           rx_count <= 0; rx_state <= 0; rx_done <= 1'b1;
         end else rx_count <= rx_count + 1;
      default: rx_state <= 0;
    endcase
  end

  // ---- Transmitter (echo) ----
  reg [9:0] tx_shift;
  reg [3:0] tx_bits;
  reg [15:0] tx_count;
  reg tx_busy;

  initial begin
    uart_tx = 1'b1;
    tx_busy = 1'b0;
    LD = 4'b0;
    $display("uart_echo: type in the terminal, I echo it back");
  end

  always @(posedge clk) begin
    if (!tx_busy && rx_done) begin
      tx_shift <= {1'b1, rx_byte, 1'b0};
      tx_bits <= 4'd10;
      tx_count <= 0;
      tx_busy <= 1'b1;
      LD <= rx_byte[3:0];
    end else if (tx_busy) begin
      if (tx_count == CLKS_PER_BIT-1) begin
        tx_count <= 0;
        uart_tx <= tx_shift[0];
        tx_shift <= {1'b1, tx_shift[9:1]};
        tx_bits <= tx_bits - 1;
        if (tx_bits == 1) tx_busy <= 1'b0;
      end else begin
        tx_count <= tx_count + 1;
      end
    end
  end
endmodule
`;

const clockDividerVhdl = `-- Simple clock divider: blink LEDR0 at 1 Hz
-- from the DE1 50 MHz clock. Try the switches!
-- (VHDL runs on the demo engine until the VHDL engine phase.)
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
// SW[3:0] selects the digit; HEX0 shows it. Real simulation —
// flip the switches after Build + Run (best on DE1 / DE1-SoC).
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
// Real simulation — watch hcount sawtooth in the waveform viewer
// (analog step) and hsync/vsync timing. Monitor shows console tee;
// switch it to Colour bars for the design-output view.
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
    id: 'led-counter',
    label: 'LED counter · real sim',
    topModule: 'led_counter',
    engine: 'real',
    files: [{ name: 'led_counter.v', language: 'verilog', text: ledCounterVerilog }],
  },
  {
    id: 'uart-echo',
    label: 'UART echo · real sim',
    topModule: 'uart_echo',
    engine: 'real',
    files: [{ name: 'uart_echo.v', language: 'verilog', text: uartEchoVerilog }],
  },
  {
    id: 'seg7',
    label: '7-seg decoder · real sim',
    topModule: 'seg7_decoder',
    engine: 'real',
    files: [{ name: 'seg7_decoder.v', language: 'verilog', text: seg7Verilog }],
  },
  {
    id: 'vga-bars',
    label: 'VGA colour bars · real sim',
    topModule: 'vga_bars',
    engine: 'real',
    files: [{ name: 'vga_bars.sv', language: 'systemverilog', text: vgaBarsSv }],
  },
  {
    id: 'clock-divider',
    label: 'Clock divider (VHDL) · demo',
    topModule: 'clock_divider',
    engine: 'demo',
    files: [{ name: 'clock_divider.vhd', language: 'vhdl', text: clockDividerVhdl }],
  },
  // Roadmap examples shown in the picker; content lands in later phases.
  { id: 'audio-tone', label: 'Audio tone generator', topModule: 'tone_gen', files: [], engine: 'demo' },
  { id: 'camera-edge', label: 'Camera edge detector', topModule: 'edge_detect', files: [], engine: 'demo' },
  { id: 'pong', label: 'Pong on VGA', topModule: 'pong', files: [], engine: 'demo' },
];
