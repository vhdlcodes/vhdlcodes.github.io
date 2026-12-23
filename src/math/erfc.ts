/**
 * Complementary error function and Gaussian tail, accurate far into the
 * tail (fractional error below 1.2e-7 everywhere; Numerical Recipes
 * Chebyshev fit). Bit error rates live out there, so an approximation
 * with only a small absolute error is not good enough.
 */
export function erfc(x: number): number {
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const c = [-1.26551223, 1.00002368, 0.37409196, 0.09678418, -0.18628806,
    0.27886807, -1.13520398, 1.48851587, -0.82215223, 0.17087277];
  const poly = c.reduceRight((acc, k) => acc * t + k, 0);
  const r = t * Math.exp(-z * z + poly);
  return x >= 0 ? r : 2 - r;
}

/** Q(x): probability that a unit Gaussian exceeds x. */
export function qFunction(x: number): number {
  return 0.5 * erfc(x / Math.SQRT2);
}
