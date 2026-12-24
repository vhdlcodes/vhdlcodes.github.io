module sender (
  input  wire clk,
  input  wire BTN,        // send again when idle
  output wire LED,        // busy
  output wire uart_tx
);
  reg [9:0] frame = 10'b11_1111_1111;
  reg [3:0] left  = 0;
  wire busy = left != 0;

  always @(posedge clk)
    if (!busy) begin
      if (BTN) begin
        frame <= {1'b1, 8'h53, 1'b0};  // stop, "S", start
        left  <= 10;
      end
    end else begin
      frame <= {1'b1, frame[9:1]};
      left  <= left - 1;
    end

  assign uart_tx = frame[0];
  assign LED = busy;
endmodule
