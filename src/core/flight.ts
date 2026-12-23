import { AIR_DENSITY, GRAVITY, speedForLift } from './air.ts';
import { bodyToGeometry, geometryToBody } from './axes.ts';
import type { Design, FuselageDesign } from './design.ts';
import { toComponents } from './designModel.ts';
import { fuselageDragArea } from './drag.ts';
import { contactPoints, type ContactPoint, groundContact } from './ground.ts';
import { type MassProperties, massProperties } from './mass.ts';
import { fromAngles, type Quaternion, rotate, turned, unrotate } from './quaternion.ts';
import { accelerations, type Loads } from './rigidBody.ts';
import { createStripModel, createStripResult, evaluateStrips, type Gust, settle, type StripModel } from './strips.ts';
import { degToRad } from './units.ts';
import { add, cross, norm, scale, sub, type Vec3 } from './vec3.ts';
import type { WindField } from './wind.ts';

// Flight of one airplane: the strip model, a motor and gravity put into the equations of motion.
// Earth axes: x north, y east, z down. The ground is at z = 0.

/** Time step [s]. Halving it changes 5 s of flight with a deep stall by about 1 cm and at most 0.4 degrees. */
export const STEP = 1 / 480;

/** Full stick turns the controls by this much from the neutral position [rad]. */
export const TRAVEL = { elevator: degToRad(15), aileron: degToRad(20), rudder: degToRad(25) };
/** Usual small servo: 60 degrees in 0.12 s [rad/s]. */
const SERVO_SPEED = degToRad(500);
/** Drag of a fuselage in air from the side, against its outline (Hoerner: 1.2 for a round one, tapered ends). */
const SIDE_DRAG = 0.8;
const FUSELAGE_STATIONS = 5;

/** Sticks from -1 to 1: roll right, pull (nose up), yaw right. Throttle from 0 to 1. */
export interface Sticks {
  roll: number;
  pitch: number;
  yaw: number;
  throttle: number;
}

export interface Controls {
  elevator: number;
  aileron: number;
  rudder: number;
}

export interface FlightState {
  time: number;
  /** Of the CG, earth axes [m]. */
  position: Vec3;
  /** Body axes [m/s]. */
  velocity: Vec3;
  /** Body to earth. */
  attitude: Quaternion;
  /** p, q, r [rad/s] */
  rates: Vec3;
  /** Of every strip [m^2/s]. The next step overwrites it. */
  circulation: Float64Array;
  /** Where the servos are [rad]. */
  controls: Controls;
}

export interface FlightModel {
  design: Design;
  strips: StripModel;
  body: MassProperties;
  contacts: ContactPoint[];
  /** Where the propeller pulls. Null without a motor. */
  propeller: Vec3 | null;
  hasAileron: boolean;
  /** Extra incidence of every strip, because the airplane was not built straight [rad]. */
  warp?: Float64Array;
}

export function createFlightModel(design: Design): FlightModel {
  const strips = createStripModel(design);
  const motor = design.parts.find(({ kind }) => kind === 'motor');
  return {
    design,
    strips,
    body: massProperties(toComponents(design)),
    contacts: contactPoints(design),
    propeller: motor ? motor.position : null,
    hasAileron: strips.controls.some(({ name }) => name === 'aileron'),
  };
}

/**
 * Thrust of the propeller at some speed against the air. Its thrust grows with the square of the
 * revolutions and the speed where it stops pulling with the revolutions: T = T0 (t^2 - t V / Vmax).
 * It does not brake when the airplane flies faster than that.
 */
export const thrustAt = ({ design: { motor }, propeller }: FlightModel, throttle: number, speed: number): number =>
  propeller ? motor.thrust * throttle * Math.max(0, throttle - Math.max(0, speed) / motor.topSpeed) : 0;

/** The other way around: throttle for a thrust. Above 1 the motor is too weak, 0 when there is none. */
export function throttleFor({ design: { motor }, propeller }: FlightModel, thrust: number, speed: number): number {
  if (!propeller || motor.thrust === 0) return 0;
  const idle = speed / motor.topSpeed;
  return (idle + Math.sqrt(idle ** 2 + (4 * Math.max(0, thrust)) / motor.thrust)) / 2;
}

/** Force along the body x axis at the motor, so a motor below the CG lifts the nose. */
function thrustLoads({ propeller, body }: FlightModel, thrust: number): Loads {
  const force: Vec3 = [thrust, 0, 0];
  const arm = propeller ? geometryToBody(sub(propeller, body.centerOfGravity)) : ([0, 0, 0] as const);
  return { force, moment: cross(arm, force) };
}

