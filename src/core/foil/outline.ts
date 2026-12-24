import type { Contour } from '../airfoils.ts';
import { controlPoints, curveAt, knotsFor, parametersFor } from '../spline.ts';

// The outline of an airfoil and the straight panels that stand for it.

/** Points as fractions of the chord, from the trailing edge over the top to the nose and back below. */
export type Outline = readonly (readonly [x: number, z: number])[];

export function outlineOfContour({ x, upper, lower }: Contour): Outline {
  const top = x.map((back, i) => [back, upper[i]] as const).reverse();
  return [...top, ...x.slice(1).map((back, i) => [back, lower[i + 1]] as const)];
}

export interface Panels {
  /** Corners in the order of the outline. */
  x: Float64Array;
  z: Float64Array;
  /** Distance along the outline from the first corner. */
  s: Float64Array;
}

/** Corners on the airfoil. More of them change the lift by less than 1 %, see the tests. */
export const CORNERS = 180;

/** How many times denser the corners are at the trailing edge than in the middle, and how far that reaches. */
const [EDGE_DENSITY, EDGE_REACH] = [3, 0.03];
/** Extra corners for a turn of one radian, compared with one chord of a straight wall. */
const TURN_DENSITY = 0.25;
/** The curvature of measured points is noisy, so it is averaged over this distance. */
const SMOOTHING = 0.004;
const FINE = 2000;

/**
 * Spreads the corners over a smooth curve through the points. Where the outline turns, they are
 * closer together: a suction peak on the nose is only a few thousandths of the chord wide.
 */
export function panelsOf(outline: Outline, corners = CORNERS): Panels {
  const points = outline.filter(([x, z], i) => i === 0 || Math.hypot(x - outline[i - 1][0], z - outline[i - 1][1]) > 1e-7);
  const parameters = parametersFor(points);
  const knots = knotsFor(parameters);
  const [cx, cz] = [0, 1].map((axis) => controlPoints(parameters, knots, points.map((point) => point[axis])));
  const control = cx.map((x, i) => [x, 0, cz[i]] as const);
  const curve = Array.from({ length: FINE + 1 }, (_, i) => curveAt(knots, control, i / FINE));

  const s = new Float64Array(FINE + 1);
  for (let i = 1; i <= FINE; i++) s[i] = s[i - 1] + Math.hypot(curve[i][0] - curve[i - 1][0], curve[i][2] - curve[i - 1][2]);
  const total = s[FINE];

  // Turning angle collected along the curve. Its slope over a short distance is the smoothed curvature.
  const turned = new Float64Array(FINE + 1);
  for (let i = 1; i < FINE; i++) {
    const [ax, az] = [curve[i][0] - curve[i - 1][0], curve[i][2] - curve[i - 1][2]];
    const [bx, bz] = [curve[i + 1][0] - curve[i][0], curve[i + 1][2] - curve[i][2]];
    turned[i] = turned[i - 1] + Math.abs(Math.atan2(ax * bz - az * bx, ax * bx + az * bz));
  }
  turned[FINE] = turned[FINE - 1];
  const turnedAt = (at: number) => valueAt(s, turned, at);

  const wanted = new Float64Array(FINE + 1);
  const density = (at: number) => {
    const [from, to] = [Math.max(0, at - SMOOTHING), Math.min(total, at + SMOOTHING)];
    const edge = Math.min(at, total - at);
    return 1 + (TURN_DENSITY * (turnedAt(to) - turnedAt(from))) / (to - from) + (EDGE_DENSITY - 1) * Math.exp(-edge / EDGE_REACH);
  };
  for (let i = 1; i <= FINE; i++) wanted[i] = wanted[i - 1] + density((s[i] + s[i - 1]) / 2) * (s[i] - s[i - 1]);

  const x = new Float64Array(corners);
  const z = new Float64Array(corners);
  const xs = Float64Array.from(curve, ([value]) => value);
  const zs = Float64Array.from(curve, ([, , value]) => value);
  for (let i = 0; i < corners; i++) {
    const at = (wanted[FINE] * i) / (corners - 1);
    x[i] = valueAt(wanted, xs, at);
    z[i] = valueAt(wanted, zs, at);
  }
  return { x, z, s: distances(x, z) };
}

export function distances(x: Float64Array, z: Float64Array): Float64Array {
  const s = new Float64Array(x.length);
  for (let i = 1; i < x.length; i++) s[i] = s[i - 1] + Math.hypot(x[i] - x[i - 1], z[i] - z[i - 1]);
  return s;
}

/** Straight line between the values given at a rising grid. */
function valueAt(grid: Float64Array, values: Float64Array, at: number): number {
  let [low, high] = [0, grid.length - 1];
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (grid[middle] <= at) low = middle;
    else high = middle;
  }
  const width = grid[high] - grid[low];
  return width === 0 ? values[low] : values[low] + ((values[high] - values[low]) * (at - grid[low])) / width;
}
