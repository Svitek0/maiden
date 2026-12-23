import type { Design } from './design.ts';
import { createFlightModel, Flight, type FlightModel, handLaunch, type Launch, STEP } from './flight.ts';
import { analyze } from './performance.ts';
import { Pilot, type PilotName, PILOTS } from './pilot.ts';
import { normalNumbers } from './random.ts';
import { degToRad } from './units.ts';
import { createWind, type WindField, windForGusts } from './wind.ts';

// The first flight over and over, every time with other small errors. The principle is in docs/notes.md.

/** Standard deviation of every error, in SI units and radians. */
export interface Spread {
  /** Position of the center of gravity along the fuselage. */
  balance: number;
  /** Incidence of the tail. Without a tail the neutral position of the elevons. */
  tail: number;
  /** Twist at the tip, for each half of the wing on its own. */
  warp: number;
  /** Fraction of the mass. */
  mass: number;
  throwSpeed: number;
  throwClimb: number;
  throwBank: number;
  /** Of the horizontal gusts. */
  gusts: number;
}
export type Source = keyof Spread;

/** From SPEC.md. */
export const USUAL_SPREAD: Spread = {
  balance: 0.004,
  tail: degToRad(0.7),
  warp: degToRad(0.7),
  mass: 0.05,
  throwSpeed: 1,
  throwClimb: degToRad(5),
  throwBank: degToRad(6),
  gusts: 0.8,
};
export const SOURCES = Object.keys(USUAL_SPREAD) as Source[];

/** All errors are zero except one. */
export const onlyFrom = (source: Source, spread: Spread): Spread => {
  const alone = Object.fromEntries(SOURCES.map((name) => [name, 0])) as unknown as Spread;
  return { ...alone, [source]: spread[source] };
};

/** One throw lasts this long, unless it touches the ground sooner [s]. */
export const THROW_TIME = 10;
/** Time between two points of the path [s]. */
export const PATH_STEP = 0.1;

/** A design made ready once for many throws. */
export interface Thrown {
  model: FlightModel;
  launch: Launch & { throttle: number };
}

export function prepare(design: Design): Thrown {
  const model = createFlightModel(design);
  return { model, launch: handLaunch(model, analyze(design).stall.speed) };
}

export interface ThrowResult {
  seed: number;
  /** Still in the air at the end, without touching the ground on the way. */
  isUp: boolean;
  /** North, east and down of the CG every PATH_STEP, the last point is where it ended [m]. */
  path: Float32Array;
}

/** The same seed gives the same errors to every design and pilot, only scaled by the spread. */
export function throwOnce({ model, launch }: Thrown, spread: Spread, pilot: PilotName, seed: number): ThrowResult {
  const errors = errorsOf(spread, seed);
  const flight = new Flight(
    withErrors(model, errors),
    {
      ...launch,
      speed: Math.max(1, launch.speed + errors.throwSpeed),
      climb: launch.climb + errors.throwClimb,
      bank: errors.throwBank,
    },
    gustsOf(spread, launch.heading, seed),
  );
  const delay = PILOTS[pilot];
  const hands = delay === null ? null : new Pilot(delay, launch.throttle);
  const untouched = { roll: 0, pitch: 0, yaw: 0, throttle: launch.throttle };

  const path: number[] = [...flight.state.position];
  const every = Math.round(PATH_STEP / STEP);
  const steps = Math.round(THROW_TIME / STEP);
  for (let step = 1; step <= steps && !flight.touching; step++) {
    flight.step(hands ? hands.sticks(flight.state.attitude) : untouched);
    if (step % every === 0 || flight.touching) path.push(...flight.state.position);
  }
  return { seed, isUp: !flight.touching, path: Float32Array.from(path) };
}

/** Wind from the front with the gusts of one throw. */
export const gustsOf = ({ gusts }: Spread, heading: number, seed: number): WindField | null =>
  createWind({ speed: windForGusts(gusts), from: heading, gusts: 1, seed });

/** One set of errors. The gusts are not here, they change all the time. */
export function errorsOf(spread: Spread, seed: number): BuildingErrors & Pick<Spread, 'throwSpeed' | 'throwClimb' | 'throwBank'> {
  const normal = normalNumbers(seed);
  // The order must stay, or the same seed would bring other errors.
  return {
    balance: normal() * spread.balance,
    tail: normal() * spread.tail,
    left: normal() * spread.warp,
    right: normal() * spread.warp,
    mass: normal() * spread.mass,
    throwSpeed: normal() * spread.throwSpeed,
    throwClimb: normal() * spread.throwClimb,
    throwBank: normal() * spread.throwBank,
  };
}

export interface BuildingErrors {
  /** Shift of the CG to the back [m]. */
  balance: number;
  /** Extra incidence of the tail and of both wing tips [rad]. */
  tail: number;
  left: number;
  right: number;
  /** Fraction of the mass. */
  mass: number;
}

/** The airplane as it was really built. The lattice stays, so this takes almost no time. */
export function withErrors(model: FlightModel, { balance, tail, left, right, mass }: BuildingErrors): FlightModel {
  const { design, strips, body } = model;
  const { surfaceOfStrip, controlPoint } = strips.mesh;
  const [x, y, z] = body.centerOfGravity;
  const { xx, yy, zz, xy, xz, yz } = body.inertia;
  const share = Math.max(0.1, 1 + mass);
  const warp = Float64Array.from(surfaceOfStrip, (surface, k) => {
    if (surface === 1 && design.tail) return tail;
    if (surface !== 0) return 0;
    const side = (2 * controlPoint[3 * k + 1]) / design.wing.span;
    return side < 0 ? -side * left : side * right;
  });
  return {
    ...model,
    // Only the neutral position changes, the pilot moves the controls from there.
    design: design.tail ? design : { ...design, elevatorNeutral: design.elevatorNeutral + tail },
    body: {
      mass: body.mass * share,
      centerOfGravity: [x + balance, y, z],
      inertia: { xx: xx * share, yy: yy * share, zz: zz * share, xy: xy * share, xz: xz * share, yz: yz * share },
    },
    warp,
  };
}
