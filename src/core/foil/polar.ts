import { ALPHAS_DEG, type Contour, type OwnAirfoil, REYNOLDS } from '../airfoils.ts';
import { stalledSection } from '../fullPolar.ts';
import { degToRad } from '../units.ts';
import type { Air } from './layer.ts';
import { outlineOfContour } from './outline.ts';
import { type Foil, type FoilFlow, type FoilResult, prepareFoil, resultOf, solveFoil } from './solver.ts';

// Polars of an airfoil that is not in the table, computed right here.

/** Results at the angles of the table. Null where no steady flow was found, usually past the stall. */
export type PolarRow = (FoilResult | null)[];

/** A stalled airfoil gives up after this many angles without a solution, one after another. */
const MOST_FAILURES = 2;
const STALLED_FROM = 8;

/** Goes from zero up and then down, because every angle starts from the flow at the last one. */
export function polarRow(contour: Contour, air: Air): PolarRow {
  const foil = prepareFoil(outlineOfContour(contour));
  const row: PolarRow = ALPHAS_DEG.map(() => null);
  const zero = ALPHAS_DEG.indexOf(0);
  let atZero: FoilFlow | null = null;
  for (const direction of [1, -1]) {
    let last: FoilFlow | null = direction === 1 ? null : atZero;
    let failures = 0;
    for (let i = direction === 1 ? zero : zero - 1; i >= 0 && i < row.length; i += direction) {
      const flow = solveFoil(foil, degToRad(ALPHAS_DEG[i]), air, last);
      if (flow) {
        [last, failures] = [flow, 0];
        atZero ??= flow;
        row[i] = resultOf(foil, flow);
      } else if (++failures === (Math.abs(ALPHAS_DEG[i]) >= STALLED_FROM ? 1 : MOST_FAILURES)) break;
    }
  }
  return row;
}

/**
 * Flow at one angle. Goes there from the last flow by degrees like the polar does. A leap often finds
 * nothing near the stall, and finding nothing takes ten times longer than all the small steps.
 */
export function flowAt(foil: Foil, alpha: number, air: Air, previous: FoilFlow | null): FoilFlow | null {
  const from = previous?.alpha ?? 0;
  const steps = Math.round(Math.abs(alpha - from) / degToRad(1));
  let last = previous;
  let failures = 0;
  for (let i = previous && steps > 0 ? 1 : 0; i < steps; i++) {
    const flow = solveFoil(foil, from + ((alpha - from) * i) / steps, air, last);
    if (flow) [last, failures] = [flow, 0];
    else if (++failures === MOST_FAILURES) return null;
  }
  return solveFoil(foil, alpha, air, last);
}

/** Digits that are kept. More of them would only make files and links longer. */
const round = (value: number, digits: number) => Number(value.toFixed(digits));

/** A polar with fewer solutions would be mostly made up. */
const FEWEST = 5;

/** Reynolds numbers without a polar of their own. They have the numbers of a neighbour, which are usually too good. */
export function borrowedAt({ cl, cd }: OwnAirfoil): number[] {
  const isSame = (i: number, j: number) => [cl, cd].every((table) => table[i].every((value, column) => value === table[j]?.[column]));
  // Only the slowest or the fastest ones borrow, so the last of the same rows is the one that was computed.
  return REYNOLDS.filter((_, i) => i < REYNOLDS.length - 1 && isSame(i, i + 1));
}

/** Everything that the rest of the app needs, one row for every Reynolds number of the table. */
export function ownAirfoil(name: string, contour: Contour, rows: readonly PolarRow[]): OwnAirfoil {
  const thickness = Math.max(...contour.upper.map((top, i) => top - contour.lower[i]));
  const isKnown = (row: PolarRow) => row.filter((point) => point !== null).length >= FEWEST;
  const known = rows.flatMap((row, i) => (isKnown(row) ? [i] : []));
  if (known.length === 0) throw new Error('No steady flow was found around it');
  // A slow flight around a bumpy airfoil may have no steady flow at all. It borrows the polar of the next faster one.
  const whole = rows.map((row, i) => withoutGaps(isKnown(row) ? row : rows[known.find((j) => j > i) ?? known[known.length - 1]], thickness));
  const table = (key: 'cl' | 'cd' | 'cm', digits: number) => whole.map((row) => row.map((point) => round(point[key], digits)));
  return { name, upper: [...contour.upper], lower: [...contour.lower], cl: table('cl', 3), cd: table('cd', 5), cm: table('cm', 4) };
}

type Values = Pick<FoilResult, 'cl' | 'cd' | 'cm'>;
/** Degrees past the last solution until the airfoil is fully stalled. */
const FADE = 6;

/** Fills missing angles from their neighbours, and past the last one lets the airfoil stall. */
function withoutGaps(row: PolarRow, thickness: number): Values[] {
  const solved = row.flatMap((point, i) => (point ? [i] : []));
  const [first, last] = [solved[0], solved[solved.length - 1]];
  const stalled = stalledSection(thickness, 1000);
  const mix = (a: Values, b: Values, t: number): Values => ({
    cl: a.cl + (b.cl - a.cl) * t,
    cd: a.cd + (b.cd - a.cd) * t,
    cm: a.cm + (b.cm - a.cm) * t,
  });
  return row.map((point, i) => {
    if (point) return point;
    if (i > first && i < last) {
      const after = solved.find((j) => j > i)!;
      const before = solved.findLast((j) => j < i)!;
      return mix(row[before]!, row[after]!, (i - before) / (after - before));
    }
    const edge = i < first ? first : last;
    const end = row[edge]!;
    const past = stalled(degToRad(ALPHAS_DEG[i]));
    // The highest lift is where the solutions end, so it has to fall from there.
    const limit = 0.85 * Math.abs(end.cl);
    const target = { ...past, cl: Math.max(-limit, Math.min(limit, past.cl)), cd: Math.max(past.cd, end.cd) };
    const t = Math.min(1, Math.abs(ALPHAS_DEG[i] - ALPHAS_DEG[edge]) / FADE);
    return mix(end, target, t * t * (3 - 2 * t));
  });
}
