library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;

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
