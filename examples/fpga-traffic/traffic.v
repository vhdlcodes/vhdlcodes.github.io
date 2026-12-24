module traffic (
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
