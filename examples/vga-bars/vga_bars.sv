// VGA colour bars: 640x480@60 timing generator.
// Real simulation — watch hcount sawtooth in the waveform viewer
// (analog step) and hsync/vsync timing. Monitor shows console tee;
// switch it to Colour bars for the design-output view.
module vga_bars (
  input  logic        clk_25m,
  output logic        vga_hs,
  output logic        vga_vs,
  output logic [3:0]  vga_r,
  output logic [3:0]  vga_g,
  output logic [3:0]  vga_b
);
  logic [9:0] hcount, vcount;
  always_ff @(posedge clk_25m) begin
    if (hcount == 10'd799) begin
      hcount <= '0;
      vcount <= (vcount == 10'd524) ? '0 : vcount + 1;
    end else begin
      hcount <= hcount + 1;
    end
  end

  assign vga_hs = ~((hcount >= 656) && (hcount < 752));
  assign vga_vs = ~((vcount >= 490) && (vcount < 492));

  wire visible = (hcount < 640) && (vcount < 480);
  wire [2:0] bar = hcount[9:7];
  assign {vga_r, vga_g, vga_b} = visible
    ? { {4{bar[2]}}, {4{bar[1]}}, {4{bar[0]}} }
    : 12'h000;
endmodule
