import { magnitude } from '../core/eigen.ts';
import { type Mode, type ModeName, period, type Pose, poseAt } from '../core/modes.ts';
import { degToRad } from '../core/units.ts';

// How a mode is shown: how big, for how long and how fast. The mode itself has no size,
// that depends only on how strong the gust was.

export interface Playback {
  mode: Mode;
  /** Largest angle [rad]. Negative only changes sides. */
  size: number;
  /** The real way is much longer than the airplane, so it is drawn shorter. */
  wayScale: number;
  /** Seconds from the peak. */
  from: number;
  to: number;
  /** Shown seconds in one real second of watching. */
  rate: number;
}

const DEGREES: Record<ModeName, number> = {
  'Short period': 15,
  Phugoid: 12,
  Roll: 60,
  'Dutch roll': 15,
  Spiral: 90,
  'Pitch divergence': 40,
  'Yaw divergence': 60,
  'Roll swing': 25,
};
const RATES = [1 / 50, 1 / 30, 1 / 20, 1 / 10, 1 / 5, 1 / 2, 1, 2, 3, 10, 30, 100];
/** At least this long to watch [s]. */
const SHORTEST = 4;
/** Stillness before it starts again [s]. */
const PAUSE = 0.8;
/** After so many time constants only 5 % is left. */
const TAIL = 3;
const MOST_SWINGS = 2.5;

/** `reach` is how far the airplane may move on the screen [m]. */
export function playbackOf(mode: Mode, reach: number): Playback {
  const { value, shape, name } = mode;
  const swing = period(mode);
  const length = Math.min(TAIL / Math.abs(value.re), swing === null ? Infinity : MOST_SWINGS * swing);
  // A growing motion is the largest at the end, so it is shown up to its peak.
  const [from, to] = value.re > 0 ? [-length, 0] : [0, length];
  const way = degToRad(DEGREES[name]) * Math.max(magnitude(shape.forward), magnitude(shape.up));
  // A motion that dies out moves back to zero. From the left side that is a move to the right.
  const isTurnDyingOut = swing === null && value.re < 0 && (name === 'Roll' || name === 'Spiral');
  return {
    mode,
    size: degToRad(DEGREES[name]) * (isTurnDyingOut ? -1 : 1),
    wayScale: way > reach ? reach / way : 1,
    from,
    to,
    rate: RATES.findLast((rate) => length / rate >= SHORTEST) ?? RATES[0],
  };
}

/** Pose after some seconds of watching. It repeats forever. */
export function framePose({ mode, size, wayScale, from, to, rate }: Playback, watched: number): Pose {
  const length = (to - from) / rate;
  const time = Math.min(to, from + (watched % (length + PAUSE)) * rate);
  const pose = poseAt(mode, size, time);
  if (period(mode) !== null) return scaleWay(pose, wayScale);
  // The airplane does not mind where it is and where it heads, so both start from zero.
  // A roll is so quick that gravity has no time to act and the bank does not matter either.
  const start = poseAt(mode, size, from);
  return scaleWay(
    {
      roll: pose.roll - (mode.name === 'Roll' ? start.roll : 0),
      pitch: pose.pitch,
      yaw: pose.yaw - start.yaw,
      forward: pose.forward - start.forward,
      up: pose.up - start.up,
    },
    wayScale,
  );
}

const scaleWay = (pose: Pose, k: number): Pose => ({ ...pose, forward: pose.forward * k, up: pose.up * k });

export function rateText(rate: number): string {
  if (rate === 1) return 'Real speed';
  return rate < 1 ? `${Math.round(1 / rate)}× slower than real` : `${rate}× faster than real`;
}
