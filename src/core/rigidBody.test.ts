import { describe, expect, test } from 'vitest';
import { GRAVITY } from './air.ts';
import type { MassProperties } from './mass.ts';
import { modesOf } from './modes.ts';
import { linearize, type Loads, type BodyState, motionRates } from './rigidBody.ts';
import * as boeing from './testdata/boeing747.ts';
import { add, cross, dot, norm, scale, type Vec3 } from './vec3.ts';

const still: BodyState = { velocity: [10, 0, 0], rates: [0, 0, 0], roll: 0, pitch: 0 };
const body: MassProperties = {
  mass: 2,
  centerOfGravity: [0, 0, 0],
  inertia: { xx: 0.03, yy: 0.06, zz: 0.08, xy: 0.004, xz: -0.006, yz: 0.002 },
};
const none: Loads = { force: [0, 0, 0], moment: [0, 0, 0] };

describe('equations of motion', () => {
  test('without air everything falls down, whatever the attitude', () => {
    const { velocity } = motionRates(body, { ...still, roll: 0.7, pitch: -0.4 }, none);
    expect(norm(velocity)).toBeCloseTo(GRAVITY, 12);
    const [, right] = motionRates(body, { ...still, roll: 0.5 }, none).velocity;
    expect(right).toBeCloseTo(GRAVITY * Math.sin(0.5), 12); // right wing down, slides to the right
  });

  test('a turning airplane sees the vertical turn the other way', () => {
    // Direction of gravity in body axes. It stays put in space, so inside it changes by down x rates.
    const down = (roll: number, pitch: number): Vec3 => [
      -Math.sin(pitch),
      Math.cos(pitch) * Math.sin(roll),
      Math.cos(pitch) * Math.cos(roll),
    ];
    const [roll, pitch, rates, dt] = [0.6, 0.4, [0.5, -0.8, 1.1] as Vec3, 1e-6];
    const change = motionRates(body, { ...still, rates, roll, pitch }, none);
    const later = down(roll + change.roll * dt, pitch + change.pitch * dt);
    const seen = scale(add(later, scale(down(roll, pitch), -1)), 1 / dt);
    cross(down(roll, pitch), rates).forEach((expected, axis) => expect(seen[axis]).toBeCloseTo(expected, 5));
  });

  test('free spinning keeps the energy and the angular momentum', () => {
    const { xx, yy, zz, xy, xz, yz } = body.inertia;
    const momentum = ([p, q, r]: Vec3): Vec3 => [
      xx * p - xy * q - xz * r,
      -xy * p + yy * q - yz * r,
      -xz * p - yz * q + zz * r,
    ];
    const energy = (rates: Vec3) => dot(rates, momentum(rates)) / 2;
    const turn = (rates: Vec3) => motionRates(body, { ...still, rates }, none).rates;
    let rates: Vec3 = [3, -2, 5];
    const [startEnergy, startMomentum] = [energy(rates), norm(momentum(rates))];
    const dt = 1e-3;
    for (let i = 0; i < 2000; i++) {
      const k1 = turn(rates);
      const k2 = turn(add(rates, scale(k1, dt / 2)));
      const k3 = turn(add(rates, scale(k2, dt / 2)));
      const k4 = turn(add(rates, scale(k3, dt)));
      rates = add(rates, scale(add(add(k1, scale(add(k2, k3), 2)), k4), dt / 6));
    }
    expect(energy(rates) / startEnergy).toBeCloseTo(1, 9);
    expect(norm(momentum(rates)) / startMomentum).toBeCloseTo(1, 9);
    expect(norm(cross(rates, [3, -2, 5]))).toBeGreaterThan(1); // it does tumble
  });
});

describe('Boeing 747 from the textbook', () => {
  const modes = modesOf(boeing.rate, boeing.cruise);

  test.each(Object.entries(boeing.published))('%s', (name, { re, im }) => {
    const { value } = modes.find((mode) => mode.name === name)!;
    expect(Math.abs(value.re / re - 1)).toBeLessThan(0.01);
    if (im === 0) expect(value.im).toBe(0);
    else expect(Math.abs(value.im / im - 1)).toBeLessThan(0.002);
  });

  test('longitudinal and lateral motion do not mix', () => {
    const matrix = linearize(boeing.rate, boeing.cruise);
    const mixed = [...matrix.slice(0, 4).flatMap((row) => row.slice(4)), ...matrix.slice(4).flatMap((row) => row.slice(0, 4))];
    expect(Math.max(...mixed.map(Math.abs))).toBeLessThan(1e-6);
  });
});
