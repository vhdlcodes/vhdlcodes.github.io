-- Clock divider (VHDL) — translated example.
-- This curated VHDL was translated ahead of time and the
-- translation simulates for real. Editing this VHDL will not
-- run yet: in-browser VHDL is still in preview.
-- Bench-scaled tap: LEDR shows count(19 downto 10) so the pattern
-- moves visibly on the scaled bench clock. Flip SW to XOR the LEDs.
library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;

entity clock_divider is
  port (
    CLOCK_50 : in  std_logic;
    SW       : in  std_logic_vector(9 downto 0);
    KEY      : in  std_logic_vector(3 downto 0);
    LEDR     : out std_logic_vector(9 downto 0);
    HEX0     : out std_logic_vector(6 downto 0)
  );
end entity;

architecture rtl of clock_divider is
  signal count : unsigned(25 downto 0) := (others => '0');
begin
  process (CLOCK_50)
  begin
    if rising_edge(CLOCK_50) then
      count <= count + 1;
    end if;
  end process;

  LEDR <= std_logic_vector(count(19 downto 10)) xor SW;
  HEX0 <= (others => '1');
end architecture;
