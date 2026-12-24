import { expect, test } from 'vitest';
import { contourOf } from '../core/airfoils.ts';
import { outlineOfContour } from '../core/foil/outline.ts';
import { pictureOf } from '../core/foil/picture.ts';
import { prepareFoil, solveFoil } from '../core/foil/solver.ts';
import { degToRad } from '../core/units.ts';
import { describe as report, foilDrawing, pressureChart } from './foilDrawing.ts';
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
