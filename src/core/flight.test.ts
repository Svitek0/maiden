import { describe, expect, test } from 'vitest';
import { AIR_DENSITY, GRAVITY } from './air.ts';
import type { Design } from './design.ts';
import { fuselageDragArea } from './drag.ts';
import { createFlightModel, Flight, type FlightModel, handLaunch, type Launch, type LevelFlight, levelFlight, STEP, steadyLoads, type Sticks, throttleFor, thrustAt } from './flight.ts';
import { modesOf, period } from './modes.ts';
import { analyze } from './performance.ts';
import { toAngles } from './quaternion.ts';
import { motionRates } from './rigidBody.ts';
import { createStripModel } from './strips.ts';
import { templates, trainer } from './templates.ts';
import { degToRad, radToDeg } from './units.ts';
import type { Vec3 } from './vec3.ts';
import type { WindField } from './wind.ts';

const HIGH: Launch = { height: 100, speed: 9, climb: 0.05, heading: 0 };
const HANDS_OFF: Sticks = { roll: 0, pitch: 0, yaw: 0, throttle: 0 };

/** Flies and calls `watch` after every step. The sticks may depend on time. */
function fly(
  flight: Flight,
  seconds: number,
  sticks: Sticks | ((time: number) => Sticks) = HANDS_OFF,
  watch: (flight: Flight) => void = () => {},
  dt = STEP,
): Flight {
  for (let i = 0; i < Math.round(seconds / dt); i++) {
    flight.step(typeof sticks === 'function' ? sticks(i * dt) : sticks, dt);
    watch(flight);
  }
  return flight;
}
const heightOf = (flight: Flight) => -flight.state.position[2];
const anglesOf = (flight: Flight) => toAngles(flight.state.attitude);

/** The airplane with its battery moved back [m]. */
const withBattery = (design: Design, back: number): Design => ({
  ...design,
  parts: design.parts.map((part) => {
    const [x, y, z] = part.position;
    return part.kind === 'battery' ? { ...part, position: [x + back, y, z] } : part;
  }),
});

/** Thrust through the CG, as phase 3 assumes. */
const withCentralThrust = (model: FlightModel): FlightModel => ({ ...model, propeller: model.body.centerOfGravity });

/** Level flight at the given speed, with the elevator that it needs. */
function levelFlightAt(wanted: number, model: FlightModel): LevelFlight {
  let level = levelFlight(model)!;
  for (let i = 0; i < 20 && Math.abs(level.speed - wanted) > 1e-3; i++) {
    const bent = levelFlight(model, level.elevator + 1e-4)!;
    level = levelFlight(model, level.elevator + (1e-4 * (wanted - level.speed)) / (bent.speed - level.speed))!;
  }
  return level;
}

describe('against the motions of phase 3', () => {
  test('the speed of free flight agrees, apart from a fraction of a degree of elevator', () => {
    for (const design of templates) {
      const model = withCentralThrust(createFlightModel(design));
      const { speed } = analyze(design).flight;
      const free = levelFlight(model)!;
      const bent = levelFlight(model, design.elevatorNeutral + 1e-3)!;
      const elevator = ((speed - free.speed) / (bent.speed - free.speed)) * 1e-3;
      expect(Math.abs(radToDeg(elevator)), design.name).toBeLessThan(0.4);
    }
  });

  test('with ideal airfoils all four templates have the same natural motions', () => {
    // Phase 3 takes the slope of the lift from ideal flow. With real polars the phugoid of the
    // aerobat gets 14 % slower, which is the polar and not an error. See docs/validation-flight.md.
    for (const design of templates) {
      const strips = createStripModel(design, { airfoils: 'mean-line' });
      const model = withCentralThrust({ ...createFlightModel(design), strips });
      const known = analyze(design);
      const level = levelFlightAt(known.flight.speed, model);
      const { alpha, speed, elevator, thrust, circulation } = level;
      const modes = modesOf(
        (state) => {
          const { force, moment } = steadyLoads(model, state.velocity, state.rates, { elevator }, circulation).loads;
          return motionRates(model.body, state, { force: [force[0] + thrust, force[1], force[2]], moment });
        },
        { velocity: [speed * Math.cos(alpha), 0, speed * Math.sin(alpha)], rates: [0, 0, 0], roll: 0, pitch: alpha },
      );
      expect(modes.map(({ name }) => name)).toEqual(known.dynamics!.modes.map(({ name }) => name));
      const find = (list: typeof modes, name: string) => list.find((mode) => mode.name === name)!;
      const phugoid = period(find(modes, 'Phugoid'))! / period(find(known.dynamics!.modes, 'Phugoid'))!;
      const dutchRoll = period(find(modes, 'Dutch roll'))! / period(find(known.dynamics!.modes, 'Dutch roll'))!;
      const roll = find(modes, 'Roll').value.re / find(known.dynamics!.modes, 'Roll').value.re;
      expect(Math.abs(phugoid - 1), `${design.name} phugoid ${phugoid}`).toBeLessThan(0.05);
      expect(Math.abs(dutchRoll - 1), `${design.name} dutch roll ${dutchRoll}`).toBeLessThan(0.1);
      expect(Math.abs(roll - 1), `${design.name} roll ${roll}`).toBeLessThan(0.05);
    }
  });

  test('a flight started too fast swings with the period of the phugoid', () => {
    const model = createFlightModel(trainer);
    const level = levelFlight(model)!;
    const flight = new Flight(model, { ...HIGH, speed: level.speed + 1, climb: level.alpha });
    // The climb rate changes its sign twice in one period.
    const turns: number[] = [];
    let last = 0;
    let previous = 0;
    fly(flight, 20, { ...HANDS_OFF, throttle: level.throttle }, () => {
      const climb = heightOf(flight);
      const rising = Math.sign(climb - last);
      if (rising !== previous && previous !== 0) turns.push(flight.state.time);
      [previous, last] = [rising, climb];
    });
    const measured = turns[4] - turns[2];
    const expected = period(analyze(trainer).dynamics!.modes.find(({ name }) => name === 'Phugoid')!)!;
    expect(Math.abs(measured / expected - 1)).toBeLessThan(0.1);
  });
});

