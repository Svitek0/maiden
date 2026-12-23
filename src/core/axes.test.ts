import { describe, expect, test } from 'vitest';
import {
  airVelocityAt,
  type FlowState,
  flowStateOf,
  freestream,
  fromWindAxes,
  geometryToBody,
  ratesFromDimensionless,
  toWindAxes,
} from './axes.ts';
import { cross, dot, norm, scale, type Vec3 } from './vec3.ts';

const still: FlowState = { speed: 0, alpha: 0, beta: 0, p: 0, q: 0, r: 0 };
const origin: Vec3 = [0, 0, 0];
const expectVec = (actual: Vec3, expected: Vec3) =>
  expected.forEach((value, i) => expect(actual[i]).toBeCloseTo(value, 12));

// Every sign here is checked against what a pilot would see, not against another formula.
describe('axes', () => {
  test('the conversion is a rotation: it keeps cross products and undoes itself', () => {
    const a: Vec3 = [1, 2, 3];
    const b: Vec3 = [-4, 5, 0.5];
    expectVec(cross(geometryToBody(a), geometryToBody(b)), geometryToBody(cross(a, b)));
    expectVec(geometryToBody(geometryToBody(a)), a);
  });

  test('air comes from the front, from below at positive alpha, from the right at positive beta', () => {
    expectVec(freestream({ speed: 10, alpha: 0, beta: 0 }), [10, 0, 0]);
    expect(freestream({ speed: 10, alpha: 0.1, beta: 0 })[2]).toBeGreaterThan(0);
    expect(freestream({ speed: 10, alpha: 0, beta: 0.1 })[1]).toBeLessThan(0);
    expect(norm(freestream({ speed: 10, alpha: 0.3, beta: 0.2 }))).toBeCloseTo(10, 12);
  });

  test('roll right: the right wing goes down and meets air from below', () => {
    expectVec(airVelocityAt([0, 0.6, 0], origin, { ...still, p: 2 }), [0, 0, 1.2]);
  });

  test('pitch up: the tail goes down and meets air from below', () => {
    expectVec(airVelocityAt([0.7, 0, 0], origin, { ...still, q: 2 }), [0, 0, 1.4]);
  });

  test('yaw right: the tail swings left and meets air flowing to the right', () => {
    expectVec(airVelocityAt([0.7, 0, 0], origin, { ...still, r: 2 }), [0, 1.4, 0]);
  });

  test('the center of rotation feels no rotation', () => {
    const center: Vec3 = [0.06, 0, 0.01];
    expectVec(airVelocityAt(center, center, { ...still, speed: 13, p: 1, q: 2, r: 3 }), [13, 0, 0]);
  });

  test('moments: lift ahead of the CG raises the nose, lift on the left wing rolls right', () => {
    const lift: Vec3 = [0, 0, 1];
    const [, pitch] = geometryToBody(cross([-0.1, 0, 0], lift));
    const [roll] = geometryToBody(cross([0, -0.3, 0], lift));
    expect(pitch).toBeCloseTo(0.1, 12);
    expect(roll).toBeCloseTo(0.3, 12);
  });

  test('moments: a push to the left on the fin turns the nose right', () => {
    const [, , yaw] = geometryToBody(cross([0.6, 0, 0], [0, -1, 0]));
    expect(yaw).toBeCloseTo(0.6, 12);
  });

  test('wind axes: drag is along the flow, lift and side force do no work', () => {
    const state = { alpha: 0.2, beta: 0.15 };
    const flow = freestream({ speed: 1, ...state });
    const force: Vec3 = [0.3, -0.7, 2];
    const { lift, drag, side } = toWindAxes(force, state);
    expect(drag).toBeCloseTo(dot(force, flow), 12);
    expect(Math.hypot(lift, drag, side)).toBeCloseTo(norm(force), 12);
    expect(toWindAxes([0, 0, 1], { alpha: 0, beta: 0 })).toEqual({ lift: 1, drag: 0, side: 0 });
    expect(toWindAxes([0, 1, 0], { alpha: 0, beta: 0 }).side).toBe(1);
  });

  test('dimensionless rates use span for roll and yaw, chord for pitch', () => {
    const rates = ratesFromDimensionless({ p: 0.1, q: 0.01, r: 0.1 }, 12, { chord: 0.2, span: 1.2 });
    expect(rates.p).toBeCloseTo(2, 12);
    expect(rates.q).toBeCloseTo(1.2, 12);
    expect(rates.r).toBeCloseTo(2, 12);
  });
});

test('wind axes there and back', () => {
  const force: Vec3 = [1.2, -3.4, 5.6];
  const angles = { alpha: 0.3, beta: -0.4 };
  const back = fromWindAxes(toWindAxes(force, angles), angles);
  back.forEach((value, i) => expect(value).toBeCloseTo(force[i], 12));
});

test('the flight state follows from the velocity of the airplane', () => {
  const state = { speed: 12, alpha: 0.2, beta: -0.1, p: 1, q: 2, r: 3 };
  // The airplane moves against the air it feels.
  const velocity = geometryToBody(scale(freestream(state), -1));
  const found = flowStateOf(velocity, [1, 2, 3]);
  for (const key of ['speed', 'alpha', 'beta', 'p', 'q', 'r'] as const) expect(found[key]).toBeCloseTo(state[key], 12);
});
