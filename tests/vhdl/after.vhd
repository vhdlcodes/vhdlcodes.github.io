--sort
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity tb is end;
architecture sim of tb is signal clk, a, b, y, z, n, dv : std_logic := '0'; signal v, w : std_logic_vector(3 downto 0) := "0000"; signal run : std_logic := '1'; signal c, seen : integer := 0;
begin
 clk <= not clk after 5 ns when run = '1' else '0';
 y <= a xor b after 3 ns; n <= not a after 1 ns; z <= n and a after 0.5 ns; w <= v after 2 ns;
 process (clk) begin if rising_edge(clk) then c <= c + 1; dv <= '1' after 4 ns; else dv <= '0'; end if; end process;
 process begin wait for 10 ns; seen <= seen + 1; if clk = '1' then report "hi " & integer'image(now / 1 ns) & " " & integer'image(c); else report "lo " & integer'image(now / 1 ns) & " " & integer'image(c); end if; if seen = 30 then wait; end if; end process;
 process (y, z, n, w, dv, clk) begin report "ev " & integer'image(now / 1 ns) & " " & to_string(y) & to_string(z) & to_string(n) & to_string(w) & to_string(dv) & to_string(clk); end process;
 process variable l : unsigned(15 downto 0) := x"BEEF"; begin
  for i in 0 to 400 loop l := l(14 downto 0) & (l(15) xor l(13) xor l(12) xor l(10)); a <= l(0); if l(3) = '1' then b <= not b; end if; if l(5 downto 4) = "11" then v <= std_logic_vector(l(9 downto 6)); end if;
   if l(1) = '1' then wait for 1 ns; elsif l(2) = '1' then wait for 2 ns; else wait for 0.5 ns; end if; end loop; run <= '0'; wait; end process;
end;