describe('flight in time', () => {
  test('the trainer thrown by hand climbs away calmly with nobody at the sticks', () => {
    const model = createFlightModel(trainer);
    const launch = handLaunch(model, analyze(trainer).stall.speed);
    const flight = new Flight(model, launch);
    fly(flight, 20, { ...HANDS_OFF, throttle: launch.throttle }, () => {
      expect(Math.abs(radToDeg(anglesOf(flight).pitch))).toBeLessThan(20);
      expect(Math.max(...flight.stall)).toBeLessThan(0.05);
      expect(heightOf(flight)).toBeGreaterThan(1.5);
    });
    expect(heightOf(flight)).toBeGreaterThan(10);
  });

  test('with the battery far aft the same throw ends in swings between stall and dive', () => {
    const design = withBattery(trainer, 0.2);
    expect(analyze(design).staticMargin).toBeLessThan(0);
    const flight = new Flight(createFlightModel(design), HIGH);
    const pitch: number[] = [];
    let stall = 0;
    fly(flight, 6, { ...HANDS_OFF, throttle: 0.5 }, () => {
      pitch.push(radToDeg(anglesOf(flight).pitch));
      stall = Math.max(stall, ...flight.stall);
    });
    expect(Math.max(...pitch)).toBeGreaterThan(40);
    expect(Math.min(...pitch)).toBeLessThan(-15);
    expect(stall).toBe(1);
  });

  test('half the time step gives the same flight', () => {
    const model = createFlightModel(trainer);
    const during = (time: number, from: number, to: number) => time > from - 1e-6 && time < to - 1e-6;
    const sticks = (time: number): Sticks => ({
      roll: during(time, 0.5, 1) ? 0.6 : during(time, 1.5, 2) ? -0.6 : 0,
      pitch: during(time, 2, 5) ? 1 : 0, // up to a deep stall
      yaw: during(time, 3, 5) ? 1 : 0,
      throttle: 0.7,
    });
    const [whole, half] = [STEP, STEP / 2].map((dt) => fly(new Flight(model, HIGH), 5, sticks, undefined, dt));
    whole.state.position.forEach((value, i) => expect(Math.abs(value - half.state.position[i])).toBeLessThan(0.02));
    const [a, b] = [whole, half].map(anglesOf);
    for (const key of ['roll', 'pitch', 'yaw'] as const) expect(Math.abs(radToDeg(a[key] - b[key]))).toBeLessThan(0.3);
  });

  test('a full pull without power stalls the wing, drops the nose and costs height', () => {
    const flight = new Flight(createFlightModel(trainer), HIGH);
    let slowest = Infinity;
    let stall = 0;
    fly(flight, 6, { ...HANDS_OFF, pitch: 1 }, () => {
      slowest = Math.min(slowest, flight.airspeed);
      stall = Math.max(stall, ...flight.stall.slice(0, 28));
    });
    expect(slowest).toBeLessThan(analyze(trainer).stall.speed);
    expect(stall).toBe(1);
    expect(heightOf(flight)).toBeLessThan(96);
  });

  test('sticks turn the airplane the way they should', () => {
    const model = createFlightModel(trainer);
    const after = (sticks: Partial<Sticks>) => anglesOf(fly(new Flight(model, HIGH), 0.6, { ...HANDS_OFF, ...sticks }));
    const calm = after({});
    expect(radToDeg(after({ roll: 1 }).roll)).toBeGreaterThan(20);
    expect(radToDeg(after({ roll: -1 }).roll)).toBeLessThan(-20);
    expect(radToDeg(after({ pitch: 1 }).pitch - calm.pitch)).toBeGreaterThan(10);
    expect(radToDeg(after({ pitch: -1 }).pitch - calm.pitch)).toBeLessThan(-10);
    expect(radToDeg(after({ yaw: 1 }).yaw)).toBeGreaterThan(5);
  });

  test('without ailerons the roll stick moves the rudder', () => {
    const model = createFlightModel({ ...trainer, wing: { ...trainer.wing, aileron: null } });
    const flight = fly(new Flight(model, HIGH), 1.5, { ...HANDS_OFF, roll: 1, throttle: 0.3 });
    expect(flight.state.controls.rudder).toBeGreaterThan(0.3);
    expect(radToDeg(anglesOf(flight).roll)).toBeGreaterThan(5); // by the dihedral
  });

  test('servos need time and stop at full travel', () => {
    const flight = new Flight(createFlightModel(trainer), HIGH);
    flight.step({ ...HANDS_OFF, roll: 1 });
    expect(flight.state.controls.aileron).toBeCloseTo(degToRad(500) * STEP, 10);
    fly(flight, 0.2, { ...HANDS_OFF, roll: 1 });
    expect(radToDeg(flight.state.controls.aileron)).toBeCloseTo(20, 6);
  });
});

