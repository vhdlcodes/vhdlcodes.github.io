library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity tb is end;
architecture sim of tb is
 type state_t is (Idle, Start, Data, Stop); type mem_t is array (0 to 15) of std_logic_vector(7 downto 0);
 type pkt is record valid : std_logic; len : integer range 0 to 15; body_v : unsigned(7 downto 0); st : state_t; end record;
 constant ROM : mem_t := (0 => x"A5", 1 => x"3C", 5 to 7 => x"11", others => x"FF");
 signal st : state_t; signal clk : std_logic := '0'; signal mem : mem_t := (others => (others => '0')); signal p : pkt := ('0', 3, x"07", Data);
 signal tx : std_logic := '1'; signal cnt : integer range 0 to 7 := 0; signal addr : unsigned(3 downto 0) := "0000"; signal asc : std_logic_vector(0 to 7) := x"81";
 function parity(v : std_logic_vector) return std_logic is variable r : std_logic := '0'; begin for i in v'range loop r := r xor v(i); end loop; return r; end;
 function clog2(n : positive) return natural is variable r : natural := 0; variable v : natural := n - 1; begin while v > 0 loop r := r + 1; v := v / 2; end loop; return r; end;
 constant AW : natural := clog2(100); signal wide : std_logic_vector(AW-1 downto 0) := (others => '1');
 function pick(a, b : integer; s : boolean) return integer is begin if s then return a; end if; return b; end;
begin
 process(clk) variable sh : std_logic_vector(7 downto 0) := x"00"; begin
  if rising_edge(clk) then
   case st is
    when Idle => tx <= '1'; st <= Start; sh := ROM(to_integer(addr));
    when Start => tx <= '0'; st <= Data; cnt <= 0;
    when Data => tx <= sh(cnt); if cnt = 7 then st <= Stop; else cnt <= cnt + 1; end if;
    when Stop => tx <= '1'; st <= Idle; mem(to_integer(addr)) <= sh xor x"0F"; addr <= addr + 1; asc <= asc(1 to 7) & asc(0);
       p.len <= (p.len + 5) mod 16; p.valid <= parity(sh); p.body_v <= p.body_v(6 downto 0) & p.body_v(7); p.st <= state_t'succ(p.st) when p.st /= Stop else Idle;
   end case;
  end if;
 end process;
 process begin
  report "aw=" & integer'image(AW) & " w=" & to_string(wide) & " len=" & integer'image(ROM'length);
  for i in 0 to 120 loop clk <= '1'; wait for 5 ns; clk <= '0'; wait for 5 ns;
   report state_t'image(st) & " tx=" & to_string(tx) & " a=" & to_string(addr) & " m=" & to_string(mem(i mod 16)) & " asc=" & to_string(asc) & to_string(asc(0)) & " len=" & integer'image(p.len) & " b=" & to_string(p.body_v) & to_string(p.valid) & " pst=" & state_t'image(p.st) & integer'image(pick(i, -i, i > 50));
  end loop; wait;
 end process;
end;
