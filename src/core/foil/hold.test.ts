import { describe, expect, test } from 'vitest';
import { contourOf } from '../airfoils.ts';
import { degToRad } from '../units.ts';
import { holdingAt, holdsUntil, troubleOf } from './hold.ts';
import { marchSide } from './march.ts';
import { outlineOfContour } from './outline.ts';
import { lostPictureOf, pictureOf } from './picture.ts';
import { pull } from './pull.ts';
import { type FoilFlow, prepareFoil, solveFoil } from './solver.ts';

const steps = Array.from({ length: 400 }, (_, i) => (i + 1) / 100);

describe('where a layer comes off', () => {
  test('never on a flat plate', () => {
    expect(holdsUntil(steps.map(() => 1), steps, 1e6)).toBe(steps.length - 1);
  });

  // A layer that is turbulent from the start and slows down behind a flat part.
  test.each([[0.2, 1e6], [0.4, 1e6], [0.8, 1e6], [0.4, 5e6]])('agrees with other methods when the speed falls by %f per chord at Re %f', (fall, reynolds) => {
    const speedAt = (s: number) => (s < 1 ? 1 : 1 - fall * (s - 1));
    const kept = steps.filter((s) => speedAt(s) > 0.3);
    const speeds = kept.map(speedAt);
    /** How much the pressure has risen before the layer gives up. */
    const riseAt = (i: number) => 1 - speeds[i] ** 2;
    const ours = riseAt(Math.round(holdsUntil(speeds, kept, reynolds)));
    // The equations of the solver are of another kind (Drela). They come off where the speed cannot be kept.
    const { stations } = marchSide(speeds, kept, { reynolds, critical: 0.1 });
    const solver = riseAt(stations.findIndex(({ speed }, i) => kept[i] > 1 && Math.abs(speed / speeds[i] - 1) > 1e-6));
    expect(Math.abs(ours - solver)).toBeLessThan(0.05);
    // B. S. Stratford 1959: Cp √(s dCp/ds) = 0.35 (Re/10^6)^0.1 for this kind of slope. He writes himself that it comes early.
    const stratford = riseAt(kept.findIndex((s, i) => s > 1 && riseAt(i) * Math.sqrt(s * 2 * fall * speeds[i]) > 0.35 * ((reynolds * s) / 1e6) ** 0.1));
    expect(ours).toBeGreaterThan(stratford);
  });

  test('is close to the whole solution when the airfoil stalls from the trailing edge', () => {
    const foil = prepareFoil(outlineOfContour(contourOf('naca4412')));
    let flow: FoilFlow | null = null;
    for (let degrees = 0; degrees <= 16; degrees++) {
      flow = solveFoil(foil, degToRad(degrees), { reynolds: 200_000, critical: 9 }, flow)!;
      if (degrees < 12 || degrees % 2 === 1) continue;
      const { upper } = pictureOf(foil, flow);
      const solved = upper[upper.findLastIndex(({ kind }) => kind !== 'separated') + 1].x;
      expect(Math.abs(holdingAt(foil, degToRad(degrees)).upper! - solved), `${degrees}`).toBeLessThan(0.1);
    }
  });
});

describe('what is wrong with an airfoil', () => {
  test('nothing with an ordinary one', () => {
    for (const id of ['naca4412', 'clarky', 'e387', 'mh45', 'naca0009'] as const) expect(troubleOf(contourOf(id)), id).toBeNull();
  });

  test('finds the bump and its side', () => {
    const above = troubleOf(pull(contourOf('naca4412'), 'upper', 4, 8, 0.2))!;
    expect(above.side).toBe('upper');
    expect(above.x).toBeGreaterThan(0.3);
    expect(above.x).toBeLessThan(0.5);
    const below = troubleOf(pull(contourOf('naca4412'), 'lower', 1, 8, -0.2))!;
    expect(below.side).toBe('lower');
    expect(below.x).toBeLessThan(0.11);
  });

  test('there is a pressure to show without any solution', () => {
    const foil = prepareFoil(outlineOfContour(pull(contourOf('naca4412'), 'upper', 4, 8, 0.2)));
    const { upper, lower, holding } = lostPictureOf(foil, degToRad(4));
    for (const side of [upper, lower]) {
      expect(side[0].x).toBeLessThan(0.01);
      expect(side.at(-1)!.x).toBeCloseTo(1, 6);
      expect(side.every(({ ideal }) => Number.isFinite(ideal) && ideal <= 1)).toBe(true);
    }
    expect(holding.upper).toBeLessThan(0.5);
  });
});
