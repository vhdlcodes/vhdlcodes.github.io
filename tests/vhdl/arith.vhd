library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity tb is end;
architecture sim of tb is
begin
 process variable a, b : unsigned(7 downto 0); variable s, t : signed(7 downto 0); variable l : unsigned(15 downto 0) := x"ACE1"; variable k : integer; variable n : unsigned(3 downto 0); variable sn : signed(4 downto 0);
 variable v : std_logic_vector(31 downto 0) := x"89ABCDEF";
 begin
  for i in 0 to 400 loop
   for j in 0 to 15 loop l := l(14 downto 0) & (l(15) xor l(13) xor l(12) xor l(10)); end loop;
   a := l(7 downto 0); b := l(15 downto 8); s := signed(a); t := signed(b); n := a(3 downto 0); sn := s(4 downto 0); k := to_integer(t); if b = 0 or t = 0 then next; end if;
   report "a" & to_string(a + b) & " " & to_string(a - b) & " " & to_string(a * b) & " " & to_string(a / b) & " " & to_string(a rem b) & " " & to_string(a mod b) & " " & to_string(a + n) & " " & to_string(n - a) & " " & to_string(a + 3);
   if not (s = -128 and t = -1) then report "s" & to_string(s + t) & " " & to_string(s - t) & " " & to_string(s * t) & " " & to_string(s / t) & " " & to_string(s rem t) & " " & to_string(s mod t) & " " & to_string(s + sn) & " " & to_string(-s) & " " & to_string(abs s) & to_string(s * 3); end if;
   report "r" & to_string(resize(s, 12)) & " " & to_string(resize(s, 5)) & " " & to_string(resize(a, 12)) & " " & to_string(resize(a, 5)) & " " & to_string(shift_right(s, 2)) & " " & to_string(shift_right(a, 2)) & " " & to_string(shift_left(a, i mod 9)) & " " & to_string(rotate_left(a, i mod 8)) & " " & to_string(rotate_right(a, 3)) & to_string(a sll 1) & to_string(a rol 2);
   report "c" & boolean'image(a < b) & boolean'image(a >= n) & boolean'image(s < t) & boolean'image(s > sn) & boolean'image(s <= k) & boolean'image(a > 100) & boolean'image(s /= -5) & boolean'image(std_logic_vector(a) < std_logic_vector(b));
   report "i" & integer'image(k mod 7) & " " & integer'image(k rem 7) & " " & integer'image(k / 7) & " " & integer'image(-k * 3) & " " & integer'image(abs k) & " " & integer'image(k mod (-5)) & " " & integer'image(to_integer(a)) & " " & integer'image(-7 mod 3) & " " & integer'image((-7) / 2);
   report "l" & to_string(a and b) & to_string(a nor b) & to_string(not a) & to_string(a xnor b) & to_string(or a) & to_string(xor a) & to_string(v((i mod 4)*8+7 downto (i mod 4)*8)) & to_string(to_unsigned(i, 10)) & to_string(to_signed(-i, 10)) & to_string(a(3 downto 0) & '1' & b(7 downto 6)) & to_string(v(i mod 32));
  end loop; wait;
 end process;
end;
