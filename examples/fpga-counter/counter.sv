module counter (
  input  logic       clk,
  input  logic       SW,
  output logic [3:0] LED
);
  logic [3:0] count = 0;

  always_ff @(posedge clk)
    if (SW) count <= count + 1;

  assign LED = count;
endmodule
