import { describe, expect, test } from 'vitest';
import { type Component, massProperties } from './mass.ts';
import type { Vec3 } from './vec3.ts';

const part = (mass: number, position: Vec3, size: Vec3 = [0, 0, 0]): Component => ({
  name: 'Part',
  mass,
  position,
  size,
});

describe('mass properties', () => {
  test('two points balance at their weighted average', () => {
    const { mass, centerOfGravity, inertia } = massProperties([part(3, [0, 0, 0]), part(1, [0.4, 0, 0])]);
    expect(mass).toBe(4);
    expect(centerOfGravity[0]).toBeCloseTo(0.1, 12);
    // Reduced mass 3*1/4 times the distance squared.
    expect(inertia.yy).toBeCloseTo(0.75 * 0.16, 12);
    expect(inertia.zz).toBeCloseTo(0.75 * 0.16, 12);
    expect(inertia.xx).toBeCloseTo(0, 12);
  });

  test('an offset adds inertia only about the two axes across it', () => {
    // Two 1 kg points 2 m apart, so each is 1 m from the CG: 2 kg m^2 about both axes across.
    const pairAlong = (axis: number) => {
      const position = (side: number) => [0, 1, 2].map((i) => (i === axis ? side : 0)) as unknown as Vec3;
      const { xx, yy, zz } = massProperties([part(1, position(1)), part(1, position(-1))]).inertia;
      return [xx, yy, zz];
    };
    expect(pairAlong(0)).toEqual([0, 2, 2]);
    expect(pairAlong(1)).toEqual([2, 0, 2]);
    expect(pairAlong(2)).toEqual([2, 2, 0]);
  });

  test('a box has the textbook inertia about every axis', () => {
    const { xx, yy, zz } = massProperties([part(12, [1, 2, 3], [3, 4, 5])]).inertia;
    expect(xx).toBeCloseTo(4 ** 2 + 5 ** 2, 12);
    expect(yy).toBeCloseTo(3 ** 2 + 5 ** 2, 12);
    expect(zz).toBeCloseTo(3 ** 2 + 4 ** 2, 12);
  });

  test('cutting a box in half changes nothing', () => {
    const whole = massProperties([part(2, [0, 0, 0], [0.4, 0.1, 0.2])]);
    const halves = massProperties([
      part(1, [-0.1, 0, 0], [0.2, 0.1, 0.2]),
      part(1, [0.1, 0, 0], [0.2, 0.1, 0.2]),
    ]);
    expect(whole.inertia.yy).toBeCloseTo((2 * (0.4 ** 2 + 0.2 ** 2)) / 12, 12);
    for (const key of ['xx', 'yy', 'zz', 'xy', 'xz', 'yz'] as const) {
      expect(halves.inertia[key]).toBeCloseTo(whole.inertia[key], 12);
    }
  });

  test('moving the whole airplane does not change its inertia', () => {
    const parts = [part(0.5, [0, 0.1, 0.02], [0.2, 0.3, 0.01]), part(0.2, [0.6, -0.1, 0.1])];
    const moved = parts.map((p) => ({ ...p, position: [p.position[0] + 5, p.position[1], p.position[2] - 2] as Vec3 }));
    const a = massProperties(parts).inertia;
    const b = massProperties(moved).inertia;
    for (const key of ['xx', 'yy', 'zz', 'xy', 'xz', 'yz'] as const) expect(b[key]).toBeCloseTo(a[key], 9);
  });

  test('a high tail and a low nose give a positive Ixz', () => {
    // Body axes: the tail has x < 0 and z < 0, the nose x > 0 and z > 0. Both add a positive product.
    const highTail = massProperties([part(1, [0.5, 0, 0.1]), part(1, [-0.5, 0, -0.1])]);
    expect(highTail.inertia.xz).toBeCloseTo(2 * 0.5 * 0.1, 12);
  });

  test('20 g on the tail moves the CG of the reference airplane as SPEC.md says', () => {
    // SPEC.md: about 12 mm and 6 % of static margin for the 0.9 kg airplane with CG at 84 mm.
    const { centerOfGravity } = massProperties([part(0.9, [0.084, 0, 0]), part(0.02, [0.62 + 0.055, 0, 0.03])]);
    const shift = centerOfGravity[0] - 0.084;
    expect(shift).toBeCloseTo((0.02 * (0.675 - 0.084)) / 0.92, 12);
    expect(shift * 1000).toBeCloseTo(12.8, 1);
    expect((shift / 0.2) * 100).toBeCloseTo(6.4, 1);
  });

  test('rejects an airplane without mass', () => {
    expect(() => massProperties([])).toThrow('Total mass must be positive');
  });
});
