/**
 * Complete, editable versions of the FPGA Explorer designs for the Lab.
 * Same logic as the look-up tables in fabric.ts, with ports named so the
 * Lab board connects them, and the clock slowed down to be visible.
 */
const slow = `  // One tick every 2048 clocks, slow enough to watch.
  reg [10:0] pre = 0;
  always @(posedge clk) pre <= pre + 1;
  wire tick = &pre;
`;

export const LAB_DESIGNS: Record<string, { name: string; file: string; text: string }> = {
  'fpga-counter': {
    name: '4-bit counter', file: 'counter.v',
    text: `// 4-bit counter. SW0 up = count, down = hold.
module counter (
  input  wire       clk,
  input  wire [3:0] SW,
  output wire [3:0] LED
);
${slow}
  reg [3:0] count = 0;
  always @(posedge clk)
    if (tick && SW[0]) count <= count + 1;

  assign LED = count;
endmodule
`,
  },
  'fpga-traffic': {
    name: 'Traffic light', file: 'traffic.v',
    text: `// Traffic light: red, green for two ticks, amber, red ...
// LED2 = red, LED1 = amber, LED0 = green.
module traffic (
  input  wire       clk,
  output wire [2:0] LED
);
${slow}
  localparam RED = 2'b00, GREEN1 = 2'b11, GREEN2 = 2'b10, AMBER = 2'b01;
  reg [1:0] state = RED;

  always @(posedge clk)
    if (tick)
      case (state)
        RED:     state <= GREEN1;
        GREEN1:  state <= GREEN2;
        GREEN2:  state <= AMBER;
        default: state <= RED;
      endcase

  assign LED[2] = (state == RED);
  assign LED[1] = (state == AMBER);
  assign LED[0] = (state == GREEN1) || (state == GREEN2);
endmodule
`,
  },
  'fpga-alu': {
    name: '2-bit ALU', file: 'alu.v',
    text: `// 2-bit ALU. SW[1:0] = a, SW[3:2] = b, BTN0 = op.
// op = 1 adds, op = 0 is bitwise and. LED[1:0] = result, LED2 = zero.
module alu (
  input  wire [3:0] SW,
  input  wire [3:0] BTN,
  output wire [2:0] LED
);
  wire [1:0] a  = SW[1:0];
  wire [1:0] b  = SW[3:2];
  wire       op = BTN[0];

  wire [1:0] sum = op ? a + b : a & b;

  assign LED = {sum == 0, sum};
endmodule
`,
  },
  'fpga-uart': {
    name: 'Shift register', file: 'shift.v',
    text: `// 4-bit shift register, the core of a serial transmitter.
// SW0 is the next bit in; LED0 is the bit going out.
module shift (
  input  wire       clk,
  input  wire [3:0] SW,
  output wire [3:0] LED
);
${slow}
  reg [3:0] shift_reg = 0;
  always @(posedge clk)
    if (tick) shift_reg <= {SW[0], shift_reg[3:1]};

  assign LED = shift_reg;
endmodule
`,
  },
};
