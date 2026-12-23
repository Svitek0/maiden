import { expect, test } from 'vitest';
import { analyze } from './performance.ts';
import { templates } from './templates.ts';

test.each(templates)('$name is a sensible starting point', (design) => {
  const { mass, centerOfGravity, staticMargin, yawStability, stall, balance } = analyze(design);
  expect(mass).toBeGreaterThan(0.4);
  expect(mass).toBeLessThan(1.2);
  expect(Math.abs(centerOfGravity[1])).toBeLessThan(1e-9);
  expect(staticMargin).toBeGreaterThan(design.tail ? 0.1 : 0.05);
  expect(staticMargin).toBeLessThan(design.tail ? 0.2 : 0.15);
  expect(yawStability).toBeGreaterThan(0.02);
  // With the stick released it flies clearly faster than it stalls, but not twice as fast.
  if (balance.kind !== 'flies') throw new Error(balance.kind);
  expect(balance.speed / stall.speed).toBeGreaterThan(1.2);
  expect(balance.speed / stall.speed).toBeLessThan(2);
});
