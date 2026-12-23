import type { PilotName } from '../core/pilot.ts';
import { type Estimate, pairedDifference, share } from '../core/statistics.ts';
import type { Source, ThrowResult } from '../core/throws.ts';
import type { Change } from '../core/whatIf.ts';
import { UNITS } from './fields.ts';

// Words and numbers for the first flight, without the page around them.

type Unit = (typeof UNITS)[keyof typeof UNITS];
type Results = readonly (ThrowResult | undefined)[];

interface Quantity {
  label: string;
  unit: Unit;
  /** In the shown unit. */
  range: readonly [min: number, max: number];
}

export const PILOT_TEXTS: Record<PilotName, { label: string; note: string }> = {
  none: { label: 'Hands off', note: 'Nobody touches the sticks. Shows what the airplane manages alone.' },
  beginner: { label: 'Beginner', note: 'Does the same as Advanced, only 0.5 s late instead of 0.3 s. A late correction easily goes too far.' },
  advanced: { label: 'Advanced', note: 'Levels the wings and holds the nose a little up, 0.3 s after seeing an error.' },
};

export const PILOTS_EXPLAINED =
  'The stick follows the error, with full stick for 57° of bank or pitch. That strength is tuned on the trainer, ' +
  'so that the advanced pilot stops a swing calmly (45° of phase margin, about 20° for the beginner). ' +
  'The delays are estimates, not measured on people. Neither pilot adapts to the airplane.';

export const SOURCE_TEXTS: Record<Source, Quantity> = {
  balance: { label: 'Position of the CG', unit: UNITS.mm, range: [0, 50] },
  tail: { label: 'Angle of the tail', unit: UNITS.deg, range: [0, 5] },
  warp: { label: 'Twisted wing', unit: UNITS.deg, range: [0, 5] },
  mass: { label: 'Weight', unit: UNITS.percent, range: [0, 30] },
  throwSpeed: { label: 'Speed of the throw', unit: UNITS.speed, range: [0, 5] },
  throwClimb: { label: 'Climb of the throw', unit: UNITS.deg, range: [0, 30] },
  throwBank: { label: 'Bank of the throw', unit: UNITS.deg, range: [0, 30] },
  gusts: { label: 'Gusts', unit: UNITS.speed, range: [0, 4] },
};

export const CHANGE_TEXTS: Record<Change, Quantity & { usual: number }> = {
  tailWeight: { label: 'Tail heavier by', unit: UNITS.g, range: [0, 500], usual: 20 },
  battery: { label: 'Battery further back by', unit: UNITS.mm, range: [-500, 500], usual: -20 },
  elevator: { label: 'Elevator trimmed up by', unit: UNITS.deg, range: [-10, 10], usual: 1 },
  twist: { label: 'Wing tips turned up by', unit: UNITS.deg, range: [-5, 5], usual: -1 },
  dihedral: { label: 'Dihedral bigger by', unit: UNITS.deg, range: [-10, 10], usual: 2 },
};

export interface Tally extends Estimate {
  count: number;
}

/** Share of the throws that ended in the air. */
export function flying(results: Results): Tally {
  const landed = results.filter((result) => result !== undefined);
  return { ...share(landed.filter(({ isUp }) => isUp).length, landed.length), count: landed.length };
}

/** Share of the throws that hit the ground. */
export function falling(results: Results): Tally {
  const { value, low, high, count } = flying(results);
  return { value: count === 0 ? 0 : 1 - value, low: 1 - high, high: 1 - low, count };
}

/** How much more often the first airplane stays up, from the throws that both have finished. */
export function difference(first: Results, second: Results): Tally {
  let [onlyFirst, onlySecond, count] = [0, 0, 0];
  first.forEach((a, i) => {
    const b = second[i];
    if (!a || !b) return;
    count++;
    if (a.isUp && !b.isUp) onlyFirst++;
    if (!a.isUp && b.isUp) onlySecond++;
  });
  return { ...pairedDifference(onlyFirst, onlySecond, count), count };
}

export const percent = (fraction: number): string => `${Math.round(100 * fraction)} %`;

/** Fewer throws than this say too little even for an interval. */
const FEW = 20;

/** For example "Better than the trainer by 12 points (5 to 19)." */
export function differenceSentence({ value, low, high, count }: Tally, than: string): string {
  if (count < FEW) return '';
  const points = (fraction: number) => Math.round(100 * fraction) + 0;
  if (low <= 0 && high >= 0) return `No clear difference from ${than} (${points(low)} to ${points(high)} points).`;
  const [near, far] = value > 0 ? [low, high] : [-high, -low];
  const size = `${points(Math.abs(value))} points (${points(near)} to ${points(far)})`;
  return `${value > 0 ? 'Better' : 'Worse'} than ${than} by ${size}.`;
}

/** A pilot tuned on the trainer swings a livelier airplane more and more. A person would soften the sticks. */
export function pilotSentence({ value, count }: Tally, pilot: PilotName): string {
  if (pilot === 'none' || count < FEW || value >= 0.05) return '';
  return 'This pilot was tuned on the trainer and cannot hold it. A person would adapt or turn the rates down.';
}

/** The most dangerous first. Equal ones keep their order. */
export const ranked = <T extends { tally: Tally }>(causes: readonly T[]): T[] =>
  [...causes].sort((a, b) => b.tally.value - a.tally.value);

/** Null while there is a cause to see or too little is known. */
export function noCauseSentence(tallies: readonly Tally[], pilot: PilotName): string | null {
  if (tallies.some(({ value, count }) => value > 0 || count < FEW)) return null;
  const alone = 'No error of this size brings it down alone.';
  return pilot === 'none' ? alone : `${alone} Try it with hands off.`;
}
