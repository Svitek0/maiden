import { describe, expect, test } from 'vitest';
import type { Design } from './design.ts';
import { createFlightModel, type FlightModel, steadyLoads } from './flight.ts';
import { analyze } from './performance.ts';
import { flyingWing, trainer } from './templates.ts';
import {
  type BuildingErrors,
  errorsOf,
  gustsOf,
  onlyFrom,
  PATH_STEP,
  prepare,
  SOURCES,
  type Spread,
  THROW_TIME,
  throwOnce,
  USUAL_SPREAD,
  withErrors,
} from './throws.ts';
import { degToRad } from './units.ts';
import type { Vec3 } from './vec3.ts';
import { CHANGES } from './whatIf.ts';

const STRAIGHT: BuildingErrors = { balance: 0, tail: 0, left: 0, right: 0, mass: 0 };
const NONE = Object.fromEntries(SOURCES.map((name) => [name, 0])) as unknown as Spread;
const loads = (model: FlightModel, rates: Vec3 = [0, 0, 0]) => steadyLoads(model, [9, 0, 0.4], rates, {}).loads;
const rebuilt = (change: Partial<Design>) => loads(createFlightModel({ ...trainer, ...change }));
const lengthOf = (v: Vec3) => Math.hypot(...v);

describe('errors in building', () => {
  const model = createFlightModel(trainer);
  const straight = loads(model);

  test('a crooked tail or wing acts like one drawn that way', () => {
    const angle = degToRad(1);
    const pairs = [
      [{ tail: angle }, rebuilt({ tail: { ...trainer.tail!, incidence: trainer.tail!.incidence + angle } })],
      [{ left: angle, right: angle }, rebuilt({ wing: { ...trainer.wing, twist: trainer.wing.twist + angle } })],
    ] as const;
    for (const [errors, drawn] of pairs) {
      const built = loads(withErrors(model, { ...STRAIGHT, ...errors }));
      const change = drawn.moment[1] - straight.moment[1];
      expect(Math.abs(change)).toBeGreaterThan(0.01);
      expect(Math.abs(built.moment[1] - drawn.moment[1])).toBeLessThan(0.03 * Math.abs(change));
      expect(Math.abs(built.force[2] - drawn.force[2])).toBeLessThan(0.03 * Math.abs(drawn.force[2] - straight.force[2]));
    }
  });

  test('a wing twisted against itself pushes like a steady roll with pb/2V equal to the twist', () => {
    // In a roll the tip on the way down meets the air at an extra angle p y / V, a line along the span.
    const angle = degToRad(1);
    const rate = (2 * lengthOf([9, 0, 0.4]) * angle) / trainer.wing.span;
    const wingOnly = createFlightModel({ ...trainer, tail: null, fin: null });
    const twisted = loads(withErrors(wingOnly, { ...STRAIGHT, right: angle, left: -angle })).moment[0];
    const rolling = loads(wingOnly, [rate, 0, 0]).moment[0];
    expect(twisted).toBeLessThan(0); // the right half lifts more, so the airplane rolls to the left
    expect(twisted / rolling).toBeCloseTo(1, 1);
  });

  test('weight and balance change as they should, the design stays', () => {
    const { body } = withErrors(model, { ...STRAIGHT, balance: 0.004, mass: 0.05 });
    expect(body.mass).toBeCloseTo(1.05 * model.body.mass, 9);
    expect(body.inertia.yy).toBeCloseTo(1.05 * model.body.inertia.yy, 9);
    expect(body.centerOfGravity[0] - model.body.centerOfGravity[0]).toBeCloseTo(0.004, 9);
    expect(withErrors(model, STRAIGHT).design).toBe(trainer);
  });

  test('without a tail the error is in the elevons', () => {
    const built = withErrors(createFlightModel(flyingWing), { ...STRAIGHT, tail: 0.01 });
    expect(built.design.elevatorNeutral).toBeCloseTo(flyingWing.elevatorNeutral + 0.01, 9);
    expect(built.warp!.every((angle) => angle === 0)).toBe(true);
  });
});

