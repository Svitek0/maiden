import { expect, test } from 'vitest';
import { createFlightModel, Flight, levelFlight, STEP } from './flight.ts';
import { factorize, solveLinear } from './lu.ts';
import { GAIN, Pilot, PILOTS } from './pilot.ts';
import { fromAngles, toAngles } from './quaternion.ts';
import { trainer } from './templates.ts';
import { degToRad, radToDeg } from './units.ts';

const attitude = (roll: number, pitch: number) => fromAngles({ roll: degToRad(roll), pitch: degToRad(pitch), yaw: 1 });

test('answers what was seen before the delay, against the error and never past full stick', () => {
  const pilot = new Pilot(0.3, 0.6);
  const steps = Math.round(0.3 / STEP);
  for (let i = 0; i < steps; i++) expect(pilot.sticks(attitude(20, 0))).toEqual({ roll: 0, pitch: 0, yaw: 0, throttle: 0.6 });
  // The airplane is level again, but the pilot still sees it banked with the nose too low.
  const late = pilot.sticks(attitude(0, 7));
  expect(late.roll).toBeCloseTo(-GAIN * degToRad(20), 9);
  expect(late.pitch).toBeCloseTo(GAIN * degToRad(7), 9);
  for (let i = 0; i < steps - 1; i++) pilot.sticks(attitude(-170, 80));
  expect(pilot.sticks(attitude(0, 7)).roll).toBeCloseTo(0, 9);
  expect(pilot.sticks(attitude(0, 7))).toMatchObject({ roll: 1, pitch: -1 });
});

/** Attitude per stick on the trainer for a slow sine on the stick. */
function answer(axis: 'roll' | 'pitch', frequency: number): { gain: number; lag: number } {
  const model = createFlightModel(trainer);
  const level = levelFlight(model)!;
  const period = Math.round((2 * Math.PI) / frequency / STEP);
  const run = (size: number) => {
    const flight = new Flight(model, { height: 300, speed: level.speed, climb: level.alpha, heading: 0 });
    const angles: number[] = [];
    for (let n = 0; n < 3 * period; n++) {
      flight.step({ roll: 0, pitch: 0, yaw: 0, throttle: level.throttle, [axis]: size * Math.sin(frequency * n * STEP) });
      angles.push(toAngles(flight.state.attitude)[axis]);
    }
    return angles.slice(2 * period);
  };
  // The phugoid and the spiral go on below the sine. They are slow, so a cubic curve holds them.
  const [up, down] = [run(0.01), run(-0.01)];
  const size = 6;
  const [matrix, rhs] = [new Float64Array(size * size), new Float64Array(size)];
  up.forEach((angle, i) => {
    const t = (i + 1) * STEP;
    const shapes = [Math.sin(frequency * t), Math.cos(frequency * t), 1, t, t ** 2, t ** 3];
    shapes.forEach((shape, row) => {
      rhs[row] += (shape * (angle - down[i])) / 0.02;
      shapes.forEach((other, column) => (matrix[row * size + column] += shape * other));
    });
  });
  const [inPhase, ahead] = solveLinear(factorize(matrix, size), rhs);
  return { gain: Math.hypot(inPhase, ahead), lag: -Math.atan2(ahead, inPhase) };
}

test('keeps 45 degrees of phase margin with the trainer, as docs/notes.md derives', () => {
  const crossover = 2.1;
  for (const axis of ['roll', 'pitch'] as const) {
    const { gain, lag } = answer(axis, crossover);
    // Here the pilot and the airplane together neither grow nor shrink a sine.
    expect(Math.abs(GAIN * gain - 1), axis).toBeLessThan(0.1);
    const margin = (delay: number) => 180 - radToDeg(lag + crossover * delay);
    expect(Math.abs(margin(PILOTS.advanced) - 45), axis).toBeLessThan(5);
    expect(margin(PILOTS.beginner), axis).toBeGreaterThan(15);
    // The prototype crashed every time with 0.7 s. Here nothing is left for them either.
    expect(margin(0.7), axis).toBeLessThan(5);
  }
});
