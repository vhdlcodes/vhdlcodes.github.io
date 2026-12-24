module traffic (
  input  logic       clk,
  output logic [2:0] LED   // red, amber, green
);
  typedef enum logic [1:0] {RED, GREEN1, GREEN2, AMBER} state_t;
  state_t state = RED;

  always_ff @(posedge clk)
    unique case (state)
      RED:    state <= GREEN1;
      GREEN1: state <= GREEN2;
      GREEN2: state <= AMBER;
      AMBER:  state <= RED;
    endcase

  assign LED[2] = state == RED;
  assign LED[1] = state == AMBER;
  assign LED[0] = state == GREEN1 || state == GREEN2;
endmodule
