import { expect, test } from 'vitest';
import { contourOf } from '../airfoils.ts';
import { degToRad } from '../units.ts';
import { type Outline, outlineOfContour } from './outline.ts';
import { type FoilResult, prepareFoil, resultOf, solveFoil } from './solver.ts';

const solve = (outline: Outline, degrees: number, reynolds: number): FoilResult => {
  const foil = prepareFoil(outline);
  const flow = solveFoil(foil, degToRad(degrees), { reynolds, critical: 9 });
  if (!flow) throw new Error('No solution');
  return resultOf(foil, flow);
};

test('a symmetric airfoil has no lift at zero angle and mirrored values at the opposite one', () => {
  const outline = outlineOfContour(contourOf('naca0009'));
  const level = solve(outline, 0, 200_000);
  expect(level.cl).toBeCloseTo(0, 4);
  expect(level.transition[0]).toBeCloseTo(level.transition[1], 3);
  const [up, down] = [solve(outline, 3, 200_000), solve(outline, -3, 200_000)];
  expect(up.cl).toBeCloseTo(-down.cl, 3);
  expect(up.cd).toBeCloseTo(down.cd, 5);
});

test('friction is only a part of the drag, and there is less of it at a higher Reynolds number', () => {
  const outline = outlineOfContour(contourOf('naca2412'));
  const [slow, fast] = [solve(outline, 2, 100_000), solve(outline, 2, 400_000)];
  for (const { cd, friction } of [slow, fast]) {
    expect(friction).toBeGreaterThan(0.3 * cd);
    expect(friction).toBeLessThan(cd);
  }
  expect(fast.cd).toBeLessThan(slow.cd);
});

test('a sharp trailing edge gives nearly the same as one that is 0.1 % of the chord thick', () => {
  // With a worse condition at the sharp edge these two had no solution at all, see docs/notes.md.
  for (const [id, degrees, reynolds] of [['rg15', 0, 200_000], ['mh60', 2, 50_000]] as const) {
    const contour = contourOf(id);
    const open = {
      ...contour,
      upper: contour.upper.map((z, i) => z + 0.0005 * contour.x[i]),
      lower: contour.lower.map((z, i) => z - 0.0005 * contour.x[i]),
    };
    const [sharp, blunt] = [contour, open].map((shape) => solve(outlineOfContour(shape), degrees, reynolds));
    expect(Math.abs(sharp.cl - blunt.cl)).toBeLessThan(0.01);
    expect(Math.abs(sharp.cd / blunt.cd - 1)).toBeLessThan(0.02);
  }
});

test('finds the transition even where it jumps between two panels', () => {
  // Newton's method alone goes around in circles here, see searchTransition.
  const { cl, cd, transition } = solve(outlineOfContour(contourOf('clarky')), 0, 100_000);
  expect(cl).toBeCloseTo(0.369, 2);
  expect(cd).toBeCloseTo(0.0185, 3);
  expect(transition[0]).toBeCloseTo(0.849, 2);
});
