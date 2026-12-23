import { expect, test } from 'vitest';
import { polarAt } from './airfoils.ts';
import { fuselageDragArea, surfaceDragArea } from './drag.ts';
import { buildMesh } from './mesh.ts';
import { reynoldsNumber } from './air.ts';

test('a wing without lift has the friction of its airfoil', () => {
  const sections = [0, 0.7].map((y) => ({ leadingEdge: [0, y, 0] as const, chord: 0.2, incidence: 0 }));
  const airplane = {
    surfaces: [{ name: 'Wing', mirrored: true, sections }],
    reference: { area: 0.28, chord: 0.2, span: 1.4 },
  };
  const mesh = buildMesh(airplane, { spanwise: 6, chordwise: 2 });
  const calm = Array.from(mesh.chordOfStrip, () => 0);
  const expected = polarAt('naca0009', 0, reynoldsNumber(10, 0.2)).cd * 0.28;
  expect(surfaceDragArea(mesh, ['naca0009'], calm, 10) / expected).toBeCloseTo(1, 9);
  const lifting = calm.map(() => 0.1);
  expect(surfaceDragArea(mesh, ['naca0009'], lifting, 10)).toBeGreaterThan(expected);
});

test('friction of a slender body is close to a plate: Cf = 0.0048 at Re = 650 000', () => {
  const [length, side] = [0.949, 0.03];
  const wetted = 1.4 * 2 * side * length;
  const friction = fuselageDragArea({ x: 0, z: 0, length, width: side, height: side, mass: 0 }, 10) / wetted;
  expect(friction / 0.0048).toBeGreaterThan(1);
  expect(friction / 0.0048).toBeLessThan(1.12);
});