/** Friction along the fuselage and the drag of air that blows across it. */
function fuselageLoads(fuselage: FuselageDesign, center: Vec3, velocity: Vec3, rates: Vec3, gust?: Gust): Loads {
  const { x, z, length, width, height } = fuselage;
  const flow = sub(gust?.center ?? [0, 0, 0], bodyToGeometry(velocity));
  const turn = bodyToGeometry(rates);
  const along = (AIR_DENSITY / 2) * fuselageDragArea(fuselage, Math.max(1, norm(flow))) * Math.abs(flow[0]) * flow[0];
  let force: Vec3 = [along, 0, 0];
  let moment: Vec3 = cross([0, 0, z - center[2]], force);
  const share = ((AIR_DENSITY / 2) * SIDE_DRAG * length) / FUSELAGE_STATIONS;
  for (let i = 0; i < FUSELAGE_STATIONS; i++) {
    const arm: Vec3 = [x + (length * (i + 0.5)) / FUSELAGE_STATIONS - center[0], 0, z - center[2]];
    const [, v, w] = sub(flow, cross(turn, arm));
    const crossflow = Math.hypot(v, w);
    const push: Vec3 = [0, share * height * crossflow * v, share * width * crossflow * w];
    force = add(force, push);
    moment = add(moment, cross(arm, push));
  }
  return { force: geometryToBody(force), moment: geometryToBody(moment) };
}

const sum = (...loads: Loads[]): Loads => ({
  force: loads.reduce<Vec3>((total, { force }) => add(total, force), [0, 0, 0]),
  moment: loads.reduce<Vec3>((total, { moment }) => add(total, moment), [0, 0, 0]),
});

/** Air forces in a flight that lasts long enough for the flow to settle. Without thrust. */
export function steadyLoads(model: FlightModel, velocity: Vec3, rates: Vec3, controls: Partial<Controls>, start?: Float64Array) {
  const { strips, body, design, warp } = model;
  const flow = { velocity, rates, centerOfGravity: body.centerOfGravity, deflections: { ...controls }, warp };
  const { circulation, loads } = settle(strips, flow, createStripResult(strips), start);
  return { circulation, loads: sum(loads, fuselageLoads(design.fuselage, body.centerOfGravity, velocity, rates)) };
}

export interface LevelFlight {
  speed: number;
  alpha: number;
  elevator: number;
  /** Thrust that keeps the speed [N] and the throttle for it. Above 1 the motor is too weak. */
  thrust: number;
  throttle: number;
  circulation: Float64Array;
}

/**
 * Straight and level flight with the given elevator: lift carries the weight, thrust cancels the
 * drag and nothing turns the nose. Newton's method in angle of attack and speed.
 * Null when there is no such flight, for example with an unstable airplane that would stall.
 */
export function levelFlight(model: FlightModel, elevator = model.design.elevatorNeutral): LevelFlight | null {
  const { mass } = model.body;
  const { area, chord } = model.strips.reference;
  const weight = mass * GRAVITY;
  let circulation: Float64Array | undefined;
  const errors = (alpha: number, speed: number) => {
    const forward: Vec3 = [Math.cos(alpha), 0, Math.sin(alpha)];
    const air = steadyLoads(model, scale(forward, speed), [0, 0, 0], { elevator }, circulation);
    circulation = air.circulation;
    // The thrust runs along the body, so its part along the flight has to match the drag.
    const [x, , z] = air.loads.force;
    const thrust = -(x * forward[0] + z * forward[2]) / forward[0];
    const all = sum(air.loads, thrustLoads(model, thrust));
    const lift = all.force[0] * forward[2] - all.force[2] * forward[0];
    return { lift: lift / weight - 1, moment: all.moment[1] / (weight * chord), thrust };
  };

  let alpha = 0.03;
  let speed = speedForLift(mass, area, 0.5);
  for (let i = 0; i < 40; i++) {
    const now = errors(alpha, speed);
    if (Math.abs(now.lift) < 1e-7 && Math.abs(now.moment) < 1e-7) {
      const throttle = throttleFor(model, now.thrust, speed);
      return { speed, alpha, elevator, thrust: now.thrust, throttle, circulation: circulation! };
    }
    const [da, dv] = [1e-4, 1e-4 * speed];
    const [byAlpha, bySpeed] = [errors(alpha + da, speed), errors(alpha, speed + dv)];
    const [a, b] = [(byAlpha.lift - now.lift) / da, (bySpeed.lift - now.lift) / dv];
    const [c, d] = [(byAlpha.moment - now.moment) / da, (bySpeed.moment - now.moment) / dv];
    const determinant = a * d - b * c;
    if (!Number.isFinite(determinant) || determinant === 0) return null;
    const limit = (value: number, most: number) => Math.max(-most, Math.min(most, value));
    alpha = limit(alpha - limit((d * now.lift - b * now.moment) / determinant, 0.05), 0.4);
    speed = Math.min(80, Math.max(2, speed - limit((a * now.moment - c * now.lift) / determinant, 0.2 * speed)));
  }
  return null;
}

