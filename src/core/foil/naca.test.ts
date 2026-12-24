import { describe, expect, test } from 'vitest';
import { type Contour, contourOf } from '../airfoils.ts';
import { letadlo } from '../testdata/letadlo.ts';
import { parseXflr5 } from '../xflr5.ts';
import { halfThickness, nacaAirfoil, nacaPoints, nacaShape } from './naca.ts';
import { type Outline, outlineOfContour, panelsOf } from './outline.ts';
import { noseRadius, parseDat, proportionsOf, tailAngle } from './shape.ts';

type Point = readonly [x: number, z: number];
/** Smooth all around, because straight lines between the few points of a contour would cut the nose. */
const around = (contour: Contour): Point[] => {
  const { x, z } = panelsOf(outlineOfContour(contour), 700);
  return Array.from(x, (at, i): Point => [at, z[i]]);
};

/** How far the points are from the line through the others. At the steep nose a height alone would say nothing. */
const distance = (points: readonly Point[], line: readonly Point[]) =>
  Math.max(
    ...points.map(([x, z]) =>
      Math.min(
        ...line.slice(1).map(([bx, bz], i) => {
          const [ax, az] = line[i];
          const [dx, dz] = [bx - ax, bz - az];
          const part = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
          return Math.hypot(ax + part * dx - x, az + part * dz - z);
        }),
      ),
    ),
  );

/** Lift at the angle where the air meets the nose straight, and the moment, both from thin airfoil theory. */
function thinAirfoil(digits: string): { lift: number; moment: number } {
  const { camber } = nacaShape(digits);
  const n = 20_000;
  const coefficient = (order: number) => {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const turn = (Math.PI * (i + 0.5)) / n;
      sum += camber((1 - Math.cos(turn)) / 2).slope * Math.cos(order * turn);
    }
    return (2 * sum) / n;
  };
  const [one, two] = [coefficient(1), coefficient(2)];
  return { lift: Math.PI * one, moment: (Math.PI / 4) * (two - one) };
}

