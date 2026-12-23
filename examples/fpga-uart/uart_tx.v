module uart_tx (input clk, input data, output tx);
  reg [3:0] shift;
  always @(posedge clk) shift <= {data, shift[3:1]};
  assign tx = shift[0];
endmodule
