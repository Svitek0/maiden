import { describe, expect, test } from 'vitest';
import { ALPHAS_DEG, contourOf, polarAt, REYNOLDS, stallPoint } from '../airfoils.ts';
import { parseDesign, serializeDesign } from '../design.ts';
import { analyze } from '../performance.ts';
import { trainer } from '../templates.ts';
import { degToRad, radToDeg } from '../units.ts';
import { nacaAirfoil } from './naca.ts';
import { outlineOfContour } from './outline.ts';
import { borrowedAt, flowAt, ownAirfoil, polarRow, searchFlow, startingFlow } from './polar.ts';
import { pull } from './pull.ts';
import { prepareFoil, resultOf } from './solver.ts';

// One Reynolds number stands for all of them here, a whole table takes half a minute.
const contour = contourOf('naca2412');
const row = polarRow(contour, { reynolds: 200_000, critical: 9 });
const own = ownAirfoil('Mine', contour, REYNOLDS.map(() => row));

/** Milliseconds for whole polars on the slow computers of GitHub. */
const SLOW = 90_000;

describe('own airfoil', () => {
  test('has the same polar and stall as the table', () => {
    for (const degrees of [-4, 0, 4, 8]) {
      const [ours, theirs] = [own, 'naca2412' as const].map((airfoil) => polarAt(airfoil, degToRad(degrees), 200_000));
      expect(Math.abs(ours.cl - theirs.cl), `${degrees}`).toBeLessThan(0.03);
      expect(Math.abs(ours.cd / theirs.cd - 1), `${degrees}`).toBeLessThan(0.05);
      expect(Math.abs(ours.cm - theirs.cm), `${degrees}`).toBeLessThan(0.01);
    }
    const [ours, theirs] = [stallPoint(own, 200_000), stallPoint('naca2412', 200_000)];
    expect(Math.abs(ours.cl - theirs.cl)).toBeLessThan(0.05);
    expect(Math.abs(radToDeg(ours.alpha - theirs.alpha))).toBeLessThanOrEqual(1.01);
  });

  test('one angle agrees with the polar, even right after a leap', () => {
    const foil = prepareFoil(outlineOfContour(contour));
    const air = { reynolds: 200_000, critical: 9 };
    const calm = flowAt(foil, degToRad(4), air, null);
    for (const degrees of [-6, 10, 13, 15]) {
      const flow = flowAt(foil, degToRad(degrees), air, calm);
      const point = row[ALPHAS_DEG.indexOf(degrees)];
      expect(flow !== null, `${degrees}`).toBe(point !== null);
      if (flow && point) expect(Math.abs(resultOf(foil, flow).cl - point.cl), `${degrees}`).toBeLessThan(0.02);
    }
  });

  test.each([['upper', 4, -0.02], ['lower', 1, 0.02]] as const)('an airfoil with a dent in the %s side has a polar too', (side, index, by) => {
    // Neither of them had a single solution when the first guess was always laminar.
    const dented = pull(contourOf('naca4412'), side, index, 8, by);
    const air = { reynolds: 200_000, critical: 9 };
    const found = polarRow(dented, air);
    const flying = ALPHAS_DEG.flatMap((degrees, i) => (degrees >= 0 && degrees <= 8 ? [found[i]] : []));
    expect(flying.filter((point) => point === null).length).toBeLessThanOrEqual(1);
    // Whichever way the solver goes, it has to come to the same flow.
    const foil = prepareFoil(outlineOfContour(dented));
    const { flow } = searchFlow(dented, foil, degToRad(6), air);
    expect(Math.abs(resultOf(foil, flow!).cl - found[ALPHAS_DEG.indexOf(6)]!.cl)).toBeLessThan(0.01);
  }, SLOW);

  test.each(['6421', '6424'])('NACA %s has a flow even at the speed where its layer begins to return', (digits) => {
    // At Reynolds 60 000 the air comes off for good, at 200 000 there is a bubble. In between nothing was found.
    const { contour: thick } = nacaAirfoil(digits);
    const foil = prepareFoil(outlineOfContour(thick));
    const dragAt = (reynolds: number) => resultOf(foil, startingFlow(thick, foil, 0, { reynolds, critical: 9 })!).cd;
    expect(dragAt(80_000)).toBeLessThan(dragAt(60_000));
    expect(dragAt(80_000)).toBeGreaterThan(dragAt(200_000));
  });

  test('stalls where the solutions end, and holes are filled from their neighbours', () => {
    const at = (degrees: number) => ALPHAS_DEG.indexOf(degrees);
    const broken = row.map((point, i) => (i > at(10) || i === at(3) ? null : point));
    const airfoil = ownAirfoil('Broken', contour, REYNOLDS.map(() => broken));
    const cl = airfoil.cl[0];
    expect(cl[at(3)]).toBeCloseTo((cl[at(2)] + cl[at(4)]) / 2, 2);
    expect(radToDeg(stallPoint(airfoil, 200_000).alpha)).toBeCloseTo(10, 6);
    expect(airfoil.cd[0][at(20)]).toBeGreaterThan(0.1);
    expect(() => ownAirfoil('Nothing', contour, REYNOLDS.map(() => row.map(() => null)))).toThrow('No steady flow');
  });

  describe('a Reynolds number without solutions', () => {
    const none = row.map(() => null);
    const rows = REYNOLDS.map((_, i) => row.map((point) => point && { ...point, cd: point.cd * (1 - i / 100) }));
    const without = (isMissing: (reynolds: number) => boolean) => () => ownAirfoil('Bumpy', contour, REYNOLDS.map((reynolds, i) => (isMissing(reynolds) ? none : rows[i])));

    test('borrows from the nearest one at the ends of the table', () => {
      const slow = without((reynolds) => reynolds < 50_000)();
      expect(slow.cl[0]).toEqual(slow.cl[2]);
      expect(borrowedAt(slow)).toEqual({ slower: [30_000, 40_000], faster: [] });
      expect(borrowedAt(without((reynolds) => reynolds > 150_000)())).toEqual({ slower: [], faster: REYNOLDS.filter((reynolds) => reynolds > 150_000) });
      expect(borrowedAt(without(() => false)())).toEqual({ slower: [], faster: [] });
    });

    test('is between its neighbours elsewhere', () => {
      const airfoil = without((reynolds) => reynolds === 80_000)();
      const [before, here, after] = [60_000, 80_000, 100_000].map((reynolds) => airfoil.cd[REYNOLDS.indexOf(reynolds)][20]);
      expect(here).toBeLessThan(before);
      expect(here).toBeGreaterThan(after);
      expect(borrowedAt(airfoil)).toEqual({ slower: [], faster: [] });
    });

    test('is refused when it is one of many, or when only the stall has solutions', () => {
      expect(without((reynolds) => reynolds !== 100_000)).toThrow('at most speeds');
      expect(() => ownAirfoil('Stalled', contour, REYNOLDS.map(() => row.map((point, i) => (ALPHAS_DEG[i] > 8 ? point : null))))).toThrow('No steady flow');
    });
  });

  test('travels in the design and flies like the same airfoil from the table', () => {
    const wing = { ...trainer.wing, airfoil: own };
    const design = parseDesign(serializeDesign({ ...trainer, wing }));
    expect(design.wing.airfoil).toEqual(own);
    const table = analyze({ ...trainer, wing: { ...wing, airfoil: 'naca2412' } });
    const mine = analyze(design);
    expect(mine.flight.speed / table.flight.speed).toBeCloseTo(1, 1);
    expect(mine.staticMargin).toBeCloseTo(table.staticMargin, 3);
  });

  test('a damaged one is refused', () => {
    const damaged = (change: object) => serializeDesign({ ...trainer, wing: { ...trainer.wing, airfoil: { ...own, ...change } } });
    expect(() => parseDesign(damaged({ upper: [0] }))).toThrow('wing.airfoil.upper must have 41 numbers');
    expect(() => parseDesign(damaged({ cl: own.cl.slice(1) }))).toThrow('wing.airfoil.cl must have 10 rows');
    expect(() => parseDesign(damaged({ lower: own.upper, upper: own.lower }))).toThrow('sides crossed');
    expect(() => parseDesign(damaged({ cd: own.cd.map((values) => values.map(() => 'a')) }))).toThrow('wing.airfoil.cd');
  });
});
