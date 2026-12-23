import { describe, expect, test } from 'vitest';
import { controlPoints, curveAt, knotsFor, parametersFor } from './spline.ts';
import { outlineOf } from './solids.ts';
import type { Vec3 } from './vec3.ts';

function through(points: [number, number][]) {
  const parameters = parametersFor(points);
  const knots = knotsFor(parameters);
  const [x, z] = [0, 1].map((axis) => controlPoints(parameters, knots, points.map((point) => point[axis])));
  return { parameters, knots, control: x.map((value, i): Vec3 => [value, 0, z[i]]) };
}

test('a curve passes through its points and a cubic one is repeated exactly', () => {
  const cubic = (u: number): [number, number] => [u, u ** 3 - u];
  const points = [0, 0.1, 0.25, 0.4, 0.6, 0.7, 0.9, 1].map(cubic);
  const { parameters, knots, control } = through(points);
  parameters.forEach((u, i) => {
    const [x, , z] = curveAt(knots, control, u);
    expect(x).toBeCloseTo(points[i][0], 12);
    expect(z).toBeCloseTo(points[i][1], 12);
  });
});

describe('airfoils', () => {
  /** Half of the thickness of a NACA 00xx, from the report that defined it (NACA TR 460). */
  const naca = (x: number, thickness: number) =>
    5 * thickness * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x ** 2 + 0.2843 * x ** 3 - 0.1015 * x ** 4);

  test.each([
    ['naca0009', 0.09],
    ['naca0012', 0.12],
  ] as const)('between the points of %s the curve follows its equation', (id, thickness) => {
    const { knots, control } = through(outlineOf(id, 0));
    let worst = 0;
    for (let i = 0; i <= 2000; i++) {
      const [x, , z] = curveAt(knots, control, i / 2000);
      worst = Math.max(worst, Math.abs(Math.abs(z) - naca(Math.max(0, x), thickness)));
    }
    // On a chord of 200 mm this is 0.02 mm.
    expect(worst).toBeLessThan(1e-4);
  });
});
