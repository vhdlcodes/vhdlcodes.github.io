// VGA colour bars: a 640 x 480 picture, drawn by your own logic.
// Press Build and the monitor shows the frame these pins produce.
// Flip SW0, SW1 or SW2 to swap the bars around, then change the code:
// try vcount instead of hcount, or (hcount ^ vcount) for a pattern.
module vga_bars (
  input  logic        clk_25m,   // one clock per pixel
  input  logic [2:0]  SW,
  output logic        vga_hs,
  output logic        vga_vs,
  output logic [3:0]  vga_r,
  output logic [3:0]  vga_g,
  output logic [3:0]  vga_b
);
  // Counters need a start value. Without one they stay undefined for ever.
  logic [9:0] hcount = 0;        // 0..799, the visible part is 0..639
  logic [9:0] vcount = 0;        // 0..524, the visible part is 0..479

  always_ff @(posedge clk_25m) begin
    if (hcount == 10'd799) begin
      hcount <= 10'd0;
      vcount <= (vcount == 10'd524) ? 10'd0 : vcount + 10'd1;
    end else begin
      hcount <= hcount + 10'd1;
    end
  end

  // Sync pulses tell the monitor where a line and a frame begin.
  assign vga_hs = ~((hcount >= 656) && (hcount < 752));
  assign vga_vs = ~((vcount >= 490) && (vcount < 492));

  // Eight bars, 80 pixels each: white, yellow, cyan, green,
  // magenta, red, blue, black.
  wire       visible = (hcount < 640) && (vcount < 480);
  wire [2:0] bar     = hcount / 80;
  wire [2:0] colour  = ~bar ^ SW;   // { green, red, blue }

  assign vga_g = {4{visible & colour[2]}};
  assign vga_r = {4{visible & colour[1]}};
  assign vga_b = {4{visible & colour[0]}};
endmodule
