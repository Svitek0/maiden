import data from './data/airfoils.json' with { type: 'json' };
import type { MeanLine } from './meanLine.ts';
import { degToRad, radToDeg } from './units.ts';

// Airfoil shapes and polars. The table is made by scripts/build-polars.py with NeuralFoil.

/** An airfoil from the table. */
export type AirfoilId = keyof typeof data.airfoils;

/**
 * An airfoil of the user, computed by the solver in foil/. The design carries all of it, so files,
 * links and workers need no list of airfoils next to the design.
 */
export interface OwnAirfoil {
  name: string;
  /** Heights at CHORD_POINTS, fractions of the chord. */
  upper: number[];
  lower: number[];
  /** One row for every Reynolds number, one column for every angle, the same as in the table. */
  cl: number[][];
  cd: number[][];
  cm: number[][];
}

export type Airfoil = AirfoilId | OwnAirfoil;

const read = (airfoil: Airfoil): OwnAirfoil => (typeof airfoil === 'string' ? data.airfoils[airfoil] : airfoil);

export const airfoilIds = Object.keys(data.airfoils) as AirfoilId[];
export const isAirfoilId = (id: unknown): id is AirfoilId => typeof id === 'string' && Object.hasOwn(data.airfoils, id);
export const airfoilName = (airfoil: Airfoil): string => read(airfoil).name;

/** Contour as fractions of the chord. Both sides share the same x. */
export interface Contour {
  x: readonly number[];
  upper: readonly number[];
  lower: readonly number[];
}

/** Places along the chord where every contour has its heights. */
export const CHORD_POINTS: readonly number[] = data.x;
/** Columns of the polars. */
export const ALPHAS_DEG: readonly number[] = data.alphaDeg;

export function contourOf(airfoil: Airfoil): Contour {
  const { upper, lower } = read(airfoil);
  return { x: CHORD_POINTS, upper, lower };
}

/** The usual text file with an airfoil: its name and the points from the upper trailing edge around the nose. */
export function datFile(name: string, { x, upper, lower }: Contour): string {
  const row = (back: number, height: number) => `${back.toFixed(6)} ${height < 0 ? '' : ' '}${height.toFixed(6)}`;
  const top = x.map((back, i) => row(back, upper[i])).reverse();
  return [name, ...top, ...x.slice(1).map((back, i) => row(back, lower[i + 1])), ''].join('\n');
}

export function meanLineOf(airfoil: Airfoil): MeanLine {
  const { x, upper, lower } = contourOf(airfoil);
  return { x, z: upper.map((top, i) => (top + lower[i]) / 2) };
}

/** Rows of the table. */
export const REYNOLDS: readonly number[] = data.reynolds;
/** Reynolds numbers covered by the table. Outside them polarAt uses the nearest end. */
export const REYNOLDS_RANGE = { min: data.reynolds[0], max: data.reynolds[data.reynolds.length - 1] };

export interface PolarPoint {
  cl: number;
  cd: number;
  /** About the quarter chord, positive nose up. */
  cm: number;
}

/**
 * Linear in alpha and in the logarithm of the Reynolds number: going from 50 to 100 thousand
 * changes the flow about as much as going from 100 to 200.
 */
export function polarAt(airfoil: Airfoil, alpha: number, reynolds: number): PolarPoint {
  const { cl, cd, cm } = read(airfoil);
  const [row, down] = locate(LOG_REYNOLDS, Math.log(reynolds));
  const [column, right] = locate(data.alphaDeg, radToDeg(alpha));
  const at = (table: number[][]) => {
    const across = (values: number[]) => values[column] + (values[column + 1] - values[column]) * right;
    const upper = across(table[row]);
    return upper + (across(table[row + 1]) - upper) * down;
  };
  return { cl: at(cl), cd: at(cd), cm: at(cm) };
}

/**
 * Highest lift before the stall. The table goes far past it, and a thin symmetric airfoil has
 * even more lift at 20 degrees, fully stalled. So this is the first peak after which the lift
 * drops by at least 5 %. Small ripples do not count, nor do the odd bends around zero lift
 * at low Reynolds numbers.
 */
export function stallPoint(airfoil: Airfoil, reynolds: number): StallPoint {
  const [row, down] = locate(LOG_REYNOLDS, Math.log(reynolds));
  const { cl } = read(airfoil);
  const [upper, lower] = [firstPeak(cl[row], 1), firstPeak(cl[row + 1], 1)];
  return mixPoints(upper, lower, down);
}

/** The same for a wing pushed down: the lowest lift before the flow separates below it. */
export function negativeStallPoint(airfoil: Airfoil, reynolds: number): StallPoint {
  const [row, down] = locate(LOG_REYNOLDS, Math.log(reynolds));
  const { cl } = read(airfoil);
  return mixPoints(firstPeak(cl[row], -1), firstPeak(cl[row + 1], -1), down);
}

const mixPoints = (a: StallPoint, b: StallPoint, t: number): StallPoint => ({
  cl: a.cl + (b.cl - a.cl) * t,
  alpha: a.alpha + (b.alpha - a.alpha) * t,
});

export interface StallPoint {
  cl: number;
  alpha: number;
}

/** Goes from zero angle up (1) or down (-1). */
function firstPeak(cl: readonly number[], direction: 1 | -1): StallPoint {
  let peak = data.alphaDeg.indexOf(0);
  for (let i = peak; i >= 0 && i < cl.length; i += direction) {
    if (direction * cl[peak] > 0.3 && direction * cl[i] < 0.95 * direction * cl[peak]) break;
    if (direction * cl[i] > direction * cl[peak]) peak = i;
  }
  return { cl: cl[peak], alpha: degToRad(data.alphaDeg[peak]) };
}

const LOG_REYNOLDS = data.reynolds.map(Math.log);

/** Interval of a rising grid that holds the value, and the position inside it from 0 to 1. */
function locate(grid: readonly number[], value: number): [index: number, fraction: number] {
  let i = 0;
  while (i < grid.length - 2 && value >= grid[i + 1]) i++;
  const fraction = (value - grid[i]) / (grid[i + 1] - grid[i]);
  return [i, Math.min(1, Math.max(0, fraction))];
}
