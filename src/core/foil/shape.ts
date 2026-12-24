import type { Contour } from '../airfoils.ts';
import { CHORD_POINTS } from '../airfoils.ts';
import { controlPoints, curveAt, knotsFor, parametersFor } from '../spline.ts';

// Shapes of airfoils that are not in the table: read from a file or changed by the user.

export interface NamedContour {
  name: string;
  contour: Contour;
}

type Point = readonly [x: number, z: number];

/**
 * Reads the usual text file with an airfoil. There are two kinds: one runs from the trailing edge
 * over the top to the nose and back (Selig), the other has both sides from the nose (Lednicer).
 */
export function parseDat(text: string, fallbackName: string): NamedContour {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== '');
  const numbersOf = (line: string): Point | null => {
    const parts = line.split(/[\s,;]+/).map(Number);
    return parts.length === 2 && parts.every(Number.isFinite) ? [parts[0], parts[1]] : null;
  };
  const name = lines.length > 0 && !numbersOf(lines[0]) ? lines[0] : fallbackName;
  let points = lines.map(numbersOf).filter((point) => point !== null);
  if (points.length < 10 || points.length > 2000) throw new Error('This is not a file with points of an airfoil');
  const [first, second] = points[0];
  // A Lednicer file starts with the number of points above and below.
  if (first > 1.5 && Number.isInteger(first) && Number.isInteger(second) && first + second === points.length - 1) {
    points = [...points.slice(1, first + 1).reverse(), ...points.slice(first + 1)];
  }
  return { name: name.slice(0, 60), contour: contourThrough(points) };
}

/**
 * Puts the chord from (0, 0) to (1, 0) and reads the heights at the places that the app uses.
 * `isPlaced` says that the points already are where they should be.
 */
export function contourThrough(raw: readonly Point[], isPlaced = false): Contour {
  const points = raw.filter(([x, z], i) => i === 0 || Math.hypot(x - raw[i - 1][0], z - raw[i - 1][1]) > 1e-9);
  const parameters = parametersFor(points);
  const knots = knotsFor(parameters);
  const [cx, cz] = [0, 1].map((axis) => controlPoints(parameters, knots, points.map((point) => point[axis])));
  const control = cx.map((x, i) => [x, 0, cz[i]] as const);
  const curve = Array.from({ length: FINE + 1 }, (_, i): Point => {
    const [x, , z] = curveAt(knots, control, i / FINE);
    return [x, z];
  });

  const [start, end] = [curve[0], curve[FINE]];
  const back: Point = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
  // Most files already have their chord on the axis. The foremost point of a cambered airfoil is a bit in front
  // of the start of the chord and above it, 0.4 % on NACA 23012. An airfoil lying on its flat bottom has its
  // nose 3 % above. That one is turned, and its nose is the point farthest from the trailing edge.
  const far = ([x, z]: Point) => Math.hypot(x - back[0], z - back[1]);
  const farthest = (measure: (point: Point) => number) =>
    curve.reduce((best, point, i) => (measure(point) > measure(curve[best]) ? i : best), 0);
  const front = farthest(([x]) => -x);
  const isOnAxis =
    isPlaced || (Math.abs(back[1]) < NEARLY && Math.abs(back[0] - 1) < NEARLY && Math.hypot(...curve[front]) < NOSE_ROOM);
  const nose = isOnAxis ? front : farthest(far);
  const chord = far(curve[nose]);
  if (!(chord > 0) || nose === 0 || nose === FINE) throw new Error(NOT_AROUND);
  const [cos, sin] = [(back[0] - curve[nose][0]) / chord, (back[1] - curve[nose][1]) / chord];
  const straight = isOnAxis
    ? curve
    : curve.map(([x, z]): Point => {
        const [dx, dz] = [(x - curve[nose][0]) / chord, (z - curve[nose][1]) / chord];
        return [dx * cos + dz * sin, dz * cos - dx * sin];
      });
  let [upper, lower] = [straight.slice(0, nose + 1).reverse(), straight.slice(nose)].map((side) =>
    CHORD_POINTS.map((x, i) => (i === 0 ? straight[nose][1] : heightAt(side, x))),
  );
  // Some files go around the other way.
  if (upper.reduce((sum, top, i) => sum + top - lower[i], 0) < 0) [upper, lower] = [lower, upper];
  const thickness = Math.max(...upper.map((top, i) => top - lower[i]));
  if (thickness < 0.01 || thickness > 0.6) throw new Error(NOT_AROUND);
  if (upper.some((top, i) => top < lower[i] - 1e-4)) throw new Error('The sides of this airfoil cross each other');
  return { x: CHORD_POINTS, upper: upper.map((top, i) => round(Math.max(top, lower[i]))), lower: lower.map(round) };
}

const FINE = 1000;
const NEARLY = 1e-3;
const NOSE_ROOM = 0.01;
const NOT_AROUND = 'The points do not go around an airfoil';
const round = (value: number) => Math.round(value * 1e6) / 1e6;

function heightAt(side: readonly Point[], x: number): number {
  const found = side.findIndex((point) => point[0] >= x);
  const i = found === -1 ? side.length - 1 : Math.max(1, found);
  const [a, b] = [side[i - 1], side[i]];
  return b[0] === a[0] ? b[1] : a[1] + ((b[1] - a[1]) * (Math.min(x, b[0]) - a[0])) / (b[0] - a[0]);
}

/** What the user can change, fractions of the chord. */
export interface Proportions {
  thickness: number;
  /** Where the airfoil is the thickest. */
  thicknessAt: number;
  camber: number;
  camberAt: number;
}

