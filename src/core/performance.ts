import { AIR_DENSITY, reynoldsNumber, speedForLift } from './air.ts';
import { type AirfoilId, meanLineOf, negativeStallPoint, polarAt, stallPoint } from './airfoils.ts';
import { flowStateOf, type FlowState, fromWindAxes, geometryToBody } from './axes.ts';
import { neutralPoint, stabilityDerivatives } from './derivatives.ts';
import type { Design } from './design.ts';
import type { Flow } from './flow.ts';
import { isTailInWing, toAirplane, toComponents } from './designModel.ts';
import { fuselageDragArea, surfaceDragArea } from './drag.ts';
import { type MassProperties, massProperties } from './mass.ts';
import { slopesFor, thinAirfoil } from './meanLine.ts';
import type { MeshOptions } from './mesh.ts';
import { type Mode, modesOf } from './modes.ts';
import { type BodyState, type Loads, motionRates } from './rigidBody.ts';
import { degToRad } from './units.ts';
import type { Vec3 } from './vec3.ts';
import { createVlm, type Deflections, evaluateVlm, type VlmModel, type VlmResult, withSlopes } from './vlm.ts';

// Numbers shown next to the airplane in the editor. Equations are in docs/notes.md.

/** Fine enough: a denser mesh changes the reference airplane by less than 1.5 %. */
export const EDITOR_MESH: MeshOptions = { spanwise: 12, chordwise: 4 };

/**
 * Lift of ordinary flight, where the neutral point is evaluated. With the CG below the wing it
 * depends a little on lift. One fixed value keeps it still while the battery moves.
 */
export const CRUISE_LIFT = 0.4;

export interface Stall {
  speed: number;
  CL: number;
  /** Where the wing stalls first, fraction of the half span. */
  position: number;
  /** For the mean chord. */
  reynolds: number;
}

/** What the airplane does with the stick released. */
export type Balance =
  | { kind: 'flies'; speed: number; CL: number; alpha: number; reynolds: number }
  | { kind: 'dives' | 'stalls' | 'unstable' };

export interface Performance extends MassProperties {
  /** Mean aerodynamic chord. */
  chord: number;
  neutralPoint: number;
  /** Distance of the CG ahead of the neutral point, fraction of the chord. */
  staticMargin: number;
  /** Mass per wing area [kg/m^2]. */
  wingLoading: number;
  stall: Stall;
  balance: Balance;
  /** Elevator position that balances the airplane at CRUISE_LIFT. Null when no position does. */
  cruiseElevator: number | null;
  /** Change of the yawing moment with sideslip. Positive turns the nose into the wind. */
  yawStability: number;
  dynamics: Dynamics | null;
}

/** What the airplane does after a disturbance. Null when it cannot be balanced in the first place. */
export interface Dynamics {
  modes: Mode[];
  speed: number;
  /** Lift over drag, which is how far it glides from one metre of height. */
  glideRatio: number;
  /** False when this is flight at CRUISE_LIFT, held by the elevator. */
  isReleased: boolean;
}

/** Level flight whose lift and streamlines the editor shows. */
export interface ShownFlight extends Flow {
  speed: number;
  CL: number;
  elevator: number;
  /** False when the airplane does not fly by itself. Then this is flight at CRUISE_LIFT. */
  isReleased: boolean;
}

/** Angles chosen by the user. Controls as in airplane.ts: elevator down and roll to the right. */
export interface Angles {
  /** Of the x axis, so of the fuselage. The wing has its incidence on top of it. */
  alpha: number;
  elevator: number;
  aileron: number;
}

/**
 * The airplane held at given angles, like in a wind tunnel. The speed is that of the level flight,
 * so the lift need not match the weight and the moments show where the airplane would turn.
 */
export interface Trial extends Flow {
  CL: number;
  /** Moments about the CG: roll right and nose up are positive. */
  Cl: number;
  Cm: number;
  /** Part of the wing area past its stall, 0 to 1. */
  stalledShare: number;
  isTailStalled: boolean;
}