export interface Launch {
  /** Height of the hand above the ground [m]. */
  height: number;
  speed: number;
  /** Direction of the throw above the horizon [rad]. */
  climb: number;
  heading: number;
  /** Right wing down when it leaves the hand [rad]. */
  bank?: number;
}

/**
 * A throw by hand: a little nose up, at the speed the airplane wants to fly, but not faster
 * than a person can throw. With the throttle left alone it climbs gently.
 */
export function handLaunch(model: FlightModel, stallSpeed: number, heading = 0): Launch & { throttle: number } {
  const level = levelFlight(model);
  const speed = Math.min(FASTEST_THROW, Math.max(1.3 * stallSpeed, 0.95 * (level?.speed ?? 0)));
  // What is left after the drag carries a part of the weight up the slope.
  const uphill = model.body.mass * GRAVITY * Math.sin(FIRST_CLIMB);
  const throttle = level ? Math.min(1, throttleFor(model, level.thrust + uphill, level.speed)) : UNKNOWN_THROTTLE;
  return { height: 1.8, speed, climb: degToRad(10), heading, throttle };
}
const FASTEST_THROW = 11;
const FIRST_CLIMB = degToRad(4);
/** For airplanes that cannot fly level on their own. */
const UNKNOWN_THROTTLE = 0.75;

export type Outcome = 'flying' | 'landed' | 'crashed';

/** What acts at one moment and how fast the motion changes because of it. */
interface Change {
  velocity: Vec3;
  rates: Vec3;
  load: Loads;
  touching: boolean;
  impact: number;
  /** For every strip: circulation to settle on and the speed of the air. The next evaluation overwrites them. */
  target: Float64Array;
  speed: Float64Array;
}

/** One flight from the throw to the ground. */
export class Flight {
  readonly model: FlightModel;
  /** May change during the flight, see changeWind. */
  wind: WindField | null;
  readonly #result;
  /** Circulation in the middle of the step. */
  readonly #halfway: Float64Array;
  state: FlightState;
  outcome: Outcome = 'flying';
  /** Speed against the air and the force of the air and the ground in multiples of the weight. */
  airspeed: number;
  loadFactor = 1;
  /** Whether any point is on the ground now. */
  touching = false;
  /** Hardest hit so far [m/s]. */
  impact = 0;
  #restingFor = 0;

  constructor(model: FlightModel, launch: Launch, wind: WindField | null = null) {
    this.model = model;
    this.wind = wind;
    this.#result = createStripResult(model.strips);
    this.#halfway = new Float64Array(model.strips.count);
    const { height, speed, climb, heading, bank = 0 } = launch;
    // Thrown the way the nose points, against the air that is there.
    const attitude = fromAngles({ roll: bank, pitch: climb, yaw: heading });
    const position: Vec3 = [0, 0, -height];
    const air = wind ? wind.at(position, 0) : ([0, 0, 0] as const);
    const controls = { elevator: model.design.elevatorNeutral, aileron: 0, rudder: 0 };
    this.airspeed = speed;
    this.state = {
      time: 0,
      position,
      velocity: add([speed, 0, 0], unrotate(attitude, air)),
      attitude,
      rates: [0, 0, 0],
      circulation: steadyLoads(model, [speed, 0, 0], [0, 0, 0], controls).circulation,
      controls,
    };
  }

  /** How far every strip is past its stall: 0 not at all, 1 fully. */
  get stall(): Float64Array {
    return this.#result.stall;
  }