export function proportionsOf({ x, upper, lower }: Contour): Proportions {
  const [thickness, thicknessAt] = peakOf(x, upper.map((top, i) => top - lower[i]));
  const [camber, camberAt] = peakOf(x, upper.map((top, i) => (top + lower[i]) / 2));
  return { thickness, thicknessAt, camber, camberAt: camber < FLAT ? USUAL_CAMBER_AT : camberAt };
}

/** Less camber than this is a symmetric airfoil, only with noise in its points. */
const FLAT = 1e-3;
const USUAL_CAMBER_AT = 0.4;

/** Highest value and its place, from a parabola through the three points around it. */
function peakOf(x: readonly number[], values: readonly number[]): [value: number, at: number] {
  const top = values.reduce((best, value, i) => (value > values[best] ? i : best), 0);
  if (top === 0 || top === values.length - 1) return [values[top], x[top]];
  const [a, b, c] = [values[top - 1], values[top], values[top + 1]];
  const shift = (a - c) / (2 * (a - 2 * b + c) || 1);
  return [b - ((a - c) * shift) / 4, backAt(turnAt(top) + shift * STEP)];
}

// The points of the table are evenly spaced on a half circle above the chord. As a function of the
// angle on it both the thickness and the camber are smooth, also at the round nose.
const STEP = Math.PI / (CHORD_POINTS.length - 1);
const turnAt = (index: number) => index * STEP;
const backAt = (turn: number) => (1 - Math.cos(turn)) / 2;
const turnOf = (x: number) => Math.acos(1 - 2 * x);

/** The same airfoil with other proportions. Its character, such as a raised tail, stays. */
export function reshape(contour: Contour, to: Proportions): Contour {
  const from = proportionsOf(contour);
  const { x, upper, lower } = contour;
  const thickness = moved(upper.map((top, i) => top - lower[i]), from.thicknessAt, to.thicknessAt, to.thickness / from.thickness);
  const camber =
    from.camber < FLAT
      ? x.map((at) => nacaCamber(at, to.camber, to.camberAt))
      : moved(upper.map((top, i) => (top + lower[i]) / 2), from.camberAt, to.camberAt, to.camber / from.camber);
  return {
    x,
    upper: camber.map((middle, i) => round(middle + Math.max(0, thickness[i]) / 2)),
    lower: camber.map((middle, i) => round(middle - Math.max(0, thickness[i]) / 2)),
  };
}

/** Mean line of the NACA airfoils with four digits: two parabolas that meet at the highest point. */
const nacaCamber = (x: number, height: number, at: number): number =>
  x < at ? (height * (2 * at * x - x * x)) / at ** 2 : (height * (1 - 2 * at + 2 * at * x - x * x)) / (1 - at) ** 2;

/** Stretches a line along the chord so that its peak moves. Both ends keep their slopes. */
function moved(values: readonly number[], from: number, to: number, scale: number): number[] {
  const curve = smooth(values);
  const shift = (turnOf(from) - turnOf(to)) / Math.sin(turnOf(to)) ** 2;
  return values.map((_, i) => {
    const turn = turnAt(i);
    return scale * curve(turn + shift * Math.sin(turn) ** 2);
  });
}

/** Cubic spline through values at even steps of the turn, straight at both ends. */
function smooth(values: readonly number[]): (turn: number) => number {
  const n = values.length;
  // Second derivatives times STEP^2 / 6, the usual system with 1, 4, 1 in every row.
  const [ratio, bend] = [new Array<number>(n).fill(0), new Array<number>(n).fill(0)];
  for (let i = 1; i < n - 1; i++) {
    const below = 4 - ratio[i - 1];
    ratio[i] = 1 / below;
    bend[i] = (values[i - 1] - 2 * values[i] + values[i + 1] - bend[i - 1]) / below;
  }
  for (let i = n - 2; i > 0; i--) bend[i] -= ratio[i] * bend[i + 1];
  return (turn) => {
    const place = Math.max(0, Math.min(n - 1, turn / STEP));
    const i = Math.min(n - 2, Math.floor(place));
    const [b, a] = [place - i, 1 - (place - i)];
    return a * values[i] + b * values[i + 1] + (a ** 3 - a) * bend[i] + (b ** 3 - b) * bend[i + 1];
  };
}

/** The first waves of both sides, without any bumps. As a function of the turn an airfoil needs only a few of them. */
export function smoothed({ x, ...sides }: Contour, waves = 4): Contour {
  const smoothSide = (side: readonly number[]) => {
    const [start, end] = [side[0], side[side.length - 1]];
    const straight = x.map((at) => start + (end - start) * at);
    const sizes = Array.from({ length: waves }, (_, k) =>
      (2 / (x.length - 1)) * side.reduce((sum, z, i) => sum + (z - straight[i]) * Math.sin((k + 1) * turnAt(i)), 0));
    return straight.map((z, i) => sizes.reduce((sum, size, k) => sum + size * Math.sin((k + 1) * turnAt(i)), z));
  };
  return { x, upper: smoothSide(sides.upper), lower: smoothSide(sides.lower) };
}

/** Radius of the circle that fits into the nose. The thickness there grows with the square root of x. */
export function noseRadius({ x, upper, lower }: Contour): number {
  const root = (i: number) => Math.sqrt(x[i]);
  const ratio = (i: number) => (upper[i] - lower[i]) / 2 / root(i);
  const start = ratio(1) - ((ratio(2) - ratio(1)) * root(1)) / (root(2) - root(1));
  return start ** 2 / 2;
}

/** Angle between both sides at the trailing edge [rad]. */
export function tailAngle({ x, upper, lower }: Contour): number {
  const last = x.length - 1;
  const slope = (side: readonly number[]) => Math.atan((side[last - 2] - side[last]) / (x[last] - x[last - 2]));
  return slope(upper) - slope(lower);
}

