module clock_divider
  (input  CLOCK_50,
   input  [9:0] SW,
   input  [3:0] KEY,
   output [9:0] LEDR,
   output [6:0] HEX0);
  reg [25:0] count;
  wire [25:0] n7;
  wire [9:0] n10;
  wire [9:0] n11;
  localparam [6:0] n12 = 7'b1111111;
  reg [25:0] n13;
  assign LEDR = n11; //(module output)
  assign HEX0 = n12; //(module output)
  /*# clock_divider.vhd:22:10 */
  always @*
    count = n13; // (isignal)
  initial
    count = 26'b00000000000000000000000000;
  /*# clock_divider.vhd:27:22 */
  assign n7 = count + 26'b00000000000000000000000001;
  /*# clock_divider.vhd:31:33 */
  assign n10 = count[19:10]; // extract
  /*# clock_divider.vhd:31:49 */
  assign n11 = n10 ^ SW;
  /*# clock_divider.vhd:26:5 */
  always @(posedge CLOCK_50)
    n13 <= n7;
  initial
    n13 = 26'b00000000000000000000000000;
endmodule

