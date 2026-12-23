library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity counter is generic (W : positive := 4; MAXV : natural := 9);
port (clk, rst, en : in std_logic; q : out std_logic_vector(W-1 downto 0); tc : out std_logic); end;
architecture rtl of counter is signal c : unsigned(W-1 downto 0) := (others => '0');
begin
 process(clk, rst) begin
  if rst = '1' then c <= (others => '0');
  elsif rising_edge(clk) then
   if en = '1' then if c = MAXV then c <= (others => '0'); else c <= c + 1; end if; end if;
  end if;
 end process;
 q <= std_logic_vector(c); tc <= '1' when c = MAXV and en = '1' else '0';
end;
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity tb is end;
architecture sim of tb is signal clk : std_logic := '0'; signal rst, en, tc, tc2 : std_logic; signal q : std_logic_vector(3 downto 0); signal q2 : std_logic_vector(5 downto 0);
 signal done : boolean := false;
begin
 clk <= not clk after 5 ns when not done else '0';
 u1 : entity work.counter port map (clk, rst, en, q, tc);
 u2 : entity work.counter generic map (W => 6, MAXV => 40) port map (clk => clk, rst => rst, en => tc, q => q2, tc => tc2);
 process begin
  rst <= '1'; en <= '0'; wait for 12 ns; rst <= '0'; en <= '1';
  for i in 0 to 150 loop wait until rising_edge(clk);
   report "i=" & integer'image(i) & " q=" & to_string(q) & " q2=" & to_string(q2) & " tc=" & std_logic'image(tc);
   if i = 60 then en <= '0'; elsif i = 65 then en <= '1'; end if;
  end loop;
  done <= true; wait;
 end process;
end;
