library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
package p is constant BIT_T : integer := 6; subtype byte is std_logic_vector(7 downto 0); type regs is array (natural range <>) of byte; function rev(x : std_logic_vector) return std_logic_vector; end package;
package body p is function rev(x : std_logic_vector) return std_logic_vector is variable r : std_logic_vector(x'range); alias y : std_logic_vector(x'range) is x; begin for i in x'range loop r(i) := y(x'high - i + x'low); end loop; return r; end function; end package body;
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all; use work.p.all;
entity uart_tx is generic (DIV : integer := BIT_T); port (clk : in std_logic; go : in std_logic; d : in byte; tx : out std_logic; busy : out std_logic); end entity uart_tx;
architecture rtl of uart_tx is type st_t is (IDLE, RUN); signal st : st_t := IDLE; signal sh : std_logic_vector(9 downto 0) := (others => '1'); signal n : integer range 0 to 9 := 0; signal t : integer range 0 to DIV-1 := 0;
begin
  process (clk) is begin
    if clk'event and clk = '1' then
      if st = IDLE then if go = '1' then sh <= '1' & d & '0'; st <= RUN; n <= 0; t <= 0; end if;
      else if t = DIV-1 then t <= 0; sh <= '1' & sh(9 downto 1); if n = 9 then st <= IDLE; else n <= n + 1; end if; else t <= t + 1; end if; end if;
    end if;
  end process;
  tx <= sh(0); busy <= '0' when st = IDLE else '1';
end architecture rtl;
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all; use work.p.all;
entity uart_rx is generic (DIV : integer := BIT_T); port (clk, rx : in std_logic; q : out byte; ok : out std_logic); end;
architecture rtl of uart_rx is signal t : integer range 0 to 2*DIV := 0; signal n : integer range 0 to 10 := 0; signal r : byte := (others => '0'); signal act : boolean := false;
begin process (clk) begin if rising_edge(clk) then ok <= '0'; if not act then if rx = '0' then act <= true; t <= DIV/2; n <= 0; end if; elsif t = 0 then t <= DIV-1; if n = 9 then act <= false; q <= r; ok <= '1'; elsif n > 0 then r <= rx & r(7 downto 1); end if; n <= n + 1; else t <= t - 1; end if; end if; end process; end;
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all; use work.p.all;
entity tb is end;
architecture sim of tb is
 component uart_rx is generic (DIV : integer := BIT_T); port (clk, rx : in std_logic; q : out byte; ok : out std_logic); end component;
 signal clk, go, tx, busy, ok : std_logic := '0'; signal d, q : byte; signal log : regs(0 to 3) := (others => x"00"); signal fin : std_logic := '0'; signal w : std_logic_vector(15 downto 0);
begin
 clk <= not clk after 5 ns when fin = '0';
 t0 : entity work.uart_tx(rtl) port map (clk => clk, go => go, d => d, tx => tx, busy => busy);
 r0 : uart_rx port map (clk => clk, rx => tx, q => q, ok => ok);
 w(7 downto 0) <= q; w(15 downto 8) <= rev(q);
 process begin wait for 20 ns;
  for i in 0 to 11 loop d <= std_logic_vector(to_unsigned(i * 37 + 5, 9)(7 downto 0)); wait until falling_edge(clk); go <= '1'; wait until falling_edge(clk); go <= '0'; wait until busy = '0'; wait for 40 ns;
   log(i mod 4) <= q; wait for 0 ns; report to_string(q) & " " & to_string(w) & " " & to_string(log(0)) & to_string(log(3)) & " " & to_hstring(q) & boolean'image(q = d); end loop; fin <= '1'; wait; end process;
 process (ok) begin if rising_edge(ok) then report "ok " & to_string(q); end if; end process;
end;
