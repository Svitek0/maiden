import { describe, expect, test } from 'vitest';
import { airfoilIds, contourOf } from '../core/airfoils.ts';
import { outlineOfContour } from '../core/foil/outline.ts';
import { pictureOf } from '../core/foil/picture.ts';
import { pull } from '../core/foil/pull.ts';
import { prepareFoil, solveFoil } from '../core/foil/solver.ts';
import { degToRad } from '../core/units.ts';
import { describe as report, foilDrawing, placement, pressureChart } from './foilDrawing.ts';
import { lineChart } from './lineChart.ts';

const outline = outlineOfContour(contourOf('clarky'));
const foil = prepareFoil(outline);
const at = (degrees: number, reynolds: number) => pictureOf(foil, solveFoil(foil, degToRad(degrees), { reynolds, critical: 9 })!);
const slow = at(4, 100_000);

test('the picture agrees with itself', () => {
  const { upper, lower, result, idealLift, wake } = slow;
  for (const side of [upper, lower]) {
    expect(side[0].x).toBeLessThan(0.02);
    expect(side.at(-1)!.x).toBeCloseTo(1, 6);
    // One of the two sides starts next to the point where the air stops.
    expect(side[0].pressure).toBeGreaterThan(0.8);
  }
  expect(upper[60].out[1]).toBeGreaterThan(0.9);
  expect(lower[60].out[1]).toBeLessThan(-0.9);
  // Friction takes some of the lift away.
  expect(idealLift).toBeGreaterThan(result.cl);
  expect(wake.at(-1)!.x).toBeGreaterThan(1.9);
});

test('says where the bubble is', () => {
  const { sentences, caution } = report(slow);
  expect(sentences[0]).toMatch(/^The layer turns turbulent at \d\d % above and stays calm all the way below\.$/);
  expect(sentences[1]).toMatch(/^It comes off above at \d\d % and returns at \d\d %, a bubble\.$/);
  expect(caution).toBe('');
});

test('warns past the stall', () => {
  let last = null;
  for (const degrees of [8, 10, 12, 14, 16, 18]) last = solveFoil(foil, degToRad(degrees), { reynolds: 200_000, critical: 9 }, last) ?? last;
  expect(report(pictureOf(foil, last!)).caution).toContain('only rough');
});

test('drawings have no broken numbers', () => {
  for (const drawing of [
    foilDrawing(outline, slow, degToRad(4), 600),
    foilDrawing(outline, null, 0, 300),
    lineChart(pressureChart(slow), { width: 400, height: 230 }),
  ]) {
    expect(drawing).not.toMatch(/NaN|Infinity|undefined/);
  }
});

describe('the place of the airfoil in the drawing', () => {
  const angles = [-8, -3, 0, 4, 10, 16].map(degToRad);
  const contour = contourOf('clarky');
  /** The worst that can be done with one or two points. */
  const wild = [
    pull(contour, 'upper', 4, 8, 1),
    pull(contour, 'upper', 0, 8, 1),
    pull(contour, 'lower', 1, 8, -1),
    pull(contour, 'upper', 7, 8, 1),
    pull(pull(contour, 'upper', 5, 12, 1), 'lower', 9, 12, -1),
  ];

  test.each([300, 560, 886])('no point ever leaves a drawing %i px wide', (width) => {
    for (const shape of wild) {
      const outline = outlineOfContour(shape);
      for (const alpha of angles) {
        const { at, height } = placement(alpha, width, outline);
        for (const [x, z] of outline) {
          const [across, down] = at(x, z);
          expect(across).toBeGreaterThan(8);
          expect(across).toBeLessThan(width - 8);
          expect(down).toBeGreaterThan(8);
          expect(down).toBeLessThan(height - 8);
        }
      }
    }
  });

  test('ordinary airfoils have the same size and place at every angle', () => {
    const noses = airfoilIds.flatMap((id) => angles.map((alpha) => placement(alpha, 886, outlineOfContour(contourOf(id))).at(0.25, 0)));
    for (const [across, down] of noses) {
      expect(across).toBeCloseTo(noses[0][0], 6);
      expect(down).toBeCloseTo(noses[0][1], 6);
    }
  });

  test('a pointer finds the same place back', () => {
    const { at, from } = placement(degToRad(7), 600, outlineOfContour(wild[0]));
    const [x, z] = from(...at(0.3, 0.12));
    expect(x).toBeCloseTo(0.3, 9);
    expect(z).toBeCloseTo(0.12, 9);
  });
});
