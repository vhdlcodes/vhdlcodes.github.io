module counter (
  input  wire       clk,
  input  wire       SW,
  output wire [3:0] LED
);
  reg [3:0] count = 0;

  always @(posedge clk)
    if (SW) count <= count + 1;

  assign LED = count;
endmodule
