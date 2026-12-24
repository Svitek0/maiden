import { describe, expect, test } from 'vitest';
import { airfoilIds, type Contour, contourOf, datFile } from '../airfoils.ts';
import { contourThrough, parseDat, proportionsOf, reshape } from './shape.ts';

/** Largest distance between two contours, away from the steep nose. */
const distance = (a: Contour, b: Contour) =>
  Math.max(...a.x.flatMap((x, i) => (x < 0.01 ? [] : [Math.abs(a.upper[i] - b.upper[i]), Math.abs(a.lower[i] - b.lower[i])])));

describe('airfoil files', () => {
  test.each(airfoilIds)('%s comes back from its own file', (id) => {
    const { name, contour } = parseDat(datFile('My airfoil', contourOf(id)), 'file');
    expect(name).toBe('My airfoil');
    expect(distance(contour, contourOf(id))).toBeLessThan(3e-4);
  });

  test('both usual orders of points give the same airfoil', () => {
    const { x, upper, lower } = contourOf('clarky');
    const side = (heights: readonly number[]) => x.map((back, i) => `${back} ${heights[i]}`).join('\n');
    const lednicer = parseDat(`Clark Y\n41. 41.\n\n${side(upper)}\n\n${side(lower)}\n`, '');
    expect(distance(lednicer.contour, contourOf('clarky'))).toBeLessThan(3e-4);
  });

  test('size, place and tilt of the points do not matter', () => {
    const { x, upper, lower } = contourOf('naca2412');
    const points = [...x.map((back, i) => [back, upper[i]]).reverse(), ...x.slice(1).map((back, i) => [back, lower[i + 1]])];
    const [cos, sin] = [Math.cos(0.1), Math.sin(0.1)];
    const tilted = points.map(([a, b]) => [30 + 250 * (a * cos - b * sin), 250 * (a * sin + b * cos) - 7] as const);
    // The nose of a cambered airfoil is not exactly the point farthest from its end.
    expect(distance(contourThrough(tilted), contourOf('naca2412'))).toBeLessThan(1e-3);
    expect(distance(contourThrough(tilted.toReversed()), contourOf('naca2412'))).toBeLessThan(1e-3);
  });

  test.each([['', 'points of an airfoil'], ['Hello\n1 2\n3 4', 'points of an airfoil'], [`Line\n${'0 0\n1 1\n'.repeat(8)}`, 'do not go around']])(
    'refuses %j',
    (text, message) => {
      expect(() => parseDat(text, 'file')).toThrow(message);
    },
  );
});

describe('changed shape', () => {
  test('NACA 2412 has the proportions in its name', () => {
    const { thickness, thicknessAt, camber, camberAt } = proportionsOf(contourOf('naca2412'));
    expect(thickness).toBeCloseTo(0.12, 3);
    expect(thicknessAt).toBeCloseTo(0.3, 2);
    // Its thickness is measured across the mean line, here straight up, so the camber differs a little.
    expect(camber).toBeCloseTo(0.02, 2);
    expect(camberAt).toBeCloseTo(0.4, 1);
  });

  test('without a change it stays as it was', () => {
    for (const id of airfoilIds) {
      const contour = contourOf(id);
      expect(distance(reshape(contour, proportionsOf(contour)), contour), id).toBeLessThan(2e-4);
    }
  });

  test('gets the proportions that were asked for and keeps both ends', () => {
    const wanted = { thickness: 0.1, thicknessAt: 0.36, camber: 0.035, camberAt: 0.48 };
    for (const id of ['clarky', 'naca0009', 'mh45'] as const) {
      const contour = reshape(contourOf(id), wanted);
      const found = proportionsOf(contour);
      expect(found.thickness, id).toBeCloseTo(wanted.thickness, 3);
      expect(found.thicknessAt, id).toBeCloseTo(wanted.thicknessAt, 1);
      expect(found.camber, id).toBeCloseTo(wanted.camber, 3);
      expect(found.camberAt, id).toBeCloseTo(wanted.camberAt, 1);
      expect(contour.upper[0]).toBeCloseTo(0, 6);
      expect(contour.upper.at(-1)! + contour.lower.at(-1)!).toBeCloseTo(0, 3);
    }
  });
});
