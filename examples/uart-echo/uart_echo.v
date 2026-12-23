// UART echo — real simulation.
// Build + Run, click the terminal, and type. Every byte you send
// over the bench UART link is echoed back by this design, and the
// LEDs show the low nibble of the last byte received.
// Bench link: 1 Mbaud (10 MHz bench clock / 10 clocks per bit).
module uart_echo #(
  parameter CLKS_PER_BIT = 10
) (
  input  wire       clk,
  input  wire       uart_rx,
  output reg        uart_tx,
  output reg  [3:0] LD
);
  // ---- Receiver ----
  reg [7:0] rx_byte;
  reg       rx_done;
  reg [2:0] rx_state;
  reg [15:0] rx_count;
  reg [2:0] rx_bit;
  reg rx_sync1, rx_sync2;

  always @(posedge clk) begin
    rx_sync1 <= uart_rx;
    rx_sync2 <= rx_sync1;
    rx_done <= 1'b0;
    case (rx_state)
      0: if (!rx_sync2) begin rx_state <= 1; rx_count <= 0; end
      1: if (rx_count == CLKS_PER_BIT/2) begin
           rx_count <= 0; rx_bit <= 0; rx_state <= 2;
         end else rx_count <= rx_count + 1;
      2: if (rx_count == CLKS_PER_BIT-1) begin
           rx_count <= 0;
           rx_byte[rx_bit] <= rx_sync2;
           if (rx_bit == 7) rx_state <= 3;
           else rx_bit <= rx_bit + 1;
         end else rx_count <= rx_count + 1;
      3: if (rx_count == CLKS_PER_BIT-1) begin
           rx_count <= 0; rx_state <= 0; rx_done <= 1'b1;
         end else rx_count <= rx_count + 1;
      default: rx_state <= 0;
    endcase
  end

  // ---- Transmitter (echo) ----
  reg [9:0] tx_shift;
  reg [3:0] tx_bits;
  reg [15:0] tx_count;
  reg tx_busy;

  initial begin
    uart_tx = 1'b1;
    tx_busy = 1'b0;
    LD = 4'b0;
    $display("uart_echo: type in the terminal, I echo it back");
  end

  always @(posedge clk) begin
    if (!tx_busy && rx_done) begin
      tx_shift <= {1'b1, rx_byte, 1'b0};
      tx_bits <= 4'd10;
      tx_count <= 0;
      tx_busy <= 1'b1;
      LD <= rx_byte[3:0];
    end else if (tx_busy) begin
      if (tx_count == CLKS_PER_BIT-1) begin
        tx_count <= 0;
        uart_tx <= tx_shift[0];
        tx_shift <= {1'b1, tx_shift[9:1]};
        tx_bits <= tx_bits - 1;
        if (tx_bits == 1) tx_busy <= 1'b0;
      end else begin
        tx_count <= tx_count + 1;
      end
    end
  end
endmodule
