addi x1, x0, 0
addi x2, x0, 1
addi x3, x0, 8
loop: add x4, x1, x2
mv x1, x2
mv x2, x4
addi x3, x3, -1
bne x3, x0, loop
ecall
