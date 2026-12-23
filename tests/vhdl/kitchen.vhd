library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity fifo is generic (AW : natural := 3; DW : natural := 8); port (clk, rst, wr, rd : in std_logic; din : in std_logic_vector(DW-1 downto 0); dout : out std_logic_vector(DW-1 downto 0); full, empty : out std_logic; level : out integer range 0 to 2**AW); end;
architecture rtl of fifo is type ram_t is array (natural range <>) of std_logic_vector(DW-1 downto 0); signal ram : ram_t(0 to 2**AW-1); signal wp, rp : unsigned(AW downto 0) := (others => '0'); signal f, e : std_logic;
begin
 process (clk) begin if rising_edge(clk) then
   if rst = '1' then wp <= (others => '0'); rp <= (others => '0');
   else if wr = '1' and f = '0' then ram(to_integer(wp(AW-1 downto 0))) <= din; wp <= wp + 1; end if;
     if rd = '1' and e = '0' then rp <= rp + 1; end if; end if;
   dout <= ram(to_integer(rp(AW-1 downto 0)));
 end if; end process;
 f <= '1' when wp(AW) /= rp(AW) and wp(AW-1 downto 0) = rp(AW-1 downto 0) else '0'; e <= '1' when wp = rp else '0'; full <= f; empty <= e; level <= to_integer(wp - rp);
end;
library ieee; use ieee.std_logic_1164.all;
entity fa is port (a, b, c : in std_logic; s, co : out std_logic); end;
architecture d of fa is begin s <= a xor b xor c; co <= (a and b) or (c and (a xor b)); end;
library ieee; use ieee.std_logic_1164.all;
entity ripple is generic (N : integer); port (a, b : in std_logic_vector(N-1 downto 0); s : out std_logic_vector(N downto 0)); end;
architecture st of ripple is signal c : std_logic_vector(N downto 0); begin c(0) <= '0'; g : for i in a'range generate u : entity work.fa port map (a => a(i), b => b(i), c => c(i), s => s(i), co => c(i+1)); end generate; s(N) <= c(N); end;
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity tb is end;
architecture sim of tb is signal clk, rst, wr, rd, full, empty : std_logic := '0'; signal din, dout : std_logic_vector(7 downto 0) := x"00"; signal lvl : integer range 0 to 8; signal sum : std_logic_vector(8 downto 0); signal act : boolean := true;
begin
 clk <= not clk after 5 ns when act; f : entity work.fifo port map (clk => clk, rst => rst, wr => wr, rd => rd, din => din, dout => dout, full => full, empty => empty, level => lvl);
 r : entity work.ripple generic map (8) port map (din, dout, sum);
 process variable l : unsigned(15 downto 0) := x"1234"; begin rst <= '1'; wait until rising_edge(clk); rst <= '0';
  for i in 0 to 300 loop l := l(14 downto 0) & (l(15) xor l(13) xor l(12) xor l(10)); din <= std_logic_vector(l(7 downto 0)); wr <= l(8) or l(2); rd <= l(9) and l(4); if i > 150 then rd <= l(9) or l(4); end if;
   wait until rising_edge(clk); wait for 1 ns; report to_string(dout) & " " & to_string(full) & to_string(empty) & integer'image(lvl) & " " & to_string(sum); end loop; act <= false; wait; end process;
end;
