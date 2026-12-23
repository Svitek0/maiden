import { GRAVITY } from '../air.ts';
import type { MassProperties } from '../mass.ts';
import { type BodyState, type Loads, motionRates } from '../rigidBody.ts';

/**
 * Boeing 747-100 at 40 000 ft and Mach 0.8, cruise case of Etkin and Reid, Dynamics of Flight,
 * 3rd edition, chapter 6. Dimensional derivatives in SI units. The book has them rounded to four
 * digits, so its eigenvalues can be matched to about half a percent.
 */
const mass = 2.83176e6 / 9.81;
const speed = 235.9;
const body: MassProperties = {
  mass,
  centerOfGravity: [0, 0, 0],
  inertia: { xx: 0.247e8, yy: 0.449e8, zz: 0.673e8, xy: 0, xz: -0.212e7, yz: 0 },
};

export const cruise: BodyState = { velocity: [speed, 0, 0], rates: [0, 0, 0], roll: 0, pitch: 0 };

function loads({ velocity: [u, v, w], rates: [p, q, r], roll, pitch }: BodyState): Loads {
  const faster = u - speed;
  const X = -1.982e3 * faster + 4.025e3 * w;
  const Z = -2.595e4 * faster - 9.03e4 * w - 4.524e5 * q;
  // The book also has forces that depend on how fast w changes. Our model has none, so they
  // are solved for here.
  const weight = mass * GRAVITY;
  const delayZ = 1.909e3;
  const wRate = (Z + weight * (Math.cos(pitch) * Math.cos(roll) - 1) + mass * (q * u - p * v)) / (mass - delayZ);
  return {
    force: [X, -1.61e4 * v, Z - weight + delayZ * wRate],
    moment: [
      -3.062e5 * v - 1.076e7 * p + 9.925e6 * r,
      1.593e4 * faster - 1.563e5 * w - 1.521e7 * q - 1.702e4 * wRate,
      2.131e5 * v - 1.33e6 * p - 8.934e6 * r,
    ],
  };
}

export const rate = (state: BodyState): BodyState => motionRates(body, state, loads(state));

/** Eigenvalues printed in the book. */
export const published = {
  'Short period': { re: -0.3719, im: 0.8875 },
  Phugoid: { re: -0.003289, im: 0.06723 },
  Roll: { re: -0.56248, im: 0 },
  'Dutch roll': { re: -0.033011, im: 0.94655 },
  Spiral: { re: -0.0072973, im: 0 },
} as const;