  /** One time step with the midpoint method. The circulation has its own exact solution. */
  step(sticks: Sticks, dt: number = STEP): void {
    if (this.outcome !== 'flying') return;
    const { model, state } = this;
    const controls = this.#moveServos(sticks, dt);
    const gust = this.wind ? this.#gustAround(state, this.wind) : null;

    const first = this.#rates(state, controls, sticks.throttle, gust);
    const middle = this.#advance(state, state, first, dt / 2, this.#halfway);
    const second = this.#rates(middle, controls, sticks.throttle, gust);
    this.state = { ...this.#advance(state, middle, second, dt, state.circulation), controls };

    const { load, touching, impact } = second;
    this.loadFactor = -load.force[2] / (model.body.mass * GRAVITY);
    this.airspeed = norm(gust ? sub(rotate(state.attitude, state.velocity), gust.center) : state.velocity);
    this.touching = touching;
    this.impact = Math.max(this.impact, impact);
    this.#restingFor = touching && norm(this.state.velocity) < 0.3 ? this.#restingFor + dt : 0;
    if (this.impact > MOST_IMPACT) this.outcome = 'crashed';
    else if (this.#restingFor > 0.5) this.outcome = 'landed';
  }

  #moveServos({ roll, pitch, yaw }: Sticks, dt: number): Controls {
    const { controls } = this.state;
    const { design, hasAileron } = this.model;
    const reach = SERVO_SPEED * dt;
    const move = (from: number, to: number) => from + Math.max(-reach, Math.min(reach, to - from));
    // Without ailerons the same stick moves the rudder, as on models with three channels.
    const turn = hasAileron ? yaw : Math.max(-1, Math.min(1, yaw + roll));
    return {
      elevator: move(controls.elevator, design.elevatorNeutral - pitch * TRAVEL.elevator),
      aileron: move(controls.aileron, roll * TRAVEL.aileron),
      rudder: move(controls.rudder, turn * TRAVEL.rudder),
    };
  }

  #rates(state: FlightState, controls: Controls, throttle: number, gustOnEarth: Gust | null): Change {
    const { strips, body, design, contacts, warp } = this.model;
    const { velocity, rates, attitude, position } = state;
    const center = body.centerOfGravity;
    // The wind keeps its direction while the airplane turns.
    const turn = (air: Vec3) => bodyToGeometry(unrotate(attitude, air));
    const gust = gustOnEarth
      ? { center: turn(gustOnEarth.center), perX: turn(gustOnEarth.perX), perY: turn(gustOnEarth.perY) }
      : undefined;
    const forwardSpeed = velocity[0] - (gust ? geometryToBody(gust.center)[0] : 0);
    const flow = { velocity, rates, centerOfGravity: center, deflections: { ...controls }, gust, warp };
    const air = evaluateStrips(strips, state.circulation, flow, this.#result);
    const ground = groundContact(contacts, center, body.mass, { position, velocity, rates, attitude });
    const load = sum(
      air,
      fuselageLoads(design.fuselage, center, velocity, rates, gust),
      thrustLoads(this.model, thrustAt(this.model, throttle, forwardSpeed)),
      ground.loads,
    );
    const { target, speed } = this.#result;
    return {
      ...accelerations(body, state, unrotate(attitude, [0, 0, 1]), load),
      load,
      touching: ground.touching,
      impact: ground.impact,
      target,
      speed,
    };
  }

  /** Goes from `from` for a time `dt` with the rates found at `at`. The new circulation goes into `room`. */
  #advance(from: FlightState, at: FlightState, change: Change, dt: number, room: Float64Array): FlightState {
    const { chordOfStrip } = this.model.strips.mesh;
    // The air needs about one chord of flight to change the lift.
    for (let k = 0; k < room.length; k++) {
      const value = from.circulation[k];
      room[k] = value + (change.target[k] - value) * -Math.expm1((-dt * change.speed[k]) / chordOfStrip[k]);
    }
    return {
      time: from.time + dt,
      position: add(from.position, scale(rotate(at.attitude, at.velocity), dt)),
      velocity: add(from.velocity, scale(change.velocity, dt)),
      attitude: turned(from.attitude, at.rates, dt),
      rates: add(from.rates, scale(change.rates, dt)),
      circulation: room,
      controls: from.controls,
    };
  }

  /** The wind at the CG, how it changes along the wing and towards the tail. Earth axes. */
  #gustAround({ position, attitude, time }: FlightState, wind: WindField): Gust {
    const reach = this.model.strips.reference.span / 2;
    const at = (body: Vec3) => wind.at(add(position, rotate(attitude, body)), time);
    const center = wind.at(position, time);
    return {
      center,
      perX: scale(sub(at([-reach, 0, 0]), center), 1 / reach),
      perY: scale(sub(at([0, reach, 0]), at([0, -reach, 0])), 1 / (2 * reach)),
    };
  }
}

/** Speed into the ground that a foam airplane does not survive, like a fall from 1.3 m [m/s]. A guess. */
const MOST_IMPACT = 5;
