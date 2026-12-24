import { describe, expect, test } from 'vitest';
import { ALPHAS_DEG, contourOf, polarAt, REYNOLDS, stallPoint } from '../airfoils.ts';
import { parseDesign, serializeDesign } from '../design.ts';
import { analyze } from '../performance.ts';
import { trainer } from '../templates.ts';
import { degToRad, radToDeg } from '../units.ts';
import { outlineOfContour } from './outline.ts';
import { borrowedAt, flowAt, ownAirfoil, polarRow } from './polar.ts';
import { prepareFoil, resultOf } from './solver.ts';

// One Reynolds number stands for all of them here, a whole table takes half a minute.
const contour = contourOf('naca2412');
const row = polarRow(contour, { reynolds: 200_000, critical: 9 });
const own = ownAirfoil('Mine', contour, REYNOLDS.map(() => row));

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

  test('a Reynolds number without solutions borrows from the next one', () => {
    const none = row.map(() => null);
    const airfoil = ownAirfoil('Bumpy', contour, REYNOLDS.map((_, i) => (i < 2 ? none : row.map((point) => point && { ...point, cd: point.cd * (1 - i / 100) }))));
    expect(airfoil.cl[0]).toEqual(airfoil.cl[2]);
    expect(borrowedAt(airfoil)).toEqual([30_000, 40_000]);
    expect(borrowedAt(ownAirfoil('Fine', contour, REYNOLDS.map((_, i) => row.map((point) => point && { ...point, cd: point.cd * (1 - i / 100) }))))).toEqual([]);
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
