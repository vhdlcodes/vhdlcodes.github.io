/* hello.c — compiled for riscv64, runs inside the browser Linux.
 * Source ships in the rootfs at /usr/src/hello.c (and in the site repo
 * under scripts/riscv/rootfs/). */
#include <stdio.h>
#include <sys/utsname.h>

int main(void)
{
    struct utsname u;
    uname(&u);
    printf("Hello from a RISC-V program running in your browser.\n");
    printf("machine=%s  system=%s %s\n", u.machine, u.sysname, u.release);
    return 0;
}
