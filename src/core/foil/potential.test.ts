import { describe, expect, test } from 'vitest';
import { degToRad } from '../units.ts';
import { type Outline, panelsOf } from './outline.ts';
import { potentialOf, pressureForces, surfaceSpeed, velocityAt } from './potential.ts';

// The Joukowski map z = c + 1/c turns the flow around a circle, known exactly, into the flow around
// an airfoil with a cusp at the trailing edge (Katz and Plotkin, chapter 6).
function joukowski(thickness: number, camber: number, count = 400) {
  const [mx, mz] = [-thickness, camber];
  const radius = Math.hypot(1 - mx, mz);
  const start = -Math.asin(mz / radius);
  const map = (angle: number) => {
    const [cx, cz] = [mx + radius * Math.cos(angle), mz + radius * Math.sin(angle)];
    const r2 = cx * cx + cz * cz;
    return { cx, cz, x: cx + cx / r2, z: cz - cz / r2 };
  };
  const raw = Array.from({ length: count + 1 }, (_, i) => map(start + (2 * Math.PI * i) / count));
  const left = Math.min(...raw.map(({ x }) => x));
  const chord = 2 - left;
  const outline: Outline = raw.map(({ x, z }) => [(x - left) / chord, z / chord]);
  /** Speed on the surface at the angle on the circle. */
  const speed = (angle: number, alpha: number) => {
    const { cx, cz } = map(angle);
    const onCircle = 2 * Math.sin(angle - alpha) + 2 * Math.sin(alpha - start); // Kutta at `start`
    // |dz/dc| = |1 - 1/c^2|
    const r4 = (cx * cx + cz * cz) ** 2;
    const [re, im] = [1 - (cx * cx - cz * cz) / r4, (2 * cx * cz) / r4];
    return onCircle / Math.hypot(re, im);
  };
  const lift = (alpha: number) => (8 * Math.PI * radius * Math.sin(alpha - start)) / chord;
  const at = (angle: number) => (({ x, z }) => [(x - left) / chord, z / chord] as const)(map(angle));
  return { outline, speed, lift, start, at };
}

describe('flow without friction', () => {
  for (const [thickness, camber] of [[0.1, 0], [0.08, 0.1]]) {
    for (const degrees of [0, 5, 12]) {
      test(`matches a Joukowski airfoil (${thickness}, ${camber}) at ${degrees} degrees`, () => {
        const exact = joukowski(thickness, camber);
        const alpha = degToRad(degrees);
        const panels = panelsOf(exact.outline);
        const potential = potentialOf(panels);
        const speed = surfaceSpeed(potential, alpha);
        const { cl } = pressureForces(panels, speed, alpha);
        const wanted = exact.lift(alpha);
        expect(Math.abs(cl - wanted)).toBeLessThan(0.005 * Math.max(wanted, 1));

        // Pressure at every corner that is not right at the cusp.
        let worst = 0;
        for (let i = 0; i < panels.x.length; i++) {
          if (panels.x[i] > 0.97) continue;
          // The angle on the circle whose point is the closest.
          let [best, distance] = [0, Infinity];
          for (let step = 0.02, center = Math.PI + exact.start, half = Math.PI; step > 1e-9; half = 2 * step, center = best, step /= 20) {
            for (let angle = center - half; angle <= center + half; angle += step) {
              const [x, z] = exact.at(angle);
              const d = Math.hypot(x - panels.x[i], z - panels.z[i]);
              if (d < distance) [best, distance] = [angle, d];
            }
          }
          worst = Math.max(worst, Math.abs(speed[i] ** 2 - exact.speed(best, alpha) ** 2) / Math.max(1, exact.speed(best, alpha) ** 2));
        }
        expect(worst).toBeLessThan(0.02);
      });
    }
  }

  test('the air inside stands still and far away nothing changes', () => {
    const { outline } = joukowski(0.1, 0.05);
    const potential = potentialOf(panelsOf(outline));
    const speed = surfaceSpeed(potential, 0.1);
    expect(Math.hypot(...velocityAt(potential, speed, 0.1, 0.3, 0.03))).toBeLessThan(0.01);
    const far = velocityAt(potential, speed, 0.1, -2000, 0);
    expect(Math.hypot(far[0] - Math.cos(0.1), far[1] - Math.sin(0.1))).toBeLessThan(1e-3);
  });
});
