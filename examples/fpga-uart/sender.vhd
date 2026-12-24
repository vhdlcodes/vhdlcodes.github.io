library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;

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
