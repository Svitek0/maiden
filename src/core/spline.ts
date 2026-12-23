import { factorize, solveLinear } from './lu.ts';
import type { Vec3 } from './vec3.ts';

// Smooth curves through given points: cubic B-splines, which is what CAD programs use themselves.
// Piegl and Tiller, The NURBS Book, chapters 2 and 9.

export const DEGREE = 3;

/**
 * Where along the curve every point lies, from 0 to 1. The steps go with the square root of the
 * distance, so the curve does not swing around the sharp nose of an airfoil (centripetal).
 */
export function parametersFor(points: readonly (readonly number[])[]): number[] {
  const steps = points.slice(1).map((point, i) => Math.sqrt(Math.hypot(...point.map((value, axis) => value - points[i][axis]))));
  const total = steps.reduce((sum, step) => sum + step, 0);
  let sum = 0;
  return [0, ...steps.map((step, i) => (i === steps.length - 1 ? 1 : (sum += step) / total))];
}

/** Knots averaged from the parameters, so that every piece of the curve has points to hold it. */
export function knotsFor(parameters: readonly number[]): number[] {
  const inner = parameters.slice(1, parameters.length - DEGREE).map((_, i) => {
    const near = parameters.slice(i + 1, i + 1 + DEGREE);
    return near.reduce((sum, value) => sum + value, 0) / DEGREE;
  });
  const ends = (value: number) => new Array<number>(DEGREE + 1).fill(value);
  return [...ends(0), ...inner, ...ends(1)];
}

/** Piece of the curve with the parameter `u`: knots[i] <= u < knots[i + 1]. */
function pieceAt(knots: readonly number[], u: number): number {
  const last = knots.length - DEGREE - 2;
  let i = DEGREE;
  while (i < last && u >= knots[i + 1]) i++;
  return i;
}

/** Weights of the control points `piece - 3` to `piece` (Cox and de Boor). They sum to one. */
function weightsAt(knots: readonly number[], piece: number, u: number): number[] {
  const weights = [1];
  for (let degree = 1; degree <= DEGREE; degree++) {
    let carried = 0;
    for (let i = 0; i < degree; i++) {
      const [low, high] = [knots[piece + 1 + i - degree], knots[piece + 1 + i]];
      const share = weights[i] / (high - low);
      weights[i] = carried + (high - u) * share;
      carried = (u - low) * share;
    }
    weights.push(carried);
  }
  return weights;
}

/** Control points of the curve that passes through `values` at `parameters`. */
export function controlPoints(parameters: readonly number[], knots: readonly number[], values: readonly number[]): number[] {
  const size = parameters.length;
  const matrix = new Float64Array(size * size);
  parameters.forEach((u, row) => {
    const piece = pieceAt(knots, u);
    matrix.set(weightsAt(knots, piece, u), row * size + piece - DEGREE);
  });
  return [...solveLinear(factorize(matrix, size), Float64Array.from(values))];
}

export function curveAt(knots: readonly number[], control: readonly Vec3[], u: number): Vec3 {
  const piece = pieceAt(knots, u);
  const point: [number, number, number] = [0, 0, 0];
  weightsAt(knots, piece, u).forEach((weight, i) => {
    const from = control[piece - DEGREE + i];
    for (let axis = 0; axis < 3; axis++) point[axis] += weight * from[axis];
  });
  return point;
}
