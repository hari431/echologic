/**
 * Explicit monetary rounding used by the ground-truth oracle.
 *
 * Every amount is an integer number of cents. Percentages are applied with integer arithmetic
 * and half-up (ties away from zero) rounding to the nearest cent. No binary floating-point
 * rounding ever decides a cent.
 */

/** `numerator / denominator` rounded half-up, for non-negative integers. */
export function roundHalfUp(numerator: number, denominator: number): number {
  if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator) || numerator < 0 || denominator <= 0) {
    throw new RangeError("roundHalfUp expects non-negative integer numerator and positive integer denominator");
  }
  const quotient = Math.floor(numerator / denominator);
  const remainder = numerator - quotient * denominator;
  return remainder * 2 >= denominator ? quotient + 1 : quotient;
}

/** `percent` (e.g. 15 for 15%) of an integer cent amount, rounded half-up to the cent. */
export function percentOfCents(cents: number, percent: number): number {
  return roundHalfUp(cents * percent, 100);
}

/** `basisPoints` (e.g. 825 for 8.25%) of an integer cent amount, rounded half-up to the cent. */
export function basisPointsOfCents(cents: number, basisPoints: number): number {
  return roundHalfUp(cents * basisPoints, 10_000);
}

export function formatCents(cents: number): string {
  return `$${roundHalfUp(cents, 100)}.${String(((cents % 100) + 100) % 100).padStart(2, "0")}`;
}
