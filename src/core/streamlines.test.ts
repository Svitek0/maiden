import { describe, expect, test } from 'vitest';
import { velocityField } from './flow.ts';
import { analyze } from './performance.ts';
import { streamlinesAroundWing, traceStreamline } from './streamlines.ts';
import { templates, trainer } from './templates.ts';
import type { Vec3 } from './vec3.ts';

describe('tracing', () => {
  /** Air turning about the z axis. Its streamlines are circles. */
  const vortex = ([x, y]: Vec3): Vec3 => [-y, x, 0];
  const around = (tolerance: number) => {
    let turned = 0;
    let last = 0;
    return traceStreamline(vortex, [1, 0, 0], {
      direction: 1,
      tolerance,
      longestStep: 0.5,
      isOutside: ([x, y]) => {
        const angle = Math.atan2(y, x);
        turned += (angle - last + 3 * Math.PI) % (2 * Math.PI) - Math.PI;
        last = angle;
        return turned > 2 * Math.PI;
      },
    });
  };
  const drift = (points: Vec3[]) => Math.abs(Math.hypot(...points.at(-1)!) - 1);

  test('goes around a circle and comes back', () => {
    expect(drift(around(1e-5))).toBeLessThan(3e-4);
  });

  test('a smaller tolerance gives a smaller error and more steps', () => {
    const [rough, fine] = [around(1e-3), around(1e-6)];
    expect(drift(fine)).toBeLessThan(drift(rough) / 50);
    expect(fine.length).toBeGreaterThan(rough.length);
  });

  test('has no visible corners and the points added inside a step lie on the circle', () => {
    const points = around(1e-3);
    const directions = points.slice(1).map(([x, y], i) => Math.atan2(y - points[i][1], x - points[i][0]));
    for (let i = 1; i < directions.length; i++) {
      const bend = Math.abs(((directions[i] - directions[i - 1] + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
      expect(bend).toBeLessThan(0.08);
    }
    // As far off as the line itself, which drifts away a little with every step.
    for (const point of points) expect(Math.abs(Math.hypot(...point) - 1)).toBeLessThan(1.5 * drift(points));
  });

  test('is of the third order', () => {
    // The step shrinks with the cube root of the tolerance and the error of the line follows
    // the third power of the step, so both fall at the same rate.
    const ratio = drift(around(1e-4)) / drift(around(1e-7));
    expect(ratio).toBeGreaterThan(300);
    expect(ratio).toBeLessThan(3000);
  });

  test('going back returns to the start', () => {
    const { flight } = analyze(trainer);
    const velocity = velocityField(flight);
    const start: Vec3 = [-0.3, 0.3, 0.02];
    const options = { tolerance: 1e-6, longestStep: 0.05 };
    const there = traceStreamline(velocity, start, { ...options, direction: 1, isOutside: ([x]) => x > 0.15 });
    const back = traceStreamline(velocity, there.at(-1)!, { ...options, direction: -1, isOutside: ([x]) => x < -0.3 });
    // The last step ends a little further ahead, so compare y and z only.
    expect(back.at(-1)![1]).toBeCloseTo(start[1], 4);
  });

  test('a line caught in a vortex ends', () => {
    const points = traceStreamline(vortex, [1, 0, 0], {
      direction: 1,
      tolerance: 1e-3,
      longestStep: 0.1,
      isOutside: () => false,
    });
    // At most 300 steps, each drawn with a few points.
    expect(points.length).toBeLessThan(300 * 4);
  });
});

describe('streamlines around the wing', () => {
  const lines = streamlinesAroundWing(trainer, analyze(trainer).flight, true).filter(({ points }) => points[0][1] > 0);

  test('run from ahead of the wing to behind the tail', () => {
    for (const { points } of lines) {
      expect(points[0][0]).toBeLessThan(-0.2);
      expect(points.at(-1)![0]).toBeGreaterThan(trainer.tail!.x + trainer.tail!.rootChord);
      for (let i = 1; i < points.length; i++) expect(points[i][0]).toBeGreaterThan(points[i - 1][0]);
    }
  });

  test('air above the wing moves inwards and air below it outwards', () => {
    // Pressure is lower above and higher below, so the air flows around the tip.
    for (const { side, points } of lines) {
      const overWing = points.filter(([x]) => x > 0 && x < 0.22);
      const drift = overWing.at(-1)![1] - overWing[0][1];
      if (overWing[0][1] < 0.2) continue; // too weak near the middle
      if (side === 'above') expect(drift).toBeLessThan(0);
      else expect(drift).toBeGreaterThan(0);
    }
  });

  test.each(templates.map((design) => [design.name, design] as const))('%s has all of them', (_, design) => {
    const all = streamlinesAroundWing(design, analyze(design).flight, true);
    expect(all).toHaveLength(32);
    for (const { points } of all) expect(points.flat().every(Number.isFinite)).toBe(true);
  });

  test('tracing both halves gives the same as the mirror image', () => {
    const { flight } = analyze(trainer);
    const [mirrored, traced] = [true, false].map((isSymmetric) => streamlinesAroundWing(trainer, flight, isSymmetric));
    mirrored.forEach(({ points }, i) => {
      const [a, b] = [points.at(-1)!, traced[i].points.at(-1)!];
      expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).toBeLessThan(1e-9);
    });
  });
});
