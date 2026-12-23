addi x1, x0, 10
addi x2, x0, 10
beq x1, x2, equal
addi x3, x0, 1
jal x0, done
equal: addi x3, x0, 2
done: bne x1, x2, equal
addi x4, x3, 100
ecall