/** The airplane at one angle of attack, elevator in its neutral position. */
export interface SweepPoint {
  /** Of the x axis, so of the fuselage [rad]. */
  alpha: number;
  CL: number;
  /** All of the drag: induced and friction. */
  CD: number;
  CDi: number;
  /** About the CG, nose up is positive. */
  Cm: number;
}

/** Curves over the angle of attack at one speed, from one end of the attached flow to the other. */
export interface Sweep {
  speed: number;
  points: SweepPoint[];
  /** Flight with the stick released, somewhere on the curves. Null when the airplane does not fly by itself. */
  released: SweepPoint | null;
  /** What ended the curve on each side. */
  ends: Record<'low' | 'high', 'stall' | 'range'>;
}

export interface Analysis extends Performance {
  flight: ShownFlight;
  trial: Trial | null;
}

export interface AnalysisOptions {
  mesh?: MeshOptions;
  /**
   * 'polar' corrects the wing for friction. 'mean-line' leaves the ideal flow alone,
   * which is what the VLM in XFLR5 does.
   */
  airfoils?: 'polar' | 'mean-line';
  /** Also computes the airplane held at these angles. */
  angles?: Angles | null;
}

export function analyze(design: Design, options: AnalysisOptions = {}): Analysis {
  const { mesh = EDITOR_MESH, airfoils = 'polar', angles = null } = options;
  const properties = massProperties(toComponents(design));
  if (isTailInWing(design)) {
    throw new Error('The tail is inside the wing or almost touches it. Move it back, forward, up or down.');
  }
  const airplane = toAirplane(design);
  const { area, chord } = airplane.reference;
  const flight = new Flight(design, createVlm(airplane, mesh), properties, airfoils === 'polar');

  const state = flight.at(flight.alphaForLift(CRUISE_LIFT));
  const derivatives = stabilityDerivatives(flight.ideal, state, properties.centerOfGravity);
  const x = neutralPoint(derivatives, properties.centerOfGravity, chord);
  const staticMargin = (x - properties.centerOfGravity[0]) / chord;
  const stall = flight.stall();
  const cruise = flight.cruise();
  const released = staticMargin > 0 ? flight.released() : null;
  const balance = released ? flight.judge(released, stall) : ({ kind: 'unstable' } as const);
  const shown = released && balance.kind === 'flies' ? released : cruise;
  const speed = flight.speed(shown.CL);
  const isReleased = shown === released;
  const isHeld = flight.hasElevator && isWithinTravel(cruise.elevator);

  return {
    ...properties,
    chord,
    neutralPoint: x,
    staticMargin,
    wingLoading: properties.mass / area,
    stall,
    balance,
    cruiseElevator: isHeld ? cruise.elevator : null,
    yawStability: derivatives.beta.Cn,
    dynamics: isReleased || isHeld ? { ...flight.dynamics(shown, speed), isReleased } : null,
    flight: {
      mesh: flight.ideal.mesh,
      circulation: shown.circulation,
      alpha: shown.alpha,
      elevator: shown.elevator,
      CL: shown.CL,
      speed,
      isReleased,
    },
    trial: angles && flight.held(angles, speed),
  };
}

/** Angles of a sweep are this far apart. */
const SWEEP_STEP = degToRad(0.5);

/**
 * The airplane held at one angle after another at the speed of its level flight, like in a wind
 * tunnel. It stops at the first strip of the wing past its stall: the lift there is a guess and
 * the drag would come out too small.
 */
export function sweepAlpha(design: Design, mesh: MeshOptions = EDITOR_MESH): Sweep {
  const { flight: level } = analyze(design, { mesh });
  const flight = new Flight(design, createVlm(toAirplane(design), mesh), massProperties(toComponents(design)), true);
  const from = (direction: 1 | -1) => {
    const points: SweepPoint[] = [];
    const [low, high] = ALPHA_RANGE;
    for (let step = direction === 1 ? 0 : -1; ; step += direction) {
      const alpha = step * SWEEP_STEP;
      if (alpha < low - 1e-9 || alpha > high + 1e-9) return { points, end: 'range' as const };
      const point = flight.sweepPoint(alpha, level.speed);
      if (!point) return { points, end: 'stall' as const };
      points.push(point);
    }
  };
  const [up, down] = [from(1), from(-1)];
  const released = level.isReleased ? flight.sweepPoint(level.alpha, level.speed) : null;
  return { speed: level.speed, points: [...down.points.reverse(), ...up.points], released, ends: { low: down.end, high: up.end } };
}