describe('back on the ground', () => {
  test('a glide without power ends with a landing on the belly', () => {
    for (const design of templates) {
      const model = createFlightModel(design);
      const { speed, alpha } = levelFlight(model)!;
      const flight = new Flight(model, { height: 2, speed, climb: alpha - 0.05, heading: 0 });
      fly(flight, 40);
      expect(flight.outcome, design.name).toBe('landed');
      expect(flight.impact).toBeLessThan(3);
      expect(Math.abs(radToDeg(anglesOf(flight).pitch))).toBeLessThan(15);
      // Nothing moves any more, not even with the sticks.
      const { position } = flight.state;
      fly(flight, 1, { roll: 1, pitch: 1, yaw: 1, throttle: 1 });
      expect(flight.state.position).toEqual(position);
    }
  });

  test('a dive into the ground is a crash', () => {
    const flight = new Flight(createFlightModel(trainer), { ...HIGH, height: 15 });
    fly(flight, 5, { ...HANDS_OFF, pitch: -1, throttle: 1 });
    expect(flight.outcome).toBe('crashed');
    expect(flight.impact).toBeGreaterThan(5);
  });
});

describe('forces', () => {
  test('in level flight the lift carries the weight and the thrust cancels the drag', () => {
    for (const design of templates) {
      const model = createFlightModel(design);
      const { speed, alpha, throttle, thrust } = levelFlight(model)!;
      expect(thrustAt(model, throttle, speed), design.name).toBeCloseTo(thrust, 10);
      const flight = new Flight(model, { ...HIGH, speed, climb: alpha });
      // Thrown along the nose the air first has to turn, then it stays level.
      fly(flight, 15, { ...HANDS_OFF, throttle });
      expect(Math.abs(heightOf(flight) - HIGH.height), design.name).toBeLessThan(1.5);
      expect(flight.loadFactor).toBeCloseTo(1, 0.8);
    }
  });

  test('a glide without power loses height by the glide ratio', () => {
    const model = createFlightModel(trainer);
    const { speed, alpha, thrust } = levelFlight(withCentralThrust(model))!;
    const flight = new Flight(model, { ...HIGH, speed, climb: alpha - 0.07 });
    fly(flight, 12);
    const start = [flight.state.position[0], heightOf(flight)];
    const swing = period(analyze(trainer).dynamics!.modes.find(({ name }) => name === 'Phugoid')!)!;
    fly(flight, swing); // over a whole swing its speed changes cancel out
    const ratio = (flight.state.position[0] - start[0]) / (start[1] - heightOf(flight));
    expect(ratio / ((model.body.mass * GRAVITY) / thrust)).toBeCloseTo(1, 0.8);
  });

  test('the motor of the trainer sits below the CG, so more power lifts the nose', () => {
    const model = createFlightModel(trainer);
    const pitchAfter = (flown: FlightModel) =>
      anglesOf(fly(new Flight(flown, HIGH), 0.5, { ...HANDS_OFF, throttle: 1 })).pitch;
    expect(radToDeg(pitchAfter(model) - pitchAfter(withCentralThrust(model)))).toBeGreaterThan(1);
  });

  test('a bigger fuselage has more friction and the air pushes it more from the side', () => {
    const [thin, thick] = [trainer, { ...trainer, fuselage: { ...trainer.fuselage, width: 0.2, height: 0.2 } }];
    const force = (design: Design, velocity: Vec3) =>
      steadyLoads(createFlightModel(design), velocity, [0, 0, 0], {}).loads.force;
    const [ahead, aside]: Vec3[] = [[12, 0, 0], [0, 5, 0]];
    const pressure = (speed: number) => (AIR_DENSITY / 2) * speed ** 2;
    const friction = fuselageDragArea(thick.fuselage, 12) - fuselageDragArea(thin.fuselage, 12);
    expect(force(thin, ahead)[0] - force(thick, ahead)[0]).toBeCloseTo(pressure(12) * friction, 6);
    const outline = thin.fuselage.length * (thick.fuselage.height - thin.fuselage.height);
    expect(force(thin, aside)[1] - force(thick, aside)[1]).toBeCloseTo(0.8 * pressure(5) * outline, 6);
  });

  test('the propeller pulls less with speed, never brakes, and needs a motor', () => {
    const model = createFlightModel(trainer);
    const { thrust, topSpeed } = trainer.motor;
    expect(thrustAt(model, 1, 0)).toBe(thrust);
    expect(thrustAt(model, 1, topSpeed / 2)).toBeCloseTo(thrust / 2, 12);
    expect(thrustAt(model, 1, 2 * topSpeed)).toBe(0);
    // Half of the revolutions: a quarter of the thrust, and only up to half of the speed.
    expect(thrustAt(model, 0.5, 0)).toBeCloseTo(thrust / 4, 12);
    expect(thrustAt(model, 0.5, topSpeed / 4)).toBeCloseTo(thrust / 8, 12);
    expect(thrustAt(model, 0.5, topSpeed / 2)).toBe(0);
    const glider = createFlightModel({ ...trainer, parts: trainer.parts.filter(({ kind }) => kind !== 'motor') });
    expect(thrustAt(glider, 1, 0)).toBe(0);
    expect(throttleFor(glider, 1, 9)).toBe(0);
  });

  test('level flight needs about half of the throttle and the throw starts with a bit more', () => {
    for (const design of templates) {
      const model = createFlightModel(design);
      const { speed, thrust, throttle } = levelFlight(model)!;
      expect(throttle, design.name).toBeGreaterThan(0.5);
      expect(throttle, design.name).toBeLessThan(0.65);
      const launch = handLaunch(model, analyze(design).stall.speed);
      const spare = thrustAt(model, launch.throttle, speed) - thrust;
      expect(radToDeg(Math.asin(spare / (model.body.mass * GRAVITY))), design.name).toBeCloseTo(4, 6);
    }
  });

  test('the same airplane flies the same way in any direction and a mirrored one mirrored', () => {
    const model = createFlightModel(trainer);
    const sticks = { roll: 0.4, pitch: 0.2, yaw: 0.1, throttle: 0.4 };
    const north = fly(new Flight(model, HIGH), 2, sticks);
    const east = fly(new Flight(model, { ...HIGH, heading: Math.PI / 2 }), 2, sticks);
    expect(east.state.position[1]).toBeCloseTo(north.state.position[0], 8);
    expect(east.state.position[0]).toBeCloseTo(-north.state.position[1], 8);
    const mirrored = fly(new Flight(model, HIGH), 2, { ...sticks, roll: -0.4, yaw: -0.1 });
    expect(mirrored.state.position[0]).toBeCloseTo(north.state.position[0], 3);
    expect(mirrored.state.position[1]).toBeCloseTo(-north.state.position[1], 3);
  });

  test('air that rises only on the right rolls to the left, only at the tail it drops the nose', () => {
    const model = createFlightModel(trainer);
    const after = (at: WindField['at']) => anglesOf(fly(new Flight(model, HIGH, { at }), 0.3));
    const calm = after(() => [0, 0, 0]);
    // It flies north, so the right wing is in the east. Down is positive.
    expect(radToDeg(after(([, east]) => [0, 0, -2 * east]).roll)).toBeLessThan(-5);
    const behind = (north: number, time: number) => 9 * time - north;
    const tailLifted = after(([north], time) => [0, 0, -2 * behind(north, time)]);
    expect(radToDeg(tailLifted.pitch - calm.pitch)).toBeLessThan(-2);
  });

  test('wind only carries the airplane, it does not change how it flies', () => {
    const model = createFlightModel(trainer);
    const calm = fly(new Flight(model, HIGH), 5, { ...HANDS_OFF, throttle: 0.3 });
    const carried = fly(new Flight(model, HIGH, { at: () => [-3, 2, 0] }), 5, { ...HANDS_OFF, throttle: 0.3 });
    expect(carried.airspeed).toBeCloseTo(calm.airspeed, 6);
    expect(carried.state.position[0]).toBeCloseTo(calm.state.position[0] - 15, 6);
    expect(carried.state.position[1]).toBeCloseTo(calm.state.position[1] + 10, 6);
  });
});
