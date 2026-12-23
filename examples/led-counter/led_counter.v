// LED counter — real simulation.
// Press Build, then Run: LD counts up in binary, XORed with the
// slide switches. Flip SW and watch the pattern change; hold BTN1
// to pause the count. The counter is in the waveform viewer —
// plot it as analog step and watch the ramp.
module led_counter (
  input  wire       clk,        // 10 MHz bench clock (scaled)
  input  wire [3:0] SW,         // slide switches
  input  wire [3:0] BTN,        // push buttons (BTN0 = board reset)
  output wire [3:0] LD          // discrete LEDs
);
  reg [23:0] count = 24'd0;

  always @(posedge clk) begin
    if (!BTN[1])
      count <= count + 24'd1;
  end

  assign LD = count[17:14] ^ SW;

  initial $display("led_counter: running on the bench clock");
endmodule
