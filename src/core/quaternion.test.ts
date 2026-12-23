import { describe, expect, test } from 'vitest';
import { fromAngles, type Quaternion, rotate, toAngles, turned, unrotate } from './quaternion.ts';
import type { Vec3 } from './vec3.ts';

const close = (actual: readonly number[], expected: readonly number[], digits = 12) =>
  actual.forEach((value, i) => expect(value).toBeCloseTo(expected[i], digits));

describe('attitude', () => {
  test('nose up, right wing down and nose right point where they should', () => {
    const right = Math.PI / 2;
    close(rotate(fromAngles({ roll: 0, pitch: right, yaw: 0 }), [1, 0, 0]), [0, 0, -1]); // nose to the sky
    close(rotate(fromAngles({ roll: right, pitch: 0, yaw: 0 }), [0, 1, 0]), [0, 0, 1]); // right wing to the ground
    close(rotate(fromAngles({ roll: 0, pitch: 0, yaw: right }), [1, 0, 0]), [0, 1, 0]); // nose to the east
  });

  test('angles and back, vectors there and back', () => {
    const angles = { roll: 0.7, pitch: -0.4, yaw: 2.1 };
    const q = fromAngles(angles);
    const back = toAngles(q);
    close([back.roll, back.pitch, back.yaw], [0.7, -0.4, 2.1]);
    close(unrotate(q, rotate(q, [1, 2, 3])), [1, 2, 3]);
  });

  test('turning in small steps equals one big turn', () => {
    const rates: Vec3 = [0.4, -0.9, 0.2];
    let q: Quaternion = fromAngles({ roll: 0.2, pitch: 0.1, yaw: 0 });
    const once = turned(q, rates, 1.5);
    for (let i = 0; i < 1500; i++) q = turned(q, rates, 1e-3);
    close(q, once, 10);
    expect(toAngles(turned([1, 0, 0, 0], [0, 0, 0.3], 1)).yaw).toBeCloseTo(0.3, 12);
  });
});