describe('NACA airfoils', () => {
  // XFOIL and XFLR5 simplify: they put the thickness straight up from the chord, not from the middle line.
  // That is a good check of both formulas, although the finished airfoil is a bit different.
  test.each(['0012', '4412'])('%s has the middle line and the thickness of XFLR5', (digits) => {
    const { camber, thickness } = nacaShape(digits);
    const points = parseXflr5(letadlo).foils.find(({ name }) => name === `NACA ${digits}`)!.points as Outline;
    const nose = points.reduce((best, [x], i) => (x < points[best][0] ? i : best), 0);
    points.forEach(([x, z], i) => {
      const half = halfThickness(x, thickness);
      expect(Math.abs(camber(x).height + (i < nose ? half : -half) - z), `${x}`).toBeLessThan(2e-5);
    });
  });

  // Abbott and von Doenhoff, Theory of Wing Sections, table for NACA 4412 in percent of the chord.
  test('4412 has the heights printed by NACA', () => {
    const line = around(nacaAirfoil('4412').contour);
    const printed: Point[] = [[1.25, 2.44], [2.5, 3.39], [5, 4.73], [10, 6.59], [15, 7.89], [20, 8.8], [30, 9.76], [40, 9.8], [60, 8.14], [80, 4.89], [1.25, -1.43], [2.5, -1.95], [5, -2.49], [10, -2.86], [20, -2.74], [40, -1.8], [80, -0.39]];
    expect(distance(printed.map(([at, z]) => [at / 100, z / 100]), line)).toBeLessThan(2e-4);
  });

  // The table comes from AeroSandbox, which turns every airfoil so that its chord starts at the foremost
  // of its 200 points. NACA starts it at the end of the middle line, 0.16 degrees away on the 4412.
  test.each(['0009', '0012', '2412', '4412'] as const)('%s is the one from the table, only turned a little', (digits) => {
    const points = nacaPoints(digits, 199);
    const [nx, nz] = points.reduce((best, point) => (point[0] < best[0] ? point : best));
    const [cx, cz] = [1 - nx, -nz];
    const size = cx * cx + cz * cz;
    const turned = points.map(([x, z]): Point => [((x - nx) * cx + (z - nz) * cz) / size, ((z - nz) * cx - (x - nx) * cz) / size]);
    const { x, upper, lower } = contourOf(`naca${digits}`);
    const table = x.flatMap((at, i): Point[] => [[at, upper[i]], [at, lower[i]]]);
    expect(distance(table, turned)).toBeLessThan(2e-4);
  });

  test.each([['23012', 0.3, 0.15], ['24012', 0.3, 0.2], ['43015', 0.6, 0.15], ['21009', 0.3, 0.05], ['25012', 0.3, 0.25]] as const)(
    '%s has the lift and the camber that its digits say',
    (digits, lift, place) => {
      expect(thinAirfoil(digits).lift / lift).toBeCloseTo(1, 1);
      const { camber } = nacaShape(digits);
      const highest = Array.from({ length: 2001 }, (_, i) => i / 2000).reduce((best, x) => (camber(x).height > camber(best).height ? x : best), 0);
      expect(highest).toBeCloseTo(place, 2);
    },
  );

  test.each(['23112', '24112', '25112'])('%s has almost no moment, unlike the one without a raised tail', (digits) => {
    expect(Math.abs(thinAirfoil(digits).moment)).toBeLessThan(0.002);
    expect(thinAirfoil(digits.replace(/1(..)$/, '0$1')).moment).toBeLessThan(-0.01);
  });

  test('both parts of the middle line meet without a step or a corner', () => {
    for (const [digits, end] of [['2412', 0.4], ['23012', 0.2025], ['24112', 0.318]] as const) {
      const { camber } = nacaShape(digits);
      const [before, after] = [camber(end - 1e-9), camber(end + 1e-9)];
      expect(before.height, digits).toBeCloseTo(after.height, 7);
      expect(before.slope, digits).toBeCloseTo(after.slope, 6);
      expect(camber(0).height, digits).toBeCloseTo(0, 9);
      expect(camber(1).height, digits).toBeCloseTo(0, 5);
    }
  });

  test('the finished airfoil has the camber and the thickness from its digits', () => {
    for (const [digits, camber, camberAt, thickness] of [['23012', 0.0184, 0.15, 0.12], ['2412', 0.02, 0.4, 0.12], ['6409', 0.06, 0.4, 0.09], ['43015', 0.0368, 0.15, 0.15]] as const) {
      const found = proportionsOf(nacaAirfoil(digits).contour);
      expect(found.camber, digits).toBeCloseTo(camber, 3);
      expect(found.camberAt, digits).toBeCloseTo(camberAt, 1);
      expect(found.thickness, digits).toBeCloseTo(thickness, 2);
    }
  });

  test('a file with it gives the same airfoil', () => {
    const file = ['NACA 23012', ...nacaPoints('23012').map(([x, z]) => `${x.toFixed(6)} ${z.toFixed(6)}`)].join('\n');
    const [read, made] = [parseDat(file, '').contour, nacaAirfoil('23012').contour];
    read.upper.forEach((height, i) => expect(height).toBeCloseTo(made.upper[i], 4));
  });

  test('nose and tail have the size known from the formula', () => {
    const { contour } = nacaAirfoil('0012');
    expect(noseRadius(contour)).toBeCloseTo(1.1019 * 0.12 ** 2, 3);
    expect(tailAngle(contour)).toBeCloseTo(2 * Math.atan(1.16925 * 0.12), 2);
    expect(proportionsOf(nacaAirfoil('6409').contour).camber).toBeCloseTo(0.06, 2);
  });

  test.each([['12', 'four or five digits'], ['2a12', 'four or five digits'], ['2012', 'second digit'], ['2402', 'last two digits'], ['2499', 'last two digits'], ['03012', 'first digit'], ['23212', 'third digit'], ['26012', 'second digit'], ['21112', 'from 2 to 5']])(
    'refuses %s',
    (digits, message) => {
      expect(() => nacaAirfoil(digits)).toThrow(message);
    },
  );
});
