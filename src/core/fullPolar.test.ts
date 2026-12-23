import { describe, expect, test } from 'vitest';
import { airfoilIds, negativeStallPoint, polarAt, stallPoint } from './airfoils.ts';
import { fullPolar, readFullPolar, type Section, type SectionPoint, stalledSection } from './fullPolar.ts';
import { degToRad } from './units.ts';

const REYNOLDS = 120_000;
const read = (section: Partial<Section>, degrees: number, reynolds = REYNOLDS): SectionPoint => {
  const out = { cl: 0, cd: 0, cm: 0, attached: 0 };
  readFullPolar(fullPolar({ airfoil: 'naca0012', aspectRatio: 6, isInWake: false, ...section }), degToRad(degrees), reynolds, out);
  return out;
};

describe('polar at all angles', () => {
  test('up to the stall it is the polar of the airfoil', () => {
    for (const airfoil of airfoilIds) {
      for (const degrees of [-5, 0, 3, 8]) {
        const [ours, polar] = [read({ airfoil }, degrees), polarAt(airfoil, degToRad(degrees), REYNOLDS)];
        for (const key of ['cl', 'cd', 'cm'] as const) expect(ours[key], `${airfoil} ${degrees}`).toBeCloseTo(polar[key], 10);
      }
    }
  });

  test('highest lift and drag past the stall match the table that Spera printed for a Clark Y', () => {
    // NASA/CR-2008-215434, table 6: thickness 18.4 %, infinite and 6. Lift at 41 degrees, drag at 90.
    // The report does not agree with itself about drag: its equation 10b, used here, gives 1.3 % more
    // than its table for every aspect ratio. The table fits an exponent of 0.86 instead of 0.90.
    for (const [aspectRatio, cl, cd] of [[10_000, 1.15, 1.958], [6, 0.779, 1.333], [9.04, 0.897, 1.487]]) {
      const plate = stalledSection(0.184, aspectRatio);
      expect(plate(degToRad(41)).cl).toBeCloseTo(cl, 2);
      expect(plate(Math.PI / 2).cd / cd).toBeCloseTo(1.0135, 3);
    }
  });

  test('a plate square to the wind is pushed in its middle, so it turns nose down', () => {
    const { cm, cd } = read({}, 90);
    expect(cm).toBeCloseTo(-0.25 * cd, 2);
    expect(read({}, -90).cm).toBeCloseTo(0.25 * cd, 2);
  });

  test('nothing jumps anywhere around the circle and the drag never pushes forward', () => {
    for (const airfoil of airfoilIds) {
      for (const isInWake of [false, true]) {
        const table = fullPolar({ airfoil, aspectRatio: 6, isInWake });
        expect(Math.min(...table.cd)).toBeGreaterThan(0);
        for (const reynolds of [30_000, REYNOLDS, 500_000]) {
          const out = { cl: 0, cd: 0, cm: 0, attached: 0 };
          let last: SectionPoint | null = null;
          for (let degrees = -180; degrees <= 180; degrees++) {
            readFullPolar(table, degToRad(degrees), reynolds, out);
            // The polar itself reaches to 20 degrees and may be steep at low Reynolds numbers.
            if (last && Math.abs(degrees) > 20) {
              expect(Math.abs(out.cl - last.cl), `${airfoil} ${degrees}`).toBeLessThan(0.15);
              expect(Math.abs(out.cd - last.cd), `${airfoil} ${degrees}`).toBeLessThan(0.05);
            }
            last = { ...out };
          }
        }
      }
    }
    expect(read({}, 180).cd).toBeCloseTo(read({}, -180).cd, 10);
  });

  test('a tail in the wake follows thin airfoil theory for small angles and stalls like its polar', () => {
    const slope = (read({ isInWake: true }, 1).cl - read({ isInWake: true }, -1).cl) / degToRad(2);
    expect(slope).toBeCloseTo(2 * Math.PI, 6);
    const stall = (stallPoint('naca0012', 100_000).alpha * 180) / Math.PI;
    const after = Math.ceil(stall) + 1;
    expect(read({ isInWake: true }, after, 100_000).cl).toBeCloseTo(read({}, after, 100_000).cl, 6);
  });

  test('the flow leaves the airfoil only past the stall, on both sides', () => {
    const upper = (stallPoint('clarky', 100_000).alpha * 180) / Math.PI;
    const lower = (negativeStallPoint('clarky', 100_000).alpha * 180) / Math.PI;
    const attached = (degrees: number) => read({ airfoil: 'clarky' }, degrees, 100_000).attached;
    expect(attached(Math.floor(upper))).toBe(1);
    expect(attached(Math.ceil(lower))).toBe(1);
    expect(attached(upper + 9)).toBe(0);
    expect(attached(lower - 9)).toBe(0);
  });
});
