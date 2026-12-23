module seg7_vhdl
  (input  [3:0] digit,
   output [6:0] seg);
  wire n4;
  wire n6;
  wire n8;
  wire n10;
  wire n12;
  wire n14;
  wire n16;
  wire n18;
  wire n20;
  wire n22;
  wire n24;
  wire n26;
  wire n28;
  wire n30;
  wire n32;
  wire [14:0] n33;
  reg [6:0] n50;
  assign seg = n50; //(module output)
  /*# seg7_vhdl.vhd:21:7 */
  assign n4 = digit == 4'b0000;
  /*# seg7_vhdl.vhd:22:7 */
  assign n6 = digit == 4'b0001;
  /*# seg7_vhdl.vhd:23:7 */
  assign n8 = digit == 4'b0010;
  /*# seg7_vhdl.vhd:24:7 */
  assign n10 = digit == 4'b0011;
  /*# seg7_vhdl.vhd:25:7 */
  assign n12 = digit == 4'b0100;
  /*# seg7_vhdl.vhd:26:7 */
  assign n14 = digit == 4'b0101;
  /*# seg7_vhdl.vhd:27:7 */
  assign n16 = digit == 4'b0110;
  /*# seg7_vhdl.vhd:28:7 */
  assign n18 = digit == 4'b0111;
  /*# seg7_vhdl.vhd:29:7 */
  assign n20 = digit == 4'b1000;
  /*# seg7_vhdl.vhd:30:7 */
  assign n22 = digit == 4'b1001;
  /*# seg7_vhdl.vhd:31:7 */
  assign n24 = digit == 4'b1010;
  /*# seg7_vhdl.vhd:32:7 */
  assign n26 = digit == 4'b1011;
  /*# seg7_vhdl.vhd:33:7 */
  assign n28 = digit == 4'b1100;
  /*# seg7_vhdl.vhd:34:7 */
  assign n30 = digit == 4'b1101;
  /*# seg7_vhdl.vhd:35:7 */
  assign n32 = digit == 4'b1110;
  /*# seg7_vhdl.vhd:20:5 */
  assign n33 = {n32, n30, n28, n26, n24, n22, n20, n18, n16, n14, n12, n10, n8, n6, n4};
  /*# seg7_vhdl.vhd:20:5 */
  always @*
    case (n33)
      15'b100000000000000: n50 = 7'b0000110;
      15'b010000000000000: n50 = 7'b0100001;
      15'b001000000000000: n50 = 7'b1000110;
      15'b000100000000000: n50 = 7'b0000011;
      15'b000010000000000: n50 = 7'b0001000;
      15'b000001000000000: n50 = 7'b0010000;
      15'b000000100000000: n50 = 7'b0000000;
      15'b000000010000000: n50 = 7'b1111000;
      15'b000000001000000: n50 = 7'b0000010;
      15'b000000000100000: n50 = 7'b0010010;
      15'b000000000010000: n50 = 7'b0011001;
      15'b000000000001000: n50 = 7'b0110000;
      15'b000000000000100: n50 = 7'b0100100;
      15'b000000000000010: n50 = 7'b1111001;
      15'b000000000000001: n50 = 7'b1000000;
      default: n50 = 7'b0001110;
    endcase
endmodule

