import { Quaternion, Vector3 } from 'three';
import { describe, expect, test } from 'vitest';
import { geometryToBody } from '../core/axes.ts';
import { fromAngles, rotate } from '../core/quaternion.ts';
import { createStripModel } from '../core/strips.ts';
import { templates, trainer } from '../core/templates.ts';
import { degToRad } from '../core/units.ts';
import { add, cross, dot, norm, sub, unit, type Vec3 } from '../core/vec3.ts';
import { surfaceShapes } from './airplaneGeometry.ts';
import { ChaseCamera, drawingPose, type Look, PilotCamera, slicesOf, toView } from './flightPose.ts';

const level = { roll: 0, pitch: 0, yaw: 0 };
const NOSE: Vec3 = [-1, 0, 0];
const RIGHT: Vec3 = [0, 1, 0];
const UP: Vec3 = [0, 0, 1];

describe('pose of the drawing', () => {
  /** Where a direction in the drawing of the airplane points in the view: south, east, up. */
  const turned = (angles: Partial<typeof level>, direction: Vec3): Vec3 => {
    const { quaternion } = drawingPose({ position: [0, 0, 0], attitude: fromAngles({ ...level, ...angles }) }, [0, 0, 0]);
    const { x, y, z } = new Vector3(...direction).applyQuaternion(new Quaternion(...quaternion));
    return [x, y, z];
  };

  test('level flight to the north looks like the drawing in the editor', () => {
    for (const direction of [NOSE, RIGHT, UP]) expect(norm(sub(turned({}, direction), direction))).toBeLessThan(1e-12);
  });

  test('positive pitch lifts the nose', () => {
    expect(turned({ pitch: degToRad(30) }, NOSE)[2]).toBeCloseTo(0.5, 9);
  });

  test('positive roll lowers the right wing', () => {
    expect(turned({ roll: degToRad(30) }, RIGHT)[2]).toBeCloseTo(-0.5, 9);
  });

  test('heading east points the nose to the east and the right wing to the south', () => {
    const yaw = degToRad(90);
    expect(norm(sub(turned({ yaw }, NOSE), [0, 1, 0]))).toBeLessThan(1e-12);
    expect(norm(sub(turned({ yaw }, RIGHT), [1, 0, 0]))).toBeLessThan(1e-12);
  });

  test('all three turns together agree with the simulation', () => {
    const angles = { roll: 0.7, pitch: -0.4, yaw: 2.1 };
    const point: Vec3 = [0.3, -0.8, 0.2];
    const expected = toView(rotate(fromAngles(angles), geometryToBody(point)));
    expect(norm(sub(turned(angles, point), expected))).toBeLessThan(1e-12);
  });

  test('the CG is where the simulation has the airplane, in any attitude', () => {
    const center: Vec3 = [0.06, 0, -0.03];
    const state = { position: [12, -5, -8] as Vec3, attitude: fromAngles({ roll: 1, pitch: 0.5, yaw: -2 }) };
    const { position, quaternion } = drawingPose(state, center);
    const { x, y, z } = new Vector3(...center).applyQuaternion(new Quaternion(...quaternion)).add(new Vector3(...position));
    expect(norm(sub([x, y, z], [-12, -5, 8]))).toBeLessThan(1e-12);
  });
});

test.each(templates)('strips cover the whole skin once: $name', (design) => {
  const { mesh } = createStripModel(design);
  const shapes = surfaceShapes(design);
  const seen = new Set<number>();
  let shape = 0;
  for (let surface = 0; surface <= mesh.surfaceOfStrip[mesh.surfaceOfStrip.length - 1]; surface++) {
    const isSingle = design.fin?.place === 'fuselage' && surface === (design.tail ? 2 : 1);
    for (const side of isSingle ? ([0] as const) : ([1, -1] as const)) {
      for (const skin of shapes[shape++].skins) {
        const position = skin.getAttribute('position');
        const count = position.count / 4;
        const at = (i: number): Vec3 => [position.getX(i), position.getY(i), position.getZ(i)];
        const slices = slicesOf(mesh, surface, side, at((count - 1) / 2), at(count + (count - 1) / 2));
        slices.forEach(({ strip, from }, i) => {
          seen.add(strip);
          expect(from).toBeCloseTo(i ? slices[i - 1].to : 0, 5);
          expect(side * mesh.forcePoint[3 * strip + 1]).toBeGreaterThanOrEqual(0);
        });
        expect(slices[slices.length - 1].to).toBeCloseTo(1, 5);
      }
    }
  }
  expect(shape).toBe(shapes.length);
  expect(seen.size).toBe(mesh.count);
});

const FRAME = 1 / 60;
const { span } = trainer.wing;

