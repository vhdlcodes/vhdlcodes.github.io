library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity tb is end;
architecture sim of tb is signal clk, gclk : std_logic := '0'; signal d, q1, q2, q3 : integer := 0; signal x, y, u : std_logic; signal v : std_logic_vector(3 downto 0); signal sel : std_logic_vector(1 downto 0) := "00"; signal m : std_logic; signal bus4 : std_logic_vector(3 downto 0); signal g : std_logic_vector(7 downto 0);
begin
 gclk <= clk;
 process(clk) begin if rising_edge(clk) then d <= d + 1; q1 <= d; end if; end process;
 process(gclk) begin if rising_edge(gclk) then q2 <= d; end if; end process;
 process(clk) variable t : integer := 0; begin if falling_edge(clk) then t := t + d; q3 <= t; t := t + 1; end if; end process;
 process(all) begin case sel is when "00" => m <= v(0); when "01" => m <= v(1); when "10" | "11" => m <= v(2); when others => m <= 'X'; end case; end process;
 with sel select bus4 <= "0001" when "00", "0010" when "01", "0100" when "10", "1000" when others;
 gen : for i in 0 to 7 generate a : if i mod 2 = 0 generate g(i) <= v(i/2); end generate; b : if i mod 2 = 1 generate g(i) <= not v(i/2); end generate; end generate;
 u <= x and y; 
 process begin
  wait for 1 ns; report "init " & to_string(x) & to_string(u) & to_string(v) & to_string(m) & to_string(bus4) & to_string(g);
  x <= '0'; wait for 1 ns; report to_string(u); x <= '1'; y <= '1'; wait for 0 ns; report "same " & to_string(u); wait for 0 ns; report "next " & to_string(u);
  for i in 0 to 20 loop v <= std_logic_vector(to_unsigned(i mod 16, 4)); sel <= std_logic_vector(to_unsigned(i mod 4, 2)); clk <= '1'; wait for 3 ns; report integer'image(d) & " " & integer'image(q1) & " " & integer'image(q2) & " " & integer'image(q3) & to_string(m) & to_string(bus4) & to_string(g); clk <= '0'; wait for 3 ns; report integer'image(q3); end loop;
  outer: for i in 0 to 5 loop for j in 0 to 5 loop next outer when j > i; exit outer when i = 4; if (i + j) mod 2 = 0 then next; end if; report "ij" & integer'image(i*10+j); end loop; end loop;
  assert d = 3 report "assert msg" severity warning; wait;
 end process;
end;
