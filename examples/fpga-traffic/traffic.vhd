library ieee;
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