export const ALPHA_RANGE = [degToRad(-15), degToRad(20)] as const;
/** Full travel. More would not help a real control, the flow leaves it. */
export const CONTROL_RANGE = [degToRad(-30), degToRad(30)] as const;
const isWithinTravel = (elevator: number) => elevator > CONTROL_RANGE[0] && elevator < CONTROL_RANGE[1];
/** Second angle of attack for the straight line in the stall. The first one is zero. */
const ALPHA_STEP = 0.1;
/** Below this lift the airplane would have to dive at an absurd speed. */
const LEAST_LIFT = 0.05;

/** A steady flight that the search has settled on. */
interface Settled {
  alpha: number;
  elevator: number;
  CL: number;
  Cl: number;
  Cm: number;
  isStalled: boolean;
  /** 1 for strips of the wing past their stall, -1 for strips past it upside down, else 0. */
  pastStall: Int8Array;
  /** How much every strip is turned to agree with its polar. The rest of its angle comes from its lift. */
  angleShift: Float64Array;
  /** Panels bent so that the wing agrees with its polar. */
  model: VlmModel;
  /** Circulation of every panel at speed 1. */
  circulation: Float64Array;
}

/** Steady flight of one airplane. The speed only sets the Reynolds number, so it is 1 in the solver. */
class Flight {
  readonly ideal: VlmModel;
  readonly #design: Design;
  readonly #properties: MassProperties;
  readonly #usePolars: boolean;
  readonly hasElevator: boolean;

  constructor(design: Design, ideal: VlmModel, properties: MassProperties, usePolars: boolean) {
    this.ideal = ideal;
    this.#design = design;
    this.#properties = properties;
    this.#usePolars = usePolars;
    this.hasElevator = ideal.mesh.controls.has('elevator');
  }

  at(alpha: number): FlowState {
    return { speed: 1, alpha, beta: 0, p: 0, q: 0, r: 0 };
  }

  #run(model: VlmModel, alpha: number, elevator = 0, aileron = 0): VlmResult {
    const all: Deflections = { elevator, aileron };
    const deflections = Object.fromEntries(Object.entries(all).filter(([name]) => model.mesh.controls.has(name)));
    return evaluateVlm(model, this.at(alpha), this.#properties.centerOfGravity, deflections);
  }

  /** Speed of level flight. */
  speed(CL: number): number {
    return speedForLift(this.#properties.mass, this.ideal.reference.area, Math.max(CL, LEAST_LIFT));
  }

  alphaForLift(CL: number): number {
    return findZero((alpha) => this.#run(this.ideal, alpha).CL - CL);
  }

  /** Angle of attack with no pitching moment while the elevator rests in its neutral position. */
  released(): Settled {
    const elevator = this.#design.elevatorNeutral;
    return this.#settle((model) => ({
      alpha: findZero((alpha) => this.#run(model, alpha, elevator).Cm),
      elevator,
    }));
  }

  /** Tells whether the airplane can really fly like that. */
  judge({ alpha, CL, isStalled }: Settled, stall: Stall): Balance {
    if (isStalled || CL > stall.CL) return { kind: 'stalls' };
    if (CL < LEAST_LIFT) return { kind: 'dives' };
    const speed = this.speed(CL);
    return { kind: 'flies', speed, CL, alpha, reynolds: reynoldsNumber(speed, this.ideal.reference.chord) };
  }

