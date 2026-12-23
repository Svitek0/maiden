import { factorize, solveLinear } from './lu.ts';

// Thin airfoil theory (Glauert; Katz and Plotkin, chapter 5). The airfoil is only its mean line.

/** Points joined by straight lines, leading edge first. x and z are fractions of the chord. */
export interface MeanLine {
  x: readonly number[];
  z: readonly number[];
}

export interface SectionLift {
  /** Angle of attack with no lift [rad]. */
  zeroLiftAngle: number;
  /** Moment coefficient about the quarter chord, positive nose up. */
  moment: number;
}

/**
 * With x = (1 - cos t) / 2 and the slope s = dz/dx:
 *   zeroLiftAngle =  1/pi * integral of s (1 - cos t) dt
 *   moment        = -1/2  * integral of s (cos t - cos 2t) dt
 * The slope is constant between two points, so every piece is integrated exactly.
 */
export function thinAirfoil({ x, z }: MeanLine): SectionLift {
  let zeroLiftAngle = 0;
  let moment = 0;
  for (let i = 1; i < x.length; i++) {
    if (x[i] === x[i - 1]) continue;
    const slope = (z[i] - z[i - 1]) / (x[i] - x[i - 1]);
    const from = Math.acos(1 - 2 * x[i - 1]);
    const to = Math.acos(1 - 2 * x[i]);
    zeroLiftAngle += (slope / Math.PI) * (to - from - (Math.sin(to) - Math.sin(from)));
    moment -= (slope / 2) * (Math.sin(to) - Math.sin(from) - (Math.sin(2 * to) - Math.sin(2 * from)) / 2);
  }
  return { zeroLiftAngle, moment };
}

/** Lift of an airfoil made of equal panels, each with a vortex at 1/4 and a control point at 3/4. */
export function solveSection(slopes: readonly number[]): SectionLift {
  const count = slopes.length;
  // An endless straight vortex induces 1 / (2 pi distance). Chord and air speed are 1.
  const matrix = new Float64Array(count * count);
  for (let i = 0; i < count; i++) {
    for (let j = 0; j < count; j++) matrix[i * count + j] = count / (2 * Math.PI * (i + 0.75 - (j + 0.25)));
  }
  const circulation = solveLinear(factorize(matrix, count), Float64Array.from(slopes, (slope) => -slope));
  let lift = 0;
  let moment = 0;
  circulation.forEach((gamma, row) => {
    lift += 2 * gamma;
    moment -= 2 * gamma * ((row + 0.25) / count - 0.25);
  });
  return { zeroLiftAngle: -lift / (2 * Math.PI), moment };
}

/**
 * Slopes of equal panels that act like the whole mean line.
 * A few panels alone miss part of the moment (1 / count^2 of it for a simple arch) and a
 * small flap can fall between the control points. So the average slope of every panel gets a
 * small turn and a small arch, chosen so that zero lift angle and moment agree with thin
 * airfoil theory. A single panel has no moment about its own vortex and gets only the turn.
 */
export function panelSlopes(meanLine: MeanLine, count: number): number[] {
  const edges = Array.from({ length: count + 1 }, (_, k) => heightAt(meanLine, k / count));
  const average = Array.from({ length: count }, (_, row) => (edges[row + 1] - edges[row]) * count);
  const wanted = thinAirfoil(meanLine);
  const plain = solveSection(average);
  const missing = slopesFor(count);
  return average.map(
    (slope, row) =>
      slope + missing(wanted.zeroLiftAngle - plain.zeroLiftAngle, wanted.moment - plain.moment)[row],
  );
}

/**
 * Returns a function that makes panel slopes with a given zero lift angle and moment.
 * They are a turn, which has no moment, and an arch, which has both.
 */
export function slopesFor(count: number): (zeroLiftAngle: number, moment: number) => number[] {
  const arch = Array.from({ length: count }, (_, row) => 1 - (2 * (row + 0.75)) / count);
  const arched = solveSection(arch);
  return (zeroLiftAngle, moment) => {
    const bend = count > 1 ? moment / arched.moment : 0;
    const turn = zeroLiftAngle - bend * arched.zeroLiftAngle;
    return arch.map((slope) => bend * slope + turn);
  };
}

function heightAt({ x, z }: MeanLine, position: number): number {
  let i = 1;
  while (i < x.length - 1 && x[i] < position) i++;
  const length = x[i] - x[i - 1];
  return length === 0 ? z[i] : z[i - 1] + ((z[i] - z[i - 1]) * (position - x[i - 1])) / length;
}
