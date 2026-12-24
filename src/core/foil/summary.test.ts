import { expect, test } from 'vitest';
import { ALPHAS_DEG, polarAt, stallPoint } from '../airfoils.ts';
import { degToRad, radToDeg } from '../units.ts';
import { summaryOf } from './summary.ts';

test('finds the numbers known about NACA 2412', () => {
  const row = ALPHAS_DEG.map((alpha) => polarAt('naca2412', degToRad(alpha), 200_000));
  const { mostLift, leastDrag, bestGlide, zeroLift } = summaryOf(row)!;
  const stall = stallPoint('naca2412', 200_000);
  expect(mostLift.cl).toBeCloseTo(stall.cl, 1);
  expect(Math.abs(mostLift.alpha - radToDeg(stall.alpha))).toBeLessThanOrEqual(2);
  // Thin airfoil theory says -2.08 degrees and -0.053.
  expect(Math.abs(zeroLift!.alpha + 2.08)).toBeLessThan(0.4);
  expect(Math.abs(zeroLift!.cm + 0.053)).toBeLessThan(0.02);
  expect(leastDrag.cd).toBe(Math.min(...row.map(({ cd }) => cd)));
  expect(bestGlide.ratio).toBeGreaterThan(40);
});

test('knows nothing about an empty polar', () => {
  expect(summaryOf(ALPHAS_DEG.map(() => null))).toBeNull();
});
