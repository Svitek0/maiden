import { ALPHAS_DEG, type Contour, type OwnAirfoil, REYNOLDS } from '../airfoils.ts';
import { stalledSection } from '../fullPolar.ts';
import { degToRad } from '../units.ts';
import type { Air } from './layer.ts';
import { outlineOfContour } from './outline.ts';
import { smoothed } from './shape.ts';
import { type Foil, type FoilFlow, type FoilResult, prepareFoil, resultOf, solveFoil } from './solver.ts';

// Polars of an airfoil that is not in the table, computed right here.

/** Results at the angles of the table. Null where no steady flow was found, usually past the stall. */
export type PolarRow = (FoilResult | null)[];

/** A stalled airfoil gives up after this many angles without a solution, one after another. */
const MOST_FAILURES = 2;
const STALLED_FROM = 8;

/** Angles where a polar may begin [degrees]. */
const STARTS = [0, 4];

/** Begins at a small angle and goes up and then down, because every angle starts from the flow at the last one. */
export function polarRow(contour: Contour, air: Air): PolarRow {
  const foil = prepareFoil(outlineOfContour(contour));
  const row: PolarRow = ALPHAS_DEG.map(() => null);
  for (const start of STARTS) {
    const first = startingFlow(contour, foil, degToRad(start), air);
    if (!first) continue;
    row[ALPHAS_DEG.indexOf(start)] = resultOf(foil, first);
    for (const direction of [1, -1]) {
      let last = first;
      let failures = 0;
      for (let i = ALPHAS_DEG.indexOf(start) + direction; i >= 0 && i < row.length; i += direction) {
        const alpha = degToRad(ALPHAS_DEG[i]);
        const isStalled = Math.abs(ALPHAS_DEG[i]) >= STALLED_FROM;
        let flow = solveFoil(foil, alpha, air, last);
        if (!flow && ++failures === (isStalled ? 1 : MOST_FAILURES)) {
          // Between small angles there is more to find than the last flow led to.
          flow = isStalled ? null : startingFlow(contour, foil, alpha, air);
          if (!flow) break;
        }
        if (!flow) continue;
        [last, failures] = [flow, 0];
        row[i] = resultOf(foil, flow);
      }
    }
    break;
  }
  return row;
}

/** Flow around an airfoil with nothing to start from. */
export function startingFlow(contour: Contour, foil: Foil, alpha: number, air: Air): FoilFlow | null {
  return solveFoil(foil, alpha, air) ?? hastenedFlow(foil, alpha, air) ?? bentFlow(contour, foil, alpha, air);
}

/** Steps in which the speed doubles. */
const HASTE = 8;

/**
 * The flow at half the speed, hastened step by step to the wanted one. A thick airfoil in slow air has a layer
 * that comes off and never returns, which is easy to find. Somewhere on the way to a fast flight it closes
 * into a bubble, and there nothing is found without a flow that is almost the same.
 */
function hastenedFlow(foil: Foil, alpha: number, air: Air): FoilFlow | null {
  let flow = solveFoil(foil, alpha, { ...air, reynolds: air.reynolds / 2 });
  for (let i = HASTE - 1; flow && i >= 0; i--) flow = solveFoil(foil, alpha, { ...air, reynolds: air.reynolds / 2 ** (i / HASTE) }, flow);
  return flow;
}

/** Largest and smallest step from the smooth airfoil to the wanted one. */
const [FIRST_BEND, LEAST_BEND] = [0.5, 0.06];

/**
 * The flow around a smooth airfoil of the same size, bent step by step into the wanted one. A bubble
 * behind a bump then grows from nothing, and that is much easier than to guess the whole of it.
 */
function bentFlow(contour: Contour, foil: Foil, alpha: number, air: Air): FoilFlow | null {
  const smooth = smoothed(contour);
  if (smooth.upper.some((top, i) => i > 0 && top < smooth.lower[i])) return null;
  const side = (key: 'upper' | 'lower', part: number) => contour[key].map((z, i) => smooth[key][i] + part * (z - smooth[key][i]));
  const solve = (part: number, last: FoilFlow | null) => {
    const bent = part === 1 ? foil : prepareFoil(outlineOfContour({ x: contour.x, upper: side('upper', part), lower: side('lower', part) }));
    return solveFoil(bent, alpha, air, last);
  };
  let flow = solve(0, null);
  let [part, step] = [0, FIRST_BEND];
  while (flow && part < 1) {
    const next = Math.min(1, part + step);
    const found = solve(next, flow);
    if (found) [flow, part, step] = [found, next, 1.5 * step];
    else if ((step /= 2) < LEAST_BEND) return null;
  }
  return flow;
}

