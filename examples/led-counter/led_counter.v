// LED counter: the LEDs count up in binary.
// Press Build. Flip a switch to invert its LED, or hold BTN1 to pause.
// "count" in the waveform is the full counter; the LEDs show bits 14-17.
module led_counter (
  input  wire       clk,        // 10 MHz
  input  wire [3:0] SW,         // slide switches
  input  wire [3:0] BTN,        // push buttons
  output wire [3:0] LD          // LEDs
);
  reg [23:0] count = 24'd0;

  always @(posedge clk) begin
    if (!BTN[1])
      count <= count + 24'd1;
  end

  assign LD = count[17:14] ^ SW;

  initial $display("led_counter: running on the bench clock");
endmodule