describe('throws', () => {
  const ready = prepare(trainer);

  test('without errors every throw is the same and the trainer flies away alone', () => {
    const [first, second] = [1, 2].map((seed) => throwOnce(ready, NONE, 'none', seed));
    expect(first.isUp).toBe(true);
    expect(second.path).toEqual(first.path);
    expect(first.path.length).toBe(3 * (THROW_TIME / PATH_STEP + 1));
    expect(first.path[2]).toBeCloseTo(-ready.launch.height, 5);
  });

  test('a seed always brings the same errors, also when the rest is switched off', () => {
    const [once, again, other] = [3, 3, 4].map((seed) => throwOnce(ready, USUAL_SPREAD, 'none', seed));
    expect(again.path).toEqual(once.path);
    expect(other.path).not.toEqual(once.path);
    // Bank only: the start has to lean to the same side as with everything on, scaled by the spread.
    const lean = (spread: Spread) => throwOnce(ready, onlyFrom('throwBank', spread), 'none', 3).path[3 * 5 + 1];
    expect(lean({ ...USUAL_SPREAD, throwBank: 2 * USUAL_SPREAD.throwBank }) / lean(USUAL_SPREAD)).toBeCloseTo(2, 0);
  });

  test('every source does something on its own, and something else with another seed', () => {
    const calm = throwOnce(ready, NONE, 'none', 1).path;
    for (const source of SOURCES) {
      const [first, second] = [1, 2].map((seed) => throwOnce(ready, onlyFrom(source, USUAL_SPREAD), 'none', seed).path);
      expect(first, source).not.toEqual(calm);
      expect(second, source).not.toEqual(first);
    }
  });

  test('errors have the asked size and do not depend on each other', () => {
    // Read from the flight that was built, so a mix-up between two sources would show.
    const throws = Array.from({ length: 400 }, (_, seed) => errorsOf(USUAL_SPREAD, seed));
    const names = Object.keys(throws[0]) as (keyof (typeof throws)[0])[];
    const mean = (values: number[]) => values.reduce((sum, x) => sum + x, 0) / values.length;
    const sizes = { ...USUAL_SPREAD, left: USUAL_SPREAD.warp, right: USUAL_SPREAD.warp } as Record<string, number>;
    for (const a of names) {
      const spread = Math.sqrt(mean(throws.map((errors) => errors[a] ** 2)));
      expect(Math.abs(spread / sizes[a] - 1), a).toBeLessThan(0.15);
      for (const b of names) {
        if (a >= b) continue;
        const together = mean(throws.map((errors) => (errors[a] * errors[b]) / (sizes[a] * sizes[b])));
        expect(Math.abs(together), `${a} and ${b}`).toBeLessThan(0.2);
      }
    }
  });

  test('each pilot starts to act after their own delay', () => {
    const bank = onlyFrom('throwBank', USUAL_SPREAD);
    const [alone, advanced, beginner] = (['none', 'advanced', 'beginner'] as const).map((pilot) => throwOnce(ready, bank, pilot, 1).path);
    const isSameAt = (path: Float32Array, time: number) => {
      const at = 3 * Math.round(time / PATH_STEP);
      return path.slice(at, at + 3).every((value, i) => value === alone[at + i]);
    };
    expect([0.3, 0.5].map((time) => isSameAt(advanced, time))).toEqual([true, false]);
    expect([0.5, 0.7].map((time) => isSameAt(beginner, time))).toEqual([true, false]);
  });

  test('the pilot saves throws that the airplane alone does not', () => {
    const seeds = Array.from({ length: 12 }, (_, i) => i + 1);
    const [alone, advanced] = (['none', 'advanced'] as const).map(
      (pilot) => seeds.filter((seed) => throwOnce(ready, USUAL_SPREAD, pilot, seed).isUp).length,
    );
    expect(alone).toBeLessThan(8);
    expect(advanced).toBeGreaterThan(alone + 3);
  });

  test('ends at the first touch of the ground', () => {
    const slow = { ...ready, launch: { ...ready.launch, throttle: 0 } };
    const { isUp, path } = throwOnce(slow, NONE, 'none', 1);
    expect(isUp).toBe(false);
    expect(path.length).toBeLessThan(3 * 60);
    expect(-path[path.length - 1]).toBeLessThan(0.3);
  });

  test('each source alone keeps its size and switches off the others', () => {
    for (const source of SOURCES) expect(onlyFrom(source, USUAL_SPREAD)).toEqual({ ...NONE, [source]: USUAL_SPREAD[source] });
  });

  test('gusts have the size that was asked for', () => {
    const wind = gustsOf(USUAL_SPREAD, 0, 2)!;
    // Along the wind, far enough apart that the values have nothing in common.
    const samples = Array.from({ length: 4000 }, (_, i) => wind.at([0, 0, -6], 40 * i)[0]);
    const mean = samples.reduce((sum, x) => sum + x, 0) / samples.length;
    const spread = Math.sqrt(samples.reduce((sum, x) => sum + (x - mean) ** 2, 0) / samples.length);
    expect(Math.abs(spread / 0.8 - 1)).toBeLessThan(0.1);
  });
});

describe('what if', () => {
  const [before, heavier, shifted] = [trainer, CHANGES.tailWeight(trainer, 0.02), CHANGES.battery(trainer, 0.02)].map((d) => analyze(d));

  test('weight on the tail moves the CG by the law of the lever and takes the same part of the margin', () => {
    // The same 20 g for the reference airplane of SPEC.md are in mass.test.ts.
    const { x, rootChord } = trainer.tail!;
    const lever = x + rootChord / 2 - before.centerOfGravity[0];
    const back = heavier.centerOfGravity[0] - before.centerOfGravity[0];
    expect(heavier.mass - before.mass).toBeCloseTo(0.02, 9);
    expect(back).toBeCloseTo((0.02 * lever) / heavier.mass, 3);
    expect(before.staticMargin - heavier.staticMargin).toBeCloseTo(back / before.chord, 3);
  });

  test('the battery moves the CG by its share of the mass', () => {
    const battery = trainer.parts.find(({ kind }) => kind === 'battery')!;
    expect(shifted.centerOfGravity[0] - before.centerOfGravity[0]).toBeCloseTo((0.02 * battery.mass) / before.mass, 6);
  });

  test('the elevator, the twist and the dihedral go the way they are called', () => {
    expect(CHANGES.elevator(trainer, 0.02).elevatorNeutral).toBeCloseTo(trainer.elevatorNeutral - 0.02, 9);
    expect(CHANGES.elevator(trainer, 9).elevatorNeutral).toBeCloseTo(degToRad(-15), 9);
    expect(CHANGES.twist(trainer, -0.02).wing.twist).toBeCloseTo(trainer.wing.twist - 0.02, 9);
    expect(CHANGES.dihedral(trainer, 0.02).wing.dihedral).toBeCloseTo(trainer.wing.dihedral + 0.02, 9);
  });
});
