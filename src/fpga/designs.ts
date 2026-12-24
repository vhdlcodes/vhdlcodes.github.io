/** Designs the FPGA page opens with. Ports use the lab's names, so each also runs there. */
export interface Design { id: string; title: string; file: string; text: string; note: string; on?: string[] }
export const DESIGNS: Design[] = [
  {
    id: 'fpga-counter', title: 'Counter', file: 'counter.v', on: ['SW'],
    note: 'Four flip-flops, five tables. The top bit depends on five signals, one more than a table can take, so it needs two. Make count eight bits wide and watch the slowest path grow.',
    text: `module counter (
  input  wire       clk,
  input  wire       SW,
  output wire [3:0] LED
);
  reg [3:0] count = 0;

  always @(posedge clk)
    if (SW) count <= count + 1;

  assign LED = count;
endmodule
`,
  },
  {
    id: 'fpga-traffic', title: 'Traffic light', file: 'traffic.v',
    note: 'A state machine. Two flip-flops hold the state, and small tables decide the next state and which lamp is lit.',
    text: `module traffic (
  input  wire       clk,
  output wire [2:0] LED   // red, amber, green
);
  localparam RED = 0, GREEN1 = 1, GREEN2 = 2, AMBER = 3;
  reg [1:0] state = RED;

  always @(posedge clk)
    case (state)
      RED:     state <= GREEN1;
      GREEN1:  state <= GREEN2;
      GREEN2:  state <= AMBER;
      default: state <= RED;
    endcase

  assign LED[2] = state == RED;
  assign LED[1] = state == AMBER;
  assign LED[0] = state == GREEN1 || state == GREEN2;
endmodule
`,
  },
  {
    id: 'fpga-alu', title: '2-bit ALU', file: 'alu.v', on: ['SW[0]', 'SW[2]', 'SW[3]', 'BTN'],
    note: 'No clock and no flip-flops, only tables. Click the pins to change the numbers. BTN chooses between adding and AND.',
    text: `module alu (
  input  wire [3:0] SW,   // two 2-bit numbers
  input  wire       BTN,  // 1 adds, 0 is bitwise and
  output wire [2:0] LED
);
  wire [1:0] a = SW[1:0];
  wire [1:0] b = SW[3:2];
  wire [1:0] y = BTN ? a + b : a & b;

  assign LED = {y == 0, y};
endmodule
`,
  },
  {
    id: 'fpga-uart', title: 'Serial sender', file: 'sender.v', on: ['BTN'],
    note: 'Loads the letter S with a start and a stop bit, then shifts it out one bit per clock, the way a serial port does.',
    text: `module sender (
  input  wire clk,
  input  wire BTN,        // send again when idle
  output wire LED,        // busy
  output wire uart_tx
);
  reg [9:0] frame = 10'b11_1111_1111;
  reg [3:0] left  = 0;
  wire busy = left != 0;

  always @(posedge clk)
    if (!busy) begin
      if (BTN) begin
        frame <= {1'b1, 8'h53, 1'b0};  // stop, "S", start
        left  <= 10;
      end
    end else begin
      frame <= {1'b1, frame[9:1]};
      left  <= left - 1;
    end

  assign uart_tx = frame[0];
  assign LED = busy;
endmodule
`,
  },
  {
    id: 'fpga-vhdl', title: 'VHDL dice', file: 'dice.vhd', on: ['BTN'],
    note: 'The same flow from VHDL. Hold BTN to roll: the count runs from 1 to 6 and stops wherever you let go.',
    text: `library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;

entity dice is
  port (
    clk : in  std_logic;
    BTN : in  std_logic;
    LED : out std_logic_vector(2 downto 0)
  );
end entity;

architecture rtl of dice is
  signal face : unsigned(2 downto 0) := "001";
begin
  process (clk) begin
    if rising_edge(clk) then
      if BTN = '1' then
        if face = 6 then
          face <= "001";
        else
          face <= face + 1;
        end if;
      end if;
    end if;
  end process;

  LED <= std_logic_vector(face);
end architecture;
`,
  },
  {
    id: 'fpga-multiply', title: 'Multiplier', file: 'multiply.v', on: ['SW[0]', 'SW[1]', 'SW[2]', 'SW[4]', 'SW[6]'],
    note: 'Two 4-bit numbers multiplied out of nothing but tables. It fills a good part of the chip, which is why real FPGAs have ready-made multipliers.',
    text: `module multiply (
  input  wire [7:0] SW,   // two 4-bit numbers
  output wire [7:0] LED
);
  assign LED = SW[3:0] * SW[7:4];
endmodule
`,
  },
];
