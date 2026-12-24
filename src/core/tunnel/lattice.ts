/**
 * The lattice Boltzmann method on a square grid with nine directions (D2Q9).
 *
 * Instead of velocity and pressure every cell remembers how much air flies in each direction.
 * Units of the grid: one cell, one step, density 1. Sound then travels 1/√3 of a cell per step,
 * and the flow has to stay much slower than that.
 *
 * The numbers kept are deviations from air at rest, `f - w`. They are small, so the single
 * precision of a graphics card is enough.
 *
 * Krüger et al., The Lattice Boltzmann Method (2017).
 */

/** Rest, east, north, west, south, north-east, north-west, south-west, south-east. */
export const CX = [0, 1, 0, -1, 0, 1, -1, -1, 1] as const;
export const CY = [0, 0, 1, 0, -1, 1, 1, -1, -1] as const;
export const WEIGHT = [4 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 36, 1 / 36, 1 / 36, 1 / 36] as const;
export const OPPOSITE = [0, 3, 4, 1, 2, 7, 8, 5, 6] as const;
/** The same direction seen in a horizontal mirror. */
export const MIRRORED = [0, 1, 4, 3, 2, 8, 7, 6, 5] as const;

export const SOUND_SPEED = 1 / Math.sqrt(3);

/**
 * What the directions hold in calm balance, for air of density `1 + rho` moving at (u, v).
 * The velocity terms use density 1, which leaves out most of the error of compressible air
 * (He and Luo, Journal of Statistical Physics 88, 1997).
 */
export function balanced(i: number, rho: number, u: number, v: number): number {
  const along = CX[i] * u + CY[i] * v;
  return WEIGHT[i] * (rho + 3 * along + 4.5 * along * along - 1.5 * (u * u + v * v));
}

/** How fast each kind of motion settles in a collision, as a part of the way per step. */
export interface Rates {
  /** Shear. This one is the viscosity, `(1/shear - 1/2) / 3`. */
  shear: number;
  /** Squeezing. It only damps sound. */
  bulk: number;
  /** Sums that mean nothing in a flow. They must die out, or the shortest waves grow. */
  odd: number;
}

/**
 * Only the shear is physics, the other two are free. These two keep waves of every length and direction
 * from growing up to a speed of 0.16 and down to a viscosity of 0.0005, see the test. Tying `odd` to the
 * viscosity, usual for walls half way between cells, does not.
 */
export const ratesFor = (viscosity: number): Rates => ({ shear: 1 / (3 * viscosity + 0.5), bulk: 1.2, odd: 1.9 });
