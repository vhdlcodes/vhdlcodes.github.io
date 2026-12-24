/**
 * Versions of the FPGA page's designs for the lab, where the clock is far
 * too fast to watch. Same logic, stepped once every 2048 clocks. Designs
 * that are not listed here go to the lab as they are.
 */
import type { Lang } from './designs';

const slowSv = `  // One tick every 2048 clocks, slow enough to watch.
  logic [10:0] pre = 0;
  logic        tick;
  always_ff @(posedge clk) pre <= pre + 1;
  assign tick = &pre;
`;
const head = (name: string, ports: string) => `library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;

entity ${name} is
  port (
    clk : in  std_logic;
${ports}
  );
end entity;
`;
const slowVhdl = `  -- One tick every 2048 clocks, slow enough to watch.
  signal pre  : unsigned(10 downto 0) := (others => '0');
  signal tick : std_logic;`;
const runVhdl = `  process (clk) begin
    if rising_edge(clk) then
      pre <= pre + 1;
    end if;
  end process;
  tick <= '1' when pre = 2047 else '0';`;
const switches = `    SW  : in  std_logic_vector(3 downto 0);
    LED : out std_logic_vector(3 downto 0)`;

export const LAB_DESIGNS: Record<string, { name: string; file: string; text: Record<Lang, string> }> = {
  'fpga-counter': {
    name: '4-bit counter', file: 'counter',
    text: {
      sv: `// 4-bit counter. SW0 up = count, down = hold.
module counter (
  input  logic       clk,
  input  logic [3:0] SW,
  output logic [3:0] LED
);
${slowSv}
  logic [3:0] count = 0;
  always_ff @(posedge clk)
    if (tick && SW[0]) count <= count + 1;

  assign LED = count;
endmodule
`,
      vhdl: `-- 4-bit counter. SW0 up = count, down = hold.
${head('counter', switches)}
architecture rtl of counter is
${slowVhdl}
  signal count : unsigned(3 downto 0) := (others => '0');
begin
${runVhdl}

  process (clk) begin
    if rising_edge(clk) then
      if tick = '1' and SW(0) = '1' then
        count <= count + 1;
      end if;
    end if;
  end process;

  LED <= std_logic_vector(count);
end architecture;
`,
    },
  },
  'fpga-traffic': {
    name: 'Traffic light', file: 'traffic',
    text: {
      sv: `// Traffic light: red, green for two ticks, amber, red ...
// LED2 = red, LED1 = amber, LED0 = green.
module traffic (
  input  logic       clk,
  output logic [2:0] LED
);
${slowSv}
  typedef enum logic [1:0] {RED, GREEN1, GREEN2, AMBER} state_t;
  state_t state = RED;

  always_ff @(posedge clk)
    if (tick)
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
      vhdl: `-- Traffic light: red, green for two ticks, amber, red ...
-- LED2 = red, LED1 = amber, LED0 = green.
${head('traffic', '    LED : out std_logic_vector(2 downto 0)')}
architecture rtl of traffic is
${slowVhdl}
  type state_t is (RED, GREEN1, GREEN2, AMBER);
  signal state : state_t := RED;
begin
${runVhdl}

  process (clk) begin
    if rising_edge(clk) then
      if tick = '1' then
        case state is
          when RED    => state <= GREEN1;
          when GREEN1 => state <= GREEN2;
          when GREEN2 => state <= AMBER;
          when AMBER  => state <= RED;
        end case;
      end if;
    end if;
  end process;

  LED(2) <= '1' when state = RED else '0';
  LED(1) <= '1' when state = AMBER else '0';
  LED(0) <= '1' when state = GREEN1 or state = GREEN2 else '0';
end architecture;
`,
    },
  },
  'fpga-uart': {
    name: 'Shift register', file: 'shift',
    text: {
      sv: `// 4-bit shift register, the core of a serial transmitter.
// SW0 is the next bit in; LED0 is the bit going out.
module shift (
  input  logic       clk,
  input  logic [3:0] SW,
  output logic [3:0] LED
);
${slowSv}
  logic [3:0] bits = 0;
  always_ff @(posedge clk)
    if (tick) bits <= {SW[0], bits[3:1]};

  assign LED = bits;
endmodule
`,
      vhdl: `-- 4-bit shift register, the core of a serial transmitter.
-- SW0 is the next bit in; LED0 is the bit going out.
${head('shift', switches)}
architecture rtl of shift is
${slowVhdl}
  signal bits : std_logic_vector(3 downto 0) := (others => '0');
begin
${runVhdl}

  process (clk) begin
    if rising_edge(clk) then
      if tick = '1' then
        bits <= SW(0) & bits(3 downto 1);
      end if;
    end if;
  end process;

  LED <= bits;
end architecture;
`,
    },
  },
};