/**
 * Goes from one angle to another by degrees like the polar does. A leap often finds nothing near the
 * stall, and finding nothing takes ten times longer than all the small steps.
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

/** The same for an airfoil about which nothing is known yet, as thorough as the polar. Also gives the flow it began with. */
export function searchFlow(contour: Contour, foil: Foil, alpha: number, air: Air): { first: FoilFlow | null; flow: FoilFlow | null } {
  for (const start of STARTS) {
    const first = startingFlow(contour, foil, degToRad(start), air);
    if (!first) continue;
    const isStalled = Math.abs(alpha) >= degToRad(STALLED_FROM);
    return { first, flow: flowAt(foil, alpha, air, first) ?? (isStalled ? null : startingFlow(contour, foil, alpha, air)) };
  }
  return { first: null, flow: null };
}

/** Digits that are kept. More of them would only make files and links longer. */
const round = (value: number, digits: number) => Number(value.toFixed(digits));

/** A polar with fewer solutions would be mostly made up. */
const FEWEST = 5;
/** Angles of ordinary flight. The ordinary airfoils of the tests have at least 8 of these 13. */
const [LOWEST_FLYING, HIGHEST_FLYING] = [-4, 8];

/**
 * Reynolds numbers without a polar of their own at both ends of the table. They have the numbers of their
 * neighbour. Those are too good for a slower flight and too bad for a faster one.
 */
export function borrowedAt({ cl, cd }: OwnAirfoil): { slower: number[]; faster: number[] } {
  const isLike = (j: number) => (_: number, i: number) => i !== j && [cl, cd].every((table) => table[i].every((value, column) => value === table[j][column]));
  const last = REYNOLDS.length - 1;
  const slower = REYNOLDS.filter(isLike(0));
  const faster = REYNOLDS.filter(isLike(last));
  // Of the same rows the one next to the others was computed.
  return { slower: slower.length > 0 ? [REYNOLDS[0], ...slower.slice(0, -1)] : [], faster: faster.length > 0 ? [...faster.slice(1), REYNOLDS[last]] : [] };
}

/** Least drag of an airfoil at Reynolds 100 000 from which the air must be off at every angle. Even NACA 2424 has only half of it. */
const STALLED_DRAG = 0.05;
export const isAlwaysStalled = ({ cd }: OwnAirfoil): boolean => Math.min(...cd[REYNOLDS.indexOf(100_000)]) > STALLED_DRAG;

/** What `ownAirfoil` says about an airfoil that cannot fly begins like this. */
export const NO_FLOW = 'No steady flow was found around it';

/** Everything that the rest of the app needs, one row for every Reynolds number of the table. */
export function ownAirfoil(name: string, contour: Contour, rows: readonly PolarRow[]): OwnAirfoil {
  const thickness = Math.max(...contour.upper.map((top, i) => top - contour.lower[i]));
  const isKnown = (row: PolarRow) =>
    row.filter((point, i) => point !== null && ALPHAS_DEG[i] >= LOWEST_FLYING && ALPHAS_DEG[i] <= HIGHEST_FLYING).length >= FEWEST;
  const known = rows.flatMap((row, i) => (isKnown(row) ? [i] : []));
  if (known.length === 0) throw new Error(NO_FLOW);
  // One lucky solution among many failures says nothing about the airfoil. This also means that at least one
  // polar is for Reynolds 100 000 or less. Models fly there, and one from much faster air would be too good for them.
  if (known.length < REYNOLDS.length / 2) throw new Error(`${NO_FLOW} at most speeds`);
  // Where there is nothing, the polar is between its neighbours, and at the ends of the table it is the last known one.
  const solved = new Map(known.map((i) => [i, withoutGaps(rows[i], thickness)]));
  const whole = REYNOLDS.map((reynolds, i) => {
    const before = known.findLast((j) => j <= i) ?? known[0];
    const after = known.find((j) => j >= i) ?? known[known.length - 1];
    const [low, high] = [solved.get(before)!, solved.get(after)!];
    const part = before === after ? 0 : Math.log(reynolds / REYNOLDS[before]) / Math.log(REYNOLDS[after] / REYNOLDS[before]);
    return low.map((values, column) => mix(values, high[column], part));
  });
  const table = (key: 'cl' | 'cd' | 'cm', digits: number) => whole.map((row) => row.map((point) => round(point[key], digits)));
  return { name, upper: [...contour.upper], lower: [...contour.lower], cl: table('cl', 3), cd: table('cd', 5), cm: table('cm', 4) };
}

type Values = Pick<FoilResult, 'cl' | 'cd' | 'cm'>;
const mix = (a: Values, b: Values, t: number): Values => ({
  cl: a.cl + (b.cl - a.cl) * t,
  cd: a.cd + (b.cd - a.cd) * t,
  cm: a.cm + (b.cm - a.cm) * t,
});

/** Degrees past the last solution until the airfoil is fully stalled. */
const FADE = 6;

/** Fills missing angles from their neighbours, and past the last one lets the airfoil stall. */
function withoutGaps(row: PolarRow, thickness: number): Values[] {
  const solved = row.flatMap((point, i) => (point ? [i] : []));
  const [first, last] = [solved[0], solved[solved.length - 1]];
  const stalled = stalledSection(thickness, 1000);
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
