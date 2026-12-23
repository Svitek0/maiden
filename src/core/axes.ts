import { add, cross, scale, sub, type Vec3 } from './vec3.ts';

// The only place that converts between the two axis systems.
//
//   geometry: x aft,     y right, z up    (drawing, mesh, solver)
//   body:     x forward, y right, z down  (flight mechanics)
//
// One is the other turned by 180 degrees about y. That is a pure rotation, not a mirror
// image, so the same rule holds for positions, forces, moments and angular rates.
// It is its own inverse.

export const geometryToBody = ([x, y, z]: Vec3): Vec3 => [-x, y, -z];
export const bodyToGeometry = geometryToBody;

/** Flight state relative to the air. Angles in radians. */
export interface FlowState {
  speed: number;
  /** Angle of attack, positive when the air comes from below. */
  alpha: number;
  /** Sideslip, positive when the air comes from the right. */
  beta: number;
  /** Body rates in rad/s: p rolls the right wing down, q raises the nose, r turns the nose right. */
  p: number;
  q: number;
  r: number;
}

/** Turns dimensionless rates pb/2V, qc/2V, rb/2V into rad/s. */
export function ratesFromDimensionless(
  hat: { p: number; q: number; r: number },
  speed: number,
  reference: { chord: number; span: number },
): { p: number; q: number; r: number } {
  const perSpan = (2 * speed) / reference.span;
  const perChord = (2 * speed) / reference.chord;
  return { p: hat.p * perSpan, q: hat.q * perChord, r: hat.r * perSpan };
}

/** Velocity of the air relative to the airplane without rotation, geometry axes. */
export function freestream({ speed, alpha, beta }: Pick<FlowState, 'speed' | 'alpha' | 'beta'>): Vec3 {
  return [
    speed * Math.cos(alpha) * Math.cos(beta),
    -speed * Math.sin(beta),
    speed * Math.sin(alpha) * Math.cos(beta),
  ];
}

/**
 * Velocity of the air that a point fixed to the airplane feels, geometry axes.
 * The airplane turns about `center`. The point itself moves with rate x arm,
 * so the air seems to move the opposite way.
 */
export function airVelocityAt(point: Vec3, center: Vec3, state: FlowState): Vec3 {
  const rate = bodyToGeometry([state.p, state.q, state.r]);
  return add(freestream(state), scale(cross(rate, sub(point, center)), -1));
}

/** Splits a force in geometry axes into lift, drag and side force (positive to the right). */
export function toWindAxes(
  [x, y, z]: Vec3,
  { alpha, beta }: Pick<FlowState, 'alpha' | 'beta'>,
): { lift: number; drag: number; side: number } {
  const alongFlow = x * Math.cos(alpha) + z * Math.sin(alpha); // in the plane of symmetry
  return {
    lift: z * Math.cos(alpha) - x * Math.sin(alpha),
    drag: alongFlow * Math.cos(beta) - y * Math.sin(beta),
    side: alongFlow * Math.sin(beta) + y * Math.cos(beta),
  };
}

/** The opposite of toWindAxes. */
export function fromWindAxes(
  { lift, drag, side }: { lift: number; drag: number; side: number },
  { alpha, beta }: Pick<FlowState, 'alpha' | 'beta'>,
): Vec3 {
  const [cosA, sinA, cosB, sinB] = [Math.cos(alpha), Math.sin(alpha), Math.cos(beta), Math.sin(beta)];
  const alongFlow = drag * cosB + side * sinB;
  return [alongFlow * cosA - lift * sinA, side * cosB - drag * sinB, alongFlow * sinA + lift * cosA];
}

/** Flight state of an airplane that moves through calm air. Velocity and rates in body axes. */
export function flowStateOf([u, v, w]: Vec3, [p, q, r]: Vec3): FlowState {
  const speed = Math.hypot(u, v, w);
  return { speed, alpha: Math.atan2(w, u), beta: Math.asin(v / speed), p, q, r };
}
