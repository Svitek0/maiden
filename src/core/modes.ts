import { type Complex, eigen, type EigenPair, magnitude, type Matrix, minus, over, times } from './eigen.ts';
import { type BodyState, linearize } from './rigidBody.ts';

// Natural motions of an airplane after it is disturbed, called modes. The theory is in docs/notes.md.

export type ModeName =
  | 'Short period'
  | 'Phugoid'
  | 'Roll'
  | 'Dutch roll'
  | 'Spiral'
  // These replace some of the five when the airplane is unstable or has almost no fin.
  | 'Pitch divergence'
  | 'Yaw divergence'
  | 'Roll swing';

/** Angles from the steady flight [rad] and the way flown against it [m]. */
export interface Pose {
  /** Right wing down is positive. */
  roll: number;
  /** Nose up is positive. */
  pitch: number;
  /** Nose right is positive. */
  yaw: number;
  forward: number;
  up: number;
}

export interface Mode {
  name: ModeName;
  /** Everything changes as exp(value * t) [1/s]. */
  value: Complex;
  /** Sizes and phases against the largest angle, which is 1. */
  shape: Record<keyof Pose, Complex>;
}

/** Seconds of one swing. Null when the motion does not swing. */
export const period = ({ value }: Mode): number | null => (value.im === 0 ? null : (2 * Math.PI) / value.im);
/** 0 swings forever, 1 just stops swinging, negative grows. */
export const dampingRatio = ({ value }: Mode): number => -value.re / magnitude(value);
/** Seconds in which the motion shrinks to a half, or grows twice when it is not stable. */
export const halvingTime = ({ value }: Mode): number => Math.LN2 / Math.abs(value.re);

/** Modes of small motions around a steady flight. None when the airplane has no inertia, like a single point mass. */
export function modesOf(rate: (state: BodyState) => BodyState, steady: BodyState): Mode[] {
  const matrix = linearize(rate, steady);
  if (!matrix.flat().every(Number.isFinite)) return [];
  const block = (from: number): Matrix => matrix.slice(from, from + 4).map((row) => row.slice(from, from + 4));
  const speed = Math.hypot(...steady.velocity);
  const [cos, sin] = [steady.velocity[0] / speed, steady.velocity[2] / speed];
  const zero = { re: 0, im: 0 };
  const mix = (a: Complex, ka: number, b: Complex, kb: number): Complex => ({
    re: a.re * ka + b.re * kb,
    im: a.im * ka + b.im * kb,
  });

  const longitudinal = nameLongitudinal(eigen(block(0))).map(([name, { value, vector: [u, w, , pitch] }]) => {
    const faster = mix(u, cos, w, sin);
    const alpha = mix(w, cos / speed, u, -sin / speed);
    const climb = mix(minus(pitch, alpha), speed, zero, 0);
    // The way is the sum of the velocity over time, and the sum of exp(value * t) is exp(value * t) / value.
    return shaped(name, value, { roll: zero, pitch, yaw: zero, forward: over(faster, value), up: over(climb, value) });
  });
  const lateral = nameLateral(eigen(block(4))).map(([name, { value, vector: [, , r, roll] }]) =>
    shaped(name, value, { roll, pitch: zero, yaw: mix(over(r, value), 1 / Math.cos(steady.pitch), zero, 0), forward: zero, up: zero }),
  );
  return [...longitudinal, ...lateral];
}

/** Makes the largest angle 1, so at time 0 it is at its peak. */
function shaped(name: ModeName, value: Complex, shape: Mode['shape']): Mode {
  const { roll, pitch, yaw } = shape;
  const largest = [roll, pitch, yaw].reduce((best, angle) => (magnitude(angle) > magnitude(best) ? angle : best));
  const relative = (part: Complex) => over(part, largest);
  return {
    name,
    value,
    shape: {
      roll: relative(roll),
      pitch: relative(pitch),
      yaw: relative(yaw),
      forward: relative(shape.forward),
      up: relative(shape.up),
    },
  };
}

type Named = [ModeName, EigenPair];
const isSwing = ({ value }: EigenPair) => value.im !== 0;
/** One of every conjugate pair is enough, the other one says the same. */
const distinct = (pairs: EigenPair[]) => pairs.filter(({ value }) => value.im >= 0);
const growing = (pairs: EigenPair[]) => pairs.find((pair) => !isSwing(pair) && pair.value.re > 0);

function nameLongitudinal(pairs: EigenPair[]): Named[] {
  // An unstable airplane leaves the flight before anything else could be seen.
  const runaway = growing(pairs);
  if (runaway) return [['Pitch divergence', runaway]];
  const all = distinct(pairs);
  const swings = all.filter(isSwing);
  if (swings.length === 2) return [['Short period', swings[0]], ['Phugoid', swings[1]]];
  // A swing that is damped too much falls apart into two plain motions. The slower one is seen.
  if (swings.length === 0) return [['Short period', all[1]], ['Phugoid', all[3]]];
  return isSwing(all[2]) ? [['Short period', all[1]], ['Phugoid', all[2]]] : [['Short period', swings[0]], ['Phugoid', all[2]]];
}

function nameLateral(pairs: EigenPair[]): Named[] {
  const all = distinct(pairs);
  const swings = all.filter(isSwing);
  const plain = all.filter((pair) => !isSwing(pair));
  if (swings.length === 2) return [['Dutch roll', swings[0]], ['Roll swing', swings[1]]];
  // A slowly growing spiral is common and harmless. Anything faster turns the tail forward.
  const runaway = growing(pairs);
  if (runaway && (swings.length === 0 || runaway === plain[0])) return [['Yaw divergence', runaway]];
  if (swings.length === 0) return [['Roll', plain[0]], ['Spiral', plain[3]]];
  return [['Roll', plain[0]], ['Dutch roll', swings[0]], ['Spiral', plain[1]]];
}

/** Where the airplane is in a motion of the given size [rad], at a time from its peak. */
export function poseAt({ value, shape }: Mode, size: number, time: number): Pose {
  const at = (part: Complex, t: number) => {
    const growth = size * Math.exp(value.re * t);
    return times(part, { re: growth * Math.cos(value.im * t), im: growth * Math.sin(value.im * t) }).re;
  };
  return {
    roll: at(shape.roll, time),
    pitch: at(shape.pitch, time),
    yaw: at(shape.yaw, time),
    forward: at(shape.forward, time),
    up: at(shape.up, time),
  };
}
