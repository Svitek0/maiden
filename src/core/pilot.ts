import { STEP, type Sticks } from './flight.ts';
import { type Quaternion, toAngles } from './quaternion.ts';
import { degToRad } from './units.ts';

// The simulated pilot pushes the stick in proportion to the error seen a moment ago. An airplane
// answers the stick with a rate of turn, so together they make the crossover model of McRuer.
// The derivation is in docs/notes.md.

/** Time from seeing something to moving the stick [s]. Null never touches the sticks. */
export const PILOTS = { beginner: 0.5, advanced: 0.3, none: null };
export type PilotName = keyof typeof PILOTS;

/**
 * Part of the full stick per radian of error, the same for all airplanes. With the trainer it
 * leaves the advanced pilot 45 degrees of phase margin in both roll and pitch.
 */
export const GAIN = 1;
/** Attitude that the pilot wants to see: wings level and the nose a little above the horizon. */
const NOSE_UP = degToRad(7);

export class Pilot {
  /** What the pilot saw in the last `delay` seconds, as a ring. */
  readonly #seen: { roll: number; pitch: number }[] = [];
  readonly #length: number;
  readonly #throttle: number;
  #now = 0;

  constructor(delay: number, throttle: number) {
    this.#length = Math.max(1, Math.round(delay / STEP));
    this.#throttle = throttle;
  }

  /** Called once per time step of the flight. */
  sticks(attitude: Quaternion): Sticks {
    const place = this.#now++ % this.#length;
    const old = this.#seen[place];
    this.#seen[place] = toAngles(attitude);
    // Right after the throw there was no time to see anything yet.
    const [roll, pitch] = old ? [-GAIN * old.roll, GAIN * (NOSE_UP - old.pitch)] : [0, 0];
    return { roll: limited(roll), pitch: limited(pitch), yaw: 0, throttle: this.#throttle };
  }
}

const limited = (stick: number) => Math.max(-1, Math.min(1, stick));
