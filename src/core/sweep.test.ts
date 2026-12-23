import { describe, expect, test } from 'vitest';
import { AIR_DENSITY } from './air.ts';
import type { Design } from './design.ts';
import { createFlightModel, steadyLoads } from './flight.ts';
import { analyze, sweepAlpha } from './performance.ts';
import { templates, trainer } from './templates.ts';
import { degToRad, radToDeg } from './units.ts';

/** The same airplane in the model it flies with: other vortices, and drag summed up as forces. */
function inFlight(design: Design, alpha: number, speed: number) {
  const model = createFlightModel(design);
  const { area, chord } = model.strips.reference;
  const [forward, down] = [Math.cos(alpha), Math.sin(alpha)];
  const { loads } = steadyLoads(model, [speed * forward, 0, speed * down], [0, 0, 0], { elevator: design.elevatorNeutral });
  const [x, , z] = loads.force;
  const pressure = (AIR_DENSITY / 2) * speed ** 2 * area;
  return {
    CL: (x * down - z * forward) / pressure,
    CD: -(x * forward + z * down) / pressure,
    Cm: loads.moment[1] / (pressure * chord),
  };
}

const at = (sweep: ReturnType<typeof sweepAlpha>, degrees: number) =>
  sweep.points.find(({ alpha }) => Math.abs(alpha - degToRad(degrees)) < 1e-9)!;

describe.each(templates.map((design) => [design.name, design] as const))('curves of the %s', (_, design) => {
  const sweep = sweepAlpha(design);

  test.each([0, 3, 6, 9])('agree with the flight model at %i°', (degrees) => {
    const { CL, CD } = at(sweep, degrees);
    const flight = inFlight(design, degToRad(degrees), sweep.speed);
    expect(Math.abs(CL - flight.CL)).toBeLessThan(0.02);
    expect(Math.abs(CD / flight.CD - 1)).toBeLessThan(0.05);
  });

  test('pass through the numbers of the editor', () => {
    const { flight, dynamics } = analyze(design);
    const { released } = sweep;
    expect(flight.isReleased).toBe(true);
    expect(released!.CL).toBeCloseTo(flight.CL, 3);
    // The search for the lift of every strip stops at changes of 3e-4.
    expect(Math.abs(released!.Cm)).toBeLessThan(3e-4);
    expect(released!.CL / released!.CD / dynamics!.glideRatio).toBeCloseTo(1, 2);
  });

  test('are smooth: no half a degree jumps', () => {
    const bends = (read: (point: (typeof sweep.points)[number]) => number) =>
      sweep.points.slice(2).map((point, i) => Math.abs(read(point) - 2 * read(sweep.points[i + 1]) + read(sweep.points[i])));
    expect(Math.max(...bends(({ CL }) => CL))).toBeLessThan(0.03);
    expect(Math.max(...bends(({ CD }) => CD))).toBeLessThan(0.01);
  });
});

test('friction upside down is read at the angle of the real airfoil', () => {
  // The polar of a cambered airfoil is steep there. With the angle of the ideal one it was 50 % off.
  const sweep = sweepAlpha(trainer);
  expect(at(sweep, -6).CD / inFlight(trainer, degToRad(-6), sweep.speed).CD).toBeCloseTo(1, 1);
});

test('the curves end where the wing begins to stall', () => {
  const { points, ends, speed } = sweepAlpha(trainer);
  expect(ends).toEqual({ low: 'stall', high: 'stall' });
  const last = points[points.length - 1].alpha;
  const held = (alpha: number) => analyze(trainer, { angles: { alpha, elevator: 0, aileron: 0 } });
  expect(held(last).flight.speed).toBe(speed);
  expect(held(last).trial!.stalledShare).toBe(0);
  expect(held(last + degToRad(0.5)).trial!.stalledShare).toBeGreaterThan(0);
  expect(radToDeg(last)).toBeGreaterThan(10);
});
