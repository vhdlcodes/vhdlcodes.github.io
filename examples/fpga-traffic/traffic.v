module traffic (input clk, input tick, output red, amber, green);
  reg [1:0] state;
  always @(posedge clk) if (tick) state <= state + 1;
  assign red = state == 0;
  assign amber = state == 1;
  assign green = state >= 2;
endmodule
