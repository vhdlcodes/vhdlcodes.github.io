module alu (
  input  wire [3:0] SW,   // two 2-bit numbers
  input  wire       BTN,  // 1 adds, 0 is bitwise and
  output wire [2:0] LED
);
  wire [1:0] a = SW[1:0];
  wire [1:0] b = SW[3:2];
  wire [1:0] y = BTN ? a + b : a & b;

  assign LED = {y == 0, y};
endmodule
