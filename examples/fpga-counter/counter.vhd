library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;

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
