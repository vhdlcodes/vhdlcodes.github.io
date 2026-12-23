library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all; use ieee.math_real.all;
entity tb is end;
architecture sim of tb is
 type lut_t is array (0 to 15) of signed(7 downto 0);
 function mk return lut_t is variable r : lut_t; begin for i in lut_t'range loop r(i) := to_signed(integer(round(100.0 * sin(2.0 * MATH_PI * real(i) / 16.0))), 8); end loop; return r; end;
 constant SINE : lut_t := mk; type grid is array (0 to 2, 0 to 3) of integer range 0 to 99; signal g : grid := (others => (others => 7));
 type op_t is (ADD, SUB, NOP, XORR); signal op : op_t := ADD; signal ph : integer := 0; constant N : integer := integer(ceil(log2(real(1000))));
 signal reg, wire : std_logic_vector(3 downto 0) := "1010"; signal s : signed(7 downto 0); signal b : bit := '1'; signal z : std_logic; signal up : unsigned(0 to 3) := "0001";
 signal h : std_logic_vector(11 downto 0) := 12x"9F"; constant msg : string := "say ""hi"" 100%"; signal edge_cnt : natural := 0; signal t : std_logic := '0';
begin
 z <= 'Z'; 
 s <= SINE(ph);
 process (t) begin if t'event then edge_cnt <= edge_cnt + 1; end if; end process;
 process variable c : integer := 0; variable bx : std_logic_vector(7 downto 0); begin
  report integer'image(N) & msg & to_string(z) & to_string(h) & integer'image(op_t'pos(XORR)) & integer'image(grid'length) & integer'image(up'left) & integer'image(reg'high);
  for i in 0 to 40 loop ph <= i mod 16; op <= op_t'val(i mod 4); g(i mod 3, i mod 4) <= i; up <= up + 3; t <= not t; reg <= reg(2 downto 0) & reg(3); wire <= reg; wait for 2 ns;
   case op is when ADD => c := c + 5; when SUB => c := c - 2; when others => null; end case;
   case i is when 0 to 9 => c := c + 1; when 10 | 12 | 14 => c := c * 2; when others => c := c - 1; end case;
   bx := (7 | 0 => '1', 3 downto 2 => t, others => '0'); if (bx(3) and t) = '1' xor i > 5 then c := c + 100; end if;
   report integer'image(c) & " " & integer'image(to_integer(s)) & integer'image(g(1, 2)) & integer'image(g(i mod 3, 3 - i mod 4)) & to_string(up) & to_string(up(0)) & to_string(reg) & to_string(wire) & to_string(bx) & integer'image(edge_cnt) & to_string(std_logic_vector(up) & h(11 downto 8));
  end loop; wait; end process;
end;
