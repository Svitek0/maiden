import { GRAVITY } from './air.ts';
import type { Matrix } from './eigen.ts';
import type { MassProperties } from './mass.ts';
import { add, cross, dot, scale, sub, type Vec3 } from './vec3.ts';

// Equations of motion of a rigid airplane (Etkin and Reid, Dynamics of Flight, chapter 4).
// Everything is in body axes: x forward, y right, z down.

export interface BodyState {
  /** Velocity of the CG [m/s]. */
  velocity: Vec3;
  /** p, q, r [rad/s] */
  rates: Vec3;
  /** Bank, right wing down is positive. */
  roll: number;
  /** Angle of the fuselage above the horizon. */
  pitch: number;
}

/** Everything except gravity: air and thrust. The moment is about the CG. */
export interface Loads {
  force: Vec3;
  moment: Vec3;
}

/**
 * Newton and Euler: how fast the velocity and the rates change. `down` is the direction of
 * gravity in body axes. The axes turn with the airplane, hence the products with the rates.
 */
export function accelerations(
  body: MassProperties,
  { velocity, rates }: Pick<BodyState, 'velocity' | 'rates'>,
  down: Vec3,
  { force, moment }: Loads,
): { velocity: Vec3; rates: Vec3 } {
  const inertia = inertiaTensor(body);
  const spin = cross(rates, apply(inertia, rates));
  return {
    velocity: sub(add(scale(force, 1 / body.mass), scale(down, GRAVITY)), cross(rates, velocity)),
    rates: solve(inertia, sub(moment, spin)),
  };
}

/** How fast every part of the motion changes. */
export function motionRates(body: MassProperties, state: BodyState, loads: Loads): BodyState {
  const { rates, roll, pitch } = state;
  const [p, q, r] = rates;
  const down: Vec3 = [-Math.sin(pitch), Math.cos(pitch) * Math.sin(roll), Math.cos(pitch) * Math.cos(roll)];
  return {
    ...accelerations(body, state, down, loads),
    roll: p + Math.tan(pitch) * (q * Math.sin(roll) + r * Math.cos(roll)),
    pitch: q * Math.cos(roll) - r * Math.sin(roll),
  };
}

type Tensor = readonly [Vec3, Vec3, Vec3];

const inertiaTensor = ({ inertia: { xx, yy, zz, xy, xz, yz } }: MassProperties): Tensor => [
  [xx, -xy, -xz],
  [-xy, yy, -yz],
  [-xz, -yz, zz],
];

const apply = (tensor: Tensor, v: Vec3): Vec3 => [dot(tensor[0], v), dot(tensor[1], v), dot(tensor[2], v)];

/** Cramer's rule. The tensor is symmetric, so its rows are also its columns. */
function solve([a, b, c]: Tensor, v: Vec3): Vec3 {
  const determinant = dot(a, cross(b, c));
  return scale([dot(v, cross(b, c)), dot(a, cross(v, c)), dot(a, cross(b, v))], 1 / determinant);
}

/** Order of the parts of a state in a matrix. The first four do not mix with the rest when the airplane is symmetric. */
export const toList = ({ velocity: [u, v, w], rates: [p, q, r], roll, pitch }: BodyState): number[] => [
  u, w, q, pitch, v, p, r, roll,
];
const fromList = ([u, w, q, pitch, v, p, r, roll]: readonly number[]): BodyState => ({
  velocity: [u, v, w],
  rates: [p, q, r],
  roll,
  pitch,
});

/** Matrix A of dx/dt = A x for small deviations x from a steady flight. Central differences. */
export function linearize(rate: (state: BodyState) => BodyState, steady: BodyState): Matrix {
  const middle = toList(steady);
  const speed = Math.hypot(...steady.velocity);
  const size = [speed, speed, 1, 1, speed, 1, 1, 1];
  const columns = middle.map((_, j) => {
    const step = 1e-4 * size[j];
    const [above, below] = [step, -step].map((change) =>
      toList(rate(fromList(middle.map((value, i) => (i === j ? value + change : value))))),
    );
    return above.map((value, i) => (value - below[i]) / (2 * step));
  });
  return middle.map((_, i) => columns.map((column) => column[i]));
}
