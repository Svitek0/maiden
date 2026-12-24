import { type Contour, REYNOLDS_RANGE } from '../airfoils.ts';
import { degToRad } from '../units.ts';
import { outlineOfContour } from './outline.ts';
import { surfaceSpeed } from './potential.ts';
import type { Side } from './pull.ts';
import { type Foil, prepareFoil } from './solver.ts';

// Where the air leaves the surface when no steady flow can be found.
//
// Only an estimate, but it always has an answer. The pressure is that of a flow without friction. The
// flight is fast and the layer turbulent, because such a layer holds on the best. Head's method
// (M. R. Head, Entrainment in the turbulent boundary layer, 1958) follows it downstream:
//
//   momentum:     dθ/ds = cf/2 - (H + 2) θ/u · du/ds
//   entrainment:  d(u θ H1)/ds = u · 0.0306 (H1 - 3)^-0.6169
//
// H1 says how much air the layer has taken in and it is a function of the shape H. Where the outer flow
// slows down, H grows, and at 2.4 the layer comes off.

/** Fraction of the chord where each side loses the air. Null when it holds up to the trailing edge. */
export type Holding = Record<Side, number | null>;

const LAST_SHAPE = 2.4;
/** Closer to the trailing edge the air comes off on most airfoils and nothing happens. */
const HARMLESS = 0.9;
/** Under this Reynolds number of θ a layer cannot stay turbulent. A bubble there closes again. */
const TURBULENT_FROM = 200;
const FIRST_SHAPE = 1.4;
/** Steps between two corners. */
const PARTS = 8;

// H1 as a function of H (Cebeci and Bradshaw 1977) and back.
const LEAST_AIR = 3.3;
const airOf = (h: number): number => LEAST_AIR + (h <= 1.6 ? 0.8234 * (h - 1.1) ** -1.287 : 1.5501 * (h - 0.6778) ** -3.064);
const shapeOf = (h1: number): number =>
  h1 >= airOf(1.6) ? 1.1 + ((h1 - LEAST_AIR) / 0.8234) ** (-1 / 1.287) : 0.6778 + ((h1 - LEAST_AIR) / 1.5501) ** (-1 / 3.064);
/** Ludwieg and Tillmann 1949, measured on a wall with a rising pressure. */
const frictionOf = (h: number, reynolds: number): number => 0.246 * 10 ** (-0.678 * h) * reynolds ** -0.268;

/**
 * Follows a layer from the stagnation point through speeds at given distances. Returns the index
 * where it comes off, with a fraction, or the last index.
 */
export function holdsUntil(speeds: readonly number[], distances: readonly number[], reynolds: number): number {
  let theta = Math.sqrt((0.075 * distances[0]) / (speeds[0] * reynolds)); // Thwaites, at the stagnation point
  let air = 0;
  for (let i = 1; i < speeds.length; i++) {
    const step = (distances[i] - distances[i - 1]) / PARTS;
    const slope = (speeds[i] - speeds[i - 1]) / (distances[i] - distances[i - 1]);
    for (let part = 0; part < PARTS; part++) {
      const u = speeds[i - 1] + ((speeds[i] - speeds[i - 1]) * (part + 0.5)) / PARTS;
      const thickness = Math.max(1, reynolds * u * theta);
      const isThin = thickness < TURBULENT_FROM;
      const h1 = isThin ? airOf(FIRST_SHAPE) : air / (u * theta);
      if (h1 <= airOf(LAST_SHAPE)) return i - 1 + part / PARTS;
      const h = shapeOf(h1);
      theta = Math.max(1e-9, theta + step * (frictionOf(h, thickness) / 2 - ((h + 2) * theta * slope) / u));
      air = isThin ? u * theta * h1 : air + step * u * 0.0306 * (h1 - 3) ** -0.6169;
    }
  }
  return speeds.length - 1;
}

export function holdingAt({ panels, potential }: Foil, alpha: number): Holding {
  const speed = surfaceSpeed(potential, alpha);
  const { x, s } = panels;
  const n = x.length;
  let front = 0;
  while (front < n - 2 && !(speed[front] < 0 && speed[front + 1] >= 0)) front++;
  const zero = s[front] + ((s[front + 1] - s[front]) * speed[front]) / (speed[front] - speed[front + 1]);
  const placeOf = (corners: number[]): number | null => {
    const speeds = corners.map((i) => Math.max(1e-6, Math.abs(speed[i])));
    const until = holdsUntil(speeds, corners.map((i) => Math.max(1e-9, Math.abs(s[i] - zero))), REYNOLDS_RANGE.max);
    const [before, after] = [corners[Math.floor(until)], corners[Math.ceil(until)]];
    const place = x[before] + (x[after] - x[before]) * (until % 1);
    return until === corners.length - 1 || place > HARMLESS ? null : place;
  };
  return {
    upper: placeOf(Array.from({ length: front + 1 }, (_, i) => front - i)),
    lower: placeOf(Array.from({ length: n - front - 1 }, (_, i) => front + 1 + i)),
  };
}

export interface Loss {
  side: Side;
  x: number;
}

/** Angles of an ordinary flight [degrees]. */
const FLYING = [-2, 0, 2, 4, 6];
/** Air that leaves behind this place is not the reason why an airfoil has no steady flow. */
const LATE = 0.8;

/**
 * What is wrong with an airfoil without any steady flow: the place where one side loses the air even at
 * the angle that suits it best. Null when both hold somewhere, then the reason is somewhere else.
 */
export function troubleOf(contour: Contour): Loss | null {
  const foil = prepareFoil(outlineOfContour(contour));
  const holdings = FLYING.map((degrees) => holdingAt(foil, degToRad(degrees)));
  const best = (side: Side) => Math.max(...holdings.map((holding) => holding[side] ?? 1));
  const [worst] = (['upper', 'lower'] as const).map((side) => ({ side, x: best(side) })).sort((a, b) => a.x - b.x);
  return worst.x < LATE ? worst : null;
}
