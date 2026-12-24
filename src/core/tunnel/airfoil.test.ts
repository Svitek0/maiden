import { expect, test } from 'vitest';
import { nacaAirfoil } from '../foil/naca.ts';
import { outlineOfContour } from '../foil/outline.ts';
import { Tunnel } from './tunnel.ts';
import { wallsOf } from './walls.ts';

// NACA 0012 at zero angle in laminar flow: https://arxiv.org/pdf/2006.10487, table 1. The solver from phase 9
// gives 0.120 and 0.054. The airfoil stands in free air there. The walls and the inlet of a tunnel as small as
// this one, or the one in the app, add a few percent.

test.each([
  { reynolds: 1000, known: 0.119, tolerance: 0.05, chord: 40 },
  { reynolds: 5000, known: 0.052, tolerance: 0.1, chord: 64 },
])('drag of NACA 0012 at Reynolds $reynolds', ({ reynolds, known, tolerance, chord }) => {
  const speed = 0.1;
  const [width, height] = [4 * chord, 3 * chord];
  const outline = outlineOfContour(nacaAirfoil('0012').contour).map(([x, z]) => [(1.5 + x) * chord, (height - 1) / 2 + z * chord] as const);
  const inflow = new Float32Array(height).fill(speed);
  const setup = { width, height, viscosity: (speed * chord) / reynolds, inflow, sides: 'sliding', openEnd: 'inlet', calming: 0, warmup: 0 } as const;
  const tunnel = new Tunnel(setup, wallsOf(outline, width, height));
  tunnel.step((8 * chord) / speed);
  const unit = 0.5 * speed ** 2 * chord;
  expect(Math.abs(tunnel.force.x / unit / known - 1)).toBeLessThan(tolerance);
  expect(Math.abs(tunnel.force.y / unit)).toBeLessThan(0.001);
});
