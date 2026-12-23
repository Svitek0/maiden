import { describe, expect, test } from 'vitest';
import { advise } from '../core/advice.ts';
import type { Design } from '../core/design.ts';
import { createFlightModel, Flight, handLaunch, STEP } from '../core/flight.ts';
import { analyze } from '../core/performance.ts';
import { trainer } from '../core/templates.ts';
import { degToRad } from '../core/units.ts';
import { createWind } from '../core/wind.ts';
import { FIRST_WEATHER } from './flightHud.ts';
import { after, heavyTrainer, type TourEvent, withBatteryAt } from './tour.ts';

/** How long it flies when nobody touches the sticks, in the weather the flight begins with [s]. */
function timeInAir(design: Design, seed: number, most: number): number {
  const model = createFlightModel(design);
  const launch = handLaunch(model, analyze(design).stall.speed);
  const flight = new Flight(model, launch, createWind({ ...FIRST_WEATHER, from: degToRad(20), seed }));
  let time = 0;
  for (; time < most && !flight.touching; time += STEP) flight.step({ roll: 0, pitch: 0, yaw: 0, throttle: launch.throttle });
  return time;
}

describe('the story is true', () => {
  test('the only thing wrong with the first airplane is its heavy tail', () => {
    const advice = advise(heavyTrainer, analyze(heavyTrainer));
    expect(advice).toHaveLength(1);
    expect(advice[0].text).toMatch(/^Tail too heavy\. Move battery \d+ mm forward\.$/);
  });

  test('moving the battery back to its place is enough', () => {
    const { position } = trainer.parts.find(({ kind }) => kind === 'battery')!;
    const fixed = withBatteryAt(heavyTrainer, position[0]);
    expect(fixed).toEqual(trainer);
    expect(advise(fixed, analyze(fixed))).toEqual([]);
  });

  test.each([1, 2, 3])('in the same wind the first one falls and the fixed one flies on, wind %i', (seed) => {
    expect(timeInAir(heavyTrainer, seed, 10)).toBeLessThan(5);
    expect(timeInAir(trainer, seed, 10)).toBeGreaterThanOrEqual(10);
  });
});

describe('steps', () => {
  const walk = (...events: TourEvent[]) => events.reduce(after, 'heavy' as const);

  test('fall, repair, flight', () => {
    expect(walk('landed')).toBe('fix');
    expect(walk('landed', 'balanced')).toBe('again');
    expect(walk('landed', 'balanced', 'landed')).toBe('end');
  });

  test('somebody who repairs it before the first flight goes on too', () => {
    expect(walk('unbalanced', 'balanced')).toBe('again');
  });

  test('a battery moved back again asks for the repair again', () => {
    expect(walk('landed', 'balanced', 'unbalanced')).toBe('fix');
  });

  test('a flight with a tail that is still heavy does not end the repair', () => {
    expect(walk('landed', 'unbalanced', 'landed')).toBe('fix');
  });
});
