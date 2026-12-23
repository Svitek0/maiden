// How far a share found by chance can be from the true one. Sources are in docs/notes.md.

/** For 95 % of intervals to contain the true value. */
const Z = 1.96;

export interface Estimate {
  value: number;
  low: number;
  high: number;
}

/** Share of successes with the interval of Wilson. Holds even when all or none succeed. */
export function share(successes: number, count: number): Estimate {
  if (count === 0) return { value: 0, low: 0, high: 1 };
  const value = successes / count;
  const weight = Z ** 2 / count;
  const middle = (value + weight / 2) / (1 + weight);
  const half = (Z * Math.sqrt((value * (1 - value)) / count + weight / (4 * count))) / (1 + weight);
  return { value, low: Math.max(0, middle - half), high: Math.min(1, middle + half) };
}

/**
 * Difference of two shares from the same throws: `onlyFirst` succeeded only with the first
 * airplane, `onlySecond` only with the second. Half a throw is added to each of the four possible
 * outcomes, so that no difference in a few throws does not look like a proof (Agresti and Min).
 */
export function pairedDifference(onlyFirst: number, onlySecond: number, count: number): Estimate {
  if (count === 0) return { value: 0, low: -1, high: 1 };
  const [b, c, n] = [onlyFirst + 0.5, onlySecond + 0.5, count + 2];
  const middle = (b - c) / n;
  const half = (Z * Math.sqrt(b + c - (b - c) ** 2 / n)) / n;
  return { value: (onlyFirst - onlySecond) / count, low: Math.max(-1, middle - half), high: Math.min(1, middle + half) };
}
