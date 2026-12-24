import { describe, expect, test } from 'vitest';
import { contourOf } from '../airfoils.ts';
import { degToRad } from '../units.ts';
import { outlineOfContour } from './outline.ts';
import { pull, pullPlaces } from './pull.ts';
import { prepareFoil, resultOf, solveFoil } from './solver.ts';

const contour = contourOf('clarky');
const heightAt = (x: readonly number[], side: readonly number[], at: number) => {
  const i = x.findIndex((place) => place >= at);
  return side[i - 1] + ((side[i] - side[i - 1]) * (at - x[i - 1])) / (x[i] - x[i - 1]);
};

describe('pulling a point', () => {
  test('moves the surface there by that much and leaves the rest alone', () => {
    const places = pullPlaces(8);
    const changed = pull(contour, 'upper', 4, 8, 0.01);
    expect(heightAt(contour.x, changed.upper, places[4]) - heightAt(contour.x, contour.upper, places[4])).toBeCloseTo(0.01, 3);
    expect(changed.lower).toEqual(contour.lower);
    contour.x.forEach((x, i) => {
      if (x < places[2] || x > places[6]) expect(changed.upper[i], `${x}`).toBeCloseTo(contour.upper[i], 5);
    });
  });

  test('the first and the last point keep the nose and the trailing edge', () => {
    for (const index of [0, 7]) {
      const changed = pull(contour, 'lower', index, 8, -0.01);
      expect(changed.lower[0]).toBe(contour.lower[0]);
      expect(changed.lower.at(-1)).toBeCloseTo(contour.lower.at(-1)!, 6);
    }
  });

  test('back and forth is the same as nothing', () => {
    const there = pull(contour, 'upper', 2, 8, 0.008);
    pull(there, 'upper', 2, 8, -0.008).upper.forEach((height, i) => expect(height).toBeCloseTo(contour.upper[i], 5));
  });

  test('the sides never cross and never fly away', () => {
    for (const side of ['upper', 'lower'] as const) {
      for (const by of [-1, 1]) {
        for (let index = 0; index < 8; index++) {
          const { x, upper, lower } = pull(contour, side, index, 8, by);
          x.forEach((at, i) => expect(upper[i], `${side} ${index} at ${at}`).toBeGreaterThanOrEqual(lower[i]));
          expect(Math.max(...upper, ...lower.map(Math.abs))).toBeLessThan(0.251);
        }
      }
    }
  });

  test('the air still flows around the changed airfoil, starting from the flow before', () => {
    const air = { reynolds: 200_000, critical: 9 };
    const before = solveFoil(prepareFoil(outlineOfContour(contour)), degToRad(4), air)!;
    for (let index = 0; index < 8; index++) {
      const foil = prepareFoil(outlineOfContour(pull(contour, 'upper', index, 8, 0.004)));
      const [fresh, kept] = [solveFoil(foil, degToRad(4), air), solveFoil(foil, degToRad(4), air, before)];
      expect(fresh, `${index}`).not.toBeNull();
      expect(resultOf(foil, kept!).cl, `${index}`).toBeCloseTo(resultOf(foil, fresh!).cl, 3);
    }
  });
});
