addi x1, x0, 42
sw x1, 0(x0)
lw x2, 0(x0)
add x3, x2, x2
sw x3, 4(x0)
lw x4, 4(x0)
ecall
