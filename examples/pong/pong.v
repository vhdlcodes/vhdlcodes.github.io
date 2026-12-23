// Pong: a game whose picture is made by logic, one pixel per clock.
// The switches set the height of your paddle, on the left. Press Build,
// then "Frame 2", "Frame 3"... under the monitor to watch the ball move.
// With SW at 0 your paddle is too high and the ball gets past: the court
// turns red. Set SW to 6 (SW2 and SW1 on) and play it back.
module pong (
  input  wire       clk,        // one clock per pixel
  input  wire [3:0] SW,
  output wire       vga_hs,
  output wire       vga_vs,
  output wire [3:0] vga_r,
  output wire [3:0] vga_g,
  output wire [3:0] vga_b
);
  localparam BALL = 16, PADDLE = 96;   // sizes in pixels: change them
  localparam LEFT = 48, RIGHT = 568;   // where the ball meets a paddle
  localparam DX = 40, DY = 24;         // how far the ball moves per frame

  // Which pixel is being drawn: 640 x 480 inside an 800 x 525 scan.
  reg [9:0] h = 0, v = 0;
  wire line_end  = (h == 799);
  wire frame_end = line_end && (v == 524);
  always @(posedge clk) begin
    h <= line_end ? 10'd0 : h + 10'd1;
    if (line_end) v <= (v == 524) ? 10'd0 : v + 10'd1;
  end
  assign vga_hs = ~(h >= 656 && h < 752);
  assign vga_vs = ~(v >= 490 && v < 492);

  // The game moves once per frame.
  reg [9:0] ball_x = 208, ball_y = 120;
  reg       go_right = 0, go_down = 1, missed = 0;
  wire [9:0] you   = SW * 10'd25;                       // top of your paddle
  wire [9:0] robot = (ball_y < 40)  ? 10'd0
                   : (ball_y > 424) ? 10'd384 : ball_y - 10'd40;
  wire       hit   = (ball_y + BALL > you) && (ball_y < you + PADDLE);

  always @(posedge clk) if (frame_end) begin
    if (missed) begin                                   // serve again
      missed <= 0;  go_right <= 0;  go_down <= 1;
      ball_x <= 208;  ball_y <= 120;
    end else if (!go_right && ball_x <= LEFT && !hit) begin
      missed <= 1;
    end else begin
      if (!go_right && ball_x <= LEFT) begin
        go_right <= 1;  ball_x <= ball_x + DX;
      end else if (go_right && ball_x >= RIGHT) begin
        go_right <= 0;  ball_x <= ball_x - DX;
      end else
        ball_x <= go_right ? ball_x + DX : ball_x - DX;

      if (go_down && ball_y >= 456) begin
        go_down <= 0;  ball_y <= ball_y - DY;
      end else if (!go_down && ball_y < DY) begin
        go_down <= 1;  ball_y <= ball_y + DY;
      end else
        ball_y <= go_down ? ball_y + DY : ball_y - DY;
    end
  end

  // Paint: is this pixel inside the ball, a paddle or the net?
  wire visible = (h < 640) && (v < 480);
  wire ball  = (h >= ball_x) && (h < ball_x + BALL) && (v >= ball_y) && (v < ball_y + BALL);
  wire left  = (h >= 32)  && (h < 48)  && (v >= you)   && (v < you + PADDLE);
  wire right = (h >= 584) && (h < 600) && (v >= robot) && (v < robot + PADDLE);
  wire net   = (h >= 318) && (h < 322) && v[4];
  wire [11:0] colour = !visible ? 12'h000
                     : ball     ? 12'hFFF
                     : left     ? 12'h2EC
                     : right    ? 12'hFB4
                     : net      ? 12'h567
                     : missed   ? 12'h922 : 12'h123;
  assign {vga_r, vga_g, vga_b} = colour;
endmodule
