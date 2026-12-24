module alu (
  input  logic [3:0] SW,   // two 2-bit numbers
  input  logic       BTN,  // 1 adds, 0 is bitwise and
  output logic [2:0] LED   // zero, then the result
);
  logic [1:0] a, b, y;
  assign a = SW[1:0];
  assign b = SW[3:2];

  always_comb
    if (BTN) y = a + b;
    else     y = a & b;

  assign LED = {y == 0, y};
endmodule
