module sender (
  input  logic clk,
  input  logic BTN,       // send again when idle
  output logic LED,       // busy
  output logic uart_tx
);
  logic [9:0] frame = '1;
  logic [3:0] left  = 0;
  logic       busy;
  assign busy = left != 0;

  always_ff @(posedge clk)
    if (busy) begin
      frame <= {1'b1, frame[9:1]};
      left  <= left - 1;
    end else if (BTN) begin
      frame <= {1'b1, 8'h53, 1'b0};  // stop, "S", start
      left  <= 10;
    end

  assign uart_tx = frame[0];
  assign LED = busy;
endmodule
