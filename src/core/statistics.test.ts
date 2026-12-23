import { describe, expect, test } from 'vitest';
import { normalNumbers, randomNumbers } from './random.ts';
import { pairedDifference, share } from './statistics.ts';

describe('statistics', () => {
  test('matches the examples published by Newcombe (1998)', () => {
    // Method 3, the score interval of Wilson: 81/263, 15/148, 0/20, 1/29.
    const published = [
      [81, 263, 0.2553, 0.3662],
      [15, 148, 0.0624, 0.1605],
      [0, 20, 0, 0.1611],
      [1, 29, 0.0061, 0.1718],
    ];
    for (const [successes, count, low, high] of published) {
      const found = share(successes, count);
      expect(found.low).toBeCloseTo(low, 4);
      expect(found.high).toBeCloseTo(high, 4);
    }
  });

  test('knows nothing without a throw', () => {
    expect(share(0, 0)).toMatchObject({ low: 0, high: 1 });
    expect(pairedDifference(0, 0, 0)).toMatchObject({ low: -1, high: 1 });
  });

  test('half a throw on each side keeps a few throws from looking like a proof', () => {
    // Agresti and Min: (b* - c*) / n* with b* = b + 0.5, c* = c + 0.5, n* = n + 2.
    const { value, low, high } = pairedDifference(0, 0, 10);
    expect(value).toBe(0);
    expect(high).toBeCloseTo(1.96 / 12, 9);
    expect(low).toBeCloseTo(-high, 9);
    const uneven = pairedDifference(5, 1, 20);
    expect((uneven.low + uneven.high) / 2).toBeCloseTo(4 / 22, 9);
  });

  test('19 of 20 intervals contain the true value', () => {
    const random = randomNumbers(5);
    const [first, second, count, runs] = [0.9, 0.7, 200, 2000];
    let [shares, differences] = [0, 0];
    for (let run = 0; run < runs; run++) {
      let [up, onlyFirst, onlySecond] = [0, 0, 0];
      for (let n = 0; n < count; n++) {
        const luck = random();
        // Mostly the same luck for both, as with the same seeds.
        const other = random() < 0.7 ? luck : random();
        if (luck < first) up++;
        if (luck < first && other >= second) onlyFirst++;
        if (luck >= first && other < second) onlySecond++;
      }
      const alone = share(up, count);
      const both = pairedDifference(onlyFirst, onlySecond, count);
      if (alone.low <= first && first <= alone.high) shares++;
      if (both.low <= first - second && first - second <= both.high) differences++;
    }
    // Four standard errors of the count itself.
    expect(Math.abs(shares / runs - 0.95)).toBeLessThan(0.02);
    expect(Math.abs(differences / runs - 0.95)).toBeLessThan(0.02);
  });

  test('normal numbers have the right mean, spread and tails', () => {
    const normal = normalNumbers(3);
    const values = Array.from({ length: 20_000 }, normal);
    const mean = values.reduce((sum, x) => sum + x, 0) / values.length;
    expect(Math.abs(mean)).toBeLessThan(0.03);
    expect(Math.sqrt(values.reduce((sum, x) => sum + (x - mean) ** 2, 0) / values.length)).toBeCloseTo(1, 1);
    expect(values.filter((x) => Math.abs(x) > 1.96).length / values.length).toBeCloseTo(0.05, 2);
  });
});
