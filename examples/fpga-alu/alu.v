module alu (input [1:0] a, b, input op, output [1:0] sum, output zero);
  assign sum = op ? a + b : a & b;
  assign zero = sum == 0;
endmodule