  held(angles: Angles, speed: number): Trial {
    const { alpha, CL, Cl, Cm, circulation, pastStall } = this.#settle(() => angles, speed);
    const { mesh } = this.ideal;
    let area = 0;
    let stalled = 0;
    let isTailStalled = false;
    const lift = stripLift(this.ideal, { circulation });
    const { tail } = this.#design;
    mesh.surfaceOfStrip.forEach((surface, strip) => {
      const chord = mesh.chordOfStrip[strip];
      if (surface === WING) {
        const stripArea = chord * (mesh.wakeEnd[3 * strip + 1] - mesh.wakeStart[3 * strip + 1]);
        area += stripArea;
        if (pastStall[strip] !== 0) stalled += stripArea;
      } else if (tail && surface === TAIL) {
        const angle = thinAirfoil(meanLineOf(tail.airfoil)).zeroLiftAngle + lift[strip] / (2 * Math.PI);
        if (sideOfStall(tail.airfoil, angle, reynoldsNumber(speed, chord)) !== 0) isTailStalled = true;
      }
    });
    return { mesh, circulation, alpha, CL, Cl, Cm, stalledShare: stalled / area, isTailStalled };
  }

  /**
   * Motions around a steady flight. The thrust is constant and cancels the drag. Only changes of
   * the loads matter here, so it does not appear at all. The friction part of the drag coefficient
   * does not change, and neither does the bending of the wing by its polar.
   */
  dynamics(settled: Settled, speed: number): Omit<Dynamics, 'isReleased'> {
    const { alpha, elevator, model } = settled;
    const { area, chord, span } = model.reference;
    const friction = this.#friction(settled, speed);

    const deflections: Deflections = this.hasElevator ? { elevator } : {};
    const air = ({ velocity, rates }: BodyState): Loads => {
      const state = flowStateOf(velocity, rates);
      const { CL, CDi, CY, Cl, Cm, Cn } = evaluateVlm(model, state, this.#properties.centerOfGravity, deflections);
      const force = (AIR_DENSITY / 2) * state.speed ** 2 * area;
      return {
        force: geometryToBody(fromWindAxes({ lift: force * CL, drag: force * (CDi + friction), side: force * CY }, state)),
        moment: [force * span * Cl, force * chord * Cm, force * span * Cn],
      };
    };
    const velocity: Vec3 = [speed * Math.cos(alpha), 0, speed * Math.sin(alpha)];
    const steady: BodyState = { velocity, rates: [0, 0, 0], roll: 0, pitch: alpha };
    const { CL, CDi } = evaluateVlm(model, { ...this.at(alpha), speed }, this.#properties.centerOfGravity, deflections);
    const modes = modesOf((state) => motionRates(this.#properties, state, air(state)), steady);
    return { modes, speed, glideRatio: CL / (CDi + friction) };
  }

  /** Drag coefficient of the friction on all surfaces and the fuselage. */
  #friction({ circulation, angleShift, model }: Settled, speed: number): number {
    const { wing, tail, fin, fuselage } = this.#design;
    const airfoils = [wing, tail, fin].flatMap((part) => (part ? [part.airfoil] : []));
    const zeroLift = airfoils.map((id) => thinAirfoil(meanLineOf(id)).zeroLiftAngle);
    const angles = stripLift(model, { circulation }).map(
      (cl, strip) => zeroLift[model.mesh.surfaceOfStrip[strip]] + angleShift[strip] + cl / (2 * Math.PI),
    );
    return (surfaceDragArea(model.mesh, airfoils, angles, speed) + fuselageDragArea(fuselage, speed)) / model.reference.area;
  }

  /** Null when some part of the wing is past its stall. */
  sweepPoint(alpha: number, speed: number): SweepPoint | null {
    const settled = this.#settle(() => ({ alpha, elevator: this.#design.elevatorNeutral }), speed);
    if (settled.pastStall.some((side) => side !== 0)) return null;
    const { CDi } = this.#run(settled.model, alpha, settled.elevator);
    return { alpha, CL: settled.CL, CD: CDi + this.#friction(settled, speed), CDi, Cm: settled.Cm };
  }

  /** Flight at CRUISE_LIFT. The elevator, if there is one, holds the balance as far as it can. */
  cruise(): Settled {
    return this.#settle((model) => {
      const alphaFor = (deflection: number) => findZero((a) => this.#run(model, a, deflection).CL - CRUISE_LIFT);
      const elevator = this.hasElevator
        ? findZero((deflection) => this.#run(model, alphaFor(deflection), deflection).Cm, CONTROL_RANGE)
        : 0;
      return { alpha: alphaFor(elevator), elevator };
    });
  }

  /**
   * Finds a steady flight in which every strip of the wing agrees with the polar of its airfoil.
   * The solver knows the ideal airfoil: cl = 2 pi (angle - zero lift angle). So its circulation
   * tells at what angle the air meets each strip. The polar says how much lift and moment there
   * really is at that angle, and the strip is bent until the solver gives the same.
   *
   * The tail stays ideal, as in the static margin. Its polar has a dead zone around zero, but
   * only in calm air, and the tail flies in the wake of the wing and the fuselage.
   */
  #settle(
    find: (model: VlmModel) => { alpha: number; elevator: number; aileron?: number },
    fixedSpeed?: number,
  ): Settled {
    const { mesh } = this.ideal;
    const { chordwise, surfaceOfStrip, chordOfStrip } = mesh;
    const { airfoil } = this.#design.wing;
    const ideal = thinAirfoil(meanLineOf(airfoil));
    const bend = slopesFor(chordwise);
    const angleShift = new Float64Array(surfaceOfStrip.length);
    const momentShift = new Float64Array(surfaceOfStrip.length);
    const pace = new Float64Array(surfaceOfStrip.length).fill(0.7);
    const lastError = new Float64Array(surfaceOfStrip.length);

    let model = this.ideal;
    let found = find(model);
    let result = this.#run(model, found.alpha, found.elevator, found.aileron);
    const pastStall = new Int8Array(surfaceOfStrip.length);
    for (let step = 0; this.#usePolars && step < MOST_STEPS; step++) {
      const speed = fixedSpeed ?? this.speed(result.CL);
      const lift = stripLift(model, result);
      let change = 0;
      surfaceOfStrip.forEach((surface, strip) => {
        if (surface !== WING) return;
        const angle = ideal.zeroLiftAngle + angleShift[strip] + lift[strip] / (2 * Math.PI);
        const reynolds = reynoldsNumber(speed, chordOfStrip[strip]);
        const { cl, cm } = polarAt(airfoil, angle, reynolds);
        // The lift alone would not tell: the polar caps it, so a stalled wing seems to fly slowly.
        pastStall[strip] = sideOfStall(airfoil, angle, reynolds);
        const angleError = angle - cl / (2 * Math.PI) - ideal.zeroLiftAngle - angleShift[strip];
        const momentError = cm - ideal.moment - momentShift[strip];
        // Each strip speeds up while it keeps going the same way and slows down when it
        // overshoots, which happens where the polar is steep.
        pace[strip] = angleError * lastError[strip] < 0 ? pace[strip] / 2 : Math.min(2, pace[strip] * 1.3);
        lastError[strip] = angleError;
        angleShift[strip] += pace[strip] * angleError;
        momentShift[strip] += Math.min(1, pace[strip]) * momentError;
        change = Math.max(change, Math.abs(angleError), Math.abs(momentError));
      });

      const slopes = new Float64Array(mesh.count);
      surfaceOfStrip.forEach((_, strip) => slopes.set(bend(angleShift[strip], momentShift[strip]), strip * chordwise));
      model = withSlopes(this.ideal, slopes);
      found = find(model);
      result = this.#run(model, found.alpha, found.elevator, found.aileron);
      if (change < SETTLED) break;
    }
    const { alpha, elevator } = found;
    const { CL, Cl, Cm, circulation } = result;
    return { alpha, elevator, CL, Cl, Cm, circulation, pastStall, isStalled: pastStall.includes(1), angleShift, model };
  }

  /** Stall in steady flight, with the elevator holding the airplane balanced as far as it can. */
  stall(): Stall {
    if (!this.hasElevator) return this.#criticalSection([0, 0]).stall;
    const [low, high] = [0, ALPHA_STEP].map((alpha) =>
      findZero((deflection) => this.#run(this.ideal, alpha, deflection).Cm, CONTROL_RANGE),
    );
    const { stall, alpha } = this.#criticalSection([low, high]);
    const needed = low + ((high - low) * alpha) / ALPHA_STEP;
    const [least, most] = CONTROL_RANGE;
    if (needed >= least && needed <= most) return stall;
    const limit = needed < least ? least : most;
    return this.#criticalSection([limit, limit]).stall;
  }

  /**
   * Critical section method. The lift of every strip grows with alpha along a straight line, and
   * the first strip to reach the highest lift of its airfoil decides. Friction hardly changes how
   * the lift is spread over the span, so this uses the ideal flow. The change of the airfoil by
   * a deflected elevon is left out.
   * The line goes through two angles of attack, 0 and ALPHA_STEP, each with its elevator position.
   */
  #criticalSection(elevators: [low: number, high: number]): { stall: Stall; alpha: number } {
    const { mesh, reference } = this.ideal;
    const airfoil = this.#design.wing.airfoil;
    const halfSpan = reference.span / 2;
    const low = this.#run(this.ideal, 0, elevators[0]);
    const high = this.#run(this.ideal, ALPHA_STEP, elevators[1]);
    const [lowLift, highLift] = [low, high].map((result) => stripLift(this.ideal, result));

    let stall: Stall = { speed: this.speed(1), CL: 1, position: 0, reynolds: 0 };
    let alpha = 0;
    for (let i = 0; i < 20; i++) {
      alpha = Infinity;
      let position = 0;
      mesh.surfaceOfStrip.forEach((surface, strip) => {
        if (surface !== WING) return;
        const limit = stallPoint(airfoil, reynoldsNumber(stall.speed, mesh.chordOfStrip[strip])).cl;
        const reached = (ALPHA_STEP * (limit - lowLift[strip])) / (highLift[strip] - lowLift[strip]);
        if (reached >= alpha) return;
        alpha = reached;
        position = Math.abs(mesh.wakePoint[3 * strip + 1]) / halfSpan;
      });
      const CL = low.CL + ((high.CL - low.CL) * alpha) / ALPHA_STEP;
      const speed = this.speed(CL);
      const done = Math.abs(speed / stall.speed - 1) < 1e-4;
      stall = { speed, CL, position, reynolds: reynoldsNumber(speed, reference.chord) };
      if (done) break;
    }
    return { stall, alpha };
  }
}

/** The wing is always the first surface of the airplane and the tail, if there is one, the second. */
const WING = 0;
const TAIL = 1;
const MOST_STEPS = 25;
/** Largest error of any strip in angle [rad] and moment coefficient. */
const SETTLED = 3e-4;

/** 1 past the stall, -1 past the stall with the lift pointing down, 0 while the flow is attached. */
function sideOfStall(airfoil: AirfoilId, angle: number, reynolds: number): -1 | 0 | 1 {
  if (angle > stallPoint(airfoil, reynolds).alpha) return 1;
  return angle < negativeStallPoint(airfoil, reynolds).alpha ? -1 : 0;
}

/** Lift coefficient of every strip at speed 1. */
function stripLift({ mesh }: VlmModel, { circulation }: Pick<VlmResult, 'circulation'>): number[] {
  return mesh.chordOfStrip.map((chord, strip) => {
    let total = 0;
    for (let row = 0; row < mesh.chordwise; row++) total += circulation[strip * mesh.chordwise + row];
    return (2 * total) / chord;
  });
}

/** Secant method. All functions here are almost straight, so a few steps are enough. */
function findZero(evaluate: (angle: number) => number, [least, most]: readonly [number, number] = ALPHA_RANGE): number {
  const clamp = (angle: number) => Math.min(most, Math.max(least, angle));
  let [a, b] = [0, 0.05];
  let [fa, fb] = [evaluate(a), evaluate(b)];
  for (let i = 0; i < 6 && Math.abs(fb) > 1e-9 && fa !== fb; i++) {
    const next = clamp(b - (fb * (b - a)) / (fb - fa));
    if (next === b) break;
    [a, fa] = [b, fb];
    b = next;
    fb = evaluate(b);
  }
  return b;
}
