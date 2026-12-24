import type { Contour } from '../airfoils.ts';

// Changing an airfoil by pulling points on its surface.

export type Side = 'upper' | 'lower';

/**
 * Places of `count` points along the chord. As a function of the square root of x both sides are smooth
 * at the round nose, so the points are evenly spaced in it. That also puts more of them to the front.
 */
export const pullPlaces = (count: number): number[] => Array.from({ length: count }, (_, i) => ((i + 1) / (count + 1)) ** 2);

/** The cubic B-spline, a smooth hill four steps wide. */
function hill(step: number): number {
  const t = Math.abs(step);
  return t < 1 ? 2 / 3 - t * t + t ** 3 / 2 : t < 2 ? (2 - t) ** 3 / 6 : 0;
}

/**
 * Moves the point number `index` of one side by `by` and the surface around it with it. A smooth hill is
 * added to the side, so there is no corner in the surface, nor in its slope or curvature. Farther than two
 * points away nothing changes, and neither do the nose and the trailing edge.
 */
export function pull(contour: Contour, side: Side, index: number, count: number, by: number): Contour {
  const steps = count + 1;
  const center = index + 1;
  // Upside-down hills behind both ends keep the ends in place.
  const shape = (x: number) => {
    const at = steps * Math.sqrt(x);
    return hill(at - center) - hill(at + center) - hill(at - 2 * steps + center);
  };
  const top = shape((center / steps) ** 2);
  const change = contour.x.map((x) => (by * shape(x)) / top);
  const { upper, lower } = contour;
  // The sides may come close to each other, but never cross.
  const allowed = change.reduce((least, move, i) => {
    const thinner = side === 'upper' ? -move : move;
    const [room, height] = [(1 - THINNEST) * (upper[i] - lower[i]), contour[side][i]];
    if (Math.abs(move) < 1e-9) return least;
    return Math.min(least, thinner > 0 ? room / thinner : 1, Math.max(0, FARTHEST - Math.sign(move) * height) / Math.abs(move));
  }, 1);
  const moved = contour[side].map((height, i) => Math.round((height + allowed * change[i]) * 1e6) / 1e6);
  return { ...contour, [side]: moved };
}

/** At least this part of the thickness stays at every place. */
const THINNEST = 0.1;
/** No point goes farther from the chord. Even thick and very cambered airfoils stay well inside. */
const FARTHEST = 0.25;
