/* primes.c — sieve benchmark; prints elapsed time so the emulator
 * speed class is measured, not marketed. Source in /usr/src/. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

int main(int argc, char **argv)
{
    int n = argc > 1 ? atoi(argv[1]) : 1000000;
    char *sieve = malloc(n + 1);
    struct timespec t0, t1;
    memset(sieve, 1, n + 1);
    clock_gettime(CLOCK_MONOTONIC, &t0);
    int count = 0;
    for (int i = 2; i <= n; i++) {
        if (sieve[i]) {
            count++;
            if ((long)i * i <= n)
                for (int j = i * i; j <= n; j += i)
                    sieve[j] = 0;
        }
    }
    clock_gettime(CLOCK_MONOTONIC, &t1);
    double dt = (t1.tv_sec - t0.tv_sec) + (t1.tv_nsec - t0.tv_nsec) / 1e9;
    printf("primes up to %d: %d in %.3f s\n", n, count, dt);
    free(sieve);
    return 0;
}
