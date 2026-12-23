import { reynoldsNumber } from './air.ts';
import type { Design, PartDesign } from './design.ts';
import { meanChord } from './designModel.ts';
import { CRUISE_LIFT, type Performance } from './performance.ts';
import { kgToG, mToMm, radToDeg } from './units.ts';

// Turns numbers into sentences. Each one comes with the number it follows from.

export interface Advice {
  text: string;
  reason: string;
}

export interface MarginGoal {
  best: number;
  low: number;
  high: number;
}

/** Static margin to aim for. The solver leaves out the fuselage, which takes a part of it away. */
export const marginGoal = (design: Design): MarginGoal =>
  design.tail ? { best: 0.15, low: 0.1, high: 0.2 } : { best: 0.1, low: 0.05, high: 0.15 };

/** Below this Reynolds number the polars are a rough guess. */
const LEAST_REYNOLDS = 60_000;
/** Balanced flight this close to the stall leaves no room for a gust. */
const STALL_RESERVE = 1.2;
const MOST_SWEEP = 30;

export function advise(design: Design, performance: Performance): Advice[] {
  return [balanceMass(design, performance), trimElevator(design, performance), checkFin(design, performance)].filter(
    (advice) => advice !== null,
  );
}

function balanceMass(design: Design, performance: Performance): Advice | null {
  const { staticMargin, neutralPoint, chord, centerOfGravity, mass } = performance;
  const goal = marginGoal(design);
  if (staticMargin >= goal.low && staticMargin <= goal.high) return null;

  const isTailHeavy = staticMargin < goal.low;
  const goalX = neutralPoint - goal.best * chord;
  const { shift, ballast } = massFix(design, goalX - centerOfGravity[0], goalX, mass);
  const steps: string[] = [];
  const millimeters = Math.round(mToMm(Math.abs(shift)));
  if (millimeters > 0) steps.push(`move battery ${millimeters} mm ${shift < 0 ? 'forward' : 'aft'}`);
  const grams = Math.ceil(kgToG(ballast));
  if (grams > 0) steps.push(`add ${grams} g to the ${isTailHeavy ? 'nose' : 'end of the fuselage'}`);
  const fix = steps.join(' and ');
  return {
    text: `${isTailHeavy ? 'Tail' : 'Nose'} too heavy. ${fix.charAt(0).toUpperCase()}${fix.slice(1)}.`,
    reason: `Static margin ${percent(staticMargin)}, aim for ${percent(goal.best)}`,
  };
}

/**
 * Battery shift that moves the CG by `distance`. The battery stays inside the fuselage, and what
 * it cannot do is left to ballast at the end of the fuselage.
 */
function massFix({ fuselage, parts }: Design, distance: number, goalX: number, mass: number) {
  const battery = parts.find(({ kind }) => kind === 'battery');
  const shift = battery ? withinFuselage(battery, (distance * mass) / battery.mass, fuselage) : 0;
  const missing = distance - (battery ? (shift * battery.mass) / mass : 0);
  if (Math.abs(missing) < 1e-6) return { shift, ballast: 0 };
  const ballastX = missing < 0 ? fuselage.x : fuselage.x + fuselage.length;
  const lever = ballastX - goalX;
  // Ballast on the wrong side of the goal would only make things worse.
  return { shift, ballast: lever * missing > 0 ? (mass * missing) / lever : 0 };
}

function withinFuselage({ position, size }: PartDesign, shift: number, { x, length }: Design['fuselage']): number {
  const furthestForward = Math.min(0, x + size[0] / 2 - position[0]);
  const furthestAft = Math.max(0, x + length - size[0] / 2 - position[0]);
  return Math.min(furthestAft, Math.max(furthestForward, shift));
}

function trimElevator(design: Design, { balance, stall, cruiseElevator }: Performance): Advice | null {
  // An unstable airplane has no balanced flight to look for. The mass comes first.
  if (balance.kind === 'unstable') return null;
  const isSlow = balance.kind === 'stalls' || (balance.kind === 'flies' && balance.speed < STALL_RESERVE * stall.speed);
  if (balance.kind === 'flies' && !isSlow) return null;

  const change = cruiseElevator === null ? 0 : radToDeg(cruiseElevator - design.elevatorNeutral);
  // Moving it the wrong way would mean that something else is off.
  const helps = isSlow ? change > 0.05 : change < -0.05;
  const fix = helps ? ` Set the elevator ${Math.abs(change).toFixed(1)}° further ${change > 0 ? 'down' : 'up'}.` : '';
  const reasons = {
    flies: () =>
      balance.kind === 'flies'
        ? `Balanced at ${balance.speed.toFixed(1)} m/s, stall at ${stall.speed.toFixed(1)} m/s`
        : '',
    stalls: () => `Balances only above the highest lift, CL ${stall.CL.toFixed(2)}`,
    dives: () => 'No balance at a positive lift',
  };
  return {
    text: `${isSlow ? 'Flies too slowly' : 'Dives'} with the stick released.${fix}`,
    reason: `${reasons[balance.kind]()}, aim for CL ${CRUISE_LIFT}`,
  };
}

function checkFin(design: Design, { yawStability, staticMargin }: Performance): Advice | null {
  // A CG too far aft shortens the arm of the fin. The mass comes first, the fin may be fine then.
  if (yawStability > 0 || staticMargin < marginGoal(design).low) return null;
  return {
    text: 'Fin too small. The nose does not turn into the wind.',
    reason: `Cnβ ${yawStability.toFixed(3)} per radian, must be positive`,
  };
}

export type Cautions = Partial<Record<'stall' | 'balance' | 'neutralPoint', string>>;

/** Notes that belong right next to a number which the model does not predict well. */
export function cautions(design: Design, { stall, balance }: Performance): Cautions {
  const result: Cautions = {};
  const uncertain = (name: string, reynolds: number) =>
    `${name} at Re ${Math.round(reynolds / 1000)} 000. Below 60 000 this is a rough guess.`;
  if (stall.reynolds < LEAST_REYNOLDS) result.stall = uncertain('Wing', stall.reynolds);
  if (balance.kind === 'flies') {
    const { tail } = design;
    const atTail = tail ? reynoldsNumber(balance.speed, meanChord(tail.rootChord, tail.tipChord)) : Infinity;
    if (balance.reynolds < LEAST_REYNOLDS) result.balance = uncertain('Wing', balance.reynolds);
    if (atTail < LEAST_REYNOLDS) result.neutralPoint = `${uncertain('Tail', atTail)} It may hold less than expected.`;
  }
  if (Math.abs(radToDeg(design.wing.sweep)) > MOST_SWEEP) {
    result.neutralPoint = `Wing swept by more than ${MOST_SWEEP}°. The model fits moderate sweep.`;
  }
  return result;
}

const percent = (fraction: number) => `${Math.round(100 * fraction)} %`;
