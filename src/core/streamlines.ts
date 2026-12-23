import type { Design } from './design.ts';
import { wingTip } from './designModel.ts';
import { type Flow, type VelocityField, velocityField } from './flow.ts';
import { add, lerp, scale, type Vec3 } from './vec3.ts';

export interface Streamline {
  /** Which side of the wing the air passes. */
  side: 'above' | 'below';
  /** In the direction of the flow. */
  points: Vec3[];
}

/** Fractions of the half span. Closer together at the tip, where the air rolls up into a vortex. */
const STATIONS = [0.1, 0.27, 0.44, 0.6, 0.74, 0.86, 0.94, 0.985];
/** Distance from the wing in chords. Closer in, single vortices of the lattice would show. */
const CLEARANCE = 0.15;

/**
 * Lines just above and below the wing. Each one starts over the middle of the chord and runs both
 * ways, so it keeps clear of the wing. Lines released far ahead could run right into it.
 * When both halves of the airplane are the same, the left lines are only mirrored right ones.
 */
export function streamlinesAroundWing(design: Design, flow: Flow, isSymmetric: boolean): Streamline[] {
  const right = linesOverHalf(design, flow, 1);
  const left = isSymmetric
    ? right.map(({ side, points }) => ({ side, points: points.map(([x, y, z]): Vec3 => [x, -y, z]) }))
    : linesOverHalf(design, flow, -1);
  return [...left, ...right];
}

function linesOverHalf(design: Design, flow: Flow, half: 1 | -1): Streamline[] {
  const { wing, tail, fuselage } = design;
  const tip = wingTip(wing);
  const end = Math.max(tip[0] + wing.tipChord, wing.rootChord, fuselage.x + fuselage.length, tail ? tail.x + tail.rootChord : 0);
  const velocity = velocityField(flow);
  const options = { tolerance: 1e-3 * wing.rootChord, longestStep: wing.rootChord / 2 };

  return STATIONS.flatMap((t) => {
    const chord = wing.rootChord + (wing.tipChord - wing.rootChord) * t;
    const middle = add(lerp([0, 0, 0], [tip[0], half * tip[1], tip[2]], t), [chord / 2, 0, 0]);
    return (['above', 'below'] as const).map((side): Streamline => {
      const start = add(middle, [0, 0, (side === 'above' ? 1 : -1) * CLEARANCE * chord]);
      const front = middle[0] - 1.5 * wing.rootChord;
      const upstream = traceStreamline(velocity, start, { ...options, direction: -1, isOutside: ([x]) => x < front });
      const back = end + wing.span / 4;
      const downstream = traceStreamline(velocity, start, { ...options, direction: 1, isOutside: ([x]) => x > back });
      return { side, points: [...upstream.slice(1).reverse(), ...downstream] };
    });
  });
}

export interface TraceOptions {
  /** 1 follows the air, -1 goes back to where it came from. */
  direction: 1 | -1;
  /** Largest error of one step [m]. */
  tolerance: number;
  longestStep: number;
  isOutside(point: Vec3): boolean;
}

/** Enough for any line. One that needs more is caught in a vortex. */
const MOST_STEPS = 300;

/**
 * Line that runs along the velocity everywhere: dx/ds = v / |v|, s is the length along it.
 * Bogacki-Shampine method 3(2). It makes every step twice, with third and second order, and
 * the difference says how long the next step may be.
 */
export function traceStreamline(velocity: VelocityField, start: Vec3, options: TraceOptions): Vec3[] {
  const { direction, tolerance, longestStep, isOutside } = options;
  const slope = (point: Vec3): Vec3 => {
    const v = velocity(point);
    return scale(v, direction / Math.hypot(...v));
  };
  const points = [start];
  let point = start;
  let k1 = slope(point);
  let step = longestStep / 4;
  for (let i = 0; i < MOST_STEPS && !isOutside(point); i++) {
    const k2 = slope(add(point, scale(k1, step / 2)));
    const k3 = slope(add(point, scale(k2, 0.75 * step)));
    const next = sum(point, step, [2 / 9, k1], [1 / 3, k2], [4 / 9, k3]);
    const k4 = slope(next);
    // Third order minus second order.
    const error = Math.hypot(...sum([0, 0, 0], step, [-5 / 72, k1], [1 / 12, k2], [1 / 9, k3], [-1 / 8, k4]));
    if (error <= tolerance) {
      points.push(...curve(point, k1, next, k4, step), next);
      point = next;
      k1 = k4; // the last slope of this step is the first one of the next
    }
    // The error of the second order grows with the third power of the step.
    const change = 0.9 * Math.cbrt(tolerance / Math.max(error, 1e-12));
    step = Math.min(longestStep, step * Math.min(3, Math.max(0.2, change)));
  }
  return points;
}

/** Largest bend between two drawn points [rad], so that the line looks smooth. */
const BEND = 0.06;

/** Points inside one step on the curve with the right slopes at both ends (cubic Hermite). */
function curve(start: Vec3, startSlope: Vec3, end: Vec3, endSlope: Vec3, step: number): Vec3[] {
  const pieces = Math.ceil(Math.hypot(...sum([0, 0, 0], 1, [1, endSlope], [-1, startSlope])) / BEND);
  return Array.from({ length: Math.max(0, pieces - 1) }, (_, i) => {
    const t = (i + 1) / pieces;
    const blend = t * t * (3 - 2 * t);
    return sum(
      add(scale(start, 1 - blend), scale(end, blend)),
      step,
      [t * (1 - t) ** 2, startSlope],
      [-t * t * (1 - t), endSlope],
    );
  });
}

function sum(start: Vec3, step: number, ...parts: [weight: number, slope: Vec3][]): Vec3 {
  let [x, y, z] = start;
  for (const [weight, [dx, dy, dz]] of parts) {
    x += step * weight * dx;
    y += step * weight * dy;
    z += step * weight * dz;
  }
  return [x, y, z];
}
