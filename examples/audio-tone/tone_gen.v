// Tone generator: a sine wave made from a counter and a table.
// Each clock adds a step to "phase". A bigger step goes round the table
// faster, so the pitch is higher: step = frequency * 2^32 / clock.
// Look at "sample" in the waveform, then change SW to pick another note.
module tone_gen (
  input  wire       clk,        // 10 MHz
  input  wire [3:0] SW,
  output wire [3:0] LD,
  output reg        pwm = 0     // one pin; an RC filter turns it into sound
);
  localparam real CLOCK = 10_000_000.0;
  localparam [31:0] A4 = 440.000 * 4294967296.0 / CLOCK;
  localparam [31:0] C5 = 523.251 * 4294967296.0 / CLOCK;
  localparam [31:0] E5 = 659.255 * 4294967296.0 / CLOCK;
  localparam [31:0] A5 = 880.000 * 4294967296.0 / CLOCK;

  wire [31:0] step = (SW[1:0] == 0) ? A4 :
                     (SW[1:0] == 1) ? C5 :
                     (SW[1:0] == 2) ? E5 : A5;

  reg [7:0] sine [0:255];       // one full turn of the sine wave
  integer i;
  initial for (i = 0; i < 256; i = i + 1)
    sine[i] = $rtoi(128.5 + 127.0 * $sin(6.283185307 * i / 256.0));

  reg [31:0] phase  = 0;
  reg [7:0]  sample = 128;
  reg [7:0]  ramp   = 0;
  always @(posedge clk) begin
    phase  <= phase + step;
    sample <= sine[phase[31:24]];
    ramp   <= ramp + 8'd1;
    pwm    <= (ramp < sample);  // on for longer when the wave is higher
  end

  assign LD = 4'd1 << SW[1:0];  // which note is playing
endmodule
