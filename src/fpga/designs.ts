/** Designs the FPGA page opens with, each in both languages. Ports use the lab's names, so each also runs there. */
export type Lang = 'sv' | 'vhdl';
export interface Design { id: string; title: string; file: string; note: string; on?: string[]; text: Record<Lang, string> }
export const fileName = (d: Design, lang: Lang) => `${d.file}.${lang === 'sv' ? 'sv' : 'vhd'}`;

const LIBS = `library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;
`;

export const DESIGNS: Design[] = [
  {
    id: 'fpga-counter', title: 'Counter', file: 'counter', on: ['SW'],
    note: 'Four flip-flops, five tables. The top bit depends on five signals, one more than a table can take, so it needs two. Make count eight bits wide and watch the slowest path grow.',
    text: {
      sv: `module counter (
  input  logic       clk,
  input  logic       SW,
  output logic [3:0] LED
);
  logic [3:0] count = 0;

  always_ff @(posedge clk)
    if (SW) count <= count + 1;

  assign LED = count;
endmodule
`,
      vhdl: `${LIBS}
entity counter is
  port (
    clk : in  std_logic;
    SW  : in  std_logic;
    LED : out std_logic_vector(3 downto 0)
  );
end entity;

architecture rtl of counter is
  signal count : unsigned(3 downto 0) := (others => '0');
begin
  process (clk) begin
    if rising_edge(clk) then
      if SW = '1' then
        count <= count + 1;
      end if;
    end if;
  end process;

  LED <= std_logic_vector(count);
end architecture;
`,
    },
  },
  {
    id: 'fpga-traffic', title: 'Traffic light', file: 'traffic',
    note: 'A state machine. Two flip-flops hold the state, and small tables decide the next state and which lamp is lit.',
    text: {
      sv: `module traffic (
  input  logic       clk,
  output logic [2:0] LED   // red, amber, green
);
  typedef enum logic [1:0] {RED, GREEN1, GREEN2, AMBER} state_t;
  state_t state = RED;

  always_ff @(posedge clk)
    unique case (state)
      RED:    state <= GREEN1;
      GREEN1: state <= GREEN2;
      GREEN2: state <= AMBER;
      AMBER:  state <= RED;
    endcase

  assign LED[2] = state == RED;
  assign LED[1] = state == AMBER;
  assign LED[0] = state == GREEN1 || state == GREEN2;
endmodule
`,
      vhdl: `library ieee;
use ieee.std_logic_1164.all;

entity traffic is
  port (
    clk : in  std_logic;
    LED : out std_logic_vector(2 downto 0)  -- red, amber, green
  );
end entity;

architecture rtl of traffic is
  type state_t is (RED, GREEN1, GREEN2, AMBER);
  signal state : state_t := RED;
begin
  process (clk) begin
    if rising_edge(clk) then
      case state is
        when RED    => state <= GREEN1;
        when GREEN1 => state <= GREEN2;
        when GREEN2 => state <= AMBER;
        when AMBER  => state <= RED;
      end case;
    end if;
  end process;

  LED(2) <= '1' when state = RED else '0';
  LED(1) <= '1' when state = AMBER else '0';
  LED(0) <= '1' when state = GREEN1 or state = GREEN2 else '0';
end architecture;
`,
    },
  },
  {
    id: 'fpga-alu', title: '2-bit ALU', file: 'alu', on: ['SW[0]', 'SW[2]', 'SW[3]', 'BTN'],
    note: 'No clock and no flip-flops, only tables. Click the pins to change the numbers. BTN chooses between adding and AND.',
    text: {
      sv: `module alu (
  input  logic [3:0] SW,   // two 2-bit numbers
  input  logic       BTN,  // 1 adds, 0 is bitwise and
  output logic [2:0] LED   // zero, then the result
);
  logic [1:0] a, b, y;
  assign a = SW[1:0];
  assign b = SW[3:2];

  always_comb
    if (BTN) y = a + b;
    else     y = a & b;

  assign LED = {y == 0, y};
endmodule
`,
      vhdl: `${LIBS}
entity alu is
  port (
    SW  : in  std_logic_vector(3 downto 0);  -- two 2-bit numbers
    BTN : in  std_logic;                     -- 1 adds, 0 is bitwise and
    LED : out std_logic_vector(2 downto 0)   -- zero, then the result
  );
end entity;

architecture rtl of alu is
  signal a, b, y : unsigned(1 downto 0);
begin
  a <= unsigned(SW(1 downto 0));
  b <= unsigned(SW(3 downto 2));
  y <= a + b when BTN = '1' else a and b;

  LED(2) <= '1' when y = 0 else '0';
  LED(1 downto 0) <= std_logic_vector(y);
end architecture;
`,
    },
  },
  {
    id: 'fpga-uart', title: 'Serial sender', file: 'sender', on: ['BTN'],
    note: 'Loads the letter S with a start and a stop bit, then shifts it out one bit per clock, the way a serial port does.',
    text: {
      sv: `module sender (
  input  logic clk,
  input  logic BTN,       // send again when idle
  output logic LED,       // busy
  output logic uart_tx
);
  logic [9:0] frame = '1;
  logic [3:0] left  = 0;
  logic       busy;
  assign busy = left != 0;

  always_ff @(posedge clk)
    if (busy) begin
      frame <= {1'b1, frame[9:1]};
      left  <= left - 1;
    end else if (BTN) begin
      frame <= {1'b1, 8'h53, 1'b0};  // stop, "S", start
      left  <= 10;
    end

  assign uart_tx = frame[0];
  assign LED = busy;
endmodule
`,
      vhdl: `${LIBS}
entity sender is
  port (
    clk     : in  std_logic;
    BTN     : in  std_logic;  -- send again when idle
    LED     : out std_logic;  -- busy
    uart_tx : out std_logic
  );
end entity;

architecture rtl of sender is
  signal frame : std_logic_vector(9 downto 0) := (others => '1');
  signal left  : unsigned(3 downto 0) := (others => '0');
begin
  process (clk) begin
    if rising_edge(clk) then
      if left /= 0 then
        frame <= '1' & frame(9 downto 1);
        left  <= left - 1;
      elsif BTN = '1' then
        frame <= '1' & x"53" & '0';  -- stop, "S", start
        left  <= to_unsigned(10, 4);
      end if;
    end if;
  end process;

  uart_tx <= frame(0);
  LED <= '1' when left /= 0 else '0';
end architecture;
`,
    },
  },
  {
    id: 'fpga-dice', title: 'Dice', file: 'dice', on: ['BTN'],
    note: 'Hold BTN to roll: the count runs from 1 to 6 and stops wherever you let go.',
    text: {
      sv: `module dice (
  input  logic       clk,
  input  logic       BTN,
  output logic [2:0] LED
);
  logic [2:0] face = 1;

  always_ff @(posedge clk)
    if (BTN) begin
      if (face == 6) face <= 1;
      else           face <= face + 1;
    end

  assign LED = face;
endmodule
`,
      vhdl: `${LIBS}
entity dice is
  port (
    clk : in  std_logic;
    BTN : in  std_logic;
    LED : out std_logic_vector(2 downto 0)
  );
end entity;

architecture rtl of dice is
  signal face : unsigned(2 downto 0) := "001";
begin
  process (clk) begin
    if rising_edge(clk) then
      if BTN = '1' then
        if face = 6 then
          face <= "001";
        else
          face <= face + 1;
        end if;
      end if;
    end if;
  end process;

  LED <= std_logic_vector(face);
end architecture;
`,
    },
  },
  {
    id: 'fpga-multiply', title: 'Multiplier', file: 'multiply', on: ['SW[0]', 'SW[1]', 'SW[2]', 'SW[4]', 'SW[6]'],
    note: 'Two 4-bit numbers multiplied out of nothing but tables. It fills a good part of the chip, which is why real FPGAs have ready-made multipliers.',
    text: {
      sv: `module multiply (
  input  logic [7:0] SW,   // two 4-bit numbers
  output logic [7:0] LED
);
  assign LED = SW[3:0] * SW[7:4];
endmodule
`,
      vhdl: `${LIBS}
entity multiply is
  port (
    SW  : in  std_logic_vector(7 downto 0);  -- two 4-bit numbers
    LED : out std_logic_vector(7 downto 0)
  );
end entity;

architecture rtl of multiply is
begin
  LED <= std_logic_vector(unsigned(SW(3 downto 0)) * unsigned(SW(7 downto 4)));
end architecture;
`,
    },
  },
];

/** A place to start from nothing. */
export const BLANK: Record<Lang, string> = {
  sv: `module mine (
  input  logic       clk,
  input  logic [3:0] SW,
  output logic [3:0] LED
);
  // Your turn. Anything here is built as you type.
  assign LED = ~SW;
endmodule
`,
  vhdl: `${LIBS}
entity mine is
  port (
    clk : in  std_logic;
    SW  : in  std_logic_vector(3 downto 0);
    LED : out std_logic_vector(3 downto 0)
  );
end entity;

architecture rtl of mine is
begin
  -- Your turn. Anything here is built as you type.
  LED <= not SW;
end architecture;
`,
};
