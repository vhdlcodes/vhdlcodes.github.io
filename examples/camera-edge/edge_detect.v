// Edge detector: the Sobel filter used in cameras and robots, working on
// a stream of pixels. A test picture stands in for the camera.
// Press Build to see the edges. Turn SW0 on to see the picture going in.
module edge_detect (
  input  wire       clk,        // one clock per pixel
  input  wire [3:0] SW,
  output wire       vga_hs,
  output wire       vga_vs,
  output wire [3:0] vga_r,
  output wire [3:0] vga_g,
  output wire [3:0] vga_b
);
  reg [9:0] h = 0, v = 0;       // 640 x 480 inside an 800 x 525 scan
  always @(posedge clk) begin
    h <= (h == 799) ? 10'd0 : h + 10'd1;
    if (h == 799) v <= (v == 524) ? 10'd0 : v + 10'd1;
  end
  assign vga_hs = ~(h >= 656 && h < 752);
  assign vga_vs = ~(v >= 490 && v < 492);
  wire visible = (h < 640) && (v < 480);

  // The picture: a disc and a square on a background that slowly brightens.
  wire signed [11:0] dx = $signed({2'b0, h}) - 12'sd200;
  wire signed [11:0] dy = $signed({2'b0, v}) - 12'sd240;
  wire [23:0] r2 = dx * dx + dy * dy;
  wire disc   = r2 < 24'd12100;                         // radius 110
  wire square = (h >= 380) && (h < 540) && (v >= 160) && (v < 320);
  wire [7:0] pixel = disc ? 8'd220 : square ? 8'd150 : {2'b00, h[9:4]};

  // Two line memories hold the rows above, so three rows arrive together.
  reg [7:0] row1 [0:639];
  reg [7:0] row2 [0:639];
  reg [7:0] a0, a1, a2,  b0, b1, b2,  c0, c1, c2;       // the 3 x 3 window
  always @(posedge clk) if (visible) begin
    a0 <= a1;  a1 <= a2;  a2 <= row2[h];
    b0 <= b1;  b1 <= b2;  b2 <= row1[h];
    c0 <= c1;  c1 <= c2;  c2 <= pixel;
    row2[h] <= row1[h];
    row1[h] <= pixel;
  end

  // Brightness change across (gx) and down (gy); their sizes are added.
  wire signed [11:0] gx = (a2 + 2*b2 + c2) - (a0 + 2*b0 + c0);
  wire signed [11:0] gy = (c0 + 2*c1 + c2) - (a0 + 2*a1 + a2);
  wire [11:0] size = (gx < 0 ? -gx : gx) + (gy < 0 ? -gy : gy);

  localparam THRESHOLD = 100;   // lower it to 3 and the background steps show
  wire full = visible && (h >= 3) && (v >= 2);          // window is full
  wire edge_here = full && (size > THRESHOLD);

  wire [3:0] grey = visible ? pixel[7:4] : 4'd0;
  assign vga_r = SW[0] ? grey : {4{edge_here}};
  assign vga_g = SW[0] ? grey : {4{edge_here}};
  assign vga_b = SW[0] ? grey : {4{edge_here}};
endmodule