/** Angle between the middle of the picture and a point in earth axes, sideways and up. */
function offCenter({ eye, target }: Look, position: Vec3): { aside: number; up: number } {
  const forward = unit(sub(target, eye));
  const right = unit(cross(forward, UP));
  const to = sub(toView(position), eye);
  const depth = dot(to, forward);
  return { aside: Math.atan2(dot(to, right), depth), up: Math.atan2(dot(to, cross(right, forward)), depth) };
}
const isInPicture = (look: Look, position: Vec3) => {
  const { aside, up } = offCenter(look, position);
  return Math.max(Math.abs(aside), Math.abs(up)) < look.fov / 2;
};

describe('camera of the pilot', () => {
  test('stands behind the throw, to the left, with the eyes 1.7 m above the ground', () => {
    const { eye } = new PilotCamera(degToRad(90), span).follow([0, 3, -2], 0); // thrown to the east
    expect(norm(sub(toView(eye), [5, -2.5, -1.7]))).toBeLessThan(1e-9);
  });

  test.each([
    ['close and fast', [-60, 0, -3], [25, 0, 0]],
    ['right over the head', [-60, -5, -12], [20, 0, 0]],
    ['up from the hand', [0, 0, -1.8], [3, 0, -14]],
  ] as [string, Vec3, Vec3][])('never loses an airplane that flies %s', (_, start, velocity) => {
    const camera = new PilotCamera(0, span);
    for (let time = 0; time < 6; time += FRAME) {
      const position = add(start, [velocity[0] * time, velocity[1] * time, velocity[2] * time]);
      expect(isInPicture(camera.follow(position, FRAME), position), `at ${time.toFixed(2)} s`).toBe(true);
    }
  });

  test('a distant airplane gets smaller, but less than it really does', () => {
    const sizeAt = (distance: number) => {
      const { fov } = new PilotCamera(0, span).follow([distance, 0, -2], 0);
      return 1 / (distance * Math.tan(fov / 2));
    };
    const ratio = sizeAt(25) / sizeAt(100);
    expect(ratio).toBeGreaterThan(1.5);
    expect(ratio).toBeLessThan(3);
  });

  test('keeps the horizon in the picture up to 15 degrees above it at 50 m', () => {
    const { eye, target, fov } = new PilotCamera(0, span).follow([50, 0, -15], 0);
    expect(Math.asin(unit(sub(target, eye))[2])).toBeLessThan(fov / 2);
  });
});

describe('camera behind the airplane', () => {
  const compass = ({ eye, target }: Look) => {
    const [north, east] = toView(sub(target, eye));
    return Math.atan2(east, north);
  };

  test('flies behind and above in level flight', () => {
    const camera = new ChaseCamera(0, span);
    const { eye } = camera.follow([30, 0, -10], [12, 0, 0], FRAME);
    const [north, east, down] = toView(eye);
    expect(north).toBeLessThan(28);
    expect(east).toBeCloseTo(0, 9);
    expect(-down).toBeGreaterThan(10.3);
  });

  test('goes around with a turn', () => {
    const camera = new ChaseCamera(0, span);
    for (let time = 0; time < 5; time += FRAME) {
      const course = Math.min(time, Math.PI / 2);
      camera.follow([0, 0, -20], [12 * Math.cos(course), 12 * Math.sin(course), 0], FRAME);
    }
    expect(compass(camera.follow([0, 0, -20], [0, 12, 0], FRAME))).toBeCloseTo(Math.PI / 2, 2);
  });

  test('stays on its side in loops and in vertical flight', () => {
    const camera = new ChaseCamera(0, span);
    for (let time = 0; time < 9; time += FRAME) {
      const climb = time < 6 ? (2 * Math.PI * time) / 3 : Math.PI / 2; // two loops, then straight up
      const look = camera.follow([0, 0, -30], [12 * Math.cos(climb), 0.01, -12 * Math.sin(climb)], FRAME);
      expect(Math.abs(compass(look)), `at ${time.toFixed(2)} s`).toBeLessThan(0.05);
      expect(isInPicture(look, [0, 0, -30])).toBe(true);
    }
  });

  test('turns around when the airplane really flies back', () => {
    const camera = new ChaseCamera(0, span);
    let look = camera.follow([0, 0, -20], [-12, 0, 0], FRAME);
    for (let time = 0; time < 6; time += FRAME) look = camera.follow([0, 0, -20], [-12, 0.01, 0], FRAME);
    expect(Math.abs(compass(look))).toBeCloseTo(Math.PI, 1);
  });

  test('never goes below the ground', () => {
    const camera = new ChaseCamera(0, span);
    for (let time = 0; time < 2; time += FRAME) {
      expect(camera.follow([0, 0, -0.1], [2, 0, -12], FRAME).eye[2]).toBeGreaterThanOrEqual(0.5);
    }
  });
});
